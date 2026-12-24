import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { agreeTo, agreedAddress, agreedTo, agreementPath } from "../src/team/tracker-address.ts";
import { recordTrackerEvent, readTrackerToken } from "../src/team/tracker-record.ts";
import {
  PROJECT_RECHECK_MAX_MS,
  TRACKER_CHECK_EVERY_MS,
  TRACKER_RECHECK_MS,
  checkTrackerToken,
  createTrackerTokenWatch,
  readTrackerCheck,
  tokenAgreed,
  tokenFromInput,
  trackerCheckKey,
  trackerCheckPath,
  trackerConnect,
  trackerLogin,
  writeTrackerCheck,
  writeTrackerToken,
} from "../src/team/tracker-token.ts";
import { tempRoot } from "./runner-fixture.mjs";

// tracker-records-kit-plans T5 (E2, E9, H4, H8): the member's tracker token in their Office, checked through the
// recording run (whoami) and told to the Hub. The real model is never called.
const fakeClaude = fileURLToPath(new URL("./fixtures/fake-tracker-claude.mjs", import.meta.url));
const fakeDocker = fileURLToPath(new URL("./fixtures/fake-docker-tracker.mjs", import.meta.url));
const IMAGE = `localhost/fake-tracker@sha256:${"a".repeat(64)}`;
const SERVER = { kind: "image", ref: IMAGE, settings: [], tokenName: "JIRA_PERSONAL_TOKEN" };
const SELECTION = { binary: "/usr/local/bin/claude", sha256: "f".repeat(64), model: "sonnet" };
const LINK = { hub: "https://hub.example.com", macId: "mac-1", macToken: "t".repeat(43), memberId: "m1", memberName: "B" };
const sha = (s) => createHash("sha256").update(s).digest("hex");

/** A token in place that the person gave for `server` (easy-tracker-setup E12). */
const put = (token, tokenFile, server = SERVER) => {
  agreeTo(tokenFile, token, server);
  writeTrackerToken(token, tokenFile);
};

/** A fake Hub client: the server it gives and every report it takes. */
function hub({ server = SERVER, fail, checks = [] } = {}) {
  const reports = [];
  const projects = [];
  const order = [];
  let asked = 0;
  return {
    reports,
    order,
    projects,
    checks,
    asked: () => asked,
    set server(v) {
      server = v;
    },
    client: () => ({
      async trackerServer() {
        asked++;
        if (fail?.server) throw fail.server;
        return server;
      },
      async tracker() {
        return { server: await this.trackerServer(), projectChecks: checks };
      },
      async reportTrackerProject(r) {
        if (fail?.project) throw fail.project;
        projects.push(r);
      },
      async reportTrackerToken(r) {
        if (fail?.report) {
          const e = fail.report;
          fail.report = null;
          throw e;
        }
        reports.push(r);
        order.push(`token ${r.state}`);
      },
      async setTrackerRecords(on) {
        if (fail?.switch) throw fail.switch;
        order.push(`records ${on}`);
      },
    }),
  };
}

test("T5, H8: the token from the terminal is one line; it is written mode 600 for the recording run alone, never echoed in a refusal", () => {
  assert.equal(tokenFromInput(Buffer.from("abcDEF123-_.~\n")), "abcDEF123-_.~");
  assert.equal(tokenFromInput(Buffer.from("  abcdefgh12\r\n")), "abcdefgh12");
  for (const [input, code] of [
    ["", "TRACKER_TOKEN_EMPTY"],
    ["\n", "TRACKER_TOKEN_EMPTY"],
    ["short\n", "TRACKER_TOKEN_INVALID"],
    ["two words-secret-x\n", "TRACKER_TOKEN_INVALID"],
    ["line-one-secret\nline-two-secret\n", "TRACKER_TOKEN_INVALID"],
    ["토큰토큰토큰토큰토큰\n", "TRACKER_TOKEN_INVALID"],
  ])
    assert.throws(() => tokenFromInput(Buffer.from(input)), (e) => e.code === code && !e.message.includes("secret"), JSON.stringify(input));
  assert.throws(() => tokenFromInput(Buffer.alloc(9000, 0x61)), { code: "TRACKER_TOKEN_INVALID" });

  const root = tempRoot();
  const file = join(root, ".pazmo-office", "tracker-token");
  writeTrackerToken("first-token-123", file);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(readTrackerToken(file), "first-token-123");
  writeTrackerToken("second-token-456", file);
  assert.equal(readTrackerToken(file), "second-token-456", "put in again, it replaces the token");
  assert.deepEqual(readdirSync(join(root, ".pazmo-office")), ["tracker-token"], "no temporary file is left");
});

test("T5: a token check says ok with the tracker user, refused only when the tracker refused the token, missing without one; anything else is no judgment", async () => {
  const root = tempRoot();
  const tokenFile = join(root, "tracker-token");
  const check = (result) => checkTrackerToken({ server: SERVER, tokenFile, claude: SELECTION, record: async () => result });
  assert.deepEqual(await check({ kind: "done", issues: [], skipped: [], user: "alice" }), { state: "missing" }, "no file: no claude");
  put("a-token-123456", tokenFile);
  assert.deepEqual(await check({ kind: "done", issues: [], skipped: [], user: "alice" }), { state: "ok", user: "alice" });
  assert.deepEqual(await check({ kind: "failed", code: "TOKEN_REFUSED", reason: "트래커가 이 토큰을 받지 않습니다." }), { state: "refused" });
  assert.deepEqual(await check({ kind: "failed", code: "NO_TOKEN", reason: "x" }), { state: "missing" });
  assert.deepEqual(await check({ kind: "failed", code: "TRACKER", reason: "트래커가 응답하지 않습니다." }), {
    state: "unchecked",
    code: "TRACKER",
    reason: "트래커가 응답하지 않습니다.",
  });
  assert.equal((await check({ kind: "failed", code: "MCP_UNAVAILABLE", reason: "x" })).state, "unchecked");
});

/** The fake tracker of T2 behind the fake docker and the fake claude, as tests/tracker-record.test.mjs runs them. */
function fakeTracker(root, { mode = "ok", accepts = true, unreachable = false } = {}) {
  const dir = join(root, "docker");
  mkdirSync(join(dir, "containers"), { recursive: true });
  writeFileSync(join(dir, "images"), IMAGE + "\n");
  const binary = join(root, "claude");
  writeFileSync(binary, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(fakeClaude)} ${mode} "$@"\n`, { mode: 0o755 });
  const env = { FAKE_DOCKER_DIR: dir };
  const run = (args) =>
    new Promise((resolve) => {
      const c = spawn(process.execPath, [fakeDocker, ...args], { env: { ...env, PATH: "/usr/bin:/bin" } });
      let stdout = "", stderr = "";
      c.stdout.on("data", (d) => (stdout += d));
      c.stderr.on("data", (d) => (stderr += d));
      c.on("close", (exitCode) => resolve({ exitCode, signal: null, stdout, stderr, timedOut: false, error: null }));
    });
  const docker = { run, client: { command: process.execPath, args: [fakeDocker] }, daemon: "colima-pazmo-office" };
  const serverFor = (token) => ({
    ...SERVER,
    settings: [
      { name: "FAKE_TRACKER_AUTH_VAR", value: "JIRA_PERSONAL_TOKEN" },
      { name: "FAKE_TRACKER_USERS", value: `alice=sha256:${accepts ? sha(token) : "c".repeat(64)}` },
      { name: "FAKE_TRACKER_STATE", value: join(root, "state.json") },
      { name: "FAKE_TRACKER_CALLS", value: join(root, "calls.jsonl") },
      ...(unreachable ? [{ name: "FAKE_TRACKER_UNREACHABLE", value: "1" }] : []),
    ],
  });
  const claude = { binary, sha256: sha(readFileSync(binary)), model: "sonnet" };
  const record = (input) => recordTrackerEvent({ ...input, claude: { ...input.claude, mode: "fixture", env }, docker, timeoutMs: 20000 });
  const files = () =>
    [join(root, "calls.jsonl"), join(root, "state.json"), ...readdirSync(dir).filter((f) => f !== "containers").map((f) => join(dir, f))]
      .filter(existsSync)
      .map((f) => readFileSync(f, "utf8"))
      .join("");
  return { serverFor, claude, record, files };
}

test("E2, E9: tracker login puts the token in the Office data, checks it on the Hub's tracker server through the recording run, tells the Hub the tracker user and prints it, never the token", async () => {
  const root = tempRoot();
  const token = randomBytes(24).toString("hex");
  const fx = fakeTracker(root);
  const h = hub({ server: fx.serverFor(token) });
  const tokenFile = join(root, "secrets", "tracker-token");
  const said = [];
  const login = await trackerLogin(Buffer.from(`${token}\n`), {
    root,
    tokenFile,
    link: () => LINK,
    client: h.client,
    claude: async () => fx.claude,
    record: fx.record,
    say: (line) => said.push(line),
  });
  assert.deepEqual(login, {
    ok: true,
    lines: ["트래커 토큰을 화면에 보이지 않게 이 Mac의 Office 데이터에만 두었습니다.", "작업 기록 연결됨: alice"],
  });
  assert.deepEqual(h.reports, [{ state: "unchecked" }, { state: "ok", user: "alice" }]);
  assert.equal(readTrackerToken(tokenFile), token);
  assert.equal(lstatSync(tokenFile).mode & 0o777, 0o600);
  assert.equal(readTrackerCheck(root).state, "ok", "the Office does not check the same again");
  const everything = [...login.lines, ...said, JSON.stringify(h.reports), readFileSync(trackerCheckPath(root), "utf8"), fx.files()].join("\n");
  assert.equal(everything.includes(token), false, "the token is nowhere but its file");
});

test("E2, easy-tracker-setup E13: a token the tracker refuses says so with the command to put it in again; a tracker that does not answer is no judgment, and the Hub forgets what it held of the old one", async () => {
  const root = tempRoot();
  const token = randomBytes(24).toString("hex");
  const refused = fakeTracker(root, { accepts: false });
  const h = hub({ server: refused.serverFor(token) });
  const tokenFile = join(root, "tracker-token");
  const deps = { root, tokenFile, link: () => LINK, client: h.client, claude: async () => refused.claude, record: refused.record };
  const login = await trackerLogin(Buffer.from(`${token}\n`), deps);
  assert.equal(login.ok, false);
  assert.deepEqual(login.lines.slice(1), ["아직: 트래커가 이 토큰을 받지 않습니다. 다시 넣으세요.", "  ~/.pazmo/bin/pazmo-office tracker login"]);
  assert.deepEqual(h.reports, [{ state: "unchecked" }, { state: "refused" }]);
  assert.equal(login.lines.join("\n").includes(token), false);

  const root2 = tempRoot();
  const down = fakeTracker(root2, { unreachable: true });
  const h2 = hub({ server: down.serverFor(token) });
  const again = await trackerLogin(Buffer.from(token), { ...deps, root: root2, tokenFile: join(root2, "tracker-token"), client: h2.client, claude: async () => down.claude, record: down.record });
  assert.equal(again.ok, false);
  assert.equal(again.lines[1], "토큰을 확인하지 못했습니다: 트래커가 응답하지 않습니다. Office가 나중에 다시 확인합니다.");
  assert.deepEqual(h2.reports, [{ state: "unchecked" }], "records started meanwhile are tried, not skipped for the old one");
  assert.equal(readTrackerCheck(root2).state, "unchecked");
  assert.equal(readTrackerToken(join(root2, "tracker-token")), token, "the token stays");
  // A Hub from before the word refuses it and nothing else changes; one that is out of reach by then: said, checked again soon.
  const retry = async (report, always = false) => {
    const root3 = tempRoot();
    const { client } = hub({ server: down.serverFor(token), fail: { report } });
    const gone = () => ({ ...client(), reportTrackerToken: async () => Promise.reject(report) });
    const answer = await trackerLogin(Buffer.from(token), { ...deps, root: root3, tokenFile: join(root3, "tracker-token"), client: always ? gone : client, record: async () => DOWN });
    return [answer.lines.length, answer.lines.at(-1), readTrackerCheck(root3)?.state];
  };
  assert.deepEqual(await retry(Object.assign(new Error("INVALID"), { status: 400 })), [2, again.lines[1], "unchecked"]);
  assert.deepEqual(await retry(new Error("ECONNRESET")), [2, again.lines[1], "unchecked"], "told after the check when it could not be before");
  assert.deepEqual(await retry(new Error("ECONNRESET"), true), [3, "허브에 토큰이 바뀐 것을 알리지 못했습니다. 다시 실행하세요: ~/.pazmo/bin/pazmo-office tracker login", undefined]);
});

test("easy-tracker-setup E13: the Hub forgets a token that did not work before tracker login checks the new one, so a record started during the check is not skipped; one that worked is held until the check is done", async () => {
  for (const [last, during] of [["refused", ["unchecked"]], ["ok", []]]) {
    const root = tempRoot();
    const tokenFile = join(root, "tracker-token");
    put("old-token-123456", tokenFile);
    writeTrackerCheck(root, { key: trackerCheckKey(SERVER, tokenFile, LINK.macId), at: 1, state: last });
    const h = hub();
    let seen = null;
    const r = await trackerLogin(Buffer.from("a-token-123456"), {
      root, tokenFile, link: () => LINK, client: h.client, claude: async () => SELECTION, claudeMode: { mode: "fixture" },
      record: async () => {
        seen = h.reports.map((x) => x.state);
        return { kind: "done", issues: [], skipped: [], user: "alice" };
      },
    });
    assert.equal(r.ok, true);
    assert.deepEqual([seen, h.reports.at(-1)], [during, { state: "ok", user: "alice" }], last);
  }
});

test("E2, easy-tracker-setup E12: tracker login puts a token in only for the address the Hub names: without a Hub connection, an answer or a tracker nothing changes and it says why; without claude the token is in and checked later", async () => {
  const root = tempRoot();
  const tokenFile = join(root, "tracker-token");
  put("old-token-123456", tokenFile);
  const base = { root, tokenFile, link: () => LINK, claude: async () => SELECTION, record: async () => assert.fail("no check") };
  const input = Buffer.from("a-token-123456\n");
  const run = (o) => trackerLogin(input, { ...base, client: hub().client, ...o });
  for (const [o, said] of [
    [{ link: () => null }, /^이 Mac이 아직 허브에 연결되지 않아 .*토큰을 넣지 않았습니다\. 허브 \/mac의 설치 명령을 실행한 뒤 다시 넣으세요\.$/],
    [{ client: hub({ server: null }).client }, /^허브에 아직 트래커가 연결돼 있지 않습니다\. 토큰을 넣지 않았습니다\. 관리자가 작업 기록 연동 페이지에서 연결하면 다시 넣으세요\.$/],
    [{ client: hub({ fail: { server: Object.assign(new Error("HUB_404"), { status: 404 }) } }).client }, /^허브가 아직 작업 기록을 모르는 버전입니다\. 토큰을 넣지 않았습니다\./],
    [{ client: hub({ fail: { server: Object.assign(new Error("x"), { status: 401 }) } }).client }, /^허브에서 이 Mac 연결이 해제됐습니다\. 토큰을 넣지 않았습니다\./],
    [{ client: hub({ fail: { server: new Error("ECONNREFUSED") } }).client }, /^허브에 닿지 않아 .*토큰을 넣지 않았습니다\./],
  ]) {
    const r = await run(o);
    assert.deepEqual([r.ok, r.lines.length], [false, 1]);
    assert.match(r.lines[0], said);
    assert.equal(readTrackerToken(tokenFile), "old-token-123456", "the one in place stays");
  }
  const h = hub();
  assert.match((await run({ client: h.client, claude: async () => null })).lines[1], /^이 Office의 claude가 준비되지 않아/);
  assert.equal(readTrackerToken(tokenFile), "a-token-123456");
  assert.deepEqual(h.reports, [{ state: "unchecked" }], "E13");
  await assert.rejects(trackerLogin(Buffer.from("\n"), { ...base, client: hub().client }), { code: "TRACKER_TOKEN_EMPTY" });
});

function watch({ h = hub(), record, canCheck = () => true, clock = { now: 1_000_000 }, claude = async () => SELECTION } = {}) {
  const root = tempRoot();
  const tokenFile = join(root, "tracker-token");
  const runs = [];
  const lines = [];
  const w = createTrackerTokenWatch({
    root,
    tokenFile,
    link: () => LINK,
    client: h.client,
    claude,
    canCheck,
    record:
      record ??
      (async (input) => {
        runs.push(input);
        return { kind: "done", issues: [], skipped: [], user: "alice" };
      }),
    log: (line) => lines.push(line),
    now: () => clock.now,
  });
  return { w, h, root, tokenFile, runs, lines, clock };
}

test("T5: the Office tells the Hub a token that is not there without claude, and checks one that is with the Office's claude once, until the server, the token or the time says again", async () => {
  const x = watch();
  assert.deepEqual(await x.w.tick(), { ran: true });
  assert.deepEqual(x.h.reports, [{ state: "missing" }]);
  assert.equal(x.runs.length, 0, "no claude for a token that is not there");
  assert.deepEqual(await x.w.tick(), { ran: false }, "the same again is not checked again");

  put("a-token-123456", x.tokenFile);
  await x.w.tick();
  assert.deepEqual(x.h.reports.at(-1), { state: "ok", user: "alice" });
  assert.equal(x.runs.length, 1);
  assert.deepEqual([x.runs[0].event, x.runs[0].guide, x.runs[0].tokenFile, x.runs[0].server], [{ kind: "whoami" }, null, x.tokenFile, SERVER]);
  assert.deepEqual(x.runs[0].claude, SELECTION);
  assert.deepEqual(await x.w.tick(), { ran: false });

  // The Hub's tracker server changed, not its address: checked again at once.
  x.h.server = { ...SERVER, ref: `localhost/fake-tracker@sha256:${"b".repeat(64)}` };
  await x.w.tick();
  assert.equal(x.runs.length, 2);
  // Otherwise not before TRACKER_CHECK_EVERY_MS.
  x.clock.now += TRACKER_CHECK_EVERY_MS - 1;
  assert.deepEqual(await x.w.tick(), { ran: false });
  x.clock.now += 1;
  await x.w.tick();
  assert.equal(x.runs.length, 3);
  assert.ok(TRACKER_CHECK_EVERY_MS >= 60 * 60_000 && TRACKER_RECHECK_MS >= 60 * 60_000, "never more than hourly");

  // A Hub with no tracker server: nothing is checked or told.
  x.h.server = null;
  x.clock.now += TRACKER_CHECK_EVERY_MS;
  assert.deepEqual(await x.w.tick(), { ran: false });
  assert.equal(x.runs.length, 3);
});

test("T5, H4: a check that could not judge the token tells the Hub nothing and is tried again after an hour; a result the Hub did not take is sent again, not checked again", async () => {
  let answer = { kind: "failed", code: "TRACKER", reason: "트래커가 응답하지 않습니다." };
  const fail = {};
  const runs = [];
  const x = watch({ h: hub({ fail }), record: async (input) => (runs.push(input), answer) });
  put("a-token-123456", x.tokenFile);
  await x.w.tick();
  assert.deepEqual(x.h.reports, []);
  assert.match(x.lines.at(-1), /did not finish \(TRACKER\)/);
  x.clock.now += TRACKER_RECHECK_MS - 1;
  await x.w.tick();
  assert.equal(runs.length, 1);
  x.clock.now += 1;
  // The tracker refuses the token now, and the Hub does not answer the report once.
  answer = { kind: "failed", code: "TOKEN_REFUSED", reason: "트래커가 이 토큰을 받지 않습니다." };
  fail.report = new Error("ECONNRESET");
  await x.w.tick();
  assert.equal(runs.length, 2);
  assert.deepEqual(x.h.reports, []);
  await x.w.tick();
  assert.deepEqual(x.h.reports, [{ state: "refused" }], "sent again");
  assert.equal(runs.length, 2, "never checked again for it");
  assert.equal(readTrackerCheck(x.root).state, "refused");
});

test("T5: a token is checked only when a check may start and claude is ready; a Hub from before the routes is asked again an hour later", async () => {
  let may = false;
  const x = watch({ canCheck: () => may });
  put("a-token-123456", x.tokenFile);
  assert.deepEqual(await x.w.tick(), { ran: false });
  may = true;
  const noClaude = watch({ claude: async () => null });
  put("a-token-123456", noClaude.tokenFile);
  assert.deepEqual(await noClaude.w.tick(), { ran: false });
  assert.deepEqual([x.runs.length, noClaude.runs.length, x.h.reports.length], [0, 0, 0]);
  await x.w.tick();
  assert.equal(x.runs.length, 1);

  const old = hub({ fail: { server: Object.assign(new Error("HUB_404"), { status: 404 }) } });
  const o = watch({ h: old });
  await o.w.tick();
  await o.w.tick();
  assert.equal(old.asked(), 1, "not asked again within the hour");
  o.clock.now += 60 * 60_000;
  await o.w.tick();
  assert.equal(old.asked(), 2);
  assert.equal(o.lines.filter((l) => /does not take tracker token checks/.test(l)).length, 1, "said once");
});

// easy-tracker-setup T3 (E11): the project keys the member saved, looked up by the same watch.
const CHECK = (n, key) => ({ id: `${n}`.repeat(64), key, settings: [{ name: "JIRA_PROJECTS_FILTER", value: key }], guide: `${key} 프로젝트를 찾아봅니다.` });
/** A watch whose token works, with a recording run that answers a look-up with `answer(key)`. */
async function looking(checks, answer, o = {}) {
  const looks = [];
  const x = watch({
    h: hub({ checks, fail: o.fail }),
    canCheck: o.canCheck,
    record: async (input) => {
      if (input.event.kind === "whoami") return { kind: "done", issues: [], skipped: [], user: "alice" };
      looks.push(input);
      return answer(input.event.projectKey);
    },
  });
  if (o.token !== false) put("a-token-123456", x.tokenFile);
  await x.w.tick();
  assert.equal(looks.length, 0, "the token is checked first");
  return { ...x, looks };
}
const DOWN = { kind: "failed", code: "TRACKER", reason: "트래커가 응답하지 않습니다." };

test("easy-tracker-setup T3 E11: with a token that works the Office looks one saved key up a tick, with the settings and the guide it came with, and tells the Hub the name or that there is none", async () => {
  const x = await looking([CHECK(1, "ABC"), CHECK(2, "NOPE")], (key) =>
    key === "ABC" ? { kind: "done", issues: [], skipped: [], projectName: "쿠폰 개편" } : { kind: "failed", code: "PROJECT_MISSING", reason: "없음" },
  );
  assert.deepEqual(await x.w.tick(), { ran: true });
  assert.deepEqual(x.h.projects, [{ id: "1".repeat(64), state: "found", name: "쿠폰 개편" }]);
  const [run] = x.looks;
  assert.deepEqual([run.event, run.guide, run.server], [{ kind: "project_check", projectKey: "ABC" }, "ABC 프로젝트를 찾아봅니다.", { ...SERVER, settings: CHECK(1, "ABC").settings }]);
  x.h.checks.shift(); // the Hub no longer asks about it
  await x.w.tick();
  assert.deepEqual(x.h.projects[1], { id: "2".repeat(64), state: "missing" });
  x.h.checks.shift();
  assert.deepEqual(await x.w.tick(), { ran: false });
  assert.equal(x.looks.length, 2);
});

test("easy-tracker-setup T3 E11: a look-up that decided nothing is not told and is tried again after longer and longer waits, never holding up another key; a key saved meanwhile goes at once", async () => {
  let answer = DOWN;
  const x = await looking([CHECK(1, "ABC"), CHECK(2, "NOPE")], () => answer);
  await x.w.tick();
  await x.w.tick();
  assert.deepEqual(x.looks.map((l) => l.event.projectKey), ["ABC", "NOPE"]);
  assert.deepEqual(await x.w.tick(), { ran: false }, "both wait");
  assert.deepEqual(x.h.projects, []);
  x.h.checks.splice(0, 2, CHECK(3, "ABC"));
  await x.w.tick();
  assert.equal(x.looks.length, 3, "another save of the key is not held by the old one's wait");
  // The waits grow to a day (the token's own check aside).
  const waits = [];
  for (let last = x.clock.now; waits.length < 7; ) {
    x.clock.now += 10 * 60_000;
    const n = x.looks.length;
    await x.w.tick();
    if (x.looks.length > n) (waits.push(Math.round((x.clock.now - last) / TRACKER_RECHECK_MS)), (last = x.clock.now));
  }
  assert.deepEqual(waits, [1, 2, 4, 8, 16, 24, 24]);
  assert.equal(PROJECT_RECHECK_MAX_MS, 24 * TRACKER_RECHECK_MS);
  answer = { kind: "done", issues: [], skipped: [], projectName: "쿠폰" };
  x.clock.now += PROJECT_RECHECK_MAX_MS;
  await x.w.tick(); // the token first
  await x.w.tick();
  assert.deepEqual(x.h.projects, [{ id: "3".repeat(64), state: "found", name: "쿠폰" }]);
});

test("easy-tracker-setup T3 E11: a result that did not reach the Hub is sent again without another look-up; one the Hub will not take is dropped and waits; no token or a busy Office looks nothing up", async () => {
  const fail = { project: new Error("ECONNRESET") };
  const x = await looking([CHECK(1, "ABC")], () => ({ kind: "done", issues: [], skipped: [], projectName: "쿠폰" }), { fail });
  await x.w.tick();
  await x.w.tick();
  assert.equal(x.looks.length, 1);
  fail.project = null;
  await x.w.tick();
  assert.deepEqual([x.h.projects.length, x.looks.length], [1, 1]);

  const refused = { project: Object.assign(new Error("INVALID"), { status: 400 }) };
  const y = await looking([CHECK(1, "ABC")], () => ({ kind: "failed", code: "PROJECT_MISSING", reason: "없음" }), { fail: refused });
  await y.w.tick();
  refused.project = null;
  assert.deepEqual(await y.w.tick(), { ran: false });
  assert.deepEqual([y.h.projects.length, y.looks.length], [0, 1]);

  const none = await looking([CHECK(1, "ABC")], () => assert.fail("no token"), { token: false });
  assert.deepEqual(await none.w.tick(), { ran: false });
  let may = true;
  const busy = await looking([CHECK(1, "ABC")], () => assert.fail("busy"), { canCheck: () => may });
  may = false;
  assert.deepEqual(await busy.w.tick(), { ran: false });
});

// ---- easy-tracker-setup T4 (E3, E4, E8, E9, H1): the token of a person who said yes, `container tracker-login --on` ----

const JIRA = "https://jira.example.com";
const JIRA_SERVER = { ...SERVER, settings: [{ name: "JIRA_URL", value: JIRA }] };
const NEW = "new-token-1234567890";
const OLD = "old-token-0987654321";
/** One yes: `answer` is what the check finds; `old` is a token in place and what its last check said, on `was` (the
 * server and the Mac it was of), `touched` when the file changed after it. */
async function connect(answer, { h = hub({ server: JIRA_SERVER }), old, was = {}, touched = false, address = JIRA, token = NEW, ...o } = {}) {
  const root = tempRoot();
  const tokenFile = join(root, "secrets", "tracker-token");
  if (old) {
    writeTrackerToken(OLD, tokenFile);
    writeTrackerCheck(root, { key: trackerCheckKey(was.server ?? JIRA_SERVER, tokenFile, was.macId ?? LINK.macId), at: 1, state: old });
    if (touched) writeTrackerToken(`${OLD}-other`, tokenFile);
  }
  const checked = [];
  const result = await trackerConnect(
    Buffer.from(`${token}\n`),
    {
      root,
      tokenFile,
      link: () => LINK,
      client: h.client,
      claude: async () => SELECTION,
      record: async (input) => {
        checked.push([readTrackerToken(input.tokenFile), existsSync(tokenFile) ? readTrackerToken(tokenFile) : null, input.server]);
        return answer;
      },
      ...o,
    },
    address === null ? {} : { address },
  );
  const left = existsSync(join(root, "secrets")) ? readdirSync(join(root, "secrets")) : [];
  assert.deepEqual(left.filter((f) => f !== "tracker-token" && f !== basename(agreementPath(tokenFile))), [], "nothing beside the one in place but its address");
  if (token.trim()) assert.equal(JSON.stringify([result, h.reports]).includes(token), false, "the token is never said");
  return { result, checked, h, root, inPlace: readTrackerToken(tokenFile), last: readTrackerCheck(root)?.state };
}
const WORKS = { kind: "done", issues: [], skipped: [], user: "qa-admin" };
const REFUSED = { kind: "failed", code: "TOKEN_REFUSED", reason: "트래커가 이 토큰을 받지 않습니다." };

test("easy-tracker-setup T4 E3: a token that works is checked before it takes its place; the Hub hears it, then 작업 기록 goes on, and the two lines say so", async () => {
  for (const old of [undefined, "ok", "refused"]) {
    const c = await connect(WORKS, { old });
    assert.deepEqual(c.result, { state: "on", lines: ["작업 기록을 켰습니다.", "작업 기록 연결됨: qa-admin"] });
    assert.deepEqual(c.checked, [[NEW, old ? OLD : null, JIRA_SERVER]], "the earlier one was still in place while it was checked");
    assert.deepEqual([c.inPlace, c.last], [NEW, "ok"]);
    assert.deepEqual(c.h.reports, [{ state: "ok", user: "qa-admin" }]);
    assert.deepEqual(c.h.order, ["token ok", "records true"]);
  }
});

test("easy-tracker-setup T4 E8: a token the tracker refuses goes nowhere and turns nothing on; the one in place stays and the Hub hears nothing", async () => {
  for (const old of [undefined, "ok"]) {
    const c = await connect(REFUSED, { old });
    assert.deepEqual(c.result, { state: "refused", lines: [] });
    assert.deepEqual([c.inPlace, c.last], [old ? OLD : null, old]);
    assert.deepEqual(c.h.order, []);
  }
});

test("easy-tracker-setup T4: a tracker that does not answer now keeps the yes: the token and 작업 기록 on, checked later; a token that worked is never replaced by one nobody could check", async () => {
  const later = "토큰을 아직 확인하지 못했습니다: 트래커가 응답하지 않습니다. Office가 나중에 다시 확인합니다.";
  for (const old of [undefined, "refused"]) {
    const c = await connect(DOWN, { old });
    assert.deepEqual(c.result, { state: "on", lines: ["작업 기록을 켰습니다.", later] });
    assert.deepEqual([c.inPlace, c.last], [NEW, "unchecked"]);
    assert.deepEqual([c.h.reports, c.h.order], [[{ state: "unchecked" }], ["token unchecked", "records true"]], "the Hub forgets the old one's state before the switch goes on");
  }
  const kept = await connect(DOWN, { old: "ok" });
  assert.equal(kept.result.lines[1], "토큰을 아직 확인하지 못했습니다: 트래커가 응답하지 않습니다. 이미 있던 토큰을 그대로 쓰고, Office가 나중에 다시 확인합니다.");
  assert.deepEqual([kept.inPlace, kept.last], [OLD, "ok"]);
  assert.deepEqual(kept.h.order, ["records true"], "nothing is told of a token that stays");
  // It worked, but elsewhere: on another address, for another Mac connection, or it was another token.
  for (const o of [{ was: { server: { ...JIRA_SERVER, settings: [{ name: "JIRA_URL", value: "https://jira2.example.com" }] } } }, { was: { macId: "mac-0" } }, { touched: true }]) {
    const c = await connect(DOWN, { old: "ok", ...o });
    assert.deepEqual([c.result.lines[1], c.inPlace, c.last, c.h.order], [later, NEW, "unchecked", ["token unchecked", "records true"]], JSON.stringify(o));
  }
  // A Hub from before the word refuses it, and the yes still stands; one that is out of reach turns nothing on.
  const older = await connect(DOWN, { old: "refused", h: hub({ server: JIRA_SERVER, fail: { report: Object.assign(new Error("INVALID"), { status: 400 }) } }) });
  assert.deepEqual([older.result, older.inPlace, older.h.order], [{ state: "on", lines: ["작업 기록을 켰습니다.", later] }, NEW, ["records true"]]);
  const gone = await connect(DOWN, { old: "refused", h: hub({ server: JIRA_SERVER, fail: { report: new Error("ECONNRESET") } }) });
  assert.deepEqual([gone.result.state, gone.inPlace, gone.h.order], ["failed", NEW, []]);
  const noClaude = await connect(WORKS, { claude: async () => null });
  assert.deepEqual([noClaude.result.state, noClaude.checked, noClaude.inPlace], ["on", [], NEW]);
});

test("easy-tracker-setup T4 E9, H1: a Hub whose tracker is no longer at the address the person said yes to gets no token, and it is checked nowhere", async () => {
  for (const server of [null, { ...JIRA_SERVER, settings: [{ name: "JIRA_URL", value: "https://jira2.example.com" }] }, { ...JIRA_SERVER, settings: [{ name: "JIRA_URL", value: `${JIRA}/jira` }] }, SERVER]) {
    const c = await connect(WORKS, { h: hub({ server }), old: "ok" });
    assert.deepEqual([c.result, c.checked, c.inPlace, c.h.order], [{ state: "moved", lines: [] }, [], OLD, []]);
  }
  // 직접 입력 has no address to hold it to.
  assert.equal((await connect(WORKS, { h: hub({ server: SERVER }), address: null })).result.state, "on");
});

test("easy-tracker-setup T4: what fails before the token is checked changes nothing and says why; a Hub that is gone after it says what is left to do", async () => {
  for (const [o, said] of [
    [{ link: () => null }, /^이 Mac이 아직 허브에 연결되지 않았습니다\. 아무것도 바꾸지 않았습니다\./],
    [{ h: hub({ fail: { server: new Error("ECONNREFUSED") } }) }, /^허브에 닿지 않습니다\. 아무것도 바꾸지 않았습니다\./],
    [{ h: hub({ fail: { server: Object.assign(new Error("x"), { status: 401 }) } }) }, /연결이 해제됐습니다/],
    [{ h: hub({ server: null }), address: null }, /트래커 MCP 서버가 없습니다/],
    [{ token: "two words-secret" }, /^토큰 형식이 아닙니다.* 아무것도 바꾸지 않았습니다\.$/],
    [{ token: " " }, /^토큰을 받지 못했습니다/],
  ]) {
    const c = await connect(WORKS, { old: "ok", ...o });
    assert.equal(c.result.state, "failed", String(said));
    assert.match(c.result.lines.join("\n"), said);
    assert.deepEqual([c.checked, c.inPlace, c.h.order], [[], OLD, []]);
  }
  const off = await connect(WORKS, { h: hub({ server: JIRA_SERVER, fail: { switch: new Error("ECONNRESET") } }) });
  assert.deepEqual([off.result.state, off.inPlace], ["failed", NEW]);
  assert.match(off.result.lines[0], /작업 기록을 켜지 못했습니다\. 다시 실행하세요: ~\/\.pazmo\/bin\/pazmo-office tracker on$/);
  const unheard = await connect(WORKS, { h: hub({ server: JIRA_SERVER, fail: { report: new Error("ECONNRESET") } }) });
  assert.deepEqual(unheard.result, { state: "on", lines: ["작업 기록을 켰습니다.", "작업 기록 연결됨: qa-admin", "허브에 확인 결과를 알리지 못했습니다. Office가 나중에 다시 확인합니다."] });
  assert.equal(unheard.last, undefined, "unrecorded, so that the Office checks it again and tells the Hub");
});

// ---- easy-tracker-setup T6 (E12): the token goes only to the address the person gave it for ----
const JIRA2_SERVER = { ...SERVER, settings: [{ name: "JIRA_URL", value: "https://jira2.example.com" }] };

test("easy-tracker-setup E12: the admin changes the address: the Office starts nothing, tells the Hub once that the token waits, also after a restart, and works again without a question once the old address is back", async () => {
  const x = watch({ h: hub({ server: JIRA_SERVER }) });
  put(OLD, x.tokenFile, JIRA_SERVER);
  assert.equal(x.w.settled(), false, "no record before the Hub's server is known");
  await x.w.tick();
  assert.equal(x.w.settled(), true);
  assert.equal(x.runs.length, 1);

  x.h.server = JIRA2_SERVER;
  assert.deepEqual(await x.w.tick(), { ran: false });
  await x.w.tick();
  assert.deepEqual(x.h.reports, [{ state: "ok", user: "alice" }, { state: "moved" }], "told once");
  const again = createTrackerTokenWatch({ root: x.root, tokenFile: x.tokenFile, link: () => LINK, client: x.h.client, claude: async () => SELECTION, canCheck: () => true, record: async () => assert.fail("not checked"), log() {}, now: () => x.clock.now });
  await again.tick();
  assert.equal(x.h.reports.length, 2, "nor again after a restart");
  assert.equal(x.runs.length, 1, "the token went nowhere");
  assert.equal(readTrackerToken(x.tokenFile), OLD, "it stays");

  x.h.server = JIRA_SERVER;
  await x.w.tick();
  assert.equal(x.runs.length, 2);
  assert.deepEqual(x.h.reports.slice(2), [{ state: "unchecked" }, { state: "ok", user: "alice" }], "the Hub stops asking for an answer before the check, which may not end");
});

test("easy-tracker-setup E12: a Hub from before the word moved refuses it quietly and is told again an hour later; one out of reach at the next look, unless the person has answered by then", async () => {
  const fail = { report: Object.assign(new Error("INVALID"), { status: 400 }) };
  const x = watch({ h: hub({ server: JIRA2_SERVER, fail }) });
  put(OLD, x.tokenFile, JIRA_SERVER);
  await x.w.tick();
  await x.w.tick();
  assert.deepEqual(x.h.reports, [], "not asked again within the hour");
  x.clock.now += 60 * 60_000;
  await x.w.tick();
  assert.deepEqual(x.h.reports, [{ state: "moved" }]);

  const failing = { report: new Error("ECONNRESET") };
  const y = watch({ h: hub({ server: JIRA2_SERVER, fail: failing }) });
  put(OLD, y.tokenFile, JIRA_SERVER);
  await y.w.tick();
  put(NEW, y.tokenFile, JIRA2_SERVER);
  await y.w.tick();
  assert.deepEqual(y.h.reports, [{ state: "ok", user: "alice" }], "the old answer is not sent after the yes");
});

test("easy-tracker-setup E12, H5: a token from before this version goes on without a question where its last check said it works; any other is asked about, and nothing is sent meanwhile", async () => {
  const before = (state, checked = JIRA_SERVER, o = {}) => {
    const x = watch({ h: hub({ server: JIRA_SERVER }) });
    writeTrackerToken(OLD, x.tokenFile);
    if (state) writeTrackerCheck(x.root, { key: trackerCheckKey(checked, x.tokenFile, o.macId ?? LINK.macId), at: x.clock.now - (o.age ?? 1000), state });
    return x;
  };
  for (const age of [1000, 30 * 24 * 60 * 60_000]) {
    const works = before("ok", JIRA_SERVER, { age });
    await works.w.tick();
    assert.ok(agreedTo(works.tokenFile, OLD, JIRA_SERVER), "taken over, however old the check is");
    assert.equal(works.h.reports.some((r) => r.state === "moved"), false);
  }
  // Its last check ended without an answer (the tracker down for a moment): its records work, so nobody is asked.
  const undecided = before("unchecked");
  await undecided.w.tick();
  assert.ok(agreedTo(undecided.tokenFile, OLD, JIRA_SERVER));
  assert.deepEqual(undecided.h.reports, []);
  // The address cannot be kept (a full disk, permissions): the look goes on, and records say why they are not made.
  const unwritable = before("ok");
  chmodSync(unwritable.root, 0o500);
  try {
    await unwritable.w.tick();
  } finally {
    chmodSync(unwritable.root, 0o700);
  }
  assert.deepEqual([unwritable.w.settled(), agreedAddress(unwritable.tokenFile, OLD)], [true, null]);
  const asked = {
    "never checked": before(null),
    "undecided at another address": before("unchecked", JIRA2_SERVER),
    refused: before("refused"),
    "worked at another address": before("ok", JIRA2_SERVER),
    "worked for another connection": before("ok", JIRA_SERVER, { macId: "mac-0" }),
  };
  for (const [what, x] of Object.entries(asked)) {
    await x.w.tick();
    assert.deepEqual([x.runs.length, x.h.reports], [0, [{ state: "moved" }]], what);
    assert.equal(agreedAddress(x.tokenFile, OLD), null, what);
  }
  // Another token than the checked one (put in by an older Office): not taken over.
  const swapped = before("ok");
  writeTrackerToken("another-token-1234567", swapped.tokenFile);
  await swapped.w.tick();
  assert.deepEqual([swapped.runs.length, swapped.h.reports], [0, [{ state: "moved" }]]);
  // An agreement that is there stays, whatever a check said since: an ok for the new address never replaces it.
  const kept = watch({ h: hub({ server: JIRA2_SERVER }) });
  put(OLD, kept.tokenFile, JIRA_SERVER);
  writeTrackerCheck(kept.root, { key: trackerCheckKey(JIRA2_SERVER, kept.tokenFile, LINK.macId), at: kept.clock.now, state: "ok" });
  await kept.w.tick();
  assert.deepEqual([kept.runs.length, kept.h.reports], [0, [{ state: "moved" }]]);
});

test("easy-tracker-setup E12: tokenAgreed says for tracker on and status whether the token may go to the Hub's address now; null when the Hub does not say, has no tracker, or there is no token", async () => {
  const root = tempRoot();
  const tokenFile = join(root, "tracker-token");
  const ask = (o) => tokenAgreed({ root, tokenFile, file: LINK, client: hub(o).client() });
  assert.equal(await ask({ server: JIRA_SERVER }), null);
  put(OLD, tokenFile, JIRA_SERVER);
  assert.equal(await ask({ server: JIRA_SERVER }), true);
  assert.equal(await ask({ server: JIRA2_SERVER }), false);
  assert.equal(await ask({ server: null }), null);
  assert.equal(await ask({ fail: { server: new Error("ECONNREFUSED") } }), null);
});

test("easy-tracker-setup E12: a yes at the new address puts the token in with it, also one that is not checked yet; the token of the old address never stays in its place there", async () => {
  const root = tempRoot();
  const tokenFile = join(root, "tracker-token");
  put(OLD, tokenFile, JIRA_SERVER);
  // The old token was even said to work at the new address (an older Office checked it there): it has no yes for it.
  writeTrackerCheck(root, { key: trackerCheckKey(JIRA2_SERVER, tokenFile, LINK.macId), at: 1, state: "ok" });
  const h = hub({ server: JIRA2_SERVER });
  const seen = [];
  const deps = {
    root, tokenFile, link: () => LINK, claude: async () => SELECTION, claudeMode: { mode: "fixture" },
    client: () => ({ ...h.client(), async setRecordsOn() {} }),
    record: async (input) => {
      const token = readTrackerToken(input.tokenFile);
      seen.push([token, agreedTo(input.tokenFile, token, input.server), readTrackerToken(tokenFile), agreedTo(tokenFile, OLD, JIRA_SERVER)]);
      return DOWN;
    },
  };
  const r = await trackerConnect(Buffer.from(NEW), deps, { address: "https://jira2.example.com" });
  assert.deepEqual(seen, [[NEW, true, OLD, true]], "checked with its own yes, the one in place untouched");
  assert.equal(readTrackerToken(tokenFile), NEW, r.lines.join("\n"));
  assert.ok(agreedTo(tokenFile, NEW, JIRA2_SERVER));
  assert.equal(agreedAddress(tokenFile, OLD), null);
  assert.deepEqual(readdirSync(root).filter((f) => f.startsWith(".tracker-token")), [basename(agreementPath(tokenFile))]);
  // tracker login is no answer to a changed address: nothing changes, and it says where the question is.
  const other = hub({ server: JIRA_SERVER });
  const no = await trackerLogin(Buffer.from(OLD), { ...deps, client: other.client, record: async () => assert.fail("sent nowhere") });
  assert.deepEqual(no, { ok: false, lines: ["토큰을 넣지 않았습니다. 허브의 트래커 주소가 바뀌었습니다. 이어서 기록하려면 터미널에서 ~/.pazmo/bin/pazmo-office tracker on 을 실행하세요."] });
  assert.deepEqual([readTrackerToken(tokenFile), agreedTo(tokenFile, NEW, JIRA2_SERVER), other.reports], [NEW, true, []]);
  // With no token in place it says the address the same way as tracker on: the Hub's at that moment.
  rmSync(tokenFile);
  const l = await trackerLogin(Buffer.from(OLD), { ...deps, client: hub({ server: JIRA_SERVER }).client, record: async () => ({ kind: "done", issues: [], skipped: [], user: "alice" }) });
  assert.equal(l.ok, true);
  assert.deepEqual([agreedTo(tokenFile, OLD, JIRA_SERVER), agreedTo(tokenFile, OLD, JIRA2_SERVER)], [true, false]);
});
