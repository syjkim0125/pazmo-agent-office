import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { transaction } from "../core/approvals.ts";
import { HUB_ANSWERABLE, OUTGOING_SUMMARY_LIMIT, parseSnapshot, type HubSnapshot, type IncomingView, type OutgoingView } from "./protocol.ts";
import { normalizeRemote } from "./remote.ts";
import { isBaseBranchName } from "./story-protocol.ts";
import { hashPassword, normalizeEmail, passwordProblem, verifyPassword } from "./account.ts";
import { setupRows, type SetupRow, type SetupView } from "./setup.ts";

export class HubError extends Error {
  code: string;
  status: number;
  constructor(code: string, status: number, message: string) {
    super(message);
    this.code = code;
    this.status = status;
  }
}
function fail(code: string, status: number, message: string): never {
  throw new HubError(code, status, message);
}
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const secret = () => randomBytes(32).toString("base64url");
export const INVITE_TTL = 72 * 3600_000;
export const SESSION_TTL = 30 * 86400_000;
export const LINK_CODE_TTL = 10 * 60_000;
export const MAC_CODE_TTL = 600_000;
export const MAC_OFFLINE_MS = 180_000;
/** How long a Mac just paired may take to its first heartbeat: the install line still logs in to GitHub, gets the image
 * and starts the Office (mac-page-one-way E4). Its setup check waits this long before it says the Office is off. */
export const MAC_STARTING_MS = 900_000;
export const MAC_PENDING_LIMIT = 100;
export const REQUEST_BYTES = 16384;
export const SEND_LIMIT_PER_HOUR = 30;
const SOURCE_LIMIT = 200;
const MAC_NAME_LIMIT = 60;
const MAC_DETAIL_LIMIT = 200;
const MAC_CODE_KEEP = 86400_000;
const MAC_STATES = ["working", "idle", "limited", "locked"] as const;
// Consonants only, so a code read aloud or typed cannot spell a word or mix up 0/O and 1/I.
const MAC_LETTERS = "BCDFGHJKLMNPQRSTVWXZ";
const MAC_USER_CODE = new RegExp(`^[${MAC_LETTERS}]{4}\\d{4}$`);
// A code still waiting for its Mac: not run out and not yet taken.
const MAC_CODE_LIVE = "expires_at>? AND delivered_at IS NULL";
const CONTROL = /[\u0000-\u001f\u007f]/;
const COMMIT = /^[0-9a-f]{40}$/;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** A heartbeat's version report, checked as the other fields are (a wrong one is refused, never coerced); null when it
 * names no commit. */
function officeReport(report: { office?: unknown; update?: unknown } | null): MacOffice | null {
  if (!report || report.office === undefined || report.office === null) return null;
  const bad = (): never => fail("INVALID", 400, "Office 버전 보고가 올바르지 않습니다.");
  const o = report.office;
  if (!isRecord(o) || !(o.commit === null || (typeof o.commit === "string" && COMMIT.test(o.commit)))) return bad();
  const u = report.update;
  let update: MacOffice["update"] = null;
  if (u !== undefined && u !== null) {
    if (!isRecord(u) || (u.state !== "waiting" && u.state !== "failed") || typeof u.target !== "string" || !COMMIT.test(u.target)) return bad();
    const reason = u.reason ?? null;
    if (reason !== null && (typeof reason !== "string" || reason.length > MAC_DETAIL_LIMIT || CONTROL.test(reason))) return bad();
    update = { state: u.state, target: u.target, reason };
  }
  return o.commit === null ? null : { commit: o.commit, update };
}

/** The version a Mac row holds; anything unreadable counts as none. */
function storedOffice(k: { office_commit: string | null; office_update: string | null }): MacOffice | null {
  if (!k.office_commit || !COMMIT.test(k.office_commit)) return null;
  let update: MacOffice["update"] = null;
  try {
    const u: unknown = k.office_update ? JSON.parse(k.office_update) : null;
    if (isRecord(u) && (u.state === "waiting" || u.state === "failed") && typeof u.target === "string" && COMMIT.test(u.target))
      update = { state: u.state, target: u.target, reason: typeof u.reason === "string" ? u.reason : null };
  } catch {
    update = null;
  }
  return { commit: k.office_commit, update };
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type Member = { id: string; name: string; admin: boolean };
/** `macId` is the Mac that minted the link; null for a link made from a connection string. */
export type Link = { id: string; member: Member; repoId: string; macId: string | null };
export type RequestRow = {
  id: string;
  repoName: string;
  body: string;
  state: string;
  requesterName: string;
  assigneeName: string | null;
  status: string | null;
  updatedAt: number;
  declined: boolean;
};
export type RepoView = {
  id: string;
  name: string;
  remote: string;
  isOwner: boolean;
  owners: { id: string; name: string }[];
  /** The branch the repo's dev environment deploys from (D50), or null: a Story's PL may then open a PR into it. */
  devBranch: string | null;
  /** `mac` names the Mac that minted the link; such a link ends only with its Mac, on /mac or /members. */
  links: { id: string; memberId: string; memberName: string; lastSeen: number | null; mac: { id: string; name: string } | null }[];
};
export type MacState = (typeof MAC_STATES)[number];
export type MacAuth = { id: string; member: Member };
/** What a Mac's Office last said of its version (docs/stories/office-in-container.md E3): the commit it runs and where
 * its change to the Hub's commit stands, if one is under way. */
export type MacOffice = {
  commit: string;
  update: { state: "waiting" | "failed"; target: string; reason: string | null } | null;
};
export type MacView = {
  id: string;
  name: string;
  state: MacState | "off";
  detail: string | null;
  lastSeen: number | null;
  createdAt: number;
  /** Null while the Mac is off, or when its Office names no commit. */
  office: MacOffice | null;
};
export type MacBadge = { state: MacState | "off" | "none"; lastSeen: number | null; office?: MacOffice | null; detail?: string | null };
export type MacRepo = { repoId: string; name: string; remote: string; linked: boolean };
export type MacPoll =
  | { state: "pending" }
  | { state: "approved"; macToken: string; macId: string; member: { id: string; name: string } }
  | { state: "denied" }
  | { state: "expired" };
export type MemberView = Member & {
  email: string | null;
  revoked: boolean;
  /** An admin let this member use the hub without the setup check. */
  setupExempt: boolean;
  devices: { id: string; label: string; expiresAt: number; revoked: boolean }[];
  macs: MacView[];
};
export type RequestView = {
  id: string;
  repo: { id: string; name: string; remote: string };
  body: string;
  risk: string;
  state: string;
  requester: { id: string; name: string };
  assignee: { id: string; name: string } | null;
  canAccept: boolean;
  canDecline: boolean;
  declined: boolean;
  declineNote: string | null;
  declinedBy: string | null;
  isRequester: boolean;
  isAssignee: boolean;
  snapshot: HubSnapshot | null;
  snapshotAt: number | null;
  officeSeen: number | null;
  answers: { id: string; decisionId: string; option: number; note: string; state: string; result: string | null; at: number }[];
  source: string | null;
  parentId: string | null;
  createdAt: number;
};
export type HubWork = {
  assignments: {
    assignmentId: string;
    requestId: string;
    body: string;
    risk: "normal" | "high";
    requester: { id: string; name: string };
    officeTaskId: string | null;
  }[];
  answers: {
    answerId: string;
    assignmentId: string;
    decisionId: string;
    option: number;
    note: string;
    member: { id: string; name: string };
  }[];
  ended: { assignmentId: string; officeTaskId: string }[];
};
type Assignment = {
  id: string;
  request_id: string;
  member_id: string;
  ended_at: number | null;
  office_task_id: string | null;
  seq: number;
  snapshot: string | null;
  snapshot_at: number | null;
};
type RequestRecord = {
  id: string;
  repo_id: string;
  body: string;
  risk: string;
  requester_id: string;
  state: string;
  created_at: number;
  source_note: string | null;
  parent_request_id: string | null;
  origin_repo_id: string | null;
  closed_by: string | null;
  close_reason: string | null;
  close_note: string | null;
};
type MacCodeRow = {
  device_hash: string;
  name: string;
  created_at: number;
  expires_at: number;
  member_id: string | null;
  decision: "approved" | "denied" | null;
  delivered_at: number | null;
};
type MacRow = {
  id: string;
  member_id: string;
  name: string;
  state: MacState;
  detail: string | null;
  last_seen: number | null;
  created_at: number;
  until: number | null;
  office_commit: string | null;
  office_update: string | null;
};
/** Why a member's newest live Mac is resting, read from its limited heartbeat. */
export type MacWait = {
  kind: "limit" | "billing" | "login" | "not_ready" | "image" | "ca" | "network" | "other";
  runners: string[];
  until: number | null;
  detail: string | null;
};
/** The reasons a heartbeat names (setup.ts `RUNNER_DETAIL`, D8): the container Office adds image, ca and network. */
const WAIT_DETAIL = /^([a-z0-9_.-]+(?:, [a-z0-9_.-]+)*): (limit|billing|login|not_ready|image|ca|network)$/;
type Arg = string | number | null;
type PairResult = { token: string; member: Member; repoId: string; repoName: string; created: boolean };

const SCHEMA = `
PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS hub_members(id TEXT PRIMARY KEY,name TEXT NOT NULL,admin INTEGER NOT NULL DEFAULT 0,revoked_at INTEGER,created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS hub_invites(id TEXT PRIMARY KEY,token_hash TEXT NOT NULL UNIQUE,name TEXT NOT NULL,admin INTEGER NOT NULL DEFAULT 0,member_id TEXT REFERENCES hub_members(id),expires_at INTEGER NOT NULL,used_at INTEGER);
CREATE TABLE IF NOT EXISTS hub_devices(id TEXT PRIMARY KEY,member_id TEXT NOT NULL REFERENCES hub_members(id),token_hash TEXT NOT NULL UNIQUE,csrf TEXT NOT NULL,label TEXT NOT NULL,created_at INTEGER NOT NULL,expires_at INTEGER NOT NULL,revoked_at INTEGER);
CREATE TABLE IF NOT EXISTS hub_repos(id TEXT PRIMARY KEY,name TEXT NOT NULL,remote TEXT NOT NULL UNIQUE,created_by TEXT NOT NULL REFERENCES hub_members(id),created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS hub_repo_owners(repo_id TEXT NOT NULL REFERENCES hub_repos(id),member_id TEXT NOT NULL REFERENCES hub_members(id),PRIMARY KEY(repo_id,member_id));
CREATE TABLE IF NOT EXISTS hub_requests(id TEXT PRIMARY KEY,repo_id TEXT NOT NULL REFERENCES hub_repos(id),body TEXT NOT NULL,risk TEXT NOT NULL CHECK(risk IN ('normal','high')),requester_id TEXT NOT NULL REFERENCES hub_members(id),parent_request_id TEXT REFERENCES hub_requests(id),state TEXT NOT NULL CHECK(state IN ('open','accepted','done','cancelled')),created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS hub_assignments(id TEXT PRIMARY KEY,request_id TEXT NOT NULL REFERENCES hub_requests(id),member_id TEXT NOT NULL REFERENCES hub_members(id),created_at INTEGER NOT NULL,ended_at INTEGER,end_reason TEXT,end_acked INTEGER,office_task_id TEXT,seq INTEGER NOT NULL DEFAULT 0,snapshot TEXT,snapshot_at INTEGER);
CREATE UNIQUE INDEX IF NOT EXISTS hub_one_live_assignment ON hub_assignments(request_id) WHERE ended_at IS NULL;
CREATE TABLE IF NOT EXISTS hub_answers(id TEXT PRIMARY KEY,assignment_id TEXT NOT NULL REFERENCES hub_assignments(id),decision_id TEXT NOT NULL,choice INTEGER NOT NULL,note TEXT NOT NULL,member_id TEXT NOT NULL REFERENCES hub_members(id),state TEXT NOT NULL CHECK(state IN ('pending','applied','rejected')),result TEXT,created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS hub_link_codes(code_hash TEXT PRIMARY KEY,member_id TEXT NOT NULL REFERENCES hub_members(id),repo_id TEXT NOT NULL REFERENCES hub_repos(id),expires_at INTEGER NOT NULL,used_at INTEGER);
CREATE TABLE IF NOT EXISTS hub_connect_codes(code_hash TEXT PRIMARY KEY,member_id TEXT NOT NULL REFERENCES hub_members(id),expires_at INTEGER NOT NULL,used_at INTEGER);
CREATE TABLE IF NOT EXISTS hub_links(id TEXT PRIMARY KEY,token_hash TEXT NOT NULL UNIQUE,member_id TEXT NOT NULL REFERENCES hub_members(id),repo_id TEXT NOT NULL REFERENCES hub_repos(id),created_at INTEGER NOT NULL,last_seen INTEGER,revoked_at INTEGER);
CREATE TABLE IF NOT EXISTS hub_mac_codes(device_hash TEXT PRIMARY KEY,user_hash TEXT NOT NULL,name TEXT NOT NULL,created_at INTEGER NOT NULL,expires_at INTEGER NOT NULL,member_id TEXT REFERENCES hub_members(id),decision TEXT CHECK(decision IN ('approved','denied')),decided_at INTEGER,delivered_at INTEGER);
CREATE INDEX IF NOT EXISTS hub_mac_codes_user ON hub_mac_codes(user_hash);
CREATE TABLE IF NOT EXISTS hub_macs(id TEXT PRIMARY KEY,member_id TEXT NOT NULL REFERENCES hub_members(id),name TEXT NOT NULL,token_hash TEXT NOT NULL UNIQUE,created_at INTEGER NOT NULL,last_seen INTEGER,state TEXT NOT NULL DEFAULT 'idle' CHECK(state IN ('working','idle','limited','locked')),detail TEXT,revoked_at INTEGER,until INTEGER);
`;

/** Last path segment of the original remote (case kept, .git stripped); never query or fragment text. */
function repoNameFrom(remote: string): string {
  const raw = remote.trim();
  const path = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? new URL(raw).pathname : raw.slice(raw.indexOf(":") + 1);
  return path.replace(/\/+$/, "").split("/").pop()!.replace(/\.git$/i, "").slice(0, 80);
}

/** The user code as typed (case, spaces and hyphen do not matter) without its hyphen, or null when it cannot be one. */
function macUserCode(raw: string): string | null {
  const code = typeof raw === "string" ? raw.toUpperCase().replace(/[\s-]/g, "") : "";
  return MAC_USER_CODE.test(code) ? code : null;
}

/** Every permission rule of the hub lives here so routes cannot drift from it. */
export class HubStore {
  #db: DatabaseSync;
  #now: () => number;
  constructor(db: DatabaseSync, now: () => number = Date.now) {
    this.#db = db;
    this.#now = now;
    db.exec(SCHEMA);
    this.#migrate();
  }
  /** Columns for hubs created before this version; idempotent. */
  #migrate() {
    const columns = (table: string) =>
      new Set((this.#db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name));
    const have = columns("hub_requests");
    for (const [name, type] of [["source_note", "TEXT"], ["create_key", "TEXT"], ["origin_repo_id", "TEXT"], ["closed_by", "TEXT"], ["close_reason", "TEXT"], ["close_note", "TEXT"]])
      if (!have.has(name)) this.#db.exec(`ALTER TABLE hub_requests ADD COLUMN ${name} ${type}`);
    // The Mac that minted a link; null for a link made from a connection string.
    if (!columns("hub_links").has("mac_id")) this.#db.exec("ALTER TABLE hub_links ADD COLUMN mac_id TEXT");
    // When a limited Mac says it tries again (ms); null when it did not say.
    if (!columns("hub_macs").has("until")) this.#db.exec("ALTER TABLE hub_macs ADD COLUMN until INTEGER");
    // The Office version its last heartbeat named, and its change to the Hub's (office-in-container E3); null: none said.
    const macColumns = columns("hub_macs");
    if (!macColumns.has("office_commit")) this.#db.exec("ALTER TABLE hub_macs ADD COLUMN office_commit TEXT");
    if (!macColumns.has("office_update")) this.#db.exec("ALTER TABLE hub_macs ADD COLUMN office_update TEXT");
    // The repo's dev branch (D50), named by its owners; null when it has none.
    if (!columns("hub_repos").has("dev_branch")) this.#db.exec("ALTER TABLE hub_repos ADD COLUMN dev_branch TEXT");
    this.#db.exec(
      "CREATE UNIQUE INDEX IF NOT EXISTS hub_request_once ON hub_requests(requester_id,create_key) WHERE create_key IS NOT NULL",
    );
    // Sign-in by mail and password. Members from before have neither: they are marked once, when the columns arrive, and
    // must set both before anything else (M6). A member who joins later always sets a password on the link.
    const memberColumns = columns("hub_members");
    if (!memberColumns.has("password_hash"))
      transaction(this.#db, () => {
        this.#db.exec("ALTER TABLE hub_members ADD COLUMN email TEXT");
        this.#db.exec("ALTER TABLE hub_members ADD COLUMN password_hash TEXT");
        this.#db.exec("ALTER TABLE hub_members ADD COLUMN needs_setup INTEGER NOT NULL DEFAULT 0");
        this.#db.exec("UPDATE hub_members SET needs_setup=1");
        // A "새 기기 링크" made before would now open as a password reset; it is retired instead.
        this.#run("UPDATE hub_invites SET used_at=? WHERE member_id IS NOT NULL AND used_at IS NULL", this.#now());
      });
    // The mail an admin wrote on an invite; null for the first admin's link and for a reset link.
    if (!columns("hub_invites").has("email")) this.#db.exec("ALTER TABLE hub_invites ADD COLUMN email TEXT");
    // The repos an admin chose on an invite (a JSON array of repo ids); the new member owns them on joining. Null for none.
    if (!columns("hub_invites").has("repo_ids")) this.#db.exec("ALTER TABLE hub_invites ADD COLUMN repo_ids TEXT");
    // The setup check (hub-setup-first): an admin's exemption, and the Mac the member passed the check with (null: not yet).
    const setupColumns = columns("hub_members");
    if (!setupColumns.has("setup_exempt")) this.#db.exec("ALTER TABLE hub_members ADD COLUMN setup_exempt INTEGER NOT NULL DEFAULT 0");
    if (!setupColumns.has("setup_mac_id")) this.#db.exec("ALTER TABLE hub_members ADD COLUMN setup_mac_id TEXT");
    if (!setupColumns.has("setup_at")) this.#db.exec("ALTER TABLE hub_members ADD COLUMN setup_at INTEGER");
    this.#db.exec(
      "CREATE UNIQUE INDEX IF NOT EXISTS hub_member_email ON hub_members(email) WHERE email IS NOT NULL AND revoked_at IS NULL",
    );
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

  /** A fresh admin link on each start of a hub nobody has joined yet. */
  bootstrapAdmin(): string | null {
    if (this.#get("SELECT 1 FROM hub_members")) return null;
    const raw = secret();
    transaction(this.#db, () => {
      this.#run("DELETE FROM hub_invites WHERE admin=1 AND used_at IS NULL");
      this.#run(
        "INSERT INTO hub_invites(id,token_hash,name,admin,member_id,expires_at) VALUES (?,?,?,1,NULL,?)",
        randomUUID(), hash(raw), "관리자", this.#now() + INVITE_TTL,
      );
    });
    return raw;
  }
  /**
   * `email` is the new member's mail as the admin wrote it; only fixtures leave it out. `repoIds` are registered repos the
   * new member will own once they join (S4a); an id that is not a registered repo is refused.
   */
  createInvite(by: Member, name: string, email?: string, repoIds: string[] = []): string {
    if (!by.admin) fail("FORBIDDEN", 403, "관리자만 초대할 수 있습니다.");
    const clean = name.trim();
    if (!clean || clean.length > 40) fail("INVALID", 400, "이름은 1~40자로 적어주세요.");
    const repos = [...new Set(repoIds)];
    for (const id of repos)
      if (typeof id !== "string" || !UUID.test(id) || !this.#get("SELECT 1 FROM hub_repos WHERE id=?", id))
        fail("INVALID", 400, "담당 레포를 다시 골라주세요. 고른 레포를 찾을 수 없습니다.");
    const chosen = repos.length ? JSON.stringify(repos) : null;
    if (email === undefined) return this.#invite(clean, null, null, chosen);
    const mail = this.#email(email);
    return transaction(this.#db, () => {
      if (this.#get("SELECT 1 FROM hub_invites WHERE email=? AND used_at IS NULL AND expires_at>?", mail, this.#now()))
        fail("CONFLICT", 409, "이 메일로 보낸 초대 링크가 아직 쓰이지 않았습니다. 그 링크를 쓰거나 72시간 뒤에 다시 초대해주세요.");
      this.#emailFree(mail, null);
      return this.#invite(clean, null, mail, chosen);
    });
  }
  /** M4: a one-time link where the member sets a new password (and a mail when they have none). */
  createPasswordReset(by: Member, memberId: string): string {
    if (!by.admin) fail("FORBIDDEN", 403, "관리자만 재설정 링크를 만들 수 있습니다.");
    const m =
      this.#get<{ name: string }>("SELECT name FROM hub_members WHERE id=? AND revoked_at IS NULL", memberId) ??
      fail("NOT_FOUND", 404, "팀원을 찾을 수 없습니다.");
    return this.#invite(m.name, memberId, null);
  }
  /** M5: a reset link for the hub's admin, from the machine the hub runs on; null when nobody has joined yet. */
  recoverAdmin(): string | null {
    const admin = this.#get<{ id: string; name: string }>(
      "SELECT id,name FROM hub_members WHERE admin=1 AND revoked_at IS NULL ORDER BY created_at LIMIT 1",
    );
    return admin ? this.#invite(admin.name, admin.id, null) : null;
  }
  #invite(name: string, memberId: string | null, email: string | null, repoIds: string | null = null) {
    const raw = secret();
    // A member has at most one open link: a new reset link retires any earlier one (it may have leaked).
    if (memberId) this.#retireLinks(memberId, null);
    this.#run(
      "INSERT INTO hub_invites(id,token_hash,name,admin,member_id,expires_at,email,repo_ids) VALUES (?,?,?,0,?,?,?,?)",
      randomUUID(), hash(raw), name, memberId, this.#now() + INVITE_TTL, email, repoIds,
    );
    return raw;
  }
  /** Marks the member's open links used, except `keep` (the link being used now). */
  #retireLinks(memberId: string, keep: string | null) {
    this.#run("UPDATE hub_invites SET used_at=? WHERE member_id=? AND used_at IS NULL AND id IS NOT ?", this.#now(), memberId, keep);
  }
  #email(raw: string): string {
    return normalizeEmail(raw) ?? fail("INVALID", 400, "메일 주소를 확인해주세요. 예: name@example.com");
  }
  /** Refuses a mail another active member signs in with, or an open invite (other than `inviteId`) was made for. */
  #emailFree(email: string, memberId: string | null, inviteId: string | null = null) {
    if (this.#get("SELECT 1 FROM hub_members WHERE email=? AND revoked_at IS NULL AND id IS NOT ?", email, memberId))
      fail("CONFLICT", 409, "이미 다른 팀원이 쓰는 메일입니다.");
    if (this.#get("SELECT 1 FROM hub_invites WHERE email=? AND used_at IS NULL AND expires_at>? AND id IS NOT ?", email, this.#now(), inviteId))
      fail("CONFLICT", 409, "이 메일로 만든 초대 링크가 아직 쓰이지 않았습니다. 다른 메일을 적거나 관리자에게 물어보세요.");
  }
  /**
   * What a link page shows: whose it is, the mail it signs in with (null when the person writes it there) and whether it
   * resets an existing member's password.
   */
  invite(raw: string): { name: string; email: string | null; reset: boolean } | null {
    const row = this.#get<{ name: string; email: string | null; member_id: string | null; member_email: string | null }>(
      `SELECT i.name,i.email,i.member_id,m.email member_email FROM hub_invites i LEFT JOIN hub_members m ON m.id=i.member_id
       WHERE i.token_hash=? AND i.used_at IS NULL AND i.expires_at>?`,
      hash(raw), this.#now(),
    );
    return row ? { name: row.name, email: row.email ?? row.member_email, reset: row.member_id !== null } : null;
  }
  /**
   * Uses a link: joins a new member or resets an existing one's password, and signs this browser in. With `account`
   * (every browser form) it sets the password, and the mail when the link and member have none; a password reset also
   * ends the member's other browsers (H3). Only fixtures leave `account` out.
   */
  acceptInvite(
    raw: string,
    label: string,
    account?: { email?: string; password: string; again: string },
  ): { session: string; member: Member } {
    return transaction(this.#db, () => {
      const gone = () =>
        fail("INVITE_INVALID", 410, "초대 링크가 만료됐거나 이미 사용됐습니다. 관리자에게 새 링크를 받아주세요.");
      const row =
        this.#get<{ id: string; name: string; admin: number; member_id: string | null; email: string | null; repo_ids: string | null }>(
          "SELECT id,name,admin,member_id,email,repo_ids FROM hub_invites WHERE token_hash=? AND used_at IS NULL AND expires_at>?",
          hash(raw), this.#now(),
        ) ?? gone();
      const existing = row.member_id
        ? (this.#get<{ id: string; name: string; admin: number; email: string | null }>(
            "SELECT id,name,admin,email FROM hub_members WHERE id=? AND revoked_at IS NULL", row.member_id,
          ) ?? gone())
        : null;
      let email: string | null = null;
      let passwordHash: string | null = null;
      if (account) {
        email = row.email ?? existing?.email ?? this.#email(account.email ?? "");
        this.#emailFree(email, existing?.id ?? null, row.id);
        const problem = passwordProblem(account.password, account.again);
        if (problem) fail("INVALID", 400, problem);
        passwordHash = hashPassword(account.password);
      }
      let member: Member;
      if (existing) {
        member = { id: existing.id, name: existing.name, admin: existing.admin === 1 };
        if (passwordHash) {
          this.#run("UPDATE hub_members SET email=?,password_hash=?,needs_setup=0 WHERE id=?", email, passwordHash, member.id);
          this.#retireLinks(member.id, row.id);
          this.#run("UPDATE hub_devices SET revoked_at=? WHERE member_id=? AND revoked_at IS NULL", this.#now(), member.id);
        }
      } else {
        member = { id: randomUUID(), name: row.name, admin: row.admin === 1 };
        this.#run(
          "INSERT INTO hub_members(id,name,admin,created_at,email,password_hash) VALUES (?,?,?,?,?,?)",
          member.id, member.name, row.admin, this.#now(), email, passwordHash,
        );
        // S4a: the repos the admin chose on the invite; one deleted since is skipped.
        for (const repoId of this.#inviteRepos(row.repo_ids))
          if (this.#get("SELECT 1 FROM hub_repos WHERE id=?", repoId))
            this.#run("INSERT OR IGNORE INTO hub_repo_owners VALUES (?,?)", repoId, member.id);
      }
      this.#run("UPDATE hub_invites SET used_at=?,member_id=? WHERE id=?", this.#now(), member.id, row.id);
      return { session: this.#newDevice(member.id, label), member };
    });
  }
  #inviteRepos(raw: string | null): string[] {
    if (!raw) return [];
    try {
      const ids: unknown = JSON.parse(raw);
      return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string" && UUID.test(id)) : [];
    } catch {
      return [];
    }
  }
  #newDevice(memberId: string, label: string): string {
    const session = secret();
    this.#run(
      "INSERT INTO hub_devices(id,member_id,token_hash,csrf,label,created_at,expires_at) VALUES (?,?,?,?,?,?,?)",
      randomUUID(), memberId, hash(session), secret(), label.trim().slice(0, 60) || "브라우저",
      this.#now(), this.#now() + SESSION_TTL,
    );
    return session;
  }
  /** M3: a new browser session for the active member with this mail and password; null for any mismatch. */
  login(email: string, password: string, label: string): { session: string; member: Member } | null {
    const mail = normalizeEmail(email);
    const row = mail
      ? this.#get<{ id: string; name: string; admin: number; password_hash: string | null }>(
          "SELECT id,name,admin,password_hash FROM hub_members WHERE email=? AND revoked_at IS NULL", mail,
        )
      : undefined;
    // Always one scrypt, so an unknown mail answers as slowly as a wrong password.
    if (!verifyPassword(password, row?.password_hash ?? null) || !row) return null;
    return { session: this.#newDevice(row.id, label), member: { id: row.id, name: row.name, admin: row.admin === 1 } };
  }
  /** M6: a member from before mail sign-in sets their mail and password once. */
  setupAccount(by: Member, email: string, password: string, again: string) {
    const mail = this.#email(email);
    const problem = passwordProblem(password, again);
    if (problem) fail("INVALID", 400, problem);
    transaction(this.#db, () => {
      if (!this.#get("SELECT 1 FROM hub_members WHERE id=? AND password_hash IS NULL", by.id))
        fail("CONFLICT", 409, "이미 메일과 비밀번호를 정했습니다.");
      this.#emailFree(mail, by.id);
      this.#run("UPDATE hub_members SET email=?,password_hash=?,needs_setup=0 WHERE id=?", mail, hashPassword(password), by.id);
      this.#retireLinks(by.id, null);
    });
  }
  /** `setup`: a member from before mail sign-in who has no password yet; they set one before anything else (M6). */
  session(raw: string | undefined): { member: Member; deviceId: string; csrf: string; setup: boolean } | null {
    if (!raw) return null;
    const row = this.#get<{ device: string; csrf: string; id: string; name: string; admin: number; setup: number }>(
      `SELECT d.id device,d.csrf,m.id,m.name,m.admin,(m.needs_setup=1 AND m.password_hash IS NULL) setup FROM hub_devices d JOIN hub_members m ON m.id=d.member_id
       WHERE d.token_hash=? AND d.revoked_at IS NULL AND d.expires_at>? AND m.revoked_at IS NULL`,
      hash(raw), this.#now(),
    );
    if (!row) return null;
    this.#run("UPDATE hub_devices SET expires_at=? WHERE id=?", this.#now() + SESSION_TTL, row.device);
    return {
      member: { id: row.id, name: row.name, admin: row.admin === 1 },
      deviceId: row.device,
      csrf: row.csrf,
      setup: row.setup === 1,
    };
  }
  /** M9: the member's mail and live browsers, oldest first; `lastUsedAt` comes from the sliding expiry. */
  account(memberId: string): { email: string | null; devices: { id: string; label: string; createdAt: number; lastUsedAt: number }[] } {
    const m = this.#get<{ email: string | null }>("SELECT email FROM hub_members WHERE id=?", memberId);
    const devices = this.#all<{ id: string; label: string; created_at: number; expires_at: number }>(
      "SELECT id,label,created_at,expires_at FROM hub_devices WHERE member_id=? AND revoked_at IS NULL AND expires_at>? ORDER BY created_at",
      memberId, this.#now(),
    ).map((d) => ({ id: d.id, label: d.label, createdAt: d.created_at, lastUsedAt: d.expires_at - SESSION_TTL }));
    return { email: m?.email ?? null, devices };
  }
  /** M8/M9: signs one of the member's own browsers out; another member's browser is not found. */
  logoutDevice(by: Member, deviceId: string) {
    if (!this.#get("SELECT 1 FROM hub_devices WHERE id=? AND member_id=? AND revoked_at IS NULL", deviceId, by.id))
      fail("NOT_FOUND", 404, "로그인된 내 브라우저를 찾을 수 없습니다.");
    this.#run("UPDATE hub_devices SET revoked_at=? WHERE id=?", this.#now(), deviceId);
  }
  /** M9: signs out every browser of the member but this one. */
  logoutOthers(by: Member, keepDeviceId: string) {
    this.#run(
      "UPDATE hub_devices SET revoked_at=? WHERE member_id=? AND id<>? AND revoked_at IS NULL",
      this.#now(), by.id, keepDeviceId,
    );
  }
  members(): MemberView[] {
    const devices = this.#all<{ id: string; member_id: string; label: string; expires_at: number; revoked_at: number | null }>(
      "SELECT id,member_id,label,expires_at,revoked_at FROM hub_devices ORDER BY created_at",
    );
    const macs = this.#macRows(null);
    return this.#all<{ id: string; name: string; admin: number; email: string | null; revoked_at: number | null; setup_exempt: number }>(
      "SELECT id,name,admin,email,revoked_at,setup_exempt FROM hub_members ORDER BY created_at",
    ).map((m) => ({
      id: m.id,
      name: m.name,
      admin: m.admin === 1,
      email: m.email,
      revoked: m.revoked_at !== null,
      setupExempt: m.setup_exempt === 1,
      devices: devices
        .filter((d) => d.member_id === m.id)
        .map((d) => ({
          id: d.id,
          label: d.label,
          expiresAt: d.expires_at,
          revoked: d.revoked_at !== null || d.expires_at <= this.#now(),
        })),
      macs: macs.filter((k) => k.member_id === m.id).map((k) => this.#macView(k)),
    }));
  }
  revokeMember(by: Member, id: string) {
    if (!by.admin) fail("FORBIDDEN", 403, "관리자만 회수할 수 있습니다.");
    if (id === by.id) fail("INVALID", 400, "자기 자신은 회수할 수 없습니다.");
    transaction(this.#db, () => {
      this.#run("UPDATE hub_members SET revoked_at=? WHERE id=? AND revoked_at IS NULL", this.#now(), id);
      this.#run("UPDATE hub_links SET revoked_at=? WHERE member_id=? AND revoked_at IS NULL", this.#now(), id);
      this.#run("UPDATE hub_macs SET revoked_at=? WHERE member_id=? AND revoked_at IS NULL", this.#now(), id);
    });
  }
  revokeDevice(by: Member, deviceId: string) {
    const d =
      this.#get<{ member_id: string }>("SELECT member_id FROM hub_devices WHERE id=?", deviceId) ??
      fail("NOT_FOUND", 404, "기기를 찾을 수 없습니다.");
    if (!by.admin && d.member_id !== by.id) fail("FORBIDDEN", 403, "자기 기기만 회수할 수 있습니다.");
    this.#run("UPDATE hub_devices SET revoked_at=? WHERE id=? AND revoked_at IS NULL", this.#now(), deviceId);
  }

  #owner(memberId: string, repoId: string) {
    return !!this.#get("SELECT 1 FROM hub_repo_owners WHERE repo_id=? AND member_id=?", repoId, memberId);
  }
  #manage(by: Member, repoId: string) {
    if (!this.#get("SELECT 1 FROM hub_repos WHERE id=?", repoId)) fail("NOT_FOUND", 404, "레포를 찾을 수 없습니다.");
    if (!by.admin && !this.#owner(by.id, repoId)) fail("FORBIDDEN", 403, "이 레포의 담당자나 관리자만 바꿀 수 있습니다.");
  }
  addRepo(by: Member, name: string, remote: string): string {
    const clean = name.trim();
    if (!clean || clean.length > 80) fail("INVALID", 400, "레포 이름은 1~80자로 적어주세요.");
    let normalized: string;
    try {
      normalized = normalizeRemote(remote);
    } catch {
      fail("INVALID", 400, "git 원격 주소를 확인해주세요. 예: https://github.example.com/team/repo.git");
    }
    return transaction(this.#db, () => {
      if (this.#get("SELECT 1 FROM hub_repos WHERE remote=?", normalized)) fail("CONFLICT", 409, "이미 등록된 레포입니다.");
      return this.#insertRepo(by, clean, normalized);
    });
  }
  /** Caller owns the transaction and has checked the remote is unregistered. */
  #insertRepo(by: Member, name: string, normalized: string): string {
    const id = randomUUID();
    this.#run(
      "INSERT INTO hub_repos(id,name,remote,created_by,created_at) VALUES (?,?,?,?,?)",
      id, name, normalized, by.id, this.#now(),
    );
    this.#run("INSERT INTO hub_repo_owners VALUES (?,?)", id, by.id);
    return id;
  }
  repos(viewerId: string): RepoView[] {
    const owners = this.#all<{ repo_id: string; id: string; name: string }>(
      "SELECT o.repo_id,m.id,m.name FROM hub_repo_owners o JOIN hub_members m ON m.id=o.member_id ORDER BY m.name",
    );
    const links = this.#all<{
      id: string; repo_id: string; member_id: string; name: string; last_seen: number | null; mac_id: string | null; mac_name: string | null;
    }>(
      `SELECT l.id,l.repo_id,l.member_id,m.name,l.last_seen,l.mac_id,k.name mac_name FROM hub_links l
       JOIN hub_members m ON m.id=l.member_id LEFT JOIN hub_macs k ON k.id=l.mac_id WHERE l.revoked_at IS NULL`,
    );
    return this.#all<{ id: string; name: string; remote: string; dev_branch: string | null }>("SELECT id,name,remote,dev_branch FROM hub_repos ORDER BY name").map(
      ({ dev_branch, ...r }) => ({
        ...r,
        devBranch: dev_branch,
        isOwner: owners.some((o) => o.repo_id === r.id && o.id === viewerId),
        owners: owners.filter((o) => o.repo_id === r.id).map(({ id, name }) => ({ id, name })),
        links: links
          .filter((l) => l.repo_id === r.id)
          .map((l) => ({
            id: l.id,
            memberId: l.member_id,
            memberName: l.name,
            lastSeen: l.last_seen,
            mac: l.mac_id ? { id: l.mac_id, name: l.mac_name ?? "" } : null,
          })),
      }),
    );
  }
  /**
   * Names the repo's dev branch, or clears it with an empty name (D50). Only its owners: the branch is where a Story's
   * PL may open PRs. A Story or Task branch name, or a base branch of any project the repo is in, is refused.
   */
  setDevBranch(by: Member, repoId: string, branch: string) {
    if (!this.#get("SELECT 1 FROM hub_repos WHERE id=?", repoId)) fail("NOT_FOUND", 404, "레포를 찾을 수 없습니다.");
    if (!this.#owner(by.id, repoId)) fail("FORBIDDEN", 403, "이 레포의 담당자만 dev 브랜치를 바꿀 수 있습니다.");
    const name = typeof branch === "string" ? branch.trim() : "";
    if (name) {
      if (!isBaseBranchName(name)) fail("INVALID", 400, "dev 브랜치 이름을 확인해주세요. 예: dev");
      const projects = this.#get("SELECT 1 FROM sqlite_master WHERE type='table' AND name='hub_project_repos'");
      if (projects && this.#get("SELECT 1 FROM hub_project_repos WHERE repo_id=? AND base_branch=?", repoId, name))
        fail("INVALID", 400, "기준 브랜치와 같은 이름은 dev 브랜치로 쓸 수 없습니다.");
    }
    this.#run("UPDATE hub_repos SET dev_branch=? WHERE id=?", name || null, repoId);
  }
  addOwner(by: Member, repoId: string, memberId: string) {
    this.#manage(by, repoId);
    if (!this.#get("SELECT 1 FROM hub_members WHERE id=? AND revoked_at IS NULL", memberId))
      fail("NOT_FOUND", 404, "팀원을 찾을 수 없습니다.");
    this.#run("INSERT OR IGNORE INTO hub_repo_owners VALUES (?,?)", repoId, memberId);
  }
  removeOwner(by: Member, repoId: string, memberId: string) {
    this.#manage(by, repoId);
    transaction(this.#db, () => {
      const n = this.#get<{ n: number }>("SELECT COUNT(*) n FROM hub_repo_owners WHERE repo_id=?", repoId)!.n;
      if (n <= 1) fail("LAST_OWNER", 409, "담당자가 한 명은 있어야 합니다.");
      this.#run("DELETE FROM hub_repo_owners WHERE repo_id=? AND member_id=?", repoId, memberId);
      this.#run(
        "UPDATE hub_links SET revoked_at=? WHERE repo_id=? AND member_id=? AND revoked_at IS NULL",
        this.#now(), repoId, memberId,
      );
    });
  }

  createRequest(by: Member, repoId: string, body: string, risk: "normal" | "high"): string {
    return this.#insertRequest(by, repoId, body, risk, {});
  }
  #insertRequest(
    by: Member,
    repoId: string,
    body: string,
    risk: "normal" | "high",
    extra: { source?: string; key?: string; originRepoId?: string; parentRequestId?: string | null },
  ): string {
    const text = body.trim();
    if (!text) fail("INVALID", 400, "요청 내용을 적어주세요.");
    // The Office's planner refuses more than this many UTF-8 bytes, or NUL.
    if (Buffer.byteLength(text, "utf8") > REQUEST_BYTES || text.includes("\0"))
      fail("INVALID", 400, `요청 내용은 ${REQUEST_BYTES}바이트(한글 약 5400자)까지 적을 수 있습니다.`);
    if (risk !== "normal" && risk !== "high") fail("INVALID", 400, "위험도를 골라주세요.");
    if (!this.#get("SELECT 1 FROM hub_repos WHERE id=?", repoId)) fail("NOT_FOUND", 404, "레포를 찾을 수 없습니다.");
    const id = randomUUID(),
      now = this.#now();
    this.#run(
      `INSERT INTO hub_requests(id,repo_id,body,risk,requester_id,parent_request_id,state,created_at,updated_at,source_note,create_key,origin_repo_id)
       VALUES (?,?,?,?,?,?,'open',?,?,?,?,?)`,
      id, repoId, text, risk, by.id, extra.parentRequestId ?? null, now, now,
      extra.source ?? null, extra.key ?? null, extra.originRepoId ?? null,
    );
    return id;
  }
  #request(id: string) {
    return this.#get<RequestRecord>("SELECT * FROM hub_requests WHERE id=?", id) ?? fail("NOT_FOUND", 404, "요청을 찾을 수 없습니다.");
  }
  #live(requestId: string) {
    return this.#get<Assignment>("SELECT * FROM hub_assignments WHERE request_id=? AND ended_at IS NULL", requestId);
  }
  /** An Office that already created a task must hear about the end and stop it. */
  #end(a: Assignment, reason: string) {
    this.#run(
      "UPDATE hub_assignments SET ended_at=?,end_reason=?,end_acked=? WHERE id=?",
      this.#now(), reason, a.office_task_id ? null : 1, a.id,
    );
  }
  #touch(id: string, state?: string) {
    if (state) this.#run("UPDATE hub_requests SET state=?,updated_at=? WHERE id=?", state, this.#now(), id);
    else this.#run("UPDATE hub_requests SET updated_at=? WHERE id=?", this.#now(), id);
  }
  accept(by: Member, id: string) {
    transaction(this.#db, () => {
      const r = this.#request(id);
      if (!this.#owner(by.id, r.repo_id)) fail("FORBIDDEN", 403, "이 레포의 담당자만 맡을 수 있습니다.");
      if (r.state !== "open") fail("ALREADY_ACCEPTED", 409, "이미 다른 사람이 맡았거나 끝난 요청입니다.");
      this.#run(
        "INSERT INTO hub_assignments(id,request_id,member_id,created_at) VALUES (?,?,?,?)",
        randomUUID(), id, by.id, this.#now(),
      );
      this.#touch(id, "accepted");
    });
  }
  release(by: Member, id: string) {
    transaction(this.#db, () => {
      const a = this.#live(id);
      if (!a || a.member_id !== by.id) fail("FORBIDDEN", 403, "맡은 사람만 반납할 수 있습니다.");
      this.#end(a, "returned");
      this.#touch(id, "open");
    });
  }
  cancel(by: Member, id: string) {
    transaction(this.#db, () => {
      const r = this.#request(id);
      if (r.state !== "open" && r.state !== "accepted") fail("STATE", 409, "이미 끝난 요청입니다.");
      const a = this.#live(id);
      if (r.requester_id !== by.id && a?.member_id !== by.id)
        fail("FORBIDDEN", 403, "요청한 사람이나 맡은 사람만 취소할 수 있습니다.");
      if (a) this.#end(a, "cancelled");
      this.#touch(id, "cancelled");
      this.#run("UPDATE hub_requests SET closed_by=?,close_reason='cancelled' WHERE id=?", by.id, id);
    });
  }
  answer(by: Member, id: string, decisionId: string, option: number, note: string) {
    transaction(this.#db, () => {
      const r = this.#request(id);
      if (r.requester_id !== by.id) fail("FORBIDDEN", 403, "질문과 범위 승인은 요청한 사람만 답할 수 있습니다.");
      const a = this.#live(id) ?? fail("STATE", 409, "진행 중인 요청이 아닙니다.");
      const snapshot = a.snapshot ? (JSON.parse(a.snapshot) as HubSnapshot) : null;
      const d = snapshot?.decisions.find((x) => x.id === decisionId);
      if (!d || !(HUB_ANSWERABLE as readonly string[]).includes(d.kind))
        fail("STALE_QUESTION", 409, "질문이 바뀌었어요. 화면을 새로 고친 뒤 다시 답해주세요.");
      if (option !== 1 && option !== 2) fail("INVALID", 400, "답변 종류를 골라주세요.");
      if (note.length > 16000 || (option === 1 && !note.trim())) fail("INVALID", 400, "답변을 적어주세요.");
      // The Office refuses a NUL in any answer; refuse it here rather than after relay.
      if (note.includes("\0")) fail("INVALID", 400, "답변에 쓸 수 없는 문자가 있습니다.");
      if (this.#get("SELECT 1 FROM hub_answers WHERE assignment_id=? AND decision_id=? AND state='pending'", a.id, decisionId))
        fail("CONFLICT", 409, "이미 보낸 답변이 전달을 기다리고 있습니다.");
      this.#run(
        "INSERT INTO hub_answers(id,assignment_id,decision_id,choice,note,member_id,state,created_at) VALUES (?,?,?,?,?,?,'pending',?)",
        randomUUID(), a.id, decisionId, option, note, by.id, this.#now(),
      );
      this.#touch(id);
    });
  }
  requestView(id: string, viewerId: string): RequestView {
    const r = this.#request(id);
    const person = (memberId: string) => this.#get<{ id: string; name: string }>("SELECT id,name FROM hub_members WHERE id=?", memberId)!;
    const repo = this.#get<{ id: string; name: string; remote: string }>("SELECT id,name,remote FROM hub_repos WHERE id=?", r.repo_id)!;
    const a = this.#get<Assignment>(
      "SELECT * FROM hub_assignments WHERE request_id=? ORDER BY created_at DESC, rowid DESC LIMIT 1", id,
    );
    const seen = a
      ? (this.#get<{ s: number | null }>(
          "SELECT MAX(last_seen) s FROM hub_links WHERE member_id=? AND repo_id=? AND revoked_at IS NULL",
          a.member_id, r.repo_id,
        )?.s ?? null)
      : null;
    return {
      id,
      repo,
      body: r.body,
      risk: r.risk,
      state: r.state,
      requester: person(r.requester_id),
      assignee: a ? person(a.member_id) : null,
      canAccept: r.state === "open" && this.#owner(viewerId, r.repo_id),
      canDecline: r.state === "open" && this.#owner(viewerId, r.repo_id),
      declined: r.close_reason === "declined",
      declineNote: r.close_reason === "declined" ? (r.close_note ?? null) : null,
      declinedBy:
        r.close_reason === "declined" && r.closed_by
          ? (this.#get<{ name: string }>("SELECT name FROM hub_members WHERE id=?", r.closed_by)?.name ?? null)
          : null,
      isRequester: r.requester_id === viewerId,
      isAssignee: !!a && a.ended_at === null && a.member_id === viewerId,
      snapshot: a?.snapshot ? (JSON.parse(a.snapshot) as HubSnapshot) : null,
      snapshotAt: a?.snapshot_at ?? null,
      officeSeen: seen,
      answers: a
        ? this.#all<RequestView["answers"][number]>(
            "SELECT id,decision_id decisionId,choice option,note,state,result,created_at at FROM hub_answers WHERE assignment_id=? ORDER BY created_at",
            a.id,
          )
        : [],
      source: r.source_note ?? null,
      parentId: r.parent_request_id ?? null,
      createdAt: r.created_at,
    };
  }
  requests(viewerId: string, view: "all" | "mine" | "repos"): RequestRow[] {
    const where =
      view === "mine"
        ? "WHERE r.requester_id=? OR a.member_id=?"
        : view === "repos"
          ? "WHERE r.repo_id IN (SELECT repo_id FROM hub_repo_owners WHERE member_id=?)"
          : "";
    const args = view === "mine" ? [viewerId, viewerId] : view === "repos" ? [viewerId] : [];
    const rows = this.#all<Omit<RequestRow, "declined"> & { declined: number | null }>(
      `SELECT r.id,p.name repoName,r.body,r.state,rq.name requesterName,am.name assigneeName,
         json_extract(a.snapshot,'$.status') status,r.updated_at updatedAt,r.close_reason='declined' declined
       FROM hub_requests r JOIN hub_repos p ON p.id=r.repo_id JOIN hub_members rq ON rq.id=r.requester_id
       LEFT JOIN hub_assignments a ON a.id=(SELECT id FROM hub_assignments WHERE request_id=r.id ORDER BY created_at DESC, rowid DESC LIMIT 1)
       LEFT JOIN hub_members am ON am.id=a.member_id
       ${where} ORDER BY r.updated_at DESC LIMIT 200`,
      ...args,
    );
    return rows.map((r) => ({ ...r, declined: r.declined === 1 }));
  }

  createLinkCode(by: Member, repoId: string): string {
    if (!this.#owner(by.id, repoId)) fail("FORBIDDEN", 403, "이 레포의 담당자만 Office를 연결할 수 있습니다.");
    const raw = secret();
    this.#run(
      "INSERT INTO hub_link_codes(code_hash,member_id,repo_id,expires_at) VALUES (?,?,?,?)",
      hash(raw), by.id, repoId, this.#now() + LINK_CODE_TTL,
    );
    return raw;
  }
  /** A wrong project rolls back, so the code stays usable for the right one. */
  pair(rawCode: string, remote: string): { token: string; member: Member; repoId: string } {
    return transaction(this.#db, () => {
      const code =
        this.#get<{ member_id: string; repo_id: string }>(
          "SELECT member_id,repo_id FROM hub_link_codes WHERE code_hash=? AND used_at IS NULL AND expires_at>?",
          hash(rawCode), this.#now(),
        ) ?? fail("LINK_CODE_INVALID", 410, "연결 코드가 만료됐거나 이미 사용됐습니다. 허브에서 새 명령을 받아주세요.");
      const repo = this.#get<{ remote: string }>("SELECT remote FROM hub_repos WHERE id=?", code.repo_id)!;
      let actual = "";
      try {
        actual = normalizeRemote(remote);
      } catch {
        actual = "";
      }
      if (actual !== repo.remote)
        fail("REMOTE_MISMATCH", 409, "이 프로젝트의 git origin 주소가 허브에 등록된 레포와 다릅니다.");
      const m = this.#get<{ id: string; name: string; admin: number }>(
        "SELECT id,name,admin FROM hub_members WHERE id=? AND revoked_at IS NULL", code.member_id,
      );
      if (!m || !this.#owner(m.id, code.repo_id)) fail("FORBIDDEN", 403, "이 레포의 담당자만 Office를 연결할 수 있습니다.");
      this.#run("UPDATE hub_link_codes SET used_at=? WHERE code_hash=?", this.#now(), hash(rawCode));
      this.#run(
        "UPDATE hub_links SET revoked_at=? WHERE member_id=? AND repo_id=? AND revoked_at IS NULL",
        this.#now(), m.id, code.repo_id,
      );
      const token = secret();
      this.#run(
        "INSERT INTO hub_links(id,token_hash,member_id,repo_id,created_at) VALUES (?,?,?,?,?)",
        randomUUID(), hash(token), m.id, code.repo_id, this.#now(),
      );
      return { token, member: { id: m.id, name: m.name, admin: m.admin === 1 }, repoId: code.repo_id };
    });
  }
  /** One code per member; the repo is decided later by the Office's own git origin. */
  createConnectCode(by: Member): string {
    if (!this.#get("SELECT 1 FROM hub_members WHERE id=? AND revoked_at IS NULL", by.id))
      fail("FORBIDDEN", 403, "회수된 팀원은 Office를 연결할 수 없습니다.");
    const raw = secret();
    this.#run(
      "INSERT INTO hub_connect_codes(code_hash,member_id,expires_at) VALUES (?,?,?)",
      hash(raw), by.id, this.#now() + LINK_CODE_TTL,
    );
    return raw;
  }
  /** Pairs by git origin: reuses the repo the member owns, or registers it with the member as owner.
   * Any refusal rolls back, so the code stays usable. */
  connect(rawCode: string, remote: string): PairResult {
    return transaction(this.#db, () => {
      const code =
        this.#get<{ member_id: string }>(
          "SELECT member_id FROM hub_connect_codes WHERE code_hash=? AND used_at IS NULL AND expires_at>?",
          hash(rawCode), this.#now(),
        ) ?? fail("LINK_CODE_INVALID", 410, "연결 코드가 만료됐거나 이미 사용됐습니다. 허브에서 새 명령을 받아주세요.");
      let normalized: string;
      try {
        normalized = normalizeRemote(remote);
      } catch {
        fail("INVALID", 400, "git 원격 주소를 확인해주세요.");
      }
      const m =
        this.#get<{ id: string; name: string; admin: number }>(
          "SELECT id,name,admin FROM hub_members WHERE id=? AND revoked_at IS NULL", code.member_id,
        ) ?? fail("FORBIDDEN", 403, "회수된 팀원은 Office를 연결할 수 없습니다.");
      const member: Member = { id: m.id, name: m.name, admin: m.admin === 1 };
      let repoId: string, repoName: string, created: boolean;
      const existing = this.#get<{ id: string; name: string }>("SELECT id,name FROM hub_repos WHERE remote=?", normalized);
      if (existing) {
        if (!this.#owner(m.id, existing.id))
          fail("NOT_OWNER", 403, "이 레포의 담당자나 관리자에게 담당자 추가를 요청하세요.");
        [repoId, repoName, created] = [existing.id, existing.name, false];
      } else {
        const base = repoNameFrom(remote) || normalized.split("/").pop()!;
        let name = base;
        for (let n = 2; this.#get("SELECT 1 FROM hub_repos WHERE name=?", name); n++)
          name = `${base.slice(0, 80 - String(n).length - 1)}-${n}`;
        [repoId, repoName, created] = [this.#insertRepo(member, name, normalized), name, true];
      }
      this.#run("UPDATE hub_connect_codes SET used_at=? WHERE code_hash=?", this.#now(), hash(rawCode));
      return { token: this.#issueLink(member.id, repoId), member, repoId, repoName, created };
    });
  }
  /** Accepts both repo-level (old) and member-level codes. */
  pairAny(rawCode: string, remote: string): PairResult {
    if (this.#get("SELECT 1 FROM hub_link_codes WHERE code_hash=?", hash(rawCode))) {
      const r = this.pair(rawCode, remote);
      const repoName = this.#get<{ name: string }>("SELECT name FROM hub_repos WHERE id=?", r.repoId)!.name;
      return { ...r, repoName, created: false };
    }
    return this.connect(rawCode, remote);
  }
  /** Revokes the member's earlier link to the repo and returns a fresh token; `macId` marks the Mac that minted it. */
  #issueLink(memberId: string, repoId: string, macId: string | null = null): string {
    this.#run(
      "UPDATE hub_links SET revoked_at=? WHERE member_id=? AND repo_id=? AND revoked_at IS NULL",
      this.#now(), memberId, repoId,
    );
    const token = secret();
    this.#run(
      "INSERT INTO hub_links(id,token_hash,member_id,repo_id,created_at,mac_id) VALUES (?,?,?,?,?,?)",
      randomUUID(), hash(token), memberId, repoId, this.#now(), macId,
    );
    return token;
  }
  /** Valid only while the member is active and still owns the repository, and the Mac that minted it (if any) is not revoked. */
  link(raw: string): Link | null {
    const row = this.#get<{ id: string; repo_id: string; member_id: string; name: string; admin: number; mac_id: string | null }>(
      `SELECT l.id,l.repo_id,l.member_id,m.name,m.admin,l.mac_id FROM hub_links l
       JOIN hub_members m ON m.id=l.member_id
       JOIN hub_repo_owners o ON o.repo_id=l.repo_id AND o.member_id=l.member_id
       LEFT JOIN hub_macs k ON k.id=l.mac_id
       WHERE l.token_hash=? AND l.revoked_at IS NULL AND m.revoked_at IS NULL
         AND (l.mac_id IS NULL OR (k.id IS NOT NULL AND k.revoked_at IS NULL))`,
      hash(raw),
    );
    if (!row) return null;
    this.#run("UPDATE hub_links SET last_seen=? WHERE id=?", this.#now(), row.id);
    return { id: row.id, repoId: row.repo_id, member: { id: row.member_id, name: row.name, admin: row.admin === 1 }, macId: row.mac_id };
  }
  /**
   * True when `raw` was minted by a Mac that has since been released or replaced, for an active member. Such a link is
   * dead (link() refuses it); this only says why, so an upload from the old Mac can be told to use the current one.
   */
  retiredMacLink(raw: string): boolean {
    return !!this.#get(
      `SELECT 1 FROM hub_links l JOIN hub_macs k ON k.id=l.mac_id JOIN hub_members m ON m.id=l.member_id
       WHERE l.token_hash=? AND k.revoked_at IS NOT NULL AND m.revoked_at IS NULL`,
      hash(raw),
    );
  }
  work(l: Link): HubWork {
    const scope = "a.member_id=? AND r.repo_id=?";
    const assignments = this.#all<{
      assignmentId: string; requestId: string; body: string; risk: "normal" | "high";
      requesterId: string; requesterName: string; officeTaskId: string | null;
    }>(
      `SELECT a.id assignmentId,r.id requestId,r.body,r.risk,m.id requesterId,m.name requesterName,a.office_task_id officeTaskId
       FROM hub_assignments a JOIN hub_requests r ON r.id=a.request_id JOIN hub_members m ON m.id=r.requester_id
       WHERE a.ended_at IS NULL AND ${scope} ORDER BY a.created_at`,
      l.member.id, l.repoId,
    );
    const answers = this.#all<{
      answerId: string; assignmentId: string; decisionId: string; option: number; note: string;
      memberId: string; memberName: string;
    }>(
      `SELECT x.id answerId,x.assignment_id assignmentId,x.decision_id decisionId,x.choice option,x.note,m.id memberId,m.name memberName
       FROM hub_answers x JOIN hub_assignments a ON a.id=x.assignment_id JOIN hub_requests r ON r.id=a.request_id
       JOIN hub_members m ON m.id=x.member_id
       WHERE x.state='pending' AND a.ended_at IS NULL AND ${scope} ORDER BY x.created_at`,
      l.member.id, l.repoId,
    );
    const ended = this.#all<{ assignmentId: string; officeTaskId: string }>(
      `SELECT a.id assignmentId,a.office_task_id officeTaskId FROM hub_assignments a JOIN hub_requests r ON r.id=a.request_id
       WHERE a.ended_at IS NOT NULL AND a.end_acked IS NULL AND a.office_task_id IS NOT NULL AND ${scope}`,
      l.member.id, l.repoId,
    );
    return {
      assignments: assignments.map(({ requesterId, requesterName, ...a }) => ({
        ...a,
        requester: { id: requesterId, name: requesterName },
      })),
      answers: answers.map(({ memberId, memberName, ...x }) => ({ ...x, member: { id: memberId, name: memberName } })),
      ended,
    };
  }
  #scoped(l: Link, assignmentId: string): Assignment {
    return (
      this.#get<Assignment>(
        "SELECT a.* FROM hub_assignments a JOIN hub_requests r ON r.id=a.request_id WHERE a.id=? AND a.member_id=? AND r.repo_id=?",
        assignmentId, l.member.id, l.repoId,
      ) ?? fail("NOT_FOUND", 404, "이 연결로 볼 수 없는 작업입니다.")
    );
  }
  bind(l: Link, assignmentId: string, officeTaskId: string) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(officeTaskId)) fail("INVALID", 400, "Office 작업 ID 형식이 아닙니다.");
    const a = this.#scoped(l, assignmentId);
    if (a.office_task_id && a.office_task_id !== officeTaskId)
      fail("CONFLICT", 409, "이미 다른 Office 작업과 연결됐습니다.");
    // An assignment that ended before this bind was acked as "nothing to stop";
    // the Office has now created a task, so it must hear about the end.
    const lateBind = a.ended_at !== null && !a.office_task_id;
    this.#run(
      lateBind
        ? "UPDATE hub_assignments SET office_task_id=?,end_acked=NULL WHERE id=?"
        : "UPDATE hub_assignments SET office_task_id=? WHERE id=?",
      officeTaskId, a.id,
    );
    return { ok: true };
  }
  snapshot(l: Link, assignmentId: string, seq: number, value: unknown): { applied: boolean; seq: number } {
    let snap: HubSnapshot;
    try {
      snap = parseSnapshot(value);
    } catch {
      fail("INVALID", 400, "진행 기록 형식이 맞지 않습니다.");
    }
    if (!Number.isSafeInteger(seq) || seq < 1) fail("INVALID", 400, "순번이 필요합니다.");
    return transaction(this.#db, () => {
      const a = this.#scoped(l, assignmentId);
      if (a.ended_at !== null || seq <= a.seq) return { applied: false, seq: a.seq };
      // Delivery clears the Office's diff and its summary lives only in memory;
      // the requester comes to see results exactly then, so keep the last ones.
      const prev = a.snapshot ? (JSON.parse(a.snapshot) as HubSnapshot) : null;
      if (prev && snap.diff === null && (snap.status === "done" || snap.status === "cancelled")) snap.diff = prev.diff;
      if (prev && snap.summary === null) snap.summary = prev.summary;
      this.#run(
        "UPDATE hub_assignments SET seq=?,snapshot=?,snapshot_at=? WHERE id=?",
        seq, JSON.stringify(snap), this.#now(), a.id,
      );
      if (snap.status === "done" || snap.status === "cancelled") {
        this.#run(
          "UPDATE hub_assignments SET ended_at=?,end_reason=?,end_acked=1 WHERE id=?",
          this.#now(), snap.status, a.id,
        );
        this.#touch(a.request_id, snap.status);
      } else this.#touch(a.request_id);
      return { applied: true, seq };
    });
  }
  answerResult(l: Link, answerId: string, ok: boolean, result: string) {
    const x =
      this.#get<{ assignment_id: string }>("SELECT assignment_id FROM hub_answers WHERE id=? AND state='pending'", answerId) ??
      fail("NOT_FOUND", 404, "기다리는 답변이 없습니다.");
    this.#scoped(l, x.assignment_id);
    this.#run("UPDATE hub_answers SET state=?,result=? WHERE id=?", ok ? "applied" : "rejected", result.slice(0, 500), answerId);
    return { ok: true };
  }
  ended(l: Link, assignmentId: string) {
    const a = this.#scoped(l, assignmentId);
    if (a.ended_at === null) fail("STATE", 409, "아직 진행 중인 작업입니다.");
    this.#run("UPDATE hub_assignments SET end_acked=1 WHERE id=?", a.id);
    return { ok: true };
  }
  /** A link a Mac minted is refused: the Mac's next sync would mint it again, so it ends only with its Mac. */
  revokeLink(by: Member, id: string) {
    const l =
      this.#get<{ member_id: string; mac_id: string | null }>("SELECT member_id,mac_id FROM hub_links WHERE id=?", id) ??
      fail("NOT_FOUND", 404, "연결을 찾을 수 없습니다.");
    if (!by.admin && l.member_id !== by.id) fail("FORBIDDEN", 403, "자기 Office 연결만 해제할 수 있습니다.");
    if (l.mac_id !== null)
      fail("MAC_LINK", 409, "Mac이 만든 연결은 여기서 해제할 수 없습니다. 내 Mac 화면(/mac)에서 Mac을 해제하세요. 관리자는 팀원·초대 화면(/members)에서 해제할 수 있습니다.");
    this.#run("UPDATE hub_links SET revoked_at=? WHERE id=? AND revoked_at IS NULL", this.#now(), id);
  }

  /** A Mac asks for a code pair; a signed-in member allows or denies it by the short user code,
   * and the Mac's first poll after an allow takes its token. Only hashes are stored. */
  startMac(name: string): { deviceCode: string; userCode: string; expiresIn: number } {
    const clean = typeof name === "string" ? name.trim() : "";
    if (typeof name !== "string" || CONTROL.test(name) || !clean || clean.length > MAC_NAME_LIMIT)
      fail("INVALID", 400, `Mac 이름은 제어 문자 없이 1~${MAC_NAME_LIMIT}자여야 합니다.`);
    return transaction(this.#db, () => {
      const now = this.#now();
      this.#run("DELETE FROM hub_mac_codes WHERE created_at<?", now - MAC_CODE_KEEP);
      if (this.#get<{ n: number }>(`SELECT COUNT(*) n FROM hub_mac_codes WHERE ${MAC_CODE_LIVE}`, now)!.n >= MAC_PENDING_LIMIT)
        fail("RATE_LIMITED", 429, "지금 설치 요청이 너무 많습니다. 잠시 뒤 Mac 터미널에서 설치 명령을 다시 실행하세요.");
      let code: string;
      do {
        code =
          Array.from({ length: 4 }, () => MAC_LETTERS[randomInt(MAC_LETTERS.length)]).join("") +
          String(randomInt(10_000)).padStart(4, "0");
      } while (this.#get(`SELECT 1 FROM hub_mac_codes WHERE user_hash=? AND ${MAC_CODE_LIVE}`, hash(code), now));
      const deviceCode = secret();
      this.#run(
        "INSERT INTO hub_mac_codes(device_hash,user_hash,name,created_at,expires_at) VALUES (?,?,?,?,?)",
        hash(deviceCode), hash(code), clean, now, now + MAC_CODE_TTL,
      );
      return { deviceCode, userCode: `${code.slice(0, 4)}-${code.slice(4)}`, expiresIn: MAC_CODE_TTL / 1000 };
    });
  }
  /** The code a typed user code names; a live one is preferred over an old row that happens to share its hash. */
  #macCodeRow(userCode: string): MacCodeRow | undefined {
    const code = macUserCode(userCode);
    return code
      ? this.#get<MacCodeRow>(
          `SELECT * FROM hub_mac_codes WHERE user_hash=? ORDER BY (${MAC_CODE_LIVE}) DESC, created_at DESC, rowid DESC LIMIT 1`,
          hash(code), this.#now(),
        )
      : undefined;
  }
  /** What the allow page shows; null for a code nobody can answer any more (unknown, run out, or already taken). */
  macCode(userCode: string): { name: string; createdAt: number; state: "pending" | "approved" | "denied" } | null {
    const row = this.#macCodeRow(userCode);
    if (!row || row.delivered_at !== null || row.expires_at <= this.#now()) return null;
    return { name: row.name, createdAt: row.created_at, state: row.decision ?? "pending" };
  }
  approveMac(by: Member, userCode: string) {
    this.#decideMac(by, userCode, "approved");
  }
  /** Whether a Mac this member allowed has yet to take its answer (it asks every few seconds until its code expires). An
   * allow from before the member's newest Mac connected is not waited for: its terminal was closed, and the line run again. */
  macPending(memberId: string): boolean {
    return !!this.#get(
      `SELECT 1 FROM hub_mac_codes WHERE member_id=? AND decision='approved' AND ${MAC_CODE_LIVE}
         AND decided_at>COALESCE((SELECT MAX(created_at) FROM hub_macs WHERE member_id=?),0)`,
      memberId, this.#now(), memberId,
    );
  }
  denyMac(by: Member, userCode: string) {
    this.#decideMac(by, userCode, "denied");
  }
  /** The first decision wins, whoever asks again; a code nobody decided in time is gone. */
  #decideMac(by: Member, userCode: string, decision: "approved" | "denied") {
    transaction(this.#db, () => {
      const gone = () =>
        fail("MAC_CODE_INVALID", 410, "코드가 만료됐거나 이미 쓰였습니다. Mac 터미널에서 설치 명령을 다시 실행하세요.");
      const row = this.#macCodeRow(userCode) ?? gone();
      if (row.decision !== null) fail("MAC_CODE_USED", 409, "이미 허용하거나 거절한 코드입니다.");
      if (row.expires_at <= this.#now()) gone();
      this.#run(
        "UPDATE hub_mac_codes SET member_id=?,decision=?,decided_at=? WHERE device_hash=?",
        by.id, decision, this.#now(), row.device_hash,
      );
    });
  }
  /** The Mac's answer. An allow becomes a Mac exactly once, here: the token is made and handed over in this call
   * (only its hash is kept), and the member's earlier Mac and the links it minted stop. */
  pollMac(deviceCode: string): MacPoll {
    return transaction(this.#db, () => {
      const row = this.#get<MacCodeRow>("SELECT * FROM hub_mac_codes WHERE device_hash=?", hash(deviceCode));
      // An unknown code looks like a spent one, so a guess learns nothing.
      if (!row || row.delivered_at !== null || row.expires_at <= this.#now()) return { state: "expired" };
      if (row.decision === null) return { state: "pending" };
      const m =
        row.decision === "approved"
          ? this.#get<{ id: string; name: string }>("SELECT id,name FROM hub_members WHERE id=? AND revoked_at IS NULL", row.member_id!)
          : undefined;
      if (!m) return { state: "denied" };
      for (const old of this.#all<{ id: string }>("SELECT id FROM hub_macs WHERE member_id=? AND revoked_at IS NULL", m.id))
        this.#revokeMac(old.id);
      const macId = randomUUID(),
        macToken = secret();
      this.#run(
        "INSERT INTO hub_macs(id,member_id,name,token_hash,created_at) VALUES (?,?,?,?,?)",
        macId, m.id, row.name, hash(macToken), this.#now(),
      );
      this.#run("UPDATE hub_mac_codes SET delivered_at=? WHERE device_hash=?", this.#now(), row.device_hash);
      return { state: "approved", macToken, macId, member: { id: m.id, name: m.name } };
    });
  }
  /** Valid while the Mac is not revoked and its member is active. */
  mac(raw: string): MacAuth | null {
    const row = this.#get<{ id: string; member_id: string; name: string; admin: number }>(
      `SELECT k.id,m.id member_id,m.name,m.admin FROM hub_macs k JOIN hub_members m ON m.id=k.member_id
       WHERE k.token_hash=? AND k.revoked_at IS NULL AND m.revoked_at IS NULL`,
      hash(raw),
    );
    return row ? { id: row.id, member: { id: row.member_id, name: row.name, admin: row.admin === 1 } } : null;
  }
  /** What this Mac should clone: the repos its member owns, with whether it already holds a live link to each. */
  macRepos(m: MacAuth): MacRepo[] {
    return this.#all<{ repoId: string; name: string; remote: string; linked: number }>(
      `SELECT r.id repoId,r.name,r.remote,
         EXISTS(SELECT 1 FROM hub_links l WHERE l.repo_id=r.id AND l.member_id=? AND l.mac_id=? AND l.revoked_at IS NULL) linked
       FROM hub_repos r JOIN hub_repo_owners o ON o.repo_id=r.id AND o.member_id=? ORDER BY r.name, r.id`,
      m.member.id, m.id, m.member.id,
    ).map((r) => ({ ...r, linked: r.linked === 1 }));
  }
  /** Mints the repo link for this Mac, replacing the Mac's earlier one. A live link the member made with a connection string wins:
   * the Mac is refused and nothing changes, so the two never take the repo from each other. */
  macLink(m: MacAuth, repoId: string): { token: string; member: { id: string; name: string }; repoId: string; repoName: string } {
    return transaction(this.#db, () => {
      const repo =
        this.#get<{ name: string }>("SELECT name FROM hub_repos WHERE id=?", repoId) ??
        fail("NOT_FOUND", 404, "레포를 찾을 수 없습니다.");
      if (!this.#owner(m.member.id, repoId))
        fail("NOT_OWNER", 403, "이 레포의 담당자나 관리자에게 담당자 추가를 요청하세요.");
      if (this.#get("SELECT 1 FROM hub_links WHERE member_id=? AND repo_id=? AND mac_id IS NULL AND revoked_at IS NULL", m.member.id, repoId))
        fail(
          "LINKED_ELSEWHERE",
          409,
          "이 레포는 다른 곳의 Office가 연결 문자열로 연결해 쓰고 있습니다. 이 Mac에서 쓰려면 허브의 레포 화면(/repos)에서 그 연결을 해제하세요.",
        );
      return {
        token: this.#issueLink(m.member.id, repoId, m.id),
        member: { id: m.member.id, name: m.member.name },
        repoId,
        repoName: repo.name,
      };
    });
  }
  /** `report`: the beat's `office` and `update` as sent (an Office from before them sends neither: its version is none). */
  macHeartbeat(
    m: MacAuth,
    state: string,
    detail: string | null,
    until: number | null = null,
    report: { office?: unknown; update?: unknown } | null = null,
  ): { ok: true } {
    if (!(MAC_STATES as readonly string[]).includes(state)) fail("INVALID", 400, "Mac 상태가 올바르지 않습니다.");
    if (detail !== null && (typeof detail !== "string" || detail.length > MAC_DETAIL_LIMIT || CONTROL.test(detail)))
      fail("INVALID", 400, `상태 설명은 제어 문자 없이 ${MAC_DETAIL_LIMIT}자까지 적을 수 있습니다.`);
    if (until !== null && !(typeof until === "number" && Number.isSafeInteger(until) && until >= 0))
      fail("INVALID", 400, "다시 시도 시각이 올바르지 않습니다.");
    const office = officeReport(report);
    this.#run(
      "UPDATE hub_macs SET state=?,detail=?,until=?,last_seen=?,office_commit=?,office_update=? WHERE id=?",
      state, detail, until, this.#now(), office?.commit ?? null, office?.update ? JSON.stringify(office.update) : null, m.id,
    );
    return { ok: true };
  }
  revokeMac(by: Member, macId: string): { memberId: string } {
    const k =
      this.#get<{ member_id: string }>("SELECT member_id FROM hub_macs WHERE id=?", macId) ??
      fail("NOT_FOUND", 404, "Mac을 찾을 수 없습니다.");
    if (!by.admin && k.member_id !== by.id) fail("FORBIDDEN", 403, "자기 Mac만 해제할 수 있습니다.");
    this.#revokeMac(macId);
    return { memberId: k.member_id };
  }
  revokeOwnMac(m: MacAuth): { ok: true } {
    this.#revokeMac(m.id);
    return { ok: true };
  }
  /** The Mac and every repo link it minted stop together; links made from a connection string are not its. */
  #revokeMac(macId: string) {
    transaction(this.#db, () => {
      this.#run("UPDATE hub_macs SET revoked_at=? WHERE id=? AND revoked_at IS NULL", this.#now(), macId);
      this.#run("UPDATE hub_links SET revoked_at=? WHERE mac_id=? AND revoked_at IS NULL", this.#now(), macId);
    });
  }
  #macRows(memberId: string | null): MacRow[] {
    return this.#all<MacRow>(
      `SELECT id,member_id,name,state,detail,last_seen,created_at,until,office_commit,office_update FROM hub_macs
       WHERE revoked_at IS NULL${memberId ? " AND member_id=?" : ""} ORDER BY created_at DESC, rowid DESC`,
      ...(memberId ? [memberId] : []),
    );
  }
  /** A Mac whose last heartbeat is older than MAC_OFFLINE_MS, or that has not sent one yet, is off and reports nothing else. */
  #macView(k: MacRow): MacView {
    const off = k.last_seen === null || this.#now() - k.last_seen > MAC_OFFLINE_MS;
    return {
      id: k.id,
      name: k.name,
      state: off ? "off" : k.state,
      detail: off ? null : k.detail,
      lastSeen: k.last_seen,
      createdAt: k.created_at,
      office: off ? null : storedOffice(k),
    };
  }
  /** The member's Mac now: the newest one not revoked, or null. Only a link it minted may upload a Story. */
  currentMac(memberId: string): { id: string; name: string } | null {
    const [row] = this.#macRows(memberId);
    return row ? { id: row.id, name: row.name } : null;
  }
  /** The member's live Macs, newest first. */
  macs(memberId: string): MacView[] {
    return this.#macRows(memberId).map((k) => this.#macView(k));
  }
  /** Why the member's newest live Mac is resting; null unless that Mac is `limited` (an off Mac says nothing). */
  macWait(memberId: string): MacWait | null {
    const [row] = this.#macRows(memberId);
    if (!row || this.#macView(row).state !== "limited") return null;
    const detail = row.detail;
    const hit = detail === null ? null : WAIT_DETAIL.exec(detail);
    const until = row.until;
    if (hit) return { kind: hit[2] as MacWait["kind"], runners: hit[1].split(", "), until, detail };
    return { kind: detail === "not_ready" ? "not_ready" : "other", runners: [], until, detail };
  }
  /** The member's links that link() would accept now: active member, still an owner, link not revoked, minting Mac (if any) alive. */
  #liveLinks(memberId: string): { repo_id: string; last_seen: number | null }[] {
    return this.#all<{ repo_id: string; last_seen: number | null }>(
      `SELECT l.repo_id,l.last_seen FROM hub_links l
       JOIN hub_members m ON m.id=l.member_id
       JOIN hub_repo_owners o ON o.repo_id=l.repo_id AND o.member_id=l.member_id
       LEFT JOIN hub_macs k ON k.id=l.mac_id
       WHERE l.member_id=? AND l.revoked_at IS NULL AND m.revoked_at IS NULL
         AND (l.mac_id IS NULL OR (k.id IS NOT NULL AND k.revoked_at IS NULL))`,
      memberId,
    );
  }
  /** Repos the member's links reach right now, by the same rule as link(). */
  liveLinkRepos(memberId: string): Set<string> {
    return new Set(this.#liveLinks(memberId).map((r) => r.repo_id));
  }
  /**
   * Repos whose work the member's Office is taking now: a live link it used within MAC_OFFLINE_MS. link() stamps
   * `last_seen` on every call, and a running team Office reads the inbox of every ready lane each claim tick while
   * it holds no record, and its failed record's Task each beat; a lane that is not ready, a link held on another
   * machine and an off Office stamp nothing. None while the member's newest Mac reports locked (it runs no Task).
   */
  reachableRepos(memberId: string): Set<string> {
    if (this.macBadge(memberId).state === "locked") return new Set();
    const now = this.#now();
    return new Set(
      this.#liveLinks(memberId)
        .filter((r) => r.last_seen !== null && now - r.last_seen <= MAC_OFFLINE_MS)
        .map((r) => r.repo_id),
    );
  }
  /** The newest live Mac's state, for the member's header. */
  macBadge(memberId: string): MacBadge {
    const [newest] = this.macs(memberId);
    // The detail only when there is one: what a resting Mac rests for (D27).
    return newest ? { state: newest.state, lastSeen: newest.lastSeen, ...(newest.detail ? { detail: newest.detail } : {}) } : { state: "none", lastSeen: null };
  }

  /** Every member's newest live Mac state, from one read of the Macs; a member with no live Mac is absent. */
  macBadges(): Map<string, MacBadge> {
    const badges = new Map<string, MacBadge>();
    for (const row of this.#macRows(null)) {
      if (badges.has(row.member_id)) continue;
      const v = this.#macView(row);
      badges.set(row.member_id, { state: v.state, lastSeen: v.lastSeen, office: v.office, ...(v.detail ? { detail: v.detail } : {}) });
    }
    return badges;
  }

  /** The member's four setup rows as they stand now, with the newest live Mac they are about. Reads only. */
  #setupNow(memberId: string, install: string | null): { rows: SetupRow[]; mac: MacView | null } {
    const [mac] = this.macs(memberId);
    // A repo counts as linked by this Mac's live link, or by a live link made with a connection string (which the Mac
    // cannot replace: macLink refuses it as LINKED_ELSEWHERE), the same rule as #liveLinks.
    const repos = this.#all<{ name: string; linked: number }>(
      `SELECT r.name,
         EXISTS(SELECT 1 FROM hub_links l LEFT JOIN hub_macs k ON k.id=l.mac_id
                WHERE l.repo_id=r.id AND l.member_id=o.member_id AND l.revoked_at IS NULL
                  AND (l.mac_id=? OR l.mac_id IS NULL) AND (l.mac_id IS NULL OR k.revoked_at IS NULL)) linked
       FROM hub_repo_owners o JOIN hub_repos r ON r.id=o.repo_id WHERE o.member_id=? ORDER BY r.name, r.id`,
      mac?.id ?? null, memberId,
    ).map((r) => ({ name: r.name, linked: r.linked === 1 }));
    const starting = !!mac && mac.lastSeen === null && this.#now() - mac.createdAt <= MAC_STARTING_MS;
    return { rows: setupRows({ mac: mac ?? null, repos, starting, pending: this.macPending(memberId), install }), mac: mac ?? null };
  }
  /**
   * What a connected Mac's own `mac status` shows (claude-plugin-installs-office D1): its member's four setup rows as
   * /mac shows them now, and the Office the newest live Mac runs (its version line). Read with the Mac token, and
   * read only: a pass is recorded when the member opens /mac (setupCheck), not here.
   */
  macSetup(m: MacAuth, install: string | null): { rows: SetupRow[]; ready: boolean; office: MacOffice | null } {
    const { rows, mac } = this.#setupNow(m.member.id, install);
    return { rows, ready: rows.every((r) => r.state === "pass"), office: mac?.office ?? null };
  }
  /**
   * The member's setup check (hub-setup-first): the four rows as they stand now, and whether the member may use the hub.
   * A member passes when an admin exempted them, when they passed with the Mac they have now (H2: that Mac going off
   * keeps it; revoking it or pairing a new one does not), or when the rows pass now, which records that Mac (S3a).
   * `install` is the hub's install line, the command a row that waits on the runners gives to run (E5).
   */
  setupCheck(memberId: string, install: string | null = null): SetupView {
    const m = this.#get<{ setup_exempt: number; setup_mac_id: string | null }>(
      "SELECT setup_exempt,setup_mac_id FROM hub_members WHERE id=? AND revoked_at IS NULL", memberId,
    );
    const { rows, mac } = this.#setupNow(memberId, install);
    const ready = rows.every((r) => r.state === "pass");
    const exempt = m?.setup_exempt === 1;
    let verified = !!m && !!mac && m.setup_mac_id === mac.id;
    if (m && mac && ready && !verified) {
      this.#run("UPDATE hub_members SET setup_mac_id=?,setup_at=? WHERE id=?", mac.id, this.#now(), memberId);
      verified = true;
    }
    return { rows, ready, exempt, verified, passed: !!m && (exempt || verified) };
  }
  /** Whether the member may use the hub's pages beyond /mac and their sign-ins; see setupCheck. */
  setupPassed(memberId: string): boolean {
    const m = this.#get<{ setup_exempt: number; setup_mac_id: string | null }>(
      "SELECT setup_exempt,setup_mac_id FROM hub_members WHERE id=? AND revoked_at IS NULL", memberId,
    );
    if (!m) return false;
    if (m.setup_exempt === 1) return true;
    // The record holds while its Mac is the member's newest live one; otherwise the rows decide (and record) now.
    if (m.setup_mac_id !== null && this.currentMac(memberId)?.id === m.setup_mac_id) return true;
    return this.setupCheck(memberId).passed;
  }
  /** S2: an admin lets a member (themself included, E9) use the hub without the setup check, or ends that. */
  setSetupExempt(by: Member, memberId: string, on: boolean) {
    if (!by.admin) fail("FORBIDDEN", 403, "관리자만 설치 확인을 면제할 수 있습니다.");
    if (!this.#get("SELECT 1 FROM hub_members WHERE id=? AND revoked_at IS NULL", memberId))
      fail("NOT_FOUND", 404, "팀원을 찾을 수 없습니다.");
    this.#run("UPDATE hub_members SET setup_exempt=? WHERE id=?", on ? 1 : 0, memberId);
  }

  linkRepos(l: Link): { id: string; name: string; owners: string[] }[] {
    return this.repos(l.member.id).map((r) => ({ id: r.id, name: r.name, owners: r.owners.map((o) => o.name) }));
  }
  /** One request per (requester, window key): a resend after a lost reply returns the first. */
  createFromLink(
    l: Link,
    input: { repoId: string; body: string; risk: "normal" | "high"; key: string; source: string; parentAssignmentId: string | null },
  ): { requestId: string; repoName: string; created: boolean } {
    if (!UUID.test(input.key)) fail("INVALID", 400, "보내기 창 키 형식이 아닙니다.");
    const source = input.source.trim();
    if (!source || source.length > SOURCE_LIMIT || /[\u0000-\u001f\u007f]/.test(source))
      fail("INVALID", 400, `출처는 제어 문자 없이 1~${SOURCE_LIMIT}자여야 합니다.`);
    return transaction(this.#db, () => {
      const repoName = (id: string) => this.#get<{ name: string }>("SELECT name FROM hub_repos WHERE id=?", id)?.name ?? "";
      const prior = this.#get<{ id: string; repo_id: string }>(
        "SELECT id,repo_id FROM hub_requests WHERE requester_id=? AND create_key=?", l.member.id, input.key,
      );
      if (prior) return { requestId: prior.id, repoName: repoName(prior.repo_id), created: false };
      const recent = this.#get<{ n: number }>(
        "SELECT COUNT(*) n FROM hub_requests WHERE requester_id=? AND origin_repo_id=? AND created_at>?",
        l.member.id, l.repoId, this.#now() - 3600_000,
      )!.n;
      if (recent >= SEND_LIMIT_PER_HOUR) fail("RATE_LIMITED", 429, "보내기가 너무 많습니다. 잠시 뒤 다시 보내주세요.");
      // A parent only when the work is still this link's live assignment; otherwise omitted.
      const parent = input.parentAssignmentId
        ? this.#get<{ request_id: string }>(
            `SELECT a.request_id FROM hub_assignments a JOIN hub_requests r ON r.id=a.request_id
             WHERE a.id=? AND a.member_id=? AND r.repo_id=? AND a.ended_at IS NULL`,
            input.parentAssignmentId, l.member.id, l.repoId,
          )?.request_id ?? null
        : null;
      const requestId = this.#insertRequest(l.member, input.repoId, input.body, input.risk, {
        source, key: input.key, originRepoId: l.repoId, parentRequestId: parent,
      });
      return { requestId, repoName: repoName(input.repoId), created: true };
    });
  }
  /** Requests this member sent from this link's repository; finished ones fade after 7 days. */
  outgoing(l: Link): OutgoingView[] {
    const rows = this.#all<{
      id: string; repo_name: string; state: OutgoingView["state"]; updated_at: number;
      close_reason: string | null; close_note: string | null; closer_name: string | null;
    }>(
      `SELECT r.id,p.name repo_name,r.state,r.updated_at,r.close_reason,r.close_note,m.name closer_name
       FROM hub_requests r JOIN hub_repos p ON p.id=r.repo_id LEFT JOIN hub_members m ON m.id=r.closed_by
       WHERE r.requester_id=? AND r.origin_repo_id=? AND (r.state IN ('open','accepted') OR r.updated_at>?)
       ORDER BY r.updated_at DESC LIMIT 50`,
      l.member.id, l.repoId, this.#now() - 7 * 86400_000,
    );
    return rows.map((r) => {
      // A released request is open again: the ended assignment is no longer anyone's work.
      const a =
        r.state === "open"
          ? undefined
          : this.#get<Assignment>(
              "SELECT * FROM hub_assignments WHERE request_id=? ORDER BY created_at DESC, rowid DESC LIMIT 1", r.id,
            );
      const snap = a?.snapshot ? (JSON.parse(a.snapshot) as HubSnapshot) : null;
      const pending = new Set(
        a ? this.#all<{ decision_id: string }>("SELECT decision_id FROM hub_answers WHERE assignment_id=? AND state='pending'", a.id).map((x) => x.decision_id) : [],
      );
      return {
        requestId: r.id,
        repoName: r.repo_name,
        state: r.state,
        assignee: a ? this.#get<{ name: string }>("SELECT name FROM hub_members WHERE id=?", a.member_id)?.name ?? null : null,
        status: snap?.status ?? null,
        summary: snap?.summary ?? null,
        decisions:
          a && a.ended_at === null && snap
            ? snap.decisions
                .filter((d) => (HUB_ANSWERABLE as readonly string[]).includes(d.kind) && !pending.has(d.id))
                .map((d) => ({ ...d, summary: d.summary.slice(0, OUTGOING_SUMMARY_LIMIT), rejected: this.#rejected(a.id, d.id) }))
            : [],
        updatedAt: r.updated_at,
        declined: r.close_reason === "declined",
        declineNote: r.close_reason === "declined" ? r.close_note : null,
        declinedBy: r.close_reason === "declined" ? r.closer_name : null,
      };
    });
  }
  /** Open requests addressed to this link's repository, oldest first, for the owner's Office to take or decline. */
  incoming(l: Link): IncomingView[] {
    return this.#all<{
      id: string; requester: string; origin_repo_name: string | null; source_note: string | null;
      body: string; risk: IncomingView["risk"]; created_at: number;
    }>(
      `SELECT r.id,m.name requester,o.name origin_repo_name,r.source_note,r.body,r.risk,r.created_at
       FROM hub_requests r JOIN hub_members m ON m.id=r.requester_id LEFT JOIN hub_repos o ON o.id=r.origin_repo_id
       WHERE r.repo_id=? AND r.state='open' ORDER BY r.created_at ASC, r.rowid ASC LIMIT 50`,
      l.repoId,
    ).map((r) => ({
      requestId: r.id,
      requester: r.requester,
      originRepoName: r.origin_repo_name,
      source: r.source_note,
      body: r.body,
      risk: r.risk,
      createdAt: r.created_at,
    }));
  }
  /** A request addressed to this link's repository; anything else is NOT_FOUND. */
  #incomingRequest(l: Link, requestId: string): RequestRecord {
    const r = this.#get<RequestRecord>("SELECT * FROM hub_requests WHERE id=?", requestId);
    if (!r || r.repo_id !== l.repoId) fail("NOT_FOUND", 404, "이 레포로 온 요청이 아닙니다.");
    return r;
  }
  /** Takes the request exactly as the hub page's accept does; the first owner wins. */
  acceptIncoming(l: Link, requestId: string): { ok: true; requestId: string } {
    // One transaction: a decline cannot slip between the state check and accept().
    transaction(this.#db, () => {
      const r = this.#incomingRequest(l, requestId);
      // Taken by this same member is a repeated click, not an error.
      if (r.state === "accepted" && this.#live(requestId)?.member_id === l.member.id) return;
      // Taken by someone else is ALREADY_ACCEPTED (accept() below judges it); closed by anyone is just handled.
      if (r.state !== "open" && r.state !== "accepted") fail("STATE", 409, "이미 처리된 요청입니다.");
      this.accept(l.member, requestId);
    });
    return { ok: true, requestId };
  }
  /** Closes an open request for every owner; the requester sees it as cancelled-by-decline with the reason. */
  declineIncoming(l: Link, requestId: string, reason?: string): { ok: true; requestId: string } {
    this.#incomingRequest(l, requestId);
    this.decline(l.member, requestId, reason);
    return { ok: true, requestId };
  }
  /** An owner closes an open request for everyone; shared by the hub page and the Office link. */
  decline(by: Member, id: string, reason?: string) {
    this.#request(id); // unknown id is 404 before the reason is judged
    const note = (reason ?? "").trim();
    if (note.length > 500) fail("INVALID", 400, "거절 사유는 500자까지입니다.");
    transaction(this.#db, () => {
      const r = this.#request(id);
      if (!this.#owner(by.id, r.repo_id)) fail("FORBIDDEN", 403, "이 레포의 담당자만 거절할 수 있습니다.");
      if (r.state !== "open") fail("STATE", 409, "이미 처리된 요청입니다.");
      this.#touch(id, "cancelled");
      this.#run(
        "UPDATE hub_requests SET closed_by=?,close_reason='declined',close_note=? WHERE id=?",
        by.id, note || null, id,
      );
    });
  }
  /** Why the last relayed answer to this question was refused; null when none was, or a later one applied. */
  #rejected(assignmentId: string, decisionId: string): string | null {
    const last = this.#get<{ state: string; result: string | null }>(
      "SELECT state,result FROM hub_answers WHERE assignment_id=? AND decision_id=? ORDER BY created_at DESC, rowid DESC LIMIT 1",
      assignmentId, decisionId,
    );
    return last?.state === "rejected" ? (last.result ?? "") : null;
  }
  /** A request this link's member sent from this link's repository; anything else is NOT_FOUND. */
  #outgoingRequest(l: Link, requestId: string): RequestRecord {
    const r = this.#get<RequestRecord>("SELECT * FROM hub_requests WHERE id=?", requestId);
    if (!r || r.requester_id !== l.member.id || r.origin_repo_id !== l.repoId)
      fail("NOT_FOUND", 404, "이 Office에서 보낸 요청이 아닙니다.");
    return r;
  }
  /** Cancels a request this link's member sent from this link's repository, exactly as the hub page's cancel does. */
  cancelOutgoing(l: Link, requestId: string): { ok: true } {
    this.#outgoingRequest(l, requestId);
    this.cancel(l.member, requestId);
    return { ok: true };
  }
  answerOutgoing(l: Link, requestId: string, decisionId: string, option: number, note: string): { ok: true; already: boolean } {
    this.#outgoingRequest(l, requestId);
    // The receiving Office turns option 2 into a cancel; an Office cancels through cancelOutgoing instead.
    if (option !== 1) fail("INVALID", 400, "요청 취소는 Office의 '요청 취소'나 팀 허브 요청 화면에서 해주세요.");
    try {
      this.answer(l.member, requestId, decisionId, option, note);
      return { ok: true, already: false };
    } catch (error) {
      // Already answered (e.g. on the hub page) and waiting for relay: nothing more to send.
      if (error instanceof HubError && error.code === "CONFLICT") return { ok: true, already: true };
      throw error;
    }
  }
}
