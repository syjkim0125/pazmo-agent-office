import type { ClaudeSelection } from "../runners/claude-controller.ts";
import type { KitRecordLease, KitRecordResult } from "../hub/tracker-protocol.ts";
import { CONTAINER_TRACKER_TOKEN } from "../runtime/container.ts";
import { planFailure } from "./plan-link.ts";
import type { PlanLink } from "./plan-link.ts";
import { recordTrackerEvent, type TrackerRecordInput, type TrackerRecordResult } from "./tracker-record.ts";

/**
 * tracker-records-kit-plans T4: the Office's record lane. The Hub keeps which tracker records this member owes (the
 * PL's plan records, an executor's share records); the lane takes one at a time (`kit-record-next` through any of the
 * member's links), runs it with the recording run of T3 (`recordTrackerEvent`: the Hub's tracker MCP server, the
 * project's 기록 안내 글, this Office's token file) and reports what came of it (`kit-record-result`).
 *
 * A record takes minutes, so it never runs inside the claim tick: `tick` only asks the Hub (a cheap call) and starts
 * the record in the background. Work never waits for it (the plan's Must not get worse), and a failure is the Hub's to
 * retry later (H5). A result the Hub did not get is sent again on the next tick, never recorded again.
 */
export type TrackerLaneLink = Pick<PlanLink, "kitRecordNext" | "kitRecordResult">;
export type TrackerLaneConfig = {
  /** Any of this member's links (the records are the member's, not a repo's), or null when none is ready. */
  link: () => TrackerLaneLink | null;
  /** The Office's claude for the recording run, or null when it cannot run now. */
  claude: () => Promise<ClaudeSelection | null>;
  /** Whether a record may start now (live, not stopping). */
  canStart: () => boolean;
  /** Tests only: the recording run; default recordTrackerEvent with the Office's claude. */
  record?: (input: TrackerRecordInput) => Promise<TrackerRecordResult>;
  /** The member's token file; default CONTAINER_TRACKER_TOKEN (T5 puts it there). */
  tokenFile?: string;
  /** Tests only: claude's mode and environment for the recording run. */
  claudeMode?: Pick<TrackerRecordInput["claude"], "mode" | "env">;
  log: (line: string) => void;
  now?: () => number;
};
export type TrackerLane = {
  tick(): Promise<{ ran: boolean }>;
  /** A record runs (or a tick asks): a restart or a version change waits for it. */
  active(): boolean;
  stop(): void;
};

/** The model the recording run asks: a record is a handful of tool calls. */
export const TRACKER_MODEL = "sonnet";
/** A Hub without the record routes is asked again after this long. */
const HUB_TOO_OLD_MS = 300_000;

/** What the Office reports for a run's result: whoami's user is not a record's. */
function reportOf(r: TrackerRecordResult): KitRecordResult {
  if (r.kind === "failed") return { kind: "failed", code: r.code, reason: r.reason };
  return { kind: "done", issues: r.issues, skipped: r.skipped, ...(r.story ? { story: r.story } : {}), ...(r.tasks ? { tasks: r.tasks } : {}) };
}
const describe = (error: unknown): string => {
  const code = (error as { code?: unknown } | null)?.code;
  const message = error instanceof Error ? error.message : String(error);
  return typeof code === "string" && !message.includes(code) ? `${code}: ${message}` : message;
};

export function createTrackerLane(c: TrackerLaneConfig): TrackerLane {
  const now = c.now ?? Date.now;
  const record = c.record ?? recordTrackerEvent;
  const tokenFile = c.tokenFile ?? CONTAINER_TRACKER_TOKEN;
  let job: Promise<void> | null = null;
  let ticking = false;
  let stopped = false;
  const abort = new AbortController();
  /** A result the Hub has not taken yet: sent again, never recorded again. */
  let unsent: { lease: KitRecordLease; result: KitRecordResult } | null = null;
  let tooOldUntil = 0;
  let said: string | null = null;
  const once = (text: string) => {
    if (text !== said) c.log(text);
    said = text;
  };

  /** Sends a result; keeps it for the next tick when the Hub did not answer, drops it when the record is no longer ours. */
  async function send(link: TrackerLaneLink, lease: KitRecordLease, result: KitRecordResult): Promise<void> {
    try {
      const { state } = await link.kitRecordResult(lease.recordId, lease.leaseId, result);
      unsent = null;
      c.log(`tracker: ${lease.event.kind} ${state === "done" ? "기록됨" : state === "skipped" ? "건너뜀" : "기록하지 못함"}`);
    } catch (error) {
      const kind = planFailure(error);
      if (kind === "gone" || kind === "not-yours" || kind === "state" || kind === "stale" || (error as { status?: unknown })?.status === 400) {
        unsent = null;
        c.log(`tracker: the Hub did not take the ${lease.event.kind} result (${describe(error)}); dropped`);
        return;
      }
      unsent = { lease, result };
      c.log(`tracker: the ${lease.event.kind} result did not reach the Hub (${describe(error)}); sending it again next cycle`);
    }
  }

  async function run(link: TrackerLaneLink, lease: KitRecordLease): Promise<void> {
    let result: KitRecordResult;
    try {
      const claude = await c.claude();
      if (!claude) result = { kind: "failed", code: "CLAUDE_NOT_READY", reason: "이 Office의 claude가 준비되지 않아 기록하지 못했습니다." };
      else
        result = reportOf(
          await record({
            server: lease.server,
            guide: lease.guide,
            tokenFile,
            event: lease.event,
            claude: { ...claude, ...(c.claudeMode ?? {}) },
            signal: abort.signal,
            log: c.log,
          }),
        );
    } catch (error) {
      // recordTrackerEvent says a person's problem as a result; anything thrown is the Office's own.
      c.log(`tracker: the ${lease.event.kind} record stopped (${describe(error)})`);
      result = { kind: "failed", code: "OFFICE_ERROR", reason: "Office가 기록을 마치지 못했습니다." };
    }
    if (stopped) return;
    await send(link, lease, result);
  }

  return {
    async tick() {
      if (stopped || ticking || job) return { ran: false };
      ticking = true;
      try {
        const link = c.link();
        if (!link) return { ran: false };
        if (unsent) {
          await send(link, unsent.lease, unsent.result);
          return { ran: false };
        }
        if (!c.canStart() || now() < tooOldUntil) return { ran: false };
        let lease: KitRecordLease | null;
        try {
          lease = await link.kitRecordNext();
          said = null;
        } catch (error) {
          if (planFailure(error) === "hub-too-old") {
            tooOldUntil = now() + HUB_TOO_OLD_MS;
            once("tracker: the Hub does not hand out tracker records yet; asking again later");
          } else once(`tracker: could not ask the Hub for tracker records (${describe(error)}); trying again next cycle`);
          return { ran: false };
        }
        if (!lease) return { ran: false };
        c.log(`tracker: ${lease.event.kind} record started`);
        job = run(link, lease).finally(() => {
          job = null;
        });
        return { ran: true };
      } finally {
        ticking = false;
      }
    },
    active() {
      return ticking || job !== null;
    },
    stop() {
      stopped = true;
      abort.abort();
    },
  };
}
