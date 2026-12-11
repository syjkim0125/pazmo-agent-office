import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { setup } from "./hub-story-fixture.mjs";
import { startTestHub } from "./hub-fixture.mjs";
import { KitPlanBoard } from "../src/hub/kit-plan-store.ts";
import { DONE_SHOWN_MS } from "../src/hub/story-store.ts";
import { KIT_PLAN_LIMITS, kitVerdictText } from "../src/hub/kit-plan-protocol.ts";
import { repoSplitPacket } from "../src/runners/repo-split.ts";

// The hubs these tests start never look for the kit on the network (hub-story-runs-on-kit D10).
process.env.PAZMO_HUB_KIT_SOURCE = "off";

const K1 = { version: "0.5.2", commit: "a".repeat(40) };
const K2 = { version: "0.6.0", commit: "b".repeat(40) };
/** Two Office instances: the lease holder ids they send. */
const H = "c".repeat(32), H2 = "0123456789abcdef".repeat(2);
const SHA1 = "1".repeat(40), SHA2 = "2".repeat(40), SHA3 = "3".repeat(40);
const PLAN_DOC = { path: "docs/stories/coupon.md", text: "# Story: 쿠폰\n\nStatus: Draft\n" };
const REVIEW_DOC = { path: "docs/stories/coupon.review.md", text: "# 최종 리뷰: 쿠폰\n\nStatus: Draft\n" };
const sha256 = (text) => createHash("sha256").update(text, "utf8").digest("hex");
const code = (c) => (e) => e.code === c;

/**
 * The story fixture (PL owns app-be and app-fe; C owns app-be, B owns app-fe; a project over both) with a kit plan
 * board whose current kit the test can change.
 */
function world() {
  const ctx = setup();
  const kit = { now: K1, current: () => kit.now };
  const kitPlans = new KitPlanBoard(ctx.db, ctx.board, kit, () => ctx.tick(0));
  const plBe = ctx.linkOf(ctx.pl, ctx.be);
  const { projectId } = ctx.board.createProject(plBe, "쿠폰 개편", [{ repoId: ctx.be, baseBranch: "main" }, { repoId: ctx.fe, baseBranch: "develop" }]);
  const links = {
    plBe, plFe: ctx.linkOf(ctx.pl, ctx.fe), bFe: ctx.linkOf(ctx.b, ctx.fe), cBe: ctx.linkOf(ctx.c, ctx.be),
  };
  const create = (direct = false, title = "쿠폰 발급") =>
    kitPlans.createPlan(ctx.pl, { projectId, title, intent: "쿠폰을 한 번에 발급하고 싶어요.", direct }).planId;
  const view = (id, who = ctx.pl) => kitPlans.plan({ member: who }, id);
  /** A plan through the split step and 이대로 시작, fe first then be. */
  const running = (direct = false, title) => {
    const id = create(direct, title);
    const lease = kitPlans.splitNext(links.plBe, H);
    kitPlans.splitResult(links.plBe, H, id, lease.leaseId, lease.revision, {
      kind: "proposal", shares: [{ repoId: ctx.be, text: "발급 API" }, { repoId: ctx.fe, text: "발급 버튼" }],
    });
    kitPlans.confirmSplit(ctx.pl, id, view(id).revision, [{ repoId: ctx.fe, text: "발급 버튼" }, { repoId: ctx.be, text: "발급 API" }]);
    return id;
  };
  const events = (id) => ctx.db.prepare("SELECT kind,detail FROM hub_kit_plan_events WHERE plan_id=? ORDER BY id").all(id).map((e) => ({ ...e }));
  return { ...ctx, kit, kitPlans, projectId, links, create, view, running, events };
}

test("a kit plan starts on the kit the Hub runs now, and only with one (E1, E7, D15)", () => {
  const w = world();
  w.kit.now = null;
  assert.throws(() => w.create(), (e) => e.code === "NO_KIT" && /아직 kit를 받지 못했습니다/.test(e.message));
  w.kit.now = K1;
  assert.throws(() => w.kitPlans.createPlan(w.b, { projectId: w.projectId, title: "t", intent: "i", direct: false }), code("FORBIDDEN"));
  assert.throws(() => w.kitPlans.createPlan(w.pl, { projectId: w.projectId, title: "t", intent: "i", direct: "yes" }), code("INVALID"));
  const id = w.create();
  const v = w.view(id);
  assert.equal(v.kind, "kit");
  assert.equal(v.state, "splitting");
  assert.deepEqual(v.kit, K1);
  assert.equal(v.direct, false);
  assert.equal(w.kitPlans.has(id), true);
  assert.equal(w.kitPlans.has("00000000-0000-0000-0000-000000000000"), false);
  assert.deepEqual(w.kitPlans.myPlans(w.pl.id).map((c) => c.id), [id]);
});

test("a title with a pasted tab or line break is stored with spaces, one the split's packet takes (R4)", () => {
  const w = world();
  const { planId } = w.kitPlans.createPlan(w.pl, { projectId: w.projectId, title: " 쿠폰\t발급\r\n화면\u007f ", intent: "발급", direct: false });
  const title = w.view(planId).title;
  assert.equal(title, "쿠폰 발급  화면");
  assert.doesNotThrow(() => repoSplitPacket({ planId, title, intent: "발급", repos: [{ folder: "app-be", name: "app-be", baseBranch: "main" }] }));
  assert.throws(
    () => w.kitPlans.createPlan(w.pl, { projectId: w.projectId, title: "\t\n", intent: "발급", direct: false }),
    (e) => e.code === "INVALID" && /제목은 1~/.test(e.message),
  );
});

test("the PL's Office proposes the split; each repo shows the Office that would run it (E2, E6, D4, D14)", () => {
  const w = world();
  const id = w.create();
  // Only the PL's Offices get the split step; one instance holds it while it is alive.
  assert.equal(w.kitPlans.splitNext(w.links.bFe, H), null);
  const lease = w.kitPlans.splitNext(w.links.plBe, H);
  assert.equal(lease.plan.id, id);
  assert.deepEqual(lease.plan.repos.map((r) => [r.name, r.baseBranch]), [["app-be", "main"], ["app-fe", "develop"]]);
  assert.equal(w.kitPlans.splitNext(w.links.plFe, H2), null, "another instance of the PL's Office waits");
  assert.equal(w.kitPlans.splitNext(w.links.plFe, H).leaseId, lease.leaseId, "the holder gets its lease again");
  assert.equal(w.view(id).leased, true);
  const result = (shares) => w.kitPlans.splitResult(w.links.plBe, H, id, lease.leaseId, lease.revision, { kind: "proposal", shares });
  assert.throws(() => result([{ repoId: "nope", text: "x" }]), code("INVALID"));
  assert.throws(() => result([{ repoId: w.be, text: "x" }, { repoId: w.be, text: "y" }]), code("INVALID"));
  assert.throws(() => result([{ repoId: w.be, text: "" }]), code("INVALID"));
  assert.throws(() => result([{ repoId: w.be, text: "x".repeat(KIT_PLAN_LIMITS.shareTextMax + 1) }]), code("INVALID"));
  result([{ repoId: w.be, text: "발급 API를\n  만든다" }, { repoId: w.fe, text: "발급 버튼" }]);
  const v = w.view(id);
  assert.equal(v.state, "proposed");
  assert.equal(v.leased, false);
  assert.deepEqual(v.proposal, [{ repoId: w.be, text: "발급 API를 만든다" }, { repoId: w.fe, text: "발급 버튼" }]);
  // The repo's owner other than the PL runs it.
  assert.deepEqual(v.choices.map((c) => [c.repo.name, c.executor.name, c.executor.pl]), [["app-be", "C", false], ["app-fe", "B", false]]);
  assert.deepEqual(v.actions, { confirm: true, retry: false, cancel: true });
  assert.equal(w.view(id, w.b).actions.confirm, false);
  // 직접 수행: the PL's Office runs every repo (E6).
  const direct = w.create(true);
  assert.deepEqual(w.view(direct).choices.map((c) => [c.executor.name, c.executor.pl]), [["PL", true], ["PL", true]]);
});

test("a failed split waits for the PL's retry", () => {
  const w = world();
  const id = w.create();
  const lease = w.kitPlans.splitNext(w.links.plBe, H);
  assert.throws(() => w.kitPlans.splitResult(w.links.plBe, H2, id, lease.leaseId, lease.revision, { kind: "failed", reason: "x" }), code("NOT_YOURS"));
  w.kitPlans.splitResult(w.links.plBe, H, id, lease.leaseId, lease.revision, { kind: "failed", reason: "레포를 읽지 못했습니다." });
  const v = w.view(id);
  assert.equal(v.state, "failed");
  assert.deepEqual(v.failure, { reason: "레포를 읽지 못했습니다." });
  assert.throws(() => w.kitPlans.splitHeartbeat(w.links.plBe, H, id, lease.leaseId), (e) => e.code === "STATE" && e.state === "failed");
  assert.throws(() => w.kitPlans.retrySplit(w.b, id, v.revision), code("FORBIDDEN"));
  w.kitPlans.retrySplit(w.pl, id, v.revision);
  assert.equal(w.view(id).state, "splitting");
  assert.ok(w.kitPlans.splitNext(w.links.plBe, H));
});

test("이대로 시작: the PL's order, repos removed or added; the first share starts and the rest wait (E2, E3)", () => {
  const w = world();
  const id = w.create();
  const lease = w.kitPlans.splitNext(w.links.plBe, H);
  w.kitPlans.splitResult(w.links.plBe, H, id, lease.leaseId, lease.revision, { kind: "proposal", shares: [{ repoId: w.be, text: "발급 API" }] });
  const rev = w.view(id).revision;
  const split = [{ repoId: w.fe, text: "발급 버튼" }, { repoId: w.be, text: "발급 API" }];
  assert.throws(() => w.kitPlans.confirmSplit(w.b, id, rev, split), code("FORBIDDEN"));
  assert.throws(() => w.kitPlans.confirmSplit(w.pl, id, rev - 1, split), code("STALE"));
  assert.throws(() => w.kitPlans.confirmSplit(w.pl, id, rev, []), code("INVALID"));
  w.kitPlans.confirmSplit(w.pl, id, rev, split);
  const v = w.view(id);
  assert.equal(v.state, "running");
  assert.deepEqual(
    v.shares.map((s) => [s.position, s.repo.name, s.repo.baseBranch, s.text, s.executor.name, s.stage, s.waitingOn, s.turn]),
    [[1, "app-fe", "develop", "발급 버튼", "B", "starting", "office", 1], [2, "app-be", "main", "발급 API", "C", "waiting", null, 0]],
  );
  assert.deepEqual(v.shares[0].messages, [], "no word from the kit yet");
  assert.throws(() => w.kitPlans.confirmSplit(w.pl, id, v.revision, split), code("STATE"));
  assert.ok(w.events(id).some((e) => e.kind === "split_confirmed" && e.detail === "app-fe,app-be"));
});

test("a kit session: the executor's Office runs turns, only the PL answers, approves and reviews (E3, E4, E5, H5, D16, D17)", () => {
  const w = world();
  const id = w.running();
  const fe = () => w.view(id).shares[0];
  // The share's executor gets it on the link for its repo; nobody else does.
  assert.equal(w.kitPlans.shareNext(w.links.plFe, H), null, "the PL does not run B's repo");
  assert.equal(w.kitPlans.shareNext(w.links.cBe, H), null, "app-be waits for app-fe");
  const lease = w.kitPlans.shareNext(w.links.bFe, H);
  assert.equal(lease.share.repo.name, "app-fe");
  assert.equal(lease.share.work, "turn");
  assert.equal(lease.share.cause, "start");
  assert.equal(lease.share.input, null);
  assert.deepEqual(lease.share.kit, K1);
  assert.deepEqual(lease.share.earlier, []);
  assert.equal(lease.share.plan.intent, "쿠폰을 한 번에 발급하고 싶어요.");
  assert.equal(w.kitPlans.shareNext(w.links.bFe, H2), null, "another instance of B's Office waits");
  assert.ok(w.events(id).some((e) => e.kind === "session_started" && JSON.parse(e.detail).kitVersion === "0.5.2"));
  const report = (turn, r, holder = H) => w.kitPlans.report(w.links.bFe, holder, lease.share.shareId, lease.leaseId, turn, r);

  // Turn 1: the Office's request and the kit's first words, verbatim.
  assert.throws(() => report(1, { stage: "talking", message: "x" }, H2), code("NOT_YOURS"));
  assert.throws(() => report(2, { stage: "talking", message: "x" }), code("STALE"));
  assert.throws(() => report(1, { stage: "plan", message: "x" }), code("INVALID"), "a plan needs its file");
  const first = "크기: 중간 — 화면 하나와 API 하나.\n\n  Q1. 쿠폰은 몇 번 쓰나요?  ";
  report(1, { stage: "talking", request: "/story 쿠폰을 한 번에 발급하고 싶어요.", message: first });
  let s = fe();
  assert.equal(s.stage, "talking");
  assert.equal(s.waitingOn, "pl");
  assert.deepEqual(s.messages.map((m) => [m.author, m.kind, m.text, m.turn]), [
    ["office", "request", "/story 쿠폰을 한 번에 발급하고 싶어요.", 1], ["kit", "kit", first, 1],
  ]);
  assert.deepEqual(s.actions, { send: true, approve: false, review: false, retry: false });
  assert.equal(w.view(id, w.b).shares[0].actions.send, false, "the executor does not answer (H5)");
  assert.throws(() => report(1, { stage: "talking", message: "again" }), code("STATE"), "the turn is the PL's");
  assert.deepEqual(w.kitPlans.shareHeartbeat(w.links.bFe, H, lease.share.shareId, lease.leaseId), { ok: true, turn: 1, waitingOn: "pl", work: "wait" });

  // The PL answers: the turn goes to the Office with the PL's words.
  assert.throws(() => w.kitPlans.send(w.b, s.id, 1, "한 번"), code("FORBIDDEN"));
  assert.throws(() => w.kitPlans.send(w.pl, s.id, 0, "한 번"), code("STALE"));
  assert.throws(() => w.kitPlans.send(w.pl, s.id, 1, "  "), code("INVALID"));
  w.kitPlans.send(w.pl, s.id, 1, "한 번만\r\n씁니다.");
  assert.throws(() => w.kitPlans.send(w.pl, s.id, 2, "또"), code("STATE"), "one message a turn");
  let rec = w.kitPlans.shareNext(w.links.bFe, H).share;
  assert.equal(rec.turn, 2);
  assert.equal(rec.work, "turn");
  assert.deepEqual(rec.input, { kind: "answer", text: "한 번만\n씁니다." });

  // Turn 2: the kit writes a plan; 계획 승인 binds the text shown and sends "승인".
  report(2, { stage: "plan", message: "계획을 썼습니다. 승인해 주세요.", plan: PLAN_DOC });
  s = fe();
  assert.equal(s.stage, "plan");
  assert.deepEqual(s.plan, { ...PLAN_DOC, hash: sha256(PLAN_DOC.text) });
  assert.deepEqual(s.actions, { send: true, approve: true, review: false, retry: false });
  assert.throws(() => w.kitPlans.approvePlan(w.pl, s.id, 2, sha256("other")), code("STALE"));
  assert.throws(() => w.kitPlans.approvePlan(w.c, s.id, 2, s.plan.hash), code("FORBIDDEN"));
  w.kitPlans.approvePlan(w.pl, s.id, 2, s.plan.hash);
  rec = w.kitPlans.shareNext(w.links.bFe, H).share;
  assert.deepEqual(rec.input, { kind: "approve", text: "승인" });
  assert.equal(fe().approval.textHash, s.plan.hash);
  // 계획 승인 is 만들고 확인 from now, while the kit builds in the turn that follows (E4); the PL waits.
  s = fe();
  assert.deepEqual([s.stage, s.waitingOn, rec.stage], ["building", "office", "building"]);
  assert.deepEqual(s.actions, { send: false, approve: false, review: false, retry: false });
  assert.throws(() => w.kitPlans.approvePlan(w.pl, s.id, 3, s.plan.hash), code("STATE"), "approved once");

  // Turn 3: built; the final review waits for the PL's call. Its answers are the three calls only.
  report(3, { stage: "review", message: "최종 리뷰입니다.", plan: { ...PLAN_DOC, text: PLAN_DOC.text.replace("Draft", "Approved") }, review: REVIEW_DOC });
  s = fe();
  assert.equal(s.stage, "review");
  assert.deepEqual(s.actions, { send: false, approve: false, review: true, retry: false });
  assert.throws(() => w.kitPlans.send(w.pl, s.id, 3, "좋아요"), code("STATE"));
  assert.throws(() => w.kitPlans.review(w.pl, s.id, 3, "fix", ""), code("INVALID"), "고쳐서 수락 says what to fix");
  assert.throws(() => w.kitPlans.review(w.pl, s.id, 3, "maybe", null), code("INVALID"));
  w.kitPlans.review(w.pl, s.id, 3, "fix", "버튼 글자를 키워 주세요.");
  rec = w.kitPlans.shareNext(w.links.bFe, H).share;
  assert.deepEqual(rec.input, { kind: "fix", text: "고쳐서 수락: 버튼 글자를 키워 주세요." });
  // The kit cannot accept itself: 고쳐서 수락 is not 수락.
  assert.throws(() => report(4, { stage: "accepted", message: "수락됨", commit: SHA1 }), code("INVALID"));
  report(4, { stage: "review", message: "고쳤습니다. 다시 봐 주세요.", review: REVIEW_DOC });
  w.kitPlans.review(w.pl, fe().id, 4, "accept", null);
  assert.equal(w.kitPlans.shareNext(w.links.bFe, H).share.input.text, "수락");
  assert.throws(() => report(5, { stage: "accepted", message: "수락했습니다." }), code("INVALID"), "accepted names the kit branch head");
  report(5, { stage: "accepted", message: "수락했습니다.", review: { ...REVIEW_DOC, text: REVIEW_DOC.text.replace("Draft", "Accepted") }, commit: SHA1 });
  s = fe();
  assert.equal(s.stage, "accepted");
  assert.equal(s.commit, SHA1);
  assert.equal(s.waitingOn, null);
  assert.deepEqual(w.events(id).filter((e) => e.kind === "review_verdict").map((e) => e.detail), ["fix", "accept"]);
});

test("a running turn's progress: 만들고 확인 while the kit builds, the turn staying with the Office (E4)", () => {
  const w = world();
  const id = w.running();
  const fe = () => w.view(id).shares[0];
  const lease = w.kitPlans.shareNext(w.links.bFe, H);
  const progress = (turn, stage = "building", holder = H) =>
    w.kitPlans.progress(w.links.bFe, holder, lease.share.shareId, lease.leaseId, turn, stage);
  const report = (turn, r) => w.kitPlans.report(w.links.bFe, H, lease.share.shareId, lease.leaseId, turn, r);
  assert.throws(() => progress(2), code("STALE"));
  assert.throws(() => progress(1, "review"), code("INVALID"), "only building, while a turn runs");
  assert.throws(() => progress(1, "building", H2), code("NOT_YOURS"));
  assert.equal(fe().stage, "starting");

  // Small work: the first turn builds after the kit's small-work line; the box says 만들고 확인 before the turn ends.
  assert.deepEqual(progress(1), { ok: true, stage: "building" });
  let s = fe();
  assert.deepEqual([s.stage, s.waitingOn, s.turn], ["building", "office", 1]);
  assert.deepEqual(s.actions, { send: false, approve: false, review: false, retry: false }, "nothing for the PL to do while the kit builds");
  assert.deepEqual(progress(1), { ok: true, stage: "building" }, "told again: stays");
  assert.deepEqual(w.kitPlans.shareHeartbeat(w.links.bFe, H, lease.share.shareId, lease.leaseId), { ok: true, turn: 1, waitingOn: "office", work: "turn" });
  // The turn's end sets what the files show; the PL then has the turn and progress is not taken.
  report(1, { stage: "review", message: "작은 작업을 마쳤습니다.", review: { path: "kit의 보고(최종 리뷰 파일 없음)", text: "작은 작업을 마쳤습니다." } });
  assert.deepEqual([fe().stage, fe().waitingOn], ["review", "pl"]);
  assert.throws(() => progress(1), code("STATE"));
  // A final review's turn is not moved to building: the PL's 수락 is taken from review only.
  w.kitPlans.review(w.pl, fe().id, 1, "fix", "글자를 키워 주세요.");
  assert.throws(() => progress(2), code("STATE"));
  assert.equal(fe().stage, "review");
  report(2, { stage: "review", message: "고쳤습니다.", review: REVIEW_DOC });
  w.kitPlans.review(w.pl, fe().id, 2, "accept", null);
  assert.throws(() => progress(3), code("STATE"));
  report(3, { stage: "accepted", message: "수락했습니다.", commit: SHA1 });
  assert.equal(fe().stage, "accepted");
});

test("a plan's turn after the PL's answer: building once the kit's files show the plan approved, else the turn's report (E4)", () => {
  const w = world();
  const id = w.running();
  const fe = () => w.view(id).shares[0];
  const lease = w.kitPlans.shareNext(w.links.bFe, H);
  const report = (turn, r) => w.kitPlans.report(w.links.bFe, H, lease.share.shareId, lease.leaseId, turn, r);
  report(1, { stage: "plan", message: "계획입니다.", plan: PLAN_DOC });
  w.kitPlans.send(w.pl, fe().id, 1, "범위를 줄여 주세요.");
  assert.equal(fe().stage, "plan", "the PL's answer alone does not approve the plan");
  w.kitPlans.progress(w.links.bFe, H, lease.share.shareId, lease.leaseId, 2, "building");
  assert.deepEqual([fe().stage, fe().waitingOn], ["building", "office"]);
  report(2, { stage: "plan", message: "다시 쓴 계획입니다.", plan: PLAN_DOC });
  assert.deepEqual([fe().stage, fe().waitingOn, fe().actions.approve], ["plan", "pl", true]);
});

test("the next share starts after the previous is accepted, with its commit, plan and review, on the plan's kit (E5, E7)", () => {
  const w = world();
  const id = w.running();
  const fe = w.kitPlans.shareNext(w.links.bFe, H);
  const report = (turn, r) => w.kitPlans.report(w.links.bFe, H, fe.share.shareId, fe.leaseId, turn, r);
  report(1, { stage: "review", message: "작은 작업(바로 진행): 지금 → 바뀐 뒤", plan: PLAN_DOC, review: REVIEW_DOC });
  assert.equal(w.kitPlans.shareNext(w.links.cBe, H), null, "app-be still waits while app-fe is in review");
  w.kitPlans.review(w.pl, fe.share.shareId, 1, "accept", null);
  // A new kit came out meanwhile: the plan keeps the one it started on.
  w.kit.now = K2;
  report(2, { stage: "accepted", message: "수락했습니다.", commit: SHA1 });
  const be = w.kitPlans.shareNext(w.links.cBe, H);
  assert.equal(be.share.repo.name, "app-be");
  assert.equal(be.share.cause, "start");
  assert.deepEqual(be.share.kit, K1);
  assert.deepEqual(be.share.earlier, [{
    position: 1, repo: { id: w.fe, name: "app-fe", baseBranch: "develop", remote: "github.example.com/team/app-fe" }, text: "발급 버튼", commit: SHA1, plan: PLAN_DOC, review: REVIEW_DOC,
  }]);
  assert.deepEqual(w.view(id).shares.map((s) => [s.stage, s.waitingOn]), [["accepted", null], ["starting", "office"]]);

  // The accepted share's Office still holds it to merge (D7); the merge ends its lease.
  const again = w.kitPlans.shareNext(w.links.bFe, H);
  assert.equal(again.share.work, "merge");
  assert.throws(() => w.kitPlans.merged(w.links.bFe, H, fe.share.shareId, fe.leaseId, { kind: "merged", prUrl: "http://x", mergeCommit: SHA2 }), code("INVALID"));
  w.kitPlans.merged(w.links.bFe, H, fe.share.shareId, fe.leaseId, { kind: "merged", prUrl: "https://github.example.com/team/app-fe/pull/7", mergeCommit: SHA2 });
  assert.equal(w.view(id).shares[0].merge.state, "merged");
  assert.equal(w.kitPlans.shareNext(w.links.bFe, H), null);

  // The last share accepted: the plan is done; a failed merge is the PL's to retry, even then.
  const br = (turn, r) => w.kitPlans.report(w.links.cBe, H, be.share.shareId, be.leaseId, turn, r);
  br(1, { stage: "review", message: "리뷰", review: REVIEW_DOC });
  w.kitPlans.review(w.pl, be.share.shareId, 1, "accept", null);
  br(2, { stage: "accepted", message: "수락", commit: SHA3 });
  assert.equal(w.view(id).state, "done");
  w.kitPlans.merged(w.links.cBe, H, be.share.shareId, be.leaseId, { kind: "failed", reason: "CI가 실패했습니다." });
  const last = w.view(id).shares[1];
  assert.deepEqual(last.merge.state, "failed");
  assert.equal(last.actions.retry, true);
  w.kitPlans.retryShare(w.pl, last.id, last.turn);
  assert.equal(w.kitPlans.shareNext(w.links.cBe, H).share.work, "merge");
  assert.deepEqual(w.kitPlans.myPlans(w.pl.id), [], "a done plan leaves the unfinished list");
});

test("a failed turn waits for the PL's retry; the answers written stay (quality bar: states)", () => {
  const w = world();
  const id = w.running();
  const lease = w.kitPlans.shareNext(w.links.bFe, H);
  w.kitPlans.report(w.links.bFe, H, lease.share.shareId, lease.leaseId, 1, { stage: "talking", message: "Q1?" });
  w.kitPlans.send(w.pl, lease.share.shareId, 1, "답입니다.");
  w.kitPlans.report(w.links.bFe, H, lease.share.shareId, lease.leaseId, 2, { stage: "failed", reason: "claude가 멈췄습니다." });
  let s = w.view(id).shares[0];
  assert.equal(s.stage, "failed");
  assert.deepEqual(s.failure, { reason: "claude가 멈췄습니다.", from: "talking" });
  assert.equal(s.leased, false);
  assert.deepEqual(s.messages.map((m) => m.text), ["Q1?", "답입니다."]);
  assert.throws(() => w.kitPlans.shareHeartbeat(w.links.bFe, H, s.id, lease.leaseId), (e) => e.code === "STATE" && e.state === "failed");
  assert.equal(w.kitPlans.shareNext(w.links.bFe, H), null);
  assert.equal(s.actions.retry, true);
  w.kitPlans.retryShare(w.pl, s.id, s.turn);
  s = w.view(id).shares[0];
  assert.deepEqual([s.stage, s.waitingOn, s.turn], ["talking", "office", 3]);
  const rec = w.kitPlans.shareNext(w.links.bFe, H).share;
  assert.equal(rec.cause, "retry");
  assert.equal(rec.input, null);
});

test("S1a, E1: a turn's earlier kit messages are kept in order before its last, each exact; an older Office's report still works", () => {
  const w = world();
  const id = w.running();
  const lease = w.kitPlans.shareNext(w.links.bFe, H);
  const report = (turn, r) => w.kitPlans.report(w.links.bFe, H, lease.share.shareId, lease.leaseId, turn, r);
  const line = "작은 작업(바로 진행): 버튼 없음 → 버튼 있음  \n";
  // What the Hub refuses leaves the share as it was.
  assert.throws(() => report(1, { stage: "failed", reason: "멈춤", before: [line] }), code("INVALID"), "never without the last message");
  assert.throws(() => report(1, { stage: "talking", message: "m", before: line }), code("INVALID"));
  assert.throws(() => report(1, { stage: "talking", message: "m", before: [line, " "] }), code("INVALID"), "no blank message");
  assert.throws(() => report(1, { stage: "talking", message: "m", before: Array(KIT_PLAN_LIMITS.kitBeforeMax + 1).fill("x") }), code("INVALID"));
  const half = "x".repeat(KIT_PLAN_LIMITS.kitBeforeBytes / 2);
  assert.throws(() => report(1, { stage: "talking", message: "m", before: [half, half, "x"] }), code("INVALID"), "past the bytes in all");
  assert.deepEqual(w.view(id).shares[0].messages, []);
  // An Office before S1a sends its last message only, as before.
  report(1, { stage: "talking", message: "Q1?", request: "/story 쿠폰" });
  w.kitPlans.send(w.pl, lease.share.shareId, 1, "진행하세요.");
  w.kitPlans.shareNext(w.links.bFe, H);
  report(2, { stage: "talking", before: [line, "테스트를 돌립니다."], message: "보고: 버튼을 넣었습니다." });
  assert.deepEqual(w.view(id).shares[0].messages.map((m) => [m.turn, m.author, m.kind, m.text]), [
    [1, "office", "request", "/story 쿠폰"],
    [1, "kit", "kit", "Q1?"],
    [2, "pl", "answer", "진행하세요."],
    [2, "kit", "kit", line],
    [2, "kit", "kit", "테스트를 돌립니다."],
    [2, "kit", "kit", "보고: 버튼을 넣었습니다."],
  ]);
  assert.deepEqual(w.events(id).filter((e) => e.kind === "kit_messages").map((e) => JSON.parse(e.detail)), [{ turn: 1, count: 1 }, { turn: 2, count: 3 }]);
});

test("the executor's Mac off: the lease ends and the Office takes it again when it is back (E9)", () => {
  const w = world();
  const id = w.running();
  const lease = w.kitPlans.shareNext(w.links.bFe, H);
  let s = w.view(id).shares[0];
  // The page reads the executor's Mac (HubStore.macBadge) by this id.
  assert.deepEqual([s.executor.id, s.executor.name, s.leased], [w.b.id, "B", true]);
  w.tick(KIT_PLAN_LIMITS.leaseMs);
  s = w.view(id).shares[0];
  assert.equal(s.leased, false);
  assert.throws(() => w.kitPlans.shareHeartbeat(w.links.bFe, H, s.id, lease.leaseId), code("KIT_GONE"));
  // B's Office comes back as a new instance: the share is its again, still on turn 1.
  const back = w.kitPlans.shareNext(w.links.bFe, H2);
  assert.notEqual(back.leaseId, lease.leaseId);
  assert.equal(back.share.turn, 1);
  assert.equal(w.view(id).shares[0].leased, true);
});

test("S5a, E5: a share waiting while the same executor's Office runs another plan's share of the repo names that plan", () => {
  const w = world();
  const a = w.running(false, "쿠폰 발급 <A>");
  w.tick(1);
  const b = w.running(false, "쿠폰 만료 알림");
  const first = (id, who) => w.view(id, who).shares[0];
  // Before any Office takes a share: nothing to wait behind.
  assert.equal(first(b).behind, null);
  // B's Office leases app-fe of the older plan; the newer plan's app-fe waits behind it, for every member.
  const lease = w.kitPlans.shareNext(w.links.bFe, H);
  assert.equal(lease.share.planId, a);
  assert.equal(first(a).behind, null, "the leased share waits on nothing");
  for (const who of [w.pl, w.b, w.c]) assert.deepEqual(first(b, who).behind, { planId: a, title: "쿠폰 발급 <A>" });
  assert.equal(w.view(b).shares[1].behind, null, "a share waiting for the plan's previous repo is not behind it");
  // While the older share waits on the PL the Office still holds it.
  w.kitPlans.report(w.links.bFe, H, lease.share.shareId, lease.leaseId, 1, { stage: "talking", message: "Q1?", request: "/story 쿠폰" });
  assert.deepEqual(first(b).behind, { planId: a, title: "쿠폰 발급 <A>" });
  // The lease ends (the Mac off): the share no longer waits behind it.
  w.tick(KIT_PLAN_LIMITS.leaseMs);
  assert.equal(first(b).behind, null);
  // Held again, then the older plan cancelled: its lease is gone and so is the line.
  w.kitPlans.shareNext(w.links.bFe, H2);
  assert.deepEqual(first(b).behind, { planId: a, title: "쿠폰 발급 <A>" });
  w.kitPlans.cancel({ member: w.pl }, a, w.view(a).revision);
  assert.equal(first(b).behind, null);
  assert.equal(w.kitPlans.shareNext(w.links.bFe, H2).share.planId, b, "the waiting share is the Office's next");
  assert.equal(first(b).behind, null);
});

test("S6c, E6: a share under way whose executor left the repo starts over on the repo's owner now at its next lease; the words said stay", () => {
  const w = world();
  for (const r of [w.be, w.fe]) w.store.removeOwner(w.admin, r, w.admin.id);
  w.store.addOwner(w.admin, w.fe, w.c.id);
  const id = w.running();
  const lease = w.kitPlans.shareNext(w.links.bFe, H);
  const report = (turn, r) => w.kitPlans.report(w.links.bFe, H, lease.share.shareId, lease.leaseId, turn, r);
  report(1, { stage: "talking", request: "/story 발급 버튼", message: "Q1. 버튼은 어디에?" });
  w.kitPlans.send(w.pl, lease.share.shareId, 1, "상단에.");
  w.kitPlans.shareNext(w.links.bFe, H);
  report(2, { stage: "plan", message: "계획입니다.", plan: PLAN_DOC });
  assert.equal(lease.share.restarts, 0);

  // B leaves app-fe: by D14 over the owners now (PL, C) C takes it; until then the PL's answers wait.
  w.store.removeOwner(w.admin, w.fe, w.b.id);
  let s = w.view(id).shares[0];
  assert.deepEqual(s.handover, { to: { id: w.c.id, name: "C", pl: false } });
  assert.deepEqual([s.executor.id, s.stage, s.waitingOn], [w.c.id, "plan", "office"], "it waits on C's Office, not on the PL");
  assert.deepEqual(s.actions, { send: false, approve: false, review: false, retry: false });
  assert.throws(() => w.kitPlans.approvePlan(w.pl, s.id, 2, s.plan.hash), code("STATE"));
  assert.throws(() => w.kitPlans.send(w.pl, s.id, 2, "하단에."), code("STATE"));
  assert.equal(w.kitPlans.myPlans(w.pl.id)[0].current.waitingOn, "office", "the board asks nothing of the PL");
  assert.equal(w.kitPlans.shareNext(w.links.plFe, H), null, "only the successor's Office takes it");
  assert.equal(w.view(id).shares[0].turn, 2);

  // C's Office: a fresh session from the request, its first lease (turn 3, start, no plan, restarts 1).
  const cFe = w.linkOf(w.c, w.fe);
  const next = w.kitPlans.shareNext(cFe, H2);
  const r = next.share;
  assert.deepEqual(
    [r.shareId, r.turn, r.cause, r.stage, r.work, r.input, r.planDoc, r.reviewDoc, r.restarts],
    [s.id, 3, "start", "starting", "turn", null, null, null, 1],
  );
  s = w.view(id).shares[0];
  assert.deepEqual([s.executor.id, s.stage, s.waitingOn, s.leased, s.handover, s.plan, s.approval], [w.c.id, "starting", "office", true, null, null, null]);
  assert.deepEqual(s.messages.map((m) => [m.author, m.kind, m.text, m.turn]), [
    ["office", "request", "/story 발급 버튼", 1],
    ["kit", "kit", "Q1. 버튼은 어디에?", 1],
    ["pl", "answer", "상단에.", 2],
    ["kit", "kit", "계획입니다.", 2],
    ["office", "handover", "담당이 바뀌어 C Office에서 처음부터 다시 시작합니다.", 3],
  ]);
  // B's Office no longer has it: its heartbeat and report are refused (its lease-lost path).
  assert.throws(() => w.kitPlans.shareHeartbeat(w.links.bFe, H, s.id, lease.leaseId), code("NOT_YOURS"));
  assert.throws(() => report(2, { stage: "talking", message: "x" }), code("NOT_YOURS"));
  assert.deepEqual(w.events(id).filter((e) => e.kind === "restarted").map((e) => JSON.parse(e.detail)), [{ repo: "app-fe", from: w.b.id, to: w.c.id }]);
  assert.equal(w.events(id).filter((e) => e.kind === "session_started").length, 2, "C's session is a new one");
  // The new session runs as any other.
  w.kitPlans.report(cFe, H2, s.id, next.leaseId, 3, { stage: "talking", request: "/story 발급 버튼", message: "Q1?" });
  assert.deepEqual([w.view(id).shares[0].stage, w.view(id).shares[0].actions.send], ["talking", true]);
  assert.equal(w.kitPlans.shareNext(cFe, H2).share.restarts, 1);
});

test("S6c, E6, S5a: the successor's Office keeping a lease that waits on its PL takes the share over at its heartbeat, then it waits behind that plan", () => {
  const w = world();
  for (const r of [w.be, w.fe]) w.store.removeOwner(w.admin, r, w.admin.id);
  // P1 (직접 수행): the PL's Office runs its app-fe and waits on the PL there, keeping the lease with heartbeats.
  const p1 = w.running(true, "쿠폰 발급 <A>");
  w.tick(1);
  const p2 = w.running(false, "쿠폰 만료 알림");
  const held = w.kitPlans.shareNext(w.links.plFe, H);
  assert.equal(held.share.planId, p1);
  w.kitPlans.report(w.links.plFe, H, held.share.shareId, held.leaseId, 1, { stage: "talking", request: "/story 발급 버튼", message: "Q1?" });
  assert.equal(w.kitPlans.shareHeartbeat(w.links.plFe, H, held.share.shareId, held.leaseId).work, "wait");
  // P2's app-fe under way with B, waiting on the PL.
  const lease = w.kitPlans.shareNext(w.links.bFe, H2);
  assert.equal(lease.share.planId, p2);
  w.kitPlans.report(w.links.bFe, H2, lease.share.shareId, lease.leaseId, 1, { stage: "talking", request: "/story 만료 알림", message: "Q1. 언제?" });

  // B leaves app-fe: the PL (its only owner now) takes it over. Until the PL's Office calls, it waits on that Office.
  w.store.removeOwner(w.admin, w.fe, w.b.id);
  const s2 = () => w.view(p2).shares[0];
  assert.deepEqual([s2().executor.id, s2().stage, s2().waitingOn, s2().behind], [w.pl.id, "talking", "office", null]);
  assert.deepEqual(s2().handover, { to: { id: w.pl.id, name: "PL", pl: true } });

  // The PL's Office only beats its P1 lease (it waits on the PL): that call takes P2's share over.
  const beat = w.kitPlans.shareHeartbeat(w.links.plFe, H, held.share.shareId, held.leaseId);
  assert.deepEqual([beat.turn, beat.waitingOn, beat.work], [1, "pl", "wait"], "its own lease is unchanged");
  const s = s2();
  assert.deepEqual(
    [s.executor.id, s.stage, s.turn, s.waitingOn, s.leased, s.handover],
    [w.pl.id, "starting", 2, "office", false, null],
  );
  const last = s.messages.at(-1);
  assert.deepEqual([last.author, last.kind, last.text, last.turn], ["office", "handover", "담당이 바뀌어 PL Office에서 처음부터 다시 시작합니다.", 2]);
  // Now it waits behind P1, whose share the same Office holds (S5a).
  for (const who of [w.pl, w.b, w.c]) assert.deepEqual(w.view(p2, who).shares[0].behind, { planId: p1, title: "쿠폰 발급 <A>" });
  assert.deepEqual(w.events(p2).filter((e) => e.kind === "restarted").map((e) => JSON.parse(e.detail)), [{ repo: "app-fe", from: w.b.id, to: w.pl.id }]);
  assert.throws(() => w.kitPlans.shareHeartbeat(w.links.bFe, H2, s.id, lease.leaseId), code("NOT_YOURS"));
  // Another beat moves nothing again.
  w.kitPlans.shareHeartbeat(w.links.plFe, H, held.share.shareId, held.leaseId);
  assert.deepEqual([s2().messages.length, s2().turn], [s.messages.length, 2]);
});

test("S6c, E7: no one owns the repo: the share says so; an owner set later takes it as in E6; a share not started only changes its executor", () => {
  const w = world();
  for (const r of [w.be, w.fe]) w.store.removeOwner(w.admin, r, w.admin.id);
  const id = w.running();
  const lease = w.kitPlans.shareNext(w.links.bFe, H);
  w.kitPlans.report(w.links.bFe, H, lease.share.shareId, lease.leaseId, 1, { stage: "talking", request: "/story", message: "Q1?" });
  // The PL leaves app-fe, then B leaves the team: no one owns app-fe.
  w.store.removeOwner(w.admin, w.fe, w.pl.id);
  w.store.revokeMember(w.admin, w.b.id);
  let s = w.view(id).shares[0];
  assert.deepEqual(s.handover, { to: null });
  assert.equal(s.executor.id, w.b.id, "the box still names who ran it");
  assert.deepEqual(s.actions, { send: false, approve: false, review: false, retry: false });
  assert.equal(w.kitPlans.shareNext(w.links.plFe, H), null);
  // An admin makes C an owner of app-fe: C's Office takes it and starts over.
  w.store.addOwner(w.admin, w.fe, w.c.id);
  assert.deepEqual(w.view(id).shares[0].handover, { to: { id: w.c.id, name: "C", pl: false } });
  const next = w.kitPlans.shareNext(w.linkOf(w.c, w.fe), H2);
  assert.deepEqual([next.share.turn, next.share.cause, next.share.restarts], [2, "start", 1]);
  s = w.view(id).shares[0];
  assert.deepEqual([s.executor.id, s.handover, s.messages.at(-1).text], [w.c.id, null, "담당이 바뀌어 C Office에서 처음부터 다시 시작합니다."]);

  // A share no Office has started (a new plan's first) whose executor left: shown with its new executor, nothing restarts.
  w.store.addOwner(w.admin, w.fe, w.pl.id);
  const other = w.running(false, "쿠폰 회수");
  assert.equal(w.view(other).shares[0].executor.id, w.c.id);
  w.store.removeOwner(w.admin, w.fe, w.c.id);
  const o = () => w.view(other).shares[0];
  assert.deepEqual([o().executor.id, o().handover, o().stage], [w.pl.id, null, "starting"]);
  const plFe = w.linkOf(w.pl, w.fe);
  w.kitPlans.shareNext(plFe, H);
  // The PL's Office also took over the first plan's app-fe (C left it), then holds one share of the repo at a time.
  assert.equal(w.view(id).shares[0].executor.id, w.pl.id);
  assert.deepEqual([o().executor.id, o().turn, o().messages.length], [w.pl.id, 1, 0]);
  assert.ok(w.events(other).some((e) => e.kind === "executor_changed" && JSON.parse(e.detail).to === w.pl.id));
  assert.ok(!w.events(other).some((e) => e.kind === "restarted"));
});

test("직접 수행: the PL's Office runs every share on the PL's links (E6)", () => {
  const w = world();
  const id = w.running(true);
  assert.deepEqual(w.view(id).shares.map((s) => [s.executor.name, s.executor.pl]), [["PL", true], ["PL", true]]);
  assert.equal(w.kitPlans.shareNext(w.links.bFe, H), null);
  assert.equal(w.kitPlans.shareNext(w.links.plFe, H).share.repo.name, "app-fe");
});

test("cancel: the PL or an admin stops the plan; the Office's heartbeat says cancelled", () => {
  const w = world();
  const id = w.running();
  const lease = w.kitPlans.shareNext(w.links.bFe, H);
  assert.throws(() => w.kitPlans.cancel({ member: w.b }, id, w.view(id).revision), code("FORBIDDEN"));
  w.kitPlans.cancel({ member: w.admin }, id, w.view(id).revision);
  const v = w.view(id);
  assert.equal(v.state, "cancelled");
  assert.deepEqual(v.shares.map((s) => s.stage), ["cancelled", "cancelled"]);
  assert.throws(() => w.kitPlans.shareHeartbeat(w.links.bFe, H, lease.share.shareId, lease.leaseId), (e) => e.code === "STATE" && e.state === "cancelled");
  assert.throws(() => w.kitPlans.send(w.pl, lease.share.shareId, 1, "x"), code("STATE"));
  assert.throws(() => w.kitPlans.cancel({ member: w.pl }, id, v.revision), code("STATE"));
});

/**
 * One share of a running plan through its final review to accepted on `link`'s Office, then its merge as `merge` says
 * (merged with PR number `pr`, failed, or none yet). Returns the lease, which the merge of a later retry uses.
 */
function acceptShare(w, link, merge, pr) {
  const l = w.kitPlans.shareNext(link, H);
  const report = (turn, r) => w.kitPlans.report(link, H, l.share.shareId, l.leaseId, turn, r);
  report(1, { stage: "review", message: "리뷰", plan: PLAN_DOC, review: REVIEW_DOC });
  w.kitPlans.review(w.pl, l.share.shareId, 1, "accept", null);
  report(2, { stage: "accepted", message: "수락", commit: SHA1 });
  if (merge === "merged") w.kitPlans.merged(link, H, l.share.shareId, l.leaseId, { kind: "merged", prUrl: `https://github.example.com/team/${l.share.repo.name}/pull/${pr}`, mergeCommit: SHA2 });
  if (merge === "failed") w.kitPlans.merged(link, H, l.share.shareId, l.leaseId, { kind: "failed", reason: "CI가 실패했습니다." });
  return l;
}

test("kit-plans-done-archive: a finished plan's time, the 완료 window and the archive, read from what is stored (E1, E2, E3, E4, E8, E9)", () => {
  const w = world();
  const ids = (list) => list.map((x) => x.id);
  const count = (table) => w.db.prepare(`SELECT COUNT(*) n FROM ${table}`).get().n;

  // A: both shares accepted and merged; the plan is done when app-be is accepted, finished when its merge lands.
  const a = w.running(false, "쿠폰 발급");
  acceptShare(w, w.links.bFe, "merged", 7);
  w.tick(1000);
  const beA = acceptShare(w, w.links.cBe, "none");
  const doneAt = w.tick(0);
  assert.equal(w.view(a).state, "done");
  // A merge still to report: finished at the done event, the repo without its PR yet.
  assert.deepEqual(w.kitPlans.recentPlans().map((x) => [x.id, x.finishedAt, x.repos.map((r) => r.prUrl === null)]), [[a, doneAt, [false, true]]]);
  w.tick(1000);
  w.kitPlans.merged(w.links.cBe, H, beA.share.shareId, beA.leaseId, { kind: "merged", prUrl: "https://github.example.com/team/app-be/pull/8", mergeCommit: SHA3 });
  const finishedA = w.tick(0);
  const [recentA] = w.kitPlans.recentPlans();
  assert.deepEqual(recentA, {
    id: a, kind: "kit", title: "쿠폰 발급", project: { id: w.projectId, name: "쿠폰 개편" }, pl: { id: w.pl.id, name: "PL" },
    state: "done", finishedAt: finishedA,
    repos: [
      { name: "app-fe", baseBranch: "develop", prUrl: "https://github.example.com/team/app-fe/pull/7" },
      { name: "app-be", baseBranch: "main", prUrl: "https://github.example.com/team/app-be/pull/8" },
    ],
  });
  assert.deepEqual(w.kitPlans.myPlans(w.pl.id), [], "a done plan still leaves the unfinished list");
  // 내 Story만 and /me: only the plans the member leads.
  assert.deepEqual(ids(w.kitPlans.recentPlans({ plMemberId: w.pl.id })), [a]);
  assert.deepEqual(w.kitPlans.recentPlans({ plMemberId: w.b.id }), []);

  // B: done with a failed merge stays on the board as today (F7, E4), in neither list, however long it waits.
  w.tick(1000);
  const b = w.running(false, "쿠폰 회수");
  acceptShare(w, w.links.bFe, "merged", 9);
  const beB = acceptShare(w, w.links.cBe, "failed");
  assert.equal(w.view(b).state, "done");
  assert.deepEqual(ids(w.kitPlans.projectPlans(w.projectId)), [b]);
  assert.deepEqual(ids(w.kitPlans.recentPlans()), [a]);

  // C: cancelled goes to the archive right away and never to the 완료 column (E8).
  w.tick(1000);
  const c = w.running(false, "쿠폰 만료");
  w.kitPlans.cancel({ member: w.pl }, c, w.view(c).revision);
  const cancelledAt = w.tick(0);
  assert.deepEqual(ids(w.kitPlans.recentPlans()), [a]);
  assert.deepEqual(w.kitPlans.archivedPlans().map((x) => [x.id, x.state, x.finishedAt, x.repos.map((r) => r.prUrl)]), [[c, "cancelled", cancelledAt, [null, null]]]);

  // The window: DONE_SHOWN_MS after it finished, A leaves the 완료 column for the archive (E2, E3).
  w.tick(finishedA + DONE_SHOWN_MS - 1 - w.tick(0));
  assert.deepEqual(ids(w.kitPlans.recentPlans()), [a]);
  w.tick(1);
  assert.deepEqual(w.kitPlans.recentPlans(), []);
  assert.deepEqual(w.kitPlans.archivedPlans().map((x) => [x.id, x.state]), [[c, "cancelled"], [a, "done"]], "the one that finished last first");
  assert.deepEqual(ids(w.kitPlans.projectPlans(w.projectId)), [b], "the failed merge is still on the board after 7 days (E4)");

  // B's merge done again a week later: it finished then, so it has its own 7 days in the 완료 column.
  w.kitPlans.retryShare(w.pl, beB.share.shareId, w.view(b).shares[1].turn);
  const again = w.kitPlans.shareNext(w.links.cBe, H);
  w.kitPlans.merged(w.links.cBe, H, again.share.shareId, again.leaseId, { kind: "merged", prUrl: "https://github.example.com/team/app-be/pull/10", mergeCommit: SHA3 });
  assert.deepEqual(w.kitPlans.recentPlans().map((x) => [x.id, x.finishedAt]), [[b, w.tick(0)]]);
  assert.deepEqual(w.kitPlans.projectPlans(w.projectId), []);

  // Nothing is moved or deleted (E6): reading leaves every record, and the archived plan's page reads as before.
  const before = ["hub_kit_plans", "hub_kit_shares", "hub_kit_messages", "hub_kit_plan_events"].map(count);
  w.kitPlans.recentPlans();
  w.kitPlans.archivedPlans();
  assert.deepEqual(["hub_kit_plans", "hub_kit_shares", "hub_kit_messages", "hub_kit_plan_events"].map(count), before);
  assert.equal(w.view(a).shares[1].merge.prUrl, "https://github.example.com/team/app-be/pull/8");
});

test("kit-plans-done-archive: the board's per-project archive counts equal the archive lists' lengths (E2, E3, E7, E8)", () => {
  const w = world();
  const plBe = w.links.plBe;
  const { projectId: other } = w.board.createProject(plBe, "포인트", [{ repoId: w.be, baseBranch: "main" }]);
  w.board.createProject(plBe, "빈 프로젝트", [{ repoId: w.fe, baseBranch: "main" }]);
  let key = 0;
  /** An old-way Story in `projectId` through its Task, its verify and 완료. */
  const doneStory = (projectId) => {
    const pub = w.board.publishStory(plBe, {
      projectId, title: "옛 Story", body: "# Story", risk: "normal", key: `k${++key}`,
      graph: { nodes: [w.node("api", w.be, ["src/api.ts"])], edges: [] }, storyVerify: [{ repoId: w.be, checks: [w.check] }],
    });
    w.board.openStory(plBe, pub.storyId);
    const l = w.linkOf(w.c, w.be);
    const t = w.board.claimNext(l);
    w.board.mergeLock(l, t.taskId, t.claimId);
    w.board.reportMerged(l, t.taskId, t.claimId, { prUrl: "https://github.example.com/team/app-be/pull/1", mergeCommit: SHA1, summary: "s", assumptions: [] });
    const v = w.board.claimVerify(plBe, pub.storyId);
    w.board.reportVerify(plBe, v.taskId, v.claimId, { passed: true, summary: "전부 통과" });
    w.board.completeStory(plBe, pub.storyId);
  };
  const cancelled = (projectId) => {
    const id = w.kitPlans.createPlan(w.pl, { projectId, title: "취소", intent: "취소할 일", direct: false }).planId;
    w.kitPlans.cancel({ member: w.pl }, id, w.view(id).revision);
  };
  const doneKit = (merge) => {
    const id = w.running(false, "kit");
    acceptShare(w, w.links.bFe, "merged", 1);
    acceptShare(w, w.links.cBe, merge, 2);
    assert.equal(w.view(id).state, "done");
  };
  const fromLists = () => {
    const n = new Map();
    for (const x of [...w.board.archivedStories(), ...w.kitPlans.archivedPlans()]) n.set(x.project.id, (n.get(x.project.id) ?? 0) + 1);
    return n;
  };
  const counted = () => {
    const n = new Map();
    for (const m of [w.board.archivedStoryCounts(), w.kitPlans.archivedCounts()]) for (const [id, k] of m) n.set(id, (n.get(id) ?? 0) + k);
    return n;
  };
  const sorted = (m) => [...m].sort(([a], [b]) => a.localeCompare(b));
  const same = (expected, label) => {
    assert.deepEqual(sorted(counted()), sorted(fromLists()), label);
    assert.deepEqual(sorted(counted()), sorted(new Map(expected)), label);
  };
  const count = (table) => w.db.prepare(`SELECT COUNT(*) n FROM ${table}`).get().n;
  const tables = ["hub_kit_plans", "hub_kit_shares", "hub_kit_plan_events", "hub_stories", "hub_story_tasks", "hub_task_events"];

  same([], "nothing finished yet");
  // Old: a done kit plan and old-way Stories in both projects.
  doneKit("merged");
  doneStory(w.projectId);
  doneStory(other);
  const oldAt = w.tick(0);
  w.tick(DONE_SHOWN_MS - 1);
  // Recent: a done kit plan, a cancelled one in each project, a Story, and a done plan with a failed merge (never counted).
  doneKit("merged");
  cancelled(w.projectId);
  cancelled(other);
  doneStory(w.projectId);
  doneKit("failed");
  same([[w.projectId, 1], [other, 1]], "a cancelled plan counts at once; the old ones not until 7 days");
  w.tick(oldAt + DONE_SHOWN_MS - w.tick(0));
  same([[w.projectId, 3], [other, 2]], "at exactly 7 days the old plan and Stories count");
  w.tick(DONE_SHOWN_MS);
  const before = tables.map(count);
  same([[w.projectId, 5], [other, 2]], "a week later the recent plan and Story count too, the failed merge never");
  assert.deepEqual(tables.map(count), before, "counting stores nothing");
});

test("kitVerdictText speaks the kit's words", () => {
  assert.equal(kitVerdictText("accept", ""), "수락");
  assert.equal(kitVerdictText("fix", "글자"), "고쳐서 수락: 글자");
  assert.equal(kitVerdictText("redirect", "E2"), "방향이 다름: E2");
});

test("link API: the kit plan routes over a real Hub, with STATE naming the stage; absent without kit plans", async (t) => {
  let now = Date.now();
  const kit = { current: () => K1 };
  let kitPlans;
  const hub = await startTestHub(t, { now: () => now, kitPlans: (db, board, clock) => (kitPlans = new KitPlanBoard(db, board, kit, clock)) });
  const { store, board } = hub;
  const admin = store.acceptInvite(store.bootstrapAdmin(), "mac").member;
  const join = (name) => store.acceptInvite(store.createInvite(admin, name), name).member;
  const pl = join("PL"), b = join("B");
  const fe = store.addRepo(admin, "app-fe", "git@github.example.com:team/app-fe.git");
  for (const m of [pl, b]) store.addOwner(admin, fe, m.id);
  const tokens = new Map();
  const tokenOf = (m) => {
    if (!tokens.has(m.id)) tokens.set(m.id, store.pair(store.createLinkCode(m, fe), "https://github.example.com/team/app-fe").token);
    return tokens.get(m.id);
  };
  const { projectId } = board.createProject(store.link(tokenOf(pl)), "쿠폰", [{ repoId: fe, baseBranch: "main" }]);
  const post = (m, route, body) => hub.api("POST", `/api/link/story/${route}`, { token: tokenOf(m), protocol: "3", body });
  const id = kitPlans.createPlan(pl, { projectId, title: "쿠폰", intent: "발급", direct: false }).planId;

  const split = await post(pl, "kit-split-next", { holder: H });
  assert.equal(split.status, 200);
  assert.equal(split.json.lease.plan.id, id);
  assert.equal((await post(pl, "kit-split-next", { holder: 7 })).status, 400);
  const res = await post(pl, "kit-split-result", {
    holder: H, planId: id, leaseId: split.json.lease.leaseId, revision: split.json.lease.revision,
    result: { kind: "proposal", shares: [{ repoId: fe, text: "발급 버튼" }] },
  });
  assert.equal(res.status, 200);
  kitPlans.confirmSplit(pl, id, kitPlans.plan({ member: pl }, id).revision, [{ repoId: fe, text: "발급 버튼" }]);

  assert.deepEqual((await post(pl, "kit-share-next", { holder: H })).json, { lease: null });
  const share = (await post(b, "kit-share-next", { holder: H })).json.lease;
  assert.equal(share.share.repo.name, "app-fe");
  const beat = await post(b, "kit-share-heartbeat", { holder: H, shareId: share.share.shareId, leaseId: share.leaseId });
  assert.deepEqual(beat.json, { ok: true, turn: 1, waitingOn: "office", work: "turn" });
  const rep = await post(b, "kit-share-report", {
    holder: H, shareId: share.share.shareId, leaseId: share.leaseId, turn: 1, report: { stage: "talking", message: "안녕하세요" },
  });
  assert.equal(rep.status, 200);
  assert.equal(kitPlans.plan({ member: pl }, id).shares[0].messages[0].text, "안녕하세요");
  const early = await post(b, "kit-share-progress", { holder: H, shareId: share.share.shareId, leaseId: share.leaseId, turn: 1, stage: "building" });
  assert.deepEqual([early.status, early.json.error], [409, "STATE"], "the PL has the turn");
  kitPlans.send(pl, share.share.shareId, 1, "진행하세요");
  const building = await post(b, "kit-share-progress", { holder: H, shareId: share.share.shareId, leaseId: share.leaseId, turn: 2, stage: "building" });
  assert.deepEqual([building.status, building.json], [200, { ok: true, stage: "building" }]);
  assert.equal(kitPlans.plan({ member: pl }, id).shares[0].stage, "building");
  kitPlans.cancel({ member: pl }, id, kitPlans.plan({ member: pl }, id).revision);
  const stopped = await post(b, "kit-share-heartbeat", { holder: H, shareId: share.share.shareId, leaseId: share.leaseId });
  assert.equal(stopped.status, 409);
  assert.deepEqual([stopped.json.error, stopped.json.state], ["STATE", "cancelled"]);

  const bare = await startTestHub(t, {});
  const m = bare.store.acceptInvite(bare.store.bootstrapAdmin(), "mac").member;
  const r = bare.store.addRepo(m, "app-x", "git@github.example.com:team/app-x.git");
  const token = bare.store.pair(bare.store.createLinkCode(m, r), "https://github.example.com/team/app-x").token;
  const none = await bare.api("POST", "/api/link/story/kit-share-next", { token, protocol: "3", body: { holder: H } });
  assert.equal(none.status, 404);
});
