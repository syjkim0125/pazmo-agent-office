import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { packageRoot } from "../src/cli/project.ts";
import { macClient } from "../src/team/mac.ts";
import { trackerKeys, trackerSwitch, TRACKER_TURNED_OFF, TRACKER_TURNED_ON } from "../src/team/tracker-switch.ts";
import { TRACKER_CONNECT_EXIT } from "../src/team/tracker-token.ts";

// tracker-records-kit-plans T9 (S7, E2, E9): the Mac's `tracker on|off|status|guide`, as the Office runs it, and the
// claude guide that uses it.

const HUB = "https://hub.example.com";
const file = { version: 1, hub: HUB, macId: "mac-1", macToken: "m".repeat(43), memberId: "b", memberName: "B" };
const LOGIN = "~/.pazmo/bin/pazmo-office tracker login";
const ROW_OK = { key: "tracker", label: "작업 기록 연결됨", state: "pass", text: "작업 기록 연결됨: alice" };
const ROW_REFUSED = { key: "tracker", label: "작업 기록 연결됨", state: "wait", text: "트래커가 이 토큰을 받지 않습니다. 다시 넣으세요.", command: LOGIN };
const PROJECTS = [
  { id: "p-1", name: "결제", guide: null },
  { id: "p-2", name: "쿠폰 개편", guide: "기획은 프로젝트 ABC의 Story로\r\n상태: 할 일 → 진행 중 → 완료\u0007" },
];

/** A Hub whose tracker-records route answers `view` (after a POST, with the switch as sent); records each call. */
function hub(view, o = {}) {
  const calls = [];
  let state = { ...view };
  const call = async (target, method, path, body) => {
    calls.push([method, path, body]);
    assert.deepEqual(target, { hub: HUB, token: file.macToken }, "the Mac token of this Mac's connection");
    if (o.error) throw o.error;
    assert.equal(path, "/api/mac/tracker-records");
    if (method === "POST") {
      state = { ...state, recordsOn: body.on };
      return { ok: true, ...state };
    }
    return state;
  };
  const deps = { link: () => (o.unlinked ? null : file), client: (f) => macClient(f, call) };
  return { calls, deps };
}
const run = (action, view, o = {}, project) => {
  const h = hub(view, o);
  return { h, lines: trackerSwitch(action, project === undefined ? {} : { project }, h.deps) };
};
const refusal = async (promise) => {
  try {
    await promise;
  } catch (error) {
    return { code: error.code, error: error.message };
  }
  assert.fail("refused");
};

test("tracker-records-kit-plans T9, E2: tracker on turns the member's own switch over this Mac's connection and says 작업 기록을 켰습니다. first, then what still keeps the records from being made", async () => {
  // A hub with a server and a working token: the one line E2 gives, and the row's pass.
  let { h, lines } = run("on", { recordsOn: false, server: true, tracker: ROW_OK, projects: [] });
  assert.deepEqual(await lines, [TRACKER_TURNED_ON, "작업 기록 연결됨: alice"]);
  assert.equal(TRACKER_TURNED_ON, "작업 기록을 켰습니다.");
  assert.deepEqual(h.calls, [["POST", "/api/mac/tracker-records", { on: true }]]);
  // A token the tracker refused: the row's 아직 and the login command under it (never a token).
  ({ lines } = run("on", { recordsOn: false, server: true, tracker: ROW_REFUSED, projects: [] }));
  assert.deepEqual(await lines, [TRACKER_TURNED_ON, "작업 기록 연결됨: 아직: 트래커가 이 토큰을 받지 않습니다. 다시 넣으세요.", `  ${LOGIN}`]);
  // A hub without a server: nobody records until the admin puts one in.
  ({ lines } = run("on", { recordsOn: false, server: false, projects: [] }));
  assert.deepEqual(await lines, [TRACKER_TURNED_ON, "트래커 MCP 서버가 비어 있어 지금은 아무도 기록하지 않습니다. 허브 관리자가 작업 기록 연동 페이지에서 넣으면 기록합니다."]);
});

test("tracker-records-kit-plans T9, E2: tracker off and status say the switch in the 작업 기록 연동 page's words; status changes nothing", async () => {
  let { h, lines } = run("off", { recordsOn: true, server: true, tracker: ROW_OK, projects: [] });
  assert.deepEqual(await lines, [TRACKER_TURNED_OFF, "이제 내 이름으로는 트래커에 아무것도 남지 않습니다."]);
  assert.deepEqual(h.calls, [["POST", "/api/mac/tracker-records", { on: false }]]);
  ({ h, lines } = run("status", { recordsOn: true, server: true, tracker: ROW_OK, projects: [] }));
  assert.deepEqual(await lines, ["작업 기록 켜짐", "작업 기록 연결됨: alice"]);
  assert.deepEqual(h.calls, [["GET", "/api/mac/tracker-records", undefined]], "read only");
  // Off: the token does not matter for this member's records, so it is not said.
  ({ lines } = run("status", { recordsOn: false, server: true, tracker: ROW_REFUSED, projects: [] }));
  assert.deepEqual(await lines, ["작업 기록 꺼짐"]);
  ({ lines } = run("status", { recordsOn: true, server: false, projects: [] }));
  assert.deepEqual(await lines, ["작업 기록 켜짐", "트래커 MCP 서버가 비어 있어 지금은 아무도 기록하지 않습니다. 허브 관리자가 작업 기록 연동 페이지에서 넣으면 기록합니다."]);
});

test("tracker-records-kit-plans T9, E2: tracker guide prints every project's 기록 안내 글, or the one --project names by id or name, read only", async () => {
  const view = { recordsOn: false, server: true, tracker: null, projects: PROJECTS };
  let { h, lines } = run("guide", view);
  const coupons = ["쿠폰 개편 기록 안내 글:", "기획은 프로젝트 ABC의 Story로", "상태: 할 일 → 진행 중 → 완료 "];
  const none = "결제: 기록 안내 글이 없습니다. 이 프로젝트의 일은 기록하지 않습니다. 작업 기록 연동 페이지에서 Jira 프로젝트 키(직접 입력이면 기록 안내 글)를 넣어야 합니다.";
  assert.deepEqual(await lines, [none, "", ...coupons], "line ends kept, a control character made a space");
  assert.deepEqual(h.calls, [["GET", "/api/mac/tracker-records", undefined]]);
  assert.deepEqual(await run("guide", view, {}, "쿠폰 개편").lines, coupons);
  assert.deepEqual(await run("guide", view, {}, "p-1").lines, [none]);
  assert.deepEqual(await run("guide", { ...view, projects: [] }).lines, ["허브에 프로젝트가 없습니다."]);
  assert.deepEqual(await run("guide", { ...view, server: false }, {}, "p-2").lines, [
    ...coupons,
    "",
    "트래커 MCP 서버가 비어 있어 지금은 아무도 기록하지 않습니다. 허브 관리자가 작업 기록 연동 페이지에서 넣으면 기록합니다.",
  ]);
  assert.deepEqual(await refusal(run("guide", view, {}, "배송").lines), {
    code: "TRACKER_PROJECT",
    error: "허브에 프로젝트 배송가 없습니다(프로젝트: 결제, 쿠폰 개편). --project를 고친 뒤 다시 실행하세요.",
  });
  const twins = { ...view, projects: [{ id: "a", name: "결제", guide: null }, { id: "b", name: "결제", guide: null }] };
  assert.deepEqual(await refusal(run("guide", twins, {}, "결제").lines), {
    code: "TRACKER_PROJECT",
    error: "허브에 이름이 결제인 프로젝트가 여럿입니다(id: a, b). --project에 프로젝트 id를 준 뒤 다시 실행하세요.",
  });
  // --project is guide's alone, and nothing is asked of the Hub then.
  const h2 = hub(view);
  assert.equal((await refusal(trackerSwitch("on", { project: "결제" }, h2.deps))).code, "ARGUMENT");
  assert.deepEqual(h2.calls, []);
});

test("easy-tracker-setup T4 E3, E4, E8: tracker setup tells the Mac what there is to ask, changing nothing: none, connected, waiting or open, with the picked tracker's name, address and token page", async () => {
  const address = "https://jira.example.com/jira";
  const connection = { label: "Jira", address, tokenPage: `${address}/secure/ViewProfile.jspa?selectedTab=com.atlassian.pats.pats-plugin:jira-user-personal-access-tokens` };
  const wait = (command) => ({ key: "tracker", label: "작업 기록 연결됨", state: command ? "wait" : "checking", text: "x", ...(command ? { command: LOGIN } : {}) });
  const setup = async (view, tokenInPlace = false) => {
    const h = hub({ recordsOn: false, server: true, projects: [], ...view });
    const lines = await trackerSwitch("setup", {}, { ...h.deps, tokenInPlace: () => tokenInPlace });
    assert.deepEqual(h.calls, [["GET", "/api/mac/tracker-records", undefined]], "read only");
    return lines;
  };
  assert.deepEqual(await setup({ server: false }), ["state=none", "switch=off"]);
  assert.deepEqual(await setup({ tracker: ROW_OK, connection }), ["state=connected", "switch=off", "row=작업 기록 연결됨: alice"]);
  const open = (sw) => ["state=open", `switch=${sw}`, "label=Jira", `address=${address}`, "host=jira.example.com/jira", `page=${connection.tokenPage}`];
  for (const tracker of [wait(true), wait(false), ROW_REFUSED]) assert.deepEqual(await setup({ tracker, connection }), open("off"));
  // Already on with a token nobody could check yet: the Office checks it by itself. Without one, or refused: asked.
  assert.deepEqual(await setup({ recordsOn: true, tracker: wait(false), connection }, true), ["state=waiting", "switch=on"]);
  assert.deepEqual(await setup({ recordsOn: true, tracker: wait(false), connection }), open("on"));
  assert.deepEqual(await setup({ recordsOn: true, tracker: ROW_REFUSED, connection }, true), open("on"));
  // 직접 입력, and a Hub from before it, name no tracker; nor does an answer that is not a plain one.
  assert.deepEqual(await setup({ tracker: wait(true) }), ["state=open", "switch=off"]);
  for (const bad of [{ label: "Ji\nra" }, { label: 'J"$(x)' }, { address: "http://jira.example.com" }, { address: "https://jira.example.com/$(x)" }, { address: "-a" }, { tokenPage: "https://evil.example/" }, { tokenPage: `${address}/ x` }, { tokenPage: null }])
    assert.deepEqual(await setup({ tracker: wait(true), connection: { ...connection, ...bad } }), ["state=open", "switch=off"], JSON.stringify(bad));
});

test("easy-tracker-setup E12: once the address changed, tracker status says E12's sentence and setup asks again, whether the Office or the Hub knows it first; an address that came back is only being checked", async () => {
  const MOVED = "허브의 트래커 주소가 바뀌었습니다. 이어서 기록하려면 터미널에서 ~/.pazmo/bin/pazmo-office tracker on 을 실행하세요.";
  const ROW_MOVED = { key: "tracker", label: "작업 기록 연결됨", state: "wait", text: MOVED };
  const connection = { label: "Jira", address: "https://jira2.example.com", tokenPage: "https://jira2.example.com/x" };
  const go = async (action, tracker, agreed, o = {}) => {
    const h = hub({ recordsOn: true, server: true, tracker, connection, projects: [], ...o });
    return trackerSwitch(action, {}, { ...h.deps, tokenInPlace: () => true, tokenAgreed: async () => agreed });
  };
  for (const [tracker, agreed] of [[ROW_OK, false], [ROW_REFUSED, false], [ROW_MOVED, false], [ROW_MOVED, null]]) {
    assert.deepEqual(await go("status", tracker, agreed), ["작업 기록 켜짐", `작업 기록 연결됨: 아직: ${MOVED}`]);
    const lines = await go("setup", tracker, agreed);
    assert.ok(lines.includes("state=open"), lines.join("|"));
    assert.ok(lines.includes("address=https://jira2.example.com"), "the question names the new address");
  }
  assert.deepEqual(await go("status", ROW_MOVED, true), ["작업 기록 켜짐", "작업 기록 연결됨: 확인 중: Office가 트래커 토큰을 확인하는 중입니다."]);
  assert.ok((await go("setup", ROW_MOVED, true)).includes("state=waiting"));
  for (const agreed of [true, null]) {
    assert.deepEqual(await go("status", ROW_OK, agreed), ["작업 기록 켜짐", "작업 기록 연결됨: alice"]);
    assert.ok((await go("setup", ROW_OK, agreed)).includes("state=connected"), "connected at the present address: nothing to ask (E8)");
  }
});

test("easy-tracker-setup E14: with Jira picked and no address the Mac says the page's words; 직접 입력 keeps its own", async () => {
  const said = async (emptyAddress) => (await run("status", { recordsOn: false, server: false, projects: [], ...(emptyAddress ? { emptyAddress } : {}) }).lines).at(-1);
  const rest = " 비어 있어 지금은 아무도 기록하지 않습니다. 허브 관리자가 작업 기록 연동 페이지에서 넣으면 기록합니다.";
  assert.equal(await said("jira"), `Jira 주소가${rest}`);
  assert.equal(await said(null), `트래커 MCP 서버가${rest}`, "and so does a Hub that does not say which");
  assert.equal(await said("someday"), `트래커 MCP 서버가${rest}`, "nor a tracker this Office does not know");
  assert.ok((await run("guide", { recordsOn: false, server: false, emptyAddress: "jira", projects: [{ id: "p", name: "x", guide: null }] }).lines).includes(`Jira 주소가${rest}`));
});

test("tracker-records-kit-plans T9: a refusal says what to do: not connected, the connection ended, a Hub without the route, a Hub out of reach, an answer it cannot read", async () => {
  const view = { recordsOn: false, server: false, projects: [] };
  assert.equal((await refusal(run("on", view, { unlinked: true }).lines)).code, "MAC_NOT_CONNECTED");
  const http = (status, error, message) => Object.assign(new Error(message), { status, code: error });
  assert.deepEqual(await refusal(run("on", view, { error: http(401, "UNAUTHORIZED", "x") }).lines), {
    code: "MAC_REVOKED",
    error: "허브에서 이 Mac 연결이 해제됐습니다. 허브의 /mac에 있는 설치 명령을 Mac 터미널에서 다시 실행하세요.",
  });
  assert.deepEqual(await refusal(run("on", view, { error: http(404, "NOT_FOUND", "찾을 수 없는 경로입니다.") }).lines), {
    code: "HUB_TOO_OLD",
    error: "허브가 아직 Mac에서 작업 기록 켜고 끄기를 모르는 버전입니다. 허브의 작업 기록 연동 페이지에서 바꾸세요.",
  });
  assert.equal((await refusal(run("guide", view, { error: new Error("HUB_BAD_RESPONSE_404") }).lines)).code, "HUB_TOO_OLD");
  assert.equal((await refusal(run("status", view, { error: new Error("HUB_BAD_RESPONSE_502") }).lines)).code, "HUB_BAD_RESPONSE");
  assert.deepEqual(await refusal(run("off", view, { error: Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }) }).lines), {
    code: "HUB_UNREACHABLE",
    error: `허브(${HUB})에 닿지 않아 아무것도 바꾸지 않았습니다. 네트워크와 VPN을 확인한 뒤 다시 실행하세요.`,
  });
  assert.deepEqual(await refusal(run("on", view, { error: http(400, "INVALID", "on은 true 또는 false여야 합니다.") }).lines), {
    code: "INVALID",
    error: "on은 true 또는 false여야 합니다.",
  });
  // A shape it does not know, and a POST whose switch is not what was sent.
  const odd = { deps: { link: () => file, client: () => macClient(file, async () => ({ recordsOn: "yes" })) } };
  assert.equal((await refusal(trackerSwitch("status", {}, odd.deps))).code, "HUB_BAD_RESPONSE");
  const stuck = { link: () => file, client: () => macClient(file, async () => ({ ok: true, recordsOn: false, server: false, projects: [] })) };
  assert.equal((await refusal(trackerSwitch("on", {}, stuck))).code, "HUB_BAD_RESPONSE");
});

test("easy-tracker-setup T5 E10: tracker key saves one project's key as this Mac's member and says E10's line; tracker projects lists the keys; every refusal comes before a save", async () => {
  const EDITORS = "이 프로젝트의 키는 허브 관리자, 프로젝트를 만든 A, 이 프로젝트에 든 레포의 담당자(C)만 바꿀 수 있습니다.";
  const project = (id, name, more = {}) => ({ id, name, key: "", check: null, may: true, editors: null, ...more });
  const view = { off: null, projects: [project("p-1", "결제", { may: false, editors: EDITORS }), project("p-2", "쿠폰 개편", { key: "OLD", check: "확인됨: 쿠폰" }), project("a", "배송"), project("b", "배송")] };
  const go = (action, o = {}, answer = view, post = (body) => ({ ok: true, key: body.key.toUpperCase() })) => {
    const calls = [];
    const call = async (target, method, path, body) => {
      calls.push([method, path, body]);
      assert.deepEqual(target, { hub: HUB, token: file.macToken });
      const reply = method === "GET" ? answer : post(body);
      if (reply instanceof Error) throw reply;
      return reply;
    };
    return { calls, lines: trackerKeys(action, o, { link: () => file, client: (f) => macClient(f, call) }) };
  };
  const GET = ["GET", "/api/mac/tracker-keys", undefined];
  let r = go("projects");
  assert.deepEqual((await r.lines).map((l) => JSON.parse(l)), [view]);
  assert.deepEqual(r.calls, [GET]);
  for (const named of ["쿠폰 개편", "p-2"]) {
    r = go("key", { project: named, key: "abc" });
    assert.deepEqual(await r.lines, ["저장했습니다: 쿠폰 개편 → ABC"]);
    assert.deepEqual(r.calls, [GET, ["POST", "/api/mac/tracker-keys", { project: "p-2", key: "abc" }]]);
  }

  const refused = async (o, answer) => {
    const x = go("key", o, answer);
    const said = await refusal(x.lines);
    assert.deepEqual(x.calls, [GET], "nothing is saved");
    return said;
  };
  assert.deepEqual(await refused({ project: "결제", key: "ABC" }), { code: "FORBIDDEN", error: EDITORS });
  assert.deepEqual(await refused({ project: "쿠폰", key: "ABC" }), { code: "TRACKER_PROJECT", error: "허브에 프로젝트 쿠폰가 없습니다(프로젝트: 결제, 쿠폰 개편, 배송, 배송). --project를 고친 뒤 다시 실행하세요." });
  assert.match((await refused({ project: "배송", key: "ABC" })).error, /여럿입니다\(id: a, b\)/);
  assert.deepEqual(await refused({ project: "결제", key: "ABC" }, { off: "직접 입력입니다.", projects: [] }), { code: "TRACKER_NO_KEYS", error: "직접 입력입니다." });
  // An Office newer than its Hub, a Hub out of reach before and after the save, the Hub's own refusal, an odd answer.
  const http = (status, code, message) => Object.assign(new Error(message), { status, code });
  for (const old of [http(404, "NOT_FOUND", "찾을 수 없는 경로입니다."), new Error("HUB_BAD_RESPONSE_404")]) {
    const said = await refused({ project: "결제", key: "ABC" }, old);
    assert.equal(said.code, "HUB_TOO_OLD");
    assert.match(said.error, /^허브가 아직 Mac에서 프로젝트 키를 보고 바꾸는 일을 모르는 버전입니다\./);
  }
  const lost = Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" });
  assert.match((await refused({ project: "결제", key: "ABC" }, lost)).error, /아무것도 바꾸지 않았습니다/);
  const after = await refusal(go("key", { project: "p-2", key: "ABC" }, view, () => lost).lines);
  assert.deepEqual([after.code, /저장됐는지는 .*tracker projects 로 보세요/.test(after.error)], ["HUB_UNREACHABLE", true]);
  assert.deepEqual(await refusal(go("key", { project: "p-2", key: "a 1" }, view, () => http(400, "INVALID", "Jira 프로젝트 키는 …")).lines), { code: "INVALID", error: "Jira 프로젝트 키는 …" });
  assert.equal((await refusal(go("projects", {}, { off: null, projects: [{ ...view.projects[0], key: "a b" }] }).lines)).code, "HUB_BAD_RESPONSE");
  for (const [action, o] of [["key", {}], ["key", { project: "p-2" }], ["key", { key: "ABC" }], ["projects", { key: "ABC" }]]) {
    const x = go(action, o);
    assert.equal((await refusal(x.lines)).code, "ARGUMENT");
    assert.deepEqual(x.calls, []);
  }
  assert.equal((await refusal(trackerKeys("projects", {}, { link: () => null }))).code, "MAC_NOT_CONNECTED");
});

test("tracker-records-kit-plans T9: container tracker takes only on, off, status, guide, setup, projects or key, and --project only with guide; container tracker-login only --on, and --address with it (easy-tracker-setup T4)", () => {
  const cli = join(packageRoot, "bin", "pazmo-office.mjs");
  for (const [args, said] of [
    [["container", "tracker"], "container tracker needs an action: on, off, status, guide, setup, projects or key."],
    [["container", "tracker", "login"], "container tracker needs an action: on, off, status, guide, setup, projects or key."],
    [["container", "tracker", "on", "--project", "x"], "container tracker takes only --project, and only with guide."],
    [["container", "tracker", "guide", "--hub", "https://x"], "--hub is not supported by container tracker."],
    [["container", "tracker", "on", "--on"], "--on is not supported by container tracker."],
    [["container", "tracker", "on", "--key", "ABC"], "container tracker takes only --project, and only with guide."],
    [["container", "tracker-login", "--key", "ABC"], "--key is not supported by container tracker-login."],
    [["container", "tracker-login", "--address", "https://jira.example.com"], "container tracker-login takes only --on, and --address <url> with it."],
    [["container", "tracker-login", "--on", "--project", "x"], "container tracker-login takes only --on, and --address <url> with it."],
  ]) {
    const r = spawnSync(process.execPath, [cli, ...args], { encoding: "utf8" });
    assert.equal(r.status, 1, args.join(" "));
    assert.deepEqual(JSON.parse(r.stderr.trim()), { code: "ARGUMENT", error: said }, args.join(" "));
  }
  // What the Mac's command sends gets past the options, to where only the Office image goes on.
  for (const args of [["tracker", "setup"], ["tracker", "projects"], ["tracker", "key", "--project", "결제", "--key", "ABC"], ["tracker-login", "--on"], ["tracker-login", "--on", "--address", "https://jira.example.com"]]) {
    const r = spawnSync(process.execPath, [cli, "container", ...args], { encoding: "utf8", env: { ...process.env, PAZMO_OFFICE_CONTAINER: "" } });
    assert.equal(JSON.parse(r.stderr.trim()).code, "PLATFORM", args.join(" "));
  }
  assert.deepEqual(TRACKER_CONNECT_EXIT, { on: 0, failed: 1, refused: 3, moved: 4 }, "the exit statuses the Mac's command reads (src/hub/installer.ts tracker_connect)");
});

// ---- the claude guide (S7, E2, E9): the hub upload guide's 작업 기록 part, which the plugin's wrapper follows ----

const flat = (text) => text.replace(/\n\s*/g, " ");
const guide = readFileSync(join(packageRoot, "skills", "pazmo-hub-upload", "SKILL.md"), "utf8");
const wrapper = readFileSync(join(packageRoot, "plugins", "pazmo-office", "skills", "pazmo-hub-upload", "SKILL.md"), "utf8");

test("tracker-records-kit-plans T9, S7, E2: the hub upload guide answers 작업 기록 requests with the Mac's tracker commands, in E2's words", () => {
  const description = guide.split("\n")[2];
  for (const ask of ["작업 기록 켜 줘", "작업 기록 켜졌어?", "작업 기록 안내 글 보여 줘", "이 프로젝트 Jira는 ABC로 해 줘", "토큰 넣어 줘", "EEVEE-77에 붙여서 허브에 올려줘"])
    for (const text of [description, wrapper.split("\n")[2]]) assert.ok(text.includes(`"${ask}"`), ask);
  assert.ok(description.length <= 1024, "a skill's description fits");
  const part = flat(guide.slice(guide.indexOf("## 작업 기록"), guide.indexOf("## Never")));
  for (const command of ["tracker on --check", "tracker off", "tracker status", "tracker guide [--project '<project name or id>']", "tracker projects", "tracker key --project '<project id>' --key '<key>'"])
    assert.ok(part.includes(`~/.pazmo/bin/pazmo-office ${command}`), command);
  assert.ok(part.includes("\"작업 기록 켜졌어?\", or any other question about whether it is on or works: run `tracker status`"));
  assert.ok(part.includes("Show what it printed in full and unchanged"));
  assert.ok(part.includes("act only as the member this Mac is connected as"));
});

test("easy-tracker-setup T5 E5, E9, E10, S1: the guide has claude ask before it uses Claude Code's token or saves a project's key, says every answer of --check, and leaves no one stuck on a Mac command older than it", () => {
  const part = flat(guide.slice(guide.indexOf("## 작업 기록"), guide.indexOf("## Never")));
  const never = flat(guide.slice(guide.indexOf("## Never"), guide.indexOf("## Errors")));
  assert.ok(part.includes("Run `tracker on --check` first, never `tracker on`."));
  // The four answers and the refusals are the ones the Mac's command gives.
  const command = readFileSync(join(packageRoot, "src", "hub", "installer.ts"), "utf8");
  for (const next of ["ask", "terminal", "on", "done"]) {
    assert.ok(command.includes(`echo "next=${next}"`), next);
    assert.ok(part.includes(`- \`next=${next}\`:`), next);
  }
  for (const code of ["TRACKER_ADDRESS_CHANGED", "TRACKER_CLAUDE_NONE", "TRACKER_TOKEN_REFUSED"]) assert.ok(command.includes(`refuse ${code} `) && part.includes(`\`${code}\``), code);
  assert.ok(part.includes("ask the person the `say=` sentence, word for word, and end your turn there."));
  assert.ok(part.includes("Only when the person says yes to that very project and key, run `tracker key`"));
  for (const rule of [
    "read one yourself from `~/.claude.json` or anywhere else.",
    "Run `tracker on --from-claude` before the person said yes to the `next=ask` question",
    "Save a project's key before the person said yes to that project and that key.",
  ]) assert.ok(never.includes(rule), rule);
  assert.ok(part.includes("A command that prints `사용법:`"));
  assert.ok(command.includes('echo "사용법: '));
});

test("tracker-records-kit-plans T9, E9: no token in the chat: the guide sends the person to their own terminal, and never records in a tracker beside the Offices", () => {
  const part = flat(guide.slice(guide.indexOf("## 작업 기록"), guide.indexOf("## Never")));
  assert.ok(part.includes("never ask for, accept, repeat, store or use a token in this conversation, and never run `tracker login` yourself."));
  assert.ok(guide.includes("토큰은 채팅으로 받지 않습니다. Mac 터미널에서 아래 명령을 실행해 넣으세요(화면에 보이지 않게 입력받습니다).\n  ~/.pazmo/bin/pazmo-office tracker login\n"));
  const never = flat(guide.slice(guide.indexOf("## Never"), guide.indexOf("## Errors")));
  assert.ok(never.includes("Create, change, comment on or log work on a tracker issue (Jira, Notion, Linear, …) for a Hub plan or its repo shares yourself, also when this conversation has a tracker tool: the Offices record them (작업 기록), and a record of yours would be a second one."));
  // The plugin's wrapper keeps the token out of the chat even when this Mac's Office cannot give the guide.
  assert.ok(flat(wrapper).includes("Ask for, accept or repeat a tracker token in this conversation, also when the guide cannot be read"));
});

test("tracker-records-kit-plans T9, S3, E6: \"<KEY>에 붙여서 허브에 올려줘\" starts the plan with --issue and the key as the PL said it", () => {
  const start = flat(guide.slice(guide.indexOf("## Start a kit plan"), guide.indexOf("## Show the PL's plans")));
  assert.ok(start.includes("Add `--issue '<key>'` only when the PL named an existing tracker issue to attach the plan to (for example \"EEVEE-77에 붙여서 허브에 올려줘\": `--issue 'EEVEE-77'`), the key exactly as the PL said it"));
  assert.ok(start.includes("with the same title, project, `--direct`, `--issue` and text"));
  for (const code of ["PLAN_ISSUE", "TRACKER_OFF"]) assert.ok(guide.includes(`| \`${code}\` |`), code);
});
