import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { transaction } from "../core/approvals.ts";
import { hashStory } from "../core/story-hash.ts";
import { HubError, type Link, type Member } from "./store.ts";
import { OLD_STORY_MESSAGE, OLD_WAY } from "./old-way.ts";
import { taskColumn, type BoardColumn } from "./board.ts";
import type { TrackerPresetImages } from "./tracker-presets.ts";
import { TrackerSettings } from "./tracker-store.ts";
import {
  HELD_AFTER_MS,
  LIMITS,
  StoryGraphError,
  COMMIT,
  VERIFY_NODE_ID,
  isBaseBranchName,
  isObject,
  prUrlOf,
  storyBaseBranch,
  taskBranch,
  validateGraph,
  validateStoryVerify,
  type ExistingNode,
  type GraphInput,
  type StoryState,
  type TaskState,
  type TaskViewState,
  type VerifyCheck,
} from "./story-protocol.ts";

export type PublishedTask = { nodeId: string; taskId: string; number: number };
export type ProjectView = {
  id: string;
  name: string;
  createdBy: { id: string; name: string };
  repos: { id: string; name: string; baseBranch: string }[];
  openStories: number;
};
export type BoardCard = {
  taskId: string;
  storyId: string;
  number: number;
  title: string;
  kind: "work" | "verify";
  repo: { id: string; name: string } | null;
  state: TaskViewState;
  stage: string | null;
  column: BoardColumn;
  columnAt: number;
  assignee: { id: string; name: string } | null;
  failure: string | null;
  heartbeatAt: number | null;
  /**
   * The Task row's `updated_at`: a state change moves it, and so does a heartbeat (`heartbeat()`). A failed Task gets no
   * heartbeat, so for it this is since when it waits; it is not a reliable since-time for a claimed or held Task.
   */
  stateAt: number;
};
export type BoardStory = {
  id: string;
  number: number;
  title: string;
  state: StoryState;
  risk: "normal" | "high";
  pl: { id: string; name: string };
  cards: BoardCard[];
  /** Merged cards beyond the newest BOARD_DONE_MAX that `cards` leaves out. */
  doneMore: number;
  /** When the Story last changed; for a done Story, when it finished (the Story board sorts 완료 by it). */
  updatedAt: number;
  /** A done Story's finish time (see `storyFinishedAt`); null in any other state. */
  finishedAt: number | null;
  /**
   * A done Story that finished DONE_SHOWN_MS or longer ago by the board's clock: the 완료 column leaves it out and the
   * archive (`archivedStories`) lists it. False in any other state.
   */
  archived: boolean;
  /**
   * E10: the PL approved its result and the PL's Office merges each repo (승인 대기 with an approval, the same rows
   * `team finish` and the PL Office's inbox read), so it no longer waits for the PL.
   */
  merging: boolean;
};
export type BoardProject = { project: ProjectView; stories: BoardStory[] };
/**
 * kit-plans-done-archive: a finished kit plan or old-way Story stays on the board's 완료 column (a kit plan also on
 * /me) for this long after it finished; from then on the archive page lists it. One constant for both stores.
 */
export const DONE_SHOWN_MS = 7 * 24 * 60 * 60 * 1000;
/** Whether something that finished at `finishedAt` belongs in the archive at `now`: DONE_SHOWN_MS or longer ago. */
export const doneArchived = (finishedAt: number, now: number): boolean => finishedAt <= now - DONE_SHOWN_MS;
/** The archive's old-way Stories as `s` (`archivedStories`): done at or before the cutoff `?` (now - DONE_SHOWN_MS). */
const ARCHIVED_STORIES = `FROM hub_stories s JOIN hub_projects j ON j.id=s.project_id JOIN hub_members m ON m.id=s.pl_member_id
       WHERE s.state='done' AND s.updated_at<=?`;
/**
 * When a done Story finished: its `updated_at`. Every write of `hub_stories.updated_at` also sets the state, and
 * nothing writes a done Story's row unless it leaves done, so on a done row it is the moment it became done (the same
 * time as its `completed` event in `hub_task_events`). Null in any other state.
 */
const storyFinishedAt = (s: { state: StoryState; updated_at: number }): number | null => (s.state === "done" ? s.updated_at : null);
/** An old-way Story in the archive (E7): done DONE_SHOWN_MS or longer ago. */
export type ArchivedStory = {
  id: string;
  number: number;
  title: string;
  project: { id: string; name: string };
  pl: { id: string; name: string };
  finishedAt: number;
};
/** A Story row as the boards read it; `approved` is 1 while its result approval stands (hub_story_finish). */
type BoardStoryRow = { id: string; number: number; title: string; state: StoryState; risk: "normal" | "high"; pl_member_id: string; pl_name: string; updated_at: number; approved: number };
/** The board shows this many of a Story's newest merged cards. */
export const BOARD_DONE_MAX = 5;
export type StorySummary = {
  id: string;
  number: number;
  title: string;
  state: StoryState;
  pl: { id: string; name: string };
  merged: number;
  total: number;
  held: number;
  failed: number;
};
export type TaskView = {
  id: string;
  nodeId: string;
  number: number;
  kind: "work" | "verify";
  repo: { id: string; name: string } | null;
  title: string;
  spec: string;
  files: string[];
  state: TaskViewState;
  deps: number[];
  assignee: { id: string; name: string } | null;
  heartbeatAt: number | null;
  stage: string | null;
  /** True while this Task holds its (Story, repo) merge lock, so the PL sees it before releasing. */
  mergeLock: boolean;
  branch: string | null;
  prUrl: string | null;
  mergeCommit: string | null;
  summary: string | null;
  assumptions: string[];
  failure: string | null;
  memo: string | null;
};
export type StoryView = {
  id: string;
  number: number;
  projectId: string;
  title: string;
  body: string;
  risk: "normal" | "high";
  state: StoryState;
  pl: { id: string; name: string };
  isPl: boolean;
  branches: { repoId: string; repoName: string; baseBranch: string; storyBase: string }[];
  tasks: TaskView[];
  createdAt: number;
};
/** The local approval behind an uploaded Story, for its page. */
export type StoryUpload = { macName: string; at: number; storyHash: string };
/** One repo's merge of its Story base into the base branch (D48): a PR the PL Office opened, handed to a person, or merged. */
export type FinishRepo = {
  state: "opened" | "handed" | "merged";
  prNumber: number;
  prUrl: string;
  mergeCommit: string | null;
  reason: string | null;
};
/**
 * The result approval of a Story: the PL's local one from the current Mac, bound to the record's hash (D48), or the PL's
 * web one (`via: "web"`, `by` the PL's name), whose hash binds the Story, fingerprint, commits and PL (D49).
 */
export type FinishApproval = { macName: string; at: number; recordHash: string; via?: "web"; by?: string };
/** What the PL's 결과 승인 card on the Story page binds and shows (D49); `verified` null offers 다시 검증. */
export type ApprovalCard = {
  fingerprint: string;
  verified: Record<string, string> | null;
  checks: Record<string, VerifyCheck[]>;
  /** Each Story repo's remote as the Hub keeps it (host/path, lower case). */
  remotes: Record<string, string>;
};
/** What the PL's `team finish` and Office read of a Story to approve and merge (D48). */
export type FinishView = {
  storyId: string;
  number: number;
  title: string;
  state: StoryState;
  fingerprint: string;
  summary: string | null;
  branches: { repoId: string; repoName: string; baseBranch: string; storyBase: string }[];
  /** Each repo's Story checks ({repoId: checks}), run again when a moved base branch is merged in before the merge. */
  checks: Record<string, VerifyCheck[]>;
  /** The commit each repo's Story check ran on ({repoId: commit}), from the last passed check; null without one. */
  verified: Record<string, string> | null;
  approval: FinishApproval | null;
  repos: Record<string, FinishRepo>;
  problem: FinishProblem | null;
  /** Open Story PRs whose approval ended: the PL Office closes them. */
  withdrawn: WithdrawnPr[];
};
/** What the PL Office reports while it merges an approved Story (D48). */
export type FinishReport =
  | { kind: "repo"; repoId: string; state: FinishRepo["state"]; prNumber: number; prUrl: string; mergeCommit: string | null; reason: string | null }
  | { kind: "closed"; repoId: string; prNumber: number }
  | { kind: "reverify"; reason: string }
  | { kind: "failed"; reason: string }
  | { kind: "done" }
  /** A merge that keeps failing (gh login, network): its reason, shown on the Story page until a step succeeds. */
  | { kind: "problem"; reason: string }
  /** A withdrawn PR the PL Office closed on GitHub: the Hub forgets it. */
  | { kind: "withdrawn"; repoId: string; prNumber: number };
/** Why the PL Office's merge of an approved Story is stuck, and since when. */
export type FinishProblem = { reason: string; at: number };
/**
 * A Story PR that was open, not merged, when its approval ended (Tasks added, checked again, a failed re-check, the
 * Story cancelled): it follows the Story base, so a person could still merge unchecked work into the base branch.
 * The PL Office closes it (review 2 of U55).
 */
export type WithdrawnPr = { repoId: string; prNumber: number; prUrl: string };
/**
 * D50: a PR into a repo's dev branch from a branch at one verified commit (`commit`), opened by the PL Office for the
 * PL's QA on dev; people review and merge it. `head` is the PR's head now: another commit when a person resolved a
 * conflict on it.
 */
export type DevPr = { state: "opened" | "merged" | "closed"; prNumber: number; prUrl: string; commit: string; head: string; mergeCommit: string | null };
/** The PR into dev that reverts a merged dev PR (D50). */
export type RevertPr = { state: "opened" | "merged" | "closed"; prNumber: number; prUrl: string };
/** One Story repo's dev QA as the PL Office reads it (D50): what the PL asked for (`want`) and the PRs so far. */
export type DevRepo = {
  repoId: string;
  repoName: string;
  baseBranch: string;
  storyBase: string;
  devBranch: string | null;
  want: "dev" | "revert" | null;
  /** The verified commit the PL asked to open a dev PR of. */
  wantCommit: string | null;
  dev: DevPr | null;
  /** Every dev PR of this Story merged into dev, oldest first: a revert reverts them all (review 1 of U57). */
  merged: { prNumber: number; mergeCommit: string; head: string }[];
  revert: RevertPr | null;
  /** Why the last request could not be done, until the next one. */
  reason: string | null;
};
/** The dev section of a Story page (D50): each repo with a dev branch or a dev record, and what the viewer may press. */
export type DevCardRepo = DevRepo & { verified: string | null; canOpen: boolean; canRevert: boolean };
export type DevCard = { repos: DevCardRepo[] };
export type DevView = { storyId: string; number: number; title: string; state: StoryState; repos: DevRepo[] };
/** What the PL Office reports about a Story's dev PRs (D50). */
export type DevReport =
  | ({ kind: "dev"; repoId: string } & DevPr)
  | ({ kind: "revert"; repoId: string } & RevertPr)
  | { kind: "failed"; repoId: string; reason: string };
type FinishRow = {
  verified: Record<string, string> | null;
  /** `macId` is null for a web approval (D49). */
  approval: (FinishApproval & { macId: string | null }) | null;
  repos: Record<string, FinishRepo>;
  problem: FinishProblem | null;
  withdrawn: WithdrawnPr[];
};
export type UploadResult = { storyId: string; number: number; state: StoryState; already: boolean; bases: Record<string, string> };
type UploadRow = { story_id: string; mac_id: string; mac_name: string; story_hash: string; bases: string; created_at: number };
/** What an Office gets when it takes a Task. The verification Task has no repo, branch, files or spec of its own. */
export type ClaimedTask = {
  taskId: string;
  claimId: string;
  kind: "work" | "verify";
  number: number;
  title: string;
  spec: string;
  files: string[];
  /** A work Task's own checks; for the verification Task, every Story check flattened. */
  verify: VerifyCheck[];
  /** The Story checks by repo (empty for a work Task); `verify` alone cannot say which repo a check belongs to. */
  storyVerify: { repoId: string; checks: VerifyCheck[] }[];
  repoId: string | null;
  branch: string | null;
  story: {
    id: string;
    number: number;
    title: string;
    body: string;
    risk: "normal" | "high";
    /** `repoName` is added for the Story check's summary (D47); a Hub before it sends none. */
    branches: { repoId: string; repoName?: string; baseBranch: string; storyBase: string }[];
  };
  /** Merged ancestors of this Task in the same Story, by number. */
  upstream: { number: number; title: string; summary: string | null; assumptions: string[] }[];
  lastFailure: { reason: string; memo: string | null } | null;
};
/** The Task a member already holds, named for a claim that found nothing to give because of it. */
export type OpenTaskRef = {
  storyNumber: number;
  taskNumber: number;
  /** Null for a Story verification Task, which has no repo. */
  repoName: string | null;
  state: "claimed" | "failed";
};
/** Who acts on the board from the web or from a link: a Link has the same shape. */
export type Actor = { member: Member };
/**
 * Whether the member may pick a Task on the web now. `no`: not a ready work Task of an open Story in the member's
 * repo; `not-linked`: the member's Office is not taking that repo now; `busy`: the member holds an open Task; `auto-on`: automatic work
 * gives it anyway, so the screen shows no button.
 */
export type PickState = "yes" | "auto-on" | "not-linked" | "busy" | "no";
export type WorkCard = {
  taskId: string;
  number: number;
  kind: "work" | "verify";
  title: string;
  repo: { id: string; name: string } | null;
  story: { id: string; number: number; title: string };
  state: TaskViewState;
  stage: string | null;
  assignee: { id: string; name: string } | null;
  prUrl: string | null;
  failure: string | null;
  heartbeatAt: number | null;
  updatedAt: number;
  /** Judged on the ready list only; every other card says `no`. */
  pick: PickState;
};
export type MemberWork = { autoWork: boolean; open: WorkCard | null; ready: WorkCard[]; led: WorkCard[]; done: WorkCard[] };
/** Whether the member may rerun a Task on the web now: `not-linked` is the assignee of a failed work Task whose repo their Mac is not taking now. */
export type RerunState = "yes" | "not-linked" | "no";
/** Whether the PL or an admin may cancel a work Task on the web now: `locked` while it holds the merge lock (release it first). */
export type CancelState = "yes" | "locked" | "no";
/** Which buttons the web shows for one Task, by the same rules the actions check. */
export type TaskActions = { pick: PickState; rerun: RerunState; release: boolean; cancel: CancelState };
export type StoryInbox = {
  mine: { taskId: string; claimId: string; storyId: string; state: "claimed" | "failed" } | null;
  alerts: { taskId: string; storyId: string; number: number; state: "held" | "failed" }[];
  verifyReady: string[];
  /** Stories the member leads that are locally approved and wait for the PL Office's merge (D48). */
  finishReady: string[];
  /** Stories the member leads with a dev PR to open or revert, or one still open to follow (D50). */
  devReady: string[];
};

type Arg = string | number | null;
type ProjectRow = { id: string; name: string; created_by: string; created_at: number };
type StoryRow = {
  id: string;
  project_id: string;
  number: number;
  title: string;
  body: string;
  risk: "normal" | "high";
  pl_member_id: string;
  graph: string;
  fingerprint: string;
  story_verify: string;
  state: StoryState;
  created_at: number;
};
type TaskRow = {
  id: string;
  story_id: string;
  node_id: string;
  number: number;
  kind: "work" | "verify";
  repo_id: string | null;
  title: string;
  spec: string;
  files: string;
  verify: string;
  state: TaskState;
  claimed_by: string | null;
  claim_id: string | null;
  heartbeat_at: number | null;
  stage: string | null;
  merge_lock: number;
  /**
   * Who was last granted the merge lock, under which claim. Kept through a PL release so a late merged report still
   * counts; forgotten when that claim gives the lock up itself (unlock, failed report), on merged and on cancel.
   */
  lock_member: string | null;
  lock_claim: string | null;
  pr_url: string | null;
  merge_commit: string | null;
  summary: string | null;
  assumptions: string | null;
  failure: string | null;
  memo: string | null;
  updated_at: number;
};
/** A Task with what a web card names besides it: its Story, repo and assignee. */
type CardRow = TaskRow & { story_number: number; story_title: string; repo_name: string | null; assignee_name: string | null };
const CARD_SELECT = `SELECT t.*,s.number story_number,s.title story_title,r.name repo_name,m.name assignee_name
  FROM hub_story_tasks t JOIN hub_stories s ON s.id=t.story_id
  LEFT JOIN hub_repos r ON r.id=t.repo_id LEFT JOIN hub_members m ON m.id=t.claimed_by`;
/** A web pick or rerun in a repo the member's Office is not taking now (off, locked, the lane not ready, no link here). */
const NOT_LINKED_MESSAGE = "내 Mac이 지금 이 레포의 일을 가져갈 수 없습니다. 내 Mac 화면에서 꺼짐·잠김이 아닌지, 이 레포가 연결돼 있는지 확인하세요.";
/** Why a web pick is refused, in the order the checks run, with the status and message the web shows. */
const PICK_REFUSALS = {
  STATE: [409, "지금 받을 수 있는 Task가 아닙니다. 화면을 새로 고쳐 상태를 확인하세요."],
  OLD_WAY: [409, OLD_STORY_MESSAGE],
  FORBIDDEN: [403, "이 레포의 담당자만 받을 수 있습니다."],
  BUSY: [409, "이미 맡은 Task가 있습니다. 그 Task가 끝나거나 PL이 풀어 준 뒤 고르세요."],
  NOT_LINKED: [409, NOT_LINKED_MESSAGE],
} as const;
type PickBlock = keyof typeof PICK_REFUSALS;
/** Why a web rerun is refused, in the order the checks run, with the code, status and message the web shows. */
const RERUN_REFUSALS = {
  VERIFY: ["STATE", 409, "Story 검증은 PL의 Office가 다시 합니다."],
  STATE: ["STATE", 409, "실패한 Task만 다시 시도할 수 있습니다. 화면을 새로 고쳐 확인하세요."],
  FORBIDDEN: ["FORBIDDEN", 403, "내가 맡은 Task만 다시 시도할 수 있습니다."],
  NOT_LINKED: ["NOT_LINKED", 409, NOT_LINKED_MESSAGE],
} as const;
type RerunBlock = keyof typeof RERUN_REFUSALS;

const KEY_MAX = 100;
/** The Story hash (`hashStory`, sha256 hex) and a git commit id, as an upload sends them. */
const STORY_HASH = /^[0-9a-f]{64}$/;
export const NOT_YOUR_MAC_MESSAGE = "이 Mac은 지금 연결된 내 Mac이 아닙니다. 지금 연결된 Mac에서 다시 실행하세요.";
/** The web's lists: ready Tasks in claim order, and the member's latest merges. */
const READY_LIST_MAX = 50;
const DONE_LIST_MAX = 20;
const VERIFY_TITLE = "Story 검증";
const STAGES: readonly string[] = ["build", "review", "verify", "merge"];
/**
 * SET fragment (binds the claim id twice): forgets the recorded lock holder when it is this claim. A claim that
 * gives its lock up is not the "last lock holder" whose late merged report counts; another claim's record stays.
 */
/** WHERE fragment on a Story aliased `s`: the old-way stop does not hold it (`stopOldWay`). */
const NOT_OLD_WAY = "NOT EXISTS (SELECT 1 FROM hub_old_way_stories o WHERE o.story_id=s.id)";
const FORGET_OWN_LOCK =
  "lock_member=CASE WHEN lock_claim=? THEN NULL ELSE lock_member END,lock_claim=CASE WHEN lock_claim=? THEN NULL ELSE lock_claim END";

/**
 * Tables of the team Story board. `hub_members`, `hub_repos` and `hub_macs` come from HubStore, so it must run first
 * on the same db. Numbers (`hub_seq`) are one sequence shared by Stories and Tasks. A member without a
 * `hub_work_settings` row works automatically. `hub_story_uploads` is the local approval of a Story the PL's Mac
 * uploaded (the Mac and its name then, the Story hash, when) and the Story base commits, one per repo.
 * `hub_old_way_since` is when the Hub first ran kit plans, and `hub_old_way_stories` the Stories it stopped then (D8).
 */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS hub_seq(id INTEGER PRIMARY KEY CHECK(id=1),next INTEGER NOT NULL);
INSERT OR IGNORE INTO hub_seq(id,next) VALUES (1,1);
CREATE TABLE IF NOT EXISTS hub_projects(id TEXT PRIMARY KEY,name TEXT NOT NULL,created_by TEXT NOT NULL REFERENCES hub_members(id),created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS hub_project_repos(project_id TEXT NOT NULL REFERENCES hub_projects(id),repo_id TEXT NOT NULL REFERENCES hub_repos(id),base_branch TEXT NOT NULL,PRIMARY KEY(project_id,repo_id));
CREATE TABLE IF NOT EXISTS hub_stories(id TEXT PRIMARY KEY,project_id TEXT NOT NULL REFERENCES hub_projects(id),number INTEGER NOT NULL UNIQUE,title TEXT NOT NULL,body TEXT NOT NULL,risk TEXT NOT NULL CHECK(risk IN ('normal','high')),pl_member_id TEXT NOT NULL REFERENCES hub_members(id),create_key TEXT NOT NULL,graph TEXT NOT NULL,fingerprint TEXT NOT NULL,story_verify TEXT NOT NULL,published TEXT NOT NULL,state TEXT NOT NULL CHECK(state IN ('draft','open','verifying','awaiting_g4','done','cancelled')),created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,UNIQUE(pl_member_id,create_key));
CREATE TABLE IF NOT EXISTS hub_story_tasks(id TEXT PRIMARY KEY,story_id TEXT NOT NULL REFERENCES hub_stories(id),node_id TEXT NOT NULL,number INTEGER NOT NULL UNIQUE,kind TEXT NOT NULL CHECK(kind IN ('work','verify')),repo_id TEXT REFERENCES hub_repos(id),title TEXT NOT NULL,spec TEXT NOT NULL,files TEXT NOT NULL,verify TEXT NOT NULL,state TEXT NOT NULL CHECK(state IN ('waiting','ready','claimed','failed','merged','passed','cancelled')),claimed_by TEXT REFERENCES hub_members(id),claim_id TEXT,claimed_at INTEGER,heartbeat_at INTEGER,stage TEXT,merge_lock INTEGER NOT NULL DEFAULT 0,column_at INTEGER,column_key TEXT,lock_member TEXT REFERENCES hub_members(id),lock_claim TEXT,pr_url TEXT,merge_commit TEXT,summary TEXT,assumptions TEXT,failure TEXT,memo TEXT,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,UNIQUE(story_id,node_id));
CREATE UNIQUE INDEX IF NOT EXISTS hub_one_open_task ON hub_story_tasks(claimed_by) WHERE state IN ('claimed','failed');
CREATE UNIQUE INDEX IF NOT EXISTS hub_one_merge_lock ON hub_story_tasks(story_id,repo_id) WHERE merge_lock=1;
CREATE TABLE IF NOT EXISTS hub_task_deps(task_id TEXT NOT NULL REFERENCES hub_story_tasks(id),dep_id TEXT NOT NULL REFERENCES hub_story_tasks(id),PRIMARY KEY(task_id,dep_id));
CREATE TABLE IF NOT EXISTS hub_story_appends(story_id TEXT NOT NULL REFERENCES hub_stories(id),create_key TEXT NOT NULL,result TEXT NOT NULL,created_at INTEGER NOT NULL,PRIMARY KEY(story_id,create_key));
CREATE TABLE IF NOT EXISTS hub_task_events(id INTEGER PRIMARY KEY AUTOINCREMENT,story_id TEXT NOT NULL REFERENCES hub_stories(id),task_id TEXT REFERENCES hub_story_tasks(id),member_id TEXT REFERENCES hub_members(id),kind TEXT NOT NULL,detail TEXT,at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS hub_work_settings(member_id TEXT PRIMARY KEY REFERENCES hub_members(id),auto_work INTEGER NOT NULL CHECK(auto_work IN (0,1)),updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS hub_story_uploads(story_id TEXT PRIMARY KEY REFERENCES hub_stories(id),mac_id TEXT NOT NULL REFERENCES hub_macs(id),mac_name TEXT NOT NULL,story_hash TEXT NOT NULL,bases TEXT NOT NULL,created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS hub_story_finish(story_id TEXT PRIMARY KEY REFERENCES hub_stories(id),verified TEXT,approval TEXT,repos TEXT NOT NULL,problem TEXT,withdrawn TEXT NOT NULL DEFAULT '[]',updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS hub_story_dev(story_id TEXT NOT NULL REFERENCES hub_stories(id),repo_id TEXT NOT NULL REFERENCES hub_repos(id),want TEXT CHECK(want IN ('dev','revert')),want_commit TEXT,dev TEXT,merged TEXT NOT NULL DEFAULT '[]',revert TEXT,reason TEXT,updated_at INTEGER NOT NULL,PRIMARY KEY(story_id,repo_id));
CREATE TABLE IF NOT EXISTS hub_old_way_since(id INTEGER PRIMARY KEY CHECK(id=1),at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS hub_old_way_stories(story_id TEXT PRIMARY KEY REFERENCES hub_stories(id),at INTEGER NOT NULL);
`;

function fail(code: string, status: number, message: string): never {
  throw new HubError(code, status, message);
}
/**
 * Story base commits ({repoId: commit}) merged into `stored`, each of `names`' repos (id → name) once: the same commit
 * again is nothing, another is BASES_CHANGED (409, naming the repo, then `changedSuffix`). A non-object, a repo not in
 * `names` or a commit that is not 40 hex characters is INVALID (400) with the caller's `invalid` message. `stored` itself
 * is left alone; `added` is the repo ids the merge took. Shared by a plan's heartbeat and an uploaded Story's bases.
 */
export function mergeBases(
  stored: Readonly<Record<string, string>>,
  bases: unknown,
  names: ReadonlyMap<string, string>,
  o: { invalid: string; changedSuffix?: string },
): { stored: Record<string, string>; added: string[] } {
  if (!isObject(bases) || !Object.entries(bases).every(([id, sha]) => names.has(id) && typeof sha === "string" && COMMIT.test(sha)))
    fail("INVALID", 400, o.invalid);
  const merged = { ...stored };
  const added: string[] = [];
  for (const [id, sha] of Object.entries(bases as Record<string, string>)) {
    if (!Object.hasOwn(merged, id)) {
      merged[id] = sha;
      added.push(id);
    } else if (merged[id] !== sha)
      fail("BASES_CHANGED", 409, `레포 ${names.get(id)}의 Story base 커밋은 이미 다른 커밋으로 적혀 있어 바꿀 수 없습니다.${o.changedSuffix ?? ""}`);
  }
  return { stored: merged, added };
}
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const finished = (state: TaskState) => state === "merged" || state === "cancelled";
/** Stored states a Task cannot be cancelled from. */
const ENDED: readonly TaskState[] = ["merged", "passed", "cancelled"];
/** Held or failed: what the PL is alerted to and may release. */
const stuck = (shown: TaskViewState): shown is "held" | "failed" => shown === "held" || shown === "failed";
const notYours = (): never => fail("NOT_YOURS", 409, "이제 이 Office의 Task가 아닙니다.");

/** The Story graph checks throw their own error type; callers of the hub see a 400. */
function graphChecked<T>(run: () => T): T {
  try {
    return run();
  } catch (error) {
    if (error instanceof StoryGraphError) throw new HubError(error.code, 400, error.message);
    throw error;
  }
}

/** Object keys sorted at every depth, so equal graphs always serialize alike. */
function sortedJson(value: unknown): string {
  return JSON.stringify(value, (_key, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => compare(a, b)))
      : v,
  );
}
type StoryVerify = { repoId: string; checks: VerifyCheck[] }[];
/**
 * sha256 of what Story G1 approves: the graph with nodes and edges in id order, and the Story verification in
 * repo order. The same Story gives the same fingerprint however it was sent; check order within a list counts.
 */
function fingerprintOf(graph: GraphInput, storyVerify: StoryVerify): string {
  const nodes = [...graph.nodes].sort((a, b) => compare(a.id, b.id));
  const edges = [...graph.edges].sort((a, b) => compare(a.from, b.from) || compare(a.to, b.to));
  const verify = [...storyVerify].sort((a, b) => compare(a.repoId, b.repoId));
  return createHash("sha256").update(sortedJson({ nodes, edges, storyVerify: verify })).digest("hex");
}

function keyOf(key: unknown): string {
  if (typeof key !== "string" || key.length < 1 || key.length > KEY_MAX || /[\u0000-\u001f\u007f]/.test(key))
    fail("INVALID", 400, `키는 제어 문자 없이 1~${KEY_MAX}자여야 합니다.`);
  return key;
}

const withinText = (value: unknown, max: number): value is string => typeof value === "string" && value.length <= max;

/** Decision lines are trimmed and empty ones dropped before the line count and length limits apply. */
function decisionLinesOf(value: unknown): string[] {
  const lines = Array.isArray(value) && value.every((v) => typeof v === "string")
    ? (value as string[]).map((v) => v.trim()).filter(Boolean)
    : null;
  if (!lines || lines.length > LIMITS.decisionLines || lines.some((v) => v.length > LIMITS.decisionLineMax))
    fail("INVALID", 400, `판단 기록은 문자열 ${LIMITS.decisionLines}줄 이하, 한 줄 ${LIMITS.decisionLineMax}자 이하여야 합니다.`);
  return lines as string[];
}

/** Every permission and state rule of the team Story board lives here, next to the tables it guards. */
export class StoryBoard {
  #db: DatabaseSync;
  #now: () => number;
  /** tracker-records-kit-plans T1: the Hub's 작업 기록 settings, on the same db (its guides are per project). */
  readonly tracker: TrackerSettings;
  /** The board's clock (my-turn-on-hub E1: how long 확인할 것's items waited is said by it). */
  clock(): number {
    return this.#now();
  }
  constructor(db: DatabaseSync, now: () => number = Date.now, o: { trackerImages?: TrackerPresetImages } = {}) {
    this.#db = db;
    this.#now = now;
    db.exec(SCHEMA);
    this.#migrate();
    this.tracker = new TrackerSettings(db, now, o.trackerImages);
  }
  /**
   * Board column columns for hubs made before them; idempotent. A Task that already exists gets the time it was
   * claimed (or created) as the time it entered its column, the best the stored rows can say.
   */
  #migrate() {
    const have = new Set((this.#db.prepare("PRAGMA table_info(hub_story_tasks)").all() as { name: string }[]).map((c) => c.name));
    if (!have.has("column_at")) this.#db.exec("ALTER TABLE hub_story_tasks ADD COLUMN column_at INTEGER");
    if (!have.has("column_key")) this.#db.exec("ALTER TABLE hub_story_tasks ADD COLUMN column_key TEXT");
    // D50: HubStore adds it too; a board made on a database HubStore has not migrated yet still reads it.
    const repoColumns = new Set((this.#db.prepare("PRAGMA table_info(hub_repos)").all() as { name: string }[]).map((c) => c.name));
    if (repoColumns.size && !repoColumns.has("dev_branch")) this.#db.exec("ALTER TABLE hub_repos ADD COLUMN dev_branch TEXT");
    const rows = this.#all<{ id: string; state: TaskState; stage: string | null }>(
      "SELECT id,state,stage FROM hub_story_tasks WHERE column_key IS NULL",
    );
    for (const r of rows)
      this.#run(
        "UPDATE hub_story_tasks SET column_key=?,column_at=COALESCE(claimed_at,created_at) WHERE id=?",
        taskColumn(r.state, r.stage), r.id,
      );
  }
  #get<T>(sql: string, ...args: Arg[]) {
    const row = this.#db.prepare(sql).get(...args);
    return row ? ({ ...row } as T) : undefined;
  }
  #all<T>(sql: string, ...args: Arg[]) {
    return this.#db.prepare(sql).all(...args).map((row) => ({ ...row }) as T);
  }
  /**
   * A failed Task has no stage left (the report clears it) but stays in the column it stopped in: its stored
   * column when that is doing or review, else doing. Every other state follows `taskColumn`.
   */
  #columnOf(t: { state: TaskState; stage: string | null; column_key: string | null }): BoardColumn {
    if (t.state !== "failed") return taskColumn(t.state, t.stage);
    return t.column_key === "review" || t.column_key === "doing" ? t.column_key : "doing";
  }
  /**
   * Stamps `column_at` only when the Task's board column differs from the one stored. Every write of a Task's
   * state or stage calls this after it. `held` is not stored: it is the claimed state, so the column follows the stage.
   */
  #touchColumn(taskId: string) {
    const t = this.#get<{ state: TaskState; stage: string | null; column_key: string | null }>(
      "SELECT state,stage,column_key FROM hub_story_tasks WHERE id=?", taskId,
    );
    if (!t) return;
    const column = this.#columnOf(t);
    if (t.column_key !== column)
      this.#run("UPDATE hub_story_tasks SET column_key=?,column_at=? WHERE id=?", column, this.#now(), taskId);
  }
  #run(sql: string, ...args: Arg[]) {
    this.#db.prepare(sql).run(...args);
  }

  #project(id: unknown) {
    const row = typeof id === "string" ? this.#get<ProjectRow>("SELECT * FROM hub_projects WHERE id=?", id) : undefined;
    return row ?? fail("NOT_FOUND", 404, "프로젝트를 찾을 수 없습니다.");
  }
  #story(id: unknown) {
    const row = typeof id === "string" ? this.#get<StoryRow>("SELECT * FROM hub_stories WHERE id=?", id) : undefined;
    return row ?? fail("NOT_FOUND", 404, "Story를 찾을 수 없습니다.");
  }
  #assertPl(a: Actor, story: StoryRow) {
    if (story.pl_member_id !== a.member.id) fail("FORBIDDEN", 403, "Story를 올린 PL만 할 수 있습니다.");
  }
  /** Recovery when the PL is gone: a hub admin may also release and cancel, nothing else. */
  #plOrAdmin(a: Actor, story: StoryRow) {
    return story.pl_member_id === a.member.id || a.member.admin;
  }
  #assertPlOrAdmin(a: Actor, story: StoryRow) {
    if (!this.#plOrAdmin(a, story)) fail("FORBIDDEN", 403, "Story를 올린 PL이나 허브 관리자만 할 수 있습니다.");
  }
  #repoExists(id: string) {
    return !!this.#get("SELECT 1 FROM hub_repos WHERE id=?", id);
  }
  /** Hub-wide sequence shared by Stories and Tasks; callers are inside a transaction. */
  #next(): number {
    const { next } = this.#get<{ next: number }>("SELECT next FROM hub_seq WHERE id=1")!;
    this.#run("UPDATE hub_seq SET next=? WHERE id=1", next + 1);
    return next;
  }
  #event(storyId: string, taskId: string | null, memberId: string | null, kind: string, detail: string | null = null) {
    this.#run(
      "INSERT INTO hub_task_events(story_id,task_id,member_id,kind,detail,at) VALUES (?,?,?,?,?,?)",
      storyId, taskId, memberId, kind, detail, this.#now(),
    );
  }
  /** A claimed Task whose heartbeat is older than HELD_AFTER_MS is shown as held; the stored state stays `claimed`. */
  #viewState(row: { state: TaskState; heartbeat_at: number | null }): TaskViewState {
    return row.state === "claimed" && row.heartbeat_at !== null && this.#now() - row.heartbeat_at > HELD_AFTER_MS
      ? "held"
      : row.state;
  }

  /**
   * The one place that decides which Tasks are ready. A work Task is ready when all its dependencies are
   * merged or cancelled; the verification Task also needs at least one merged work Task. Only waiting/ready
   * Tasks move, and nothing moves while the Story is a draft or cancelled. Returns the newly ready numbers.
   */
  #recompute(storyId: string): number[] {
    const story = this.#get<{ state: StoryState }>("SELECT state FROM hub_stories WHERE id=?", storyId);
    if (!story || story.state === "draft" || story.state === "cancelled") return [];
    const tasks = this.#all<{ id: string; number: number; kind: "work" | "verify"; state: TaskState }>(
      "SELECT id,number,kind,state FROM hub_story_tasks WHERE story_id=? ORDER BY number",
      storyId,
    );
    const stateOf = new Map(tasks.map((t) => [t.id, t.state]));
    const depsOf = new Map<string, string[]>();
    for (const d of this.#all<{ task_id: string; dep_id: string }>(
      "SELECT d.task_id,d.dep_id FROM hub_task_deps d JOIN hub_story_tasks t ON t.id=d.task_id WHERE t.story_id=?",
      storyId,
    ))
      depsOf.set(d.task_id, [...(depsOf.get(d.task_id) ?? []), d.dep_id]);
    const anyMerged = tasks.some((t) => t.kind === "work" && t.state === "merged");
    const readied: number[] = [];
    for (const t of tasks) {
      if (t.state !== "waiting" && t.state !== "ready") continue;
      const deps = (depsOf.get(t.id) ?? []).every((dep) => finished(stateOf.get(dep) as TaskState));
      const next: TaskState = deps && (t.kind === "work" || anyMerged) ? "ready" : "waiting";
      if (next === t.state) continue;
      this.#run("UPDATE hub_story_tasks SET state=?,updated_at=? WHERE id=?", next, this.#now(), t.id);
      this.#touchColumn(t.id);
      if (next === "ready") {
        readied.push(t.number);
        this.#event(storyId, t.id, null, "ready");
      }
    }
    return readied;
  }

  #insertTask(
    storyId: string,
    t: { id: string; nodeId: string; number: number; kind: "work" | "verify"; repoId: string | null; title: string; spec: string; files: string[]; verify: VerifyCheck[] },
  ) {
    this.#run(
      `INSERT INTO hub_story_tasks(id,story_id,node_id,number,kind,repo_id,title,spec,files,verify,state,created_at,updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,'waiting',?,?)`,
      t.id, storyId, t.nodeId, t.number, t.kind, t.repoId, t.title, t.spec,
      JSON.stringify(t.files), JSON.stringify(t.verify), this.#now(), this.#now(),
    );
    this.#touchColumn(t.id);
  }
  #addDep(taskId: string, depId: string) {
    this.#run("INSERT OR IGNORE INTO hub_task_deps(task_id,dep_id) VALUES (?,?)", taskId, depId);
  }
  /** Caller is the PL or a hub admin and has checked the Task is unfinished. Releases the merge lock and the claim. */
  #cancel(storyId: string, taskId: string, memberId: string) {
    this.#run(
      "UPDATE hub_story_tasks SET state='cancelled',claimed_by=NULL,claim_id=NULL,merge_lock=0,lock_member=NULL,lock_claim=NULL,updated_at=? WHERE id=?",
      this.#now(), taskId,
    );
    this.#touchColumn(taskId);
    this.#event(storyId, taskId, memberId, "cancelled");
  }

  /**
   * `ownedOnly` (the web) takes only repos the member owns, unless they are a hub admin; the link route takes any
   * registered repo, as before.
   */
  createProject(
    a: Actor,
    name: string,
    repos: { repoId: string; baseBranch: string }[],
    o: { ownedOnly?: boolean } = {},
  ): { projectId: string } {
    return transaction(this.#db, () => {
      if (!Array.isArray(repos) || repos.length < 1) fail("INVALID", 400, "프로젝트에는 repo가 하나 이상 필요합니다.");
      for (const r of repos) {
        if (!r || typeof r.repoId !== "string") fail("INVALID", 400, "repoId가 필요합니다.");
        if (!this.#repoExists(r.repoId)) fail("NOT_FOUND", 404, "레포를 찾을 수 없습니다.");
        if (o.ownedOnly && !a.member.admin && !this.#owns(a.member.id, r.repoId))
          fail("FORBIDDEN", 403, "내가 담당자인 레포만 넣을 수 있습니다.");
      }
      const clean = typeof name === "string" ? name.trim() : "";
      if (clean.length < 1 || clean.length > LIMITS.projectNameMax)
        fail("INVALID", 400, `프로젝트 이름은 1~${LIMITS.projectNameMax}자로 적어주세요.`);
      if (new Set(repos.map((r) => r.repoId)).size !== repos.length) fail("INVALID", 400, "같은 repo를 두 번 넣을 수 없습니다.");
      if (!repos.every((r) => isBaseBranchName(r.baseBranch)))
        fail("INVALID", 400, "base 브랜치 이름을 확인해주세요(feature/story-로 시작하는 이름은 쓸 수 없습니다).");
      const id = randomUUID();
      this.#run("INSERT INTO hub_projects(id,name,created_by,created_at) VALUES (?,?,?,?)", id, clean, a.member.id, this.#now());
      for (const r of repos)
        this.#run("INSERT INTO hub_project_repos(project_id,repo_id,base_branch) VALUES (?,?,?)", id, r.repoId, r.baseBranch);
      return { projectId: id };
    });
  }

  addProjectRepo(l: Link, projectId: string, repoId: string, baseBranch: string): { ok: true } {
    return transaction(this.#db, () => {
      const project = this.#project(projectId);
      if (project.created_by !== l.member.id && !l.member.admin)
        fail("FORBIDDEN", 403, "프로젝트를 만든 사람이나 관리자만 repo를 추가할 수 있습니다.");
      if (typeof repoId !== "string" || !this.#repoExists(repoId)) fail("NOT_FOUND", 404, "레포를 찾을 수 없습니다.");
      if (this.#get("SELECT 1 FROM hub_project_repos WHERE project_id=? AND repo_id=?", project.id, repoId))
        fail("CONFLICT", 409, "이미 이 프로젝트에 있는 repo입니다.");
      if (!isBaseBranchName(baseBranch))
        fail("INVALID", 400, "base 브랜치 이름을 확인해주세요(feature/story-로 시작하는 이름은 쓸 수 없습니다).");
      this.#run("INSERT INTO hub_project_repos(project_id,repo_id,base_branch) VALUES (?,?,?)", project.id, repoId, baseBranch);
      return { ok: true as const };
    });
  }

  projects(_a: Actor): ProjectView[] {
    const repos = this.#all<{ project_id: string; id: string; name: string; base_branch: string }>(
      `SELECT pr.project_id,r.id,r.name,pr.base_branch FROM hub_project_repos pr JOIN hub_repos r ON r.id=pr.repo_id
       ORDER BY r.name,r.id`,
    );
    const openCount = new Map(
      this.#all<{ project_id: string; n: number }>(
        "SELECT project_id,COUNT(*) n FROM hub_stories WHERE state NOT IN ('done','cancelled') GROUP BY project_id",
      ).map((row) => [row.project_id, row.n]),
    );
    return this.#all<{ id: string; name: string; created_by: string; creator: string }>(
      `SELECT p.id,p.name,p.created_by,m.name creator FROM hub_projects p JOIN hub_members m ON m.id=p.created_by
       ORDER BY p.name,p.rowid`,
    ).map((p) => ({
      id: p.id,
      name: p.name,
      createdBy: { id: p.created_by, name: p.creator },
      repos: repos
        .filter((r) => r.project_id === p.id)
        .map((r) => ({ id: r.id, name: r.name, baseBranch: r.base_branch })),
      openStories: openCount.get(p.id) ?? 0,
    }));
  }

  /**
   * The board: every project with its Stories and their cards, in a fixed number of queries (projects, Stories,
   * Tasks). `mine` keeps the Stories the member leads or has a card in (all cards of a kept Story); a cancelled
   * Story and its cancelled cards are left out unless `cancelled`. A Story shows its newest BOARD_DONE_MAX merged
   * cards, most recent merge first, and counts the rest in `doneMore`.
   */
  board(a: Actor, o: { mine: boolean; cancelled: boolean }): BoardProject[] {
    const projects = this.projects(a);
    const cardsOf = new Map<string, { card: BoardCard; mine: boolean }[]>();
    for (const t of this.#boardTasks("")) {
      const card = this.#boardCard(t);
      if (card.column === "hidden" && !o.cancelled) continue;
      const list = cardsOf.get(t.story_id) ?? [];
      list.push({ card, mine: t.claimed_by === a.member.id });
      cardsOf.set(t.story_id, list);
    }
    const byProject = new Map<string, BoardStory[]>();
    for (const s of this.#boardStories("")) {
      if (s.state === "cancelled" && !o.cancelled) continue;
      const mine = cardsOf.get(s.id) ?? [];
      if (o.mine && s.pl_member_id !== a.member.id && !mine.some((c) => c.mine)) continue;
      byProject.set(s.project_id, [...(byProject.get(s.project_id) ?? []), this.#boardStory(s, mine.map((c) => c.card), BOARD_DONE_MAX)]);
    }
    return projects.map((project) => ({ project, stories: byProject.get(project.id) ?? [] }));
  }

  /**
   * One Story as its own page draws its Task board (D43): every card it has, cancelled and all merged ones, read by
   * the Story's id alone. Null for an unknown id. Every member may read every Story, as on the board.
   */
  storyBoard(a: Actor, storyId: string): BoardStory | null {
    void a;
    const s = this.#boardStories("WHERE s.id=?", storyId)[0];
    if (!s) return null;
    return this.#boardStory(s, this.#boardTasks("WHERE t.story_id=?", storyId).map((t) => this.#boardCard(t)), Infinity);
  }

  #boardStories(where: string, ...args: string[]) {
    return this.#all<BoardStoryRow & { project_id: string }>(
      `SELECT s.id,s.project_id,s.number,s.title,s.state,s.risk,s.pl_member_id,m.name pl_name,s.updated_at,
       (f.approval IS NOT NULL) approved
       FROM hub_stories s JOIN hub_members m ON m.id=s.pl_member_id LEFT JOIN hub_story_finish f ON f.story_id=s.id ${where} ORDER BY s.number`,
      ...args,
    );
  }
  #boardTasks(where: string, ...args: string[]) {
    return this.#all<TaskRow & { column_at: number; column_key: string | null; repo_name: string | null; assignee_name: string | null }>(
      `SELECT t.*,r.name repo_name,m.name assignee_name FROM hub_story_tasks t
       LEFT JOIN hub_repos r ON r.id=t.repo_id LEFT JOIN hub_members m ON m.id=t.claimed_by ${where} ORDER BY t.number`,
      ...args,
    );
  }
  #boardCard(t: TaskRow & { column_at: number; column_key: string | null; repo_name: string | null; assignee_name: string | null }): BoardCard {
    return {
      taskId: t.id, storyId: t.story_id, number: t.number, title: t.title, kind: t.kind,
      repo: t.repo_id === null ? null : { id: t.repo_id, name: t.repo_name ?? "" },
      state: this.#viewState(t), stage: t.stage, column: this.#columnOf(t), columnAt: t.column_at,
      assignee: t.claimed_by === null ? null : { id: t.claimed_by, name: t.assignee_name ?? "" },
      failure: t.failure, heartbeatAt: t.heartbeat_at, stateAt: t.updated_at,
    };
  }
  /** A Story with its cards; of its merged cards it keeps the newest `doneMax`, most recent merge first. */
  #boardStory(s: BoardStoryRow, cards: BoardCard[], doneMax: number): BoardStory {
    const done = cards.filter((c) => c.column === "done").sort((x, y) => y.columnAt - x.columnAt || y.number - x.number);
    const shown = done.slice(0, doneMax);
    const finishedAt = storyFinishedAt(s);
    return {
      id: s.id, number: s.number, title: s.title, state: s.state, risk: s.risk,
      pl: { id: s.pl_member_id, name: s.pl_name },
      cards: [...cards.filter((c) => c.column !== "done"), ...shown],
      doneMore: done.length - shown.length,
      updatedAt: s.updated_at,
      finishedAt,
      archived: finishedAt !== null && doneArchived(finishedAt, this.#now()),
      merging: s.state === "awaiting_g4" && Boolean(s.approved),
    };
  }

  /**
   * The archive's old-way Stories (E7): every project's done Stories that finished DONE_SHOWN_MS or longer ago by the
   * board's clock, the one that finished last first. Read only: nothing is moved or deleted (E6).
   */
  archivedStories(): ArchivedStory[] {
    return this.#all<{ id: string; number: number; title: string; project_id: string; project_name: string; pl_member_id: string; pl_name: string; updated_at: number }>(
      `SELECT s.id,s.number,s.title,s.project_id,j.name project_name,s.pl_member_id,m.name pl_name,s.updated_at
       ${ARCHIVED_STORIES} ORDER BY s.updated_at DESC,s.number DESC`,
      this.#now() - DONE_SHOWN_MS,
    ).map((r) => ({
      id: r.id,
      number: r.number,
      title: r.title,
      project: { id: r.project_id, name: r.project_name },
      pl: { id: r.pl_member_id, name: r.pl_name },
      finishedAt: r.updated_at,
    }));
  }
  /**
   * How many Stories `archivedStories` lists per project id (projects with none are absent), counted in one query
   * without reading the Stories: the board's "보관함 보기(<n>)" on every load.
   */
  archivedStoryCounts(): Map<string, number> {
    return new Map(
      this.#all<{ project_id: string; n: number }>(
        `SELECT s.project_id,COUNT(*) n ${ARCHIVED_STORIES} GROUP BY s.project_id`,
        this.#now() - DONE_SHOWN_MS,
      ).map((r) => [r.project_id, r.n]),
    );
  }

  /** Each member's open Task (claimed or failed), by member id: what the team page says they are on. */
  currentTasks(): Map<string, { taskId: string; storyNumber: number; number: number; title: string }> {
    return new Map(
      this.#all<{ claimed_by: string; id: string; story_number: number; number: number; title: string }>(
        `SELECT t.claimed_by,t.id,s.number story_number,t.number,t.title FROM hub_story_tasks t
         JOIN hub_stories s ON s.id=t.story_id WHERE t.claimed_by IS NOT NULL AND t.state IN ('claimed','failed')`,
      ).map((r) => [r.claimed_by, { taskId: r.id, storyNumber: r.story_number, number: r.number, title: r.title }]),
    );
  }

  publishStory(
    l: Link,
    input: { projectId: string; title: string; body: string; risk: "normal" | "high"; key: string; graph: unknown; storyVerify: unknown },
  ): { storyId: string; number: number; tasks: PublishedTask[]; already: boolean } {
    return transaction(this.#db, () => {
      // A resend after a lost reply gets the first answer, whatever it carries now.
      const key = keyOf(input.key);
      const prior = this.#get<{ published: string }>(
        "SELECT published FROM hub_stories WHERE pl_member_id=? AND create_key=?", l.member.id, key,
      );
      if (prior) return { ...(JSON.parse(prior.published) as { storyId: string; number: number; tasks: PublishedTask[] }), already: true };
      const project = this.#project(input.projectId);
      const title = typeof input.title === "string" ? input.title.trim() : "";
      if (title.length < 1 || title.length > LIMITS.titleMax)
        fail("INVALID", 400, `Story 제목은 1~${LIMITS.titleMax}자로 적어주세요.`);
      if (typeof input.body !== "string" || Buffer.byteLength(input.body, "utf8") > LIMITS.storyBodyBytes)
        fail("INVALID", 400, `Story 본문은 ${LIMITS.storyBodyBytes}바이트 이하의 문자열이어야 합니다.`);
      if (input.risk !== "normal" && input.risk !== "high") fail("INVALID", 400, "위험도를 골라주세요.");
      const projectRepoIds = new Set(
        this.#all<{ repo_id: string }>("SELECT repo_id FROM hub_project_repos WHERE project_id=?", project.id).map((r) => r.repo_id),
      );
      const graph = graphChecked(() => validateGraph(input.graph, { projectRepoIds }));
      const storyVerify = graphChecked(() => validateStoryVerify(input.storyVerify, projectRepoIds));

      const storyId = randomUUID();
      const number = this.#next();
      const work = graph.nodes.map((node) => ({ node, id: randomUUID(), number: this.#next() }));
      const verify = { id: randomUUID(), number: this.#next() };
      const published = {
        storyId,
        number,
        tasks: [
          ...work.map((w) => ({ nodeId: w.node.id, taskId: w.id, number: w.number })),
          { nodeId: VERIFY_NODE_ID, taskId: verify.id, number: verify.number },
        ],
      };
      this.#run(
        `INSERT INTO hub_stories(id,project_id,number,title,body,risk,pl_member_id,create_key,graph,fingerprint,story_verify,published,state,created_at,updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'draft',?,?)`,
        storyId, project.id, number, title, input.body, input.risk, l.member.id, key,
        JSON.stringify(graph), fingerprintOf(graph, storyVerify), JSON.stringify(storyVerify), JSON.stringify(published),
        this.#now(), this.#now(),
      );
      for (const w of work)
        this.#insertTask(storyId, { id: w.id, nodeId: w.node.id, number: w.number, kind: "work", repoId: w.node.repoId, title: w.node.title, spec: w.node.spec, files: w.node.files, verify: w.node.verify });
      this.#insertTask(storyId, { id: verify.id, nodeId: VERIFY_NODE_ID, number: verify.number, kind: "verify", repoId: null, title: VERIFY_TITLE, spec: "", files: [], verify: [] });
      const idOf = new Map(work.map((w) => [w.node.id, w.id]));
      for (const e of graph.edges) this.#addDep(idOf.get(e.to) as string, idOf.get(e.from) as string);
      for (const w of work) this.#addDep(verify.id, w.id);
      this.#event(storyId, null, l.member.id, "published", `작업 Task ${work.length}개`);
      return { ...published, already: false };
    });
  }

  openStory(l: Link, storyId: string): { ok: true } {
    return transaction(this.#db, () => {
      const s = this.#story(storyId);
      this.#assertPl(l, s);
      if (s.state !== "draft") fail("STATE", 409, "아직 열리지 않은 Story만 열 수 있습니다.");
      this.#run("UPDATE hub_stories SET state='open',updated_at=? WHERE id=?", this.#now(), s.id);
      this.#event(s.id, null, l.member.id, "opened");
      this.#recompute(s.id);
      return { ok: true as const };
    });
  }

  addTasks(l: Link, storyId: string, key: string, graph: unknown): { tasks: PublishedTask[]; already: boolean } {
    return transaction(this.#db, () => {
      const s = this.#story(storyId);
      this.#assertPl(l, s);
      const clean = keyOf(key);
      const prior = this.#get<{ result: string }>(
        "SELECT result FROM hub_story_appends WHERE story_id=? AND create_key=?", s.id, clean,
      );
      if (prior) return { tasks: (JSON.parse(prior.result) as { tasks: PublishedTask[] }).tasks, already: true };
      if (s.state === "verifying") fail("STATE", 409, "Story 검증 중에는 Task를 추가할 수 없습니다.");
      if (s.state === "draft") fail("STATE", 409, "아직 열리지 않은 Story에는 Task를 추가할 수 없습니다. 먼저 여세요.");
      if (s.state === "cancelled") fail("STATE", 409, "취소된 Story에는 Task를 추가할 수 없습니다.");

      const rows = this.#all<{ id: string; node_id: string; kind: "work" | "verify"; repo_id: string | null; files: string; state: TaskState }>(
        "SELECT id,node_id,kind,repo_id,files,state FROM hub_story_tasks WHERE story_id=? ORDER BY number", s.id,
      );
      const work = rows.filter((t) => t.kind === "work");
      const verifyId = (rows.find((t) => t.kind === "verify") as { id: string }).id;
      // The verification Task is never offered to the graph checks: it would count toward the cap and the id check.
      const existing: ExistingNode[] = work.map((t) => ({
        id: t.node_id,
        repoId: t.repo_id as string,
        files: JSON.parse(t.files) as string[],
        done: finished(t.state),
      }));
      const edges = this.#all<{ dep_node: string; task_node: string }>(
        `SELECT f.node_id dep_node,t.node_id task_node FROM hub_task_deps d
         JOIN hub_story_tasks f ON f.id=d.dep_id JOIN hub_story_tasks t ON t.id=d.task_id
         WHERE t.story_id=? AND f.kind='work' AND t.kind='work'`,
        s.id,
      ).map((e) => ({ from: e.dep_node, to: e.task_node }));
      const projectRepoIds = new Set(
        this.#all<{ repo_id: string }>("SELECT repo_id FROM hub_project_repos WHERE project_id=?", s.project_id).map((r) => r.repo_id),
      );
      const added = graphChecked(() => validateGraph(graph, { projectRepoIds, existing: { nodes: existing, edges } }));

      const fresh = added.nodes.map((node) => ({ node, id: randomUUID(), number: this.#next() }));
      for (const f of fresh)
        this.#insertTask(s.id, { id: f.id, nodeId: f.node.id, number: f.number, kind: "work", repoId: f.node.repoId, title: f.node.title, spec: f.node.spec, files: f.node.files, verify: f.node.verify });
      const idOf = new Map<string, string>([...work.map((t) => [t.node_id, t.id] as const), ...fresh.map((f) => [f.node.id, f.id] as const)]);
      for (const e of added.edges) this.#addDep(idOf.get(e.to) as string, idOf.get(e.from) as string);
      for (const f of fresh) this.#addDep(verifyId, f.id);

      const all = JSON.parse(s.graph) as GraphInput;
      const merged: GraphInput = { nodes: [...all.nodes, ...added.nodes], edges: [...all.edges, ...added.edges] };
      this.#run(
        "UPDATE hub_stories SET graph=?,fingerprint=?,state='open',updated_at=? WHERE id=?",
        JSON.stringify(merged), fingerprintOf(merged, JSON.parse(s.story_verify) as StoryVerify), this.#now(), s.id,
      );
      this.#run(
        `UPDATE hub_story_tasks SET state='waiting',claimed_by=NULL,claim_id=NULL,claimed_at=NULL,heartbeat_at=NULL,
         stage=NULL,merge_lock=0,summary=NULL,failure=NULL,updated_at=? WHERE id=?`,
        this.#now(), verifyId,
      );
      this.#touchColumn(verifyId);
      // D48: new work ends any result approval, and a repo that gets new work merges again (its earlier merge did not
      // hold it); repos without new work keep their merge, and every open Story PR is withdrawn.
      this.#setFinish(s.id, this.#ended(this.#finish(s.id), new Set(fresh.map((f) => f.node.repoId))));
      const result = { tasks: fresh.map((f) => ({ nodeId: f.node.id, taskId: f.id, number: f.number })) };
      this.#run(
        "INSERT INTO hub_story_appends(story_id,create_key,result,created_at) VALUES (?,?,?,?)",
        s.id, clean, JSON.stringify(result), this.#now(),
      );
      this.#event(s.id, null, l.member.id, "appended", `작업 Task ${fresh.length}개 (이전 상태 ${s.state})`);
      this.#recompute(s.id);
      return { ...result, already: false };
    });
  }

  cancelStory(a: Actor, storyId: string): { ok: true } {
    return transaction(this.#db, () => {
      const s = this.#story(storyId);
      this.#assertPlOrAdmin(a, s);
      if (s.state === "cancelled") fail("STATE", 409, "이미 취소된 Story입니다.");
      if (s.state === "done") fail("STATE", 409, "끝난 Story는 취소할 수 없습니다.");
      for (const t of this.#all<{ id: string }>(
        "SELECT id FROM hub_story_tasks WHERE story_id=? AND state NOT IN ('merged','passed','cancelled') ORDER BY number", s.id,
      ))
        this.#cancel(s.id, t.id, a.member.id);
      // D48: a cancelled Story's open Story PRs are withdrawn, so nobody merges them into the base branch.
      const fin = this.#finish(s.id);
      if (fin.approval || Object.keys(fin.repos).length || fin.withdrawn.length) this.#setFinish(s.id, this.#ended(fin));
      this.#run("UPDATE hub_stories SET state='cancelled',updated_at=? WHERE id=?", this.#now(), s.id);
      this.#event(s.id, null, a.member.id, "cancelled");
      return { ok: true as const };
    });
  }

  /**
   * A Story the PL approved locally (its Status line reads Approved), uploaded by the command on the PL's Mac.
   * Refused unless the link was minted by the member's current Mac (`mac`, from HubStore.currentMac), `storyHash` is `hashStory(body)` (400
   * INVALID otherwise) and the member owns every repo of the project; a Story under the same key that some other way
   * made (the plain publish route) is STATE, so the record only ever describes what the Mac sent, and a Story under
   * the same text that was cancelled is not made again. Then
   * `publishStory` under the key `upload:<storyHash>` (one Story per text, a resend gets the first answer) and the
   * approval record for a new Story, all in one transaction: any refusal leaves no Story and no record. `bases` are
   * the Story base commits stored so far.
   */
  uploadStory(
    l: Link,
    mac: { id: string; name: string } | null,
    input: { projectId: string; title: string; body: string; risk: "normal" | "high"; storyHash: string; graph: unknown; storyVerify: unknown },
  ): UploadResult {
    return transaction(this.#db, () => {
      if (typeof input.storyHash !== "string" || !STORY_HASH.test(input.storyHash))
        fail("INVALID", 400, "Story 해시는 64자리 소문자 16진수여야 합니다. 올리기 명령이 계산한 해시를 그대로 보내세요.");
      // The approval record and the one-Story-per-text key describe the body itself, never a hash the client only claims.
      if (typeof input.body === "string" && hashStory(input.body) !== input.storyHash)
        fail("INVALID", 400, "Story 글과 해시가 맞지 않습니다. 올리는 Story 파일에서 올리기 명령이 계산한 해시를 그대로 보내세요.");
      const current = this.#currentMac(l, mac);
      const project = this.#project(input.projectId);
      if (!this.ownsProject(l.member.id, project.id))
        fail("NOT_OWNER", 403, "프로젝트의 모든 레포 담당자여야 올릴 수 있습니다. 관리자에게 담당자 등록을 요청하세요.");
      const key = `upload:${input.storyHash}`;
      const prior = this.storyByKey(l.member.id, key);
      if (prior && !this.#upload(prior.id)) fail("STATE", 409, "이 키로 이미 다른 방법으로 올린 Story가 있습니다.");
      if (prior?.state === "cancelled")
        fail("UPLOAD_CANCELLED", 409, "이 Story는 취소됐습니다. Story 글을 고쳐 새 승인을 받은 뒤 올리세요.");
      const { projectId, title, body, risk, graph, storyVerify } = input;
      const published = this.publishStory(l, { projectId, title, body, risk, graph, storyVerify, key });
      if (!published.already) {
        this.#run(
          "INSERT INTO hub_story_uploads(story_id,mac_id,mac_name,story_hash,bases,created_at) VALUES (?,?,?,?,'{}',?)",
          published.storyId, current.id, current.name, input.storyHash, this.#now(),
        );
        this.#event(published.storyId, null, l.member.id, "uploaded", current.name);
      }
      const row = this.#upload(published.storyId) as UploadRow;
      return {
        storyId: published.storyId,
        number: published.number,
        state: this.#story(published.storyId).state,
        already: published.already,
        bases: JSON.parse(row.bases) as Record<string, string>,
      };
    });
  }
  #upload(storyId: string) {
    return this.#get<UploadRow>("SELECT * FROM hub_story_uploads WHERE story_id=?", storyId);
  }
  /** The upload routes' Mac rule: the link was minted by `mac`, the member's current Mac. A connection-string link has none. */
  #currentMac(l: Link, mac: { id: string; name: string } | null): { id: string; name: string } {
    if (l.macId === null || mac === null || l.macId !== mac.id) fail("NOT_YOUR_MAC", 403, NOT_YOUR_MAC_MESSAGE);
    return mac;
  }
  /**
   * The Story base commits of an uploaded Story ({repoId: commit}), by the PL who uploaded it, from the PL's current
   * Mac (`mac`) like the upload. Each of the project's repos is stored once (`mergeBases`): the same commit again is
   * nothing, another is BASES_CHANGED and nothing changes. A repo not stored yet is taken only while the Story is not
   * open. Answers every commit stored.
   */
  uploadBases(l: Link, mac: { id: string; name: string } | null, storyId: string, bases: unknown): { bases: Record<string, string> } {
    return transaction(this.#db, () => {
      this.#currentMac(l, mac);
      const s = this.#story(storyId);
      this.#assertPl(l, s);
      const row = this.#upload(s.id) ?? fail("STATE", 409, "명령으로 올린 Story가 아니라 base 커밋을 적을 수 없습니다.");
      const names = new Map(
        this.#all<{ id: string; name: string }>(
          "SELECT r.id,r.name FROM hub_project_repos pr JOIN hub_repos r ON r.id=pr.repo_id WHERE pr.project_id=?", s.project_id,
        ).map((r) => [r.id, r.name]),
      );
      const { stored, added } = mergeBases(JSON.parse(row.bases) as Record<string, string>, bases, names, {
        invalid: "bases는 이 Story 프로젝트의 레포 id마다 40자리 16진수 커밋 id를 적은 객체여야 합니다.",
        changedSuffix: " Hub에 적힌 커밋으로 다시 실행하세요.",
      });
      if (added.length === 0) return { bases: stored };
      if (s.state !== "draft") fail("STATE", 409, "열리기 전의 Story에만 새 base 커밋을 적을 수 있습니다.");
      this.#run("UPDATE hub_story_uploads SET bases=? WHERE story_id=?", JSON.stringify(stored), s.id);
      this.#event(s.id, null, l.member.id, "bases", added.map((id) => names.get(id)).join(","));
      return { bases: stored };
    });
  }
  /** The local approval of an uploaded Story; null for any other Story. */
  storyUpload(storyId: string): StoryUpload | null {
    const row = this.#upload(storyId);
    return row ? { macName: row.mac_name, at: row.created_at, storyHash: row.story_hash } : null;
  }
  /**
   * The web's [취소] on an uploaded Story that has not opened, or on a Story the old-way stop holds while it is a draft
   * or open (D8): by its PL or a hub admin, through `cancelStory`. A Task merging now (it holds the merge lock) is let
   * finish first, as a web Task cancel would.
   */
  cancelUpload(a: Actor, storyId: string): { ok: true } {
    return transaction(this.#db, () => {
      const s = this.#story(storyId);
      this.#assertPlOrAdmin(a, s);
      const upload = !!this.#upload(s.id) && s.state === "draft";
      const oldWay = this.oldWayStopped(s.id) && (s.state === "draft" || s.state === "open");
      if (!upload && !oldWay) fail("STATE", 409, "열리기 전의 올린 Story만 여기서 취소할 수 있습니다.");
      if (oldWay && this.#get("SELECT 1 FROM hub_story_tasks WHERE story_id=? AND merge_lock=1", s.id))
        fail("LOCKED", 409, "머지 중인 Task가 있습니다. 머지가 끝난 뒤 다시 취소하세요.");
      return this.cancelStory(a, s.id);
    });
  }

  #task(id: unknown) {
    return typeof id === "string" ? this.#get<TaskRow>("SELECT * FROM hub_story_tasks WHERE id=?", id) : undefined;
  }
  #found(id: unknown): TaskRow {
    return this.#task(id) ?? fail("NOT_FOUND", 404, "Task를 찾을 수 없습니다.");
  }
  /** A work Task exists only for links of its own repo; the verification Task has no repo, so any link shows it. */
  #visible(l: Link, taskId: unknown): TaskRow {
    const t = this.#task(taskId);
    if (!t || (t.kind === "work" && t.repo_id !== l.repoId)) fail("NOT_FOUND", 404, "이 연결로 볼 수 없는 Task입니다.");
    return t;
  }
  /**
   * The one claim check for Task reports: the Task is this member's under exactly this claim id. Another member
   * or another claim is NOT_YOURS, which tells the Office to stop and drop its run; the claimant's own claim on a
   * Task that left `states` is STATE instead, so a correct Office keeps its failed or merged run.
   */
  #owned(l: Link, taskId: unknown, claimId: unknown, states: readonly TaskState[] = ["claimed"]): TaskRow {
    const t = this.#visible(l, taskId);
    if (t.claimed_by !== l.member.id || t.claim_id !== claimId) notYours();
    if (!states.includes(t.state)) fail("STATE", 409, "이미 끝난 Task입니다.");
    return t;
  }
  /** Merge reports belong to work Tasks: the verification Task has no repo to lock and never merges. */
  #ownedWork(l: Link, taskId: unknown, claimId: unknown): TaskRow {
    const t = this.#owned(l, taskId, claimId);
    if (t.kind !== "work") fail("STATE", 409, "작업 Task만 할 수 있습니다. Story 검증 Task는 검증 결과로 보고하세요.");
    return t;
  }
  /** The member's open Task: one claimed or failed Task at a time (the unique index enforces the same). */
  #openTask(memberId: string) {
    return this.#get<TaskRow>("SELECT * FROM hub_story_tasks WHERE claimed_by=? AND state IN ('claimed','failed')", memberId);
  }
  #claim(taskId: string, memberId: string) {
    const now = this.#now();
    this.#run(
      "UPDATE hub_story_tasks SET state='claimed',claimed_by=?,claim_id=?,claimed_at=?,heartbeat_at=?,stage=NULL,updated_at=? WHERE id=?",
      memberId, randomUUID(), now, now, now, taskId,
    );
    this.#touchColumn(taskId);
  }
  /** Reads the Task back after it was claimed, so the answer carries the stored claim id, failure and memo. */
  #claimedTask(taskId: string): ClaimedTask {
    const t = this.#task(taskId) as TaskRow;
    const s = this.#story(t.story_id);
    const storyVerify = JSON.parse(s.story_verify) as { repoId: string; checks: VerifyCheck[] }[];
    const work = t.kind === "work";
    const upstream = this.#all<{ number: number; title: string; summary: string | null; assumptions: string | null }>(
      `WITH RECURSIVE anc(id) AS (
         SELECT dep_id FROM hub_task_deps WHERE task_id=?
         UNION SELECT d.dep_id FROM hub_task_deps d JOIN anc ON d.task_id=anc.id)
       SELECT t.number,t.title,t.summary,t.assumptions FROM hub_story_tasks t JOIN anc ON anc.id=t.id
       WHERE t.state='merged' ORDER BY t.number`,
      t.id,
    );
    return {
      taskId: t.id,
      claimId: t.claim_id as string,
      kind: t.kind,
      number: t.number,
      title: t.title,
      spec: work ? t.spec : "",
      files: work ? (JSON.parse(t.files) as string[]) : [],
      verify: work ? (JSON.parse(t.verify) as VerifyCheck[]) : storyVerify.flatMap((v) => v.checks),
      storyVerify: work ? [] : storyVerify,
      repoId: t.repo_id,
      branch: work ? taskBranch(s.number, t.number) : null,
      story: {
        id: s.id,
        number: s.number,
        title: s.title,
        body: s.body,
        risk: s.risk,
        branches: this.#branches(s).map(({ repoId, repoName, baseBranch, storyBase }) => ({ repoId, repoName, baseBranch, storyBase })),
      },
      upstream: upstream.map((u) => ({
        number: u.number,
        title: u.title,
        summary: u.summary,
        assumptions: u.assumptions ? (JSON.parse(u.assumptions) as string[]) : [],
      })),
      lastFailure: t.failure === null ? null : { reason: t.failure, memo: t.memo },
    };
  }

  /**
   * Oldest ready work Task of the link's repo in an open Story. `null` when the member already has an open Task
   * (`openTaskOf` names it), has turned automatic work off, or nothing is ready.
   */
  claimNext(l: Link): ClaimedTask | null {
    return transaction(this.#db, () => {
      if (this.#openTask(l.member.id) || !this.autoWork(l.member.id)) return null;
      const next = this.#get<{ id: string; story_id: string }>(
        `SELECT t.id,t.story_id FROM hub_story_tasks t JOIN hub_stories s ON s.id=t.story_id
         WHERE t.kind='work' AND t.state='ready' AND t.repo_id=? AND s.state='open' AND ${NOT_OLD_WAY}
         ORDER BY s.created_at,t.number LIMIT 1`,
        l.repoId,
      );
      if (!next) return null;
      this.#claim(next.id, l.member.id);
      this.#event(next.story_id, next.id, l.member.id, "claimed");
      return this.#claimedTask(next.id);
    });
  }

  /** The member's open Task by Story and Task number and repo, so a claim that returned null can say which Task is in the way. */
  openTaskOf(l: Link): OpenTaskRef | null {
    return this.openTaskOfMember(l.member.id);
  }
  /** The same, by member: the Mac approve page warns that pairing a new Mac strands a Task the earlier Mac holds. */
  openTaskOfMember(memberId: string): OpenTaskRef | null {
    const t = this.#openTask(memberId);
    if (!t) return null;
    const repo = t.repo_id ? this.#get<{ name: string }>("SELECT name FROM hub_repos WHERE id=?", t.repo_id) : undefined;
    return {
      storyNumber: this.#story(t.story_id).number,
      taskNumber: t.number,
      repoName: repo?.name ?? null,
      state: t.state as OpenTaskRef["state"],
    };
  }

  /**
   * The claim's Task again, as the claim returned it: for an Office whose claim reply was lost or that restarted
   * before saving the content. A failed Task carries its last failure.
   */
  taskForClaim(l: Link, taskId: string, claimId: string): ClaimedTask {
    return transaction(this.#db, () => this.#claimedTask(this.#owned(l, taskId, claimId, ["claimed", "failed"]).id));
  }

  claimVerify(l: Link, storyId: string): ClaimedTask {
    return transaction(this.#db, () => {
      const s = this.#story(storyId);
      this.#assertPl(l, s);
      const verify = this.#get<TaskRow>("SELECT * FROM hub_story_tasks WHERE story_id=? AND kind='verify'", s.id) as TaskRow;
      if (s.state !== "open" || verify.state !== "ready")
        fail("STATE", 409, "모든 작업 Task가 끝나 검증이 준비된 Story만 검증할 수 있습니다.");
      if (this.oldWayStopped(s.id)) fail(OLD_WAY, 409, OLD_STORY_MESSAGE);
      if (this.#openTask(l.member.id)) fail("BUSY", 409, "진행 중인 Task가 있습니다. 먼저 끝내거나 풀어주세요.");
      this.#claim(verify.id, l.member.id);
      this.#run("UPDATE hub_stories SET state='verifying',updated_at=? WHERE id=?", this.#now(), s.id);
      this.#event(s.id, verify.id, l.member.id, "claimed");
      return this.#claimedTask(verify.id);
    });
  }

  heartbeat(l: Link, taskId: string, claimId: string, stage: "build" | "review" | "verify" | "merge"): { ok: true } {
    return transaction(this.#db, () => {
      const t = this.#owned(l, taskId, claimId);
      if (!STAGES.includes(stage)) fail("INVALID", 400, `단계는 ${STAGES.join(", ")} 중 하나여야 합니다.`);
      const now = this.#now();
      this.#run("UPDATE hub_story_tasks SET heartbeat_at=?,stage=?,updated_at=? WHERE id=?", now, stage, now, t.id);
      this.#touchColumn(t.id);
      return { ok: true as const };
    });
  }

  /**
   * The one rerun rule, from a link or the web: the assignee takes a failed Task again under a new claim. The hub
   * only stores the memo (CRLF as LF, as a form's textarea counts it; trimmed; empty is none); the Office counts
   * attempts. Callers check the Task is the member's.
   */
  #rerun(memberId: string, t: TaskRow, memo: unknown) {
    if (t.state !== "failed") fail("STATE", 409, "실패한 Task만 다시 실행할 수 있습니다.");
    const clean = typeof memo === "string" ? memo.replaceAll("\r\n", "\n").trim() : null;
    if (clean === null || clean.length > LIMITS.memoMax) fail("INVALID", 400, `메모는 ${LIMITS.memoMax}자 이하의 문자열이어야 합니다.`);
    this.#claim(t.id, memberId);
    this.#run("UPDATE hub_story_tasks SET memo=? WHERE id=?", clean || null, t.id);
    this.#event(t.story_id, t.id, memberId, "rerun", clean || null);
  }
  rerun(l: Link, taskId: string, memo: string): ClaimedTask {
    return transaction(this.#db, () => {
      const t = this.#visible(l, taskId);
      if (t.claimed_by !== l.member.id) notYours();
      this.#rerun(l.member.id, t, memo);
      return this.#claimedTask(t.id);
    });
  }
  /**
   * Why the member cannot rerun this Task on the web now, in check order; null when they can. `linked` is the repos
   * the member's Office is taking now (the caller decides); the memo is checked after, by the shared rule.
   */
  #rerunBlock(memberId: string, t: TaskRow, linked: ReadonlySet<string>): RerunBlock | null {
    if (t.kind !== "work") return "VERIFY";
    // Not failed, or nobody's (the PL released it meanwhile): the page the member pressed on is out of date.
    if (t.state !== "failed" || t.claimed_by === null) return "STATE";
    if (t.claimed_by !== memberId) return "FORBIDDEN";
    if (!linked.has(t.repo_id as string)) return "NOT_LINKED";
    return null;
  }
  /** The rerun button by the rule `rerunTask` refuses with. */
  #rerunState(memberId: string, t: TaskRow, linked: ReadonlySet<string>): RerunState {
    const block = this.#rerunBlock(memberId, t, linked);
    return block === null ? "yes" : block === "NOT_LINKED" ? "not-linked" : "no";
  }
  /**
   * The web's rerun by the assignee. The Office holding the failed run drops it when its next Task read is
   * NOT_YOURS, and takes the new claim on its next recovery. The Story verification is rerun by the PL's Office.
   * A repo the member's Office is not taking now is refused (NOT_LINKED): nobody would run the new claim.
   */
  rerunTask(member: Member, taskId: string, memo: string, linked: ReadonlySet<string>): { ok: true } {
    return transaction(this.#db, () => {
      const t = this.#found(taskId);
      const block = this.#rerunBlock(member.id, t, linked);
      if (block) {
        const [code, status, message] = RERUN_REFUSALS[block];
        fail(code, status, message);
      }
      this.#rerun(member.id, t, memo);
      return { ok: true as const };
    });
  }

  /**
   * The PL (or a hub admin) takes a held or failed Task back from its assignee. A failed verification Task also
   * reopens its Story. The last lock holder stays recorded, so its late merged report still counts.
   */
  releaseTask(a: Actor, taskId: string): { ok: true } {
    return transaction(this.#db, () => {
      const t = this.#found(taskId);
      const s = this.#story(t.story_id);
      this.#assertPlOrAdmin(a, s);
      const shown = this.#viewState(t);
      if (!stuck(shown)) fail("STATE", 409, "보류나 실패 상태인 Task만 풀 수 있습니다.");
      this.#run(
        `UPDATE hub_story_tasks SET state='ready',claimed_by=NULL,claim_id=NULL,claimed_at=NULL,heartbeat_at=NULL,
         stage=NULL,merge_lock=0,updated_at=? WHERE id=?`,
        this.#now(), t.id,
      );
      this.#touchColumn(t.id);
      if (t.kind === "verify") this.#run("UPDATE hub_stories SET state='open',updated_at=? WHERE id=?", this.#now(), s.id);
      this.#event(s.id, t.id, a.member.id, "released", shown);
      return { ok: true as const };
    });
  }

  /**
   * The PL (or a hub admin) cancels an unfinished work Task. `refuseLocked` (the web) refuses one that holds the merge
   * lock: its change may already be in the Story base, and a cancel cannot be undone and refuses the late merged
   * report, while a release keeps that report. The link API cancels as before.
   */
  cancelTask(a: Actor, taskId: string, o: { refuseLocked?: boolean } = {}): { ok: true; ready: number[] } {
    return transaction(this.#db, () => {
      const t = this.#found(taskId);
      const s = this.#story(t.story_id);
      this.#assertPlOrAdmin(a, s);
      if (ENDED.includes(t.state)) fail("STATE", 409, "이미 끝난 Task는 취소할 수 없습니다.");
      if (o.refuseLocked && t.merge_lock === 1)
        fail("STATE", 409, "머지 잠금을 쥔 Task는 취소할 수 없습니다. 머지됐을 수 있으니 먼저 풀기를 하세요.");
      if (t.kind === "verify") fail("STATE", 409, "Story 검증 Task는 취소할 수 없습니다. Story를 취소하세요.");
      this.#cancel(s.id, t.id, a.member.id);
      return { ok: true as const, ready: this.#recompute(s.id) };
    });
  }

  /**
   * Takes the merge lock of this Task's (Story, repo), or says who holds it, and records the holder and claim.
   * Nothing frees the lock but the holder's unlock, a merged or failed report, a release or a cancel: a held
   * Task stays locked until its PL decides, never by time.
   */
  mergeLock(l: Link, taskId: string, claimId: string): { granted: boolean; holder: number | null } {
    return transaction(this.#db, () => {
      const t = this.#ownedWork(l, taskId, claimId);
      if (t.merge_lock === 1) return { granted: true, holder: null };
      const holder = this.#get<{ number: number }>(
        "SELECT number FROM hub_story_tasks WHERE story_id=? AND repo_id=? AND merge_lock=1", t.story_id, t.repo_id,
      );
      if (holder) return { granted: false, holder: holder.number };
      this.#run(
        "UPDATE hub_story_tasks SET merge_lock=1,lock_member=?,lock_claim=?,updated_at=? WHERE id=?",
        l.member.id, t.claim_id, this.#now(), t.id,
      );
      this.#event(t.story_id, t.id, l.member.id, "merge_lock");
      return { granted: true, holder: null };
    });
  }

  /**
   * The holder gives the lock back without a report, to retry from implementation after a conflict or a failed
   * re-verification. Not holding it is fine, so a resend after a lost reply is safe.
   */
  mergeUnlock(l: Link, taskId: string, claimId: string): { ok: true } {
    return transaction(this.#db, () => {
      const t = this.#ownedWork(l, taskId, claimId);
      if (t.merge_lock === 1) {
        this.#run(`UPDATE hub_story_tasks SET merge_lock=0,${FORGET_OWN_LOCK},updated_at=? WHERE id=?`, claimId, claimId, this.#now(), t.id);
        this.#event(t.story_id, t.id, l.member.id, "merge_unlock");
      }
      return { ok: true as const };
    });
  }

  /**
   * The merge is done: stores the report, frees the lock and readies dependents. A resend of the same merge
   * commit is answered `already` before any claim check, since the lost reply may have outlived the claim.
   * A late report from the last lock holder, under the claim it locked with, counts even after the PL released
   * the Task: the merge already sits in the Story base. It ends any newer claim, whose next call is NOT_YOURS.
   * A claim that gave its lock up itself (unlock, failed report) is forgotten and gets the normal checks.
   */
  reportMerged(
    l: Link,
    taskId: string,
    claimId: string,
    r: { prUrl: string; mergeCommit: string; summary: string; assumptions: string[] },
  ): { ok: true; already: boolean; ready: number[] } {
    return transaction(this.#db, () => {
      const seen = this.#visible(l, taskId);
      if (seen.state === "merged") {
        if (seen.merge_commit === r?.mergeCommit) return { ok: true as const, already: true, ready: [] };
        fail("STATE", 409, "이미 다른 머지 커밋으로 보고된 Task입니다.");
      }
      const holds = seen.claimed_by === l.member.id && seen.claim_id === claimId && seen.state === "claimed";
      const late =
        !holds && seen.kind === "work" && seen.state !== "cancelled" &&
        seen.lock_member === l.member.id && seen.lock_claim === claimId;
      const t = late ? seen : this.#ownedWork(l, taskId, claimId);
      if (!late && t.merge_lock !== 1) fail("LOCK_REQUIRED", 409, "머지 잠금을 먼저 받아야 합니다.");
      const prUrl =
        prUrlOf(r?.prUrl) ??
        fail("INVALID", 400, `PR 주소는 https://로 시작하고 계정 정보·공백·따옴표·꺾쇠 없는 ${LIMITS.prUrlMax}자 이하의 주소여야 합니다.`);
      if (typeof r.mergeCommit !== "string" || !LIMITS.mergeCommit.test(r.mergeCommit))
        fail("INVALID", 400, "머지 커밋은 40자(또는 64자) 소문자 16진수여야 합니다.");
      if (!withinText(r.summary, LIMITS.summaryMax)) fail("INVALID", 400, `3줄 요약은 ${LIMITS.summaryMax}자 이하의 문자열이어야 합니다.`);
      const assumptions = decisionLinesOf(r.assumptions);
      // The reporter becomes the assignee again (a no-op on the normal path); a late report also drops the heartbeat.
      this.#run(
        `UPDATE hub_story_tasks SET state='merged',claimed_by=?,claim_id=?,heartbeat_at=?,pr_url=?,merge_commit=?,summary=?,
         assumptions=?,merge_lock=0,lock_member=NULL,lock_claim=NULL,stage=NULL,updated_at=? WHERE id=?`,
        l.member.id, claimId, late ? null : t.heartbeat_at, prUrl, r.mergeCommit, r.summary, JSON.stringify(assumptions),
        this.#now(), t.id,
      );
      this.#touchColumn(t.id);
      this.#event(t.story_id, t.id, l.member.id, late ? "late_merged" : "merged", r.mergeCommit);
      return { ok: true as const, already: false, ready: this.#recompute(t.story_id) };
    });
  }

  /** The Office gave up on this Task. The assignee stays, so it still counts as the member's one open Task. */
  reportFailed(l: Link, taskId: string, claimId: string, reason: string): { ok: true } {
    return transaction(this.#db, () => {
      const seen = this.#visible(l, taskId);
      if (seen.state === "failed" && seen.claimed_by === l.member.id && seen.claim_id === claimId) return { ok: true as const };
      const t = this.#ownedWork(l, taskId, claimId);
      if (!withinText(reason, LIMITS.failureReasonMax)) fail("INVALID", 400, `실패 이유는 ${LIMITS.failureReasonMax}자 이하의 문자열이어야 합니다.`);
      this.#run(
        `UPDATE hub_story_tasks SET state='failed',failure=?,merge_lock=0,${FORGET_OWN_LOCK},stage=NULL,updated_at=? WHERE id=?`,
        reason, claimId, claimId, this.#now(), t.id,
      );
      this.#touchColumn(t.id);
      this.#event(t.story_id, t.id, l.member.id, "failed", reason);
      return { ok: true as const };
    });
  }

  /**
   * The PL's verdict on the whole Story. Passing waits for the human G4 decision. Failing reopens the Story and
   * clears the assignee, so the PL's one-open slot is free again; the PL releases the failed Task to retry.
   * The claim id stays with the verdict, so the same verdict resent under it is answered ok.
   */
  reportVerify(l: Link, taskId: string, claimId: string, r: { passed: boolean; summary: string; commits?: unknown }): { ok: true } {
    return transaction(this.#db, () => {
      const seen = this.#visible(l, taskId);
      if (
        seen.kind === "verify" &&
        seen.claim_id === claimId &&
        (seen.state === "passed" || seen.state === "failed") &&
        this.#story(seen.story_id).pl_member_id === l.member.id
      ) {
        if (r?.passed === (seen.state === "passed")) return { ok: true as const };
        fail("STATE", 409, "이미 다른 결과로 보고된 Story 검증입니다.");
      }
      const t = this.#owned(l, taskId, claimId);
      this.#assertPl(l, this.#story(t.story_id));
      if (t.kind !== "verify") fail("STATE", 409, "Story 검증 Task만 검증 결과로 보고할 수 있습니다.");
      if (typeof r?.passed !== "boolean") fail("INVALID", 400, "passed는 true 또는 false여야 합니다.");
      if (!withinText(r.summary, LIMITS.summaryMax)) fail("INVALID", 400, `요약은 ${LIMITS.summaryMax}자 이하의 문자열이어야 합니다.`);
      // The checked commit of each Story repo (D48), kept for the result approval; an Office before it sends none.
      const story = this.#story(t.story_id);
      const commits = r.commits === undefined ? null : this.#storyCommits(story, r.commits);
      // A new verdict ends any approval; merged repos stay merged (`addTasks` drops those that get new work).
      const before = this.#finish(story.id);
      this.#setFinish(story.id, { ...this.#ended(before), verified: r.passed ? commits : null });
      if (r.passed) {
        this.#run("UPDATE hub_story_tasks SET state='passed',summary=?,stage=NULL,updated_at=? WHERE id=?", r.summary, this.#now(), t.id);
        this.#touchColumn(t.id);
        this.#run("UPDATE hub_stories SET state='awaiting_g4',updated_at=? WHERE id=?", this.#now(), t.story_id);
      } else {
        this.#run(
          `UPDATE hub_story_tasks SET state='failed',failure=?,claimed_by=NULL,claimed_at=NULL,heartbeat_at=NULL,
           stage=NULL,merge_lock=0,updated_at=? WHERE id=?`,
          r.summary, this.#now(), t.id,
        );
        this.#touchColumn(t.id);
        this.#run("UPDATE hub_stories SET state='open',updated_at=? WHERE id=?", this.#now(), t.story_id);
      }
      this.#event(t.story_id, t.id, l.member.id, r.passed ? "verified" : "verify_failed", r.summary);
      return { ok: true as const };
    });
  }

  /** `{repoId: commit}` with exactly the Story's base repos, each a full commit; else INVALID. */
  #storyCommits(s: StoryRow, value: unknown): Record<string, string> {
    const ids = this.#branches(s).map((b) => b.repoId).sort(compare);
    if (
      !isObject(value) ||
      Object.keys(value).sort(compare).join(",") !== ids.join(",") ||
      !Object.values(value).every((sha) => typeof sha === "string" && COMMIT.test(sha))
    )
      fail("INVALID", 400, "commits는 Story의 레포마다 검증한 커밋(40자)이어야 합니다.");
    return Object.fromEntries(ids.map((id) => [id, (value as Record<string, string>)[id]]));
  }
  #finish(storyId: string): FinishRow {
    const row = this.#get<{ verified: string | null; approval: string | null; repos: string; problem: string | null; withdrawn: string }>(
      "SELECT verified,approval,repos,problem,withdrawn FROM hub_story_finish WHERE story_id=?",
      storyId,
    );
    return {
      verified: row?.verified ? (JSON.parse(row.verified) as Record<string, string>) : null,
      approval: row?.approval ? JSON.parse(row.approval) : null,
      repos: row ? (JSON.parse(row.repos) as Record<string, FinishRepo>) : {},
      problem: row?.problem ? (JSON.parse(row.problem) as FinishProblem) : null,
      withdrawn: row ? (JSON.parse(row.withdrawn) as WithdrawnPr[]) : [],
    };
  }
  #setFinish(storyId: string, f: FinishRow) {
    this.#run(
      `INSERT INTO hub_story_finish(story_id,verified,approval,repos,problem,withdrawn,updated_at) VALUES (?,?,?,?,?,?,?)
       ON CONFLICT(story_id) DO UPDATE SET verified=excluded.verified,approval=excluded.approval,repos=excluded.repos,
       problem=excluded.problem,withdrawn=excluded.withdrawn,updated_at=excluded.updated_at`,
      storyId,
      f.verified ? JSON.stringify(f.verified) : null,
      f.approval ? JSON.stringify(f.approval) : null,
      JSON.stringify(f.repos),
      f.problem ? JSON.stringify(f.problem) : null,
      JSON.stringify(f.withdrawn),
      this.#now(),
    );
  }
  /** The merged repos of `repos` only: what stays when an approval ends without a merge. */
  #mergedOnly(repos: Record<string, FinishRepo>): Record<string, FinishRepo> {
    return Object.fromEntries(Object.entries(repos).filter(([, r]) => r.state === "merged"));
  }
  /**
   * An ended approval: no approval, no checked commits, merged repos kept but those in `drop` (they get new work), and
   * every other repo's unmerged PR added to the withdrawn PRs the PL Office closes (once each).
   */
  #ended(f: FinishRow, drop: ReadonlySet<string> = new Set()): FinishRow {
    const withdrawn = [...f.withdrawn];
    for (const [repoId, r] of Object.entries(f.repos))
      if (r.state !== "merged" && !withdrawn.some((w) => w.repoId === repoId && w.prNumber === r.prNumber))
        withdrawn.push({ repoId, prNumber: r.prNumber, prUrl: r.prUrl });
    const repos = Object.fromEntries(Object.entries(this.#mergedOnly(f.repos)).filter(([id]) => !drop.has(id)));
    return { verified: null, approval: null, repos, problem: null, withdrawn };
  }
  #storyByNumber(number: unknown): StoryRow {
    if (typeof number !== "number" || !Number.isInteger(number) || number < 1) fail("INVALID", 400, "Story 번호는 1 이상의 정수입니다.");
    return this.#get<StoryRow>("SELECT * FROM hub_stories WHERE number=?", number) ?? fail("NOT_FOUND", 404, `Story #${number}이(가) 없습니다.`);
  }
  #finishView(s: StoryRow): FinishView {
    const f = this.#finish(s.id);
    const check = this.#get<{ summary: string | null }>("SELECT summary FROM hub_story_tasks WHERE story_id=? AND kind='verify'", s.id);
    return {
      storyId: s.id,
      number: s.number,
      title: s.title,
      state: s.state,
      fingerprint: s.fingerprint,
      summary: check?.summary ?? null,
      branches: this.#branches(s),
      checks: Object.fromEntries((JSON.parse(s.story_verify) as { repoId: string; checks: VerifyCheck[] }[]).map((v) => [v.repoId, v.checks])),
      verified: f.verified,
      approval: this.#approvalOut(f.approval),
      repos: f.repos,
      problem: f.problem,
      withdrawn: f.withdrawn,
    };
  }
  #approvalOut(a: FinishRow["approval"]): FinishApproval | null {
    if (!a) return null;
    return { macName: a.macName, at: a.at, recordHash: a.recordHash, ...(a.via === "web" ? { via: "web" as const, by: a.by ?? "" } : {}) };
  }
  /** The PL's 결과 승인 card (D49): only for its PL, only at 승인 대기 before an approval; null otherwise. */
  approvalView(a: Actor, storyId: string): ApprovalCard | null {
    const s = this.#story(storyId);
    if (s.pl_member_id !== a.member.id || s.state !== "awaiting_g4") return null;
    const f = this.#finish(s.id);
    if (f.approval) return null;
    const branches = this.#branches(s);
    const remotes = Object.fromEntries(
      branches.map((b) => [b.repoId, this.#get<{ remote: string }>("SELECT remote FROM hub_repos WHERE id=?", b.repoId)?.remote ?? ""]),
    );
    const checks = Object.fromEntries((JSON.parse(s.story_verify) as { repoId: string; checks: VerifyCheck[] }[]).map((v) => [v.repoId, v.checks]));
    return { fingerprint: s.fingerprint, verified: f.verified, checks, remotes };
  }
  /**
   * The PL's web result approval (D49): the PL's login session stands in for the Mac. It names the fingerprint and the
   * checked commits the page showed; a stale page is STALE and records nothing. The same approval again (a double click)
   * is `already`; any other approval over one is STATE, so the first of the web and `team finish` wins.
   */
  approveOnWeb(a: Actor, storyId: string, v: { fingerprint: unknown; commits: unknown }): { already: boolean } {
    return transaction(this.#db, () => {
      const s = this.#story(storyId);
      this.#assertPl(a, s);
      if (s.state !== "awaiting_g4") fail("STATE", 409, "검증을 통과해 승인을 기다리는 Story만 승인할 수 있습니다.");
      const f = this.#finish(s.id);
      if (!f.verified) fail("STATE", 409, "이 Story의 검증 커밋이 없습니다. 다시 검증한 뒤 승인하세요.");
      const commits = this.#storyCommits(s, v.commits);
      if (v.fingerprint !== s.fingerprint || Object.entries(commits).some(([id, sha]) => f.verified![id] !== sha))
        fail("STALE", 409, "그사이 Story나 검증 결과가 바뀌었습니다. 화면을 새로 고쳐 다시 확인한 뒤 승인하세요.");
      const recordHash = createHash("sha256")
        .update(JSON.stringify(["web", s.id, s.fingerprint, commits, a.member.id]))
        .digest("hex");
      if (f.approval) {
        if (f.approval.recordHash === recordHash) return { already: true };
        fail("STATE", 409, "이미 승인된 Story입니다. PL의 Mac이 머지하고 있습니다.");
      }
      this.#setFinish(s.id, { ...f, approval: { macId: null, macName: "웹 승인", recordHash, at: this.#now(), via: "web", by: a.member.name } });
      this.#event(s.id, null, a.member.id, "approved", `web · ${a.member.name}`);
      return { already: false };
    });
  }
  /** A Story the PL is to approve (by its number, from `team finish`) or the PL Office merges (by its id, from the
   * inbox), D48: for its PL only. */
  finishView(l: Link, key: unknown): FinishView {
    return transaction(this.#db, () => {
      const s = typeof key === "string" ? this.#story(key) : this.#storyByNumber(key);
      this.#assertPl(l, s);
      return this.#finishView(s);
    });
  }
  /**
   * The PL's local result approval (D48), from the PL's current Mac (`mac`) like an upload: the Story waits for it, the
   * approval names this Story's fingerprint and the very commits its last passed check ran on, and `recordHash` is the
   * approval record's sha256. The same record again is answered `already`; another record over an approval is STATE.
   */
  approveStory(
    l: Link,
    mac: { id: string; name: string } | null,
    storyId: string,
    a: { fingerprint: unknown; commits: unknown; recordHash: unknown },
  ): { already: boolean } {
    return transaction(this.#db, () => {
      const s = this.#story(storyId);
      this.#assertPl(l, s);
      const current = this.#currentMac(l, mac);
      if (s.state !== "awaiting_g4") fail("STATE", 409, "검증을 통과해 승인을 기다리는 Story만 승인할 수 있습니다.");
      if (typeof a.recordHash !== "string" || !/^[0-9a-f]{64}$/.test(a.recordHash)) fail("INVALID", 400, "recordHash는 승인 기록의 sha256(64자)이어야 합니다.");
      if (a.fingerprint !== s.fingerprint) fail("STALE", 409, "승인 기록이 지금 Story와 맞지 않습니다. `team finish`로 승인할 내용을 다시 보세요.");
      const f = this.#finish(s.id);
      if (!f.verified) fail("STATE", 409, "이 Story의 검증 커밋이 없습니다. Story 검증을 다시 한 뒤 승인하세요.");
      const commits = this.#storyCommits(s, a.commits);
      if (Object.entries(commits).some(([id, sha]) => f.verified![id] !== sha))
        fail("STALE", 409, "승인 기록의 커밋이 PL Office가 검증한 커밋과 다릅니다. `team finish`로 승인할 내용을 다시 보세요.");
      if (f.approval) {
        if (f.approval.recordHash === a.recordHash) return { already: true };
        fail("STATE", 409, "이미 승인된 Story입니다. PL Office가 머지하고 있습니다.");
      }
      this.#setFinish(s.id, { ...f, approval: { macId: current.id, macName: current.name, recordHash: a.recordHash, at: this.#now() } });
      this.#event(s.id, null, l.member.id, "approved", current.name);
      return { already: false };
    });
  }
  /**
   * What the PL Office reports while it merges an approved Story (D48). `repo`: one repo's PR opened, handed to a
   * person, or merged (a merged repo stays merged). `closed`: a person closed a handed PR without merging, so the
   * approval ends and the Story waits for the PL again. `reverify`: a Story base moved after its check, so the check is
   * ready again. `failed`: the re-check after merging the moved base branch failed, so the Story is open again with the
   * check failed. `done`: every repo is merged.
   */
  finishReport(l: Link, storyId: string, r: unknown): { ok: true } {
    return transaction(this.#db, () => {
      const s = this.#story(storyId);
      this.#assertPl(l, s);
      if (!isObject(r) || typeof r.kind !== "string") fail("INVALID", 400, "kind가 필요합니다.");
      const f = this.#finish(s.id);
      // A withdrawn PR is closed in whatever state the Story is: the Hub forgets it (a resend is nothing).
      if (r.kind === "withdrawn") {
        const left = f.withdrawn.filter((w) => !(w.repoId === r.repoId && w.prNumber === r.prNumber));
        if (left.length !== f.withdrawn.length) {
          this.#setFinish(s.id, { ...f, withdrawn: left });
          this.#event(s.id, null, l.member.id, "finish_withdrawn", `${String(r.repoId)} #${String(r.prNumber)}`);
        }
        return { ok: true as const };
      }
      if (s.state !== "awaiting_g4" || !f.approval) fail("STATE", 409, "승인되어 머지를 기다리는 Story가 아닙니다.");
      const repoIds = new Set(this.#branches(s).map((b) => b.repoId));
      const reason = (value: unknown, required: boolean): string | null => {
        if (value === null || value === undefined) return required ? fail("INVALID", 400, "reason이 필요합니다.") : null;
        if (!withinText(value, LIMITS.failureReasonMax) || !(value as string).trim()) fail("INVALID", 400, `reason은 ${LIMITS.failureReasonMax}자 이하의 글이어야 합니다.`);
        return value as string;
      };
      const repoOf = (value: unknown): string => (typeof value === "string" && repoIds.has(value) ? value : fail("INVALID", 400, "Story의 레포가 아닙니다."));
      const prNumberOf = (value: unknown): number =>
        typeof value === "number" && Number.isInteger(value) && value > 0 ? value : fail("INVALID", 400, "prNumber는 1 이상의 정수입니다.");
      switch (r.kind) {
        case "repo": {
          const repoId = repoOf(r.repoId);
          if (!["opened", "handed", "merged"].includes(r.state as string)) fail("INVALID", 400, "state는 opened, handed, merged 중 하나입니다.");
          const state = r.state as FinishRepo["state"];
          const prUrl = prUrlOf(r.prUrl) ?? fail("INVALID", 400, "PR 주소가 https 주소가 아닙니다.");
          const mergeCommit = state === "merged" ? (typeof r.mergeCommit === "string" && LIMITS.mergeCommit.test(r.mergeCommit) ? r.mergeCommit : fail("INVALID", 400, "머지 커밋이 필요합니다.")) : null;
          const next: FinishRepo = { state, prNumber: prNumberOf(r.prNumber), prUrl, mergeCommit, reason: reason(r.reason, false) };
          const was = f.repos[repoId];
          if (was?.state === "merged") {
            if (state === "merged" && was.mergeCommit === mergeCommit) return { ok: true as const };
            fail("STATE", 409, "이미 머지된 레포입니다.");
          }
          this.#setFinish(s.id, { ...f, repos: { ...f.repos, [repoId]: next }, problem: null });
          if (was?.state !== state) this.#event(s.id, null, l.member.id, `finish_${state}`, `${repoId} ${prUrl}`);
          return { ok: true as const };
        }
        case "closed": {
          const repoId = repoOf(r.repoId);
          const prNumber = prNumberOf(r.prNumber);
          if (f.repos[repoId]?.prNumber !== prNumber || f.repos[repoId]?.state === "merged") fail("STATE", 409, "그 레포에서 사람에게 넘긴 PR이 아닙니다.");
          // The approval ends but the checked commits stay, so the PL can approve again. The closed PR itself is closed
          // already; every other open Story PR is withdrawn.
          const others = Object.fromEntries(Object.entries(f.repos).filter(([id]) => id !== repoId));
          this.#setFinish(s.id, { ...this.#ended({ ...f, repos: others }), verified: f.verified });
          this.#event(s.id, null, l.member.id, "finish_closed", `${repoId} #${prNumber}`);
          return { ok: true as const };
        }
        case "reverify":
        case "failed": {
          const why = reason(r.reason, true) as string;
          const v = this.#get<TaskRow>("SELECT * FROM hub_story_tasks WHERE story_id=? AND kind='verify'", s.id) as TaskRow;
          if (r.kind === "reverify")
            this.#run(
              `UPDATE hub_story_tasks SET state='ready',claimed_by=NULL,claim_id=NULL,claimed_at=NULL,heartbeat_at=NULL,stage=NULL,updated_at=? WHERE id=?`,
              this.#now(), v.id,
            );
          else
            this.#run(
              `UPDATE hub_story_tasks SET state='failed',failure=?,claimed_by=NULL,claimed_at=NULL,heartbeat_at=NULL,stage=NULL,updated_at=? WHERE id=?`,
              why, this.#now(), v.id,
            );
          this.#touchColumn(v.id);
          this.#run("UPDATE hub_stories SET state='open',updated_at=? WHERE id=?", this.#now(), s.id);
          this.#setFinish(s.id, this.#ended(f));
          this.#event(s.id, v.id, l.member.id, r.kind === "reverify" ? "finish_reverify" : "finish_failed", why);
          return { ok: true as const };
        }
        case "done": {
          const missing = [...repoIds].filter((id) => f.repos[id]?.state !== "merged");
          if (missing.length) fail("STATE", 409, "아직 머지되지 않은 레포가 있습니다.");
          this.#run("UPDATE hub_stories SET state='done',updated_at=? WHERE id=?", this.#now(), s.id);
          this.#setFinish(s.id, { ...f, problem: null });
          this.#event(s.id, null, l.member.id, "completed");
          return { ok: true as const };
        }
        case "problem": {
          const why = reason(r.reason, true) as string;
          if (f.problem?.reason !== why) this.#setFinish(s.id, { ...f, problem: { reason: why, at: this.#now() } });
          return { ok: true as const };
        }
        default:
          return fail("INVALID", 400, "kind는 repo, closed, reverify, failed, done, problem 중 하나입니다.");
      }
    });
  }
  /**
   * A Story at 승인 대기 whose passed check kept no commits (a check from before D48) is checked again, so it can be
   * approved: its check is ready again and the Story is open. Only its PL, only without an approval.
   */
  recheckStory(l: Actor, storyId: string): { ok: true } {
    return transaction(this.#db, () => {
      const s = this.#story(storyId);
      this.#assertPl(l, s);
      const f = this.#finish(s.id);
      if (s.state !== "awaiting_g4" || f.verified || f.approval) fail("STATE", 409, "검증 커밋 없이 승인을 기다리는 Story만 다시 검증할 수 있습니다.");
      const v = this.#get<TaskRow>("SELECT * FROM hub_story_tasks WHERE story_id=? AND kind='verify'", s.id) as TaskRow;
      this.#run(
        `UPDATE hub_story_tasks SET state='ready',claimed_by=NULL,claim_id=NULL,claimed_at=NULL,heartbeat_at=NULL,stage=NULL,updated_at=? WHERE id=?`,
        this.#now(), v.id,
      );
      this.#touchColumn(v.id);
      this.#run("UPDATE hub_stories SET state='open',updated_at=? WHERE id=?", this.#now(), s.id);
      this.#event(s.id, v.id, l.member.id, "recheck");
      return { ok: true as const };
    });
  }
  /** The local approval, the per-repo merges and a stuck merge's reason, for the Story page; null before any of them. */
  storyFinish(storyId: string): { approval: FinishApproval | null; repos: Record<string, FinishRepo>; problem: FinishProblem | null } | null {
    const f = this.#finish(storyId);
    if (!f.approval && !Object.keys(f.repos).length) return null;
    return { approval: this.#approvalOut(f.approval), repos: f.repos, problem: f.problem };
  }

  /** Each Story repo with a dev branch other than its base branch, or with a dev record (D50), in the Story's order. */
  #devRepos(s: StoryRow): DevRepo[] {
    const rows = new Map(
      this.#all<{ repo_id: string; want: "dev" | "revert" | null; want_commit: string | null; dev: string | null; merged: string; revert: string | null; reason: string | null }>(
        "SELECT repo_id,want,want_commit,dev,merged,revert,reason FROM hub_story_dev WHERE story_id=?",
        s.id,
      ).map((r) => [r.repo_id, r]),
    );
    return this.#branches(s).flatMap((b) => {
      const named = this.#get<{ dev_branch: string | null }>("SELECT dev_branch FROM hub_repos WHERE id=?", b.repoId)?.dev_branch ?? null;
      const devBranch = named && named !== b.baseBranch ? named : null;
      const row = rows.get(b.repoId);
      if (!devBranch && !row) return [];
      return [{
        ...b,
        devBranch,
        want: row?.want ?? null,
        wantCommit: row?.want_commit ?? null,
        dev: row?.dev ? (JSON.parse(row.dev) as DevPr) : null,
        merged: row ? (JSON.parse(row.merged) as DevRepo["merged"]) : [],
        revert: row?.revert ? (JSON.parse(row.revert) as RevertPr) : null,
        reason: row?.reason ?? null,
      }];
    });
  }
  #setDev(storyId: string, repoId: string, r: Pick<DevRepo, "want" | "wantCommit" | "dev" | "merged" | "revert" | "reason">) {
    this.#run(
      `INSERT INTO hub_story_dev(story_id,repo_id,want,want_commit,dev,merged,revert,reason,updated_at) VALUES (?,?,?,?,?,?,?,?,?)
       ON CONFLICT(story_id,repo_id) DO UPDATE SET want=excluded.want,want_commit=excluded.want_commit,dev=excluded.dev,
       merged=excluded.merged,revert=excluded.revert,reason=excluded.reason,updated_at=excluded.updated_at`,
      storyId, repoId, r.want, r.wantCommit, r.dev ? JSON.stringify(r.dev) : null, JSON.stringify(r.merged), r.revert ? JSON.stringify(r.revert) : null, r.reason, this.#now(),
    );
  }
  /**
   * What the PL may press for one repo (D50). A dev PR: only from the 결과 승인 card (승인 대기, no approval yet, a
   * verified commit), with a dev branch, no request waiting, no open or merged dev PR of that very commit, and no revert
   * open or merged: after a merged revert, git takes the reverted commits as merged already, so a newer dev PR would
   * leave them out of dev (review 1 of U57). A revert: some dev PR of this Story merged, none open, a Story not done (a
   * cancelled one included), no request waiting, no revert PR open or merged.
   */
  #devCan(s: StoryRow, f: FinishRow, r: DevRepo, isPl: boolean): { verified: string | null; canOpen: boolean; canRevert: boolean } {
    const verified = f.verified?.[r.repoId] ?? null;
    const same = r.dev !== null && r.dev.commit === verified && r.dev.state !== "closed";
    const reverting = r.revert !== null && r.revert.state !== "closed";
    const canOpen =
      isPl && s.state === "awaiting_g4" && !f.approval && verified !== null && r.devBranch !== null && r.want === null && !same && !reverting;
    const canRevert =
      isPl && s.state !== "done" && r.merged.length > 0 && r.dev?.state !== "opened" && r.want === null && !reverting;
    return { verified, canOpen, canRevert };
  }
  /** The dev section of a Story page (D50), for anyone who may see the Story; null when no repo has a dev branch or record. */
  devCard(a: Actor, storyId: string): DevCard | null {
    const s = this.#story(storyId);
    const repos = this.#devRepos(s);
    if (!repos.length) return null;
    const f = this.#finish(s.id);
    const isPl = s.pl_member_id === a.member.id;
    return { repos: repos.map((r) => ({ ...r, ...this.#devCan(s, f, r, isPl) })) };
  }
  #devRepo(s: StoryRow, repoId: unknown): DevRepo {
    return this.#devRepos(s).find((r) => r.repoId === repoId) ?? fail("STATE", 409, "dev 브랜치가 있는 이 Story의 레포가 아닙니다.");
  }
  /**
   * The PL asks the PL Office to open a PR of a repo's verified commit into its dev branch (D50). `commit` is the one the
   * page showed: another one is STALE. The same request again, or a dev PR of that commit open or merged, is `already`.
   */
  requestDev(a: Actor, storyId: string, repoId: unknown, commit: unknown): { already: boolean } {
    return transaction(this.#db, () => {
      const s = this.#story(storyId);
      this.#assertPl(a, s);
      const r = this.#devRepo(s, repoId);
      const f = this.#finish(s.id);
      const can = this.#devCan(s, f, r, true);
      if ((r.want === "dev" && r.wantCommit === commit) || (r.dev && r.dev.commit === commit && r.dev.state !== "closed")) return { already: true };
      if (s.state === "awaiting_g4" && !f.approval && can.verified !== null && commit !== can.verified)
        fail("STALE", 409, "그사이 검증 결과가 바뀌었습니다. 화면을 새로 고친 뒤 다시 누르세요.");
      if (!can.canOpen) fail("STATE", 409, "결과 승인 전, 검증한 커밋이 있을 때만 dev에 PR을 열 수 있습니다.");
      // A revert a person closed unmerged is over: the new round may be reverted again.
      this.#setDev(s.id, r.repoId, { ...r, want: "dev", wantCommit: can.verified, reason: null, revert: null });
      this.#event(s.id, null, a.member.id, "dev_requested", `${r.repoId} ${can.verified}`);
      return { already: false };
    });
  }
  /** The PL asks the PL Office to open a PR into dev that reverts the repo's merged dev PR (D50). */
  requestDevRevert(a: Actor, storyId: string, repoId: unknown): { already: boolean } {
    return transaction(this.#db, () => {
      const s = this.#story(storyId);
      this.#assertPl(a, s);
      const r = this.#devRepo(s, repoId);
      if (r.want === "revert" || (r.revert && r.revert.state !== "closed")) return { already: true };
      if (!this.#devCan(s, this.#finish(s.id), r, true).canRevert) fail("STATE", 409, "dev에 머지된 PR이 있고 Story가 완료되지 않았을 때만 되돌릴 수 있습니다.");
      this.#setDev(s.id, r.repoId, { ...r, want: "revert", reason: null });
      this.#event(s.id, null, a.member.id, "dev_revert_requested", r.repoId);
      return { already: false };
    });
  }
  /** What the PL Office opens or follows for a Story's dev QA (D50): for its PL only. */
  devView(l: Link, storyId: unknown): DevView {
    return transaction(this.#db, () => {
      const s = this.#story(storyId);
      this.#assertPl(l, s);
      return { storyId: s.id, number: s.number, title: s.title, state: s.state, repos: this.#devRepos(s) };
    });
  }
  /**
   * What the PL Office reports (D50). `dev`: the dev PR of a verified commit, opened or as it is now (merged, closed, a
   * new head); it answers a request for that commit. `revert`: the revert PR; it answers a revert request. `failed`: the
   * request could not be done, said until the next one.
   */
  devReport(l: Link, storyId: string, r: unknown): { ok: true } {
    return transaction(this.#db, () => {
      const s = this.#story(storyId);
      this.#assertPl(l, s);
      if (!isObject(r) || typeof r.kind !== "string") fail("INVALID", 400, "kind가 필요합니다.");
      const repo = this.#devRepos(s).find((x) => x.repoId === r.repoId) ?? fail("INVALID", 400, "dev 브랜치가 있는 Story의 레포가 아닙니다.");
      const stateOf = (value: unknown): DevPr["state"] =>
        value === "opened" || value === "merged" || value === "closed" ? value : fail("INVALID", 400, "state는 opened, merged, closed 중 하나입니다.");
      const prNumberOf = (value: unknown): number =>
        typeof value === "number" && Number.isInteger(value) && value > 0 ? value : fail("INVALID", 400, "prNumber는 1 이상의 정수입니다.");
      const prUrl = (value: unknown): string => prUrlOf(value) ?? fail("INVALID", 400, "PR 주소가 https 주소가 아닙니다.");
      const commitOf = (value: unknown, what: string): string =>
        typeof value === "string" && LIMITS.mergeCommit.test(value) ? value : fail("INVALID", 400, `${what}는 커밋 id(40자 또는 64자)여야 합니다.`);
      switch (r.kind) {
        case "dev": {
          const state = stateOf(r.state);
          const commit = commitOf(r.commit, "commit");
          const dev: DevPr = {
            state,
            prNumber: prNumberOf(r.prNumber),
            prUrl: prUrl(r.prUrl),
            commit,
            head: commitOf(r.head, "head"),
            mergeCommit: state === "merged" ? commitOf(r.mergeCommit, "mergeCommit") : null,
          };
          const answered = repo.want === "dev" && repo.wantCommit === commit;
          // Every merged dev PR is kept, so a revert takes back all this Story brought to dev, not only the last one.
          const merged =
            dev.mergeCommit && !repo.merged.some((m) => m.mergeCommit === dev.mergeCommit)
              ? [...repo.merged, { prNumber: dev.prNumber, mergeCommit: dev.mergeCommit, head: dev.head }]
              : repo.merged;
          this.#setDev(s.id, repo.repoId, { ...repo, dev, merged, ...(answered ? { want: null, wantCommit: null, reason: null } : {}) });
          if (repo.dev?.state !== state || repo.dev?.prNumber !== dev.prNumber) this.#event(s.id, null, l.member.id, `dev_${state}`, `${repo.repoId} ${dev.prUrl}`);
          return { ok: true as const };
        }
        case "revert": {
          const revert: RevertPr = { state: stateOf(r.state), prNumber: prNumberOf(r.prNumber), prUrl: prUrl(r.prUrl) };
          const answered = repo.want === "revert";
          this.#setDev(s.id, repo.repoId, { ...repo, revert, ...(answered ? { want: null, wantCommit: null, reason: null } : {}) });
          if (repo.revert?.state !== revert.state || repo.revert?.prNumber !== revert.prNumber)
            this.#event(s.id, null, l.member.id, `dev_revert_${revert.state}`, `${repo.repoId} ${revert.prUrl}`);
          return { ok: true as const };
        }
        case "failed": {
          if (!withinText(r.reason, LIMITS.failureReasonMax) || !(r.reason as string).trim()) fail("INVALID", 400, `reason은 ${LIMITS.failureReasonMax}자 이하의 글이어야 합니다.`);
          this.#setDev(s.id, repo.repoId, { ...repo, want: null, wantCommit: null, reason: r.reason as string });
          this.#event(s.id, null, l.member.id, "dev_failed", `${repo.repoId} ${r.reason as string}`.slice(0, 500));
          return { ok: true as const };
        }
        default:
          return fail("INVALID", 400, "kind는 dev, revert, failed 중 하나입니다.");
      }
    });
  }

  /** The PL records that the human G4 decision was made; only a Story waiting for it can finish. Kept for the board's
   * own tests; the link's `complete` route goes through `finishReport` (D48), which needs the approval and the merges. */
  completeStory(l: Link, storyId: string): { ok: true } {
    return transaction(this.#db, () => {
      const s = this.#story(storyId);
      this.#assertPl(l, s);
      if (s.state !== "awaiting_g4") fail("STATE", 409, "검증을 통과해 G4를 기다리는 Story만 완료할 수 있습니다.");
      this.#run("UPDATE hub_stories SET state='done',updated_at=? WHERE id=?", this.#now(), s.id);
      this.#event(s.id, null, l.member.id, "completed");
      return { ok: true as const };
    });
  }

  /**
   * What a returning Office needs: its own open Task (only one this link can report on, so a work Task of
   * another repo is not offered), and, for Stories the member leads, held or failed Tasks and Stories ready to verify.
   */
  inbox(l: Link): StoryInbox {
    const mine = this.#get<{ id: string; claim_id: string; story_id: string; state: "claimed" | "failed" }>(
      `SELECT id,claim_id,story_id,state FROM hub_story_tasks
       WHERE claimed_by=? AND state IN ('claimed','failed') AND (repo_id IS NULL OR repo_id=?)`,
      l.member.id, l.repoId,
    );
    const alerts = this.#all<{ id: string; story_id: string; number: number; state: TaskState; heartbeat_at: number | null }>(
      `SELECT t.id,t.story_id,t.number,t.state,t.heartbeat_at FROM hub_story_tasks t JOIN hub_stories s ON s.id=t.story_id
       WHERE s.pl_member_id=? AND t.state IN ('claimed','failed') ORDER BY t.number`,
      l.member.id,
    ).flatMap((t) => {
      const state = this.#viewState(t);
      return stuck(state) ? [{ taskId: t.id, storyId: t.story_id, number: t.number, state }] : [];
    });
    const verifyReady = this.#all<{ id: string }>(
      `SELECT s.id FROM hub_stories s JOIN hub_story_tasks t ON t.story_id=s.id AND t.kind='verify'
       WHERE s.pl_member_id=? AND s.state='open' AND t.state='ready' AND ${NOT_OLD_WAY} ORDER BY s.number`,
      l.member.id,
    ).map((row) => row.id);
    const finishReady = this.#all<{ id: string }>(
      `SELECT s.id FROM hub_stories s JOIN hub_story_finish f ON f.story_id=s.id
       WHERE s.pl_member_id=? AND ((s.state='awaiting_g4' AND f.approval IS NOT NULL) OR f.withdrawn<>'[]') ORDER BY s.number`,
      l.member.id,
    ).map((row) => row.id);
    // D50: a dev request waits, or a dev or revert PR is still open on a Story not done (a done Story's is left to people).
    const devReady = this.#all<{ id: string }>(
      `SELECT DISTINCT s.id,s.number FROM hub_stories s JOIN hub_story_dev d ON d.story_id=s.id
       WHERE s.pl_member_id=? AND (d.want IS NOT NULL OR (s.state<>'done' AND
         (json_extract(d.dev,'$.state')='opened' OR json_extract(d.revert,'$.state')='opened'))) ORDER BY s.number`,
      l.member.id,
    ).map((row) => row.id);
    return {
      mine: mine ? { taskId: mine.id, claimId: mine.claim_id, storyId: mine.story_id, state: mine.state } : null,
      alerts,
      verifyReady,
      finishReady,
      devReady,
    };
  }

  stories(_a: Actor, projectId: string): StorySummary[] {
    const project = this.#project(projectId);
    const tasks = this.#all<{ story_id: string; state: TaskState; heartbeat_at: number | null }>(
      `SELECT t.story_id,t.state,t.heartbeat_at FROM hub_story_tasks t JOIN hub_stories s ON s.id=t.story_id
       WHERE s.project_id=? AND t.kind='work'`,
      project.id,
    );
    return this.#all<StoryRow & { pl_name: string }>(
      `SELECT s.*,m.name pl_name FROM hub_stories s JOIN hub_members m ON m.id=s.pl_member_id
       WHERE s.project_id=? ORDER BY s.number DESC`,
      project.id,
    ).map((s) => {
      const own = tasks.filter((t) => t.story_id === s.id);
      return {
        id: s.id,
        number: s.number,
        title: s.title,
        state: s.state,
        pl: { id: s.pl_member_id, name: s.pl_name },
        merged: own.filter((t) => t.state === "merged").length,
        total: own.length,
        held: own.filter((t) => this.#viewState(t) === "held").length,
        failed: own.filter((t) => t.state === "failed").length,
      };
    });
  }

  /** Repos the Story works in: its work Tasks' repos plus the Story verification's, by repo name. */
  #branches(s: StoryRow): StoryView["branches"] {
    const used = new Set([
      ...this.#all<{ repo_id: string }>(
        "SELECT DISTINCT repo_id FROM hub_story_tasks WHERE story_id=? AND kind='work'", s.id,
      ).map((r) => r.repo_id),
      ...(JSON.parse(s.story_verify) as { repoId: string }[]).map((v) => v.repoId),
    ]);
    return this.#all<{ id: string; name: string; base_branch: string }>(
      "SELECT r.id,r.name,pr.base_branch FROM hub_project_repos pr JOIN hub_repos r ON r.id=pr.repo_id WHERE pr.project_id=?",
      s.project_id,
    )
      .filter((r) => used.has(r.id))
      .sort((a, b) => compare(a.name, b.name) || compare(a.id, b.id))
      .map((r) => ({ repoId: r.id, repoName: r.name, baseBranch: r.base_branch, storyBase: storyBaseBranch(s.number) }));
  }

  story(a: Actor, storyId: string): StoryView {
    const s = this.#story(storyId);
    const pl = this.#get<{ name: string }>("SELECT name FROM hub_members WHERE id=?", s.pl_member_id);
    const depsOf = new Map<string, number[]>();
    for (const d of this.#all<{ task_id: string; number: number }>(
      `SELECT d.task_id,p.number FROM hub_task_deps d JOIN hub_story_tasks p ON p.id=d.dep_id
       JOIN hub_story_tasks t ON t.id=d.task_id WHERE t.story_id=? ORDER BY p.number`,
      s.id,
    ))
      depsOf.set(d.task_id, [...(depsOf.get(d.task_id) ?? []), d.number]);
    const tasks = this.#all<TaskRow & { repo_name: string | null; assignee_name: string | null }>(
      `SELECT t.*,r.name repo_name,m.name assignee_name FROM hub_story_tasks t
       LEFT JOIN hub_repos r ON r.id=t.repo_id LEFT JOIN hub_members m ON m.id=t.claimed_by
       WHERE t.story_id=? ORDER BY t.number`,
      s.id,
    ).map(
      (t): TaskView => ({
        id: t.id,
        nodeId: t.node_id,
        number: t.number,
        kind: t.kind,
        repo: t.repo_id ? { id: t.repo_id, name: t.repo_name as string } : null,
        title: t.title,
        spec: t.spec,
        files: JSON.parse(t.files) as string[],
        state: this.#viewState(t),
        deps: depsOf.get(t.id) ?? [],
        assignee: t.claimed_by ? { id: t.claimed_by, name: t.assignee_name as string } : null,
        heartbeatAt: t.heartbeat_at,
        stage: t.stage,
        mergeLock: t.merge_lock === 1,
        branch: t.kind === "work" ? taskBranch(s.number, t.number) : null,
        prUrl: t.pr_url,
        mergeCommit: t.merge_commit,
        summary: t.summary,
        assumptions: t.assumptions ? (JSON.parse(t.assumptions) as string[]) : [],
        failure: t.failure,
        memo: t.memo,
      }),
    );
    return {
      id: s.id,
      number: s.number,
      projectId: s.project_id,
      title: s.title,
      body: s.body,
      risk: s.risk,
      state: s.state,
      pl: { id: s.pl_member_id, name: pl?.name ?? "" },
      isPl: s.pl_member_id === a.member.id,
      branches: this.#branches(s),
      tasks,
      createdAt: s.created_at,
    };
  }

  /** One Task with its Story, for the web's Task page. */
  taskDetail(a: Actor, taskId: string): { story: StoryView; task: TaskView } {
    const t = this.#found(taskId);
    const story = this.story(a, t.story_id);
    return { story, task: story.tasks.find((x) => x.id === t.id) as TaskView };
  }

  /** A member works automatically unless they turned it off; no row means on. */
  autoWork(memberId: string): boolean {
    const row = this.#get<{ auto_work: number }>("SELECT auto_work FROM hub_work_settings WHERE member_id=?", memberId);
    return row ? row.auto_work === 1 : true;
  }
  /** Off stops `claimNext` only: the open Task, a pick, a web rerun and the PL's `claimVerify` go on. */
  setAutoWork(member: Member, on: boolean): { autoWork: boolean } {
    return transaction(this.#db, () => {
      if (typeof on !== "boolean") fail("INVALID", 400, "켜기 또는 끄기를 골라주세요.");
      this.#run(
        `INSERT INTO hub_work_settings(member_id,auto_work,updated_at) VALUES (?,?,?)
         ON CONFLICT(member_id) DO UPDATE SET auto_work=excluded.auto_work,updated_at=excluded.updated_at`,
        member.id, on ? 1 : 0, this.#now(),
      );
      return { autoWork: on };
    });
  }

  #owns(memberId: string, repoId: string | null) {
    return repoId !== null && !!this.#get("SELECT 1 FROM hub_repo_owners WHERE repo_id=? AND member_id=?", repoId, memberId);
  }
  /** The member owns every repo of the project, and it has one at least: who may start and approve a Story plan. */
  ownsProject(memberId: string, projectId: string): boolean {
    const row = this.#get<{ n: number; owned: number }>(
      `SELECT COUNT(*) n,COUNT(o.member_id) owned FROM hub_project_repos pr
       LEFT JOIN hub_repo_owners o ON o.repo_id=pr.repo_id AND o.member_id=? WHERE pr.project_id=?`,
      memberId, projectId,
    ) as { n: number; owned: number };
    return row.n > 0 && row.owned === row.n;
  }
  /**
   * On a Hub that runs kit plans (hub-story-runs-on-kit H3, E10, D8): the first time only, every Story that is a draft
   * or open then is an old-engine Story and hands out no new Task from now on (`claimNext`, a web pick, the Story
   * check), while a Task already claimed finishes its attempt and its assignee may still rerun it. The first time is
   * kept (`hub_old_way_since`), so a Story uploaded after it (`team upload`, O2) runs as before. Returns how many
   * Stories it stopped; nothing is deleted.
   */
  stopOldWay(): number {
    return transaction(this.#db, () => {
      if (this.#get("SELECT 1 FROM hub_old_way_since WHERE id=1")) return 0;
      const now = this.#now();
      this.#run("INSERT INTO hub_old_way_since(id,at) VALUES (1,?)", now);
      const rows = this.#all<{ id: string }>("SELECT id FROM hub_stories WHERE state IN ('draft','open') ORDER BY number");
      for (const r of rows) {
        this.#run("INSERT INTO hub_old_way_stories(story_id,at) VALUES (?,?)", r.id, now);
        this.#event(r.id, null, null, "old_way");
      }
      return rows.length;
    });
  }
  /** Whether the old-way stop holds this Story (`stopOldWay`). */
  oldWayStopped(storyId: string): boolean {
    return !!this.#get("SELECT 1 FROM hub_old_way_stories WHERE story_id=?", storyId);
  }

  /** The Story this member published under `key`, if any (publish keys are per PL). */
  storyByKey(memberId: string, key: string): { id: string; number: number; state: StoryState } | null {
    return this.#get<{ id: string; number: number; state: StoryState }>(
      "SELECT id,number,state FROM hub_stories WHERE pl_member_id=? AND create_key=?", memberId, key,
    ) ?? null;
  }
  /**
   * Why the member cannot pick this Task on the web now, in check order; null when they can. `linked` is the
   * repos the member's Office is taking now (the caller decides: `HubStore.reachableRepos`). BUSY comes before
   * NOT_LINKED: an Office working a Task reads only that Task's repo, so its other links go stale while it is busy.
   * The automatic-work switch is not a reason.
   */
  #pickBlock(memberId: string, t: TaskRow, linked: ReadonlySet<string>): PickBlock | null {
    if (t.kind !== "work" || t.state !== "ready" || this.#story(t.story_id).state !== "open") return "STATE";
    if (this.oldWayStopped(t.story_id)) return "OLD_WAY";
    if (!this.#owns(memberId, t.repo_id)) return "FORBIDDEN";
    if (this.#openTask(memberId)) return "BUSY";
    if (!linked.has(t.repo_id as string)) return "NOT_LINKED";
    return null;
  }
  /** The one rule behind the pick button on every screen; `pickTask` refuses by the same checks. */
  #pickState(memberId: string, t: TaskRow, linked: ReadonlySet<string>): PickState {
    switch (this.#pickBlock(memberId, t, linked)) {
      case "STATE":
      case "OLD_WAY":
      case "FORBIDDEN":
        return "no";
      case "NOT_LINKED":
        return "not-linked";
      case "BUSY":
        return "busy";
      default:
        return this.autoWork(memberId) ? "auto-on" : "yes";
    }
  }
  /**
   * The member picks a ready Task on the web. The hub claims it for them on the spot, as `claimNext` would, and
   * their Office takes the claim over on its next recovery (inbox `mine`). Works with automatic work on or off.
   */
  pickTask(member: Member, taskId: string, linked: ReadonlySet<string>): { ok: true } {
    return transaction(this.#db, () => {
      const t = this.#found(taskId);
      const block = this.#pickBlock(member.id, t, linked);
      if (block) {
        const [status, message] = PICK_REFUSALS[block];
        fail(block, status, message);
      }
      this.#claim(t.id, member.id);
      this.#event(t.story_id, t.id, member.id, "picked");
      return { ok: true as const };
    });
  }

  /** The Task is the member's claim now (stored state `claimed`): a second click on 작업하기 or 다시 시도 already went through. */
  claimedBy(memberId: string, taskId: string): boolean {
    const t = this.#task(taskId);
    return t !== undefined && t.state === "claimed" && t.claimed_by === memberId;
  }
  /** The web's buttons for one Task, by the rules `pickTask`, `rerunTask`, `releaseTask` and `cancelTask` check. */
  taskActions(member: Member, taskId: string, linked: ReadonlySet<string>): TaskActions {
    const t = this.#found(taskId);
    const lead = this.#plOrAdmin({ member }, this.#story(t.story_id));
    const cancellable = lead && t.kind === "work" && !ENDED.includes(t.state);
    return {
      pick: this.#pickState(member.id, t, linked),
      rerun: this.#rerunState(member.id, t, linked),
      release: lead && stuck(this.#viewState(t)),
      cancel: !cancellable ? "no" : t.merge_lock === 1 ? "locked" : "yes",
    };
  }

  #card(t: CardRow, pick: PickState = "no"): WorkCard {
    return {
      taskId: t.id,
      number: t.number,
      kind: t.kind,
      title: t.title,
      repo: t.repo_id ? { id: t.repo_id, name: t.repo_name as string } : null,
      story: { id: t.story_id, number: t.story_number, title: t.story_title },
      state: this.#viewState(t),
      stage: t.stage,
      assignee: t.claimed_by ? { id: t.claimed_by, name: t.assignee_name as string } : null,
      prUrl: t.pr_url,
      failure: t.failure,
      heartbeatAt: t.heartbeat_at,
      updatedAt: t.updated_at,
      pick,
    };
  }
  /**
   * The member's own page: their open Task; ready work Tasks of open Stories in their repos, in claim order;
   * held or failed Tasks of Stories they lead; and the Tasks they merged last, newest first.
   */
  memberWork(memberId: string, linked: ReadonlySet<string>): MemberWork {
    const open = this.#get<CardRow>(`${CARD_SELECT} WHERE t.claimed_by=? AND t.state IN ('claimed','failed')`, memberId);
    const ready = this.#all<CardRow>(
      `${CARD_SELECT} WHERE t.kind='work' AND t.state='ready' AND s.state='open' AND ${NOT_OLD_WAY}
       AND t.repo_id IN (SELECT repo_id FROM hub_repo_owners WHERE member_id=?)
       ORDER BY s.created_at,t.number LIMIT ${READY_LIST_MAX}`,
      memberId,
    );
    const led = this.#all<CardRow>(
      `${CARD_SELECT} WHERE s.pl_member_id=? AND t.state IN ('claimed','failed') ORDER BY t.number`,
      memberId,
    ).filter((t) => stuck(this.#viewState(t)));
    const done = this.#all<CardRow>(
      `${CARD_SELECT} WHERE t.claimed_by=? AND t.state='merged' ORDER BY t.updated_at DESC,t.number DESC LIMIT ${DONE_LIST_MAX}`,
      memberId,
    );
    return {
      autoWork: this.autoWork(memberId),
      open: open ? this.#card(open) : null,
      ready: ready.map((t) => this.#card(t, this.#pickState(memberId, t, linked))),
      led: led.map((t) => this.#card(t)),
      done: done.map((t) => this.#card(t)),
    };
  }
}
