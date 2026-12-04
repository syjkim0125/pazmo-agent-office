import { join } from "node:path";
import { OfficeError } from "../cli/project.ts";
import { KIT_PLAN_LIMITS } from "../hub/kit-plan-protocol.ts";
import type { KitSplitLease, KitSplitResult } from "../hub/kit-plan-protocol.ts";
import type { LeanOffice } from "../lean/office.ts";
import { PlanningInvalid } from "../runners/planning.ts";
import { acceptRepoSplit, repoSplitPacket } from "../runners/repo-split.ts";
import type { RepoSplitPacket } from "../runners/repo-split.ts";
import { repoFolders } from "../runners/team-planning.ts";
import { planFailure } from "./plan-link.ts";
import {
  BEAT_MS,
  CUT,
  HUB_REFUSED,
  MAX_RESENDS,
  RECHECK_MS,
  UNKNOWN,
  UUID,
  WAITS,
  codeOf,
  describe,
  failed,
  reasonOf,
  runnerProblem,
  unusableRepos,
  withDetail,
} from "./planner.ts";
import type { PlanLane } from "./planner.ts";
import { planTree } from "./plan-tree.ts";
import type { PlanTreeGit } from "./plan-tree.ts";

export type KitSplitterConfig = {
  /** The canonical data root: a split's planning tree is `<root>/team/kit-splits/<planId>`. */
  root: string;
  /** The ready lanes with a plan link, in registration order: the first one asks for work (any link of the PL's
   * stands for the PL). */
  lanes: () => PlanLane[];
  engineOf: (project: string) => Pick<LeanOffice, "planTurn">;
  /** Whether a split may start now: the planner's own rule (live, runners ready, no open Task record, no run). */
  canStart: () => boolean;
  git: PlanTreeGit;
  beatMs?: number;
  recheckMs?: number;
  log: (line: string) => void;
  now?: () => number;
};
export type KitSplitterTick =
  | { ran: false; why: "busy" | "no-lane" | "none" | "hub-too-old" }
  | { ran: true; planId: string; posted: KitSplitResult["kind"] | null };

const NO_REPOS = "이 프로젝트에 레포가 없습니다. 허브 관리자에게 레포 등록을 요청한 뒤 다시 시도하세요.";

/**
 * The PL Office's repo split of a kit plan (hub-story-runs-on-kit D4), beside the planner and the way it works: on a
 * claim tick, the first ready lane's link is asked for a kit plan awaiting its split; the split runs one Office turn
 * (the `split` role) in the read-only planning container over the project's repo snapshots, on the leased lane's
 * engine, with its heartbeat every `beatMs`, and its output is checked strictly (`acceptRepoSplit`) before it goes to
 * the Hub as the proposal; anything else goes as a `failed` the PL reads, worded as the planner words its own. A
 * heartbeat answered NOT_YOURS, STATE, STALE or gone stops the turn and sends nothing. A result that could not be
 * sent is kept and sent again, with no second turn, when the next tick is handed the same lease and revision, at most
 * MAX_RESENDS times; a result the Hub refuses for good (400) becomes a `failed` saying so, and a `failed` it refuses is
 * dropped with its lease left to run out. A Hub without kit plan routes (404) is said once and asked again every
 * `recheckMs`.
 */
export function createKitSplitter(c: KitSplitterConfig): { tick(): Promise<KitSplitterTick>; active(): boolean; stop(): void } {
  const now = c.now ?? Date.now;
  const beatMs = c.beatMs ?? BEAT_MS;
  const recheckMs = c.recheckMs ?? RECHECK_MS;
  const log = (line: string) => {
    try {
      c.log(line);
    } catch {
      // nowhere left to say it
    }
  };
  let stepping = false;
  let stopped = false;
  let current: AbortController | null = null;
  let pending: { planId: string; leaseId: string; revision: number; result: KitSplitResult; sends: number } | null = null;
  let givenUp: { planId: string; leaseId: string; revision: number } | null = null;
  let restUntil: number | null = null;
  let quietUntil: number | null = null;
  let hubTooOldSaid = false;
  const same = (a: { planId: string; leaseId: string; revision: number } | null, lease: KitSplitLease) =>
    a !== null && a.planId === lease.plan.id && a.leaseId === lease.leaseId && a.revision === lease.revision;

  function hubTooOld(): KitSplitterTick {
    quietUntil = now() + recheckMs;
    if (!hubTooOldSaid)
      log(`team: the Hub has no kit plan routes yet (an older Hub); asking it for repo split work again every ${recheckMs / 1000} s`);
    hubTooOldSaid = true;
    return { ran: false, why: "hub-too-old" };
  }

  function giveUp(lease: KitSplitLease, line: string): null {
    pending = null;
    givenUp = { planId: lease.plan.id, leaseId: lease.leaseId, revision: lease.revision };
    restUntil = now() + KIT_PLAN_LIMITS.leaseMs;
    log(`team: kit plan ${lease.plan.id}: ${line}; dropped, and its lease is left to run out`);
    return null;
  }

  /** Sends the split's result for the lease it was made under (`sends`: the how-manieth time this result goes). */
  async function post(lane: PlanLane, lease: KitSplitLease, result: KitSplitResult, sends = 1): Promise<KitSplitResult["kind"] | null> {
    const planId = lease.plan.id;
    try {
      await lane.link.kitSplitResult(planId, lease.leaseId, lease.revision, result);
      pending = null;
      log(`team: kit plan ${planId}: posted ${result.kind}${result.kind === "failed" ? ` (${result.reason.split("\n")[0]})` : ` (${result.shares.length} repos)`}`);
      return result.kind;
    } catch (error) {
      const { status, code } = (typeof error === "object" && error !== null ? error : {}) as Record<string, unknown>;
      // Refused for good: sending it again cannot help. The PL is told why, on the same lease, instead.
      if (status === 400) {
        pending = null;
        if (result.kind !== "failed") {
          const message = error instanceof Error ? error.message : "";
          return post(lane, lease, withDetail(HUB_REFUSED, `${String(code)}: ${message}`.replace(/[\s\x00-\x1f\x7f]+/g, " ")) as KitSplitResult);
        }
        return giveUp(lease, `the Hub refused its failed result too (${describe(error)})`);
      }
      const kind = planFailure(error);
      if (CUT.includes(kind) || kind === "hub-too-old") {
        pending = null;
        log(`team: kit plan ${planId}: the Hub no longer takes this ${result.kind} result (${describe(error)}); dropped`);
        if (kind === "hub-too-old") hubTooOld();
        return null;
      }
      if (sends > MAX_RESENDS) return giveUp(lease, `its ${result.kind} result could not be sent ${sends} times (${describe(error)})`);
      pending = { planId, leaseId: lease.leaseId, revision: lease.revision, result, sends };
      log(
        `team: kit plan ${planId}: its ${result.kind} result could not be sent (${describe(error)}); sending it again on a later tick${kind === "relink" ? "; the repo link needs attention" : ""}`,
      );
      return null;
    }
  }

  /** The split itself: the plan's repos on this Mac's lanes, its planning tree, one turn, the checked proposal. */
  async function split(lane: PlanLane, lease: KitSplitLease, signal: AbortSignal): Promise<KitSplitResult> {
    const { plan } = lease;
    if (!plan.repos.length) return failed(NO_REPOS) as KitSplitResult;
    const byRepo = new Map(c.lanes().map((l) => [l.repoId, l]));
    const folders = repoFolders(plan.repos);
    const missing = folders.filter((f) => !byRepo.has(f.repoId));
    if (missing.length) return unusableRepos(missing.map((m) => m.name)) as KitSplitResult;
    let packet: RepoSplitPacket;
    try {
      packet = repoSplitPacket({ planId: plan.id, title: plan.title, intent: plan.intent, repos: folders });
    } catch (error) {
      // The Hub keeps its records within these bounds; this is not the AI's answer.
      if (error instanceof PlanningInvalid) return withDetail(UNKNOWN, `plan record: ${error.detail}`) as KitSplitResult;
      throw error;
    }
    const candidate = await planTree(
      join(c.root, "team", "kit-splits", plan.id),
      folders.map((f) => ({ ...f, checkout: byRepo.get(f.repoId)!.checkout })),
      c.git,
      log,
    );
    const observation = await c.engineOf(lane.project).planTurn(packet, candidate, signal);
    const problem = runnerProblem(observation);
    if (problem) return problem as KitSplitResult;
    return { kind: "proposal", shares: acceptRepoSplit(packet, observation, folders) };
  }

  /** Runs the leased split to its end with its heartbeat, then posts its result unless it was cut or stopped. */
  async function run(lane: PlanLane, lease: KitSplitLease): Promise<KitSplitResult["kind"] | null> {
    if (stopped) return null;
    const { plan } = lease;
    const abort = new AbortController();
    current = abort;
    let beating = false;
    const beat = setInterval(() => {
      if (beating || abort.signal.aborted) return;
      beating = true;
      lane.link
        .kitSplitHeartbeat(plan.id, lease.leaseId)
        .catch((error) => {
          if (!CUT.includes(planFailure(error)) || abort.signal.aborted) return;
          log(`team: kit plan ${plan.id}: the Hub says this split is no longer this Office's (${describe(error)}); stopped without a result`);
          abort.abort();
        })
        .finally(() => {
          beating = false;
        });
    }, beatMs);
    beat.unref?.();
    let result: KitSplitResult | null;
    try {
      // The plan id names a folder: it is used only once it is a uuid.
      if (!UUID.test(plan.id)) throw new OfficeError("HUB_BAD_RESPONSE", "The Hub sent a kit plan id that is not a uuid.");
      result = await split(lane, lease, abort.signal);
    } catch (error) {
      if (abort.signal.aborted || WAITS.has(codeOf(error) ?? "")) {
        if (!abort.signal.aborted) log(`team: kit plan ${plan.id}: not now (${describe(error)}); trying again on a later tick`);
        result = null;
      } else result = reasonOf(error) as KitSplitResult;
    } finally {
      clearInterval(beat);
      current = null;
    }
    if (!result || abort.signal.aborted || stopped) return null;
    return post(lane, lease, result);
  }

  async function tick(): Promise<KitSplitterTick> {
    if (stepping || stopped) return { ran: false, why: "busy" };
    if (quietUntil !== null && now() < quietUntil) return { ran: false, why: "hub-too-old" };
    if (restUntil !== null && now() < restUntil) return { ran: false, why: "none" };
    if (!c.canStart()) return { ran: false, why: "busy" };
    const lane = c.lanes()[0];
    if (!lane) return { ran: false, why: "no-lane" };
    stepping = true;
    try {
      let lease: KitSplitLease | null;
      try {
        lease = await lane.link.kitSplitNext();
      } catch (error) {
        const kind = planFailure(error);
        if (kind === "hub-too-old") return hubTooOld();
        log(
          `team: ${lane.project}: asking the Hub for repo split work failed (${describe(error)}); ${kind === "relink" ? "the repo link needs attention" : "trying again on a later tick"}`,
        );
        return { ran: false, why: "none" };
      }
      if (stopped) return { ran: false, why: "busy" };
      quietUntil = null;
      hubTooOldSaid = false;
      if (lease === null) {
        pending = null;
        return { ran: false, why: "none" };
      }
      const planId = lease.plan.id;
      if (pending && !same(pending, lease)) pending = null;
      if (same(givenUp, lease)) {
        // The Hub still holds the lease whose result was given up: leave it alone a while longer.
        restUntil = now() + KIT_PLAN_LIMITS.leaseMs;
        return { ran: false, why: "none" };
      }
      if (pending) return { ran: true, planId, posted: await post(lane, lease, pending.result, pending.sends + 1) };
      log(`team: kit plan ${planId}: leased for its repo split (revision ${lease.revision})`);
      return { ran: true, planId, posted: await run(lane, lease) };
    } finally {
      stepping = false;
    }
  }

  return {
    tick,
    active: () => stepping,
    stop() {
      stopped = true;
      pending = null;
      current?.abort();
    },
  };
}
