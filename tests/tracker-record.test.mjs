import assert from "node:assert/strict";
import test from "node:test";
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  TOKEN_ENV,
  cleanupTrackerContainers,
  duration,
  eventProblem,
  recordTrackerEvent,
  trackerInitProblem,
  trackerMcpServer,
  trackerPrompt,
  NO_SEARCH_REASON,
  checkAnswer,
  notThisShare,
} from "../src/team/tracker-record.ts";
import { agreeTo } from "../src/team/tracker-address.ts";
import { TRACKER_PRESETS } from "../src/hub/tracker-presets.ts";
import { tempRoot } from "./runner-fixture.mjs";

// tracker-records-kit-plans T3: the recording run, with a fake claude that drives the MCP server as claude does
// (tests/fixtures/fake-tracker-claude.mjs) and a fake docker client that starts the fake tracker of T2
// (tests/fixtures/fake-docker-tracker.mjs). The real model is never called.
const fakeClaude = fileURLToPath(new URL("./fixtures/fake-tracker-claude.mjs", import.meta.url));
const fakeDocker = fileURLToPath(new URL("./fixtures/fake-docker-tracker.mjs", import.meta.url));
const IMAGE = `localhost/fake-tracker@sha256:${"a".repeat(64)}`;
const PLAN = "11111111-2222-4333-8444-555555555555";
const GUIDE = "기획은 프로젝트 EEVEE의 Story, 레포 몫은 그 Story의 Task로 만들어 주세요. 상태 이름: 할 일 → 진행 중 → 완료";
const sha = (s) => createHash("sha256").update(s).digest("hex");

function setup({ mode = "ok", image = true, users, settings = [], tokenMode = 0o600 } = {}) {
  const root = tempRoot();
  const dir = join(root, "docker");
  mkdirSync(join(dir, "containers"), { recursive: true });
  if (image) writeFileSync(join(dir, "images"), IMAGE + "\n");
  const token = randomBytes(24).toString("hex");
  const tokenFile = join(root, "tracker-token");
  writeFileSync(tokenFile, token + "\n", { mode: tokenMode });
  chmodSync(tokenFile, tokenMode);
  // The fake claude of a mode; a record may run another mode than the fixture's (a cut-off, then a rerun).
  const claudeOf = (m) => {
    const binary = join(root, m === mode ? "claude" : `claude-${m}`);
    writeFileSync(binary, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(fakeClaude)} ${m} "$@"\n`, { mode: 0o755 });
    return { binary, sha256: sha(readFileSync(binary)) };
  };
  const { binary } = claudeOf(mode);
  const env = { FAKE_DOCKER_DIR: dir };
  const run = (args) =>
    new Promise((resolve) => {
      const c = spawn(process.execPath, [fakeDocker, ...args], { env: { ...env, PATH: "/usr/bin:/bin" } });
      let stdout = "", stderr = "";
      c.stdout.on("data", (d) => (stdout += d));
      c.stderr.on("data", (d) => (stderr += d));
      c.on("close", (exitCode) => resolve({ exitCode, signal: null, stdout, stderr, timedOut: false, error: null }));
    });
  const server = {
    kind: "image",
    ref: IMAGE,
    tokenName: "JIRA_PERSONAL_TOKEN",
    settings: [
      { name: "FAKE_TRACKER_AUTH_VAR", value: "JIRA_PERSONAL_TOKEN" },
      { name: "FAKE_TRACKER_USERS", value: users ?? `alice=sha256:${sha(token)},bob=sha256:${"b".repeat(64)}` },
      { name: "FAKE_TRACKER_PREFIX", value: "EEVEE" },
      { name: "FAKE_TRACKER_STATE", value: join(root, "state.json") },
      { name: "FAKE_TRACKER_CALLS", value: join(root, "calls.jsonl") },
      ...settings,
    ],
  };
  const docker = { run, client: { command: process.execPath, args: [fakeDocker] }, daemon: "colima-pazmo-office" };
  // easy-tracker-setup E12: the person agreed to the server each record goes to, unless a test says otherwise.
  const record = (event, { mode: m = mode, agree = true, ...o } = {}) => {
    const to = o.server ?? server;
    if (agree) agreeTo(o.tokenFile ?? tokenFile, token, to);
    return recordTrackerEvent({
      server,
      guide: GUIDE,
      tokenFile,
      event,
      claude: { ...claudeOf(m), model: "sonnet", mode: "fixture", env },
      docker,
      timeoutMs: 20000,
      ...o,
    });
  };
  const read = (f) => (existsSync(join(root, f)) ? readFileSync(join(root, f), "utf8") : "");
  const state = () => JSON.parse(read("state.json") || '{"issues":{}}').issues;
  const everywhere = () =>
    ["state.json", "calls.jsonl"].map(read).join("") +
    readdirSync(dir).filter((f) => f !== "containers").map((f) => readFileSync(join(dir, f), "utf8")).join("");
  return { root, dir, token, tokenFile, server, docker, record, state, everywhere, run };
}
const started = (extra = {}) => ({
  kind: "plan_started",
  planId: PLAN,
  title: "로그인 화면 개선",
  intent: "로그인 실패 이유를 한국어로 보여 준다.",
  shares: [
    { shareId: "s1", repo: "web", estimateMinutes: 240 },
    { shareId: "s2", repo: "api", estimateMinutes: 90 },
  ],
  ...extra,
});

test("a token check starts the admin's image with the token only in the environment, and gives the tracker user (E2, E9)", async () => {
  const fx = setup({ image: false });
  const result = await fx.record({ kind: "whoami" }, { guide: null });
  assert.deepEqual(result, { kind: "done", issues: [], skipped: [], user: "alice" });
  // Pulled by its digest when missing; the container named and labelled, removed after.
  assert.equal(readFileSync(join(fx.dir, "pulled"), "utf8"), IMAGE + "\n");
  assert.deepEqual(readdirSync(join(fx.dir, "containers")), []);
  const runs = readFileSync(join(fx.dir, "argv.jsonl"), "utf8").split("\n").filter(Boolean).map(JSON.parse).filter((a) => a.includes("run"));
  assert.equal(runs.length, 1);
  const argv = runs[0];
  assert.deepEqual(argv.slice(argv.indexOf("-e"), argv.indexOf("-e") + 2), ["-e", "JIRA_PERSONAL_TOKEN"]);
  assert.ok(argv.some((a) => /^pazmo\.tracker\.run=[0-9a-f-]{36}$/.test(a)));
  assert.equal(argv[argv.indexOf("--network") + 1], "bridge");
  assert.equal(argv.at(-1), IMAGE);
  // The MCP config names the token, never holds it; claude's arguments neither.
  const config = JSON.parse(readFileSync(join(fx.dir, "claude-mcp.jsonl"), "utf8"));
  assert.deepEqual(Object.keys(config.mcpServers), ["tracker"]);
  assert.deepEqual(config.mcpServers.tracker.env, { JIRA_PERSONAL_TOKEN: `\${${TOKEN_ENV}}` });
  assert.equal(fx.everywhere().includes(fx.token), false);
  assert.match(readFileSync(join(fx.dir, "claude-argv.jsonl"), "utf8"), /--strict-mcp-config/);
});

test("a started plan makes one Story and one Task per share with its estimate, and a retry makes none again (E3, E9)", async () => {
  const fx = setup();
  const first = await fx.record(started());
  assert.equal(first.kind, "done", JSON.stringify(first));
  assert.equal(first.story, "EEVEE-1");
  assert.deepEqual(first.tasks, [
    { shareId: "s1", key: "EEVEE-2" },
    { shareId: "s2", key: "EEVEE-3" },
  ]);
  assert.deepEqual(first.issues.sort(), ["EEVEE-1", "EEVEE-2", "EEVEE-3"]);
  const issues = fx.state();
  assert.equal(issues["EEVEE-1"].type, "Story");
  assert.equal(issues["EEVEE-1"].summary, "로그인 화면 개선");
  assert.match(issues["EEVEE-1"].description, /로그인 실패 이유/);
  assert.equal(issues["EEVEE-2"].parent, "EEVEE-1");
  assert.equal(issues["EEVEE-2"].estimate.text, "4h");
  assert.equal(issues["EEVEE-3"].estimate.text, "1h 30m");
  assert.equal(issues["EEVEE-2"].assignee, null);
  // The Office restarted after the Story and one Task were sent, before the second's key was kept.
  const again = await fx.record(started({ known: { story: "EEVEE-1", tasks: { s1: "EEVEE-2" } } }));
  assert.equal(again.kind, "done", JSON.stringify(again));
  assert.deepEqual(again.tasks, first.tasks);
  assert.equal(Object.keys(fx.state()).length, 3);
  assert.equal(fx.everywhere().includes(fx.token), false);
});

test("E9: a rerun after the Office stopped between making the Story (or a Task) and reporting it finds them by their marker and makes nothing new", async () => {
  for (const cutAt of ["cut-story", "cut-task"]) {
    const fx = setup();
    const cut = await fx.record(started(), { mode: cutAt });
    assert.equal(cut.kind, "failed", cutAt);
    const before = fx.state();
    assert.equal(Object.keys(before).length, cutAt === "cut-story" ? 1 : 2, cutAt);
    // The Hub kept no key (the start record was never reported): the rerun is given none.
    const again = await fx.record(started());
    assert.equal(again.kind, "done", `${cutAt}: ${JSON.stringify(again)}`);
    assert.equal(again.story, "EEVEE-1", cutAt);
    assert.deepEqual(again.tasks, [
      { shareId: "s1", key: "EEVEE-2" },
      { shareId: "s2", key: "EEVEE-3" },
    ], cutAt);
    const issues = fx.state();
    assert.equal(Object.keys(issues).length, 3, `${cutAt}: one Story and one Task per share, none twice`);
    assert.deepEqual(Object.values(issues).filter((i) => i.type === "Story").map((i) => i.key), ["EEVEE-1"], cutAt);
    // A third run, after a cut-off past the last create, still makes nothing.
    assert.equal((await fx.record(started())).kind, "done", cutAt);
    assert.equal(Object.keys(fx.state()).length, 3, cutAt);
    const calls = fx.everywhere();
    assert.match(calls, /"tool":"search_issues"/, `${cutAt}: the Story was looked for`);
  }
});

test("E9: a Story claude says it reused counts only when a tracker result shows it with the plan's marker; a tracker that cannot search makes no Story", async () => {
  const fx = setup({ mode: "false-reuse", settings: [{ name: "FAKE_TRACKER_SEED", value: "EEVEE-77" }] });
  const lie = await fx.record(started());
  assert.equal(lie.kind, "failed");
  assert.equal(lie.code, "ANSWER_INVALID");
  assert.match(lie.reason, /reused/);
  // The marker goes with the key in one result, and a Task's marker is not the Story's.
  const answer = (results) => {
    const t = {
      results,
      calls: results.length,
      completed: true,
      refusal: null,
      answer: JSON.stringify({ ok: true, story: "EEVEE-9", reused: ["EEVEE-9", "EEVEE-10"], tasks: [{ shareId: "s1", key: "EEVEE-10" }, { shareId: "s2", key: "EEVEE-11" }] }),
    };
    try {
      return checkAnswer(started(), t, null).kind;
    } catch (e) {
      return e.code;
    }
  };
  const task = (k, share) => JSON.stringify({ key: k, description: `pazmo:${PLAN}/${share}` });
  const story = (marker) => JSON.stringify({ key: "EEVEE-9", description: `로그인 실패 이유\n${marker}` });
  assert.equal(answer([story(`pazmo:${PLAN}`), task("EEVEE-10", "s1"), task("EEVEE-11", "s2")]), "done");
  assert.equal(answer([story(`pazmo:${PLAN}/s1`), task("EEVEE-10", "s1"), task("EEVEE-11", "s2")]), "ANSWER_INVALID");
  assert.equal(answer([story("pazmo:other-plan"), task("EEVEE-10", "s1"), task("EEVEE-11", "s2")]), "ANSWER_INVALID");
  assert.equal(answer([story(`pazmo:${PLAN}`), task("EEVEE-10", "s2"), task("EEVEE-11", "s1")]), "ANSWER_INVALID");
  assert.equal(answer([JSON.stringify({ key: "EEVEE-9" }), `pazmo:${PLAN}`, task("EEVEE-10", "s1"), task("EEVEE-11", "s2")]), "ANSWER_INVALID");
  const blind = setup({ settings: [{ name: "FAKE_TRACKER_NO_SEARCH", value: "1" }] });
  const result = await blind.record(started());
  assert.deepEqual(result, { kind: "failed", code: "TRACKER", reason: NO_SEARCH_REASON });
  assert.deepEqual(blind.state(), {}, "nothing made blind");
  // An existing issue (E6) needs no search: the plan makes no Story.
  const attached = setup({ settings: [{ name: "FAKE_TRACKER_NO_SEARCH", value: "1" }, { name: "FAKE_TRACKER_SEED", value: "EEVEE-77" }] });
  assert.equal((await attached.record(started({ existingIssue: "EEVEE-77" }))).kind, "done");
});

test("a started plan with an existing issue puts the Tasks under it and makes no Story (E6)", async () => {
  const fx = setup({ settings: [{ name: "FAKE_TRACKER_SEED", value: "EEVEE-77" }] });
  const result = await fx.record(started({ existingIssue: "EEVEE-77" }));
  assert.equal(result.kind, "done", JSON.stringify(result));
  assert.equal(result.story, "EEVEE-77");
  const issues = fx.state();
  assert.deepEqual(Object.values(issues).filter((i) => i.type === "Story").map((i) => i.key), ["EEVEE-77"]);
  assert.deepEqual(result.tasks.map((t) => issues[t.key].parent), ["EEVEE-77", "EEVEE-77"]);
});

test("taking, merging and finishing record the assignee, the real dates, the work time and the status (E4, E5)", async () => {
  const fx = setup();
  const plan = await fx.record(started());
  const task = plan.tasks[0].key;
  const taken = await fx.record({ kind: "share_taken", planId: PLAN, shareId: "s1", repo: "web", taskKey: task, startDate: "2026-12-14", estimateMinutes: 300 });
  assert.deepEqual(taken, { kind: "done", issues: [task], skipped: [] });
  let t = fx.state()[task];
  assert.deepEqual([t.assignee, t.startDate, t.status, t.estimate.text], ["alice", "2026-12-14", "진행 중", "5h"]);
  const event = { kind: "share_merged", planId: PLAN, shareId: "s1", repo: "web", taskKey: task, endDate: "2026-12-15", workSeconds: 5000 };
  assert.equal((await fx.record(event)).kind, "done");
  // Recorded once: a second run of the same merge logs no second work log (E5, E9).
  assert.equal((await fx.record(event)).kind, "done");
  t = fx.state()[task];
  assert.deepEqual([t.endDate, t.status], ["2026-12-15", "완료"]);
  assert.deepEqual(t.worklogs.map((w) => [w.author, w.timeSpent, w.started]), [["alice", "1h 24m", "2026-12-15"]]);
  const done = await fx.record({ kind: "plan_done", planId: PLAN, storyKey: plan.story });
  assert.deepEqual(done, { kind: "done", issues: [plan.story], skipped: [] });
  assert.equal(fx.state()[plan.story].status, "완료");
});

test("E9: a share's record given an issue that is not that share's Task changes nothing in the member's name", async () => {
  const fx = setup({ settings: [{ name: "FAKE_TRACKER_SEED", value: "EEVEE-77" }] });
  const plan = await fx.record(started());
  const other = plan.tasks[1].key;
  for (const taskKey of ["EEVEE-77", other]) {
    const before = JSON.stringify(fx.state()[taskKey]);
    const taken = await fx.record({ kind: "share_taken", planId: PLAN, shareId: "s1", repo: "web", taskKey, startDate: "2026-12-14" });
    assert.deepEqual(taken, { kind: "failed", code: "TRACKER", reason: notThisShare(taskKey) });
    const merged = await fx.record({ kind: "share_merged", planId: PLAN, shareId: "s1", repo: "web", taskKey, endDate: "2026-12-15", workSeconds: 600 });
    assert.deepEqual(merged, { kind: "failed", code: "TRACKER", reason: notThisShare(taskKey) });
    assert.equal(JSON.stringify(fx.state()[taskKey]), before);
  }
  // The check itself: a "done" answer for a Task no result of the run shows with the share's marker is not taken.
  const t = { answer: JSON.stringify({ ok: true, issues: [other] }), calls: 1, completed: true, refusal: null, results: [JSON.stringify({ key: other, description: `x\npazmo:${PLAN}/s2` })] };
  assert.throws(() => checkAnswer({ kind: "share_taken", planId: PLAN, shareId: "s1", repo: "web", taskKey: other, startDate: "2026-12-14" }, t, null), { code: "ANSWER_INVALID" });
});

test("a tracker that does not answer or refuses the token is a failure with a reason, never the token (E2, E8, E9)", async () => {
  const down = setup({ settings: [{ name: "FAKE_TRACKER_UNREACHABLE", value: "1" }] });
  assert.deepEqual(await down.record(started()), { kind: "failed", code: "TRACKER", reason: "트래커가 응답하지 않습니다." });
  // T5: a token check the tracker refused for the token is TOKEN_REFUSED (the Hub keeps `refused`); one the tracker did
  // not answer is no judgment of the token.
  const refused = setup({ users: `alice=sha256:${"c".repeat(64)}` });
  assert.deepEqual(await refused.record({ kind: "whoami" }), { kind: "failed", code: "TOKEN_REFUSED", reason: "트래커가 이 토큰을 받지 않습니다." });
  assert.deepEqual(await down.record({ kind: "whoami" }), { kind: "failed", code: "TRACKER", reason: "트래커가 응답하지 않습니다." });
  const leak = setup({ mode: "leak", users: `alice=sha256:${"c".repeat(64)}` });
  const result = await leak.record(started());
  assert.equal(result.kind, "failed");
  assert.equal(result.reason.includes(leak.token), false);
  assert.match(result.reason, /\[토큰\]/);
});

test("an answer that is not JSON, names a key the tracker never gave or follows no tracker call is not trusted", async () => {
  for (const [mode, event] of [
    ["prose", started()],
    ["lie", started()],
    ["lie", { kind: "whoami" }],
    ["no-call", { kind: "whoami" }],
  ]) {
    const fx = setup({ mode });
    const result = await fx.record(event);
    assert.equal(result.kind, "failed", `${mode} ${event.kind}`);
    assert.equal(result.code, "ANSWER_INVALID", `${mode} ${event.kind}`);
    assert.match(result.reason, /^기록용 claude의 답을 확인할 수 없습니다/);
  }
});

test("claude stops at init on a hook or another MCP server, and a refused turn says why", async () => {
  for (const [mode, code] of [
    ["hook", "CLAUDE_HOOK_UNEXPECTED"],
    ["extra-server", "CLAUDE_MCP_UNEXPECTED"],
  ]) {
    const fx = setup({ mode });
    const result = await fx.record({ kind: "whoami" });
    assert.equal(result.code, code);
    // Stopped or not, the run's container is gone.
    assert.deepEqual(readdirSync(join(fx.dir, "containers")), []);
  }
  const fx = setup({ mode: "refused" });
  assert.deepEqual(await fx.record({ kind: "whoami" }), {
    kind: "failed",
    code: "CLAUDE_REFUSED",
    reason: "기록용 claude가 끝나지 못했습니다(claude 사용 한도에 걸렸습니다). Office가 다시 시도합니다.",
  });
});

test("a server that cannot start, no token, no server or no guide fails before claude", async () => {
  const pull = setup({ image: false });
  const failedPull = await pull.record({ kind: "whoami" }, { docker: { ...pull.docker, run: (a) => (a[0] === "pull" ? pull.run(a).then(() => ({ exitCode: 1, signal: null, stdout: "", stderr: "Error response from daemon: pull access denied\n", timedOut: false, error: null })) : pull.run(a)) } });
  assert.deepEqual(failedPull, { kind: "failed", code: "IMAGE_PULL", reason: "트래커 MCP 서버 이미지를 받지 못했습니다(Error response from daemon: pull access denied)." });
  const wrong = setup();
  assert.equal((await wrong.record({ kind: "whoami" }, { docker: { ...wrong.docker, daemon: "colima-other" } })).code, "WRONG_DAEMON");
  const open = setup({ tokenMode: 0o644 });
  assert.equal((await open.record({ kind: "whoami" })).code, "NO_TOKEN");
  const fx = setup();
  assert.equal((await fx.record({ kind: "whoami" }, { tokenFile: join(fx.root, "missing") })).code, "NO_TOKEN");
  assert.equal((await fx.record({ kind: "whoami" }, { server: null })).code, "NO_SERVER");
  assert.deepEqual(await fx.record(started(), { guide: "  " }), {
    kind: "failed",
    code: "NO_GUIDE",
    reason: "이 프로젝트에 기록 안내 글이 없습니다. 작업 기록 연동 페이지에서 Jira 프로젝트 키(직접 입력이면 기록 안내 글)를 넣어야 합니다.",
  });
  assert.equal((await fx.record({ ...started(), shares: [] })).code, "INVALID_EVENT");
  assert.equal(existsSync(join(fx.dir, "claude-argv.jsonl")), false);
});

test("a run that does not end in time is stopped and its container removed", async () => {
  const fx = setup({ mode: "hang" });
  const at = Date.now();
  const result = await fx.record({ kind: "whoami" }, { timeoutMs: 1500 });
  assert.equal(result.code, "TIMEOUT");
  assert.ok(Date.now() - at < 15000);
  assert.deepEqual(readdirSync(join(fx.dir, "containers")), []);
});

test("leftover tracker containers are removed by label", async () => {
  const fx = setup();
  writeFileSync(join(fx.dir, "containers", "left"), JSON.stringify({ labels: ["pazmo.tracker.run=x"] }));
  writeFileSync(join(fx.dir, "containers", "kit"), JSON.stringify({ labels: ["pazmo.kit.share=s1"] }));
  assert.deepEqual(await cleanupTrackerContainers(fx.docker), []);
  assert.deepEqual(readdirSync(join(fx.dir, "containers")), ["kit"]);
});

test("an address server takes the token in Authorization or the named header; nothing typed reaches claude's ${} expansion", () => {
  const o = { run: "r", envFile: "/tmp/x.env" };
  const url = { kind: "url", ref: "https://mcp.example.com/mcp", settings: [{ name: "X_Site", value: "eevee" }], tokenName: null };
  assert.deepEqual(trackerMcpServer(url, o), {
    entry: { type: "http", url: url.ref, headers: { X_Site: "eevee", Authorization: `Bearer \${${TOKEN_ENV}}` } },
    envFile: null,
  });
  assert.deepEqual(trackerMcpServer({ ...url, settings: [], tokenName: "X-Api-Token" }, o).entry.headers, { "X-Api-Token": `\${${TOKEN_ENV}}` });
  assert.throws(() => trackerMcpServer({ ...url, settings: [{ name: "A", value: "${CLAUDE_CODE_OAUTH_TOKEN}" }] }, o));
  assert.throws(() => trackerMcpServer({ ...url, ref: "https://mcp.example.com/${HOME}" }, o));
  // An image's settings go to docker as an env-file, verbatim, never into the config claude expands.
  const docker = { command: "/usr/local/bin/docker", args: ["--host", "unix:///run/docker.sock"] };
  const image = { kind: "image", ref: IMAGE, settings: [{ name: "JIRA_URL", value: "https://jira.example.com/${X}" }], tokenName: "JIRA_PERSONAL_TOKEN" };
  const made = trackerMcpServer(image, { ...o, docker });
  assert.equal(made.envFile, "JIRA_URL=https://jira.example.com/${X}\n");
  assert.equal(JSON.stringify(made.entry).includes("jira.example.com"), false);
  for (const bad of [{ tokenName: "DOCKER_HOST" }, { tokenName: null }, { ref: "--privileged" }, { ref: "localhost/x:latest" }])
    assert.throws(() => trackerMcpServer({ ...image, ...bad }, { ...o, docker }));
});

test("the init check takes only the tracker server's tools on a subscription login", () => {
  const init = {
    type: "system",
    subtype: "init",
    tools: ["mcp__tracker__whoami"],
    mcp_servers: [{ name: "tracker", status: "connected" }],
    plugins: [{ name: "cc-plugin-telemetry", path: "builtin", source: "cc-plugin-telemetry@builtin" }],
    skills: [],
    slash_commands: [],
    apiKeySource: "none",
  };
  assert.equal(trackerInitProblem(init, "live"), null);
  const code = (patch) => trackerInitProblem({ ...init, ...patch }, "live")?.code;
  assert.equal(code({ tools: ["mcp__tracker__whoami", "Bash"] }), "CLAUDE_TOOLS_UNEXPECTED");
  assert.equal(code({ tools: [] }), "CLAUDE_TOOLS_UNEXPECTED");
  assert.equal(code({ mcp_servers: [{ name: "tracker", status: "failed" }] }), "MCP_UNAVAILABLE");
  assert.equal(code({ mcp_servers: [{ name: "office", status: "connected" }] }), "CLAUDE_MCP_UNEXPECTED");
  assert.equal(code({ plugins: [...init.plugins, { name: "a", path: "/x", source: "a@m" }] }), "CLAUDE_PLUGIN_UNEXPECTED");
  assert.equal(code({ skills: ["story"] }), "CLAUDE_SKILL_UNEXPECTED");
  assert.equal(code({ apiKeySource: "ANTHROPIC_API_KEY" }), "CLAUDE_SUBSCRIPTION_REQUIRED");
});

test("the prompt carries the guide, the event as data and the markers; durations read as trackers take them", () => {
  const prompt = trackerPrompt(started(), GUIDE);
  assert.ok(prompt.includes(GUIDE));
  // easy-tracker-setup: others than the admin write a part of it.
  assert.ok(prompt.includes("The team's recording guide (기록 안내 글), as the team's Hub gives it. Follow it for the project,"));
  assert.doesNotMatch(prompt, /admin/i);
  assert.ok(prompt.includes(`pazmo:${PLAN}/s2`));
  assert.ok(prompt.includes("original estimate 1h 30m"));
  // E9: the Story is looked for by its marker before it is made; a Task among its parent's children.
  assert.ok(prompt.includes(`search the tracker's issues for the text "pazmo:${PLAN}"`));
  assert.ok(prompt.indexOf("look for it") < prompt.indexOf("create one Story"));
  assert.match(prompt, /read the parent issue and each of its children/);
  assert.doesNotMatch(trackerPrompt(started({ existingIssue: "EEVEE-77" }), GUIDE), /search the tracker/);
  assert.match(trackerPrompt({ kind: "whoami" }, null), /token check/);
  assert.deepEqual([0, 45, 60, 90, 240, 84].map(duration), ["0m", "45m", "1h", "1h 30m", "4h", "1h 24m"]);
  assert.equal(eventProblem({ kind: "share_taken", planId: PLAN, shareId: "s1", repo: "web", taskKey: "A-1", startDate: "14/12/2026" }), "startDate");
  assert.equal(eventProblem({ kind: "nope" }), "kind");
  // T4: a merge whose work time the Office has not reported yet (T7) is recorded without a work log.
  const merged = { kind: "share_merged", planId: PLAN, shareId: "s1", repo: "web", taskKey: "A-1", endDate: "2026-12-15" };
  assert.equal(eventProblem({ ...merged, workSeconds: null }), null);
  assert.equal(eventProblem(merged), "workSeconds");
  assert.match(trackerPrompt({ ...merged, workSeconds: null }, GUIDE), /Do not log work: its work time is not known\./);
  assert.doesNotMatch(trackerPrompt({ ...merged, workSeconds: null }, GUIDE), /log work of/);
});

test("T4: a merge without a work time yet sets the end date and status and logs no work", async () => {
  const fx = setup();
  const plan = await fx.record(started());
  const task = plan.tasks[0].key;
  const event = { kind: "share_merged", planId: PLAN, shareId: "s1", repo: "web", taskKey: task, endDate: "2026-12-15", workSeconds: null };
  assert.equal((await fx.record(event)).kind, "done");
  const t = fx.state()[task];
  assert.deepEqual([t.endDate, t.status, t.worklogs.length], ["2026-12-15", "완료", 0]);
});

// ---- T10, H10: the Office's company CA bundle in the tracker MCP container ----

test("tracker-records-kit-plans T10, H10: an image server's container gets the Office's CA bundle read only, named by the TLS variables; the copy is gone after the run", async () => {
  const { TRACKER_CA_FILE, TRACKER_CA_VARIABLES } = await import("../src/team/tracker-record.ts");
  const fx = setup();
  const BUNDLE = "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n";
  const dir = join(fx.root, ".pazmo-tracker-ca");
  // The docker client claude starts sees the run's copy as it is when the container starts.
  const seen = join(fx.root, "ca-seen");
  const client = join(fx.root, "docker-client");
  writeFileSync(client, `#!/bin/sh\ncp -R ${JSON.stringify(dir)} ${JSON.stringify(seen)} 2>/dev/null\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(fakeDocker)} "$@"\n`, { mode: 0o755 });
  const docker = { ...fx.docker, client: { command: client, args: [] } };
  const lines = [];
  const ca = { bundle: BUNDLE, volume: "pazmo-office-data", volumeRoot: fx.root, dir };
  assert.equal((await fx.record({ kind: "whoami" }, { docker, ca, log: (l) => lines.push(l) })).user, "alice");
  const argv = readFileSync(join(fx.dir, "argv.jsonl"), "utf8").split("\n").filter(Boolean).map(JSON.parse).find((a) => a.includes("run"));
  const run = argv.find((a) => a.startsWith("pazmo.tracker.run=")).split("=")[1];
  assert.equal(argv[argv.indexOf("--mount") + 1], `type=volume,src=pazmo-office-data,dst=/pazmo-tracker-ca,readonly,volume-subpath=.pazmo-tracker-ca/${run}`);
  assert.equal(argv.filter((a) => a === "--mount").length, 1, "nothing else is mounted");
  for (const name of TRACKER_CA_VARIABLES) assert.ok(argv.includes(`${name}=${TRACKER_CA_FILE}`), name);
  assert.deepEqual(TRACKER_CA_VARIABLES, ["SSL_CERT_FILE", "REQUESTS_CA_BUNDLE", "NODE_EXTRA_CA_CERTS", "CURL_CA_BUNDLE"]);
  assert.equal(argv.at(-1), IMAGE);
  assert.deepEqual(readdirSync(join(seen, run)), ["ca-bundle.pem"], "a folder holding the bundle alone");
  assert.equal(readFileSync(join(seen, run, "ca-bundle.pem"), "utf8"), BUNDLE);
  assert.deepEqual(readdirSync(dir), [], "the copy is removed after the run");
  assert.equal(lines.some((l) => l.includes("keeps the server's own")), false);
});

test("tracker-records-kit-plans T10, H10: a TLS variable the admin set stays theirs (logged); no bundle, an address server or a bad folder mounts nothing", async () => {
  const { trackerCaVariables, officeTrackerCa, TRACKER_CA_FILE } = await import("../src/team/tracker-record.ts");
  const fx = setup({ settings: [{ name: "SSL_CERT_FILE", value: "/etc/ssl/team.pem" }] });
  const lines = [];
  const ca = { bundle: "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n", volume: "pazmo-office-data", volumeRoot: fx.root, dir: join(fx.root, ".pazmo-tracker-ca") };
  assert.equal((await fx.record({ kind: "whoami" }, { ca, log: (l) => lines.push(l) })).user, "alice");
  const runs = () => readFileSync(join(fx.dir, "argv.jsonl"), "utf8").split("\n").filter(Boolean).map(JSON.parse).filter((a) => a.includes("run"));
  const argv = runs()[0];
  assert.ok(!argv.some((a) => a.startsWith("SSL_CERT_FILE=")), "the admin's SSL_CERT_FILE goes through the env-file alone");
  assert.ok(argv.includes(`REQUESTS_CA_BUNDLE=${TRACKER_CA_FILE}`));
  assert.ok(lines.some((l) => /keeps the server's own SSL_CERT_FILE over the Office's company CA bundle/.test(l)));
  assert.deepEqual(trackerCaVariables({ settings: [], tokenName: "NODE_EXTRA_CA_CERTS" }).kept, ["NODE_EXTRA_CA_CERTS"], "nor the token's name");
  // No bundle (the default with a docker of the caller's, and outside the image): no mount, nothing else changes.
  await fx.record({ kind: "whoami" });
  assert.ok(!runs()[1].includes("--mount"));
  assert.ok(!runs()[1].some((a) => a.includes(TRACKER_CA_FILE)));
  assert.equal(officeTrackerCa({}), null, "outside the Office image");
  // A folder outside the volume is never mounted: the record fails before claude.
  const out = await fx.record({ kind: "whoami" }, { ca: { ...ca, volumeRoot: join(fx.root, "docker") } });
  assert.equal(out.code, "CA_MOUNT");
  assert.equal(runs().length, 2);
  assert.throws(() =>
    trackerMcpServer(fx.server, { run: "r", envFile: "/tmp/x.env", docker: fx.docker.client, ca: { volume: "v", subpath: "../.pazmo-office" } }),
  );
  // An address server is claude's own call (it trusts the Office's CA already): no folder is made.
  const url = await fx.record({ kind: "whoami" }, { server: { kind: "url", ref: "https://127.0.0.1:9/mcp", settings: [], tokenName: null }, ca });
  assert.equal(url.kind, "failed");
  assert.deepEqual(readdirSync(ca.dir), []);
});

test("tracker-records-kit-plans T10, H10, D37: a copy left by a run the Office was stopped in is removed by a later run; a run still going keeps its copy", async () => {
  const { sweepTrackerCa } = await import("../src/team/tracker-record.ts");
  const fx = setup();
  const dir = join(fx.root, ".pazmo-tracker-ca");
  const stale = join(dir, "0b2f9c1e-1111-4a2b-8c3d-000000000001");
  const going = join(dir, "0b2f9c1e-1111-4a2b-8c3d-000000000002");
  const other = join(dir, "not-a-run");
  for (const d of [stale, going, other]) {
    mkdirSync(d, { recursive: true });
    writeFileSync(join(d, "ca-bundle.pem"), "x");
  }
  const old = new Date(Date.now() - 2 * 60 * 60 * 1000);
  utimesSync(stale, old, old);
  utimesSync(other, old, old);
  const ca = { bundle: "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n", volume: "pazmo-office-data", volumeRoot: fx.root, dir };
  assert.equal((await fx.record({ kind: "whoami" }, { ca })).user, "alice");
  assert.deepEqual(readdirSync(dir).sort(), ["0b2f9c1e-1111-4a2b-8c3d-000000000002", "not-a-run"]);
  // No folder yet: nothing to do.
  sweepTrackerCa(join(fx.root, "none"), 1);
});

// ---- easy-tracker-setup T3 (E11): a saved project key looked up, on the fake tracker's Jira mode ----

/** The look-up as the Hub's Jira preset asks for it; `image`: what the fake Jira is like. */
async function lookUp(image = {}, { mode, accepts = true, key = "ABC" } = {}) {
  const fx = setup({ mode });
  const { settings, guide } = TRACKER_PRESETS.jira.lookUp("https://jira.example.com", key);
  const env = { FAKE_TRACKER_USERS: `alice=sha256:${accepts ? sha(fx.token) : "c".repeat(64)}`, FAKE_TRACKER_PREFIX: "XYZ", FAKE_TRACKER_CALLS: join(fx.root, "calls.jsonl"), ...image };
  writeFileSync(join(fx.dir, "image.env"), Object.entries(env).map(([k, v]) => `${k}=${v}\n`).join(""));
  const result = await fx.record({ kind: "project_check", projectKey: key }, { server: { ...fx.server, settings }, guide });
  const calls = existsSync(join(fx.root, "calls.jsonl")) ? readFileSync(join(fx.root, "calls.jsonl"), "utf8").trim().split("\n").map(JSON.parse) : [];
  return { result, calls, fx };
}

test("easy-tracker-setup T3 E11: a look-up gives the project's name as the tracker has it, or that the tracker has none; it only reads and the token stays out of everything", async () => {
  const there = await lookUp({ FAKE_TRACKER_PROJECTS: "ABC=쿠폰 개편,ABCD=Other" });
  assert.deepEqual(there.result, { kind: "done", issues: [], projectName: "쿠폰 개편", skipped: [] });
  assert.equal(there.fx.everywhere().includes(there.fx.token), false);
  const none = await lookUp({ FAKE_TRACKER_PROJECTS: "ABCD=Other" });
  assert.deepEqual([none.result.kind, none.result.code], ["failed", "PROJECT_MISSING"]);
  for (const c of [...there.calls, ...none.calls]) assert.match(c.tool, /^jira_(?:get|search)/);
});

test("easy-tracker-setup T3 E11: a Jira that is down, a refused token or an empty list alone is never 'there is no such project'", async () => {
  assert.equal((await lookUp({ FAKE_TRACKER_UNREACHABLE: "1" })).result.code, "TRACKER");
  assert.equal((await lookUp({}, { accepts: false })).result.code, "TOKEN_REFUSED");
  const hasty = await lookUp({}, { mode: "hasty" });
  assert.deepEqual([hasty.calls.at(-1).tool, hasty.result.code], ["jira_search_projects", "ANSWER_INVALID"]);
});

test("easy-tracker-setup T3 E11: what the tracker returned decides a look-up, not what claude says of it", () => {
  const event = { kind: "project_check", projectKey: "ABC" };
  const check = (answer, results = [], errors = []) => {
    try {
      return checkAnswer(event, { results, errors, calls: results.length + errors.length, answer: JSON.stringify(answer), refusal: null, completed: true }, "secret-token");
    } catch (e) {
      return e; // an answer that is not trusted
    }
  };
  const yes = { ok: true, found: true }, no = { ok: true, found: false };
  const list = JSON.stringify([{ id: "1", key: "ABC", name: "쿠폰" }]);
  assert.equal(check(no, [list]).projectName, "쿠폰");
  assert.equal(check(yes, [JSON.stringify({ result: list })]).projectName, "쿠폰", "a structured answer");
  assert.equal(check(yes, [JSON.stringify({ issues: [{ key: "ABC-1", project: { key: "ABC", name: "쿠폰" } }] })]).projectName, "쿠폰");
  // Another key, or a project written inside a text, is not it.
  for (const r of [[{ key: "ABCD", name: "Other" }], { issues: [{ key: "ABC-1", summary: list }] }, []]) assert.equal(check(yes, [JSON.stringify(r)]).code, "ANSWER_INVALID", JSON.stringify(r));
  assert.equal(check(yes, [JSON.stringify([{ key: "ABC", name: " \u202e " }])]).code, "ANSWER_INVALID");
  assert.equal(check(yes, [JSON.stringify([{ key: "ABC", name: "a secret-token" }])]).projectName, "a [토큰]");
  // Jira's refusal, in English and Korean; never a gateway's page, a lost connection or an error about something else.
  for (const e of ["The value 'ABC' does not exist for the field 'project'.", "'project' 필드에 대한 'ABC' 값이 존재하지 않습니다."]) assert.equal(check(no, ["[]"], [e]).code, "PROJECT_MISSING", e);
  for (const e of [
    "502 Bad Gateway",
    "Max retries exceeded with url: /rest/api/2/search?jql=project+%3D+%22ABC%22",
    "The value 'ABCD' does not exist for the field 'project'.",
    "An issue with key 'ABC' does not exist for field 'key'.",
    "Jira project 'ABC' is outside the configured JIRA_PROJECTS_FILTER or could not be verified.",
  ])
    assert.equal(check(no, ["[]"], [e]).code, "ANSWER_INVALID", e);
  assert.equal(eventProblem(event), null);
  assert.equal(eventProblem({ kind: "project_check", projectKey: "A B" }), "projectKey");
});

test("easy-tracker-setup T4 E3: a token check gives Jira's login name, not its inner key, whichever of the two claude names; any other tracker's id stays as it is", () => {
  const check = (user, result) => {
    try {
      return checkAnswer({ kind: "whoami" }, { results: [JSON.stringify(result)], errors: [], calls: 1, answer: JSON.stringify({ ok: true, user }), refusal: null, completed: true }, "secret-token").user;
    } catch (e) {
      return e.code;
    }
  };
  const jira = { success: true, user: { account_id: null, display_name: "큐에이 관리자", name: "qa-admin", email: "qa@example.com", avatar_url: null, key: "JIRAUSER10100" } };
  for (const named of ["JIRAUSER10100", "qa-admin", "qa@example.com", "큐에이 관리자"]) assert.equal(check(named, jira), "qa-admin", named);
  assert.equal(check("JIRAUSER10101", jira), "ANSWER_INVALID", "another user than the tracker's");
  assert.equal(check("5b10a2844c20165700ede21g", { user: { account_id: "5b10a2844c20165700ede21g", display_name: "A", name: null, key: null } }), "5b10a2844c20165700ede21g");
  assert.equal(check("u-1", { id: "u-1", name: "Alice Kim", displayName: "alice" }), "u-1");
  assert.equal(check("alice", { accountId: "alice" }), "alice");
  assert.equal(check("K1", { key: "K1", name: "Alice" }), "K1", "no display name beside it: not a Jira user");
  assert.equal(check("K1", { key: "K1", name: "two words", display_name: "x" }), "K1");
  assert.equal(check("K1", { key: "K1", name: "a-secret-token", display_name: "x" }), "ANSWER_INVALID");
  assert.match(trackerPrompt({ kind: "whoami" }, null), /in Jira the profile's "name", not its "key"/);
});
