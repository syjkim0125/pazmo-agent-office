import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setup, opened } from "./hub-story-fixture.mjs";
import { startTestHub } from "./hub-fixture.mjs";
import { planStoryKey } from "../src/hub/plan-protocol.ts";
import { HubStore } from "../src/hub/store.ts";
import { StoryBoard } from "../src/hub/story-store.ts";
import { PlanBoard } from "../src/hub/plan-store.ts";
import { startHub } from "../src/hub/run.ts";

/** hub-story-runs-on-kit E10, D8: the old engine stops on a Hub that runs kit plans; nothing is deleted. */
const PLAN_LINE = "옛 방식으로 만든 기획입니다. 취소하고 다시 시작하세요";
const STORY_LINE = "옛 방식으로 만든 Story입니다. 새 Task를 내주지 않습니다. 이미 가져간 Task는 끝까지 갑니다. 취소하고 새 Story로 다시 시작하세요.";
const H = "a".repeat(32);
const DRAFT = "# Story: 쿠폰 발급\n\n## Decisions\n- ASSUMED: 쿠폰은 한 번만 쓴다\n";
const DESIGN = "# 설계\n\n1. api: 쿠폰 발급 API\n";
const SHA = (n) => String(n).padStart(40, "0");
const merged = (n) => ({ prUrl: "https://github.example.com/team/app-be/pull/7", mergeCommit: SHA(n), summary: "s", assumptions: [] });
const unline = (html) => html.replace(/<(?:span|b) class="ln">([^<]*)<\/(?:span|b)>/g, "$1");

/** Old-engine plans in every unfinished state, plus finished ones, on one PlanBoard. */
function planWorld(ctx = setup()) {
  const { board, plans, pl, be, fe, linkOf, node, check } = ctx;
  const plBe = linkOf(pl, be);
  const { projectId } = board.createProject(plBe, "쿠폰 개편", [{ repoId: be, baseBranch: "main" }, { repoId: fe, baseBranch: "develop" }]);
  const create = (risk = "normal") => plans.createPlan(pl, { projectId, title: "쿠폰 발급", intent: "쿠폰을 한 번에 발급하고 싶어요.", risk }).planId;
  const view = (id) => plans.plan({ member: pl }, id);
  const post = (id, r) => {
    const lease = plans.next(plBe, H);
    assert.equal(lease?.plan.id, id);
    return plans.result(plBe, H, id, lease.leaseId, lease.revision, r);
  };
  const approve = (id, gate = "G1") => {
    const v = view(id);
    return plans.approve(pl, id, gate, v.revision, (gate === "G1" ? v.draft : v.design).hash);
  };
  const publish = (id) =>
    board.publishStory(plBe, {
      projectId, title: "쿠폰 발급", body: DRAFT, risk: "normal", key: planStoryKey(id),
      graph: { nodes: [node("api", be, ["src/api.ts"])], edges: [] }, storyVerify: [{ repoId: be, checks: [check] }],
    });
  const ids = {};
  ids.questions = create();
  post(ids.questions, { kind: "questions", questions: [{ id: "Q1", text: "질문", reason: "이유", blocking: false }] });
  ids.draft = create();
  post(ids.draft, { kind: "draft", text: DRAFT, story: { title: "쿠폰 발급" } });
  ids.awaitingG3 = create("high");
  post(ids.awaitingG3, { kind: "draft", text: DRAFT, story: { title: "쿠폰 발급" } });
  approve(ids.awaitingG3);
  post(ids.awaitingG3, { kind: "design", text: DESIGN, split: { tasks: [] } });
  ids.failed = create();
  post(ids.failed, { kind: "failed", reason: "AI 실행 실패\n자세한 기록" });
  ids.cancelled = create();
  plans.cancel({ member: pl }, ids.cancelled, view(ids.cancelled).revision);
  // Both drafts before either approval: a splitting plan is Office work, and the lease goes to the oldest.
  ids.splittingDraftStory = create();
  post(ids.splittingDraftStory, { kind: "draft", text: DRAFT, story: { title: "쿠폰 발급" } });
  ids.splittingOpened = create();
  post(ids.splittingOpened, { kind: "draft", text: DRAFT, story: { title: "쿠폰 발급" } });
  approve(ids.splittingDraftStory);
  approve(ids.splittingOpened);
  const draftStory = publish(ids.splittingDraftStory);
  const openedStory = publish(ids.splittingOpened);
  board.openStory(plBe, openedStory.storyId);
  // Queued last: the Office's lease goes to the oldest plan with Office work, and every post above took its own.
  ids.queued = create();
  return { ...ctx, plBe, projectId, create, view, ids, draftStory, openedStory };
}

test("E10: every unfinished old plan stops as failed with the line, its data kept; finished ones stay", () => {
  const w = planWorld();
  const { plans, view, ids } = w;
  const before = Object.fromEntries(Object.entries(ids).map(([k, id]) => [k, view(id)]));
  assert.equal(plans.stopOldWay(), 6);
  for (const k of ["queued", "questions", "draft", "awaitingG3", "splittingDraftStory"]) {
    const v = view(ids[k]);
    assert.equal(v.state, "failed", k);
    assert.equal(v.failure.reason, PLAN_LINE, k);
    assert.equal(v.oldWay, true);
    assert.equal(v.revision, before[k].revision + 1, k);
    // The record is kept as it was.
    assert.deepEqual(v.rounds, before[k].rounds, k);
    assert.deepEqual(v.draft, before[k].draft, k);
    assert.deepEqual(v.design, before[k].design, k);
    assert.deepEqual(v.g1, before[k].g1, k);
    assert.equal(v.intent, before[k].intent, k);
    // Only 취소: the old path's retry never brings it back.
    assert.deepEqual(v.actions, { answer: false, rewrite: false, approve: "no", retry: false, cancel: true }, k);
  }
  // A plan whose Story already opened ends open with that Story, as its cancel would.
  assert.equal(view(ids.splittingOpened).state, "open");
  assert.equal(view(ids.splittingOpened).story.id, w.openedStory.storyId);
  // Finished plans are untouched; a failed one keeps its reason but is not retried either.
  assert.deepEqual({ ...view(ids.cancelled), oldWay: false, actions: before.cancelled.actions }, { ...before.cancelled, oldWay: false });
  assert.equal(view(ids.failed).failure.reason, "AI 실행 실패\n자세한 기록");
  assert.equal(view(ids.failed).revision, before.failed.revision);
  assert.equal(view(ids.failed).actions.retry, false);
  // Again on the next start: nothing left to change.
  assert.equal(plans.stopOldWay(), 0);
});

test("E10: a stopped old plan is never leased or retried, and its cancel still works", () => {
  const w = planWorld();
  const { plans, view, ids, plBe, pl, board } = w;
  plans.stopOldWay();
  assert.equal(plans.next(plBe, H), null);
  for (const id of [ids.queued, ids.failed])
    assert.throws(() => plans.retry(pl, id, view(id).revision), (e) => e.code === "OLD_WAY" && e.status === 409 && e.message === PLAN_LINE);
  assert.equal(view(ids.queued).state, "failed");
  plans.cancel({ member: pl }, ids.splittingDraftStory, view(ids.splittingDraftStory).revision);
  assert.equal(view(ids.splittingDraftStory).state, "cancelled");
  // Its published draft Story is cancelled with it, so it never opens.
  assert.equal(board.story({ member: pl }, w.draftStory.storyId).state, "cancelled");
});

test("D8: an old open Story hands out no new Task; the claimed one finishes; the Story check is not handed out", () => {
  const { board, c, b, be, fe, linkOf, plBe, pub, pl } = opened();
  const cBe = linkOf(c, be);
  // C took api before the upgrade; copy (be) is ready and nobody has it.
  const api = board.claimNext(cBe);
  assert.equal(api.title, "api");
  assert.equal(board.stopOldWay(), 1);
  assert.equal(board.oldWayStopped(pub.storyId), true);
  // The claimed attempt goes on to its merge.
  board.heartbeat(cBe, api.taskId, api.claimId, "build");
  board.mergeLock(cBe, api.taskId, api.claimId);
  board.reportMerged(cBe, api.taskId, api.claimId, merged(api.number));
  // ui (fe) is ready now and copy (be) was: neither is handed out, automatically or on the web.
  assert.equal(board.claimNext(cBe), null);
  assert.equal(board.claimNext(linkOf(b, fe)), null);
  const ui = board.story({ member: pl }, pub.storyId).tasks.find((t) => t.nodeId === "ui");
  assert.equal(ui.state, "ready");
  assert.throws(
    () => board.pickTask(b, ui.id, new Set([fe])),
    (e) => e.code === "OLD_WAY" && e.status === 409 && e.message === STORY_LINE,
  );
  assert.equal(board.taskActions(b, ui.id, new Set([fe])).pick, "no");
  assert.deepEqual(board.memberWork(b.id, new Set([fe])).ready, []);
  // A Story check never starts either.
  assert.deepEqual(board.inbox(plBe).verifyReady, []);
  // The data stays: nothing was cancelled.
  assert.equal(board.story({ member: pl }, pub.storyId).state, "open");
});

test("D8: a failed claimed Task may be rerun by its assignee; the Story check of an all-merged old Story is refused", () => {
  const ctx = setup();
  const { board, c, be, linkOf } = ctx;
  const { plBe, pub } = opened(ctx);
  const cBe = linkOf(c, be);
  const api = board.claimNext(cBe);
  board.reportFailed(cBe, api.taskId, api.claimId, "재검증 실패");
  board.stopOldWay();
  const again = board.rerun(cBe, api.taskId, "다시");
  board.mergeLock(cBe, again.taskId, again.claimId);
  board.reportMerged(cBe, again.taskId, again.claimId, merged(api.number));
  // The others are cancelled by the PL, so every work Task has ended and the check is ready, but not handed out.
  for (const t of board.story({ member: ctx.pl }, pub.storyId).tasks.filter((t) => t.kind === "work" && t.state !== "merged"))
    board.cancelTask(plBe, t.id);
  assert.deepEqual(board.inbox(plBe).verifyReady, []);
  assert.throws(() => board.claimVerify(plBe, pub.storyId), (e) => e.code === "OLD_WAY" && e.message === STORY_LINE);
});

test("D8: the stop is taken once; a Story published after it (team upload, O2) hands out Tasks as before", () => {
  const ctx = setup();
  const { board, c, be, linkOf, node, check } = ctx;
  const { plBe, projectId } = opened(ctx);
  assert.equal(board.stopOldWay(), 1);
  const later = board.publishStory(plBe, {
    projectId, title: "나중 Story", body: "# Story", risk: "normal", key: "k2",
    graph: { nodes: [node("later", be, ["src/later.ts"])], edges: [] }, storyVerify: [{ repoId: be, checks: [check] }],
  });
  board.openStory(plBe, later.storyId);
  // A second start stops nothing more.
  assert.equal(board.stopOldWay(), 0);
  assert.equal(board.oldWayStopped(later.storyId), false);
  const t = board.claimNext(linkOf(c, be));
  assert.equal(t.title, "later");
});

test("D8: the PL (or an admin) cancels a stopped old Story on the web, not while a Task merges; others cannot", () => {
  const ctx = setup();
  const { board, c, b, be, linkOf, admin, pl } = ctx;
  const { pub } = opened(ctx);
  const cBe = linkOf(c, be);
  const api = board.claimNext(cBe);
  board.stopOldWay();
  board.mergeLock(cBe, api.taskId, api.claimId);
  assert.throws(() => board.cancelUpload({ member: pl }, pub.storyId), (e) => e.code === "LOCKED");
  assert.throws(() => board.cancelUpload({ member: b }, pub.storyId), (e) => e.code === "FORBIDDEN");
  board.mergeUnlock(cBe, api.taskId, api.claimId);
  board.cancelUpload({ member: admin }, pub.storyId);
  assert.equal(board.story({ member: pl }, pub.storyId).state, "cancelled");
});

/** A LAN hub with the PL and B signed in, the PL owning both repos: the pages of a stopped plan and Story. */
async function pages(t) {
  const h = await startTestHub(t);
  const { store, board, plans, enter } = h;
  const signIn = async (raw) => {
    const w = await enter(raw);
    return { ...w, member: store.session(w.cookie.split("=")[1]).member };
  };
  const admin = await signIn(store.bootstrapAdmin());
  const pl = await signIn(store.createInvite(admin.member, "PL")), b = await signIn(store.createInvite(admin.member, "B"));
  const be = store.addRepo(admin.member, "app-be", "git@github.example.com:team/app-be.git");
  store.addOwner(admin.member, be, pl.member.id);
  store.addOwner(admin.member, be, b.member.id);
  store.removeOwner(admin.member, be, admin.member.id);
  const plBe = store.link(store.pair(store.createLinkCode(pl.member, be), "https://github.example.com/team/app-be").token);
  const { projectId } = board.createProject({ member: pl.member }, "쿠폰 개편", [{ repoId: be, baseBranch: "main" }]);
  const get = async (path, who) => unline((await h.call("GET", path, { cookie: who.cookie })).text).replace(/<header>[\s\S]*?<\/header>/, "");
  return { ...h, plans, board, pl, b, be, plBe, projectId, get };
}

test("E10 page: a stopped old plan shows the line with 취소 and no 다시 시도; others read the line", async (t) => {
  const w = await pages(t);
  const id = w.plans.createPlan(w.pl.member, { projectId: w.projectId, title: "쿠폰 발급", intent: "쿠폰", risk: "normal" }).planId;
  w.plans.stopOldWay();
  const html = await w.get(`/plans/${id}`, w.pl);
  assert.ok(html.includes(`<b>${PLAN_LINE}</b>`));
  assert.ok(html.includes(`action="/plans/${id}/cancel"`));
  assert.ok(!html.includes("다시 시도"));
  // The cancel form shows once, open in the card, not folded again at the bottom.
  assert.equal(html.split(`action="/plans/${id}/cancel"`).length, 2);
  assert.ok(!html.includes("이 기획 그만두기"));
  const other = await w.get(`/plans/${id}`, w.b);
  assert.ok(other.includes(`<b>${PLAN_LINE}</b>`));
  assert.ok(!other.includes(`action="/plans/${id}/cancel"`));
});

test("E10 page: an old plan that had failed for another reason says that reason, then the line, without 다시 시도", async (t) => {
  const w = await pages(t);
  const id = w.plans.createPlan(w.pl.member, { projectId: w.projectId, title: "쿠폰 발급", intent: "쿠폰", risk: "normal" }).planId;
  const lease = w.plans.next(w.plBe, H);
  w.plans.result(w.plBe, H, id, lease.leaseId, lease.revision, { kind: "failed", reason: "AI 실행 실패" });
  w.plans.stopOldWay();
  const html = await w.get(`/plans/${id}`, w.pl);
  assert.ok(html.indexOf("<b>AI 실행 실패</b>") < html.indexOf(`<b>${PLAN_LINE}</b>`));
  assert.ok(html.indexOf("<b>AI 실행 실패</b>") > 0);
  assert.ok(!html.includes("다시 시도"));
});

test("D8 page: a stopped old Story says why on its page, with 취소 for its PL only", async (t) => {
  const w = await pages(t);
  const check = { id: "V1", argv: ["npm", "test"], timeoutMs: 60000 };
  const pub = w.board.publishStory(w.plBe, {
    projectId: w.projectId, title: "쿠폰 발급", body: "# Story", risk: "normal", key: "k1",
    graph: { nodes: [{ id: "api", repoId: w.be, title: "api", spec: "api 설명", files: ["src/api.ts"], verify: [check] }], edges: [] },
    storyVerify: [{ repoId: w.be, checks: [check] }],
  });
  w.board.openStory(w.plBe, pub.storyId);
  const before = await w.get(`/stories/${pub.storyId}`, w.pl);
  assert.ok(!before.includes(STORY_LINE));
  w.board.stopOldWay();
  const html = await w.get(`/stories/${pub.storyId}`, w.pl);
  assert.ok(html.includes(`<b>${STORY_LINE}</b>`));
  assert.ok(html.includes(`action="/stories/${pub.storyId}/cancel"`));
  const other = await w.get(`/stories/${pub.storyId}`, w.b);
  assert.ok(other.includes(`<b>${STORY_LINE}</b>`));
  assert.ok(!other.includes(`action="/stories/${pub.storyId}/cancel"`));
});

test("E10: startHub on data from before the upgrade stops the old plans and Stories, once, and keeps the data", async (t) => {
  const data = mkdtempSync(join(tmpdir(), "hub-old-way-"));
  t.after(() => rmSync(data, { recursive: true, force: true }));
  mkdirSync(join(data, "team-hub"), { recursive: true, mode: 0o700 });
  const file = join(data, "team-hub", "hub.sqlite");
  // The Hub as it was: an old plan waiting for its Office and an open Story.
  let planId, storyId;
  {
    const db = new DatabaseSync(file);
    const store = new HubStore(db);
    const board = new StoryBoard(db);
    const plans = new PlanBoard(db, board);
    const admin = store.acceptInvite(store.bootstrapAdmin(), "mac").member;
    const pl = store.acceptInvite(store.createInvite(admin, "PL"), "PL").member;
    const be = store.addRepo(admin, "app-be", "git@github.example.com:team/app-be.git");
    store.addOwner(admin, be, pl.id);
    const plBe = store.link(store.pair(store.createLinkCode(pl, be), "https://github.example.com/team/app-be").token);
    const { projectId } = board.createProject(plBe, "쿠폰 개편", [{ repoId: be, baseBranch: "main" }]);
    planId = plans.createPlan(pl, { projectId, title: "쿠폰 발급", intent: "쿠폰", risk: "normal" }).planId;
    const check = { id: "V1", argv: ["npm", "test"], timeoutMs: 60000 };
    storyId = board.publishStory(plBe, {
      projectId, title: "열린 Story", body: "# Story", risk: "normal", key: "k1",
      graph: { nodes: [{ id: "api", repoId: be, title: "api", spec: "s", files: ["a.ts"], verify: [check] }], edges: [] },
      storyVerify: [{ repoId: be, checks: [check] }],
    }).storyId;
    board.openStory(plBe, storyId);
    db.close();
  }
  const input = { mode: "proxy", publicUrl: "https://h.example", listenHost: "127.0.0.1", listenPort: 0, dataDir: data };
  const env = { PAZMO_HUB_KIT_SOURCE: "off" };
  const hub = await startHub(input, env);
  await hub.stop();
  const read = () => {
    const db = new DatabaseSync(file);
    try {
      return {
        plan: { ...db.prepare("SELECT state,failure,intent FROM hub_plans WHERE id=?").get(planId) },
        stopped: db.prepare("SELECT story_id FROM hub_old_way_stories").all().map((r) => r.story_id),
        story: db.prepare("SELECT state FROM hub_stories WHERE id=?").get(storyId).state,
      };
    } finally {
      db.close();
    }
  };
  const after = read();
  assert.equal(after.plan.state, "failed");
  assert.deepEqual(JSON.parse(after.plan.failure), { reason: PLAN_LINE, from: "queued" });
  assert.equal(after.plan.intent, "쿠폰");
  assert.deepEqual(after.stopped, [storyId]);
  assert.equal(after.story, "open");
  // A second start changes nothing.
  const again = await startHub(input, env);
  await again.stop();
  assert.deepEqual(read(), after);
});
