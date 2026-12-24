import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { transaction } from "../core/approvals.ts";
import { HUB_TIME_ZONE } from "./pages.ts";
import { HubError } from "./store.ts";
import { outsideLimit, type TrackerScope, type TrackerSettings } from "./tracker-store.ts";
import {
  KIT_RECORD_LIMITS as L,
  TRACKER_KEY,
  kitRecordRetryAfter,
  type KitRecordKind,
  type KitRecordLease,
  type KitRecordResult,
  type KitRecordSkip,
  type KitRecordState,
  type TrackerRecordEvent,
} from "./tracker-protocol.ts";

/**
 * tracker-records-kit-plans T4: the Hub's record queue for kit plans (tracker-protocol.ts says the life of a record).
 * KitPlanBoard calls the four `on*` hooks inside its own transactions where the events happen (이대로 시작, an Office
 * taking a share, a share merged); the Offices take what they owe through `next` and report it through `result`. A
 * record is one row per (plan, share or plan, kind), so a resend, a rerun or an Office restart never makes a second
 * one (E9); a share that started over on another member makes that member's `share_taken` again (E4) on the same row.
 * Every outcome is also a plan event (`tracker_recorded`, `tracker_failed`, `tracker_skipped`) with its reason: the
 * plan's Events to record.
 *
 * T6, T7 and T8 fill the values the events carry from the plan's and shares' columns (`estimate_minutes`, set at
 * 이대로 시작 from the split; `work_seconds`, `tracker_issue`), read when a record is leased: null until filled.
 */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS hub_kit_records(id TEXT PRIMARY KEY,plan_id TEXT NOT NULL REFERENCES hub_kit_plans(id),share_id TEXT REFERENCES hub_kit_shares(id),subject TEXT NOT NULL,kind TEXT NOT NULL CHECK(kind IN ('plan_started','share_taken','share_merged','plan_done')),member_id TEXT NOT NULL REFERENCES hub_members(id),state TEXT NOT NULL CHECK(state IN ('pending','done','failed','skipped')),at INTEGER NOT NULL,code TEXT,reason TEXT,keys TEXT,attempts INTEGER NOT NULL,first_failed_at INTEGER,next_at INTEGER,lease_id TEXT,leased_at INTEGER,holder TEXT,done_at INTEGER,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,UNIQUE(plan_id,subject,kind));
CREATE INDEX IF NOT EXISTS hub_kit_records_member ON hub_kit_records(member_id,state);
`;

type Arg = string | number | null;
type RecordRow = {
  id: string;
  plan_id: string;
  share_id: string | null;
  subject: string;
  kind: KitRecordKind;
  member_id: string;
  state: KitRecordState;
  at: number;
  code: string | null;
  reason: string | null;
  keys: string | null;
  attempts: number;
  first_failed_at: number | null;
  next_at: number | null;
  lease_id: string | null;
  leased_at: number | null;
  /** easy-tracker-setup E9: the limit the open lease was given (TrackerScope.limit; "" for none), null without a lease and for one from before the column. */
  leased_limit: string | null;
  holder: string | null;
  done_at: number | null;
};
/** What a done record keeps: every key it touched, and for the plan's start the Story's and each share's Task's. */
type Keys = { issues: string[]; story?: string; tasks?: Record<string, string>; skipped: string[] };
type ShareCols = { id: string; plan_id: string; repo_name: string; position: number; estimate_minutes: number | null; work_seconds: number | null };

/** A record as the plan page reads it. `retrying`: a failed record the Office will try again (H5). */
export type KitRecordView = {
  kind: KitRecordKind;
  state: KitRecordState;
  member: { id: string; name: string };
  /** When the event happened: 이대로 시작, the share taken, merged, the last share merged. */
  at: number;
  /** Skipped: why (KitRecordSkip); failed: the run's code. */
  code: string | null;
  reason: string | null;
  retrying: boolean;
  doneAt: number | null;
  issues: string[];
  /** What the guide or the tracker had no place for, as the recording claude said. */
  skipped: string[];
  /** share_merged: the work time it carried (T7), null until known. */
  workSeconds: number | null;
};
/** A plan's records (null for a plan without them: E7, the plan's Unchanged). */
export type KitPlanTracker = {
  /** The Story's key (the existing issue's for S3) once the start record is done. */
  story: string | null;
  started: KitRecordView;
  done: KitRecordView | null;
  /** Per share id: its Task's key once made, and its two records. */
  shares: Record<string, { task: string | null; taken: KitRecordView | null; merged: KitRecordView | null }>;
};

const DAY = new Intl.DateTimeFormat("en-CA", { timeZone: HUB_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" });
/** H3: the real day of `at` in the team's zone, as trackers take it (YYYY-MM-DD). */
export const trackerDay = (at: number) => DAY.format(at);

const invalid = (message: string): never => {
  throw new HubError("INVALID", 400, message);
};
const gone = (): never => {
  throw new HubError("KIT_GONE", 404, "이 기록은 이제 없습니다.");
};
const notYours = (): never => {
  throw new HubError("NOT_YOURS", 409, "이제 이 Office의 기록이 아닙니다.");
};
const parsed = <T>(json: string | null): T | null => (json === null ? null : (JSON.parse(json) as T));
const key = (v: unknown): v is string => typeof v === "string" && TRACKER_KEY.test(v);
/** One line a person reads: no control characters, within `max`. */
const line = (v: string, max: number) => {
  const r = v.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  return r.length > max ? `${r.slice(0, max - 1)}…` : r;
};

export class KitTrackerRecords {
  #db: DatabaseSync;
  #tracker: TrackerSettings;
  #now: () => number;
  constructor(db: DatabaseSync, tracker: TrackerSettings, now: () => number = Date.now) {
    this.#db = db;
    this.#tracker = tracker;
    this.#now = now;
    db.exec(SCHEMA);
    // easy-tracker-setup E9: the limit came after the table; a lease open since before it is held to today's key.
    const columns = new Set(db.prepare("PRAGMA table_info(hub_kit_records)").all().map((c) => (c as { name: string }).name));
    if (!columns.has("leased_limit")) db.exec("ALTER TABLE hub_kit_records ADD COLUMN leased_limit TEXT");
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
  #event(r: Pick<RecordRow, "plan_id" | "share_id" | "member_id">, kind: string, detail: Record<string, unknown>) {
    this.#run(
      "INSERT INTO hub_kit_plan_events(plan_id,share_id,member_id,kind,detail,at) VALUES (?,?,?,?,?,?)",
      r.plan_id, r.share_id, r.member_id, kind, JSON.stringify(detail), this.#now(),
    );
  }
  #record(planId: string, subject: string, kind: KitRecordKind): RecordRow | undefined {
    return this.#get<RecordRow>("SELECT * FROM hub_kit_records WHERE plan_id=? AND subject=? AND kind=?", planId, subject, kind);
  }
  /**
   * H4: why `memberId`'s record is not made, or null. An unknown token is not "no token" (T5 reports it), nor is one whose
   * member has not answered for the Hub's changed address (`moved`): that record waits as a failed one does (H5), so the
   * answer resumes it.
   */
  #skipWhy(memberId: string): KitRecordSkip | null {
    if (!this.#tracker.recordsOn(memberId)) return "records_off";
    const token = this.#tracker.tokenState(memberId);
    return token === "missing" || token === "refused" ? "no_token" : null;
  }
  #skip(r: RecordRow, why: KitRecordSkip) {
    this.#run(
      "UPDATE hub_kit_records SET state='skipped',code=?,reason=NULL,next_at=NULL,lease_id=NULL,leased_at=NULL,leased_limit=NULL,holder=NULL,updated_at=? WHERE id=?",
      why, this.#now(), r.id,
    );
    this.#event(r, "tracker_skipped", { record: r.kind, reason: why });
  }
  /** A new record, pending, or skipped at once when its member does not record (H4) or the plan's own was skipped. */
  #insert(planId: string, shareId: string | null, kind: KitRecordKind, memberId: string, at: number) {
    const now = this.#now();
    const id = randomUUID();
    this.#run(
      `INSERT INTO hub_kit_records(id,plan_id,share_id,subject,kind,member_id,state,at,attempts,created_at,updated_at)
       VALUES (?,?,?,?,?,?,'pending',?,0,?,?)`,
      id, planId, shareId, shareId ?? "", kind, memberId, at, now, now,
    );
    this.#settleNew(this.#get<RecordRow>("SELECT * FROM hub_kit_records WHERE id=?", id)!);
  }
  #settleNew(r: RecordRow) {
    const why = this.#skipWhy(r.member_id);
    if (why) return this.#skip(r, why);
    if (r.kind !== "plan_started" && this.#record(r.plan_id, "", "plan_started")?.state === "skipped") this.#skip(r, "no_story");
  }
  /** Whether the plan has records (its PL had 작업 기록 on at 이대로 시작, on a Hub with a tracker server). */
  #tracked(planId: string): boolean {
    return this.#record(planId, "", "plan_started") !== undefined;
  }

  // ---- Where the events happen (KitPlanBoard, inside its transactions).

  /**
   * Whether a plan of `plMemberId` started now would have records: its PL has 작업 기록 on and the Hub has a tracker
   * server. The split form asks for 예상 시간 only then (T6).
   */
  wouldRecord(plMemberId: string): boolean {
    return this.#tracker.team().kind !== null && this.#tracker.recordsOn(plMemberId);
  }
  /** 이대로 시작 (E3): the plan's records start if its PL records and the Hub has a tracker server (E7's last line). */
  onPlanStarted(planId: string, plMemberId: string) {
    if (this.#tracked(planId) || !this.wouldRecord(plMemberId)) return;
    this.#insert(planId, null, "plan_started", plMemberId, this.#now());
  }
  /**
   * An Office took the share (E4): its member records it. A share that started over on another member (S6c) is that
   * member's record now, from the start: the same row, so the Task is changed again, never made again.
   */
  onShareTaken(planId: string, shareId: string, memberId: string, at: number) {
    if (!this.#tracked(planId)) return;
    const was = this.#record(planId, shareId, "share_taken");
    if (!was) return this.#insert(planId, shareId, "share_taken", memberId, at);
    this.#run(
      `UPDATE hub_kit_records SET member_id=?,state='pending',at=?,code=NULL,reason=NULL,keys=NULL,attempts=0,first_failed_at=NULL,next_at=NULL,
         lease_id=NULL,leased_at=NULL,leased_limit=NULL,holder=NULL,done_at=NULL,updated_at=? WHERE id=?`,
      memberId, at, this.#now(), was.id,
    );
    this.#settleNew(this.#record(planId, shareId, "share_taken")!);
  }
  /** The share merged (E5): its executor records it, once (a conflict fixed and merged again is one merge). */
  onShareMerged(planId: string, shareId: string, memberId: string, at: number) {
    if (!this.#tracked(planId) || this.#record(planId, shareId, "share_merged")) return;
    this.#insert(planId, shareId, "share_merged", memberId, at);
    // E5: every share merged, the Story is done too (the PL's record).
    const plan = this.#get<{ state: string; pl_member_id: string }>("SELECT state,pl_member_id FROM hub_kit_plans WHERE id=?", planId)!;
    const open = this.#get<{ n: number }>(
      "SELECT COUNT(*) n FROM hub_kit_shares WHERE plan_id=? AND NOT (stage='accepted' AND json_extract(merge,'$.state')='merged')",
      planId,
    )!.n;
    if (plan.state === "done" && open === 0 && !this.#record(planId, "", "plan_done"))
      this.#insert(planId, null, "plan_done", plan.pl_member_id, at);
  }

  // ---- The Offices: what a member's Office owes, and what it did.

  /**
   * The next record `memberId`'s Office instance `holder` makes: one it holds already (asking again), else the oldest
   * due one. On the way, a record whose member no longer records (H4) or whose plan has no Story is skipped; a share's
   * record waits for its plan's start record. Nothing while the Hub has no tracker server (the plan's roll back).
   * A lease keeps the tracker project it was given until it ends, also when it is asked for again: a key saved meanwhile
   * is the next lease's (easy-tracker-setup E9), so that what a run has already made is not refused and made twice.
   */
  next(memberId: string, holder: string): KitRecordLease | null {
    return transaction(this.#db, () => {
      const team = this.#tracker.team();
      if (team.kind === null) return null;
      const server = { kind: team.kind, ref: team.server, tokenName: team.tokenName === "" ? null : team.tokenName };
      const now = this.#now();
      const expired = now - L.leaseMs;
      const held = this.#get<RecordRow>(
        "SELECT * FROM hub_kit_records WHERE member_id=? AND holder=? AND lease_id IS NOT NULL AND leased_at>? AND state IN ('pending','failed') ORDER BY leased_at LIMIT 1",
        memberId, holder, expired,
      );
      const lease = (r: RecordRow, leaseId: string, leased: string | null): { out: KitRecordLease; limit: string } | null => {
        const event = this.#eventOf(r);
        if (!event) return null;
        const { projectId, scope } = this.#scopeOf(r, leased);
        return { out: { leaseId, recordId: r.id, projectId, event, server: { ...server, settings: scope.settings }, guide: scope.guide }, limit: scope.limit };
      };
      if (held) {
        const again = lease(held, held.lease_id!, held.leased_limit);
        if (again) {
          // The run starts over on the tracker picked now: one that had no limit is held to Jira's project from here on.
          if (again.limit !== held.leased_limit) this.#run("UPDATE hub_kit_records SET leased_limit=? WHERE id=?", again.limit, held.id);
          return again.out;
        }
      }
      const due = this.#all<RecordRow>(
        `SELECT * FROM hub_kit_records WHERE member_id=? AND state IN ('pending','failed') AND (next_at IS NULL OR next_at<=?)
           AND (lease_id IS NULL OR leased_at<=?) ORDER BY created_at,rowid`,
        memberId, now, expired,
      );
      for (const r of due) {
        if (r.state === "failed" && r.first_failed_at !== null && now - r.first_failed_at >= L.retryForMs) continue;
        const why = this.#skipWhy(r.member_id);
        if (why) {
          this.#skip(r, why);
          continue;
        }
        if (r.kind !== "plan_started") {
          const start = this.#record(r.plan_id, "", "plan_started");
          // A start record the Office stopped trying (D13) makes no Story any more: what waits on it is skipped (D14),
          // not left 기록 전 for good.
          const gaveUp = start?.state === "failed" && start.first_failed_at !== null && now - start.first_failed_at >= L.retryForMs;
          if (!start || start.state === "skipped" || gaveUp) {
            this.#skip(r, "no_story");
            continue;
          }
          if (start.state !== "done") continue;
        }
        const leaseId = randomUUID();
        const given = lease(r, leaseId, null);
        if (!given) {
          this.#skip(r, "no_story");
          continue;
        }
        this.#run("UPDATE hub_kit_records SET lease_id=?,leased_at=?,leased_limit=?,holder=?,updated_at=? WHERE id=?", leaseId, now, given.limit, holder, now, r.id);
        return given.out;
      }
      return null;
    });
  }
  /**
   * E9: what this record runs with and the tracker project it is kept to, that of its open lease (`leased`) if it has one;
   * only the plan's start and end work on its existing issue.
   */
  #scopeOf(r: RecordRow, leased: string | null): { projectId: string; existing: string | null; scope: TrackerScope } {
    const plan = this.#get<{ project_id: string; tracker_issue: string | null }>("SELECT project_id,tracker_issue FROM hub_kit_plans WHERE id=?", r.plan_id)!;
    const tasks = r.kind === "plan_started" ? undefined : parsed<Keys>(this.#record(r.plan_id, "", "plan_started")?.keys ?? null)?.tasks;
    const taskKey = tasks ? ((r.share_id ? tasks[r.share_id] : undefined) ?? Object.values(tasks)[0] ?? null) : null;
    const existing = r.share_id ? null : plan.tracker_issue;
    return { projectId: plan.project_id, existing, scope: this.#tracker.scope(plan.project_id, { taskKey, existing, leased }) };
  }
  /** The event a record makes, with the values the Hub has now (T6–T8's included), or null when its Task is unknown. */
  #eventOf(r: RecordRow): TrackerRecordEvent | null {
    const plan = this.#get<{ title: string; intent: string; tracker_issue: string | null }>(
      "SELECT title,intent,tracker_issue FROM hub_kit_plans WHERE id=?",
      r.plan_id,
    )!;
    const share = r.share_id
      ? this.#get<ShareCols>("SELECT id,plan_id,repo_name,position,estimate_minutes,work_seconds FROM hub_kit_shares WHERE id=?", r.share_id)!
      : null;
    const start = parsed<Keys>(this.#record(r.plan_id, "", "plan_started")?.keys ?? null);
    switch (r.kind) {
      case "plan_started": {
        const shares = this.#all<ShareCols>(
          "SELECT id,plan_id,repo_name,position,estimate_minutes,work_seconds FROM hub_kit_shares WHERE plan_id=? ORDER BY position",
          r.plan_id,
        );
        const intent = plan.intent.length > L.intentMax ? `${plan.intent.slice(0, L.intentMax - 1)}…` : plan.intent;
        return {
          kind: "plan_started",
          planId: r.plan_id,
          title: plan.title,
          intent,
          shares: shares.map((s) => ({ shareId: s.id, repo: s.repo_name, estimateMinutes: s.estimate_minutes })),
          existingIssue: plan.tracker_issue,
        };
      }
      case "share_taken": {
        const taskKey = start?.tasks?.[r.share_id!];
        if (!taskKey) return null;
        return {
          kind: "share_taken", planId: r.plan_id, shareId: r.share_id!, repo: share!.repo_name, taskKey,
          assignee: null, startDate: trackerDay(r.at), estimateMinutes: share!.estimate_minutes,
        };
      }
      case "share_merged": {
        const taskKey = start?.tasks?.[r.share_id!];
        if (!taskKey) return null;
        return {
          kind: "share_merged", planId: r.plan_id, shareId: r.share_id!, repo: share!.repo_name, taskKey,
          endDate: trackerDay(r.at), workSeconds: share!.work_seconds,
        };
      }
      case "plan_done":
        return start?.story ? { kind: "plan_done", planId: r.plan_id, storyKey: start.story } : null;
    }
  }

  /**
   * What the Office made of its lease. `done` keeps the keys (the start record: the Story's and every share's Task's);
   * `failed` keeps the reason and is retried later (H5), except a share's record whose Office has no token, which is
   * H4's (E7). A `done` that names an issue outside the project its lease was given is a failure (easy-tracker-setup E9):
   * checked here, so an Office of any version is held to it. The lease ends with it; a lease that is no longer this Office's is NOT_YOURS, one that ended KIT_GONE.
   */
  result(memberId: string, holder: string, recordId: unknown, leaseId: unknown, result: unknown): { ok: true; state: KitRecordState } {
    return transaction(this.#db, () => {
      const r = typeof recordId === "string" ? this.#get<RecordRow>("SELECT * FROM hub_kit_records WHERE id=?", recordId) : undefined;
      if (!r) return gone();
      if (r.member_id !== memberId) notYours();
      if (r.lease_id === null || (r.state !== "pending" && r.state !== "failed")) gone();
      if (r.lease_id !== leaseId || r.holder !== holder) notYours();
      const res = result as KitRecordResult | null;
      const now = this.#now();
      if (res && typeof res === "object" && res.kind === "done") {
        const keys = this.#keysOf(r, res);
        const { scope, existing } = this.#scopeOf(r, r.leased_limit);
        const named = [...new Set([...keys.issues, ...(keys.story ? [keys.story] : []), ...Object.values(keys.tasks ?? {})])];
        const held = outsideLimit(r.leased_limit ?? scope.limit, named, existing);
        if (held?.outside.length) {
          const { project, outside } = held;
          const some = outside.slice(0, 3).join(", ") + (outside.length > 3 ? ` 외 ${outside.length - 3}개` : "");
          return this.#failed(r, "OUTSIDE_PROJECT", line(`프로젝트 ${project} 밖의 이슈(${some})에 남겨 기록한 것으로 치지 않습니다. 그 이슈는 트래커에서 확인해주세요`, L.reasonMax));
        }
        this.#run(
          "UPDATE hub_kit_records SET state='done',code=NULL,reason=NULL,keys=?,next_at=NULL,done_at=?,lease_id=NULL,leased_at=NULL,leased_limit=NULL,holder=NULL,updated_at=? WHERE id=?",
          JSON.stringify(keys), now, now, r.id,
        );
        this.#event(r, "tracker_recorded", { record: r.kind, issues: keys.issues, ...(keys.skipped.length ? { skipped: keys.skipped } : {}) });
        return { ok: true as const, state: "done" as const };
      }
      if (!res || typeof res !== "object" || res.kind !== "failed") return invalid("결과 종류는 done 또는 failed여야 합니다.");
      const code = typeof res.code === "string" && /^[A-Z][A-Z0-9_]{0,63}$/.test(res.code) ? res.code : invalid("code는 영문 대문자·숫자·밑줄이어야 합니다.");
      const reason = typeof res.reason === "string" && res.reason.trim() ? line(res.reason, L.reasonMax) : invalid("reason이 필요합니다.");
      if (code === "NO_TOKEN" && r.kind !== "plan_started" && r.kind !== "plan_done") {
        this.#skip(r, "no_token");
        return { ok: true as const, state: "skipped" as const };
      }
      return this.#failed(r, code, reason);
    });
  }
  /** A record that was not made: its reason, and when the Office tries again (H5). */
  #failed(r: RecordRow, code: string, reason: string) {
    const now = this.#now();
    const attempts = r.attempts + 1;
    this.#run(
      `UPDATE hub_kit_records SET state='failed',code=?,reason=?,attempts=?,first_failed_at=COALESCE(first_failed_at,?),next_at=?,
         lease_id=NULL,leased_at=NULL,leased_limit=NULL,holder=NULL,updated_at=? WHERE id=?`,
      code, reason, attempts, now, now + kitRecordRetryAfter(attempts), now, r.id,
    );
    this.#event(r, "tracker_failed", { record: r.kind, code, reason, attempts });
    return { ok: true as const, state: "failed" as const };
  }
  /**
   * A done result's keys, checked: the start record names the Story and one distinct Task per share of the plan, none of
   * them the plan's existing issue, which a share's record would then change (easy-tracker-setup E9).
   */
  #keysOf(r: RecordRow, res: Extract<KitRecordResult, { kind: "done" }>): Keys {
    const issues = res.issues;
    if (!Array.isArray(issues) || issues.length > L.issuesMax || !issues.every(key)) invalid("issues는 이슈 키의 배열이어야 합니다.");
    const skipped = res.skipped === undefined ? [] : res.skipped;
    if (!Array.isArray(skipped) || !skipped.every((s) => typeof s === "string")) invalid("skipped는 문자열 배열이어야 합니다.");
    const keys: Keys = { issues: [...new Set(issues)], skipped: skipped.slice(0, 20).map((s) => line(s, L.reasonMax)).filter(Boolean) };
    if (r.kind !== "plan_started") return keys;
    if (!key(res.story)) invalid("story는 이슈 키여야 합니다.");
    const shares = this.#all<{ id: string }>("SELECT id FROM hub_kit_shares WHERE plan_id=?", r.plan_id).map((s) => s.id);
    const existing = this.#get<{ tracker_issue: string | null }>("SELECT tracker_issue FROM hub_kit_plans WHERE id=?", r.plan_id)!.tracker_issue?.toUpperCase();
    const tasks: Record<string, string> = {};
    if (!Array.isArray(res.tasks)) invalid("tasks는 레포 몫마다 하나여야 합니다.");
    for (const t of res.tasks!) {
      if (!t || typeof t !== "object" || !shares.includes(t.shareId) || Object.hasOwn(tasks, t.shareId) || !key(t.key) || t.key === res.story)
        invalid("tasks는 레포 몫마다 하나여야 합니다.");
      if (t.key.toUpperCase() === existing) invalid("tasks에 기획을 붙인 기존 이슈를 넣을 수 없습니다.");
      tasks[t.shareId] = t.key;
    }
    if (Object.keys(tasks).length !== shares.length || new Set(Object.values(tasks)).size !== shares.length)
      invalid("tasks는 레포 몫마다 하나여야 합니다.");
    return { ...keys, story: res.story, tasks };
  }

  // ---- The plan page.

  /** The plan's records as its page shows them, or null for a plan without them. */
  plan(planId: string): KitPlanTracker | null {
    const rows = this.#all<RecordRow & { member_name: string }>(
      "SELECT r.*,m.name member_name FROM hub_kit_records r JOIN hub_members m ON m.id=r.member_id WHERE r.plan_id=? ORDER BY r.created_at,r.rowid",
      planId,
    );
    const startRow = rows.find((r) => r.kind === "plan_started");
    if (!startRow) return null;
    const now = this.#now();
    const work = new Map(
      this.#all<{ id: string; work_seconds: number | null }>("SELECT id,work_seconds FROM hub_kit_shares WHERE plan_id=?", planId).map((s) => [s.id, s.work_seconds]),
    );
    const view = (r: RecordRow & { member_name: string }): KitRecordView => {
      const keys = parsed<Keys>(r.keys);
      return {
        kind: r.kind,
        state: r.state,
        member: { id: r.member_id, name: r.member_name },
        at: r.at,
        code: r.code,
        reason: r.reason,
        retrying: r.state === "failed" && (r.first_failed_at === null || now - r.first_failed_at < L.retryForMs),
        doneAt: r.done_at,
        issues: keys?.issues ?? [],
        skipped: keys?.skipped ?? [],
        workSeconds: r.kind === "share_merged" && r.share_id ? (work.get(r.share_id) ?? null) : null,
      };
    };
    const started = view(startRow);
    const startKeys = startRow.state === "done" ? parsed<Keys>(startRow.keys) : null;
    const shares: KitPlanTracker["shares"] = {};
    for (const id of work.keys()) shares[id] = { task: startKeys?.tasks?.[id] ?? null, taken: null, merged: null };
    for (const r of rows) {
      if (!r.share_id || !shares[r.share_id]) continue;
      if (r.kind === "share_taken") shares[r.share_id].taken = view(r);
      if (r.kind === "share_merged") shares[r.share_id].merged = view(r);
    }
    const done = rows.find((r) => r.kind === "plan_done");
    return { story: startKeys?.story ?? null, started, done: done ? view(done) : null, shares };
  }
}
