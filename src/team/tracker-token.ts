import { createHash, randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fail, noSymlinks, OfficeError } from "../cli/project.ts";
import { TRACKER_LOGIN_COMMAND, TRACKER_MOVED } from "../hub/setup.ts";
import type { KitRecordServer, TrackerProjectCheck, TrackerProjectReport } from "../hub/tracker-protocol.ts";
import type { ClaudeSelection } from "../runners/claude-controller.ts";
import { CONTAINER_TRACKER_TOKEN, TRACKER_TOKEN_TEMP } from "../runtime/container.ts";
import { printable } from "../runtime/hub-link.ts";
import type { MacClient, MacLinkFile, TrackerTokenReport } from "./mac.ts";
import { teamDir } from "./registry.ts";
import { agreeTo, agreedAddress, agreedTo, agreementPath, isAt } from "./tracker-address.ts";
import { TRACKER_TURNED_ON } from "./tracker-switch.ts";
import { PROJECT_MISSING, TOKEN_MOVED, TOKEN_REFUSED, readTrackerToken, recordTrackerEvent, type TrackerRecordInput, type TrackerRecordResult } from "./tracker-record.ts";

/**
 * tracker-records-kit-plans T5: the member's tracker token in their Office (H8, E2, E9).
 *
 * - `tracker login` on the Mac (src/hub/installer.ts) reads the token in the terminal with echo off and hands it on
 *   standard input to `container tracker-login` in the Office container, which writes it into the data volume
 *   (CONTAINER_TRACKER_TOKEN, mode 600; `writeTrackerToken`), checks it through the recording run (whoami, T3), tells
 *   the Hub what it found and prints that in Korean (`trackerLogin`). The token is never an argument, a log line or
 *   printed, and never goes to the Hub.
 * - The team Office checks it again (`createTrackerTokenWatch`) when the Hub's tracker server or the token file
 *   changed, and else at most every TRACKER_CHECK_EVERY_MS; a token that is not there is reported without claude.
 * - What it tells the Hub: `ok` with the tracker's id of the token's user, `refused` when the tracker refused the token
 *   itself (TOKEN_REFUSED), `missing` when there is none, `moved` when the Hub's tracker is at another address than the
 *   person agreed to for this token (easy-tracker-setup E12; it then goes nowhere until they answer). Any other failure
 *   (the tracker down, claude not ready) is no judgment of the token and is not reported: the Hub keeps what it knew (H4
 *   skips only on refused and missing).
 * - `tracker login --on` (`trackerConnect`, easy-tracker-setup T4) is the same for a person who said yes to the Mac's
 *   question: the token is checked first and takes its place only then, and the member's 작업 기록 goes on last.
 * - The last check (a hash of the server and the token file's identity, never of the token) is kept in
 *   `<root>/team/tracker-check.json`, so the Office, its restarts and `tracker login` do not check the same again.
 * - easy-tracker-setup T3 (E11): while the token works, the same watch looks up the project keys this member saved, one a
 *   tick, as the Hub's answer names them, and tells the Hub the project's name or that there is none. A look-up that
 *   decided nothing (the tracker down) is not reported; it is tried again later, each time after a longer wait.
 * - easy-tracker-setup T6 (E12): a token goes in only together with the address it is for, the Hub's at that moment
 *   (`placeToken`, src/team/tracker-address.ts). One from before that has none: `takeOverAddress` gives it the Hub's present
 *   one when its last check was of this very token there and did not refuse it.
 */

/** A settled token (ok, refused, missing) is checked again after this long, the Hub's settings and the token aside. */
export const TRACKER_CHECK_EVERY_MS = 6 * 60 * 60_000;
/** A check that could not judge the token is tried again after this long (never more than hourly). */
export const TRACKER_RECHECK_MS = 60 * 60_000;
/** E11: a look-up that decided nothing is tried again after TRACKER_RECHECK_MS, then twice as long each time, up to this. */
export const PROJECT_RECHECK_MAX_MS = 24 * 60 * 60_000;
/** A Hub without the tracker routes is asked again after this long. */
const HUB_TOO_OLD_MS = 60 * 60_000;
/** The token as `readTrackerToken` takes it: one printable line. */
const TOKEN = /^[\x21-\x7e]{8,4000}$/;
const INPUT_MAX = 8192;
const CHECK_FILE = "tracker-check.json";

export type TokenCheck = TrackerTokenReport | { state: "unchecked"; code: string; reason: string };
type CheckState = TokenCheck["state"];

/** The token as the person gave it: the first line, without the line end; anything else is refused unquoted. */
export function tokenFromInput(input: Buffer): string {
  if (input.length > INPUT_MAX) fail("TRACKER_TOKEN_INVALID", "토큰이 너무 깁니다. 트래커에서 받은 토큰 하나만 넣으세요.");
  const text = input.toString("utf8");
  const first = text.split(/\r?\n/)[0].trim();
  if (first === "") fail("TRACKER_TOKEN_EMPTY", "토큰을 받지 못했습니다. 트래커에서 받은 토큰을 붙여 넣고 Enter를 누르세요.");
  if (!TOKEN.test(first) || text.split(/\r?\n/).slice(1).some((l) => l.trim() !== ""))
    fail("TRACKER_TOKEN_INVALID", "토큰 형식이 아닙니다(띄어쓰기 없는 한 줄, 8자 이상). 트래커에서 받은 토큰 하나만 넣으세요.");
  return first;
}

/** Writes the token (one line, mode 600) where only the recording run reads it: a temporary file, then rename. */
export function writeTrackerToken(token: string, path: string = CONTAINER_TRACKER_TOKEN): void {
  if (!TOKEN.test(token)) fail("TRACKER_TOKEN_INVALID", "토큰 형식이 아닙니다.");
  const dir = dirname(path);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  noSymlinks(dir);
  noSymlinks(path);
  const tmp = join(dir, `${TRACKER_TOKEN_TEMP}${randomUUID()}.tmp`);
  try {
    writeFileSync(tmp, `${token}\n`, { mode: 0o600, flag: "wx" });
    renameSync(tmp, path);
  } finally {
    rmSync(tmp, { force: true });
  }
}

/**
 * The check's key: the server as the Hub gives it, the token file's identity (never its content) and the Mac's
 * connection, so a Mac connected again (`mac disconnect` makes the Hub forget the token state) is checked again.
 */
export function trackerCheckKey(server: KitRecordServer, tokenFile: string, macId: string): string {
  const s = lstatSync(tokenFile, { throwIfNoEntry: false });
  const file = s ? `${s.ino}:${s.size}:${s.mtimeMs}:${s.mode}` : "none";
  return createHash("sha256").update(JSON.stringify({ server, file, macId })).digest("hex");
}
export const trackerCheckPath = (root: string): string => join(teamDir(root), CHECK_FILE);
type LastCheck = { key: string; at: number; state: CheckState };
export function readTrackerCheck(root: string): LastCheck | null {
  try {
    const path = trackerCheckPath(root);
    noSymlinks(path);
    if (!existsSync(path)) return null;
    const v = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
    return v && v.version === 1 && typeof v.key === "string" && typeof v.at === "number" && ["ok", "refused", "missing", "moved", "unchecked"].includes(v.state as string)
      ? { key: v.key, at: v.at, state: v.state as CheckState }
      : null;
  } catch {
    return null;
  }
}
export function writeTrackerCheck(root: string, check: LastCheck): void {
  const dir = teamDir(root);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  noSymlinks(dir);
  const tmp = join(dir, `${CHECK_FILE}.${randomUUID()}.tmp`);
  try {
    writeFileSync(tmp, JSON.stringify({ version: 1, ...check }) + "\n", { mode: 0o600, flag: "wx" });
    renameSync(tmp, trackerCheckPath(root));
  } finally {
    rmSync(tmp, { force: true });
  }
}
/**
 * Puts `token` in its place for `server`'s address, which the person has just given it for: the agreement first, with the
 * one of the token still there, so that whichever token a cut leaves has its own address (src/team/tracker-address.ts).
 */
function placeToken(token: string, tokenFile: string, server: KitRecordServer, put: () => void): void {
  agreeTo(tokenFile, token, server, readTrackerToken(tokenFile));
  put();
  agreeTo(tokenFile, token, server);
}
/**
 * E12: a token put in before the agreed address was kept (or by an older Office since) is taken to be agreed for the
 * Hub's present server when its last check was of this very server, token file and Mac connection and did not say that it
 * does not work there: it works, or nobody could tell (the tracker down for a moment). It was being sent there already.
 * One that has an agreement keeps it, whatever was checked since. When it cannot be written, the token has none: the
 * records then say why they are not made. An agreement `placeToken` writes at the same moment stays.
 */
function takeOverAddress(root: string, tokenFile: string, server: KitRecordServer, macId: string): void {
  const token = readTrackerToken(tokenFile);
  if (!token || agreedAddress(tokenFile, token) !== null) return;
  const last = readTrackerCheck(root);
  if (!last || !["ok", "unchecked"].includes(last.state) || last.key !== trackerCheckKey(server, tokenFile, macId)) return;
  try {
    agreeTo(tokenFile, token, server, { every: true });
  } catch {
    // As without one.
  }
}
/** E12: whether the token in place may go to the Hub's `server`; null when there is no token. */
function mayGoTo(root: string, tokenFile: string, server: KitRecordServer, macId: string): boolean | null {
  takeOverAddress(root, tokenFile, server, macId);
  const token = readTrackerToken(tokenFile);
  return token === null ? null : agreedTo(tokenFile, token, server);
}
/** The same against the server the Hub names now, for `tracker on|status`; null too when the Hub does not say or has none. */
export async function tokenAgreed(d: { root: string; tokenFile?: string; file: MacLinkFile; client: Pick<MacClient, "trackerServer"> }): Promise<boolean | null> {
  const server = await d.client.trackerServer().catch(() => null);
  return server ? mayGoTo(d.root, d.tokenFile ?? CONTAINER_TRACKER_TOKEN, server, d.file.macId) : null;
}
/** Tells the Hub a word an older one refuses (`unchecked`, `moved`): that changes nothing else. False: it did not take it. */
async function tellNewWord(client: Pick<MacClient, "reportTrackerToken">, state: "unchecked" | "moved"): Promise<boolean> {
  try {
    await client.reportTrackerToken({ state });
    return true;
  } catch (error) {
    if (statusOf(error) !== 400) throw error;
    return false;
  }
}
/** Whether `last` still stands for `key` at `now`. */
const fresh = (last: LastCheck | null, key: string, now: number): boolean =>
  !!last && last.key === key && now >= last.at && now - last.at < (last.state === "unchecked" ? TRACKER_RECHECK_MS : TRACKER_CHECK_EVERY_MS);

/** One token check through the recording run (whoami): what it says of the token, never the token. */
export async function checkTrackerToken(o: {
  server: KitRecordServer;
  tokenFile: string;
  claude: TrackerRecordInput["claude"];
  record?: (input: TrackerRecordInput) => Promise<TrackerRecordResult>;
  signal?: AbortSignal;
  log?: (line: string) => void;
}): Promise<TokenCheck> {
  if (!readTrackerToken(o.tokenFile)) return { state: "missing" };
  const r = await (o.record ?? recordTrackerEvent)({
    server: o.server,
    guide: null,
    tokenFile: o.tokenFile,
    event: { kind: "whoami" },
    claude: o.claude,
    ...(o.signal ? { signal: o.signal } : {}),
    ...(o.log ? { log: o.log } : {}),
  });
  if (r.kind === "done") return r.user ? { state: "ok", user: r.user } : { state: "unchecked", code: "NO_USER", reason: "트래커가 이 토큰의 사용자를 알려 주지 않았습니다." };
  if (r.code === "NO_TOKEN") return { state: "missing" };
  if (r.code === TOKEN_REFUSED) return { state: "refused" };
  if (r.code === TOKEN_MOVED) return { state: "moved" };
  return { state: "unchecked", code: r.code, reason: r.reason };
}

const statusOf = (error: unknown): unknown => (typeof error === "object" && error !== null ? (error as { status?: unknown }).status : undefined);
const describe = (error: unknown): string => {
  const code = (error as { code?: unknown } | null)?.code;
  const message = printable(error instanceof Error ? error.message : String(error)).slice(0, 160);
  return typeof code === "string" && !message.includes(code) ? `${code}: ${message}` : message;
};

export type TrackerTokenWatchConfig = {
  /** The data root: the last check is kept in `<root>/team/tracker-check.json`. */
  root: string;
  /** The Mac link, or null when this Mac is not connected. */
  link: () => MacLinkFile | null;
  client: (file: MacLinkFile) => Pick<MacClient, "tracker" | "reportTrackerToken" | "reportTrackerProject">;
  /** The Office's claude for the check, or null when it cannot run now. */
  claude: () => Promise<ClaudeSelection | null>;
  /** Whether a check that needs claude may start now (live, not stopping). */
  canCheck: () => boolean;
  /** The member's token file; default CONTAINER_TRACKER_TOKEN. */
  tokenFile?: string;
  /** Tests only: the recording run, and claude's mode and environment for it. */
  record?: (input: TrackerRecordInput) => Promise<TrackerRecordResult>;
  claudeMode?: Pick<TrackerRecordInput["claude"], "mode" | "env">;
  log: (line: string) => void;
  now?: () => number;
};
export type TrackerTokenWatch = {
  /** Checks the token when the Hub's server or the token changed or the last check is old, and tells the Hub; with a
   * token that works, looks up one project key the Hub asks about instead (E11). */
  tick(): Promise<{ ran: boolean }>;
  /** The token's agreed address is known, or known to be missing (E12): until then no record starts, so that one never
   * fails for an address that is only not taken over yet. Without a Mac connection there is nothing to wait for. */
  settled(): boolean;
  /** A check runs: a restart or a version change waits for it. */
  active(): boolean;
  stop(): void;
};

/** The team Office's token check (T5): see the module's comment. One at a time; never inside a claim tick. */
export function createTrackerTokenWatch(c: TrackerTokenWatchConfig): TrackerTokenWatch {
  const now = c.now ?? Date.now;
  const tokenFile = c.tokenFile ?? CONTAINER_TRACKER_TOKEN;
  const abort = new AbortController();
  let running = false;
  let stopped = false;
  let tooOldUntil = 0;
  let settled = false;
  /** An older Hub refused the word `moved` for this key: told again later, since its next version takes it. */
  let refusedMoved: { key: string; until: number } | null = null;
  /** A result the Hub did not take yet: sent again, never checked again. */
  let unsent: { macId: string; key: string; report: TrackerTokenReport } | null = null;
  /** The same for a look-up; and when each save the Hub asks about may be looked up again. */
  let unsentProject: { macId: string; report: TrackerProjectReport } | null = null;
  const looked = new Map<string, { until: number; wait: number }>();
  let said: string | null = null;
  const once = (text: string) => {
    if (text !== said) c.log(text);
    said = text;
  };

  async function send(file: MacLinkFile, key: string, report: TrackerTokenReport): Promise<void> {
    try {
      if (report.state !== "moved") await c.client(file).reportTrackerToken(report);
      else if (!(await tellNewWord(c.client(file), "moved"))) {
        unsent = null;
        refusedMoved = { key, until: now() + HUB_TOO_OLD_MS };
        return c.log("tracker: the Hub does not know yet that a token waits for its member's answer; telling it again later");
      }
      unsent = null;
      writeTrackerCheck(c.root, { key, at: now(), state: report.state });
      c.log(`tracker: token ${report.state === "ok" ? "works" : report.state} (told the Hub)`);
    } catch (error) {
      // Whether the address is the agreed one is read again at each look, so an old answer is never sent after a new yes.
      unsent = report.state === "moved" ? null : { macId: file.macId, key, report };
      once(`tracker: the token check did not reach the Hub (${describe(error)}); sending it again next cycle`);
    }
  }

  async function sendProject(file: MacLinkFile, report: TrackerProjectReport): Promise<void> {
    unsentProject = null;
    try {
      await c.client(file).reportTrackerProject(report);
      c.log(`tracker: a project key was ${report.state === "found" ? "found" : "not found"} (told the Hub)`);
    } catch (error) {
      const status = statusOf(error);
      // The Hub will not take this one however often it comes; the key is looked up again after its wait.
      if (typeof status === "number" && status >= 400 && status < 500 && ![401, 408, 429].includes(status))
        return once(`tracker: the Hub did not take a project key's look-up (${describe(error)})`);
      unsentProject = { macId: file.macId, report };
      once(`tracker: a project key's look-up did not reach the Hub (${describe(error)}); sending it again next cycle`);
    }
  }

  /** E11: looks up the first key the Hub asks about whose wait is over; only reading, with the settings it came with. */
  async function lookUp(file: MacLinkFile, server: KitRecordServer, checks: TrackerProjectCheck[]): Promise<boolean> {
    for (const id of looked.keys()) if (!checks.some((x) => x.id === id)) looked.delete(id);
    const check = checks.find((x) => now() >= (looked.get(x.id)?.until ?? 0));
    if (!check || !c.canCheck()) return false;
    const claude = await c.claude();
    if (!claude || stopped) return false;
    const wait = Math.min((looked.get(check.id)?.wait ?? TRACKER_RECHECK_MS / 2) * 2, PROJECT_RECHECK_MAX_MS);
    looked.set(check.id, { until: now() + wait, wait });
    c.log(`tracker: looking up the project key ${check.key}`);
    const r = await (c.record ?? recordTrackerEvent)({
      server: { ...server, settings: check.settings },
      guide: check.guide,
      tokenFile,
      event: { kind: "project_check", projectKey: check.key },
      claude: { ...claude, ...(c.claudeMode ?? {}) },
      signal: abort.signal,
      log: c.log,
    });
    if (stopped) return true;
    if (r.kind === "done" && r.projectName) await sendProject(file, { id: check.id, state: "found", name: r.projectName });
    else if (r.kind === "failed" && r.code === PROJECT_MISSING) await sendProject(file, { id: check.id, state: "missing" });
    else c.log(`tracker: the look-up of the project key ${check.key} did not finish (${r.kind === "failed" ? r.code : "NO_NAME"}); trying again later`);
    return true;
  }

  return {
    async tick() {
      if (stopped || running) return { ran: false };
      running = true;
      try {
        const file = c.link();
        if (!file) return { ran: false };
        if (unsent && unsent.macId === file.macId) {
          await send(file, unsent.key, unsent.report);
          return { ran: false };
        }
        unsent = null;
        if (unsentProject && unsentProject.macId === file.macId) {
          await sendProject(file, unsentProject.report);
          return { ran: false };
        }
        unsentProject = null;
        if (now() < tooOldUntil) return { ran: false };
        let server: KitRecordServer | null;
        let projectChecks: TrackerProjectCheck[];
        try {
          ({ server, projectChecks } = await c.client(file).tracker());
        } catch (error) {
          if (statusOf(error) === 404) {
            tooOldUntil = now() + HUB_TOO_OLD_MS;
            settled = true;
            once("tracker: the Hub does not take tracker token checks yet; asking again later");
          } else once(`tracker: could not ask the Hub for its tracker server (${describe(error)}); trying again next cycle`);
          return { ran: false };
        }
        said = null;
        // A Hub with no tracker server shows no 작업 기록 연결됨 row and records nothing: nothing to check.
        if (!server) return { ran: false };
        const key = trackerCheckKey(server, tokenFile, file.macId);
        const agreed = mayGoTo(c.root, tokenFile, server, file.macId);
        settled = true;
        const last = readTrackerCheck(c.root);
        if (agreed === false) {
          // E12: the token goes nowhere, so there is nothing to check; the Hub hears it once, until something changes.
          const told = (fresh(last, key, now()) && last!.state === "moved") || (refusedMoved?.key === key && now() < refusedMoved.until);
          if (!told) await send(file, key, { state: "moved" });
          return { ran: false };
        }
        // The agreed address is back: the Hub no longer asks the member to answer, though the check may take its time.
        if (agreed && last?.state === "moved")
          try {
            await tellNewWord(c.client(file), "unchecked");
          } catch (error) {
            once(`tracker: could not tell the Hub that the tracker is back at the agreed address (${describe(error)}); trying again next cycle`);
            return { ran: false };
          }
        if (fresh(last, key, now()) && last!.state !== "moved") return { ran: last!.state === "ok" && (await lookUp(file, server, projectChecks)) };
        let result: TokenCheck;
        if (!readTrackerToken(tokenFile)) result = { state: "missing" };
        else {
          if (!c.canCheck()) return { ran: false };
          const claude = await c.claude();
          if (!claude || stopped) return { ran: false };
          c.log("tracker: checking the tracker token");
          result = await checkTrackerToken({
            server,
            tokenFile,
            claude: { ...claude, ...(c.claudeMode ?? {}) },
            ...(c.record ? { record: c.record } : {}),
            signal: abort.signal,
            log: c.log,
          });
        }
        if (stopped) return { ran: true };
        // The token was changed while this ran: the next look decides, with the Hub's server as it is then.
        if (result.state === "moved") return { ran: true };
        if (result.state === "unchecked") {
          // No judgment of the token: the Hub keeps what it knew, and the check is tried again later.
          writeTrackerCheck(c.root, { key, at: now(), state: "unchecked" });
          c.log(`tracker: the token check did not finish (${result.code}); trying again later`);
          return { ran: true };
        }
        await send(file, key, result);
        return { ran: true };
      } finally {
        running = false;
      }
    },
    settled() {
      return settled || c.link() === null;
    },
    active() {
      return running;
    },
    stop() {
      stopped = true;
      abort.abort();
    },
  };
}

export type TrackerLoginDeps = {
  root: string;
  tokenFile?: string;
  link: () => MacLinkFile | null;
  client: (file: MacLinkFile) => Pick<MacClient, "trackerServer" | "reportTrackerToken">;
  claude: () => Promise<ClaudeSelection | null>;
  record?: (input: TrackerRecordInput) => Promise<TrackerRecordResult>;
  claudeMode?: Pick<TrackerRecordInput["claude"], "mode" | "env">;
  /** A progress line for the person (the terminal's error stream). */
  say?: (line: string) => void;
  now?: () => number;
};
/** Why a check decided nothing, to go before "Office가 나중에 다시 확인합니다.". */
const uncheckedReason = (reason: string): string => reason.replace(/\s*Office가 다시 시도합니다\.?$/, "").replace(/[.。]+$/, "");
/** What `tracker login` prints (stdout), and whether the token works now. */
export type TrackerLoginResult = { ok: boolean; lines: string[] };

/**
 * `container tracker-login` (E2): the token from the Mac's `tracker login` on standard input goes into the data volume,
 * is checked through the recording run and the result goes to the Hub; the lines say it in Korean, never the token.
 * easy-tracker-setup T6: it goes in for the address the Hub's tracker is at now (E12), so without one nothing changes; and
 * the Hub forgets what it held of an old one that did not work before the check, which can take minutes, so that records
 * started meanwhile are not skipped for it (E13). It is no answer to a changed address: with a token in place that was given
 * for another one, nothing changes and the person is sent to `tracker on`, whose question is about the new one.
 */
export async function trackerLogin(input: Buffer, d: TrackerLoginDeps): Promise<TrackerLoginResult> {
  const now = d.now ?? Date.now;
  const say = d.say ?? (() => {});
  const tokenFile = d.tokenFile ?? CONTAINER_TRACKER_TOKEN;
  const token = tokenFromInput(input);
  const later = "Office가 나중에 다시 확인합니다.";
  const unplaced = (why: string, then: string): TrackerLoginResult => ({ ok: false, lines: [`${why} 토큰을 넣지 않았습니다. ${then}`] });
  const file = d.link();
  if (!file) return unplaced("이 Mac이 아직 허브에 연결되지 않아 어느 트래커의 토큰인지 알 수 없습니다.", "허브 /mac의 설치 명령을 실행한 뒤 다시 넣으세요.");
  const client = d.client(file);
  let server: KitRecordServer | null;
  try {
    server = await client.trackerServer();
  } catch (error) {
    return statusOf(error) === 404
      ? unplaced("허브가 아직 작업 기록을 모르는 버전입니다.", "허브가 새 버전이 되면 다시 넣으세요.")
      : statusOf(error) === 401
        ? unplaced("허브에서 이 Mac 연결이 해제됐습니다.", "허브 /mac의 설치 명령을 다시 실행한 뒤 넣으세요.")
        : unplaced("허브에 닿지 않아 어느 트래커의 토큰인지 알 수 없습니다.", "네트워크와 VPN을 확인한 뒤 다시 넣으세요.");
  }
  if (!server) return unplaced("허브에 아직 트래커가 연결돼 있지 않습니다.", "관리자가 작업 기록 연동 페이지에서 연결하면 다시 넣으세요.");
  const old = readTrackerToken(tokenFile);
  if (old !== null && agreedAddress(tokenFile, old) !== null && !agreedTo(tokenFile, old, server))
    return { ok: false, lines: [`토큰을 넣지 않았습니다. ${TRACKER_MOVED}`] };
  const worked = old !== null && readTrackerCheck(d.root)?.state === "ok";
  placeToken(token, tokenFile, server, () => writeTrackerToken(token, tokenFile));
  // One that worked is no reason to skip a record, so the Hub may hold it until the check is done.
  const forgot =
    !worked &&
    (await tellNewWord(client, "unchecked").then(
      () => true,
      () => false,
    ));
  const lines = ["트래커 토큰을 화면에 보이지 않게 이 Mac의 Office 데이터에만 두었습니다."];
  const key = trackerCheckKey(server, tokenFile, file.macId);
  const claude = await d.claude();
  if (claude) say("트래커에 이 토큰이 통하는지 확인합니다(1~2분 걸릴 수 있습니다)");
  const result: TokenCheck = claude
    ? await checkTrackerToken({
        server,
        tokenFile,
        claude: { ...claude, ...(d.claudeMode ?? {}) },
        ...(d.record ? { record: d.record } : {}),
      })
    : { state: "unchecked", code: "CLAUDE_NOT_READY", reason: "" };
  if (result.state === "unchecked") {
    lines.push(claude ? `토큰을 확인하지 못했습니다: ${uncheckedReason(result.reason)}. ${later}` : `이 Office의 claude가 준비되지 않아 토큰을 확인하지 못했습니다. ${later}`);
    try {
      if (!forgot) await tellNewWord(client, "unchecked");
      if (claude) writeTrackerCheck(d.root, { key, at: now(), state: "unchecked" });
    } catch {
      // What the Hub holds is of the old token, and may skip this member's records for it.
      lines.push(`허브에 토큰이 바뀐 것을 알리지 못했습니다. 다시 실행하세요: ${TRACKER_LOGIN_COMMAND}`);
    }
    return { ok: false, lines };
  }
  try {
    await client.reportTrackerToken(result);
    writeTrackerCheck(d.root, { key, at: now(), state: result.state });
  } catch {
    // Unrecorded, the Office checks it again and tells the Hub then.
    lines.push(`허브에 확인 결과를 알리지 못했습니다. ${later}`);
  }
  if (result.state === "ok") {
    lines.push(`작업 기록 연결됨: ${printable(result.user)}`);
    return { ok: true, lines };
  }
  lines.push(
    ...(result.state === "moved"
      ? [`아직: ${TRACKER_MOVED}`]
      : [
          result.state === "refused" ? "아직: 트래커가 이 토큰을 받지 않습니다. 다시 넣으세요." : "아직: 이 Mac의 Office에 트래커 토큰이 없습니다. 넣으세요.",
          `  ${TRACKER_LOGIN_COMMAND}`,
        ]),
  );
  return { ok: false, lines };
}

/** The Mac's command that asks its question again (src/hub/installer.ts). */
const TRACKER_ON_COMMAND = "~/.pazmo/bin/pazmo-office tracker on";

export type TrackerConnectDeps = Omit<TrackerLoginDeps, "client"> & {
  client: (file: MacLinkFile) => Pick<MacClient, "trackerServer" | "reportTrackerToken" | "setTrackerRecords">;
};
/**
 * How `trackerConnect` ended, as the Mac's sh reads it off the exit status: `on` (0) the switch is on, `failed` (1) the
 * lines say why it is not, `refused` (3) the tracker does not take the token and `moved` (4) the Hub's tracker is no
 * longer at the address the person said yes to. After the last three nothing has changed; for the last two the Mac says so.
 */
export type TrackerConnectResult = { state: "on" | "failed" | "refused" | "moved"; lines: string[] };
export const TRACKER_CONNECT_EXIT: Record<TrackerConnectResult["state"], number> = { on: 0, failed: 1, refused: 3, moved: 4 };

/**
 * `container tracker-login --on [--address <url>]` (easy-tracker-setup T4: E3, E4, E8, E9, H1): the token of a person who
 * said yes, on standard input. The token is checked beside the one in place, on the server the Hub names now, which must
 * be at `address` when one is given; the order leaves no half state that misleads:
 * - a token the tracker refuses goes nowhere and turns nothing on, and the one in place stays;
 * - a token that works takes its place, the Hub hears it, and then the member's 작업 기록 goes on;
 * - when the check could not judge it (the tracker down) the yes still stands: the token takes its place, the Hub forgets
 *   what it held of the old one (else it would skip records for it), 작업 기록 goes on, and the Office checks later by
 *   itself. Only a token whose last check, on this very server, file and Mac, said that it works stays in place instead.
 * The yes is to the address of the server the Hub names now, and the token goes in with it (T6, E12).
 */
export async function trackerConnect(input: Buffer, d: TrackerConnectDeps, o: { address?: string } = {}): Promise<TrackerConnectResult> {
  const now = d.now ?? Date.now;
  const tokenFile = d.tokenFile ?? CONTAINER_TRACKER_TOKEN;
  const nothing = "아무것도 바꾸지 않았습니다.";
  const failed = (line: string): TrackerConnectResult => ({ state: "failed", lines: [line] });
  let token: string;
  try {
    token = tokenFromInput(input);
  } catch (error) {
    if (error instanceof OfficeError) return failed(`${error.message} ${nothing}`);
    throw error;
  }
  const file = d.link();
  if (!file) return failed(`이 Mac이 아직 허브에 연결되지 않았습니다. ${nothing} 허브 /mac의 설치 명령을 실행하세요.`);
  const client = d.client(file);
  let server: KitRecordServer | null;
  try {
    server = await client.trackerServer();
  } catch (error) {
    return failed(
      statusOf(error) === 404
        ? `허브가 아직 작업 기록을 모르는 버전입니다. ${nothing}`
        : statusOf(error) === 401
          ? `허브에서 이 Mac 연결이 해제됐습니다. ${nothing} 허브 /mac의 설치 명령을 다시 실행하세요.`
          : `허브에 닿지 않습니다. ${nothing} 네트워크와 VPN을 확인한 뒤 다시 실행하세요: ${TRACKER_ON_COMMAND}`,
    );
  }
  // The token goes only where the person was asked about: the very server it is checked on (E9).
  if (o.address !== undefined && (!server || !isAt(server, o.address))) return { state: "moved", lines: [] };
  if (!server) return failed(`허브에 트래커 MCP 서버가 없습니다. ${nothing}`);

  const candidate = join(dirname(tokenFile), `${TRACKER_TOKEN_TEMP}${randomUUID()}.new`);
  let result: Exclude<TokenCheck, { state: "refused" | "missing" | "moved" }>;
  let kept = false;
  try {
    agreeTo(candidate, token, server);
    writeTrackerToken(token, candidate);
    const claude = await d.claude();
    if (claude) d.say?.("트래커에 이 토큰이 통하는지 확인합니다(1~2분 걸릴 수 있습니다)");
    const checked: TokenCheck = claude
      ? await checkTrackerToken({ server, tokenFile: candidate, claude: { ...claude, ...(d.claudeMode ?? {}) }, ...(d.record ? { record: d.record } : {}) })
      : { state: "unchecked", code: "CLAUDE_NOT_READY", reason: "이 Office의 claude가 준비되지 않았습니다." };
    if (checked.state === "moved") return { state: "moved", lines: [] };
    if (checked.state !== "ok" && checked.state !== "unchecked") return { state: "refused", lines: [] };
    result = checked;
    const last = readTrackerCheck(d.root);
    kept =
      result.state === "unchecked" && last?.state === "ok" && last.key === trackerCheckKey(server, tokenFile, file.macId) && mayGoTo(d.root, tokenFile, server, file.macId) === true;
    if (!kept) {
      noSymlinks(tokenFile);
      placeToken(token, tokenFile, server, () => renameSync(candidate, tokenFile));
      if (result.state === "unchecked") writeTrackerCheck(d.root, { key: trackerCheckKey(server, tokenFile, file.macId), at: now(), state: "unchecked" });
    }
  } finally {
    rmSync(candidate, { force: true });
    rmSync(agreementPath(candidate), { force: true });
  }
  let told = result.state === "ok";
  if (result.state === "ok")
    try {
      await client.reportTrackerToken(result);
      writeTrackerCheck(d.root, { key: trackerCheckKey(server, tokenFile, file.macId), at: now(), state: "ok" });
    } catch {
      // Unrecorded, the Office checks it again and tells the Hub then.
      told = false;
    }
  try {
    // A Hub from before the word keeps what it held until the Office's own check.
    if (result.state === "unchecked" && !kept) await tellNewWord(client, "unchecked");
    await client.setTrackerRecords(true);
  } catch {
    return failed(`토큰은 이 Mac의 Office에 두었지만 허브에 닿지 않아 작업 기록을 켜지 못했습니다. 다시 실행하세요: ${TRACKER_ON_COMMAND}`);
  }
  const later = "Office가 나중에 다시 확인합니다.";
  const lines = [TRACKER_TURNED_ON];
  if (result.state === "ok") lines.push(`작업 기록 연결됨: ${printable(result.user)}`, ...(told ? [] : [`허브에 확인 결과를 알리지 못했습니다. ${later}`]));
  else lines.push(`토큰을 아직 확인하지 못했습니다: ${uncheckedReason(result.reason)}. ${kept ? "이미 있던 토큰을 그대로 쓰고, " : ""}${later}`);
  return { state: "on", lines };
}
