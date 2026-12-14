/**
 * The shapes a kit plan's Hub and Offices share (hub-story-runs-on-kit T2). Pure code that imports nothing outside
 * src/hub, so the hub bundle and the Office can both follow it.
 *
 * A kit plan is a PL's new Story on the team Hub. Its life:
 *
 * 1. `splitting`: the PL's Office leases the plan (`kit-split-next`), proposes the repo split (D4) and posts it
 *    (`kit-split-result`): one line per repo, in order. A failed proposal is `failed` until the PL retries.
 * 2. `proposed`: the PL removes, adds and orders repos and confirms (이대로 시작). Each repo becomes a share. Its
 *    executor is picked when the share can start (share-pool-distribution D1–D4): of the repo's owners other than the
 *    PL (the PL when it is the only owner; only the PL when 직접 수행 was on, E6), those whose Office can take it now,
 *    the one holding the fewest unfinished shares of the repo (under KIT_PLAN_LIMITS.ownerSharesMax), ties to the one
 *    given a share of the repo longest ago. With no one able, the share waits unassigned and is picked again later.
 *    A plan the PL's claude started from a Mac (`kit-plan-start`, mac-upload-starts-kit-plan S1) does not wait here:
 *    the Hub starts the proposal as it came when it arrives, unless it names a repo the PL no longer owns.
 * 3. `running`: shares run one at a time in that order (E5). A share is one kit session in its repo, on the kit commit
 *    the plan started with (E7). The executor's Office leases it (`kit-share-next`, on its link for the share's repo),
 *    keeps the lease alive (`kit-share-heartbeat`), runs a turn whenever the share waits on the Office, and reports
 *    the kit's message and the stage it read from the kit's files (`kit-share-report`, D5). While a turn runs, the
 *    Office also says when the kit's files show it building (`kit-share-progress`, E4); 계획 승인 itself moves the
 *    share to `building`. The PL answers on the web
 *    (보내기, 계획 승인, 수락 / 고쳐서 수락 / 방향이 다름), or from the PL's claude through the link of the PL's current
 *    Mac (`kit-plans`, `kit-plan-send`, `kit-plan-approve`, `kit-plan-review`, mac-upload-starts-kit-plan H3 (가)),
 *    which passes the turn back to the Office. After the PL's
 *    수락 and the Office's `accepted` report, the next share starts; the executor's Office merges the accepted share
 *    and reports it (`kit-share-merged`, D7). A share under way whose executor no longer owns its repo starts over, at
 *    the next lease, on the owner the same pick names now (S6c, kit-flow-followups D8): a fresh kit session from the
 *    base branch, its earlier words kept on the page.
 *    share-pool-distribution (D10, D11): an owner may hold up to KIT_PLAN_LIMITS.ownerSharesMax unfinished shares of a
 *    repo (S1a: held, not run at once). An Office that runs them lists the shares it holds on the link with every
 *    `kit-share-next` (`KitShareNextRequest.held`) and gets one more, each with its own lease and heartbeats, and says
 *    in each heartbeat whether that share's turn or merge runs now (`KitShareHeartbeatRequest.running`). An Office that
 *    sends neither gets one share per link at a time, as before.
 *    share-pool-distribution S3b (E7, E8): when GitHub refuses an accepted share's merge and a trial merge shows the share
 *    conflicts with its base branch now, the Office brings the base branch into the share's work copy and reports the
 *    conflict (`KitMergeResult` kind `conflict`). The Hub sends the share back to the Office as a turn of the same kit
 *    session (`KitShareRecord.conflict` open: the kit merges the base, resolves, rechecks and writes its final review
 *    again), then to the PL's final review; the PL's 수락 merges it again at the new accepted commit. A plan already done
 *    runs again until then. After KIT_PLAN_LIMITS.conflictRoundsMax such rounds a further conflict fails the merge
 *    (kitConflictGaveUpText), as a failed merge does today.
 * 4. `done` when every share is accepted; `cancelled` when the PL or a hub admin stops it.
 */

export const KIT_PLAN_LIMITS = {
  titleMax: 200,
  intentBytes: 65536,
  /** A share is one line about what that repo does. */
  shareTextMax: 500,
  sharesMax: 20,
  /** The PL's answer, or the note of 고쳐서 수락 / 방향이 다름. */
  plTextMax: 4000,
  /** The kit's message of a turn, and the request the Office itself sent it, kept exactly. */
  kitMessageBytes: 131072,
  /** The kit's messages of a turn before its last (`KitShareReport.before`): at most this many, this many bytes in all. */
  kitBeforeMax: 200,
  kitBeforeBytes: 131072,
  /** A plan or final review file the kit wrote, kept exactly. */
  docBytes: 262144,
  docPathMax: 300,
  failureMax: 4000,
  urlMax: 500,
  /** A lease without a heartbeat for this long has ended. */
  leaseMs: 600_000,
  /** share-pool-distribution D2: the most unfinished shares of one repo one member holds (S1a: held, not running). */
  ownerSharesMax: 3,
  /** share-pool-distribution S3b, E8: the kit's conflict fixes of one share; a conflict after them fails the merge. */
  conflictRoundsMax: 2,
  /** A conflict report's files (repo-relative paths, each at most `conflictPathMax`) and the base commits that touched them. */
  conflictFilesMax: 200,
  conflictPathMax: 500,
  conflictCommitsMax: 200,
  /** tracker-records-kit-plans T6: a share's 예상 시간, in whole minutes (999시간 at most). */
  estimateMinutesMax: 999 * 60,
  /** tracker-records-kit-plans T7: a merged share's work time, in whole seconds (a year at most). */
  workSecondsMax: 366 * 24 * 60 * 60,
} as const;

/** `splitting` is Office work; `proposed` waits for the PL; `running` has shares; `done` and `cancelled` are finished. */
export type KitPlanState = "splitting" | "proposed" | "running" | "done" | "failed" | "cancelled";
/**
 * A share's stage. `waiting`: an earlier share is not accepted yet (대기). `starting`: its turn has come and the kit
 * has said nothing yet. `talking`, `plan` (a plan waits for 계획 승인), `building`, `review` (the final review waits
 * for the PL's call), `accepted` and `failed` come from the executor's Office (D5). `cancelled`: the plan was stopped.
 */
export type KitShareStage = "waiting" | "starting" | "talking" | "plan" | "building" | "review" | "accepted" | "failed" | "cancelled";
/** The stages an Office reports. */
export type KitReportStage = "talking" | "plan" | "building" | "review" | "accepted" | "failed";
/**
 * The stage an Office may report while a turn still runs (`kit-share-progress`): the kit's files show it building (a
 * plan approved, small work's plan, or code changed with no plan, E4). The turn stays with the Office; the Hub moves a
 * share in `starting`, `talking` or `plan` to `building` and leaves a `building` share as it is.
 */
export type KitProgressStage = "building";
/** Who the share waits on now: the executor's Office runs a turn, or the PL answers. Null when neither (not started, finished). */
export type KitWaitingOn = "office" | "pl";
/** The PL's final review call, in the kit's words (REVIEW.md section 7). */
export type KitVerdict = "accept" | "fix" | "redirect";
/**
 * `kit`: the kit's message. `request`: what the Office itself sent the kit (the first request, or a nudge after a
 * retry). The PL's: `answer` (보내기), `approve` (계획 승인), and the final review calls `accept`, `fix`, `redirect`.
 * `handover`: the Hub's own line where the share started over on its repo's owner now (S6c, kit-flow-followups D8);
 * never sent to the kit.
 */
export type KitMessageKind = "kit" | "request" | "answer" | "approve" | KitVerdict | "handover";
export type KitMessage = { seq: number; turn: number; author: "kit" | "office" | "pl"; kind: KitMessageKind; text: string; at: number };
/** A file the kit wrote in the repo work copy, as the Office read it: its repo-relative path and exact text. */
export type KitDoc = { path: string; text: string };
/** Why the share's current turn went to the Office: its start, a PL message, or the PL's retry after a failure. */
export type KitTurnCause = "start" | "pl" | "retry";
/** A share's merge after acceptance (D7), as its Office reported it; null while it is still to do. */
export type KitMerge = { state: "merged"; prUrl: string; mergeCommit: string; at: number } | { state: "failed"; reason: string; at: number };
/**
 * share-pool-distribution S3b: the share's merge conflicted with its base branch. `round` counts the kit's fixes of this
 * share (1, 2); `open` while the kit's fix (or the retry of a fix that failed) is still to come back; `with` is the
 * other plan whose merge into the same repo touched the conflicting files (E7), null when none of them was a kit plan's;
 * `files` the files in conflict.
 */
export type KitConflict = { round: number; open: boolean; with: { planId: string; title: string } | null; files: string[]; at: number };

// ---- The repo-split step, for the PL's Office.

/**
 * A repo's line of the split. `estimateMinutes` (tracker-records-kit-plans T6, H2): the AI's estimate of the share's
 * work in whole minutes, 1..KIT_PLAN_LIMITS.estimateMinutesMax; absent or null when there is none (an older Office, a
 * proposal stored before T6). An older Hub ignores it.
 */
export type KitSplitShare = { repoId: string; text: string; estimateMinutes?: number | null };
/** Whether `v` is a share's estimate: whole minutes within KIT_PLAN_LIMITS.estimateMinutesMax. */
export const isKitEstimate = (v: unknown): v is number =>
  Number.isSafeInteger(v) && (v as number) >= 1 && (v as number) <= KIT_PLAN_LIMITS.estimateMinutesMax;
/** T6, E3: an estimate as the split form shows it: "4시간", "1시간 30분", "45분". */
export function kitEstimateText(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h === 0 ? `${m}분` : m === 0 ? `${h}시간` : `${h}시간 ${m}분`;
}
const ESTIMATE = /^(?:(\d{1,4})\s*시간)?\s*(?:(\d{1,5})\s*분)?$/u;
/**
 * T6, E3: what the PL typed in a repo's 예상 시간: "4시간", "90분" or "1시간 30분" (spaces optional) is that many
 * minutes, an empty field null (no estimate), and anything else, zero or more than estimateMinutesMax undefined.
 */
export function kitEstimateMinutes(typed: string): number | null | undefined {
  const t = typed.trim();
  if (t === "") return null;
  const m = ESTIMATE.exec(t);
  if (!m || (m[1] === undefined && m[2] === undefined)) return undefined;
  const total = Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0);
  return isKitEstimate(total) ? total : undefined;
}
/** T6: the reason a repo's 예상 시간 is refused, with the repo's name. */
export const kitEstimateRefused = (repo: string) =>
  `레포 ${repo}의 예상 시간은 4시간, 90분, 1시간 30분처럼 ${KIT_PLAN_LIMITS.estimateMinutesMax / 60}시간까지 적거나 비워 두세요.`;
export type KitSplitResult = { kind: "proposal"; shares: KitSplitShare[] } | { kind: "failed"; reason: string };
/** Everything the PL's Office needs to propose the split. `repos` is the project's repos now, each with its base branch. */
export type KitSplitRecord = {
  id: string;
  projectId: string;
  plMemberId: string;
  title: string;
  intent: string;
  direct: boolean;
  repos: { id: string; name: string; baseBranch: string }[];
};
export type KitSplitLease = { leaseId: string; revision: number; plan: KitSplitRecord };

// ---- A share, for its executor's Office.

/**
 * One turn's outcome from the executor's Office. `message` is the kit's last message, verbatim (required unless the
 * stage is `failed`); `before` the kit's earlier messages of the same turn, in order, each verbatim (only with
 * `message`; an older Office sends none and an older Hub ignores them: kit-flow-followups D1); `request` what the
 * Office itself sent the kit this turn, when the turn did not start from a PL message. `plan` and `review` are the
 * kit's plan and final review files (required with `plan` and `review`; when given with another stage they replace the
 * stored text). `commit` is the kit branch head (required with `accepted`);
 * `reason` why the turn failed (required with `failed`).
 */
export type KitShareReport = {
  stage: KitReportStage;
  message?: string;
  before?: string[];
  request?: string;
  plan?: KitDoc;
  review?: KitDoc;
  commit?: string;
  reason?: string;
};
/**
 * `conflict` (share-pool-distribution S3b): GitHub refused the merge and the accepted commit conflicts with the base
 * branch now (or, after a fix, still holds conflict markers in the files that conflicted); the Office has put the base
 * branch in the work copy. `files` the conflicting files; `commits` the base branch's commits (newest first) that
 * changed them since the share's branch left it, for the Hub to name the plan merged before (E7). An older Hub refuses
 * this kind (400): the Office then reports `failed` as before.
 *
 * tracker-records-kit-plans T7 (E5, H1): `workSeconds` on `merged` is how long the share's kit turns ran on this Office,
 * summed (each turn's claude run, conflict fixes and retries included); absent when the Office does not know it (an
 * older Office, or a session that started before it counted). The Hub keeps it for the merged record; a value it
 * cannot take is dropped, never a reason to refuse the merge.
 */
export type KitMergeResult =
  | { kind: "merged"; prUrl: string; mergeCommit: string; workSeconds?: number }
  | { kind: "failed"; reason: string }
  | { kind: "conflict"; files: string[]; commits: string[] };
/** `kit-share-merged` answers `{ ok, fixing }`: `fixing` when a `conflict` went back to the kit (an older Hub: absent). */
export type KitMergedReply = { ok: true; fixing: boolean };
/**
 * An earlier share of the same plan, accepted: what the first request of a later share names (E5). `repo.remote` is
 * the repo's address as the Hub keeps it (`host/path`, lower case): the executor's Office fetches the accepted commit
 * from there with its own git login, also for a repo it has no link for (F5).
 */
export type KitEarlierShare = {
  position: number;
  repo: { id: string; name: string; baseBranch: string; remote: string };
  text: string;
  commit: string;
  plan: KitDoc | null;
  review: KitDoc | null;
};
/**
 * What the executor's Office works from, from the Hub record alone. `work`: `turn` when the share waits on the Office
 * (run the kit with `input`, or start the session when `cause` is `start`), `merge` when it is accepted and not merged
 * yet, `wait` while the PL has the turn. `input` is the PL message that passed this turn, or null (start, retry).
 */
export type KitShareRecord = {
  shareId: string;
  planId: string;
  position: number;
  repo: { id: string; name: string; baseBranch: string };
  text: string;
  /**
   * `createdAt` (ms) is when the PL made the plan: an Office holding several shares runs the oldest plan's first
   * (share-pool-distribution D13). Absent from an older Hub.
   */
  plan: { title: string; intent: string; direct: boolean; pl: { id: string; name: string }; createdAt?: number };
  kit: { version: string; commit: string };
  stage: KitShareStage;
  turn: number;
  cause: KitTurnCause | null;
  waitingOn: KitWaitingOn | null;
  work: "turn" | "merge" | "wait";
  input: { kind: KitMessageKind; text: string } | null;
  messages: KitMessage[];
  planDoc: KitDoc | null;
  reviewDoc: KitDoc | null;
  commit: string | null;
  earlier: KitEarlierShare[];
  /**
   * How many times the share started over on a new executor (S6c, kit-flow-followups D10): a session folder an Office
   * made for another count is not this session. Absent from an older Hub: 0.
   */
  restarts?: number;
  /** share-pool-distribution S3b: the share's merge conflict and the kit's fix of it; absent or null when none. */
  conflict?: KitConflict | null;
};
export type KitShareLease = { leaseId: string; share: KitShareRecord };
/**
 * `kit-share-next` answers `{ lease: KitShareLease | null }`. share-pool-distribution D10: `held`, the ids of the shares
 * this Office instance holds on this link now, asks for one more: a share the holder holds and did not list comes back
 * first; otherwise the oldest share with Office work not held by a live lease, while the holder has fewer than
 * KIT_PLAN_LIMITS.ownerSharesMax live leases on the link. Null then ends none of the held leases. Without `held` (an
 * Office of the previous version) the link holds one share at a time: the holder's live lease comes back, else a new
 * one, and null means the Office holds none.
 */
export type KitShareNextRequest = { holder: string; held?: string[] };
/**
 * `kit-share-heartbeat` answers `{ ok, turn, waitingOn, work }`. share-pool-distribution D11: `running` says whether
 * this share's turn or merge runs on this Office now (true for one share ends it for the holder's others); the plan
 * page names the running share's plan on the holder's other shares that wait for a turn (E5). Absent: the Office says
 * nothing (the previous version).
 */
export type KitShareHeartbeatRequest = { holder: string; shareId: string; leaseId: string; running?: boolean };

// ---- The PL's claude, through the Office's link on the PL's current Mac (mac-upload-starts-kit-plan H3 (가)).

/**
 * E10: a share of the PL's plan that waits on the PL's word. `actions` are the plan page's (보내기, 계획 승인, the final
 * review calls); `messages` the kit's words of this turn, in order and exact; `plan` the plan text waiting for 계획
 * 승인, with the `hash` 계획 승인 sends back; `review` the final review text. Every reply sends `turn` back.
 */
export type KitPlanWait = {
  shareId: string;
  position: number;
  repo: string;
  turn: number;
  stage: KitShareStage;
  actions: { send: boolean; approve: boolean; review: boolean };
  messages: string[];
  plan: (KitDoc & { hash: string }) | null;
  review: KitDoc | null;
};
/**
 * E10: `GET kit-plans` answers `{ plans: KitPlanSummary[] }`: the PL's plans the board lists (unfinished, and done with
 * a failed merge), the one that changed last first, at most 20. `path` is the plan page on the Hub; `word` and `repo`
 * are what the plan's board card says (the running share's stage and repo, or the plan's state, or 머지 실패).
 */
export type KitPlanSummary = {
  id: string;
  title: string;
  path: string;
  project: { id: string; name: string };
  direct: boolean;
  macName: string | null;
  state: KitPlanState;
  word: string;
  repo: string | null;
  updatedAt: number;
  waiting: KitPlanWait[];
};
/**
 * E11, E12: `kit-plan-send` {shareId, turn, text}, `kit-plan-approve` {shareId, turn, hash}, `kit-plan-review`
 * {shareId, turn, verdict, note (with fix and redirect)} answer this. The web's own checks apply; a turn or plan text
 * that moved on is STALE and a state that changed is STATE, both with KIT_PLAN_CHANGED, and nothing is recorded (E13).
 */
export type KitPlanReplied = { ok: true; planId: string; path: string };
/** E13: the PL's word from the conversation found the plan moved on. */
export const KIT_PLAN_CHANGED = "그사이 기획이 바뀌었습니다.";

/** A team Office instance id, one per process start. */
export const KIT_HOLDER = /^[a-f0-9]{32}$/;

/**
 * The words the Hub sends the kit for the PL's buttons: the kit's own (story SKILL.md step 1 approval; REVIEW.md
 * section 7). 계획 승인 is "승인"; the final review calls are "수락", "고쳐서 수락: <note>", "방향이 다름: <note>".
 */
export const KIT_APPROVE_TEXT = "승인";
/**
 * The `path` of a final review the kit wrote no file for (F6: small work, or the direct lane with no plan file): the
 * Office reports the kit's own report of that turn as the review text, under this name, which is not a file.
 */
export const KIT_REPORT_DOC_PATH = "kit의 보고(최종 리뷰 파일 없음)";
/** S6c, E6: the share starts over on its repo's owner now (the name: that member's). */
export const kitHandoverText = (name: string) => `담당이 바뀌어 ${name} Office에서 처음부터 다시 시작합니다.`;
/** S6c, E7: the share's executor left the repo and no one owns it. */
export const KIT_NO_OWNER = "이 레포를 맡은 사람이 없습니다. 관리자가 담당을 정하면 이어집니다.";
export function kitVerdictText(verdict: KitVerdict, note: string): string {
  return verdict === "accept" ? "수락" : `${verdict === "fix" ? "고쳐서 수락" : "방향이 다름"}: ${note}`;
}

/** "과" or "와" after `text`, by how its last letter is read (a final Hangul consonant, a digit, else "과"). */
export function kitWa(text: string): string {
  const last = text.trim().replace(/[」』)\]"'.]+$/u, "").at(-1) ?? "";
  const code = last.charCodeAt(0);
  if (code >= 0xac00 && code <= 0xd7a3) return (code - 0xac00) % 28 === 0 ? "와" : "과";
  if (/[0-9]/.test(last)) return "2459".includes(last) ? "와" : "과";
  return "과";
}
/** E8: the merge failed after the kit's fixes (KIT_PLAN_LIMITS.conflictRoundsMax) left a conflict; at most 10 files named. */
export function kitConflictGaveUpText(files: readonly string[]): string {
  const shown = files.slice(0, 10).join(", ") + (files.length > 10 ? ` 외 ${files.length - 10}개` : "");
  return `두 번 맞춰도 먼저 머지된 Story와 충돌이 남았습니다(${shown}). 손으로 풀고 다시 하기를 누르세요.`;
}
