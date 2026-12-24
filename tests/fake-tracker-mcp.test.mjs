// tracker-records-kit-plans T2 (E3-E8 equipment): the fake tracker MCP server the recording run and QA talk to.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { IMAGE } from "../src/runners/container-verifier.ts";
import { TRACKER_PRESETS } from "../src/hub/tracker-presets.ts";

const DIR = fileURLToPath(new URL("./fixtures/fake-tracker-mcp/", import.meta.url));
const SERVER = join(DIR, "server.mjs");
const TOKEN_A = "test-token-a";
const TOKEN_B = "test-token-b";

function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), "fake-tracker-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return { dir, calls: join(dir, "calls.jsonl"), state: join(dir, "state.json") };
}

/** Starts the stdio server like an MCP client would and returns a tool caller. */
async function client(t, env) {
  const child = spawn(process.execPath, [SERVER], { env: { PATH: process.env.PATH, ...env }, stdio: ["pipe", "pipe", "pipe"] });
  t.after(() => child.kill());
  const waiting = new Map();
  let buffer = "";
  const lines = [];
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (d) => {
    buffer += d;
    let at;
    while ((at = buffer.indexOf("\n")) >= 0) {
      const m = JSON.parse(buffer.slice(0, at));
      buffer = buffer.slice(at + 1);
      lines.push(m);
      waiting.get(m.id)?.(m);
    }
  });
  let id = 0;
  const request = (method, params) =>
    new Promise((resolve) => {
      const n = ++id;
      waiting.set(n, resolve);
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: n, method, params }) + "\n");
    });
  const init = await request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "0" } });
  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
  const call = async (name, args = {}) => {
    const m = await request("tools/call", { name, arguments: args });
    if (m.error) return m;
    const text = m.result.content[0].text;
    return m.result.isError ? { isError: true, text } : JSON.parse(text);
  };
  return { init, request, call, lines, child };
}

const users = `user-a=${TOKEN_A},user-b=sha256:${createHash("sha256").update(TOKEN_B).digest("hex")}`;
const base = (s, extra = {}) => ({
  FAKE_TRACKER_AUTH_VAR: "JIRA_PERSONAL_TOKEN",
  FAKE_TRACKER_USERS: users,
  FAKE_TRACKER_CALLS: s.calls,
  FAKE_TRACKER_STATE: s.state,
  ...extra,
});
const callsOf = (s) => readFileSync(s.calls, "utf8").trim().split("\n").map((l) => JSON.parse(l));

test("T2: it speaks MCP over stdio: initialize, tools/list, unknown methods and tools", async (t) => {
  const s = scratch(t);
  const c = await client(t, base(s, { JIRA_PERSONAL_TOKEN: TOKEN_A }));
  assert.equal(c.init.jsonrpc, "2.0");
  assert.equal(c.init.result.protocolVersion, "2025-06-18");
  assert.deepEqual(c.init.result.capabilities, { tools: {} });
  const { result } = await c.request("tools/list", {});
  assert.deepEqual(result.tools.map((x) => x.name), ["whoami", "create_issue", "update_issue", "get_issue", "search_issues", "add_worklog"]);
  assert.deepEqual((await c.request("ping", {})).result, {});
  assert.equal((await c.request("resources/list", {})).error.code, -32601);
  assert.equal((await c.call("delete_issue", { key: "ABC-1" })).error.code, -32602);
  assert.equal(c.lines.length, 5, "notifications get no answer");
});

test("T2 E2: whoami gives the token's user; a wrong or missing token is refused like a tracker would", async (t) => {
  const s = scratch(t);
  assert.deepEqual(await (await client(t, base(s, { JIRA_PERSONAL_TOKEN: TOKEN_A }))).call("whoami"), { accountId: "user-a" });
  assert.deepEqual(await (await client(t, base(s, { JIRA_PERSONAL_TOKEN: TOKEN_B }))).call("whoami"), { accountId: "user-b" }, "a sha256 entry accepts its token");
  const wrong = await (await client(t, base(s, { JIRA_PERSONAL_TOKEN: "not-the-token" }))).call("create_issue", { type: "Story", summary: "x" });
  assert.deepEqual(wrong, { isError: true, text: "401 Unauthorized: the tracker refused this token." });
  const missing = await (await client(t, base(s))).call("whoami");
  assert.match(missing.text, /^401 Unauthorized: .*no token/);
  const other = await (await client(t, base(s, { FAKE_TRACKER_AUTH_VAR: "TRACKER_KEY", TRACKER_KEY: TOKEN_A }))).call("whoami");
  assert.deepEqual(other, { accountId: "user-a" }, "the token's variable name is a setting");
  const log = callsOf(s);
  assert.equal(log.length, 5);
  assert.deepEqual(log.map((l) => l.user), ["user-a", "user-b", null, null, "user-a"]);
  assert.equal(log[2].result, "401 Unauthorized: the tracker refused this token.");
  assert.equal(existsSync(s.state), false, "a refused call changes nothing");
});

test("T2 E3-E5: a Story, Tasks under it, assign/dates/estimate/status, and work logged as the token's user", async (t) => {
  const s = scratch(t);
  const a = await client(t, base(s, { JIRA_PERSONAL_TOKEN: TOKEN_A }));
  const story = await a.call("create_issue", { type: "Story", summary: "쿠폰 개편", description: "하고 싶은 일" });
  assert.equal(story.key, "ABC-1");
  assert.equal(story.status, null, "nobody set a status yet (E7 reads it as empty)");
  const task = await a.call("create_issue", { type: "Task", summary: "be", parent: "ABC-1", estimate: "4h" });
  assert.deepEqual([task.key, task.parent, task.estimate], ["ABC-2", "ABC-1", { seconds: 14400, text: "4h" }]);
  assert.deepEqual((await a.call("get_issue", { key: "ABC-1" })).children, ["ABC-2"]);

  const taken = await a.call("update_issue", { key: "ABC-2", assignee: "user-a", startDate: "2026-12-14", status: "진행 중" });
  assert.deepEqual([taken.assignee, taken.startDate, taken.status], ["user-a", "2026-12-14", "진행 중"]);

  const b = await client(t, base(s, { JIRA_PERSONAL_TOKEN: TOKEN_B }));
  const logged = await b.call("add_worklog", { key: "ABC-2", timeSpent: "1h 30m", started: "2026-12-15" });
  assert.deepEqual([logged.worklog.author, logged.worklog.timeSpentSeconds, logged.worklog.started], ["user-b", 5400, "2026-12-15"]);
  await b.call("update_issue", { key: "ABC-2", endDate: "2026-12-15", status: "완료" });
  const done = await b.call("get_issue", { key: "ABC-2" });
  assert.deepEqual([done.endDate, done.status, done.worklogs.length], ["2026-12-15", "완료", 1]);
  await b.call("update_issue", { key: "ABC-2", assignee: null });
  assert.equal((await b.call("get_issue", { key: "ABC-2" })).assignee, null, "null clears a field");

  const third = await (await client(t, base(s, { JIRA_PERSONAL_TOKEN: TOKEN_A }))).call("create_issue", { type: "Task", summary: "fe", parent: "ABC-1" });
  assert.equal(third.key, "ABC-3", "the state file carries issues and numbering across runs");

  const log = callsOf(s);
  assert.deepEqual(log.map((l) => l.tool), ["create_issue", "create_issue", "get_issue", "update_issue", "add_worklog", "update_issue", "get_issue", "update_issue", "get_issue", "create_issue"]);
  assert.deepEqual(log[3].arguments, { key: "ABC-2", assignee: "user-a", startDate: "2026-12-14", status: "진행 중" });
  assert.equal(log[3].result.status, "진행 중");
  const raw = readFileSync(s.calls, "utf8") + readFileSync(s.state, "utf8");
  assert.ok(!raw.includes(TOKEN_A) && !raw.includes(TOKEN_B), "E9: no token in the calls or state file");
});

test("T2 E9: search_issues finds issues by text in the summary or description, as a rerun looks for its marker; it can be left out", async (t) => {
  const s = scratch(t);
  const a = await client(t, base(s, { JIRA_PERSONAL_TOKEN: TOKEN_A }));
  await a.call("create_issue", { type: "Story", summary: "쿠폰 개편", description: "하고 싶은 일\npazmo:p1" });
  await a.call("create_issue", { type: "Task", summary: "be", parent: "ABC-1", description: "pazmo:p1/s1" });
  await a.call("create_issue", { type: "Story", summary: "다른 기획", description: "pazmo:p2" });
  const found = await a.call("search_issues", { text: "PAZMO:P1" });
  assert.deepEqual(found.issues.map((i) => [i.key, i.description]), [["ABC-1", "하고 싶은 일\npazmo:p1"], ["ABC-2", "pazmo:p1/s1"]]);
  assert.deepEqual(found.issues[0].children, ["ABC-2"]);
  assert.equal(found.total, 2);
  assert.deepEqual((await a.call("search_issues", { text: "없는 글" })).issues, []);
  const blind = await client(t, base(s, { JIRA_PERSONAL_TOKEN: TOKEN_A, FAKE_TRACKER_NO_SEARCH: "1" }));
  assert.deepEqual((await blind.request("tools/list", {})).result.tools.map((x) => x.name), ["whoami", "create_issue", "update_issue", "get_issue", "add_worklog"]);
  assert.equal((await blind.call("search_issues", { text: "pazmo:p1" })).error.code, -32602);
});

test("T2 E8: field errors come back as tool errors and change nothing", async (t) => {
  const s = scratch(t);
  const a = await client(t, base(s, { JIRA_PERSONAL_TOKEN: TOKEN_A, FAKE_TRACKER_PROJECTS: "EEVEE" }));
  await a.call("create_issue", { type: "Story", summary: "s" });
  const refusals = {
    "400 Bad Request: startDate must be a date YYYY-MM-DD": ["update_issue", { key: "ABC-1", startDate: "12/14", status: "완료" }],
    "400 Bad Request: status \"Done\" does not exist": ["update_issue", { key: "ABC-1", status: "Done" }],
    "400 Bad Request: assignee \"nobody\" is not a user": ["update_issue", { key: "ABC-1", assignee: "nobody" }],
    "400 Bad Request: the tracker has no field \"targetStart\"": ["update_issue", { key: "ABC-1", targetStart: "2026-12-14" }],
    "400 Bad Request: estimate must be a duration": ["update_issue", { key: "ABC-1", estimate: "4시간" }],
    "400 Bad Request: timeSpent must be a duration": ["add_worklog", { key: "ABC-1", timeSpent: 3600 }],
    "404 Not Found: issue \"ABC-9\" does not exist": ["create_issue", { type: "Task", summary: "t", parent: "ABC-9" }],
    "404 Not Found: project \"XYZ\" does not exist": ["create_issue", { project: "XYZ", type: "Story", summary: "t" }],
    "400 Bad Request: type must be Story or Task": ["create_issue", { type: "Epic", summary: "t" }],
  };
  for (const [message, [tool, args]] of Object.entries(refusals)) {
    const out = await a.call(tool, args);
    assert.equal(out.isError, true, message);
    assert.ok(out.text.startsWith(message), `${out.text} starts with ${message}`);
  }
  const after = await a.call("get_issue", { key: "ABC-1" });
  assert.deepEqual([after.startDate, after.status, after.worklogs.length], [null, null, 0], "a refused update leaves the issue as it was");
  assert.equal((await a.call("create_issue", { project: "EEVEE", type: "Story", summary: "e" })).key, "EEVEE-1");
  assert.equal((await a.call("create_issue", { type: "Story", summary: "s2" })).key, "ABC-2", "each project numbers its own");
});

test("T2 E6: a seeded issue exists already and new keys continue after it; the prefix is a setting", async (t) => {
  const s = scratch(t);
  const a = await client(t, { ...base(s, { JIRA_PERSONAL_TOKEN: TOKEN_A }), FAKE_TRACKER_STATE: "", FAKE_TRACKER_PREFIX: "EEVEE", FAKE_TRACKER_SEED: "EEVEE-77" });
  const seeded = await a.call("get_issue", { key: "EEVEE-77" });
  assert.deepEqual([seeded.type, seeded.children], ["Story", []]);
  assert.equal((await a.call("create_issue", { type: "Task", summary: "be", parent: "EEVEE-77" })).key, "EEVEE-78");
  assert.deepEqual((await a.call("get_issue", { key: "EEVEE-77" })).children, ["EEVEE-78"], "without a state file one run keeps its issues in memory");
});

test("T2 E8: the unreachable switch (setting or flag file) fails every call without touching the tracker", async (t) => {
  const s = scratch(t);
  const off = await client(t, base(s, { JIRA_PERSONAL_TOKEN: TOKEN_A, FAKE_TRACKER_UNREACHABLE: "1" }));
  assert.match((await off.call("whoami")).text, /^Tracker unreachable: /);
  const flag = join(s.dir, "down");
  const c = await client(t, base(s, { JIRA_PERSONAL_TOKEN: TOKEN_A, FAKE_TRACKER_UNREACHABLE_FILE: flag }));
  assert.equal((await c.call("create_issue", { type: "Story", summary: "s" })).key, "ABC-1");
  writeFileSync(flag, "");
  const down = await c.call("create_issue", { type: "Story", summary: "s" });
  assert.match(down.text, /^Tracker unreachable: /);
  rmSync(flag);
  assert.equal((await c.call("create_issue", { type: "Story", summary: "s" })).key, "ABC-2", "the down call created nothing");
  assert.deepEqual(callsOf(s).map((l) => l.isError), [true, false, true, false]);
});

test("T2: store mode keeps one tracker for stdio servers in throwaway containers; a stopped store is unreachable", async (t) => {
  const s = scratch(t);
  const store = spawn(process.execPath, [SERVER, "serve"], { env: { PATH: process.env.PATH, ...base(s) }, stdio: ["ignore", "pipe", "pipe"] });
  t.after(() => store.kill());
  const port = await new Promise((resolve) => store.stdout.once("data", (d) => resolve(JSON.parse(String(d)).listening)));
  const url = `http://127.0.0.1:${port}`;
  const viaStore = (token) => client(t, { FAKE_TRACKER_AUTH_VAR: "JIRA_PERSONAL_TOKEN", JIRA_PERSONAL_TOKEN: token, FAKE_TRACKER_STORE: url });
  assert.equal((await (await viaStore(TOKEN_A)).call("create_issue", { type: "Story", summary: "s" })).key, "ABC-1");
  assert.deepEqual(await (await viaStore(TOKEN_B)).call("get_issue", { key: "ABC-1" }).then((i) => i.createdBy), "user-a");
  assert.match((await (await viaStore("wrong")).call("whoami")).text, /^401 Unauthorized/);
  const log = callsOf(s);
  assert.deepEqual(log.map((l) => [l.tool, l.user]), [["create_issue", "user-a"], ["get_issue", "user-b"], ["whoami", null]]);
  assert.ok(!readFileSync(s.calls, "utf8").includes("wrong"), "even a refused token is not written");
  const exited = new Promise((resolve) => store.once("exit", resolve));
  store.kill("SIGTERM");
  await exited;
  assert.match((await (await viaStore(TOKEN_A)).call("whoami")).text, /^Tracker unreachable: /);
});

test("T2: the image is built from the task sandbox's pinned node base and runs the same server", () => {
  const dockerfile = readFileSync(join(DIR, "Dockerfile"), "utf8");
  const from = dockerfile.match(/^FROM (\S+)$/m)[1];
  assert.equal(from.replace(/^node:[^@]+@/, "node@"), IMAGE);
  assert.match(dockerfile, /^COPY server\.mjs \/app\/server\.mjs$/m);
  assert.match(dockerfile, /^COPY jira\.mjs jira-tools\.json \/app\/$/m);
  assert.match(dockerfile, /^ENTRYPOINT \["node", "\/app\/server\.mjs"\]$/m);
});

// ---- Jira mode (easy-tracker-setup T2): mcp-atlassian 0.24.10 on a Jira, as the Hub's Jira preset starts it ----

const PLAN = "11111111-2222-4333-8444-555555555555";
const SHARE = "99999999-2222-4333-8444-555555555555";
/** What the Hub's preset gives the server, with the token as the Office passes it; the FAKE_* settings are the image's. */
const jiraEnv = (s, extra = {}) => ({
  ...Object.fromEntries(TRACKER_PRESETS.jira.settings("https://jira.example.com").map((x) => [x.name, x.value])),
  JIRA_PERSONAL_TOKEN: TOKEN_A,
  FAKE_TRACKER_USERS: users,
  FAKE_TRACKER_CALLS: s.calls,
  FAKE_TRACKER_STATE: s.state,
  FAKE_TRACKER_PROJECTS: "XYZ=Other",
  FAKE_TRACKER_SEED: "XYZ-7=Story",
  ...extra,
});
const phrase = (marker) => `project = "ABC" AND description ~ "\\"${marker}\\""`;

test("easy-tracker-setup T2: with the preset's settings it is mcp-atlassian: exactly the tools the preset names, text and structured answers", async (t) => {
  const s = scratch(t);
  const c = await client(t, jiraEnv(s));
  const { result } = await c.request("tools/list", {});
  assert.deepEqual(result.tools.map((x) => x.name).sort(), jiraEnv(s).ENABLED_TOOLS.split(",").sort());
  const me = await c.request("tools/call", { name: "jira_get_user_profile", arguments: { user_identifier: "me" } });
  assert.deepEqual(me.result.structuredContent, { result: me.result.content[0].text });
  assert.equal(JSON.parse(me.result.content[0].text).user.name, "user-a");
  assert.deepEqual(await c.call("jira_delete_issue", { issue_key: "XYZ-7" }), { isError: true, text: "Unknown tool: jira_delete_issue" });
  assert.match((await c.call("jira_get_issue", { key: "XYZ-7" })).text, /^2 validation errors for call\[get_issue\]/);
  // Fewer tools named, fewer there.
  const few = await client(t, jiraEnv(s, { ENABLED_TOOLS: "jira_get_issue" }));
  assert.equal((await few.request("tools/list", {})).result.tools.length, 1);
  assert.match((await few.call("jira_search", { jql: "project = ABC" })).text, /^Unknown tool/);
});

test("easy-tracker-setup T2: a Story and a linked Task: the marker survives the markup, links show only when asked for, each side its own way", async (t) => {
  const s = scratch(t);
  const c = await client(t, jiraEnv(s));
  const story = await c.call("jira_create_issue", { project_key: "ABC", issue_type: "Story", summary: "로그인", description: `**왜** 실패했는지\n\n- a\n\npazmo:${PLAN}` });
  assert.equal(story.message, "Issue created successfully");
  assert.match(story.issue.description, /^\*왜\* 실패했는지\n\* a\n\npazmo:/, "a create answers with Jira's own markup");
  await c.call("jira_create_issue", { project_key: "ABC", issue_type: "Task", summary: "로그인 · web", description: `pazmo:${PLAN}/${SHARE}`, additional_fields: '{"timetracking":{"originalEstimate":"4h"}}' });
  const read = await c.call("jira_get_issue", { issue_key: "ABC-1" });
  assert.match(read.description, new RegExp(`^\\*\\*왜\\*\\* 실패했는지\\n- a\\n\\npazmo:${PLAN}$`));
  // Jira's text search goes by words: the plan's marker finds its Tasks as well, a Task's marker only that Task.
  assert.deepEqual((await c.call("jira_search", { jql: phrase(`pazmo:${PLAN}`) })).issues.map((i) => i.key).sort(), ["ABC-1", "ABC-2"]);
  assert.deepEqual((await c.call("jira_search", { jql: phrase(`pazmo:${PLAN}/${SHARE}`) })).issues.map((i) => i.key), ["ABC-2"]);
  assert.equal((await c.call("jira_search", { jql: phrase("pazmo:22222222-2222-4333-8444-555555555555") })).total, 0);

  await c.call("jira_create_issue_link", { link_type: "Issue split", inward_issue_key: "ABC-1", outward_issue_key: "ABC-2" });
  assert.equal((await c.call("jira_get_issue", { issue_key: "ABC-1" })).issuelinks, undefined, "not among the default fields");
  const [down] = (await c.call("jira_get_issue", { issue_key: "ABC-1", fields: "issuelinks" })).issuelinks;
  const [up] = (await c.call("jira_get_issue", { issue_key: "ABC-2", fields: "issuelinks" })).issuelinks;
  assert.deepEqual([down.type.outward, down.outward_issue.key, down.inward_issue], ["split to", "ABC-2", undefined]);
  assert.deepEqual([up.type.inward, up.inward_issue.key, up.outward_issue], ["split from", "ABC-1", undefined]);
});

test("easy-tracker-setup T2: writes answer as mcp-atlassian does: a refused field is no error, Done is reached through a status in progress, work needs a full time", async (t) => {
  const s = scratch(t);
  const c = await client(t, jiraEnv(s, { FAKE_JIRA_WITHOUT: "issue-split,dates-screen", FAKE_JIRA_RESOLUTION: "required" }));
  await c.call("jira_create_issue", { project_key: "ABC", issue_type: "Task", summary: "t" });
  assert.ok(!(await c.call("jira_get_link_types")).some((l) => l.name === "Issue split"));
  assert.ok((await c.call("jira_search_fields", { keyword: "Target start" })).some((f) => f.id === "customfield_10301"), "the field exists");
  const refused = await c.call("jira_update_issue", { issue_key: "ABC-1", fields: '{"customfield_10301":"2026-12-23"}', return_fields: "summary" });
  assert.deepEqual([refused.message, refused.operations_performed], ["Issue update failed", []]);
  assert.match(refused.operations_failed[0], /customfield_10301' cannot be set\. It is not on the appropriate screen/);
  assert.equal((await c.call("jira_assign_issue", { issue_key: "ABC-1", assignee: "user-a" })).issue.assignee.name, "user-a");
  assert.match((await c.call("jira_transition_issue", { issue_key: "ABC-1", transition_id: "Resolve Issue" })).text, /Transition 'Resolve Issue' not found\. Available options: Start Progress \(21\), Cancel Issue \(51\)/);
  await c.call("jira_transition_issue", { issue_key: "ABC-1", transition_id: "21" });
  assert.match((await c.call("jira_transition_issue", { issue_key: "ABC-1", transition_id: "41" })).text, /Resolution is required/);
  assert.equal((await c.call("jira_transition_issue", { issue_key: "ABC-1", transition_id: "41", fields: '{"resolution":{"name":"Done"}}' })).issue.status.name, "Done");
  assert.match((await c.call("jira_add_worklog", { issue_key: "ABC-1", time_spent: "1h", started: "2026-12-23" })).text, /Error adding worklog: Can not deserialize/);
  await c.call("jira_add_worklog", { issue_key: "ABC-1", time_spent: "1h 5m", started: "2026-12-23T09:00:00.000+0900", comment: `pazmo:${PLAN}/${SHARE}` });
  assert.deepEqual((await c.call("jira_get_worklog", { issue_key: "ABC-1" })).worklogs.map((w) => [w.time_spent, w.started, w.comment, w.author]), [["1h 5m", "2026-12-23 09:00:00+09:00", `pazmo:${PLAN}/${SHARE}`, "user-a"]]);
  const none = await client(t, jiraEnv(scratch(t), { FAKE_JIRA_WITHOUT: "dates" }));
  assert.ok(!(await none.call("jira_search_fields", { keyword: "Target start" })).some((f) => /^Target/.test(f.name)));
  assert.deepEqual(await none.call("jira_get_project_issue_types", { project_key: "NOPE" }), [], "a project that is not there is an empty list, as in the real one");
});

test("easy-tracker-setup T2, E9: JIRA_PROJECTS_FILTER, as the Hub sets it, keeps reads and writes in the named projects", async (t) => {
  const s = scratch(t);
  const within = (...projects) => ({ JIRA_PROJECTS_FILTER: TRACKER_PRESETS.jira.within(projects).value });
  const c = await client(t, jiraEnv(s, within("ABC")));
  const no = /is outside the configured JIRA_PROJECTS_FILTER/;
  assert.match((await c.call("jira_create_issue", { project_key: "XYZ", issue_type: "Task", summary: "x" })).text, no);
  await c.call("jira_create_issue", { project_key: "ABC", issue_type: "Task", summary: "x" });
  for (const [tool, args] of [
    ["jira_get_issue", {}], ["jira_update_issue", { fields: '{"summary":"x"}' }], ["jira_assign_issue", { assignee: "user-a" }],
    ["jira_transition_issue", { transition_id: "21" }], ["jira_add_worklog", { time_spent: "1h" }],
  ])
    assert.match((await c.call(tool, { issue_key: "XYZ-7", ...args })).text, no, tool);
  const link = { link_type: "Relates", inward_issue_key: "XYZ-7", outward_issue_key: "ABC-1" };
  assert.match((await c.call("jira_create_issue_link", link)).text, no);
  assert.equal((await c.call("jira_search", { jql: "project = XYZ" })).total, 0);
  // With the existing issue's project named as well, the plan can be linked to it.
  const both = await client(t, jiraEnv(s, within("ABC", "XYZ")));
  assert.equal((await both.call("jira_create_issue_link", link)).success, true);
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(s.state, "utf8")).issues).sort(), ["ABC-1", "XYZ-7"]);
});

test("easy-tracker-setup T2: a refused token and a Jira that is down, and the store mode with each server's own settings", async (t) => {
  const s = scratch(t);
  const bad = await client(t, jiraEnv(s, { JIRA_PERSONAL_TOKEN: "not-the-token" }));
  const who = await bad.call("jira_get_user_profile", { user_identifier: "me" });
  assert.deepEqual([who.success, /^Authentication failed for Jira API \(401\)/.test(who.error)], [false, true], "the profile tool says so without an error");
  assert.deepEqual(await bad.call("jira_create_issue", { project_key: "ABC", issue_type: "Task", summary: "x" }), { isError: true, text: "Error calling tool 'create_issue': Unauthorized (401)" });
  assert.equal(readFileSync(s.calls, "utf8").includes("not-the-token"), false);
  const down = await client(t, jiraEnv(s, { FAKE_TRACKER_UNREACHABLE: "1" }));
  assert.match((await down.call("jira_search", { jql: "project = ABC" })).text, /timed out/);

  const at = scratch(t);
  const { ENABLED_TOOLS: _tools, JIRA_PERSONAL_TOKEN: _token, ...storeEnv } = jiraEnv(at);
  const store = spawn(process.execPath, [SERVER, "serve"], { env: { PATH: process.env.PATH, ...storeEnv }, stdio: ["ignore", "pipe", "pipe"] });
  t.after(() => store.kill());
  const port = await new Promise((resolve) => store.stdout.once("data", (d) => resolve(JSON.parse(String(d)).listening)));
  const settings = Object.fromEntries(TRACKER_PRESETS.jira.settings("https://jira.example.com").map((x) => [x.name, x.value]));
  const viaStore = (extra = {}) => client(t, { ...settings, JIRA_PERSONAL_TOKEN: TOKEN_B, FAKE_TRACKER_STORE: `http://127.0.0.1:${port}`, ...extra });
  assert.equal((await (await viaStore()).call("jira_create_issue", { project_key: "ABC", issue_type: "Task", summary: "x" })).issue.key, "ABC-1");
  assert.match((await (await viaStore({ JIRA_PROJECTS_FILTER: "XYZ" })).call("jira_get_issue", { issue_key: "ABC-1" })).text, /outside the configured/);
  assert.deepEqual(callsOf(at).map((l) => [l.tool, l.user, l.isError]), [["jira_create_issue", "user-b", false], ["jira_get_issue", "user-b", true]]);
});
