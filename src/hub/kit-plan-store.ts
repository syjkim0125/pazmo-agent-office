import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { transaction } from "../core/approvals.ts";
import {
  KIT_APPROVE_TEXT,
  KIT_HOLDER,
  KIT_PLAN_CHANGED,
  KIT_PLAN_LIMITS as L,
  isKitEstimate,
  kitConflictGaveUpText,
  kitEstimateMinutes,
  kitEstimateRefused,
  kitHandoverText,
  kitVerdictText,
  type KitConflict,
  type KitDoc,
  type KitEarlierShare,
  type KitMerge,
  type KitMergeResult,
  type KitMessage,
  type KitMessageKind,
  type KitPlanState,
  type KitPlanWait,
  type KitProgressStage,
  type KitShareLease,
  type KitShareRecord,
  type KitShareReport,
  type KitShareStage,
  type KitSplitLease,
  type KitSplitResult,
  type KitSplitShare,
  type KitTurnCause,
  type KitVerdict,
  type KitWaitingOn,
} from "./kit-plan-protocol.ts";
import { HubError, MAC_OFFLINE_MS, type Link, type Member } from "./store.ts";
import { DONE_SHOWN_MS, NOT_YOUR_MAC_MESSAGE, type Actor, type StoryBoard } from "./story-store.ts";
import { isObject } from "./story-protocol.ts";
import { KitTrackerRecords, type KitPlanTracker } from "./kit-tracker-records.ts";
import { EXISTING_ISSUE_INVALID, EXISTING_ISSUE_OFF, existingIssueOf, type KitRecordLease } from "./tracker-protocol.ts";

/** The kit new plans start on: `HubKit` in the Hub, a fake in tests. */
export type KitSource = { current(): { version: string; commit: string } | null };
export type KitRepo = { id: string; name: string; baseBranch: string };
/** A split's repos in order, each with its line and its estimate in whole minutes (T6; null: none). */
type Split = { repo: KitRepo; text: string; estimateMinutes: number | null }[];
/** Who runs a share's kit session. `pl`: the PL's own Office (직접 수행, or the PL is the repo's only owner). */
export type KitExecutor = { id: string; name: string; pl: boolean };
export type KitPlanActions = { confirm: boolean; retry: boolean; cancel: boolean };
/**
 * A repo of the PL's 이대로 시작 (E2). `estimate` (T6, E3): what the PL typed in its 예상 시간 ("4시간", "90분",
 * "1시간 30분", empty for none); absent when the form did not ask for it, which keeps the proposal's estimate.
 */
export type KitConfirmShare = { repoId: string; text: string; estimate?: string };
/**
 * share-pool-distribution: why no owner can take a share now. `full`: every owner whose Mac is on with the repo connected
 * holds L.ownerSharesMax unfinished shares of the repo (E4; D7 for a mix with owners who are off). `off`: no owner's Mac
 * is on with the repo connected (E6, D3). `no_owner`: no one on the team may run it (Unchanged: 이 레포를 맡은 사람이 없습니다).
 */
export type KitPoolWait = "full" | "off" | "no_owner";
/**
 * A share not given to anyone yet (D1): `next` is who would take it if it were picked now (D2–D4), or null with `wait`
 * saying why no one can (then `wait` is set and `next` is null, and the other way round).
 */
export type KitPool = { next: KitExecutor | null; wait: KitPoolWait | null };
/**
 * The PL's buttons on a share, by the same rules the actions check: `send` the answer box (보내기), `approve` 계획 승인,
 * `review` 수락 / 고쳐서 수락 / 방향이 다름, `retry` 다시 하기 on a failed turn or a failed merge.
 */
export type KitShareActions = { send: boolean; approve: boolean; review: boolean; retry: boolean };
/**
 * A share as the plan page shows it. `executor.id` is the member whose Mac runs it: the page reads that Mac's state
 * (`HubStore.macBadge(executor.id)`, off after MAC_OFFLINE_MS) for E9's line. `leased` is a live lease (the Office is
 * on it), `heartbeatAt` its last sign. `turn` goes with every action form: another turn is a stale page.
 */
export type KitShareView = {
  id: string;
  position: number;
  repo: KitRepo;
  text: string;
  executor: KitExecutor;
  stage: KitShareStage;
  turn: number;
  waitingOn: KitWaitingOn | null;
  messages: KitShownMessage[];
  plan: (KitDoc & { hash: string }) | null;
  review: (KitDoc & { hash: string }) | null;
  /** The PL's 계획 승인, bound to the sha256 of the plan text shown; `mac`: sent from the PL's claude on that Mac (E12). */
  approval: { memberId: string; at: number; textHash: string; turn: number; mac: string | null } | null;
  /** The PL's last final review call; `mac`: sent from the PL's claude on that Mac (E12). */
  verdict: { verdict: KitVerdict; note: string | null; memberId: string; at: number; turn: number; mac: string | null } | null;
  /** The kit branch head the Office reported with `accepted`. */
  commit: string | null;
  merge: KitMerge | null;
  /**
   * share-pool-distribution S3b: the share's merge conflicted with its base branch (E7, E8). `fixing` while the kit's fix
   * is still to come back (the box says which plan merged first); kept after, for the rounds.
   */
  conflict: { round: number; fixing: boolean; with: { planId: string; title: string } | null; files: string[] } | null;
  failure: { reason: string; from: KitShareStage } | null;
  leased: boolean;
  heartbeatAt: number | null;
  /**
   * share-pool-distribution D1, D5: whether the share has its executor. A share is given to an owner when it can start
   * (the first at 이대로 시작, a later one when the share before it is accepted) and keeps that owner until it ends;
   * one that no one could take yet waits unassigned.
   */
  assigned: boolean;
  /**
   * While the share is not assigned in a running plan (stages `waiting` and `starting`): who would take it now, or why
   * no one can (E1, E4, E6). `executor` is then `pool.next`, or the old rule's executor (D5) when no one can. Null once
   * assigned.
   */
  pool: KitPool | null;
  /**
   * S5a, share-pool-distribution E5 (D12): the other plan whose share the same executor's Office runs, or holds, while
   * this one has Office work and waits for it. Set when this share is taken (`leased`) by an Office that holds several
   * shares and runs another plan's turn or merge now (D10, D11), or not taken while an Office of the previous version
   * (one share of a repo at a time) holds another plan's share of the repo. A share leased and not behind anything is
   * the Office's to run; one not leased and not behind anything waits for the Office to take it. Every member may see
   * every kit plan (the board lists every project's plans to everyone and `/plans/<id>` opens for every member), so the
   * other plan's title is not kept from any viewer.
   */
  behind: { planId: string; title: string } | null;
  /**
   * S6c: an Office has started the share, it is under way and its executor no longer owns its repo (or left the team);
   * or no one owns the repo. `to` is who takes it once one can (the same pick as a new share, share-pool-distribution
   * D2–D4; kit-flow-followups D11), and is the view's `executor` already; null when no one owns the repo (E7). The PL's
   * answers wait until it has started over.
   */
  handover: { to: KitExecutor | null } | null;
  actions: KitShareActions;
};
/**
 * A share's message as the plan page shows it. `mac`: the PL's word came from the PL's claude on that Mac, its name as
 * it was then (mac-upload-starts-kit-plan H3 (가), E11, E12); null for the web, the kit and the Office.
 */
export type KitShownMessage = KitMessage & { mac: string | null };
/** A Mac of the member: `HubStore.currentMac`. */
type Mac = { id: string; name: string };
/** E10: one of the PL's plans as the PL's claude reads it: its card (as the board shows it) and what waits on the PL. */
export type KitMacPlan = KitPlanCard & { direct: boolean; waiting: KitPlanWait[] };
/**
 * A repo the PL may put in the split, with the executor it would get if its share started now (E1): `pool.next`, or the
 * old rule's executor (D5) when no one can take it now (`pool.wait` says why).
 */
export type KitChoice = { repo: KitRepo; executor: KitExecutor; pool: KitPool };
export type KitPlanView = {
  id: string;
  kind: "kit";
  project: { id: string; name: string };
  pl: { id: string; name: string };
  title: string;
  intent: string;
  /** 직접 수행: every share runs on the PL's Office (E6). */
  direct: boolean;
  /**
   * mac-upload-starts-kit-plan S3, E8: the name of the PL's Mac whose claude started the plan, as it was then; null for
   * a plan started on the web's 새 Story.
   */
  macName: string | null;
  /** The kit every share of this plan runs on: the Hub's current kit when the plan started (E7). */
  kit: { version: string; commit: string };
  state: KitPlanState;
  revision: number;
  /** The PL Office's proposal, in its order, while the plan is `proposed` (kept after for the record). */
  proposal: KitSplitShare[] | null;
  /**
   * tracker-records-kit-plans T6, E3: the split form asks for each repo's 예상 시간 (prefilled with the proposal's
   * estimate) only while the plan's PL has 작업 기록 on on a Hub with a tracker server: the plan would have records.
   */
  asksEstimate: boolean;
  /**
   * tracker-records-kit-plans T8 (S3, E6): the existing issue the PL attached the plan to at 새 Story (the web field or
   * `team plan start --issue`): its records put the Tasks under it and make no Story. Null for none.
   */
  trackerIssue: string | null;
  /** The project's repos now, each with the executor it would get: what the split form offers. */
  choices: KitChoice[];
  shares: KitShareView[];
  failure: { reason: string } | null;
  /** A live lease on the split step: the PL's Office is proposing now. */
  leased: boolean;
  createdAt: number;
  updatedAt: number;
  isPl: boolean;
  actions: KitPlanActions;
  /**
   * tracker-records-kit-plans T4: the plan's tracker records (the Story's and each share's Task's keys, each record's
   * state), or null for a plan without them (its PL had 작업 기록 off at 이대로 시작, or the Hub had no tracker server).
   */
  tracker: KitPlanTracker | null;
};
export type KitPlanCard = {
  id: string;
  kind: "kit";
  title: string;
  project: { id: string; name: string };
  pl: { id: string; name: string };
  /** The PL's Mac whose claude started the plan (S3, E8); null for a web plan. */
  macName: string | null;
  state: KitPlanState;
  /** A live lease on the split step: the PL's Office is proposing now. */
  leased: boolean;
  /**
   * The share running now, if any; `leased`: its executor's Office is on it. `updatedAt`: when its stage last changed
   * (an Office's heartbeat or lease does not change it): since when what it asks of the PL waits (my-turn-on-hub E1).
   */
  current: { repoName: string; stage: KitShareStage; waitingOn: KitWaitingOn | null; leased: boolean; updatedAt: number } | null;
  /**
   * The first accepted share whose merge failed and waits for the PL's 다시 하기 (F7), in a running or done plan;
   * `updatedAt`: since when it waits.
   */
  mergeFailed: { repoName: string; updatedAt: number } | null;
  updatedAt: number;
};
/**
 * kit-plans-done-archive: a finished kit plan as the board's 완료 column, /me and the archive show it. A plan is
 * finished when it is cancelled, or done without an accepted share whose merge failed (that one stays on the board
 * as today, F7, until its merge is done again).
 */
export type FinishedKitPlan = {
  id: string;
  kind: "kit";
  title: string;
  project: { id: string; name: string };
  pl: { id: string; name: string };
  state: "done" | "cancelled";
  /**
   * When it finished. Cancelled: its `cancelled` event. Done: the later of its `done` event (the last share accepted)
   * and its last merge, so a merge that lands after the plan is done starts the DONE_SHOWN_MS window then.
   */
  finishedAt: number;
  /**
   * Its repos in the plan's order, each with its base branch and, once merged, its PR (`prUrl`, else null: a repo not
   * accepted before a cancel, or a merge the Office has still to report).
   */
  repos: { name: string; baseBranch: string; prUrl: string | null }[];
};

type Arg = string | number | null;
type PlanRow = {
  id: string;
  project_id: string;
  pl_member_id: string;
  title: string;
  intent: string;
  direct: number;
  kit_version: string;
  kit_commit: string;
  state: KitPlanState;
  revision: number;
  proposal: string | null;
  failure: string | null;
  lease_id: string | null;
  leased_at: number | null;
  heartbeat_at: number | null;
  holder: string | null;
  /** tracker-records-kit-plans T8 (S3): the existing issue the PL attached the plan to, or null. */
  tracker_issue: string | null;
  created_at: number;
  updated_at: number;
};
type ShareRow = {
  id: string;
  plan_id: string;
  position: number;
  repo_id: string;
  repo_name: string;
  base_branch: string;
  text: string;
  executor_member_id: string;
  stage: KitShareStage;
  turn: number;
  cause: KitTurnCause | null;
  waiting_on: KitWaitingOn | null;
  plan_doc: string | null;
  review_doc: string | null;
  approval: string | null;
  verdict: string | null;
  commit_sha: string | null;
  merge: string | null;
  failure: string | null;
  lease_id: string | null;
  leased_at: number | null;
  heartbeat_at: number | null;
  holder: string | null;
  started_at: number | null;
  /** D5: 1 once the share has its executor; 0 while it waits for one; null on a row a previous Hub wrote (H1). */
  assigned: number | null;
  /**
   * share-pool-distribution D11: what the holding Office says of this share under its lease. 1: its turn or merge runs
   * now; 0: held, not running (an Office that holds several shares, D10); null: no lease, or an Office that never says
   * (one share per link, as before).
   */
  running: number | null;
  /** share-pool-distribution S3b: KitConflict as JSON, once the share's merge conflicted; null before (and on older rows). */
  conflict: string | null;
  /** tracker-records-kit-plans T7: the executor Office's kit turn time, set with the merge; null while not known. */
  work_seconds?: number | null;
  created_at: number;
  updated_at: number;
};
type ShareColumn = Exclude<keyof ShareRow, "id" | "plan_id" | "created_at" | "updated_at">;
/** D8: the member whose Office asks the Hub for this repo's work now (its lease call or heartbeat on that repo's link). */
type Asking = { memberId: string; repoId: string } | null;
/** Why the pick named its owner (`share_assigned`): the fewest, a tie gone round (D4), or only owners who were on (S2). */
type PickReason = "least" | "rotation" | "on_only";
/** `#pick`'s answer: the pool as the page shows it, why, and how many shares of the repo the one named holds now. */
type PoolPick = { pool: KitPool; reason: PickReason | null; held: number };
type PlanColumn = Exclude<keyof PlanRow, "id" | "revision" | "created_at" | "updated_at">;

/**
 * hub-story-runs-on-kit D13: a kit plan is its own records, beside the old engine's `hub_plans` (kept for reading).
 * A plan holds the kit commit it started on; its shares are rows in the order the PL confirmed (`position` from 1),
 * each with its repo and base branch as they were at 이대로 시작 and its executor from when it could start
 * (share-pool-distribution D1; `assigned` 0 until then, with the old rule's executor kept for a rollback, D5). Messages
 * are every word of a share's kit
 * session (the kit's, the Office's own requests, the PL's), in `seq` order. The split step's lease lives on the plan
 * row, a share's on the share row; both are held by one Office instance (`holder`) and end after `leaseMs` without a
 * heartbeat. Events are what the success metrics count (created, with where it started; split confirmed, session
 * started, waiting on the PL, the PL's answers and calls, accepted, merged; share-pool-distribution: share_assigned,
 * share_unassigned_wait, merge_conflict_fix and merge_conflict_gave_up). A share whose merge conflicted keeps the
 * conflict and the kit's fixes of it in `conflict` (S3b).
 *
 * mac-upload-starts-kit-plan: a plan the PL's claude started through the Office's link has a row in `hub_kit_plan_macs`
 * (none for a web plan): the PL's current Mac then, its name as it was, and the hash of the request (project, title,
 * text, 직접 수행) that makes a resend of the same request find the first plan (E5). A PL's word sent from the PL's claude
 * (an answer, 계획 승인 or a final review call, H3 (가)) has a row in `hub_kit_message_macs` beside its message: the
 * PL's current Mac then and its name as it was (E12); a word from the web has none.
 */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS hub_kit_plans(id TEXT PRIMARY KEY,project_id TEXT NOT NULL REFERENCES hub_projects(id),pl_member_id TEXT NOT NULL REFERENCES hub_members(id),title TEXT NOT NULL,intent TEXT NOT NULL,direct INTEGER NOT NULL CHECK(direct IN (0,1)),kit_version TEXT NOT NULL,kit_commit TEXT NOT NULL,state TEXT NOT NULL CHECK(state IN ('splitting','proposed','running','done','failed','cancelled')),revision INTEGER NOT NULL,proposal TEXT,failure TEXT,lease_id TEXT,leased_at INTEGER,heartbeat_at INTEGER,holder TEXT,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS hub_kit_shares(id TEXT PRIMARY KEY,plan_id TEXT NOT NULL REFERENCES hub_kit_plans(id),position INTEGER NOT NULL,repo_id TEXT NOT NULL REFERENCES hub_repos(id),repo_name TEXT NOT NULL,base_branch TEXT NOT NULL,text TEXT NOT NULL,executor_member_id TEXT NOT NULL REFERENCES hub_members(id),stage TEXT NOT NULL CHECK(stage IN ('waiting','starting','talking','plan','building','review','accepted','failed','cancelled')),turn INTEGER NOT NULL,cause TEXT CHECK(cause IN ('start','pl','retry')),waiting_on TEXT CHECK(waiting_on IN ('office','pl')),plan_doc TEXT,review_doc TEXT,approval TEXT,verdict TEXT,commit_sha TEXT,merge TEXT,failure TEXT,lease_id TEXT,leased_at INTEGER,heartbeat_at INTEGER,holder TEXT,started_at INTEGER,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,UNIQUE(plan_id,position),UNIQUE(plan_id,repo_id));
CREATE INDEX IF NOT EXISTS hub_kit_shares_executor ON hub_kit_shares(executor_member_id,repo_id,stage);
CREATE TABLE IF NOT EXISTS hub_kit_messages(share_id TEXT NOT NULL REFERENCES hub_kit_shares(id),seq INTEGER NOT NULL,turn INTEGER NOT NULL,author TEXT NOT NULL CHECK(author IN ('kit','office','pl')),kind TEXT NOT NULL,text TEXT NOT NULL,member_id TEXT REFERENCES hub_members(id),at INTEGER NOT NULL,PRIMARY KEY(share_id,seq));
CREATE TABLE IF NOT EXISTS hub_kit_plan_events(id INTEGER PRIMARY KEY AUTOINCREMENT,plan_id TEXT NOT NULL REFERENCES hub_kit_plans(id),share_id TEXT REFERENCES hub_kit_shares(id),member_id TEXT REFERENCES hub_members(id),kind TEXT NOT NULL,detail TEXT,at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS hub_kit_plan_macs(plan_id TEXT PRIMARY KEY REFERENCES hub_kit_plans(id),mac_id TEXT NOT NULL REFERENCES hub_macs(id),mac_name TEXT NOT NULL,request_hash TEXT NOT NULL,created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS hub_kit_plan_macs_request ON hub_kit_plan_macs(request_hash);
CREATE TABLE IF NOT EXISTS hub_kit_message_macs(share_id TEXT NOT NULL,seq INTEGER NOT NULL,mac_id TEXT NOT NULL REFERENCES hub_macs(id),mac_name TEXT NOT NULL,PRIMARY KEY(share_id,seq),FOREIGN KEY(share_id,seq) REFERENCES hub_kit_messages(share_id,seq));
CREATE INDEX IF NOT EXISTS hub_kit_plan_events_plan ON hub_kit_plan_events(plan_id,kind,at);
`;

const FINISHED: readonly KitPlanState[] = ["done", "cancelled"];
/** Stages of a share whose kit session is under way. */
const ACTIVE: readonly KitShareStage[] = ["starting", "talking", "plan", "building", "review"];
/** Stages in which the PL answers with 보내기. The final review is answered only with its three calls. */
const SEND_STAGES: readonly KitShareStage[] = ["talking", "plan", "building"];
const REPORT_STAGES: readonly string[] = ["talking", "plan", "building", "review", "accepted", "failed"];
/** Stages a running turn's progress moves to `building` (E4). Not `review`: a 수락 turn must end in `review` to be accepted. */
const PROGRESS_FROM: readonly KitShareStage[] = ["starting", "talking", "plan"];
const VERDICTS: readonly string[] = ["accept", "fix", "redirect"];
const SHA = /^[0-9a-f]{40}$/;
const LEASE_CLEARED = { lease_id: null, leased_at: null, heartbeat_at: null, holder: null } as const;
/** A share's lease ends, and with it what its Office said of it (D11). */
const SHARE_LEASE_CLEARED = { ...LEASE_CLEARED, running: null } as const;
/** D10: the most share ids an Office may list as held in one `kit-share-next`. */
const HELD_LIST_MAX = 50;
const MY_PLANS_MAX = 20;
const PLAN_SELECT = `SELECT p.*,j.name project_name,m.name pl_name,k.mac_name FROM hub_kit_plans p
  JOIN hub_projects j ON j.id=p.project_id JOIN hub_members m ON m.id=p.pl_member_id LEFT JOIN hub_kit_plan_macs k ON k.plan_id=p.id`;
type NamedPlanRow = PlanRow & { project_name: string; pl_name: string; mac_name: string | null };
/** A new plan's fields, as the web's 새 Story and the Office's link send them; each is checked, never coerced. */
type PlanInput = { projectId: unknown; title: unknown; intent: unknown; direct: unknown; trackerIssue?: unknown };
/** A new plan's fields once checked; `trackerIssue`: the existing issue to attach to (S3, T8), or null. */
type CheckedPlan = { projectId: string; title: string; intent: string; direct: boolean; trackerIssue: string | null };
/** The accepted shares of plan `plan` (an SQL term) whose merge failed (F7): the PL retries them from the plan page, even after the plan is done. */
const mergeFailedIn = (plan: string) =>
  `SELECT s.repo_name,s.updated_at FROM hub_kit_shares s WHERE s.plan_id=${plan} AND s.stage='accepted' AND json_extract(s.merge,'$.state')='failed'`;
/** The plans the board and /me show: unfinished ones, and done ones with a failed merge to do again (F7). */
const ON_BOARD = `(p.state NOT IN ('done','cancelled') OR (p.state='done' AND EXISTS(${mergeFailedIn("p.id")})))`;
/**
 * When a finished plan `p` finished (`FinishedKitPlan.finishedAt`), from what is stored: the plan's own `done` or
 * `cancelled` event (share_id null; `p.updated_at` if it had none), or its last merge's time when that is later. No
 * share merges after a cancel (`#hasWork`), so a cancelled plan's time is its cancel.
 */
const FINISHED_AT = `MAX(
  COALESCE((SELECT MAX(e.at) FROM hub_kit_plan_events e WHERE e.plan_id=p.id AND e.kind=p.state AND e.share_id IS NULL),p.updated_at),
  COALESCE((SELECT MAX(json_extract(s.merge,'$.at')) FROM hub_kit_shares s WHERE s.plan_id=p.id AND json_extract(s.merge,'$.state')='merged'),0))`;
/** Every finished plan (not ON_BOARD) as `p`, with its project's and PL's names and `finished_at` (FINISHED_AT). */
const FINISHED_PLANS = `(SELECT p.*,j.name project_name,m.name pl_name,${FINISHED_AT} finished_at FROM hub_kit_plans p
  JOIN hub_projects j ON j.id=p.project_id JOIN hub_members m ON m.id=p.pl_member_id WHERE NOT ${ON_BOARD}) p`;
/** Of FINISHED_PLANS, the archive's (`archivedPlans`): cancelled, or finished at or before the cutoff `?` (now - DONE_SHOWN_MS). */
const IN_ARCHIVE = "(p.state='cancelled' OR p.finished_at<=?)";

const MESSAGES = {
  createForbidden: "프로젝트의 모든 레포 담당자만 새 Story를 만들 수 있습니다.",
  notPl: "이 Story를 쓰는 PL만 할 수 있습니다.",
  notPlOrAdmin: "이 Story를 쓰는 PL이나 허브 관리자만 취소할 수 있습니다.",
  notOwner: "PL이 담당자가 아닌 레포는 넣을 수 없습니다. 관리자에게 담당자 등록을 요청하세요.",
  noKit: "아직 kit를 받지 못했습니다. 허브가 kit 저장소를 확인하면 새 Story를 시작할 수 있습니다.",
  stale: "그사이 기획이 바뀌었습니다. 화면을 새로 고쳐 확인하세요.",
  state: "지금 할 수 있는 일이 아닙니다. 화면을 새로 고쳐 확인하세요.",
  intentBytes: "하고 싶은 일은 64KB(한글 약 2만 자)까지 적을 수 있습니다.",
  holder: "holder는 Office 인스턴스 id(소문자 16진수 32자)여야 합니다.",
  plText: `답은 1~${L.plTextMax}자로 적어 주세요.`,
  note: `고칠 점이나 다른 방향을 1~${L.plTextMax}자로 적어 주세요.`,
} as const;

function fail(code: string, status: number, message: string): never {
  throw new HubError(code, status, message);
}
const invalid = (message: string): never => fail("INVALID", 400, message);
const stale = (): never => fail("STALE", 409, MESSAGES.stale);
const wrongState = (): never => fail("STATE", 409, MESSAGES.state);
const notYours = (): never => fail("NOT_YOURS", 409, "이제 이 Office의 kit 일이 아닙니다.");
/** On the Office's lease routes: the plan, the share or its lease is no longer there. */
const gone = (): never => fail("KIT_GONE", 404, "이 kit 일은 이제 없습니다.");

/**
 * A heartbeat's STATE: the plan or share has no Office work now. `state` is the share's stage (or the plan's state on
 * the split step), so the Office can tell a cancel (drop the session) from a failure (keep the work copy for a retry).
 */
export class KitStateError extends HubError {
  state: string;
  constructor(state: string) {
    super("STATE", 409, "이 kit 일은 지금 Office가 할 일이 없습니다.");
    this.state = state;
  }
}

const lf = (value: string) => value.replace(/\r\n?/g, "\n");
const bytes = (value: string) => Buffer.byteLength(value, "utf8");
const parsed = <T>(json: string | null): T | null => (json === null ? null : (JSON.parse(json) as T));
/** A stored 계획 승인 or review call with the Mac it came from, or null for the web (E12). */
const fromWhere = <T extends { mac?: string }>(call: T | null): (Omit<T, "mac"> & { mac: string | null }) | null =>
  call === null ? null : { ...call, mac: call.mac ?? null };
const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
function holderOf(value: unknown): string {
  return typeof value === "string" && KIT_HOLDER.test(value) ? value : invalid(MESSAGES.holder);
}
/** D10: the share ids an Office lists as held on a link, as a set; anything else is refused, never coerced. */
function heldOf(value: unknown): Set<string> {
  if (!Array.isArray(value) || value.length > HELD_LIST_MAX || !value.every((v) => typeof v === "string" && v.length > 0 && v.length <= 100))
    invalid(`held는 이 Office가 맡은 레포 몫 id ${HELD_LIST_MAX}개 이하의 배열이어야 합니다.`);
  return new Set(value as string[]);
}
/** The PL's words: CRLF to LF, trimmed, 1..max characters. */
function plText(value: unknown, max: number, message: string): string {
  const clean = typeof value === "string" ? lf(value).trim() : "";
  if (clean.length < 1 || clean.length > max || clean.includes("\u0000")) invalid(message);
  return clean;
}
/** Nonblank text of at most `max` UTF-8 bytes, kept exactly: the page shows the kit's words verbatim. */
function exactText(value: unknown, max: number, what: string): string {
  if (typeof value !== "string" || value.trim().length < 1 || bytes(value) > max || value.includes("\u0000"))
    invalid(`${what}은(는) 비어 있지 않고 ${max}바이트 이하여야 합니다.`);
  return value as string;
}
/** The kit's earlier messages of a turn (`KitShareReport.before`): in order, each exact, within their limits; only
 * with the turn's last message. */
function beforeOf(value: unknown, withMessage: boolean): string[] {
  if (!withMessage) return invalid("before는 kit의 말(message)과 함께만 보낼 수 있습니다.");
  if (!Array.isArray(value) || value.length > L.kitBeforeMax) return invalid(`before는 ${L.kitBeforeMax}개 이하의 배열이어야 합니다.`);
  const texts = value.map((v) => exactText(v, L.kitMessageBytes, "kit의 앞선 말"));
  if (texts.reduce((n, t) => n + bytes(t), 0) > L.kitBeforeBytes) invalid(`before는 모두 합쳐 ${L.kitBeforeBytes}바이트 이하여야 합니다.`);
  return texts;
}
/** A kit file: a repo-relative path without `..`, and its exact text. */
function docOf(value: unknown, what: string): KitDoc {
  if (!isObject(value)) return invalid(`${what}는 {path, text} 객체여야 합니다.`);
  const path = value.path;
  if (typeof path !== "string" || path.length < 1 || path.length > L.docPathMax || path.startsWith("/") || path.split("/").includes("..") || /[\u0000-\u001f]/.test(path))
    invalid(`${what}의 path는 레포 안 상대 경로(${L.docPathMax}자 이하)여야 합니다.`);
  return { path: path as string, text: exactText(value.text, L.docBytes, `${what} 글`) };
}
/** S3b: the files of a conflict report, repo-relative paths as git names them; refused, never coerced, when not that. */
function conflictFiles(value: unknown): string[] {
  const ok = (p: unknown) =>
    typeof p === "string" && p.length > 0 && p.length <= L.conflictPathMax && !p.startsWith("/") && !p.split("/").includes("..") && !/[\u0000-\u001f]/.test(p);
  if (!Array.isArray(value) || value.length < 1 || value.length > L.conflictFilesMax || !value.every(ok))
    invalid(`files는 충돌한 파일 경로 1~${L.conflictFilesMax}개의 배열이어야 합니다.`);
  return [...new Set(value as string[])];
}
/** S3b: the base commits of a conflict report (absent: none), each a full commit id. */
function conflictCommits(value: unknown): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > L.conflictCommitsMax || !value.every((c) => typeof c === "string" && SHA.test(c)))
    invalid(`commits는 40자리 커밋 ${L.conflictCommitsMax}개 이하의 배열이어야 합니다.`);
  return value as string[];
}
const conflictView = (c: KitConflict | null): KitShareView["conflict"] =>
  c ? { round: c.round, fixing: c.open, with: c.with, files: c.files } : null;
/** One line about what the repo does: whitespace runs read as one space, 1..shareTextMax characters. */
function shareText(value: unknown): string {
  const clean = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  if (clean.length < 1 || clean.length > L.shareTextMax) invalid(`레포마다 할 몫을 1~${L.shareTextMax}자 한 줄로 적어 주세요.`);
  return clean;
}

/** Every permission and state rule of a kit plan lives here; the old engine's plans stay in `PlanBoard`. */
export class KitPlanBoard {
  #db: DatabaseSync;
  #board: StoryBoard;
  #kit: KitSource;
  #now: () => number;
  /** tracker-records-kit-plans T4: the plans' tracker records, on the same db. */
  readonly tracker: KitTrackerRecords;
  constructor(db: DatabaseSync, board: StoryBoard, kit: KitSource, now: () => number = Date.now) {
    this.#db = db;
    this.#board = board;
    this.#kit = kit;
    this.#now = now;
    db.exec(SCHEMA);
    const shareColumns = new Set(db.prepare("PRAGMA table_info(hub_kit_shares)").all().map((c) => (c as { name: string }).name));
    if (!shareColumns.has("assigned")) db.exec("ALTER TABLE hub_kit_shares ADD COLUMN assigned INTEGER");
    if (!shareColumns.has("running")) db.exec("ALTER TABLE hub_kit_shares ADD COLUMN running INTEGER");
    if (!shareColumns.has("conflict")) db.exec("ALTER TABLE hub_kit_shares ADD COLUMN conflict TEXT");
    // tracker-records-kit-plans: what the records carry, null until the tasks that fill them (T6 the estimate, T7 the
    // work time, T8 the existing issue).
    if (!shareColumns.has("estimate_minutes")) db.exec("ALTER TABLE hub_kit_shares ADD COLUMN estimate_minutes INTEGER");
    if (!shareColumns.has("work_seconds")) db.exec("ALTER TABLE hub_kit_shares ADD COLUMN work_seconds INTEGER");
    const planColumns = new Set(db.prepare("PRAGMA table_info(hub_kit_plans)").all().map((c) => (c as { name: string }).name));
    if (!planColumns.has("tracker_issue")) db.exec("ALTER TABLE hub_kit_plans ADD COLUMN tracker_issue TEXT");
    this.tracker = new KitTrackerRecords(db, board.tracker, now);
    // D4's tie-break reads the latest `share_assigned` of a member.
    db.exec("CREATE INDEX IF NOT EXISTS hub_kit_plan_events_member ON hub_kit_plan_events(kind,member_id)");
    transaction(db, () => {
      // H1, D5: a share an Office has taken stays with its executor (also one a rolled-back Hub gave out, H2); a share a
      // previous Hub fixed at 이대로 시작 that no Office has taken is picked again by the new rule, now or when its turn comes.
      this.#run("UPDATE hub_kit_shares SET assigned=1 WHERE started_at IS NOT NULL AND (assigned IS NULL OR assigned=0)");
      this.#run("UPDATE hub_kit_shares SET assigned=0 WHERE assigned IS NULL");
      // D11: what an Office said of a share lasts only with its lease (a Hub rolled back to the previous version ends
      // leases without clearing it).
      this.#run("UPDATE hub_kit_shares SET running=NULL WHERE lease_id IS NULL AND running IS NOT NULL");
      this.#settle(null);
    });
  }
  /**
   * share-pool-distribution E6, D8: a Mac reported (`HubStore.macHeartbeat`): a share waiting for an owner may go to its
   * member now, and a share whose turn has come may have an owner with room again.
   */
  assignWaiting(): void {
    transaction(this.#db, () => this.#settle(null));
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
  #event(planId: string, shareId: string | null, memberId: string | null, kind: string, detail: string | null = null) {
    this.#run(
      "INSERT INTO hub_kit_plan_events(plan_id,share_id,member_id,kind,detail,at) VALUES (?,?,?,?,?,?)",
      planId, shareId, memberId, kind, detail, this.#now(),
    );
  }
  #plan(id: unknown): PlanRow | undefined {
    return typeof id === "string" ? this.#get<PlanRow>("SELECT * FROM hub_kit_plans WHERE id=?", id) : undefined;
  }
  #share(id: unknown): ShareRow | undefined {
    return typeof id === "string" ? this.#get<ShareRow>("SELECT * FROM hub_kit_shares WHERE id=?", id) : undefined;
  }
  #shares(planId: string): ShareRow[] {
    return this.#all<ShareRow>("SELECT * FROM hub_kit_shares WHERE plan_id=? ORDER BY position", planId);
  }
  #live(row: { lease_id: string | null; heartbeat_at: number | null }): boolean {
    return row.lease_id !== null && row.heartbeat_at !== null && this.#now() - row.heartbeat_at < L.leaseMs;
  }
  /** A plan change: one revision up, one event. */
  #advancePlan(row: PlanRow, memberId: string | null, kind: string, set: Partial<Record<PlanColumn, Arg>>, detail: string | null = null): number {
    const columns = Object.keys(set) as PlanColumn[];
    const revision = row.revision + 1;
    this.#run(
      `UPDATE hub_kit_plans SET ${columns.map((c) => `${c}=?,`).join("")}revision=?,updated_at=? WHERE id=?`,
      ...columns.map((c) => set[c] as Arg), revision, this.#now(), row.id,
    );
    this.#event(row.id, null, memberId, kind, detail);
    return revision;
  }
  /** A share change; the plan's `updated_at` follows so lists order by the latest word. */
  #setShare(row: ShareRow, set: Partial<Record<ShareColumn, Arg>>) {
    const columns = Object.keys(set) as ShareColumn[];
    const now = this.#now();
    this.#run(
      `UPDATE hub_kit_shares SET ${columns.map((c) => `${c}=?,`).join("")}updated_at=? WHERE id=?`,
      ...columns.map((c) => set[c] as Arg), now, row.id,
    );
    this.#run("UPDATE hub_kit_plans SET updated_at=? WHERE id=?", now, row.plan_id);
  }
  /** Adds a message to the share's conversation; answers its `seq`. */
  #message(share: ShareRow, turn: number, author: KitMessage["author"], kind: KitMessageKind, text: string, memberId: string | null): number {
    const next = this.#get<{ n: number }>("SELECT COALESCE(MAX(seq),0)+1 n FROM hub_kit_messages WHERE share_id=?", share.id)!.n;
    this.#run(
      "INSERT INTO hub_kit_messages(share_id,seq,turn,author,kind,text,member_id,at) VALUES (?,?,?,?,?,?,?,?)",
      share.id, next, turn, author, kind, text, memberId, this.#now(),
    );
    return next;
  }
  #messages(shareId: string): KitMessage[] {
    return this.#all<KitMessage>("SELECT seq,turn,author,kind,text,at FROM hub_kit_messages WHERE share_id=? ORDER BY seq", shareId);
  }
  /** The conversation as the plan page shows it: each PL word sent from a Mac names that Mac (E12). */
  #shownMessages(shareId: string): KitShownMessage[] {
    return this.#all<KitShownMessage>(
      `SELECT m.seq,m.turn,m.author,m.kind,m.text,m.at,k.mac_name mac FROM hub_kit_messages m
       LEFT JOIN hub_kit_message_macs k ON k.share_id=m.share_id AND k.seq=m.seq WHERE m.share_id=? ORDER BY m.seq`,
      shareId,
    );
  }
  #projectRepos(projectId: string): KitRepo[] {
    return this.#all<KitRepo>(
      `SELECT r.id,r.name,pr.base_branch baseBranch FROM hub_project_repos pr JOIN hub_repos r ON r.id=pr.repo_id
       WHERE pr.project_id=? ORDER BY r.name,r.id`,
      projectId,
    );
  }
  #member(id: string): { id: string; name: string } {
    return this.#get<{ id: string; name: string }>("SELECT id,name FROM hub_members WHERE id=?", id)!;
  }
  #ownsRepo(memberId: string, repoId: string): boolean {
    return !!this.#get("SELECT 1 FROM hub_repo_owners WHERE repo_id=? AND member_id=?", repoId, memberId);
  }
  /**
   * D14, the old rule: the repo's owner other than the PL, the first by name when there are several, and the PL when
   * no one else owns it; 직접 수행: the PL. share-pool-distribution D5 (H2): a share not assigned yet keeps this one in
   * `executor_member_id`, so a Hub rolled back to the previous version runs it the old way; the plan page shows it when
   * no one can take the share now.
   */
  #nameFirst(plan: Pick<PlanRow, "pl_member_id" | "direct">, repoId: string): KitExecutor {
    const pl = this.#member(plan.pl_member_id);
    if (plan.direct === 1) return { ...pl, pl: true };
    const owner = this.#get<{ id: string; name: string }>(
      `SELECT m.id,m.name FROM hub_repo_owners o JOIN hub_members m ON m.id=o.member_id
       WHERE o.repo_id=? AND m.id<>? AND m.revoked_at IS NULL ORDER BY m.name,m.id LIMIT 1`,
      repoId, plan.pl_member_id,
    );
    return owner ? { ...owner, pl: false } : { ...pl, pl: true };
  }
  /** Whether `memberId` may run a share of `repoId` now: a member still on the team who owns the repo. */
  #runs(memberId: string, repoId: string): boolean {
    return !!this.#get(
      "SELECT 1 FROM hub_repo_owners o JOIN hub_members m ON m.id=o.member_id WHERE o.repo_id=? AND o.member_id=? AND m.revoked_at IS NULL",
      repoId, memberId,
    );
  }
  /**
   * D3: the owners a share of the repo may go to, by name. 직접 수행: the PL alone, while the PL owns the repo (E9: never
   * anyone else, D9). Otherwise the repo's owners on the team other than the PL, and the PL when no one else owns it.
   */
  #owners(plan: Pick<PlanRow, "pl_member_id" | "direct">, repoId: string): { id: string; name: string }[] {
    const owners = this.#all<{ id: string; name: string }>(
      `SELECT m.id,m.name FROM hub_repo_owners o JOIN hub_members m ON m.id=o.member_id
       WHERE o.repo_id=? AND m.revoked_at IS NULL ORDER BY m.name,m.id`,
      repoId,
    );
    const pl = owners.filter((o) => o.id === plan.pl_member_id);
    if (plan.direct === 1) return pl;
    const others = owners.filter((o) => o.id !== plan.pl_member_id);
    return others.length > 0 ? others : pl;
  }
  /** S2, D3: the member's newest Mac (the one its header shows) reported within MAC_OFFLINE_MS. */
  #macOn(memberId: string): boolean {
    const mac = this.#get<{ last_seen: number | null }>(
      "SELECT last_seen FROM hub_macs WHERE member_id=? AND revoked_at IS NULL ORDER BY created_at DESC,rowid DESC LIMIT 1",
      memberId,
    );
    return !!mac && mac.last_seen !== null && this.#now() - mac.last_seen <= MAC_OFFLINE_MS;
  }
  /** D3: the member's Office has the repo connected: a link that `HubStore.link` would accept now. */
  #connected(memberId: string, repoId: string): boolean {
    return !!this.#get(
      `SELECT 1 FROM hub_links l JOIN hub_members m ON m.id=l.member_id
       JOIN hub_repo_owners o ON o.repo_id=l.repo_id AND o.member_id=l.member_id
       LEFT JOIN hub_macs k ON k.id=l.mac_id
       WHERE l.member_id=? AND l.repo_id=? AND l.revoked_at IS NULL AND m.revoked_at IS NULL
         AND (l.mac_id IS NULL OR (k.id IS NOT NULL AND k.revoked_at IS NULL))`,
      memberId, repoId,
    );
  }
  /**
   * D2, D6: the member's unfinished shares of the repo, across every plan: assigned, with a session under way or a turn
   * failed until the PL's 다시 하기 in a running plan, or accepted with its merge not done (none yet, or failed until
   * 다시 하기) in a running or done plan.
   */
  #held(memberId: string, repoId: string): number {
    return this.#get<{ n: number }>(
      `SELECT COUNT(*) n FROM hub_kit_shares s JOIN hub_kit_plans p ON p.id=s.plan_id
       WHERE s.executor_member_id=? AND s.repo_id=? AND s.assigned=1 AND (
         (p.state='running' AND s.stage IN ('starting','talking','plan','building','review','failed'))
         OR (p.state IN ('running','done') AND s.stage='accepted' AND (s.merge IS NULL OR json_extract(s.merge,'$.state')='failed')))`,
      memberId, repoId,
    )!.n;
  }
  /** D4: when the member was last given a share of the repo (its `share_assigned` event's id), 0 if never. */
  #lastAssigned(memberId: string, repoId: string): number {
    return this.#get<{ n: number }>(
      `SELECT COALESCE(MAX(e.id),0) n FROM hub_kit_plan_events e JOIN hub_kit_shares s ON s.id=e.share_id
       WHERE e.kind='share_assigned' AND e.member_id=? AND s.repo_id=?`,
      memberId, repoId,
    )!.n;
  }
  /**
   * share-pool-distribution D2–D4, D8: who a share of the repo goes to now. Of the owners it may go to (D3), those whose
   * Mac is on with the repo connected, holding fewer than L.ownerSharesMax unfinished shares of it; the fewest first, then
   * the one given a share of this repo longest ago (never counts as longest), then by name. `asking`: that member's
   * Office is asking the Hub for that repo's work now, so it counts as on (D8). With no one: why (D7).
   */
  #pick(plan: Pick<PlanRow, "pl_member_id" | "direct">, repoId: string, asking: Asking): PoolPick {
    const owners = this.#owners(plan, repoId);
    if (owners.length === 0) return { pool: { next: null, wait: "no_owner" }, reason: null, held: 0 };
    const looked = owners.map((o) => {
      const here = asking !== null && asking.memberId === o.id && asking.repoId === repoId;
      const on = here || (this.#macOn(o.id) && this.#connected(o.id, repoId));
      return { ...o, on, held: on ? this.#held(o.id, repoId) : 0 };
    });
    const free = looked
      .filter((o) => o.on && o.held < L.ownerSharesMax)
      .map((o) => ({ ...o, last: this.#lastAssigned(o.id, repoId) }))
      .sort((a, b) => a.held - b.held || a.last - b.last || (a.name < b.name ? -1 : a.name > b.name ? 1 : a.id < b.id ? -1 : 1));
    const first = free[0];
    if (!first) return { pool: { next: null, wait: looked.some((o) => o.on) ? "full" : "off" }, reason: null, held: 0 };
    const reason: PickReason = looked.some((o) => !o.on) ? "on_only" : free[1]?.held === first.held ? "rotation" : "least";
    return { pool: { next: { id: first.id, name: first.name, pl: first.id === plan.pl_member_id }, wait: null }, reason, held: first.held };
  }
  /**
   * S6c: an assigned share whose executor no longer runs its repo, while the share still has a session ahead (under way,
   * or failed until the PL's 다시 하기) in a running plan; null when it keeps its executor. `to` is who would take it now by
   * the same pick as a new share (D2–D4), else the first of its owners by name until one can; null when no one on the
   * team may run it (E7). An accepted share keeps its executor for its merge; a share not assigned yet is picked instead.
   */
  #handover(s: ShareRow, plan: Pick<PlanRow, "pl_member_id" | "direct" | "state">): { to: KitExecutor | null } | null {
    if (s.assigned !== 1 || plan.state !== "running" || !(s.stage === "failed" || ACTIVE.includes(s.stage))) return null;
    if (this.#runs(s.executor_member_id, s.repo_id)) return null;
    const { pool } = this.#pick(plan, s.repo_id, null);
    if (pool.next) return { to: pool.next };
    const [first] = this.#owners(plan, s.repo_id);
    return { to: first ? { ...first, pl: first.id === plan.pl_member_id } : null };
  }
  /**
   * S6c, E6: the share goes to `to`, the repo's owner now. A share whose session had started (an Office leased it)
   * starts over: a fresh kit session from the base branch (turn up, `starting`, the old lease ended, its plan, final
   * review, 계획 승인 and review call cleared, since they were the old session's), with the Hub's line in its
   * conversation; the words already said stay there. A share not started yet only changes its executor.
   */
  #restart(s: ShareRow, to: { id: string; name: string }) {
    const from = s.executor_member_id;
    if (s.started_at === null) {
      this.#setShare(s, { executor_member_id: to.id });
      this.#event(s.plan_id, s.id, to.id, "executor_changed", JSON.stringify({ repo: s.repo_name, from, to: to.id }));
      return;
    }
    const turn = s.turn + 1;
    this.#message(s, turn, "office", "handover", kitHandoverText(to.name), null);
    this.#setShare(s, {
      executor_member_id: to.id, stage: "starting", turn, cause: "start", waiting_on: "office",
      plan_doc: null, review_doc: null, approval: null, verdict: null, failure: null, commit_sha: null, started_at: null, conflict: null,
      ...SHARE_LEASE_CLEARED,
    });
    // Success after launch: a share started over on a new owner (its repo, the previous and the new executor).
    this.#event(s.plan_id, s.id, to.id, "restarted", JSON.stringify({ repo: s.repo_name, from, to: to.id }));
  }
  /** Success after launch: `share_assigned` (the repo, the executor, how many it held then, why it was the one). */
  #assigned(s: ShareRow, pick: PoolPick, cause: "start" | "handover") {
    const to = pick.pool.next!;
    this.#event(s.plan_id, s.id, to.id, "share_assigned", JSON.stringify({ repo: s.repo_name, executor: to.id, held: pick.held, reason: pick.reason, cause }));
  }
  /** Success after launch: `share_unassigned_wait` when a share starts waiting for an owner, or waits for another reason. */
  #waits(s: ShareRow, wait: KitPoolWait) {
    const last = this.#get<{ detail: string }>(
      "SELECT detail FROM hub_kit_plan_events WHERE share_id=? AND kind='share_unassigned_wait' ORDER BY id DESC LIMIT 1",
      s.id,
    );
    if (last && parsed<{ reason: string }>(last.detail)?.reason === wait) return;
    this.#event(s.plan_id, s.id, null, "share_unassigned_wait", JSON.stringify({ repo: s.repo_name, reason: wait }));
  }
  /**
   * share-pool-distribution D1, D8: gives every share that waits for an owner to the one the pick names now. First the
   * shares under way whose executor left their repo (S6c: they start over on the new owner), then the shares whose turn
   * has come and that no one has yet, the oldest plan first. Run where who may take a share can change: an Office asking
   * for its repo's work (`asking`) or keeping a lease, a Mac's heartbeat, a share accepted, merged or cancelled, a split
   * started, and the Hub's start (H1).
   */
  #settle(asking: Asking) {
    const moving = this.#all<ShareRow & { plan_state: KitPlanState; pl_member_id: string; direct: number }>(
      `SELECT s.*,p.state plan_state,p.pl_member_id,p.direct FROM hub_kit_shares s JOIN hub_kit_plans p ON p.id=s.plan_id
       WHERE p.state='running' AND s.assigned=1 AND s.stage IN ('starting','talking','plan','building','review')
         AND NOT EXISTS(SELECT 1 FROM hub_repo_owners o JOIN hub_members m ON m.id=o.member_id
                        WHERE o.repo_id=s.repo_id AND o.member_id=s.executor_member_id AND m.revoked_at IS NULL)
       ORDER BY p.created_at,p.id,s.position`,
    );
    for (const s of moving) {
      const pick = this.#pick(s, s.repo_id, asking);
      if (!pick.pool.next) continue;
      this.#restart(s, pick.pool.next);
      this.#assigned(s, pick, "handover");
    }
    const ready = this.#all<ShareRow & { pl_member_id: string; direct: number }>(
      `SELECT s.*,p.pl_member_id,p.direct FROM hub_kit_shares s JOIN hub_kit_plans p ON p.id=s.plan_id
       WHERE p.state='running' AND s.assigned=0 AND s.stage='starting' ORDER BY p.created_at,p.id,s.position`,
    );
    for (const s of ready) {
      const pick = this.#pick(s, s.repo_id, asking);
      const to = pick.pool.next;
      if (!to) {
        this.#waits(s, pick.pool.wait!);
        continue;
      }
      this.#setShare(s, { executor_member_id: to.id, assigned: 1 });
      this.#assigned(s, pick, "start");
    }
  }
  /** How many times the share started over on a new executor (`KitShareRecord.restarts`). */
  #restarts(shareId: string): number {
    return this.#get<{ n: number }>("SELECT COUNT(*) n FROM hub_kit_plan_events WHERE share_id=? AND kind='restarted'", shareId)!.n;
  }

  // ---- The web: the PL (and, to cancel, a hub admin).

  #assertRevision(row: PlanRow, revision: unknown) {
    if (typeof revision !== "number" || !Number.isSafeInteger(revision)) invalid("화면을 새로 고친 뒤 다시 누르세요.");
    if (revision !== row.revision) stale();
  }
  #plOf(member: Member, planId: string): PlanRow {
    const row = this.#plan(planId) ?? fail("NOT_FOUND", 404, "기획을 찾을 수 없습니다.");
    if (row.pl_member_id !== member.id) fail("FORBIDDEN", 403, MESSAGES.notPl);
    return row;
  }

  /**
   * The PL's new Story (E1, E2). Only a member who owns every repo of the project may start one, as before. The plan
   * keeps the kit the Hub runs now for all its shares (D15); with no accepted kit yet it cannot start. `direct` is
   * 직접 수행 (E6). The PL's Office then proposes the split. `trackerIssue`: tracker-records-kit-plans S3 (T8).
   */
  createPlan(member: Member, input: { projectId: string; title: string; intent: string; direct: boolean; trackerIssue?: string }): { planId: string } {
    return transaction(this.#db, () => ({ planId: this.#insertPlan(member, this.#planInput(member, input), { source: "web" }) }));
  }

  /**
   * mac-upload-starts-kit-plan H1 (가), E1–E5: a new Story the PL's claude starts through the Office's link, by the web's
   * rules (every repo of the project the PL's, a kit to start on) and the upload's Mac rule first: the link was minted
   * by the member's current Mac (`mac`, from HubStore.currentMac); a connection-string link has none. The plan keeps
   * that Mac's name (S3, E8) and starts its first share as soon as the split arrives (S1, E7). One plan per request:
   * the same project, title, text and 직접 수행 sent again by the same PL answers the first plan (`already`), unless it
   * was cancelled (E5).
   */
  startFromMac(l: Link, mac: Mac | null, input: PlanInput): { planId: string; title: string; already: boolean } {
    return transaction(this.#db, () => {
      const current = this.#currentMac(l, mac);
      const p = this.#planInput(l.member, input);
      // An existing issue (T8) is part of the request; a request without one keys as before.
      const requestHash = sha256(JSON.stringify([p.projectId, p.title, p.intent, p.direct, ...(p.trackerIssue ? [p.trackerIssue] : [])]));
      const prior = this.#get<{ id: string; title: string }>(
        `SELECT p.id,p.title FROM hub_kit_plans p JOIN hub_kit_plan_macs k ON k.plan_id=p.id
         WHERE p.pl_member_id=? AND k.request_hash=? AND p.state<>'cancelled' ORDER BY p.created_at DESC,p.id LIMIT 1`,
        l.member.id, requestHash,
      );
      if (prior) return { planId: prior.id, title: prior.title, already: true };
      const id = this.#insertPlan(l.member, p, { source: "mac", mac: current.name });
      this.#run(
        "INSERT INTO hub_kit_plan_macs(plan_id,mac_id,mac_name,request_hash,created_at) VALUES (?,?,?,?,?)",
        id, current.id, current.name, requestHash, this.#now(),
      );
      return { planId: id, title: p.title, already: false };
    });
  }
  /**
   * A new plan's fields as 새 Story checks them: the project, the member owning every repo of it (as before), the title,
   * the text and 직접 수행 (E6), and the existing tracker issue (tracker-records-kit-plans S3, T8): a key of letters,
   * digits, `-` and `_`, taken only when the plan would have records (the PL's 작업 기록 on, a tracker server on the Hub).
   */
  #planInput(member: Member, input: PlanInput): CheckedPlan {
    const project =
      typeof input?.projectId === "string" ? this.#get<{ id: string }>("SELECT id FROM hub_projects WHERE id=?", input.projectId) : undefined;
    if (!project) fail("NOT_FOUND", 404, "프로젝트를 찾을 수 없습니다.");
    if (!this.#board.ownsProject(member.id, project.id)) fail("FORBIDDEN", 403, MESSAGES.createForbidden);
    // A pasted tab or line break is a space: the split's packet takes no control characters in a title.
    const title = typeof input.title === "string" ? input.title.replace(/[\x00-\x1f\x7f]/g, " ").trim() : "";
    if (title.length < 1 || title.length > L.titleMax) invalid(`제목은 1~${L.titleMax}자로 적어 주세요.`);
    const intent = typeof input.intent === "string" ? lf(input.intent).trim() : "";
    if (intent.length < 1) invalid("하고 싶은 일을 적어 주세요.");
    if (intent.includes("\u0000")) invalid("하고 싶은 일에 쓸 수 없는 글자가 들어 있습니다.");
    if (bytes(intent) > L.intentBytes) invalid(MESSAGES.intentBytes);
    if (typeof input.direct !== "boolean") invalid("직접 수행을 켜거나 끄세요.");
    const trackerIssue = existingIssueOf(input.trackerIssue);
    if (trackerIssue === undefined) invalid(EXISTING_ISSUE_INVALID);
    if (trackerIssue && !this.tracker.wouldRecord(member.id)) invalid(EXISTING_ISSUE_OFF);
    return { projectId: project.id, title, intent, direct: input.direct as boolean, trackerIssue: trackerIssue ?? null };
  }
  /**
   * The plan on the kit the Hub runs now (D15), waiting for the PL's Office to propose the split; with no accepted kit
   * yet it cannot start. Its `created` event says where it started (`source` web or mac, and the Mac's name).
   */
  #insertPlan(member: Member, p: CheckedPlan, source: { source: "web" } | { source: "mac"; mac: string }): string {
    const kit = this.#kit.current();
    if (!kit) fail("NO_KIT", 409, MESSAGES.noKit);
    const id = randomUUID();
    const now = this.#now();
    this.#run(
      `INSERT INTO hub_kit_plans(id,project_id,pl_member_id,title,intent,direct,kit_version,kit_commit,state,revision,tracker_issue,created_at,updated_at)
       VALUES (?,?,?,?,?,?,?,?,'splitting',1,?,?,?)`,
      id, p.projectId, member.id, p.title, p.intent, p.direct ? 1 : 0, kit.version, kit.commit, p.trackerIssue, now, now,
    );
    this.#event(id, null, member.id, "created", JSON.stringify({
      direct: p.direct, kitVersion: kit.version, kitCommit: kit.commit, ...source, ...(p.trackerIssue ? { trackerIssue: p.trackerIssue } : {}),
    }));
    return id;
  }
  /** Whether the PL's claude started the plan from a Mac (mac-upload-starts-kit-plan). */
  #fromMac(planId: string): boolean {
    return !!this.#get("SELECT 1 FROM hub_kit_plan_macs WHERE plan_id=?", planId);
  }

  /**
   * 이대로 시작 (E2): the PL's split, in order: the proposal as it came or with repos removed, added and moved. Each
   * repo must be the project's and the PL's; its base branch is fixed here. The first share starts, and goes to an
   * owner now if one can take it (share-pool-distribution D1).
   */
  confirmSplit(member: Member, planId: string, revision: number, shares: KitConfirmShare[]): { ok: true } {
    return transaction(this.#db, () => {
      const row = this.#plOf(member, planId);
      this.#assertRevision(row, revision);
      if (row.state !== "proposed") wrongState();
      // T6: the proposal's estimates (none in a proposal stored before T6), for the repos the form did not ask about.
      const proposed = new Map((parsed<KitSplitShare[]>(row.proposal) ?? []).map((p) => [p.repoId, isKitEstimate(p.estimateMinutes) ? p.estimateMinutes : null]));
      const split = this.#splitOf(row.project_id, shares, (s, repo) => {
        if (typeof s.estimate !== "string") return proposed.get(repo.id) ?? null;
        const minutes = kitEstimateMinutes(s.estimate);
        return minutes === undefined ? invalid(kitEstimateRefused(repo.name)) : minutes;
      });
      for (const s of split) if (!this.#ownsRepo(member.id, s.repo.id)) fail("FORBIDDEN", 403, `레포 ${s.repo.name}: ${MESSAGES.notOwner}`);
      this.#startShares(row, split, member.id, "split_confirmed");
      return { ok: true as const };
    });
  }
  /**
   * A split becomes the plan's shares in its order, each with its repo's base branch; the first starts and the plan
   * runs. A share gets its executor when it can start (D1): the first now, the others when the share before is accepted;
   * until then it keeps the old rule's executor, unassigned (D5). `kind` is the event: `split_confirmed` for the PL's
   * 이대로 시작, `split_started` (no member) where the Hub started a Mac plan's proposal itself (S1, E7). Answers the
   * plan's new revision.
   */
  #startShares(row: PlanRow, split: Split, memberId: string | null, kind: "split_confirmed" | "split_started"): number {
    const now = this.#now();
    split.forEach((s, i) => {
      const executor = this.#nameFirst(row, s.repo.id);
      const first = i === 0;
      this.#run(
        `INSERT INTO hub_kit_shares(id,plan_id,position,repo_id,repo_name,base_branch,text,executor_member_id,stage,turn,cause,waiting_on,assigned,estimate_minutes,created_at,updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,0,?,?,?)`,
        randomUUID(), row.id, i + 1, s.repo.id, s.repo.name, s.repo.baseBranch, s.text, executor.id,
        first ? "starting" : "waiting", first ? 1 : 0, first ? "start" : null, first ? "office" : null, s.estimateMinutes, now, now,
      );
    });
    const revision = this.#advancePlan(row, memberId, kind, { state: "running" }, split.map((s) => s.repo.name).join(","));
    // E3: a plan its PL records gets its Story and Tasks recorded (E7: none for a PL who has 작업 기록 off).
    this.tracker.onPlanStarted(row.id, row.pl_member_id);
    this.#settle(null);
    return revision;
  }
  /**
   * A split as the project has it now: 1..sharesMax distinct repos of the project, each with one line and its estimate
   * as `estimateOf` reads it from the share (T6): the Office's whole minutes, or what the PL typed.
   */
  #splitOf(projectId: string, shares: unknown, estimateOf: (s: Record<string, unknown>, repo: KitRepo) => number | null): Split {
    if (!Array.isArray(shares) || shares.length < 1 || shares.length > L.sharesMax)
      invalid(`레포를 1~${L.sharesMax}개 골라 주세요.`);
    const repos = new Map(this.#projectRepos(projectId).map((r) => [r.id, r]));
    const seen = new Set<string>();
    return (shares as unknown[]).map((s) => {
      if (!isObject(s) || typeof s.repoId !== "string") return invalid("레포를 골라 주세요.");
      const repo = repos.get(s.repoId) ?? invalid("이 프로젝트의 레포가 아닙니다. 화면을 새로 고쳐 확인하세요.");
      if (seen.has(repo.id)) invalid(`레포 ${repo.name}이(가) 두 번 들어 있습니다.`);
      seen.add(repo.id);
      const text = shareText(s.text);
      return { repo, text, estimateMinutes: estimateOf(s, repo) };
    });
  }

  /** The PL sends a failed split back to the PL's Office. */
  retrySplit(member: Member, planId: string, revision: number): { ok: true } {
    return transaction(this.#db, () => {
      const row = this.#plOf(member, planId);
      this.#assertRevision(row, revision);
      if (row.state !== "failed") wrongState();
      this.#advancePlan(row, member.id, "retry", { state: "splitting", failure: null });
      return { ok: true as const };
    });
  }

  /**
   * The PL or a hub admin stops an unfinished plan: every share not accepted is cancelled, and every lease ends (a
   * merge still to do is not done). Accepted shares and their merges stay as they are.
   */
  cancel(a: Actor, planId: string, revision: number): { ok: true } {
    return transaction(this.#db, () => {
      const row = this.#plan(planId) ?? fail("NOT_FOUND", 404, "기획을 찾을 수 없습니다.");
      if (row.pl_member_id !== a.member.id && !a.member.admin) fail("FORBIDDEN", 403, MESSAGES.notPlOrAdmin);
      this.#assertRevision(row, revision);
      if (FINISHED.includes(row.state)) wrongState();
      for (const share of this.#shares(row.id)) {
        if (share.stage === "accepted") {
          if (share.lease_id !== null) this.#setShare(share, { ...SHARE_LEASE_CLEARED });
        } else this.#setShare(share, { stage: "cancelled", waiting_on: null, ...SHARE_LEASE_CLEARED });
      }
      this.#advancePlan(row, a.member.id, "cancelled", { state: "cancelled", ...LEASE_CLEARED }, row.state);
      // Its owners hold fewer shares now (E4).
      this.#settle(null);
      return { ok: true as const };
    });
  }

  /** The share, if it is the member's plan's and the plan is in one of `states`, for the turn the page showed. */
  #plShare(member: Member, shareId: unknown, turn: unknown, states: readonly KitPlanState[] = ["running"]): { share: ShareRow; plan: PlanRow } {
    const share = this.#share(shareId) ?? fail("NOT_FOUND", 404, "레포 몫을 찾을 수 없습니다.");
    const plan = this.#plOf(member, share.plan_id);
    if (typeof turn !== "number" || !Number.isSafeInteger(turn)) invalid("화면을 새로 고친 뒤 다시 누르세요.");
    if (turn !== share.turn) stale();
    if (!states.includes(plan.state)) wrongState();
    return { share, plan };
  }
  /** A share the PL answers: not one whose session is about to start over on another Office (S6c). */
  #answerable(member: Member, shareId: unknown, turn: unknown): ShareRow {
    const { share, plan } = this.#plShare(member, shareId, turn);
    if (this.#handover(share, plan)) wrongState();
    return share;
  }
  /**
   * The PL's word passes the turn to the executor's Office. `mac`: the PL's claude sent it from that Mac (H3 (가)): the
   * message keeps the Mac (E12) and the event says so (`{kind, source: "mac", mac}`); a word from the web keeps the
   * plain kind, as every word before this.
   */
  #toOffice(share: ShareRow, member: Member, kind: KitMessageKind, text: string, set: Partial<Record<ShareColumn, Arg>>, mac: Mac | null) {
    const turn = share.turn + 1;
    const seq = this.#message(share, turn, "pl", kind, text, member.id);
    if (mac) this.#run("INSERT INTO hub_kit_message_macs(share_id,seq,mac_id,mac_name) VALUES (?,?,?,?)", share.id, seq, mac.id, mac.name);
    this.#setShare(share, { ...set, turn, cause: "pl", waiting_on: "office" });
    this.#event(share.plan_id, share.id, member.id, "pl_answer", mac ? JSON.stringify({ kind, source: "mac", mac: mac.name }) : kind);
  }

  /** 보내기 (E3, E4): the PL's answer while the kit waits on the PL, outside the final review. */
  send(member: Member, shareId: string, turn: number, text: string): { ok: true } {
    return transaction(this.#db, () => this.#send(member, shareId, turn, text, null));
  }
  #send(member: Member, shareId: unknown, turn: unknown, text: unknown, mac: Mac | null): { ok: true } {
    const share = this.#answerable(member, shareId, turn);
    if (share.waiting_on !== "pl" || !SEND_STAGES.includes(share.stage)) wrongState();
    this.#toOffice(share, member, "answer", plText(text, L.plTextMax, MESSAGES.plText), {}, mac);
    return { ok: true as const };
  }

  /**
   * 계획 승인 (E4): for exactly the plan text the page showed; the kit gets "승인" and the share is `building` from
   * here (만들고 확인), while the kit builds, checks and writes its final review in the turn that follows. The turn's
   * report then sets the stage the kit's files show.
   */
  approvePlan(member: Member, shareId: string, turn: number, textHash: string): { ok: true } {
    return transaction(this.#db, () => this.#approvePlan(member, shareId, turn, textHash, null));
  }
  #approvePlan(member: Member, shareId: unknown, turn: unknown, textHash: unknown, mac: Mac | null): { ok: true } {
    const share = this.#answerable(member, shareId, turn);
    const doc = parsed<KitDoc>(share.plan_doc);
    if (share.waiting_on !== "pl" || share.stage !== "plan" || !doc) wrongState();
    if (typeof textHash !== "string") invalid("hash는 계획 글의 sha256이어야 합니다.");
    if (textHash !== sha256(doc!.text)) stale();
    const approval = { memberId: member.id, at: this.#now(), textHash, turn: share.turn + 1, ...(mac ? { mac: mac.name } : {}) };
    this.#toOffice(share, member, "approve", KIT_APPROVE_TEXT, { approval: JSON.stringify(approval), stage: "building" }, mac);
    return { ok: true as const };
  }

  /**
   * The final review call (E5): 수락, 고쳐서 수락 with what to fix, or 방향이 다름 with the example or scope item. The kit
   * gets the call in its own words; only after 수락 does the Hub take the Office's `accepted`.
   */
  review(member: Member, shareId: string, turn: number, verdict: KitVerdict, note: string | null): { ok: true } {
    return transaction(this.#db, () => this.#review(member, shareId, turn, verdict, note, null));
  }
  #review(member: Member, shareId: unknown, turn: unknown, verdict: unknown, note: unknown, mac: Mac | null): { ok: true } {
    const share = this.#answerable(member, shareId, turn);
    if (share.waiting_on !== "pl" || share.stage !== "review") wrongState();
    if (typeof verdict !== "string" || !VERDICTS.includes(verdict)) invalid("수락, 고쳐서 수락, 방향이 다름 중에서 골라 주세요.");
    const call = verdict as KitVerdict;
    const clean = call === "accept" ? null : plText(note, L.plTextMax, MESSAGES.note);
    const recorded = { verdict: call, note: clean, memberId: member.id, at: this.#now(), turn: share.turn + 1, ...(mac ? { mac: mac.name } : {}) };
    this.#toOffice(share, member, call, kitVerdictText(call, clean ?? ""), { verdict: JSON.stringify(recorded) }, mac);
    this.#event(share.plan_id, share.id, member.id, "review_verdict", mac ? JSON.stringify({ verdict: call, source: "mac", mac: mac.name }) : call);
    return { ok: true as const };
  }

  // ---- The PL's claude, through the Office's link on the PL's current Mac (mac-upload-starts-kit-plan H3 (가)).

  /** H1 (가), H3 (가): the link was minted by `mac`, the member's current Mac (HubStore.currentMac); else NOT_YOUR_MAC. */
  #currentMac(l: Link, mac: Mac | null): Mac {
    if (l.macId === null || mac === null || l.macId !== mac.id) fail("NOT_YOUR_MAC", 403, NOT_YOUR_MAC_MESSAGE);
    return mac;
  }
  /**
   * E10: the PL's plans as the board and /me list them (unfinished, and done with a failed merge to do again), the one
   * that changed last first, each with what waits on the PL's word now. Only on the PL's current Mac, as the answers.
   */
  macPlans(l: Link, mac: Mac | null): KitMacPlan[] {
    this.#currentMac(l, mac);
    return this.#all<NamedPlanRow>(
      `${PLAN_SELECT} WHERE p.pl_member_id=? AND ${ON_BOARD} ORDER BY p.updated_at DESC,p.id LIMIT ${MY_PLANS_MAX}`,
      l.member.id,
    ).map((row) => ({
      ...this.#card(row),
      direct: row.direct === 1,
      waiting: this.#shares(row.id).flatMap((s) => this.#macWait(l.member, row, s)),
    }));
  }
  /** The share, if it waits on the PL's word: by the plan page's own rules (`#shareActions`), without 다시 하기. */
  #macWait(member: Member, plan: PlanRow, s: ShareRow): KitPlanWait[] {
    const a = this.#shareActions(member, plan, s, this.#handover(s, plan) !== null);
    if (!a.send && !a.approve && !a.review) return [];
    const planDoc = s.stage === "plan" ? parsed<KitDoc>(s.plan_doc) : null;
    return [{
      shareId: s.id,
      position: s.position,
      repo: s.repo_name,
      turn: s.turn,
      stage: s.stage,
      actions: { send: a.send, approve: a.approve, review: a.review },
      messages: this.#messages(s.id).filter((m) => m.author === "kit" && m.turn === s.turn).map((m) => m.text),
      plan: planDoc ? { ...planDoc, hash: sha256(planDoc.text) } : null,
      review: s.stage === "review" ? parsed<KitDoc>(s.review_doc) : null,
    }];
  }
  /**
   * E11–E13: the PL's word from the conversation, by the web's own checks (the turn shown, the plan text's hash, the
   * share's stage) after the Mac rule. A turn or plan text that moved on, or a state that changed, is refused in the
   * conversation's words (E13) with its code (STALE, STATE), and nothing is recorded. Answers the plan it went to.
   */
  #macReply(l: Link, mac: Mac | null, shareId: unknown, act: (mac: Mac) => void): { ok: true; planId: string } {
    return transaction(this.#db, () => {
      const current = this.#currentMac(l, mac);
      try {
        act(current);
      } catch (error) {
        if (error instanceof HubError && (error.code === "STALE" || error.code === "STATE")) fail(error.code, error.status, KIT_PLAN_CHANGED);
        throw error;
      }
      return { ok: true as const, planId: this.#share(shareId)!.plan_id };
    });
  }
  /** E11: the PL's answer (보내기) from the conversation. */
  sendFromMac(l: Link, mac: Mac | null, input: { shareId: unknown; turn: unknown; text: unknown }): { ok: true; planId: string } {
    return this.#macReply(l, mac, input.shareId, (m) => this.#send(l.member, input.shareId, input.turn, input.text, m));
  }
  /** E12: 계획 승인 from the conversation, for the plan text the PL's claude showed (`hash`). */
  approveFromMac(l: Link, mac: Mac | null, input: { shareId: unknown; turn: unknown; hash: unknown }): { ok: true; planId: string } {
    return this.#macReply(l, mac, input.shareId, (m) => this.#approvePlan(l.member, input.shareId, input.turn, input.hash, m));
  }
  /** E12: the final review call (수락, 고쳐서 수락: note, 방향이 다름: note) from the conversation. */
  reviewFromMac(l: Link, mac: Mac | null, input: { shareId: unknown; turn: unknown; verdict: unknown; note: unknown }): { ok: true; planId: string } {
    return this.#macReply(l, mac, input.shareId, (m) => this.#review(l.member, input.shareId, input.turn, input.verdict, input.note, m));
  }

  /**
   * 다시 하기: a failed turn goes back to the stage it failed in, with the turn on the Office (the answers written stay
   * in the messages); a failed merge is to do again.
   */
  retryShare(member: Member, shareId: string, turn: number): { ok: true } {
    return transaction(this.#db, () => {
      // The last share's merge can fail after the plan is done.
      const { share } = this.#plShare(member, shareId, turn, ["running", "done"]);
      const merge = parsed<KitMerge>(share.merge);
      if (share.stage === "failed") {
        const failure = parsed<{ from: KitShareStage }>(share.failure)!;
        this.#setShare(share, { stage: failure.from, failure: null, turn: share.turn + 1, cause: "retry", waiting_on: "office" });
      } else if (share.stage === "accepted" && merge?.state === "failed") {
        this.#setShare(share, { merge: null });
      } else wrongState();
      this.#event(share.plan_id, share.id, member.id, "retry", share.stage);
      return { ok: true as const };
    });
  }

  // ---- Reading, for every member.

  #shareActions(member: Member, plan: PlanRow, s: ShareRow, moving: boolean): KitShareActions {
    const isPl = plan.pl_member_id === member.id;
    const pl = isPl && plan.state === "running";
    const asks = pl && s.waiting_on === "pl" && !moving;
    const mergeFailed = s.stage === "accepted" && parsed<KitMerge>(s.merge)?.state === "failed";
    return {
      send: asks && SEND_STAGES.includes(s.stage),
      approve: asks && s.stage === "plan" && s.plan_doc !== null,
      review: asks && s.stage === "review",
      retry: (pl && s.stage === "failed") || (isPl && (plan.state === "running" || plan.state === "done") && mergeFailed),
    };
  }
  #shareView(member: Member, plan: PlanRow, s: ShareRow): KitShareView {
    const doc = (json: string | null) => {
      const d = parsed<KitDoc>(json);
      return d ? { ...d, hash: sha256(d.text) } : null;
    };
    const handover = this.#handover(s, plan);
    const pool = s.assigned !== 1 && plan.state === "running" && (s.stage === "waiting" || s.stage === "starting") ? this.#pick(plan, s.repo_id, null).pool : null;
    const executor = handover?.to ?? (pool ? (pool.next ?? this.#nameFirst(plan, s.repo_id)) : this.#member(s.executor_member_id));
    return {
      id: s.id,
      position: s.position,
      repo: { id: s.repo_id, name: s.repo_name, baseBranch: s.base_branch },
      text: s.text,
      executor: { ...executor, pl: executor.id === plan.pl_member_id },
      stage: s.stage,
      turn: s.turn,
      // A share about to start over on another Office (S6c) waits on that Office, not on the PL, as on the board.
      waitingOn: handover && ACTIVE.includes(s.stage) ? "office" : s.waiting_on,
      messages: this.#shownMessages(s.id),
      plan: doc(s.plan_doc),
      review: doc(s.review_doc),
      // A call made before Macs could send one, or made on the web, names no Mac.
      approval: fromWhere(parsed<Omit<NonNullable<KitShareView["approval"]>, "mac"> & { mac?: string }>(s.approval)),
      verdict: fromWhere(parsed<Omit<NonNullable<KitShareView["verdict"]>, "mac"> & { mac?: string }>(s.verdict)),
      commit: s.commit_sha,
      merge: parsed<KitMerge>(s.merge),
      conflict: conflictView(parsed<KitConflict>(s.conflict)),
      failure: parsed(s.failure),
      leased: this.#live(s),
      heartbeatAt: s.lease_id === null ? null : s.heartbeat_at,
      assigned: s.assigned === 1,
      pool,
      behind: handover ? null : this.#behind(s, plan),
      // A share no Office has started only shows its new executor: nothing starts over.
      handover: handover && ACTIVE.includes(s.stage) && (s.started_at !== null || !handover.to) ? handover : null,
      actions: this.#shareActions(member, plan, s, handover !== null),
    };
  }
  /**
   * S5a, share-pool-distribution E5, D12: the other plan whose share keeps this one waiting on the same Office. This
   * share has Office work now (a turn, or an accepted share's merge) and is not running. An Office of this version
   * (D10, D11): this share is leased to it, and the same Office instance runs another plan's share now (of any repo:
   * it runs one turn or merge at a time, S1a). An Office of the previous version (one share per link): this share is
   * not leased, and the same executor's Office holds a live lease with work on another plan's share of the same repo,
   * which never said what runs. Another share of the same plan is never named: E5 names another plan.
   */
  #behind(s: ShareRow, plan: PlanRow): KitShareView["behind"] {
    if (s.assigned !== 1 || !this.#hasWork(s, plan) || (s.stage !== "accepted" && s.waiting_on !== "office")) return null;
    type Other = ShareRow & { plan_state: KitPlanState; plan_title: string };
    const busy = (t: Other) => this.#live(t) && this.#hasWork(t, { state: t.plan_state } as PlanRow);
    if (this.#live(s)) {
      if (s.running !== 0) return null;
      const running = this.#all<Other>(
        `SELECT s.*,p.state plan_state,p.title plan_title FROM hub_kit_shares s JOIN hub_kit_plans p ON p.id=s.plan_id
         WHERE s.holder=? AND s.running=1 AND s.plan_id<>? ORDER BY s.leased_at,s.id`,
        s.holder, s.plan_id,
      ).find((t) => busy(t) && (t.stage === "accepted" || t.waiting_on === "office"));
      return running ? { planId: running.plan_id, title: running.plan_title } : null;
    }
    if (s.stage === "accepted") return null;
    const held = this.#all<Other>(
      `SELECT s.*,p.state plan_state,p.title plan_title FROM hub_kit_shares s JOIN hub_kit_plans p ON p.id=s.plan_id
       WHERE s.executor_member_id=? AND s.repo_id=? AND s.plan_id<>? AND s.lease_id IS NOT NULL AND s.running IS NULL ORDER BY s.leased_at,s.id`,
      s.executor_member_id, s.repo_id, s.plan_id,
    ).find(busy);
    return held ? { planId: held.plan_id, title: held.plan_title } : null;
  }
  /** Whether `planId` is a kit plan: `/plans/<id>` serves both kinds. */
  has(planId: string): boolean {
    return this.#plan(planId) !== undefined;
  }
  /** Whether `shareId` is a share of `planId`: a page's share button acts only on its own plan's shares. */
  hasShare(planId: string, shareId: string): boolean {
    return this.#share(shareId)?.plan_id === planId;
  }
  plan(a: Actor, planId: string): KitPlanView {
    const row = (typeof planId === "string" ? this.#get<NamedPlanRow>(`${PLAN_SELECT} WHERE p.id=?`, planId) : undefined) ??
      fail("NOT_FOUND", 404, "기획을 찾을 수 없습니다.");
    const pl = row.pl_member_id === a.member.id;
    return {
      id: row.id,
      kind: "kit",
      project: { id: row.project_id, name: row.project_name },
      pl: { id: row.pl_member_id, name: row.pl_name },
      title: row.title,
      intent: row.intent,
      direct: row.direct === 1,
      macName: row.mac_name ?? null,
      kit: { version: row.kit_version, commit: row.kit_commit },
      state: row.state,
      revision: row.revision,
      proposal: parsed<KitSplitShare[]>(row.proposal),
      asksEstimate: this.tracker.wouldRecord(row.pl_member_id),
      trackerIssue: row.tracker_issue ?? null,
      choices: this.#projectRepos(row.project_id).map((repo) => {
        const { pool } = this.#pick(row, repo.id, null);
        return { repo, executor: pool.next ?? this.#nameFirst(row, repo.id), pool };
      }),
      shares: this.#shares(row.id).map((s) => this.#shareView(a.member, row, s)),
      failure: parsed<{ reason: string }>(row.failure),
      leased: this.#live(row),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      isPl: pl,
      actions: {
        confirm: pl && row.state === "proposed",
        retry: pl && row.state === "failed",
        cancel: (pl || a.member.admin) && !FINISHED.includes(row.state),
      },
      tracker: this.tracker.plan(row.id),
    };
  }
  #card(row: NamedPlanRow): KitPlanCard {
    const current = this.#get<ShareRow>(
      // An earlier share back with the kit for its merge conflict (S3b) is what the plan waits on before a later one.
      `SELECT * FROM hub_kit_shares WHERE plan_id=? AND stage NOT IN ('waiting','cancelled')
       ORDER BY (stage='accepted'),(conflict IS NULL),position DESC LIMIT 1`,
      row.id,
    );
    const mergeFailed =
      row.state === "running" || row.state === "done"
        ? this.#get<{ repo_name: string; updated_at: number }>(`${mergeFailedIn("?")} ORDER BY s.position LIMIT 1`, row.id)
        : undefined;
    return {
      id: row.id,
      kind: "kit",
      title: row.title,
      project: { id: row.project_id, name: row.project_name },
      pl: { id: row.pl_member_id, name: row.pl_name },
      macName: row.mac_name ?? null,
      state: row.state,
      leased: this.#live(row),
      current: current
        ? {
            repoName: current.repo_name,
            stage: current.stage,
            // A share about to start over on another Office (S6c) asks nothing of the PL.
            waitingOn: this.#handover(current, row) ? "office" : current.waiting_on,
            leased: this.#live(current),
            updatedAt: current.updated_at,
          }
        : null,
      mergeFailed: mergeFailed ? { repoName: mergeFailed.repo_name, updatedAt: mergeFailed.updated_at } : null,
      updatedAt: row.updated_at,
    };
  }
  /** The member's unfinished kit plans and done ones with a failed merge (F7), the one that changed last first. */
  myPlans(memberId: string): KitPlanCard[] {
    return this.#all<NamedPlanRow>(
      `${PLAN_SELECT} WHERE p.pl_member_id=? AND ${ON_BOARD} ORDER BY p.updated_at DESC,p.id LIMIT ${MY_PLANS_MAX}`,
      memberId,
    ).map((row) => this.#card(row));
  }
  /** A project's unfinished kit plans and done ones with a failed merge (F7), oldest first. */
  projectPlans(projectId: string): KitPlanCard[] {
    return this.#all<NamedPlanRow>(
      `${PLAN_SELECT} WHERE p.project_id=? AND ${ON_BOARD} ORDER BY p.created_at,p.id`,
      projectId,
    ).map((row) => this.#card(row));
  }

  /**
   * kit-plans-done-archive: the finished plans (every plan not ON_BOARD) that match `where`, an SQL term over `p` and
   * `finished_at`, the one that finished last first. One query for the plans and one for their repos.
   */
  #finished(where: string, ...args: Arg[]): FinishedKitPlan[] {
    const rows = this.#all<NamedPlanRow & { finished_at: number }>(
      `SELECT * FROM ${FINISHED_PLANS} WHERE ${where} ORDER BY p.finished_at DESC,p.id`,
      ...args,
    );
    const repos = new Map<string, FinishedKitPlan["repos"]>();
    for (const s of this.#all<{ plan_id: string; repo_name: string; base_branch: string; merge: string | null }>(
      `SELECT plan_id,repo_name,base_branch,merge FROM hub_kit_shares WHERE plan_id IN (SELECT value FROM json_each(?)) ORDER BY plan_id,position`,
      JSON.stringify(rows.map((r) => r.id)),
    )) {
      const merge = parsed<KitMerge>(s.merge);
      repos.set(s.plan_id, [...(repos.get(s.plan_id) ?? []), { name: s.repo_name, baseBranch: s.base_branch, prUrl: merge?.state === "merged" ? merge.prUrl : null }]);
    }
    return rows.map((r) => ({
      id: r.id,
      kind: "kit" as const,
      title: r.title,
      project: { id: r.project_id, name: r.project_name },
      pl: { id: r.pl_member_id, name: r.pl_name },
      state: r.state as FinishedKitPlan["state"],
      finishedAt: r.finished_at,
      repos: repos.get(r.id) ?? [],
    }));
  }
  /**
   * E1, E5, E9: the done plans that finished less than DONE_SHOWN_MS ago by this board's clock, the one that finished
   * last first; every project's, or only those `plMemberId` leads (내 Story만, /me). A done plan with a failed merge is
   * not here: it stays on the board (F7, E4). A cancelled plan never is (E8).
   */
  recentPlans(o: { plMemberId?: string } = {}): FinishedKitPlan[] {
    const cutoff = this.#now() - DONE_SHOWN_MS;
    return o.plMemberId === undefined
      ? this.#finished("p.state='done' AND p.finished_at>?", cutoff)
      : this.#finished("p.state='done' AND p.finished_at>? AND p.pl_member_id=?", cutoff, o.plMemberId);
  }
  /**
   * E2, E3, E8: the archive's kit plans, every project's, the one that finished last first: the done plans that
   * finished DONE_SHOWN_MS or longer ago, and every cancelled plan from its cancel on (the board never shows those).
   * A done plan with a failed merge is not here (F7, E4). Read only: nothing is moved or deleted (E6).
   */
  archivedPlans(): FinishedKitPlan[] {
    return this.#finished(IN_ARCHIVE, this.#now() - DONE_SHOWN_MS);
  }
  /**
   * How many plans `archivedPlans` lists per project id (projects with none are absent), counted in one query without
   * reading the plans: the board's "보관함 보기(<n>)" on every load.
   */
  archivedCounts(): Map<string, number> {
    return new Map(
      this.#all<{ project_id: string; n: number }>(
        `SELECT p.project_id,COUNT(*) n FROM ${FINISHED_PLANS} WHERE ${IN_ARCHIVE} GROUP BY p.project_id`,
        this.#now() - DONE_SHOWN_MS,
      ).map((r) => [r.project_id, r.n]),
    );
  }

  // ---- The PL's Office: the repo-split step (D4).

  #splitLease(row: PlanRow): KitSplitLease {
    return {
      leaseId: row.lease_id as string,
      revision: row.revision,
      plan: {
        id: row.id,
        projectId: row.project_id,
        plMemberId: row.pl_member_id,
        title: row.title,
        intent: row.intent,
        direct: row.direct === 1,
        repos: this.#projectRepos(row.project_id),
      },
    };
  }
  /**
   * The Office instance `holder`'s split work for the link's member (the PL, on any of the PL's links). A live lease
   * it holds comes back (a heartbeat); otherwise the PL's oldest `splitting` plan with no live lease is leased to it.
   */
  splitNext(l: Link, holder: string): KitSplitLease | null {
    const h = holderOf(holder);
    return transaction(this.#db, () => {
      const now = this.#now();
      const mine = this.#all<PlanRow>(
        "SELECT * FROM hub_kit_plans WHERE pl_member_id=? AND state='splitting' ORDER BY created_at,id",
        l.member.id,
      );
      const held = mine.find((p) => p.holder === h && this.#live(p));
      if (held) {
        this.#run("UPDATE hub_kit_plans SET heartbeat_at=? WHERE id=?", now, held.id);
        return this.#splitLease({ ...held, heartbeat_at: now });
      }
      const free = mine.find((p) => !this.#live(p));
      if (!free) return null;
      const leased = { ...free, lease_id: randomUUID(), leased_at: now, heartbeat_at: now, holder: h };
      this.#run("UPDATE hub_kit_plans SET lease_id=?,leased_at=?,heartbeat_at=?,holder=? WHERE id=?", leased.lease_id, now, now, h, free.id);
      this.#event(free.id, null, l.member.id, "split_leased", h);
      return this.#splitLease(leased);
    });
  }
  /** The plan's split lease, held by `holder` and alive; else STATE (no split work), gone or NOT_YOURS. */
  #heldSplit(l: Link, holder: string, planId: string, leaseId: string): PlanRow {
    const h = holderOf(holder);
    const row = this.#plan(planId) ?? gone();
    if (row.pl_member_id !== l.member.id) notYours();
    if (row.state !== "splitting") throw new KitStateError(row.state);
    if (row.lease_id !== leaseId) return row.lease_id === null ? gone() : notYours();
    if (!this.#live(row)) gone();
    if (row.holder !== h) notYours();
    return row;
  }
  splitHeartbeat(l: Link, holder: string, planId: string, leaseId: string): { ok: true } {
    return transaction(this.#db, () => {
      const row = this.#heldSplit(l, holder, planId, leaseId);
      this.#run("UPDATE hub_kit_plans SET heartbeat_at=? WHERE id=?", this.#now(), row.id);
      return { ok: true as const };
    });
  }
  /**
   * The proposal (repos of the project, in order, one line each) or the failure; the lease ends with it. A plan the PL's
   * claude started from a Mac does not wait for 이대로 시작 (S1, E7): the Hub starts the proposal as it came, unless it
   * names a repo the PL no longer owns, which leaves it for the PL to confirm on the web like any plan.
   */
  splitResult(l: Link, holder: string, planId: string, leaseId: string, revision: number, r: KitSplitResult): { ok: true; revision: number } {
    return transaction(this.#db, () => {
      const row = this.#heldSplit(l, holder, planId, leaseId);
      if (revision !== row.revision) stale();
      if (isObject(r) && r.kind === "proposal") {
        // T6: an estimate in whole minutes, or none (an Office from before T6 sends none).
        const split = this.#splitOf(row.project_id, r.shares, (s) => {
          if (s.estimateMinutes === undefined || s.estimateMinutes === null) return null;
          return isKitEstimate(s.estimateMinutes) ? s.estimateMinutes : invalid(`예상 시간은 1~${L.estimateMinutesMax}분의 정수여야 합니다.`);
        });
        const shares: KitSplitShare[] = split.map((s) => ({
          repoId: s.repo.id,
          text: s.text,
          ...(s.estimateMinutes === null ? {} : { estimateMinutes: s.estimateMinutes }),
        }));
        const proposed = this.#advancePlan(row, l.member.id, "proposal", { state: "proposed", proposal: JSON.stringify(shares), ...LEASE_CLEARED });
        if (this.#fromMac(row.id) && split.every((s) => this.#ownsRepo(row.pl_member_id, s.repo.id)))
          return { ok: true as const, revision: this.#startShares(this.#plan(row.id)!, split, null, "split_started") };
        return { ok: true as const, revision: proposed };
      }
      if (isObject(r) && r.kind === "failed") {
        const reason = plText(r.reason, L.failureMax, `실패 이유는 1~${L.failureMax}자여야 합니다.`);
        return { ok: true as const, revision: this.#advancePlan(row, l.member.id, "split_failed", { state: "failed", failure: JSON.stringify({ reason }), ...LEASE_CLEARED }) };
      }
      return invalid("결과 종류는 proposal 또는 failed여야 합니다.");
    });
  }

  // ---- The executor's Office: a share's kit session.

  /** Office work on a share: a session under way in a running plan, or an accepted share's merge still to do. */
  #hasWork(share: ShareRow, plan: PlanRow): boolean {
    if (ACTIVE.includes(share.stage)) return plan.state === "running";
    return share.stage === "accepted" && share.merge === null && (plan.state === "running" || plan.state === "done");
  }
  #record(share: ShareRow): KitShareRecord {
    const plan = this.#plan(share.plan_id)!;
    const pl = this.#member(plan.pl_member_id);
    const messages = this.#messages(share.id);
    const input = share.cause === "pl" ? messages.filter((m) => m.author === "pl" && m.turn === share.turn).at(-1) : undefined;
    // An earlier share back with the kit for its merge conflict (S3b) still has the commit the PL accepted.
    const earlier: KitEarlierShare[] = this.#all<ShareRow>(
      `SELECT * FROM hub_kit_shares WHERE plan_id=? AND position<? AND commit_sha IS NOT NULL
         AND (stage='accepted' OR (conflict IS NOT NULL AND stage IN ('building','review','failed'))) ORDER BY position`,
      plan.id, share.position,
    ).map((s) => ({
      position: s.position,
      repo: {
        id: s.repo_id,
        name: s.repo_name,
        baseBranch: s.base_branch,
        remote: this.#get<{ remote: string }>("SELECT remote FROM hub_repos WHERE id=?", s.repo_id)!.remote,
      },
      text: s.text,
      commit: s.commit_sha as string,
      plan: parsed<KitDoc>(s.plan_doc),
      review: parsed<KitDoc>(s.review_doc),
    }));
    return {
      shareId: share.id,
      planId: plan.id,
      position: share.position,
      repo: { id: share.repo_id, name: share.repo_name, baseBranch: share.base_branch },
      text: share.text,
      plan: { title: plan.title, intent: plan.intent, direct: plan.direct === 1, pl, createdAt: plan.created_at },
      kit: { version: plan.kit_version, commit: plan.kit_commit },
      stage: share.stage,
      turn: share.turn,
      cause: share.cause,
      waitingOn: share.waiting_on,
      work: share.stage === "accepted" ? "merge" : share.waiting_on === "office" ? "turn" : "wait",
      input: input ? { kind: input.kind, text: input.text } : null,
      messages,
      planDoc: parsed<KitDoc>(share.plan_doc),
      reviewDoc: parsed<KitDoc>(share.review_doc),
      commit: share.commit_sha,
      earlier,
      restarts: this.#restarts(share.id),
      conflict: parsed<KitConflict>(share.conflict),
    };
  }

  /**
   * The Office instance `holder`'s share for this link: the link's member executes it and the link is for its repo.
   * A share another Office holds is not offered. The lease lasts the whole session (the Office waits on the PL under it)
   * and ends with a failure, the merge report, a cancel or `leaseMs` without a heartbeat. The first lease of a share
   * is its session's start (an event naming the repo, the executor and the kit version). First the shares waiting for
   * an owner are given out, this Office counting as on for its repo (share-pool-distribution D8); a share not given to
   * the link's member is never leased to it.
   *
   * share-pool-distribution D10: `held` absent (an Office of the previous version), one share per link: a live lease the
   * holder has comes back (a heartbeat); otherwise the oldest share with Office work is leased. `held` given (the share
   * ids this Office holds on this link now), one more share: a live lease the holder has and did not list comes back
   * (a heartbeat); otherwise, while the holder has fewer than L.ownerSharesMax live leases on this link, the oldest share
   * with Office work is leased; null when there is none or the holder is at the cap, which ends none of its leases.
   */
  shareNext(l: Link, holder: string, held?: unknown): KitShareLease | null {
    const h = holderOf(holder);
    const listed = held === undefined ? null : heldOf(held);
    return transaction(this.#db, () => {
      this.#settle({ memberId: l.member.id, repoId: l.repoId });
      const now = this.#now();
      const candidates = this.#all<ShareRow & { plan_state: KitPlanState; plan_created: number }>(
        `SELECT s.*,p.state plan_state,p.created_at plan_created FROM hub_kit_shares s JOIN hub_kit_plans p ON p.id=s.plan_id
         WHERE s.executor_member_id=? AND s.repo_id=? AND s.assigned=1 AND s.stage IN ('starting','talking','plan','building','review','accepted')
         ORDER BY p.created_at,p.id,s.position`,
        l.member.id, l.repoId,
      ).filter((s) => this.#hasWork(s, { state: s.plan_state } as PlanRow));
      const mine = candidates.filter((s) => s.holder === h && this.#live(s));
      // D11: the shares an Office of this version holds are never read as an older Office's.
      if (listed) for (const s of mine) if (s.running === null) this.#run("UPDATE hub_kit_shares SET running=0 WHERE id=?", s.id);
      const back = listed ? mine.find((s) => !listed.has(s.id)) : mine[0];
      if (back) {
        this.#run("UPDATE hub_kit_shares SET heartbeat_at=? WHERE id=?", now, back.id);
        return { leaseId: back.lease_id as string, share: this.#record(back) };
      }
      if (listed && mine.length >= L.ownerSharesMax) return null;
      const free = candidates.find((s) => !this.#live(s));
      if (!free) return null;
      const leaseId = randomUUID();
      this.#run(
        "UPDATE hub_kit_shares SET lease_id=?,leased_at=?,heartbeat_at=?,holder=?,running=?,started_at=COALESCE(started_at,?) WHERE id=?",
        leaseId, now, now, h, listed ? 0 : null, now, free.id,
      );
      if (free.started_at === null) {
        const plan = this.#plan(free.plan_id)!;
        this.#event(free.plan_id, free.id, l.member.id, "session_started", JSON.stringify({ repo: free.repo_name, executor: l.member.id, kitVersion: plan.kit_version }));
        // E4: the Office that took the share records it (again on another member's Office after a start over).
        this.tracker.onShareTaken(free.plan_id, free.id, l.member.id, now);
      }
      return { leaseId, share: this.#record(this.#share(free.id)!) };
    });
  }
  /** The share's lease, held by `holder` and alive, with Office work; else STATE (carrying the stage), gone or NOT_YOURS. */
  #heldShare(l: Link, holder: string, shareId: string, leaseId: string): { share: ShareRow; plan: PlanRow } {
    const h = holderOf(holder);
    const share = this.#share(shareId) ?? gone();
    if (share.executor_member_id !== l.member.id || share.repo_id !== l.repoId) notYours();
    const plan = this.#plan(share.plan_id)!;
    if (!this.#hasWork(share, plan)) throw new KitStateError(plan.state === "cancelled" ? "cancelled" : share.stage);
    if (share.lease_id !== leaseId) return share.lease_id === null ? gone() : notYours();
    if (!this.#live(share)) gone();
    if (share.holder !== h) notYours();
    return { share, plan };
  }
  /**
   * Keeps the lease alive and says whose turn it is, so the Office can poll cheaply for the PL's word.
   * share-pool-distribution D11: `running` (an Office of this version) says whether this share's turn or merge runs on
   * that Office now; true for one share ends it for the holder's others (the Office runs one at a time, S1a). Absent:
   * an Office of the previous version, which says nothing.
   */
  shareHeartbeat(l: Link, holder: string, shareId: string, leaseId: string, running?: unknown): { ok: true; turn: number; waitingOn: KitWaitingOn | null; work: KitShareRecord["work"] } {
    if (running !== undefined && typeof running !== "boolean") invalid("running은 true/false여야 합니다.");
    return transaction(this.#db, () => {
      const { share } = this.#heldShare(l, holder, shareId, leaseId);
      // Not only `shareNext`: an Office whose lease waits on the PL only beats, and a share it may take would never move.
      this.#settle({ memberId: l.member.id, repoId: l.repoId });
      this.#run("UPDATE hub_kit_shares SET heartbeat_at=? WHERE id=?", this.#now(), share.id);
      if (running === true)
        this.#run("UPDATE hub_kit_shares SET running=CASE WHEN id=? THEN 1 ELSE 0 END WHERE holder=? AND (id=? OR running=1)", share.id, share.holder, share.id);
      else if (running === false) this.#run("UPDATE hub_kit_shares SET running=0 WHERE id=?", share.id);
      const work = share.stage === "accepted" ? "merge" : share.waiting_on === "office" ? "turn" : "wait";
      return { ok: true as const, turn: share.turn, waitingOn: share.waiting_on, work };
    });
  }

  /**
   * One turn's outcome, for the turn the Office ran (another turn is STALE). Any request the Office sent, then the
   * kit's messages of the turn (its earlier ones in order, then its last), are stored verbatim; the stage is the
   * Office's reading of the kit's files (D5). A turn that ends in
   * `talking`, `plan`, `building` or `review` passes the turn to the PL. `accepted` is taken only in the turn the
   * PL's 수락 started, from `review`, with the kit branch head: the next share then starts (E5), or the plan is done.
   * `failed` ends the lease until the PL retries.
   */
  report(l: Link, holder: string, shareId: string, leaseId: string, turn: number, r: KitShareReport): { ok: true } {
    return transaction(this.#db, () => {
      const { share, plan } = this.#heldShare(l, holder, shareId, leaseId);
      if (turn !== share.turn) stale();
      if (share.waiting_on !== "office" || share.stage === "accepted") wrongState();
      if (!isObject(r) || typeof r.stage !== "string" || !REPORT_STAGES.includes(r.stage))
        invalid("stage는 talking, plan, building, review, accepted, failed 중 하나여야 합니다.");
      const stage = r.stage as KitShareReport["stage"];
      const request = r.request === undefined ? null : exactText(r.request, L.kitMessageBytes, "Office가 보낸 요청");
      const message = r.message === undefined && stage === "failed" ? null : exactText(r.message, L.kitMessageBytes, "kit의 말");
      const before = r.before === undefined ? [] : beforeOf(r.before, message !== null);
      const planDoc = r.plan === undefined ? null : docOf(r.plan, "계획");
      const reviewDoc = r.review === undefined ? null : docOf(r.review, "최종 리뷰");
      if (stage === "plan" && !planDoc) invalid("plan 단계에는 계획 파일(plan)이 있어야 합니다.");
      if (stage === "review" && !reviewDoc) invalid("review 단계에는 최종 리뷰 파일(review)이 있어야 합니다.");
      const set: Partial<Record<ShareColumn, Arg>> = {};
      if (planDoc) set.plan_doc = JSON.stringify(planDoc);
      if (reviewDoc) set.review_doc = JSON.stringify(reviewDoc);
      if (request !== null) this.#message(share, share.turn, "office", "request", request, null);
      for (const text of before) this.#message(share, share.turn, "kit", "kit", text, null);
      if (message !== null) {
        this.#message(share, share.turn, "kit", "kit", message, null);
        // Success after launch: how many kit messages one turn passed on.
        this.#event(plan.id, share.id, l.member.id, "kit_messages", JSON.stringify({ turn: share.turn, count: before.length + 1 }));
      }
      if (stage === "failed") {
        const reason = plText(r.reason, L.failureMax, `실패 이유는 1~${L.failureMax}자여야 합니다.`);
        this.#setShare(share, { ...set, stage: "failed", failure: JSON.stringify({ reason, from: share.stage }), waiting_on: null, ...SHARE_LEASE_CLEARED });
        this.#event(plan.id, share.id, l.member.id, "failed", share.stage);
        return { ok: true as const };
      }
      if (stage === "accepted") {
        const verdict = parsed<{ verdict: KitVerdict; turn: number }>(share.verdict);
        if (share.stage !== "review" || share.cause !== "pl" || verdict?.verdict !== "accept" || verdict.turn !== share.turn)
          invalid("PL이 최종 리뷰를 수락한 차례에서만 accepted를 보고할 수 있습니다.");
        if (typeof r.commit !== "string" || !SHA.test(r.commit)) invalid("accepted에는 kit 브랜치의 40자리 커밋(commit)이 있어야 합니다.");
        this.#setShare(share, { ...set, stage: "accepted", commit_sha: r.commit as string, waiting_on: null });
        this.#event(plan.id, share.id, l.member.id, "accepted", r.commit as string);
        this.#startNext(plan, share);
        this.#settle({ memberId: l.member.id, repoId: l.repoId });
        return { ok: true as const };
      }
      // D11: the turn has ended; the Office holds the share while the PL answers.
      if (share.running !== null) set.running = 0;
      // S3b: the kit's fix of a merge conflict has come back; its final review goes to the PL again (E7).
      const conflict = parsed<KitConflict>(share.conflict);
      if (conflict?.open) set.conflict = JSON.stringify({ ...conflict, open: false });
      this.#setShare(share, { ...set, stage, waiting_on: "pl" });
      this.#event(plan.id, share.id, l.member.id, "waiting", stage);
      return { ok: true as const };
    });
  }
  /**
   * After `share` is accepted: the next share in order starts, or every share is accepted and the plan is done. A share
   * accepted again after the kit fixed its merge conflict (S3b) starts nothing: the share after it started at its first
   * acceptance; the plan is done again once every share is accepted.
   */
  #startNext(plan: PlanRow, share: ShareRow) {
    const next = this.#get<ShareRow>("SELECT * FROM hub_kit_shares WHERE plan_id=? AND position=?", plan.id, share.position + 1);
    if (next?.stage === "waiting") {
      this.#setShare(next, { stage: "starting", turn: 1, cause: "start", waiting_on: "office" });
      this.#event(plan.id, next.id, null, "share_ready", next.repo_name);
      return;
    }
    const open = this.#get<{ n: number }>("SELECT COUNT(*) n FROM hub_kit_shares WHERE plan_id=? AND stage<>'accepted'", plan.id)!.n;
    const now = this.#plan(plan.id)!;
    if (open === 0 && now.state === "running") this.#advancePlan(now, null, "done", { state: "done" });
  }

  /**
   * A running turn's progress (E4): the Office read from the kit's files that the kit is building, before the turn
   * ends. For the turn the Office runs (another turn is STALE); the turn stays with the Office. A share in `starting`,
   * `talking` or `plan` becomes `building`; a `building` share stays; any other stage is STATE (a `review` share's turn
   * must end in `review` for the PL's 수락 to be taken).
   */
  progress(l: Link, holder: string, shareId: string, leaseId: string, turn: number, stage: KitProgressStage): { ok: true; stage: KitShareStage } {
    return transaction(this.#db, () => {
      const { share } = this.#heldShare(l, holder, shareId, leaseId);
      if (turn !== share.turn) stale();
      if (stage !== "building") invalid("진행 중인 차례에는 building만 알릴 수 있습니다.");
      if (share.waiting_on !== "office") wrongState();
      if (share.stage === "building") return { ok: true as const, stage: share.stage };
      if (!PROGRESS_FROM.includes(share.stage)) wrongState();
      this.#setShare(share, { stage: "building" });
      return { ok: true as const, stage: "building" as const };
    });
  }

  /**
   * The accepted share's merge (D7): merged with its PR and merge commit, or failed until the PL retries. The lease ends.
   * share-pool-distribution S3b: a `conflict` goes back to the same Office as a turn of the same kit session (`fixing`),
   * under the same lease, until L.conflictRoundsMax fixes; a conflict after them fails the merge (E8).
   */
  merged(l: Link, holder: string, shareId: string, leaseId: string, r: KitMergeResult): { ok: true; fixing: boolean } {
    return transaction(this.#db, () => {
      const { share, plan } = this.#heldShare(l, holder, shareId, leaseId);
      if (share.stage !== "accepted") wrongState();
      if (isObject(r) && r.kind === "conflict") return this.#conflict(l, share, plan, conflictFiles(r.files), conflictCommits(r.commits));
      let merge: KitMerge;
      let workSeconds: number | null = null;
      if (isObject(r) && r.kind === "merged") {
        const url = typeof r.prUrl === "string" ? r.prUrl : "";
        if (url.length > L.urlMax || !/^https:\/\/[^\s]+$/.test(url)) invalid(`prUrl은 ${L.urlMax}자 이하 https:// 주소여야 합니다.`);
        if (typeof r.mergeCommit !== "string" || !SHA.test(r.mergeCommit)) invalid("mergeCommit은 40자리 16진수 커밋이어야 합니다.");
        merge = { state: "merged", prUrl: url, mergeCommit: r.mergeCommit as string, at: this.#now() };
        // T7 (E5): the work time for the merged record; one the Hub cannot take is dropped, the merge never refused for it.
        const work = (r as { workSeconds?: unknown }).workSeconds;
        workSeconds = typeof work === "number" && Number.isSafeInteger(work) && work >= 0 && work <= L.workSecondsMax ? work : null;
      } else if (isObject(r) && r.kind === "failed") {
        merge = { state: "failed", reason: plText(r.reason, L.failureMax, `실패 이유는 1~${L.failureMax}자여야 합니다.`), at: this.#now() };
      } else return invalid("결과 종류는 merged 또는 failed여야 합니다.");
      this.#setShare(share, { merge: JSON.stringify(merge), ...(merge.state === "merged" ? { work_seconds: workSeconds } : {}), ...SHARE_LEASE_CLEARED });
      this.#event(plan.id, share.id, l.member.id, merge.state === "merged" ? "merged" : "merge_failed", merge.state === "merged" ? merge.prUrl : merge.reason);
      // A merged share no longer counts for its executor (D2, E4).
      if (merge.state === "merged") {
        // E5: its executor records the merge, and the PL the Story's end once every share is merged.
        this.tracker.onShareMerged(plan.id, share.id, l.member.id, merge.at);
        this.#settle({ memberId: l.member.id, repoId: l.repoId });
      }
      return { ok: true as const, fixing: false };
    });
  }
  /**
   * tracker-records-kit-plans T4: the next tracker record this link's member owes (the PL's Office the plan's records,
   * the executor's Office the share's), for the Office instance `holder`, through any of the member's links.
   */
  recordNext(l: Link, holder: string): KitRecordLease | null {
    return this.tracker.next(l.member.id, holderOf(holder));
  }
  /** What the Office made of a record it leased (KitTrackerRecords.result). */
  recordResult(l: Link, holder: string, recordId: unknown, leaseId: unknown, result: unknown): { ok: true; state: string } {
    return this.tracker.result(l.member.id, holderOf(holder), recordId, leaseId, result);
  }
  /**
   * S3b (E7, E8): the accepted share conflicts with its base branch now. Within L.conflictRoundsMax fixes, the share goes
   * back to the kit (만들고 확인, the turn on the Office, which brought the base branch in), its lease kept; a done plan
   * runs again. The PL's final review comes next, and 수락 merges at the new accepted commit. After them, the merge fails
   * with the files, for the PL's 다시 하기 (Unchanged: a failed merge).
   */
  #conflict(l: Link, share: ShareRow, plan: PlanRow, files: string[], commits: string[]): { ok: true; fixing: boolean } {
    const was = parsed<KitConflict>(share.conflict);
    const round = (was?.round ?? 0) + 1;
    if (round > L.conflictRoundsMax) {
      const reason = kitConflictGaveUpText(files);
      this.#setShare(share, {
        merge: JSON.stringify({ state: "failed", reason, at: this.#now() } satisfies KitMerge),
        conflict: JSON.stringify({ ...was!, open: false, files, at: this.#now() } satisfies KitConflict),
        ...SHARE_LEASE_CLEARED,
      });
      // Success after launch: the kit's fixes did not end the conflict (and the merge failure rate counts it).
      this.#event(plan.id, share.id, l.member.id, "merge_conflict_gave_up", JSON.stringify({ repo: share.repo_name, rounds: was!.round, files }));
      this.#event(plan.id, share.id, l.member.id, "merge_failed", reason);
      return { ok: true as const, fixing: false };
    }
    const conflict: KitConflict = { round, open: true, with: this.#mergedFirst(share, commits), files, at: this.#now() };
    if (plan.state === "done") this.#advancePlan(plan, null, "reopened", { state: "running" }, share.repo_name);
    this.#setShare(share, {
      stage: "building", waiting_on: "office", turn: share.turn + 1, cause: "retry", merge: null, failure: null,
      conflict: JSON.stringify(conflict), heartbeat_at: this.#now(), ...(share.running === null ? {} : { running: 0 }),
    });
    // Success after launch: which round, and the plan merged before it (null: not a kit plan's merge).
    this.#event(plan.id, share.id, l.member.id, "merge_conflict_fix", JSON.stringify({ repo: share.repo_name, round, story: conflict.with?.planId ?? null, files }));
    return { ok: true as const, fixing: true };
  }
  /**
   * E7: the other plan whose merge into the share's repo the conflict is with: of the base commits that changed the
   * conflicting files (newest first), the first that is a kit plan's merge commit there.
   */
  #mergedFirst(share: ShareRow, commits: string[]): KitConflict["with"] {
    if (!commits.length) return null;
    const merged = new Map(
      this.#all<{ plan_id: string; title: string; c: string }>(
        `SELECT s.plan_id,p.title,json_extract(s.merge,'$.mergeCommit') c FROM hub_kit_shares s JOIN hub_kit_plans p ON p.id=s.plan_id
         WHERE s.repo_id=? AND s.plan_id<>? AND json_extract(s.merge,'$.state')='merged'`,
        share.repo_id, share.plan_id,
      ).map((m) => [m.c, { planId: m.plan_id, title: m.title }]),
    );
    for (const c of commits) {
      const found = merged.get(c);
      if (found) return found;
    }
    return null;
  }
}
