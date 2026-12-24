import test from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { HubStore, MAC_CODE_TTL, MAC_OFFLINE_MS, MAC_STARTING_MS } from "../src/hub/store.ts";
import { StoryBoard } from "../src/hub/story-store.ts";
import { startHubServer } from "../src/hub/server.ts";
import { linkApi } from "../src/hub/link-api.ts";
import { installPrompt } from "../src/hub/install-prompt.ts";
import { createRateLimit } from "../src/hub/rate-limit.ts";
import { FIXTURE_PASSWORD, linkForm, startTestHub } from "./hub-fixture.mjs";

const PUBLIC = "https://pazmo-hub.apps.example.com";
const HOST = "pazmo-hub.apps.example.com";
const FORM = { "content-type": "application/x-www-form-urlencoded" };
const EVIL = "https://evil.example.com";
const INSTALLER = { officeCommit: "0123456789abcdef0123456789abcdef01234567" };
// U40: the header's Mac chip carries a dot (its color class is checked in hub-board-page) before the same words.
const PILL = (label) => `href="/mac"><span class="dot" aria-hidden="true"></span><span class="long">내 Mac: ${label}</span></a>`;

/** Browser-side helpers over one hub: `enter` joins through a real invite, `get`/`post` act as that browser. */
function harness({ store, board, origin, call, api }) {
  async function enter(raw) {
    const res = await call("POST", `/invite/${raw}`, { body: linkForm("t"), headers: { origin } });
    assert.equal(res.status, 303);
    const cookie = res.headers["set-cookie"][0].split(";")[0];
    // /account answers every signed-in member, one the setup check holds at /mac included (hub-setup-first).
    const csrf = /name="csrf" value="([^"]+)"/.exec((await call("GET", "/account", { cookie })).text)[1];
    return { cookie, csrf, member: store.session(cookie.split("=")[1]).member };
  }
  const get = (path, who) => call("GET", path, { cookie: who?.cookie });
  /** `csrf: null` sends no token; `origin` overrides the Origin header. */
  const post = (path, who, fields = {}, { origin: from = origin, csrf = who.csrf } = {}) =>
    call("POST", path, {
      cookie: who.cookie,
      body: new URLSearchParams(csrf === null ? fields : { csrf, ...fields }).toString(),
      headers: { origin: from },
    });
  /** Starts a Mac, lets `by` allow it in the store, and takes its token: the Mac is then live for `by`. */
  function pair(by, name = "내 Mac") {
    const started = store.startMac(name);
    store.approveMac(by, started.userCode);
    const polled = store.pollMac(started.deviceCode);
    assert.equal(polled.state, "approved");
    return polled;
  }
  return { store, board, origin, call, api, enter, get, post, pair };
}

/** A hub on its own certificate (LAN mode): no installer. */
async function lan(t, options) {
  const h = await startTestHub(t, options);
  return harness({ store: h.store, board: h.board, origin: h.hub.url, call: h.call, api: h.api });
}
/** A hub behind the OpenShift router: plain HTTP on the public host, with the installer when given. */
async function openshift(t, installer, now) {
  const db = new DatabaseSync(":memory:");
  const store = now ? new HubStore(db, now) : new HubStore(db);
  const hub = await startHubServer(
    { store, listen: { kind: "proxy", publicUrl: PUBLIC, host: "127.0.0.1", port: 0 }, ...(installer ? { installer } : {}) },
    linkApi(store, new StoryBoard(db)),
  );
  t.after(() => hub.close());
  const call = (method, path, { cookie, body, headers = {} } = {}) =>
    new Promise((resolve, reject) => {
      const req = request(
        { host: "127.0.0.1", port: hub.port, method, path, headers: { host: HOST, ...(cookie ? { cookie } : {}), ...(body !== undefined ? FORM : {}), ...headers } },
        (res) => {
          let text = "";
          res.setEncoding("utf8");
          res.on("data", (c) => (text += c));
          res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, text }));
        },
      );
      req.on("error", reject);
      req.end(body);
    });
  return harness({ store, origin: PUBLIC, call });
}
/** The admin and a plain member B, both signed in. */
async function twoMembers(h) {
  const admin = await h.enter(h.store.bootstrapAdmin());
  const b = await h.enter(h.store.createInvite(admin.member, "B"));
  return { admin, b };
}

test("an approve link opened without signing in is 401, says to open the invite or device link first and to refresh, and leaves the code pending; after entering, the same URL approves it", async (t) => {
  const h = await lan(t);
  const started = (await h.api("POST", "/api/mac/start", { body: { name: "내 Mac" }, protocol: "4" })).json;
  const link = new URL(started.approveUrl);
  const path = link.pathname + link.search;
  assert.equal(path, `/mac/approve?code=${started.userCode}`, "the URL carries only the user code");

  const signedOut = await h.get(path);
  assert.equal(signedOut.status, 401);
  assert.match(signedOut.text, /초대 링크/);
  assert.match(signedOut.text, /name="email"/);
  assert.match(signedOut.text, /name="password"/);
  assert.match(signedOut.text, /<form method="post"><label>/, "the sign-in form posts to the page's own address");
  assert.match(signedOut.text, /이 주소를 다시/);
  assert.match(signedOut.text, /새로 고/);
  assert.ok(!signedOut.text.includes(started.userCode), "the page does not echo the code to a stranger");
  assert.doesNotMatch(signedOut.text, /<script/i);
  assert.equal(h.store.macCode(started.userCode).state, "pending", "looking at the link decided nothing");
  assert.match((await h.get("/mac")).text, /허브에 로그인/, "every other page keeps the general signed-out page");
  assert.equal((await h.get("/mac", { cookie: "pazmo_hub=forged" })).status, 401);

  const admin = await h.enter(h.store.bootstrapAdmin());
  // A second browser signs in on the approve page's own form and lands back on the same address (M3, D3).
  const email = h.store.account(admin.member.id).email;
  const wrong = await h.call("POST", path, { body: new URLSearchParams({ email, password: "not-the-password" }).toString(), headers: { origin: h.origin } });
  assert.equal(wrong.status, 401);
  assert.match(wrong.text, /메일 또는 비밀번호가 맞지 않습니다/);
  assert.ok(!wrong.text.includes(started.userCode), "the refused form does not echo the code either");
  const back = await h.call("POST", path, { body: new URLSearchParams({ email, password: FIXTURE_PASSWORD }).toString(), headers: { origin: h.origin } });
  assert.deepEqual([back.status, back.headers.location], [303, path]);
  assert.equal(h.store.macCode(started.userCode).state, "pending", "signing in decided nothing");
  const page = await h.get(path, admin);
  assert.equal(page.status, 200);
  assert.ok(page.text.includes(started.userCode));
  const done = await h.post("/mac/approve", admin, { code: started.userCode });
  assert.deepEqual([done.status, done.headers.location], [303, "/mac?approved=1"]);
  const poll = (await h.api("POST", "/api/mac/token", { body: { deviceCode: started.deviceCode }, protocol: "4" })).json;
  assert.equal(poll.state, "approved");
  assert.equal(poll.member.id, admin.member.id);
});

test("the approve page shows the Mac, its code and when it asked, with the warning and an allow and a deny form", async (t) => {
  const h = await lan(t);
  const { admin } = await twoMembers(h);
  const started = h.store.startMac("회사 맥북");
  const lower = started.userCode.toLowerCase().replace("-", " ");
  const res = await h.get(`/mac/approve?code=${encodeURIComponent(lower)}`, admin);
  assert.equal(res.status, 200, "a code is read the way it is typed");
  assert.match(res.text, /회사 맥북/);
  assert.ok(res.text.includes(started.userCode), "the code is shown in its canonical form");
  assert.match(res.text, /터미널의 코드와 같고 지금 내 앞의 Mac일 때만 허용/);
  assert.match(res.text, new RegExp(`<form class="inline" method="post" action="/mac/approve"><input type="hidden" name="csrf" value="${admin.csrf}"><input type="hidden" name="code" value="${started.userCode}"><button>이 Mac 허용</button></form>`));
  assert.match(res.text, new RegExp(`action="/mac/deny"><input type="hidden" name="csrf" value="${admin.csrf}"><input type="hidden" name="code" value="${started.userCode}"><button class="danger">거절</button>`));
  assert.doesNotMatch(res.text, /<script/i);
  assert.ok(res.text.includes(PILL("연결된 Mac 없음")), "the header is there on a signed-in page");

  // A code nobody can answer: unknown, malformed, missing and run out are all the same 410 page.
  for (const bad of ["BCDF-0000", "nope", ""]) {
    const gone = await h.get(`/mac/approve?code=${encodeURIComponent(bad)}`, admin);
    assert.equal(gone.status, 410, JSON.stringify(bad));
    assert.match(gone.text, /설치 명령을 다시 실행/);
    assert.doesNotMatch(gone.text, /<script/i);
  }
  assert.equal((await h.get("/mac/approve", admin)).status, 410, "no code at all");
});

test("the approve page says an earlier Mac holds an open Task, and only when the member has an earlier live Mac and an open Task", async (t) => {
  const h = await lan(t);
  const { admin, b } = await twoMembers(h);
  const remote = "https://github.example.com/team/app-be";
  const be = h.store.addRepo(admin.member, "app-be", remote);
  h.store.addOwner(admin.member, be, b.member.id);
  const plLink = h.store.link(h.store.connect(h.store.createConnectCode(admin.member), remote).token);
  const { projectId } = h.board.createProject(plLink, "쿠폰 개편", [{ repoId: be, baseBranch: "main" }]);
  const check = { id: "V1", argv: ["npm", "test"], timeoutMs: 60000 };
  const node = (id) => ({ id, repoId: be, title: id, spec: `${id} 설명`, files: [`src/${id}.ts`], verify: [check] });
  const { storyId } = h.board.publishStory(plLink, {
    projectId, title: "쿠폰 발급", body: "# Story", risk: "normal", key: "k1",
    graph: { nodes: [node("api"), node("copy")], edges: [] }, storyVerify: [{ repoId: be, checks: [check] }],
  });
  h.board.openStory(plLink, storyId);
  const page = async (who) => (await h.get(`/mac/approve?code=${h.store.startMac("새 Mac").userCode}`, who)).text;

  const first = h.pair(b.member, "첫 Mac");
  const bLink = h.store.link(h.store.macLink(h.store.mac(first.macToken), be).token);
  assert.ok(!(await page(b)).includes("이전 Mac이 맡은 Task"), "an earlier Mac with no open Task: nothing to say");
  const held = h.board.claimNext(bLink);
  assert.ok((await page(b)).includes(
    `이전 Mac이 맡은 Task가 있습니다: Story #${held.story.number} Task #${held.number} (app-be). 이 Mac을 허용하면 그 Task는 PL이 풀어 줘야 합니다.`,
  ));

  // The PL holds the other Task through a connection string and has no Mac: pairing one strands nothing.
  assert.ok(h.board.claimNext(plLink));
  assert.ok(!(await page(admin)).includes("이전 Mac이 맡은 Task"));
});

test("approving binds the Mac to the signed-in member; a second approve is 409 and the token still names the first member; an approve after 600000 ms is 410", async (t) => {
  let at = Date.now();
  const h = await lan(t, { storeNow: () => at });
  const { admin, b } = await twoMembers(h);
  const first = h.store.startMac("첫 Mac");

  const approved = await h.post("/mac/approve", b, { code: first.userCode });
  assert.deepEqual([approved.status, approved.headers.location], [303, "/mac?approved=1"]);
  assert.equal((await h.get(`/mac/approve?code=${first.userCode}`, admin)).status, 409, "the page of a decided code is an error");
  const second = await h.post("/mac/approve", admin, { code: first.userCode });
  assert.equal(second.status, 409);
  assert.match(second.text, /이미 허용하거나 거절한 코드/);
  assert.equal((await h.post("/mac/deny", admin, { code: first.userCode })).status, 409, "a deny cannot undo an allow");
  assert.equal((await h.post("/mac/approve", b, { code: first.userCode })).status, 409, "nor can the same member allow twice");

  const poll = await h.api("POST", "/api/mac/token", { body: { deviceCode: first.deviceCode }, protocol: "4" });
  assert.equal(poll.json.state, "approved");
  assert.equal(poll.json.member.id, b.member.id, "the first member to decide owns the Mac");
  assert.equal(h.store.mac(poll.json.macToken).member.id, b.member.id);
  assert.deepEqual(h.store.macs(admin.member.id), []);
  assert.equal(h.store.macs(b.member.id).length, 1);

  const late = h.store.startMac("늦은 Mac");
  at += MAC_CODE_TTL;
  const expired = await h.post("/mac/approve", b, { code: late.userCode });
  assert.equal(expired.status, 410);
  assert.match(expired.text, /설치 명령을 다시 실행/);
  assert.equal((await h.get(`/mac/approve?code=${late.userCode}`, b)).status, 410);
  assert.equal((await h.api("POST", "/api/mac/token", { body: { deviceCode: late.deviceCode }, protocol: "4" })).json.state, "expired");

  const edge = h.store.startMac("막판 Mac");
  at += MAC_CODE_TTL - 1;
  assert.equal((await h.post("/mac/approve", b, { code: edge.userCode })).status, 303, "one millisecond before it runs out still works");
});

test("deny makes the Office's poll answer denied", async (t) => {
  const h = await lan(t);
  const { b } = await twoMembers(h);
  const started = (await h.api("POST", "/api/mac/start", { body: { name: "내 Mac" }, protocol: "4" })).json;
  const res = await h.post("/mac/deny", b, { code: started.userCode });
  assert.deepEqual([res.status, res.headers.location], [303, "/mac"]);
  const poll = await h.api("POST", "/api/mac/token", { body: { deviceCode: started.deviceCode }, protocol: "4" });
  assert.deepEqual(poll.json, { state: "denied" });
  assert.deepEqual(h.store.macs(b.member.id), [], "no Mac was made");
  assert.equal((await h.post("/mac/approve", b, { code: started.userCode })).status, 409, "a denied code cannot be allowed afterwards");
});

test("approve and deny need this hub's Origin and the CSRF token", async (t) => {
  const h = await lan(t);
  const { admin, b } = await twoMembers(h);
  const started = h.store.startMac("내 Mac");
  const fields = { code: started.userCode };
  for (const path of ["/mac/approve", "/mac/deny"]) {
    assert.equal((await h.post(path, b, fields, { origin: EVIL })).status, 403, `${path} from another site`);
    assert.equal((await h.post(path, b, fields, { origin: "null" })).status, 403, `${path} from an opaque origin`);
    assert.equal((await h.post(path, b, fields, { origin: "" })).status, 403, `${path} without an Origin`);
    assert.equal((await h.post(path, b, fields, { csrf: null })).status, 403, `${path} without a token`);
    assert.equal((await h.post(path, b, fields, { csrf: "wrong" })).status, 403, `${path} with another token`);
    assert.equal((await h.post(path, b, fields, { csrf: admin.csrf })).status, 403, `${path} with another member's token`);
    assert.equal((await h.call("POST", path, { body: `csrf=${b.csrf}&code=${started.userCode}`, headers: { origin: h.origin } })).status, 401, `${path} without a session`);
  }
  assert.equal(h.store.macCode(started.userCode).state, "pending", "none of them decided anything");
  assert.equal((await h.post("/mac/approve", b, fields)).status, 303);
});

test("the 11th approve attempt by one member in 600000 ms is 429", async (t) => {
  const h = await lan(t);
  const { admin, b } = await twoMembers(h);
  const real = h.store.startMac("진짜 Mac");
  // Approve and deny draw on the same allowance, and a wrong code counts like any other.
  for (let i = 0; i < 10; i++) {
    const res = await h.post(i % 2 ? "/mac/deny" : "/mac/approve", b, { code: "BCDF-0000" });
    assert.equal(res.status, 410, `attempt ${i + 1} reaches the store`);
  }
  const eleventh = await h.post("/mac/approve", b, { code: real.userCode });
  assert.equal(eleventh.status, 429);
  assert.match(eleventh.text, /너무 많/);
  assert.equal(h.store.macCode(real.userCode).state, "pending", "a refused attempt decided nothing");
  assert.equal((await h.post("/mac/deny", b, { code: real.userCode })).status, 429, "still refused inside the window");
  assert.equal((await h.post("/mac/approve", b, { code: real.userCode }, { csrf: "wrong" })).status, 403, "a bad token is refused before it is counted");
  assert.equal((await h.post("/mac/approve", admin, { code: real.userCode })).status, 303, "another member has an allowance of their own");
});

/** Two members besides the admin, for tests that spend one member's allowance and need another's untouched. */
async function threeMembers(h) {
  const { admin, b } = await twoMembers(h);
  const c = await h.enter(h.store.createInvite(admin.member, "C"));
  return { admin, b, c };
}
const DEAD = "BCDF-0000"; // reads as a code, but no hub has started it

test("10 missed approve-page lookups by one member in 600000 ms make the 11th GET 429 even for a live code, and it shows nothing", async (t) => {
  const h = await lan(t);
  const { admin, b } = await twoMembers(h);
  const live = h.store.startMac("비밀 이름 Mac");
  const misses = [DEAD, "nope", "", "bcdf 0001", "BCDF-0002", "ZZZZ-9999", "x".repeat(40), "BCDF-0003", "BCDF-0004", "BCDF-0005"];
  for (const [i, typed] of misses.entries()) {
    const gone = await h.get(`/mac/approve?code=${encodeURIComponent(typed)}`, b);
    assert.equal(gone.status, 410, `miss ${i + 1} still answers 410`);
  }
  const probe = await h.get(`/mac/approve?code=${live.userCode}`, b);
  assert.equal(probe.status, 429, "the 11th lookup is refused whatever it names");
  assert.match(probe.text, /너무 많/);
  assert.ok(!probe.text.includes("비밀 이름 Mac") && !probe.text.includes(live.userCode), "an over-limit member learns nothing");
  assert.equal((await h.get(`/mac/approve?code=${DEAD}`, b)).status, 429, "a dead code is refused too, not answered 410");
  assert.equal((await h.get(`/mac/approve`, b)).status, 429, "so is a request with no code");
  assert.equal(h.store.macCode(live.userCode).state, "pending", "nothing was decided");
  const other = await h.get(`/mac/approve?code=${live.userCode}`, admin);
  assert.equal(other.status, 200, "another member has an allowance of their own");
  assert.ok(other.text.includes("비밀 이름 Mac"));
});

test("missed approve-page lookups and approve/deny POSTs spend the one allowance", async (t) => {
  const h = await lan(t);
  const { b, c } = await threeMembers(h);
  const live = h.store.startMac("진짜 Mac");
  // 6 misses by GET and 4 by POST: the 10 are used up, whichever way they came.
  for (let i = 0; i < 6; i++) assert.equal((await h.get(`/mac/approve?code=${DEAD}`, b)).status, 410);
  for (let i = 0; i < 4; i++) assert.equal((await h.post(i % 2 ? "/mac/deny" : "/mac/approve", b, { code: DEAD })).status, 410);
  assert.equal((await h.post("/mac/approve", b, { code: live.userCode })).status, 429, "the POST is refused after GET misses");
  assert.equal((await h.get(`/mac/approve?code=${live.userCode}`, b)).status, 429, "and so is the page");
  // The other way round: 9 POSTs, then one missed GET takes the tenth.
  for (let i = 0; i < 9; i++) assert.equal((await h.post("/mac/approve", c, { code: DEAD })).status, 410);
  assert.equal((await h.get(`/mac/approve?code=${DEAD}`, c)).status, 410, "the tenth is still answered");
  assert.equal((await h.get(`/mac/approve?code=${live.userCode}`, c)).status, 429, "POSTs and a miss add up to the same limit");
  assert.equal(h.store.macCode(live.userCode).state, "pending");
});

test("opening a live or a decided code's approve page again and again does not spend the allowance", async (t) => {
  const h = await lan(t);
  const { admin, b, c } = await threeMembers(h);
  const live = h.store.startMac("살아 있는 Mac");
  const decided = h.store.startMac("이미 정한 Mac");
  h.store.approveMac(admin.member, decided.userCode);
  for (let i = 0; i < 15; i++) {
    assert.equal((await h.get(`/mac/approve?code=${live.userCode}`, c)).status, 200, `open ${i + 1}`);
    assert.equal((await h.get(`/mac/approve?code=${decided.userCode}`, c)).status, 409, `decided ${i + 1}`);
  }
  // All ten attempts are still there: had the 30 opens counted, some of these would already be 429.
  for (let i = 0; i < 10; i++) assert.equal((await h.post("/mac/approve", c, { code: DEAD })).status, 410, `attempt ${i + 1}`);
  assert.equal((await h.post("/mac/approve", c, { code: live.userCode })).status, 429, "the 11th attempt is the one that is refused");
  assert.equal((await h.post("/mac/approve", b, { code: live.userCode })).status, 303, "the normal open-then-allow flow was never in the way");
});

test("createRateLimit.full tells whether a key is used up and takes nothing", () => {
  let now = 1_000;
  const limit = createRateLimit(2, 600_000, () => now);
  assert.equal(limit.full("a"), false, "a key never seen is not full");
  assert.deepEqual([limit.full("a"), limit.full("a")], [false, false], "asking does not spend");
  limit.take("a");
  assert.equal(limit.full("a"), false);
  limit.take("a");
  assert.equal(limit.full("a"), true);
  assert.equal(limit.full("b"), false, "another key has its own window");
  now += 599_999;
  assert.equal(limit.full("a"), true, "still inside the window");
  now += 1;
  assert.equal(limit.full("a"), false, "the window ended");
  assert.equal(limit.take("a"), true, "and asking did not stop a new window from opening");
  assert.equal(createRateLimit(0, 600_000, () => now).full("a"), true, "a limit of 0 is always full");
});

test("the header names my newest Mac's state: 일하는 중, 대기 중, 쉬는 중(한도), 잠김, 꺼짐(, and 연결된 Mac 없음 with a link to /mac", async (t) => {
  let skew = 0;
  const h = await lan(t, { storeNow: () => Date.now() + skew });
  const { admin, b } = await twoMembers(h);
  const header = async (path = "/", who = admin) => /<header>.*<\/header>/.exec((await h.get(path, who)).text)[0];

  assert.ok((await header()).endsWith(`${PILL("연결된 Mac 없음")}</div></header>`), "the pill closes the header; no Mac yet");
  const mac = h.pair(admin.member, "내 Mac");
  assert.ok((await header()).includes(PILL("꺼짐(아직 연락 없음)")), "a Mac that has not reported is not shown as running");
  for (const [state, label] of [["working", "일하는 중"], ["idle", "대기 중"], ["limited", "쉬는 중(한도)"], ["locked", "잠김"]]) {
    h.store.macHeartbeat(h.store.mac(mac.macToken), state, null);
    assert.ok((await header()).includes(PILL(label)), state);
  }
  for (const path of ["/start", "/repos", "/members", "/mac"]) assert.ok((await header(path)).includes(PILL("잠김")), `${path} carries the header`);
  assert.ok(!(await header("/", b)).includes("잠김"), "another member's Mac is not mine");
  assert.ok((await header("/", b)).includes(PILL("연결된 Mac 없음")));

  skew = -200_000; // this beat is 200 s old by the time the clock is back
  h.store.macHeartbeat(h.store.mac(mac.macToken), "working", null);
  skew = 0;
  assert.ok((await header()).includes(PILL("꺼짐(3분 전)")), "older than 180000 ms is off, however it last reported");

  assert.doesNotMatch((await h.get("/")).text, /내 Mac:/, "a signed-out page has no menu");
});

test("/mac in OpenShift mode shows curl -fsSL <origin>/install.sh | sh with a copy button and loads copy.js; in self-CA mode it shows the /start note and no command", async (t) => {
  const os = await openshift(t, INSTALLER);
  const admin = await os.enter(os.store.bootstrapAdmin());
  const res = await os.get("/mac", admin);
  assert.equal(res.status, 200);
  const pre = /<pre id="copy-value">([^<]*)<\/pre>/.exec(res.text);
  assert.ok(pre, "the command is inside <pre id=copy-value>");
  assert.equal(pre[1], `curl -fsSL ${PUBLIC}/install.sh | sh`);
  assert.match(res.text, /<button type="button" data-copy-target="copy-value">복사<\/button>/);
  assert.ok(res.text.includes('<script src="/copy.js" defer></script>'));
  assert.equal((res.text.match(/<script/g) ?? []).length, 2, "/live.js and /copy.js");
  assert.ok(res.text.includes('<script src="/live.js" defer></script>'));
  for (const part of [/Homebrew/, /브라우저/, /코드/, /clone/, /로그인할 때마다/, /이전.*해제/])
    assert.match(res.text, part, String(part));
  // What the command does, in the order of its steps (office-in-container E1, E6): the Mac gets Colima and Docker only.
  const does = /<details><summary>이 명령이 하는 일<\/summary><ol>(.*?)<\/ol><\/details>/.exec(res.text)?.[1] ?? "";
  const items = [...does.matchAll(/<li>(.*?)<\/li>/g)].map((m) => m[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());
  assert.equal(items.length, 7, does);
  for (const [i, part] of [/필요한 프로그램\(Colima, Docker\)/, /Office 전용 가상 머신.*같은 버전의 Office/, /Claude에 로그인/, /GitHub\(회사 GitHub 포함\)에 로그인/, /허용 주소/, /레포를 Office에 clone/, /로그인할 때마다 Office가 자동으로 켜집니다/].entries())
    assert.match(items[i], part, `item ${i + 1}`);
  assert.doesNotMatch(does, /Node|Claude Code|GitHub CLI|이 Mac에 clone/, "nothing the Mac no longer gets");
  assert.doesNotMatch(res.text, /이 허브는 사내 인증서/);
  assert.equal((await os.get("/mac")).status, 401, "needs a session");
  assert.equal((await os.get("/copy.js")).status, 200, "the page's script is served");

  for (const [label, h] of [["self-CA", await lan(t)], ["router without an installer", await openshift(t)]]) {
    const who = await h.enter(h.store.bootstrapAdmin());
    const page = await h.get("/mac", who);
    assert.equal(page.status, 200, label);
    assert.match(page.text, /이 허브는 사내 인증서를 써서 설치 한 줄을 쓸 수 없습니다/, label);
    assert.match(page.text, /<a href="\/start">내 Office 연결<\/a>/, label);
    assert.doesNotMatch(page.text, /curl|install\.sh|copy-value|copy\.js/i, `${label}: no command and no copy script`);
    assert.doesNotMatch(page.text, /<script(?! src="\/live\.js" defer><\/script>)/i, `${label}: no script but /live.js`);
  }
});

/** The <summary> of each fold on the page with whether it is open, in order. */
const folds = (page) => [...page.matchAll(/<details( open)?><summary>([^<]*)<\/summary>/g)].map((m) => `${m[2]}${m[1] ?? ""}`);
const INSTALL_FOLDS = ["이 명령이 하는 일", "Claude Code로 설치하기"];
const AGAIN = "다시 설치하거나 Mac 바꾸기";
const CONNECTING = /확인 중: 허용했습니다\. Mac 터미널이 이어서 연결하는 중입니다\./;
/** The words that send a person to the install line: the setup rows' and the Mac table's. */
const RUN_AGAIN = /위의 한 줄을 Mac 터미널에서 실행|설치 명령을 다시 실행/;
const ALLOWED = /허용했습니다\. 터미널로 돌아가세요/;
const unescape = (s) => s.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n));

test("mac-page-one-way E1, E8: without a Mac /mac shows the install line on top with 이 명령이 하는 일 and Claude Code로 설치하기 folded, and the second gives one prompt with this hub's address and one 복사; a hub without the install line shows none of it", async (t) => {
  const os = await openshift(t, INSTALLER);
  const admin = await os.enter(os.store.bootstrapAdmin());
  const page = (await os.get("/mac", admin)).text;
  assert.match(page, /<h1>이 Mac 연결<\/h1><p><b>설치가 확인되면 허브를 쓸 수 있습니다\.<\/b><\/p>/);
  assert.ok(page.includes(`<pre id="copy-value">curl -fsSL ${PUBLIC}/install.sh | sh</pre><p><span aria-live="polite"><button type="button" data-copy-target="copy-value">복사</button></span></p>`));
  assert.deepEqual(folds(page), INSTALL_FOLDS, "both folded, nothing under 다시 설치하거나 Mac 바꾸기");
  assert.ok(page.indexOf('id="copy-value"') < page.indexOf('<h2 id="setup-title">설치 확인</h2>'));

  const section = /<summary>Claude Code로 설치하기<\/summary>([\s\S]*?)<\/details>/.exec(page)?.[1] ?? "";
  const pres = [...section.matchAll(/<pre id="([^"]+)"[^>]*>([^<]*)<\/pre>/g)];
  assert.deepEqual(pres.map((m) => m[1]), ["copy-prompt"], "one thing to copy");
  assert.equal(unescape(pres[0][2]), installPrompt(PUBLIC));
  assert.match(section, /<pre id="copy-prompt" tabindex="0" role="region" aria-label="[^"]+">/, "the box scrolls, so a keyboard must reach it");
  assert.deepEqual([...section.matchAll(/<button[^>]*data-copy-target="([^"]+)"[^>]*>복사</g)].map((m) => m[1]), ["copy-prompt"]);
  // The plugin's own words send a person to this sentence on /mac.
  assert.ok(section.includes(`<code>${PUBLIC} 허브에 Office 설치해줘</code>`));
  const ids = [...page.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(ids).size, ids.length, `ids are unique on the page: ${ids}`);
  assert.equal((page.match(/<h1>/g) ?? []).length, 1);
  assert.equal((page.match(/<script/g) ?? []).length, 2, "still /live.js and /copy.js only");

  for (const [label, h] of [["self-CA", await lan(t)], ["router without an installer", await openshift(t)]]) {
    const who = await h.enter(h.store.bootstrapAdmin());
    const other = (await h.get("/mac", who)).text;
    assert.doesNotMatch(other, /Claude Code로 설치하기|claude plugin|허브에 Office 설치해줘|다시 설치하거나/, `${label}: the plugin needs the hub's install line`);
    assert.match(other, /<h1>이 Mac 연결<\/h1>/, label);
  }
});

test("mac-page-one-way E2, E3: from the allow until the setup check passes /mac says to go back to the terminal and folds the install line at the bottom; after that the words are gone though the address keeps approved=1; an allow no Mac took leaves the install line on top", async (t) => {
  let skew = 0;
  const h = await openshift(t, INSTALLER, () => Date.now() + skew);
  const b = await h.enter(h.store.bootstrapAdmin());
  const order = (page) => ["허용했습니다", 'id="setup-title"', "<h1>내 Mac</h1>", AGAIN].map((x) => page.indexOf(x));
  const { deviceCode, userCode } = h.store.startMac("새 Mac");
  const res = await h.post("/mac/approve", b, { code: userCode });
  assert.equal(res.headers.location, "/mac?approved=1");

  // The Mac has not asked for its answer yet: nothing in the table, and still not "install".
  for (const [label, step] of [["before the Mac asks", () => {}], ["paired, its Office starting", () => assert.equal(h.store.pollMac(deviceCode).state, "approved")]]) {
    step();
    const page = (await h.get("/mac?approved=1", b)).text;
    assert.match(page, ALLOWED, label);
    assert.deepEqual(folds(page), [AGAIN, ...INSTALL_FOLDS], `${label}: folded`);
    const at = order(page);
    assert.ok(at.every((x) => x >= 0) && at.join() === [...at].sort((x, y) => x - y).join(), `${label}: ${at}`);
    assert.equal((page.match(/<h1>/g) ?? []).length, 1, label);
  }

  // Another allow nobody takes, once the code is over: the person needs the line again.
  const lost = await openshift(t, INSTALLER, () => Date.now() + skew);
  const c = await lost.enter(lost.store.bootstrapAdmin());
  lost.store.approveMac(c.member, lost.store.startMac("닫힌 터미널").userCode);
  assert.match((await lost.get("/mac?approved=1", c)).text, ALLOWED);
  skew = 600_001;
  const over = (await lost.get("/mac?approved=1", c)).text;
  assert.doesNotMatch(over, ALLOWED);
  assert.deepEqual(folds(over), INSTALL_FOLDS);
  assert.match(over, /<h1>이 Mac 연결<\/h1>/);
  skew = 0;

  const macToken = h.pair(b.member, "내 맥").macToken;
  h.store.macHeartbeat(h.store.mac(macToken), "idle", null);
  const done = (await h.get("/mac?approved=1", b)).text;
  assert.match(done, /설치 확인 완료/);
  assert.doesNotMatch(done, ALLOWED);
  assert.deepEqual(folds(done), [AGAIN, ...INSTALL_FOLDS]);
  assert.ok(done.includes(`<pre id="copy-value">curl -fsSL ${PUBLIC}/install.sh | sh</pre>`), "still there, folded");
});

test("mac-page-one-way E4: the install line is open at the bottom while the Mac's Office is off or locked, folded while it starts, works or waits", async (t) => {
  let skew = 0;
  const h = await openshift(t, INSTALLER, () => Date.now() + skew);
  const b = await h.enter(h.store.bootstrapAdmin());
  const macToken = h.pair(b.member, "내 맥").macToken;
  const again = async () => folds((await h.get("/mac", b)).text)[0];
  assert.equal(await again(), AGAIN, "starting");
  for (const [state, open] of [["idle", ""], ["working", ""], ["limited", ""], ["locked", " open"]]) {
    h.store.macHeartbeat(h.store.mac(macToken), state, null);
    assert.equal(await again(), `${AGAIN}${open}`, state);
  }
  h.store.macHeartbeat(h.store.mac(macToken), "idle", null);
  skew = 180_001;
  assert.equal(await again(), `${AGAIN} open`, "off");
  // E2: a new Mac allowed while the old one is off. Until it takes its answer the old one is still the member's Mac.
  h.store.approveMac(b.member, h.store.startMac("새 맥").userCode);
  const allowed = (await h.get("/mac?approved=1", b)).text;
  assert.match(allowed, ALLOWED);
  assert.equal(folds(allowed)[0], AGAIN, "the terminal of the new Mac goes on: nothing to run again");
  assert.match(allowed, CONNECTING);
  assert.doesNotMatch(allowed, RUN_AGAIN);
  skew += MAC_CODE_TTL + 1;
  assert.equal(await again(), `${AGAIN} open`, "nobody took the allow: the old Mac is off");
});

test("mac-page-one-way E2, E4, H2: while the install goes on /mac never says to run the line again: the allow until the terminal takes it, then 15 minutes to the Office's first word; after that it says the Office is off, without 허용했습니다", async (t) => {
  let skew = 0;
  const h = await openshift(t, INSTALLER, () => Date.now() + skew);
  const b = await h.enter(h.store.bootstrapAdmin());
  const { deviceCode, userCode } = h.store.startMac("새 Mac");
  h.store.approveMac(b.member, userCode);
  for (const path of ["/mac?approved=1", "/mac"]) {
    const page = (await h.get(path, b)).text;
    assert.match(page, ALLOWED, path);
    assert.match(page, CONNECTING, path);
    assert.doesNotMatch(page, RUN_AGAIN, path);
    assert.equal(folds(page)[0], AGAIN, path);
  }
  h.store.pollMac(deviceCode);
  for (const ms of [0, MAC_OFFLINE_MS + 1, MAC_STARTING_MS - 1000]) {
    skew = ms;
    const page = (await h.get("/mac?approved=1", b)).text;
    assert.match(page, ALLOWED, `${ms}`);
    assert.match(page, /확인 중: Office가 켜지기를 기다리는 중입니다\./, `${ms}`);
    assert.doesNotMatch(page, RUN_AGAIN, `${ms}`);
    assert.equal(folds(page)[0], AGAIN, `${ms}`);
  }
  skew = MAC_STARTING_MS + 1000;
  const over = (await h.get("/mac?approved=1", b)).text;
  assert.match(over, /아직: Office가 꺼져 있습니다\. Mac 터미널에서 설치 명령을 다시 실행하세요\./);
  assert.match(over, /Mac에서 설치 명령을 다시 실행하면 켜집니다\./);
  assert.doesNotMatch(over, ALLOWED);
  assert.equal(folds(over)[0], `${AGAIN} open`);
});

test("mac-page-one-way E2, E3: an allow whose terminal was closed is not waited for once the line run again connected a Mac", async (t) => {
  let skew = 0;
  const h = await openshift(t, INSTALLER, () => Date.now() + skew);
  const b = await h.enter(h.store.bootstrapAdmin());
  h.store.approveMac(b.member, h.store.startMac("닫힌 터미널").userCode);
  assert.match((await h.get("/mac", b)).text, CONNECTING);
  skew = 60_000;
  const { macToken, macId } = h.pair(b.member, "내 맥");
  h.store.macHeartbeat(h.store.mac(macToken), "limited", "claude: login");
  const held = (await h.get("/mac", b)).text;
  assert.doesNotMatch(held, CONNECTING);
  assert.match(held, /claude 토큰이 없거나 만료됐습니다/, "what is wrong is said");
  h.store.macHeartbeat(h.store.mac(macToken), "idle", null);
  const done = (await h.get("/mac?approved=1", b)).text;
  assert.match(done, /설치 확인 완료/);
  assert.doesNotMatch(done, ALLOWED);
  // Disconnected, the old allow does not come back.
  assert.equal((await h.post(`/macs/${macId}/revoke`, b)).status, 303);
  assert.doesNotMatch((await h.get("/mac", b)).text, ALLOWED);
});

test("mac-page-one-way E5, E7: the prompt names the plugin as this repository publishes it, runs its launcher, and leaves logins, tokens and approvals to the person; docs/INSTALL-WITH-CLAUDE.md holds the same words", async () => {
  const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  const market = JSON.parse(read(".claude-plugin/marketplace.json"));
  const plugin = JSON.parse(read("plugins/pazmo-office/.claude-plugin/plugin.json"));
  const repo = new URL(plugin.repository).pathname.slice(1);
  const prompt = installPrompt(PUBLIC);
  for (const line of [`claude plugin marketplace add ${repo}`, `claude plugin install ${plugin.name}@${market.name}`, `scripts/office-install.sh" launch '${PUBLIC}'`, "scripts/office-install.sh\" status --since"])
    assert.ok(prompt.includes(line), line);
  assert.ok(read("plugins/pazmo-office/scripts/office-install.sh").includes("office-install.sh status [--since <UTC time>]"));
  assert.match(prompt, /비밀번호, 로그인 코드, 토큰, 초대 링크는 채팅으로 묻거나 받지 마세요/);
  assert.match(prompt, /tracker on, tracker login은 직접 실행하지 마세요/);
  assert.match(prompt, /기획 승인이나 수락은 대신 하지 마세요/);
  // The words it looks for are the ones the commands print.
  const { trackerSwitch } = await import("../src/team/tracker-switch.ts");
  for (const [emptyAddress, words] of [["Jira", "Jira 주소가 비어 있어"], [null, "트래커 MCP 서버가 비어 있어"]]) {
    const view = { recordsOn: false, server: false, tracker: null, connection: null, emptyAddress, projects: [] };
    const [, said] = await trackerSwitch("status", {}, { link: () => ({ hub: PUBLIC }), client: () => ({ trackerRecords: async () => view }) });
    assert.ok(said.startsWith(words), said);
    assert.ok(prompt.includes(`"${words}"`), words);
  }
  assert.ok(read("docs/INSTALL-WITH-CLAUDE.md").includes(`\`\`\`text\n${installPrompt("<허브 주소>")}\n\`\`\``));
});

test("claude-plugin-installs-office T5, E7, D11: under the invite link the page shows 함께 보낼 말, which sends the invitee to /mac's prompt (mac-page-one-way E9), and its own 복사; the reset link and a hub without the install line show none", async (t) => {
  const os = await openshift(t, INSTALLER);
  const admin = await os.enter(os.store.bootstrapAdmin());
  os.store.setSetupExempt(admin.member, admin.member.id, true);
  const made = await os.post("/invites", admin, { name: "새 사람", email: "new@example.com" });
  assert.equal(made.status, 200);
  const page = made.text;
  // Unchanged: the first line with 72시간 behind its ⓘ, the link with its 복사, and that it is not shown again.
  assert.ok(page.includes('<p><span class="ln">받는 사람에게만 전달하세요.<button type="button" class="info" popovertarget="info-created" aria-label="초대 링크 설명">i</button><span id="info-created" popover class="infobox">72시간 동안 한 번만 쓸 수 있습니다.</span></span></p>'));
  const link = /<pre id="copy-value">([^<]*)<\/pre><p><span aria-live="polite"><button type="button" data-copy-target="copy-value">복사<\/button><\/span><\/p><p class="muted">이 값은 다시 보여 주지 않습니다\.<\/p>/.exec(page);
  assert.ok(link, "the link and its 복사 as before");
  assert.match(link[1], /^https:\/\/pazmo-hub\.apps\.example\.com\/invite\/[A-Za-z0-9_-]{43}$/);

  const sentence = "초대 링크로 들어온 뒤 내 Mac 화면의 &#39;Claude Code로 설치하기&#39;에서 프롬프트를 복사해 Claude Code에 붙여 넣으세요.";
  const withLink = `<p>함께 보낼 말:</p><pre id="copy-with">${sentence}</pre><p><span aria-live="polite"><button type="button" class="secondary" data-copy-target="copy-with" aria-describedby="copy-with">복사</button></span></p>`;
  assert.ok(page.includes(`${link[0]}${withLink}<p><a href="/">돌아가기</a></p>`), "under the link, a neutral 복사 a screen reader hears with what it copies");
  assert.match((await os.get("/mac", admin)).text, /<title>내 Mac[^<]*<\/title>[\s\S]*<summary>Claude Code로 설치하기<\/summary>/, "the place the words name");
  assert.ok(!sentence.includes(link[1].split("/invite/")[1]), "the words to send hold no invite code");
  const ids = [...page.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(ids).size, ids.length, `ids are unique on the page: ${ids}`);
  assert.equal((page.match(/<script/g) ?? []).length, 1, "still /copy.js only");

  const reset = await os.post(`/members/${admin.member.id}/password-reset`, admin);
  assert.equal(reset.status, 200);
  assert.doesNotMatch(reset.text, /함께 보낼 말|허브에 Office 설치해줘/, "a password reset is not an invite");

  for (const [label, h] of [["self-CA", await lan(t)], ["router without an installer", await openshift(t)]]) {
    const who = await h.enter(h.store.bootstrapAdmin());
    const other = await h.post("/invites", who, { name: "C", email: "c@example.com" });
    assert.equal(other.status, 200, label);
    assert.ok(other.text.includes("받는 사람에게만 전달하세요."), label);
    assert.doesNotMatch(other.text, /함께 보낼 말|Claude Code|허브에 Office 설치해줘/, `${label}: the plugin needs the hub's install line (E4)`);
  }
});

test("/mac lists my Macs with name, state, last check and a revoke button, and says how to turn an off Mac on; ?approved=1 says to go back to the terminal", async (t) => {
  let skew = 0;
  const h = await lan(t, { storeNow: () => Date.now() + skew });
  const { b } = await twoMembers(h);
  assert.match((await h.get("/mac", b)).text, /연결된 Mac이 없습니다/);
  assert.doesNotMatch((await h.get("/mac", b)).text, /허용했습니다/);

  const mac = h.pair(b.member, "회사 맥북");
  const waiting = (await h.get("/mac", b)).text;
  assert.match(waiting, /<td data-label="이름">회사 맥북<\/td>/);
  assert.match(waiting, /<table class="stack"><thead><tr><th>이름<\/th><th>상태<\/th><th>마지막 확인<\/th><th><\/th><\/tr><\/thead>/, "H7: on a phone each row stacks like /team's");
  assert.match(waiting, /<td data-label="상태"><span class="pill">꺼짐<\/span>/);
  assert.match(waiting, /<td data-label="마지막 확인">아직 없음<\/td><td><form class="inline"/, "the revoke cell has no label, its button says what it does");
  assert.match(waiting, /꺼짐/);
  assert.match(waiting, /아직 없음/, "no heartbeat yet");
  assert.match(waiting, /Mac에서 설치 명령을 다시 실행하면 켜집니다/);

  h.store.macHeartbeat(h.store.mac(mac.macToken), "limited", "claude 로그인이 필요합니다");
  const running = (await h.get("/mac?approved=1", b)).text;
  assert.match(running, /쉬는 중\(한도\)/);
  assert.match(running, /claude 로그인이 필요합니다/);
  assert.match(running, /방금/);
  assert.doesNotMatch(running, /Mac에서 설치 명령을 다시 실행하면 켜집니다/, "only an off Mac needs it");
  assert.match(running, /허용했습니다\. 터미널로 돌아가세요/);
  assert.match(running, new RegExp(`action="/macs/${mac.macId}/revoke"><input type="hidden" name="csrf" value="${b.csrf}"><button class="secondary">해제</button>`));
  assert.doesNotMatch((await h.get("/mac?approved=2", b)).text, /허용했습니다/, "only approved=1 says it");
});

test("D27: a Mac resting because its runners are not ready (claude: login, not_ready, image, ca, network) says so, not 한도; a usage limit or billing still says 한도", async (t) => {
  const h = await lan(t);
  const { admin } = await twoMembers(h);
  const mac = h.pair(admin.member, "회사 맥북");
  const header = async () => /<header>.*<\/header>/.exec((await h.get("/", admin)).text)[0];
  for (const kind of ["login", "not_ready", "image", "ca", "network"]) {
    h.store.macHeartbeat(h.store.mac(mac.macToken), "limited", `claude: ${kind}`);
    const page = (await h.get("/mac", admin)).text;
    assert.ok(page.includes(`<span class="pill">쉬는 중(실행기 준비 안 됨) — claude: ${kind}</span>`), kind);
    assert.ok((await header()).includes(PILL("쉬는 중(실행기 준비 안 됨)")), `${kind}: the header too`);
    assert.ok((await h.get("/team", admin)).text.includes("쉬는 중(실행기 준비 안 됨)"), `${kind}: /team too`);
  }
  for (const detail of ["claude: limit", "codex, claude: billing", "claude 로그인이 필요합니다"]) {
    h.store.macHeartbeat(h.store.mac(mac.macToken), "limited", detail);
    assert.ok((await h.get("/mac", admin)).text.includes(`쉬는 중(한도) — ${detail}`), detail);
    assert.ok((await header()).includes(PILL("쉬는 중(한도)")), detail);
  }
});

test("/start nudges a member without a Mac to /mac in OpenShift mode only", async (t) => {
  const NUDGE = /이 Mac 연결 — 처음 한 번, 명령 한 줄/;
  const os = await openshift(t, INSTALLER);
  const admin = await os.enter(os.store.bootstrapAdmin());
  // The setup check would hold a member without a Mac at /mac; an exempt one still opens /start (hub-setup-first S2).
  os.store.setSetupExempt(admin.member, admin.member.id, true);
  const nudged = (await os.get("/start", admin)).text;
  assert.match(nudged, NUDGE);
  assert.match(nudged, /<a href="\/mac">/);
  assert.ok(nudged.indexOf("이 Mac 연결 — 처음 한 번") < nudged.indexOf("<h1>내 Office 연결"), "it comes first");
  assert.match(nudged, /<h2>1\. Office 켜기/, "the existing steps are still there");
  os.pair(admin.member);
  assert.doesNotMatch((await os.get("/start", admin)).text, NUDGE, "a member with a Mac is not nudged");

  for (const [label, h] of [["self-CA", await lan(t)], ["router without an installer", await openshift(t)]]) {
    const who = await h.enter(h.store.bootstrapAdmin());
    assert.doesNotMatch((await h.get("/start", who)).text, NUDGE, label);
  }
});

test("a member revokes their own Mac; another member's revoke is 403; an admin revokes from /members", async (t) => {
  const h = await lan(t);
  const { admin, b } = await twoMembers(h);
  const c = await h.enter(h.store.createInvite(admin.member, "C"));
  const bMac = h.pair(b.member, "B의 Mac");
  const cMac = h.pair(c.member, "C의 Mac");

  const own = await h.post(`/macs/${bMac.macId}/revoke`, b);
  assert.deepEqual([own.status, own.headers.location], [303, "/mac"]);
  assert.equal(h.store.mac(bMac.macToken), null, "the token stopped");
  assert.deepEqual(h.store.macs(b.member.id), []);
  assert.match((await h.get("/mac", b)).text, /연결된 Mac이 없습니다/);

  const other = await h.post(`/macs/${cMac.macId}/revoke`, b);
  assert.equal(other.status, 403);
  assert.ok(h.store.mac(cMac.macToken), "C's Mac still runs");
  assert.equal((await h.post(`/macs/${cMac.macId}/revoke`, c, {}, { csrf: "wrong" })).status, 403, "a revoke needs the token");
  assert.equal((await h.post(`/macs/${cMac.macId}/revoke`, c, {}, { origin: EVIL })).status, 403, "and this hub's Origin");
  assert.equal((await h.post(`/macs/${"0".repeat(8)}-0000-0000-0000-${"0".repeat(12)}/revoke`, admin)).status, 404, "a Mac that does not exist");
  assert.ok(h.store.mac(cMac.macToken), "nothing of that revoked it");

  const members = (await h.get("/members", admin)).text;
  assert.match(members, /Mac: C의 Mac/);
  assert.match(members, new RegExp(`action="/macs/${cMac.macId}/revoke"><input type="hidden" name="csrf" value="${admin.csrf}"><button class="secondary">Mac 해제: C의 Mac</button>`));
  assert.doesNotMatch(members, /B의 Mac/, "a revoked Mac is not listed");
  const byAdmin = await h.post(`/macs/${cMac.macId}/revoke`, admin);
  assert.deepEqual([byAdmin.status, byAdmin.headers.location], [303, "/members"], "back to the list the admin came from");
  assert.equal(h.store.mac(cMac.macToken), null);

  const mine = h.pair(admin.member, "관리자 Mac");
  const adminOwn = await h.post(`/macs/${mine.macId}/revoke`, admin);
  assert.deepEqual([adminOwn.status, adminOwn.headers.location], [303, "/mac"], "an admin's own Mac goes back to /mac");
  assert.equal((await h.get("/members", c)).status, 404, "a plain member has no /members");
});

test("/repos shows a Mac's link as that Mac's with no 연결 해제, pointing to /mac (an admin to /members); a POST revoke of it is 409 and the link stays live; a connection-string link keeps its button", async (t) => {
  const h = await lan(t);
  const { admin, b } = await twoMembers(h);
  const be = h.store.addRepo(admin.member, "app-be", "https://github.example.com/team/app-be");
  const fe = h.store.addRepo(admin.member, "app-fe", "https://github.example.com/team/app-fe");
  for (const id of [be, fe]) h.store.addOwner(admin.member, id, b.member.id);
  const paired = h.pair(b.member, "B의 <맥북>");
  const minted = h.store.macLink(h.store.mac(paired.macToken), be);
  const byString = h.store.connect(h.store.createConnectCode(b.member), "https://github.example.com/team/app-fe");
  const linkOf = (repo) => h.store.repos(b.member.id).find((r) => r.id === repo).links[0];
  const macLink = linkOf(be),
    stringLink = linkOf(fe);
  const revokeForm = (id) => `action="/links/${id}/revoke"`;

  const mine = (await h.get("/repos", b)).text;
  assert.ok(mine.includes("B (Mac: B의 &#60;맥북&#62;, 확인 아직 없음)"), "the Mac's name, escaped");
  assert.ok(!mine.includes(revokeForm(macLink.id)), "no per-link revoke for the Mac's link");
  assert.ok(mine.includes('<a href="/mac">내 Mac에서 해제</a>'));
  assert.ok(mine.includes(revokeForm(stringLink.id)), "a connection-string link keeps its button");

  const asAdmin = (await h.get("/repos", admin)).text;
  assert.ok(!asAdmin.includes(revokeForm(macLink.id)));
  assert.ok(asAdmin.includes('<a href="/members">팀원·초대에서 Mac 해제</a>'), "an admin ends another member's Mac on /members");
  assert.ok(!asAdmin.includes('<a href="/mac">내 Mac에서 해제</a>'));
  assert.ok(asAdmin.includes(revokeForm(stringLink.id)));

  for (const who of [b, admin]) {
    const res = await h.post(`/links/${macLink.id}/revoke`, who);
    assert.equal(res.status, 409);
    assert.match(res.text, /Mac이 만든 연결은 여기서 해제할 수 없습니다/);
  }
  assert.equal(h.store.link(minted.token)?.repoId, be, "the Mac's link is still live");
  const res = await h.post(`/links/${stringLink.id}/revoke`, b);
  assert.deepEqual([res.status, res.headers.location], [303, "/repos"]);
  assert.equal(h.store.link(byString.token), null);
});

test("a Mac name with <script> is escaped on the approve page, /mac and /members", async (t) => {
  const h = await lan(t);
  const { admin, b } = await twoMembers(h);
  const evil = `<script>alert("x")</script>`;
  const started = h.store.startMac(evil);
  const approve = (await h.get(`/mac/approve?code=${started.userCode}`, b)).text;
  assert.doesNotMatch(approve, /<script/i);
  assert.ok(approve.includes("&#60;script&#62;"), "the approve page shows the escaped name");
  h.store.approveMac(b.member, started.userCode);
  const mac = h.store.pollMac(started.deviceCode);
  h.store.macHeartbeat(h.store.mac(mac.macToken), "limited", `<script>detail</script>`);
  for (const [path, who] of [["/mac", b], ["/members", admin]]) {
    const text = (await h.get(path, who)).text;
    assert.doesNotMatch(text, /<script(?! src="\/live\.js" defer><\/script>)/i, path);
    assert.ok(text.includes("&#60;script&#62;alert(&#34;x&#34;)&#60;/script&#62;"), `${path} shows the escaped name`);
    assert.ok(text.includes("&#60;script&#62;detail"), `${path} shows the escaped detail`);
  }
});

test("pages other than /mac still load no script, with or without a Mac", async (t) => {
  const os = await openshift(t, INSTALLER);
  const admin = await os.enter(os.store.bootstrapAdmin());
  // Exempt from the setup check, so each page is drawn rather than sent to /mac (hub-setup-first S2).
  os.store.setSetupExempt(admin.member, admin.member.id, true);
  const check = async () => {
    for (const path of ["/", "/repos", "/start", "/members", "/mac/approve?code=BCDF-0000", `/mac/approve?code=${os.store.startMac("x").userCode}`])
      assert.doesNotMatch((await os.get(path, admin)).text, /<script/i, path);
  };
  await check();
  os.pair(admin.member);
  await check();
});

test("office-in-container E3: a Mac row on /mac and /team says its Office version against the Hub's: the same, changing once its work ends, or a change that did not take", async () => {
  const { mac: macPage, officeVersionText, teamPage } = await import("../src/hub/pages.ts");
  const hub = "c".repeat(40);
  const own = "a".repeat(40);
  const same = { commit: hub, update: null };
  const waiting = { commit: own, update: { state: "waiting", target: hub, reason: null } };
  const failed = { commit: own, update: { state: "failed", target: hub, reason: "Office 이미지 ccccccc를 받지 못했습니다" } };
  assert.equal(officeVersionText(same, hub), "Office ccccccc · 허브와 같음");
  assert.equal(officeVersionText(waiting, hub), "Office aaaaaaa · 일이 끝나면 새 버전으로 바뀜");
  assert.equal(officeVersionText(failed, hub), "Office aaaaaaa · 새 버전으로 바꾸지 못해 다시 시도함");
  assert.equal(officeVersionText(failed, hub, { reason: true }), "Office aaaaaaa · 새 버전으로 바꾸지 못해 다시 시도함(Office 이미지 ccccccc를 받지 못했습니다)");
  assert.equal(officeVersionText({ commit: own, update: null }, hub), "Office aaaaaaa · 허브와 다름");
  assert.equal(officeVersionText({ commit: own, update: null }, null), "Office aaaaaaa", "a Hub that names no commit compares nothing");
  assert.equal(officeVersionText(null, hub), null, "an off Mac, or an Office that names no commit, shows no version");

  const me = { id: "m1", name: "비", admin: false };
  const view = (office) => ({ id: "k1", name: "내 Mac", state: "working", detail: null, lastSeen: Date.now(), createdAt: Date.now(), office });
  const mine = macPage(me, "csrf", { macs: [view(failed)], install: null, approved: false, officeCommit: hub });
  assert.ok(mine.includes('<span class="ver">Office aaaaaaa · 새 버전으로 바꾸지 못해 다시 시도함(Office 이미지 ccccccc를 받지 못했습니다)</span>'), mine);
  const row = (office) => ({ id: "m1", name: "비", admin: false, mac: { state: "working", lastSeen: Date.now(), office }, autoWork: true, task: null });
  const team = teamPage(me, [row(same), { ...row(waiting), id: "m2", name: "씨" }, { ...row(null), id: "m3", name: "디" }], { trust: false, officeCommit: hub });
  assert.ok(team.includes('일하는 중</span><span class="ver">Office ccccccc · 허브와 같음</span></td>'), team);
  assert.ok(team.includes('<span class="ver">Office aaaaaaa · 일이 끝나면 새 버전으로 바뀜</span>'), team);
  assert.equal((team.match(/class="ver"/g) ?? []).length, 2);
});
