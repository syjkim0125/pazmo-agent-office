import { randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { fail, noSymlinks, OfficeError } from "../cli/project.ts";
import { HUB_MAC_PROTOCOL } from "../hub/protocol.ts";
import type { SetupRow } from "../hub/setup.ts";
import { TRACKER_PRESETS } from "../hub/tracker-presets.ts";
import { TRACKER_PROJECT_KEY, type KitRecordServer, type TrackerConnection, type TrackerProjectCheck, type TrackerProjectReport } from "../hub/tracker-protocol.ts";
import type { MacRepo, MacState } from "../hub/store.ts";
import { hubCall, printable } from "../runtime/hub-link.ts";
import { COMMIT } from "./office-version.ts";
import type { HeartbeatReport } from "./office-version.ts";
import { teamDir } from "./registry.ts";

/** How often the Mac asks whether the web has allowed it. */
export const MAC_POLL_MS = 3000;
/** A code lives 10 minutes (protocol), whatever longer life a Hub claims. */
const CODE_LIFE_S = 600;
const NAME_LIMIT = 60;
const DETAIL_LIMIT = 200;
const FILE = "mac-link.json";
/** Device codes and tokens are 43 characters of base64url. */
const SECRET = /^[A-Za-z0-9_-]{43}$/;
const USER_CODE = /^[BCDFGHJKLMNPQRSTVWXZ]{4}-\d{4}$/;

/** What this Mac keeps after it is allowed: the Mac token (the only secret) and who it belongs to. */
export type MacLinkFile = {
  version: 1;
  hub: string;
  macId: string;
  macToken: string;
  memberId: string;
  memberName: string;
  name: string;
};

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
const isStr = (value: unknown): value is string => typeof value === "string" && value.length > 0;
const isSecret = (value: unknown): value is string => typeof value === "string" && SECRET.test(value);
/** A reply that is not the documented shape is never trusted. Nothing the Hub sent is quoted: the reply may hold a token. */
const badResponse = (): never => fail("HUB_BAD_RESPONSE", "HUB_BAD_RESPONSE");

/** The hub as an origin: https, no path, query, fragment or user info, and a host that is safe to show in a shell command. */
export function hubOrigin(value: unknown): string | null {
  if (typeof value !== "string") return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  // Compared as a whole so that an empty "?" or "#" cannot slip through.
  return url.protocol === "https:" && url.href === `${url.origin}/` && /^[A-Za-z0-9.:[\]-]+$/.test(url.host) ? url.origin : null;
}
/** The command a person runs to start over; the Hub's /mac page shows the same one. */
export const rerunCommand = (hub: string): string => `curl -fsSL '${hub}/install.sh' | sh`;
/** Cut to `max` UTF-16 units without leaving half a surrogate pair, the unit the Hub counts in. */
function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const end = /[\ud800-\udbff]/.test(text[max - 1]) ? max - 1 : max;
  return text.slice(0, end);
}

/** The Mac's name for the Hub: the host name without `.local`, as the Hub accepts it (trimmed, no control characters, 1 to 60 characters). */
export function defaultMacName(host: string = hostname()): string {
  const name = printable(host).trim().replace(/\.local$/i, "").trim();
  return clip(name, NAME_LIMIT).trim() || "Mac";
}

export const macLinkPath = (root: string): string => join(teamDir(root), FILE);

/** The file's shape, with the names made printable. An invalid value says so without quoting any of it. */
function parseMacLink(value: unknown, where: string): MacLinkFile {
  const hub = isObject(value) ? hubOrigin(value.hub) : null;
  if (
    !isObject(value) || value.version !== 1 || !hub || !isSecret(value.macToken) ||
    !isStr(value.macId) || !isStr(value.memberId) || !isStr(value.memberName) || !isStr(value.name)
  )
    return fail("MAC_LINK_INVALID", `Mac 연결 파일(${where})이 올바르지 않습니다. 파일을 지운 뒤 허브의 /mac에서 설치 명령을 다시 실행하세요.`);
  return {
    version: 1, hub, macId: value.macId, macToken: value.macToken,
    memberId: value.memberId, memberName: printable(value.memberName), name: printable(value.name),
  };
}

/** Null when this Mac was never connected. A file others can read, or one that is not a link, is refused without quoting it. */
export function readMacLink(root: string): MacLinkFile | null {
  const file = macLinkPath(root);
  noSymlinks(file);
  if (!existsSync(file)) return null;
  if ((statSync(file).mode & 0o077) !== 0)
    fail("MAC_LINK_PERMISSIONS", `Mac 연결 파일(${file})을 다른 사람이 읽을 수 있습니다. chmod 600 '${file}'로 고치거나, 지운 뒤 허브의 /mac에서 설치 명령을 다시 실행하세요.`);
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    // The parser's own message can quote file content, which holds the token.
    return fail("MAC_LINK_INVALID", `Mac 연결 파일(${file})을 읽을 수 없습니다. 파일을 지운 뒤 허브의 /mac에서 설치 명령을 다시 실행하세요.`);
  }
  return parseMacLink(value, file);
}

/** Temporary file, then rename: a reader never sees half a link. 0600 in a 0700 folder. */
export function writeMacLink(root: string, value: MacLinkFile): void {
  const file = macLinkPath(root);
  const checked = parseMacLink(value, file);
  const dir = teamDir(root);
  noSymlinks(dir);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if ((statSync(dir).mode & 0o077) !== 0) chmodSync(dir, 0o700);
  noSymlinks(file);
  const tmp = join(dir, `${FILE}.${randomUUID()}.tmp`);
  try {
    writeFileSync(tmp, JSON.stringify(checked) + "\n", { mode: 0o600, flag: "wx" });
    renameSync(tmp, file);
  } catch (error) {
    rmSync(tmp, { force: true });
    throw error;
  }
}

export function removeMacLink(root: string): void {
  rmSync(macLinkPath(root), { force: true });
}

export type MacCall = (
  target: { hub: string; token?: string },
  method: "GET" | "POST",
  path: string,
  body?: unknown,
) => Promise<unknown>;
/** Public Hubs only: the certificate is checked with the system roots, never a pin. */
export const macCall: MacCall = (target, method, path, body) =>
  hubCall({ hub: target.hub, caPem: null, fingerprint: null, token: target.token }, method, path, body, HUB_MAC_PROTOCOL);

type Failure = "too-old" | "retry" | "fatal";
/** What a failed call to the start or poll route means: a Hub without the Mac routes (an answer a Hub with them never gives),
 * a moment that may pass (no connection, a timeout, a 5xx, a router's HTML 5xx page), or an answer that will not change. */
function classify(error: unknown): Failure {
  if (!isObject(error)) return "retry";
  const { status, code, message } = error;
  if (typeof status === "number") return status === 426 || status === 404 ? "too-old" : status >= 500 ? "retry" : "fatal";
  // hubCall names a body that is not JSON by its status; a login or error page is what a Hub without these routes answers.
  const page = typeof message === "string" ? /^HUB_BAD_RESPONSE_(\d{3})$/.exec(message) : null;
  if (page) return Number(page[1]) >= 500 ? "retry" : "too-old";
  return code === "HUB_TLS_UNTRUSTED" || error instanceof OfficeError ? "fatal" : "retry";
}

/** The approve page of the Hub for this code, and nothing else: the browser is only ever sent to https on `hub` (the
 * origin this Mac pairs with), never with user info, and never with more than the short user code in it. */
function approveUrl(value: unknown, userCode: string, deviceCode: string, hub: string): string {
  if (typeof value !== "string" || value.includes(deviceCode)) return badResponse();
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return badResponse();
  }
  const query = [...url.searchParams];
  return url.protocol === "https:" && url.origin === hub && !url.username && !url.password && !url.hash &&
    url.pathname === "/mac/approve" && query.length === 1 && query[0][0] === "code" && query[0][1] === userCode
    ? url.href
    : badResponse();
}

type Started = { deviceCode: string; userCode: string; url: string; lifeMs: number };
function parseStart(reply: unknown, hub: string): Started {
  if (!isObject(reply) || !isSecret(reply.deviceCode) || typeof reply.userCode !== "string" || !USER_CODE.test(reply.userCode)) return badResponse();
  const life = reply.expiresIn;
  if (typeof life !== "number" || !Number.isFinite(life) || life <= 0) return badResponse();
  return {
    deviceCode: reply.deviceCode,
    userCode: reply.userCode,
    url: approveUrl(reply.approveUrl, reply.userCode, reply.deviceCode, hub),
    lifeMs: Math.min(life, CODE_LIFE_S) * 1000,
  };
}

export type PairedMac = { macId: string; macToken: string; member: { id: string; name: string } };

/**
 * The device flow from the Mac's side: ask the Hub for a code, show it with the approve URL, open the browser, and ask every
 * `pollMs` until a signed-in member allows or denies it, or the code's life (bounded by the injected clock) runs out. The Hub hands
 * the token over exactly once, in the first answer after the allow; a lost answer means starting over. The device code lives only in
 * this function's variables and in the two requests; nothing said, opened or thrown holds it, or the token.
 */
export async function pairMac(o: {
  hub: string;
  name: string;
  open: (url: string) => Promise<void>;
  say: (line: string) => void;
  call?: MacCall;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  pollMs?: number;
}): Promise<PairedMac> {
  const hub = hubOrigin(o.hub);
  if (!hub) return fail("HUB_URL_INVALID", "허브 주소는 https://호스트 형식이어야 합니다. 경로, 쿼리, 사용자 정보는 넣지 마세요.");
  const call = o.call ?? macCall;
  const now = o.now ?? Date.now;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const pollMs = o.pollMs ?? MAC_POLL_MS;
  const rerun = rerunCommand(hub);
  const tooOld = () =>
    fail("HUB_TOO_OLD", `이 허브는 아직 Mac 연결을 지원하지 않습니다. 허브 관리자에게 허브를 새 버전으로 올려 달라고 요청한 뒤, Mac 터미널에서 다시 실행하세요: ${rerun}`);

  let reply: unknown;
  try {
    reply = await call({ hub }, "POST", "/api/mac/start", { name: o.name });
  } catch (error) {
    if (classify(error) === "too-old") return tooOld();
    throw error;
  }
  const { deviceCode, userCode, url, lifeMs } = parseStart(reply, hub);
  // The code's life began with the Hub's answer; this clock, not the Hub's, bounds the waiting.
  const deadline = now() + lifeMs;
  o.say(`브라우저에서 이 Mac을 허용해 주세요: ${url}`);
  o.say(`코드: ${userCode} (${Math.ceil(lifeMs / 60_000)}분 안에)`);
  try {
    await o.open(url);
  } catch {
    // The reason (a missing `open`, a sandbox) is the person's machine's business; the URL is already on screen.
    o.say("브라우저를 열지 못했습니다. 위 주소를 직접 열어 주세요.");
  }

  for (;;) {
    let poll: unknown;
    try {
      poll = await call({ hub }, "POST", "/api/mac/token", { deviceCode });
    } catch (error) {
      const failure = classify(error);
      if (failure === "too-old") return tooOld();
      if (failure === "fatal") throw error;
      // No connection, a timeout or a 5xx: the Hub may be restarting; the next question tells.
      poll = { state: "pending" };
    }
    if (!isObject(poll)) return badResponse();
    if (poll.state === "denied")
      return fail("MAC_DENIED", `허브에서 이 Mac 연결을 허용하지 않았습니다. 다시 하려면 Mac 터미널에서 실행하세요: ${rerun}`);
    if (poll.state === "expired")
      return fail("MAC_CODE_EXPIRED", `코드가 만료됐거나 이미 쓰였습니다. Mac 터미널에서 설치 명령을 다시 실행하세요: ${rerun}`);
    if (poll.state === "approved") {
      const member = poll.member;
      if (!isSecret(poll.macToken) || !isStr(poll.macId) || !isObject(member) || !isStr(member.id) || !isStr(member.name)) return badResponse();
      return { macId: poll.macId, macToken: poll.macToken, member: { id: member.id, name: printable(member.name) } };
    }
    if (poll.state !== "pending") return badResponse();
    if (now() >= deadline)
      return fail("MAC_CODE_EXPIRED", `코드가 만료됐습니다(${Math.ceil(lifeMs / 60_000)}분 안에 허용해야 합니다). Mac 터미널에서 설치 명령을 다시 실행하세요: ${rerun}`);
    await sleep(pollMs);
  }
}

/** The member's setup check as the Hub's /mac shows it (claude-plugin-installs-office D1): the four rows, whether they
 * all pass, and the version line of the Office the member's Mac runs (none while it is off or names no commit). */
export type MacSetup = { rows: SetupRow[]; ready: boolean; version: string | null; tracker?: SetupRow };
const ROW_KEYS: readonly SetupRow["key"][] = ["mac", "office", "runners", "repos"];
const ROW_STATES: readonly SetupRow["state"][] = ["pass", "wait", "checking"];
/** The Hub's setup answer, its words made printable; anything else is not trusted. */
function parseRow(row: unknown, keys: readonly SetupRow["key"][]): SetupRow {
  if (
    !isObject(row) || !keys.includes(row.key as SetupRow["key"]) || !ROW_STATES.includes(row.state as SetupRow["state"]) ||
    !isStr(row.label) || typeof row.text !== "string" || (row.command !== undefined && typeof row.command !== "string")
  )
    return badResponse();
  return {
    key: row.key as SetupRow["key"],
    label: printable(row.label),
    state: row.state as SetupRow["state"],
    text: printable(row.text),
    ...(typeof row.command === "string" ? { command: printable(row.command) } : {}),
  };
}
function parseSetup(reply: unknown): MacSetup {
  if (!isObject(reply) || !Array.isArray(reply.rows) || typeof reply.ready !== "boolean") return badResponse();
  const version = reply.version;
  if (version !== null && typeof version !== "string") return badResponse();
  const rows = reply.rows.map((row: unknown) => parseRow(row, ROW_KEYS));
  // tracker-records-kit-plans T5: the 작업 기록 연결됨 row, apart from the four, on a hub with a tracker server.
  const tracker = reply.tracker === undefined || reply.tracker === null ? undefined : parseRow(reply.tracker, ["tracker"]);
  return { rows, ready: reply.ready, version: version === null ? null : printable(version), ...(tracker ? { tracker } : {}) };
}

/** What the member's Office found of its tracker token, as it tells the Hub (T5). */
export type TrackerTokenReport = { state: "ok"; user: string } | { state: "refused" | "missing" | "moved" };
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const HEADER_NAME = /^[A-Za-z][A-Za-z0-9-]{0,63}$/;
/** The Hub's tracker MCP server as `/api/mac/tracker` gives it; anything else is not trusted (the recording run checks
 * it again before it starts anything). */
function parseTrackerServer(reply: unknown): KitRecordServer | null {
  if (!isObject(reply) || !("server" in reply)) return badResponse();
  const v = reply.server;
  if (v === null) return null;
  if (!isObject(v) || (v.kind !== "image" && v.kind !== "url") || !isStr(v.ref) || v.ref.length > 500 || !Array.isArray(v.settings)) return badResponse();
  if (v.tokenName !== null && (typeof v.tokenName !== "string" || !(ENV_NAME.test(v.tokenName) || HEADER_NAME.test(v.tokenName)))) return badResponse();
  const settings = parseSettings(v.settings);
  return settings ? { kind: v.kind, ref: v.ref, settings, tokenName: v.tokenName as string | null } : badResponse();
}
/** The server's settings, or null when they are not `NAME=value` pairs of a size the Hub takes. */
function parseSettings(raw: unknown): KitRecordServer["settings"] | null {
  if (!Array.isArray(raw) || raw.length > 40) return null;
  const settings = raw.flatMap((x: unknown) =>
    isObject(x) && typeof x.name === "string" && ENV_NAME.test(x.name) && typeof x.value === "string" && x.value.length <= 1000 ? [{ name: x.name, value: x.value }] : [],
  );
  return settings.length === raw.length ? settings : null;
}
/** easy-tracker-setup T3 (E11): the keys to look up, none from a Hub from before them. One that is not whole is left out:
 * the token check that comes in the same answer never fails for it. */
function parseProjectChecks(reply: unknown): TrackerProjectCheck[] {
  const list = isObject(reply) && Array.isArray(reply.projectChecks) ? reply.projectChecks.slice(0, 50) : [];
  return list.flatMap((c: unknown) => {
    const settings = isObject(c) ? parseSettings(c.settings) : null;
    return isObject(c) && settings && isStr(c.id) && c.id.length <= 200 && typeof c.key === "string" && TRACKER_PROJECT_KEY.test(c.key) && isStr(c.guide) && c.guide.length <= 10000
      ? [{ id: c.id, key: c.key, settings, guide: c.guide }]
      : [];
  });
}

/**
 * tracker-records-kit-plans T9 (S7, E2): the member's 작업 기록 as `/api/mac/tracker-records` gives it: the switch,
 * whether the Hub has a tracker MCP server, the 작업 기록 연결됨 row on a hub with one, and every project with its
 * 기록 안내 글 (null when it has none). Names and guides keep their line ends; other control characters are spaces.
 */
export type TrackerRecordsView = {
  recordsOn: boolean;
  server: boolean;
  tracker: SetupRow | null;
  /** easy-tracker-setup E3, E4: the tracker picked by name; null for 직접 입력, none, or a Hub from before it. */
  connection: TrackerConnection | null;
  /** easy-tracker-setup E14: the name of the picked tracker whose address is still empty; null on 직접 입력, or from a Hub from before it. */
  emptyAddress: string | null;
  projects: { id: string; name: string; guide: string | null }[];
};
const guideText = (text: string) => text.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g, " ");
/**
 * The connection's values go to the Mac's sh and its browser, so each is a plain one: a short name, an https address as
 * the Hub stores it and a page under it. Anything else counts as none (the Mac then asks without a page).
 */
function parseConnection(v: unknown): TrackerConnection | null {
  if (!isObject(v) || !isStr(v.label) || !isStr(v.address) || !isStr(v.tokenPage)) return null;
  const { label, address, tokenPage } = v;
  const url = /^https:\/\/(?:[a-z0-9.-]+|\[[0-9a-f:.]+\])(?::\d{1,5})?(?:\/[A-Za-z0-9._~-]+)*$/;
  return /^[\p{L}\p{N}]+(?: [\p{L}\p{N}]+)*$/u.test(label) && label.length <= 30 && address.length <= 300 && url.test(address) && tokenPage.length <= 600 && tokenPage.startsWith(`${address}/`) && /^[A-Za-z0-9._~:/?&=%[\]-]+$/.test(tokenPage)
    ? { label, address, tokenPage }
    : null;
}
function parseTrackerRecords(reply: unknown): TrackerRecordsView {
  if (!isObject(reply) || typeof reply.recordsOn !== "boolean" || typeof reply.server !== "boolean" || !Array.isArray(reply.projects))
    return badResponse();
  const tracker = reply.tracker === undefined || reply.tracker === null ? null : parseRow(reply.tracker, ["tracker"]);
  const projects = reply.projects.map((p: unknown) =>
    isObject(p) && isStr(p.id) && isStr(p.name) && (p.guide === null || typeof p.guide === "string")
      ? { id: p.id, name: printable(p.name), guide: p.guide === null ? null : guideText(p.guide) }
      : badResponse(),
  );
  const picked = reply.emptyAddress;
  const emptyAddress = typeof picked === "string" && Object.hasOwn(TRACKER_PRESETS, picked) ? TRACKER_PRESETS[picked as keyof typeof TRACKER_PRESETS].label : null;
  return { recordsOn: reply.recordsOn, server: reply.server, tracker, connection: parseConnection(reply.connection), emptyAddress, projects };
}
/**
 * easy-tracker-setup T5 (E10): the projects' keys as `/api/mac/tracker-keys` gives them: the key ("" for none), what is
 * known of it (E11, the page's words), whether this Mac's member may change it, and else who may. `off` says why keys
 * are not used now.
 */
export type TrackerKeysView = {
  off: string | null;
  projects: { id: string; name: string; key: string; check: string | null; may: boolean; editors: string | null }[];
};
function parseTrackerKeys(reply: unknown): TrackerKeysView {
  if (!isObject(reply) || !Array.isArray(reply.projects)) return badResponse();
  const line = (v: unknown) => (v === null ? null : isStr(v) ? printable(v) : badResponse());
  const projects = reply.projects.map((p: unknown) =>
    isObject(p) && isStr(p.id) && isStr(p.name) && isProjectKey(p.key, true) && typeof p.may === "boolean"
      ? { id: p.id, name: printable(p.name), key: p.key, check: line(p.check), may: p.may, editors: line(p.editors) }
      : badResponse(),
  );
  return { off: line(reply.off), projects };
}
const isProjectKey = (v: unknown, none = false): v is string => typeof v === "string" && ((none && v === "") || TRACKER_PROJECT_KEY.test(v));

/** The Mac routes a connected Mac uses, under its Mac token. Hub errors pass through with their `status` and `code`. */
export type MacClient = {
  /** The repos this Mac's member owns, with whether this Mac already holds a live link to each. */
  repos(): Promise<MacRepo[]>;
  /** The member's setup check as the Hub's /mac shows it, read only (claude-plugin-installs-office D1). */
  setup(): Promise<MacSetup>;
  /** Mints this Mac's repo link; the token is the repo link's secret and is given only here. */
  link(repoId: string): Promise<{ token: string; member: { id: string; name: string }; repoId: string; repoName: string }>;
  /** `until` is when a limited Mac tries again (ms), or null. `report` adds this Office's version and update (a Hub from
   * before them ignores it). Answers the Office commit the Hub tells the Macs to run, or null when it tells none. */
  heartbeat(state: MacState, detail: string | null, until: number | null, report?: HeartbeatReport): Promise<{ office: string | null }>;
  /** Ends this Mac on the Hub, with every repo link it minted. */
  revoke(): Promise<void>;
  /** tracker-records-kit-plans T5: the Hub's tracker MCP server (null: none). A Hub from before it answers 404. */
  trackerServer(): Promise<KitRecordServer | null>;
  /** easy-tracker-setup T3 (E11): the same, with the project keys this member saved that their Office looks up. */
  tracker(): Promise<{ server: KitRecordServer | null; projectChecks: TrackerProjectCheck[] }>;
  /** easy-tracker-setup T3 (E11): what this Office found of one of those keys. */
  reportTrackerProject(report: TrackerProjectReport): Promise<void>;
  /** tracker-records-kit-plans T5: what this Office found of the member's tracker token; never the token. `unchecked`
   * (easy-tracker-setup T4): another token is in place that nobody could check yet; `moved` (T6, E12): the member agreed to
   * another address than the Hub's. A Hub from before either word answers it 400. */
  reportTrackerToken(report: TrackerTokenReport | { state: "unchecked" }): Promise<void>;
  /** tracker-records-kit-plans T9: the member's 작업 기록 (TrackerRecordsView). A Hub from before it answers 404. */
  trackerRecords(): Promise<TrackerRecordsView>;
  /** tracker-records-kit-plans T9: turns the member's own 작업 기록 on or off; answers the view after it. */
  setTrackerRecords(on: boolean): Promise<TrackerRecordsView>;
  /** easy-tracker-setup T5 (E10): the projects' keys. A Hub from before it answers 404. */
  trackerKeys(): Promise<TrackerKeysView>;
  /** easy-tracker-setup T5 (E10): saves a project's key as this Mac's member; answers the key as the Hub keeps it. */
  saveTrackerKey(projectId: string, key: string): Promise<string>;
  /** my-turn-on-hub E2: what waits on the member, as their board's 확인할 것 lists it (`total`: how many the Hub listed,
   * `items`: the first of them, at most WAITING_MAX). A Hub from before it answers 404. */
  waiting(): Promise<{ items: MacWaiting[]; total: number }>;
};

/** One thing that waits on the member (my-turn-on-hub E2), in the Hub's words: printable, never markup. */
export type MacWaiting = { word: string; title: string; repo: string | null; story: number | null; url: string; waited: string };
/** At most this many items are taken from one answer: a board's 확인할 것 has far fewer; the rest are only counted. */
export const WAITING_MAX = 50;
function parseWaiting(reply: unknown): { items: MacWaiting[]; total: number } {
  if (!isObject(reply) || !Array.isArray(reply.items)) return badResponse();
  const line = (v: unknown, max: number) => (isStr(v) ? printable(v).slice(0, max) : badResponse());
  const items = reply.items.slice(0, WAITING_MAX).map((item: unknown): MacWaiting => {
    if (!isObject(item)) return badResponse();
    const story = item.story === null || item.story === undefined ? null : Number.isSafeInteger(item.story) ? (item.story as number) : badResponse();
    const url = line(item.url, 2000);
    if (!/^https?:\/\//.test(url)) return badResponse();
    return {
      word: line(item.word, 40),
      title: line(item.title, 200),
      repo: item.repo === null || item.repo === undefined ? null : line(item.repo, 200),
      story,
      url,
      waited: line(item.waited, 20),
    };
  });
  return { items, total: reply.items.length };
}

/** A heartbeat's version report as the Hub takes it (docs/stories/office-in-container.md E3). */
function reportBody(r: HeartbeatReport): { office: { commit: string | null; auto: boolean }; update: HeartbeatReport["update"] } {
  const commit = r.office.commit !== null && COMMIT.test(r.office.commit) ? r.office.commit : null;
  const update =
    r.update && COMMIT.test(r.update.target)
      ? { state: r.update.state, target: r.update.target, reason: r.update.reason === null ? null : clip(printable(r.update.reason), DETAIL_LIMIT) || null }
      : null;
  return { office: { commit, auto: commit !== null && r.office.auto === true }, update };
}

export function macClient(file: MacLinkFile, call: MacCall = macCall): MacClient {
  const send = (method: "GET" | "POST", path: string, body?: unknown): Promise<unknown> =>
    call({ hub: file.hub, token: file.macToken }, method, path, body);
  const ok = (reply: unknown): void => {
    if (!isObject(reply) || reply.ok !== true) badResponse();
  };
  return {
    async repos() {
      const reply = await send("GET", "/api/mac/repos");
      if (!isObject(reply) || !Array.isArray(reply.repos)) return badResponse();
      return reply.repos.map((item: unknown): MacRepo =>
        isObject(item) && isStr(item.repoId) && isStr(item.name) && isStr(item.remote) && typeof item.linked === "boolean"
          ? { repoId: item.repoId, name: printable(item.name), remote: item.remote, linked: item.linked }
          : badResponse(),
      );
    },
    async setup() {
      return parseSetup(await send("GET", "/api/mac/setup"));
    },
    async waiting() {
      return parseWaiting(await send("GET", "/api/mac/waiting"));
    },
    async link(repoId) {
      const reply = await send("POST", "/api/mac/link", { repoId });
      const member = isObject(reply) ? reply.member : null;
      return isObject(reply) && isSecret(reply.token) && isObject(member) && isStr(member.id) && isStr(member.name) &&
        reply.repoId === repoId && isStr(reply.repoName)
        ? { token: reply.token, member: { id: member.id, name: printable(member.name) }, repoId, repoName: printable(reply.repoName) }
        : badResponse();
    },
    async heartbeat(state, detail, until, report) {
      // What the Hub refuses is made acceptable here: a beat is never lost to a runner name or a reason that is too
      // long, nor to a retry time that is not a safe non-negative integer (sent as none), nor to a version that is not
      // a full commit (sent as none).
      const reply = await send("POST", "/api/mac/heartbeat", {
        state,
        detail: detail === null ? null : clip(printable(detail), DETAIL_LIMIT),
        until: typeof until === "number" && Number.isSafeInteger(until) && until >= 0 ? until : null,
        ...(report ? reportBody(report) : {}),
      });
      ok(reply);
      // Anything but a full commit is no commit: a change of version never starts from a value it cannot check.
      const office = isObject(reply) ? reply.office : undefined;
      return { office: typeof office === "string" && COMMIT.test(office) ? office : null };
    },
    async revoke() {
      ok(await send("POST", "/api/mac/revoke", {}));
    },
    async trackerServer() {
      return parseTrackerServer(await send("GET", "/api/mac/tracker"));
    },
    async tracker() {
      const reply = await send("GET", "/api/mac/tracker");
      return { server: parseTrackerServer(reply), projectChecks: parseProjectChecks(reply) };
    },
    async reportTrackerProject(report) {
      ok(await send("POST", "/api/mac/tracker-project", report));
    },
    async reportTrackerToken(report) {
      ok(await send("POST", "/api/mac/tracker-token", { state: report.state, user: report.state === "ok" ? report.user : null }));
    },
    async trackerRecords() {
      return parseTrackerRecords(await send("GET", "/api/mac/tracker-records"));
    },
    async setTrackerRecords(on) {
      const reply = await send("POST", "/api/mac/tracker-records", { on });
      ok(reply);
      const view = parseTrackerRecords(reply);
      return view.recordsOn === on ? view : badResponse();
    },
    async trackerKeys() {
      return parseTrackerKeys(await send("GET", "/api/mac/tracker-keys"));
    },
    async saveTrackerKey(projectId, key) {
      const reply = await send("POST", "/api/mac/tracker-keys", { project: projectId, key });
      ok(reply);
      return isObject(reply) && isProjectKey(reply.key) ? reply.key : badResponse();
    },
  };
}
