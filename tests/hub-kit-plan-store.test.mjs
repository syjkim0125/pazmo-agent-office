import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { setup } from "./hub-story-fixture.mjs";
import { startTestHub } from "./hub-fixture.mjs";
import { KitPlanBoard } from "../src/hub/kit-plan-store.ts";
import { DONE_SHOWN_MS } from "../src/hub/story-store.ts";
import { KIT_PLAN_CHANGED, KIT_PLAN_LIMITS, kitVerdictText } from "../src/hub/kit-plan-protocol.ts";
import { repoSplitPacket } from "../src/runners/repo-split.ts";
import { EXISTING_ISSUE_INVALID, EXISTING_ISSUE_OFF } from "../src/hub/tracker-protocol.ts";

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

  // A share no one has taken yet (a new plan's first; C's Mac is not on): shown with who would take it, nothing restarts.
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
  // share-pool-distribution D1: it was never C's; the PL's Office asking for app-fe is given it (D8).
  assert.deepEqual(w.events(other).filter((e) => e.kind === "share_assigned").map((e) => JSON.parse(e.detail)), [
    { repo: "app-fe", executor: w.pl.id, held: 1, reason: "least", cause: "start" },
  ]);
  assert.ok(!w.events(other).some((e) => e.kind === "restarted" || e.kind === "executor_changed"));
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

/** Pairs a Mac for `member` the way `mac connect` does (start, allow, first poll); its links are minted from it. */
function pairMac(store, member, name) {
  const { deviceCode, userCode } = store.startMac(name);
  store.approveMac(member, userCode);
  const poll = store.pollMac(deviceCode);
  assert.equal(poll.state, "approved");
  const auth = store.mac(poll.macToken);
  return { id: poll.macId, name, token: (repo) => store.macLink(auth, repo).token };
}
const MAC_NAME = "지수 <b>MacBook</b>";
const NOT_YOUR_MAC = "이 Mac은 지금 연결된 내 Mac이 아닙니다. 지금 연결된 Mac에서 다시 실행하세요.";
const CREATE_FORBIDDEN = "프로젝트의 모든 레포 담당자만 새 Story를 만들 수 있습니다.";
const NO_KIT = "아직 kit를 받지 못했습니다. 허브가 kit 저장소를 확인하면 새 Story를 시작할 수 있습니다.";

/**
 * mac-upload-starts-kit-plan: the story fixture with a kit plan board and the PL's Mac, whose link to app-be the PL's
 * claude starts plans through. B and C keep their connection-string links.
 */
function macWorld() {
  const ctx = setup();
  const kit = { now: K1, current: () => kit.now };
  const kitPlans = new KitPlanBoard(ctx.db, ctx.board, kit, () => ctx.tick(0));
  const { projectId } = ctx.board.createProject({ member: ctx.pl }, "쿠폰 개편", [{ repoId: ctx.be, baseBranch: "main" }, { repoId: ctx.fe, baseBranch: "develop" }]);
  const mac = pairMac(ctx.store, ctx.pl, MAC_NAME);
  const plBe = ctx.store.link(mac.token(ctx.be));
  const links = { plBe, bFe: ctx.linkOf(ctx.b, ctx.fe), cBe: ctx.linkOf(ctx.c, ctx.be) };
  const input = (o = {}) => ({ projectId, title: "쿠폰 발급", intent: "쿠폰을 한 번에 발급하고 싶어요.", direct: false, ...o });
  const start = (o = {}, link = plBe, current = ctx.store.currentMac(ctx.pl.id)) => kitPlans.startFromMac(link, current, input(o));
  const view = (id, who = ctx.pl) => kitPlans.plan({ member: who }, id);
  const split = (id, shares = [{ repoId: ctx.be, text: "발급 API" }, { repoId: ctx.fe, text: "발급 버튼" }]) => {
    const lease = kitPlans.splitNext(plBe, H);
    assert.equal(lease.plan.id, id);
    return kitPlans.splitResult(plBe, H, id, lease.leaseId, lease.revision, { kind: "proposal", shares });
  };
  const plans = () => ctx.db.prepare("SELECT COUNT(*) n FROM hub_kit_plans").get().n;
  const events = (id) => ctx.db.prepare("SELECT kind,member_id,detail FROM hub_kit_plan_events WHERE plan_id=? ORDER BY id").all(id).map((e) => ({ ...e }));
  return { ...ctx, kit, kitPlans, projectId, mac, links, input, start, view, split, plans, events };
}

test("H1 (가), E1: the PL's claude starts a kit plan through the current Mac's link; it keeps the Mac's name and says so in its created event (S3)", () => {
  const w = macWorld();
  const started = w.start();
  assert.deepEqual(Object.keys(started).sort(), ["already", "planId", "title"]);
  assert.equal(started.already, false);
  assert.equal(started.title, "쿠폰 발급");
  const v = w.view(started.planId);
  assert.equal(v.state, "splitting");
  assert.equal(v.intent, "쿠폰을 한 번에 발급하고 싶어요.");
  assert.equal(v.direct, false);
  assert.deepEqual(v.kit, K1);
  assert.equal(v.macName, MAC_NAME);
  assert.equal(w.view(started.planId, w.b).macName, MAC_NAME, "every member sees where it started");
  assert.deepEqual(w.kitPlans.myPlans(w.pl.id).map((c) => [c.id, c.macName]), [[started.planId, MAC_NAME]]);
  assert.deepEqual(w.kitPlans.projectPlans(w.projectId).map((c) => c.macName), [MAC_NAME]);
  const [created] = w.events(started.planId);
  assert.equal(created.kind, "created");
  assert.equal(created.member_id, w.pl.id);
  assert.deepEqual(JSON.parse(created.detail), { direct: false, kitVersion: K1.version, kitCommit: K1.commit, source: "mac", mac: MAC_NAME });
  // A plan started on the web's 새 Story says web and has no Mac.
  const web = w.kitPlans.createPlan(w.pl, w.input({ title: "웹 기획" })).planId;
  assert.equal(w.view(web).macName, null);
  assert.deepEqual(JSON.parse(w.events(web)[0].detail), { direct: false, kitVersion: K1.version, kitCommit: K1.commit, source: "web" });
  // 직접 수행 (E2): every repo's Office is the PL's.
  const direct = w.start({ direct: true });
  assert.equal(direct.already, false);
  assert.equal(w.view(direct.planId).direct, true);
  assert.deepEqual(w.view(direct.planId).choices.map((c) => [c.executor.name, c.executor.pl]), [["PL", true], ["PL", true]]);
});

test("H1 (가), E4, E6: no plan from a link the current Mac did not mint, from a member who does not own every repo, or without a kit; the Hub's sentences", () => {
  const w = macWorld();
  const notYourMac = { code: "NOT_YOUR_MAC", status: 403, message: NOT_YOUR_MAC };
  // A connection-string link has no Mac; the Mac rule comes before any field.
  const byString = w.linkOf(w.pl, w.fe);
  assert.equal(byString.macId, null);
  assert.throws(() => w.kitPlans.startFromMac(byString, w.store.currentMac(w.pl.id), {}), notYourMac);
  assert.throws(() => w.start({}, w.links.plBe, null), notYourMac);
  // A live Mac that is not the member's newest (old data from before Macs replaced each other).
  assert.throws(() => w.start({}, w.links.plBe, { id: "newer", name: "새 Mac" }), notYourMac);
  // B owns app-fe only: B's own current Mac does not make B the project's PL.
  const bMac = pairMac(w.store, w.b, "B Mac");
  const bLink = w.store.link(w.store.pair(w.store.createLinkCode(w.b, w.fe), "https://github.example.com/team/app-fe").token);
  assert.equal(bLink.macId, null);
  w.store.revokeLink(w.b, bLink.id);
  const bFe = w.store.link(bMac.token(w.fe));
  assert.throws(() => w.start({}, bFe, w.store.currentMac(w.b.id)), { code: "FORBIDDEN", status: 403, message: CREATE_FORBIDDEN });
  // No kit accepted yet.
  w.kit.now = null;
  assert.throws(() => w.start(), { code: "NO_KIT", status: 409, message: NO_KIT });
  w.kit.now = K1;
  assert.throws(() => w.start({ projectId: "00000000-0000-4000-8000-000000000000" }), code("NOT_FOUND"));
  assert.throws(() => w.start({ direct: "yes" }), code("INVALID"));
  assert.throws(() => w.start({ title: 7 }), code("INVALID"));
  assert.throws(() => w.start({ intent: " \n " }), code("INVALID"));
  assert.throws(() => w.start({ intent: "가".repeat(KIT_PLAN_LIMITS.intentBytes) }), (e) => e.code === "INVALID" && /64KB/.test(e.message));
  assert.equal(w.plans(), 0, "no refusal left a plan");
  assert.equal(w.db.prepare("SELECT COUNT(*) n FROM hub_kit_plan_macs").get().n, 0);
});

test("E5: the same request sent again answers the first plan; a cancelled one does not count; another text, title or 직접 수행 is another plan", () => {
  const w = macWorld();
  const first = w.start();
  const again = w.start();
  assert.deepEqual(again, { planId: first.planId, title: "쿠폰 발급", already: true });
  // The same request as the Hub keeps it: the title's spaces and the text's line ends do not make it another one.
  assert.equal(w.start({ title: " 쿠폰 발급 ", intent: "쿠폰을 한 번에 발급하고 싶어요.\r\n" }).planId, first.planId);
  assert.equal(w.plans(), 1);
  assert.equal(w.events(first.planId).filter((e) => e.kind === "created").length, 1);
  // A resend while the plan runs still answers it.
  w.split(first.planId);
  assert.equal(w.start().planId, first.planId);
  const others = [w.start({ intent: "다른 일" }), w.start({ title: "다른 제목" }), w.start({ direct: true })];
  assert.equal(new Set([first.planId, ...others.map((o) => o.planId)]).size, 4);
  assert.ok(others.every((o) => o.already === false));
  // A web plan with the same words is not a resend.
  const web = w.kitPlans.createPlan(w.pl, w.input({ title: "웹에서 먼저" })).planId;
  assert.notEqual(w.start({ title: "웹에서 먼저" }).planId, web);
  // Cancelled: the same request starts a new plan, and a resend of that answers the new one.
  w.kitPlans.cancel({ member: w.pl }, first.planId, w.view(first.planId).revision);
  const fresh = w.start();
  assert.equal(fresh.already, false);
  assert.notEqual(fresh.planId, first.planId);
  assert.deepEqual(w.start(), { planId: fresh.planId, title: "쿠폰 발급", already: true });
  // From the PL's next Mac too: the request is the PL's, whichever Mac sends it again.
  const next = pairMac(w.store, w.pl, "새 Mac");
  assert.equal(w.store.link(w.mac.token(w.be)), null, "the old Mac's links stopped");
  assert.equal(w.start({}, w.store.link(next.token(w.be)), w.store.currentMac(w.pl.id)).planId, fresh.planId);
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

test("S1, E7: a Mac plan starts its first share as soon as the PL Office's split arrives, in the proposed order; a web plan waits for 이대로 시작", () => {
  const w = macWorld();
  const id = w.start().planId;
  const result = w.split(id);
  const v = w.view(id);
  assert.equal(result.revision, v.revision, "the Office learns the plan's revision");
  assert.equal(v.state, "running");
  assert.deepEqual(v.proposal, [{ repoId: w.be, text: "발급 API" }, { repoId: w.fe, text: "발급 버튼" }]);
  assert.deepEqual(
    v.shares.map((s) => [s.position, s.repo.name, s.text, s.stage, s.turn, s.waitingOn, s.executor.name]),
    [[1, "app-be", "발급 API", "starting", 1, "office", "C"], [2, "app-fe", "발급 버튼", "waiting", 0, null, "B"]],
  );
  assert.deepEqual(v.actions, { confirm: false, retry: false, cancel: true });
  // Nobody pressed 이대로 시작: the Hub started it, with no member on the event. C's Mac is not on, so app-be waits for
  // an owner (share-pool-distribution E6) until C's Office asks for it.
  assert.deepEqual(w.events(id).map((e) => [e.kind, e.member_id, e.detail]).slice(1), [
    ["split_leased", w.pl.id, H], ["proposal", w.pl.id, null], ["split_started", null, "app-be,app-fe"],
    ["share_unassigned_wait", null, JSON.stringify({ repo: "app-be", reason: "off" })],
  ]);
  assert.throws(() => w.kitPlans.confirmSplit(w.pl, id, v.revision, [{ repoId: w.fe, text: "x" }]), code("STATE"));
  // The first share's executor's Office takes it.
  assert.equal(w.kitPlans.shareNext(w.links.cBe, H).share.repo.name, "app-be");
  // 직접 수행 (E2): every share on the PL's Office.
  const direct = w.start({ direct: true }).planId;
  w.split(direct, [{ repoId: w.fe, text: "발급 버튼" }]);
  assert.deepEqual(w.view(direct).shares.map((s) => [s.repo.name, s.stage, s.executor.name, s.executor.pl]), [["app-fe", "starting", "PL", true]]);
  // A web plan waits at 나누기 확인 as before.
  const web = w.kitPlans.createPlan(w.pl, w.input({ title: "웹 기획" })).planId;
  w.split(web);
  assert.equal(w.view(web).state, "proposed");
  assert.deepEqual(w.view(web).shares, []);
  assert.equal(w.view(web).actions.confirm, true);
  assert.equal(w.events(web).some((e) => e.kind === "split_started"), false);
});

test("S1: a Mac plan whose proposal names a repo the PL no longer owns waits for the PL's 이대로 시작, which says why", () => {
  const w = macWorld();
  const id = w.start().planId;
  w.store.removeOwner(w.admin, w.fe, w.pl.id);
  w.split(id);
  const v = w.view(id);
  assert.equal(v.state, "proposed");
  assert.deepEqual(v.shares, []);
  assert.equal(v.actions.confirm, true);
  assert.throws(
    () => w.kitPlans.confirmSplit(w.pl, id, v.revision, [{ repoId: w.be, text: "발급 API" }, { repoId: w.fe, text: "발급 버튼" }]),
    (e) => e.code === "FORBIDDEN" && /레포 app-fe: PL이 담당자가 아닌 레포는 넣을 수 없습니다/.test(e.message),
  );
  w.kitPlans.confirmSplit(w.pl, id, v.revision, [{ repoId: w.be, text: "발급 API" }]);
  assert.equal(w.view(id).state, "running");
  assert.deepEqual(w.events(id).filter((e) => e.kind === "split_confirmed" || e.kind === "split_started").map((e) => [e.kind, e.member_id]), [["split_confirmed", w.pl.id]]);
});

test("link API: kit-plan-start from the PL's current Mac; projects say where the member may start one (E3); a replaced Mac's link is NOT_YOUR_MAC (E4); absent without kit plans", async (t) => {
  const kit = { now: K1, current: () => kit.now };
  let kitPlans;
  const hub = await startTestHub(t, { kitPlans: (db, board, clock) => (kitPlans = new KitPlanBoard(db, board, kit, clock)) });
  const { store, board } = hub;
  const admin = store.acceptInvite(store.bootstrapAdmin(), "mac").member;
  const join = (name) => store.acceptInvite(store.createInvite(admin, name), name).member;
  const pl = join("PL"), b = join("B");
  const be = store.addRepo(admin, "app-be", "git@github.example.com:team/app-be.git");
  const fe = store.addRepo(admin, "app-fe", "git@github.example.com:team/app-fe.git");
  for (const [m, r] of [[pl, be], [pl, fe], [b, fe]]) store.addOwner(admin, r, m.id);
  const { projectId } = board.createProject({ member: pl }, "쿠폰 개편", [{ repoId: be, baseBranch: "main" }, { repoId: fe, baseBranch: "develop" }]);
  const { projectId: feOnly } = board.createProject({ member: b }, "버튼", [{ repoId: fe, baseBranch: "main" }]);
  const mac = pairMac(store, pl, MAC_NAME);
  const token = mac.token(be);
  const bToken = store.pair(store.createLinkCode(b, fe), "https://github.example.com/team/app-fe").token;
  const start = (tk, body, protocol = "3") => hub.api("POST", "/api/link/story/kit-plan-start", { token: tk, protocol, body });
  const body = (o = {}) => ({ projectId, title: "쿠폰 발급", intent: "쿠폰을 한 번에 발급하고 싶어요.", direct: false, ...o });

  const listed = async (tk) => (await hub.api("GET", "/api/link/story/projects", { token: tk, protocol: "3" })).json.projects.map((p) => [p.name, p.canPlan]);
  assert.deepEqual(await listed(token), [["버튼", true], ["쿠폰 개편", true]]);
  assert.deepEqual(await listed(bToken), [["버튼", true], ["쿠폰 개편", false]]);

  const res = await start(token, body());
  assert.equal(res.status, 200, res.text);
  assert.deepEqual(res.json, { planId: res.json.planId, title: "쿠폰 발급", already: false, path: `/plans/${res.json.planId}` });
  assert.equal(kitPlans.plan({ member: pl }, res.json.planId).macName, MAC_NAME);
  const again = await start(token, body());
  assert.deepEqual(again.json, { ...res.json, already: true });
  assert.deepEqual([(await start(token, body({ direct: "no" }))).status, (await start(token, body({ direct: "no" }))).json.error], [400, "INVALID"]);
  assert.equal((await start(token, body(), "2")).status, 426);
  // B's connection-string link: not a Mac.
  const byString = await start(bToken, body({ projectId: feOnly }));
  assert.deepEqual([byString.status, byString.json], [403, { error: "NOT_YOUR_MAC", message: NOT_YOUR_MAC }]);
  // B's own Mac: not the owner of every repo of the project.
  store.revokeLink(b, store.link(bToken).id);
  const bMacToken = pairMac(store, b, "B Mac").token(fe);
  const notOwner = await start(bMacToken, body());
  assert.deepEqual([notOwner.status, notOwner.json], [403, { error: "FORBIDDEN", message: CREATE_FORBIDDEN }]);
  assert.equal((await start(bMacToken, body({ projectId: feOnly }))).status, 200, "B owns every repo of 버튼");
  kit.now = null;
  const noKit = await start(token, body({ title: "kit 없음" }));
  assert.deepEqual([noKit.status, noKit.json], [409, { error: "NO_KIT", message: NO_KIT }]);
  kit.now = K1;
  // The PL connects another Mac: the old Mac's link is told so, before any field is read; any other dead link is a 401.
  const next = pairMac(store, pl, "새 Mac");
  const old = await start(token, {});
  assert.deepEqual([old.status, old.json], [403, { error: "NOT_YOUR_MAC", message: NOT_YOUR_MAC }]);
  assert.equal((await hub.api("GET", "/api/link/story/projects", { token, protocol: "3" })).status, 401);
  assert.equal((await start("x".repeat(43), {})).status, 401);
  assert.equal((await start(next.token(be), body())).json.planId, res.json.planId, "the same request from the new Mac");

  const bare = await startTestHub(t, {});
  const m = bare.store.acceptInvite(bare.store.bootstrapAdmin(), "mac").member;
  const r = bare.store.addRepo(m, "app-x", "git@github.example.com:team/app-x.git");
  const bareToken = bare.store.pair(bare.store.createLinkCode(m, r), "https://github.example.com/team/app-x").token;
  bare.board.createProject({ member: m }, "x", [{ repoId: r, baseBranch: "main" }]);
  assert.equal((await bare.api("POST", "/api/link/story/kit-plan-start", { token: bareToken, protocol: "3", body: {} })).status, 404);
  const [project] = (await bare.api("GET", "/api/link/story/projects", { token: bareToken, protocol: "3" })).json.projects;
  assert.equal("canPlan" in project, false, "a Hub that cannot start a plan from a Mac does not say canPlan");
});

/** B's Mac, linked to app-fe in place of B's connection-string link (a repo is linked one way at a time). */
function bMacLink(w) {
  w.store.revokeLink(w.b, w.links.bFe.id);
  return w.store.link(pairMac(w.store, w.b, "B Mac").token(w.fe));
}
/** A Mac plan running its first share (app-be, run by C's Office). */
function macRunning(w, o = {}) {
  const id = w.start(o).planId;
  w.split(id);
  const lease = w.kitPlans.shareNext(w.links.cBe, H);
  const report = (turn, r) => w.kitPlans.report(w.links.cBe, H, lease.share.shareId, lease.leaseId, turn, r);
  return { id, shareId: lease.share.shareId, report };
}
/** The PL's claude: the plans and the three replies through the PL's current Mac's link to app-be. */
const claude = (w, link = w.links.plBe, mac = w.store.currentMac(link.member.id)) => ({
  plans: () => w.kitPlans.macPlans(link, mac),
  send: (shareId, turn, text) => w.kitPlans.sendFromMac(link, mac, { shareId, turn, text }),
  approve: (shareId, turn, hash) => w.kitPlans.approveFromMac(link, mac, { shareId, turn, hash }),
  review: (shareId, turn, verdict, note) => w.kitPlans.reviewFromMac(link, mac, { shareId, turn, verdict, note }),
});
const CHANGED_HERE = { message: KIT_PLAN_CHANGED };

test("H3 (가), E10: the PL's claude reads the PL's plans as their board cards say them, and what waits on the PL: the kit's words of the turn, the plan to approve, the final review", () => {
  const w = macWorld();
  const pl = claude(w);
  assert.deepEqual(pl.plans(), [], "no plan yet");
  const run = macRunning(w);
  // The Office has the turn: the plan says so, nothing waits on the PL.
  let [p] = pl.plans();
  assert.deepEqual([p.id, p.title, p.state, p.direct, p.macName, p.project.name, p.waiting], [run.id, "쿠폰 발급", "running", false, MAC_NAME, "쿠폰 개편", []]);
  assert.deepEqual([p.current.repoName, p.current.stage], ["app-be", "starting"]);
  // Turn 1: the kit's words of the turn, in order and exact; the Office's request is not the kit's.
  run.report(1, { stage: "talking", request: "/story 쿠폰", before: ["크기: 중간\n"], message: "  Q1. 쿠폰은 몇 번 쓰나요?  " });
  [p] = pl.plans();
  assert.deepEqual(p.waiting, [{
    shareId: run.shareId, position: 1, repo: "app-be", turn: 1, stage: "talking",
    actions: { send: true, approve: false, review: false }, messages: ["크기: 중간\n", "  Q1. 쿠폰은 몇 번 쓰나요?  "], plan: null, review: null,
  }]);
  // A web plan waiting at 나누기 확인 waits on the web's 이대로 시작, not on a word (E6); the latest changed comes first.
  w.tick(1000);
  const web = w.kitPlans.createPlan(w.pl, w.input({ title: "웹 기획" })).planId;
  w.split(web);
  assert.deepEqual(pl.plans().map((x) => [x.id, x.state, x.waiting.length]), [[web, "proposed", 0], [run.id, "running", 1]]);
  // Turn 2: the plan waits for 계획 승인, with the hash it sends back; only the kit's words of this turn.
  pl.send(run.shareId, 1, "한 번만 씁니다.");
  run.report(2, { stage: "plan", message: "계획을 썼습니다.", plan: PLAN_DOC });
  let wait = pl.plans().find((x) => x.id === run.id).waiting[0];
  assert.deepEqual([wait.turn, wait.stage, wait.actions, wait.messages], [2, "plan", { send: true, approve: true, review: false }, ["계획을 썼습니다."]]);
  assert.deepEqual(wait.plan, { ...PLAN_DOC, hash: sha256(PLAN_DOC.text) });
  pl.approve(run.shareId, 2, wait.plan.hash);
  assert.deepEqual(pl.plans().find((x) => x.id === run.id).waiting, [], "the kit builds");
  // The final review: its text, and only the three calls.
  run.report(3, { stage: "review", message: "최종 리뷰입니다.", review: REVIEW_DOC });
  wait = pl.plans().find((x) => x.id === run.id).waiting[0];
  assert.deepEqual([wait.stage, wait.actions, wait.plan, wait.review], ["review", { send: false, approve: false, review: true }, null, REVIEW_DOC]);
  // Finished plans are not listed; another member reads only their own plans.
  w.kitPlans.cancel({ member: w.pl }, web, w.view(web).revision);
  assert.deepEqual(pl.plans().map((x) => x.id), [run.id]);
  assert.deepEqual(claude(w, bMacLink(w)).plans(), []);
  // H3 (가): only the PL's current Mac reads them.
  const notYourMac = { code: "NOT_YOUR_MAC", status: 403, message: NOT_YOUR_MAC };
  assert.throws(() => claude(w, w.linkOf(w.pl, w.fe)).plans(), notYourMac, "a connection-string link");
  assert.throws(() => claude(w, w.links.plBe, null).plans(), notYourMac);
});

test("H3 (가), E11, E12: the PL's answer, 계획 승인 and final review from the conversation go as the web's do, recorded with the Mac; a web word names none", () => {
  const w = macWorld();
  const pl = claude(w);
  const run = macRunning(w);
  run.report(1, { stage: "talking", message: "Q1. 쿠폰은 몇 번 쓰나요?" });
  // E11: the answer goes to the Office exactly as the web's.
  assert.deepEqual(pl.send(run.shareId, 1, "한 번만\r\n씁니다. "), { ok: true, planId: run.id });
  let rec = w.kitPlans.shareNext(w.links.cBe, H).share;
  assert.deepEqual([rec.turn, rec.work, rec.input], [2, "turn", { kind: "answer", text: "한 번만\n씁니다." }]);
  assert.equal("mac" in rec.messages.at(-1), false, "the Office's record is as before");
  let s = w.view(run.id).shares[0];
  assert.deepEqual(s.messages.map((m) => [m.author, m.kind, m.mac]), [["kit", "kit", null], ["pl", "answer", MAC_NAME]]);
  // E12: 계획 승인 for the plan text shown, then a fix and 수락.
  run.report(2, { stage: "plan", message: "계획을 썼습니다.", plan: PLAN_DOC });
  pl.approve(run.shareId, 2, sha256(PLAN_DOC.text));
  s = w.view(run.id).shares[0];
  assert.deepEqual([s.stage, s.waitingOn, s.approval.mac, s.approval.memberId, s.approval.textHash], ["building", "office", MAC_NAME, w.pl.id, sha256(PLAN_DOC.text)]);
  assert.deepEqual(w.kitPlans.shareNext(w.links.cBe, H).share.input, { kind: "approve", text: "승인" });
  run.report(3, { stage: "review", message: "최종 리뷰입니다.", review: REVIEW_DOC });
  pl.review(run.shareId, 3, "fix", "버튼 글자를 키워 주세요.");
  assert.deepEqual(w.kitPlans.shareNext(w.links.cBe, H).share.input, { kind: "fix", text: "고쳐서 수락: 버튼 글자를 키워 주세요." });
  run.report(4, { stage: "review", message: "고쳤습니다.", review: REVIEW_DOC });
  pl.review(run.shareId, 4, "accept", undefined);
  s = w.view(run.id).shares[0];
  assert.deepEqual([s.verdict.verdict, s.verdict.note, s.verdict.mac], ["accept", null, MAC_NAME]);
  // 수락 goes on as on the web: the Office's accepted, then the next share.
  run.report(5, { stage: "accepted", message: "수락했습니다.", commit: SHA1 });
  assert.deepEqual(w.view(run.id).shares.map((x) => x.stage), ["accepted", "starting"]);
  assert.deepEqual(w.view(run.id).shares[0].messages.filter((m) => m.author === "pl").map((m) => [m.kind, m.mac]), [
    ["answer", MAC_NAME], ["approve", MAC_NAME], ["fix", MAC_NAME], ["accept", MAC_NAME],
  ]);
  // Success after launch: each word's event says it came from the Mac, and which.
  const mac = (o) => JSON.stringify({ ...o, source: "mac", mac: MAC_NAME });
  assert.deepEqual(w.events(run.id).filter((e) => e.kind === "pl_answer" || e.kind === "review_verdict").map((e) => [e.kind, e.member_id, e.detail]), [
    ["pl_answer", w.pl.id, mac({ kind: "answer" })], ["pl_answer", w.pl.id, mac({ kind: "approve" })],
    ["pl_answer", w.pl.id, mac({ kind: "fix" })], ["review_verdict", w.pl.id, mac({ verdict: "fix" })],
    ["pl_answer", w.pl.id, mac({ kind: "accept" })], ["review_verdict", w.pl.id, mac({ verdict: "accept" })],
  ]);
  // The web's words name no Mac, and their events stay as they were.
  const fe = w.view(run.id).shares[1];
  const bFe = w.kitPlans.shareNext(w.links.bFe, H);
  w.kitPlans.report(w.links.bFe, H, bFe.share.shareId, bFe.leaseId, 1, { stage: "plan", message: "계획", plan: PLAN_DOC });
  w.kitPlans.approvePlan(w.pl, fe.id, 1, sha256(PLAN_DOC.text));
  const shown = w.view(run.id).shares[1];
  assert.deepEqual([shown.messages.at(-1).mac, shown.approval.mac], [null, null]);
  assert.equal(w.events(run.id).at(-1).detail, "approve");
});

test("E13, E6: a reply from the conversation to a turn that moved on, a plan text that changed or a plan that stopped is refused and records nothing; nor does another member's link or a link the current Mac did not mint", () => {
  const w = macWorld();
  const pl = claude(w);
  const run = macRunning(w);
  run.report(1, { stage: "talking", message: "Q1" });
  const recorded = () => [
    w.db.prepare("SELECT COUNT(*) n FROM hub_kit_messages").get().n,
    w.db.prepare("SELECT COUNT(*) n FROM hub_kit_message_macs").get().n,
    w.db.prepare("SELECT COUNT(*) n FROM hub_kit_plan_events").get().n,
    w.view(run.id).shares[0].turn,
  ];
  let before = recorded();
  // E6: B's own current Mac, the PL's connection-string link, a Mac that is not the PL's newest.
  assert.throws(() => claude(w, bMacLink(w)).send(run.shareId, 1, "B의 답"), { code: "FORBIDDEN", message: "이 Story를 쓰는 PL만 할 수 있습니다." });
  const notYourMac = { code: "NOT_YOUR_MAC", status: 403, message: NOT_YOUR_MAC };
  assert.throws(() => claude(w, w.linkOf(w.pl, w.fe)).send(run.shareId, 1, "답"), notYourMac);
  assert.throws(() => claude(w, w.links.plBe, { id: "newer", name: "새 Mac" }).send(run.shareId, 1, "답"), notYourMac);
  assert.throws(() => claude(w, w.links.plBe, null).review(run.shareId, 1, "accept"), notYourMac);
  // What was typed is checked as on the web.
  assert.throws(() => pl.send(run.shareId, 1, "  "), code("INVALID"));
  assert.throws(() => pl.send(run.shareId, "1", "답"), code("INVALID"));
  assert.throws(() => pl.send("nope", 1, "답"), code("NOT_FOUND"));
  assert.deepEqual(recorded(), before);

  // E13: the web answered first; the same turn from the conversation is refused in the conversation's words.
  w.kitPlans.send(w.pl, run.shareId, 1, "웹에서 먼저");
  before = recorded();
  assert.throws(() => pl.send(run.shareId, 1, "대화에서"), { code: "STALE", status: 409, ...CHANGED_HERE });
  // Lost the Hub's answer and sent again: the turn moved on with the first, so the second is not recorded.
  run.report(2, { stage: "talking", message: "Q2" });
  pl.send(run.shareId, 2, "대화의 답");
  before = recorded();
  assert.throws(() => pl.send(run.shareId, 2, "대화의 답"), { code: "STALE", ...CHANGED_HERE });
  assert.deepEqual(recorded(), before);
  // The kit rewrote its plan after the conversation read it: 계획 승인 for the text read is refused.
  run.report(3, { stage: "plan", message: "계획", plan: PLAN_DOC });
  const read = pl.plans()[0].waiting[0].plan.hash;
  w.kitPlans.send(w.pl, run.shareId, 3, "범위를 줄여 주세요.");
  run.report(4, { stage: "plan", message: "고친 계획", plan: { ...PLAN_DOC, text: `${PLAN_DOC.text}\n- 범위 줄임` } });
  before = recorded();
  assert.throws(() => pl.approve(run.shareId, 4, read), { code: "STALE", ...CHANGED_HERE });
  assert.throws(() => pl.approve(run.shareId, 4, 7), code("INVALID"));
  // Not what waits now: the plan is not a final review.
  assert.throws(() => pl.review(run.shareId, 4, "accept"), { code: "STATE", ...CHANGED_HERE });
  assert.deepEqual(recorded(), before);
  // The plan was cancelled on the web meanwhile.
  w.kitPlans.cancel({ member: w.pl }, run.id, w.view(run.id).revision);
  before = recorded();
  assert.throws(() => pl.send(run.shareId, 4, "답"), { code: "STATE", ...CHANGED_HERE });
  assert.deepEqual(recorded(), before);
});

test("link API: the PL's plans and the PL's answer, 계획 승인 and final review from the PL's current Mac (E10–E13); another member's link records nothing, a replaced Mac's link is NOT_YOUR_MAC (E6); absent without kit plans", async (t) => {
  const kit = { now: K1, current: () => kit.now };
  let kitPlans;
  const hub = await startTestHub(t, { kitPlans: (db, board, clock) => (kitPlans = new KitPlanBoard(db, board, kit, clock)) });
  const { store, board } = hub;
  const admin = store.acceptInvite(store.bootstrapAdmin(), "mac").member;
  const join = (name) => store.acceptInvite(store.createInvite(admin, name), name).member;
  const pl = join("PL"), c = join("C");
  const be = store.addRepo(admin, "app-be", "git@github.example.com:team/app-be.git");
  for (const m of [pl, c]) store.addOwner(admin, be, m.id);
  const { projectId } = board.createProject({ member: pl }, "쿠폰 개편", [{ repoId: be, baseBranch: "main" }]);
  const mac = pairMac(store, pl, MAC_NAME);
  const token = mac.token(be);
  const cToken = pairMac(store, c, "C Mac").token(be);
  const get = (tk) => hub.api("GET", "/api/link/story/kit-plans", { token: tk, protocol: "3" });
  const post = (tk, route, body) => hub.api("POST", `/api/link/story/${route}`, { token: tk, protocol: "3", body });
  assert.deepEqual((await get(token)).json, { plans: [] });

  // A Mac plan whose app-be share C's Office runs; the kit asks the PL.
  const { planId } = (await post(token, "kit-plan-start", { projectId, title: "쿠폰 발급", intent: "쿠폰을 한 번에 발급하고 싶어요.", direct: false })).json;
  const cLink = store.link(cToken);
  const split = kitPlans.splitNext(store.link(token), H);
  kitPlans.splitResult(store.link(token), H, planId, split.leaseId, split.revision, { kind: "proposal", shares: [{ repoId: be, text: "발급 API" }] });
  const lease = kitPlans.shareNext(cLink, H);
  const shareId = lease.share.shareId;
  const report = (turn, r) => kitPlans.report(cLink, H, shareId, lease.leaseId, turn, r);
  report(1, { stage: "talking", message: "Q1. 쿠폰은 몇 번 쓰나요?" });

  // E10: what the board card says, the plan's address, and what waits on the PL.
  const listed = await get(token);
  assert.equal(listed.status, 200, listed.text);
  const [p] = listed.json.plans;
  assert.deepEqual(Object.keys(p).sort(), ["direct", "id", "macName", "path", "project", "repo", "state", "title", "updatedAt", "waiting", "word"]);
  assert.deepEqual([p.id, p.title, p.path, p.project.name, p.direct, p.macName, p.state, p.word, p.repo], [planId, "쿠폰 발급", `/plans/${planId}`, "쿠폰 개편", false, MAC_NAME, "running", "kit 대화", "app-be"]);
  assert.deepEqual(p.waiting, [{
    shareId, position: 1, repo: "app-be", turn: 1, stage: "talking", actions: { send: true, approve: false, review: false },
    messages: ["Q1. 쿠폰은 몇 번 쓰나요?"], plan: null, review: null,
  }]);
  assert.deepEqual((await get(cToken)).json, { plans: [] }, "C runs the share but is not its PL");

  // E6: C's link records nothing; wrong types are refused after the Mac rule.
  const byC = await post(cToken, "kit-plan-send", { shareId, turn: 1, text: "C의 답" });
  assert.deepEqual([byC.status, byC.json.error], [403, "FORBIDDEN"]);
  assert.deepEqual([(await post(token, "kit-plan-send", { shareId, turn: "1", text: "답" })).status, (await post(token, "kit-plan-review", { shareId, turn: 1, verdict: "maybe" })).status], [400, 409]);
  assert.equal(kitPlans.plan({ member: pl }, planId).shares[0].turn, 1);

  // E11: the answer; the same request sent again is E13's refusal, in the conversation's words.
  const sent = await post(token, "kit-plan-send", { shareId, turn: 1, text: "한 번만 씁니다." });
  assert.deepEqual([sent.status, sent.json], [200, { ok: true, planId, path: `/plans/${planId}` }]);
  const again = await post(token, "kit-plan-send", { shareId, turn: 1, text: "한 번만 씁니다." });
  assert.deepEqual([again.status, again.json], [409, { error: "STALE", message: KIT_PLAN_CHANGED }]);
  assert.deepEqual((await get(token)).json.plans[0].waiting, [], "the Office has the turn");
  // E12: 계획 승인 for the text read, then the final review's 수락.
  report(2, { stage: "plan", message: "계획을 썼습니다.", plan: PLAN_DOC });
  const toApprove = (await get(token)).json.plans[0].waiting[0];
  assert.deepEqual([toApprove.stage, toApprove.plan], ["plan", { ...PLAN_DOC, hash: sha256(PLAN_DOC.text) }]);
  assert.equal((await post(token, "kit-plan-approve", { shareId, turn: 2, hash: toApprove.plan.hash })).status, 200);
  report(3, { stage: "review", message: "최종 리뷰입니다.", review: REVIEW_DOC });
  const toReview = (await get(token)).json.plans[0].waiting[0];
  assert.deepEqual([toReview.stage, toReview.review, toReview.actions], ["review", REVIEW_DOC, { send: false, approve: false, review: true }]);
  assert.equal((await post(token, "kit-plan-review", { shareId, turn: 3, verdict: "accept" })).status, 200);
  const s = kitPlans.plan({ member: pl }, planId).shares[0];
  assert.deepEqual([s.approval.mac, s.verdict.verdict, s.verdict.mac], [MAC_NAME, "accept", MAC_NAME]);
  assert.deepEqual(s.messages.filter((m) => m.author === "pl").map((m) => [m.kind, m.mac]), [["answer", MAC_NAME], ["approve", MAC_NAME], ["accept", MAC_NAME]]);

  // The PL connects another Mac: the old Mac's link is told so on every one of these routes, even with no field.
  const next = pairMac(store, pl, "새 Mac");
  for (const [route, res] of [["kit-plans", await get(token)], ...await Promise.all(["kit-plan-send", "kit-plan-approve", "kit-plan-review"].map(async (r) => [r, await post(token, r, {})]))])
    assert.deepEqual([res.status, res.json], [403, { error: "NOT_YOUR_MAC", message: NOT_YOUR_MAC }], route);
  assert.equal((await get(next.token(be))).json.plans[0].id, planId);

  const bare = await startTestHub(t, {});
  const m = bare.store.acceptInvite(bare.store.bootstrapAdmin(), "mac").member;
  const r = bare.store.addRepo(m, "app-x", "git@github.example.com:team/app-x.git");
  const bareToken = pairMac(bare.store, m, "Mac").token(r);
  assert.equal((await bare.api("GET", "/api/link/story/kit-plans", { token: bareToken, protocol: "3" })).status, 404);
  for (const route of ["kit-plan-send", "kit-plan-approve", "kit-plan-review"])
    assert.equal((await bare.api("POST", `/api/link/story/${route}`, { token: bareToken, protocol: "3", body: {} })).status, 404, route);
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

// ---- share-pool-distribution: a share goes to the repo's owner with the fewest shares of it, when it can start.

const MAC_OFF = 180_001;
/** A Mac paired for `member` (the way `mac connect` does), its heartbeat and the repo links it mints. */
function macOf(store, member, name) {
  const { deviceCode, userCode } = store.startMac(name);
  store.approveMac(member, userCode);
  const auth = store.mac(store.pollMac(deviceCode).macToken);
  return { beat: () => store.macHeartbeat(auth, "idle", null), link: (repo) => store.link(store.macLink(auth, repo).token) };
}
/**
 * app-be owned by the PL, B and C (B and C on, each with app-be connected from their Mac); app-fe by the PL and B. The
 * PL's Office splits on a connection-string link and has no Mac. `start` runs a plan through 이대로 시작 with the repos
 * given, in order.
 */
function poolWorld() {
  const ctx = setup();
  const kit = { now: K1, current: () => kit.now };
  const clock = () => ctx.tick(0);
  const kitPlans = new KitPlanBoard(ctx.db, ctx.board, kit, clock);
  for (const r of [ctx.be, ctx.fe]) ctx.store.removeOwner(ctx.admin, r, ctx.admin.id);
  ctx.store.addOwner(ctx.admin, ctx.be, ctx.b.id);
  const plBe = ctx.linkOf(ctx.pl, ctx.be);
  const { projectId } = ctx.board.createProject(plBe, "차단 API", [{ repoId: ctx.be, baseBranch: "main" }, { repoId: ctx.fe, baseBranch: "develop" }]);
  const macs = { b: macOf(ctx.store, ctx.b, "B의 Mac"), c: macOf(ctx.store, ctx.c, "C의 Mac") };
  const links = { bBe: macs.b.link(ctx.be), bFe: macs.b.link(ctx.fe), cBe: macs.c.link(ctx.be), plBe };
  const beat = (...who) => who.forEach((k) => macs[k].beat());
  beat("b", "c");
  const view = (id, who = ctx.pl) => kitPlans.plan({ member: who }, id);
  const create = (title, direct = false) => kitPlans.createPlan(ctx.pl, { projectId, title, intent: "차단 API를 만들고 싶어요.", direct }).planId;
  const propose = (id, repos) => {
    const lease = kitPlans.splitNext(plBe, H);
    kitPlans.splitResult(plBe, H, id, lease.leaseId, lease.revision, { kind: "proposal", shares: repos.map((r) => ({ repoId: r, text: "차단" })) });
  };
  const start = (title, { repos = [ctx.be], direct = false } = {}) => {
    // Plans a moment apart: an Office runs its oldest share first.
    ctx.tick(1);
    const id = create(title, direct);
    propose(id, repos);
    kitPlans.confirmSplit(ctx.pl, id, view(id).revision, repos.map((r) => ({ repoId: r, text: "차단" })));
    return id;
  };
  const first = (id, who) => view(id, who).shares[0];
  const who = (id) => first(id).executor.name;
  const assigned = (id) => ctx.db.prepare("SELECT kind,detail FROM hub_kit_plan_events WHERE plan_id=? AND kind IN ('share_assigned','share_unassigned_wait') ORDER BY id").all(id).map((e) => [e.kind, JSON.parse(e.detail)]);
  /** E9: the most unfinished shares of one repo any member holds (D2, D6). */
  const mostHeld = () =>
    ctx.db.prepare(
      `SELECT COALESCE(MAX(n),0) n FROM (SELECT COUNT(*) n FROM hub_kit_shares s JOIN hub_kit_plans p ON p.id=s.plan_id
       WHERE s.assigned=1 AND ((p.state='running' AND s.stage IN ('starting','talking','plan','building','review','failed'))
         OR (p.state IN ('running','done') AND s.stage='accepted' AND (s.merge IS NULL OR json_extract(s.merge,'$.state')='failed')))
       GROUP BY s.executor_member_id,s.repo_id)`,
    ).get().n;
  /** The share the link's Office leases now, through the PL's 수락 to `accepted`; `merge`: then merged. */
  const accept = (link, { merge = false } = {}) => {
    const l = kitPlans.shareNext(link, H);
    const id = l.share.shareId;
    kitPlans.report(link, H, id, l.leaseId, l.share.turn, { stage: "review", message: "리뷰", review: REVIEW_DOC });
    kitPlans.review(ctx.pl, id, l.share.turn, "accept", null);
    kitPlans.report(link, H, id, l.leaseId, l.share.turn + 1, { stage: "accepted", message: "수락", commit: SHA1 });
    if (merge) kitPlans.merged(link, H, id, l.leaseId, { kind: "merged", prUrl: "https://github.example.com/team/app-be/pull/1", mergeCommit: SHA2 });
    return l.share;
  };
  return { ...ctx, kit, clock, kitPlans, projectId, macs, links, beat, view, create, propose, start, first, who, assigned, mostHeld, accept };
}
const B_ = (w) => ({ id: w.b.id, name: "B", pl: false });
const C_ = (w) => ({ id: w.c.id, name: "C", pl: false });

test("share-pool-distribution E1, E2, E3: each share goes to the owner holding the fewest shares of the repo; a tie goes to the one given one longest ago", () => {
  const w = poolWorld();
  // E1: before 이대로 시작, the repo shows who would take it now.
  const p1 = w.create("차단 API 1");
  w.propose(p1, [w.be]);
  const choice = w.view(p1).choices.find((c) => c.repo.id === w.be);
  assert.deepEqual([choice.executor, choice.pool], [B_(w), { next: B_(w), wait: null }]);
  w.kitPlans.confirmSplit(w.pl, p1, w.view(p1).revision, [{ repoId: w.be, text: "차단" }]);
  let s = w.first(p1);
  assert.deepEqual([s.assigned, s.pool, s.executor], [true, null, B_(w)]);
  // E2: the next plan of the same repo goes to C, and both Offices take theirs now; neither waits behind the other.
  const p2 = w.start("차단 API 2");
  assert.equal(w.who(p2), "C");
  assert.equal(w.kitPlans.shareNext(w.links.bBe, H).share.planId, p1);
  assert.equal(w.kitPlans.shareNext(w.links.cBe, H2).share.planId, p2);
  assert.deepEqual([w.first(p1).behind, w.first(p2).behind, w.first(p1).leased, w.first(p2).leased], [null, null, true, true]);
  // E3: B and C hold one each: the tie goes to B, given one of app-be longer ago. Then B holds 2 and C 1: C.
  const p3 = w.start("차단 API 3");
  const p4 = w.start("차단 API 4");
  assert.deepEqual([w.who(p3), w.who(p4)], ["B", "C"]);
  assert.deepEqual(w.assigned(p1), [["share_assigned", { repo: "app-be", executor: w.b.id, held: 0, reason: "rotation", cause: "start" }]]);
  assert.deepEqual(w.assigned(p2), [["share_assigned", { repo: "app-be", executor: w.c.id, held: 0, reason: "least", cause: "start" }]]);
  assert.deepEqual(w.assigned(p3), [["share_assigned", { repo: "app-be", executor: w.b.id, held: 1, reason: "rotation", cause: "start" }]]);
  assert.deepEqual(w.assigned(p4), [["share_assigned", { repo: "app-be", executor: w.c.id, held: 1, reason: "least", cause: "start" }]]);
  // A share given out keeps its owner: B's second share waits on B's Office, behind B's first (S1a).
  s = w.first(p3);
  assert.deepEqual([s.executor.name, s.leased, s.behind], ["B", false, { planId: p1, title: "차단 API 1" }]);
});

test("share-pool-distribution E4, E9, D2, D6: no one holds more than 3 shares of a repo; the share waits unassigned and goes out when one ends", () => {
  const w = poolWorld();
  const plans = Array.from({ length: 6 }, (_, i) => w.start(`차단 API ${i + 1}`));
  assert.deepEqual(plans.map(w.who), ["B", "C", "B", "C", "B", "C"]);
  assert.equal(w.mostHeld(), 3);
  // E4: both hold 3: the share waits, nobody's, and says why.
  const p7 = w.start("차단 API 7");
  let s = w.first(p7);
  assert.deepEqual([s.assigned, s.pool, s.stage, s.waitingOn], [false, { next: null, wait: "full" }, "starting", "office"]);
  assert.equal(s.executor.name, "B", "no one can: the page names the old rule's executor (D5)");
  assert.deepEqual(w.assigned(p7), [["share_unassigned_wait", { repo: "app-be", reason: "full" }]]);
  // An Office asking finds no share that is not its own (S1a: B's Office runs its oldest).
  assert.equal(w.kitPlans.shareNext(w.links.bBe, H).share.planId, plans[0]);
  assert.equal(w.first(p7).assigned, false);
  assert.equal(w.mostHeld(), 3);
  // A failed turn still holds its place (D6): the share comes back to B at 다시 하기.
  const lease = w.kitPlans.shareNext(w.links.bBe, H);
  w.kitPlans.report(w.links.bBe, H, lease.share.shareId, lease.leaseId, 1, { stage: "failed", reason: "kit가 멈췄습니다." });
  w.beat("b", "c");
  w.kitPlans.assignWaiting();
  assert.equal(w.first(p7).assigned, false);
  w.kitPlans.retryShare(w.pl, lease.share.shareId, 1);
  // C's plan cancelled: C holds 2, and C's Office need not ask for it (E4: 몇 분 안에).
  w.kitPlans.cancel({ member: w.pl }, plans[1], w.view(plans[1]).revision);
  s = w.first(p7);
  assert.deepEqual([s.assigned, s.pool, s.executor], [true, null, C_(w)]);
  assert.deepEqual(w.assigned(p7).at(-1), ["share_assigned", { repo: "app-be", executor: w.c.id, held: 2, reason: "least", cause: "start" }]);
  // Full again; B's first share accepted still holds its place until its merge is done (D2), then B takes the next.
  const p8 = w.start("차단 API 8");
  assert.equal(w.first(p8).pool.wait, "full");
  w.accept(w.links.bBe);
  assert.equal(w.first(p8).assigned, false, "accepted with the merge to do still counts");
  w.kitPlans.merged(w.links.bBe, H, w.first(plans[0]).id, w.kitPlans.shareNext(w.links.bBe, H).leaseId, {
    kind: "merged", prUrl: "https://github.example.com/team/app-be/pull/1", mergeCommit: SHA2,
  });
  assert.equal(w.who(p8), "B");
  assert.equal(w.first(p8).assigned, true);
  assert.equal(w.mostHeld(), 3);
});

test("share-pool-distribution E6, S2, D3, D7: an owner whose Mac is off, or whose Office lacks the repo, is skipped; with no one on the share waits and the first Mac back takes it", () => {
  const w = poolWorld();
  w.start("차단 API 1");
  // C holds 0 and B 1, but C's Mac is off: B takes it, only owners who were on.
  w.tick(MAC_OFF);
  w.beat("b");
  const p2 = w.start("차단 API 2");
  assert.equal(w.who(p2), "B");
  assert.deepEqual(w.assigned(p2), [["share_assigned", { repo: "app-be", executor: w.b.id, held: 1, reason: "on_only", cause: "start" }]]);
  // Every owner off: the share waits, nobody's (E6).
  w.tick(MAC_OFF);
  const p3 = w.start("차단 API 3");
  assert.deepEqual([w.first(p3).assigned, w.first(p3).pool], [false, { next: null, wait: "off" }]);
  assert.deepEqual(w.assigned(p3), [["share_unassigned_wait", { repo: "app-be", reason: "off" }]]);
  // B's shares stay B's while B's Mac is off (E9; Unchanged: it waits for B).
  assert.equal(w.who(p2), "B");
  // C's Mac comes back first: its heartbeat gives C the share, though C's Office has not asked yet.
  w.beat("c");
  w.kitPlans.assignWaiting();
  assert.deepEqual([w.first(p3).assigned, w.first(p3).executor], [true, C_(w)]);
  assert.equal(w.who(p2), "B");
  // D3: an owner on, but whose Office has no app-be connected, is skipped like one that is off.
  const d = w.store.acceptInvite(w.store.createInvite(w.admin, "A"), "A").member;
  w.store.addOwner(w.admin, w.be, d.id);
  const dMac = macOf(w.store, d, "A의 Mac");
  dMac.beat();
  const p4 = w.start("차단 API 4");
  assert.equal(w.who(p4), "C", "A holds none but cannot run app-be");
  dMac.link(w.be);
  const p5 = w.start("차단 API 5");
  assert.equal(w.who(p5), "A");
  // A holds 1 and C 2 (B is off): A. Then a tie at 2: C, given one longer ago.
  const p6 = w.start("차단 API 6");
  const p7 = w.start("차단 API 7");
  assert.deepEqual([w.who(p6), w.who(p7)], ["A", "C"]);
  assert.equal(w.mostHeld(), 3);
  // D7: only A is on; once A holds 3 the share waits for a share to end, though B and C are off.
  w.tick(MAC_OFF);
  dMac.beat();
  assert.equal(w.who(w.start("차단 API 8")), "A");
  const p9 = w.start("차단 API 9");
  assert.deepEqual([w.first(p9).assigned, w.first(p9).pool], [false, { next: null, wait: "full" }]);
  assert.equal(w.mostHeld(), 3);
});

test("share-pool-distribution D1: a later share is given out when the share before it is accepted, by the loads then", () => {
  const w = poolWorld();
  const p = w.start("차단 화면과 API", { repos: [w.fe, w.be] });
  let [fe, be] = w.view(p).shares;
  assert.deepEqual([fe.executor.name, fe.assigned], ["B", true]);
  // Not given out yet: the box names who would take it now.
  assert.deepEqual([be.stage, be.assigned, be.pool, be.executor], ["waiting", false, { next: B_(w), wait: null }, B_(w)]);
  // Meanwhile B is given app-be shares of two other plans.
  w.start("차단 API 1");
  w.start("차단 API 2");
  w.start("차단 API 3");
  assert.deepEqual(w.view(p).shares[1].pool, { next: C_(w), wait: null });
  w.accept(w.links.bFe);
  [fe, be] = w.view(p).shares;
  assert.deepEqual([be.stage, be.assigned, be.executor.name], ["starting", true, "C"]);
  assert.deepEqual(w.assigned(p).map(([kind, d]) => [kind, d.repo, d.executor]), [["share_assigned", "app-fe", w.b.id], ["share_assigned", "app-be", w.c.id]]);
});

test("share-pool-distribution E9, D9: a 직접 수행 share goes to the PL alone, when the PL's Office asks; never to another owner", () => {
  const w = poolWorld();
  const p = w.start("직접 차단", { direct: true });
  // The PL has no Mac on: nobody's until the PL's Office asks, though B and C are on and hold none.
  assert.deepEqual([w.first(p).assigned, w.first(p).pool, w.first(p).executor.pl], [false, { next: null, wait: "off" }, true]);
  assert.equal(w.kitPlans.shareNext(w.links.bBe, H), null);
  assert.equal(w.kitPlans.shareNext(w.links.plBe, H).share.planId, p);
  assert.deepEqual([w.first(p).assigned, w.first(p).executor], [true, { id: w.pl.id, name: "PL", pl: true }]);
  // A 직접 수행 share no one has, of a repo the PL left: no one may take it.
  const q = w.start("직접 차단 2", { direct: true });
  w.store.removeOwner(w.admin, w.be, w.pl.id);
  w.kitPlans.assignWaiting();
  assert.deepEqual([w.first(q).assigned, w.first(q).pool], [false, { next: null, wait: "no_owner" }]);
});

test("share-pool-distribution H1, H2, D5: on the Hub start a share a previous Hub fixed and no Office took is picked again; one taken stays; a share not given out keeps the old rule's executor", () => {
  const w = poolWorld();
  const taken = w.start("차단 API 1");
  w.kitPlans.shareNext(w.links.bBe, H);
  // Every Mac off: shares wait unassigned, each row naming the old rule's executor (B, first by name) for a rolled-back Hub.
  w.tick(MAC_OFF);
  const waiting = w.start("차단 API 2");
  const later = w.start("차단 화면과 API", { repos: [w.fe, w.be] });
  const row = (id, pos = 1) => ({ ...w.db.prepare("SELECT executor_member_id,assigned,started_at FROM hub_kit_shares WHERE plan_id=? AND position=?").get(id, pos) });
  assert.deepEqual([row(waiting).executor_member_id, row(waiting).assigned], [w.b.id, 0]);
  assert.deepEqual([row(later, 2).executor_member_id, row(later, 2).assigned], [w.b.id, 0]);
  // As a previous Hub would have left them: no column value; the waiting share fixed on B at 이대로 시작. A share a
  // rolled-back Hub gave out (started, flag 0) counts as taken too.
  w.db.exec("UPDATE hub_kit_shares SET assigned=NULL");
  w.db.prepare("UPDATE hub_kit_shares SET assigned=0 WHERE plan_id=?").run(taken);
  w.beat("b", "c");
  const restarted = new KitPlanBoard(w.db, w.board, w.kit, w.clock);
  const view = (id) => restarted.plan({ member: w.pl }, id).shares;
  assert.deepEqual([view(taken)[0].assigned, view(taken)[0].executor.name], [true, "B"]);
  // B holds one: by the new rule the share not taken goes to C.
  assert.deepEqual([view(waiting)[0].assigned, view(waiting)[0].executor.name], [true, "C"]);
  assert.deepEqual([view(later)[0].assigned, view(later)[1].assigned, view(later)[1].stage], [true, false, "waiting"]);
  assert.deepEqual(row(later, 2).assigned, 0);
});

test("share-pool-distribution E6: over a real Hub, a Mac's heartbeat gives it the share that waited with every owner's Mac off", async (t) => {
  const kit = { current: () => K1 };
  let kitPlans;
  const hub = await startTestHub(t, { kitPlans: (db, board, clock) => (kitPlans = new KitPlanBoard(db, board, kit, clock)) });
  const { store, board } = hub;
  const admin = store.acceptInvite(store.bootstrapAdmin(), "mac").member;
  const join = (name) => store.acceptInvite(store.createInvite(admin, name), name).member;
  const pl = join("PL"), b = join("B");
  const be = store.addRepo(admin, "app-be", "git@github.example.com:team/app-be.git");
  for (const m of [pl, b]) store.addOwner(admin, be, m.id);
  store.removeOwner(admin, be, admin.id);
  const plBe = store.link(store.pair(store.createLinkCode(pl, be), "https://github.example.com/team/app-be").token);
  const started = store.startMac("B의 Mac");
  store.approveMac(b, started.userCode);
  const { macToken } = store.pollMac(started.deviceCode);
  store.macLink(store.mac(macToken), be);
  const { projectId } = board.createProject(plBe, "차단", [{ repoId: be, baseBranch: "main" }]);
  const id = kitPlans.createPlan(pl, { projectId, title: "차단 API", intent: "차단", direct: false }).planId;
  const lease = kitPlans.splitNext(plBe, H);
  kitPlans.splitResult(plBe, H, id, lease.leaseId, lease.revision, { kind: "proposal", shares: [{ repoId: be, text: "차단" }] });
  kitPlans.confirmSplit(pl, id, kitPlans.plan({ member: pl }, id).revision, [{ repoId: be, text: "차단" }]);
  const share = () => kitPlans.plan({ member: pl }, id).shares[0];
  assert.deepEqual([share().assigned, share().pool], [false, { next: null, wait: "off" }]);
  const beat = await hub.api("POST", "/api/mac/heartbeat", { token: macToken, protocol: "4", body: { state: "idle" } });
  assert.equal(beat.status, 200);
  assert.deepEqual([share().assigned, share().executor.name], [true, "B"]);
});

test("share-pool-distribution E5, E9, D10, D11, D12: an Office listing what it holds takes up to 3 shares of its repo, each with its own lease; the share whose turn runs is named on the others", () => {
  const w = poolWorld();
  // C is off: B is given every share of app-be, three at most.
  w.tick(MAC_OFF);
  w.beat("b");
  const plans = [1, 2, 3].map((i) => w.start(`차단 API ${i}`));
  const p4 = w.start("차단 API 4");
  assert.deepEqual([...plans.map(w.who), w.first(p4).pool.wait], ["B", "B", "B", "full"]);
  const next = (held, link = w.links.bBe, h = H) => w.kitPlans.shareNext(link, h, held);
  // One more share at each call, the oldest plan first.
  const l1 = next([]);
  assert.equal(l1.share.planId, plans[0]);
  // Not taken yet, and the Office says what it holds: the second share waits for the Office to take it, behind nothing.
  assert.deepEqual([w.first(plans[1]).leased, w.first(plans[1]).behind], [false, null]);
  const l2 = next([l1.share.shareId]);
  // A share the holder holds and did not list comes back, with its lease.
  assert.deepEqual([next([l1.share.shareId]).leaseId, next([l1.share.shareId]).share.planId], [l2.leaseId, plans[1]]);
  const l3 = next([l1.share.shareId, l2.share.shareId]);
  assert.equal(l3.share.planId, plans[2]);
  const ids = [l1, l2, l3].map((l) => l.share.shareId);
  assert.equal(new Set([l1.leaseId, l2.leaseId, l3.leaseId]).size, 3, "one lease each");
  // All three held: nothing more, and none of them is let go; the fourth stays nobody's (E9).
  assert.equal(next(ids), null);
  assert.deepEqual([...plans.map((p) => w.first(p).leased), w.first(p4).assigned, w.mostHeld()], [true, true, true, false, 3]);
  // Another instance of B's Office gets none of them.
  assert.equal(next([], w.links.bBe, H2), null);
  // Each lease keeps its own heartbeat. Before the Office says what runs, no share is behind another.
  const beat = (l, running) => w.kitPlans.shareHeartbeat(w.links.bBe, H, l.share.shareId, l.leaseId, running);
  for (const l of [l1, l2, l3]) assert.deepEqual(beat(l, false), { ok: true, turn: 1, waitingOn: "office", work: "turn" });
  assert.deepEqual(plans.map((p) => w.first(p).behind), [null, null, null]);
  // E5: the first share's turn runs; the other two wait behind it, for every member.
  beat(l1, true);
  const behind = (p, who) => w.first(p, who).behind;
  for (const who of [w.pl, w.b, w.c]) assert.deepEqual([behind(plans[0], who), behind(plans[1], who), behind(plans[2], who)], [null, { planId: plans[0], title: "차단 API 1" }, { planId: plans[0], title: "차단 API 1" }]);
  // The second's turn runs next: one runs at a time, so the first waits behind it now.
  beat(l2, true);
  assert.deepEqual(plans.map((p) => behind(p)), [{ planId: plans[1], title: "차단 API 2" }, null, { planId: plans[1], title: "차단 API 2" }]);
  // Its turn ends with the PL's turn: no share waits behind a share that waits on the PL, and that one waits on no Office.
  w.kitPlans.report(w.links.bBe, H, l2.share.shareId, l2.leaseId, 1, { stage: "talking", message: "Q1?", request: "/story 차단" });
  assert.deepEqual(plans.map((p) => behind(p)), [null, null, null]);
  // Same Office, another repo: a share of app-fe it takes waits behind the share of app-be whose turn runs.
  beat(l3, true);
  const pf = w.start("차단 화면", { repos: [w.fe] });
  const lf = next([], w.links.bFe);
  assert.equal(lf.share.planId, pf);
  assert.deepEqual([w.first(pf).leased, w.first(pf).behind, behind(plans[0])], [true, { planId: plans[2], title: "차단 API 3" }, { planId: plans[2], title: "차단 API 3" }]);
  // A failed turn ends its lease and what the Office said of it; the share it held up runs next.
  w.kitPlans.report(w.links.bBe, H, l3.share.shareId, l3.leaseId, 1, { stage: "failed", reason: "kit가 멈췄습니다." });
  assert.equal(w.db.prepare("SELECT running FROM hub_kit_shares WHERE id=?").get(l3.share.shareId).running, null);
  assert.deepEqual([behind(plans[0]), w.first(pf).behind], [null, null]);
  // The failed share still holds its place (D6); the held list frees a place, so B's Office may take it back at 다시 하기.
  w.kitPlans.retryShare(w.pl, l3.share.shareId, 1);
  assert.equal(next([l1.share.shareId, l2.share.shareId]).share.shareId, l3.share.shareId);
  assert.equal(w.mostHeld(), 3);
  // Their forms are checked, never coerced.
  assert.throws(() => next("all"), code("INVALID"));
  assert.throws(() => next([7]), code("INVALID"));
  assert.throws(() => next(Array.from({ length: 51 }, (_, i) => `s${i}`)), code("INVALID"));
  assert.throws(() => beat(l1, "yes"), code("INVALID"));
});

test("share-pool-distribution D10, D12: an Office of the previous version still holds one share of a repo at a time, and the others wait behind it", () => {
  const w = poolWorld();
  w.tick(MAC_OFF);
  w.beat("b");
  const [p1, p2] = [1, 2].map((i) => w.start(`차단 API ${i}`));
  const l1 = w.kitPlans.shareNext(w.links.bBe, H);
  assert.equal(l1.share.planId, p1);
  assert.equal(w.kitPlans.shareNext(w.links.bBe, H).leaseId, l1.leaseId, "its lease comes back; no second share");
  // Its heartbeat says nothing of what runs, as before.
  assert.deepEqual(w.kitPlans.shareHeartbeat(w.links.bBe, H, l1.share.shareId, l1.leaseId), { ok: true, turn: 1, waitingOn: "office", work: "turn" });
  assert.deepEqual([w.first(p2).leased, w.first(p2).behind], [false, { planId: p1, title: "차단 API 1" }]);
  // Once that share is merged the Office takes the next.
  w.kitPlans.report(w.links.bBe, H, l1.share.shareId, l1.leaseId, 1, { stage: "review", message: "리뷰", review: REVIEW_DOC });
  w.kitPlans.review(w.pl, l1.share.shareId, 1, "accept", null);
  w.kitPlans.report(w.links.bBe, H, l1.share.shareId, l1.leaseId, 2, { stage: "accepted", message: "수락", commit: SHA1 });
  assert.deepEqual(w.first(p2).behind, { planId: p1, title: "차단 API 1" }, "an accepted share's merge holds the link too");
  w.kitPlans.merged(w.links.bBe, H, l1.share.shareId, l1.leaseId, { kind: "merged", prUrl: "https://github.example.com/team/app-be/pull/1", mergeCommit: SHA2 });
  assert.equal(w.first(p2).behind, null);
  assert.equal(w.kitPlans.shareNext(w.links.bBe, H).share.planId, p2);
});

test("share-pool-distribution D10, D11: over a real Hub, kit-share-next takes held and kit-share-heartbeat takes running", async (t) => {
  let now = Date.now();
  const kit = { current: () => K1 };
  let kitPlans;
  const hub = await startTestHub(t, { now: () => now, kitPlans: (db, board, clock) => (kitPlans = new KitPlanBoard(db, board, kit, clock)) });
  const { store, board } = hub;
  const admin = store.acceptInvite(store.bootstrapAdmin(), "mac").member;
  const join = (name) => store.acceptInvite(store.createInvite(admin, name), name).member;
  const pl = join("PL"), b = join("B");
  const be = store.addRepo(admin, "app-be", "git@github.example.com:team/app-be.git");
  for (const m of [pl, b]) store.addOwner(admin, be, m.id);
  store.removeOwner(admin, be, admin.id);
  const tokenOf = (m) => store.pair(store.createLinkCode(m, be), "https://github.example.com/team/app-be").token;
  const plBe = store.link(tokenOf(pl));
  const bToken = tokenOf(b);
  const post = (route, body) => hub.api("POST", `/api/link/story/${route}`, { token: bToken, protocol: "3", body });
  const { projectId } = board.createProject(plBe, "차단", [{ repoId: be, baseBranch: "main" }]);
  const start = (title) => {
    // Plans a moment apart: an Office takes its oldest share first.
    now += 1;
    const id = kitPlans.createPlan(pl, { projectId, title, intent: "차단", direct: false }).planId;
    const lease = kitPlans.splitNext(plBe, H);
    kitPlans.splitResult(plBe, H, id, lease.leaseId, lease.revision, { kind: "proposal", shares: [{ repoId: be, text: "차단" }] });
    kitPlans.confirmSplit(pl, id, kitPlans.plan({ member: pl }, id).revision, [{ repoId: be, text: "차단" }]);
    return id;
  };
  const p1 = start("차단 API 1");
  const p2 = start("차단 API 2");
  // B has no Mac: B's Office asking takes both (D8), one per call.
  const l1 = (await post("kit-share-next", { holder: H, held: [] })).json.lease;
  const l2 = (await post("kit-share-next", { holder: H, held: [l1.share.shareId] })).json.lease;
  assert.deepEqual([l1.share.planId, l2.share.planId], [p1, p2]);
  assert.deepEqual((await post("kit-share-next", { holder: H, held: [l1.share.shareId, l2.share.shareId] })).json, { lease: null });
  const beat = await post("kit-share-heartbeat", { holder: H, shareId: l1.share.shareId, leaseId: l1.leaseId, running: true });
  assert.deepEqual(beat.json, { ok: true, turn: 1, waitingOn: "office", work: "turn" });
  assert.deepEqual(kitPlans.plan({ member: pl }, p2).shares[0].behind, { planId: p1, title: "차단 API 1" });
  assert.equal((await post("kit-share-next", { holder: H, held: "x" })).status, 400);
  assert.equal((await post("kit-share-heartbeat", { holder: H, shareId: l1.share.shareId, leaseId: l1.leaseId, running: 1 })).status, 400);
});

// ---- share-pool-distribution S3b: a merge that conflicts with a Story merged first goes back to the same kit session.

const BLOCK = ["src/block.ts"];
const conflictEvents = (w, id) =>
  w.db.prepare("SELECT kind,detail FROM hub_kit_plan_events WHERE plan_id=? AND kind LIKE 'merge_conflict%' ORDER BY id").all(id).map((e) => [e.kind, JSON.parse(e.detail)]);

test("share-pool-distribution E7, S3b: a merge conflicting with the plan merged first goes back to the same Office's kit session, then to the PL's final review; 수락 merges the new commit", () => {
  const w = poolWorld();
  const p1 = w.start("차단 API 1");
  const p2 = w.start("차단 API 2");
  assert.deepEqual([w.who(p1), w.who(p2)], ["B", "C"]);
  w.accept(w.links.bBe, { merge: true });
  const s2 = w.accept(w.links.cBe);
  assert.equal(w.view(p2).state, "done", "its only share accepted");
  const l = w.kitPlans.shareNext(w.links.cBe, H);
  assert.equal(l.share.work, "merge");
  // A conflict report needs its files; commits are optional.
  assert.throws(() => w.kitPlans.merged(w.links.cBe, H, s2.shareId, l.leaseId, { kind: "conflict", files: [] }), code("INVALID"));
  assert.throws(() => w.kitPlans.merged(w.links.cBe, H, s2.shareId, l.leaseId, { kind: "conflict", files: ["../x"] }), code("INVALID"));
  assert.throws(() => w.kitPlans.merged(w.links.cBe, H, s2.shareId, l.leaseId, { kind: "conflict", files: BLOCK, commits: ["x"] }), code("INVALID"));
  // p1's merge commit is SHA2: of the base commits that changed the file, the first that is a kit plan's merge names it.
  assert.deepEqual(w.kitPlans.merged(w.links.cBe, H, s2.shareId, l.leaseId, { kind: "conflict", files: BLOCK, commits: [SHA3, SHA2] }), { ok: true, fixing: true });
  let v = w.view(p2);
  let s = v.shares[0];
  assert.equal(v.state, "running", "a done plan runs again while its share is fixed");
  assert.deepEqual([s.stage, s.waitingOn, s.merge, s.leased, s.executor.name, s.commit], ["building", "office", null, true, "C", SHA1]);
  assert.deepEqual(s.conflict, { round: 1, fixing: true, with: { planId: p1, title: "차단 API 1" }, files: BLOCK });
  assert.deepEqual([s.actions.review, s.actions.send, s.actions.retry], [false, false, false], "nothing for the PL while the kit fixes it");
  assert.equal(w.kitPlans.myPlans(w.pl.id)[0].current.stage, "building");
  // E9: the share stays C's: the same lease comes back, as a turn of the same session that carries the conflict.
  const back = w.kitPlans.shareNext(w.links.cBe, H);
  assert.equal(back.leaseId, l.leaseId);
  assert.deepEqual([back.share.work, back.share.cause, back.share.turn, back.share.stage], ["turn", "retry", 3, "building"]);
  assert.deepEqual(back.share.conflict, { round: 1, open: true, with: { planId: p1, title: "차단 API 1" }, files: BLOCK, at: back.share.conflict.at });
  assert.equal(w.kitPlans.shareNext(w.links.bBe, H), null, "never another owner's");
  assert.deepEqual(conflictEvents(w, p2), [["merge_conflict_fix", { repo: "app-be", round: 1, story: p1, files: BLOCK }]]);

  // The kit's new final review goes to the PL, who answers as before (수락 / 고쳐서 수락 / 방향이 다름).
  const report = (turn, r) => w.kitPlans.report(w.links.cBe, H, s2.shareId, l.leaseId, turn, r);
  report(3, { stage: "review", message: "main을 합치고 다시 확인했습니다.", request: "Office: 충돌", review: REVIEW_DOC });
  s = w.first(p2);
  assert.deepEqual([s.stage, s.waitingOn, s.conflict.fixing, s.actions.review], ["review", "pl", false, true]);
  w.kitPlans.review(w.pl, s.id, 3, "accept", null);
  report(4, { stage: "accepted", message: "수락", commit: SHA3 });
  assert.equal(w.view(p2).state, "done");
  assert.equal(w.kitPlans.shareNext(w.links.cBe, H).share.commit, SHA3, "the merge is of the new accepted commit");
  w.kitPlans.merged(w.links.cBe, H, s2.shareId, l.leaseId, { kind: "merged", prUrl: "https://github.example.com/team/app-be/pull/2", mergeCommit: SHA1 });
  s = w.first(p2);
  assert.deepEqual([s.stage, s.merge.state, s.merge.mergeCommit, s.commit, s.conflict.round], ["accepted", "merged", SHA1, SHA3, 1]);
  assert.equal(w.mostHeld(), 0);
});

test("share-pool-distribution E8, E9: two fixes that still conflict fail the merge with the files, for the PL's 다시 하기; a conflict with no kit plan's merge names none", () => {
  const w = poolWorld();
  const p1 = w.start("차단 API 1");
  w.accept(w.links.bBe);
  const s1 = w.first(p1);
  let lease = w.kitPlans.shareNext(w.links.bBe, H).leaseId;
  const fix = (turn, files) => {
    assert.deepEqual(w.kitPlans.merged(w.links.bBe, H, s1.id, lease, { kind: "conflict", files, commits: [SHA3] }).fixing, true);
    w.kitPlans.report(w.links.bBe, H, s1.id, lease, turn, { stage: "review", message: "다시 맞췄습니다.", review: REVIEW_DOC });
    w.kitPlans.review(w.pl, s1.id, turn, "accept", null);
    w.kitPlans.report(w.links.bBe, H, s1.id, lease, turn + 1, { stage: "accepted", message: "수락", commit: SHA1 });
  };
  fix(3, BLOCK);
  assert.deepEqual(w.first(p1).conflict.with, null, "a base commit that is no kit plan's merge");
  fix(5, ["src/block.ts", "src/limit.ts"]);
  assert.equal(w.first(p1).conflict.round, 2);
  // E8: a third conflict: the merge fails, the lease ends and the plan stays done, on the board as 머지 실패 (F7).
  const files = ["src/limit.ts", "docs/a b.md"];
  assert.deepEqual(w.kitPlans.merged(w.links.bBe, H, s1.id, lease, { kind: "conflict", files, commits: [] }), { ok: true, fixing: false });
  const s = w.first(p1);
  assert.deepEqual([s.stage, s.merge.state, s.leased, s.conflict.fixing], ["accepted", "failed", false, false]);
  assert.equal(s.merge.reason, "두 번 맞춰도 먼저 머지된 Story와 충돌이 남았습니다(src/limit.ts, docs/a b.md). 손으로 풀고 다시 하기를 누르세요.");
  assert.equal(w.view(p1).state, "done");
  const { mergeFailed } = w.kitPlans.myPlans(w.pl.id)[0];
  assert.deepEqual([mergeFailed.repoName, typeof mergeFailed.updatedAt], ["app-be", "number"], "my-turn-on-hub: with since when it waits");
  assert.equal(s.actions.retry, true);
  assert.deepEqual(conflictEvents(w, p1).map(([k, d]) => [k, d.round ?? d.rounds]), [["merge_conflict_fix", 1], ["merge_conflict_fix", 2], ["merge_conflict_gave_up", 2]]);
  // 다시 하기 is a merge again (Unchanged); a conflict then fails it again at once, with no third fix.
  w.kitPlans.retryShare(w.pl, s.id, s.turn);
  lease = w.kitPlans.shareNext(w.links.bBe, H).leaseId;
  assert.equal(w.kitPlans.merged(w.links.bBe, H, s1.id, lease, { kind: "conflict", files: BLOCK }).fixing, false);
  assert.equal(w.first(p1).merge.state, "failed");
});

test("share-pool-distribution S3b: an earlier share of a plan fixing its conflict comes first on the card; its re-acceptance starts nothing again and the plan is done after the last", () => {
  const w = world();
  const id = w.running(false, "쿠폰 발급");
  const fe = w.kitPlans.shareNext(w.links.bFe, H);
  w.kitPlans.report(w.links.bFe, H, fe.share.shareId, fe.leaseId, 1, { stage: "review", message: "리뷰", review: REVIEW_DOC });
  w.kitPlans.review(w.pl, fe.share.shareId, 1, "accept", null);
  w.kitPlans.report(w.links.bFe, H, fe.share.shareId, fe.leaseId, 2, { stage: "accepted", message: "수락", commit: SHA1 });
  w.kitPlans.merged(w.links.bFe, H, fe.share.shareId, fe.leaseId, { kind: "conflict", files: ["web/button.tsx"], commits: [] });
  assert.deepEqual(w.view(id).shares.map((s) => [s.stage, s.waitingOn]), [["building", "office"], ["starting", "office"]]);
  assert.equal(w.kitPlans.myPlans(w.pl.id)[0].current.repoName, "app-fe", "the share fixing its conflict is what the card names");
  // The next share keeps the commit the PL accepted as its earlier one.
  const be = w.kitPlans.shareNext(w.links.cBe, H);
  assert.deepEqual(be.share.earlier.map((e) => [e.repo.name, e.commit]), [["app-fe", SHA1]]);
  w.kitPlans.report(w.links.bFe, H, fe.share.shareId, fe.leaseId, 3, { stage: "review", message: "맞췄습니다.", review: REVIEW_DOC });
  w.kitPlans.review(w.pl, fe.share.shareId, 3, "accept", null);
  w.kitPlans.report(w.links.bFe, H, fe.share.shareId, fe.leaseId, 4, { stage: "accepted", message: "수락", commit: SHA3 });
  const v = w.view(id);
  assert.deepEqual([v.state, v.shares[1].stage, v.shares[1].turn], ["running", "starting", 1], "app-be goes on where it was");
  w.kitPlans.report(w.links.cBe, H, be.share.shareId, be.leaseId, 1, { stage: "review", message: "리뷰", review: REVIEW_DOC });
  w.kitPlans.review(w.pl, be.share.shareId, 1, "accept", null);
  w.kitPlans.report(w.links.cBe, H, be.share.shareId, be.leaseId, 2, { stage: "accepted", message: "수락", commit: SHA2 });
  assert.equal(w.view(id).state, "done");
});

test("tracker-records-kit-plans T6: a Mac plan, started without 이대로 시작, keeps the AI's estimate on each share", () => {
  const w = macWorld();
  const id = w.start().planId;
  w.split(id, [{ repoId: w.be, text: "발급 API", estimateMinutes: 240 }, { repoId: w.fe, text: "발급 버튼" }]);
  assert.equal(w.view(id).state, "running");
  assert.deepEqual(
    w.db.prepare("SELECT repo_name,estimate_minutes FROM hub_kit_shares WHERE plan_id=? ORDER BY position").all(id).map((r) => [r.repo_name, r.estimate_minutes]),
    [["app-be", 240], ["app-fe", null]],
  );
});

// ---- tracker-records-kit-plans T8 (S3, E6): a plan attached to an existing tracker issue ----

const TRACKER_IMAGE = `ghcr.io/team/tracker-mcp@sha256:${"a".repeat(64)}`;

test("tracker-records-kit-plans T8, S3, E6: a plan from the web or the Mac keeps the existing issue it is attached to, only for a PL whose plans would have records; a key that is not one is refused", () => {
  const w = macWorld();
  const tracker = w.board.tracker;
  const web = (o = {}) => w.kitPlans.createPlan(w.pl, w.input({ title: "웹 기획", ...o })).planId;
  const off = { code: "INVALID", status: 400, message: EXISTING_ISSUE_OFF };
  const bad = { code: "INVALID", status: 400, message: EXISTING_ISSUE_INVALID };
  // Unchanged: no issue is a plan as before, on a Hub without a server or for a PL who has 작업 기록 off.
  assert.equal(w.view(web()).trackerIssue, null);
  assert.equal(w.view(web({ trackerIssue: "" })).trackerIssue, null, "the web's empty field is none");
  assert.equal(w.view(w.start({ trackerIssue: null }).planId).trackerIssue, null);
  // An issue is refused while the plan would have no records: no server, then the PL's 작업 기록 off.
  assert.throws(() => web({ trackerIssue: "EEVEE-77" }), off);
  tracker.save(w.admin, { server: TRACKER_IMAGE, settings: "", tokenName: "JIRA_PERSONAL_TOKEN", guides: { [w.projectId]: "안내" } });
  assert.throws(() => web({ trackerIssue: "EEVEE-77" }), off);
  assert.throws(() => w.start({ trackerIssue: "EEVEE-77" }), off);
  tracker.setRecords(w.pl, true);
  const plans = w.plans();
  // Tracker-neutral shapes: letters, digits, - and _, up to 100; never a space, an address, markup or another script.
  for (const key of ["EEVEE 77", "https://jira.example.com/browse/EEVEE-77", "<b>EEVEE-77</b>", "가-77", "-77", "EEVEE#77", "A".repeat(101), 77, {}])
    assert.throws(() => web({ trackerIssue: key }), bad, String(key));
  assert.throws(() => w.start({ trackerIssue: "EEVEE 77" }), bad);
  assert.equal(w.plans(), plans, "no refusal left a plan");

  // The web: the key trimmed, kept on the plan and said in its created event.
  const id = web({ trackerIssue: " EEVEE-77 " });
  assert.equal(w.view(id).trackerIssue, "EEVEE-77");
  assert.equal(w.view(id, w.b).trackerIssue, "EEVEE-77", "every member sees it");
  assert.deepEqual(JSON.parse(w.events(id)[0].detail), { direct: false, kitVersion: K1.version, kitCommit: K1.commit, source: "web", trackerIssue: "EEVEE-77" });
  for (const key of ["ENG-3", "77", "my_proj-12", "0f1e2d3c4b5a69788796a5b4c3d2e1f0", "A".repeat(100)]) assert.equal(w.view(web({ trackerIssue: key })).trackerIssue, key);

  // The Mac ("EEVEE-77에 붙여서 허브에 올려줘"): the issue is part of the request, so a resend answers the same plan and
  // the same words with another issue, or none, are another plan.
  const mac = w.start({ trackerIssue: "EEVEE-77" });
  assert.equal(mac.already, false);
  assert.equal(w.view(mac.planId).trackerIssue, "EEVEE-77");
  assert.deepEqual(JSON.parse(w.events(mac.planId)[0].detail), { direct: false, kitVersion: K1.version, kitCommit: K1.commit, source: "mac", mac: MAC_NAME, trackerIssue: "EEVEE-77" });
  assert.deepEqual(w.start({ trackerIssue: "EEVEE-77" }), { ...mac, already: true });
  const other = w.start({ trackerIssue: "EEVEE-78" });
  const none = w.start();
  assert.equal(new Set([mac.planId, other.planId, none.planId]).size, 3);
  assert.equal(w.view(none.planId).trackerIssue, null);
  assert.deepEqual(w.start(), { ...none, already: true }, "a request without an issue keys as before");


  // A Mac plan starts at its split: its start record attaches the Tasks under the issue (T3, T4 make no Story then).
  const r = macWorld();
  r.board.tracker.save(r.admin, { server: TRACKER_IMAGE, settings: "", tokenName: "JIRA_PERSONAL_TOKEN", guides: { [r.projectId]: "안내" } });
  r.board.tracker.setRecords(r.pl, true);
  const attached = r.start({ trackerIssue: "EEVEE-77" }).planId;
  r.split(attached);
  const lease = r.kitPlans.recordNext(r.links.plBe, H);
  assert.deepEqual([lease.event.kind, lease.event.planId, lease.event.existingIssue], ["plan_started", attached, "EEVEE-77"]);
  const tasks = r.view(attached).shares.map((s, i) => ({ shareId: s.id, key: `EEVEE-${80 + i}` }));
  r.kitPlans.recordResult(r.links.plBe, H, lease.recordId, lease.leaseId, { kind: "done", story: "EEVEE-77", tasks, issues: tasks.map((t) => t.key), skipped: [] });
  assert.equal(r.view(attached).tracker.story, "EEVEE-77");
});

test("tracker-records-kit-plans T8: link API: projects say whether a plan may attach to an existing issue now; kit-plan-start takes trackerIssue", async (t) => {
  const kit = { now: K1, current: () => kit.now };
  let kitPlans;
  const hub = await startTestHub(t, { kitPlans: (db, board, clock) => (kitPlans = new KitPlanBoard(db, board, kit, clock)) });
  const { store, board } = hub;
  const admin = store.acceptInvite(store.bootstrapAdmin(), "mac").member;
  const pl = store.acceptInvite(store.createInvite(admin, "PL"), "PL").member;
  const be = store.addRepo(admin, "app-be", "git@github.example.com:team/app-be.git");
  store.addOwner(admin, be, pl.id);
  const { projectId } = board.createProject({ member: pl }, "쿠폰 개편", [{ repoId: be, baseBranch: "main" }]);
  const token = pairMac(store, pl, MAC_NAME).token(be);
  const listed = async () => (await hub.api("GET", "/api/link/story/projects", { token, protocol: "3" })).json.projects.map((p) => [p.name, p.canPlan, p.trackerIssue]);
  const start = (o) => hub.api("POST", "/api/link/story/kit-plan-start", { token, protocol: "3", body: { projectId, title: "쿠폰 발급", intent: "발급", direct: false, ...o } });

  assert.deepEqual(await listed(), [["쿠폰 개편", true, false]]);
  const refused = await start({ trackerIssue: "EEVEE-77" });
  assert.deepEqual([refused.status, refused.json], [400, { error: "INVALID", message: EXISTING_ISSUE_OFF }]);
  board.tracker.save(admin, { server: TRACKER_IMAGE, settings: "", tokenName: "JIRA_PERSONAL_TOKEN", guides: {} });
  board.tracker.setRecords(pl, true);
  assert.deepEqual(await listed(), [["쿠폰 개편", true, true]]);
  const bad = await start({ trackerIssue: "EEVEE 77" });
  assert.deepEqual([bad.status, bad.json], [400, { error: "INVALID", message: EXISTING_ISSUE_INVALID }]);
  const res = await start({ trackerIssue: "EEVEE-77" });
  assert.equal(res.status, 200, res.text);
  assert.deepEqual(res.json, { planId: res.json.planId, title: "쿠폰 발급", already: false, path: `/plans/${res.json.planId}` });
  assert.equal(kitPlans.plan({ member: pl }, res.json.planId).trackerIssue, "EEVEE-77");
});
