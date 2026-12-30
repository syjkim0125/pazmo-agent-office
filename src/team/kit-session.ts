/**
 * The Office's kit session runner (hub-story-runs-on-kit T6): one repo's share of a kit plan runs as one claude
 * session of the Hub's kit (pazmo-story-to-dev), turn by turn, each turn in a fresh container beside the Office.
 *
 * - The kit comes from the Hub by commit (`GET /api/link/story/kit-files`, D12) and is kept at
 *   `<root>/team/kit/<commit>/`; a share keeps the kit its plan started with (D15).
 * - `prepare` makes the share's folder `<root>/team/kit-sessions/<shareId>/`: `work/` a repo of its own on the share's
 *   base branch (fetched with the person's git login, origin set to the repo's address; the kit makes its own branch
 *   in it), `prev/<folder>/` the tree of each earlier accepted share at its accepted commit (D2), `home/` the session's
 *   claude home, which keeps the session between turns, `state.json` the Office's own record (never mounted).
 * - `runTurn` starts, per turn, an internal docker network, an allow-list HTTPS proxy on it (D3, `kit-proxy.cjs`) and
 *   the kit container from the Office's own image: read-only root, no capabilities, the kit read-only at /kit, the
 *   work copy read-write at /work/<folder>, earlier repos read-only at /prev, the session home read-write, no docker
 *   socket and no GitHub login or token (D2). Before the turn, claude's own hook listing must hold only the kit's hooks;
 *   then claude runs `/pazmo-story-to-dev:story <request>` (first turn) or `--resume` with the PL's message, with
 *   `bypassPermissions` and only the kit plugin and builtins (D9). The turn's assistant messages (its last, and the ones
 *   before it in order) and the stage read from the kit's files (D5) come back, with a time limit and a reason the PL can read on failure.
 * - The kit's scanner (`npx @pazmo/cli scan`, its story skill) looks for its engines under `~/.pazmo/bin/<platform>/`
 *   and downloads them when they are missing, which the allow-list refuses (H2). Before each turn the session home's
 *   `.pazmo/bin/<platform>` is a link to the image's own engines (CONTAINER_SCAN_ENGINES, kit-flow-followups D3), and
 *   the kit's /tmp lets programs run (the scanner copies gitleaks there to run it, kit-flow-followups D4).
 * - Every turn ends by removing its containers and network; the session folder stays. `cleanup` removes what a turn
 *   of the share left behind (an Office stopped mid-turn).
 *
 * The Office's role runs refuse any hook and any plugin skill (claude-profile.ts, D29/D40); a kit session has its own
 * profile and its own checks instead: hooks pass only when they are the kit's own (its hooks/hooks.json), both in the
 * listing before the turn and as events in the turn's stream. Runner discovery never loads the kit (it is only ever
 * given to a kit session's claude with --plugin-dir), so its hook block judges the Office's claude as before.
 */
import { randomUUID } from "node:crypto";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";
import { OfficeError, fail } from "../cli/project.ts";
import { KIT_PLUGIN_NAME, checkKitFiles, kitVersionOf } from "../hub/kit.ts";
import { KIT_PLAN_LIMITS, KIT_REPORT_DOC_PATH } from "../hub/kit-plan-protocol.ts";
import type { KitDoc, KitEarlierShare, KitProgressStage, KitReportStage, KitShareRecord } from "../hub/kit-plan-protocol.ts";
import { isHookEvent } from "../runners/claude-profile.ts";
import type { CommandResult } from "../runners/command.ts";
import { repoFolders } from "../runners/team-planning.ts";
import {
  CONTAINER_FILES,
  CONTAINER_HOME,
  CONTAINER_SCAN_ENGINES,
  companyCertificates,
  inOfficeContainer,
  readClaudeToken,
} from "../runtime/container.ts";
import { officeVmDaemon } from "../runtime/qa-settings.ts";
import { officeNames } from "./office-image.ts";

/** How claude names the kit given with --plugin-dir. */
export const KIT_PLUGIN_SOURCE = `${KIT_PLUGIN_NAME}@inline`;
/** The kit's command a session starts with: the plugin's own name, so no other `story` can take it. */
export const KIT_STORY_COMMAND = `/${KIT_PLUGIN_NAME}:story`;
export const KIT_MOUNT = "/kit";
const SESSION_MOUNT = "/kit-session";
const CA_MOUNT = "/kit-ca";
const WORK_ROOT = "/work";
const PREV_ROOT = "/prev";
const EXPORT_MOUNT = "/kit-out";
const IMPORT_MOUNT = "/kit-in";
/** The ref a base bundle carries (branch.ts KIT_BASE_REF; this file runs no host git). */
const KIT_BASE_BUNDLE_REF = "refs/pazmo/base";
/** Writing a bundle of the work copy's whole history: ten minutes, as a clone. */
const EXPORT_MS = 600_000;
const CLAUDE = "/usr/local/bin/claude";
const PROXY_ALIAS = "kit-proxy";
const PROXY_PORT = 3128;
/** H2: the Claude API and the npm registry; the repo's own Git host is added per share. Claude's other traffic
 * (telemetry, error reports, update checks) is turned off in the container instead. */
export const KIT_ALLOWED_HOSTS = ["api.anthropic.com", "registry.npmjs.org"] as const;
/** A turn may plan, build, run QA and a review: two hours, unless the caller says otherwise. */
export const KIT_TURN_MS = 2 * 60 * 60 * 1000;
/** How often a running turn's files are read for its progress (E4). */
export const KIT_PROGRESS_MS = 20_000;
/**
 * tracker-records-kit-plans T7: how often a running turn's time so far is written to the share's state, so a turn
 * the Office does not live to finish still counts the time it ran (up to this much is lost).
 */
export const KIT_WORK_SAVE_MS = 60_000;
const LISTING_MS = 60_000;
/** One stream line (a large tool result) may be this long; a longer one stops the turn. */
const LINE_MAX = 16 * 1024 * 1024;
const KIT_MAX_FILES = 2000;
const KIT_MAX_BYTES = 20 * 1024 * 1024;
const SHA = /^[0-9a-f]{40}$/;
const SHARE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
/** A kit file's path: plain segments (`.` and `..` are refused apart), as the Hub serves them. */
const KIT_PATH = /^[A-Za-z0-9._@+-]{1,128}(?:\/[A-Za-z0-9._@+-]{1,128}){0,31}$/;
/** Words a token goes by; none may be in a kit container's configuration. */
const TOKEN_NAMES = ["CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "GH_TOKEN", "GITHUB_TOKEN", "GH_ENTERPRISE_TOKEN", "GITHUB_ENTERPRISE_TOKEN"];
const PROXY_SCRIPT = readFileSync(new URL("./kit-proxy.cjs", import.meta.url), "utf8");

export type KitDocker = {
  run(args: string[], timeoutMs?: number, maxBytes?: number, signal?: AbortSignal): Promise<CommandResult>;
  /** A docker client process (`exec -i ...`); `extra` goes into the client's environment only. */
  spawn(args: string[], extra?: Record<string, string>): ChildProcessWithoutNullStreams;
};
/** The host git a share's folder needs, with the person's own git login (never handed to the kit). */
export type KitGit = {
  /** A repo of its own at `target` on `baseBranch` of the share's repo, origin set; returns the base commit. */
  workCopy(repo: { id: string; name: string; baseBranch: string }, target: string): Promise<string>;
  /** The files of an earlier share's repo at its accepted commit, written into `target`. */
  earlierTree(earlier: KitEarlierShare, target: string): Promise<void>;
};
export type KitSessionConfig = {
  /** The canonical data root: `<root>/team/kit` and `<root>/team/kit-sessions` live there. */
  root: string;
  docker: KitDocker;
  /** The Hub's answer to `GET /api/link/story/kit-files?commit=`. */
  kitFiles(commit: string): Promise<unknown>;
  git: KitGit;
  /** The Git host(s) of the share's repo (`remoteHost`), added to the allow-list (D3). */
  gitHosts(share: KitShareRecord): string[];
  /** The commit author the kit commits as: the person's own at the share's repo (the Office's git settings). */
  author(share: KitShareRecord): Promise<{ name: string; email: string } | null>;
  /** The member's claude token; default the Office data's (`readClaudeToken`). */
  token?: () => string | null;
  /** The company certificate and the bundle with it, as text; default the Office data's. */
  ca?: () => { companyCa: string | null; bundle: string | null };
  model?: string;
  effort?: string;
  timeoutMs?: number;
  /** How often a running turn's files are read for its progress; default KIT_PROGRESS_MS. */
  progressMs?: number;
  /** How often a running turn's time so far is kept (T7); default KIT_WORK_SAVE_MS. */
  workSaveMs?: number;
  /** The clock a turn's run time is measured with (T7); default Date.now. */
  now?: () => number;
  /** The folder the Office's data volume is mounted at; default the image's home. */
  volumeRoot?: string;
  /** The image's scanner engines, the same path in the Office's container and in the kit's; default CONTAINER_SCAN_ENGINES. */
  scanEngines?: string;
  env?: NodeJS.ProcessEnv;
  log?: (line: string) => void;
};

/** What `prepare` keeps for a share: the Office's own record, outside every mount. */
export type KitSessionState = {
  version: 1;
  shareId: string;
  kit: { version: string; commit: string };
  repo: { id: string; name: string; folder: string };
  base: string;
  sessionId: string;
  /** Set once claude has started the session (its init named it). */
  started: boolean;
  /** `docs/stories/*.md` of the work copy when the share started, by path and size. */
  baseline: string[];
  earlier: { folder: string; name: string; commit: string }[];
  /**
   * `KitShareRecord.restarts` when the folder was made (S6c, kit-flow-followups D10); absent in a folder made before:
   * 0. A share the Hub has since started over on another executor is a new session, so a folder for another count is
   * not used.
   */
  restarts?: number;
  /**
   * tracker-records-kit-plans T7 (E5, H1): the seconds the share's kit turns have run in this session, summed (each
   * turn's claude run, from its start to its end; conflict fixes, retries and turns that failed included), kept while
   * a turn runs (KIT_WORK_SAVE_MS). Absent in a folder made before T7: the sum is not known.
   */
  workSeconds?: number;
};

/** One turn's outcome. `ended` is a turn claude finished normally; `reason` says in the PL's words why not. */
export type KitTurnResult = {
  ended: boolean;
  /** The kit's last message of the turn, verbatim (empty when it said nothing). */
  message: string;
  /** The kit's messages of the turn before its last, in order, each verbatim (S1a); absent or empty when none. */
  before?: string[];
  /** What the Office itself sent the kit this turn (the first request), else null. */
  request: string | null;
  /** D5, read from the kit's files after the turn; `failed` when the turn did not end normally. */
  stage: KitReportStage;
  plan: KitDoc | null;
  review: KitDoc | null;
  /** The branch the work copy is on and its head commit, read from the work copy's files. */
  branch: string | null;
  commit: string | null;
  code: string | null;
  reason: string | null;
};

const folderRe = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;

// ---------- The kit cache

/** The kit at `commit`, from the cache or the Hub: its folder. The Hub's files are checked as the Hub checked them
 * (D11) before the folder is put in place, and kept read-only. */
export async function cacheKit(
  root: string,
  kit: { version: string; commit: string },
  kitFiles: (commit: string) => Promise<unknown>,
): Promise<string> {
  if (!SHA.test(kit.commit)) fail("KIT_INVALID", "kit 커밋이 40자리 16진수가 아닙니다.");
  const base = join(root, "team", "kit");
  const dir = join(base, kit.commit);
  const marker = join(dir, ".pazmo-kit.json");
  if (existsSync(marker)) {
    const kept = JSON.parse(readFileSync(marker, "utf8"));
    if (kept?.commit === kit.commit && kept?.version === kit.version) return dir;
    fail("KIT_INVALID", `저장한 kit ${kit.commit.slice(0, 7)}의 버전이 허브의 것과 다릅니다.`);
  }
  const answer = (await kitFiles(kit.commit)) as { version?: unknown; commit?: unknown; files?: unknown } | null;
  const files = answer?.files;
  if (!answer || answer.commit !== kit.commit || answer.version !== kit.version || !Array.isArray(files))
    fail("KIT_INVALID", "허브가 보낸 kit가 요청한 커밋·버전이 아닙니다.");
  if (files.length < 1 || files.length > KIT_MAX_FILES) fail("KIT_INVALID", "허브가 보낸 kit의 파일 수가 맞지 않습니다.");
  mkdirSync(base, { recursive: true, mode: 0o700 });
  const temp = join(base, `.tmp-${randomUUID()}`);
  let total = 0;
  try {
    const seen = new Set<string>();
    for (const f of files as { path?: unknown; mode?: unknown; content?: unknown }[]) {
      const path = f?.path;
      if (
        typeof path !== "string" ||
        !KIT_PATH.test(path) ||
        path.split("/").some((s) => s === "." || s === ".." || s === ".git") ||
        path === ".pazmo-kit.json" ||
        seen.has(path.toLowerCase()) ||
        (f.mode !== 0o644 && f.mode !== 0o755) ||
        typeof f.content !== "string" ||
        !/^[A-Za-z0-9+/]*={0,2}$/.test(f.content)
      )
        fail("KIT_INVALID", "허브가 보낸 kit에 읽을 수 없는 파일이 있습니다.");
      seen.add(path.toLowerCase());
      const bytes = Buffer.from(f.content, "base64");
      total += bytes.length;
      if (total > KIT_MAX_BYTES) fail("KIT_INVALID", "허브가 보낸 kit가 너무 큽니다.");
      const file = join(temp, ...path.split("/"));
      mkdirSync(join(file, ".."), { recursive: true, mode: 0o755 });
      writeFileSync(file, bytes, { flag: "wx", mode: f.mode === 0o755 ? 0o555 : 0o444 });
    }
    const problem = checkKitFiles(temp);
    if (problem) fail("KIT_INVALID", `허브가 보낸 kit를 쓸 수 없습니다: ${problem}`);
    if (kitVersionOf(readFileSync(join(temp, ".claude-plugin", "plugin.json"), "utf8")) !== kit.version)
      fail("KIT_INVALID", "허브가 보낸 kit의 plugin.json 버전이 다릅니다.");
    writeFileSync(join(temp, ".pazmo-kit.json"), JSON.stringify({ version: kit.version, commit: kit.commit }) + "\n", {
      flag: "wx",
      mode: 0o444,
    });
    try {
      renameSync(temp, dir);
    } catch (error) {
      // Another turn put the same kit in place meanwhile: that one is used.
      if (!existsSync(marker)) throw error;
    }
  } finally {
    if (existsSync(temp)) {
      makeWritable(temp);
      rmSync(temp, { recursive: true, force: true });
    }
  }
  return dir;
}
function makeWritable(dir: string): void {
  chmodSync(dir, 0o700);
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) makeWritable(p);
    else if (e.isFile()) chmodSync(p, 0o600);
  }
}

// ---------- The kit's hooks, and the checks of a kit session's claude

export type KitHook = { event: string; matcher: string; command: string };

/** The hooks the kit itself declares: `hooks/hooks.json`, and plugin.json's `hooks` (an object, or a path in the kit). */
export function kitHooks(dir: string): KitHook[] {
  const out: KitHook[] = [];
  const add = (spec: unknown) => {
    const hooks = (spec as { hooks?: unknown } | null)?.hooks;
    if (!hooks || typeof hooks !== "object" || Array.isArray(hooks)) return;
    for (const [event, groups] of Object.entries(hooks as Record<string, unknown>)) {
      if (!Array.isArray(groups)) continue;
      for (const g of groups as { matcher?: unknown; hooks?: unknown }[]) {
        const matcher = typeof g?.matcher === "string" ? g.matcher : "";
        if (!Array.isArray(g?.hooks)) continue;
        for (const h of g.hooks as { type?: unknown; command?: unknown }[])
          if (h?.type === "command" && typeof h.command === "string") out.push({ event, matcher, command: h.command });
      }
    }
  };
  const readJson = (rel: string) => {
    const file = join(dir, ...rel.split("/"));
    return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
  };
  add(readJson("hooks/hooks.json"));
  const manifest = readJson(".claude-plugin/plugin.json");
  const declared = manifest?.hooks;
  if (typeof declared === "string") {
    const rel = declared.replace(/^\.\//, "");
    if (KIT_PATH.test(rel) && rel !== "hooks/hooks.json") add(readJson(rel));
  } else if (declared && typeof declared === "object") add(declared);
  return out;
}

/** claude's hook listing of a kit session (`get_hooks_listing`) against the kit's own hooks: null when every listed
 * hook is one of them, else what is not. A missing listing is refused: the hooks would go unjudged. */
export function kitHookListingProblem(listed: unknown, allowed: KitHook[]): string | null {
  if (!Array.isArray(listed)) return "claude가 hook 목록을 알려 주지 않았습니다";
  const foreign = (listed as Record<string, unknown>[]).filter(
    (h) =>
      !(
        h?.source === "pluginHook" &&
        h.pluginName === KIT_PLUGIN_SOURCE &&
        allowed.some(
          (a) => a.event === h.event && a.matcher === (typeof h.matcher === "string" ? h.matcher : "") && a.command === h.commandText,
        )
      ),
  );
  if (!foreign.length) return null;
  const name = (h: Record<string, unknown>) =>
    `${String(h?.event ?? "?").slice(0, 40)} hook (${String(h?.pluginName ?? h?.source ?? "?").slice(0, 80)})`;
  return `kit의 것이 아닌 hook: ${[...new Set(foreign.map(name))].join(", ")}`;
}

/** A hook event in a kit turn's stream: allowed only for an event the kit declares, on a tool its matcher takes. */
export function kitHookEventAllowed(event: unknown, allowed: KitHook[]): boolean {
  const e = event as { hook_event?: unknown; hook_name?: unknown } | null;
  if (typeof e?.hook_event !== "string" || typeof e.hook_name !== "string") return false;
  const hookEvent = e.hook_event;
  const name = e.hook_name;
  const tool = name === hookEvent ? null : name.startsWith(`${hookEvent}:`) ? name.slice(hookEvent.length + 1) : undefined;
  if (tool === undefined) return false;
  return allowed.some((a) => {
    if (a.event !== hookEvent) return false;
    if (a.matcher === "" || a.matcher === "*") return true;
    if (tool === null) return false;
    try {
      return new RegExp(`^(?:${a.matcher})$`).test(tool);
    } catch {
      return a.matcher === tool;
    }
  });
}

/** A kit session's init (D9): builtin tools only and no MCP server; the kit (exactly this one, at /kit, this
 * version) and builtin plugins only; any namespaced skill, command or agent is the kit's; the story command is there;
 * permissions bypassed; the subscription login. Null when it passes, else the stop code and what was wrong. */
export function kitInitProblem(event: unknown, kitVersion: string): { code: string; detail?: string } | null {
  const e = event as Record<string, unknown> | null;
  if (!e || e.type !== "system" || e.subtype !== "init") return { code: "CLAUDE_INIT_MISSING" };
  if (!Array.isArray(e.mcp_servers) || e.mcp_servers.length) return { code: "CLAUDE_MCP_UNEXPECTED" };
  if (!Array.isArray(e.tools) || !e.tools.every((t) => typeof t === "string" && /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(t) && !t.startsWith("mcp__")))
    return { code: "CLAUDE_TOOLS_UNEXPECTED" };
  const plugins = Array.isArray(e.plugins) ? (e.plugins as Record<string, unknown>[]) : null;
  if (!plugins) return { code: "CLAUDE_PLUGIN_UNEXPECTED", detail: "init에 플러그인 목록이 없음" };
  const isKit = (p: Record<string, unknown>) =>
    p?.name === KIT_PLUGIN_NAME && p.source === KIT_PLUGIN_SOURCE && p.path === KIT_MOUNT && p.version === kitVersion;
  const other = plugins.filter((p) => !isKit(p) && !(typeof p?.source === "string" && /^[A-Za-z0-9._-]+@builtin$/.test(p.source)));
  if (other.length || plugins.filter(isKit).length !== 1)
    return {
      code: "CLAUDE_PLUGIN_UNEXPECTED",
      detail: other.length
        ? `kit 밖의 플러그인: ${other.map((p) => String(p?.source ?? p?.name ?? "?").slice(0, 80)).join(", ")}`
        : `kit ${kitVersion}(${KIT_PLUGIN_SOURCE})가 실리지 않음`,
    };
  const names = (key: string) =>
    (Array.isArray(e[key]) ? (e[key] as unknown[]) : []).map((x) =>
      typeof x === "string" ? x : String((x as { name?: unknown })?.name ?? ""),
    );
  const outside = ["skills", "slash_commands", "agents"].flatMap((k) =>
    names(k).filter((n) => n.includes(":") && !n.startsWith(`${KIT_PLUGIN_NAME}:`)),
  );
  if (outside.length) return { code: "CLAUDE_SKILL_UNEXPECTED", detail: [...new Set(outside)].slice(0, 10).join(", ") };
  if (!names("slash_commands").includes(`${KIT_PLUGIN_NAME}:story`)) return { code: "KIT_STORY_MISSING" };
  if (e.permissionMode !== "bypassPermissions") return { code: "KIT_PERMISSION_UNEXPECTED" };
  if (e.apiKeySource !== "none") return { code: "CLAUDE_SUBSCRIPTION_REQUIRED" };
  return null;
}

/** The claude arguments of a kit turn (D9). Session persistence stays on: the next turn resumes it. */
export function kitClaudeArgs(o: { sessionId: string; resume: boolean; model?: string; effort?: string }): string[] {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(o.sessionId)) throw new Error("INVALID_KIT_SESSION");
  if (o.model !== undefined && !/^[A-Za-z0-9][A-Za-z0-9._:\[\]-]{0,127}$/.test(o.model)) throw new Error("INVALID_KIT_SESSION");
  if (o.effort !== undefined && !/^[a-z]{1,16}$/.test(o.effort)) throw new Error("INVALID_KIT_SESSION");
  return [
    ...kitProfileArgs(),
    "--include-hook-events",
    ...(o.model ? ["--model", o.model] : []),
    ...(o.effort ? ["--effort", o.effort] : []),
    ...(o.resume ? ["--resume", o.sessionId] : ["--session-id", o.sessionId]),
  ];
}
function kitProfileArgs(): string[] {
  return [
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    "--strict-mcp-config",
    // No user, project or local settings: the repo's own .claude (hooks, skills, MCP servers) is not loaded.
    "--setting-sources",
    "",
    "--plugin-dir",
    KIT_MOUNT,
    "--permission-mode",
    "bypassPermissions",
  ];
}

// ---------- The first request and the stage

/** The first message of a share's session: the kit's command with the share's line, the whole Story, and each earlier
 * accepted share with its commit and its plan and final review where the kit can read them (E5, D2). */
export function kitFirstRequest(share: KitShareRecord): string {
  const folders = shareFolders(share);
  const lines = [
    `${KIT_STORY_COMMAND} ${share.text}`,
    "",
    `이 요청은 여러 레포에 걸친 Story "${share.plan.title}"의 ${share.position}번째 레포(${share.repo.name}) 몫입니다. 이 레포에서는 위 한 줄의 일을 합니다. 전체 Story:`,
    "",
    share.plan.intent,
  ];
  if (share.earlier.length) {
    lines.push("", "앞 레포에서 수락된 결과가 읽기 전용으로 있습니다(그 커밋의 파일):");
    const reports: string[] = [];
    for (const e of share.earlier) {
      const at = `${PREV_ROOT}/${folders.get(e.repo.id)}`;
      // F6: a share whose final review is the kit's report has no review file; its words come after the list.
      const reported = e.review?.path === KIT_REPORT_DOC_PATH;
      const docs = [
        e.plan ? `계획 ${at}/${e.plan.path}` : null,
        e.review ? (reported ? "최종 리뷰 파일 없음(kit의 보고는 아래)" : `최종 리뷰 ${at}/${e.review.path}`) : null,
      ].filter(Boolean);
      lines.push(`- ${e.position}. ${e.repo.name} (${at}): 커밋 ${e.commit}${docs.length ? `, ${docs.join(", ")}` : ""} — ${e.text}`);
      if (reported) reports.push(`${e.position}. ${e.repo.name}의 kit 보고(최종 리뷰):`, cut(e.review!.text, EARLIER_REPORT_BYTES), "");
    }
    if (reports.length) lines.push("", ...reports.slice(0, -1));
  }
  return lines.join("\n");
}
/** At most this much of an earlier share's kit report goes into a first request (the request's limit is 128 KiB). */
const EARLIER_REPORT_BYTES = 16 * 1024;
function cut(text: string, max: number): string {
  if (Buffer.byteLength(text) <= max) return text;
  let end = max;
  const bytes = Buffer.from(text);
  // Not in the middle of a UTF-8 sequence.
  while (end > 0 && (bytes[end] & 0xc0) === 0x80) end--;
  return `${bytes.subarray(0, end).toString("utf8")}\n(뒤는 줄임: 전체는 허브의 기획 화면에 있습니다)`;
}
function shareFolders(share: KitShareRecord): Map<string, string> {
  return new Map(
    repoFolders([share.repo, ...share.earlier.map((e) => e.repo)].filter((r, i, all) => all.findIndex((x) => x.id === r.id) === i)).map(
      (f) => [f.repoId, f.folder],
    ),
  );
}

/** A regular file of at most `max` bytes under `dir`, not through a link; null when absent. */
function readPlain(dir: string, rel: string, max: number): string | null {
  let at = dir;
  for (const part of rel.split("/")) {
    at = join(at, part);
    const s = lstatSync(at, { throwIfNoEntry: false });
    if (!s) return null;
    if (s.isSymbolicLink()) throw new OfficeError("KIT_FILE_UNREADABLE", `${rel}이 링크입니다.`);
  }
  const s = lstatSync(at);
  if (!s.isFile()) return null;
  if (s.size > max) throw new OfficeError("KIT_FILE_TOO_LARGE", `${rel}이 허브가 받는 크기(${Math.floor(max / 1024)} KiB)를 넘습니다.`);
  return readFileSync(at, "utf8");
}
const statusOf = (text: string): string | null =>
  text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .filter((l) => /^Status:/.test(l))
    .at(-1) ?? null;
const STORY_DOC = /^[A-Za-z0-9][A-Za-z0-9._-]{0,150}\.md$/;
const NOT_PLAN = /\.(?:review|decisions|qa)\.md$/;
function storyDocs(work: string): string[] {
  const dir = join(work, "docs", "stories");
  const s = lstatSync(dir, { throwIfNoEntry: false });
  if (!s?.isDirectory()) return [];
  return readdirSync(dir).filter((n) => STORY_DOC.test(n)).sort();
}
function fingerprint(work: string, name: string): string {
  const s = lstatSync(join(work, "docs", "stories", name));
  return `${name}:${s.size}:${s.mtimeMs}`;
}

/** The work copy's branch and head, from its git files (Office runs no git in a folder the kit has written in). */
export function workHead(work: string): { branch: string | null; commit: string | null } {
  const head = readPlain(work, ".git/HEAD", 4096)?.trim() ?? "";
  if (SHA.test(head)) return { branch: null, commit: head };
  const m = /^ref: refs\/heads\/([A-Za-z0-9][A-Za-z0-9._/-]{0,199})$/.exec(head);
  if (!m || /\.\.|\/\/|\/$|\.lock(\/|$)/.test(m[1])) return { branch: null, commit: null };
  const branch = m[1];
  const loose = readPlain(work, `.git/refs/heads/${branch}`, 4096)?.trim();
  if (loose && SHA.test(loose)) return { branch, commit: loose };
  const packed = readPlain(work, ".git/packed-refs", 16 * 1024 * 1024) ?? "";
  const line = packed.split("\n").find((l) => l.endsWith(` refs/heads/${branch}`));
  const sha = line?.split(" ")[0] ?? "";
  return { branch, commit: SHA.test(sha) ? sha : null };
}

/** What a turn's end adds to the files for F6: the share's base commit, whether the work tree was clean when the turn
 * ended (null when it could not be told), and the kit's last message of the turn. */
export type KitTurnEnd = { base: string; clean: boolean | null; report: string };

/**
 * D5: the stage, from the kit's files in the work copy. The plan is `docs/stories/<slug>.md` of the kit's
 * `story/<slug>` branch, else the one plan file that is new or changed since the share started; its review is
 * `<slug>.review.md`. A review `Status: Accepted` is `accepted`, any other review `review`; a plan `Status: Approved`
 * (also "Approved (small, not asked)") is `building`, any other plan `plan`; no plan yet is `talking`.
 *
 * F6: kit 0.5.x writes no review file for small work (its last step is a short report) nor in its direct lane (no
 * plan file). Given the turn's end, a turn that leaves no review file, no plan awaiting approval (no plan, or a small
 * plan approved), a clean work tree and commits beyond the share's base is the share's final review: `review`, with
 * the kit's report of that turn as its text under KIT_REPORT_DOC_PATH. A medium or large plan approved and building
 * stays `building`: its kit writes a review file when it gets there.
 */
export function readKitStage(work: string, baseline: string[], end?: KitTurnEnd): {
  stage: Exclude<KitReportStage, "failed">;
  plan: KitDoc | null;
  review: KitDoc | null;
  branch: string | null;
  commit: string | null;
} {
  const { branch, commit } = workHead(work);
  let slug: string | null = null;
  const fromBranch = branch?.startsWith("story/") ? branch.slice("story/".length) : null;
  if (fromBranch && STORY_DOC.test(`${fromBranch}.md`) && existsSync(join(work, "docs", "stories", `${fromBranch}.md`)))
    slug = fromBranch;
  else {
    const before = new Set(baseline);
    const changed = storyDocs(work).filter((n) => !NOT_PLAN.test(n) && !before.has(fingerprint(work, n)));
    if (changed.length === 1) slug = changed[0].slice(0, -".md".length);
  }
  if (!slug) {
    if (end && reportedReview({ stage: "talking", plan: null, commit }, end))
      return { stage: "review", plan: null, review: { path: KIT_REPORT_DOC_PATH, text: end.report }, branch, commit };
    return { stage: "talking", plan: null, review: null, branch, commit };
  }
  const planPath = `docs/stories/${slug}.md`;
  const reviewPath = `docs/stories/${slug}.review.md`;
  const planText = readPlain(work, planPath, KIT_PLAN_LIMITS.docBytes);
  const reviewText = readPlain(work, reviewPath, KIT_PLAN_LIMITS.docBytes);
  const plan = planText === null ? null : { path: planPath, text: planText };
  const review = reviewText === null ? null : { path: reviewPath, text: reviewText };
  const stage = review
    ? /^Status:\s*Accepted\b/.test(statusOf(review.text) ?? "")
      ? "accepted"
      : "review"
    : plan
      ? /^Status:\s*Approved\b/.test(statusOf(plan.text) ?? "")
        ? "building"
        : "plan"
      : "talking";
  if (!review && end && reportedReview({ stage, plan, commit }, end))
    return { stage: "review", plan, review: { path: KIT_REPORT_DOC_PATH, text: end.report }, branch, commit };
  return { stage, plan, review, branch, commit };
}
/**
 * E4, while a turn still runs: whether the kit's files show it building, so the share's box says 만들고 확인 before the
 * turn ends (kit 0.5.x builds, checks and writes its final review in one turn). A plan approved (also small work's
 * "Approved (small, not asked)") is building; with no plan file (the kit's direct lane), commits beyond the share's base
 * or changes in the work tree (`dirty`, git in the kit's container) are. A plan awaiting approval, a review file, no
 * change yet, or files that cannot be read now are not: the turn's end reads them again. The kit's words are not read.
 */
export async function readKitProgress(
  work: string,
  baseline: string[],
  base: string,
  dirty: () => Promise<boolean | null>,
): Promise<KitProgressStage | null> {
  let read: ReturnType<typeof readKitStage>;
  try {
    read = readKitStage(work, baseline);
  } catch {
    return null;
  }
  if (read.stage === "building") return "building";
  if (read.stage !== "talking" || read.plan !== null) return null;
  if (read.commit !== null && SHA.test(base) && read.commit !== base) return "building";
  return (await dirty()) === true ? "building" : null;
}
/** F6's rule (see readKitStage). */
function reportedReview(read: { stage: string; plan: KitDoc | null; commit: string | null }, end: KitTurnEnd): boolean {
  const noPlanWaits = read.plan === null || /^Status:\s*Approved\s*\(small\b/.test(statusOf(read.plan.text) ?? "");
  return (
    noPlanWaits &&
    (read.stage === "talking" || read.stage === "building") &&
    end.clean === true &&
    read.commit !== null &&
    SHA.test(end.base) &&
    read.commit !== end.base &&
    end.report.trim() !== ""
  );
}

// ---------- The runner

const good = (r: CommandResult) => r.exitCode === 0 && r.signal === null && !r.timedOut && r.error === null;

export function createKitSessions(c: KitSessionConfig) {
  const env = c.env ?? process.env;
  const volumeRoot = c.volumeRoot ?? CONTAINER_HOME;
  const log = (line: string) => {
    try {
      c.log?.(line);
    } catch {
      // nowhere left to say it
    }
  };
  const sessions = join(c.root, "team", "kit-sessions");
  const shareDir = (shareId: string) => {
    if (!SHARE_ID.test(shareId)) fail("INVALID", "레포 몫 id가 올바르지 않습니다.");
    return join(sessions, shareId);
  };
  const statePath = (shareId: string) => join(shareDir(shareId), "state.json");
  const readState = (shareId: string): KitSessionState | null => {
    const file = statePath(shareId);
    return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as KitSessionState) : null;
  };
  const writeState = (s: KitSessionState) => {
    const file = statePath(s.shareId);
    const temp = `${file}.${randomUUID()}.tmp`;
    writeFileSync(temp, JSON.stringify(s, null, 2) + "\n", { flag: "wx", mode: 0o600 });
    renameSync(temp, file);
  };
  /** The state as it is now with `patch` on it (a running turn writes the started mark and its time apart). */
  const updateState = (shareId: string, patch: (s: KitSessionState) => Partial<KitSessionState>) => {
    const now = readState(shareId);
    if (now) writeState({ ...now, ...patch(now) });
  };
  const clock = c.now ?? Date.now;
  /**
   * T7: the share's kit turn time so far, in whole seconds, for its merge result; null when this Office has no session
   * for the share, or the session started before the Office counted it.
   */
  const workSeconds = (shareId: string): number | null => {
    const w = readState(shareId)?.workSeconds;
    return typeof w === "number" && Number.isSafeInteger(w) && w >= 0 ? w : null;
  };
  /** The data volume's path of a folder of the Office's data (a mount's `volume-subpath`). */
  const subpath = (path: string): string => {
    const real = realpathSync(path);
    const r = relative(realpathSync(volumeRoot), real);
    if (!r || r.startsWith(`..${sep}`) || r === ".." || isAbsolute(r) || r.split(sep).some((p) => !/^[A-Za-z0-9._@+-]+$/.test(p)))
      fail("KIT_MOUNT_INVALID", "kit 세션에 넣을 폴더가 Office 데이터 밖에 있습니다.");
    return r.split(sep).join("/");
  };

  /** The share's folder, its kit and its repos (D2); a second call for the same share keeps what the first made. */
  async function prepare(share: KitShareRecord): Promise<KitSessionState> {
    const dir = shareDir(share.shareId);
    let kept = readState(share.shareId);
    if (kept && (kept.restarts ?? 0) !== (share.restarts ?? 0)) {
      // S6c: the share went to another Office and came back here; this folder is a session that has ended.
      log(`team: kit share ${share.shareId}: its session folder is from before the share started over; made again`);
      await drop(share.shareId);
      kept = null;
    }
    if (kept) {
      if (kept.kit.commit !== share.kit.commit || kept.repo.id !== share.repo.id)
        fail("KIT_SESSION_MISMATCH", "이 레포 몫의 세션 폴더가 다른 kit나 레포로 만들어져 있습니다.");
      await cacheKit(c.root, share.kit, c.kitFiles);
      return kept;
    }
    await cacheKit(c.root, share.kit, c.kitFiles);
    const folders = shareFolders(share);
    // A folder an earlier, unfinished prepare left is made again from nothing.
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(join(dir, "home"), { recursive: true, mode: 0o700 });
    mkdirSync(join(dir, "ca"), { recursive: true, mode: 0o700 });
    mkdirSync(join(dir, "prev"), { recursive: true, mode: 0o700 });
    const work = join(dir, "work");
    const base = await c.git.workCopy(share.repo, work);
    for (const e of share.earlier) {
      if (!SHA.test(e.commit)) fail("KIT_INVALID", `앞 레포 ${e.repo.name}의 수락 커밋이 올바르지 않습니다.`);
      await c.git.earlierTree(e, join(dir, "prev", folders.get(e.repo.id)!));
    }
    const state: KitSessionState = {
      version: 1,
      shareId: share.shareId,
      kit: { version: share.kit.version, commit: share.kit.commit },
      repo: { id: share.repo.id, name: share.repo.name, folder: folders.get(share.repo.id)! },
      base,
      sessionId: randomUUID(),
      started: false,
      baseline: storyDocs(work).map((n) => fingerprint(work, n)),
      earlier: share.earlier.map((e) => ({ folder: folders.get(e.repo.id)!, name: e.repo.name, commit: e.commit })),
      ...(share.restarts ? { restarts: share.restarts } : {}),
      workSeconds: 0,
    };
    writeState(state);
    log(`team: kit share ${share.shareId}: prepared ${share.repo.name} on ${base.slice(0, 7)} with kit ${share.kit.version}`);
    return state;
  }

  const call = async (args: string[], timeout = 30000) => {
    const r = await c.docker.run(args, timeout);
    if (!good(r)) throw new Error(`${args[0]} (${r.exitCode ?? r.signal ?? "unknown"}): ${r.error ?? r.stderr.slice(0, 500)}`);
    return r.stdout.trim();
  };

  /** Removes the containers and networks a share's turns left (by label); its session folder stays. */
  async function cleanup(shareId: string): Promise<string[]> {
    shareDir(shareId);
    const errors: string[] = [];
    const label = `label=pazmo.kit.share=${shareId}`;
    try {
      for (const id of (await call(["ps", "-a", "-q", "--filter", label])).split("\n").filter(Boolean))
        await call(["rm", "--force", id]).catch((e) => errors.push(String(e)));
      for (const id of (await call(["network", "ls", "-q", "--filter", label])).split("\n").filter(Boolean))
        await call(["network", "rm", id]).catch((e) => errors.push(String(e)));
    } catch (error) {
      errors.push(String(error));
    }
    return errors;
  }

  /**
   * One turn of the share. `onProgress` hears, at most once, when the kit's files show it building while the turn
   * still runs (readKitProgress, E4); never after the turn has ended.
   */
  async function runTurn(
    share: KitShareRecord,
    message: string | null,
    signal?: AbortSignal,
    onProgress?: (stage: KitProgressStage) => void,
  ): Promise<KitTurnResult> {
    const out = (code: string, reason: string, extra: Partial<KitTurnResult> = {}): KitTurnResult => ({
      ended: false,
      message: "",
      request: null,
      stage: "failed",
      plan: null,
      review: null,
      branch: null,
      commit: null,
      code,
      reason,
      ...extra,
    });
    // Whatever cannot be read comes back as this turn's failure, for the PL to read and 다시 하기 (not a throw the lane
    // only logs, which would leave the share where it is).
    const why = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 500);
    let state: KitSessionState | null;
    let dir: string;
    try {
      dir = shareDir(share.shareId);
      state = readState(share.shareId);
    } catch (error) {
      if (error instanceof OfficeError) return out(error.code, error.message);
      return out("KIT_STATE_UNREADABLE", `이 레포 몫의 kit 세션 기록을 읽지 못했습니다: ${why(error)}`);
    }
    if (!state) return out("KIT_NOT_PREPARED", "이 레포 몫의 kit 세션이 준비되지 않았습니다. 다시 시도하세요.");
    if (state.kit.commit !== share.kit.commit) return out("KIT_SESSION_MISMATCH", "이 레포 몫의 세션이 다른 kit로 시작했습니다.");
    const opened = state;
    const request = state.started ? null : kitFirstRequest(share);
    const prompt = request ?? message;
    if (!prompt?.trim()) return out("KIT_MESSAGE_MISSING", "kit에 보낼 말이 없습니다.");
    if (Buffer.byteLength(prompt) > 128 * 1024) return out("KIT_MESSAGE_TOO_LARGE", "kit에 보낼 말이 너무 깁니다.");
    if (!c.volumeRoot && !inOfficeContainer(env))
      return out("KIT_NEEDS_CONTAINER", "kit 세션은 컨테이너로 도는 Office에서만 실행됩니다. Office를 컨테이너로 다시 설치하세요.");
    const token = (c.token ?? readClaudeToken)();
    if (!token)
      return out("CLAUDE_TOKEN_MISSING", "이 Mac의 Office에 claude 토큰이 없습니다. 설치 명령을 다시 실행해 claude 토큰을 넣으세요.");
    const kitDir = join(c.root, "team", "kit", share.kit.commit);
    let allowedHooks: KitHook[];
    try {
      allowedHooks = kitHooks(kitDir);
    } catch (error) {
      return out("KIT_HOOKS_UNREADABLE", `kit ${share.kit.version}의 hook 목록을 읽지 못했습니다: ${why(error)}`);
    }
    const turn = randomUUID().replace(/-/g, "").slice(0, 16);
    const name = `${officeNames(env).container}-kit-${turn}`;
    const net = name;
    const proxy = `${name}-proxy`;
    const labels = ["--label", `pazmo.kit.share=${share.shareId}`, "--label", `pazmo.kit.turn=${turn}`];
    const work = join(dir, "work");
    const workDir = `${WORK_ROOT}/${state.repo.folder}`;
    let netMade = false;
    const made: string[] = [];
    let result: KitTurnResult;
    try {
      if (signal?.aborted) throw new KitStop("CANCELLED", "취소했습니다.");
      if ((await call(["info", "--format", "{{.Name}}"])) !== officeVmDaemon(env)) throw new KitStop("WRONG_DAEMON", "Office VM의 docker가 아닙니다.");
      // What an earlier turn of this share left running (an Office restart skips that turn's own clean-up) goes first:
      // two kit containers must never share the work copy and the session.
      const left = await cleanup(share.shareId);
      if (left.length)
        throw new KitStop("KIT_CLEANUP_FAILED", `앞 차례의 kit 컨테이너를 지우지 못했습니다: ${left.join("; ").slice(0, 500)}`);
      const image = await call(["inspect", officeNames(env).container, "--format", "{{.Image}}"]);
      if (!/^sha256:[a-f0-9]{64}$/.test(image)) throw new KitStop("INVALID_IMAGE_ID", "Office 이미지를 찾지 못했습니다.");
      // The scanner's engines from the image (kit-flow-followups D3); no kit container of the share runs now (cleanup
      // above). Without them the turn still runs and the kit's review says what its scan could not check.
      try {
        const linked = linkScanEngines(join(dir, "home"), c.scanEngines ?? CONTAINER_SCAN_ENGINES);
        if (!linked.length) log(`team: kit share ${share.shareId}: turn ${turn} has no scanner engines in the image`);
      } catch (error) {
        log(`team: kit share ${share.shareId}: turn ${turn} could not link the scanner engines (${why(error)})`);
      }
      // The company certificate, for the kit's TLS through the tunnel (the proxy does not open it).
      const ca = (c.ca ?? defaultCa)();
      rmSync(join(dir, "ca"), { recursive: true, force: true });
      mkdirSync(join(dir, "ca"), { recursive: true, mode: 0o700 });
      if (ca.companyCa) writeFileSync(join(dir, "ca", "company-ca.pem"), ca.companyCa, { mode: 0o644 });
      if (ca.bundle) writeFileSync(join(dir, "ca", "ca-bundle.pem"), ca.bundle, { mode: 0o644 });
      const author = await c.author(share);
      if (!author) throw new KitStop("GIT_AUTHOR_MISSING", "커밋 작성자(git user.name·user.email)가 없어 kit가 커밋할 수 없습니다. 설치 명령을 다시 실행하세요.");

      // The network that reaches nothing but the proxy (D3).
      netMade = true;
      await call(["network", "create", "--internal", ...labels, net]);
      const netInfo = JSON.parse(await call(["network", "inspect", net, "--format", "{{json .}}"]));
      if (netInfo?.Internal !== true) throw new KitStop("UNSAFE_CONTAINER_CONFIGURATION", "kit 네트워크가 내부 네트워크가 아닙니다.");
      const hosts = [...new Set([...KIT_ALLOWED_HOSTS, ...c.gitHosts(share).map((h) => h.toLowerCase())])];
      if (!hosts.every((h) => /^[a-z0-9.-]+(?::\d{1,5})?$/.test(h))) throw new KitStop("KIT_HOST_INVALID", "허용 목록의 주소가 올바르지 않습니다.");
      made.push(proxy);
      const proxyId = await call([
        "create", "--name", proxy, ...labels, "--pull", "never", "--network", "bridge", "--read-only", "--user", "1000:1000",
        "--cap-drop", "ALL", "--security-opt", "no-new-privileges:true", "--pids-limit", "64", "--memory", "128m",
        "--memory-swap", "128m", "--cpus", "0.5", "--log-driver", "none", "--entrypoint", "node", image,
        "-e", PROXY_SCRIPT, JSON.stringify(hosts), String(PROXY_PORT),
      ]);
      if (!/^[a-f0-9]{64}$/.test(proxyId)) throw new KitStop("INVALID_CONTAINER_ID", "kit 프록시를 만들지 못했습니다.");
      await call(["network", "connect", "--alias", PROXY_ALIAS, net, proxyId]);
      await call(["start", proxyId]);

      // The kit container.
      const volume = officeNames(env).volume;
      const mounts = [
        { dst: KIT_MOUNT, path: kitDir, ro: true },
        { dst: `${SESSION_MOUNT}`, path: join(dir, "home"), ro: false },
        { dst: CA_MOUNT, path: join(dir, "ca"), ro: true },
        { dst: workDir, path: work, ro: false },
        ...(state.earlier.length ? [{ dst: PREV_ROOT, path: join(dir, "prev"), ro: true }] : []),
      ].map((m) => ({ ...m, sub: subpath(m.path) }));
      const proxyUrl = `http://${PROXY_ALIAS}:${PROXY_PORT}`;
      const envs: Record<string, string> = {
        HOME: SESSION_MOUNT,
        TMPDIR: "/tmp",
        LANG: "C.UTF-8",
        PAZMO_OFFICE_CONTAINER: "0",
        DISABLE_AUTOUPDATER: "1",
        CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
        HTTPS_PROXY: proxyUrl,
        https_proxy: proxyUrl,
        HTTP_PROXY: proxyUrl,
        http_proxy: proxyUrl,
        NO_PROXY: "",
        no_proxy: "",
        GIT_TERMINAL_PROMPT: "0",
        GIT_AUTHOR_NAME: author.name,
        GIT_AUTHOR_EMAIL: author.email,
        GIT_COMMITTER_NAME: author.name,
        GIT_COMMITTER_EMAIL: author.email,
        ...(ca.companyCa ? { NODE_EXTRA_CA_CERTS: `${CA_MOUNT}/company-ca.pem` } : {}),
        ...(ca.bundle ? { GIT_SSL_CAINFO: `${CA_MOUNT}/ca-bundle.pem`, SSL_CERT_FILE: `${CA_MOUNT}/ca-bundle.pem` } : {}),
      };
      made.push(name);
      const handle = await call([
        "create", "--name", name, ...labels, "--pull", "never", "--network", net, "--read-only", "--user", "1000:1000",
        "--cap-drop", "ALL", "--security-opt", "no-new-privileges:true", "--pids-limit", "1024", "--memory", "4g",
        "--memory-swap", "4g", "--cpus", "2", "--log-driver", "none",
        "--tmpfs", "/tmp:rw,exec,nosuid,nodev,size=2g,uid=1000,gid=1000,mode=700",
        ...Object.entries(envs).flatMap(([k, v]) => ["--env", `${k}=${v}`]),
        "--workdir", workDir,
        ...mounts.flatMap((m) => ["--mount", `type=volume,src=${volume},dst=${m.dst},${m.ro ? "readonly," : ""}volume-subpath=${m.sub}`]),
        "--entrypoint", "node", image, "-e", "setInterval(()=>{},1<<30)",
      ]);
      if (!/^[a-f0-9]{64}$/.test(handle)) throw new KitStop("INVALID_CONTAINER_ID", "kit 컨테이너를 만들지 못했습니다.");
      const inspected = JSON.parse(await call(["inspect", handle]))[0];
      const h = inspected?.HostConfig ?? {};
      const hm: { Type?: string; Source?: string; Target?: string; ReadOnly?: boolean; VolumeOptions?: { Subpath?: string } }[] = h.Mounts ?? [];
      const sameMounts =
        hm.length === mounts.length &&
        mounts.every((m) =>
          hm.some((x) => x.Type === "volume" && x.Source === volume && x.Target === m.dst && Boolean(x.ReadOnly) === m.ro && x.VolumeOptions?.Subpath === m.sub),
        );
      const envNames = ((inspected?.Config?.Env ?? []) as string[]).map((e) => e.split("=")[0]);
      if (
        inspected?.Id !== handle ||
        inspected.Image !== image ||
        inspected.Config?.User !== "1000:1000" ||
        inspected.Config?.WorkingDir !== workDir ||
        h.NetworkMode !== net ||
        JSON.stringify(Object.keys(inspected.NetworkSettings?.Networks ?? {})) !== JSON.stringify([net]) ||
        h.ReadonlyRootfs !== true ||
        h.Privileged ||
        JSON.stringify(h.CapDrop) !== '["ALL"]' ||
        (h.CapAdd?.length ?? 0) !== 0 ||
        !h.SecurityOpt?.includes("no-new-privileges:true") ||
        (h.Binds?.length ?? 0) !== 0 ||
        (h.Devices?.length ?? 0) !== 0 ||
        !sameMounts ||
        envNames.some((n) => TOKEN_NAMES.includes(n))
      )
        throw new KitStop("UNSAFE_CONTAINER_CONFIGURATION", "kit 컨테이너 설정이 Office가 만든 것과 다릅니다.");
      await call(["start", handle]);

      // Only the kit's own hooks (listed by claude itself, before any turn).
      const listing = await hookListing(c.docker, handle, workDir, token);
      const hookProblem = kitHookListingProblem(listing, allowedHooks);
      if (hookProblem) throw new KitStop("CLAUDE_HOOK_UNEXPECTED", `kit 세션의 claude에 ${hookProblem}이 걸려 있어 실행하지 않았습니다.`);

      const args = kitClaudeArgs({
        sessionId: state.sessionId,
        resume: state.started,
        ...(c.model ? { model: c.model } : {}),
        ...(c.effort ? { effort: c.effort } : {}),
      });
      const child = c.docker.spawn(
        ["exec", "-i", "--env", "CLAUDE_CODE_OAUTH_TOKEN", "--workdir", workDir, handle, CLAUDE, ...args],
        { CLAUDE_CODE_OAUTH_TOKEN: token },
      );
      // E4: the box says 만들고 확인 while the kit builds, not only once the turn has ended.
      let turnOver = false;
      let told = false;
      let reading: Promise<void> | null = null;
      const poll = onProgress
        ? setInterval(() => {
            if (reading || turnOver || told) return;
            reading = readKitProgress(work, opened.baseline, opened.base, () => workTreeClean(c.docker, handle, true).then((clean) => (clean === null ? null : !clean)))
              .then((stage) => {
                if (!stage || turnOver) return;
                told = true;
                clearInterval(poll!);
                try {
                  onProgress(stage);
                } catch (error) {
                  log(`team: kit share ${share.shareId}: turn ${turn} progress could not be passed on (${why(error)})`);
                }
              })
              .catch(() => {})
              .finally(() => {
                reading = null;
              });
          }, c.progressMs ?? KIT_PROGRESS_MS)
        : null;
      // T7 (E5, H1): the turn's claude run is timed from here to its end, added to the share's sum and kept while it
      // runs, so a turn cut by an Office restart counts what it ran. A session from before T7 has no sum to add to.
      const counted = typeof opened.workSeconds === "number";
      const ranFrom = clock();
      const keepTime = () => {
        if (!counted) return;
        try {
          const ran = Math.max(0, Math.round((clock() - ranFrom) / 1000));
          updateState(share.shareId, () => ({ workSeconds: opened.workSeconds! + ran }));
        } catch (error) {
          log(`team: kit share ${share.shareId}: turn ${turn} could not keep its run time (${why(error)})`);
        }
      };
      const timer = counted ? setInterval(keepTime, c.workSaveMs ?? KIT_WORK_SAVE_MS) : null;
      let run: Awaited<ReturnType<typeof superviseTurn>>;
      try {
        run = await superviseTurn(child, {
          prompt,
          timeoutMs: c.timeoutMs ?? KIT_TURN_MS,
          signal,
          kitVersion: state.kit.version,
          hooks: allowedHooks,
          sessionId: state.sessionId,
          // Recorded the moment claude shows the session, so a turn the Office does not live to finish is resumed (D30),
          // never opened again with the same id.
          onSession: () => {
            if (!opened.started) updateState(share.shareId, () => ({ started: true }));
          },
        });
      } finally {
        if (timer) clearInterval(timer);
        keepTime();
        turnOver = true;
        if (poll) clearInterval(poll);
        await (reading ?? Promise.resolve());
      }
      if (!run.ended) {
        result = out(run.code ?? "KIT_TURN_FAILED", run.reason ?? "kit 세션이 차례를 끝내지 못했습니다.", { message: run.message, before: run.before, request });
      } else {
        // F6 needs to know whether the kit left its work committed: git runs in the kit's own container, never in
        // the Office's (D25).
        const clean = await workTreeClean(c.docker, handle);
        const read = readKitStage(work, state.baseline, { base: state.base, clean, report: run.message });
        result = { ended: true, message: run.message, before: run.before, request, ...read, code: null, reason: null };
        if (Buffer.byteLength(run.message) > KIT_PLAN_LIMITS.kitMessageBytes)
          result = out("KIT_MESSAGE_TOO_LARGE", "kit의 마지막 말이 허브가 받는 크기(128 KiB)를 넘습니다.", { request, ...read, stage: "failed" });
      }
    } catch (error) {
      result =
        error instanceof KitStop
          ? out(error.code, error.message, { request })
          : error instanceof OfficeError
            ? out(error.code, error.message, { request })
            : out("KIT_CONTAINER_FAILED", `kit 컨테이너를 돌리지 못했습니다: ${error instanceof Error ? error.message.slice(0, 500) : String(error)}`, { request });
    } finally {
      const errors: string[] = [];
      for (const container of made.reverse()) await call(["rm", "--force", container]).catch((e) => errors.push(String(e)));
      if (netMade) await call(["network", "rm", net]).catch((e) => errors.push(String(e)));
      if (errors.length) log(`team: kit share ${share.shareId}: turn ${turn} left something behind (${errors.join("; ").slice(0, 500)})`);
    }
    log(`team: kit share ${share.shareId}: turn ${turn} ${result!.ended ? `ended at ${result!.stage}` : `failed (${result!.code})`}`);
    return result!;
  }

  /**
   * The work copy's history up to its HEAD as a git bundle, for the Office to push the accepted share (D7) without
   * running git in a folder the kit has written in (D25): git runs in a container of its own from the Office image,
   * with no network, the work copy read-only and only an empty `out/` writable. Returns the bundle and the kit's
   * branch as the work copy's files name it.
   */
  async function exportHead(shareId: string, signal?: AbortSignal): Promise<{ bundle: string; branch: string | null; commit: string | null; dir: string }> {
    const state = readState(shareId);
    if (!state) fail("KIT_NOT_PREPARED", "이 Mac에 이 레포 몫의 kit 작업 사본이 없습니다. 이 레포 몫을 실행한 Mac의 Office에서 다시 하세요.");
    const dir = shareDir(shareId);
    const work = join(dir, "work");
    const head = workHead(work);
    if (!head.commit) fail("KIT_HEAD_UNREADABLE", "kit 작업 사본의 현재 커밋을 읽지 못했습니다.");
    if (!c.volumeRoot && !inOfficeContainer(env))
      fail("KIT_NEEDS_CONTAINER", "kit 세션은 컨테이너로 도는 Office에서만 실행됩니다. Office를 컨테이너로 다시 설치하세요.");
    const out = join(dir, "out");
    rmSync(out, { recursive: true, force: true });
    mkdirSync(out, { recursive: true, mode: 0o700 });
    if ((await call(["info", "--format", "{{.Name}}"])) !== officeVmDaemon(env)) fail("WRONG_DAEMON", "Office VM의 docker가 아닙니다.");
    const image = await call(["inspect", officeNames(env).container, "--format", "{{.Image}}"]);
    if (!/^sha256:[a-f0-9]{64}$/.test(image)) fail("INVALID_IMAGE_ID", "Office 이미지를 찾지 못했습니다.");
    const volume = officeNames(env).volume;
    const workDir = `${WORK_ROOT}/${state.repo.folder}`;
    const name = `${officeNames(env).container}-kit-export-${randomUUID().replace(/-/g, "").slice(0, 16)}`;
    const r = await c.docker.run(
      [
        "run", "--rm", "--name", name, "--label", `pazmo.kit.share=${shareId}`, "--pull", "never", "--network", "none",
        "--read-only", "--user", "1000:1000", "--cap-drop", "ALL", "--security-opt", "no-new-privileges:true",
        "--pids-limit", "64", "--memory", "1g", "--memory-swap", "1g", "--cpus", "1",
        "--tmpfs", "/tmp:rw,nosuid,nodev,size=64m,uid=1000,gid=1000,mode=700",
        "--env", "HOME=/tmp", "--env", "GIT_CONFIG_NOSYSTEM=1", "--env", "LANG=C",
        "--workdir", workDir,
        "--mount", `type=volume,src=${volume},dst=${workDir},readonly,volume-subpath=${subpath(work)}`,
        "--mount", `type=volume,src=${volume},dst=${EXPORT_MOUNT},volume-subpath=${subpath(out)}`,
        "--entrypoint", "git", image,
        "-c", "safe.directory=*", "-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null",
        "bundle", "create", "--quiet", `${EXPORT_MOUNT}/kit.bundle`, "HEAD",
      ],
      EXPORT_MS,
      256 * 1024,
      signal,
    );
    if (!good(r)) {
      const why = r.timedOut ? "시간이 넘었습니다" : (r.error ?? r.stderr.trim().split("\n").at(-1) ?? "").slice(0, 300);
      fail("KIT_EXPORT_FAILED", `kit 작업 사본의 커밋을 꺼내지 못했습니다(${why || `종료 코드 ${r.exitCode ?? r.signal}`}).`);
    }
    const bundle = join(out, "kit.bundle");
    const s = lstatSync(bundle, { throwIfNoEntry: false });
    if (!s?.isFile()) fail("KIT_EXPORT_FAILED", "kit 작업 사본의 커밋을 꺼내지 못했습니다(꾸러미 파일이 없습니다).");
    return { bundle, branch: head.branch, commit: head.commit, dir };
  }

  /**
   * share-pool-distribution S3b: the base branch the Office fetched, into the work copy as `refs/remotes/origin/<base>`,
   * for the kit's next turn to merge (its container reaches no Git host with a login). The bundle is `in/base.bundle`
   * of the share's folder (its prerequisite a commit the work copy has, `bundleKitBase`); as with `exportHead`, git runs
   * in a container of its own from the Office image, with no network, hooks and fsmonitor off, the bundle read-only.
   * `in/` goes afterwards.
   */
  async function importBase(shareId: string, baseBranch: string, signal?: AbortSignal): Promise<void> {
    const state = readState(shareId);
    if (!state) fail("KIT_NOT_PREPARED", "이 Mac에 이 레포 몫의 kit 작업 사본이 없습니다. 이 레포 몫을 실행한 Mac의 Office에서 다시 하세요.");
    if (!/^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/.test(baseBranch) || /\.\.|\/\/|\/$|\.$|\.lock(\/|$)/.test(baseBranch))
      fail("KIT_INVALID", "기준 브랜치 이름이 올바르지 않습니다.");
    const dir = shareDir(shareId);
    const inbox = join(dir, "in");
    try {
      if (!lstatSync(join(inbox, "base.bundle"), { throwIfNoEntry: false })?.isFile())
        fail("KIT_IMPORT_FAILED", "작업 사본에 넣을 기준 브랜치 꾸러미가 없습니다.");
      if (!c.volumeRoot && !inOfficeContainer(env))
        fail("KIT_NEEDS_CONTAINER", "kit 세션은 컨테이너로 도는 Office에서만 실행됩니다. Office를 컨테이너로 다시 설치하세요.");
      if ((await call(["info", "--format", "{{.Name}}"])) !== officeVmDaemon(env)) fail("WRONG_DAEMON", "Office VM의 docker가 아닙니다.");
      const image = await call(["inspect", officeNames(env).container, "--format", "{{.Image}}"]);
      if (!/^sha256:[a-f0-9]{64}$/.test(image)) fail("INVALID_IMAGE_ID", "Office 이미지를 찾지 못했습니다.");
      const volume = officeNames(env).volume;
      const workDir = `${WORK_ROOT}/${state.repo.folder}`;
      const name = `${officeNames(env).container}-kit-import-${randomUUID().replace(/-/g, "").slice(0, 16)}`;
      const r = await c.docker.run(
        [
          "run", "--rm", "--name", name, "--label", `pazmo.kit.share=${shareId}`, "--pull", "never", "--network", "none",
          "--read-only", "--user", "1000:1000", "--cap-drop", "ALL", "--security-opt", "no-new-privileges:true",
          "--pids-limit", "64", "--memory", "1g", "--memory-swap", "1g", "--cpus", "1",
          "--tmpfs", "/tmp:rw,nosuid,nodev,size=64m,uid=1000,gid=1000,mode=700",
          "--env", "HOME=/tmp", "--env", "GIT_CONFIG_NOSYSTEM=1", "--env", "LANG=C",
          "--workdir", workDir,
          "--mount", `type=volume,src=${volume},dst=${workDir},volume-subpath=${subpath(join(dir, "work"))}`,
          "--mount", `type=volume,src=${volume},dst=${IMPORT_MOUNT},readonly,volume-subpath=${subpath(inbox)}`,
          "--entrypoint", "git", image,
          "-c", "safe.directory=*", "-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null",
          "fetch", "--quiet", "--no-tags", "--no-write-fetch-head", `${IMPORT_MOUNT}/base.bundle`,
          `+${KIT_BASE_BUNDLE_REF}:refs/remotes/origin/${baseBranch}`,
        ],
        EXPORT_MS,
        256 * 1024,
        signal,
      );
      if (!good(r)) {
        const why = r.timedOut ? "시간이 넘었습니다" : (r.error ?? r.stderr.trim().split("\n").at(-1) ?? "").slice(0, 300);
        fail("KIT_IMPORT_FAILED", `kit 작업 사본에 기준 브랜치 ${baseBranch}의 커밋을 넣지 못했습니다(${why || `종료 코드 ${r.exitCode ?? r.signal}`}).`);
      }
      log(`team: kit share ${shareId}: ${baseBranch} is in the work copy as origin/${baseBranch}`);
    } finally {
      rmSync(inbox, { recursive: true, force: true });
    }
  }

  /** A share that is over (merged, or its plan cancelled): its containers and its whole folder go. */
  async function drop(shareId: string): Promise<void> {
    const dir = shareDir(shareId);
    const errors = await cleanup(shareId);
    if (errors.length) log(`team: kit share ${shareId}: its containers could not all be removed (${errors.join("; ").slice(0, 300)})`);
    if (!existsSync(dir)) return;
    try {
      makeWritable(dir);
    } catch {
      // what can be removed still is
    }
    rmSync(dir, { recursive: true, force: true, maxRetries: 2 });
  }

  return { prepare, runTurn, cleanup, exportHead, importBase, drop, state: readState, workSeconds };
}

export type KitSessions = ReturnType<typeof createKitSessions>;

/**
 * Links `<home>/.pazmo/bin/<platform>` to `<engines>/<platform>` for each platform the image carries
 * (kit-flow-followups D3); returns the platforms linked. The home is the kit's to write in: a link or a file it left
 * where a folder belongs is removed, never followed, so the Office writes nothing outside the home. Everything else
 * under `.pazmo` stays the kit's.
 */
export function linkScanEngines(home: string, engines: string): string[] {
  if (!existsSync(engines)) return [];
  const platforms = readdirSync(engines, { withFileTypes: true })
    .filter((e) => e.isDirectory() && /^[a-z0-9]+(?:-[a-z0-9]+){1,2}$/.test(e.name))
    .map((e) => e.name)
    .sort();
  if (!platforms.length) return [];
  const at = (path: string) => {
    try {
      return lstatSync(path);
    } catch {
      return null;
    }
  };
  let bin = home;
  for (const part of [".pazmo", "bin"]) {
    bin = join(bin, part);
    const s = at(bin);
    if (s?.isDirectory()) continue;
    if (s) rmSync(bin, { recursive: true, force: true });
    mkdirSync(bin, { mode: 0o700 });
  }
  for (const platform of platforms) {
    const link = join(bin, platform);
    const target = join(engines, platform);
    const s = at(link);
    if (s?.isSymbolicLink() && readlinkSync(link) === target) continue;
    if (s) rmSync(link, { recursive: true, force: true });
    symlinkSync(target, link);
  }
  return platforms;
}

/** Whether the work tree of the kit container's work copy is clean (`git status --porcelain` says nothing), run in that
 * container after the turn, or `during` it without taking git's index lock from the kit; null when git there could not
 * say. */
async function workTreeClean(docker: KitDocker, handle: string, during = false): Promise<boolean | null> {
  try {
    const r = await docker.run(
      [
        "exec", handle, "git", ...(during ? ["--no-optional-locks"] : []), "-c", "core.fsmonitor=false", "-c", "safe.directory=*",
        "status", "--porcelain=v1", "--untracked-files=normal",
      ],
      during ? 30_000 : 120_000,
      1024 * 1024,
    );
    return good(r) ? r.stdout.trim() === "" : null;
  } catch {
    return null;
  }
}

class KitStop extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

function defaultCa(): { companyCa: string | null; bundle: string | null } {
  const certificates = companyCertificates();
  if (!certificates.length) return { companyCa: null, bundle: null };
  let bundle: string | null = null;
  try {
    bundle = readFileSync(CONTAINER_FILES.caBundle, "utf8");
  } catch {
    bundle = null;
  }
  return { companyCa: certificates.join("\n") + "\n", bundle };
}

/** claude's own hook listing in the kit container, with the kit profile and no session; null when it gave none. */
function hookListing(docker: KitDocker, handle: string, workDir: string, token: string): Promise<unknown> {
  return new Promise((resolve) => {
    const child = docker.spawn(
      [
        "exec", "-i", "--env", "CLAUDE_CODE_OAUTH_TOKEN", "--workdir", workDir, handle, CLAUDE,
        ...kitProfileArgs(), "--input-format", "stream-json", "--no-session-persistence",
      ],
      { CLAUDE_CODE_OAUTH_TOKEN: token },
    );
    let buffer = "";
    let done = false;
    const finish = (value: unknown) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try {
        child.stdin.end();
      } catch {}
      try {
        if (child.pid) process.kill(-child.pid, "SIGKILL");
      } catch {}
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), LISTING_MS);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      buffer += chunk;
      if (buffer.length > 4 * 1024 * 1024) return finish(null);
      let end;
      while ((end = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 1);
        let e;
        try {
          e = JSON.parse(line);
        } catch {
          continue;
        }
        if (e?.type === "control_response" && e.response?.request_id === "pazmo-kit-hooks")
          return finish(e.response.subtype === "success" ? (e.response.response?.hooks ?? null) : null);
      }
    });
    child.stderr.on("data", () => {});
    child.stdin.on("error", () => {});
    child.on("error", () => finish(null));
    child.on("close", () => finish(null));
    child.stdin.write(JSON.stringify({ type: "control_request", request_id: "pazmo-kit-init", request: { subtype: "initialize" } }) + "\n");
    child.stdin.write(JSON.stringify({ type: "control_request", request_id: "pazmo-kit-hooks", request: { subtype: "get_hooks_listing" } }) + "\n");
  });
}

const STOP_WORDS: Record<string, string> = {
  TIMEOUT: "kit 세션이 시간 안에 차례를 끝내지 못해 멈췄습니다.",
  CANCELLED: "취소했습니다.",
  OUTPUT_LIMIT: "kit 세션의 출력이 너무 길어 멈췄습니다.",
  CLAUDE_INIT_MISSING: "claude가 시작 정보를 보내지 않아 멈췄습니다.",
  CLAUDE_HOOK_UNEXPECTED: "kit의 것이 아닌 hook이 돌아 멈췄습니다.",
  CLAUDE_MCP_UNEXPECTED: "kit 세션에 MCP 서버가 실려 멈췄습니다.",
  CLAUDE_TOOLS_UNEXPECTED: "kit 세션에 내장 도구가 아닌 도구가 실려 멈췄습니다.",
  CLAUDE_PLUGIN_UNEXPECTED: "kit 세션에 허브의 kit와 내장 플러그인 말고 다른 플러그인이 실려 멈췄습니다.",
  CLAUDE_SKILL_UNEXPECTED: "kit 세션에 kit 밖의 스킬·명령이 실려 멈췄습니다.",
  KIT_STORY_MISSING: "kit의 story 명령이 실리지 않아 멈췄습니다.",
  KIT_PERMISSION_UNEXPECTED: "kit 세션이 권한 확인 없이 돌지 않아 멈췄습니다.",
  CLAUDE_SUBSCRIPTION_REQUIRED: "kit 세션이 claude 구독 로그인이 아닌 API 키로 돌아 멈췄습니다.",
  KIT_SESSION_MISMATCH: "claude가 이 레포 몫의 세션이 아닌 세션을 열어 멈췄습니다.",
  CLAUDE_SPAWN_FAILED: "kit 컨테이너에서 claude를 시작하지 못했습니다.",
  KIT_STATE_UNWRITABLE: "kit 세션이 시작된 것을 이 Office의 기록에 남기지 못해 멈췄습니다.",
};

/** One kit turn's claude, watched like a role run (claude-controller.ts): the init first, hooks the kit's only, a
 * time limit; the main thread's last message (claude's result when it gives one), and its messages before that in
 * order (S1a: small work's 작은 작업 line comes before its report). */
function superviseTurn(
  child: ChildProcessWithoutNullStreams,
  o: { prompt: string; timeoutMs: number; signal?: AbortSignal; kitVersion: string; hooks: KitHook[]; sessionId: string; onSession?: () => void },
): Promise<{ ended: boolean; message: string; before: string[]; code: string | null; reason: string | null; sawSession: boolean }> {
  // `sawSession`: claude opened this session and went on to the prompt (an assistant message or a result after a
  // passed init), so the session exists to resume. A claude stopped at its init has started nothing.
  return new Promise((resolve) => {
    let pending = "";
    let error: string | null = null;
    let detail: string | null = null;
    let sawInit = false;
    let sawSession = false;
    /** The main thread's messages with words, in order; the last stands for the turn's last message. */
    const said: string[] = [];
    let last = "";
    let result: Record<string, unknown> | null = null;
    let afterResult = false;
    let refusal: { kind: string; message: string } | null = null;
    const stop = (code: string, why?: string) => {
      error ??= code;
      if (why && !detail) detail = why;
      try {
        if (child.pid) process.kill(-child.pid, "SIGKILL");
      } catch {}
    };
    const timer = setTimeout(() => stop("TIMEOUT"), o.timeoutMs);
    const abort = () => stop("CANCELLED");
    o.signal?.addEventListener("abort", abort, { once: true });
    if (o.signal?.aborted) abort();
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      pending += chunk;
      if (pending.length > LINE_MAX) return stop("OUTPUT_LIMIT");
      let end;
      while ((end = pending.indexOf("\n")) >= 0) {
        const line = pending.slice(0, end);
        pending = pending.slice(end + 1);
        let e;
        try {
          e = JSON.parse(line);
        } catch {
          continue;
        }
        if (isHookEvent(e)) {
          if (!kitHookEventAllowed(e, o.hooks)) return stop("CLAUDE_HOOK_UNEXPECTED", `${String(e.hook_name).slice(0, 80)}`);
          continue;
        }
        if (error) continue;
        if (!sawInit) {
          if (e?.type !== "system") return stop("CLAUDE_INIT_MISSING");
          if (e.subtype !== "init") continue;
          sawInit = true;
          if (e.session_id !== o.sessionId) return stop("KIT_SESSION_MISMATCH");
          const problem = kitInitProblem(e, o.kitVersion);
          if (problem) return stop(problem.code, problem.detail);
          continue;
        }
        if (result) afterResult = true;
        if ((e?.type === "assistant" || e?.type === "result") && !sawSession) {
          sawSession = true;
          try {
            o.onSession?.();
          } catch (error) {
            return stop("KIT_STATE_UNWRITABLE", (error instanceof Error ? error.message : String(error)).slice(0, 200));
          }
        }
        if (e?.type === "assistant" && !e.parent_tool_use_id) {
          const content = Array.isArray(e.message?.content) ? e.message.content : [];
          const text = content
            .filter((b: { type?: unknown; text?: unknown }) => b?.type === "text" && typeof b.text === "string")
            .map((b: { text: string }) => b.text)
            .join("\n");
          refusal = typeof e.error === "string" && /^[a-z_]{1,40}$/.test(e.error) ? { kind: e.error, message: text } : null;
          if (text.trim()) {
            last = text;
            said.push(text);
          }
        }
        if (e?.type === "result") {
          result = e;
          afterResult = false;
        }
      }
    });
    child.stderr.on("data", () => {});
    child.stdin.on("error", () => {});
    child.on("error", () => stop("CLAUDE_SPAWN_FAILED"));
    child.on("close", (exitCode) => {
      clearTimeout(timer);
      o.signal?.removeEventListener("abort", abort);
      const r = result as { subtype?: unknown; is_error?: unknown; result?: unknown } | null;
      const ended = !error && exitCode === 0 && !afterResult && r?.subtype === "success" && r.is_error === false;
      const message = ended && typeof r?.result === "string" && r.result.trim() ? r.result : last;
      const before = said.slice(0, -1);
      if (ended) return resolve({ ended, message, before, code: null, reason: null, sawSession });
      const code = error ?? (refusal ? `CLAUDE_${refusal.kind.toUpperCase()}` : "KIT_TURN_FAILED");
      const words =
        STOP_WORDS[code] ??
        (refusal
          ? `claude가 차례를 거절했습니다(${refusal.kind}): ${refusal.message.slice(0, 500)}`
          : `kit 세션이 차례를 끝내지 못했습니다(종료 코드 ${exitCode ?? "없음"}).`);
      resolve({ ended: false, message, before, code, reason: detail ? `${words} (${detail})` : words, sawSession });
    });
    child.stdin.end(o.prompt);
  });
}

/** The default host git of a kit share (D2): the work copy fetched from the repo's address, the earlier repos' trees
 * fetched by their accepted commit, both with the person's git login, which never reaches the kit. `urlOf` gives the
 * https address of a repo id (with the Hub's address of it, when the share record carries one: F5), or null when
 * this Office cannot tell it. A fetch that fails says which repo, in the PL's words. */
export function kitGit(o: {
  urlOf(repoId: string, remote: string | null): string | null;
  fetchInto(target: string, url: string, ref: string): Promise<string>;
  startLocalBranch(dir: string, branch: string, sha: string, url: string): Promise<void>;
  extractTree(checkout: string, sha: string, target: string): Promise<void>;
}): KitGit {
  const url = (repo: { id: string; name: string; remote?: string }) => {
    const u = o.urlOf(repo.id, typeof repo.remote === "string" ? repo.remote : null);
    if (!u) fail("KIT_REPO_UNKNOWN", `이 Office는 레포 ${repo.name}의 주소를 모릅니다.`);
    return u;
  };
  const why = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 300);
  return {
    async workCopy(repo, target) {
      const address = url(repo);
      let base: string;
      try {
        base = await o.fetchInto(target, address, `refs/heads/${repo.baseBranch}`);
      } catch (error) {
        throw new OfficeError(
          "KIT_REPO_UNREADABLE",
          `이 Mac의 git 로그인으로 레포 ${repo.name}의 ${repo.baseBranch} 브랜치를 받지 못했습니다: ${why(error)}`,
        );
      }
      await o.startLocalBranch(target, repo.baseBranch, base, address);
      return base;
    },
    async earlierTree(e, target) {
      const address = url(e.repo);
      const temp = `${target}.fetch-${randomUUID()}`;
      try {
        await o.fetchInto(temp, address, e.commit);
        await o.extractTree(temp, e.commit, target);
      } catch (error) {
        // The usual cause: the earlier share's branch is not pushed yet, or this login cannot read that repo (F5).
        throw new OfficeError(
          "KIT_EARLIER_UNREADABLE",
          `이 Mac의 git 로그인으로 앞 레포 ${e.repo.name}의 수락 커밋 ${e.commit.slice(0, 7)}을 받지 못했습니다: ${why(error)}. 앞 레포 몫의 머지 결과를 확인한 뒤 다시 하기를 누르세요.`,
        );
      } finally {
        rmSync(temp, { recursive: true, force: true });
      }
    },
  };
}
