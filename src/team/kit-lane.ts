import { join } from "node:path";
import { rmSync } from "node:fs";
import { OfficeError, fail } from "../cli/project.ts";
import { normalizeRemote } from "../hub/remote.ts";
import { KIT_PLAN_LIMITS, KIT_REPORT_DOC_PATH, kitWa } from "../hub/kit-plan-protocol.ts";
import type { KitMergeResult, KitProgressStage, KitShareLease, KitShareRecord, KitShareReport } from "../hub/kit-plan-protocol.ts";
import type { KitSessions, KitTurnResult } from "./kit-session.ts";
import { planFailure, planStateOf } from "./plan-link.ts";
import type { PlanLink } from "./plan-link.ts";
import { CUT, MAX_RESENDS, RECHECK_MS, describe } from "./planner.ts";
import type { PullRequest } from "./pr.ts";

/**
 * hub-story-runs-on-kit T7: the executor Office's kit lane. A share of a kit plan is one kit session in one repo
 * (kit-session.ts runs its turns); this lane is what leases it from the Hub, keeps the lease, runs a turn whenever the
 * share waits on the Office, reports the kit's messages and stage, and after the PL's 수락 pushes the kit branch and
 * merges it into the repo's base branch (D7). While a turn runs, it tells the Hub once when the kit's files show it
 * building (E4), so the share's box says 만들고 확인 before the turn ends.
 *
 * A kit turn may take two hours (D28), so it never runs inside the claim tick: `tick` only asks the Hub (cheap calls)
 * and starts at most one job (a turn, or a merge) in the background, while the other lanes of the claim tick go on.
 * `beat` keeps every held lease alive on its own timer, and stops the job of a share the Hub no longer gives this
 * Office (a cancel drops the share's session folder).
 *
 * share-pool-distribution (S1a, D10, D11): the Office may hold up to KIT_PLAN_LIMITS.ownerSharesMax shares on each repo
 * link, each with its own lease, and takes one more per link and tick (also while a job runs). It still runs one job at
 * a time across the whole Office: the oldest plan's share with Office work first (D13), a share whose last job got
 * nowhere after the others, so a failed or finished share never holds the rest up. Every heartbeat says whether that
 * share is the one running, so the plan page can name the turn the others wait behind (E5).
 *
 * share-pool-distribution S3b (E7, E8): when GitHub refuses an accepted share's merge, a trial merge with the base branch
 * as it is now tells a conflict from any other refusal (which fails the merge as before). On a conflict the Office puts
 * the base branch in the share's work copy and tells the Hub, which gives the share back to this Office as a turn of
 * the same kit session: the kit merges it, resolves, rechecks and writes its final review again (kitConflictRequest),
 * and the PL's 수락 then merges the new accepted commit. After a fix, the trial merge (and the conflict markers left in
 * the files that conflicted) is looked at before GitHub too.
 */

/** A ready repo of this Office with its plan link: the Hub gives a share through the link of the share's repo. */
export type KitLaneRepo = {
  project: string;
  repoId: string;
  /** `host/path` of the registered repo (`normalizeRemote`), where its PRs are. */
  remote: string;
  link: Pick<PlanLink, "kitShareNext" | "kitShareHeartbeat" | "kitShareReport" | "kitShareProgress" | "kitShareMerged">;
};
/** The push and merge of an accepted share (D7), outside every kit container. */
export type KitPublish = {
  /** Pushes the accepted commit to the share's own branch on origin; returns that branch. */
  push(share: KitShareRecord, lane: KitLaneRepo, commit: string, signal: AbortSignal): Promise<{ branch: string; commit: string }>;
  /** Opens (or finds) the PR of that branch into the base branch and merges it. */
  merge(share: KitShareRecord, lane: KitLaneRepo, pushed: { branch: string; commit: string }, signal: AbortSignal): Promise<{ prUrl: string; mergeCommit: string }>;
  /**
   * share-pool-distribution S3b: whether the pushed commit conflicts with the base branch now (or, after a fix, still
   * holds conflict markers in the files that conflicted). On a conflict, the base branch is put in the share's work copy
   * first and the files and base commits that changed them are returned; null when it merges clean. Absent: no check
   * (every refusal fails the merge, as before).
   */
  conflict?(share: KitShareRecord, lane: KitLaneRepo, pushed: { branch: string; commit: string }, signal: AbortSignal): Promise<{ files: string[]; commits: string[] } | null>;
};
export type KitLaneConfig = {
  /** The ready repos with a plan link, in registration order. */
  lanes: () => KitLaneRepo[];
  /**
   * `workSeconds` (tracker-records-kit-plans T7): the share's kit turn time on this Office, sent with its merge for the
   * tracker's work log; absent or null: not sent.
   */
  sessions: Pick<KitSessions, "prepare" | "runTurn" | "drop"> & Partial<Pick<KitSessions, "workSeconds">>;
  publish: KitPublish;
  /** Whether a new job may start now (live, runners usable, no restart held, not stopping). */
  canStart: () => boolean;
  recheckMs?: number;
  log: (line: string) => void;
  now?: () => number;
};
export type KitLane = {
  tick(): Promise<{ ran: boolean }>;
  beat(): Promise<void>;
  /** A turn or a merge runs (or a tick is under way): a restart or a version change waits for it. */
  active(): boolean;
  stop(): void;
};

/** A share whose box a running turn may move to 만들고 확인 (E4): not one already building, nor a final review's turn. */
const PROGRESS_FROM: readonly KitShareRecord["stage"][] = ["starting", "talking", "plan"];
/** What the PL reads when a turn could not even start. */
const PREPARE_FAILED = "담당자 Mac에서 이 레포 몫의 kit 세션을 준비하지 못했습니다. 이유를 확인한 뒤 다시 시도하세요.";
const SILENT = "kit가 아무 말 없이 차례를 끝냈습니다. 다시 시도하세요.";
const NO_COMMIT = "kit 작업 사본의 커밋을 읽지 못해 수락을 알리지 못했습니다. 다시 시도하세요.";
const MERGE_FAILED = "이 레포 몫을 머지하지 못했습니다. 이유를 확인한 뒤 다시 하기를 누르세요.";
const HUB_REFUSED =
  "Hub가 이 Office의 kit 차례 결과를 받지 않았습니다(Hub와 Office 버전이 다를 수 있습니다). Office를 업데이트한 뒤 다시 시도하세요.";
/** A first line the PL reads, then what went wrong in detail (the page folds the rest), within the Hub's bound. */
const reasonOf = (plain: string, detail: string | null): string =>
  (detail?.trim() ? `${plain}\n${detail.trim()}` : plain).slice(0, KIT_PLAN_LIMITS.failureMax - 40);
/** A Hub call that did not get an answer it could act on (network, timeout, a Hub restarting). */
function transient(error: unknown): boolean {
  if (error instanceof OfficeError) return false;
  const { status, code, message } = (typeof error === "object" && error !== null ? error : {}) as Record<string, unknown>;
  if (typeof status === "number") return status >= 500;
  const word = typeof code === "string" ? code : typeof message === "string" ? message : "";
  return /^(?:HUB_|E[A-Z]{3,}$)/.test(word);
}
/**
 * A Hub answer that says this Office no longer has the share: the lease or the share is gone, another Office or
 * member has it, or the link itself is no longer valid (401: the member left the repo's owners or the team, so the
 * Hub has given or will give the share to the repo's owner now, S6c). The share's job stops and its kit branch is not
 * pushed from here (kit-flow-followups D10).
 */
function lost(error: unknown): boolean {
  if (CUT.includes(planFailure(error))) return true;
  return typeof error === "object" && error !== null && (error as { status?: unknown }).status === 401;
}
const detailOf = (error: unknown): string => {
  const code = error instanceof OfficeError ? error.code : (error as { code?: unknown } | null)?.code;
  const message = error instanceof Error ? error.message : String(error);
  return typeof code === "string" && !message.includes(code) ? `${code}: ${message}` : message;
};

/**
 * What the Office sends the kit when a turn did not start from a PL message: after the PL's retry, or a share the
 * Office takes up again (a restart cut its turn). The PL's message of the turn that did not finish goes with it, so
 * the kit has it even when it never reached claude. A session that never started gets its first request instead
 * (kitFirstRequest).
 */
export function kitNudge(share: KitShareRecord): string {
  const last = share.messages.filter((m) => m.author === "pl" && m.turn === share.turn - 1).at(-1);
  const head = "Office: 앞 차례가 끝나지 못해 이어서 합니다. 멈춘 곳부터 이어서 하세요.";
  return last ? `${head}\n\nPL이 앞 차례에 보낸 말:\n${last.text}` : head;
}

/** A base branch name with 을 or 를, read the way it is usually said. */
const eul = (branch: string) => `${branch}${/[aeiouwyr]$/i.test(branch) ? "를" : "을"}`;
/**
 * share-pool-distribution S3b (E7): what the Office sends the kit when the accepted share's merge conflicted with its
 * base branch (and again when that turn failed and the PL retried): merge the base the Office put in the work copy,
 * resolve, recheck what the conflicting files touch, commit, and write the final review again for the PL's call.
 */
export function kitConflictRequest(share: KitShareRecord): string {
  const c = share.conflict!;
  const base = share.repo.baseBranch;
  const other = c.with ? `먼저 머지된 「${c.with.title}」${kitWa(c.with.title)}` : `먼저 ${base}에 머지된 변경과`;
  const files = c.files.slice(0, 50).join(", ") + (c.files.length > 50 ? ` 외 ${c.files.length - 50}개` : "");
  return [
    `Office: PL이 수락한 이 레포 몫을 ${base}에 머지하려 했는데 ${other} 충돌했습니다(${c.round}번째 맞추기). 충돌한 파일: ${files}`,
    "",
    `Office가 지금의 ${eul(base)} 작업 사본의 origin/${base}에 넣어 두었습니다. 이 세션에서는 원격 저장소를 받을 수 없으니 fetch나 pull은 하지 마세요.`,
    `1. 지금 브랜치에 origin/${eul(base)} 합치세요(git merge origin/${base}). rebase하지 말고 merge하세요.`,
    "2. 충돌을 푸세요. 충돌 표시(<<<<<<<, =======, >>>>>>>)가 남지 않게 하세요.",
    "3. 충돌한 파일이 닿는 예시를 다시 확인하세요.",
    "4. 커밋하고, 최종 리뷰를 다시 써서 PL의 판단(수락 / 고쳐서 수락 / 방향이 다름)을 받으세요.",
  ].join("\n");
}

/** A path the Hub takes in a conflict report (kit-plan-store `conflictFiles`). */
const hubPath = (p: string): boolean =>
  p.length > 0 && p.length <= KIT_PLAN_LIMITS.conflictPathMax && !p.startsWith("/") && !p.split("/").includes("..") && !/[\u0000-\u001f]/.test(p);
/**
 * share-pool-distribution S3b: a trial merge's conflict as the Hub takes it (E7): the files it can store, in git's
 * order, at most KIT_PLAN_LIMITS.conflictFilesMax (the kit's request names 50 of them anyway), and the base commits,
 * newest first, at most conflictCommitsMax. When no path is one the Hub takes, the first is sent made readable, so
 * the conflict still goes back to the kit rather than failing the merge. Null when there is no file at all.
 */
export function conflictReport(found: { files: readonly string[]; commits: readonly string[] }): { files: string[]; commits: string[] } | null {
  const all = [...new Set(found.files.filter((f) => typeof f === "string" && f !== ""))];
  if (!all.length) return null;
  let files = all.filter(hubPath).slice(0, KIT_PLAN_LIMITS.conflictFilesMax);
  if (!files.length) {
    const shown = all[0]!
      .replace(/[\u0000-\u001f]/g, "?")
      .replace(/^\/+/, "")
      .split("/")
      .map((part) => (part === ".." ? "_" : part))
      .join("/");
    const cut = shown.length > KIT_PLAN_LIMITS.conflictPathMax ? `${shown.slice(0, KIT_PLAN_LIMITS.conflictPathMax - 1)}…` : shown;
    files = [hubPath(cut) ? cut : "?"];
  }
  const commits = found.commits.filter((sha) => typeof sha === "string" && /^[0-9a-f]{40}$/.test(sha)).slice(0, KIT_PLAN_LIMITS.conflictCommitsMax);
  return { files, commits };
}
/** The answer of a Hub of the previous version to a merge result of a kind it does not know (`conflict`). */
const OLD_HUB_KIND = "merged 또는 failed";
function kindRefused(error: unknown): boolean {
  const { status, code, message } = (typeof error === "object" && error !== null ? error : {}) as Record<string, unknown>;
  return status === 400 && code === "INVALID" && typeof message === "string" && message.includes(OLD_HUB_KIND);
}

/**
 * The kit's messages of a turn before its last that go to the Hub (S1a, kit-flow-followups D2): from the first, in
 * order, as many whole messages as fit the Hub's limits (KIT_PLAN_LIMITS.kitBeforeMax and kitBeforeBytes); the ones
 * after the first that does not fit are left out, so what the box shows has no gap. Empty ones are never sent.
 */
export function kitBefore(said: readonly string[] | undefined): string[] {
  const out: string[] = [];
  let total = 0;
  for (const text of said ?? []) {
    if (!text.trim()) continue;
    const size = Buffer.byteLength(text, "utf8");
    if (out.length >= KIT_PLAN_LIMITS.kitBeforeMax || size > KIT_PLAN_LIMITS.kitMessageBytes || total + size > KIT_PLAN_LIMITS.kitBeforeBytes) break;
    out.push(text);
    total += size;
  }
  return out;
}

/**
 * The Hub's report of one turn, from what the runner read (D5, F6). Only in the turn the PL's 수락 started does a
 * share become `accepted`: when the kit marked its review file Accepted, or when its final review was its report (no
 * review file, F6). The kit's own Accepted in any other turn is reported as `review`: the PL's call decides (D16).
 */
export function kitReport(share: KitShareRecord, r: KitTurnResult, nudge: string | null): KitShareReport {
  const reached = r.ended || r.message.trim() !== "";
  const request = reached ? (r.request ?? nudge ?? undefined) : undefined;
  const asked = request === undefined ? {} : { request };
  // The kit's earlier words of the turn go with its last ones (S1a), never without them.
  const sent = kitBefore(r.before);
  const said = (message: string) => ({ ...(sent.length ? { before: sent } : {}), message });
  if (!r.ended)
    return { stage: "failed", reason: reasonOf(r.reason ?? "kit 차례를 마치지 못했습니다. 다시 시도하세요.", r.code), ...(r.message.trim() ? said(r.message) : {}), ...asked };
  if (!r.message.trim() || r.stage === "failed") return { stage: "failed", reason: SILENT, ...asked };
  const accepting = share.stage === "review" && share.cause === "pl" && share.input?.kind === "accept";
  const reported = r.review?.path === KIT_REPORT_DOC_PATH;
  const plan = r.plan ? { plan: r.plan } : {};
  if (accepting && (r.stage === "accepted" || (r.stage === "review" && reported))) {
    if (!r.commit) return { stage: "failed", reason: NO_COMMIT, ...said(r.message), ...asked };
    // A review the kit reported in words stays as the PL accepted it: this turn's words are not a review.
    return { stage: "accepted", ...said(r.message), commit: r.commit, ...plan, ...(r.review && !reported ? { review: r.review } : {}), ...asked };
  }
  return { stage: r.stage === "accepted" ? "review" : r.stage, ...said(r.message), ...plan, ...(r.review ? { review: r.review } : {}), ...asked };
}

type Held = {
  lane: KitLaneRepo;
  shareId: string;
  leaseId: string;
  turn: number;
  work: KitShareRecord["work"];
  /** Oldest plan first (share-pool-distribution D13): when its plan was made (null from an older Hub), the plan, its place. */
  planCreated: number | null;
  planId: string;
  position: number;
  /** The order this Office took its shares in: the last tie, and the only order an older Hub leaves. */
  seq: number;
  /** Its last job ended with no outcome the Hub heard: the Office's other shares go first, so it never holds them up. */
  stalled: boolean;
};
type Job = { shareId: string; abort: AbortController; done: Promise<void> };
type Pending = { lease: KitShareLease; report: KitShareReport; sends: number };

const byNumber = (a: number | null, b: number | null): number => (a === b ? 0 : a === null ? 1 : b === null ? -1 : a - b);
const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
/** The next job's share (S1a): one that did not just fail to get anywhere, then the oldest plan, then its earlier share. */
const order = (a: Held, b: Held): number =>
  Number(a.stalled) - Number(b.stalled) ||
  byNumber(a.planCreated, b.planCreated) ||
  byText(a.planId, b.planId) ||
  a.position - b.position ||
  a.seq - b.seq;

export function createKitLane(c: KitLaneConfig): KitLane {
  const now = c.now ?? Date.now;
  const recheckMs = c.recheckMs ?? RECHECK_MS;
  const log = (line: string) => {
    try {
      c.log(line);
    } catch {
      // nowhere left to say it
    }
  };
  /**
   * The leases this Office instance holds, by share: up to KIT_PLAN_LIMITS.ownerSharesMax on each repo link
   * (share-pool-distribution D10, S1a: held, not run at once). Every one is kept alive by `beat`.
   */
  const held = new Map<string, Held>();
  /** The one kit turn or merge that runs, across the whole Office (S1a). */
  let job: Job | null = null;
  let taken = 0;
  let ticking = false;
  let stopped = false;
  let quietUntil: number | null = null;
  let hubTooOldSaid = false;
  /** A turn's report that could not be sent, by share: sent again, with no second turn, for the same lease and turn. */
  const pending = new Map<string, Pending>();
  const name = (s: { shareId: string; repo?: { name: string } }) => `kit share ${s.shareId}${s.repo ? ` (${s.repo.name})` : ""}`;
  /** The shares this Office holds on a repo link: what it lists with `kit-share-next` (D10). */
  const heldOn = (repoId: string, but?: string): string[] =>
    [...held.values()].filter((h) => h.lane.repoId === repoId && h.shareId !== but).map((h) => h.shareId);

  function hubTooOld(): void {
    quietUntil = now() + recheckMs;
    if (!hubTooOldSaid) log(`team: the Hub has no kit share routes yet (an older Hub); asking it for kit shares again every ${recheckMs / 1000} s`);
    hubTooOldSaid = true;
  }

  /** A lease the Hub gave (a new one, or one it handed back with the share as it is now), held from now on. */
  function hold(lane: KitLaneRepo, lease: KitShareLease): Held {
    const s = lease.share;
    const was = held.get(s.shareId);
    if (!was || was.leaseId !== lease.leaseId) log(`team: ${name(s)}: leased (${s.work}, turn ${s.turn})`);
    const h: Held = {
      lane,
      shareId: s.shareId,
      leaseId: lease.leaseId,
      turn: s.turn,
      work: s.work,
      planCreated: typeof s.plan.createdAt === "number" ? s.plan.createdAt : null,
      planId: s.planId,
      position: s.position,
      seq: was?.seq ?? taken++,
      stalled: was?.stalled ?? false,
    };
    held.set(s.shareId, h);
    return h;
  }
  /** The held share of this lease, if the Office still holds it under that lease. */
  const heldBy = (shareId: string, leaseId: string): Held | null => {
    const h = held.get(shareId);
    return h && h.leaseId === leaseId ? h : null;
  };

  /** Drops a share this Office no longer holds; a cancelled plan's session folder goes once its job has stopped. */
  function letGo(h: Held, error: unknown): void {
    if (held.get(h.shareId)?.leaseId === h.leaseId) held.delete(h.shareId);
    pending.delete(h.shareId);
    const running = job?.shareId === h.shareId ? job : null;
    running?.abort.abort();
    const state = planStateOf(error);
    log(`team: ${name(h)}: the Hub no longer gives it to this Office (${describe(error)}${state ? `, ${state}` : ""})${running ? "; its job is stopped" : ""}`);
    if (state === "cancelled")
      void (running?.done ?? Promise.resolve())
        .then(() => c.sessions.drop(h.shareId))
        .catch((e) => log(`team: ${name(h)}: its folder could not be removed (${describe(e)})`));
  }

  /** Sends a turn's report for the lease and turn it was made under; whether the Hub took it. */
  async function post(lane: KitLaneRepo, lease: KitShareLease, report: KitShareReport, sends = 1): Promise<boolean> {
    const s = lease.share;
    try {
      await lane.link.kitShareReport(s.shareId, lease.leaseId, s.turn, report);
      pending.delete(s.shareId);
      const h = heldBy(s.shareId, lease.leaseId);
      if (h) h.stalled = false;
      if (report.stage === "failed") {
        // A failed share waits for the PL's 다시 하기 with no lease: the Office's other shares go on (S1a).
        if (h) held.delete(s.shareId);
      } else if (h) h.work = report.stage === "accepted" ? "merge" : "wait";
      log(`team: ${name(s)}: turn ${s.turn} reported ${report.stage}${report.stage === "failed" ? ` (${String(report.reason).split("\n")[0]})` : ""}`);
      return true;
    } catch (error) {
      const { status } = (typeof error === "object" && error !== null ? error : {}) as Record<string, unknown>;
      if (status === 400) {
        pending.delete(s.shareId);
        if (report.stage !== "failed") return post(lane, lease, { stage: "failed", reason: reasonOf(HUB_REFUSED, detailOf(error)) });
        log(`team: ${name(s)}: the Hub refused its failed report too (${describe(error)}); dropped`);
        return false;
      }
      const kind = planFailure(error);
      if (lost(error) || kind === "hub-too-old") {
        pending.delete(s.shareId);
        const h = heldBy(s.shareId, lease.leaseId);
        if (h) letGo(h, error);
        if (kind === "hub-too-old") hubTooOld();
        return false;
      }
      if (sends > MAX_RESENDS) {
        pending.delete(s.shareId);
        log(`team: ${name(s)}: its ${report.stage} report could not be sent ${sends} times (${describe(error)}); dropped, and its lease is left to run out`);
        if (heldBy(s.shareId, lease.leaseId)) held.delete(s.shareId);
        return false;
      }
      pending.set(s.shareId, { lease, report, sends });
      log(`team: ${name(s)}: its ${report.stage} report could not be sent (${describe(error)}); sending it again on a later tick`);
      return false;
    }
  }

  /**
   * S3b: whether the pushed commit conflicts with the base branch now (the base then in the work copy); null when it
   * merges clean, or when that could not be told (the merge then goes as it would have: a refusal is a failed merge).
   */
  async function conflictOf(lane: KitLaneRepo, share: KitShareRecord, at: { branch: string; commit: string }, signal: AbortSignal) {
    if (!c.publish.conflict) return null;
    try {
      const found = await c.publish.conflict(share, lane, at, signal);
      // E7: within what the Hub takes, so a conflict of many files (or odd paths) still goes back to the kit.
      return found ? conflictReport(found) : null;
    } catch (error) {
      if (!signal.aborted) log(`team: ${name(share)}: whether its merge conflicts could not be told (${detailOf(error).slice(0, 300)})`);
      return null;
    }
  }

  /**
   * tracker-records-kit-plans T7 (E5): the run time of the share's kit turns on this Office, for its merged record.
   * Whatever goes wrong reading it leaves it out: the merge is never held up for it.
   */
  function workOf(share: KitShareRecord): number | null {
    try {
      return c.sessions.workSeconds?.(share.shareId) ?? null;
    } catch (error) {
      log(`team: ${name(share)}: its work time could not be read (${describe(error)}); the merge goes without it`);
      return null;
    }
  }

  /** The merge of an accepted share (D7): its push (again: the same commit is nothing to do), its PR, its merge. */
  async function merge(lane: KitLaneRepo, leaseId: string, share: KitShareRecord, signal: AbortSignal, pushed?: { branch: string; commit: string }) {
    let result: KitMergeResult;
    /** A failed merge's reason, for an older Hub that does not take a conflict. */
    let refused: string | null = null;
    try {
      if (!share.commit) fail("KIT_COMMIT_MISSING", "허브가 이 레포 몫의 수락 커밋을 알려 주지 않았습니다.");
      const at = pushed ?? (await c.publish.push(share, lane, share.commit, signal));
      if (signal.aborted) return;
      // S3b, E9: after the kit fixed a conflict, nothing that still conflicts goes to GitHub.
      const before = share.conflict ? await conflictOf(lane, share, at, signal) : null;
      if (signal.aborted) return;
      if (before) result = { kind: "conflict", ...before };
      else {
        try {
          const m = await c.publish.merge(share, lane, at, signal);
          const work = workOf(share);
          result = { kind: "merged", prUrl: m.prUrl, mergeCommit: m.mergeCommit, ...(work === null ? {} : { workSeconds: work }) };
        } catch (error) {
          if (signal.aborted) return;
          // S3b: a refusal is a conflict only when a trial merge with the base branch now says so (E7, E8).
          refused = reasonOf(MERGE_FAILED, detailOf(error));
          const found = await conflictOf(lane, share, at, signal);
          if (signal.aborted) return;
          result = found ? { kind: "conflict", ...found } : { kind: "failed", reason: refused };
        }
      }
    } catch (error) {
      if (signal.aborted) return;
      result = { kind: "failed", reason: reasonOf(MERGE_FAILED, detailOf(error)) };
    }
    if (signal.aborted) return;
    let fixing = false;
    try {
      try {
        fixing = (await lane.link.kitShareMerged(share.shareId, leaseId, result))?.fixing === true;
      } catch (error) {
        if (result.kind !== "conflict" || (error as { status?: unknown } | null)?.status !== 400) throw error;
        // A Hub of the previous version does not know the kind: the merge failed, as it would have said before.
        // Any other refusal of a conflict (the report itself) fails it too, saying so, rather than looping each tick.
        const files = result.files.slice(0, 10).join(", ") + (result.files.length > 10 ? ` 외 ${result.files.length - 10}개` : "");
        if (kindRefused(error)) result = { kind: "failed", reason: refused ?? reasonOf(MERGE_FAILED, `충돌: ${files}`) };
        else {
          log(`team: ${name(share)}: the Hub refused its conflict report (${describe(error)}); the merge fails`);
          result = { kind: "failed", reason: reasonOf(MERGE_FAILED, `충돌(${files}) 보고를 Hub가 받지 않았습니다: ${detailOf(error)}`) };
        }
        await lane.link.kitShareMerged(share.shareId, leaseId, result);
      }
    } catch (error) {
      // Still `merge` work on the Hub: a later tick leases it again and the push, PR and merge find what is done.
      const h = heldBy(share.shareId, leaseId);
      if (lost(error) && h) letGo(h, error);
      else {
        if (h) h.stalled = true;
        log(`team: ${name(share)}: its merge result could not be sent (${describe(error)}); the merge is looked at again on a later tick`);
      }
      return;
    }
    if (result.kind === "conflict") {
      const h = heldBy(share.shareId, leaseId);
      if (fixing && h) {
        // The same lease: the kit's turn comes next on this Office (S1a: when it is free).
        h.work = "turn";
        h.stalled = false;
        log(`team: ${name(share)}: its merge conflicts with ${share.repo.baseBranch} (${result.files.slice(0, 5).join(", ")}); the kit merges it in its next turn`);
      } else if (fixing) {
        // The Hub gave it back to the kit, but this Office no longer holds that lease: a later tick takes it up again.
        log(`team: ${name(share)}: its merge conflicts with ${share.repo.baseBranch}; the kit's fix is taken up again on a later tick`);
      } else {
        if (h) held.delete(share.shareId);
        log(`team: ${name(share)}: its merge still conflicts after the kit's fixes; it waits for the PL's retry`);
      }
      return;
    }
    if (heldBy(share.shareId, leaseId)) held.delete(share.shareId);
    if (result.kind === "merged") {
      log(`team: ${name(share)}: merged into ${share.repo.baseBranch} (${result.prUrl})${result.workSeconds === undefined ? "" : `; its kit turns ran ${result.workSeconds}s`}`);
      await c.sessions.drop(share.shareId).catch((e) => log(`team: ${name(share)}: its folder could not be removed (${describe(e)})`));
    } else log(`team: ${name(share)}: the merge failed (${result.reason.split("\n")[1] ?? result.reason}); it waits for the PL's retry`);
  }

  /** One turn of the share: its session made ready, the kit run, the outcome reported; after 수락, the merge. */
  async function turn(lane: KitLaneRepo, lease: KitShareLease, signal: AbortSignal): Promise<void> {
    const s = lease.share;
    try {
      await c.sessions.prepare(s);
    } catch (error) {
      if (signal.aborted) return;
      // The Hub or the network not answering (the kit's files come from the Hub): not now, the next tick tries again.
      if (transient(error)) {
        log(`team: ${name(s)}: its session could not be made ready yet (${describe(error)}); trying again on a later tick`);
        return;
      }
      await post(lane, lease, { stage: "failed", reason: reasonOf(error instanceof OfficeError ? error.message : PREPARE_FAILED, error instanceof OfficeError ? error.code : detailOf(error)) });
      return;
    }
    if (signal.aborted) return;
    const fromPl = s.cause === "pl" && s.input !== null;
    // S3b: the kit's fix of a merge conflict (or its retry) gets the conflict, not a plain "go on".
    const nudge = fromPl ? null : s.conflict?.open ? kitConflictRequest(s) : kitNudge(s);
    log(`team: ${name(s)}: turn ${s.turn} starts (${s.cause ?? "?"})`);
    // Best effort: a Hub that did not take it still gets the turn's report, which sets the stage.
    let progressed: Promise<void> = Promise.resolve();
    const onProgress = PROGRESS_FROM.includes(s.stage)
      ? (stage: KitProgressStage) => {
          if (signal.aborted) return;
          progressed = lane.link
            .kitShareProgress(s.shareId, lease.leaseId, s.turn, stage)
            .then(() => log(`team: ${name(s)}: turn ${s.turn} is ${stage}`))
            .catch((error) => log(`team: ${name(s)}: turn ${s.turn}'s ${stage} could not be told to the Hub (${describe(error)})`));
        }
      : undefined;
    const r = await c.sessions.runTurn(s, fromPl ? s.input!.text : nudge, signal, onProgress);
    // The report goes after the progress, never before it.
    await progressed;
    // A cut turn (cancel, another Office, a stop) sends nothing.
    if (signal.aborted) return;
    const report = kitReport(s, r, nudge);
    const kept = report.message === undefined ? 0 : (report.before?.length ?? 0) + 1;
    const all = r.message.trim() ? (r.before ?? []).filter((t) => t.trim()).length + 1 : 0;
    log(`team: ${name(s)}: turn ${s.turn} passes ${kept} kit message(s)${all > kept ? `, ${all - kept} left out past the Hub's limits` : ""}`);
    let pushed: { branch: string; commit: string } | undefined;
    if (report.stage === "accepted") {
      // S6c: the share may have gone to the repo's owner now while the turn ran; a branch pushed from here then would
      // be the old session's. A Hub that only did not answer is not that: the push goes on.
      try {
        await heartbeat(lane, s.shareId, lease.leaseId);
      } catch (error) {
        if (lost(error)) {
          const h = heldBy(s.shareId, lease.leaseId);
          if (h) letGo(h, error);
          else log(`team: ${name(s)}: the Hub no longer gives it to this Office (${describe(error)}); its accepted branch is not pushed`);
          return;
        }
      }
      if (signal.aborted) return;
      // The branch goes up before the Hub hears of the acceptance: the next share's Office fetches this commit (F5).
      try {
        pushed = await c.publish.push(s, lane, report.commit!, signal);
      } catch (error) {
        if (signal.aborted) return;
        log(`team: ${name(s)}: the accepted branch could not be pushed yet (${detailOf(error).slice(0, 200)}); the merge tries again`);
      }
    }
    if (!(await post(lane, lease, report)) || report.stage !== "accepted") return;
    await merge(lane, lease.leaseId, { ...s, stage: "accepted", commit: report.commit! }, signal, pushed);
  }

  /** Each share's last heartbeat: the next one of that share goes only after it (D11). */
  const beats = new Map<string, Promise<unknown>>();
  /**
   * A heartbeat of the share's lease, sent after the share's earlier ones have been answered, saying whether its job
   * runs as it is when sent (D11): a beat made before a job started can never land after the job's own and say it
   * does not run (E5).
   */
  function heartbeat(lane: KitLaneRepo, shareId: string, leaseId: string) {
    const sent = (beats.get(shareId) ?? Promise.resolve())
      .catch(() => undefined)
      .then(() => lane.link.kitShareHeartbeat(shareId, leaseId, job?.shareId === shareId));
    beats.set(shareId, sent);
    void sent
      .catch(() => undefined)
      .then(() => {
        if (beats.get(shareId) === sent) beats.delete(shareId);
      });
    return sent;
  }

  /** The share's lease, kept; whether it has Office work now. A lease the Hub no longer gives this Office is let go. */
  async function keep(h: Held): Promise<boolean> {
    try {
      // D11: whether its turn or merge runs now, so the Office's other shares say whose turn they wait behind (E5).
      const r = await heartbeat(h.lane, h.shareId, h.leaseId);
      h.turn = r.turn;
      h.work = r.work;
      return r.work !== "wait";
    } catch (error) {
      if (lost(error)) letGo(h, error);
      else log(`team: ${name(h)}: its heartbeat failed (${describe(error)}); trying again`);
      return false;
    }
  }

  function start(h: Held, lease: KitShareLease): void {
    const abort = new AbortController();
    const s = lease.share;
    // Until the Hub hears an outcome: a job that gets nowhere puts the Office's other shares first.
    h.stalled = true;
    const run = s.work === "merge" ? merge(h.lane, lease.leaseId, s, abort.signal) : turn(h.lane, lease, abort.signal);
    const done = run
      .catch((error) => log(`team: ${name(s)}: its ${s.work} stopped (${describe(error)}); trying again on a later tick`))
      .finally(() => {
        if (job?.abort !== abort) return;
        job = null;
        // It no longer runs: the Hub hears so now, not at the next beat (D11).
        const still = heldBy(s.shareId, lease.leaseId);
        if (still?.stalled && !stopped) void keep(still);
      });
    job = { shareId: s.shareId, abort, done };
    void keep(h);
  }

  /**
   * The held share as the Hub has it now, for its job: left out of the held list, the Hub hands its lease back (D10).
   * Not handed back, its heartbeat says whether it is still this Office's.
   */
  async function refresh(h: Held): Promise<KitShareLease | null> {
    let lease: KitShareLease | null;
    try {
      lease = await h.lane.link.kitShareNext(heldOn(h.lane.repoId, h.shareId));
    } catch (error) {
      log(`team: ${name(h)}: asking the Hub for it failed (${describe(error)}); trying again on a later tick`);
      return null;
    }
    if (lease) hold(h.lane, lease);
    if (lease?.share.shareId === h.shareId) return lease;
    await keep(h);
    return null;
  }

  async function tick(): Promise<{ ran: boolean }> {
    if (stopped || ticking) return { ran: false };
    if (quietUntil !== null && now() < quietUntil) return { ran: false };
    if (!c.canStart()) return { ran: false };
    ticking = true;
    try {
      const lanes = c.lanes();
      // The PL has the turn on these: the heartbeat says when it comes back (asked only while nothing runs).
      if (!job) for (const h of [...held.values()]) if (!stopped && h.work === "wait") await keep(h);
      // A turn's outcome the Hub did not hear goes again now, before another job starts and also while one runs: a
      // Hub call, not a kit turn or merge (S1a), so the share's box moves on at the next tick (E5).
      for (const [shareId, p] of [...pending]) {
        if (stopped) return { ran: false };
        if (job?.shareId === shareId) continue;
        const h = heldBy(shareId, p.lease.leaseId);
        if (!h || h.turn !== p.lease.share.turn) {
          pending.delete(shareId);
          continue;
        }
        // Through the repo's link as it is now; a repo not ready now keeps it for a later tick.
        const lane = lanes.find((l) => l.repoId === h.lane.repoId);
        if (!lane) continue;
        h.lane = lane;
        await post(lane, p.lease, p.report, p.sends + 1);
      }
      // One more share per repo link and tick, up to the Hub's cap (D10), also while a job runs: a share behind
      // another's turn is this Office's, its wait shown on the plan page (E5), and taken up when the Office is free.
      const fresh = new Map<string, KitShareLease>();
      for (const lane of lanes) {
        if (stopped) return { ran: false };
        let lease: KitShareLease | null;
        try {
          lease = await lane.link.kitShareNext(heldOn(lane.repoId));
        } catch (error) {
          const kind = planFailure(error);
          if (kind === "hub-too-old") {
            hubTooOld();
            return { ran: false };
          }
          log(`team: ${lane.project}: asking the Hub for kit shares failed (${describe(error)}); ${kind === "relink" ? "the repo link needs attention" : "trying again on a later tick"}`);
          continue;
        }
        quietUntil = null;
        hubTooOldSaid = false;
        if (stopped) return { ran: false };
        // Null ends none of the held leases (D10): each one's heartbeat says when it ends.
        if (!lease) continue;
        hold(lane, lease);
        fresh.set(lease.share.shareId, lease);
      }
      if (job || stopped) return { ran: false };
      // One kit turn or merge at a time across the Office (S1a), the oldest plan's first.
      const at = new Map(lanes.map((l) => [l.repoId, l]));
      const ready = [...held.values()].filter((h) => h.work !== "wait" && at.has(h.lane.repoId)).sort(order);
      for (const h of ready) {
        if (stopped) return { ran: false };
        h.lane = at.get(h.lane.repoId)!;
        const lease = fresh.get(h.shareId) ?? (await refresh(h));
        if (stopped) return { ran: false };
        const mine = lease ? heldBy(lease.share.shareId, lease.leaseId) : null;
        if (!lease || !mine || lease.share.work === "wait") continue;
        const s = lease.share;
        const p = pending.get(s.shareId);
        if (p) {
          // Sent again above and still not heard: no second turn for it; the Office's other shares go on.
          if (p.lease.leaseId === lease.leaseId && p.lease.share.turn === s.turn && s.work === "turn") continue;
          pending.delete(s.shareId);
        }
        start(mine, lease);
        return { ran: true };
      }
      return { ran: false };
    } finally {
      ticking = false;
    }
  }

  let beating = false;
  async function beat(): Promise<void> {
    if (stopped || beating) return;
    beating = true;
    try {
      for (const h of [...held.values()]) if (!stopped) await keep(h);
    } finally {
      beating = false;
    }
  }

  return {
    tick,
    beat,
    active: () => job !== null || ticking,
    stop() {
      stopped = true;
      pending.clear();
      job?.abort.abort();
    },
  };
}

// ---------- The push and merge (D7)

/** The https address of a `normalizeRemote` value, or null for one the Hub could not have stored. */
export function kitRepoUrl(remote: string): string | null {
  try {
    return normalizeRemote(`https://${remote}`) === remote ? `https://${remote}.git` : null;
  } catch {
    return null;
  }
}

/**
 * The branch an accepted share goes up on: the kit's own branch with the share's id after it, so two plans whose kits
 * name the same `story/<slug>` never meet on the origin; `kit/<id>` when the kit left no branch of its own. A share
 * that started over on a new executor (S6c) adds `-r<restarts>`, so a branch the previous executor's Office may have
 * pushed never stops this one's push (kit-flow-followups D10).
 */
export function kitBranchName(kitBranch: string | null, share: Pick<KitShareRecord, "shareId" | "repo" | "restarts">): string {
  const restarts = Number.isSafeInteger(share.restarts) && share.restarts! > 0 ? `-r${share.restarts}` : "";
  const id = (share.shareId.replace(/[^A-Za-z0-9]/g, "").slice(0, 8).toLowerCase() || "share") + restarts;
  const plain =
    kitBranch !== null &&
    /^[A-Za-z0-9][A-Za-z0-9._/-]{0,80}$/.test(kitBranch) &&
    !/\.\.|\/\/|\/$|\.$|\.lock(\/|$)/.test(kitBranch) &&
    !kitBranch.startsWith("feature/story-") &&
    kitBranch !== share.repo.baseBranch;
  return plain ? `${kitBranch}-${id}` : `kit/${id}`;
}

export type KitPublishGit = {
  fetchKitBundle(target: string, bundle: string): Promise<string>;
  isAncestor(dir: string, ancestor: string, descendant: string): Promise<boolean>;
  pushKitBranch(dir: string, url: string, sha: string, branch: string): Promise<void>;
  /** share-pool-distribution S3b (branch.ts): the base branch's tip into that repo, a trial merge, the commits, the bundle. */
  fetchKitBaseInto(dir: string, url: string, branch: string): Promise<string>;
  mergeConflicts(dir: string, ours: string, theirs: string): Promise<string[]>;
  markedFiles(dir: string, sha: string, files: readonly string[]): Promise<string[]>;
  commitsTouching(dir: string, ours: string, base: string, files: readonly string[]): Promise<string[]>;
  bundleKitBase(dir: string, ours: string, file: string): Promise<void>;
};
export type KitPublishPr = {
  ensure(remote: string, p: { base: string; head: string; headSha: string; title: string; body: string }): Promise<PullRequest>;
  merge(remote: string, pr: { number: number; headSha: string; base: string; head: string }): Promise<{ mergeCommit: string }>;
};

/**
 * D7 for one accepted share, with the person's own git login and gh, never in a kit container: the work copy's
 * history comes out as a bundle (`exportHead`, git in a container with no network), goes into a repo of the Office's
 * own beside it, and the accepted commit is pushed to the share's branch; then the PR of that branch into the base
 * branch is opened (or found) and merged with a merge commit at exactly that commit, as the Story finisher merges.
 */
export function createKitPublish(d: { sessions: Pick<KitSessions, "exportHead" | "importBase">; git: KitPublishGit; pr: KitPublishPr }): KitPublish {
  return {
    /**
     * share-pool-distribution S3b: in a repo of the Office's own beside the work copy (D25), the pushed commit and the
     * base branch's tip, fetched with the person's git login; a trial merge (`git merge-tree`) names the files in
     * conflict. After a fix (`share.conflict`), conflict markers left in the files that conflicted count too. On a
     * conflict the base branch goes into the work copy (`importBase`) when it has commits the work copy lacks.
     */
    async conflict(share, lane, pushed, signal) {
      const url = kitRepoUrl(lane.remote) ?? fail("KIT_REPO_UNKNOWN", `레포 ${share.repo.name}의 주소를 읽지 못했습니다.`);
      const exported = await d.sessions.exportHead(share.shareId, signal);
      const dir = join(exported.dir, "check");
      try {
        const tip = await d.git.fetchKitBundle(dir, exported.bundle);
        if (!(await d.git.isAncestor(dir, pushed.commit, tip)))
          fail("KIT_COMMIT_MISSING", `kit 작업 사본에 수락한 커밋 ${pushed.commit.slice(0, 7)}이 없습니다.`);
        const base = await d.git.fetchKitBaseInto(dir, url, share.repo.baseBranch);
        let files = await d.git.mergeConflicts(dir, pushed.commit, base);
        if (!files.length && share.conflict?.files.length) files = await d.git.markedFiles(dir, pushed.commit, share.conflict.files);
        if (!files.length || signal.aborted) return null;
        const commits = await d.git.commitsTouching(dir, pushed.commit, base, files);
        if (!(await d.git.isAncestor(dir, base, pushed.commit))) {
          await d.git.bundleKitBase(dir, pushed.commit, join(exported.dir, "in", "base.bundle"));
          await d.sessions.importBase(share.shareId, share.repo.baseBranch, signal);
        }
        return { files, commits };
      } finally {
        rmSync(dir, { recursive: true, force: true });
        rmSync(join(exported.dir, "out"), { recursive: true, force: true });
        rmSync(join(exported.dir, "in"), { recursive: true, force: true });
      }
    },
    async push(share, lane, commit, signal) {
      if (!/^[0-9a-f]{40}$/.test(commit)) fail("KIT_COMMIT_MISSING", "수락한 커밋이 40자리 커밋이 아닙니다.");
      const url = kitRepoUrl(lane.remote) ?? fail("KIT_REPO_UNKNOWN", `레포 ${share.repo.name}의 주소를 읽지 못했습니다.`);
      const exported = await d.sessions.exportHead(share.shareId, signal);
      const dir = join(exported.dir, "push");
      try {
        const tip = await d.git.fetchKitBundle(dir, exported.bundle);
        if (!(await d.git.isAncestor(dir, commit, tip)))
          fail("KIT_COMMIT_MISSING", `kit 작업 사본에 수락한 커밋 ${commit.slice(0, 7)}이 없습니다.`);
        const branch = kitBranchName(exported.branch, share);
        await d.git.pushKitBranch(dir, url, commit, branch);
        return { branch, commit };
      } finally {
        rmSync(dir, { recursive: true, force: true });
        rmSync(join(exported.dir, "out"), { recursive: true, force: true });
      }
    },
    async merge(share, lane, pushed) {
      const base = share.repo.baseBranch;
      const docs = [share.planDoc ? `- 계획: ${share.planDoc.path}` : null, share.reviewDoc ? `- 최종 리뷰: ${share.reviewDoc.path}` : null].filter(Boolean);
      const pr = await d.pr.ensure(lane.remote, {
        base,
        head: pushed.branch,
        headSha: pushed.commit,
        title: `${share.plan.title} · ${share.repo.name}`.slice(0, 200),
        body: [
          `PL이 허브에서 수락한 kit 레포 몫을 ${base}에 머지합니다(Pazmo Office).`,
          "",
          `- Story: ${share.plan.title}`,
          `- 이 레포 몫(${share.position}번째): ${share.text}`,
          ...docs,
        ].join("\n"),
      });
      try {
        const { mergeCommit } = await d.pr.merge(lane.remote, { number: pr.number, headSha: pushed.commit, base, head: pushed.branch });
        return { prUrl: pr.url, mergeCommit };
      } catch (error) {
        // A protection rule or a required review or check: the PR stays open for a person, and the PL's retry merges
        // it once it may be merged.
        throw new OfficeError(
          error instanceof OfficeError ? error.code : "GH_FAILED",
          `PR ${pr.url}을 머지하지 못했습니다: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    },
  };
}
