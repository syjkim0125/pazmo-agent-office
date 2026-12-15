import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { KitPlanBoard } from "../src/hub/kit-plan-store.ts";
import { KIT_PLAN_LIMITS, KIT_REPORT_DOC_PATH } from "../src/hub/kit-plan-protocol.ts";
import { bundleKitBase, commitsTouching, fetchKitBaseInto, fetchKitBundle, isAncestor, markedFiles, mergeConflicts, pushKitBranch } from "../src/team/branch.ts";
import { conflictReport, createKitLane, createKitPublish, kitBefore, kitBranchName, kitConflictRequest, kitNudge, kitReport, kitRepoUrl } from "../src/team/kit-lane.ts";
import { gitOrigins } from "./git-fixture.mjs";
import { setup } from "./hub-story-fixture.mjs";

// hub-story-runs-on-kit T7: the executor Office's kit lane over a real kit plan board (the Hub's records), with a
// scripted session runner and a fake push and merge; the push itself runs on real git below.

const K1 = { version: "0.5.3", commit: "a".repeat(40) };
const H = "c".repeat(32);
const SHA1 = "1".repeat(40);
const PLAN_DOC = { path: "docs/stories/coupon.md", text: "# 쿠폰\n\nSize: medium\nStatus: Draft\n" };
const REVIEW_DOC = { path: "docs/stories/coupon.review.md", text: "# 최종 리뷰\n\nStatus: Draft\n" };

const deferred = () => {
  let resolve;
  const promise = new Promise((r) => (resolve = r));
  return { promise, resolve };
};
async function until(ready, what) {
  for (let i = 0; i < 2000; i++) {
    if (await ready()) return;
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  assert.fail(`timed out waiting: ${what}`);
}
/** A turn's outcome as the runner gives it (KitTurnResult). */
const ended = (stage, message, extra = {}) => ({
  ended: true, message, request: null, stage, plan: null, review: null, branch: null, commit: null, code: null, reason: null, ...extra,
});

/**
 * A running kit plan on a real board (fe first, then be; B runs fe, C runs be), and a lane for B's Office over the
 * link for app-fe. The session runner answers each turn from `turns` (a result, or a function of (share, message,
 * signal) returning one); `publish` records its calls.
 */
/** The Hub's answer to a link it no longer takes (the member left the repo's owners or the team: S6c). */
const dead = () => Object.assign(new Error("연결이 해제됐습니다. 허브에서 새 연결 명령을 받아주세요."), { status: 401, code: "UNAUTHORIZED" });

function world({ turns = [], canStart = () => true, mergeFails = null, conflicts = null } = {}) {
  const ctx = setup();
  const kitPlans = new KitPlanBoard(ctx.db, ctx.board, { current: () => K1 }, () => ctx.tick(0));
  const plBe = ctx.linkOf(ctx.pl, ctx.be);
  const { projectId } = ctx.board.createProject(plBe, "쿠폰 개편", [{ repoId: ctx.be, baseBranch: "main" }, { repoId: ctx.fe, baseBranch: "develop" }]);
  const planId = kitPlans.createPlan(ctx.pl, { projectId, title: "쿠폰 발급", intent: "쿠폰을 한 번에 발급하고 싶어요.", direct: false }).planId;
  const split = kitPlans.splitNext(plBe, H);
  kitPlans.splitResult(plBe, H, planId, split.leaseId, split.revision, { kind: "proposal", shares: [{ repoId: ctx.fe, text: "발급 버튼" }, { repoId: ctx.be, text: "발급 API" }] });
  kitPlans.confirmSplit(ctx.pl, planId, kitPlans.plan({ member: ctx.pl }, planId).revision, [{ repoId: ctx.fe, text: "발급 버튼" }, { repoId: ctx.be, text: "발급 API" }]);
  const bFe = ctx.linkOf(ctx.b, ctx.fe);
  const hubCalls = [];
  /** The plan link of B's Office for app-fe, straight onto the board (errors are the Hub's: status, code, state). */
  const link = {
    async kitShareNext(held) {
      hubCalls.push("next");
      return kitPlans.shareNext(bFe, H, held);
    },
    async kitShareHeartbeat(shareId, leaseId, running) {
      hubCalls.push("heartbeat");
      if (w.linkDead) throw dead();
      // A heartbeat held on its way (sent with `running` as it was then), for one call.
      if (w.holdHeartbeat) {
        const held = w.holdHeartbeat;
        w.holdHeartbeat = null;
        await held;
      }
      return kitPlans.shareHeartbeat(bFe, H, shareId, leaseId, running);
    },
    async kitShareReport(shareId, leaseId, turn, r) {
      hubCalls.push(`report:${r.stage}`);
      if (w.linkDead) throw dead();
      if (w.refuseReports > 0) {
        w.refuseReports--;
        throw Object.assign(new Error("HUB_TIMEOUT"), { code: "HUB_TIMEOUT" });
      }
      kitPlans.report(bFe, H, shareId, leaseId, turn, r);
    },
    async kitShareProgress(shareId, leaseId, turn, stage) {
      hubCalls.push(`progress:${stage}`);
      kitPlans.progress(bFe, H, shareId, leaseId, turn, stage);
    },
    async kitShareMerged(shareId, leaseId, r) {
      hubCalls.push(`merged:${r.kind}`);
      w.mergeResults.push(r);
      if (w.oldHub && r.kind === "conflict") throw Object.assign(new Error("결과 종류는 merged 또는 failed여야 합니다."), { status: 400, code: "INVALID" });
      if (w.refuseConflict && r.kind === "conflict") throw w.refuseConflict;
      return kitPlans.merged(bFe, H, shareId, leaseId, r);
    },
  };
  const w = {
    ...ctx,
    kitPlans,
    planId,
    /** Another running plan with app-fe alone (B runs it), made `later` ms after the plans before it. */
    another(title, later = 1000) {
      ctx.tick(later);
      const id = kitPlans.createPlan(ctx.pl, { projectId, title, intent: `${title}을 하고 싶어요.`, direct: false }).planId;
      const lease = kitPlans.splitNext(plBe, H);
      kitPlans.splitResult(plBe, H, id, lease.leaseId, lease.revision, { kind: "proposal", shares: [{ repoId: ctx.fe, text: title }] });
      kitPlans.confirmSplit(ctx.pl, id, kitPlans.plan({ member: ctx.pl }, id).revision, [{ repoId: ctx.fe, text: title }]);
      return id;
    },
    shareOf: (id) => kitPlans.plan({ member: ctx.pl }, id).shares[0],
    runningOf: (shareId) => ctx.db.prepare("SELECT running FROM hub_kit_shares WHERE id=?").get(shareId).running,
    hubCalls,
    mergeResults: [],
    refuseReports: 0,
    logs: [],
    prepared: [],
    ran: [],
    dropped: [],
    workAsked: [],
    pushes: [],
    merges: [],
    checks: [],
    turns: [...turns],
    view: () => kitPlans.plan({ member: ctx.pl }, planId),
    fe: () => w.view().shares[0],
  };
  const sessions = {
    async prepare(share) {
      w.prepared.push(share.shareId);
      const error = typeof w.prepareError === "function" ? w.prepareError(share) : w.prepareError;
      if (error) throw error;
      return {};
    },
    async runTurn(share, message, signal, onProgress) {
      w.ran.push({ turn: share.turn, cause: share.cause, message, progress: typeof onProgress === "function" });
      const next = w.turns.shift();
      assert.ok(next, `a scripted turn for turn ${share.turn}`);
      return typeof next === "function" ? next(share, message, signal, onProgress) : next;
    },
    async drop(shareId) {
      w.dropped.push(shareId);
    },
    // tracker-records-kit-plans T7: the share's kit turn time as the session keeps it (`work`: a number, null, or an Error).
    workSeconds(shareId) {
      w.workAsked.push(shareId);
      if (w.work instanceof Error) throw w.work;
      return w.work ?? null;
    },
  };
  const publish = {
    async push(share, lane, commit) {
      w.pushes.push({ shareId: share.shareId, remote: lane.remote, commit });
      return { branch: "story/coupon-xxxxxxxx", commit };
    },
    async merge(share, lane, pushed) {
      w.merges.push({ base: share.repo.baseBranch, ...pushed });
      // One refusal for every merge, or one per merge in order (null: that one merges).
      const refusal = Array.isArray(mergeFails) ? mergeFails.shift() : mergeFails;
      if (refusal) throw refusal;
      return { prUrl: "https://github.example.com/team/app-fe/pull/7", mergeCommit: "2".repeat(40) };
    },
    // share-pool-distribution S3b: what the trial merge says, one answer per check in order (absent: clean).
    ...(conflicts
      ? {
          async conflict(share, lane, pushed) {
            w.checks.push({ commit: pushed.commit, after: share.conflict?.round ?? 0 });
            const next = conflicts.shift();
            if (next instanceof Error) throw next;
            return next ?? null;
          },
        }
      : {}),
  };
  w.lane = createKitLane({
    lanes: () => [{ project: "/repos/app-fe", repoId: ctx.fe, remote: "github.example.com/team/app-fe", link }],
    sessions,
    publish,
    canStart,
    log: (line) => w.logs.push(line),
  });
  return w;
}

test("E3/E4: a tick leases the share and starts its turn in the background; the next turn runs when the PL answers", async () => {
  const first = deferred();
  const w = world({
    turns: [
      () => first.promise,
      ended("plan", "계획을 썼습니다. 승인해 주세요.", { plan: PLAN_DOC }),
    ],
  });
  // The tick returns while the kit turn is still running (it may take two hours, D28).
  assert.deepEqual(await w.lane.tick(), { ran: true });
  await until(() => w.ran.length === 1, "the first turn");
  assert.equal(w.lane.active(), true);
  assert.deepEqual(w.ran[0], { turn: 1, cause: "start", message: kitNudge({ turn: 1, messages: [] }), progress: true }, "the runner sends its first request instead");
  assert.deepEqual(await w.lane.tick(), { ran: false }, "one job at a time; the tick does not wait for it");
  // The lease stays alive while the turn runs.
  await w.lane.beat();
  assert.equal(w.fe().leased, true);
  first.resolve(ended("talking", "크기: 중간. Q1. 쿠폰은 몇 번 쓰나요?", { request: "/pazmo-story-to-dev:story 발급 버튼\n..." }));
  await until(() => !w.lane.active(), "the first turn's report");
  let s = w.fe();
  assert.equal(s.stage, "talking");
  assert.equal(s.waitingOn, "pl");
  assert.deepEqual(s.messages.map((m) => [m.author, m.kind, m.text]), [
    ["office", "request", "/pazmo-story-to-dev:story 발급 버튼\n..."],
    ["kit", "kit", "크기: 중간. Q1. 쿠폰은 몇 번 쓰나요?"],
  ]);

  // While the PL has the turn, a tick beats it and asks for one more share (share-pool-distribution D10: none here,
  // and the held one is not fetched again); the PL's answer passes it back and the next tick runs it.
  w.hubCalls.length = 0;
  assert.deepEqual(await w.lane.tick(), { ran: false });
  assert.deepEqual(w.hubCalls, ["heartbeat", "next"], "no share record fetched while the PL has the turn");
  w.kitPlans.send(w.pl, s.id, 1, "한 번만 씁니다.");
  assert.deepEqual(await w.lane.tick(), { ran: true });
  await until(() => !w.lane.active() && w.fe().stage === "plan", "the plan");
  assert.deepEqual(w.ran[1], { turn: 2, cause: "pl", message: "한 번만 씁니다.", progress: true });
  s = w.fe();
  assert.deepEqual(s.plan.text, PLAN_DOC.text);
  assert.deepEqual(s.actions.approve, true);
  assert.equal(w.prepared.length, 2, "the session is made ready (or found) before each turn");
});

test("E4: 계획 승인 is 만들고 확인 at once; small work's turn says so while it builds, before its report", async () => {
  const building = deferred();
  const w = world({
    turns: [
      ended("plan", "계획을 썼습니다. 승인해 주세요.", { plan: PLAN_DOC }),
      // The approved plan's turn: the share is already building, so the runner is given nothing to tell.
      ended("review", "최종 리뷰입니다.", { plan: PLAN_DOC, review: REVIEW_DOC }),
    ],
  });
  await w.lane.tick();
  await until(() => w.fe().stage === "plan" && !w.lane.active(), "the plan");
  w.kitPlans.approvePlan(w.pl, w.fe().id, 1, w.fe().plan.hash);
  assert.deepEqual([w.fe().stage, w.fe().waitingOn], ["building", "office"], "만들고 확인 from 계획 승인, before the Office runs anything");
  await w.lane.tick();
  await until(() => w.fe().stage === "review" && !w.lane.active(), "the review");
  assert.equal(w.ran[1].progress, false, "a building share's turn has nothing to tell");
  assert.ok(!w.hubCalls.some((c) => c.startsWith("progress")));

  // Small work in a share of its own: the runner tells building mid-turn; the box shows it while the turn still runs.
  const v = world({
    turns: [
      async (share, message, signal, onProgress) => {
        onProgress("building");
        return building.promise;
      },
    ],
  });
  await v.lane.tick();
  await until(() => v.fe().stage === "building", "building while the turn runs");
  assert.deepEqual([v.fe().waitingOn, v.lane.active()], ["office", true]);
  building.resolve(ended("review", "작은 작업을 마쳤습니다.", { review: { path: KIT_REPORT_DOC_PATH, text: "작은 작업을 마쳤습니다." }, commit: SHA1 }));
  await until(() => !v.lane.active(), "the turn's report");
  assert.deepEqual([v.fe().stage, v.fe().waitingOn], ["review", "pl"]);
  assert.deepEqual(v.hubCalls.filter((c) => /^(progress|report)/.test(c)), ["progress:building", "report:review"], "the progress first, then the report");
  assert.ok(v.logs.some((l) => l.includes("turn 1 is building")));
});

test("E4: a Hub that does not take the progress still gets the turn's report", async () => {
  const w = world({
    turns: [
      async (share, message, signal, onProgress) => {
        onProgress("building");
        return ended("talking", "질문이 있습니다.");
      },
    ],
  });
  w.kitPlans.progress = () => {
    throw Object.assign(new Error("NOT_FOUND"), { status: 404, code: "NOT_FOUND" });
  };
  await w.lane.tick();
  await until(() => !w.lane.active() && w.fe().stage === "talking", "the report");
  assert.ok(w.logs.some((l) => l.includes("turn 1's building could not be told to the Hub")));
});

test("E5: after the PL's 수락 the turn reports accepted with the kit branch head, pushes it first, then opens and merges the PR (D7)", async () => {
  const accepted = { ...REVIEW_DOC, text: REVIEW_DOC.text.replace("Draft", "Accepted") };
  const w = world({
    turns: [
      ended("review", "최종 리뷰입니다.", { plan: PLAN_DOC, review: REVIEW_DOC }),
      ended("accepted", "수락을 기록했습니다.", { review: accepted, commit: SHA1, branch: "story/coupon" }),
    ],
  });
  await w.lane.tick();
  await until(() => w.fe().stage === "review" && !w.lane.active(), "the review");
  w.kitPlans.review(w.pl, w.fe().id, 1, "accept", null);
  await w.lane.tick();
  await until(() => w.fe().merge !== null && !w.lane.active(), "the merge");
  assert.equal(w.ran[1].message, "수락");
  const s = w.fe();
  assert.equal(s.stage, "accepted");
  assert.equal(s.commit, SHA1);
  assert.equal(s.review.text, accepted.text);
  assert.deepEqual(s.merge, { state: "merged", prUrl: "https://github.example.com/team/app-fe/pull/7", mergeCommit: "2".repeat(40), at: s.merge.at });
  assert.deepEqual(w.pushes, [{ shareId: s.id, remote: "github.example.com/team/app-fe", commit: SHA1 }], "pushed once, before the Hub heard");
  assert.ok(w.hubCalls.indexOf("report:accepted") > -1 && w.hubCalls.indexOf("merged:merged") > w.hubCalls.indexOf("report:accepted"));
  assert.deepEqual(w.merges, [{ base: "develop", branch: "story/coupon-xxxxxxxx", commit: SHA1 }], "into the repo's base branch");
  assert.deepEqual(w.dropped, [s.id], "a merged share's folder goes");
  // The next share started on the accepted one (E5).
  assert.equal(w.view().shares[1].stage, "starting");
});

test("F6: small work's final review is the kit's report; 수락 on it is accepted with the head commit", async () => {
  const small = { ...PLAN_DOC, text: "# 쿠폰\n\nSize: small\nStatus: Approved (small, not asked)\n" };
  const report = "작은 작업(바로 진행): 버튼 없음 → 버튼 있음\n커밋 abc1234";
  const w = world({
    turns: [
      ended("review", report, { plan: small, review: { path: KIT_REPORT_DOC_PATH, text: report }, commit: SHA1 }),
      ended("review", "알겠습니다. 사람이 머지합니다.", { plan: small, review: { path: KIT_REPORT_DOC_PATH, text: "알겠습니다. 사람이 머지합니다." }, commit: SHA1 }),
    ],
  });
  await w.lane.tick();
  await until(() => w.fe().stage === "review" && !w.lane.active(), "the review");
  assert.deepEqual(w.fe().review, { path: KIT_REPORT_DOC_PATH, text: report, hash: w.fe().review.hash });
  assert.equal(w.fe().actions.review, true, "the PL gets 수락 / 고쳐서 수락 / 방향이 다름");
  w.kitPlans.review(w.pl, w.fe().id, 1, "accept", null);
  await w.lane.tick();
  await until(() => w.fe().merge !== null && !w.lane.active(), "the merge");
  assert.equal(w.fe().stage, "accepted");
  assert.equal(w.fe().review.text, report, "the review the PL accepted is kept");
});

test("share-pool-distribution E5, S1a: the Office holds a second plan's share behind the turn that runs, runs one at a time, the oldest plan first", async () => {
  const second = deferred();
  const third = deferred();
  const order = [];
  const w = world({
    turns: [
      // The first plan's first turn stops: a failed share waits for the PL's 다시 하기 and holds nothing up.
      (share) => (order.push(share.planId), { ...ended("failed", ""), ended: false, code: "TIMEOUT", reason: "kit가 멈췄습니다." }),
      (share) => (order.push(share.planId), second.promise),
      (share) => (order.push(share.planId), third.promise),
    ],
  });
  const p2 = w.another("쿠폰 회수");
  assert.deepEqual([w.shareOf(w.planId).executor.id, w.shareOf(p2).executor.id], [w.b.id, w.b.id], "B runs app-fe for both plans");
  assert.deepEqual(await w.lane.tick(), { ran: true });
  await until(() => !w.lane.active() && w.shareOf(w.planId).stage === "failed", "the first plan's failed turn");
  // The second plan's share runs next; the first one's failure does not hold it up.
  assert.deepEqual(await w.lane.tick(), { ran: true });
  await until(() => order.length === 2, "the second plan's turn");
  const s2 = w.shareOf(p2).id;
  assert.equal(w.runningOf(s2), 1, "the Hub hears at once which share runs (D11)");
  // 다시 하기 on the first plan: the Office takes its share again while the second plan's turn runs, and runs nothing more.
  w.kitPlans.retryShare(w.pl, w.shareOf(w.planId).id, w.shareOf(w.planId).turn);
  assert.deepEqual(await w.lane.tick(), { ran: false });
  const s1 = w.shareOf(w.planId);
  assert.deepEqual([s1.leased, s1.behind], [true, { planId: p2, title: "쿠폰 회수" }], "E5: taken, behind the other plan's turn");
  assert.equal(w.shareOf(p2).behind, null);
  assert.equal(order.length, 2, "one kit turn at a time across the Office");
  // Every held lease is kept, each saying whether its turn runs.
  w.hubCalls.length = 0;
  await w.lane.beat();
  assert.deepEqual(w.hubCalls, ["heartbeat", "heartbeat"]);
  assert.deepEqual([w.runningOf(s1.id), w.runningOf(s2)], [0, 1]);
  // The second plan's turn passes to the PL, who answers at once: both shares have Office work, the older plan's goes first.
  second.resolve(ended("talking", "Q1?"));
  await until(() => !w.lane.active() && w.shareOf(p2).stage === "talking", "the second plan's question");
  w.kitPlans.send(w.pl, s2, w.shareOf(p2).turn, "한 번만 씁니다.");
  assert.deepEqual(await w.lane.tick(), { ran: true });
  await until(() => order.length === 3, "the next turn");
  assert.deepEqual(order, [w.planId, p2, w.planId], "the older plan's share, though the Office took it again last");
  assert.deepEqual([w.shareOf(p2).leased, w.shareOf(p2).behind], [true, { planId: w.planId, title: "쿠폰 발급" }]);
  third.resolve(ended("talking", "이어서 합니다."));
  await until(() => !w.lane.active() && w.shareOf(w.planId).stage === "talking", "the first plan's turn");
});

test("share-pool-distribution S1a: a share whose job gets nowhere goes after the Office's other shares, so it never holds them up", async () => {
  const w = world({ turns: [ended("talking", "회수 질문입니다."), ended("talking", "발급 질문입니다.")] });
  const p2 = w.another("쿠폰 회수");
  // The older plan's session cannot be made ready yet (the Hub not answering): not a failure, tried again later.
  w.prepareError = (share) => (share.planId === w.planId ? Object.assign(new Error("HUB_TIMEOUT"), { code: "HUB_TIMEOUT" }) : null);
  await w.lane.tick();
  await until(() => !w.lane.active(), "the first attempt");
  assert.equal(w.ran.length, 0);
  await w.lane.tick();
  await until(() => !w.lane.active() && w.ran.length === 1, "the other plan's turn");
  assert.equal(w.shareOf(p2).stage, "talking", "the newer plan's share ran while the older one could not start");
  assert.equal(w.shareOf(w.planId).stage, "starting");
  w.prepareError = null;
  await w.lane.tick();
  await until(() => !w.lane.active() && w.shareOf(w.planId).stage === "talking", "the older plan's turn, once it can start");
});

test("share-pool-distribution E5: a report the Hub did not hear goes again at the next tick, also while another plan's turn runs", async () => {
  const second = deferred();
  const w = world({ turns: [ended("talking", "발급 질문입니다."), () => second.promise] });
  const p2 = w.another("쿠폰 회수");
  // The older plan's turn ends, but the Hub hears its outcome neither then nor at the next tick.
  w.refuseReports = 2;
  await w.lane.tick();
  await until(() => !w.lane.active(), "the first plan's turn");
  assert.equal(w.shareOf(w.planId).stage, "starting");
  // The next tick sends it again first (refused once more), then starts the other plan's turn, not a second turn of it.
  assert.deepEqual(await w.lane.tick(), { ran: true });
  await until(() => w.ran.length === 2, "the other plan's turn");
  assert.equal(w.ran[1].turn, w.shareOf(p2).turn);
  assert.equal(w.shareOf(w.planId).stage, "starting");
  // While that turn runs, the next tick sends the report again: the Hub hears it, and the box moves on to the PL.
  assert.deepEqual(await w.lane.tick(), { ran: false });
  const s1 = w.shareOf(w.planId);
  assert.deepEqual([s1.stage, s1.waitingOn], ["talking", "pl"]);
  assert.equal(w.hubCalls.filter((c) => c === "report:talking").length, 3, "sent at the turn's end and at each tick after it");
  assert.equal(w.ran.length, 2, "no second kit turn for the share whose report was resent");
  assert.ok(w.lane.active(), "the other plan's turn still runs");
  second.resolve(ended("talking", "회수 질문입니다."));
  await until(() => !w.lane.active() && w.shareOf(p2).stage === "talking", "the other plan's question");
});

test("share-pool-distribution E5, D11: a heartbeat made before a share's job starts never lands after the job's own and says it does not run", async () => {
  const turn = deferred();
  const w = world({ turns: [() => turn.promise] });
  // The first attempt gets nowhere (the Hub not answering the session's files): the share stays held, not running.
  w.prepareError = Object.assign(new Error("HUB_TIMEOUT"), { code: "HUB_TIMEOUT" });
  await w.lane.tick();
  await until(() => !w.lane.active(), "the first attempt");
  await new Promise((resolve) => setTimeout(resolve, 10));
  const id = w.fe().id;
  assert.equal(w.runningOf(id), 0);
  w.prepareError = null;
  // A beat's heartbeat (running: false) is slow on its way; the job starts meanwhile and says it runs.
  const slow = deferred();
  w.holdHeartbeat = slow.promise;
  const beaten = w.lane.beat();
  await until(() => w.holdHeartbeat === null, "the beat's heartbeat on its way");
  assert.deepEqual(await w.lane.tick(), { ran: true });
  await until(() => w.ran.length === 1, "the turn");
  slow.resolve();
  await beaten;
  await until(() => w.hubCalls.filter((c) => c === "heartbeat").length >= 3, "the job's heartbeat after the beat's");
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(w.runningOf(id), 1, "the latest word is that its turn runs");
  turn.resolve(ended("talking", "질문입니다."));
  await until(() => !w.lane.active() && w.fe().stage === "talking", "the turn's end");
});

test("kitReport: the kit's own Accepted outside the PL's 수락 is a review; a silent or cut turn is a failure the PL can read", () => {
  const share = (over = {}) => ({ stage: "review", cause: "pl", input: { kind: "fix", text: "고쳐서 수락: x" }, turn: 4, messages: [], ...over });
  const acc = { ...REVIEW_DOC, text: "Status: Accepted\n" };
  assert.deepEqual(kitReport(share(), ended("accepted", "고쳤고 수락으로 적었습니다.", { review: acc, commit: SHA1 }), null), {
    stage: "review", message: "고쳤고 수락으로 적었습니다.", review: acc,
  });
  // After a retry the PL has not accepted in this turn either.
  assert.equal(kitReport(share({ cause: "retry", input: null }), ended("accepted", "m", { review: acc, commit: SHA1 }), "nudge").stage, "review");
  assert.equal(kitReport(share({ input: { kind: "accept", text: "수락" } }), ended("accepted", "m", { review: acc, commit: null }), null).stage, "failed");
  const silent = kitReport(share(), ended("talking", "  "), null);
  assert.equal(silent.stage, "failed");
  assert.match(silent.reason, /아무 말 없이/);
  const cut = kitReport(share(), { ...ended("failed", ""), ended: false, code: "TIMEOUT", reason: "kit 세션이 시간 안에 차례를 끝내지 못해 멈췄습니다." }, "nudge");
  assert.deepEqual(cut, { stage: "failed", reason: "kit 세션이 시간 안에 차례를 끝내지 못해 멈췄습니다.\nTIMEOUT" }, "first line for the PL, then the code; no request claude never got");
  // The Office's own words go with a turn that did not start from the PL.
  assert.equal(kitReport(share({ cause: "retry", input: null, stage: "talking" }), ended("talking", "이어서 합니다."), "nudge").request, "nudge");
});

test("S1a, E1: the kit's earlier words of a turn reach the Hub in order before its report, each verbatim", async () => {
  const line = "작은 작업(바로 진행): 쿠폰 버튼 없음 → 쿠폰 버튼 있음";
  const w = world({ turns: [ended("talking", "보고: 버튼을 넣었습니다.", { before: [line, "  ", "테스트를 돌립니다."] })] });
  await w.lane.tick();
  await until(() => !w.lane.active(), "the turn's report");
  assert.deepEqual(w.fe().messages.filter((m) => m.author === "kit").map((m) => [m.turn, m.text]), [
    [1, line], [1, "테스트를 돌립니다."], [1, "보고: 버튼을 넣었습니다."],
  ]);
  assert.ok(w.logs.some((l) => /turn 1 passes 3 kit message\(s\)$/.test(l)), w.logs.join("\n"));
});

test("kitReport and kitBefore: earlier words go only with the last ones, from the first, within the Hub's limits", () => {
  const share = (over = {}) => ({ stage: "talking", cause: "pl", input: { kind: "answer", text: "a" }, turn: 2, messages: [], ...over });
  assert.deepEqual(kitReport(share(), ended("talking", "끝", { before: ["하나", "둘"] }), null), { stage: "talking", before: ["하나", "둘"], message: "끝" });
  assert.deepEqual(kitReport(share(), ended("talking", "끝", { before: [] }), null), { stage: "talking", message: "끝" });
  // A failed turn keeps what the kit said; a silent one has nothing to show.
  const cut = kitReport(share(), { ...ended("failed", "멈춘 말", { before: ["앞 말"] }), ended: false, code: "TIMEOUT", reason: "r" }, null);
  assert.deepEqual([cut.stage, cut.before, cut.message], ["failed", ["앞 말"], "멈춘 말"]);
  assert.equal(kitReport(share(), ended("talking", " ", { before: ["앞 말"] }), null).before, undefined);
  // The limits: whole messages from the first; none after the first that does not fit, so there is no gap.
  const big = "가".repeat(Math.floor(KIT_PLAN_LIMITS.kitBeforeBytes / 3 / 2));
  assert.deepEqual(kitBefore([big, big, big, "끝"]), [big, big], "past the bytes");
  assert.deepEqual(kitBefore(["a", "x".repeat(KIT_PLAN_LIMITS.kitMessageBytes + 1), "b"]), ["a"], "one too long for the Hub");
  assert.equal(kitBefore(Array.from({ length: KIT_PLAN_LIMITS.kitBeforeMax + 5 }, (_, i) => `m${i}`)).length, KIT_PLAN_LIMITS.kitBeforeMax);
  assert.deepEqual(kitBefore(undefined), []);
});

test("kitNudge: after a retry the kit gets the PL's words of the turn that did not finish", () => {
  const messages = [
    { author: "kit", turn: 1, text: "Q1?" },
    { author: "pl", turn: 2, text: "한 번만 씁니다." },
  ];
  assert.match(kitNudge({ turn: 3, messages }), /앞 차례가 끝나지 못해[\s\S]*PL이 앞 차례에 보낸 말:\n한 번만 씁니다\.$/);
  assert.doesNotMatch(kitNudge({ turn: 2, messages }), /PL이/);
});

test("a turn that cannot start (a repo this login cannot read) reports why; the PL's retry runs it again", async () => {
  const w = world({ turns: [ended("talking", "이어서 합니다.")] });
  w.prepareError = Object.assign(new Error("이 Mac의 git 로그인으로 앞 레포 be의 수락 커밋 1111111을 받지 못했습니다: Authentication failed"), {
    code: "KIT_EARLIER_UNREADABLE",
  });
  // An OfficeError keeps its own words as the first line.
  const { OfficeError } = await import("../src/cli/project.ts");
  w.prepareError = new OfficeError("KIT_EARLIER_UNREADABLE", w.prepareError.message);
  await w.lane.tick();
  await until(() => w.fe().stage === "failed" && !w.lane.active(), "the failure");
  assert.match(w.fe().failure.reason, /^이 Mac의 git 로그인으로 앞 레포 be의 수락 커밋 1111111을 받지 못했습니다: Authentication failed\nKIT_EARLIER_UNREADABLE$/);
  assert.equal(w.ran.length, 0, "no kit turn ran");
  w.prepareError = null;
  w.kitPlans.retryShare(w.pl, w.fe().id, w.fe().turn);
  await w.lane.tick();
  await until(() => w.fe().stage === "talking" && !w.lane.active(), "the retried turn");
  assert.equal(w.ran[0].cause, "retry");
  assert.equal(w.fe().stage, "talking");
  // The Hub not answering while the session is made ready is "not now", not a failure the PL must retry.
  const n = world({ turns: [ended("talking", "q")] });
  n.prepareError = Object.assign(new Error("HUB_TIMEOUT"), { code: "HUB_TIMEOUT" });
  await n.lane.tick();
  await until(() => !n.lane.active(), "the attempt");
  assert.equal(n.fe().stage, "starting");
  n.prepareError = null;
  await n.lane.tick();
  await until(() => n.fe().stage === "talking", "the turn on a later tick");
});

test("a report the Hub did not get is sent again on a later tick, with no second kit turn", async () => {
  const w = world({ turns: [ended("talking", "Q1?")] });
  w.refuseReports = 1;
  await w.lane.tick();
  await until(() => !w.lane.active(), "the turn");
  assert.equal(w.fe().stage, "starting");
  await w.lane.tick();
  assert.equal(w.fe().stage, "talking");
  assert.equal(w.ran.length, 1);
});

test("a cancel stops the running turn: nothing is reported and the share's folder goes", async () => {
  let seen;
  const w = world({
    turns: [
      (share, message, signal) =>
        new Promise((resolve) => {
          seen = signal;
          signal.addEventListener("abort", () => resolve({ ...ended("failed", ""), ended: false, code: "CANCELLED", reason: "취소했습니다." }));
        }),
    ],
  });
  await w.lane.tick();
  await until(() => seen, "the turn");
  w.kitPlans.cancel({ member: w.pl }, w.planId, w.view().revision);
  await w.lane.beat();
  await until(() => w.dropped.length === 1, "the drop");
  assert.equal(seen.aborted, true);
  assert.ok(!w.hubCalls.some((c) => c.startsWith("report")), "a cut turn reports nothing");
  assert.equal(w.lane.active(), false);
});

test("S6c: the Hub no longer takes this Office's link (the member left the repo): the turn stops, nothing is reported, the folder stays", async () => {
  let seen;
  const w = world({
    turns: [
      (share, message, signal) =>
        new Promise((resolve) => {
          seen = signal;
          signal.addEventListener("abort", () => resolve({ ...ended("failed", ""), ended: false, code: "CANCELLED", reason: "취소했습니다." }));
        }),
    ],
  });
  await w.lane.tick();
  await until(() => seen, "the turn");
  w.linkDead = true;
  await w.lane.beat();
  await until(() => !w.lane.active(), "the job stops");
  assert.equal(seen.aborted, true);
  assert.ok(!w.hubCalls.some((c) => c.startsWith("report")), "a cut turn reports nothing");
  assert.deepEqual(w.dropped, [], "not a cancel: the folder is not this lane's to drop");
  assert.ok(w.logs.some((l) => /no longer gives it to this Office \(401 UNAUTHORIZED\); its job is stopped/.test(l)));
  // The share is no longer held: the next beat asks nothing of it.
  const calls = w.hubCalls.length;
  await w.lane.beat();
  assert.equal(w.hubCalls.length, calls);
});

test("S6c: an accepted turn of a share the Hub no longer gives this Office pushes no branch and reports nothing", async () => {
  const w = world({
    turns: [
      ended("review", "최종 리뷰입니다.", { review: REVIEW_DOC }),
      () => {
        // The member left the repo while the 수락 turn ran.
        w.linkDead = true;
        return ended("accepted", "수락을 기록했습니다.", { review: REVIEW_DOC, commit: SHA1, branch: "story/coupon" });
      },
    ],
  });
  await w.lane.tick();
  await until(() => w.fe().stage === "review" && !w.lane.active(), "the review");
  w.kitPlans.review(w.pl, w.fe().id, 1, "accept", null);
  await w.lane.tick();
  await until(() => w.ran.length === 2 && !w.lane.active(), "the accepting turn");
  assert.deepEqual(w.pushes, [], "no branch from the old session");
  assert.deepEqual(w.merges, []);
  assert.ok(!w.hubCalls.includes("report:accepted"));
  assert.equal(w.fe().stage, "review");
  // A Hub that only did not answer is not that: the push goes on (E5 above).
});

test("a merge GitHub refuses is a failed merge the PL can retry; nothing starts while the Office may not take work", async () => {
  const { OfficeError } = await import("../src/cli/project.ts");
  const w = world({
    turns: [ended("review", "리뷰", { review: REVIEW_DOC }), ended("accepted", "수락", { review: REVIEW_DOC, commit: SHA1 })],
    mergeFails: new OfficeError("GH_FAILED", "PR https://github.example.com/team/app-fe/pull/7을 머지하지 못했습니다: Required status check is expected."),
  });
  await w.lane.tick();
  await until(() => w.fe().stage === "review" && !w.lane.active(), "the review");
  w.kitPlans.review(w.pl, w.fe().id, 1, "accept", null);
  await w.lane.tick();
  await until(() => w.fe().merge !== null && !w.lane.active(), "the merge");
  const s = w.fe();
  assert.equal(s.merge.state, "failed");
  assert.match(s.merge.reason, /^이 레포 몫을 머지하지 못했습니다\. 이유를 확인한 뒤 다시 하기를 누르세요\.\nGH_FAILED: PR https:\/\/github\.example\.com\/team\/app-fe\/pull\/7을 머지하지 못했습니다: Required status check/);
  assert.equal(s.actions.retry, true);
  assert.deepEqual(w.dropped, [], "the work copy stays for the retry");

  const held = world({ turns: [ended("talking", "q")], canStart: () => false });
  assert.deepEqual(await held.lane.tick(), { ran: false });
  assert.deepEqual(held.hubCalls, []);
});

test("kitBranchName: the kit's branch with the share's id; never a base branch or an old Story branch", () => {
  const share = { shareId: "0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0", repo: { baseBranch: "main" } };
  assert.equal(kitBranchName("story/coupon", share), "story/coupon-0f1e2d3c");
  assert.equal(kitBranchName(null, share), "kit/0f1e2d3c");
  // S6c, D10: a share that started over on a new executor never meets the branch the previous one may have pushed.
  assert.equal(kitBranchName("story/coupon", { ...share, restarts: 0 }), "story/coupon-0f1e2d3c");
  assert.equal(kitBranchName("story/coupon", { ...share, restarts: 2 }), "story/coupon-0f1e2d3c-r2");
  assert.equal(kitBranchName(null, { ...share, restarts: 1 }), "kit/0f1e2d3c-r1");
  assert.equal(kitBranchName("main", share), "kit/0f1e2d3c");
  assert.equal(kitBranchName("feature/story-3/base", share), "kit/0f1e2d3c");
  assert.equal(kitRepoUrl("github.example.com/team/app-fe"), "https://github.example.com/team/app-fe.git");
  assert.equal(kitRepoUrl("github.example.com/team/../x"), null);
});

test("D7 on real git: the accepted commit goes from the exported bundle to the share's branch on origin, then the PR is merged", async (t) => {
  const o = gitOrigins(t, ["app-fe"]);
  const env = { home: o.home, pathEnv: process.env.PATH };
  // The kit's work copy: the base branch and a kit branch with one commit.
  const sessionDir = join(o.root, "share");
  const work = join(sessionDir, "work");
  mkdirSync(sessionDir, { recursive: true });
  o.git(o.root, "clone", "-q", o.bare("app-fe"), work);
  o.git(work, "checkout", "-q", "-b", "story/coupon");
  writeFileSync(join(work, "coupon.txt"), "발급\n");
  o.git(work, "add", "-A");
  o.git(work, "commit", "-q", "-m", "coupon");
  const head = o.git(work, "rev-parse", "HEAD").trim();
  const prCalls = [];
  const publish = createKitPublish({
    sessions: {
      // What exportHead hands back: git in its own container in the Office; plain git here.
      async exportHead() {
        mkdirSync(join(sessionDir, "out"), { recursive: true });
        execFileSync("git", ["-C", work, "bundle", "create", "--quiet", join(sessionDir, "out", "kit.bundle"), "HEAD"]);
        return { bundle: join(sessionDir, "out", "kit.bundle"), branch: "story/coupon", commit: head, dir: sessionDir };
      },
    },
    git: {
      fetchKitBundle: (target, bundle) => fetchKitBundle(target, bundle, env),
      isAncestor: (dir, a, b) => isAncestor(dir, a, b, env),
      pushKitBranch: (dir, url, sha, branch) => pushKitBranch(dir, url, sha, branch, env),
    },
    pr: {
      async ensure(remote, p) {
        prCalls.push(["ensure", remote, p]);
        return { number: 7, url: `https://${remote}/pull/7`, state: "OPEN", mergeCommit: null };
      },
      async merge(remote, p) {
        prCalls.push(["merge", remote, p]);
        return { mergeCommit: "2".repeat(40) };
      },
    },
  });
  const share = {
    shareId: "0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0", position: 1, text: "발급 버튼",
    repo: { id: "r-fe", name: "app-fe", baseBranch: "main" },
    plan: { title: "쿠폰 발급" }, planDoc: PLAN_DOC, reviewDoc: REVIEW_DOC,
  };
  const lane = { remote: o.remote("app-fe") };
  const signal = new AbortController().signal;
  const pushed = await publish.push(share, lane, head, signal);
  assert.deepEqual(pushed, { branch: "story/coupon-0f1e2d3c", commit: head });
  assert.equal(o.git(o.bare("app-fe"), "rev-parse", "refs/heads/story/coupon-0f1e2d3c").trim(), head, "on origin, by the person's git");
  assert.equal(o.git(o.bare("app-fe"), "rev-parse", "refs/heads/main").trim() !== head, true, "the base branch is not pushed to");
  assert.equal(existsSync(join(sessionDir, "push")), false);
  assert.equal(existsSync(join(sessionDir, "out")), false);
  // Again: the same commit is nothing to do.
  assert.deepEqual(await publish.push(share, lane, head, signal), pushed);
  // A commit the work copy does not have is never pushed.
  await assert.rejects(publish.push(share, lane, "3".repeat(40), signal), { code: "KIT_COMMIT_MISSING", message: /수락한 커밋 3333333이 없습니다/ });

  const merged = await publish.merge(share, lane, pushed, signal);
  assert.deepEqual(merged, { prUrl: "https://github.example.com/team/app-fe/pull/7", mergeCommit: "2".repeat(40) });
  const [[, remote, p], [, , m]] = prCalls;
  assert.equal(remote, "github.example.com/team/app-fe");
  assert.deepEqual([p.base, p.head, p.headSha], ["main", "story/coupon-0f1e2d3c", head]);
  assert.match(p.title, /^쿠폰 발급 · app-fe$/);
  assert.match(p.body, /PL이 허브에서 수락한 kit 레포 몫을 main에 머지합니다/);
  assert.deepEqual(m, { number: 7, headSha: head, base: "main", head: "story/coupon-0f1e2d3c" });
});

// ---------- share-pool-distribution S3b: a merge that conflicts with a Story merged first

const SHA2 = "2".repeat(40);
const ACCEPTED_DOC = { ...REVIEW_DOC, text: REVIEW_DOC.text.replace("Draft", "Accepted") };
/** The share through its final review and the PL's 수락 to its merge (turns 1 and 2). */
async function acceptAndMerge(w) {
  await w.lane.tick();
  await until(() => w.fe().stage === "review" && !w.lane.active(), "the review");
  w.kitPlans.review(w.pl, w.fe().id, 1, "accept", null);
  await w.lane.tick();
  await until(() => w.ran.length === 2 && !w.lane.active(), "the accepting turn and its merge");
}

test("tracker-records-kit-plans T7, E5: the merge result carries the share's kit turn time for the merged record; without it the merge goes as before", async () => {
  const workOf = (w) => w.db.prepare("SELECT work_seconds FROM hub_kit_shares WHERE id=?").get(w.fe().id).work_seconds;
  const run = async (work) => {
    const w = world({
      turns: [
        ended("review", "최종 리뷰입니다.", { review: REVIEW_DOC }),
        ended("accepted", "수락을 기록했습니다.", { review: ACCEPTED_DOC, commit: SHA1, branch: "story/coupon" }),
      ],
    });
    w.work = work;
    await acceptAndMerge(w);
    assert.equal(w.fe().merge.state, "merged");
    assert.deepEqual(w.workAsked, [w.fe().id], "read once, after GitHub merged it");
    assert.deepEqual(w.dropped, [w.fe().id], "the session folder goes after the result is sent");
    return w;
  };
  const counted = await run(5400);
  assert.equal(counted.mergeResults.at(-1).workSeconds, 5400);
  assert.equal(workOf(counted), 5400, "the Hub keeps it for the merged record");
  assert.ok(counted.logs.some((l) => /merged into develop .*; its kit turns ran 5400s$/.test(l)));
  // Not known (a session from before T7) or not readable: the merge result goes without it.
  const unknown = await run(null);
  assert.equal("workSeconds" in unknown.mergeResults.at(-1), false);
  assert.equal(workOf(unknown), null);
  const broken = await run(new Error("state.json: Unexpected end of JSON input"));
  assert.equal("workSeconds" in broken.mergeResults.at(-1), false);
  assert.equal(workOf(broken), null);
  assert.ok(broken.logs.some((l) => /its work time could not be read .*; the merge goes without it/.test(l)));
});

test("share-pool-distribution E7, S3b: a merge GitHub refuses for a conflict goes back to the same kit session; after the PL's 수락 the new commit merges", async () => {
  const { OfficeError } = await import("../src/cli/project.ts");
  const refusal = new OfficeError("GH_FAILED", "PR https://github.example.com/team/app-fe/pull/7을 머지하지 못했습니다: Pull request is not mergeable");
  const w = world({
    turns: [
      ended("review", "최종 리뷰입니다.", { review: REVIEW_DOC }),
      ended("accepted", "수락을 기록했습니다.", { review: ACCEPTED_DOC, commit: SHA1, branch: "story/coupon" }),
      // The fix: the kit's review file still says Accepted from the 수락 before; the PL's call decides (D16).
      ended("accepted", "develop을 합치고 다시 확인했습니다.", { review: ACCEPTED_DOC, commit: SHA2, branch: "story/coupon" }),
      ended("accepted", "수락을 기록했습니다.", { review: ACCEPTED_DOC, commit: SHA2, branch: "story/coupon" }),
    ],
    mergeFails: [refusal, null],
    conflicts: [{ files: ["web/button.tsx"], commits: [] }],
  });
  await acceptAndMerge(w);
  let s = w.fe();
  assert.deepEqual([s.stage, s.waitingOn, s.merge, s.conflict.fixing, s.conflict.files], ["building", "office", null, true, ["web/button.tsx"]]);
  assert.deepEqual(w.checks, [{ commit: SHA1, after: 0 }], "the trial merge only after GitHub refused");
  assert.ok(w.hubCalls.includes("merged:conflict") && !w.hubCalls.includes("merged:failed"));
  assert.deepEqual(w.dropped, [], "the work copy stays: the kit goes on in it");

  // The next tick runs the fix as a turn of the same session, with the conflict in the kit's words.
  await w.lane.tick();
  await until(() => w.fe().stage === "review" && !w.lane.active(), "the fixed review");
  const fixTurn = w.ran[2];
  assert.equal(fixTurn.turn, 3);
  assert.equal(fixTurn.message, kitConflictRequest({ ...w.view().shares[0], repo: { baseBranch: "develop" }, conflict: { round: 1, open: true, with: null, files: ["web/button.tsx"] } }));
  assert.match(fixTurn.message, /^Office: PL이 수락한 이 레포 몫을 develop에 머지하려 했는데 먼저 develop에 머지된 변경과 충돌했습니다\(1번째 맞추기\)\. 충돌한 파일: web\/button\.tsx$/m);
  assert.match(fixTurn.message, /origin\/develop을 합치세요\(git merge origin\/develop\)/);
  s = w.fe();
  assert.deepEqual([s.waitingOn, s.conflict.fixing, s.actions.review], ["pl", false, true]);
  assert.equal(s.messages.filter((m) => m.kind === "request").at(-1).text, fixTurn.message, "what the Office asked is in the conversation");

  // 수락 again: the new commit is pushed, checked before GitHub (a fix may leave markers), and merged.
  // T7 (E5): the merge carries the session's sum, the fix turn's time in it; the conflict report carried none.
  w.work = 7200;
  w.kitPlans.review(w.pl, s.id, 3, "accept", null);
  await w.lane.tick();
  await until(() => w.fe().merge !== null && !w.lane.active(), "the merge of the fix");
  s = w.fe();
  assert.deepEqual([s.stage, s.commit, s.merge.state], ["accepted", SHA2, "merged"]);
  assert.deepEqual(w.pushes.map((p) => p.commit), [SHA1, SHA2]);
  assert.deepEqual(w.merges.map((m) => m.commit), [SHA1, SHA2]);
  assert.deepEqual(w.checks, [{ commit: SHA1, after: 0 }, { commit: SHA2, after: 1 }]);
  assert.deepEqual(w.dropped, [s.id]);
  assert.deepEqual(w.mergeResults.map((r) => [r.kind, r.workSeconds]), [["conflict", undefined], ["merged", 7200]]);
  assert.equal(w.db.prepare("SELECT work_seconds FROM hub_kit_shares WHERE id=?").get(s.id).work_seconds, 7200);
});

test("share-pool-distribution E8, E9, Unchanged: a refusal that is no conflict fails as before; after two fixes a conflict fails with nothing sent to GitHub; an older Hub hears a failed merge", async () => {
  const { OfficeError } = await import("../src/cli/project.ts");
  const refusal = new OfficeError("GH_FAILED", "PR https://github.example.com/team/app-fe/pull/7을 머지하지 못했습니다: Required status check is expected.");
  const review = [ended("review", "리뷰", { review: REVIEW_DOC }), ended("accepted", "수락", { review: ACCEPTED_DOC, commit: SHA1 })];
  // A protection rule, a check that could not be made: the merge fails with GitHub's reason, as today.
  for (const answer of [null, new Error("git fetch failed")]) {
    const w = world({ turns: [...review], mergeFails: refusal, conflicts: [answer] });
    await acceptAndMerge(w);
    assert.match(w.fe().merge.reason, /^이 레포 몫을 머지하지 못했습니다\. 이유를 확인한 뒤 다시 하기를 누르세요\.\nGH_FAILED: .*Required status check/);
    assert.equal(w.fe().conflict, null);
  }
  // Two fixes already: the check before GitHub finds the conflict, and the Hub fails the merge (E8).
  const w = world({ turns: [...review], mergeFails: refusal, conflicts: [{ files: ["web/button.tsx"], commits: [] }] });
  await w.lane.tick();
  await until(() => w.fe().stage === "review" && !w.lane.active(), "the review");
  w.db.prepare("UPDATE hub_kit_shares SET conflict=? WHERE id=?").run(JSON.stringify({ round: 2, open: false, with: null, files: ["web/button.tsx"], at: 0 }), w.fe().id);
  w.kitPlans.review(w.pl, w.fe().id, 1, "accept", null);
  await w.lane.tick();
  await until(() => w.fe().merge !== null && !w.lane.active(), "the merge");
  assert.equal(w.fe().merge.reason, "두 번 맞춰도 먼저 머지된 Story와 충돌이 남았습니다(web/button.tsx). 손으로 풀고 다시 하기를 누르세요.");
  assert.deepEqual(w.merges, [], "E9: nothing that conflicts goes to GitHub");
  assert.ok(w.logs.some((l) => /still conflicts after the kit's fixes; it waits for the PL's retry/.test(l)));
  assert.equal(await w.lane.tick().then(() => w.ran.length), 2, "and the Office no longer runs it");

  // A Hub of the previous version refuses the conflict: it hears the failed merge, with GitHub's reason.
  const old = world({ turns: [...review], mergeFails: refusal, conflicts: [{ files: ["web/button.tsx"], commits: [] }] });
  old.oldHub = true;
  await acceptAndMerge(old);
  assert.deepEqual(old.hubCalls.filter((c) => c.startsWith("merged")), ["merged:conflict", "merged:failed"]);
  assert.match(old.fe().merge.reason, /Required status check/);
});

test("share-pool-distribution E7: a conflict of many files, odd paths and many commits still goes back to the kit, within what the Hub takes; an older Hub alone fails it", async () => {
  const { OfficeError } = await import("../src/cli/project.ts");
  const refusal = new OfficeError("GH_FAILED", "PR https://github.example.com/team/app-fe/pull/7을 머지하지 못했습니다: Pull request is not mergeable");
  const review = [ended("review", "리뷰", { review: REVIEW_DOC }), ended("accepted", "수락", { review: ACCEPTED_DOC, commit: SHA1 })];
  const many = Array.from({ length: 250 }, (_, i) => `web/page-${i}.tsx`);
  const found = () => ({
    files: ["web/new\nline.tsx", "x/".repeat(300) + "long.tsx", ...many],
    commits: ["not-a-commit", ...Array.from({ length: 300 }, (_, i) => i.toString(16).padStart(40, "a"))],
  });
  const w = world({ turns: [...review], mergeFails: [refusal], conflicts: [found()] });
  await acceptAndMerge(w);
  const s = w.fe();
  assert.deepEqual([s.stage, s.merge, s.conflict.fixing], ["building", null, true], "the kit fixes it (the Hub answered fixing)");
  assert.equal(s.conflict.files.length, KIT_PLAN_LIMITS.conflictFilesMax);
  assert.deepEqual(s.conflict.files.slice(0, 2), many.slice(0, 2), "paths the Hub cannot store are left out");
  assert.ok(!w.hubCalls.includes("merged:failed"));

  // Only an older Hub's answer to the kind fails the merge as before; any other refusal of the report says so.
  const other = world({ turns: [...review], mergeFails: [refusal], conflicts: [found()] });
  other.refuseConflict = Object.assign(new Error("files는 충돌한 파일 경로 1~200개의 배열이어야 합니다."), { status: 400, code: "INVALID" });
  await acceptAndMerge(other);
  assert.match(other.fe().merge.reason, /^이 레포 몫을 머지하지 못했습니다\. 이유를 확인한 뒤 다시 하기를 누르세요\.\n충돌\(web\/page-0\.tsx, .* 외 190개\) 보고를 Hub가 받지 않았습니다/);
  assert.doesNotMatch(other.fe().merge.reason, /not mergeable/);
});

test("conflictReport: deduplicated, within the Hub's limits, and never empty when git named a file", () => {
  assert.equal(conflictReport({ files: [], commits: [] }), null);
  assert.deepEqual(conflictReport({ files: ["a.ts", "a.ts", "b.ts"], commits: [SHA1, SHA1.slice(1)] }), { files: ["a.ts", "b.ts"], commits: [SHA1] });
  // No path the Hub takes: the first, made readable, so the conflict still goes to the kit.
  assert.deepEqual(conflictReport({ files: ["new\nline.ts"], commits: [] }).files, ["new?line.ts"]);
  const long = conflictReport({ files: ["d/".repeat(400)], commits: [] }).files[0];
  assert.equal(long.length, KIT_PLAN_LIMITS.conflictPathMax);
  assert.ok(long.endsWith("…"));
  assert.equal(conflictReport({ files: Array.from({ length: 999 }, (_, i) => `f${i}`), commits: Array(999).fill(SHA1) }).commits.length, KIT_PLAN_LIMITS.conflictCommitsMax);
});

test("share-pool-distribution S3b on real git: the trial merge names the conflicting files and the merge commit that changed them, puts the base branch in, and after the fix finds markers left", async (t) => {
  const o = gitOrigins(t, ["app-fe"]);
  const env = { home: o.home, pathEnv: process.env.PATH };
  const sessionDir = join(o.root, "share");
  const work = join(sessionDir, "work");
  mkdirSync(sessionDir, { recursive: true });
  o.git(o.root, "clone", "-q", o.bare("app-fe"), work);
  o.git(work, "checkout", "-q", "-b", "story/coupon");
  writeFileSync(join(work, "README.md"), "# app-fe\n쿠폰 발급\n");
  o.git(work, "commit", "-q", "-am", "coupon");
  const accepted = o.git(work, "rev-parse", "HEAD").trim();
  // Another plan's share merged first into main, with a merge commit, changing the same line.
  const other = join(o.root, "other");
  o.git(o.root, "clone", "-q", o.bare("app-fe"), other);
  o.git(other, "checkout", "-q", "-b", "story/block");
  writeFileSync(join(other, "README.md"), "# app-fe\n차단\n");
  o.git(other, "commit", "-q", "-am", "block");
  o.git(other, "checkout", "-q", "main");
  writeFileSync(join(other, "x.txt"), "x\n");
  o.git(other, "add", "x.txt");
  o.git(other, "commit", "-q", "-m", "x");
  o.git(other, "merge", "-q", "--no-ff", "-m", "Merge story/block", "story/block");
  const mergeCommit = o.git(other, "rev-parse", "HEAD").trim();
  o.git(other, "push", "-q", "origin", "main");

  const imported = [];
  const publish = createKitPublish({
    sessions: {
      async exportHead() {
        mkdirSync(join(sessionDir, "out"), { recursive: true });
        execFileSync("git", ["-C", work, "bundle", "create", "--quiet", join(sessionDir, "out", "kit.bundle"), "HEAD"]);
        return { bundle: join(sessionDir, "out", "kit.bundle"), branch: "story/coupon", commit: o.git(work, "rev-parse", "HEAD").trim(), dir: sessionDir };
      },
      // What importBase does in its own container in the Office; plain git here.
      async importBase(shareId, base) {
        imported.push(base);
        o.git(work, "fetch", "-q", "--no-tags", join(sessionDir, "in", "base.bundle"), `+refs/pazmo/base:refs/remotes/origin/${base}`);
      },
    },
    git: {
      fetchKitBundle: (target, bundle) => fetchKitBundle(target, bundle, env),
      isAncestor: (dir, a, b) => isAncestor(dir, a, b, env),
      pushKitBranch: (dir, url, sha, branch) => pushKitBranch(dir, url, sha, branch, env),
      fetchKitBaseInto: (dir, url, branch) => fetchKitBaseInto(dir, url, branch, env),
      mergeConflicts: (dir, ours, theirs) => mergeConflicts(dir, ours, theirs, env),
      markedFiles: (dir, sha, files) => markedFiles(dir, sha, files, env),
      commitsTouching: (dir, ours, base, files) => commitsTouching(dir, ours, base, files, env),
      bundleKitBase: (dir, ours, file) => bundleKitBase(dir, ours, file, env),
    },
    pr: { ensure: async () => assert.fail("no PR here"), merge: async () => assert.fail("no merge here") },
  });
  const share = { shareId: "0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0", repo: { id: "r-fe", name: "app-fe", baseBranch: "main" }, conflict: null };
  const lane = { remote: o.remote("app-fe") };
  const signal = new AbortController().signal;
  const found = await publish.conflict(share, lane, { branch: "story/coupon-0f1e2d3c", commit: accepted }, signal);
  assert.deepEqual(found, { files: ["README.md"], commits: [mergeCommit] }, "x.txt's commit did not touch the file");
  assert.deepEqual(imported, ["main"]);
  assert.equal(o.git(work, "rev-parse", "refs/remotes/origin/main").trim(), mergeCommit, "the base branch is in the work copy for the kit");
  for (const left of ["check", "in", "out"]) assert.equal(existsSync(join(sessionDir, left)), false, `${left}/ is removed`);

  // The kit merges it and commits the conflict as it was left: still a conflict, though git merges it clean.
  assert.throws(() => o.git(work, "merge", "-q", "origin/main"));
  o.git(work, "commit", "-q", "-am", "merge main");
  const marked = o.git(work, "rev-parse", "HEAD").trim();
  const fixed = { ...share, conflict: { round: 1, open: false, with: null, files: ["README.md"] } };
  assert.deepEqual(await publish.conflict(fixed, lane, { branch: "story/coupon-0f1e2d3c", commit: marked }, signal), { files: ["README.md"], commits: [] });
  assert.deepEqual(imported, ["main"], "the base branch is already in: nothing to bring");
  // Resolved: it merges clean.
  writeFileSync(join(work, "README.md"), "# app-fe\n차단\n쿠폰 발급\n");
  o.git(work, "commit", "-q", "-am", "resolve");
  const resolved = o.git(work, "rev-parse", "HEAD").trim();
  assert.equal(await publish.conflict(fixed, lane, { branch: "story/coupon-0f1e2d3c", commit: resolved }, signal), null);
});
