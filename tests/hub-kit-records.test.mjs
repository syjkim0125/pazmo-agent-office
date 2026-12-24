import test from "node:test";
import assert from "node:assert/strict";
import { setup } from "./hub-story-fixture.mjs";
import { startTestHub } from "./hub-fixture.mjs";
import { KitPlanBoard } from "../src/hub/kit-plan-store.ts";
import { trackerDay } from "../src/hub/kit-tracker-records.ts";
import { TOKEN_MOVED, TOKEN_MOVED_REASON } from "../src/team/tracker-record.ts";
import { KIT_PLAN_LIMITS } from "../src/hub/kit-plan-protocol.ts";
const KIT_PLAN_LIMITS_ESTIMATE = KIT_PLAN_LIMITS.estimateMinutesMax;
import { KIT_RECORD_LIMITS, kitEun, kitRecordFailedText, kitRecordOffText, kitWorkTime } from "../src/hub/tracker-protocol.ts";

// tracker-records-kit-plans T4: the Hub's record queue for kit plans, as KitPlanBoard and the Offices' link routes use it.
process.env.PAZMO_HUB_KIT_SOURCE = "off";

const K1 = { version: "0.5.2", commit: "a".repeat(40) };
const H = "c".repeat(32), H2 = "0123456789abcdef".repeat(2);
const SHA1 = "1".repeat(40), SHA2 = "2".repeat(40), SHA3 = "3".repeat(40);
const IMAGE = `ghcr.io/team/tracker-mcp@sha256:${"a".repeat(64)}`;
const GUIDE = "기획은 프로젝트 EEVEE의 Story, 레포 몫은 그 Story의 Task로 만들어 주세요.";
const REVIEW = { path: "docs/stories/x.review.md", text: "# 최종 리뷰\n" };
const code = (c) => (e) => e.code === c;

/**
 * The story fixture (PL owns app-be and app-fe; C owns app-be, B owns app-fe) with a kit plan board. `server`: the Hub's
 * tracker server is set (with the project's guide); `on`: the members whose 작업 기록 is on.
 */
function world({ server = true, on = [] } = {}) {
  const ctx = setup();
  const kitPlans = new KitPlanBoard(ctx.db, ctx.board, { current: () => K1 }, () => ctx.tick(0));
  const plBe = ctx.linkOf(ctx.pl, ctx.be);
  const { projectId } = ctx.board.createProject(plBe, "쿠폰 개편", [{ repoId: ctx.be, baseBranch: "main" }, { repoId: ctx.fe, baseBranch: "develop" }]);
  const tracker = ctx.board.tracker;
  if (server) tracker.save(ctx.admin, { server: IMAGE, settings: "", tokenName: "JIRA_PERSONAL_TOKEN", guides: { [projectId]: GUIDE } });
  const byName = { pl: ctx.pl, b: ctx.b, c: ctx.c };
  for (const name of on) tracker.setRecords(byName[name], true);
  const links = { plBe, plFe: ctx.linkOf(ctx.pl, ctx.fe), bFe: ctx.linkOf(ctx.b, ctx.fe), cBe: ctx.linkOf(ctx.c, ctx.be) };
  const view = (id) => kitPlans.plan({ member: ctx.pl }, id);
  /** A plan through the split and 이대로 시작: app-fe (B) first, then app-be (C). */
  const running = () => {
    const id = kitPlans.createPlan(ctx.pl, { projectId, title: "쿠폰 발급", intent: "쿠폰을 한 번에 발급하고 싶어요.", direct: false }).planId;
    const lease = kitPlans.splitNext(plBe, H);
    kitPlans.splitResult(plBe, H, id, lease.leaseId, lease.revision, { kind: "proposal", shares: [{ repoId: ctx.fe, text: "발급 버튼" }, { repoId: ctx.be, text: "발급 API" }] });
    kitPlans.confirmSplit(ctx.pl, id, view(id).revision, [{ repoId: ctx.fe, text: "발급 버튼" }, { repoId: ctx.be, text: "발급 API" }]);
    return id;
  };
  /** The share's turn to 수락 and its merge, on the executor's link. */
  const acceptAndMerge = (link, lease, sha, merged = true, work = {}) => {
    const id = lease.share.shareId;
    kitPlans.report(link, H, id, lease.leaseId, lease.share.turn, { stage: "review", message: "리뷰", review: REVIEW });
    kitPlans.review(ctx.pl, id, lease.share.turn, "accept", null);
    kitPlans.report(link, H, id, lease.leaseId, lease.share.turn + 1, { stage: "accepted", message: "수락", commit: sha });
    if (merged) kitPlans.merged(link, H, id, lease.leaseId, { kind: "merged", prUrl: "https://github.example.com/team/x/pull/1", mergeCommit: SHA3, ...work });
  };
  /** The start record done: the Story EEVEE-1, the shares' Tasks EEVEE-2, EEVEE-3 in order. */
  const recordStart = (id) => {
    const lease = kitPlans.recordNext(plBe, H);
    assert.equal(lease.event.kind, "plan_started");
    const tasks = view(id).shares.map((s, i) => ({ shareId: s.id, key: `EEVEE-${i + 2}` }));
    kitPlans.recordResult(plBe, H, lease.recordId, lease.leaseId, { kind: "done", story: "EEVEE-1", tasks, issues: ["EEVEE-1", ...tasks.map((t) => t.key)], skipped: [] });
  };
  const events = (id) =>
    ctx.db.prepare("SELECT kind,detail FROM hub_kit_plan_events WHERE plan_id=? AND kind LIKE 'tracker_%' ORDER BY id").all(id).map((e) => ({ kind: e.kind, ...JSON.parse(e.detail) }));
  return { ...ctx, kitPlans, tracker, projectId, links, view, running, acceptAndMerge, recordStart, events };
}

test("records exist only for a PL with 작업 기록 on at 이대로 시작, on a Hub with a tracker server (E7, Unchanged)", () => {
  const off = world({ on: ["b", "c"] });
  const id = off.running();
  assert.equal(off.view(id).tracker, null, "a PL who has it off: no tracker line");
  off.kitPlans.shareNext(off.links.bFe, H);
  assert.equal(off.view(id).tracker, null, "nor for the share an Office took");
  assert.equal(off.kitPlans.recordNext(off.links.bFe, H), null);
  // Turning it on later does not make records for a plan already started.
  off.tracker.setRecords(off.pl, true);
  assert.equal(off.view(id).tracker, null);

  const noServer = world({ server: false, on: ["pl", "b"] });
  const plain = noServer.running();
  assert.equal(noServer.view(plain).tracker, null, "a Hub without a tracker server records nothing");
  assert.equal(noServer.kitPlans.recordNext(noServer.links.plBe, H), null);
});

test("E3: the PL's Office records the Story and one Task per share; a share's record waits for them and changes that Task (E4, E9)", () => {
  const w = world({ on: ["pl", "b"] });
  const id = w.running();
  let t = w.view(id).tracker;
  assert.deepEqual([t.story, t.started.state, t.started.kind, t.done], [null, "pending", "plan_started", null]);
  const [fe, be] = w.view(id).shares;
  assert.deepEqual(t.shares[fe.id], { task: null, taken: null, merged: null });

  // B's Office takes app-fe: B's record of it, which waits for the Task.
  const share = w.kitPlans.shareNext(w.links.bFe, H);
  w.tick(60_000);
  assert.equal(w.view(id).tracker.shares[fe.id].taken.state, "pending");
  assert.equal(w.kitPlans.recordNext(w.links.bFe, H), null, "the Task is not made yet");
  assert.equal(w.kitPlans.recordNext(w.links.cBe, H), null, "C owes nothing");

  // The PL's Office (any of the PL's links) gets the plan's start, with the server and the project's guide.
  const lease = w.kitPlans.recordNext(w.links.plFe, H);
  assert.equal(lease.event.kind, "plan_started");
  assert.deepEqual(
    { ...lease.event, shares: lease.event.shares.map((s) => [s.repo, s.estimateMinutes]) },
    { kind: "plan_started", planId: id, title: "쿠폰 발급", intent: "쿠폰을 한 번에 발급하고 싶어요.", existingIssue: null, shares: [["app-fe", null], ["app-be", null]] },
  );
  assert.deepEqual(lease.event.shares.map((s) => s.shareId), [fe.id, be.id]);
  assert.deepEqual(lease.server, { kind: "image", ref: IMAGE, settings: [], tokenName: "JIRA_PERSONAL_TOKEN" });
  assert.deepEqual([lease.guide, lease.projectId], [GUIDE, w.projectId]);
  assert.equal(w.kitPlans.recordNext(w.links.plBe, H).leaseId, lease.leaseId, "asking again gives the same lease");
  assert.equal(w.kitPlans.recordNext(w.links.plBe, H2), null, "another Office instance gets nothing meanwhile");

  // The result: only from its holder, with one distinct Task per share.
  const result = (r, holder = H, link = w.links.plBe) => w.kitPlans.recordResult(link, holder, lease.recordId, lease.leaseId, r);
  const tasks = [{ shareId: fe.id, key: "EEVEE-2" }, { shareId: be.id, key: "EEVEE-3" }];
  const done = { kind: "done", story: "EEVEE-1", tasks, issues: ["EEVEE-1", "EEVEE-2", "EEVEE-3"], skipped: [] };
  assert.throws(() => result(done, H2), code("NOT_YOURS"));
  assert.throws(() => result(done, H, w.links.bFe), code("NOT_YOURS"));
  assert.throws(() => result({ ...done, tasks: tasks.slice(1) }), code("INVALID"));
  assert.throws(() => result({ ...done, tasks: [tasks[0], { ...tasks[1], key: "EEVEE-2" }] }), code("INVALID"));
  assert.throws(() => result({ ...done, story: "EEVEE 1" }), code("INVALID"));
  assert.throws(() => result({ kind: "maybe" }), code("INVALID"));
  assert.deepEqual(result(done), { ok: true, state: "done" });
  assert.throws(() => result(done), code("KIT_GONE"), "one result per lease");
  t = w.view(id).tracker;
  assert.deepEqual([t.story, t.started.state, t.shares[fe.id].task, t.shares[be.id].task], ["EEVEE-1", "done", "EEVEE-2", "EEVEE-3"]);
  assert.equal(w.kitPlans.recordNext(w.links.plBe, H), null, "made once (E9)");

  // B's Office now records the share taken: the Task, the day it was taken, B's own tracker user.
  const taken = w.kitPlans.recordNext(w.links.bFe, H);
  assert.deepEqual(taken.event, {
    kind: "share_taken", planId: id, shareId: fe.id, repo: "app-fe", taskKey: "EEVEE-2", assignee: null,
    startDate: trackerDay(1_000_000), estimateMinutes: null,
  });
  w.kitPlans.recordResult(w.links.bFe, H, taken.recordId, taken.leaseId, { kind: "done", issues: ["EEVEE-2"], skipped: [] });
  const line = w.view(id).tracker.shares[fe.id].taken;
  assert.deepEqual([line.state, line.member.name, line.at], ["done", "B", 1_000_000]);
  assert.deepEqual(w.events(id).map((e) => [e.kind, e.record]), [["tracker_recorded", "plan_started"], ["tracker_recorded", "share_taken"]]);
  assert.ok(share);
});

test("E5: the executor records its merge once; every share merged, the PL records the Story done", () => {
  const w = world({ on: ["pl", "b", "c"] });
  const id = w.running();
  const fe = w.kitPlans.shareNext(w.links.bFe, H);
  w.recordStart(id);
  const taken = w.kitPlans.recordNext(w.links.bFe, H);
  w.kitPlans.recordResult(w.links.bFe, H, taken.recordId, taken.leaseId, { kind: "done", issues: ["EEVEE-2"] });
  w.tick(3 * 60 * 60_000);
  // The Office keeps its lease meanwhile (here: takes it again).
  // T7: the executor's Office sends its kit turn time with the merge.
  w.acceptAndMerge(w.links.bFe, w.kitPlans.shareNext(w.links.bFe, H), SHA1, true, { workSeconds: 3900 });
  const merged = w.kitPlans.recordNext(w.links.bFe, H);
  assert.deepEqual(merged.event, {
    kind: "share_merged", planId: id, shareId: fe.share.shareId, repo: "app-fe", taskKey: "EEVEE-2", endDate: trackerDay(1_000_000 + 3 * 60 * 60_000), workSeconds: 3900,
  });
  w.kitPlans.recordResult(w.links.bFe, H, merged.recordId, merged.leaseId, { kind: "done", issues: ["EEVEE-2"] });
  let t = w.view(id).tracker;
  assert.deepEqual([t.shares[fe.share.shareId].merged.state, t.shares[fe.share.shareId].merged.workSeconds], ["done", 3900]);
  assert.equal(t.done, null, "app-be is not merged yet");

  const be = w.kitPlans.shareNext(w.links.cBe, H);
  w.acceptAndMerge(w.links.cBe, be, SHA2);
  t = w.view(id).tracker;
  assert.deepEqual([t.done.state, t.done.member.name], ["pending", "PL"]);
  assert.equal(w.kitPlans.recordNext(w.links.plBe, H).event.kind, "plan_done");
  const plDone = w.kitPlans.recordNext(w.links.plBe, H);
  assert.deepEqual(plDone.event, { kind: "plan_done", planId: id, storyKey: "EEVEE-1" });
  // C's records: taken first (the oldest), then the merge without a work time (an Office that did not send one).
  const cTaken = w.kitPlans.recordNext(w.links.cBe, H);
  assert.equal(cTaken.event.kind, "share_taken");
  w.kitPlans.recordResult(w.links.cBe, H, cTaken.recordId, cTaken.leaseId, { kind: "done", issues: ["EEVEE-3"] });
  const cMerged = w.kitPlans.recordNext(w.links.cBe, H);
  assert.deepEqual([cMerged.event.kind, cMerged.event.workSeconds], ["share_merged", null]);
  const records = w.db.prepare("SELECT kind,COUNT(*) n FROM hub_kit_records WHERE plan_id=? GROUP BY kind ORDER BY kind").all(id).map((r) => [r.kind, r.n]);
  assert.deepEqual(records, [["plan_done", 1], ["plan_started", 1], ["share_merged", 2], ["share_taken", 2]]);
});

test("tracker-records-kit-plans T7, E5: a work time the Hub cannot take is dropped, never a reason to refuse the merge", () => {
  for (const bad of [-1, 1.5, "3900", KIT_PLAN_LIMITS.workSecondsMax + 1, null]) {
    const w = world({ on: ["pl", "b", "c"] });
    const id = w.running();
    const fe = w.kitPlans.shareNext(w.links.bFe, H);
    w.acceptAndMerge(w.links.bFe, fe, SHA1, true, { workSeconds: bad });
    const row = w.db.prepare("SELECT merge,work_seconds FROM hub_kit_shares WHERE id=?").get(fe.share.shareId);
    assert.deepEqual([JSON.parse(row.merge).state, row.work_seconds], ["merged", null], String(bad));
    assert.equal(w.view(id).shares[0].merge.state, "merged");
  }
  // A failed merge keeps nothing; the merge after the PL's retry carries the time.
  const w = world({ on: ["pl", "b", "c"] });
  w.running();
  const fe = w.kitPlans.shareNext(w.links.bFe, H);
  w.acceptAndMerge(w.links.bFe, fe, SHA1, false);
  w.kitPlans.merged(w.links.bFe, H, fe.share.shareId, fe.leaseId, { kind: "failed", reason: "보호 규칙", workSeconds: 60 });
  assert.equal(w.db.prepare("SELECT work_seconds FROM hub_kit_shares WHERE id=?").get(fe.share.shareId).work_seconds, null);
  assert.equal(KIT_PLAN_LIMITS.workSecondsMax, 366 * 24 * 60 * 60);
});

test("H4, E7: a share's executor with 작업 기록 off or no working token is skipped with the reason; an unknown token is not", () => {
  const off = world({ on: ["pl"] });
  const id = off.running();
  const fe = off.view(id).shares[0];
  off.kitPlans.shareNext(off.links.bFe, H);
  const r = off.view(id).tracker.shares[fe.id].taken;
  assert.deepEqual([r.state, r.code, r.member.name], ["skipped", "records_off", "B"]);
  assert.equal(kitRecordOffText("B"), "담당 B는 작업 기록이 꺼져 있거나 토큰이 없어 담당·날짜·시간을 남기지 않았습니다.");
  assert.equal(off.events(id).at(-1).reason, "records_off");

  // On, but the Hub heard the token is missing (T5 reports it): skipped too.
  const missing = world({ on: ["pl", "b"] });
  assert.equal(missing.tracker.tokenState(missing.b.id), "unknown");
  missing.tracker.setTokenState(missing.b.id, "missing", null);
  const m = missing.running();
  missing.kitPlans.shareNext(missing.links.bFe, H);
  assert.equal(missing.view(m).tracker.shares[missing.view(m).shares[0].id].taken.code, "no_token");

  // Unknown: recorded; then the Office finds no token file (NO_TOKEN): that share's record is H4's too.
  const unknown = world({ on: ["pl", "b"] });
  const u = unknown.running();
  unknown.kitPlans.shareNext(unknown.links.bFe, H);
  unknown.recordStart(u);
  const lease = unknown.kitPlans.recordNext(unknown.links.bFe, H);
  assert.equal(lease.event.kind, "share_taken");
  const res = unknown.kitPlans.recordResult(unknown.links.bFe, H, lease.recordId, lease.leaseId, { kind: "failed", code: "NO_TOKEN", reason: "이 Mac의 Office에 트래커 토큰이 없습니다." });
  assert.deepEqual(res, { ok: true, state: "skipped" });
  assert.equal(unknown.view(u).tracker.shares[unknown.view(u).shares[0].id].taken.code, "no_token");

  // A member who turned it off after the record was made: skipped when their Office asks.
  const later = world({ on: ["pl", "b"] });
  const l = later.running();
  later.kitPlans.shareNext(later.links.bFe, H);
  later.recordStart(l);
  later.tracker.setRecords(later.b, false);
  assert.equal(later.kitPlans.recordNext(later.links.bFe, H), null);
  assert.equal(later.view(l).tracker.shares[later.view(l).shares[0].id].taken.code, "records_off");
  assert.equal(kitEun("김철수"), "는");
  assert.equal(kitEun("박준"), "은");
});

test("easy-tracker-setup E12: the records of a member whose token waits for an answer are not skipped: they fail with what to do, and are made once the answer is there", () => {
  const w = world({ on: ["pl", "b"] });
  w.tracker.setTokenState(w.pl.id, "moved", null);
  const id = w.running();
  const lease = w.kitPlans.recordNext(w.links.plBe, H);
  assert.equal(lease.event.kind, "plan_started", "not skipped as one without a token");
  assert.deepEqual(w.kitPlans.recordResult(w.links.plBe, H, lease.recordId, lease.leaseId, { kind: "failed", code: TOKEN_MOVED, reason: TOKEN_MOVED_REASON }), { ok: true, state: "failed" });
  const { started } = w.view(id).tracker;
  assert.deepEqual([started.state, started.reason, started.retrying], ["failed", TOKEN_MOVED_REASON, true]);
  w.tracker.setTokenState(w.pl.id, "ok", "alice");
  w.tick(KIT_RECORD_LIMITS.retryMs[0]);
  w.recordStart(id);
  assert.equal(w.view(id).tracker.started.state, "done");
});

test("H5, E8: a failed record is retried later, the work going on, and no longer after KIT_RECORD_LIMITS.retryForMs", () => {
  const w = world({ on: ["pl", "b"] });
  const id = w.running();
  const fail = (lease) =>
    w.kitPlans.recordResult(w.links.plBe, H, lease.recordId, lease.leaseId, { kind: "failed", code: "TRACKER", reason: "트래커가 응답하지 않습니다.\n" });
  assert.deepEqual(fail(w.kitPlans.recordNext(w.links.plBe, H)), { ok: true, state: "failed" });
  let started = w.view(id).tracker.started;
  assert.deepEqual([started.state, started.reason, started.retrying], ["failed", "트래커가 응답하지 않습니다.", true]);
  assert.equal(kitRecordFailedText(started.reason, true), "기록하지 못했습니다: 트래커가 응답하지 않습니다. Office가 다시 시도합니다.");
  assert.equal(kitRecordFailedText("답을 확인할 수 없습니다(JSON이 아님). Office가 다시 시도합니다.", true), "기록하지 못했습니다: 답을 확인할 수 없습니다(JSON이 아님). Office가 다시 시도합니다.");
  // The kit goes on meanwhile.
  assert.ok(w.kitPlans.shareNext(w.links.bFe, H));
  assert.equal(w.kitPlans.recordNext(w.links.plBe, H), null, "not before its wait");
  w.tick(KIT_RECORD_LIMITS.retryMs[0]);
  fail(w.kitPlans.recordNext(w.links.plBe, H));
  w.tick(KIT_RECORD_LIMITS.retryMs[1] - 1);
  assert.equal(w.kitPlans.recordNext(w.links.plBe, H), null, "the second wait is longer");
  w.tick(1);
  const again = w.kitPlans.recordNext(w.links.plBe, H);
  assert.ok(again);
  assert.deepEqual(w.events(id).map((e) => [e.kind, e.attempts]), [["tracker_failed", 1], ["tracker_failed", 2]]);
  // A lease whose Office went away is given again after KIT_RECORD_LIMITS.leaseMs.
  assert.equal(w.kitPlans.recordNext(w.links.plBe, H2), null);
  w.tick(KIT_RECORD_LIMITS.leaseMs);
  const other = w.kitPlans.recordNext(w.links.plBe, H2);
  assert.notEqual(other.leaseId, again.leaseId);
  assert.throws(() => fail(again), code("NOT_YOURS"));
  w.kitPlans.recordResult(w.links.plBe, H2, other.recordId, other.leaseId, { kind: "failed", code: "TRACKER", reason: "트래커가 응답하지 않습니다." });
  w.tick(KIT_RECORD_LIMITS.retryForMs);
  assert.equal(w.kitPlans.recordNext(w.links.plBe, H), null, "given up");
  started = w.view(id).tracker.started;
  assert.deepEqual([started.state, started.retrying], ["failed", false]);
  assert.equal(kitRecordFailedText(started.reason, false), "기록하지 못했습니다: 트래커가 응답하지 않습니다. 더 시도하지 않습니다.");
  // The plan's start never made: the share's records have no Task to change. Once its start record is given up, the
  // executor's Office skips them as having no Story (D14), instead of leaving them 기록 전 for good.
  const fe = w.view(id).shares[0].id;
  assert.equal(w.view(id).tracker.shares[fe].taken.state, "pending");
  assert.equal(w.kitPlans.recordNext(w.links.bFe, H), null);
  const taken = w.view(id).tracker.shares[fe].taken;
  assert.deepEqual([taken.state, taken.code], ["skipped", "no_story"]);
});

test("the roll back: with the server emptied no record is handed out; a PL who turned it off skips the plan and its shares", () => {
  const w = world({ on: ["pl", "b"] });
  const id = w.running();
  w.tracker.save(w.admin, { server: "", settings: "", tokenName: "", guides: {} });
  assert.equal(w.kitPlans.recordNext(w.links.plBe, H), null);
  w.tracker.save(w.admin, { server: IMAGE, settings: "", tokenName: "JIRA_PERSONAL_TOKEN", guides: {} });
  assert.equal(w.kitPlans.recordNext(w.links.plBe, H).guide, GUIDE, "the guide stays as it was");
  w.tick(KIT_RECORD_LIMITS.leaseMs);
  w.tracker.setRecords(w.pl, false);
  assert.equal(w.kitPlans.recordNext(w.links.plBe, H), null);
  const t = w.view(id).tracker;
  assert.deepEqual([t.started.state, t.started.code], ["skipped", "records_off"]);
  w.kitPlans.shareNext(w.links.bFe, H);
  assert.equal(w.view(id).tracker.shares[w.view(id).shares[0].id].taken.code, "no_story");
});

test("E4: a share that started over on another member is that member's to record, on the same record", () => {
  const w = world({ on: ["pl", "b", "c"] });
  for (const r of [w.be, w.fe]) w.store.removeOwner(w.admin, r, w.admin.id);
  w.store.addOwner(w.admin, w.fe, w.c.id);
  const id = w.running();
  w.kitPlans.shareNext(w.links.bFe, H);
  w.recordStart(id);
  const b = w.kitPlans.recordNext(w.links.bFe, H);
  w.kitPlans.recordResult(w.links.bFe, H, b.recordId, b.leaseId, { kind: "done", issues: ["EEVEE-2"] });
  w.store.removeOwner(w.admin, w.fe, w.b.id);
  w.tick(86_400_000);
  const cFe = w.linkOf(w.c, w.fe);
  w.kitPlans.shareNext(cFe, H2);
  const fe = w.view(id).shares[0].id;
  const taken = w.view(id).tracker.shares[fe].taken;
  assert.deepEqual([taken.state, taken.member.name], ["pending", "C"]);
  const c = w.kitPlans.recordNext(cFe, H2);
  assert.deepEqual([c.event.kind, c.event.taskKey, c.event.startDate, c.recordId], ["share_taken", "EEVEE-2", trackerDay(1_000_000 + 86_400_000), b.recordId]);
  assert.equal(w.db.prepare("SELECT COUNT(*) n FROM hub_kit_records WHERE plan_id=? AND kind='share_taken'").get(id).n, 1, "one per share");
});

test("kitWorkTime writes E5's work time", () => {
  assert.deepEqual([kitWorkTime(3900), kitWorkTime(7200), kitWorkTime(2700), kitWorkTime(0), kitWorkTime(61)], ["1시간 5분", "2시간", "45분", "1분", "2분"]);
});

test("link API: kit-record-next and kit-record-result over a real Hub", async (t) => {
  const kit = { current: () => K1 };
  let kitPlans;
  const hub = await startTestHub(t, { kitPlans: (db, board, clock) => (kitPlans = new KitPlanBoard(db, board, kit, clock)) });
  const { store, board } = hub;
  const admin = store.acceptInvite(store.bootstrapAdmin(), "mac").member;
  const pl = store.acceptInvite(store.createInvite(admin, "PL"), "PL").member;
  const fe = store.addRepo(admin, "app-fe", "git@github.example.com:team/app-fe.git");
  store.addOwner(admin, fe, pl.id);
  const token = store.pair(store.createLinkCode(pl, fe), "https://github.example.com/team/app-fe").token;
  const { projectId } = board.createProject(store.link(token), "쿠폰", [{ repoId: fe, baseBranch: "main" }]);
  board.tracker.save(admin, { server: IMAGE, settings: "", tokenName: "JIRA_PERSONAL_TOKEN", guides: { [projectId]: GUIDE } });
  board.tracker.setRecords(pl, true);
  const id = kitPlans.createPlan(pl, { projectId, title: "쿠폰", intent: "발급", direct: true }).planId;
  const split = kitPlans.splitNext(store.link(token), H);
  kitPlans.splitResult(store.link(token), H, id, split.leaseId, split.revision, { kind: "proposal", shares: [{ repoId: fe, text: "버튼" }] });
  kitPlans.confirmSplit(pl, id, kitPlans.plan({ member: pl }, id).revision, [{ repoId: fe, text: "버튼" }]);
  const post = (route, body) => hub.api("POST", `/api/link/story/${route}`, { token, protocol: "3", body });

  assert.equal((await post("kit-record-next", { holder: 7 })).status, 400);
  const next = await post("kit-record-next", { holder: H });
  assert.equal(next.status, 200);
  const lease = next.json.lease;
  assert.equal(lease.event.kind, "plan_started");
  const shareId = lease.event.shares[0].shareId;
  const res = await post("kit-record-result", {
    holder: H, recordId: lease.recordId, leaseId: lease.leaseId,
    result: { kind: "done", story: "EEVEE-1", tasks: [{ shareId, key: "EEVEE-2" }], issues: ["EEVEE-1", "EEVEE-2"], skipped: [] },
  });
  assert.deepEqual([res.status, res.json], [200, { ok: true, state: "done" }]);
  const again = await post("kit-record-result", { holder: H, recordId: lease.recordId, leaseId: lease.leaseId, result: { kind: "done", issues: [] } });
  assert.deepEqual([again.status, again.json.error], [404, "KIT_GONE"]);
  assert.deepEqual((await post("kit-record-next", { holder: H })).json, { lease: null });

  const bare = await startTestHub(t, {});
  const m = bare.store.acceptInvite(bare.store.bootstrapAdmin(), "mac").member;
  const r = bare.store.addRepo(m, "app-x", "git@github.example.com:team/app-x.git");
  const other = bare.store.pair(bare.store.createLinkCode(m, r), "https://github.example.com/team/app-x").token;
  assert.equal((await bare.api("POST", "/api/link/story/kit-record-next", { token: other, protocol: "3", body: { holder: H } })).status, 404);
});

test("tracker-records-kit-plans T6, E3: the split's estimates go with the shares to the plan's start and the share's taking; the PL's 예상 시간 wins, an empty one is none", () => {
  const w = world({ on: ["pl", "b"] });
  const id = w.kitPlans.createPlan(w.pl, { projectId: w.projectId, title: "쿠폰 발급", intent: "쿠폰을 한 번에 발급하고 싶어요.", direct: false }).planId;
  const lease = w.kitPlans.splitNext(w.links.plBe, H);
  const propose = (shares) => w.kitPlans.splitResult(w.links.plBe, H, id, lease.leaseId, lease.revision, { kind: "proposal", shares });
  // The Office's estimate is whole minutes within the limit, or none.
  for (const bad of [0, 1.5, "240", KIT_PLAN_LIMITS_ESTIMATE + 1])
    assert.throws(() => propose([{ repoId: w.fe, text: "발급 버튼", estimateMinutes: bad }]), code("INVALID"), String(bad));
  propose([{ repoId: w.fe, text: "발급 버튼", estimateMinutes: 240 }, { repoId: w.be, text: "발급 API", estimateMinutes: null }]);
  let v = w.view(id);
  assert.deepEqual(v.proposal, [{ repoId: w.fe, text: "발급 버튼", estimateMinutes: 240 }, { repoId: w.be, text: "발급 API" }], "stored as it came; none stays absent");
  assert.equal(v.asksEstimate, true, "the PL records and the Hub has a server");

  // What the PL typed is refused with the repo's name unless it is a time.
  const confirm = (shares) => w.kitPlans.confirmSplit(w.pl, id, w.view(id).revision, shares);
  for (const typed of ["4", "네 시간", "4h", "0분", "1000시간", "1시간 30분 쯤"])
    assert.throws(() => confirm([{ repoId: w.fe, text: "발급 버튼", estimate: typed }]), (e) => e.code === "INVALID" && e.message === "레포 app-fe의 예상 시간은 4시간, 90분, 1시간 30분처럼 999시간까지 적거나 비워 두세요.", typed);
  assert.equal(w.view(id).state, "proposed", "nothing started");
  confirm([{ repoId: w.fe, text: "발급 버튼", estimate: "1시간 30분" }, { repoId: w.be, text: "발급 API", estimate: "" }]);
  v = w.view(id);
  const stored = () => w.db.prepare("SELECT repo_name,estimate_minutes FROM hub_kit_shares WHERE plan_id=? ORDER BY position").all(id).map((r) => [r.repo_name, r.estimate_minutes]);
  assert.deepEqual(stored(), [["app-fe", 90], ["app-be", null]]);

  // The plan's start carries each share's estimate; the share's taking carries its own (E3, E4).
  const start = w.kitPlans.recordNext(w.links.plBe, H);
  assert.deepEqual(start.event.shares.map((s) => [s.repo, s.estimateMinutes]), [["app-fe", 90], ["app-be", null]]);
  const tasks = v.shares.map((s, i) => ({ shareId: s.id, key: `EEVEE-${i + 2}` }));
  w.kitPlans.recordResult(w.links.plBe, H, start.recordId, start.leaseId, { kind: "done", story: "EEVEE-1", tasks, issues: ["EEVEE-1", "EEVEE-2", "EEVEE-3"], skipped: [] });
  w.kitPlans.shareNext(w.links.bFe, H);
  assert.equal(w.kitPlans.recordNext(w.links.bFe, H).event.estimateMinutes, 90);
});

test("T6: a form that did not ask keeps the AI's estimate, a proposal stored without estimates still confirms, and the form asks only a PL who records on a Hub with a server", () => {
  const w = world({ on: ["pl"] });
  const plan = (shares) => {
    const id = w.kitPlans.createPlan(w.pl, { projectId: w.projectId, title: "쿠폰 발급", intent: "쿠폰을 한 번에 발급하고 싶어요.", direct: false }).planId;
    const lease = w.kitPlans.splitNext(w.links.plBe, H);
    w.kitPlans.splitResult(w.links.plBe, H, id, lease.leaseId, lease.revision, { kind: "proposal", shares });
    return id;
  };
  const stored = (id) => w.db.prepare("SELECT estimate_minutes FROM hub_kit_shares WHERE plan_id=? ORDER BY position").all(id).map((r) => r.estimate_minutes);
  const kept = plan([{ repoId: w.fe, text: "발급 버튼", estimateMinutes: 300 }]);
  w.kitPlans.confirmSplit(w.pl, kept, w.view(kept).revision, [{ repoId: w.fe, text: "발급 버튼" }, { repoId: w.be, text: "발급 API" }]);
  assert.deepEqual(stored(kept), [300, null], "the AI's for the proposed repo, none for the one the PL added");

  // A proposal from before T6 (an older Office, or stored before): no estimate, no error.
  const old = plan([{ repoId: w.fe, text: "발급 버튼" }]);
  w.db.prepare("UPDATE hub_kit_plans SET proposal=? WHERE id=?").run(JSON.stringify([{ repoId: w.fe, text: "발급 버튼" }]), old);
  w.kitPlans.confirmSplit(w.pl, old, w.view(old).revision, [{ repoId: w.fe, text: "발급 버튼" }]);
  assert.deepEqual(stored(old), [null]);

  // Unchanged: the PL with 작업 기록 off, or a Hub without a tracker server, is not asked.
  const off = plan([{ repoId: w.fe, text: "발급 버튼", estimateMinutes: 60 }]);
  assert.equal(w.view(off).asksEstimate, true);
  w.tracker.setRecords(w.pl, false);
  assert.equal(w.view(off).asksEstimate, false);
  const bare = world({ server: false, on: ["pl"] });
  const id = bare.kitPlans.createPlan(bare.pl, { projectId: bare.projectId, title: "쿠폰 발급", intent: "쿠폰", direct: false }).planId;
  assert.equal(bare.view(id).asksEstimate, false);
});

test("easy-tracker-setup T1, E6, D1: with Jira and a key alone a record is leased in the same shape, with the server and the guide made from them", () => {
  const w = world({ on: ["pl"] });
  const id = w.running();
  w.tracker.save(w.admin, { preset: "jira", baseUrl: "https://jira.example.com" });
  w.tracker.saveProjectKey(w.pl, w.projectId, { key: "ABC", rules: "" });
  const lease = w.kitPlans.recordNext(w.links.plBe, H);
  assert.deepEqual(Object.keys(lease).sort(), ["event", "guide", "leaseId", "projectId", "recordId", "server"]);
  assert.deepEqual([lease.event.kind, lease.event.planId], ["plan_started", id]);
  assert.deepEqual(Object.keys(lease.server).sort(), ["kind", "ref", "settings", "tokenName"]);
  assert.deepEqual([lease.server.kind, lease.server.tokenName, lease.server.settings[0]], ["image", "JIRA_PERSONAL_TOKEN", { name: "JIRA_URL", value: "https://jira.example.com" }]);
  assert.match(lease.guide, /Jira 프로젝트 ABC에 기록/);
});

/** A plan on Jira with `key` (and an existing issue), its shares, and what the Offices are leased and answer. */
function jira({ key = "ABC", existing } = {}) {
  const w = world({ on: ["pl", "b"] });
  w.tracker.save(w.admin, { preset: "jira", baseUrl: "https://jira.example.com" });
  const setKey = (k, rules = "") => w.tracker.saveProjectKey(w.pl, w.projectId, { key: k, rules });
  setKey(key);
  const id = w.running();
  if (existing) w.db.prepare("UPDATE hub_kit_plans SET tracker_issue=? WHERE id=?").run(existing, id);
  const shares = w.view(id).shares;
  const next = (link = w.links.plBe) => {
    const lease = w.kitPlans.recordNext(link, H);
    const answer = (r) => w.kitPlans.recordResult(link, H, lease.recordId, lease.leaseId, { kind: "done", skipped: [], ...r });
    return { lease, answer, filter: lease.server.settings.find((s) => s.name === "JIRA_PROJECTS_FILTER")?.value };
  };
  const start = (story, ...tasks) => ({ story, tasks: tasks.map((k, i) => ({ shareId: shares[i].id, key: k })), issues: [story, ...tasks] });
  return { ...w, id, shares, setKey, next, start };
}

test("easy-tracker-setup T2, E9: an answer that names an issue outside the key's project is a failed record with its reason, and is tried again", () => {
  const w = jira();
  const { answer, filter } = w.next();
  assert.equal(filter, "ABC", "the tracker's server is kept to the project too");
  assert.deepEqual(answer(w.start("ABC-1", "ABC-2", "XYZ-3")), { ok: true, state: "failed" });
  const t = w.view(w.id).tracker;
  assert.deepEqual([t.story, t.started.state, t.started.code, t.started.retrying], [null, "failed", "OUTSIDE_PROJECT", true]);
  assert.equal(
    kitRecordFailedText(t.started.reason, true),
    "기록하지 못했습니다: 프로젝트 ABC 밖의 이슈(XYZ-3)에 남겨 기록한 것으로 치지 않습니다. 그 이슈는 트래커에서 확인해주세요. Office가 다시 시도합니다.",
  );
  assert.deepEqual(w.events(w.id).at(-1), { kind: "tracker_failed", record: "plan_started", code: "OUTSIDE_PROJECT", reason: t.started.reason, attempts: 1 });
  // Any issue named counts, a longer key that only starts like the project's too, and one that is no Jira key.
  for (const issues of [["ABC-1", "XYZ-9"], ["ABC-1", "ABCD-9"], ["ABC-1", "9"]]) {
    w.tick(60 * 60_000);
    assert.equal(w.next().answer({ ...w.start("ABC-1", "ABC-2", "ABC-3"), issues }).state, "failed", issues.join());
  }
  w.tick(60 * 60_000);
  assert.equal(w.next().answer(w.start("ABC-1", "ABC-2", "ABC-3")).state, "done", "the next try is in the project");
  assert.equal(w.view(w.id).tracker.story, "ABC-1");
});

test("easy-tracker-setup T2, E9: the plan's existing issue in another project is the one exception, and only where a record works on it", () => {
  const w = jira({ existing: "xyz-7" });
  const first = w.next();
  assert.equal(first.filter, "ABC,XYZ");
  assert.equal(first.answer(w.start("XYZ-7", "ABC-1", "XYZ-8")).state, "failed", "a Task beside the existing issue is not");
  w.tick(60 * 60_000);
  assert.equal(w.next().answer(w.start("XYZ-7", "ABC-1", "ABC-2")).state, "done");
  w.kitPlans.shareNext(w.links.bFe, H);
  const taken = w.next(w.links.bFe);
  assert.deepEqual([taken.lease.event.taskKey, taken.filter], ["ABC-1", "ABC"], "a member's own record never reaches it");
  assert.equal(taken.answer({ issues: ["ABC-1", "XYZ-7"] }).state, "failed");
});

test("easy-tracker-setup T2: a plan's records stay in the project its Tasks were made in when the key changes; a start tried again takes the new key", () => {
  const w = jira({ key: "NOPE" });
  w.next().answer({ kind: "failed", code: "TRACKER", reason: "NOPE 프로젝트가 없습니다." });
  w.setKey("ABC");
  w.tick(60 * 60_000);
  const start = w.next();
  assert.deepEqual([start.filter, /Jira 프로젝트 ABC에 기록/.test(start.lease.guide)], ["ABC", true]);
  start.answer(w.start("ABC-1", "ABC-2", "ABC-3"));
  w.setKey("NEW", "완료 상태는 Closed");
  w.kitPlans.shareNext(w.links.bFe, H);
  const taken = w.next(w.links.bFe);
  assert.deepEqual([taken.filter, /Jira 프로젝트 ABC에 기록/.test(taken.lease.guide), /> 완료 상태는 Closed/.test(taken.lease.guide)], ["ABC", true, true]);
  assert.equal(taken.answer({ issues: ["ABC-2"] }).state, "done");
  // Emptied, the project is not recorded, wherever its Tasks are.
  w.setKey("");
  w.db.prepare("UPDATE hub_kit_records SET state='pending' WHERE kind='share_taken'").run();
  const none = w.next(w.links.bFe);
  assert.deepEqual([none.lease.guide, none.filter], [null, undefined]);
});

test("easy-tracker-setup E9, D10: a key saved while a record is being made does not refuse what was made under the one before; the lease stays in its project until it ends", () => {
  const w = jira();
  const first = w.next();
  w.setKey("XYZ", "완료 상태는 Closed");
  const again = w.next();
  assert.deepEqual([again.lease.leaseId, again.filter], [first.lease.leaseId, "ABC"], "asked for again, the same lease has the same limit");
  assert.match(again.lease.guide, /Jira 프로젝트 ABC에 기록/);
  assert.equal(first.answer(w.start("ABC-1", "ABC-10", "ABC-11")).state, "done");
  assert.equal(w.view(w.id).tracker.story, "ABC-1");

  // It is held to that limit, not freed by the new key; the next try is in the new key's project.
  const x = jira();
  const lease = x.next();
  x.setKey("XYZ");
  assert.equal(lease.answer(x.start("XYZ-1", "XYZ-2", "XYZ-3")).state, "failed");
  assert.match(x.view(x.id).tracker.started.reason, /^프로젝트 ABC 밖의 이슈\(XYZ-1, XYZ-2, XYZ-3\)/);
  x.tick(60 * 60_000);
  const retry = x.next();
  assert.equal(retry.filter, "XYZ");
  assert.equal(retry.answer(x.start("XYZ-1", "XYZ-2", "XYZ-3")).state, "done");

  // A lease nobody answered ends with its time: the next one has the new key.
  const y = jira();
  y.next();
  y.setKey("XYZ");
  y.tick(KIT_RECORD_LIMITS.leaseMs);
  assert.equal(y.next().filter, "XYZ");
});

test("easy-tracker-setup E9: with the key emptied, or 직접 입력 picked, while a record is being made, its answer is still held to the project it was given; asked for again, an emptied key gives no guide", () => {
  const direct = (w) => w.tracker.save(w.admin, { server: IMAGE, settings: "", tokenName: "JIRA_PERSONAL_TOKEN", guides: {} });
  for (const change of [(w) => w.setKey(""), direct]) {
    const inside = jira();
    const a = inside.next();
    change(inside);
    assert.equal(a.answer(inside.start("ABC-1", "ABC-2", "ABC-3")).state, "done");
    const outside = jira();
    const b = outside.next();
    change(outside);
    assert.equal(b.answer(outside.start("ABC-1", "ABC-2", "XYZ-3")).state, "failed");
  }
  const w = jira();
  w.next();
  w.setKey("");
  const again = w.next();
  assert.deepEqual([again.lease.guide, again.filter], [null, "ABC"]);
});

test("easy-tracker-setup E9: a lease given without a limit (직접 입력) is not refused once Jira is picked; asked for again it runs on Jira, held to the key", () => {
  const picked = () => {
    const w = world({ on: ["pl"] });
    const id = w.running();
    const next = () => w.kitPlans.recordNext(w.links.plBe, H);
    const lease = next();
    w.tracker.save(w.admin, { preset: "jira", baseUrl: "https://jira.example.com" });
    w.tracker.saveProjectKey(w.pl, w.projectId, { key: "ABC", rules: "" });
    const tasks = w.view(id).shares.map((s, i) => ({ shareId: s.id, key: `EEVEE-${i + 2}` }));
    const answer = () => w.kitPlans.recordResult(w.links.plBe, H, lease.recordId, lease.leaseId, { kind: "done", story: "EEVEE-1", tasks, issues: ["EEVEE-1"], skipped: [] }).state;
    return { next, answer };
  };
  assert.equal(picked().answer(), "done");
  const w = picked();
  assert.deepEqual(w.next().server.settings.at(-1), { name: "JIRA_PROJECTS_FILTER", value: "ABC" });
  assert.equal(w.answer(), "failed");
});

test("easy-tracker-setup E9: a Hub from before the leased limit opens with its records, and a lease open since then is held to today's key as before", () => {
  const w = jira();
  const { lease } = w.next();
  w.db.exec("ALTER TABLE hub_kit_records DROP COLUMN leased_limit");
  const kitPlans = new KitPlanBoard(w.db, w.board, { current: () => K1 }, () => w.tick(0));
  w.setKey("XYZ");
  const report = (r) => kitPlans.recordResult(w.links.plBe, H, lease.recordId, lease.leaseId, { kind: "done", skipped: [], ...r });
  assert.equal(report(w.start("ABC-1", "ABC-2", "ABC-3")).state, "failed");
  w.tick(60 * 60_000);
  assert.equal(kitPlans.recordNext(w.links.plBe, H).server.settings.at(-1).value, "XYZ");
});

test("easy-tracker-setup E9: a start record that names the plan's existing issue as a share's Task is refused, whatever its case, as one that names the Story", () => {
  const w = jira({ existing: "ABC-7" });
  const { answer } = w.next();
  for (const task of ["ABC-7", "abc-7"]) assert.throws(() => answer(w.start("ABC-1", "ABC-2", task)), code("INVALID"), task);
  assert.throws(() => answer(w.start("ABC-1", "ABC-2", "ABC-1")), code("INVALID"));
  assert.equal(w.view(w.id).tracker.started.state, "pending", "a refused answer changes nothing");
  assert.equal(answer(w.start("ABC-7", "ABC-2", "ABC-3")).state, "done", "as the Story it is the plan's own");
});

test("easy-tracker-setup T2, E7: with 직접 입력 the guide is the admin's: no project setting is added and any key is taken", () => {
  const w = world({ on: ["pl"] });
  const id = w.running();
  const lease = w.kitPlans.recordNext(w.links.plBe, H);
  assert.deepEqual(lease.server.settings, []);
  const tasks = w.view(id).shares.map((s, i) => ({ shareId: s.id, key: ["XYZ-2", "ENG-3"][i] }));
  assert.equal(w.kitPlans.recordResult(w.links.plBe, H, lease.recordId, lease.leaseId, { kind: "done", story: "EEVEE-1", tasks, issues: ["EEVEE-1"], skipped: [] }).state, "done");
});
