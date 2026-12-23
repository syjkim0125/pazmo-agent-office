import test from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { request as secureRequest } from "node:https";
import { checkServerIdentity } from "node:tls";
import { DatabaseSync } from "node:sqlite";
import { HubStore, MAC_CODE_TTL, MAC_OFFLINE_MS } from "../src/hub/store.ts";
import { StoryBoard } from "../src/hub/story-store.ts";
import { startHubServer } from "../src/hub/server.ts";
import { linkApi } from "../src/hub/link-api.ts";
import { createRateLimit } from "../src/hub/rate-limit.ts";
import { macClient } from "../src/team/mac.ts";
import { trackerKeys } from "../src/team/tracker-switch.ts";
import { startTestHub } from "./hub-fixture.mjs";

const SECRET = /^[A-Za-z0-9_-]{43}$/;
const USER_CODE = /^[BCDFGHJKLMNPQRSTVWXZ]{4}-\d{4}$/;
const PUBLIC = "https://pazmo-hub.apps.example.com";
const UNAUTHORIZED = {
  error: "UNAUTHORIZED",
  message: "이 Mac 연결이 해제됐습니다. 허브의 /mac에서 설치 명령을 다시 실행하세요.",
};
const JSON_TYPE = "application/json; charset=utf-8";

/** admin and b; b owns app-be and app-ops, and app-fe belongs to the admin alone. */
async function seeded(t, options) {
  const ctx = await startTestHub(t, options);
  const { store } = ctx;
  const admin = store.acceptInvite(store.bootstrapAdmin(), "mac").member;
  const b = store.acceptInvite(store.createInvite(admin, "B"), "b").member;
  const be = store.addRepo(admin, "app-be", "https://github.example.com/team/app-be.git");
  const fe = store.addRepo(admin, "app-fe", "https://github.example.com/team/app-fe.git");
  const ops = store.addRepo(admin, "app-ops", "https://github.example.com/team/app-ops.git");
  store.addOwner(admin, be, b.id);
  store.addOwner(admin, ops, b.id);
  /** The Mac API speaks protocol 4 unless a test says otherwise. */
  const mac = (method, path, o = {}) => ctx.api(method, path, { protocol: "4", ...o });
  /** Starts a Mac, lets `by` allow it in the store (the web comes later), and takes its token over HTTP. */
  async function pair(by = b, name = "내 Mac") {
    const started = (await mac("POST", "/api/mac/start", { body: { name } })).json;
    store.approveMac(by, started.userCode);
    const poll = (await mac("POST", "/api/mac/token", { body: { deviceCode: started.deviceCode } })).json;
    assert.equal(poll.state, "approved");
    return poll;
  }
  return { ...ctx, admin, b, be, fe, ops, mac, pair };
}

/** A hub behind the OpenShift router: plain HTTP on the public host, with an injectable X-Forwarded-For. `installer`
 * makes it serve the install line, as a hub run with an Office commit does. */
async function proxyHub(t, installer) {
  const db = new DatabaseSync(":memory:");
  const store = new HubStore(db);
  const hub = await startHubServer(
    { store, listen: { kind: "proxy", publicUrl: PUBLIC, host: "127.0.0.1", port: 0 }, ...(installer ? { installer } : {}) },
    linkApi(store, new StoryBoard(db)),
  );
  t.after(() => hub.close());
  const call = (method, path, { headers = {}, body } = {}) =>
    new Promise((resolve, reject) => {
      const req = request({ host: "127.0.0.1", port: hub.port, method, path, headers: { host: "pazmo-hub.apps.example.com", ...headers } }, (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (c) => (text += c));
        res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, text, json: text ? JSON.parse(text) : null }));
      });
      req.on("error", reject);
      req.end(body);
    });
  /** POST /api/mac/start as a client whose X-Forwarded-For is `forwarded` (a string, an array of header lines, or absent). */
  const start = (forwarded, body = { name: "내 Mac" }) =>
    call("POST", "/api/mac/start", {
      headers: { "x-pazmo-hub-protocol": "4", "content-type": "application/json", ...(forwarded === undefined ? {} : { "x-forwarded-for": forwarded }) },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
  let seen = 0;
  /** A start from a client the hub has not seen, so the start limit never gets in the way of what the test checks. */
  const fresh = (body) => start(`10.2.${seen >> 8}.${seen++ & 255}`, body);
  return { store, hub, call, start, fresh };
}

test("createRateLimit is a fixed window per key that a refused take does not extend", () => {
  let now = 1_000;
  const limit = createRateLimit(3, 600_000, () => now);
  assert.deepEqual([1, 2, 3, 4, 5].map(() => limit.take("a")), [true, true, true, false, false]);
  assert.equal(limit.take("b"), true, "another key has its own window");
  now += 599_999;
  assert.equal(limit.take("a"), false, "still inside the window opened at 1000");
  now += 1;
  assert.deepEqual([1, 2, 3, 4].map(() => limit.take("a")), [true, true, true, false], "the window ended; a new one starts with this take");
  now += 300_000;
  assert.equal(limit.take("a"), false, "the new window is counted from its first take, not from the refusals");
  now += 300_000;
  assert.equal(limit.take("a"), true);
});

test("createRateLimit does not stay shut when the clock steps back, and never allows with a limit of 0", () => {
  let now = 5_000_000;
  const limit = createRateLimit(1, 600_000, () => now);
  assert.equal(limit.take("a"), true);
  assert.equal(limit.take("a"), false);
  now -= 3_600_000;
  assert.equal(limit.take("a"), true, "a window that starts in the future is over");
  assert.equal(createRateLimit(0, 600_000, () => now).take("a"), false);
});

test("createRateLimit holds at most 10000 keys: windows that ended go first, then the oldest one", () => {
  let now = 0;
  const limit = createRateLimit(1, 1_000, () => now);
  for (let i = 0; i < 10_000; i++) assert.equal(limit.take(`k${i}`), true);
  assert.equal(limit.take("extra"), true);
  assert.equal(limit.take("k9999"), false, "the newest keys are still counted");
  assert.equal(limit.take("k5000"), false);
  assert.equal(limit.take("k0"), true, "the oldest live key was dropped to make room, so it starts over");

  now = 10_000;
  const ended = createRateLimit(1, 1_000, () => now);
  now = 10_000;
  for (let i = 0; i < 5; i++) ended.take(`old${i}`);
  now = 10_500;
  for (let i = 0; i < 9_995; i++) ended.take(`live${i}`);
  now = 11_000; // old0..old4 have ended; live0.. have 500 ms left
  for (let i = 0; i < 5; i++) assert.equal(ended.take(`new${i}`), true);
  assert.equal(ended.take("live0"), false, "keys inside their window kept their count while ended ones made the room");
  assert.equal(ended.take("live9994"), false);
});

test("Mac routes need protocol 4: none, 1, 2, 3 or 5 is 426 PROTOCOL_MISMATCH with expected 4", async (t) => {
  const { api } = await seeded(t);
  for (const protocol of ["", "1", "2", "3", "5", "04"])
    for (const [method, path] of [["POST", "/api/mac/start"], ["POST", "/api/mac/token"], ["GET", "/api/mac/repos"], ["GET", "/api/mac/setup"], ["POST", "/api/mac/nope"]]) {
      const res = await api(method, path, { protocol, body: method === "POST" ? { name: "x" } : undefined });
      assert.equal(res.status, 426, `${method} ${path} with protocol "${protocol}"`);
      assert.equal(res.json.error, "PROTOCOL_MISMATCH");
      assert.equal(res.json.expected, "4");
      assert.match(res.json.message, /프로토콜 4/);
      assert.equal(res.headers["content-type"], JSON_TYPE);
    }
});

test("an unknown Mac route is 404 and a wrong method 405, as JSON", async (t) => {
  const { mac } = await seeded(t);
  for (const path of ["/api/mac/nope", "/api/mac/", "/api/mac/constructor", "/api/mac/start/x", "/api/mac/repos/"]) {
    const res = await mac("GET", path);
    assert.equal(res.status, 404, path);
    assert.equal(res.json.error, "NOT_FOUND");
    assert.equal(res.headers["content-type"], JSON_TYPE);
  }
  for (const [method, path] of [["GET", "/api/mac/start"], ["GET", "/api/mac/token"], ["POST", "/api/mac/repos"], ["POST", "/api/mac/setup"], ["GET", "/api/mac/link"], ["GET", "/api/mac/heartbeat"], ["GET", "/api/mac/revoke"], ["PUT", "/api/mac/start"], ["DELETE", "/api/mac/revoke"]]) {
    const res = await mac(method, path);
    assert.equal(res.status, 405, `${method} ${path}`);
    assert.equal(res.json.error, "METHOD", "the method is refused before any token is looked at");
    assert.equal(res.headers["content-type"], JSON_TYPE);
  }
});

test("start returns the codes, an approve URL on this hub without the device code, and expiresIn 600", async (t) => {
  const { mac, store, hub } = await seeded(t);
  const res = await mac("POST", "/api/mac/start", { body: { name: "내 Mac" } });
  assert.equal(res.status, 200);
  assert.deepEqual(Object.keys(res.json), ["deviceCode", "userCode", "approveUrl", "expiresIn"]);
  assert.match(res.json.deviceCode, SECRET);
  assert.match(res.json.userCode, USER_CODE);
  assert.equal(res.json.expiresIn, 600);
  assert.equal(res.json.expiresIn * 1000, MAC_CODE_TTL);
  assert.equal(res.json.approveUrl, `${hub.url}/mac/approve?code=${res.json.userCode}`);
  assert.equal(res.json.approveUrl.includes(res.json.deviceCode), false, "the secret half never goes into a URL");
  assert.equal(store.macCode(res.json.userCode).name, "내 Mac");
  assert.equal(res.headers["cache-control"], "no-store");
});

test("start refuses a bad name with 400 INVALID and a non-string body with 400", async (t) => {
  const { fresh, store } = await proxyHub(t);
  for (const name of ["", "   ", "a".repeat(61), "a\nb", "a\u0000b", "\u007f"]) {
    const res = await fresh({ name });
    assert.equal(res.status, 400, JSON.stringify(name));
    assert.equal(res.json.error, "INVALID");
    assert.match(res.json.message, /Mac 이름/);
  }
  assert.equal((await fresh({ name: "가".repeat(60) })).status, 200, "60 characters is fine");
  for (const body of [{}, { name: 5 }, { name: null }, { name: ["x"] }, { name: { a: 1 } }, { name: true }, { nam: "x" }]) {
    const res = await fresh(body);
    assert.deepEqual([res.status, res.json.error], [400, "INVALID"], JSON.stringify(body));
  }
  for (const text of ["", "not json", "[]", "null", '"내 Mac"', "5", '["x"]']) {
    const res = await fresh(text);
    assert.deepEqual([res.status, res.json.error, res.headers["content-type"]], [400, "INVALID", JSON_TYPE], JSON.stringify(text));
  }
  // Over the 64 KiB form cap: refused as JSON before anything is read into a name.
  const big = await fresh({ name: "a".repeat(66_000) });
  assert.deepEqual([big.status, big.json.error, big.headers["content-type"]], [413, "TOO_LARGE", JSON_TYPE]);
  // A refused start made no code: the 60-character one is the only one this hub has.
  const live = (await fresh({ name: "ok" })).json;
  assert.equal(store.macCode(live.userCode).name, "ok");
});

test("the 11th start from one client in 600000 ms is 429 RATE_LIMITED, a spoofed first X-Forwarded-For entry does not escape it, and another client is not limited", async (t) => {
  const { store, start } = await proxyHub(t);
  const spy = t.mock.method(store, "startMac");
  for (let i = 1; i <= 10; i++) assert.equal((await start(`9.9.9.${i}, 10.0.0.1`)).status, 200, `start ${i}`);
  const limited = await start("9.9.9.9, 10.0.0.1");
  assert.equal(limited.status, 429);
  assert.equal(limited.json.error, "RATE_LIMITED");
  assert.match(limited.json.message, /설치 명령을 다시 실행하세요/);
  assert.equal(limited.headers["content-type"], JSON_TYPE);
  for (const forwarded of ["1.1.1.1, 10.0.0.1", "5.5.5.5,10.0.0.1", "10.0.0.1", ["7.7.7.7", "10.0.0.1"]])
    assert.equal((await start(forwarded)).status, 429, JSON.stringify(forwarded));
  assert.equal((await start("9.9.9.9, 10.0.0.2")).status, 200, "another router-seen client has its own count");
  assert.equal((await start()).status, 200, "no header: the socket address is the key, and it has not been used");
  assert.equal(spy.mock.callCount(), 10 + 1 + 1, "a refused start never reaches the store");
});

test("on the LAN hub the client is its socket address: X-Forwarded-For is ignored, and each hub has its own count", async (t) => {
  const { mac, call } = await seeded(t);
  // `api` takes no extra headers, so this goes through `call` to put a header the client chose on the request.
  const start = (forwarded) =>
    call("POST", "/api/mac/start", {
      body: JSON.stringify({ name: "x" }),
      headers: { "content-type": "application/json", "x-pazmo-hub-protocol": "4", "x-forwarded-for": forwarded },
    }).then((r) => ({ ...r, json: JSON.parse(r.text) }));
  for (let i = 1; i <= 10; i++) assert.equal((await start(`8.8.8.${i}`)).status, 200);
  const limited = await start("8.8.8.200");
  assert.deepEqual([limited.status, limited.json.error], [429, "RATE_LIMITED"], "a header the client can write buys no new count");
  assert.equal((await mac("POST", "/api/mac/token", { body: { deviceCode: "x".repeat(43) } })).status, 200, "only start is limited");
  const other = await seeded(t);
  assert.equal((await other.mac("POST", "/api/mac/start", { body: { name: "x" } })).status, 200, "the limiter belongs to the hub that made it");
});

test("the device flow over HTTP: pending, approved with the token once, then expired", async (t) => {
  let now = Date.now();
  const { mac, store, b } = await seeded(t, { storeNow: () => now });
  const started = (await mac("POST", "/api/mac/start", { body: { name: "내 Mac" } })).json;
  const poll = () => mac("POST", "/api/mac/token", { body: { deviceCode: started.deviceCode } });
  assert.deepEqual((await poll()).json, { state: "pending" });
  assert.deepEqual((await poll()).json, { state: "pending" });
  store.approveMac(b, started.userCode);
  const approved = await poll();
  assert.equal(approved.status, 200);
  assert.deepEqual(Object.keys(approved.json).sort(), ["macId", "macToken", "member", "state"]);
  assert.equal(approved.json.state, "approved");
  assert.match(approved.json.macToken, SECRET);
  assert.deepEqual(approved.json.member, { id: b.id, name: "B" });
  assert.equal(store.mac(approved.json.macToken).id, approved.json.macId);
  assert.deepEqual((await poll()).json, { state: "expired" }, "the token goes out once");
  assert.equal(approved.headers["cache-control"], "no-store");

  const denied = (await mac("POST", "/api/mac/start", { body: { name: "다른 Mac" } })).json;
  store.denyMac(b, denied.userCode);
  assert.deepEqual((await mac("POST", "/api/mac/token", { body: { deviceCode: denied.deviceCode } })).json, { state: "denied" });

  const late = (await mac("POST", "/api/mac/start", { body: { name: "늦은 Mac" } })).json;
  now += MAC_CODE_TTL;
  assert.deepEqual((await mac("POST", "/api/mac/token", { body: { deviceCode: late.deviceCode } })).json, { state: "expired" });
  assert.deepEqual((await mac("POST", "/api/mac/token", { body: { deviceCode: "x".repeat(43) } })).json, { state: "expired" }, "a guess looks like a spent code");
  assert.deepEqual((await mac("POST", "/api/mac/token", { body: { deviceCode: started.userCode } })).json, { state: "expired" }, "the short code is not the device code");
  assert.equal(store.macs(b.id).length, 1, "only the allowed code ever made a Mac");
});

test("token takes only a string deviceCode and needs no Authorization", async (t) => {
  const { mac } = await seeded(t);
  for (const body of [{}, { deviceCode: 5 }, { deviceCode: null }, { deviceCode: ["x"] }, { deviceCode: { a: 1 } }]) {
    const res = await mac("POST", "/api/mac/token", { body });
    assert.deepEqual([res.status, res.json.error], [400, "INVALID"], JSON.stringify(body));
  }
  const withBadToken = await mac("POST", "/api/mac/token", { body: { deviceCode: "x".repeat(43) }, token: "y".repeat(43) });
  assert.equal(withBadToken.status, 200, "a stale Mac token in the header does not matter before pairing");
});

test("a Mac token lists owned repos with linked flags and mints a link the Story claim accepts", async (t) => {
  const { mac, api, pair, be, ops, b } = await seeded(t);
  const { macToken } = await pair();
  const repos = await mac("GET", "/api/mac/repos", { token: macToken });
  assert.equal(repos.status, 200);
  assert.deepEqual(repos.json, {
    repos: [
      { repoId: be, name: "app-be", remote: "github.example.com/team/app-be", linked: false },
      { repoId: ops, name: "app-ops", remote: "github.example.com/team/app-ops", linked: false },
    ],
  }, "only b's repos, in name order, none linked yet");

  const link = await mac("POST", "/api/mac/link", { token: macToken, body: { repoId: be } });
  assert.equal(link.status, 200);
  assert.deepEqual(Object.keys(link.json).sort(), ["member", "repoId", "repoName", "token"]);
  assert.match(link.json.token, SECRET);
  assert.deepEqual([link.json.member, link.json.repoId, link.json.repoName], [{ id: b.id, name: "B" }, be, "app-be"]);

  const after = await mac("GET", "/api/mac/repos", { token: macToken });
  assert.deepEqual(after.json.repos.map((r) => [r.name, r.linked]), [["app-be", true], ["app-ops", false]]);

  const claim = await api("POST", "/api/link/story/claim", { token: link.json.token, protocol: "3", body: {} });
  assert.equal(claim.status, 200, "the Mac's repo link is a real Office link");
  assert.equal(claim.json.task, null);
  assert.equal((await api("GET", "/api/link/work", { token: link.json.token })).status, 200);

  // The two token kinds are not interchangeable.
  assert.equal((await api("GET", "/api/link/work", { token: macToken })).status, 401);
  assert.deepEqual((await mac("GET", "/api/mac/repos", { token: link.json.token })).json, UNAUTHORIZED);
});

test("office-in-container E3: the heartbeat answer names the Hub's Office commit; the beat's version report is kept for the Mac rows; a wrong report is 400; a Hub that knows none answers as before", async (t) => {
  const hub = "c".repeat(40);
  const own = "a".repeat(40);
  const told = await seeded(t, { officeCommit: hub });
  const { macToken } = await told.pair();
  const beat = (body) => told.mac("POST", "/api/mac/heartbeat", { token: macToken, body });
  const waiting = { office: { commit: own, auto: true }, update: { state: "waiting", target: hub, reason: null } };
  const r = await beat({ state: "working", detail: null, until: null, ...waiting });
  assert.deepEqual([r.status, r.json], [200, { ok: true, office: hub }]);
  assert.deepEqual(told.store.macs(told.b.id)[0].office, { commit: own, update: { state: "waiting", target: hub, reason: null } });
  assert.deepEqual(told.store.macBadges().get(told.b.id).office, { commit: own, update: { state: "waiting", target: hub, reason: null } });
  await beat({ state: "idle", office: { commit: hub, auto: true }, update: null });
  assert.deepEqual(told.store.macs(told.b.id)[0].office, { commit: hub, update: null });
  // An Office that says no version (an earlier one, a local image) leaves the row without one.
  await beat({ state: "idle" });
  assert.equal(told.store.macs(told.b.id)[0].office, null);
  await beat({ state: "idle", office: { commit: null, auto: false }, update: null });
  assert.equal(told.store.macs(told.b.id)[0].office, null);
  for (const bad of [
    { office: { commit: "abc" } },
    { office: "a" },
    { office: { commit: own }, update: { state: "done", target: hub } },
    { office: { commit: own }, update: { state: "failed", target: hub, reason: "줄\n바꿈" } },
    { office: { commit: own }, update: { state: "failed", target: hub, reason: "x".repeat(201) } },
  ]) {
    const refused = await beat({ state: "idle", ...bad });
    assert.deepEqual([refused.status, refused.json.error], [400, "INVALID"], JSON.stringify(bad));
  }

  const plain = await seeded(t);
  const other = await plain.pair();
  assert.deepEqual((await plain.mac("POST", "/api/mac/heartbeat", { token: other.macToken, body: { state: "idle", ...waiting } })).json, { ok: true });
});

test("claude-plugin-installs-office D1: /api/mac/setup gives the Mac's member the four setup rows in /mac's words and the Office version line, and records nothing", async (t) => {
  const hubCommit = "c".repeat(40);
  const own = "a".repeat(40);
  const clock = { now: 1_000_000_000_000 };
  const { mac, pair, store, b, be, ops } = await seeded(t, { officeCommit: hubCommit, storeNow: () => clock.now });
  const { macToken } = await pair();
  const setup = async () => {
    const res = await mac("GET", "/api/mac/setup", { token: macToken });
    assert.equal(res.status, 200, res.text);
    assert.equal(res.headers["content-type"], JSON_TYPE);
    return res.json;
  };
  const beat = (body) => mac("POST", "/api/mac/heartbeat", { token: macToken, body });

  // Allowed, its Office not heard from yet: starting, as /mac says it.
  assert.deepEqual(await setup(), {
    rows: [
      { key: "mac", label: "Mac 연결됨", state: "pass", text: "Mac 연결됨: 내 Mac" },
      { key: "office", label: "Office 켜짐", state: "checking", text: "Office가 켜지기를 기다리는 중입니다." },
      { key: "runners", label: "실행기 준비됨", state: "checking", text: "Office가 켜지면 확인합니다." },
      { key: "repos", label: "담당 레포 연결됨", state: "checking", text: "Office가 켜지면 확인합니다. 담당 레포: app-be, app-ops" },
    ],
    ready: false,
    version: null,
  });

  // On, at another commit and waiting to change: the rows and the version line /mac shows.
  await beat({ state: "idle", detail: null, office: { commit: own, auto: true }, update: { state: "waiting", target: hubCommit, reason: null } });
  const waiting = await setup();
  assert.deepEqual(waiting.rows.map((r) => [r.key, r.state]), [["mac", "pass"], ["office", "pass"], ["runners", "pass"], ["repos", "wait"]]);
  assert.equal(waiting.rows[3].text, "아직 연결되지 않은 레포: app-be, app-ops. Office가 레포를 내려받는 중이면 곧 바뀝니다.");
  assert.equal(waiting.version, "Office aaaaaaa · 일이 끝나면 새 버전으로 바뀜");
  assert.equal(waiting.ready, false);
  await beat({ state: "idle", detail: null, office: { commit: own, auto: true }, update: { state: "failed", target: hubCommit, reason: "이미지를 받지 못함" } });
  assert.equal((await setup()).version, "Office aaaaaaa · 새 버전으로 바꾸지 못해 다시 시도함(이미지를 받지 못함)", "the reason, as the member's own /mac gives it");

  // Every row passes once the repos are linked and the Office runs the hub's commit.
  for (const repoId of [be, ops]) assert.equal((await mac("POST", "/api/mac/link", { token: macToken, body: { repoId } })).status, 200);
  await beat({ state: "working", detail: null, office: { commit: hubCommit, auto: true }, update: null });
  const ready = await setup();
  assert.deepEqual(ready.rows.map((r) => r.state), ["pass", "pass", "pass", "pass"]);
  assert.equal(ready.ready, true);
  assert.equal(ready.version, "Office ccccccc · 허브와 같음");
  assert.equal(JSON.stringify(ready).includes(macToken), false);

  // Read only: the pass is not recorded, so once the Mac is off the member has not passed. /mac records it.
  clock.now += MAC_OFFLINE_MS + 1;
  assert.deepEqual([store.setupCheck(b.id).verified, store.setupCheck(b.id).passed], [false, false]);
  clock.now -= MAC_OFFLINE_MS + 1;
  assert.equal(store.setupCheck(b.id).verified, true);
  clock.now += MAC_OFFLINE_MS + 1;
  assert.equal(store.setupCheck(b.id).passed, true);
  const off = await setup();
  assert.deepEqual(off.rows.map((r) => [r.key, r.state, r.text]).slice(1, 2), [["office", "wait", "Office가 꺼져 있습니다. Mac 터미널에서 설치 명령을 다시 실행하세요."]]);
  assert.equal(off.version, null, "an Office that is off names no version, as on /mac");

  // A revoked Mac learns nothing.
  await mac("POST", "/api/mac/revoke", { token: macToken, body: {} });
  assert.deepEqual((await mac("GET", "/api/mac/setup", { token: macToken })).json, UNAUTHORIZED);
});

test("claude-plugin-installs-office D1: on a hub that serves the install line, a setup row that running it fixes gives it, as /mac does; an Office that names no commit has no version line", async (t) => {
  const { store, call, fresh } = await proxyHub(t, { officeCommit: "0123456789abcdef0123456789abcdef01234567" });
  const admin = store.acceptInvite(store.bootstrapAdmin(), "admin").member;
  const started = (await fresh()).json;
  store.approveMac(admin, started.userCode);
  const headers = { "x-pazmo-hub-protocol": "4", "content-type": "application/json" };
  const { macToken } = (await call("POST", "/api/mac/token", { headers, body: JSON.stringify({ deviceCode: started.deviceCode }) })).json;
  const auth = { ...headers, authorization: `Bearer ${macToken}` };
  await call("POST", "/api/mac/heartbeat", { headers: auth, body: JSON.stringify({ state: "limited", detail: "claude: login" }) });
  const res = await call("GET", "/api/mac/setup", { headers: auth });
  assert.equal(res.status, 200, res.text);
  assert.deepEqual(res.json.rows[2], {
    key: "runners",
    label: "실행기 준비됨",
    state: "wait",
    text: "claude 토큰이 없거나 만료됐습니다. Mac 터미널에서 아래 설치 명령을 다시 실행하세요.",
    command: `curl -fsSL ${PUBLIC}/install.sh | sh`,
  });
  assert.deepEqual(res.json.rows[3], { key: "repos", label: "담당 레포 연결됨", state: "pass", text: "담당 레포 없음" });
  assert.equal(res.json.version, null, "this Office names no commit");
});

test("link is NOT_OWNER and NOT_FOUND as JSON; heartbeat with state sleeping is 400 INVALID", async (t) => {
  const { mac, pair, fe, b, store } = await seeded(t);
  const { macToken } = await pair();
  const notOwner = await mac("POST", "/api/mac/link", { token: macToken, body: { repoId: fe } });
  assert.deepEqual([notOwner.status, notOwner.json.error, notOwner.headers["content-type"]], [403, "NOT_OWNER", JSON_TYPE]);
  for (const repoId of ["11111111-1111-4111-8111-111111111111", "x", ""]) {
    const missing = await mac("POST", "/api/mac/link", { token: macToken, body: { repoId } });
    assert.deepEqual([missing.status, missing.json.error], [404, "NOT_FOUND"], JSON.stringify(repoId));
  }
  for (const body of [{}, { repoId: 5 }, { repoId: null }, { repoId: ["x"] }]) {
    const res = await mac("POST", "/api/mac/link", { token: macToken, body });
    assert.deepEqual([res.status, res.json.error], [400, "INVALID"], JSON.stringify(body));
  }

  const sleeping = await mac("POST", "/api/mac/heartbeat", { token: macToken, body: { state: "sleeping" } });
  assert.deepEqual([sleeping.status, sleeping.json.error], [400, "INVALID"]);
  for (const body of [{}, { state: 5 }, { state: null }, { state: "idle", detail: 5 }, { state: "idle", detail: ["x"] }, { state: "idle", detail: "a".repeat(201) }, { state: "idle", detail: "a\nb" }]) {
    const res = await mac("POST", "/api/mac/heartbeat", { token: macToken, body });
    assert.deepEqual([res.status, res.json.error], [400, "INVALID"], JSON.stringify(body));
  }
  assert.equal(store.macs(b.id)[0].state, "off", "no refused heartbeat counted");

  const working = await mac("POST", "/api/mac/heartbeat", { token: macToken, body: { state: "working", detail: "claude 실행 중" } });
  assert.deepEqual([working.status, working.json], [200, { ok: true }]);
  assert.deepEqual(store.macs(b.id).map((m) => [m.state, m.detail]), [["working", "claude 실행 중"]]);
  assert.deepEqual((await mac("POST", "/api/mac/heartbeat", { token: macToken, body: { state: "idle" } })).json, { ok: true });
  assert.deepEqual(store.macs(b.id).map((m) => [m.state, m.detail]), [["idle", null]], "no detail clears it");
  assert.deepEqual((await mac("POST", "/api/mac/heartbeat", { token: macToken, body: { state: "limited", detail: null } })).json, { ok: true });
  assert.deepEqual(store.macs(b.id).map((m) => [m.state, m.detail]), [["limited", null]]);
  assert.equal((await mac("POST", "/api/mac/heartbeat", { token: macToken, body: { state: "locked", detail: "a".repeat(200) } })).status, 200, "200 characters is fine");
});

test("link is 409 LINKED_ELSEWHERE as JSON while the member's connection-string link to the repo is live, and mints once that link is revoked", async (t) => {
  const { mac, pair, be, b, store } = await seeded(t);
  const { macToken } = await pair();
  const byString = store.connect(store.createConnectCode(b), "https://github.example.com/team/app-be.git").token;
  const refused = await mac("POST", "/api/mac/link", { token: macToken, body: { repoId: be } });
  assert.deepEqual([refused.status, refused.headers["content-type"], refused.json], [409, JSON_TYPE, {
    error: "LINKED_ELSEWHERE",
    message: "이 레포는 다른 곳의 Office가 연결 문자열로 연결해 쓰고 있습니다. 이 Mac에서 쓰려면 허브의 레포 화면(/repos)에서 그 연결을 해제하세요.",
  }]);
  assert.equal(store.link(byString)?.repoId, be, "the other Office keeps the repo");
  assert.deepEqual((await mac("GET", "/api/mac/repos", { token: macToken })).json.repos.map((r) => [r.name, r.linked]), [["app-be", false], ["app-ops", false]]);
  store.revokeLink(b, store.repos(b.id).find((r) => r.id === be).links[0].id);
  const minted = await mac("POST", "/api/mac/link", { token: macToken, body: { repoId: be } });
  assert.equal(minted.status, 200);
  assert.equal(store.link(minted.json.token)?.repoId, be);
});

test("Mac calls need a well-formed Bearer Mac token; cookies and other headers do not count", async (t) => {
  const { mac, call, store, admin, enter, pair } = await seeded(t);
  const { macToken } = await pair();
  const { cookie } = await enter(store.createInvite(admin, "web"));
  const get = (headers) => call("GET", "/api/mac/repos", { headers: { "x-pazmo-hub-protocol": "4", ...headers } });
  for (const headers of [{}, { authorization: `Bearer ${macToken.slice(1)}` }, { authorization: `bearer ${macToken}` }, { authorization: macToken }, { authorization: `Bearer ${"x".repeat(43)}` }, { cookie }]) {
    const res = await get(headers);
    assert.equal(res.status, 401, JSON.stringify(headers));
    assert.deepEqual(JSON.parse(res.text), UNAUTHORIZED);
  }
  for (const [method, path] of [["POST", "/api/mac/link"], ["POST", "/api/mac/heartbeat"], ["POST", "/api/mac/revoke"]])
    assert.deepEqual((await mac(method, path, { body: { repoId: "x", state: "idle" } })).json, UNAUTHORIZED, `${method} ${path} without a token`);
  assert.equal((await get({ authorization: `Bearer ${macToken}` })).status, 200);
});

test("after the web revokes the Mac, its token and every link it minted are 401, and the member's connection-string link still claims", async (t) => {
  const { mac, api, store, admin, b, be, ops, pair } = await seeded(t);
  // A link from a connection-string flow, on a repo the Mac does not touch.
  const stringLink = store.pair(store.createLinkCode(b, ops), "https://github.example.com/team/app-ops").token;
  const { macToken, macId } = await pair();
  const minted = (await mac("POST", "/api/mac/link", { token: macToken, body: { repoId: be } })).json.token;
  const claim = (token) => api("POST", "/api/link/story/claim", { token, protocol: "3", body: {} });
  assert.equal((await claim(minted)).status, 200);
  assert.equal((await claim(stringLink)).status, 200);

  store.revokeMac(admin, macId);

  for (const [method, path, body] of [["GET", "/api/mac/repos"], ["POST", "/api/mac/link", { repoId: be }], ["POST", "/api/mac/heartbeat", { state: "idle" }], ["POST", "/api/mac/revoke", {}]]) {
    const res = await mac(method, path, { token: macToken, body });
    assert.equal(res.status, 401, `${method} ${path}`);
    assert.deepEqual(res.json, UNAUTHORIZED);
  }
  const dead = await claim(minted);
  assert.equal(dead.status, 401, "the repo link the Mac minted is dead, Story claim included");
  assert.equal((await api("GET", "/api/link/work", { token: minted })).status, 401);
  assert.equal((await api("GET", "/api/link/repos", { token: minted })).status, 401);
  const alive = await claim(stringLink);
  assert.equal(alive.status, 200, "the member's own connection-string link is not the Mac's");
  assert.equal((await api("GET", "/api/link/work", { token: stringLink })).status, 200);

  // A member who is revoked takes their Mac with them.
  const second = await pair(b, "새 Mac");
  assert.equal((await mac("GET", "/api/mac/repos", { token: second.macToken })).status, 200);
  store.revokeMember(admin, b.id);
  assert.deepEqual((await mac("GET", "/api/mac/repos", { token: second.macToken })).json, UNAUTHORIZED);
});

test("/api/mac/revoke revokes the calling Mac; the next call is 401", async (t) => {
  const { mac, pair, store, b, admin, be, api } = await seeded(t);
  const { macToken } = await pair();
  const minted = (await mac("POST", "/api/mac/link", { token: macToken, body: { repoId: be } })).json.token;
  const res = await mac("POST", "/api/mac/revoke", { token: macToken, body: {} });
  assert.deepEqual([res.status, res.json], [200, { ok: true }]);
  assert.deepEqual((await mac("GET", "/api/mac/repos", { token: macToken })).json, UNAUTHORIZED);
  assert.equal((await mac("POST", "/api/mac/revoke", { token: macToken, body: {} })).status, 401, "revoking twice is a 401, not a second success");
  assert.equal((await api("GET", "/api/link/work", { token: minted })).status, 401, "its repo links went with it");
  assert.deepEqual(store.macs(b.id), []);

  // An empty body is fine for a call that has nothing to say, and it takes only the caller's own Mac.
  const c = store.acceptInvite(store.createInvite(admin, "C"), "c").member;
  const mine = await pair(b, "나의 Mac");
  const theirs = await pair(c, "남의 Mac");
  assert.deepEqual((await mac("POST", "/api/mac/revoke", { token: mine.macToken })).json, { ok: true });
  assert.equal((await mac("GET", "/api/mac/repos", { token: mine.macToken })).status, 401);
  assert.equal((await mac("GET", "/api/mac/repos", { token: theirs.macToken })).status, 200);
});

test("Mac API answers never set a cookie or return HTML, also on a 500", async (t) => {
  const { mac, call, store, admin, enter, pair, be } = await seeded(t);
  t.mock.method(console, "error", () => {});
  const { macToken } = await pair();
  const { cookie } = await enter(store.createInvite(admin, "web"));
  const answers = [
    await mac("POST", "/api/mac/start", { body: { name: "x" } }),
    await mac("POST", "/api/mac/start", { body: { name: "" } }),
    await mac("POST", "/api/mac/token", { body: { deviceCode: "x".repeat(43) } }),
    await mac("GET", "/api/mac/repos", { token: macToken }),
    await mac("POST", "/api/mac/link", { token: macToken, body: { repoId: be } }),
    await mac("POST", "/api/mac/heartbeat", { token: macToken, body: { state: "idle" } }),
    await mac("GET", "/api/mac/repos"),
    await mac("GET", "/api/mac/nope"),
    await mac("GET", "/api/mac/start"),
    await mac("GET", "/api/mac/repos", { protocol: "3" }),
    // A browser session on the request is neither used nor slid.
    await call("POST", "/api/mac/start", { cookie, body: JSON.stringify({ name: "x" }), headers: { "content-type": "application/json", "x-pazmo-hub-protocol": "4" } }).then((r) => ({ ...r, json: JSON.parse(r.text) })),
  ];
  t.mock.method(store, "pollMac", () => {
    throw new Error("boom with a secret");
  });
  const failed = await mac("POST", "/api/mac/token", { body: { deviceCode: "x".repeat(43) } });
  assert.equal(failed.status, 500);
  assert.deepEqual(failed.json, { error: "FAILED" });
  assert.equal(failed.text.includes("boom"), false, "an internal message is never sent out");
  for (const res of [...answers, failed]) {
    assert.equal(res.headers["set-cookie"], undefined, `${res.status} sets no cookie`);
    assert.equal(res.headers["content-type"], JSON_TYPE, `${res.status} is JSON`);
    assert.doesNotMatch(res.text, /<html|<!doctype/i);
  }
  assert.deepEqual(answers.map((r) => r.status), [200, 400, 200, 200, 200, 200, 401, 404, 405, 426, 200]);
});

/**
 * POSTs to a Mac route over the LAN hub but holds the end of the body back: once the hub has looked the token up
 * (`store.mac` was called, so it is now waiting for the body) `between` runs, and only then the rest of the body goes out.
 */
async function slowPost({ hub, tls, store }, t, path, token, body, between) {
  const text = JSON.stringify(body);
  const lookups = t.mock.method(store, "mac");
  const before = lookups.mock.callCount();
  const answer = new Promise((resolve, reject) => {
    const req = secureRequest(new URL(path, hub.url), {
      method: "POST",
      ca: [tls.caPem],
      checkServerIdentity: (_host, cert) => checkServerIdentity("127.0.0.1", cert),
      headers: {
        "content-type": "application/json",
        "content-length": Buffer.byteLength(text),
        "x-pazmo-hub-protocol": "4",
        authorization: `Bearer ${token}`,
      },
    }, (res) => {
      let out = "";
      res.setEncoding("utf8");
      res.on("data", (c) => (out += c));
      res.on("end", () => resolve({ status: res.statusCode, json: JSON.parse(out) }));
    });
    req.on("error", reject);
    req.write(text.slice(0, 5));
    (async () => {
      for (let i = 0; i < 300 && lookups.mock.callCount() === before; i++) await new Promise((r) => setTimeout(r, 10));
      assert.ok(lookups.mock.callCount() > before, "the hub looked the token up and is waiting for the body");
      await between();
      req.end(text.slice(5));
    })().catch(reject);
  });
  return answer;
}

test("a link call whose Mac is replaced while its body is still arriving is 401 and leaves the new Mac's link alone", async (t) => {
  const ctx = await seeded(t);
  const { mac, api, pair, be, b } = ctx;
  const a = await pair(b, "옛 Mac");
  const linkSpy = t.mock.method(ctx.store, "macLink");
  let second, minted;
  const late = await slowPost(ctx, t, "/api/mac/link", a.macToken, { repoId: be }, async () => {
    // The member pairs a new Mac (which revokes the old one) and that Mac links the same repo.
    second = await pair(b, "새 Mac");
    minted = (await mac("POST", "/api/mac/link", { token: second.macToken, body: { repoId: be } })).json.token;
  });
  assert.deepEqual([late.status, late.json], [401, UNAUTHORIZED]);
  assert.equal(linkSpy.mock.callCount(), 1, "only the new Mac's own link call reached the store");
  const claim = (token) => api("POST", "/api/link/story/claim", { token, protocol: "3", body: {} });
  assert.equal((await claim(minted)).status, 200, "the new Mac's link was not replaced by a dead one");
  const repos = await mac("GET", "/api/mac/repos", { token: second.macToken });
  assert.deepEqual(repos.json.repos.map((r) => [r.name, r.linked]), [["app-be", true], ["app-ops", false]]);
});

test("a heartbeat from a Mac revoked while its body was arriving is 401 and is not recorded", async (t) => {
  const ctx = await seeded(t);
  const { store, admin, b, pair } = ctx;
  const { macToken, macId } = await pair();
  const beats = t.mock.method(store, "macHeartbeat");
  const late = await slowPost(ctx, t, "/api/mac/heartbeat", macToken, { state: "working", detail: "늦은 신호" }, async () => {
    store.revokeMac(admin, macId);
  });
  assert.deepEqual([late.status, late.json], [401, UNAUTHORIZED]);
  assert.equal(beats.mock.callCount(), 0, "a revoked Mac's beat never reaches the store");
  assert.deepEqual(store.macs(b.id), []);
});

test("the heartbeat takes until as a number or null and refuses a string with INVALID; an old body without until still works", async (t) => {
  const { mac, pair, b, store } = await seeded(t);
  const { macToken } = await pair();
  const beat = (body) => mac("POST", "/api/mac/heartbeat", { token: macToken, body });
  const limited = { state: "limited", detail: "claude: limit" };
  assert.deepEqual((await beat({ ...limited, until: 7_000_000 })).json, { ok: true });
  assert.equal(store.macWait(b.id).until, 7_000_000);
  assert.deepEqual((await beat(limited)).json, { ok: true }, "an old body without until works");
  assert.equal(store.macWait(b.id).until, null);
  await beat({ ...limited, until: 7_000_000 });
  assert.deepEqual((await beat({ ...limited, until: null })).json, { ok: true });
  assert.equal(store.macWait(b.id).until, null, "null clears it");
  for (const until of ["7000000", true, [5], {}]) {
    const res = await beat({ ...limited, until });
    assert.deepEqual([res.status, res.json.error, res.json.message], [400, "INVALID", "until 숫자가 필요합니다."], JSON.stringify(until));
  }
  for (const until of [-1, 1.5]) {
    const res = await beat({ ...limited, until });
    assert.deepEqual([res.status, res.json.error], [400, "INVALID"], String(until));
  }
});

test("tracker-records-kit-plans T5, E2, H4: a Mac token reads the Hub's tracker server and tells the member's token state; /api/mac/setup adds 작업 기록 연결됨 apart from the four rows only while the Hub has a server; a disconnect forgets the state", async (t) => {
  const { mac, pair, board, admin, b } = await seeded(t);
  const { macToken } = await pair();
  const tracker = board.tracker;
  const IMAGE = `ghcr.io/team/tracker-mcp@sha256:${"a".repeat(64)}`;
  const report = (body) => mac("POST", "/api/mac/tracker-token", { token: macToken, body });
  const setup = async () => (await mac("GET", "/api/mac/setup", { token: macToken })).json;

  // No server: none to check on, and no fifth row.
  assert.deepEqual((await mac("GET", "/api/mac/tracker", { token: macToken })).json, { server: null });
  assert.equal("tracker" in (await setup()), false);
  tracker.save(admin, { server: IMAGE, settings: "JIRA_URL=https://jira.example.com", tokenName: "JIRA_PERSONAL_TOKEN", guides: {} });
  assert.deepEqual((await mac("GET", "/api/mac/tracker", { token: macToken })).json, {
    server: { kind: "image", ref: IMAGE, settings: [{ name: "JIRA_URL", value: "https://jira.example.com" }], tokenName: "JIRA_PERSONAL_TOKEN" },
  });
  let s = await setup();
  assert.equal(s.rows.length, 4, "the four rows stay as a Mac from before the fifth reads them");
  assert.deepEqual([s.tracker.key, s.tracker.state], ["tracker", "checking"]);

  assert.deepEqual((await report({ state: "ok", user: "alice" })).json, { ok: true });
  assert.deepEqual(tracker.token(b.id).state, "ok");
  s = await setup();
  assert.deepEqual(s.tracker, { key: "tracker", label: "작업 기록 연결됨", state: "pass", text: "작업 기록 연결됨: alice" });
  assert.equal(s.ready, false, "the fifth row never counts in ready");
  await report({ state: "refused", user: null });
  assert.deepEqual((await setup()).tracker.command, "~/.pazmo/bin/pazmo-office tracker login");
  assert.equal(tracker.tokenState(b.id), "refused");

  for (const body of [{ state: "unknown" }, { state: "ok" }, { state: "ok", user: "two words" }, { state: 1 }, { state: "ok", user: 7 }, {}]) {
    const res = await report(body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(res.json.error, "INVALID");
  }
  assert.equal(tracker.tokenState(b.id), "refused", "a refused report changes nothing");
  // easy-tracker-setup T4: a new token took the refused one's place and nobody could check it yet. What was held is
  // forgotten, so that it neither skips records nor has tracker on ask again.
  for (const was of ["refused", "missing"]) {
    await report({ state: was, user: null });
    assert.deepEqual((await report({ state: "unchecked", user: null })).json, { ok: true });
    assert.equal(tracker.tokenState(b.id), "unknown", was);
    assert.equal("command" in (await setup()).tracker, false, "no word to put a token in");
  }
  // E12: the address changed and the token waits for its member's answer; the row says E12's sentence, and one answer ends it.
  assert.deepEqual((await report({ state: "moved" })).json, { ok: true });
  assert.equal(tracker.tokenState(b.id), "moved");
  assert.deepEqual((await setup()).tracker, {
    key: "tracker", label: "작업 기록 연결됨", state: "wait",
    text: "허브의 트래커 주소가 바뀌었습니다. 이어서 기록하려면 터미널에서 ~/.pazmo/bin/pazmo-office tracker on 을 실행하세요.",
  });
  await report({ state: "ok", user: "alice" });
  assert.equal((await setup()).tracker.state, "pass");
  for (const [method, path] of [["POST", "/api/mac/tracker"], ["GET", "/api/mac/tracker-token"]]) assert.equal((await mac(method, path, { token: macToken })).status, 405);
  assert.equal((await mac("GET", "/api/mac/tracker", { token: "x".repeat(43) })).status, 401);

  // mac disconnect: the Office leaves with the token, and the Hub knows no token of the member's.
  await mac("POST", "/api/mac/revoke", { token: macToken, body: {} });
  assert.equal(tracker.tokenState(b.id), "unknown");
  assert.equal((await report({ state: "ok", user: "alice" })).status, 401);
});

test("tracker-records-kit-plans T9, S7, E2, E9: a Mac token reads and turns its own member's 작업 기록 switch, the same one as the 작업 기록 연동 page's, with each project's 기록 안내 글 read only; nobody else's switch moves", async (t) => {
  const { mac, pair, board, admin, b, be, fe } = await seeded(t);
  const { macToken } = await pair();
  const tracker = board.tracker;
  const IMAGE = `ghcr.io/team/tracker-mcp@sha256:${"a".repeat(64)}`;
  const records = (method, body) => mac(method, "/api/mac/tracker-records", { token: macToken, ...(body ? { body } : {}) });
  const coupons = board.createProject({ member: admin }, "쿠폰 개편", [{ repoId: be, baseBranch: "main" }]).projectId;
  const pay = board.createProject({ member: admin }, "결제", [{ repoId: fe, baseBranch: "main" }]).projectId;

  // Off by default, no server, no guide yet: the projects are listed with none.
  let r = await records("GET");
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { recordsOn: false, server: false, emptyAddress: "jira", projects: [{ id: pay, name: "결제", guide: null }, { id: coupons, name: "쿠폰 개편", guide: null }] });

  // On: the member's own switch, with the page's 작업 기록 켜짐 event; the admin's stays off.
  r = await records("POST", { on: true });
  assert.equal(r.status, 200);
  assert.equal(r.json.ok, true);
  assert.equal(r.json.recordsOn, true);
  assert.equal(tracker.recordsOn(b.id), true);
  assert.equal(tracker.recordsOn(admin.id), false, "only the Mac's own member");
  assert.deepEqual(tracker.events(b.id).map((e) => e.kind), ["records_on"]);
  // The same again changes nothing and records no second event.
  assert.equal((await records("POST", { on: true })).json.recordsOn, true);
  assert.deepEqual(tracker.events(b.id).map((e) => e.kind), ["records_on"]);

  // With a server and a guide: the 작업 기록 연결됨 row and the guide as the admin saved it (line ends kept).
  tracker.save(admin, { server: IMAGE, settings: "", tokenName: "JIRA_PERSONAL_TOKEN", guides: { [coupons]: "기획은 프로젝트 ABC의 Story로\n상태: 할 일 → 진행 중 → 완료" } });
  tracker.setTokenState(b.id, "ok", "alice");
  r = await records("GET");
  assert.deepEqual(r.json, {
    recordsOn: true,
    server: true,
    tracker: { key: "tracker", label: "작업 기록 연결됨", state: "pass", text: "작업 기록 연결됨: alice" },
    projects: [{ id: pay, name: "결제", guide: null }, { id: coupons, name: "쿠폰 개편", guide: "기획은 프로젝트 ABC의 Story로\n상태: 할 일 → 진행 중 → 완료" }],
  });
  assert.equal(JSON.stringify(r.json).includes("JIRA_PERSONAL_TOKEN"), false, "no server setting or token name on this route");

  // Off again.
  r = await records("POST", { on: false });
  assert.equal(r.json.recordsOn, false);
  assert.equal(tracker.recordsOn(b.id), false);
  assert.deepEqual(tracker.events(b.id).map((e) => e.kind), ["records_off", "token_ok", "records_on"]);

  // Only a boolean turns it; nothing else is coerced, and a refusal changes nothing.
  for (const body of [{ on: "1" }, { on: 1 }, { on: null }, {}]) {
    const res = await records("POST", body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(res.json.error, "INVALID");
  }
  assert.equal(tracker.recordsOn(b.id), false);
  // A body naming another member still turns only the Mac's own member.
  await records("POST", { on: true, memberId: admin.id });
  assert.deepEqual([tracker.recordsOn(b.id), tracker.recordsOn(admin.id)], [true, false]);
  assert.equal((await mac("GET", "/api/mac/tracker-records", { token: "x".repeat(43) })).status, 401);
  assert.equal((await mac("POST", "/api/mac/tracker-records", { token: "x".repeat(43), body: { on: false } })).status, 401);
  assert.equal(tracker.recordsOn(b.id), true);
  assert.equal((await mac("PUT", "/api/mac/tracker-records", { token: macToken })).status, 405);

  // easy-tracker-setup T4 (E3, E4): a tracker picked by name comes with its address and the page that makes a token.
  tracker.save(admin, { preset: "jira", baseUrl: "https://Jira.example.com/" });
  const jira = "https://jira.example.com";
  assert.deepEqual((await records("GET")).json.connection, {
    label: "Jira",
    address: jira,
    tokenPage: `${jira}/secure/ViewProfile.jspa?selectedTab=com.atlassian.pats.pats-plugin:jira-user-personal-access-tokens`,
  });
  tracker.save(admin, { preset: "jira", baseUrl: "" });
  assert.equal("connection" in (await records("GET")).json, false);
  // E14: which one is empty, for the Mac's own sentence; 직접 입력 names none.
  assert.equal((await records("GET")).json.emptyAddress, "jira");
  tracker.save(admin, { server: "", settings: "", tokenName: "JIRA_PERSONAL_TOKEN", guides: {} });
  assert.deepEqual([(await records("GET")).json.server, "emptyAddress" in (await records("GET")).json], [false, false]);
});

test("easy-tracker-setup T3 E11: a Mac token is given the keys its own member saved, only while their 작업 기록 is on and their token works, and tells what was found; another member's Mac neither sees nor answers them", async (t) => {
  const { mac, pair, board, admin, b, be } = await seeded(t);
  const { macToken } = await pair();
  const { macToken: adminMac } = await pair(admin, "관리자 Mac");
  const tracker = board.tracker;
  const id = board.createProject({ member: admin }, "쿠폰 개편", [{ repoId: be, baseBranch: "main" }]).projectId;
  const read = async (token = macToken) => (await mac("GET", "/api/mac/tracker", { token })).json;
  const report = (body, token = macToken) => mac("POST", "/api/mac/tracker-project", { token, body });
  tracker.save(admin, { preset: "jira", baseUrl: "https://jira.example.com" });
  tracker.saveProjectKey(b, id, { key: "ABC", rules: "" });
  assert.equal("projectChecks" in (await read()), false, "작업 기록 is off");
  tracker.setRecords(b, true);
  assert.equal("projectChecks" in (await read()), false, "no Office has said the token works");
  tracker.setTokenState(b.id, "ok", "alice");
  const { server, projectChecks: [check] } = await read();
  assert.deepEqual([server.kind, check.key], ["image", "ABC"]);
  tracker.setRecords(admin, true);
  tracker.setTokenState(admin.id, "ok", "root");
  assert.equal("projectChecks" in (await read(adminMac)), false, "not the admin's save");
  assert.deepEqual((await report({ id: check.id, state: "missing" }, adminMac)).json, { ok: true, kept: false });
  assert.deepEqual(tracker.keyChecks().get(id), { state: "unchecked" });

  for (const body of [{}, { id: check.id }, { id: check.id, state: "unchecked" }, { id: check.id, state: "found" }, { id: check.id, state: "found", name: 7 }, { id: check.id, state: "found", name: " \u0000 " }, { id: 1, state: "missing" }]) {
    const res = await report(body);
    assert.deepEqual([res.status, res.json.error], [400, "INVALID"], JSON.stringify(body));
  }
  assert.deepEqual((await report({ id: check.id, state: "found", name: "쿠폰 개편" })).json, { ok: true, kept: true });
  assert.deepEqual(tracker.keyChecks().get(id), { state: "found", name: "쿠폰 개편" });
  assert.equal("projectChecks" in (await read()), false, "answered");
  assert.equal((await report({ id: check.id, state: "missing" }, "x".repeat(43))).status, 401);
  assert.equal((await mac("GET", "/api/mac/tracker-project", { token: macToken })).status, 405);
});

test("easy-tracker-setup T5 E10: a Mac token lists the projects' keys as the page shows them and saves one as its own member, by the page's own rule and with its event, saver and look-up (E11); 덧붙일 규칙 stay", async (t) => {
  const { mac, pair, board, store, admin, b, be, fe } = await seeded(t);
  const { macToken } = await pair();
  const c = store.acceptInvite(store.createInvite(admin, "C"), "c").member;
  store.addOwner(admin, fe, c.id);
  const tracker = board.tracker;
  const list = async () => (await mac("GET", "/api/mac/tracker-keys", { token: macToken })).json;
  const save = (body, token = macToken) => mac("POST", "/api/mac/tracker-keys", { token, body });
  const coupons = board.createProject({ member: admin }, "쿠폰 개편", [{ repoId: be, baseBranch: "main" }]).projectId;
  const pay = board.createProject({ member: admin }, "결제", [{ repoId: fe, baseBranch: "main" }]).projectId;

  // Without an address, and on 직접 입력, no key is saved from a Mac and the answer says why.
  const none = "허브에 아직 Jira 주소가 없어 작업 기록을 쓰지 않습니다. 허브 관리자가 작업 기록 연동 페이지에서 주소를 넣으면 프로젝트 키를 바꿀 수 있습니다.";
  assert.equal((await list()).off, none);
  let r = await save({ project: coupons, key: "ABC" });
  assert.deepEqual([r.status, r.json.error, r.json.message], [409, "TRACKER_NO_KEYS", none]);
  tracker.save(admin, { server: "", settings: "", tokenName: "", guides: {} });
  const direct = "지금은 허브 관리자가 트래커를 직접 입력으로 연결해, 프로젝트 키를 쓰지 않습니다.";
  assert.deepEqual(await list(), { off: direct, projects: [] });
  r = await save({ project: coupons, key: "ABC" });
  assert.deepEqual([r.status, r.json.error, r.json.message], [409, "TRACKER_NO_KEYS", direct]);

  tracker.save(admin, { preset: "jira", baseUrl: "https://jira.example.com" });
  tracker.saveProjectKey(admin, coupons, { key: "OLD", rules: "컴포넌트는 Backend로" });
  const editors = `이 프로젝트의 키는 허브 관리자, 프로젝트를 만든 ${admin.name}, 이 프로젝트에 든 레포의 담당자(${[admin.name, "C"].sort().join(", ")})만 바꿀 수 있습니다.`;
  assert.deepEqual(await list(), {
    off: null,
    projects: [
      { id: pay, name: "결제", key: "", check: null, may: false, editors },
      { id: coupons, name: "쿠폰 개편", key: "OLD", check: "아직 확인하지 않았습니다.", may: true, editors: null },
    ],
  });

  // b owns the one repo of 쿠폰 개편: saved as b, the rules as they were, with the page's event, and looked up by b's Office.
  tracker.setRecords(b, true);
  tracker.setTokenState(b.id, "ok", "alice");
  r = await save({ project: coupons, key: "abc", memberId: admin.id, rules: "x" });
  assert.deepEqual([r.status, r.json], [200, { ok: true, key: "ABC" }]);
  const saved = tracker.projectKeys().get(coupons);
  assert.deepEqual([saved.key, saved.rules, saved.updatedBy.id], ["ABC", "컴포넌트는 Backend로", b.id]);
  const event = tracker.events(b.id)[0];
  assert.deepEqual([event.kind, JSON.parse(event.detail)], ["project_saved", { project: coupons, key: "ABC" }]);
  const { projectChecks } = (await mac("GET", "/api/mac/tracker", { token: macToken })).json;
  assert.deepEqual(projectChecks.map((x) => x.key), ["ABC"]);
  await mac("POST", "/api/mac/tracker-project", { token: macToken, body: { id: projectChecks[0].id, state: "found", name: "쿠폰" } });
  assert.equal((await list()).projects[1].check, "확인됨: 쿠폰");
  // The Office's own command against this Hub.
  const call = async (_target, method, path, body) => (await mac(method, path, { token: macToken, ...(body ? { body } : {}) })).json;
  const office = { link: () => ({ hub: PUBLIC, macToken }), client: (f) => macClient(f, call) };
  assert.deepEqual(await trackerKeys("key", { project: "쿠폰 개편", key: "ABC" }, office), ["저장했습니다: 쿠폰 개편 → ABC"]);
  assert.deepEqual(JSON.parse((await trackerKeys("projects", {}, office))[0]), await list());
  await assert.rejects(trackerKeys("key", { project: "결제", key: "ABC" }, office), { code: "FORBIDDEN", message: editors });

  // Refused, and nothing changes: another's project, no such project, no key, an empty one, a wrong type, no Mac.
  r = await save({ project: pay, key: "ABC" });
  assert.deepEqual([r.status, r.json.error], [403, "FORBIDDEN"]);
  assert.equal((await save({ project: "nope", key: "ABC" })).status, 404);
  for (const key of ["abc 1", "", " ", 7, undefined]) assert.deepEqual([(await save({ project: coupons, key })).status, tracker.projectKeys().get(coupons).key], [400, "ABC"], String(key));
  assert.equal((await save({ project: coupons, key: "XYZ" }, "x".repeat(43))).status, 401);
  assert.equal(tracker.projectKeys().has(pay), false);
  assert.equal(tracker.projectKeys().get(coupons).key, "ABC");
  assert.equal((await mac("PUT", "/api/mac/tracker-keys", { token: macToken })).status, 405);
});
