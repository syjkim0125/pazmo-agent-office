import test from "node:test";
import assert from "node:assert/strict";
import { startTestHub } from "./hub-fixture.mjs";
import { KitPlanBoard } from "../src/hub/kit-plan-store.ts";
import { KIT_REPORT_DOC_PATH, kitWa } from "../src/hub/kit-plan-protocol.ts";
import { MAC_OFFLINE_MS } from "../src/hub/store.ts";
import { teamTime } from "../src/hub/pages.ts";
import { KIT_RECORD_LIMITS } from "../src/hub/tracker-protocol.ts";

// The hubs these tests start never look for the kit on the network (hub-story-runs-on-kit D10).
process.env.PAZMO_HUB_KIT_SOURCE = "off";

const K1 = { version: "0.5.2", commit: "a".repeat(40) };
const H = "c".repeat(32);
const SHA = "1".repeat(40);
const EVIL = "<img src=x onerror=alert(1)>";
const SAFE = "&#60;img src=x onerror=alert(1)&#62;";
const CHANGED = "그사이 기획이 바뀌어 새 화면을 보여 드립니다. 확인한 뒤 다시 누르세요.";
/** U49: a page with its one-sentence-per-line marks taken off, for tests that compare words. */
const unline = (html) => html.replace(/<(?:span|b) class="ln">([^<]*)<\/(?:span|b)>/g, "$1");
const count = (text, part) => text.split(part).length - 1;
/** share-pool-distribution E6: the line of a share no owner can take because no owner's Mac is on. */
const OFF = "<p>담당자 Mac이 모두 꺼져 있습니다. 먼저 켜지는 담당자가 맡습니다.</p>";
/** A Mac paired for `who` (as `mac connect` does): its heartbeat, and a repo link it mints (a repo connected on it). */
function pairMac(store, who, name) {
  const started = store.startMac(name);
  store.approveMac(who.member, started.userCode);
  const auth = store.mac(store.pollMac(started.deviceCode).macToken);
  return { beat: (state = "idle") => store.macHeartbeat(auth, state, null), link: (repo) => store.link(store.macLink(auth, repo).token) };
}

/**
 * A LAN hub with kit plans, every member signed in: PL owns app-be and app-fe, B owns app-fe, C owns app-be. "쿠폰 개편"
 * is a project over both. `kit.now` is the Hub's current kit (null: none yet). The Office side is driven straight
 * through the KitPlanBoard.
 */
async function world(t, { storeNow, now } = {}) {
  const kit = { now: K1, current: () => kit.now };
  let kitPlans;
  const h = await startTestHub(t, {
    storeNow,
    now,
    kit: () => ({ line: () => ({ current: kit.now ? { version: kit.now.version } : null, refusal: null }) }),
    kitPlans: (db, board, clock) => (kitPlans = new KitPlanBoard(db, board, kit, clock)),
  });
  const { store, board } = h;
  const signIn = async (raw) => {
    const w = await h.enter(raw);
    return { ...w, member: store.session(w.cookie.split("=")[1]).member };
  };
  const admin = await signIn(store.bootstrapAdmin());
  const join = (name) => signIn(store.createInvite(admin.member, name));
  const pl = await join("PL"), b = await join("B"), c = await join("C");
  const be = store.addRepo(admin.member, "app-be", "git@github.example.com:team/app-be.git");
  const fe = store.addRepo(admin.member, "app-fe", "git@github.example.com:team/app-fe.git");
  for (const [m, r] of [[pl, be], [pl, fe], [b, fe], [c, be]]) store.addOwner(admin.member, r, m.member.id);
  for (const r of [be, fe]) store.removeOwner(admin.member, r, admin.member.id);
  const remote = { [be]: "https://github.example.com/team/app-be", [fe]: "https://github.example.com/team/app-fe" };
  const linkOf = (who, r) => store.link(store.pair(store.createLinkCode(who.member, r), remote[r]).token);
  const plBe = linkOf(pl, be);
  const { projectId } = board.createProject(plBe, "쿠폰 개편", [{ repoId: be, baseBranch: "main" }, { repoId: fe, baseBranch: "develop" }]);
  const get = async (path, who) => {
    const r = await h.call("GET", path, { cookie: who.cookie });
    return { ...r, text: unline(r.text) };
  };
  const post = async (who, path, fields = {}, { origin = h.hub.url, csrf = who.csrf } = {}) => {
    const pairs = Array.isArray(fields) ? fields : Object.entries(fields);
    const body = new URLSearchParams([...(csrf === null ? [] : [["csrf", csrf]]), ...pairs]).toString();
    const r = await h.call("POST", path, { cookie: who.cookie, headers: origin === null ? {} : { origin }, body });
    return { ...r, text: unline(r.text) };
  };
  // Without the header: its switch forms are on every page, and these tests count the plan's own forms.
  const page = async (id, who = pl) => (await get(`/plans/${id}`, who)).text.replace(/<header>[\s\S]*?<\/header>/, "");
  const create = (direct = false) => kitPlans.createPlan(pl.member, { projectId, title: "쿠폰 발급", intent: "쿠폰을 한 번에 발급하고 싶어요.", direct }).planId;
  const view = (id, who = pl) => kitPlans.plan({ member: who.member }, id);
  const propose = (id, shares = [{ repoId: be, text: "발급 API" }, { repoId: fe, text: "발급 버튼" }]) => {
    const lease = kitPlans.splitNext(plBe, H);
    kitPlans.splitResult(plBe, H, id, lease.leaseId, lease.revision, { kind: "proposal", shares });
  };
  /** A plan through 이대로 시작 with app-be then app-fe; the first share (app-be, C's) leased by C's Office. */
  const running = (direct = false) => {
    const id = create(direct);
    propose(id);
    kitPlans.confirmSplit(pl.member, id, view(id).revision, [{ repoId: be, text: "발급 API" }, { repoId: fe, text: "발급 버튼" }]);
    return id;
  };
  return { ...h, kit, kitPlans: () => kitPlans, admin, pl, b, c, be, fe, linkOf, plBe, projectId, get, post, page, create, view, propose, running };
}
/** The executor's Office: lease its next share and report a turn on it. */
function office(w, link) {
  const lease = w.kitPlans().shareNext(link, H);
  assert.ok(lease, "a share to run");
  return {
    lease,
    report: (turn, r) => w.kitPlans().report(link, H, lease.share.shareId, lease.leaseId, turn, r),
  };
}
function hidden(html, action) {
  const m = new RegExp(`<form method="post" action="${action}">([\\s\\S]*?)</form>`).exec(html);
  assert.ok(m, `a form posting to ${action}`);
  return Object.fromEntries([...m[1].matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)">/g)].map((x) => [x[1], x[2]]).filter(([k]) => k !== "csrf"));
}

test("E1, D6: the new Story page has the kit line and the 직접 수행 switch (off), no risk choice; starting makes a kit plan", async (t) => {
  const w = await world(t);
  const path = `/projects/${w.projectId}/new-story`;
  let text = (await w.get(path, w.pl)).text;
  assert.ok(text.includes('<p class="kitline wrap"><b>kit 0.5.2로 진행합니다</b></p>'));
  assert.ok(text.includes('<label><input type="checkbox" role="switch" name="direct" value="on" aria-describedby="direct-hint"> 직접 수행</label>'), "off by default");
  assert.ok(!text.includes('name="risk"'), "no risk choice");
  assert.ok(!text.includes("위험도"));
  assert.ok(text.includes('<ol class="steps plansteps" aria-label="기획 단계"><li class="now" aria-current="step"><span class="sn">하고 싶은 일</span></li><li><span class="sn">레포 나누기</span></li>'));

  // A refused send keeps what was typed, the switch included.
  let res = await w.post(w.pl, `/projects/${w.projectId}/plans`, { title: "", intent: EVIL, direct: "on" });
  assert.equal(res.status, 400);
  assert.ok(res.text.includes('role="alert"'));
  assert.ok(res.text.includes(`\n${SAFE}</textarea>`));
  assert.ok(res.text.includes('aria-describedby="direct-hint" checked> 직접 수행'));

  w.kit.now = null;
  res = await w.post(w.pl, `/projects/${w.projectId}/plans`, { title: "쿠폰", intent: "발급" });
  assert.equal(res.status, 409);
  assert.ok(res.text.includes("아직 kit를 받지 못했습니다. 허브가 kit 저장소를 확인하면 새 Story를 시작할 수 있습니다."));
  assert.ok(res.text.includes('value="쿠폰"'));
  w.kit.now = K1;

  res = await w.post(w.pl, `/projects/${w.projectId}/plans`, { title: "쿠폰 발급", intent: "발급", direct: "on" });
  assert.equal(res.status, 303);
  const id = /^\/plans\/([0-9a-f-]{36})$/.exec(res.headers.location)[1];
  const v = w.view(id);
  assert.deepEqual([v.kind, v.direct, v.kit.version, v.state], ["kit", true, "0.5.2", "splitting"]);
  res = await w.post(w.pl, `/projects/${w.projectId}/plans`, { title: "끈 채로", intent: "발급" });
  assert.equal(w.view(/([0-9a-f-]{36})$/.exec(res.headers.location)[1]).direct, false);

  // Only an owner of every repo, and only from this site with the page's token.
  assert.equal((await w.post(w.b, `/projects/${w.projectId}/plans`, { title: "t", intent: "i" })).status, 403);
  assert.equal((await w.post(w.pl, `/projects/${w.projectId}/plans`, { title: "t", intent: "i" }, { origin: null })).status, 403);
  assert.equal((await w.post(w.pl, `/projects/${w.projectId}/plans`, { title: "t", intent: "i" }, { csrf: null })).status, 403);
});

test("the repo split: waiting, writing, stopped with its reason and 다시 시도 for the PL only", async (t) => {
  const w = await world(t);
  const id = w.create();
  let text = await w.page(id);
  assert.ok(text.includes('<span class="pill run">나누기 대기</span> PL의 Mac이 가져가기를 기다립니다(보통 1분 안).'));
  assert.ok(text.includes("PL의 Mac이 허브에 연결돼 있지 않습니다. 연결되면 이어서 합니다."));
  assert.ok(text.includes("아직 제안이 없습니다. PL의 Office가 가져가면 몇 분 안에 여기에 보입니다."));
  assert.ok(text.includes("<p class=\"muted wrap\">PL PL · kit 0.5.2</p>"));

  const lease = w.kitPlans().splitNext(w.plBe, H);
  text = await w.page(id);
  assert.ok(text.includes('<span class="pill run">나누는 중</span> PL의 Office가 레포 나누기를 제안하고 있습니다.'));
  assert.ok(text.includes("AI가 요청과 프로젝트 레포를 읽고 레포마다 할 몫과 순서를 정하고 있습니다."));

  w.kitPlans().splitResult(w.plBe, H, id, lease.leaseId, lease.revision, { kind: "failed", reason: `레포를 읽지 못했습니다.\n${EVIL}` });
  text = await w.page(id);
  assert.ok(text.includes('<div class="callout"><p><b>레포를 읽지 못했습니다.</b></p><details><summary>자세한 이유</summary><div class="kittext">' + SAFE + "</div></details></div>"));
  assert.ok(text.includes(">다시 시도</button>"));
  const other = await w.page(id, w.b);
  assert.ok(!other.includes(`/plans/${id}/retry`));
  assert.ok(other.includes("PL이 다시 시도하면 이어집니다."));

  assert.equal((await w.post(w.b, `/plans/${id}/retry`, hidden(text, `/plans/${id}/retry`))).status, 403);
  const res = await w.post(w.pl, `/plans/${id}/retry`, hidden(text, `/plans/${id}/retry`));
  assert.equal(res.status, 303);
  assert.equal(w.view(id).state, "splitting");
  // The same click again: the page as it is now, saying so.
  const again = await w.post(w.pl, `/plans/${id}/retry`, hidden(text, `/plans/${id}/retry`));
  assert.equal(again.headers.location, `/plans/${id}?changed=1`);
  assert.ok((await w.page(id)).includes(CHANGED) === false);
  assert.ok((await w.get(`/plans/${id}?changed=1`, w.pl)).text.includes(CHANGED));
});

test("E2, E6: the PL removes, adds and orders repos and presses 이대로 시작; others only read the proposal", async (t) => {
  const w = await world(t);
  const id = w.create();
  w.propose(id, [{ repoId: w.fe, text: `발급 버튼 ${EVIL}` }]);
  let text = await w.page(id);
  assert.ok(text.includes('<span class="pill need">나누기 확인</span>'));
  // The proposal first, ticked, then the project's other repos, not ticked; each with who would run it (share-pool-
  // distribution E1): no owner's Mac is on in this world, so the first owner on takes it (E6).
  assert.ok(text.includes(`<legend>app-fe</legend><input type="hidden" name="row" value="${w.fe}"><div class="row"><label><input type="checkbox" name="repo" value="${w.fe}" checked> 이 레포 넣기</label><label class="order">순서 <select name="order-${w.fe}"><option value="1" selected>1</option><option value="2">2</option></select></label></div><label>이 레포에서 할 몫 <span class="muted">(500자까지 한 줄)</span><input name="text-${w.fe}" maxlength="500" value="발급 버튼 ${SAFE}"></label><p class="muted wrap">실행 Office: 담당자 중 먼저 비는 사람</p>${OFF}</fieldset>`));
  assert.ok(text.includes(`<input type="checkbox" name="repo" value="${w.be}"> 이 레포 넣기`));
  assert.ok(text.includes(`<p class="muted wrap">실행 Office: 담당자 중 먼저 비는 사람 · AI 제안에 없던 레포</p>${OFF}</fieldset>`));
  assert.ok(text.includes(">이대로 시작</button>"));
  const other = await w.page(id, w.c);
  assert.ok(!other.includes(`/plans/${id}/confirm`));
  assert.ok(other.includes(`<li><p><b>app-fe</b> · 실행 Office: 담당자 중 먼저 비는 사람</p><div class="kittext">발급 버튼 ${SAFE}</div>${OFF}</li>`));

  const form = hidden(text, `/plans/${id}/confirm`);
  const rows = (fields) => [["revision", form.revision], ["row", w.fe], ["row", w.be], ...fields];
  // A ticked repo with no line: refused, and what was typed comes back.
  let res = await w.post(w.pl, `/plans/${id}/confirm`, rows([["repo", w.fe], ["repo", w.be], ["text-fe", ""], [`text-${w.fe}`, "버튼"], [`text-${w.be}`, ""], [`order-${w.fe}`, "2"], [`order-${w.be}`, "1"]]));
  assert.equal(res.status, 400);
  assert.ok(res.text.includes("레포마다 할 몫을 1~500자 한 줄로 적어 주세요."));
  assert.ok(res.text.includes(`<input name="text-${w.fe}" maxlength="500" value="버튼">`));
  assert.ok(res.text.includes(`<select name="order-${w.be}"><option value="1" selected>`));
  // Added app-be, put it first.
  res = await w.post(w.pl, `/plans/${id}/confirm`, rows([["repo", w.fe], ["repo", w.be], [`text-${w.fe}`, "버튼"], [`text-${w.be}`, "API"], [`order-${w.fe}`, "2"], [`order-${w.be}`, "1"]]));
  assert.equal(res.status, 303);
  const v = w.view(id);
  assert.deepEqual(v.shares.map((s) => [s.repo.name, s.text, s.stage]), [["app-be", "API", "starting"], ["app-fe", "버튼", "waiting"]]);
  text = await w.page(id);
  assert.ok(text.includes('<h3 id="share-' + v.shares[0].id + '">1. app-be</h3><p><span class="pill run">시작 대기</span></p><p class="muted wrap">실행 Office: 담당자 중 먼저 비는 사람</p>'));
  assert.ok(text.includes('<h3 id="share-' + v.shares[1].id + '">2. app-fe</h3><p><span class="pill">대기</span></p><p class="muted wrap">실행 Office: 담당자 중 먼저 비는 사람</p>'));
  assert.ok(text.includes("앞 레포 몫이 수락되면 시작합니다."));
  assert.equal(count(text, OFF), 1, "only the share that has come to start waits for an owner");
  assert.ok(!text.includes("Mac이 허브에 연결돼 있지 않습니다") && !text.includes("가져가기를 기다립니다"));
  // A second click of 이대로 시작 shows the plan as it is now.
  res = await w.post(w.pl, `/plans/${id}/confirm`, rows([["repo", w.fe], [`text-${w.fe}`, "버튼"]]));
  assert.equal(res.status, 409);
  assert.ok(res.text.includes(CHANGED));

  // 직접 수행: every executor is the PL's Office (E6), in the proposal and in the boxes.
  const direct = w.create(true);
  w.propose(direct);
  text = await w.page(direct);
  assert.equal(count(text, "실행 Office: PL Office"), 2);
  assert.ok(text.includes("PL PL · kit 0.5.2 · 직접 수행"));
  w.kitPlans().confirmSplit(w.pl.member, direct, w.view(direct).revision, [{ repoId: w.be, text: "API" }, { repoId: w.fe, text: "버튼" }]);
  assert.equal(count(await w.page(direct), "실행 Office: PL Office"), 2);
});

test("E3–E5, H5: the kit's words verbatim, the answer box and the buttons for the PL only, each step on the page", async (t) => {
  const w = await world(t);
  const id = w.running();
  const cBe = w.linkOf(w.c, w.be);
  const run = office(w, cBe);
  let text = await w.page(id);
  assert.ok(text.includes('<span class="pill run">시작하는 중</span>'));
  assert.ok(text.includes("아직 kit의 말이 없습니다."));
  assert.ok(text.includes("kit 세션을 시작하고 있습니다."));

  const first = `크기: 중간 — 화면과 API가 함께 바뀝니다.\n  질문: 쿠폰은 한 번만 쓰나요? ${EVIL}`;
  run.report(1, { stage: "talking", message: first, request: "/story 쿠폰을 한 번에 발급하고 싶어요." });
  text = await w.page(id);
  const share = w.view(id).shares[0];
  assert.ok(text.includes(`<p class="kitwho">kit<span class="muted"> · 방금</span></p><div class="kittext">${first.replace(EVIL, SAFE)}</div>`), "kept exactly, escaped");
  assert.ok(!text.includes(EVIL));
  assert.ok(text.includes('<li class="office"><details><summary>Office가 kit에 보낸 요청<span class="muted"> · 방금</span></summary><div class="kittext">/story 쿠폰을 한 번에 발급하고 싶어요.</div></details></li>'));
  assert.ok(text.includes('<span class="pill need">kit 대화</span>'));
  assert.ok(text.includes('<li class="kitshare asks">'));
  assert.ok(text.includes(`<label for="answer-${share.id}"><span class="vh">app-be kit에 보낼 </span><span>답 <span class="muted">(4000자까지)</span></span></label><textarea id="answer-${share.id}" name="text" rows="5" maxlength="4000" required>\n</textarea><div class="row"><button>보내기</button></div>`));
  // H5: the executor and everyone else only watch.
  for (const who of [w.c, w.b, w.admin]) {
    const seen = await w.page(id, who);
    assert.equal(count(seen, `/shares/${share.id}/`), 0, who.member.name);
    assert.ok(seen.includes("PL PL의 답을 기다립니다."));
    assert.ok(seen.includes('<span class="pill run">kit 대화</span>'));
  }
  const sendPath = `/plans/${id}/shares/${share.id}/send`;
  assert.equal((await w.post(w.c, sendPath, { turn: "1", text: "제가 답합니다" })).status, 403);
  assert.equal((await w.post(w.pl, sendPath, { turn: "1", text: "x" }, { origin: null })).status, 403);
  assert.equal((await w.post(w.pl, sendPath, { turn: "1", text: "x" }, { csrf: null })).status, 403);

  // 보내기 (E4): the answer goes to the Office; the box is gone until the kit speaks again.
  let res = await w.post(w.pl, sendPath, { ...hidden(text, sendPath), text: `한 번만 씁니다.\n${EVIL}` });
  assert.equal(res.status, 303);
  assert.equal(res.headers.location, `/plans/${id}#share-${share.id}`);
  text = await w.page(id);
  assert.ok(text.includes(`<p class="kitwho">PL PL · 답<span class="muted"> · 방금</span></p><div class="kittext">한 번만 씁니다.\n${SAFE}</div>`));
  assert.ok(text.includes("kit가 쓰고 있습니다."));
  assert.ok(!text.includes(sendPath));
  // The same page sent again: the plan moved on, and the typed words are not lost.
  res = await w.post(w.pl, sendPath, { turn: "1", text: "다시 보낸 답" });
  assert.equal(res.status, 409);
  assert.ok(res.text.includes(CHANGED));
  assert.ok(res.text.includes('<p>보내지 못한 글</p><div class="kittext">다시 보낸 답</div>'));

  // The plan (E4): shown whole, 계획 승인 bound to the text shown, and 보내기 to ask for changes.
  const planText = "# Story: 쿠폰 발급\n\n## What the person will see\n- E1. 쿠폰을 받는다\n\nStatus: Draft\n";
  run.report(2, { stage: "plan", message: "계획을 썼습니다. 승인해 주세요.", plan: { path: "docs/stories/coupon.md", text: planText } });
  text = await w.page(id);
  assert.ok(text.includes(`<div class="kitdoc"><h4>kit가 쓴 계획 <code class="wrap">docs/stories/coupon.md</code></h4><div class="kittext">${planText}</div></div>`));
  assert.ok(text.includes("kit가 계획을 썼습니다. 읽고 [계획 승인]을 누르거나, 고칠 점을 적어 보내세요."));
  const approvePath = `/plans/${id}/shares/${share.id}/approve`;
  const approve = hidden(text, approvePath);
  assert.deepEqual(Object.keys(approve).sort(), ["hash", "turn"]);
  assert.ok(text.includes(">계획 승인</button>"));
  assert.ok(text.includes(sendPath));
  assert.equal(count(await w.page(id, w.c), approvePath), 0);
  res = await w.post(w.pl, approvePath, { ...approve, hash: "0".repeat(64) });
  assert.equal(res.headers.location, `/plans/${id}?changed=1`, "another plan text");
  res = await w.post(w.pl, approvePath, approve);
  assert.equal(res.status, 303);
  text = await w.page(id);
  assert.ok(text.includes('<p class="kitwho">PL PL · 계획 승인<span class="muted"> · 방금</span></p><div class="kittext">승인</div>'));
  assert.match(text, /<li>계획 승인: PL PL · [^<]+<\/li>/);
  // From 계획 승인 the box says 만들고 확인 while the kit builds (E4); no form until the kit's turn ends.
  assert.ok(text.includes('<span class="pill run">만들고 확인</span>'));
  assert.ok(text.includes("kit가 쓰고 있습니다."));
  assert.equal(count(text, approvePath), 0);
  assert.equal(count(text, sendPath), 0);
  assert.ok(text.includes("<summary>kit가 쓴 계획 보기</summary>"), "the approved plan is folded");

  // Building: a kit that stops to ask while it builds gets 보내기 again; then the final review (E5) with its three calls.
  run.report(3, { stage: "building", message: "작은 작업(바로 진행): 지금 → 바뀐 뒤\n테스트 이름을 정해 주세요." });
  text = await w.page(id);
  assert.ok(text.includes('<span class="pill need">만들고 확인</span>'));
  assert.ok((await w.page(id, w.c)).includes('<span class="pill run">만들고 확인</span>'));
  assert.ok(text.includes("작은 작업(바로 진행): 지금 → 바뀐 뒤\n테스트 이름을 정해 주세요."));
  assert.ok(text.includes("<summary>kit가 쓴 계획 보기</summary>"));
  assert.equal((await w.post(w.pl, sendPath, { turn: "3", text: "coupon-issue로 해 주세요." })).status, 303);
  const reviewText = "# 최종 리뷰\n\n## 의도\n## 해 보기\n## 결정\n## 근거\n## 사람이 정할 것\n## 확인하지 못한 것\n\nStatus: Draft\n";
  run.report(4, { stage: "review", message: `최종 리뷰를 썼습니다. ${EVIL}`, review: { path: "docs/stories/coupon.review.md", text: reviewText } });
  text = await w.page(id);
  assert.ok(text.includes(`<h4>kit의 최종 리뷰 <code class="wrap">docs/stories/coupon.review.md</code></h4><div class="kittext">${reviewText}</div>`));
  const reviewPath = `/plans/${id}/shares/${share.id}/review`;
  for (const label of [">수락</button>", 'name="verdict" value="fix">고쳐서 수락</button>', 'name="verdict" value="redirect">방향이 다름</button>']) assert.ok(text.includes(label), label);
  // kit-plans-done-archive E10: the accept line names the share's repo and base branch, and no next share.
  assert.ok(text.includes('<input type="hidden" name="verdict" value="accept"><p>수락하면 app-be의 main에 바로 머지됩니다.</p><div class="row"><button>수락</button></div>'));
  assert.ok(!text.includes("다음 레포 몫을 시작합니다"));
  assert.ok(!text.includes(sendPath), "the final review is answered only with its three calls");
  assert.equal(count(await w.page(id, w.b), reviewPath), 0);
  // 고쳐서 수락 with no note: refused, and the page says why.
  res = await w.post(w.pl, reviewPath, { turn: "4", verdict: "fix", note: " " });
  assert.equal(res.status, 400);
  assert.ok(res.text.includes('role="alert"'));
  res = await w.post(w.pl, reviewPath, { turn: "4", verdict: "fix", note: "버튼 글자를 키워 주세요." });
  assert.equal(res.status, 303);
  text = await w.page(id);
  assert.ok(text.includes('<p class="kitwho">PL PL · 고쳐서 수락<span class="muted"> · 방금</span></p><div class="kittext">고쳐서 수락: 버튼 글자를 키워 주세요.</div>'));
  run.report(5, { stage: "review", message: "고쳤습니다.", review: { path: "docs/stories/coupon.review.md", text: reviewText } });
  res = await w.post(w.pl, reviewPath, { turn: "5", verdict: "accept" });
  assert.equal(res.status, 303);
  run.report(6, { stage: "accepted", message: "수락을 기록했습니다.", commit: SHA });
  text = await w.page(id);
  assert.ok(text.includes(`<p>수락됨 · 커밋 <code>${SHA.slice(0, 12)}</code></p><p>실행 Office가 머지하고 있습니다.</p>`));
  assert.ok(text.includes("<summary>kit 대화 보기</summary>"));
  assert.match(text, /<li>최종 리뷰 판단: 수락 · PL PL · [^<]+<\/li>/);
  // The next share starts (E5).
  const fe = w.view(id).shares[1];
  assert.equal(fe.stage, "starting");
  assert.ok(text.includes('<h3 id="share-' + fe.id + '">2. app-fe</h3><p><span class="pill run">시작 대기</span></p>'));
});

test("S1a, E1: every kit message of a turn shows in the share box in order, each as the kit wrote it", async (t) => {
  const w = await world(t);
  const id = w.running();
  const run = office(w, w.linkOf(w.c, w.be));
  const line = `작은 작업(바로 진행): 쿠폰 버튼 없음 → 쿠폰 버튼 있음 ${EVIL}`;
  const report = "보고: 버튼을 넣고 테스트를 돌렸습니다.";
  run.report(1, {
    stage: "review",
    request: "/story 쿠폰",
    before: [line, "테스트를 돌립니다."],
    message: report,
    review: { path: KIT_REPORT_DOC_PATH, text: report },
  });
  const text = await w.page(id);
  const said = (t) => `<li class="kit"><p class="kitwho">kit<span class="muted"> · 방금</span></p><div class="kittext">${t}</div></li>`;
  const at = [said(line.replace(EVIL, SAFE)), said("테스트를 돌립니다."), said(report)].map((part) => text.indexOf(part));
  assert.ok(at.every((i) => i > 0), "each message its own entry, escaped");
  assert.deepEqual([...at].sort((a, b) => a - b), at, "in the kit's order");
  assert.ok(!text.includes(EVIL));
  assert.ok(text.includes("kit의 최종 리뷰입니다."), "the stage and the PL's forms as before");
});

test("S5a, E5: a share waiting behind the same executor's share of another plan names that plan, escaped, for every member", async (t) => {
  let at = Date.now();
  const w = await world(t, { now: () => at });
  const k = w.kitPlans();
  const start = (title) => {
    const id = k.createPlan(w.pl.member, { projectId: w.projectId, title, intent: "쿠폰을 한 번에 발급하고 싶어요.", direct: false }).planId;
    w.propose(id);
    k.confirmSplit(w.pl.member, id, w.view(id).revision, [{ repoId: w.be, text: "발급 API" }, { repoId: w.fe, text: "발급 버튼" }]);
    at += 1;
    return id;
  };
  const x = start("쿠폰 만료 알림");
  const long = `${EVIL} ${"아주긴기획제목".repeat(20)}`;
  const y = start(long);
  const cBe = w.linkOf(w.c, w.be);
  const line = (id, title, word) =>
    `<p class="wrap"><span class="ln">같은 담당자의 다른 기획 「<a href="/plans/${id}">${title}</a>」 레포 몫이 끝나면 ${word}.</span></p>`;
  // C's Office takes the older plan's app-be; the newer one's app-be waits behind it, to start.
  const xs = k.shareNext(cBe, H);
  assert.equal(xs.share.planId, x);
  let text = await w.page(y);
  assert.ok(text.includes(line(x, "쿠폰 만료 알림", "시작합니다")));
  assert.ok(!text.includes("담당 C의 Office가 가져가기를 기다립니다"), "not the plain wait");
  assert.ok(!(await w.page(x)).includes("같은 담당자의 다른 기획"), "the running share waits on nothing");
  for (const who of [w.b, w.c, w.admin]) assert.ok((await w.page(y, who)).includes(line(x, "쿠폰 만료 알림", "시작합니다")), "every member sees it");
  // The older plan's share stops after a turn; C's Office takes the newer one; the older one, tried again, goes on behind it.
  const rx = (turn, r) => k.report(cBe, H, xs.share.shareId, xs.leaseId, turn, r);
  rx(1, { stage: "talking", message: "Q1?", request: "/story 쿠폰" });
  k.send(w.pl.member, xs.share.shareId, 1, "진행하세요.");
  rx(2, { stage: "failed", reason: "kit가 멈췄습니다." });
  assert.equal(k.shareNext(cBe, H).share.planId, y);
  k.retryShare(w.pl.member, xs.share.shareId, w.view(x).shares[0].turn);
  text = await w.page(x);
  assert.ok(text.includes(line(y, long.replace(EVIL, SAFE), "이어서 합니다")), "escaped title, goes on");
  assert.ok(!text.includes(EVIL));
});

test("share-pool-distribution E1, E4, E6: a share not given out names the first owner free and who that is now; with no one free its box says why; given out, it names its owner", async (t) => {
  let at = Date.now();
  const w = await world(t, { now: () => at, storeNow: () => at });
  const k = w.kitPlans();
  const plan = (title) => {
    at += 1;
    const id = k.createPlan(w.pl.member, { projectId: w.projectId, title, intent: "쿠폰을 한 번에 발급하고 싶어요.", direct: false }).planId;
    w.propose(id);
    return id;
  };
  const confirm = (id) => k.confirmSplit(w.pl.member, id, w.view(id).revision, [{ repoId: w.be, text: "발급 API" }, { repoId: w.fe, text: "발급 버튼" }]);
  const label = (who) => `<p class="muted wrap">실행 Office: ${who}</p>`;
  const box = (text, id, n) => text.slice(text.indexOf(`<h3 id="share-${w.view(id).shares[n].id}"`)).split('<li class="kitshare')[0];
  // B (app-fe) and C (app-be) have their Macs on with their repos connected.
  const macB = pairMac(w.store, w.b, "B의 Mac"), macC = pairMac(w.store, w.c, "C의 Mac");
  macB.beat(); macC.beat(); macB.link(w.fe); macC.link(w.be);
  // E1: before 이대로 시작, each repo says who would take it now, on the PL's form and for others.
  const p1 = plan("쿠폰 발급 1");
  let text = await w.page(p1);
  assert.ok(text.includes(`${label("담당자 중 먼저 비는 사람(지금이면 담당 C)")}</fieldset>`), "no wait line: C can take it");
  assert.ok(text.includes(`${label("담당자 중 먼저 비는 사람(지금이면 담당 B)")}</fieldset>`));
  assert.ok((await w.page(p1, w.b)).includes("<li><p><b>app-be</b> · 실행 Office: 담당자 중 먼저 비는 사람(지금이면 담당 C)</p>"));
  // Started: the first share is C's; the later one is not given out until it can start.
  confirm(p1);
  text = await w.page(p1);
  assert.ok(box(text, p1, 0).includes(label("담당 C")));
  assert.ok(box(text, p1, 0).includes("<p>담당 C의 Office가 가져가기를 기다립니다(보통 1분 안).</p>"));
  assert.ok(box(text, p1, 1).includes(label("담당자 중 먼저 비는 사람(지금이면 담당 B)")));
  assert.ok(box(text, p1, 1).includes("<p>앞 레포 몫이 수락되면 시작합니다.</p>"));

  // E4: C holds 3 shares of app-be: the next plan's app-be waits, nobody's, and says why, before and after 이대로 시작.
  const [p2, p3] = [plan("쿠폰 발급 2"), plan("쿠폰 발급 3")];
  confirm(p2); confirm(p3);
  const full = "<p>담당자 모두 이 레포 몫을 3개씩 맡고 있습니다. 하나가 끝나면 시작합니다.</p>";
  const p4 = plan(`${EVIL} ${"아주긴기획제목".repeat(20)}`);
  text = await w.page(p4);
  assert.ok(text.includes(`${label("담당자 중 먼저 비는 사람")}${full}</fieldset>`));
  confirm(p4);
  for (const who of [w.pl, w.b, w.c]) {
    const b0 = box(await w.page(p4, who), p4, 0);
    assert.ok(b0.includes(label("담당자 중 먼저 비는 사람")) && b0.includes(full), "every member reads it");
    assert.ok(!b0.includes("가져가기를 기다립니다") && !b0.includes("Mac이"));
  }
  // One of C's shares ends: C is given the waiting one at once and its box names C.
  k.cancel({ member: w.pl.member }, p2, w.view(p2).revision);
  text = await w.page(p4);
  assert.ok(box(text, p4, 0).includes(label("담당 C")));
  assert.ok(!text.includes(full));

  // E6: every owner's Mac off: a new plan's app-be waits for the first owner on, not for the Mac of the one it names.
  at += MAC_OFFLINE_MS + 1;
  const p5 = plan("쿠폰 발급 5");
  text = await w.page(p5);
  assert.ok(text.includes(`${label("담당자 중 먼저 비는 사람")}${OFF}</fieldset>`));
  confirm(p5);
  const b0 = box(await w.page(p5), p5, 0);
  assert.ok(b0.includes(label("담당자 중 먼저 비는 사람")) && b0.includes(OFF));
  assert.ok(!b0.includes("Mac이 꺼져 있습니다(") && !b0.includes("가져가기를 기다립니다"));
  // B owns app-be too and its Mac comes back first: B takes it (C still holds 3 anyway).
  w.store.addOwner(w.admin.member, w.be, w.b.member.id);
  macB.link(w.be);
  macB.beat();
  // Until the Hub gives it out (a Mac's heartbeat over the link API does, D8), the box names who would take it now.
  let b5 = box(await w.page(p5), p5, 0);
  assert.ok(b5.includes(label("담당자 중 먼저 비는 사람(지금이면 담당 B)")) && b5.includes("<p>담당 B의 Office가 가져가기를 기다립니다(보통 1분 안).</p>"));
  assert.ok(!b5.includes(OFF));
  k.assignWaiting();
  b5 = box(await w.page(p5), p5, 0);
  assert.ok(b5.includes(label("담당 B")) && b5.includes("<p>담당 B의 Office가 가져가기를 기다립니다(보통 1분 안).</p>"));
});

test("share-pool-distribution E5: a share its executor's Office has taken waits while that Office runs another plan's turn or merge, and names that plan, escaped, for every member", async (t) => {
  let at = Date.now();
  const w = await world(t, { now: () => at, storeNow: () => at });
  const k = w.kitPlans();
  const mac = pairMac(w.store, w.c, "C의 Mac");
  mac.beat();
  const cBe = mac.link(w.be);
  const start = (title) => {
    at += 1;
    const id = k.createPlan(w.pl.member, { projectId: w.projectId, title, intent: "쿠폰을 한 번에 발급하고 싶어요.", direct: false }).planId;
    w.propose(id);
    k.confirmSplit(w.pl.member, id, w.view(id).revision, [{ repoId: w.be, text: "발급 API" }, { repoId: w.fe, text: "발급 버튼" }]);
    return id;
  };
  const x = start("쿠폰 만료 알림");
  const long = `${EVIL} ${"아주긴기획제목".repeat(20)}`;
  const y = start(long);
  // C's Office (this version: it lists what it holds) takes both shares of app-be and runs the older plan's turn.
  const lx = k.shareNext(cBe, H, []);
  const ly = k.shareNext(cBe, H, [lx.share.shareId]);
  assert.deepEqual([lx.share.planId, ly.share.planId], [x, y]);
  const beat = (l, running) => k.shareHeartbeat(cBe, H, l.share.shareId, l.leaseId, running);
  beat(ly, false);
  beat(lx, true);
  const turn = (id, title) => `<p class="wrap"><span class="ln">담당 C의 Office가 다른 기획 「<a href="/plans/${id}">${title}</a>」의 차례를 마치면 이어서 합니다.</span></p>`;
  for (const who of [w.pl, w.b, w.c, w.admin]) {
    const text = await w.page(y, who);
    assert.ok(text.includes(turn(x, "쿠폰 만료 알림")), "every member sees it");
    assert.ok(!text.includes("가져가기를 기다립니다") && !text.includes("같은 담당자의 다른 기획") && !text.includes("kit 세션을 시작하고 있습니다"));
  }
  let text = await w.page(x);
  assert.ok(text.includes("<p>kit 세션을 시작하고 있습니다.</p>") && !text.includes("차례를 마치면"), "the running share waits on nothing");
  // The newer plan's turn runs now; the older one, taken back at 다시 하기 after a stop, waits behind it: the title escaped.
  k.report(cBe, H, lx.share.shareId, lx.leaseId, 1, { stage: "failed", reason: "kit가 멈췄습니다." });
  beat(ly, true);
  k.retryShare(w.pl.member, lx.share.shareId, 1);
  const lx2 = k.shareNext(cBe, H, [ly.share.shareId]);
  beat(lx2, false);
  text = await w.page(x);
  assert.ok(text.includes(turn(y, long.replace(EVIL, SAFE))), "escaped title, goes on");
  assert.ok(!text.includes(EVIL));
  // An accepted share whose merge waits behind the other plan's turn says so instead of 머지하고 있습니다.
  beat(lx2, true);
  k.report(cBe, H, ly.share.shareId, ly.leaseId, 1, { stage: "review", message: "최종 리뷰입니다.", review: { path: "docs/stories/coupon.review.md", text: "# 최종 리뷰\n" } });
  k.review(w.pl.member, ly.share.shareId, 1, "accept", null);
  k.report(cBe, H, ly.share.shareId, ly.leaseId, 2, { stage: "accepted", message: "수락을 기록했습니다.", commit: SHA });
  beat(ly, false);
  text = await w.page(y);
  assert.ok(text.includes(`<p>수락됨 · 커밋 <code>${SHA.slice(0, 12)}</code></p>${turn(x, "쿠폰 만료 알림")}`));
  assert.ok(!text.includes("실행 Office가 머지하고 있습니다."));
  beat(ly, true);
  assert.ok((await w.page(y)).includes("<p>실행 Office가 머지하고 있습니다.</p>"));
});

test("share-pool-distribution D9, D15: a 직접 수행 share says PL Office and waits for the PL alone, with its own line when the PL no longer owns the repo or holds 3", async (t) => {
  let at = Date.now();
  const w = await world(t, { now: () => at, storeNow: () => at });
  const k = w.kitPlans();
  // The PL's Mac is on; app-be is connected on the PL's Office (its link from the world).
  pairMac(w.store, w.pl, "PL의 Mac").beat();
  const start = () => {
    at += 1;
    const id = w.create(true);
    w.propose(id, [{ repoId: w.be, text: "발급 API" }]);
    k.confirmSplit(w.pl.member, id, w.view(id).revision, [{ repoId: w.be, text: "발급 API" }]);
    return id;
  };
  const plans = [start(), start(), start()];
  assert.deepEqual(plans.map((id) => w.view(id).shares[0].assigned), [true, true, true]);
  const p4 = start();
  let text = await w.page(p4);
  assert.ok(text.includes('<p class="muted wrap">실행 Office: PL Office</p>'));
  assert.ok(text.includes("<p>PL이 이 레포 몫을 3개 맡고 있습니다. 하나가 끝나면 시작합니다.</p>"));
  assert.ok(!text.includes("담당자 모두"));
  // The PL leaves app-be: never another owner (D9), though C is there; the box says what would let it go on.
  w.store.removeOwner(w.admin.member, w.be, w.pl.member.id);
  text = await w.page(p4);
  assert.ok(text.includes('<p class="muted wrap">실행 Office: PL Office</p>'));
  assert.ok(text.includes("<p>직접 수행 기획은 PL Office만 실행하는데 PL이 이 레포 담당이 아닙니다. 관리자가 PL을 이 레포 담당으로 정하면 이어집니다.</p>"));
  assert.ok(!text.includes("이 레포를 맡은 사람이 없습니다") && !text.includes("담당 C"));
  // A share the PL's Office held says the same: it does not move to C.
  text = await w.page(plans[0]);
  assert.ok(text.includes('<p class="muted wrap">실행 Office: PL Office</p>'));
  assert.ok(text.includes("<p>직접 수행 기획은 PL Office만 실행하는데 PL이 이 레포 담당이 아닙니다. 관리자가 PL을 이 레포 담당으로 정하면 이어집니다.</p>"));
  assert.ok(!text.includes("이 레포를 맡은 사람이 없습니다") && !text.includes("담당 C"));
});

test("a share button acts only on its own plan's shares: another plan's share is answered as unknown and stays as it was (R6)", async (t) => {
  const w = await world(t);
  const a = w.running();
  const b = w.running();
  const run = office(w, w.linkOf(w.c, w.be));
  run.report(1, { stage: "talking", message: "질문입니다.", request: "/story 쿠폰" });
  const leased = run.lease.share.shareId;
  const own = [a, b].find((id) => w.view(id).shares.some((s) => s.id === leased));
  const other = own === a ? b : a;
  const before = JSON.stringify(w.view(own));
  for (const action of ["send", "approve", "review", "retry"]) {
    const res = await w.post(w.pl, `/plans/${other}/shares/${leased}/${action}`, { turn: "1", text: "다른 기획에서", verdict: "accept", hash: "x" });
    assert.equal(res.status, 404, action);
  }
  assert.equal(JSON.stringify(w.view(own)), before, "nothing changed");
  const res = await w.post(w.pl, `/plans/${own}/shares/${leased}/send`, { turn: "1", text: "제 기획에서" });
  assert.equal(res.status, 303, "its own plan's page still answers");
});

test("S6c, E6, E7: the executor left the repo: the box names the new owner's Office and starts over there, the words said kept; with no owner it says so", async (t) => {
  const w = await world(t);
  const k = w.kitPlans();
  const id = w.running();
  const run = office(w, w.linkOf(w.c, w.be));
  run.report(1, { stage: "talking", request: "/story 발급 API", message: "Q1. 발급 한도는?" });
  k.send(w.pl.member, run.lease.share.shareId, 1, `하루 한 번 ${EVIL}`);
  k.shareNext(w.linkOf(w.c, w.be), H);
  run.report(2, { stage: "plan", message: "계획입니다.", plan: { path: "docs/stories/coupon.md", text: "# 계획\n" } });
  // C leaves app-be: the PL, its only owner now, takes it (D14).
  w.store.removeOwner(w.admin.member, w.be, w.c.member.id);
  const moving = "<p>담당이 바뀌어 PL Office에서 처음부터 다시 시작합니다.</p>";
  for (const who of [w.pl, w.b]) {
    const text = await w.page(id, who);
    assert.ok(text.includes(moving), "every member reads it");
    assert.ok(text.includes("실행 Office: PL Office"), "the box names the new executor");
  }
  let text = await w.page(id);
  assert.ok(!text.includes("계획 승인</button>") && !text.includes("보내기</button>"), "the PL's answers wait for the new session");
  assert.ok(!text.includes("kit가 계획을 썼습니다. 읽고"));
  assert.ok(text.includes('<span class="pill run">계획 승인 대기</span>'), "the pill asks nothing of the PL");
  assert.ok(!text.includes('<span class="pill need">계획 승인 대기</span>'));
  // The PL's Office takes it: a fresh session; the words already said stay, then the Hub's line.
  k.shareNext(w.plBe, H);
  text = await w.page(id);
  const said = [
    `<p class="kitwho">PL PL · 답<span class="muted"> · 방금</span></p><div class="kittext">하루 한 번 ${SAFE}</div>`,
    `<li class="office"><p class="kitwho">허브 · 담당 변경<span class="muted"> · 방금</span></p><div class="kittext">담당이 바뀌어 PL Office에서 처음부터 다시 시작합니다.</div></li>`,
  ].map((part) => text.indexOf(part));
  assert.ok(said.every((i) => i > 0) && said[0] < said[1], "history, then the Hub's line");
  assert.ok(!text.includes(moving), "no longer waiting to move");
  assert.ok(text.includes("kit 세션을 시작하고 있습니다."));
  assert.ok(!text.includes(EVIL));

  // E7: B owns app-be after the PL leaves it, then B leaves the team: no one owns it.
  w.store.addOwner(w.admin.member, w.be, w.b.member.id);
  w.store.removeOwner(w.admin.member, w.be, w.pl.member.id);
  assert.ok((await w.page(id)).includes("<p>담당이 바뀌어 B Office에서 처음부터 다시 시작합니다.</p>"));
  w.store.revokeMember(w.admin.member, w.b.member.id);
  text = await w.page(id);
  assert.ok(text.includes("<p>이 레포를 맡은 사람이 없습니다. 관리자가 담당을 정하면 이어집니다.</p>"));
  assert.ok(!text.includes("가져가기를 기다립니다") && !text.includes("Mac이 허브에 연결돼 있지 않습니다"));
  // An owner set: E6 again, with that Office.
  w.store.addOwner(w.admin.member, w.be, w.c.member.id);
  assert.ok((await w.page(id)).includes("<p>담당이 바뀌어 C Office에서 처음부터 다시 시작합니다.</p>"));
});

test("E9: a share's executor with the Mac off says so on that repo's box, with the last beat; on again, it is gone", async (t) => {
  let skew = 0;
  const w = await world(t, { storeNow: () => Date.now() + skew });
  // C's Mac is on with app-be connected (its link last seen 5 minutes ago), so C is given the share (share-pool-distribution
  // S2, D3); then C's Mac goes off: the share stays C's and waits for it (Unchanged).
  const mac = pairMac(w.store, w.c, "C의 Mac");
  mac.beat();
  skew = -5 * 60_000;
  w.linkOf(w.c, w.be);
  const id = w.running();
  assert.equal(w.view(id).shares[0].assigned, true);
  mac.beat();
  assert.ok(5 * 60_000 > MAC_OFFLINE_MS);
  skew = 0;
  const off = "<p>담당 C의 Mac이 꺼져 있습니다(마지막 확인 5분 전). 켜지면 이어서 합니다.</p>";
  let text = await w.page(id);
  assert.ok(text.includes(off));
  assert.ok(text.includes('<p class="muted wrap">실행 Office: 담당 C</p>'));
  assert.equal(count(text, "Mac이 꺼져 있습니다"), 1, "only the box of the share it runs");
  assert.ok((await w.page(id, w.b)).includes(off));
  mac.beat();
  text = await w.page(id);
  assert.ok(!text.includes("꺼져 있습니다"));
  assert.ok(text.includes("담당 C의 Office에 app-be가 연결되지 않았습니다. 그 Mac의 Office에 이 레포를 연결해야 이어집니다."));
  w.linkOf(w.c, w.be);
  assert.ok((await w.page(id)).includes("담당 C의 Office가 가져가기를 기다립니다(보통 1분 안)."));
});

test("executor-mac-state E1, E2: before 이대로 시작, each repo says when its executor's Mac is off or never connected", async (t) => {
  let skew = 0;
  const w = await world(t, { storeNow: () => Date.now() + skew });
  const id = w.create();
  w.propose(id);
  // C (app-be, connected) has a Mac whose last beat was 5 minutes ago; B (app-fe) never connected one. Since
  // share-pool-distribution (E6) a repo whose owners are all off says the first owner on takes it, not whose Mac is off.
  skew = -5 * 60_000;
  const mac = pairMac(w.store, w.c, "C의 Mac");
  mac.beat();
  mac.link(w.be);
  skew = 0;
  let text = await w.page(id);
  assert.ok(text.includes(`<p class="muted wrap">실행 Office: 담당자 중 먼저 비는 사람</p>${OFF}</fieldset>`), "the PL's form row");
  assert.equal(count(text, OFF), 2);
  assert.ok(!text.includes("담당 C의 Mac") && !text.includes("담당 B의 Mac"));
  assert.ok(text.includes(">이대로 시작</button>"), "E2: the button stays whatever the Macs say");
  // Others read the proposal with the same lines.
  const other = await w.page(id, w.b);
  assert.ok(other.includes(`<li><p><b>app-be</b> · 실행 Office: 담당자 중 먼저 비는 사람</p><div class="kittext">발급 API</div>${OFF}</li>`));
  assert.ok(other.includes(`<li><p><b>app-fe</b> · 실행 Office: 담당자 중 먼저 비는 사람</p><div class="kittext">발급 버튼</div>${OFF}</li>`));
  // E2: a Mac that is on says nothing; the repo names who would take it now (share-pool-distribution E1).
  mac.beat("working");
  text = await w.page(id);
  assert.ok(text.includes(`<p class="muted wrap">실행 Office: 담당자 중 먼저 비는 사람(지금이면 담당 C)</p></fieldset>`));
  assert.equal(count(text, OFF), 1);
  // 직접 수행: the PL's own Mac, said as the PL's.
  const direct = w.create(true);
  w.propose(direct);
  assert.equal(count(await w.page(direct), "<p>PL의 Mac이 허브에 연결돼 있지 않습니다. 시작하면 연결될 때까지 이 레포 몫은 기다립니다.</p>"), 2);
  // E2: pressing 이대로 시작 with B's Mac never connected starts the plan as before.
  const form = hidden(text, `/plans/${id}/confirm`);
  const res = await w.post(w.pl, `/plans/${id}/confirm`, [["revision", form.revision], ["row", w.be], ["row", w.fe], ["repo", w.be], ["repo", w.fe], [`text-${w.be}`, "API"], [`text-${w.fe}`, "버튼"], [`order-${w.be}`, "1"], [`order-${w.fe}`, "2"]]);
  assert.equal(res.status, 303);
  assert.equal(w.view(id).state, "running");
});

test("a stopped share says why and how to go on; 다시 하기 is the PL's; cancel stops the plan", async (t) => {
  const w = await world(t);
  const id = w.running();
  const run = office(w, w.linkOf(w.c, w.be));
  run.report(1, { stage: "talking", message: "질문?" });
  const share = w.view(id).shares[0];
  await w.post(w.pl, `/plans/${id}/shares/${share.id}/send`, { turn: "1", text: "답입니다." });
  run.report(2, { stage: "failed", reason: `claude가 멈췄습니다.\n${EVIL}` });
  let text = await w.page(id);
  assert.ok(text.includes('<span class="pill stop">멈춤</span>'));
  assert.ok(text.includes('<span class="pill run">진행 중</span> 1. app-be 레포 몫이 멈췄습니다.'));
  assert.ok(text.includes(`<div class="callout"><p><b>claude가 멈췄습니다.</b></p><details><summary>자세한 이유</summary><div class="kittext">${SAFE}</div></details></div>`));
  assert.ok(text.includes("다시 하면 멈춘 단계부터 이어서 합니다. 보낸 답은 대화에 남아 있습니다."));
  assert.ok(text.includes('<div class="kittext">답입니다.</div>'), "the answer stays");
  assert.ok((await w.page(id, w.c)).includes("PL이 다시 하면 이어집니다."));
  const retry = `/plans/${id}/shares/${share.id}/retry`;
  assert.equal((await w.post(w.c, retry, hidden(text, retry))).status, 403);
  assert.equal((await w.post(w.pl, retry, hidden(text, retry))).status, 303);
  assert.equal(w.view(id).shares[0].stage, "talking");

  text = await w.page(id);
  const cancel = hidden(text, `/plans/${id}/cancel`);
  assert.equal((await w.post(w.pl, `/plans/${id}/cancel`, cancel)).status, 400, "the box must be ticked");
  assert.equal((await w.post(w.pl, `/plans/${id}/cancel`, { ...cancel, confirm: "yes" })).status, 303);
  text = await w.page(id);
  assert.ok(text.includes('<span class="pill done">취소됨</span> 취소됐습니다.'));
  assert.equal(count(text, "<form"), 0);
});

test("plans made before the kit keep their own page on a Hub with kit plans", async (t) => {
  const w = await world(t);
  const old = w.plans.createPlan(w.pl.member, { projectId: w.projectId, title: "옛 기획", intent: "옛 방식", risk: "normal" }).planId;
  const text = await w.page(old);
  assert.ok(text.includes("위험도 보통"));
  assert.ok(!text.includes("kit 0.5.2"));
});

test("F4: kit plans show on the board's 기획 중 column, in the PL's 확인할 것 when the PL must act, and under /me 내가 쓰는 Story", async (t) => {
  const w = await world(t);
  const needs = (text) => /<section class="needs" aria-labelledby="needs">([\s\S]*?)<\/section>/.exec(text)?.[1] ?? "";
  const board = async (who = w.pl, path = "/") => (await w.get(path, who)).text;
  const card = (id, word, tone, repo) =>
    `<li class="scard draft"><p class="kind">웹 기획</p><a class="stitle" href="/plans/${id}">쿠폰 발급</a><p><span class="pill ${tone}">${word}</span></p>${repo ? `<p class="sprog">${repo} 레포 몫</p>` : ""}<p class="speople">`;
  const row = (id, word, tone, why, repo) =>
    `<li><p class="ghead"><span class="pill ${tone}">${word}</span><span class="count">1</span><span class="gwhy">${why}</span></p><p class="glinks"><a href="/plans/${id}"><b>쿠폰 발급</b>${repo ? ` <span class="muted">${repo}</span>` : ""} <span class="muted waited">· 방금</span></a></p></li>`;
  const mine = (id, word, tone, where) =>
    `<section><h2>내가 쓰는 Story</h2><ul class="work"><li><p><a href="/plans/${id}">쿠폰 발급</a> <span class="pill ${tone}">${word}</span></p><p class="muted">${where}</p></li></ul></section>`;

  // The split is being written: on the board, nothing asked of anyone yet.
  const id = w.create();
  let text = await board();
  assert.ok(text.includes('<div class="stage" data-stage="planning"><h3><span>기획 중</span><span>1</span></h3>'));
  assert.ok(text.includes(card(id, "나누기 대기", "run")));
  assert.ok(!needs(text).includes(`/plans/${id}`));
  assert.ok((await w.get("/me", w.pl)).text.includes(mine(id, "나누기 대기", "run", "쿠폰 개편")));

  // The split waits for 이대로 시작: the PL is asked; anyone else only watches it.
  w.propose(id);
  text = await board();
  assert.ok(text.includes(card(id, "나누기 확인", "need")));
  assert.ok(needs(text).includes(row(id, "나누기 확인", "need", "레포 나누기 제안이 나왔습니다. 기획 화면에서 확인하고 [이대로 시작]을 누르세요.")));
  text = await board(w.b);
  assert.ok(text.includes(card(id, "나누기 확인", "run")));
  assert.ok(!needs(text).includes(`/plans/${id}`));
  assert.ok(!(await w.get("/me", w.b)).text.includes("내가 쓰는 Story"), "only the PL's own plans");
  assert.ok(!(await board(w.b, "/?mine=1")).includes(`/plans/${id}`), "내 Story만 keeps only the viewer's");

  // 이대로 시작: the first share waits for its Office.
  w.kitPlans().confirmSplit(w.pl.member, id, w.view(id).revision, [{ repoId: w.be, text: "발급 API" }, { repoId: w.fe, text: "발급 버튼" }]);
  assert.ok((await board()).includes(card(id, "시작 대기", "run", "app-be")));
  const run = office(w, w.linkOf(w.c, w.be));
  const share = w.view(id).shares[0].id;
  text = await board();
  assert.ok(text.includes(card(id, "시작하는 중", "run", "app-be")));
  assert.ok(!needs(text).includes(`/plans/${id}`));

  // The kit asks, writes a plan, writes its final review: each waits for the PL, said on the board and on /me.
  run.report(1, { stage: "talking", message: "질문?" });
  text = await board();
  assert.ok(text.includes(card(id, "kit 대화", "need", "app-be")));
  assert.ok(needs(text).includes(row(id, "kit 대화", "need", "kit가 답을 기다립니다. 기획 화면에서 답을 적어 보내세요.", "app-be")));
  assert.ok((await board(w.c)).includes(card(id, "kit 대화", "run", "app-be")));
  assert.ok((await w.get("/me", w.pl)).text.includes(mine(id, "kit 대화", "need", "쿠폰 개편 · app-be 레포 몫")));
  text = await board(w.pl, "/tasks");
  assert.ok(text.includes(`<li class="card need"><a class="title" href="/plans/${id}">쿠폰 발급</a><p><span class="pill need">kit 대화</span></p>`));
  assert.ok(needs(text).includes(`/plans/${id}`), "확인할 것 on the Task board too");

  w.kitPlans().send(w.pl.member, share, 1, "한 번만 씁니다.");
  text = await board();
  assert.ok(text.includes(card(id, "kit 대화", "run", "app-be")), "the kit's turn: nothing asked");
  assert.ok(!needs(text).includes(`/plans/${id}`));
  run.report(2, { stage: "plan", message: "계획입니다.", plan: { path: "docs/stories/coupon.md", text: "# Story\n\nStatus: Draft\n" } });
  text = await board();
  assert.ok(needs(text).includes(row(id, "계획 승인 대기", "need", "kit가 계획을 썼습니다. 기획 화면에서 읽고 [계획 승인]을 누르세요.", "app-be")));
  w.kitPlans().send(w.pl.member, share, 2, "고쳐 주세요.");
  run.report(3, { stage: "review", message: "최종 리뷰입니다.", review: { path: "docs/stories/coupon.review.md", text: "# 최종 리뷰\n\nStatus: Draft\n" } });
  text = await board();
  assert.ok(needs(text).includes(row(id, "최종 리뷰", "need", "kit의 최종 리뷰가 나왔습니다. 기획 화면에서 읽고 수락, 고쳐서 수락, 방향이 다름 중에서 답하세요.", "app-be")));

  // A stopped share and a stopped split come first, as stopped.
  w.kitPlans().review(w.pl.member, share, 3, "fix", "글자를 키워 주세요.");
  run.report(4, { stage: "failed", reason: "claude가 멈췄습니다." });
  const split = w.create();
  const lease = w.kitPlans().splitNext(w.plBe, H);
  w.kitPlans().splitResult(w.plBe, H, split, lease.leaseId, lease.revision, { kind: "failed", reason: "AI의 답을 읽지 못했습니다." });
  text = await board();
  assert.ok(text.includes(card(id, "멈춤", "stop", "app-be")));
  const box = needs(text);
  assert.ok(box.includes('<li><p class="ghead"><span class="pill stop">멈춤</span><span class="count">2</span></p>'), "one row, two reasons");
  assert.ok(box.includes(`<a href="/plans/${id}"><b>쿠폰 발급</b> <span class="muted">app-be</span> <span class="muted waited">· 방금</span></a><a href="/plans/${split}"><b>쿠폰 발급</b> <span class="muted waited">· 방금</span></a>`));
  assert.ok((await board(w.b)).includes(card(id, "멈춤", "stop", "app-be")));

  // A cancelled plan leaves the board and /me.
  w.kitPlans().cancel({ member: w.pl.member }, id, w.view(id).revision);
  w.kitPlans().cancel({ member: w.pl.member }, split, w.view(split).revision);
  text = await board();
  assert.ok(!text.includes(`/plans/${id}`) && !text.includes(`/plans/${split}`));
  assert.ok(!(await w.get("/me", w.pl)).text.includes("내가 쓰는 Story"));
});

test("mac-upload-starts-kit-plan S3, E8, E7, E2: a plan the PL's claude started says Mac 기획 on the board and Mac <name>의 claude에서 시작 in its head; it runs without 이대로 시작", async (t) => {
  const w = await world(t);
  // The PL's Mac, paired as `mac connect` does; its link to app-fe (app-be has the PL's connection-string link).
  const { deviceCode, userCode } = w.store.startMac(EVIL);
  w.store.approveMac(w.pl.member, userCode);
  const poll = w.store.pollMac(deviceCode);
  const macFe = w.store.link(w.store.macLink(w.store.mac(poll.macToken), w.fe).token);
  const start = (title, direct = false) =>
    w.kitPlans().startFromMac(macFe, w.store.currentMac(w.pl.member.id), { projectId: w.projectId, title, intent: "쿠폰을 한 번에 발급하고 싶어요.", direct }).planId;
  const id = start("Mac 기획 Story");
  // E7: the split arrives and the first share starts: the page is on 레포별 kit 진행, with no 이대로 시작. (Each split
  // here is proposed before the next plan starts: the PL's Office takes the oldest plan first.)
  w.propose(id);
  let text = await w.page(id);
  assert.ok(text.includes('<li class="now" aria-current="step"><span class="sn">레포별 kit 진행</span></li>'));
  assert.ok(!text.includes("이대로 시작</button>"));
  assert.ok(!text.includes(`/plans/${id}/confirm`));
  assert.ok(text.includes("1. app-be 레포 몫을 진행하고 있습니다."));
  // The web plan still waits for 이대로 시작.
  const web = w.create();
  w.propose(web);
  assert.ok((await w.page(web)).includes(">이대로 시작</button>"));
  const head = `PL PL · kit 0.5.2 · Mac ${SAFE}의 claude에서 시작</p>`;
  text = await w.page(id);
  assert.ok(text.includes(`<p class="muted wrap">${head}`), "the head line, the Mac's name escaped");
  assert.ok(!text.includes(EVIL));
  assert.ok((await w.page(id, w.b)).includes(head), "every member reads it");
  assert.ok(!(await w.page(web)).includes("claude에서 시작"), "a web plan says nothing of a Mac");
  // The board: Mac 기획 on this plan's card, 웹 기획 on the web's, for every member.
  for (const who of [w.pl, w.b]) {
    const board = (await w.get("/board", who)).text;
    assert.ok(board.includes(`<li class="scard draft"><p class="kind">Mac 기획</p><a class="stitle" href="/plans/${id}">Mac 기획 Story</a>`), who.member.name);
    assert.ok(board.includes(`<li class="scard draft"><p class="kind">웹 기획</p><a class="stitle" href="/plans/${web}">쿠폰 발급</a>`), who.member.name);
  }
  // E2: 직접 수행 with the Mac line; every repo's Office is the PL's.
  const direct = start("직접 수행 Story", true);
  w.propose(direct);
  text = await w.page(direct);
  assert.ok(text.includes(`PL PL · kit 0.5.2 · 직접 수행 · Mac ${SAFE}의 claude에서 시작</p>`));
  assert.equal(count(text, "실행 Office: PL Office"), 2);
});

test("mac-upload-starts-kit-plan E11, E12: the PL's answer, 계획 승인 and final review sent from the PL's claude say Mac <name>에서 on the plan page; the web's say nothing of a Mac", async (t) => {
  const w = await world(t);
  // The PL's Mac, paired as `mac connect` does; its link to app-fe (app-be has the PL's connection-string link).
  const { deviceCode, userCode } = w.store.startMac(EVIL);
  w.store.approveMac(w.pl.member, userCode);
  const poll = w.store.pollMac(deviceCode);
  const macFe = w.store.link(w.store.macLink(w.store.mac(poll.macToken), w.fe).token);
  const mac = w.store.currentMac(w.pl.member.id);
  // A plan started on the web: the PL answers it from the conversation all the same (H3 (가)).
  const id = w.running();
  const run = office(w, w.linkOf(w.c, w.be));
  const shareId = run.lease.share.shareId;
  run.report(1, { stage: "talking", message: "Q1. 쿠폰은 몇 번 쓰나요?" });
  w.kitPlans().sendFromMac(macFe, mac, { shareId, turn: 1, text: "한 번만 씁니다." });
  run.report(2, { stage: "plan", message: "계획을 썼습니다.", plan: { path: "docs/stories/coupon.md", text: "# Story\n" } });
  w.kitPlans().send(w.pl.member, shareId, 2, "웹에서 고칠 점");
  run.report(3, { stage: "plan", message: "고쳤습니다.", plan: { path: "docs/stories/coupon.md", text: "# Story\n고침\n" } });
  w.kitPlans().approveFromMac(macFe, mac, { shareId, turn: 3, hash: w.view(id).shares[0].plan.hash });
  run.report(4, { stage: "review", message: "최종 리뷰입니다.", review: { path: "docs/stories/coupon.review.md", text: "# 최종 리뷰\n" } });
  w.kitPlans().reviewFromMac(macFe, mac, { shareId, turn: 4, verdict: "fix", note: "버튼 글자를 키워 주세요." });
  const from = ` · Mac ${SAFE}에서`;
  const fromRe = from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  for (const who of [w.pl, w.b]) {
    const text = await w.page(id, who);
    assert.ok(text.includes(`<p class="kitwho">PL PL · 답${from}<span class="muted"> · 방금</span></p><div class="kittext">한 번만 씁니다.</div>`), who.member.name);
    assert.ok(text.includes('<p class="kitwho">PL PL · 답<span class="muted"> · 방금</span></p><div class="kittext">웹에서 고칠 점</div>'), "the web's answer names no Mac");
    assert.ok(text.includes(`<p class="kitwho">PL PL · 계획 승인${from}<span class="muted"> · 방금</span></p><div class="kittext">승인</div>`));
    assert.ok(text.includes(`<p class="kitwho">PL PL · 고쳐서 수락${from}<span class="muted"> · 방금</span></p><div class="kittext">고쳐서 수락: 버튼 글자를 키워 주세요.</div>`));
    assert.match(text, new RegExp(`<li>계획 승인: PL PL${fromRe} · [^<]+</li>`));
    assert.match(text, new RegExp(`<li>최종 리뷰 판단: 고쳐서 수락 · PL PL${fromRe} · [^<]+</li>`));
    assert.ok(!text.includes(EVIL), "the Mac's name escaped");
  }
  // 수락 from the web: its record line names no Mac.
  run.report(5, { stage: "review", message: "고쳤습니다.", review: { path: "docs/stories/coupon.review.md", text: "# 최종 리뷰\n" } });
  w.kitPlans().review(w.pl.member, shareId, 5, "accept", null);
  assert.match(await w.page(id), /<li>최종 리뷰 판단: 수락 · PL PL · [^<]+<\/li>/);
});

test("F7: a failed merge of an accepted share stays on the board, in the PL's 확인할 것 and on /me as 머지 실패, even once the plan is done", async (t) => {
  const w = await world(t);
  const needs = (text) => /<section class="needs" aria-labelledby="needs">([\s\S]*?)<\/section>/.exec(text)?.[1] ?? "";
  const board = async (who = w.pl, path = "/") => (await w.get(path, who)).text;
  const card = (id, word, tone, repo) =>
    `<li class="scard draft"><p class="kind">웹 기획</p><a class="stitle" href="/plans/${id}">쿠폰 발급</a><p><span class="pill ${tone}">${word}</span></p><p class="sprog">${repo} 레포 몫</p><p class="speople">`;
  const row = (id, word, tone, why, repo) =>
    `<li><p class="ghead"><span class="pill ${tone}">${word}</span><span class="count">1</span><span class="gwhy">${why}</span></p><p class="glinks"><a href="/plans/${id}"><b>쿠폰 발급</b> <span class="muted">${repo}</span> <span class="muted waited">· 방금</span></a></p></li>`;
  const mine = (id, word, tone, where) =>
    `<li><p><a href="/plans/${id}">쿠폰 발급</a> <span class="pill ${tone}">${word}</span></p><p class="muted">${where}</p></li>`;
  const MERGE = "수락한 레포 몫의 머지가 실패했습니다. 기획 화면에서 이유를 읽고 다시 하기를 누르세요.";
  const ANSWER = "kit가 답을 기다립니다. 기획 화면에서 답을 적어 보내세요.";

  // app-be is accepted; app-fe starts and its kit asks the PL.
  const id = w.running();
  const cBe = w.linkOf(w.c, w.be);
  const be = office(w, cBe);
  be.report(1, { stage: "review", message: "최종 리뷰입니다.", review: { path: "docs/stories/coupon.review.md", text: "# 최종 리뷰\n\nStatus: Draft\n" } });
  w.kitPlans().review(w.pl.member, be.lease.share.shareId, 1, "accept", null);
  be.report(2, { stage: "accepted", message: "수락했습니다.", commit: SHA });
  const fe = office(w, w.linkOf(w.b, w.fe));
  fe.report(1, { stage: "talking", message: "질문?" });
  assert.ok((await board()).includes(card(id, "kit 대화", "need", "app-fe")));

  // app-be's merge fails: the card says so whatever app-fe is at, and 확인할 것 has both, the stopped merge first.
  w.kitPlans().merged(cBe, H, be.lease.share.shareId, be.lease.leaseId, { kind: "failed", reason: "CI가 실패했습니다." });
  let text = await board();
  assert.ok(text.includes(card(id, "머지 실패", "stop", "app-be")));
  let box = needs(text);
  assert.ok(box.includes(row(id, "머지 실패", "stop", MERGE, "app-be")));
  assert.ok(box.includes(row(id, "kit 대화", "need", ANSWER, "app-fe")));
  assert.ok(box.indexOf("머지 실패") < box.indexOf("kit 대화"));
  assert.ok((await board(w.b)).includes(card(id, "머지 실패", "stop", "app-be")), "stopped for anyone who looks");
  assert.ok(!needs(await board(w.b)).includes(`/plans/${id}`), "only the PL is asked");
  assert.ok((await w.get("/me", w.pl)).text.includes(mine(id, "머지 실패", "stop", "쿠폰 개편 · app-be 레포 몫")));
  text = await board(w.pl, "/tasks");
  assert.ok(text.includes(`<li class="card stop"><a class="title" href="/plans/${id}">쿠폰 발급</a><p><span class="pill stop">머지 실패</span></p>`));

  // app-fe is accepted too: the plan is done, and its failed merge still waits for the PL.
  w.kitPlans().send(w.pl.member, fe.lease.share.shareId, 1, "한 번만 씁니다.");
  fe.report(2, { stage: "review", message: "최종 리뷰입니다.", review: { path: "docs/stories/coupon.review.md", text: "# 최종 리뷰\n\nStatus: Draft\n" } });
  w.kitPlans().review(w.pl.member, fe.lease.share.shareId, 2, "accept", null);
  fe.report(3, { stage: "accepted", message: "수락했습니다.", commit: "2".repeat(40) });
  assert.equal(w.view(id).state, "done");
  text = await board();
  assert.ok(text.includes(card(id, "머지 실패", "stop", "app-be")));
  box = needs(text);
  assert.ok(box.includes(row(id, "머지 실패", "stop", MERGE, "app-be")));
  assert.ok(!box.includes("kit 대화"));
  assert.ok((await w.get("/me", w.pl)).text.includes(mine(id, "머지 실패", "stop", "쿠폰 개편 · app-be 레포 몫")));

  // 다시 하기: the merge is the Office's again, and the done plan leaves 기획 중 and 확인할 것 for the 완료 column
  // (kit-plans-done-archive E1, D3: no PR link while the merge is still to report) and stays on /me as 완료 (E9).
  const s = w.view(id).shares[0];
  w.kitPlans().retryShare(w.pl.member, s.id, s.turn);
  text = await board();
  assert.ok(!text.includes(card(id, "머지 실패", "stop", "app-be")) && !needs(text).includes(`/plans/${id}`));
  assert.ok(text.includes(`<li class="scard done" data-plan="${id}"><p class="kind">웹 기획</p><a class="stitle" href="/plans/${id}">쿠폰 발급</a><p><span class="pill done">완료</span></p><p class="speople">`));
  assert.equal(text.split(`href="/plans/${id}"`).length - 1, 1, "once, in 완료");
  const me = (await w.get("/me", w.pl)).text;
  assert.ok(me.includes(mine(id, "완료", "done", "쿠폰 개편")) && !me.includes("머지 실패"));
});

// kit-plans-done-archive T2: the board's 완료 column and /archive.
/** A plan through both shares to done: each accepted and merged with PR `pr[repo]` (none: its merge is still to report). */
function donePlan(w, title, pr = {}) {
  const id = w.kitPlans().createPlan(w.pl.member, { projectId: w.projectId, title, intent: "발급", direct: false }).planId;
  w.propose(id);
  w.kitPlans().confirmSplit(w.pl.member, id, w.view(id).revision, [{ repoId: w.be, text: "발급 API" }, { repoId: w.fe, text: "발급 버튼" }]);
  for (const [who, repo, name] of [[w.c, w.be, "app-be"], [w.b, w.fe, "app-fe"]]) {
    const link = w.linkOf(who, repo);
    const run = office(w, link);
    run.report(1, { stage: "review", message: "최종 리뷰입니다.", review: { path: "docs/stories/coupon.review.md", text: "# 최종 리뷰\n\nStatus: Draft\n" } });
    w.kitPlans().review(w.pl.member, run.lease.share.shareId, 1, "accept", null);
    run.report(2, { stage: "accepted", message: "수락했습니다.", commit: SHA });
    if (pr[name]) w.kitPlans().merged(link, H, run.lease.share.shareId, run.lease.leaseId, { kind: "merged", prUrl: pr[name], mergeCommit: SHA });
  }
  assert.equal(w.view(id).state, "done");
  return id;
}
const DAY = 24 * 60 * 60 * 1000;
const doneStage = (text) => /<div class="stage" data-stage="done">([\s\S]*?)<\/div><\/div><\/section>/.exec(text)?.[1] ?? "";

test("kit-plans-done-archive E1, E2, E5: a done kit plan stands in 완료 with its PRs and PL for 7 days, then 보관함 보기(<n>) leads to it", async (t) => {
  const skew = { ms: 0 };
  const w = await world(t, { now: () => Date.now() + skew.ms });
  const BE = "https://github.example.com/team/app-be/pull/8";
  const FE = "https://github.example.com/team/app-fe/pull/9";
  const id = donePlan(w, "쿠폰 발급", { "app-be": BE, "app-fe": FE });
  let text = (await w.get("/", w.b)).text;
  let done = doneStage(text);
  assert.match(done, /^<h3><span>완료<\/span><span>1<\/span><\/h3>/);
  assert.match(
    done,
    new RegExp(`<li class="scard done" data-plan="${id}"><p class="kind">웹 기획</p><a class="stitle" href="/plans/${id}">쿠폰 발급</a><p><span class="pill done">완료</span></p><ul class="prs"><li><a href="${BE}">app-be PR #8</a></li><li><a href="${FE}">app-fe PR #9</a></li></ul><p class="speople"><span class="lead"><span class="av av[0-7]" aria-hidden="true">PL</span>PL PL</span></p></li>`),
  );
  assert.ok(done.includes('<p class="tostore"><a href="/archive">보관함 보기(0)</a></p>'));
  assert.equal(text.split(`href="/plans/${id}"`).length - 1, 1, "not in 기획 중 too");
  assert.ok(!(await w.get("/tasks", w.b)).text.includes(`/plans/${id}`), "the Task board is unchanged");

  // 내 Story만 (E5): the PL's own done plan stays, someone else's leaves the 완료 column.
  assert.ok(doneStage((await w.get("/?mine=1", w.pl)).text).includes(`data-plan="${id}"`));
  assert.ok(!(await w.get("/?mine=1", w.b)).text.includes(`/plans/${id}`));

  // A later one comes first.
  skew.ms += 1000;
  const later = donePlan(w, "쿠폰 회수", { "app-be": "https://github.example.com/team/app-be/pull/10" });
  done = doneStage((await w.get("/", w.b)).text);
  assert.ok(done.indexOf(`data-plan="${later}"`) < done.indexOf(`data-plan="${id}"`));
  assert.ok(done.includes(`<ul class="prs"><li><a href="https://github.example.com/team/app-be/pull/10">app-be PR #10</a></li></ul>`), "a merge still to report has no link (D3)");

  // 7 days after the first finished: it is off the board, counted under the column, on /archive (E2).
  skew.ms += 7 * DAY - 1000;
  text = (await w.get("/", w.b)).text;
  done = doneStage(text);
  assert.ok(!text.includes(`/plans/${id}`) && done.includes(`data-plan="${later}"`));
  assert.ok(done.includes(`<p class="tostore"><a href="/archive#archive-${w.projectId}">보관함 보기(1)</a></p>`));
  const archive = (await w.get("/archive", w.b)).text;
  assert.ok(archive.includes(`<section class="project" id="archive-${w.projectId}" aria-labelledby="archive-${w.projectId}-h">`));
  assert.ok(archive.includes(`<p class="atitle"><a href="/plans/${id}">쿠폰 발급</a></p><p class="ameta"><span class="pill done">완료</span><time datetime="`));
  assert.ok(archive.includes(`<ul class="prs"><li><a href="${BE}">app-be PR #8</a></li><li><a href="${FE}">app-fe PR #9</a></li></ul>`));
  // The plan page opened from the archive is the plan page as before (E6).
  assert.equal((await w.get(`/plans/${id}`, w.b)).status, 200);
});

test("kit-plans-done-archive E3, E8: /archive lists done and cancelled kit plans per project, the last finished first, or says it has none", async (t) => {
  const skew = { ms: 0 };
  const w = await world(t, { now: () => Date.now() + skew.ms });
  let text = (await w.get("/archive", w.c)).text;
  assert.match(text, /<title>보관함 · /);
  assert.ok(text.includes("<h1>보관함</h1>"));
  assert.ok(text.includes('<p class="empty">보관된 기획이 없습니다.</p>'));
  assert.ok(text.includes('<a href="/" aria-current="page">보드</a>'), "the menu's 보드 is where the archive is");

  const old = donePlan(w, "오래된 기획", { "app-be": "https://github.example.com/team/app-be/pull/1", "app-fe": "https://github.example.com/team/app-fe/pull/2" });
  skew.ms += 8 * DAY;
  const gone = w.running();
  w.kitPlans().cancel({ member: w.pl.member }, gone, w.view(gone).revision);
  assert.ok(!(await w.get("/", w.c)).text.includes(`/plans/${gone}`), "a cancelled plan is not on the board (E8)");
  text = (await w.get("/archive", w.c)).text;
  assert.ok(!text.includes("보관된 기획이 없습니다."));
  const cancelled = new RegExp(`<li data-plan="${gone}"><p class="kind">웹 기획</p><p class="atitle"><a href="/plans/${gone}">쿠폰 발급</a></p><p class="ameta"><span class="pill">취소</span><time datetime="[^"]+">[^<]+</time><span class="lead"><span class="av av[0-7]" aria-hidden="true">PL</span>PL PL</span></p></li>`);
  assert.match(text, cancelled);
  assert.ok(text.indexOf(`data-plan="${gone}"`) < text.indexOf(`data-plan="${old}"`), "the one that finished last first");
  assert.equal((await w.get("/", w.c)).text.match(/보관함 보기\((\d+)\)/)?.[1], "2");
});

test("kit-plans-done-archive: the 완료 card and /archive escape every stored value; a PR address is a link as written", async (t) => {
  const skew = { ms: 0 };
  const w = await world(t, { now: () => Date.now() + skew.ms });
  const PR = `https://github.example.com/team/app-be/pull/8?x="><svg/onload=alert(1)>`;
  const id = donePlan(w, EVIL, { "app-be": PR });
  const ESCAPED = "https://github.example.com/team/app-be/pull/8?x=&#34;&#62;&#60;svg/onload=alert(1)&#62;";
  for (const path of ["/", "/archive"]) {
    if (path === "/archive") skew.ms += 7 * DAY;
    const text = (await w.get(path, w.b)).text;
    assert.ok(text.includes(`href="/plans/${id}">${SAFE}</a>`), path);
    assert.ok(text.includes(`<a href="${ESCAPED}">app-be PR</a>`), path);
    assert.ok(!text.includes(EVIL) && !text.includes("<svg/onload"), path);
  }
});

test("kit-plans-done-archive: /archive has the board's gates", async (t) => {
  const w = await world(t);
  const out = await w.call("GET", "/archive");
  assert.equal(out.status, (await w.call("GET", "/board")).status);
  assert.ok(!out.text.includes("<h1>보관함</h1>"), "signed out");
});

test("kit-plans-done-archive E9: /me's 내가 쓰는 Story shows the member's kit plans done in the last 7 days as 완료, then not", async (t) => {
  const skew = { ms: 0 };
  const w = await world(t, { now: () => Date.now() + skew.ms });
  const item = (id, title) => `<li><p><a href="/plans/${id}">${title}</a> <span class="pill done">완료</span></p><p class="muted">쿠폰 개편</p></li>`;
  const id = donePlan(w, "쿠폰 발급", { "app-be": "https://github.example.com/team/app-be/pull/8", "app-fe": "https://github.example.com/team/app-fe/pull/9" });
  let text = (await w.get("/me", w.pl)).text;
  assert.ok(text.includes(`<section><h2>내가 쓰는 Story</h2><ul class="work">${item(id, "쿠폰 발급")}</ul></section>`));
  assert.ok(!(await w.get("/me", w.b)).text.includes("내가 쓰는 Story"), "only the PL's own plans");

  // One that finished later comes first, its title escaped.
  skew.ms += 1000;
  const evil = donePlan(w, EVIL);
  text = (await w.get("/me", w.pl)).text;
  assert.ok(text.includes(`${item(evil, SAFE)}${item(id, "쿠폰 발급")}`) && !text.includes(EVIL));

  // A running plan that changed after them comes first; a cancelled one is not there (E8 keeps it to /archive).
  skew.ms += 1000;
  const running = w.running();
  const gone = w.running();
  w.kitPlans().cancel({ member: w.pl.member }, gone, w.view(gone).revision);
  text = (await w.get("/me", w.pl)).text;
  assert.ok(text.indexOf(`href="/plans/${running}"`) < text.indexOf(item(evil, SAFE)));
  assert.ok(!text.includes(`/plans/${gone}`));

  // 7 days after the first finished: off /me, on /archive; the later one stays its 7 days.
  skew.ms += 7 * DAY - 2000;
  text = (await w.get("/me", w.pl)).text;
  assert.ok(!text.includes(`/plans/${id}`));
  assert.ok(text.includes(item(evil, SAFE)));
  assert.ok((await w.get("/archive", w.pl)).text.includes(`data-plan="${id}"`));
});

test("share-pool-distribution E7, E8: a merge that conflicts with a plan merged first says so while the kit fixes it, then asks the PL's final review again; after two fixes it stops with the files and 다시 하기", async (t) => {
  const w = await world(t);
  const k = w.kitPlans();
  const cBe = w.linkOf(w.c, w.be);
  const only = (title) => {
    const id = k.createPlan(w.pl.member, { projectId: w.projectId, title, intent: "차단 API를 만들고 싶어요.", direct: false }).planId;
    w.propose(id, [{ repoId: w.be, text: "차단 API" }]);
    k.confirmSplit(w.pl.member, id, w.view(id).revision, [{ repoId: w.be, text: "차단 API" }]);
    return id;
  };
  const REVIEW = { path: "docs/stories/block.review.md", text: "# 최종 리뷰\n\nStatus: Draft\n" };
  const accept = (o, turn, commit) => {
    o.report(turn, { stage: "review", message: "최종 리뷰입니다.", review: REVIEW });
    k.review(w.pl.member, o.lease.share.shareId, turn, "accept", null);
    o.report(turn + 1, { stage: "accepted", message: "수락했습니다.", commit });
  };
  const first = `${EVIL} 차단 API 1`;
  const x = only(first);
  const ox = office(w, cBe);
  accept(ox, 1, SHA);
  const MERGED_X = "2".repeat(40);
  k.merged(cBe, H, ox.lease.share.shareId, ox.lease.leaseId, { kind: "merged", prUrl: "https://github.example.com/team/app-be/pull/1", mergeCommit: MERGED_X });
  const y = only("차단 API 2");
  const oy = office(w, cBe);
  const sy = oy.lease.share.shareId;
  accept(oy, 1, SHA);
  const conflict = (files) => k.merged(cBe, H, sy, oy.lease.leaseId, { kind: "conflict", files, commits: [MERGED_X] });

  // E7: while the kit fixes it, the box names the plan merged first (escaped, a link) and the base branch.
  conflict(["src/block.ts"]);
  const fixing = `<p class="wrap"><span class="ln">먼저 머지된 「<a href="/plans/${x}">${first.replace(EVIL, SAFE)}</a>」과 충돌해 kit가 main을 합치고 다시 확인하고 있습니다.</span></p>`;
  for (const who of [w.pl, w.c]) {
    const text = await w.page(y, who);
    assert.ok(text.includes(fixing), "every member sees it");
    assert.ok(text.includes('<span class="pill run">만들고 확인</span>'));
    assert.ok(!text.includes("kit가 쓰고 있습니다") && !text.includes(EVIL) && !text.includes(">수락</button>"));
  }
  // Its new final review goes to the PL again with the three calls; then 수락 merges it.
  oy.report(3, { stage: "review", message: "main을 합치고 다시 확인했습니다.", review: REVIEW });
  let text = await w.page(y);
  assert.ok(!text.includes("충돌해 kit가"));
  assert.ok(text.includes(">수락</button>") && text.includes('value="fix">고쳐서 수락</button>') && text.includes('value="redirect">방향이 다름</button>'));
  k.review(w.pl.member, sy, 3, "accept", null);
  oy.report(4, { stage: "accepted", message: "수락했습니다.", commit: "3".repeat(40) });
  // E8: it conflicts again, is fixed again, and a third conflict stops it with the files and 다시 하기.
  conflict(["src/block.ts"]);
  assert.ok((await w.page(y)).includes(fixing));
  accept(oy, 5, "4".repeat(40));
  conflict(["src/block.ts", "src/limit.ts"]);
  text = await w.page(y);
  assert.ok(text.includes("<p><b>머지하지 못했습니다: 두 번 맞춰도 먼저 머지된 Story와 충돌이 남았습니다(src/block.ts, src/limit.ts). 손으로 풀고 다시 하기를 누르세요.</b></p>"), text);
  assert.ok(text.includes("<button>다시 하기</button>"));
  assert.equal(w.view(y).state, "done");
  // The particle after a plan's title follows how its last letter is read.
  assert.deepEqual([kitWa("차단하기"), kitWa("차단 API 1"), kitWa("차단 API 2"), kitWa("쿠폰 만료 알림")], ["와", "과", "와", "과"]);
});

test("tracker-records-kit-plans S1, E3, E4, E5, E7, E8: the plan page shows the tracker's keys and each record's line; a plan without records shows none", async (t) => {
  const IMAGE = `ghcr.io/team/tracker-mcp@sha256:${"a".repeat(64)}`;
  const settings = (w) => w.board.tracker.save(w.admin.member, { server: IMAGE, settings: "", tokenName: "JIRA_PERSONAL_TOKEN", guides: { [w.projectId]: "안내" } });
  // E7's last line and the Unchanged: a PL who has 작업 기록 off, or a Hub without a server, shows no tracker line.
  const plain = await world(t);
  settings(plain);
  const untracked = plain.running();
  office(plain, plain.linkOf(plain.c, plain.be));
  assert.ok(!(await plain.page(untracked)).includes("트래커"));

  let now = Date.now();
  const w = await world(t, { now: () => now });
  const k = w.kitPlans();
  settings(w);
  w.board.tracker.setRecords(w.pl.member, true);
  w.board.tracker.setRecords(w.c.member, true);
  const id = w.running();
  let text = await w.page(id);
  assert.ok(text.includes('<p class="wrap">트래커: 기록 전: 기획 시작</p>'), "기록 전");
  const cBe = w.linkOf(w.c, w.be);
  const oc = office(w, cBe);
  const [be, fe] = w.view(id).shares;
  text = await w.page(id);
  assert.ok(text.includes('<div class="kittracker"><p class="wrap">기록 전: 맡음</p></div>'));

  // E8: the start record failed: the reason, and that the Office tries again.
  const start = k.recordNext(w.plBe, H);
  k.recordResult(w.plBe, H, start.recordId, start.leaseId, { kind: "failed", code: "TRACKER", reason: "트래커가 응답하지 않습니다." });
  text = await w.page(id);
  assert.ok(text.includes('<p class="wrap">트래커: 기록하지 못했습니다: 트래커가 응답하지 않습니다. Office가 다시 시도합니다.</p>'), "기록하지 못함");
  now += KIT_RECORD_LIMITS.retryMs[0];
  const again = k.recordNext(w.plBe, H);
  k.recordResult(w.plBe, H, again.recordId, again.leaseId, {
    kind: "done", story: "EEVEE-1", tasks: [{ shareId: be.id, key: "EEVEE-2" }, { shareId: fe.id, key: "EEVEE-3" }], issues: ["EEVEE-1", "EEVEE-2", "EEVEE-3"],
  });
  // S1: the Story's key in the head, each Task's in its box (as text: the tracker gives keys, not addresses).
  text = await w.page(id);
  assert.ok(text.includes('<p class="wrap">트래커: <b>EEVEE-1</b></p>'));
  assert.ok(text.includes('<div class="kittracker"><p class="wrap">트래커: <b>EEVEE-2</b></p><p class="wrap">기록 전: 맡음</p></div>'));
  assert.ok(text.includes('<div class="kittracker"><p class="wrap">트래커: <b>EEVEE-3</b></p></div>'));

  // E4: C's Office records the share taken.
  const taken = k.recordNext(cBe, H);
  k.recordResult(cBe, H, taken.recordId, taken.leaseId, { kind: "done", issues: ["EEVEE-2"] });
  const at = w.view(id).tracker.shares[be.id].taken.at;
  text = await w.page(id);
  assert.ok(text.includes(`<p class="wrap">기록됨: 맡음 · ${teamTime(at)}</p>`), "기록됨: 맡음");

  // E5: accepted and merged: the merge's line, 기록 전 until C's Office records it.
  oc.report(1, { stage: "review", message: "리뷰", review: { path: "docs/r.md", text: "# 리뷰\n" } });
  k.review(w.pl.member, be.id, 1, "accept", null);
  oc.report(2, { stage: "accepted", message: "수락", commit: SHA });
  k.merged(cBe, H, be.id, oc.lease.leaseId, { kind: "merged", prUrl: "https://github.example.com/team/app-be/pull/1", mergeCommit: "2".repeat(40) });
  assert.ok((await w.page(id)).includes('<p class="wrap">기록 전: 머지</p>'));
  const merged = k.recordNext(cBe, H);
  k.recordResult(cBe, H, merged.recordId, merged.leaseId, { kind: "done", issues: ["EEVEE-2"] });
  text = await w.page(id);
  assert.ok(text.includes(`<p class="wrap">기록됨: 머지 · ${teamTime(w.view(id).tracker.shares[be.id].merged.at)}</p>`), "기록됨: 머지");

  // E7: B (작업 기록 off) takes app-fe: its Task is there, B's records are not, said once.
  const ob = office(w, w.linkOf(w.b, w.fe));
  ob.report(1, { stage: "review", message: "리뷰", review: { path: "docs/r.md", text: "# 리뷰\n" } });
  k.review(w.pl.member, fe.id, 1, "accept", null);
  ob.report(2, { stage: "accepted", message: "수락", commit: SHA });
  k.merged(w.linkOf(w.b, w.fe), H, fe.id, ob.lease.leaseId, { kind: "merged", prUrl: "https://github.example.com/team/app-fe/pull/2", mergeCommit: "3".repeat(40) });
  text = await w.page(id);
  const e7 = "담당 B는 작업 기록이 꺼져 있거나 토큰이 없어 담당·날짜·시간을 남기지 않았습니다.";
  assert.ok(text.includes(`<div class="kittracker"><p class="wrap">트래커: <b>EEVEE-3</b></p><p class="wrap">${e7}</p></div>`), "E7");
  assert.equal(count(text, e7), 1);
  // Every share merged: the PL's Office records the Story done; until then nothing more in the head.
  assert.ok(!text.includes("기록 전: 완료"));
  const done = k.recordNext(w.plBe, H);
  assert.equal(done.event.kind, "plan_done");
  k.recordResult(w.plBe, H, done.recordId, done.leaseId, { kind: "done", issues: ["EEVEE-1"] });
  assert.ok((await w.page(id)).includes(`<p class="wrap">기록됨: 완료 · ${teamTime(w.view(id).tracker.done.at)}</p>`));
});

test("tracker-records-kit-plans T6, E3: the split form has 예상 시간 per repo, filled with the AI's, for a PL who records on a Hub with a server; what is refused comes back with the reason", async (t) => {
  const IMAGE = `ghcr.io/team/tracker-mcp@sha256:${"a".repeat(64)}`;
  const w = await world(t);
  const FIELD = (repo, value) => `<label>예상 시간 <span class="muted">(예: 4시간, 90분, 1시간 30분)</span><input name="estimate-${repo}" maxlength="20" value="${value}"></label>`;
  const proposed = () => {
    const id = w.create();
    w.propose(id, [{ repoId: w.be, text: "발급 API", estimateMinutes: 240 }, { repoId: w.fe, text: "발급 버튼", estimateMinutes: 90 }]);
    return id;
  };
  // Unchanged: no server, or the PL has 작업 기록 off: the form as before.
  const before = proposed();
  assert.ok(!(await w.page(before)).includes("예상 시간"));
  w.board.tracker.save(w.admin.member, { server: IMAGE, settings: "", tokenName: "JIRA_PERSONAL_TOKEN", guides: { [w.projectId]: "안내" } });
  assert.ok(!(await w.page(before)).includes("예상 시간"), "the PL has 작업 기록 off");

  w.board.tracker.setRecords(w.pl.member, true);
  const id = proposed();
  let text = await w.page(id);
  assert.ok(text.includes(`maxlength="500" value="발급 API"></label>${FIELD(w.be, "4시간")}<p class="muted wrap">실행 Office`), "the AI's, as a time");
  assert.ok(text.includes(FIELD(w.fe, "1시간 30분")));
  assert.ok(text.includes("<p>예상 시간은 AI가 제안한 값입니다. 고친 값이 트래커의 Task에 남습니다.</p>"));
  assert.ok(!(await w.page(id, w.c)).includes("예상 시간"), "others only read the proposal");

  const form = hidden(text, `/plans/${id}/confirm`);
  const rows = (fields) => [["revision", form.revision], ["row", w.be], ["row", w.fe], ["repo", w.be], ["repo", w.fe], [`text-${w.be}`, "발급 API"], [`text-${w.fe}`, "발급 버튼"], [`order-${w.be}`, "1"], [`order-${w.fe}`, "2"], ...fields];
  let res = await w.post(w.pl, `/plans/${id}/confirm`, rows([[`estimate-${w.be}`, "4시간"], [`estimate-${w.fe}`, "반나절"]]));
  assert.equal(res.status, 400);
  assert.ok(res.text.includes("레포 app-fe의 예상 시간은 4시간, 90분, 1시간 30분처럼 999시간까지 적거나 비워 두세요."));
  assert.ok(res.text.includes(FIELD(w.fe, "반나절")), "what was typed stays");
  assert.ok(res.text.includes(FIELD(w.be, "4시간")));
  res = await w.post(w.pl, `/plans/${id}/confirm`, rows([[`estimate-${w.be}`, "5시간"], [`estimate-${w.fe}`, "45분"]]));
  assert.equal(res.status, 303);
  // Stored with the shares: the plan's start record carries the PL's values.
  const start = w.kitPlans().recordNext(w.plBe, H);
  assert.equal(start.event.planId, id);
  assert.deepEqual(start.event.shares.map((s) => [s.repo, s.estimateMinutes]), [["app-be", 300], ["app-fe", 45]]);
});

test("tracker-records-kit-plans T8, S3, E6: 새 Story's 기존 트래커 이슈 field for a PL who records on a Hub with a server; a refused key comes back with the reason and the input; the plan head names the issue", async (t) => {
  const IMAGE = `ghcr.io/team/tracker-mcp@sha256:${"a".repeat(64)}`;
  const OFF = "작업 기록이 꺼져 있거나 허브에 트래커 MCP 서버가 없어 기존 트래커 이슈에 붙일 수 없습니다. 작업 기록 연동 페이지에서 작업 기록을 켠 뒤 다시 시작하거나, 기존 트래커 이슈 없이 시작하세요.";
  const FIELD = (value) =>
    `<label for="tracker-issue">기존 트래커 이슈 <span class="muted">(선택)</span></label><p class="muted hint" id="tracker-issue-hint">적으면 트래커에 새 Story를 만들지 않고, 이 이슈 아래에 레포 몫마다 Task를 붙입니다. 비워 두면 새 Story를 만듭니다.</p><input id="tracker-issue" name="tracker_issue" maxlength="100" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="예: EEVEE-77" aria-describedby="tracker-issue-hint" value="${value}">`;
  const DIRECT_HINT_END = "</p></div>";
  const w = await world(t);
  const path = `/projects/${w.projectId}/new-story`;
  const send = (fields) => w.post(w.pl, `/projects/${w.projectId}/plans`, { title: "쿠폰 발급", intent: "발급", ...fields });
  const made = (res) => /^\/plans\/([0-9a-f-]{36})$/.exec(res.headers.location)[1];
  // Unchanged: no server, then the PL with 작업 기록 off: the form as before, the field absent.
  assert.ok(!(await w.get(path, w.pl)).text.includes("기존 트래커 이슈"));
  w.board.tracker.save(w.admin.member, { server: IMAGE, settings: "", tokenName: "JIRA_PERSONAL_TOKEN", guides: { [w.projectId]: "안내" } });
  assert.ok(!(await w.get(path, w.pl)).text.includes("기존 트래커 이슈"));
  const before = made(await send({}));
  assert.equal(w.view(before).trackerIssue, null, "a form without the field starts a plan as before");
  // Out of the way of the split below (the PL's Office takes the oldest plan first).
  w.kitPlans().cancel({ member: w.pl.member }, before, w.view(before).revision);

  w.board.tracker.setRecords(w.pl.member, true);
  let text = (await w.get(path, w.pl)).text;
  // After the existing fields, before what happens next; the existing fields and the button as they were.
  assert.ok(text.includes(`aria-describedby="direct-hint"> 직접 수행</label><p class="muted hint" id="direct-hint">`));
  assert.ok(text.includes(`${DIRECT_HINT_END}${FIELD("")}<p><span class="ln"><b>다음에 일어나는 일</b>`), "after 직접 수행");
  assert.ok(text.includes('<div class="row"><button>기획 시작</button></div></form>'));

  // A key that is not one: the reason, and what was typed (escaped) stays with the other fields.
  for (const typed of ["EEVEE 77", EVIL]) {
    const res = await send({ tracker_issue: typed, direct: "on" });
    assert.equal(res.status, 400);
    assert.ok(res.text.includes("기존 트래커 이슈는 EEVEE-77처럼 영문자, 숫자, -, _로 100자까지 적거나 비워 두세요."));
    assert.ok(res.text.includes(FIELD(typed === EVIL ? SAFE : typed)), typed);
    assert.ok(res.text.includes('aria-describedby="direct-hint" checked> 직접 수행'));
    assert.ok(!res.text.includes(EVIL));
  }

  // E6: the issue kept; the head names it from the start, and what 이대로 시작 will do with it.
  const id = made(await send({ tracker_issue: " EEVEE-77 " }));
  assert.equal(w.view(id).trackerIssue, "EEVEE-77");
  const AHEAD = '<p class="wrap">트래커: <b>EEVEE-77</b> · 이대로 시작하면 새 Story 없이 이 이슈 아래에 레포 몫마다 Task를 붙입니다.</p>';
  assert.ok((await w.page(id)).includes(AHEAD));
  w.propose(id);
  assert.ok((await w.page(id)).includes(AHEAD));
  w.kitPlans().confirmSplit(w.pl.member, id, w.view(id).revision, [{ repoId: w.be, text: "발급 API" }, { repoId: w.fe, text: "발급 버튼" }]);
  text = await w.page(id);
  assert.ok(text.includes('<p class="wrap">트래커: <b>EEVEE-77</b> · 기록 전: 기획 시작</p>'), "the key, and its start record before it is made");
  assert.ok(!text.includes("이대로 시작하면 새 Story 없이"));
  const start = w.kitPlans().recordNext(w.plBe, H);
  assert.equal(start.event.existingIssue, "EEVEE-77");
  const [be, fe] = w.view(id).shares;
  w.kitPlans().recordResult(w.plBe, H, start.recordId, start.leaseId, {
    kind: "done", story: "EEVEE-77", tasks: [{ shareId: be.id, key: "EEVEE-78" }, { shareId: fe.id, key: "EEVEE-79" }], issues: ["EEVEE-78", "EEVEE-79"],
  });
  text = await w.page(id);
  assert.ok(text.includes('<p class="wrap">트래커: <b>EEVEE-77</b></p>'));
  assert.ok(text.includes('<div class="kittracker"><p class="wrap">트래커: <b>EEVEE-78</b></p>'));

  // The PL turns 작업 기록 off after the form was shown: refused with why, the typed key kept in its field.
  w.board.tracker.setRecords(w.pl.member, false);
  const res = await send({ tracker_issue: "EEVEE-77" });
  assert.equal(res.status, 400);
  assert.ok(res.text.includes(OFF));
  assert.ok(res.text.includes(FIELD("EEVEE-77")));
  // A plan without an issue shows no tracker line while its PL has 작업 기록 off (E7).
  const plain = made(await send({ tracker_issue: "" }));
  assert.ok(!(await w.page(plain)).includes("트래커"));
});

test("tracker-records-kit-plans T10, H9, S1, E3, E6: with an 이슈 주소 every tracker key on the plan page links to its issue, the key URL-encoded; without one the keys stay bold text", async (t) => {
  const IMAGE = `ghcr.io/team/tracker-mcp@sha256:${"a".repeat(64)}`;
  const ADDRESS = "https://jira.example.com/browse/{key}";
  const w = await world(t);
  const k = w.kitPlans();
  const settings = (issueUrl) =>
    w.board.tracker.save(w.admin.member, { server: IMAGE, settings: "", tokenName: "JIRA_PERSONAL_TOKEN", issueUrl, guides: { [w.projectId]: "안내" } });
  settings(ADDRESS);
  w.board.tracker.setRecords(w.pl.member, true);
  const link = (key, href) => `<a href="${href}" rel="noopener noreferrer">${key}</a>`;

  // E6: the attached issue links from the head before 이대로 시작, and after.
  const attached = k.createPlan(w.pl.member, { projectId: w.projectId, title: "쿠폰 발급", intent: "발급", direct: false, trackerIssue: "EEVEE-77" }).planId;
  const E77 = link("EEVEE-77", "https://jira.example.com/browse/EEVEE-77");
  assert.ok((await w.page(attached)).includes(`<p class="wrap">트래커: ${E77} · 이대로 시작하면 새 Story 없이 이 이슈 아래에 레포 몫마다 Task를 붙입니다.</p>`));
  k.cancel({ member: w.pl.member }, attached, w.view(attached).revision);

  // E3: the Story's key in the head and each Task's in its box; a key with characters an address reads is encoded
  // in the link and escaped in the text.
  const id = w.running();
  const [be, fe] = w.view(id).shares;
  const ODD = `EV"<1>/?#&`;
  const start = k.recordNext(w.plBe, H);
  k.recordResult(w.plBe, H, start.recordId, start.leaseId, {
    kind: "done", story: "EEVEE-1", tasks: [{ shareId: be.id, key: "EEVEE-2" }, { shareId: fe.id, key: ODD }], issues: ["EEVEE-1", "EEVEE-2", ODD],
  });
  let text = await w.page(id);
  assert.ok(text.includes(`<p class="wrap">트래커: ${link("EEVEE-1", "https://jira.example.com/browse/EEVEE-1")}</p>`), "the Story");
  assert.ok(text.includes(`<div class="kittracker"><p class="wrap">트래커: ${link("EEVEE-2", "https://jira.example.com/browse/EEVEE-2")}</p>`), "a Task");
  assert.ok(text.includes(`<p class="wrap">트래커: ${link("EV&#34;&#60;1&#62;/?#&#38;", "https://jira.example.com/browse/EV%22%3C1%3E%2F%3F%23%26")}</p>`), "encoded and escaped");
  assert.ok(!text.includes('target="_blank"'), "opens as any link does");
  // Every member reads the same links.
  assert.ok((await w.page(id, w.b)).includes(link("EEVEE-1", "https://jira.example.com/browse/EEVEE-1")));

  // The address emptied: the keys are bold text again (D12).
  settings("");
  text = await w.page(id);
  assert.ok(text.includes('<p class="wrap">트래커: <b>EEVEE-1</b></p>'));
  assert.ok(text.includes('<div class="kittracker"><p class="wrap">트래커: <b>EEVEE-2</b></p>'));
  assert.ok(!text.includes("jira.example.com/browse"));
});
