import type { IncomingMessage } from "node:http";
import { waitedFor, type WaitItem } from "./board-pages.ts";
import { officeVersionText } from "./pages.ts";
import { HUB_MAC_PROTOCOL } from "./protocol.ts";
import type { RateLimit } from "./rate-limit.ts";
import { FORM_LIMIT, json, readBody, type LinkHandler } from "./server.ts";
import { trackerRow } from "./setup.ts";
import { HubError, type HubStore, type Member } from "./store.ts";
import { TRACKER_KEY } from "./tracker-protocol.ts";
import type { TrackerSettings } from "./tracker-store.ts";

const invalid = (message: string): never => {
  throw new HubError("INVALID", 400, message);
};
/** Wrong types are refused, never coerced into something the store might accept. */
const str = (body: Record<string, unknown>, key: string): string =>
  typeof body[key] === "string" ? (body[key] as string) : invalid(`${key} 문자열이 필요합니다.`);
const num = (body: Record<string, unknown>, key: string): number | null =>
  body[key] === undefined || body[key] === null
    ? null
    : typeof body[key] === "number"
      ? (body[key] as number)
      : invalid(`${key} 숫자가 필요합니다.`);
function parse(raw: string): Record<string, unknown> {
  try {
    const value = JSON.parse(raw);
    if (value && typeof value === "object" && !Array.isArray(value)) return value;
  } catch {
    // fall through to the typed refusal
  }
  return invalid("JSON 객체가 필요합니다.");
}
type Method = "GET" | "POST";
/** The methods each route accepts; anything else is a 405. */
const ROUTES: Record<string, readonly Method[]> = {
  "/api/mac/start": ["POST"],
  "/api/mac/token": ["POST"],
  "/api/mac/repos": ["GET"],
  "/api/mac/setup": ["GET"],
  "/api/mac/link": ["POST"],
  "/api/mac/heartbeat": ["POST"],
  "/api/mac/revoke": ["POST"],
  "/api/mac/tracker": ["GET"],
  "/api/mac/tracker-token": ["POST"],
  "/api/mac/tracker-project": ["POST"],
  "/api/mac/tracker-records": ["GET", "POST"],
  "/api/mac/waiting": ["GET"],
};
const TOKEN_STATES = ["ok", "refused", "missing"] as const;

/**
 * Member-level API for a paired Mac: the device flow (`start`, `token`) needs no credential, everything else a Bearer Mac
 * token. Answers are always JSON and never carry a cookie; a member's browser session has no part here.
 */
export function macApi(
  store: HubStore,
  o: {
    base: () => string;
    clientKey: (req: IncomingMessage) => string;
    startLimit: RateLimit;
    /** The Office commit the Macs follow (office-in-container E3): in every heartbeat answer as `office`, so a Mac's
     * Office needs no other call to know it. Null or absent: the answer names none. */
    officeCommit?: string | null;
    /** The hub's install line, which a setup row that running it fixes gives (as /mac does); null on a hub without one. */
    install?: () => string | null;
    /** share-pool-distribution E6: after each heartbeat, a share waiting for an owner whose Mac is on may go to one. */
    beat?: () => void;
    /** tracker-records-kit-plans T5: the Hub's 작업 기록 settings (the server an Office checks a token on, the token
     * states). Absent: the tracker routes are 404, as on a hub from before them, and /api/mac/setup has no tracker row. */
    tracker?: Pick<TrackerSettings, "team" | "officeSettings" | "projectChecks" | "setProjectCheck" | "token" | "setTokenState" | "forgetToken" | "recordsOn" | "setRecords" | "guides" | "connection">;
    /** tracker-records-kit-plans T9: the Hub's projects (id and name), each with its 기록 안내 글 on
     * `/api/mac/tracker-records`. Absent: none are listed. */
    projects?: (member: Member) => { id: string; name: string }[];
    /** my-turn-on-hub E2: what waits on the member, as their board's 확인할 것 lists it. Absent (a hub without the
     * Story board): `/api/mac/waiting` answers no items. */
    waiting?: (member: Member) => WaitItem[];
    /** The clock `/api/mac/waiting` says how long each item waited by; tests set it. */
    now?: () => number;
  },
): LinkHandler {
  return async (req, res, url) => {
    if (req.headers["x-pazmo-hub-protocol"] !== HUB_MAC_PROTOCOL)
      return json(res, 426, {
        error: "PROTOCOL_MISMATCH",
        expected: HUB_MAC_PROTOCOL,
        message: `허브 프로토콜 ${HUB_MAC_PROTOCOL}이 필요합니다. 허브의 /mac에서 설치 명령을 다시 실행해 Office를 새 버전으로 맞추세요.`,
      });
    const path = url.pathname;
    const methods = Object.hasOwn(ROUTES, path) ? ROUTES[path] : undefined;
    if (!methods) return json(res, 404, { error: "NOT_FOUND", message: "찾을 수 없는 경로입니다." });
    if (!methods.includes(req.method as Method))
      return json(res, 405, { error: "METHOD", message: `${methods.join("/")} 요청만 받습니다.` });
    if (path === "/api/mac/start") {
      // Counted before the body is read, so a flood of bad or oversized starts spends the sender's own allowance.
      if (!o.startLimit.take(o.clientKey(req)))
        throw new HubError("RATE_LIMITED", 429, "설치 요청이 너무 많습니다. 잠시 뒤 Mac 터미널에서 설치 명령을 다시 실행하세요.");
      const started = store.startMac(str(parse(await readBody(req, FORM_LIMIT)), "name"));
      return json(res, 200, {
        deviceCode: started.deviceCode,
        userCode: started.userCode,
        // Only the short half: the page behind it needs a signed-in member, and the device code must never travel in a URL.
        approveUrl: `${o.base()}/mac/approve?code=${encodeURIComponent(started.userCode)}`,
        expiresIn: started.expiresIn,
      });
    }
    if (path === "/api/mac/token") return json(res, 200, store.pollMac(str(parse(await readBody(req, FORM_LIMIT)), "deviceCode")));
    const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization ?? "")?.[1];
    const authorize = () => (token ? store.mac(token) : null);
    const unauthorized = () =>
      json(res, 401, {
        error: "UNAUTHORIZED",
        message: "이 Mac 연결이 해제됐습니다. 허브의 /mac에서 설치 명령을 다시 실행하세요.",
      });
    // Looked up now for a cheap refusal, and again below for the routes that wait on a body.
    let mac = authorize();
    if (!mac) return unauthorized();
    if (path === "/api/mac/repos") return json(res, 200, { repos: store.macRepos(mac) });
    // my-turn-on-hub E2, E6: what waits on this Mac's member, the items of their board's 확인할 것 in its order, each
    // with the page's full address and how long it waited in the board's words. Only that member's; read only.
    if (path === "/api/mac/waiting") {
      const now = (o.now ?? Date.now)();
      const items = (o.waiting?.(mac.member) ?? []).map((w) => ({
        tone: w.tone,
        word: w.word,
        why: w.why,
        title: w.title,
        repo: w.repo,
        story: w.story,
        url: `${o.base()}${w.path}`,
        since: w.since,
        waited: waitedFor(w.since, now),
      }));
      return json(res, 200, { items });
    }
    // claude-plugin-installs-office D1: the member's four setup rows and the Office version line, in /mac's own words,
    // for the Mac's `mac status`. Read only.
    if (path === "/api/mac/setup") {
      const setup = store.macSetup(mac, o.install?.() ?? null);
      // tracker-records-kit-plans T5: the fifth row apart from `rows`, which a Mac from before it checks key by key.
      const tracker = o.tracker && o.tracker.team().kind !== null ? trackerRow(o.tracker.token(mac.member.id), setup.rows) : null;
      return json(res, 200, {
        rows: setup.rows,
        ready: setup.ready,
        version: officeVersionText(setup.office, o.officeCommit ?? null, { reason: true }),
        ...(tracker ? { tracker } : {}),
      });
    }
    // tracker-records-kit-plans T5: the Hub's tracker MCP server, for the member's Office to check its token on (null
    // when the Hub has none). No token is here: it is the Office's.
    if (path === "/api/mac/tracker") {
      if (!o.tracker) return json(res, 404, { error: "NOT_FOUND", message: "찾을 수 없는 경로입니다." });
      // easy-tracker-setup T3 (E11): with it, the keys this member saved that nobody looked up yet. An Office from before
      // reads only the server.
      const projectChecks = o.tracker.projectChecks(mac.member.id);
      return json(res, 200, { server: o.tracker.officeSettings(mac.member.id).server, ...(projectChecks.length ? { projectChecks } : {}) });
    }
    // tracker-records-kit-plans T9 (S7, E2): the member's own 작업 기록 switch, as the 작업 기록 연동 page's 내 설정
    // shows it, with each project's 기록 안내 글 (read only, as every member reads them there) and the 작업 기록 연결됨
    // row on a hub with a server. A POST turns the switch of this Mac's member, never anyone else's (the Mac token
    // names the member); it is the same switch and the same 작업 기록 켜짐/꺼짐 event as the page's.
    if (path === "/api/mac/tracker-records") {
      const tracker = o.tracker;
      if (!tracker) return json(res, 404, { error: "NOT_FOUND", message: "찾을 수 없는 경로입니다." });
      const view = (m: NonNullable<typeof mac>) => {
        const server = tracker.team().kind !== null;
        const guides = tracker.guides();
        // easy-tracker-setup E3, E4: with the picked tracker's name, address and token page. An Office from before reads past it.
        const connection = tracker.connection();
        return {
          recordsOn: tracker.recordsOn(m.member.id),
          server,
          ...(server ? { tracker: trackerRow(tracker.token(m.member.id), store.macSetup(m, o.install?.() ?? null).rows) } : {}),
          ...(connection ? { connection } : {}),
          projects: (o.projects?.(m.member) ?? []).map((p) => ({ id: p.id, name: p.name, guide: guides.get(p.id)?.guide ?? null })),
        };
      };
      if (req.method === "GET") return json(res, 200, view(mac));
      const body = parse(await readBody(req, FORM_LIMIT));
      // Checked again with no await before the change, as the routes below are.
      mac = authorize();
      if (!mac) return unauthorized();
      if (typeof body.on !== "boolean") invalid("on은 true 또는 false여야 합니다.");
      tracker.setRecords(mac.member, body.on as boolean);
      return json(res, 200, { ok: true, ...view(mac) });
    }
    // Nothing to type-check, so no body is required: a Mac that posts nothing can still disconnect itself. Its Office
    // leaves with the member's tracker token (mac disconnect removes it): the Hub knows no token of theirs until another
    // Office says.
    if (path === "/api/mac/revoke") {
      const revoked = store.revokeOwnMac(mac);
      o.tracker?.forgetToken(mac.member.id);
      return json(res, 200, revoked);
    }
    const raw = await readBody(req, FORM_LIMIT);
    // The Mac may have been revoked, or replaced by a newer one, while the body arrived. A stale Mac must not mint a link
    // (that would end the new Mac's link to the repo) or record a beat, so it is checked again with no await before the store call.
    mac = authorize();
    if (!mac) return unauthorized();
    const body = parse(raw);
    if (path === "/api/mac/link") return json(res, 200, store.macLink(mac, str(body, "repoId")));
    // tracker-records-kit-plans T5: what the member's Office found of its tracker token (H4 reads it, /mac shows it).
    if (path === "/api/mac/tracker-token") {
      if (!o.tracker) return json(res, 404, { error: "NOT_FOUND", message: "찾을 수 없는 경로입니다." });
      const state = str(body, "state");
      if (!(TOKEN_STATES as readonly string[]).includes(state)) invalid("state는 ok, refused, missing 중 하나여야 합니다.");
      const user = body.user === undefined || body.user === null ? null : str(body, "user");
      if (state === "ok" && (user === null || !TRACKER_KEY.test(user))) invalid("ok에는 트래커의 사용자 아이디(user)가 필요합니다.");
      o.tracker.setTokenState(mac.member.id, state as (typeof TOKEN_STATES)[number], state === "ok" ? user : null);
      return json(res, 200, { ok: true });
    }
    // easy-tracker-setup T3 (E11): what the member's Office found of a key they saved. An answer for a save that is no
    // longer the one asked about is taken and not kept.
    if (path === "/api/mac/tracker-project") {
      if (!o.tracker) return json(res, 404, { error: "NOT_FOUND", message: "찾을 수 없는 경로입니다." });
      const id = str(body, "id");
      const state = str(body, "state");
      if (state !== "found" && state !== "missing") invalid("state는 found, missing 중 하나여야 합니다.");
      const kept = o.tracker.setProjectCheck(mac.member.id, state === "found" ? { id, state, name: str(body, "name") } : { id, state: "missing" });
      return json(res, 200, { ok: true, kept });
    }
    const detail = body.detail === undefined || body.detail === null ? null : str(body, "detail");
    const report = body.office === undefined && body.update === undefined ? null : { office: body.office, update: body.update };
    const beat = store.macHeartbeat(mac, str(body, "state"), detail, num(body, "until"), report);
    try {
      o.beat?.();
    } catch {
      // The beat is recorded; the next beat or Office call gives the waiting shares out.
    }
    return json(res, 200, o.officeCommit ? { ...beat, office: o.officeCommit } : beat);
  };
}
