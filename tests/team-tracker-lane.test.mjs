import test from "node:test";
import assert from "node:assert/strict";
import { createTrackerLane, TRACKER_MODEL } from "../src/team/tracker-lane.ts";
import { CONTAINER_TRACKER_TOKEN } from "../src/runtime/container.ts";

// tracker-records-kit-plans T4: the Office's record lane over a fake link and a fake recording run.
const SERVER = { kind: "image", ref: `ghcr.io/team/tracker-mcp@sha256:${"a".repeat(64)}`, settings: [], tokenName: "JIRA_PERSONAL_TOKEN" };
const lease = (n = 1) => ({
  leaseId: `lease-${n}`,
  recordId: `record-${n}`,
  projectId: "p1",
  event: { kind: "share_taken", planId: "plan-1", shareId: "share-1", repo: "app-fe", taskKey: "EEVEE-2", assignee: null, startDate: "2026-12-14", estimateMinutes: null },
  server: SERVER,
  guide: "안내",
});
const flush = () => new Promise((r) => setImmediate(r));
const SELECTION = { binary: "/usr/local/bin/claude", sha256: "f".repeat(64), model: TRACKER_MODEL };

function lane({ leases = [lease()], record, link: given, claude = async () => SELECTION, canStart = () => true, now } = {}) {
  const calls = { next: 0, results: [], runs: [] };
  const lines = [];
  let release;
  const gate = new Promise((r) => (release = r));
  const link = given ?? {
    async kitRecordNext() {
      calls.next++;
      return leases.shift() ?? null;
    },
    async kitRecordResult(recordId, leaseId, r) {
      calls.results.push({ recordId, leaseId, r });
      return { state: r.kind === "done" ? "done" : "failed" };
    },
  };
  const l = createTrackerLane({
    link: () => link,
    claude,
    canStart,
    record:
      record ??
      (async (input) => {
        calls.runs.push(input);
        await gate;
        return { kind: "done", issues: ["EEVEE-2"], skipped: [] };
      }),
    log: (line) => lines.push(line),
    ...(now ? { now } : {}),
  });
  return { l, calls, lines, release };
}

test("a record owed is taken, run in the background with the Office's claude and token file, and its result reported", async () => {
  const { l, calls, lines, release } = lane();
  assert.deepEqual(await l.tick(), { ran: true });
  await flush();
  assert.equal(l.active(), true, "a restart waits for the running record");
  assert.deepEqual(await l.tick(), { ran: false }, "one record at a time");
  assert.equal(calls.next, 1);
  const input = calls.runs[0];
  assert.deepEqual([input.server, input.guide, input.tokenFile, input.event.kind], [SERVER, "안내", CONTAINER_TRACKER_TOKEN, "share_taken"]);
  assert.deepEqual(input.claude, SELECTION);
  assert.ok(input.signal instanceof AbortSignal);
  release();
  await flush();
  await flush();
  assert.equal(l.active(), false);
  assert.deepEqual(calls.results, [{ recordId: "record-1", leaseId: "lease-1", r: { kind: "done", issues: ["EEVEE-2"], skipped: [] } }]);
  assert.ok(lines.includes("tracker: share_taken 기록됨"));
  // Nothing more owed.
  assert.deepEqual(await l.tick(), { ran: false });
  assert.equal(calls.next, 2);
});

test("a failed run is reported as failed; a run that throws, or no claude, is the Office's own failure", async () => {
  const failed = lane({ record: async () => ({ kind: "failed", code: "TRACKER", reason: "트래커가 응답하지 않습니다." }) });
  await failed.l.tick();
  await flush();
  await flush();
  assert.deepEqual(failed.calls.results[0].r, { kind: "failed", code: "TRACKER", reason: "트래커가 응답하지 않습니다." });

  const thrown = lane({ record: async () => { throw new Error("boom"); } });
  await thrown.l.tick();
  await flush();
  await flush();
  assert.deepEqual(thrown.calls.results[0].r, { kind: "failed", code: "OFFICE_ERROR", reason: "Office가 기록을 마치지 못했습니다." });

  const noClaude = lane({ claude: async () => null });
  await noClaude.l.tick();
  await flush();
  await flush();
  assert.equal(noClaude.calls.results[0].r.code, "CLAUDE_NOT_READY");
});

test("a result the Hub did not get is sent again on the next tick, not recorded again; one the Hub no longer wants is dropped", async () => {
  let fail = true;
  const sent = [];
  let runs = 0;
  const link = {
    async kitRecordNext() {
      return runs === 0 ? lease() : null;
    },
    async kitRecordResult(recordId, leaseId, r) {
      sent.push(recordId);
      if (fail) throw Object.assign(new Error("HUB_UNREACHABLE"), { code: "HUB_UNREACHABLE" });
      return { state: "done" };
    },
  };
  const { l } = lane({ link, record: async () => (runs++, { kind: "done", issues: ["EEVEE-2"], skipped: [] }) });
  await l.tick();
  await flush();
  await flush();
  assert.deepEqual(sent, ["record-1"]);
  fail = false;
  await l.tick();
  assert.deepEqual(sent, ["record-1", "record-1"]);
  assert.equal(runs, 1, "the record ran once");

  const gone = [];
  const goneLink = {
    async kitRecordNext() {
      return gone.length ? null : lease();
    },
    async kitRecordResult() {
      gone.push(1);
      throw Object.assign(new Error("이 기록은 이제 없습니다."), { status: 404, code: "KIT_GONE" });
    },
  };
  const g = lane({ link: goneLink, record: async () => ({ kind: "done", issues: [], skipped: [] }) });
  await g.l.tick();
  await flush();
  await flush();
  await g.l.tick();
  assert.equal(gone.length, 1, "dropped, not sent again");
});

test("nothing is asked while the Office may not start one; a Hub without the routes is asked again later, said once", async () => {
  let may = false;
  const off = lane({ canStart: () => may });
  await off.l.tick();
  assert.equal(off.calls.next, 0);
  may = true;
  await off.l.tick();
  assert.equal(off.calls.next, 1);

  let now = 0;
  let asked = 0;
  const old = {
    async kitRecordNext() {
      asked++;
      throw Object.assign(new Error("찾을 수 없는 경로입니다."), { status: 404, code: "NOT_FOUND" });
    },
    async kitRecordResult() {
      throw new Error("unused");
    },
  };
  const o = lane({ link: old, now: () => now });
  await o.l.tick();
  await o.l.tick();
  assert.equal(asked, 1);
  now += 300_000;
  await o.l.tick();
  assert.equal(asked, 2);
  assert.equal(o.lines.filter((x) => x.includes("does not hand out tracker records")).length, 1);
});

test("a stop aborts the running record and reports nothing", async () => {
  let signal;
  const { l, calls } = lane({
    record: (input) =>
      new Promise((resolve) => {
        signal = input.signal;
        input.signal.addEventListener("abort", () => resolve({ kind: "failed", code: "CANCELLED", reason: "기록을 멈췄습니다." }));
      }),
  });
  await l.tick();
  await flush();
  l.stop();
  await flush();
  await flush();
  assert.equal(signal.aborted, true);
  assert.deepEqual(calls.results, []);
  assert.deepEqual(await l.tick(), { ran: false });
});
