import { readFileSync } from "node:fs";
import { digest } from "../core/candidates.ts";
import { probeClaudeLogin } from "../runners/claude-login-probe.ts";
import type { ClaudeReach } from "../runners/claude-login-probe.ts";
import { dockerClient } from "../runners/container-verifier.ts";
import type { CommandResult } from "../runners/command.ts";
import { CONTAINER_DOCKER_SOCKET, CONTAINER_FILES, CONTAINER_HOME, companyCertificates, readClaudeToken } from "./container.ts";
import type { ContainerFiles } from "./container.ts";
import { usable } from "./runner-settings.ts";
import type { RunnerCatalog } from "./runner-settings.ts";

/**
 * Whether the team Office in its image can run claude (docs/stories/office-in-container.md, E5), and if not, why: the
 * kind its Mac's heartbeat names (`claude: <kind>`, D8) and the Hub's 실행기 준비됨 row explains with the command that
 * fixes it.
 * - `image`: the Office image this container was started from is no longer on the Office VM.
 * - `login`: the member's claude token is missing, or the API refused it (expired or revoked).
 * - `ca`: the API was not reached because of a certificate nobody trusts (no company certificate on a TLS-inspecting
 *   network).
 * - `network`: the API was not reached otherwise.
 * - `limit`, `billing`: the account's own refusal.
 * - `not_ready`: the image's claude cannot run Office roles (missing, not answering, or the VM's docker is not reached).
 */
export type ContainerRunnerKind = Exclude<ClaudeReach, "ok"> | "image";

type DockerRun = (args: string[], timeoutMs?: number, maxBytes?: number) => Promise<CommandResult>;

/** How long an answered login check holds before it is made again: a token revoked meanwhile shows at the latest
 * then, or at the first run it fails (D9). */
export const LOGIN_CHECK_TTL_MS = 6 * 60 * 60 * 1000;
/** How long an answer that is not `ok` (network, company certificate, limit, billing, a refused token) holds while
 * the token, certificate and claude stay the same: a turn can take up to `PROBE_TIMEOUT_MS`, and the claim tick asks
 * every `CLAIM_MS`, so without it the turn would run back to back and hold up the Office's other checks
 * (container-office-followups E3). A new token or certificate is asked at once. */
export const NOT_OK_RECHECK_MS = 60 * 1000;

/** This container's id, from the files docker mounts into it (its hostname may have been set to anything). */
export function selfContainerId(mountinfo: string): string | null {
  return /\/containers\/([0-9a-f]{64})\//.exec(mountinfo)?.[1] ?? null;
}

/**
 * Whether the image this container was started from is still on the Office VM's docker, under the reference it was
 * started with: `missing` once docker says it has no such image (removed or untagged), `unreached` when docker does
 * not answer about this container or that image (a timeout, a daemon error), `unknown` when this container cannot
 * tell which it is.
 */
export async function officeImageState(run: DockerRun, id: string | null): Promise<"present" | "missing" | "unreached" | "unknown"> {
  if (id === null) return "unknown";
  const self = await run(["container", "inspect", id, "--format", "{{.Config.Image}}"], 10000);
  const reference = self.stdout.trim();
  if (self.exitCode !== 0 || self.error || !reference) return "unreached";
  const image = await run(["image", "inspect", reference, "--format", "{{.Id}}"], 10000);
  if (image.exitCode === 0 && !image.error) return "present";
  // Only docker's own answer that the image is not there is a missing image; anything else says nothing about it.
  return !image.error && !image.timedOut && /no such image/i.test(`${image.stderr}${image.stdout}`) ? "missing" : "unreached";
}

export type ContainerRunnerDeps = {
  /** Today's runner discovery (the team Office's shared one). */
  catalog: () => Promise<RunnerCatalog>;
  now: () => number;
  /** Where the probe's claude runs: the image user's home (CONTAINER_HOME), the volume the token and logins are in. */
  home?: string;
  files?: ContainerFiles;
  /** The Office VM's docker; default the image's docker on the mounted socket. */
  docker?: () => { run: DockerRun; dispose: () => void };
  /** This process's mounts; default /proc/self/mountinfo. */
  mountinfo?: () => string;
  probe?: (binary: string, home: string) => Promise<ClaudeReach>;
  /** Stops a login turn under way (the Office is stopping). */
  abort?: AbortSignal;
};

/**
 * The check the team Office makes in its image, besides its repos' runner check: null when claude can run, else
 * why not, the first that holds: the image, the token file, the image's claude in today's discovery, then a short
 * turn against the real API (`probeClaudeLogin`). That turn is made again only when its answer may have changed: the
 * token, the company certificate or the claude changed, or its answer is older than `LOGIN_CHECK_TTL_MS` (`ok`, D9)
 * or `NOT_OK_RECHECK_MS` (any other answer).
 */
export function createContainerRunnerCheck(d: ContainerRunnerDeps): () => Promise<ContainerRunnerKind | null> {
  // The image's user's home, as the install line's check has it: the team service's own HOME is its data folder's.
  const home = d.home ?? CONTAINER_HOME;
  const files = d.files ?? CONTAINER_FILES;
  const docker = d.docker ?? (() => dockerClient(CONTAINER_DOCKER_SOCKET));
  const mountinfo = d.mountinfo ?? (() => readFileSync("/proc/self/mountinfo", "utf8"));
  const probe = d.probe ?? ((binary: string, at: string) => probeClaudeLogin(binary, at, { abort: d.abort }));
  let last: { key: string; reach: ClaudeReach; at: number } | null = null;
  return async () => {
    let id: string | null = null;
    try {
      id = selfContainerId(mountinfo());
    } catch {
      id = null;
    }
    const client = docker();
    let image: Awaited<ReturnType<typeof officeImageState>>;
    try {
      image = await officeImageState(client.run, id);
    } finally {
      client.dispose();
    }
    if (image === "missing") return "image";
    if (image === "unreached") return "not_ready";
    const token = readClaudeToken(files);
    if (token === null) return "login";
    const install = (await d.catalog()).installs.claude;
    if (!usable(install) || !install.path || !install.sha256) return "not_ready";
    const key = digest([digest(token), digest(companyCertificates(files).join("\n")), install.sha256].join("\n"));
    if (!last || last.key !== key || d.now() - last.at >= (last.reach === "ok" ? LOGIN_CHECK_TTL_MS : NOT_OK_RECHECK_MS))
      last = { key, reach: await probe(install.path, home), at: d.now() };
    return last.reach === "ok" ? null : last.reach;
  };
}
