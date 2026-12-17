import { spawn } from "node:child_process";
import type { StdioOptions } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join } from "node:path";
import { dataRoot, fail, locate, OfficeError, packageRoot } from "./project.ts";
import { machinePreflight, up } from "./launcher.ts";
import { statusTeam as lifecycleStatusTeam, stopTeam as lifecycleStopTeam } from "./lifecycle.ts";
import type { MacRepo } from "../hub/store.ts";
import { printable, readLinkConfig, removeLinkConfig } from "../runtime/hub-link.ts";
import type { HubLinkConfig } from "../runtime/hub-link.ts";
import { runCommand } from "../runners/command.ts";
import type { GitEnv } from "../team/branch.ts";
import { ghStatus, remoteHost } from "../team/gh.ts";
import type { GhResult } from "../team/gh.ts";
import {
  bootoutCommand,
  installLaunchAgent,
  launchAgentState,
  launchLogPath,
  removeLaunchAgent,
  stableNodePath,
} from "../team/launch-agent.ts";
import type { LaunchRun } from "../team/launch-agent.ts";
import {
  defaultMacName,
  hubOrigin,
  macCall,
  macClient,
  pairMac,
  readMacLink,
  removeMacLink,
  rerunCommand,
  WAITING_MAX,
  writeMacLink,
} from "../team/mac.ts";
import type { MacCall, MacLinkFile, MacSetup, MacWaiting } from "../team/mac.ts";
import { LINKED_ELSEWHERE_PROBLEM, reposDir, SYNC_BUSY, syncMacRepos } from "../team/mac-sync.ts";
import type { MacRepoResult } from "../team/mac-sync.ts";
import { macRestartPath } from "../team/mac-watch.ts";
import { readTeam, teamRunning as registryTeamRunning } from "../team/registry.ts";
import { forgetContainerLogins, inOfficeContainer, LOGINS_REMOVED } from "../runtime/container.ts";
import type { TeamRepo } from "../team/registry.ts";

export const MAC_ACTIONS: readonly string[] = ["connect", "status", "disconnect", "restart"];

export type MacCliDeps = {
  call?: MacCall;
  open?: (url: string) => Promise<void>;
  launch?: LaunchRun;
  gh?: (host: string) => Promise<GhResult>;
  ghLogin?: ((host: string) => Promise<void>) | null;
  setupGit?: (host: string) => Promise<boolean>;
  git?: GitEnv;
  home?: string;
  uid?: number;
  node?: string;
  say?: (line: string) => void;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  teamRunning?: (root: string) => boolean;
  stopTeam?: (root: string) => Promise<unknown>;
  upTeam?: (root: string) => Promise<unknown>;
  statusTeam?: (root: string) => Promise<{ status: string }>;
  /** `mac restart`'s check that `up` could start the Office; default `machinePreflight()`. */
  preflight?: () => Promise<unknown>;
  /** Whether this runs in the Office image; default `inOfficeContainer()`. */
  container?: boolean;
  /** `mac disconnect` in the Office image: removes the member's claude and GitHub logins from the data volume;
   * default `forgetContainerLogins()` (the claude token, gh's login, the tracker token and the commit author). */
  forgetLogins?: () => unknown;
};

type HubState = "ok" | "revoked" | "unreachable";
type StatusRepo = { name: string; project: string | null; registered: boolean; linked: boolean };

const OPEN_TIMEOUT_MS = 30000;
const OPEN_MAX_BYTES = 64 * 1024;
// A path launchd could not be given: the LaunchAgent refuses it, so it is left out instead.
const CONTROL = /[\u0000-\u001f\u007f]/;
/** Failures pairMac already words for a person, with the rerun command. */
const WORDED = new Set(["HUB_URL_INVALID", "HUB_TOO_OLD", "MAC_DENIED", "MAC_CODE_EXPIRED"]);
/** What readMacLink throws for a file that is there but cannot be used. */
const LINK_FILE_PROBLEMS = new Set(["MAC_LINK_PERMISSIONS", "MAC_LINK_INVALID"]);

const again = (hub: string): string => `다시 하려면 Mac 터미널에서 실행하세요: ${rerunCommand(hub)}`;
/** A problem line that names the command to run again, once. */
const withRerun = (line: string, hub: string): string => (line.includes(rerunCommand(hub)) ? line : `${line} — ${again(hub)}`);

const fields = (error: unknown) => {
  const e = (typeof error === "object" && error !== null ? error : {}) as { code?: unknown; status?: unknown; message?: unknown };
  return {
    code: typeof e.code === "string" ? e.code : undefined,
    status: typeof e.status === "number" ? e.status : undefined,
    message: typeof e.message === "string" ? e.message : "",
  };
};
const linkFileProblem = (error: unknown): error is OfficeError =>
  error instanceof OfficeError && LINK_FILE_PROBLEMS.has(error.code);

/**
 * A failure to reach or use the Hub as one plain line with the command to run again. Nothing the Hub sent is quoted
 * except its own refusal message (made printable); a network error is named only by its code. pairMac's own refusals
 * (denied, expired, too old, a bad address) already say this and pass through.
 */
export function hubFailure(error: unknown, hub: string): OfficeError {
  if (error instanceof OfficeError && WORDED.has(error.code)) return error;
  const { code, status, message } = fields(error);
  const page = /^HUB_BAD_RESPONSE_(\d{3})$/.exec(message);
  const httpStatus = status ?? (page ? Number(page[1]) : undefined);
  if (code === "HUB_TLS_UNTRUSTED")
    return new OfficeError(
      "HUB_TLS_UNTRUSTED",
      `허브(${hub})의 인증서를 이 Mac이 믿지 못했습니다. 허브 주소가 맞는지, 회사 인증서가 이 Mac에 설치돼 있는지 확인하세요. ${again(hub)}`,
    );
  if (httpStatus !== undefined && httpStatus >= 500)
    return new OfficeError("HUB_NOT_READY", `허브(${hub})가 아직 준비되지 않았습니다(${httpStatus}). 잠시 뒤 ${again(hub)}`);
  if (status !== undefined) {
    const said = printable(message).trim();
    return new OfficeError(code ? printable(code) : `HUB_${status}`, `허브가 거절했습니다${said ? `: ${said}` : ""} — ${again(hub)}`);
  }
  if (page || code === "HUB_BAD_RESPONSE")
    return new OfficeError(
      "HUB_BAD_RESPONSE",
      `허브(${hub})의 답을 이해하지 못했습니다. 허브 주소가 맞는지 확인하고, 계속되면 허브 관리자에게 알리세요. ${again(hub)}`,
    );
  if (error instanceof OfficeError) return error;
  const why = code ?? (/^HUB_[A-Z_]+$/.test(message) ? message : undefined);
  return new OfficeError(
    "HUB_UNREACHABLE",
    `허브(${hub})에 닿지 않습니다${why ? `(${printable(why)})` : ""}. 네트워크와 VPN을 확인하세요. ${again(hub)}`,
  );
}

type Spawn = (
  command: string,
  args: string[],
  options: { stdio: StdioOptions },
) => { once(event: "exit" | "error", listener: (...args: any[]) => void): unknown };

/**
 * `gh auth login` for a Git host, only when a person is at the terminal (stdin is a TTY): it gets the terminal, and
 * the sync asks gh again once it ends. gh's own stdout goes to stderr, so stdout keeps only the JSON result. Null
 * without a terminal (the LaunchAgent, a running Office), so nothing waits on a login nobody can answer.
 */
export function ttyGhLogin(
  stdin: { isTTY?: boolean } = process.stdin,
  spawnFn: Spawn = spawn,
): ((host: string) => Promise<void>) | null {
  if (!stdin.isTTY) return null;
  return (host) =>
    new Promise<void>((resolve, reject) => {
      const child = spawnFn("gh", ["auth", "login", "--hostname", host, "--web", "--git-protocol", "https"], {
        stdio: ["inherit", 2, "inherit"],
      });
      child.once("error", reject);
      child.once("exit", () => resolve());
    });
}

/** The approve page in the person's browser; a failed open only makes pairMac say to open it by hand. */
async function openInBrowser(url: string): Promise<void> {
  const result = await runCommand("/usr/bin/open", [url], {
    timeoutMs: OPEN_TIMEOUT_MS,
    maxBytes: OPEN_MAX_BYTES,
    env: { PATH: "/usr/bin:/bin", HOME: homedir(), LANG: "C" },
  });
  if (result.exitCode !== 0) throw new Error("open failed");
}

const hostGit = (): GitEnv => ({
  home: homedir(),
  pathEnv: process.env.PATH ?? "",
  ...(process.env.SSH_AUTH_SOCK ? { sshAuthSock: process.env.SSH_AUTH_SOCK } : {}),
});

/** `NODE_EXTRA_CA_CERTS` of this run, for the LaunchAgent: only an absolute path launchd can be given. */
function extraCaOf(): string | undefined {
  const value = process.env.NODE_EXTRA_CA_CERTS;
  return value && isAbsolute(value) && !CONTROL.test(value) ? value : undefined;
}

type Env = {
  root: string;
  say: (line: string) => void;
  call: MacCall;
  launch: LaunchRun | undefined;
  home: string;
  uid: number;
};
function envOf(root: string, d: MacCliDeps): Env {
  const sink = d.say ?? ((line: string) => console.error(line));
  return {
    root,
    // A line that cannot be said never stops the command.
    say: (line) => {
      try {
        sink(line);
      } catch {
        // nowhere left to say it
      }
    },
    call: d.call ?? macCall,
    launch: d.launch,
    home: d.home ?? homedir(),
    uid: d.uid ?? process.getuid?.() ?? -1,
  };
}

/** The link file of a registered repo, or null when it has none or it cannot be read. */
function linkOf(entry: TeamRepo, root: string): { dataDir: string; cfg: HubLinkConfig | null } | null {
  try {
    const { dataDir } = locate(entry.project, root);
    return { dataDir, cfg: readLinkConfig(dataDir) };
  } catch {
    return null;
  }
}

/** Whether `cfg` is a link this Mac can use: the person's own (no macId) always; one this Mac minted unless the Hub
 * revoked it or says it is not live (when the Hub answered). */
function usable(cfg: HubLinkConfig | null, macId: string | null, hub: HubState | null, repo?: MacRepo): boolean {
  if (!cfg) return false;
  if (cfg.macId === undefined) return true;
  if (macId === null || cfg.macId !== macId || hub === "revoked") return false;
  if (hub === "ok") return repo !== undefined && repo.linked && cfg.repoId === repo.repoId;
  return true;
}

function nameOf(entry: TeamRepo, cfg: HubLinkConfig | null): string {
  const name = cfg?.repoName;
  return printable(typeof name === "string" && name ? name : basename(entry.project));
}

/** The existing link when it is for this Hub and the Hub still answers it; null means pair. Only a 401 (the Hub ended
 * this Mac) pairs again: pairing revokes this Mac and every repo link it minted, which would cut a running Office's
 * Story link. Any other failure (a 5xx, a router page, a timeout) keeps the file and is the Hub failure, with the
 * command to run again. */
async function reusable(e: Env, hub: string): Promise<MacLinkFile | null> {
  let file: MacLinkFile | null;
  try {
    file = readMacLink(e.root);
  } catch (error) {
    if (!linkFileProblem(error)) throw error;
    e.say("Mac 연결 파일을 쓸 수 없어 새로 연결합니다");
    return null;
  }
  if (!file) return null;
  if (file.hub !== hub) {
    e.say(`이 Mac은 다른 허브(${file.hub})에 연결돼 있었습니다 — ${hub}에 새로 연결합니다`);
    return null;
  }
  try {
    await macClient(file, e.call).repos();
    return file;
  } catch (error) {
    if (fields(error).status !== 401) throw hubFailure(error, hub);
    e.say("허브에서 이 Mac 연결이 해제됐습니다 — 새로 연결합니다");
    return null;
  }
}

/** Beside the installed guide: the sha256 of the SKILL.md this command wrote, so the guide itself starts with its front matter. */
const GUIDE_MARK = ".pazmo-managed";
const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");
const isLink = (path: string): boolean => lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() ?? false;

/** Writes `files` ({name: text}) into `dir` through temp files and renames; every temp file is removed on failure. */
function writeReplacing(dir: string, files: Record<string, string>): void {
  const temps: string[] = [];
  try {
    const staged = Object.entries(files).map(([name, text]) => {
      const tmp = join(dir, `${name}.${randomUUID()}.tmp`);
      temps.push(tmp);
      writeFileSync(tmp, text, { flag: "wx" });
      return [tmp, join(dir, name)] as const;
    });
    for (const [tmp, final] of staged) renameSync(tmp, final);
  } finally {
    for (const tmp of temps) rmSync(tmp, { force: true });
  }
}

/** Claude Code's name for this repository's plugin (claude-plugin-installs-office D8). */
const OFFICE_PLUGIN = "pazmo-office@pazmo-agent-office";
/** The organization's settings file of Claude Code on a Mac (beside the server's, ~/.claude/remote-settings.json). */
const CLAUDE_MANAGED_SETTINGS = "/Library/Application Support/ClaudeCode/managed-settings.json";

/**
 * Whether this Mac's Claude Code has the guide `name` of its pazmo-office plugin in every folder (claude-plugin-installs-
 * office T6, D12), as Claude Code itself keeps it: `~/.claude/plugins/installed_plugins.json` has the plugin for this user
 * (scope `user`, turned on in `~/.claude/settings.json`) or from the organization (scope `managed`), and that installed
 * copy holds `skills/<name>/SKILL.md`; no organization setting turns it off. A plugin of one project does not count.
 * Anything it cannot read counts as no plugin. The install line's and the start script's `plugin_guide` (sh, through
 * osascript: the Mac of a container Office has no node) is the same rule.
 */
export function claudePluginGuide(home: string, name: string, managedSettings: string = CLAUDE_MANAGED_SETTINGS): boolean {
  const read = (path: string): unknown => {
    try {
      return JSON.parse(readFileSync(path, "utf8"));
    } catch {
      return null;
    }
  };
  const turned = (settings: unknown): unknown => {
    const on = (settings as { enabledPlugins?: unknown } | null)?.enabledPlugins;
    return on && typeof on === "object" && Object.prototype.hasOwnProperty.call(on, OFFICE_PLUGIN)
      ? (on as Record<string, unknown>)[OFFICE_PLUGIN]
      : null;
  };
  if ([join(home, ".claude", "remote-settings.json"), managedSettings].some((path) => turned(read(path)) === false)) return false;
  const user = turned(read(join(home, ".claude", "settings.json"))) === true;
  const installed = read(join(home, ".claude", "plugins", "installed_plugins.json")) as { plugins?: Record<string, unknown> } | null;
  const entries = installed?.plugins && typeof installed.plugins === "object" ? installed.plugins[OFFICE_PLUGIN] : undefined;
  if (!Array.isArray(entries)) return false;
  return entries.some((entry: { scope?: unknown; installPath?: unknown } | null) => {
    if (!entry || typeof entry.installPath !== "string" || !entry.installPath.startsWith("/")) return false;
    if (entry.scope !== "managed" && !(entry.scope === "user" && user)) return false;
    // A copy this user cannot search, or a path through a file, is one it cannot read: no plugin.
    try {
      return statSync(join(entry.installPath, "skills", name, "SKILL.md"), { throwIfNoEntry: false })?.isFile() ?? false;
    } catch {
      return false;
    }
  });
}

/**
 * What became of a guide: written, the same already, the PL's kept; and where Claude Code's pazmo-office plugin carries
 * it (E8), ours removed, none there, the PL's kept beside the plugin's, or ours could not be removed.
 */
export type GuideResult = "written" | "kept-user-edit" | "same" | "plugin-removed" | "plugin" | "plugin-kept-user-edit" | "plugin-not-removed";

/**
 * Puts the Hub upload guide where the PL's claude finds it: `<home>/.claude/skills/pazmo-hub-upload/SKILL.md`, byte for
 * byte the repo's skill file (its front matter first), with the sidecar `.pazmo-managed` holding the sha256 of what was
 * written. A SKILL.md whose hash the sidecar holds is ours and is brought up to date; any other (edited, no sidecar, or
 * a symbolic link anywhere below the home) is the PL's and is left untouched. Where Claude Code's pazmo-office plugin
 * carries the guide (claudePluginGuide), none is written and ours is removed.
 */
export function installUploadGuide(home: string, managedSettings?: string): GuideResult {
  return installGuide(home, "pazmo-hub-upload", managedSettings);
}
/** The result approval guide (D48), installed the same way as the upload's. */
export function installFinishGuide(home: string, managedSettings?: string): GuideResult {
  return installGuide(home, "pazmo-hub-finish", managedSettings);
}
function installGuide(home: string, name: "pazmo-hub-upload" | "pazmo-hub-finish", managedSettings?: string): GuideResult {
  const parts = [".claude", "skills", name];
  const dir = join(home, ...parts);
  const target = join(dir, "SKILL.md");
  const mark = join(dir, GUIDE_MARK);
  // Never written through a link: a linked skills folder, guide folder, SKILL.md or sidecar belongs to the PL.
  const paths = [...parts.map((_, i) => join(home, ...parts.slice(0, i + 1))), target, mark];
  const linked = paths.some(isLink);
  const ours = (): boolean => {
    const have = lstatSync(target, { throwIfNoEntry: false });
    if (!have?.isFile()) return false;
    let mine: string | null = null;
    try {
      mine = readFileSync(mark, "utf8").trim();
    } catch {
      // no sidecar: not ours
    }
    return mine === sha256(readFileSync(target, "utf8"));
  };
  if (claudePluginGuide(home, name, managedSettings)) {
    if (linked) return existsSync(target) ? "plugin-kept-user-edit" : "plugin";
    if (!lstatSync(target, { throwIfNoEntry: false })) {
      rmSync(mark, { force: true });
      try {
        rmdirSync(dir);
      } catch {
        // not there, or something else of the PL's is in it
      }
      return "plugin";
    }
    if (!ours()) return "plugin-kept-user-edit";
    try {
      rmSync(target);
      rmSync(mark, { force: true });
    } catch {
      return "plugin-not-removed";
    }
    try {
      rmdirSync(dir);
    } catch {
      // something else of the PL's is in it
    }
    return "plugin-removed";
  }
  if (linked) return "kept-user-edit";
  const body = readFileSync(join(packageRoot, "skills", name, "SKILL.md"), "utf8");
  const have = lstatSync(target, { throwIfNoEntry: false });
  if (have) {
    if (!ours()) return "kept-user-edit";
    if (readFileSync(target, "utf8") === body) return "same";
  }
  mkdirSync(dir, { recursive: true });
  // The sidecar first: if the guide's own rename then fails, a guide that was not there is simply written next time.
  writeReplacing(dir, { [GUIDE_MARK]: `${sha256(body)}\n`, "SKILL.md": body });
  return "written";
}

/** What `mac connect` says of a guide (`label`: claude용 허브 올리기 안내 or claude용 결과 승인 안내), as the install line does. */
function guideLine(label: string, name: string, got: GuideResult): string {
  switch (got) {
    case "written":
      return `${label}를 ~/.claude/skills/${name}에 두었습니다`;
    case "same":
      return `${label}는 이미 최신입니다`;
    case "kept-user-edit":
      return `${label}: 고친 안내가 있어 그대로 둡니다`;
    case "plugin-removed":
      return `${label}는 Claude Code의 pazmo-office 플러그인에 있어 ~/.claude/skills/${name}에서 지웠습니다`;
    case "plugin":
      return `${label}는 Claude Code의 pazmo-office 플러그인에 있습니다`;
    case "plugin-kept-user-edit":
      return `${label}: 고친 안내가 ~/.claude/skills에 있어 두 안내가 함께 보입니다: ~/.claude/skills/${name}/SKILL.md`;
    case "plugin-not-removed":
      return `${label}는 Claude Code의 pazmo-office 플러그인에 있지만 ~/.claude/skills/${name}의 안내를 지우지 못했습니다`;
  }
}

/**
 * Pairs this Mac with `hub` (or keeps a link the Hub still answers), brings the clones and the registry in line
 * while the team Office is stopped, and loads the LaunchAgent that starts the team Office at login (and once now).
 * It does not wait for the Office: the result says where its log is and where to look on the Hub.
 *
 * In the Office image (the install line runs it in the Office container, T4) the container's main process keeps the
 * team Office on, so there is no LaunchAgent; nor a browser to open, nor the Mac's claude to give the Hub guides to
 * (the install line puts them on the Mac from the image, T9).
 */
async function connect(e: Env, options: { hub?: string; name?: string }, d: MacCliDeps) {
  const hub =
    hubOrigin(options.hub) ??
    fail("HUB_URL_INVALID", "허브 주소는 https://호스트 형식이어야 합니다. 경로, 쿼리, 사용자 정보는 넣지 마세요.");
  const container = d.container ?? inOfficeContainer();
  const open = d.open ?? (container ? () => Promise.reject(new Error("no browser in the Office container")) : openInBrowser);
  e.say("[1/3] 허브와 이 Mac 짝짓기");
  let file = await reusable(e, hub);
  if (file) e.say(`이미 이 허브에 연결된 Mac입니다(${file.name}, ${file.memberName}) — 다시 짝짓지 않습니다`);
  else {
    // The Hub keeps the name trimmed; so does this Mac.
    const name = options.name?.trim() || defaultMacName();
    let paired;
    try {
      paired = await pairMac({ hub, name, open, say: e.say, call: e.call, sleep: d.sleep, now: d.now });
    } catch (error) {
      throw hubFailure(error, hub);
    }
    file = {
      version: 1,
      hub,
      macId: paired.macId,
      macToken: paired.macToken,
      memberId: paired.member.id,
      memberName: paired.member.name,
      name,
    };
    writeMacLink(e.root, file);
    file = readMacLink(e.root)!;
    e.say(`허브에서 이 Mac을 허용했습니다(${file.name}, ${file.memberName})`);
  }

  e.say("[2/3] 담당 repo 맞추기");
  const log = launchLogPath(e.root);
  let repos: MacRepoResult[] = [];
  const problems: string[] = [];
  let note: string;
  if ((d.teamRunning ?? registryTeamRunning)(e.root)) {
    // The registry is the running Office's: it brings its repos in line within 5 minutes.
    e.say("팀 Office가 켜져 있어 담당 repo는 켜진 Office가 5분 안에 맞춥니다");
    note = `팀 Office가 이미 켜져 있어 담당 repo는 켜진 Office가 5분 안에 맞춥니다. 허브의 '내 Mac'에서 확인하세요.${container ? "" : ` 기록: ${log}`}`;
    // Its own sync never logs gh in: in the image, the install line run again (after `mac disconnect` removed gh's
    // login, D18) logs in here to the member's Git hosts gh lacks, as the full sync would (D25).
    if (container) problems.push(...(await logInOwnHosts(e, file, hub, d)));
    // The running Office does not try a repo set its last restart could not bring in line for an hour; the install
    // line run again (what that Office's line asks for, a login fixed above) lets its next check (5 minutes) try now.
    rmSync(macRestartPath(e.root), { force: true });
  } else {
    note = container
      ? "Office 컨테이너가 팀 Office를 켭니다. 몇 분 뒤 허브의 '내 Mac'에서 확인하세요."
      : `Office를 켭니다. 처음에는 VM과 이미지를 준비하느라 몇 분 걸립니다. 몇 분 뒤 허브의 '내 Mac'에서 확인하세요. 기록: ${log}`;
    try {
      const synced = await syncMacRepos(
        {
          root: e.root,
          hub,
          macId: file.macId,
          member: { id: file.memberId, name: file.memberName },
          client: macClient(file, e.call),
          git: d.git ?? hostGit(),
          gh: d.gh,
          ghLogin: d.ghLogin === undefined ? ttyGhLogin() : d.ghLogin,
          setupGit: d.setupGit,
          say: e.say,
          container,
        },
        "full",
      );
      repos = synced.repos;
      // Another full sync (the agent's own `up`) is doing it: no rerun needed, the Office starts with its result.
      if (synced.skipped) problems.push(SYNC_BUSY);
    } catch (error) {
      // The pairing stands; the LaunchAgent's own start syncs again.
      const reason = error instanceof OfficeError ? printable(error.message) : hubFailure(error, hub).message;
      const line = withRerun(`담당 repo를 맞추지 못했습니다 — ${reason}`, hub);
      e.say(line);
      problems.push(line);
    }
    // Re-running cannot fix a repo the Hub keeps linked elsewhere: its line says what does.
    for (const repo of repos)
      if (repo.problem) problems.push(repo.problem.endsWith(LINKED_ELSEWHERE_PROBLEM) ? repo.problem : withRerun(repo.problem, hub));
  }

  if (container) {
    e.say("[3/3] Office 컨테이너가 팀 Office를 켜 둡니다");
    e.say(note);
    return { connected: true, member: file.memberName, mac: file.name, repos, problems, office: "container", note };
  }
  e.say("[3/3] 로그인할 때 Office 자동 실행 등록");
  const extraCa = extraCaOf();
  try {
    const agent = await installLaunchAgent({
      home: e.home,
      uid: e.uid,
      node: d.node ?? stableNodePath(process.execPath),
      cli: join(packageRoot, "bin", "pazmo-office.mjs"),
      root: e.root,
      ...(extraCa ? { extraCa } : {}),
      run: e.launch,
      sleep: d.sleep,
    });
    // Left loaded: reloading it would stop an Office start it may still be running.
    if (agent === "kept") e.say("로그인할 때 Office 자동 실행은 이미 등록돼 있습니다 — 다시 등록하지 않습니다");
  } catch (error) {
    if (!(error instanceof OfficeError) || error.code !== "LAUNCHD_FAILED") throw error;
    fail(
      "LAUNCHD_FAILED",
      `로그인할 때 Office를 켜는 자동 실행을 등록하지 못했습니다(${printable(error.message)}). 파일은 남아 있어 다음 로그인 때 다시 시도됩니다. ${again(hub)}`,
    );
  }
  try {
    e.say(guideLine("claude용 허브 올리기 안내", "pazmo-hub-upload", installUploadGuide(e.home)));
  } catch (error) {
    // The pairing stands; the guide is also printed by `team upload --guide`.
    e.say(`claude용 허브 올리기 안내를 두지 못했습니다(${printable(error instanceof Error ? error.message : String(error))}). pazmo-office team upload --guide로 볼 수 있습니다`);
  }
  try {
    e.say(guideLine("claude용 결과 승인 안내", "pazmo-hub-finish", installFinishGuide(e.home)));
  } catch (error) {
    // The pairing stands; the guide is also printed by `team finish --guide`.
    e.say(`claude용 결과 승인 안내를 두지 못했습니다(${printable(error instanceof Error ? error.message : String(error))}). pazmo-office team finish --guide로 볼 수 있습니다`);
  }
  e.say(note);
  return { connected: true, member: file.memberName, mac: file.name, repos, problems, launchAgent: "loaded", log, note };
}

/**
 * `mac connect` in the Office image while the team Office already runs: gh logged in to each Git host of the repos
 * this Mac's member owns on the hub that gh is not logged in to, through `ghLogin` (the browser code, or QA's token,
 * as `GitHub 로그인` does it, D25). The running Office checks gh before it claims, so this is what lets it take that
 * host's work again. Changes no registry, folder or link; starts no Office. A host still not logged in, or a hub that
 * cannot say the repos, is a problem line with the command to run again.
 */
async function logInOwnHosts(e: Env, file: MacLinkFile, hub: string, d: MacCliDeps): Promise<string[]> {
  const problem = (line: string): string[] => {
    const said = withRerun(line, hub);
    e.say(said);
    return [said];
  };
  let owned: MacRepo[];
  try {
    owned = await macClient(file, e.call).repos();
  } catch (error) {
    return problem(`담당 repo의 GitHub 로그인을 확인하지 못했습니다 — ${hubFailure(error, hub).message}`);
  }
  const hosts: string[] = [];
  for (const { remote } of owned) {
    try {
      const host = remoteHost(remote);
      if (!hosts.includes(host)) hosts.push(host);
    } catch {
      // A remote naming no host gh can take: the running Office says so for its repo.
    }
  }
  const git = d.git ?? hostGit();
  const gh = d.gh ?? ((host: string) => ghStatus(host, { pathEnv: git.pathEnv, home: git.home, container: true }));
  const ask = async (host: string): Promise<GhResult> => {
    try {
      return await gh(host);
    } catch {
      return { ok: false, reason: "logged-out", hint: "" };
    }
  };
  const login = d.ghLogin === undefined ? ttyGhLogin() : d.ghLogin;
  const problems: string[] = [];
  for (const host of hosts) {
    let status = await ask(host);
    if (status.ok) continue;
    if (status.reason !== "missing" && login) {
      try {
        await login(host);
      } catch {
        // A login that could not finish is one that did not help; gh is asked again either way.
      }
      status = await ask(host);
    }
    if (!status.ok)
      problems.push(...problem(`GitHub(${host}) 로그인이 되어 있지 않아 팀 Office가 이 호스트의 담당 repo 일을 가져가지 않습니다`));
  }
  return problems;
}

/** What this Mac is connected to and what it runs. A link file that cannot be used is reported, not thrown. */
async function macStatus(e: Env, d: MacCliDeps) {
  let file: MacLinkFile | null = null;
  let problem: string | undefined;
  try {
    file = readMacLink(e.root);
  } catch (error) {
    if (!linkFileProblem(error)) throw error;
    problem = error.message;
  }
  const launchAgent = await launchAgentState({ home: e.home, uid: e.uid, run: e.launch });
  const team = (await (d.statusTeam ?? lifecycleStatusTeam)(e.root)).status;
  const registered = readTeam(e.root).repos;
  const local = (entry: TeamRepo, macId: string | null, hub: HubState | null): StatusRepo => {
    const found = linkOf(entry, e.root);
    return {
      name: nameOf(entry, found?.cfg ?? null),
      project: entry.project,
      registered: true,
      linked: usable(found?.cfg ?? null, macId, hub),
    };
  };
  if (!file)
    return {
      connected: false,
      ...(problem ? { problem } : {}),
      repos: registered.map((entry) => local(entry, null, null)),
      launchAgent,
      team,
    };

  let hubState: HubState = "ok";
  let owned: MacRepo[] = [];
  try {
    owned = await macClient(file, e.call).repos();
  } catch (error) {
    hubState = fields(error).status === 401 ? "revoked" : "unreachable";
    problem =
      hubState === "revoked"
        ? `허브에서 이 Mac 연결이 해제됐습니다. ${again(file.hub)}`
        : `허브(${file.hub})에 닿지 않아 담당 repo와 연결을 확인하지 못했습니다(${printable(fields(error).code ?? "HUB_UNREACHABLE")}). 네트워크와 VPN을 확인하세요`;
  }
  const repos: StatusRepo[] =
    hubState === "ok"
      ? [
          ...owned.map((repo): StatusRepo => {
            const entry = registered.find((r) => r.remote === repo.remote);
            const found = entry ? linkOf(entry, e.root) : null;
            return {
              name: printable(repo.name),
              project: entry?.project ?? null,
              registered: entry !== undefined,
              linked: usable(found?.cfg ?? null, file.macId, "ok", repo),
            };
          }),
          // Registered repos the member does not own (or no longer owns).
          ...registered.filter((entry) => !owned.some((repo) => repo.remote === entry.remote)).map((entry) => local(entry, file.macId, "ok")),
        ]
      : registered.map((entry) => local(entry, file.macId, hubState));
  return {
    connected: true,
    hub: file.hub,
    member: file.memberName,
    mac: file.name,
    hubState,
    repos,
    launchAgent,
    team,
    ...(problem ? { problem } : {}),
  };
}

const SETUP_WORD: Record<MacSetup["rows"][number]["state"], string> = { pass: "통과", wait: "아직", checking: "확인 중" };

/**
 * The lines of the Mac's `mac status` (claude-plugin-installs-office T1, D1): the four rows of the setup check, each
 * "<row>: 통과" or "<row>: 아직: <why>" (확인 중 likewise) as /mac words them, the install line under a row that running it
 * fixes, then the Office version line when the Hub gives one. A passing row adds nothing to 통과, so no Mac name goes
 * in; the hub's address is the only other thing named.
 */
export function setupLines(hub: string, setup: MacSetup): string {
  const lines = [`허브 ${hub}의 설치 확인`];
  // tracker-records-kit-plans T5: the 작업 기록 연결됨 row after the four, on a hub with a tracker server; its pass
  // names the tracker user.
  for (const row of [...setup.rows, ...(setup.tracker ? [setup.tracker] : [])]) {
    lines.push(row.state === "pass" ? (row.key === "tracker" ? row.text : `${row.label}: 통과`) : `${row.label}: ${SETUP_WORD[row.state]}: ${row.text}`);
    if (row.state !== "pass" && row.command) lines.push(`  ${row.command}`);
  }
  if (setup.version) lines.push(setup.version);
  return `${lines.join("\n")}\n`;
}

/** Why the Hub did not give the setup check, in one line that says what to do; nothing the Hub sent is quoted but its
 * own refusal message, and a network error is named only by its code. */
function setupFailure(error: unknown, hub: string): OfficeError {
  const { code, status, message } = fields(error);
  const page = /^HUB_BAD_RESPONSE_(\d{3})$/.exec(message);
  const httpStatus = status ?? (page ? Number(page[1]) : undefined);
  if (status === 401)
    return new OfficeError("MAC_REVOKED", `허브(${hub})에서 이 Mac 연결이 해제됐습니다. 다시 연결하려면 Mac 터미널에서 실행하세요: ${rerunCommand(hub)}`);
  // A Hub from before the route answers 404 (claude-plugin-installs-office D1).
  if (status === 404)
    return new OfficeError("HUB_TOO_OLD", `허브(${hub})가 Mac에 설치 확인을 알려 주지 않는 버전입니다. 허브의 /mac 화면에서 확인하세요.`);
  if (httpStatus !== undefined && httpStatus >= 500)
    return new OfficeError("HUB_NOT_READY", `허브(${hub})가 아직 준비되지 않았습니다(${httpStatus}). 잠시 뒤 다시 보세요.`);
  if (status !== undefined) {
    const said = printable(message).trim();
    return new OfficeError(code ? printable(code) : `HUB_${status}`, `허브가 설치 확인을 거절했습니다${said ? `: ${said}` : ""}`);
  }
  if (page || code === "HUB_BAD_RESPONSE")
    return new OfficeError("HUB_BAD_RESPONSE", `허브(${hub})의 설치 확인 답을 이해하지 못했습니다. 허브의 /mac 화면에서 확인하세요.`);
  if (code === "HUB_TLS_UNTRUSTED")
    return new OfficeError(
      "HUB_TLS_UNTRUSTED",
      `허브(${hub})의 인증서를 Office가 믿지 못해 설치 확인을 받지 못했습니다. 허브 주소가 맞는지, 회사 인증서가 이 Mac에 설치돼 있는지 확인하세요.`,
    );
  const why = code ?? (/^HUB_[A-Z_]+$/.test(message) ? message : undefined);
  return new OfficeError(
    "HUB_UNREACHABLE",
    `허브(${hub})에 닿지 않아 설치 확인을 받지 못했습니다${why ? `(${printable(why)})` : ""}. 네트워크와 VPN을 확인한 뒤 다시 보세요.`,
  );
}

/**
 * `container mac-status`, what the Mac's `~/.pazmo/bin/pazmo-office mac status` runs on the Office's data (in the Office
 * container, or one of its own when the Office is off): the setup check the Hub gives this Mac's member, asked with the
 * Mac token in mac-link.json, as `setupLines` words it. Changes nothing, here or on the Hub.
 */
export async function macSetupStatus(options: { dataDir?: string }, d: { call?: MacCall } = {}): Promise<string> {
  const file = readMacLink(dataRoot(options.dataDir));
  if (!file)
    fail("MAC_NOT_CONNECTED", "이 Mac은 아직 허브에 연결되지 않았습니다. 허브의 /mac 화면에 있는 설치 명령을 Mac 터미널에서 실행하세요.");
  let setup: MacSetup;
  try {
    setup = await macClient(file, d.call ?? macCall).setup();
  } catch (error) {
    throw setupFailure(error, file.hub);
  }
  return setupLines(file.hub, setup);
}

/**
 * my-turn-on-hub E2: what waits on this Mac's member on the Hub, as their board's 확인할 것 lists it, in lines a person
 * reads: `허브에서 기다리는 것 N건:`, then one line per item `· <word> — <title> (<repo or Story #N>), <waited> — <url>`.
 * Nothing waits: no lines at all (E3). Asked with the Mac token in mac-link.json; changes nothing, here or on the Hub.
 */
export async function macWaitingLines(options: { dataDir?: string }, d: { call?: MacCall } = {}): Promise<string> {
  const file = readMacLink(dataRoot(options.dataDir));
  if (!file) fail("MAC_NOT_CONNECTED", "이 Mac은 아직 허브에 연결되지 않았습니다.");
  const { items, total } = await macClient(file, d.call ?? macCall).waiting();
  return waitingLines(items, total);
}
/**
 * `macWaitingLines`'s words for the items (none: the empty string). `total`: how many the Hub listed; when it is more
 * than WAITING_MAX, the header still says all of them and the last line counts the ones not listed, with the board's
 * address, so the lines stay at most WAITING_MAX + 1 (the plugin hook's limit).
 */
export function waitingLines(items: MacWaiting[], total = items.length): string {
  if (!items.length) return "";
  const where = (w: MacWaiting) => (w.repo !== null ? ` (${w.repo})` : w.story !== null ? ` (Story #${w.story})` : "");
  const cut = total > items.length || items.length > WAITING_MAX;
  const shown = cut ? items.slice(0, WAITING_MAX - 1) : items;
  const lines = shown.map((w) => `· ${w.word} — ${w.title}${where(w)}, ${w.waited} — ${w.url}`);
  if (cut) lines.push(`· 그 밖에 ${Math.max(total, items.length) - shown.length}건 — ${new URL(items[0].url).origin}/`);
  return `허브에서 기다리는 것 ${Math.max(total, items.length)}건:\n${lines.join("\n")}\n`;
}

/**
 * Stops the team Office (a running Task refuses it and nothing changes), takes the LaunchAgent down, revokes this
 * Mac on the Hub, and deletes the link files this Mac wrote and mac-link.json. The registry and the clones stay.
 * A Hub that cannot be reached is no reason to keep the Mac connected here: the person revokes it on /mac.
 *
 * In the Office image (docs/stories/office-in-container.md, T8) there is no LaunchAgent: the Mac's own
 * `~/.pazmo/bin/pazmo-office mac disconnect` runs this in a container of its own on the data volume, then removes the
 * Office container and the Mac's login-time start. Here the member's claude and GitHub logins and the commit author
 * (D29, H8) also leave the volume (Personal data), connected or not.
 */
async function disconnect(e: Env, d: MacCliDeps) {
  const container = d.container ?? inOfficeContainer();
  const forget = () => {
    if (!container) return {};
    (d.forgetLogins ?? (() => forgetContainerLogins()))();
    e.say(LOGINS_REMOVED);
    return { loginsRemoved: true as const };
  };
  let file: MacLinkFile | null = null;
  let unreadable = false;
  try {
    file = readMacLink(e.root);
  } catch (error) {
    if (!linkFileProblem(error)) throw error;
    unreadable = true;
  }
  // The restart-loop guard of this Mac's Office: left, it would hold back a reconnect's restart for up to an hour.
  const dropGuard = () => rmSync(macRestartPath(e.root), { force: true });
  /** Takes the agent down; when launchd keeps it (a bootout it did not take), says so with what to do, and returns
   * that line: until logout the job would run `up --team` every half hour. */
  const dropAgent = async (): Promise<string | null> => {
    if (container) return null;
    if ((await removeLaunchAgent({ home: e.home, uid: e.uid, run: e.launch, sleep: d.sleep })) === "removed") return null;
    const line = `로그인할 때 Office 자동 실행 파일은 지웠지만 launchd가 아직 붙들고 있어, 로그아웃할 때까지 30분마다 Office를 켤 수 있습니다 — 로그아웃했다가 다시 로그인하거나 터미널에서 실행하세요: ${bootoutCommand(e.uid)}`;
    e.say(line);
    return line;
  };
  if (!file && !unreadable) {
    // Not connected: only an agent and a guard an earlier run may have left go.
    const agentLeft = await dropAgent();
    dropGuard();
    return {
      disconnected: true,
      hubRevoked: false,
      ...forget(),
      ...(agentLeft ? { launchAgent: "still-loaded", note: agentLeft } : {}),
    };
  }

  e.say("팀 Office를 멈춥니다");
  await (d.stopTeam ?? lifecycleStopTeam)(e.root);
  // In the image the logins and the commit author go before anything of the connection: a git that cannot remove the
  // author (GIT_FAILED) then stops with the Mac still connected, and the rerun the Mac's command asks for takes this
  // same path, revoke included, instead of finding no link and reporting a Hub it never asked (D32).
  const forgotten = forget();
  if (!container) e.say("로그인할 때 Office 자동 실행을 지웁니다");
  const agentLeft = await dropAgent();
  let hubRevoked = false;
  if (file)
    try {
      await macClient(file, e.call).revoke();
      hubRevoked = true;
    } catch (error) {
      // A 401: the Hub already ended this Mac (revoked on the web).
      hubRevoked = fields(error).status === 401;
    }
  if (hubRevoked) e.say("허브에서 이 Mac 연결을 해제했습니다");

  // The link files this Mac wrote; with an unreadable mac-link.json, every one a Mac wrote. The person's own stay.
  let entries: TeamRepo[] = [];
  try {
    entries = readTeam(e.root).repos;
  } catch (error) {
    e.say(`팀 Office 등록을 읽지 못해 repo 연결 파일은 그대로 두었습니다 — ${printable(error instanceof Error ? error.message : String(error))}`);
  }
  for (const entry of entries) {
    const found = linkOf(entry, e.root);
    const macId = found?.cfg?.macId;
    if (found && typeof macId === "string" && (file ? macId === file.macId : true))
      try {
        removeLinkConfig(found.dataDir);
      } catch {
        // A file that cannot be removed is refused by the Hub once this Mac is revoked.
      }
  }
  removeMacLink(e.root);
  dropGuard();

  const result: {
    disconnected: true;
    hubRevoked: boolean;
    clonesKept: string;
    loginsRemoved?: true;
    launchAgent?: "still-loaded";
    note?: string;
  } = {
    disconnected: true,
    hubRevoked,
    clonesKept: reposDir(e.root),
    ...forgotten,
  };
  const notes: string[] = [];
  if (!hubRevoked) {
    const page = file ? `${file.hub}/mac` : "허브의 /mac";
    const removed = container
      ? "Office의 연결 파일과 로그인, 커밋 작성자는 지웠습니다."
      : agentLeft
        ? "이 Mac의 연결 파일은 지웠습니다."
        : "이 Mac의 연결 파일과 자동 실행은 지웠습니다.";
    const line = file
      ? `허브에 닿지 않아 허브에서는 이 Mac을 해제하지 못했습니다. ${removed} ${page} 화면에서 이 Mac을 해제하세요.`
      : `Mac 연결 파일을 읽을 수 없어 허브에서는 이 Mac을 해제하지 못했습니다. ${removed} ${page} 화면에서 이 Mac을 해제하세요.`;
    e.say(line);
    notes.push(line);
  }
  if (agentLeft) {
    result.launchAgent = "still-loaded";
    notes.push(agentLeft);
  }
  if (notes.length) result.note = notes.join(" ");
  return result;
}

/** `mac restart`: what the team Office runs to restart itself for a changed repo set. First the checks of `up` that
 * need no VM (colima and docker installed, a logged-in runner): when they fail, the running Office is left on (it
 * waits, limited, until the person logs in) rather than stopped for a start that cannot happen. Then stop (a running
 * Task refuses it, and nothing starts), then the same start as `up --team --no-open`, with no prompt. */
async function restart(e: Env, d: MacCliDeps) {
  try {
    await (d.preflight ?? (() => machinePreflight()))();
  } catch (error) {
    if (!(error instanceof OfficeError)) throw error;
    const line = `팀 Office를 다시 켤 수 없는 상태라 멈추지 않고 켜진 채로 둡니다 — ${printable(error.message)}`;
    e.say(line);
    fail(error.code, line);
  }
  e.say("팀 Office를 멈춥니다");
  await (d.stopTeam ?? lifecycleStopTeam)(e.root);
  e.say("팀 Office를 다시 켭니다");
  return (d.upTeam ?? ((root: string) => up({ engine: "team", open: false, dataDir: root })))(e.root);
}

/** `pazmo-office mac connect|status|disconnect|restart`. The platform check for connect and restart is the CLI's. */
export async function macCommand(
  action: string,
  options: { hub?: string; name?: string; dataDir?: string },
  deps: MacCliDeps = {},
): Promise<unknown> {
  if (!MAC_ACTIONS.includes(action)) return fail("ARGUMENT", "mac needs an action: connect, status, disconnect or restart.");
  const e = envOf(dataRoot(options.dataDir), deps);
  if (action === "connect") return connect(e, options, deps);
  if (action === "status") return macStatus(e, deps);
  if (action === "disconnect") return disconnect(e, deps);
  return restart(e, deps);
}
