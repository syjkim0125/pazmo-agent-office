import { randomBytes } from "node:crypto";
import { hubCall, type HubLinkConfig } from "../runtime/hub-link.ts";
import { KIT_PLAN_LIMITS } from "../hub/kit-plan-protocol.ts";
import type { KitMergeResult, KitProgressStage, KitShareLease, KitShareReport, KitShareRecord, KitSplitLease, KitSplitResult, KitWaitingOn } from "../hub/kit-plan-protocol.ts";
import { PLAN_LIMITS } from "../hub/plan-protocol.ts";
import type { PlanLease, PlanResult } from "../hub/plan-protocol.ts";
import type { KitRecordLease, KitRecordResult } from "../hub/tracker-protocol.ts";
import { withOfficeLine } from "./office-version.ts";
import { HUB_STORY_PROTOCOL, type GraphInput, type VerifyCheck } from "../hub/story-protocol.ts";
import type { StoryView } from "../hub/story-store.ts";

/**
 * The Hub routes a PL's Office needs to do the PL's Story plan work, through one of the PL's (member, repo) links:
 * any of them stands for the person. The three plan routes carry the Office's holder id, so a lease is one Office's,
 * not the person's: another Office of the same PL gets no work while it is live, and its heartbeat or result is
 * NOT_YOURS. `publish`, `open`, `story` and `cancel` are the existing Story routes.
 */
export type PlanLink = {
  repoId: string;
  /** This Office's leased plan step, or null when no plan has Office work for it. Asking again while leased returns the
   * same lease. */
  next(): Promise<PlanLease | null>;
  /** Keeps the lease. `bases` (repo id -> commit) are the Story base commits this Office chose: the Hub keeps each
   * repo's first one and answers 409 BASES_CHANGED to another. */
  heartbeat(planId: string, leaseId: string, bases?: Record<string, string>): Promise<void>;
  /** The step's result for the revision it was leased at; the lease ends with it. */
  result(planId: string, leaseId: string, revision: number, r: PlanResult): Promise<void>;
  /** Publishes the plan's Story as a draft. A resend with the same key answers `already: true` with the same Story. */
  publish(input: {
    projectId: string;
    title: string;
    body: string;
    risk: "normal" | "high";
    key: string;
    graph: GraphInput;
    storyVerify: { repoId: string; checks: VerifyCheck[] }[];
  }): Promise<{ storyId: string; number: number; already: boolean }>;
  open(storyId: string): Promise<void>;
  story(storyId: string): Promise<StoryView>;
  /** The existing Story cancel: the Office cancels a draft it published for a plan the PL cancelled meanwhile. */
  cancel(storyId: string): Promise<void>;
  /** hub-story-runs-on-kit D4: this Office's leased repo split of one of the PL's kit plans, or null when none waits.
   * Asking again while leased returns the same lease (a heartbeat). */
  kitSplitNext(): Promise<KitSplitLease | null>;
  kitSplitHeartbeat(planId: string, leaseId: string): Promise<void>;
  /** The split, or why it failed, for the revision it was leased at; the lease ends with it. */
  kitSplitResult(planId: string, leaseId: string, revision: number, r: KitSplitResult): Promise<void>;
  /** hub-story-runs-on-kit T7: this Office's leased kit share on this link's repo, or null when none has Office work for
   * it. Asking again while leased returns the same lease with the share as it is now. share-pool-distribution D10:
   * with `held` (the share ids this Office holds on the link), one more share, or one it holds and did not list; null
   * then ends none of the held leases. */
  kitShareNext(held?: readonly string[]): Promise<KitShareLease | null>;
  /** Keeps the share's lease and says whose turn it is; `running` (D11): whether this share's turn or merge runs now. */
  kitShareHeartbeat(
    shareId: string,
    leaseId: string,
    running?: boolean,
  ): Promise<{ turn: number; waitingOn: KitWaitingOn | null; work: KitShareRecord["work"] }>;
  /** One kit turn's outcome, for the turn it ran. */
  kitShareReport(shareId: string, leaseId: string, turn: number, r: KitShareReport): Promise<void>;
  /** While the turn runs: the kit's files show it building (E4). The turn stays with this Office. */
  kitShareProgress(shareId: string, leaseId: string, turn: number, stage: KitProgressStage): Promise<void>;
  /**
   * The accepted share's merge (D7); the lease ends with it, unless a `conflict` went back to the kit (`fixing`,
   * share-pool-distribution S3b), which keeps it.
   */
  kitShareMerged(shareId: string, leaseId: string, r: KitMergeResult): Promise<{ fixing: boolean }>;
  /** An accepted kit's files by commit (D12): up to 20 MB of files, base64 in JSON. */
  kitFiles(commit: string): Promise<unknown>;
  /**
   * tracker-records-kit-plans T4: the next tracker record this link's member owes, leased to this Office instance, or
   * null when none is due. Asking again while one is leased returns it.
   */
  kitRecordNext(): Promise<KitRecordLease | null>;
  /** What the recording run made of it; the lease ends. Answers the record's state now. */
  kitRecordResult(recordId: string, leaseId: string, r: KitRecordResult): Promise<{ state: string }>;
};

/** A share record grows with its conversation (each message up to 128 KiB) and the kit's files reach 20 MB as base64:
 * both are read with more room than other Hub answers. */
const KIT_SHARE_MAX_BYTES = 64 * 1024 * 1024;
const KIT_FILES_MAX_BYTES = 40 * 1024 * 1024;
const WORKS = ["turn", "merge", "wait"];
const isDoc = (d: unknown) => d === null || (isObject(d) && typeof d.path === "string" && typeof d.text === "string");
/** A lease whose share is the documented shape: its fields name folders, branches and what the kit is sent. */
function shareLeaseOf(lease: unknown): KitShareLease | null {
  if (!isObject(lease) || typeof lease.leaseId !== "string" || !isObject(lease.share)) return null;
  const s = lease.share;
  const repo = (r: unknown) => isObject(r) && typeof r.id === "string" && typeof r.name === "string" && typeof r.baseBranch === "string";
  const ok =
    typeof s.shareId === "string" &&
    typeof s.planId === "string" &&
    typeof s.position === "number" &&
    repo(s.repo) &&
    typeof s.text === "string" &&
    isObject(s.plan) &&
    typeof s.plan.title === "string" &&
    typeof s.plan.intent === "string" &&
    isObject(s.kit) &&
    typeof s.kit.version === "string" &&
    typeof s.kit.commit === "string" &&
    typeof s.stage === "string" &&
    typeof s.turn === "number" &&
    WORKS.includes(s.work as string) &&
    (s.input === null || (isObject(s.input) && typeof s.input.kind === "string" && typeof s.input.text === "string")) &&
    Array.isArray(s.messages) &&
    isDoc(s.planDoc) &&
    isDoc(s.reviewDoc) &&
    (s.commit === null || typeof s.commit === "string") &&
    Array.isArray(s.earlier) &&
    s.earlier.every(
      (e) => isObject(e) && repo(e.repo) && typeof e.position === "number" && typeof e.commit === "string" && typeof e.text === "string" && isDoc(e.plan) && isDoc(e.review),
    ) &&
    // share-pool-distribution S3b: absent from an older Hub.
    (s.conflict === undefined ||
      s.conflict === null ||
      (isObject(s.conflict) &&
        typeof s.conflict.round === "number" &&
        typeof s.conflict.open === "boolean" &&
        Array.isArray(s.conflict.files) &&
        s.conflict.files.every((f) => typeof f === "string") &&
        (s.conflict.with === null || (isObject(s.conflict.with) && typeof s.conflict.with.title === "string" && typeof s.conflict.with.planId === "string"))));
  return ok ? (lease as KitShareLease) : null;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
const RECORD_KINDS = ["plan_started", "share_taken", "share_merged", "plan_done"];
/** A record lease of the documented shape; the recording run checks the event's fields itself (`eventProblem`). */
function recordLeaseOf(lease: unknown): KitRecordLease | null {
  if (!isObject(lease) || typeof lease.leaseId !== "string" || typeof lease.recordId !== "string" || typeof lease.projectId !== "string") return null;
  const e = lease.event;
  const server = lease.server;
  const ok =
    isObject(e) &&
    RECORD_KINDS.includes(e.kind as string) &&
    isObject(server) &&
    (server.kind === "image" || server.kind === "url") &&
    typeof server.ref === "string" &&
    Array.isArray(server.settings) &&
    server.settings.every((x) => isObject(x) && typeof x.name === "string" && typeof x.value === "string") &&
    (server.tokenName === null || typeof server.tokenName === "string") &&
    (lease.guide === null || typeof lease.guide === "string");
  return ok ? (lease as KitRecordLease) : null;
}
/** A reply that is not the documented shape is never trusted: a lease's fields drive the plan step. */
const badResponse = (): never => {
  throw Object.assign(new Error("HUB_BAD_RESPONSE"), { code: "HUB_BAD_RESPONSE" });
};

const HOLDER = /^[a-f0-9]{32}$/;
/** A team Office's lease holder id: 16 random bytes in lowercase hex, made once per Office start. */
export function newPlanHolder(): string {
  return randomBytes(16).toString("hex");
}
/** The holder of plan links made without one: this process's, so they all stand for the same Office. */
const PROCESS_HOLDER = newPlanHolder();

/** `office`: the commit this Office runs; a failed step's reason ends with it (docs/stories/office-in-container.md E7). */
export function planLink(
  cfg: HubLinkConfig,
  call: typeof hubCall = hubCall,
  holder: string = PROCESS_HOLDER,
  office: string | null = null,
): PlanLink {
  if (!HOLDER.test(holder)) throw new Error("A plan link's holder id must be 32 lowercase hex characters.");
  const send = (method: "GET" | "POST", path: string, body?: unknown, maxBytes?: number): Promise<unknown> =>
    maxBytes === undefined
      ? call(cfg, method, `/api/link/story/${path}`, body, HUB_STORY_PROTOCOL)
      : call(cfg, method, `/api/link/story/${path}`, body, HUB_STORY_PROTOCOL, { maxBytes });
  return {
    repoId: cfg.repoId,
    async next() {
      const reply = await send("POST", "plan-next", { holder });
      if (isObject(reply) && reply.lease === null) return null;
      const lease = isObject(reply) ? reply.lease : undefined;
      return isObject(lease) &&
        typeof lease.leaseId === "string" &&
        typeof lease.revision === "number" &&
        isObject(lease.plan) &&
        typeof lease.plan.id === "string" &&
        Array.isArray(lease.plan.repos)
        ? (lease as PlanLease)
        : badResponse();
    },
    async heartbeat(planId, leaseId, bases) {
      await send("POST", "plan-heartbeat", { planId, leaseId, holder, ...(bases ? { bases } : {}) });
    },
    async result(planId, leaseId, revision, r) {
      const result = r.kind === "failed" ? { ...r, reason: withOfficeLine(r.reason, office, PLAN_LIMITS.failureMax) } : r;
      await send("POST", "plan-result", { planId, leaseId, revision, result, holder });
    },
    async publish({ projectId, title, body, risk, key, graph, storyVerify }) {
      const reply = await send("POST", "publish", { projectId, title, body, risk, key, graph, storyVerify });
      return isObject(reply) && typeof reply.storyId === "string" && typeof reply.number === "number" && typeof reply.already === "boolean"
        ? { storyId: reply.storyId, number: reply.number, already: reply.already }
        : badResponse();
    },
    async open(storyId) {
      await send("POST", "open", { storyId });
    },
    async cancel(storyId) {
      await send("POST", "cancel", { storyId });
    },
    async kitSplitNext() {
      const reply = await send("POST", "kit-split-next", { holder });
      if (isObject(reply) && reply.lease === null) return null;
      const lease = isObject(reply) ? reply.lease : undefined;
      const plan = isObject(lease) ? lease.plan : undefined;
      return isObject(lease) &&
        typeof lease.leaseId === "string" &&
        typeof lease.revision === "number" &&
        isObject(plan) &&
        typeof plan.id === "string" &&
        typeof plan.title === "string" &&
        typeof plan.intent === "string" &&
        Array.isArray(plan.repos) &&
        plan.repos.every((r) => isObject(r) && typeof r.id === "string" && typeof r.name === "string" && typeof r.baseBranch === "string")
        ? (lease as KitSplitLease)
        : badResponse();
    },
    async kitSplitHeartbeat(planId, leaseId) {
      await send("POST", "kit-split-heartbeat", { planId, leaseId, holder });
    },
    async kitSplitResult(planId, leaseId, revision, r) {
      const result = r.kind === "failed" ? { ...r, reason: withOfficeLine(r.reason, office, KIT_PLAN_LIMITS.failureMax) } : r;
      await send("POST", "kit-split-result", { planId, leaseId, revision, result, holder });
    },
    async kitShareNext(held) {
      const reply = await send("POST", "kit-share-next", { holder, ...(held ? { held: [...held] } : {}) }, KIT_SHARE_MAX_BYTES);
      if (isObject(reply) && reply.lease === null) return null;
      return shareLeaseOf(isObject(reply) ? reply.lease : undefined) ?? badResponse();
    },
    async kitShareHeartbeat(shareId, leaseId, running) {
      const reply = await send("POST", "kit-share-heartbeat", { shareId, leaseId, holder, ...(typeof running === "boolean" ? { running } : {}) });
      return isObject(reply) && typeof reply.turn === "number" && WORKS.includes(reply.work as string)
        ? { turn: reply.turn, waitingOn: (reply.waitingOn ?? null) as KitWaitingOn | null, work: reply.work as KitShareRecord["work"] }
        : badResponse();
    },
    async kitShareReport(shareId, leaseId, turn, r) {
      const report = r.stage === "failed" && typeof r.reason === "string" ? { ...r, reason: withOfficeLine(r.reason, office, KIT_PLAN_LIMITS.failureMax) } : r;
      await send("POST", "kit-share-report", { shareId, leaseId, turn, report, holder });
    },
    async kitShareProgress(shareId, leaseId, turn, stage) {
      await send("POST", "kit-share-progress", { shareId, leaseId, turn, stage, holder });
    },
    async kitShareMerged(shareId, leaseId, r) {
      const result = r.kind === "failed" ? { ...r, reason: withOfficeLine(r.reason, office, KIT_PLAN_LIMITS.failureMax) } : r;
      const reply = await send("POST", "kit-share-merged", { shareId, leaseId, result, holder });
      return { fixing: isObject(reply) && reply.fixing === true };
    },
    async kitFiles(commit) {
      if (!/^[0-9a-f]{40}$/.test(commit)) throw Object.assign(new Error("KIT_INVALID"), { code: "KIT_INVALID" });
      return send("GET", `kit-files?commit=${commit}`, undefined, KIT_FILES_MAX_BYTES);
    },
    async kitRecordNext() {
      const reply = await send("POST", "kit-record-next", { holder });
      if (isObject(reply) && reply.lease === null) return null;
      return recordLeaseOf(isObject(reply) ? reply.lease : undefined) ?? badResponse();
    },
    async kitRecordResult(recordId, leaseId, r) {
      const reply = await send("POST", "kit-record-result", { holder, recordId, leaseId, result: r });
      return isObject(reply) && typeof reply.state === "string" ? { state: reply.state } : badResponse();
    },
    async story(storyId) {
      const reply = await send("GET", `story?id=${encodeURIComponent(storyId)}`);
      return isObject(reply) &&
        typeof reply.id === "string" &&
        typeof reply.number === "number" &&
        typeof reply.state === "string" &&
        Array.isArray(reply.branches)
        ? (reply as StoryView)
        : badResponse();
    },
  };
}

/** What the Office should do about a failed plan call. */
export type PlanFailure =
  /** The result was for an older revision or a replaced lease: the plan moved on, drop the step. */
  | "stale"
  /** The lease is no longer this Office's (a newer lease, or another member's link): stop the step, do not retry it. */
  | "not-yours"
  /** The plan has no Office work now (cancelled, say): stop the step. */
  | "state"
  /** The plan is unknown or its lease ended (PLAN_GONE, or KIT_GONE on a kit plan route): drop the step quietly. */
  | "gone"
  /** The Hub has no plan routes (404 without PLAN_GONE) or no Story routes at all: say so once, ask again in 300000 ms. */
  | "hub-too-old"
  /** Publish refused the split's graph (400 GRAPH_*): split once more with the reason. */
  | "retry-split"
  /** The Hub no longer accepts this link (token revoked) or its certificate: the member must connect again. */
  | "relink"
  /** Network, timeout, a bad reply or any other refusal: try again on a later tick. */
  | "retry";

/** The plan's state a 409 STATE answer names (`cancelled`, `failed`, …), else null: only a cancelled plan's draft
 * Story is the Office's to cancel. */
export function planStateOf(e: unknown): string | null {
  const { status, code, state } = isObject(e) ? e : ({} as Record<string, unknown>);
  return status === 409 && code === "STATE" && typeof state === "string" ? state : null;
}

export function planFailure(e: unknown): PlanFailure {
  const { status, code, expected } = isObject(e) ? e : ({} as Record<string, unknown>);
  if (status === 409 && code === "STALE") return "stale";
  if (status === 409 && code === "NOT_YOURS") return "not-yours";
  if (status === 409 && code === "STATE") return "state";
  if (status === 404) return code === "PLAN_GONE" || code === "KIT_GONE" ? "gone" : "hub-too-old";
  if (status === 426 && (expected === "1" || expected === "2")) return "hub-too-old";
  if (status === 400 && typeof code === "string" && code.startsWith("GRAPH_")) return "retry-split";
  if (status === 401 || code === "HUB_TLS_UNTRUSTED") return "relink";
  return "retry";
}
