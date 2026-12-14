import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { verifyCandidate } from "../src/core/candidates.ts";
import { loadRoleProfile } from "../src/runners/role-profiles.ts";
import { SPLIT_LINE_MAX, acceptRepoSplit, repoSplitPacket, repoSplitPrompt } from "../src/runners/repo-split.ts";
import { repoFolders } from "../src/runners/team-planning.ts";
import { KitPlanBoard } from "../src/hub/kit-plan-store.ts";
import { KIT_PLAN_LIMITS } from "../src/hub/kit-plan-protocol.ts";
import { createKitSplitter } from "../src/team/kit-splitter.ts";
import { planFailure, planLink } from "../src/team/plan-link.ts";
import { startTestHub } from "./hub-fixture.mjs";
import { BE, FE, PLAN_ID, fakePlanGit, fakePlanLink, hubError, scriptedTurns, turn } from "./plan-fixture.mjs";

// hub-story-runs-on-kit T5 (D4): the PL Office's repo split of a kit plan. Scripted turns only; never live output.
// The hubs these tests start never look for the kit on the network (D10).
process.env.PAZMO_HUB_KIT_SOURCE = "off";

const REPOS = [
  { id: BE, name: "app-be", baseBranch: "main" },
  { id: FE, name: "app-fe", baseBranch: "develop" },
];
/** A kit plan as `kit-split-next` hands it out (KitSplitRecord). */
const splitPlan = (over = {}) => ({
  id: PLAN_ID,
  projectId: "p-1",
  plMemberId: "m-pl",
  title: "주문 내역 화면",
  intent: "주문 내역 화면을 만들고 싶습니다.\n고객은 지난 주문을 봅니다.",
  direct: false,
  repos: REPOS,
  ...over,
});
const leaseOf = (plan = splitPlan(), { leaseId = "K1", revision = 1 } = {}) => ({ leaseId, revision, plan });
const PROPOSAL = {
  shares: [
    { repo: "app-be", text: "주문 내역 API를 추가합니다." },
    { repo: "app-fe", text: "주문 내역 화면에서 그 API를 부릅니다." },
  ],
};

async function until(ready, what) {
  for (let i = 0; i < 2000; i++) {
    if (ready()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.fail(`timed out waiting: ${what}`);
}

/** A splitter over lanes for `names`, each with a fake plan link; one scripted engine; fake git. */
function world(t, { names = ["app-be", "app-fe"], answers = [], beatMs, recheckMs } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "pazmo-kit-split-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const ids = { "app-be": BE, "app-fe": FE };
  const w = {
    root,
    logs: [],
    seen: [],
    turnsOn: [],
    state: { verifying: false },
    canStart: true,
    git: fakePlanGit({ "/co/app-be": [{ path: "src/a.ts" }], "/co/app-fe": [{ path: "web/index.html" }] }),
    lanes: names.map((name) => ({ project: `/repos/${name}`, checkout: `/co/${name}`, repoId: ids[name], link: fakePlanLink(ids[name], [], name) })),
    get first() {
      return w.lanes[0];
    },
    results: () => w.first.link.kitCalls.filter(([what]) => what === "kitSplitResult"),
    lastResult: () => w.first.link.kitCalls.filter(([what]) => what === "kitSplitResult").at(-1)?.[4],
  };
  const turnOf = scriptedTurns(w.state, answers, w.seen);
  w.splitter = createKitSplitter({
    root,
    lanes: () => w.lanes,
    engineOf: (project) => ({
      planTurn: (packet, candidate, signal) => {
        w.turnsOn.push(project);
        return turnOf(packet, candidate, signal);
      },
    }),
    canStart: () => w.canStart,
    git: w.git,
    beatMs,
    recheckMs,
    log: (line) => w.logs.push(line),
  });
  t.after(() => w.splitter.stop());
  return w;
}
const firstLine = (reason) => reason.split("\n")[0];

test("E2: a kit plan awaiting its split runs one split turn over both repos' snapshots and posts one line per repo in the order given", async (t) => {
  const w = world(t, { answers: [PROPOSAL] });
  w.first.link.kitLease = leaseOf(splitPlan(), { leaseId: "K1", revision: 3 });
  assert.deepEqual(await w.splitter.tick(), { ran: true, planId: PLAN_ID, posted: "proposal" });
  assert.deepEqual(w.turnsOn, ["/repos/app-be"], "one turn, on the engine of the lane that leased it");
  const { packet, candidate } = w.seen[0];
  assert.equal(packet.role, "split");
  assert.equal(packet.requestId, PLAN_ID);
  assert.equal(packet.request, splitPlan().intent);
  assert.deepEqual(packet.profile, loadRoleProfile("split"), "the pinned split role");
  assert.deepEqual(packet.repos, [
    { folder: "app-be", name: "app-be", baseBranch: "main" },
    { folder: "app-fe", name: "app-fe", baseBranch: "develop" },
  ]);
  assert.ok(verifyCandidate(candidate), "a frozen read-only snapshot");
  assert.ok(candidate.directory.startsWith(join(w.root, "team", "kit-splits", PLAN_ID)));
  assert.deepEqual(
    w.git.calls.filter(([what]) => what === "fetchBaseTip"),
    [["fetchBaseTip", "/co/app-be", "main"], ["fetchBaseTip", "/co/app-fe", "develop"]],
    "each repo at the tip of its base branch",
  );
  assert.deepEqual(w.results(), [
    ["kitSplitResult", PLAN_ID, "K1", 3, { kind: "proposal", shares: [{ repoId: BE, text: "주문 내역 API를 추가합니다." }, { repoId: FE, text: "주문 내역 화면에서 그 API를 부릅니다." }] }],
  ]);
  // The order is the model's, not the project's: fe first stays fe first.
  const again = world(t, { answers: [{ shares: [PROPOSAL.shares[1]] }] });
  again.first.link.kitLease = leaseOf();
  await again.splitter.tick();
  assert.deepEqual(again.lastResult(), { kind: "proposal", shares: [{ repoId: FE, text: "주문 내역 화면에서 그 API를 부릅니다." }] }, "one repo is a split too");
});

test("the split prompt names every repo folder, the schema and the limits, and carries the pinned split role", () => {
  const packet = repoSplitPacket({ planId: PLAN_ID, title: "주문 내역 화면", intent: splitPlan().intent, repos: repoFolders(REPOS) });
  const prompt = repoSplitPrompt(packet);
  assert.ok(prompt.startsWith(loadRoleProfile("split").files[0].content));
  assert.match(prompt, /\/candidate\/tree\/app-be: repository app-be \(folder app-be\), base branch main/);
  assert.match(prompt, /\/candidate\/tree\/app-fe: repository app-fe \(folder app-fe\), base branch develop/);
  assert.match(prompt, /shares: 1-2 items in the order the repositories run/);
  assert.match(prompt, new RegExp(`at most ${SPLIT_LINE_MAX} characters`));
  assert.match(prompt, /written in Korean/);
  assert.match(prompt, /BEGIN REPO SPLIT TASK DATA\n.*"inputDigest":"[a-f0-9]{64}".*\nEND REPO SPLIT TASK DATA$/s);
  assert.throws(() => repoSplitPrompt({ ...packet, request: "다른 일" }), /PLANNING_INVALID|Planning evidence/);
});

test("the split's output is checked strictly: each refusal posts failed with the planner's plain line and the rule it broke", async (t) => {
  const cases = [
    ["a repo outside the plan", { shares: [{ repo: "app-ops", text: "배포 설정을 바꿉니다." }] }, /report\.shares\[0\]\.repo: not a folder of packet\.repos/],
    ["a repo twice", { shares: [PROPOSAL.shares[0], { repo: "app-be", text: "테스트를 더합니다." }] }, /report\.shares\[1\]\.repo: named twice/],
    ["no repo", { shares: [] }, /report\.shares: 0 items/],
    ["two lines", { shares: [{ repo: "app-be", text: "API를 추가합니다.\n그리고 테스트도." }] }, /report\.shares\[0\]\.text: line break/],
    ["a long line", { shares: [{ repo: "app-be", text: "가".repeat(SPLIT_LINE_MAX + 1) }] }, /report\.shares\[0\]\.text: too long/],
    ["an empty line", { shares: [{ repo: "app-be", text: "   " }] }, /report\.shares\[0\]\.text: empty/],
    ["an extra key", { shares: [{ repo: "app-be", text: "API를 추가합니다.", order: 1 }] }, /report\.shares\[0\]: unexpected order/],
    ["no shares key", { repos: PROPOSAL.shares }, /report: missing shares/],
  ];
  for (const [what, body, rule] of cases) {
    const w = world(t, { answers: [body] });
    w.first.link.kitLease = leaseOf();
    assert.deepEqual(await w.splitter.tick(), { ran: true, planId: PLAN_ID, posted: "failed" }, what);
    const { reason } = w.lastResult();
    assert.equal(firstLine(reason), "AI의 답을 읽지 못했습니다. 다시 시도하세요.", what);
    assert.match(reason, rule, what);
  }
});

test("S4, E4: a line not in the request's language is taken as written; the prompt still asks for the request's language", async (t) => {
  // A Korean request with one English line: the proposal reaches the Hub with that line verbatim, beside the Korean one.
  const mixed = { shares: [{ repo: "app-be", text: "Add the order history API." }, PROPOSAL.shares[1]] };
  const w = world(t, { answers: [mixed] });
  w.first.link.kitLease = leaseOf();
  assert.deepEqual(await w.splitter.tick(), { ran: true, planId: PLAN_ID, posted: "proposal" });
  assert.deepEqual(w.lastResult(), {
    kind: "proposal",
    shares: [{ repoId: BE, text: "Add the order history API." }, { repoId: FE, text: "주문 내역 화면에서 그 API를 부릅니다." }],
  });
  const prompt = repoSplitPrompt(w.seen[0].packet);
  assert.match(prompt, /Each text is written in Korean, the language of the request\./);
  const limits = prompt.split("Output limits")[1].split("\n").filter((l) => l.startsWith("- "));
  assert.equal(limits.some((l) => /language/.test(l)), false, "the language is asked for, not listed among the limits Office rejects on");

  // An English request: English lines as before, and a Korean line is taken too.
  const packet = repoSplitPacket({ planId: PLAN_ID, title: "Order history", intent: "Add an order history page.", repos: repoFolders(REPOS) });
  assert.match(repoSplitPrompt(packet), /Each text is written in the language of the request\./);
  const folders = repoFolders(REPOS);
  assert.deepEqual(acceptRepoSplit(packet, turn(packet, { shares: [{ repo: "app-fe", text: "Show the order history page." }] }), folders), [
    { repoId: FE, text: "Show the order history page." },
  ]);
  assert.deepEqual(acceptRepoSplit(packet, turn(packet, { shares: [{ repo: "app-fe", text: "주문 내역 화면" }] }), folders), [{ repoId: FE, text: "주문 내역 화면" }]);
});

test("a runner the PL's Mac cannot use and a repo without a ready lane fail with the planner's own words", async (t) => {
  const refused = { closed: true, result: { exitCode: null, signal: null, stdout: "", stderr: "", timedOut: false, error: "RUNNER_NOT_READY claude: claude에 로그인하세요." } };
  const w = world(t, { answers: [refused] });
  w.first.link.kitLease = leaseOf();
  await w.splitter.tick();
  assert.equal(firstLine(w.lastResult().reason), "PL Mac의 AI 실행기(claude)를 쓸 수 없습니다: 준비 안 됨. 해결한 뒤 다시 시도하세요.");

  const one = world(t, { names: ["app-be"], answers: [] });
  one.first.link.kitLease = leaseOf();
  await one.splitter.tick();
  assert.equal(
    one.lastResult().reason,
    "레포 app-fe을(를) PL의 Mac에서 쓸 수 없습니다(연결 없음 또는 gh 로그인 필요). 내 Mac 화면에서 확인한 뒤 다시 시도하세요.",
  );
  assert.equal(one.seen.length, 0, "no turn without every repo");
});

test("a turn not now (BUSY) posts nothing and a heartbeat cut stops the turn without a result", async (t) => {
  const w = world(t, {
    answers: [
      () => {
        throw Object.assign(new Error("busy"), { code: "BUSY" });
      },
    ],
  });
  w.first.link.kitLease = leaseOf();
  assert.deepEqual(await w.splitter.tick(), { ran: true, planId: PLAN_ID, posted: null });
  assert.equal(w.results().length, 0);

  let release;
  const cut = world(t, { beatMs: 10, answers: [(_packet, _candidate, signal) => new Promise((resolve) => (release = () => resolve(PROPOSAL), signal.addEventListener("abort", () => resolve(PROPOSAL))))] });
  cut.first.link.kitLease = leaseOf();
  cut.first.link.on.kitSplitHeartbeat = () => {
    throw hubError(409, "STATE", { state: "cancelled" });
  };
  const ticked = cut.splitter.tick();
  await until(() => cut.first.link.kitCalls.some(([what]) => what === "kitSplitHeartbeat"), "a heartbeat");
  assert.deepEqual(await ticked, { ran: true, planId: PLAN_ID, posted: null });
  assert.equal(cut.results().length, 0, "nothing posted after the Hub cut the lease");
  assert.ok(cut.logs.some((line) => line.includes("no longer this Office's")));
  release?.();
});

test("a result the Hub did not take is sent again on the same lease without a second turn; a 400 becomes a failed saying so", async (t) => {
  const w = world(t, { answers: [PROPOSAL] });
  w.first.link.kitLease = leaseOf();
  let refuse = true;
  w.first.link.on.kitSplitResult = () => {
    if (refuse) throw hubError(503, "UNAVAILABLE");
  };
  assert.deepEqual(await w.splitter.tick(), { ran: true, planId: PLAN_ID, posted: null });
  assert.equal(w.first.link.kitLease.leaseId, "K1", "the Hub still holds the lease");
  refuse = false;
  assert.deepEqual(await w.splitter.tick(), { ran: true, planId: PLAN_ID, posted: "proposal" });
  assert.equal(w.seen.length, 1, "one turn in all");
  assert.equal(w.results().length, 2);

  const bad = world(t, { answers: [PROPOSAL] });
  bad.first.link.kitLease = leaseOf();
  bad.first.link.on.kitSplitResult = (r) => {
    if (r.kind === "proposal") throw hubError(400, "INVALID");
  };
  assert.deepEqual(await bad.splitter.tick(), { ran: true, planId: PLAN_ID, posted: "failed" });
  assert.match(firstLine(bad.lastResult().reason), /^Hub가 이 Office의 결과를 받지 않았습니다/);
});

test("a Hub without kit plan routes is said once and left alone; KIT_GONE is a lease that ended", async (t) => {
  const w = world(t, { recheckMs: 1000 });
  w.first.link.on.kitSplitNext = () => {
    throw hubError(404, "NOT_FOUND");
  };
  assert.deepEqual(await w.splitter.tick(), { ran: false, why: "hub-too-old" });
  assert.deepEqual(await w.splitter.tick(), { ran: false, why: "hub-too-old" });
  assert.equal(w.first.link.kitCalls.length, 1, "not asked again inside recheckMs");
  assert.equal(w.logs.filter((line) => line.includes("no kit plan routes")).length, 1);
  assert.equal(planFailure(hubError(404, "KIT_GONE")), "gone");
});

test("no work, no lane, or a plan step that may not start now: the splitter asks nothing or runs nothing", async (t) => {
  const w = world(t);
  assert.deepEqual(await w.splitter.tick(), { ran: false, why: "none" });
  w.canStart = false;
  assert.deepEqual(await w.splitter.tick(), { ran: false, why: "busy" });
  w.canStart = true;
  w.lanes = [];
  assert.deepEqual(await w.splitter.tick(), { ran: false, why: "no-lane" });
});

test("E2 over a real Hub: the PL Office's split reaches the plan page's proposal through the PL's link, in the model's order", async (t) => {
  const kit = { current: () => ({ version: "0.5.2", commit: "a".repeat(40) }) };
  let kitPlans;
  const h = await startTestHub(t, { kitPlans: (db, board, clock) => (kitPlans = new KitPlanBoard(db, board, kit, clock)) });
  const { store, board } = h;
  const admin = store.acceptInvite(store.bootstrapAdmin(), "mac").member;
  const pl = store.acceptInvite(store.createInvite(admin, "PL"), "PL").member;
  const be = store.addRepo(admin, "app-be", "git@github.example.com:team/app-be.git");
  const fe = store.addRepo(admin, "app-fe", "git@github.example.com:team/app-fe.git");
  for (const r of [be, fe]) store.addOwner(admin, r, pl.id);
  const token = store.pair(store.createLinkCode(pl, be), "https://github.example.com/team/app-be").token;
  const { projectId } = board.createProject(store.link(token), "주문", [{ repoId: be, baseBranch: "main" }, { repoId: fe, baseBranch: "develop" }]);
  const { planId } = kitPlans.createPlan(pl, { projectId, title: "주문 내역 화면", intent: "주문 내역 화면을 만들고 싶습니다.", direct: false });

  const root = realpathSync(mkdtempSync(join(tmpdir(), "pazmo-kit-split-hub-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cfg = { hub: h.hub.url, caPem: h.tls.caPem, fingerprint: h.tls.fingerprint, token, memberId: pl.id, memberName: "PL", repoId: be, repoName: "app-be" };
  const link = planLink(cfg, undefined, "d".repeat(32), "e".repeat(40));
  const seen = [];
  const splitter = createKitSplitter({
    root,
    lanes: () => [
      { project: "/repos/app-be", checkout: "/co/app-be", repoId: be, link },
      { project: "/repos/app-fe", checkout: "/co/app-fe", repoId: fe, link },
    ],
    engineOf: () => ({
      planTurn: scriptedTurns({}, [{ shares: [{ repo: "app-fe", text: "주문 내역 화면을 만듭니다." }, { repo: "app-be", text: "주문 내역 API를 더합니다." }] }], seen),
    }),
    canStart: () => true,
    git: fakePlanGit(),
    log: () => {},
  });
  t.after(() => splitter.stop());
  assert.deepEqual(await splitter.tick(), { ran: true, planId, posted: "proposal" });
  const view = kitPlans.plan({ member: pl }, planId);
  assert.equal(view.state, "proposed");
  assert.deepEqual(view.proposal, [{ repoId: fe, text: "주문 내역 화면을 만듭니다." }, { repoId: be, text: "주문 내역 API를 더합니다." }]);
  assert.equal(view.leased, false, "the lease ended with the result");
  assert.deepEqual(await splitter.tick(), { ran: false, why: "none" }, "nothing more to split");

  // A failed split reaches the PL with the planner's words and this Office's commit line.
  const second = kitPlans.createPlan(pl, { projectId, title: "다른 일", intent: "다른 일을 하고 싶습니다.", direct: false }).planId;
  const failing = createKitSplitter({
    root,
    lanes: () => [{ project: "/repos/app-be", checkout: "/co/app-be", repoId: be, link }],
    engineOf: () => ({ planTurn: async () => assert.fail("no turn without every repo") }),
    canStart: () => true,
    git: fakePlanGit(),
    log: () => {},
  });
  t.after(() => failing.stop());
  assert.deepEqual(await failing.tick(), { ran: true, planId: second, posted: "failed" });
  const failed = kitPlans.plan({ member: pl }, second);
  assert.equal(failed.state, "failed");
  assert.match(JSON.stringify(failed.failure), /레포 app-fe을\(를\) PL의 Mac에서 쓸 수 없습니다.*Office eeeeeee/);
});

test("S4, E4 over a real Hub: a Korean request's English line reaches the proposal as written, and the PL changes it and starts", async (t) => {
  const kit = { current: () => ({ version: "0.5.2", commit: "a".repeat(40) }) };
  let kitPlans;
  const h = await startTestHub(t, { kitPlans: (db, board, clock) => (kitPlans = new KitPlanBoard(db, board, kit, clock)) });
  const { store, board } = h;
  const admin = store.acceptInvite(store.bootstrapAdmin(), "mac").member;
  const pl = store.acceptInvite(store.createInvite(admin, "PL"), "PL").member;
  const be = store.addRepo(admin, "app-be", "git@github.example.com:team/app-be.git");
  const fe = store.addRepo(admin, "app-fe", "git@github.example.com:team/app-fe.git");
  for (const r of [be, fe]) store.addOwner(admin, r, pl.id);
  const token = store.pair(store.createLinkCode(pl, be), "https://github.example.com/team/app-be").token;
  const { projectId } = board.createProject(store.link(token), "주문", [{ repoId: be, baseBranch: "main" }, { repoId: fe, baseBranch: "develop" }]);
  const { planId } = kitPlans.createPlan(pl, { projectId, title: "주문 내역 화면", intent: "주문 내역 화면을 만들고 싶습니다.", direct: false });

  const root = realpathSync(mkdtempSync(join(tmpdir(), "pazmo-kit-split-hub-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cfg = { hub: h.hub.url, caPem: h.tls.caPem, fingerprint: h.tls.fingerprint, token, memberId: pl.id, memberName: "PL", repoId: be, repoName: "app-be" };
  const link = planLink(cfg, undefined, "d".repeat(32), "e".repeat(40));
  const splitter = createKitSplitter({
    root,
    lanes: () => [
      { project: "/repos/app-be", checkout: "/co/app-be", repoId: be, link },
      { project: "/repos/app-fe", checkout: "/co/app-fe", repoId: fe, link },
    ],
    engineOf: () => ({
      planTurn: scriptedTurns({}, [{ shares: [{ repo: "app-be", text: "Add the order history API." }, { repo: "app-fe", text: "주문 내역 화면을 만듭니다." }] }], []),
    }),
    canStart: () => true,
    git: fakePlanGit(),
    log: () => {},
  });
  t.after(() => splitter.stop());
  assert.deepEqual(await splitter.tick(), { ran: true, planId, posted: "proposal" });
  const view = kitPlans.plan({ member: pl }, planId);
  assert.equal(view.state, "proposed");
  assert.deepEqual(view.proposal, [{ repoId: be, text: "Add the order history API." }, { repoId: fe, text: "주문 내역 화면을 만듭니다." }], "the English line as the AI wrote it");

  kitPlans.confirmSplit(pl, planId, view.revision, [{ repoId: be, text: "주문 내역 API를 더합니다." }, view.proposal[1]]);
  const started = kitPlans.plan({ member: pl }, planId);
  assert.equal(started.state, "running");
  assert.deepEqual(started.shares.map((s) => [s.repo.name, s.text, s.stage]), [
    ["app-be", "주문 내역 API를 더합니다.", "starting"],
    ["app-fe", "주문 내역 화면을 만듭니다.", "waiting"],
  ]);
});

test("tracker-records-kit-plans T6, E3: the split asks for each repo's estimate in whole minutes and posts it; none or null is taken without one, anything else fails", async (t) => {
  const packet = repoSplitPacket({ planId: PLAN_ID, title: "주문 내역 화면", intent: splitPlan().intent, repos: repoFolders(REPOS) });
  const prompt = repoSplitPrompt(packet);
  assert.match(prompt, /shares:\[\{repo:"<folder>",text:"<one line>",estimateMinutes:<whole minutes>\}\]/);
  assert.match(prompt, new RegExp(`- estimateMinutes: a whole number from 1 to ${KIT_PLAN_LIMITS.estimateMinutesMax}, .* in minutes \\(240 for 4 hours\\)\\.`));
  assert.match(loadRoleProfile("split").files[0].content, /estimate the working time its share takes/);

  const w = world(t, { answers: [{ shares: [{ ...PROPOSAL.shares[0], estimateMinutes: 240 }, { ...PROPOSAL.shares[1], estimateMinutes: 90 }] }] });
  w.first.link.kitLease = leaseOf();
  assert.deepEqual(await w.splitter.tick(), { ran: true, planId: PLAN_ID, posted: "proposal" });
  assert.deepEqual(w.lastResult(), {
    kind: "proposal",
    shares: [
      { repoId: BE, text: "주문 내역 API를 추가합니다.", estimateMinutes: 240 },
      { repoId: FE, text: "주문 내역 화면에서 그 API를 부릅니다.", estimateMinutes: 90 },
    ],
  });

  const folders = repoFolders(REPOS);
  const accept = (share) => acceptRepoSplit(packet, turn(packet, { shares: [share] }), folders);
  assert.deepEqual(accept({ repo: "app-fe", text: "화면", estimateMinutes: null }), [{ repoId: FE, text: "화면" }], "null: no estimate");
  assert.deepEqual(accept({ repo: "app-fe", text: "화면" }), [{ repoId: FE, text: "화면" }], "absent: no estimate");
  assert.deepEqual(accept({ repo: "app-fe", text: "화면", estimateMinutes: KIT_PLAN_LIMITS.estimateMinutesMax }), [
    { repoId: FE, text: "화면", estimateMinutes: KIT_PLAN_LIMITS.estimateMinutesMax },
  ]);
  for (const bad of [0, -30, 1.5, "240", "4시간", KIT_PLAN_LIMITS.estimateMinutesMax + 1, { hours: 4 }]) {
    const f = world(t, { answers: [{ shares: [{ ...PROPOSAL.shares[0], estimateMinutes: bad }] }] });
    f.first.link.kitLease = leaseOf();
    assert.deepEqual(await f.splitter.tick(), { ran: true, planId: PLAN_ID, posted: "failed" }, String(bad));
    assert.match(f.lastResult().reason, /report\.shares\[0\]\.estimateMinutes: not a whole number of minutes/, String(bad));
  }
});
