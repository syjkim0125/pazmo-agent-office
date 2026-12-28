import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { getCACertificates, setDefaultCACertificates } from "node:tls";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fail } from "../cli/project.ts";
import { forgetGitAuthors } from "./git-authors.ts";

/**
 * The team Office in its image (docs/stories/office-in-container.md): Office, claude, git and gh run in a container on
 * the Mac's Office VM, never with the Mac's own tools or settings (E8). deploy/office/Dockerfile sets the marker; the
 * container's home (`CONTAINER_HOME`) is the Office's data volume, so the Office data, the gh login, git's settings and
 * the files below all live there and nowhere else.
 *
 * `CONTAINER_SECRETS` holds what the install line puts in the volume for this Mac (T4): the member's claude token
 * (H1, mode 600, read for each claude process and never put in an argument, a log or the Office's own environment, E9)
 * and the Mac's company certificate (D1). The Office makes the certificate bundle beside them for git and gh.
 */
export const CONTAINER_MARKER = "PAZMO_OFFICE_CONTAINER";
export const CONTAINER_HOME = "/home/node";
export const CONTAINER_SECRETS = join(CONTAINER_HOME, ".pazmo-office");
export type ContainerFiles = {
  /** The member's claude token (`claude setup-token`), one line, mode 600. */
  claudeToken: string;
  /** The Mac's company certificate(s), PEM; absent where the network inspects no TLS. */
  companyCa: string;
  /** The image's public roots and the company certificate, made by `prepareContainerCa`, for git and gh. */
  caBundle: string;
};
export const CONTAINER_FILES: ContainerFiles = {
  claudeToken: join(CONTAINER_SECRETS, "claude-oauth-token"),
  companyCa: join(CONTAINER_SECRETS, "company-ca.pem"),
  caBundle: join(CONTAINER_SECRETS, "ca-bundle.pem"),
};
/**
 * tracker-records-kit-plans (H8): the member's tracker token in the Office data volume, one line, mode 600. T5's
 * `tracker login` writes it and `mac disconnect` / `uninstall` remove it; only the recording run reads it (T3, T4).
 */
export const CONTAINER_TRACKER_TOKEN = join(CONTAINER_SECRETS, "tracker-token");
/**
 * What stands beside it is named by this, and goes with it: a token on its way there (written first, or checked before it
 * takes the place) and the address each was given for (src/team/tracker-address.ts).
 */
export const TRACKER_TOKEN_TEMP = ".tracker-token.";
/** Where gh keeps its login in the image: with no keyring there, gh writes the token to this file. */
export const CONTAINER_GH_HOSTS = join(CONTAINER_HOME, ".config", "gh", "hosts.yml");
/** The public roots the image ships (Debian ca-certificates). */
export const SYSTEM_CA_BUNDLE = "/etc/ssl/certs/ca-certificates.crt";
/** The Office VM's docker daemon, as the container gets it: the sandbox of every Task runs there (Unchanged). */
// /run, not /var/run: that is a link in the image, and Office takes no path through a link.
export const CONTAINER_DOCKER_SOCKET = "/run/docker.sock";
export const CONTAINER_DOCKER = "/usr/local/bin/docker";
/** The qualified Linux codex exec-server the sandbox runs (EXEC_SERVER_SHA256), put in the image. */
export const CONTAINER_EXECUTOR = "/usr/local/lib/pazmo-office/codex-exec-server";
/**
 * The engines of the kit's scanner (gitleaks and opengrep at the versions @pazmo/cli 0.1.3 pins), put in the image
 * as `<platform>/{gitleaks,VERSION,opengrep,opengrep.VERSION}`, the layout that scanner reads under `~/.pazmo/bin`.
 * A kit session's home links to it (src/team/kit-session.ts), so the scanner finds them with no download.
 */
export const CONTAINER_SCAN_ENGINES = "/usr/local/lib/pazmo-office/scan-engines";
/** Where the image's programs are; the only PATH the Office's tools get. */
export const CONTAINER_PATH = "/usr/local/bin:/usr/bin:/bin";

/** Whether this process runs in the Office image. */
export function inOfficeContainer(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[CONTAINER_MARKER] === "1";
}

/** A file of ours as it must be: a regular file (no link) this user owns, of at most `max` bytes, that `private`
 * files keep from group and others. Null otherwise. */
function ownFile(path: string, max: number, privateFile: boolean): Buffer | null {
  try {
    const s = lstatSync(path);
    if (!s.isFile() || s.size > max) return null;
    if (typeof process.getuid === "function" && s.uid !== process.getuid()) return null;
    if (privateFile && (s.mode & 0o077) !== 0) return null;
    return readFileSync(path);
  } catch {
    return null;
  }
}

/** The member's claude token, or null when there is none that can be used (missing, readable by others, not one
 * line). Its value is never said: a caller that cannot use it says only that. */
export function readClaudeToken(files: Pick<ContainerFiles, "claudeToken"> = CONTAINER_FILES): string | null {
  const bytes = ownFile(files.claudeToken, 4096, true);
  if (!bytes) return null;
  const token = bytes.toString("utf8").trim();
  return /^[\x21-\x7e]{16,4000}$/.test(token) ? token : null;
}

const PEM = /-----BEGIN CERTIFICATE-----\r?\n[A-Za-z0-9+/=\r\n]+-----END CERTIFICATE-----/g;
/** The certificates of the company certificate file, each a PEM block; empty when there is none that can be used. */
export function companyCertificates(files: Pick<ContainerFiles, "companyCa"> = CONTAINER_FILES): string[] {
  const bytes = ownFile(files.companyCa, 1024 * 1024, false);
  return bytes ? (bytes.toString("utf8").match(PEM) ?? []) : [];
}

/**
 * What every claude the Office starts in the image gets beside its profile: the company certificate for its API
 * calls (D1), and, for a run against the real API (`auth`), the member's token. A fixture run (the local
 * qualification endpoint) never gets the token. Empty outside the image.
 */
export function claudeContainerEnv(
  o: { auth: boolean; env?: NodeJS.ProcessEnv; files?: ContainerFiles } = { auth: true },
): Record<string, string> {
  if (!inOfficeContainer(o.env)) return {};
  const files = o.files ?? CONTAINER_FILES;
  const out: Record<string, string> = {};
  if (companyCertificates(files).length) out.NODE_EXTRA_CA_CERTS = files.companyCa;
  if (o.auth) {
    const token = readClaudeToken(files);
    if (token) out.CLAUDE_CODE_OAUTH_TOKEN = token;
  }
  return out;
}

const BUNDLE_VARIABLES = ["GIT_SSL_CAINFO", "SSL_CERT_FILE"] as const;
/** What git and gh get in the image beside HOME, PATH and LANG: the bundle with the company certificate, when there
 * is one (`GIT_SSL_CAINFO` for git's https, `SSL_CERT_FILE` for gh). Empty outside the image. */
export function toolContainerEnv(o: { env?: NodeJS.ProcessEnv; files?: ContainerFiles } = {}): Record<string, string> {
  if (!inOfficeContainer(o.env)) return {};
  const files = o.files ?? CONTAINER_FILES;
  if (!ownFile(files.caBundle, 8 * 1024 * 1024, false)) return {};
  return { GIT_SSL_CAINFO: files.caBundle, SSL_CERT_FILE: files.caBundle };
}

/**
 * Makes the certificate bundle git and gh use from the image's public roots and the company certificate, or removes
 * it when there is no company certificate (they then use the public roots alone); and has this process trust the
 * company certificate too (its Hub calls), and every node it starts (`NODE_EXTRA_CA_CERTS`). Returns how many
 * company certificates there are. Nothing outside the image.
 */
export function prepareContainerCa(
  o: { env?: NodeJS.ProcessEnv; files?: ContainerFiles; systemBundle?: string; trust?: boolean } = {},
): number {
  const env = o.env ?? process.env;
  if (!inOfficeContainer(env)) return 0;
  const files = o.files ?? CONTAINER_FILES;
  // Taken before the file is read: a certificate written meanwhile is a change the next look finds.
  const key = caFileKey(files.companyCa);
  const certificates = companyCertificates(files);
  if (o.trust !== false) trusted = { env, files, ...(o.systemBundle ? { systemBundle: o.systemBundle } : {}), key };
  if (!certificates.length) {
    rmSync(files.caBundle, { force: true });
    if (o.trust !== false) {
      for (const name of [...BUNDLE_VARIABLES, "NODE_EXTRA_CA_CERTS"])
        if (env[name] === files.caBundle || env[name] === files.companyCa) delete env[name];
      // A company certificate this process trusted before (or read from NODE_EXTRA_CA_CERTS at its start) is trusted
      // no more.
      if (publicRoots || getCACertificates("extra").length) setDefaultCACertificates(rootsBeforeCompany());
    }
    return 0;
  }
  const roots = readFileSync(o.systemBundle ?? SYSTEM_CA_BUNDLE, "utf8");
  const dir = join(files.caBundle, "..");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const temp = join(dir, `.ca-bundle.${randomUUID()}.tmp`);
  writeFileSync(temp, `${roots.trimEnd()}\n${certificates.join("\n")}\n`, { mode: 0o644, flag: "wx" });
  renameSync(temp, files.caBundle);
  if (o.trust !== false) {
    // A gh or git this process starts with its own environment (`gh auth login` at the terminal) finds them too.
    for (const name of BUNDLE_VARIABLES) env[name] = files.caBundle;
    env.NODE_EXTRA_CA_CERTS = files.companyCa;
    setDefaultCACertificates([...rootsBeforeCompany(), ...certificates]);
  }
  return certificates.length;
}

/** What this process trusts by `prepareContainerCa`, and the company certificate file as it was then. */
let trusted: { env: NodeJS.ProcessEnv; files: ContainerFiles; systemBundle?: string; key: string } | null = null;
/** This process's roots before any company certificate was added: Node's default ones less those of
 * NODE_EXTRA_CA_CERTS (the company certificate file as it was when this process started). */
let publicRoots: string[] | null = null;
function rootsBeforeCompany(): string[] {
  if (!publicRoots) {
    const extra = new Set(getCACertificates("extra"));
    publicRoots = getCACertificates("default").filter((certificate) => !extra.has(certificate));
  }
  return publicRoots;
}
function caFileKey(path: string): string {
  const s = lstatSync(path, { throwIfNoEntry: false });
  return s ? `${s.ino}:${s.size}:${s.mtimeMs}:${s.ctimeMs}` : "none";
}

/**
 * A process that trusts the company certificate (`prepareContainerCa`) and lives on, the team Office's service, looks
 * at its file again before a Hub call: the install line run again writes the Mac's certificates now (`container ca`, in
 * a container of its own) and keeps the running Office, which would otherwise call the Hub with the certificates it
 * started with, fail TLS behind the company's inspection, and show as off on /mac. A changed file is trusted again as
 * at the start (this process, the bundle and the variables its programs get). Nothing outside the image.
 */
export function refreshContainerTrust(): void {
  if (!trusted || caFileKey(trusted.files.companyCa) === trusted.key) return;
  prepareContainerCa({ env: trusted.env, files: trusted.files, ...(trusted.systemBundle ? { systemBundle: trusted.systemBundle } : {}) });
}

/** What `mac disconnect` and `uninstall` say they removed from the data volume (`forgetContainerLogins`). */
export const LOGINS_REMOVED = "Office 데이터에서 claude와 GitHub 로그인, 트래커 토큰, 커밋 작성자를 지웠습니다";
/** The commit author keys the install line puts in the data volume's git (D29); `forgetContainerLogins` removes them. */
const AUTHOR_KEYS = ["user.name", "user.email"] as const;

/**
 * Removes the member's logins from the data volume (docs/stories/office-in-container.md, Personal data): the claude
 * token, gh's login, the tracker token (tracker-records-kit-plans H8, T5) and the commit author the install line put in
 * git's global settings (D29, H8: `user.name` and
 * `user.email` of `~/.gitconfig`, each removed by git itself so that the rest of that file, gh's credential helper among
 * it, stays; and the ones per GitHub address, src/runtime/git-authors.ts). A link is removed as a link, never followed. Says which were there; nothing of them is read. A git that
 * cannot remove the author fails with GIT_FAILED once the token and the gh login are gone.
 */
export function forgetContainerLogins(
  o: { files?: Pick<ContainerFiles, "claudeToken">; ghHosts?: string; trackerToken?: string; home?: string; pathEnv?: string } = {},
): { claude: boolean; github: boolean; tracker: boolean; author: boolean } {
  const gone = (path: string): boolean => {
    const there = lstatSync(path, { throwIfNoEntry: false }) !== undefined;
    rmSync(path, { force: true });
    return there;
  };
  const claude = gone((o.files ?? CONTAINER_FILES).claudeToken);
  const github = gone(o.ghHosts ?? CONTAINER_GH_HOSTS);
  const trackerToken = o.trackerToken ?? CONTAINER_TRACKER_TOKEN;
  const tracker = gone(trackerToken);
  // One a cut-off `container tracker-login` was still checking (src/team/tracker-token.ts) goes with it, and so do the
  // addresses the person agreed to (easy-tracker-setup E12).
  if (existsSync(dirname(trackerToken)))
    for (const name of readdirSync(dirname(trackerToken))) if (name.startsWith(TRACKER_TOKEN_TEMP)) gone(join(dirname(trackerToken), name));
  const home = o.home ?? CONTAINER_HOME;
  let author = false;
  for (const key of AUTHOR_KEYS) {
    // The child's PATH finds git (the image's, absolute entries only); 5 is git's "no such key", already absent.
    const unset = spawnSync("git", ["config", "--global", "--unset-all", key], {
      cwd: home,
      env: { HOME: home, PATH: o.pathEnv ?? CONTAINER_PATH, LANG: "C" },
      stdio: "ignore",
      timeout: 10000,
    });
    if (unset.status === 0) author = true;
    else if (unset.status !== 5)
      fail("GIT_FAILED", `Office 데이터의 git 설정에서 커밋 작성자(${key})를 지우지 못했습니다. 다시 실행하세요.`);
  }
  if (forgetGitAuthors({ home, pathEnv: o.pathEnv ?? CONTAINER_PATH })) author = true;
  return { claude, github, tracker, author };
}
