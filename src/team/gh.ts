import { accessSync, constants, statSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { fail } from "../cli/project.ts";
import { runCommand } from "../runners/command.ts";
import { inOfficeContainer, toolContainerEnv } from "../runtime/container.ts";

const HOST = /^[a-z0-9.-]+(:\d{1,5})?$/;
const TIMEOUT_MS = 10000;
const MAX_BYTES = 64 * 1024;

/** The Git host of a `normalizeRemote` value (`host/path`). Only a plain
 * lowercase host with an optional port is accepted, since it goes to `gh`. */
export function remoteHost(remote: string): string {
  const host = remote.split("/")[0];
  if (!HOST.test(host))
    fail("INVALID", "That remote does not name a Git host that gh can check.");
  return host;
}

export type GhResult =
  | { ok: true }
  | { ok: false; reason: "missing" | "logged-out" | "timeout"; hint: string };

/** The first executable `name` on `pathEnv`, for the host tools (gh, git) that run with the person's own
 * PATH. A relative entry (`.`, `bin`) is skipped: it would resolve against whatever folder the tool is run in,
 * which for a Story Task is a checkout of the repo's own files. */
export function findOnPath(pathEnv: string, name: string): string | null {
  for (const dir of pathEnv.split(":").filter(Boolean)) {
    if (!isAbsolute(dir)) continue;
    const candidate = join(dir, name);
    try {
      if (!statSync(candidate).isFile()) continue;
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      // not here, or not executable: keep scanning
    }
  }
  return null;
}

/** What fixes gh's login in the Office image (office-in-container D8, D30): the Mac has no terminal into the
 * container, and the install line logs gh in to the member's Git hosts there again (D25). */
export const GH_RERUN_INSTALL = "허브의 내 Mac 화면(/mac)에서 설치 명령을 복사해 Mac 터미널에서 다시 실행하세요.";

/** Whether the user's `gh` is logged in to `host`, from `gh auth status
 * --hostname`. `gh` runs with only HOME, PATH and LANG, so a GH_TOKEN or
 * GITHUB_TOKEN in Office's own environment is never used or leaked, and its
 * output is not kept: it can name the account. In the Office image (`container`,
 * default `inOfficeContainer()`) the hint says to run the install line again,
 * never `gh auth login` at a terminal. */
export async function ghStatus(
  host: string,
  o: {
    pathEnv: string;
    home: string;
    timeoutMs?: number;
    run?: typeof runCommand;
    container?: boolean;
  },
): Promise<GhResult> {
  const login = `gh auth login --hostname ${host}`;
  const container = o.container ?? inOfficeContainer();
  const gh = findOnPath(o.pathEnv, "gh");
  if (!gh)
    return {
      ok: false,
      reason: "missing",
      hint: container
        ? `Office 이미지에 gh(GitHub CLI)가 없습니다. ${GH_RERUN_INSTALL}`
        : `gh(GitHub CLI)가 설치되어 있지 않습니다. 설치 후 터미널에서 실행하세요: ${login}`,
    };
  const result = await (o.run ?? runCommand)(
    gh,
    ["auth", "status", "--hostname", host],
    {
      timeoutMs: o.timeoutMs ?? TIMEOUT_MS,
      maxBytes: MAX_BYTES,
      env: { HOME: o.home, PATH: o.pathEnv, LANG: "C", ...toolContainerEnv() },
    },
  );
  if (result.timedOut)
    return {
      ok: false,
      reason: "timeout",
      hint: container
        ? `${host}의 gh 로그인 확인이 제한 시간 안에 끝나지 않았습니다. 네트워크를 확인하고, 계속되면 ${GH_RERUN_INSTALL}`
        : `${host}의 gh 로그인 확인이 제한 시간 안에 끝나지 않았습니다. 네트워크를 확인하거나 터미널에서 실행하세요: ${login}`,
    };
  if (result.exitCode === 0) return { ok: true };
  return {
    ok: false,
    reason: "logged-out",
    hint: container
      ? `gh가 ${host}에 로그인되어 있지 않습니다. ${GH_RERUN_INSTALL}`
      : `gh가 ${host}에 로그인되어 있지 않습니다. 터미널에서 실행하세요: ${login}`,
  };
}
