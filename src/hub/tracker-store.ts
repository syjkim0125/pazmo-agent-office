import type { DatabaseSync } from "node:sqlite";
import { transaction } from "../core/approvals.ts";
import { TRACKER_LOGIN_COMMAND } from "./setup.ts";
import { TRACKER_KEY } from "./tracker-protocol.ts";
import { HubError, type Member } from "./store.ts";

/**
 * tracker-records-kit-plans T1: the Hub's 작업 기록 settings. One tracker MCP server for the Hub (H6, H7: only an
 * admin sets it), its non-secret server settings and the name the token is handed under; a 기록 안내 글 per project
 * (H6); and each member's 작업 기록 switch, off unless they turned it on. The token itself is never here (H8, E9): it
 * stays in each member's Office data volume. An empty server stops every record (the plan's roll back).
 * `hub_tracker_events` keeps the planned events (작업 기록 켜짐/꺼짐, 팀 설정 저장); later tasks add their own kinds.
 * Its tables reference `hub_members` and `hub_projects`, so HubStore and StoryBoard run first on the same db.
 */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS hub_tracker_team(id INTEGER PRIMARY KEY CHECK(id=1),server TEXT NOT NULL,settings TEXT NOT NULL,token_name TEXT NOT NULL,issue_url TEXT NOT NULL DEFAULT '',updated_by TEXT NOT NULL REFERENCES hub_members(id),updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS hub_tracker_guides(project_id TEXT PRIMARY KEY REFERENCES hub_projects(id),guide TEXT NOT NULL,updated_by TEXT NOT NULL REFERENCES hub_members(id),updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS hub_tracker_members(member_id TEXT PRIMARY KEY REFERENCES hub_members(id),records_on INTEGER NOT NULL CHECK(records_on IN (0,1)),updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS hub_tracker_events(id INTEGER PRIMARY KEY AUTOINCREMENT,member_id TEXT NOT NULL REFERENCES hub_members(id),kind TEXT NOT NULL,detail TEXT,at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS hub_tracker_tokens(member_id TEXT PRIMARY KEY REFERENCES hub_members(id),state TEXT NOT NULL CHECK(state IN ('ok','refused','missing')),user TEXT,checked_at INTEGER NOT NULL);
`;

export const TRACKER_LIMITS = { server: 500, settingLines: 40, settingLine: 1000, tokenName: 64, issueUrl: 500, guide: 4000 };
/** E2: the Mac command a member runs to put their token in; the Hub only names it. */
export const TRACKER_LOGIN = TRACKER_LOGIN_COMMAND;

/** A container image pinned by digest (D2): `[registry[:port]/]path[:tag]@sha256:<64 hex>`. */
const IMAGE = /^(?:[a-z0-9]+(?:[.-][a-z0-9]+)*(?::\d{1,5})?\/)?[a-z0-9]+(?:(?:[._]|__|-+)[a-z0-9]+)*(?:\/[a-z0-9]+(?:(?:[._]|__|-+)[a-z0-9]+)*)*(?::[A-Za-z0-9_][A-Za-z0-9_.-]{0,127})?@sha256:[0-9a-f]{64}$/;
/** An environment variable name: what an image server reads its settings and the token from. */
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
/** A header name: what a URL server may take the token in instead of Authorization. */
const HEADER_NAME = /^[A-Za-z][A-Za-z0-9-]{0,63}$/;
/** A setting whose name says it holds a secret: tokens and passwords never go to the Hub (E9, D4). */
const SECRET_NAME = /TOKEN|SECRET|PASSWORD|PASSWD|API_?KEY|PRIVATE_?KEY|CREDENTIAL/i;
/** Where the 이슈 주소 takes the issue key (H9). */
export const ISSUE_KEY_SLOT = "{key}";
/**
 * H12: the recording claude expands `${NAME}` anywhere in its MCP config, with no escape, from an environment that
 * holds the member's tokens (D8); the Office refuses such a value at every record, so the Hub refuses it on [저장].
 */
const EXPANDS = "${";
const expandsWhy = "기록용 claude가 ${…}를 다른 값으로 바꿔 읽습니다";

export type TrackerServerKind = "image" | "url";
export type TrackerSetting = { name: string; value: string };
/** The team settings as stored; `server` "" means no tracker MCP server (nobody records). */
export type TrackerTeam = {
  server: string;
  kind: TrackerServerKind | null;
  settings: TrackerSetting[];
  tokenName: string;
  /** H9: the issue address with `{key}` where the key goes; "" shows keys as text (D12). */
  issueUrl: string;
  updatedAt: number | null;
  updatedBy: { id: string; name: string } | null;
};
export type TrackerGuide = { projectId: string; guide: string; updatedAt: number };
/** What the admin's form sends: the team fields as typed, and a guide per project id ("" removes it). */
export type TrackerInput = { server: string; settings: string; tokenName: string; issueUrl?: string; guides: Record<string, string> };
/**
 * What an Office needs to record for a member (T3, T4 read it through the Mac API later): whether this member records,
 * the server to start (null when the Hub has none), and each project's guide. No token: the Office holds it.
 * For an image `tokenName` is the environment variable the token goes in; for a URL it is the header, or null for
 * `Authorization`.
 */
export type TrackerOfficeSettings = {
  recordsOn: boolean;
  server: { kind: TrackerServerKind; ref: string; settings: TrackerSetting[]; tokenName: string | null } | null;
  guides: { projectId: string; guide: string }[];
};
/** `token_ok` / `token_not_ok` (T5): 토큰 통함 / 안 통함, when what a member's Office found of the token changed. */
export type TrackerEventKind = "records_on" | "records_off" | "settings_saved" | "token_ok" | "token_not_ok";
/**
 * What the Hub knows of a member's tracker token (T4 reads it, T5 reports it from the member's Office): `ok` the tracker
 * took it, `refused` the tracker did not, `missing` the Office has none; `unknown` until an Office has said (no row).
 * Only `refused` and `missing` count as "no working token" for H4.
 */
export type TrackerTokenState = "unknown" | "ok" | "refused" | "missing";
export type TrackerEvent = { kind: string; detail: string | null; at: number };
/** What the Hub knows of a member's token for the /mac row (T5): its state, the tracker's id of its user when it works. */
export type TrackerTokenView = { state: TrackerTokenState; user: string | null; checkedAt: number | null };

type Arg = string | number | null;
const invalid = (message: string): never => {
  throw new HubError("INVALID", 400, message);
};

/** The kind of a server value, or an INVALID refusal saying what the field takes. "" is no server. */
export function serverKind(raw: string): TrackerServerKind | null {
  const value = raw.trim();
  if (value === "") return null;
  if (value.length > TRACKER_LIMITS.server) invalid(`트래커 MCP 서버는 ${TRACKER_LIMITS.server}자 이하로 적어주세요.`);
  if (/\s/.test(value)) invalid("트래커 MCP 서버에는 띄어쓰기나 줄바꿈 없이 하나만 적어주세요.");
  if (value.includes(EXPANDS)) invalid(`트래커 MCP 서버에는 \${ 를 넣을 수 없습니다(${expandsWhy}).`);
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      return invalid("트래커 MCP 서버 주소를 읽을 수 없습니다. https://로 시작하는 주소를 적어주세요.");
    }
    if (url.protocol !== "https:") invalid("트래커 MCP 서버 주소는 https://로 시작해야 합니다.");
    if (url.username || url.password || /[?#]/.test(value))
      invalid("트래커 MCP 서버 주소에 사용자 정보나 ? # 뒤 값을 넣지 마세요. 토큰은 각자 Mac에서 넣습니다.");
    return "url";
  }
  if (!IMAGE.test(value))
    invalid("트래커 MCP 서버는 sha256 다이제스트로 고정한 이미지(예: ghcr.io/team/tracker-mcp@sha256:<64자리>) 또는 https:// 주소여야 합니다.");
  return "image";
}

/** Server settings typed one `NAME=value` per line: trimmed, empty lines dropped, each checked. */
export function parseSettings(raw: string, tokenName = ""): TrackerSetting[] {
  const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length > TRACKER_LIMITS.settingLines) invalid(`서버 설정은 ${TRACKER_LIMITS.settingLines}줄 이하로 적어주세요.`);
  const seen = new Set<string>();
  return lines.map((line, i) => {
    const n = i + 1;
    if (line.length > TRACKER_LIMITS.settingLine) invalid(`서버 설정 ${n}번째 줄이 너무 깁니다. 한 줄 ${TRACKER_LIMITS.settingLine}자 이하로 적어주세요.`);
    const at = line.indexOf("=");
    const name = at < 0 ? line : line.slice(0, at).trim();
    if (at < 0 || !ENV_NAME.test(name)) invalid(`서버 설정 ${n}번째 줄은 이름=값 형식이어야 합니다(이름은 영문·숫자·밑줄). 예: JIRA_URL=https://jira.example.com`);
    if (SECRET_NAME.test(name) || (tokenName !== "" && name === tokenName))
      invalid(`서버 설정 ${n}번째 줄(${name})은 비밀 값으로 보입니다. 토큰·비밀번호는 허브에 넣지 말고 각자 Mac에서 넣습니다.`);
    if (seen.has(name)) invalid(`서버 설정에 ${name}이(가) 두 번 있습니다.`);
    seen.add(name);
    const value = line.slice(at + 1).trim();
    if (value.includes(EXPANDS)) invalid(`서버 설정 ${n}번째 줄(${name})의 값에는 \${ 를 넣을 수 없습니다(${expandsWhy}).`);
    return { name, value };
  });
}

/** The 토큰을 넘길 이름 for a server kind: required for an image (an environment variable), optional for a URL (a header). */
export function checkTokenName(raw: string, kind: TrackerServerKind | null): string {
  const name = raw.trim();
  if (name === "") {
    if (kind === "image") invalid("이미지로 띄우는 서버는 토큰을 넘길 이름이 있어야 합니다. 예: JIRA_PERSONAL_TOKEN");
    return "";
  }
  if (kind === "url" ? !HEADER_NAME.test(name) && !ENV_NAME.test(name) : !ENV_NAME.test(name))
    invalid(`토큰을 넘길 이름은 영문으로 시작하는 ${TRACKER_LIMITS.tokenName}자 이하의 영문·숫자·밑줄이어야 합니다. 예: JIRA_PERSONAL_TOKEN`);
  return name;
}

/**
 * H9: the 이슈 주소 as typed: "" for none, else an https:// address without user info holding `{key}` once, after its
 * host (the key never decides where the link goes), and no `${` (H12, as the other fields).
 */
export function issueUrlOf(raw: string): string {
  const value = raw.trim();
  if (value === "") return "";
  const example = "예: https://jira.example.com/browse/{key}";
  if (value.length > TRACKER_LIMITS.issueUrl) invalid(`이슈 주소는 ${TRACKER_LIMITS.issueUrl}자 이하로 적어주세요.`);
  if (/\s/.test(value)) invalid("이슈 주소에는 띄어쓰기나 줄바꿈 없이 주소 하나만 적어주세요.");
  if (value.includes(EXPANDS)) invalid(`이슈 주소에는 \${ 를 넣을 수 없습니다(${expandsWhy}). 키 자리는 {key}로 적어주세요. ${example}`);
  if (!/^https:\/\//i.test(value)) invalid(`이슈 주소는 https://로 시작해야 합니다. ${example}`);
  if (value.split(ISSUE_KEY_SLOT).length !== 2) invalid(`이슈 주소에는 키 자리 {key}가 한 번 들어가야 합니다. ${example}`);
  const parse = (key: string): URL | null => {
    try {
      return new URL(value.replace(ISSUE_KEY_SLOT, () => key));
    } catch {
      return null;
    }
  };
  const a = parse("KEY-1");
  const b = parse("OTHER-2");
  if (!a || !b || a.protocol !== "https:" || !a.hostname) invalid(`이슈 주소를 읽을 수 없습니다. ${example}`);
  if (a!.username || a!.password) invalid("이슈 주소에 사용자 정보를 넣지 마세요. 토큰은 각자 Mac에서 넣습니다.");
  if (a!.host !== b!.host) invalid(`이슈 주소의 {key}는 주소의 호스트 뒤(경로나 ? 뒤)에 두세요. ${example}`);
  return value;
}

/**
 * H9: the address of issue `key` from the admin's 이슈 주소, the key URL-encoded in place of `{key}`; null when there is
 * no address or the key is not one the records take (TRACKER_KEY): the key then shows as text (D12).
 */
export function trackerIssueHref(issueUrl: string, key: string): string | null {
  if (!issueUrl || !/^https:\/\//i.test(issueUrl) || issueUrl.split(ISSUE_KEY_SLOT).length !== 2 || !TRACKER_KEY.test(key)) return null;
  return issueUrl.replace(ISSUE_KEY_SLOT, () => encodeURIComponent(key));
}

export class TrackerSettings {
  #db: DatabaseSync;
  #now: () => number;
  constructor(db: DatabaseSync, now: () => number = Date.now) {
    this.#db = db;
    this.#now = now;
    db.exec(SCHEMA);
    // H9: the 이슈 주소 came after the table; a Hub from before keeps none ("": keys as text).
    const columns = new Set(db.prepare("PRAGMA table_info(hub_tracker_team)").all().map((c) => (c as { name: string }).name));
    if (!columns.has("issue_url")) db.exec("ALTER TABLE hub_tracker_team ADD COLUMN issue_url TEXT NOT NULL DEFAULT ''");
  }
  #get<T>(sql: string, ...args: Arg[]) {
    const row = this.#db.prepare(sql).get(...args);
    return row ? ({ ...row } as T) : undefined;
  }
  #all<T>(sql: string, ...args: Arg[]) {
    return this.#db.prepare(sql).all(...args).map((row) => ({ ...row }) as T);
  }
  #run(sql: string, ...args: Arg[]) {
    this.#db.prepare(sql).run(...args);
  }
  #event(memberId: string, kind: TrackerEventKind, detail: string | null) {
    this.#run("INSERT INTO hub_tracker_events(member_id,kind,detail,at) VALUES (?,?,?,?)", memberId, kind, detail, this.#now());
  }

  team(): TrackerTeam {
    const row = this.#get<{ server: string; settings: string; token_name: string; issue_url: string; updated_at: number; updated_by: string; name: string }>(
      "SELECT t.server,t.settings,t.token_name,t.issue_url,t.updated_at,t.updated_by,m.name FROM hub_tracker_team t JOIN hub_members m ON m.id=t.updated_by WHERE t.id=1",
    );
    if (!row) return { server: "", kind: null, settings: [], tokenName: "", issueUrl: "", updatedAt: null, updatedBy: null };
    return {
      server: row.server,
      kind: row.server === "" ? null : /^https:\/\//i.test(row.server) ? "url" : "image",
      settings: row.settings === "" ? [] : row.settings.split("\n").map((l) => ({ name: l.slice(0, l.indexOf("=")), value: l.slice(l.indexOf("=") + 1) })),
      tokenName: row.token_name,
      issueUrl: row.issue_url,
      updatedAt: row.updated_at,
      updatedBy: { id: row.updated_by, name: row.name },
    };
  }
  /** Every project's guide that is set, by project id. */
  guides(): Map<string, TrackerGuide> {
    return new Map(
      this.#all<{ project_id: string; guide: string; updated_at: number }>("SELECT project_id,guide,updated_at FROM hub_tracker_guides").map((g) => [
        g.project_id,
        { projectId: g.project_id, guide: g.guide, updatedAt: g.updated_at },
      ]),
    );
  }
  guide(projectId: string): string | null {
    return this.#get<{ guide: string }>("SELECT guide FROM hub_tracker_guides WHERE project_id=?", projectId)?.guide ?? null;
  }

  /**
   * The admin's [저장] (E1): the team fields and every project's guide, all checked before anything is written, in one
   * transaction. Anyone else is FORBIDDEN (H7, E9). A guide for a project that does not exist is INVALID.
   */
  save(member: Member, input: TrackerInput): { team: TrackerTeam } {
    if (!member.admin) throw new HubError("FORBIDDEN", 403, "트래커 설정은 허브 관리자만 바꿀 수 있습니다.");
    const text = (v: unknown) => (typeof v === "string" ? v : "");
    const server = text(input.server).trim();
    const kind = serverKind(server);
    const tokenName = checkTokenName(text(input.tokenName), kind);
    const settings = parseSettings(text(input.settings), tokenName);
    const issueUrl = issueUrlOf(text(input.issueUrl));
    const guides = Object.entries(input.guides ?? {}).map(([projectId, raw]) => {
      const guide = text(raw).replace(/\r\n/g, "\n").trim();
      if (guide.length > TRACKER_LIMITS.guide) invalid(`기록 안내 글은 프로젝트마다 ${TRACKER_LIMITS.guide}자 이하로 적어주세요.`);
      return { projectId, guide };
    });
    return transaction(this.#db, () => {
      for (const g of guides)
        if (!this.#get("SELECT 1 FROM hub_projects WHERE id=?", g.projectId)) invalid("없는 프로젝트의 안내 글입니다. 화면을 새로 고친 뒤 다시 시도해주세요.");
      const before = this.team();
      const now = this.#now();
      this.#run(
        `INSERT INTO hub_tracker_team(id,server,settings,token_name,issue_url,updated_by,updated_at) VALUES (1,?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET server=excluded.server,settings=excluded.settings,token_name=excluded.token_name,issue_url=excluded.issue_url,updated_by=excluded.updated_by,updated_at=excluded.updated_at`,
        server, settings.map((s) => `${s.name}=${s.value}`).join("\n"), tokenName, issueUrl, member.id, now,
      );
      for (const g of guides) {
        if (g.guide === "") this.#run("DELETE FROM hub_tracker_guides WHERE project_id=?", g.projectId);
        else
          this.#run(
            `INSERT INTO hub_tracker_guides(project_id,guide,updated_by,updated_at) VALUES (?,?,?,?)
             ON CONFLICT(project_id) DO UPDATE SET guide=excluded.guide,updated_by=excluded.updated_by,updated_at=excluded.updated_at
             WHERE hub_tracker_guides.guide<>excluded.guide`,
            g.projectId, g.guide, member.id, now,
          );
      }
      // Which server the records run on is what a later look needs (who changed it, to what); the rest is in the row.
      this.#event(member.id, "settings_saved", before.server === server ? null : JSON.stringify({ server }));
      return { team: this.team() };
    });
  }

  /** A member records only after turning it on: no row means off (the plan's Unchanged, H4). */
  recordsOn(memberId: string): boolean {
    return this.#get<{ records_on: number }>("SELECT records_on FROM hub_tracker_members WHERE member_id=?", memberId)?.records_on === 1;
  }
  /** The member's own switch; a change is a 작업 기록 켜짐/꺼짐 event, the same state again is nothing. */
  setRecords(member: Member, on: boolean): { recordsOn: boolean } {
    if (typeof on !== "boolean") invalid("켜기 또는 끄기를 골라주세요.");
    return transaction(this.#db, () => {
      if (this.recordsOn(member.id) === on) return { recordsOn: on };
      this.#run(
        `INSERT INTO hub_tracker_members(member_id,records_on,updated_at) VALUES (?,?,?)
         ON CONFLICT(member_id) DO UPDATE SET records_on=excluded.records_on,updated_at=excluded.updated_at`,
        member.id, on ? 1 : 0, this.#now(),
      );
      this.#event(member.id, on ? "records_on" : "records_off", null);
      return { recordsOn: on };
    });
  }
  /** The member's newest events, newest first. */
  events(memberId: string, limit = 5): TrackerEvent[] {
    return this.#all<TrackerEvent>("SELECT kind,detail,at FROM hub_tracker_events WHERE member_id=? ORDER BY id DESC LIMIT ?", memberId, limit);
  }
  /** When the member last turned the switch, or null when they never did. */
  switchedAt(memberId: string): number | null {
    return this.#get<{ updated_at: number }>("SELECT updated_at FROM hub_tracker_members WHERE member_id=?", memberId)?.updated_at ?? null;
  }

  /** The member's token as the Hub last heard of it (TrackerTokenState); never the token itself. */
  tokenState(memberId: string): TrackerTokenState {
    return this.#get<{ state: TrackerTokenState }>("SELECT state FROM hub_tracker_tokens WHERE member_id=?", memberId)?.state ?? "unknown";
  }
  /** The member's token as /mac shows it (T5): state, tracker user (only while it works) and when it was checked. */
  token(memberId: string): TrackerTokenView {
    const row = this.#get<{ state: TrackerTokenState; user: string | null; checked_at: number }>(
      "SELECT state,user,checked_at FROM hub_tracker_tokens WHERE member_id=?", memberId,
    );
    return row ? { state: row.state, user: row.state === "ok" ? row.user : null, checkedAt: row.checked_at } : { state: "unknown", user: null, checkedAt: null };
  }
  /**
   * Keeps what a member's Office found of its token (T5 reports it; `user` is the tracker's id of the token's user).
   * A change of state or user is a 토큰 통함 / 안 통함 event (the plan's Events to record); the same answer again only
   * moves `checked_at`.
   */
  setTokenState(memberId: string, state: Exclude<TrackerTokenState, "unknown">, user: string | null): void {
    if (!["ok", "refused", "missing"].includes(state)) invalid("토큰 상태는 ok, refused, missing 중 하나여야 합니다.");
    const kept = state === "ok" ? user : null;
    transaction(this.#db, () => {
      const before = this.token(memberId);
      this.#run(
        `INSERT INTO hub_tracker_tokens(member_id,state,user,checked_at) VALUES (?,?,?,?)
         ON CONFLICT(member_id) DO UPDATE SET state=excluded.state,user=excluded.user,checked_at=excluded.checked_at`,
        memberId, state, kept, this.#now(),
      );
      if (before.state === state && before.user === kept) return;
      this.#event(memberId, state === "ok" ? "token_ok" : "token_not_ok", JSON.stringify(state === "ok" ? { user: kept } : { state }));
    });
  }
  /** The token's Office is gone (its Mac disconnected, T5): the Hub knows nothing of a token until another Office says. */
  forgetToken(memberId: string): void {
    this.#run("DELETE FROM hub_tracker_tokens WHERE member_id=?", memberId);
  }

  /** What a member's Office reads to record (T3, T4): see TrackerOfficeSettings. */
  officeSettings(memberId: string): TrackerOfficeSettings {
    const team = this.team();
    return {
      recordsOn: this.recordsOn(memberId),
      server:
        team.kind === null
          ? null
          : { kind: team.kind, ref: team.server, settings: team.settings, tokenName: team.tokenName === "" ? null : team.tokenName },
      guides: [...this.guides().values()].map((g) => ({ projectId: g.projectId, guide: g.guide })),
    };
  }
}
