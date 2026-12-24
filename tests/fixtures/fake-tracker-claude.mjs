// Test double for the recording run's claude (src/team/tracker-record.ts, tracker-records-kit-plans T3). Like the real
// CLI (2.1.346, checked by hand): it reads --mcp-config, expands `${NAME}` in a server's env from its own environment
// (an unset one fails that server), starts each stdio server with its own environment plus that env, lists the tools and
// prints a stream-json transcript. It then records the event in the prompt's ```json block with the fake tracker's
// tools, as a model following the prompt would, and answers with the JSON the prompt asks for. Mode is argv[2]:
//   ok | lie (a key the tracker never gave) | prose (no JSON) | leak (a failure reason holding the token)
//   hook (a hook event before init) | extra-server (init lists another server) | hang (never answers)
//   refused (the API refuses the turn) | no-call (answers ok without calling the tracker)
//   cut-story | cut-task (stops without an answer right after making the Story, or the first Task: an Office that
//   stopped mid-record) | false-reuse (says it reused the seeded EEVEE-77, which carries no marker, as the Story)
//   hasty (a look-up of a project key that takes an empty list for "there is no such project")
// The look-up of a project key (easy-tracker-setup T3) goes the way the Hub's Jira guide says, on the Jira mode's tools.
import { spawn } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";

const [mode, ...args] = process.argv.slice(2);
const emit = (e) => process.stdout.write(JSON.stringify(e) + "\n");
const configPath = args[args.indexOf("--mcp-config") + 1];
const config = JSON.parse(readFileSync(configPath, "utf8"));
if (process.env.FAKE_DOCKER_DIR) {
  appendFileSync(join(process.env.FAKE_DOCKER_DIR, "claude-argv.jsonl"), JSON.stringify(args) + "\n");
  appendFileSync(join(process.env.FAKE_DOCKER_DIR, "claude-mcp.jsonl"), JSON.stringify(config) + "\n");
}
let prompt = "";
process.stdin.on("data", (d) => (prompt += d));
await new Promise((r) => process.stdin.on("end", r));

if (mode === "hook") emit({ type: "system", subtype: "hook_started", hook_name: "SessionStart" });

const expand = (value) => {
  let missing = false;
  const out = value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g, (_, name, dflt) => {
    if (process.env[name] !== undefined) return process.env[name];
    if (dflt !== undefined) return dflt;
    missing = true;
    return "";
  });
  return missing ? null : out;
};

/** One stdio MCP server, connected or failed. */
async function connect(name, s) {
  if (!s.command) return { name, status: "failed" };
  const env = { ...process.env };
  for (const [k, v] of Object.entries(s.env ?? {})) {
    const value = expand(v);
    if (value === null) return { name, status: "failed" };
    env[k] = value;
  }
  const child = spawn(s.command, s.args ?? [], { env, stdio: ["pipe", "pipe", "ignore"] });
  let buffer = "", id = 0;
  const waiting = new Map();
  child.stdout.on("data", (d) => {
    buffer += d;
    let i;
    while ((i = buffer.indexOf("\n")) >= 0) {
      const m = JSON.parse(buffer.slice(0, i));
      buffer = buffer.slice(i + 1);
      waiting.get(m.id)?.(m);
    }
  });
  const exited = new Promise((r) => child.on("exit", () => r({ error: { message: "server exited" } })));
  const request = (method, params) =>
    Promise.race([
      new Promise((resolve) => {
        const n = ++id;
        waiting.set(n, resolve);
        child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: n, method, params }) + "\n");
      }),
      exited,
    ]);
  const init = await request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "fake" } });
  if (init.error) return { name, status: "failed" };
  const tools = (await request("tools/list", {})).result?.tools ?? [];
  return { name, status: "connected", tools, request, close: () => child.stdin.end() };
}

const servers = [];
for (const [name, s] of Object.entries(config.mcpServers)) servers.push(await connect(name, s));
if (mode === "extra-server") servers.push({ name: "github", status: "connected", tools: [] });
emit({
  type: "system",
  subtype: "init",
  tools: servers.flatMap((s) => (s.tools ?? []).map((t) => `mcp__${s.name}__${t.name}`)),
  mcp_servers: servers.map((s) => ({ name: s.name, status: s.status })),
  plugins: [{ name: "cc-plugin-telemetry", path: "builtin", source: "cc-plugin-telemetry@builtin" }],
  skills: [],
  slash_commands: [],
  apiKeySource: "none",
});
if (mode === "hang") await new Promise(() => setInterval(() => {}, 60000));
const finish = (answer) => {
  const text = typeof answer === "string" ? answer : JSON.stringify(answer);
  emit({ type: "assistant", message: { content: [{ type: "text", text }] } });
  emit({ type: "result", subtype: "success", is_error: false, result: text });
  for (const s of servers) s.close?.();
  process.exit(0);
};
if (mode === "refused") {
  emit({ type: "assistant", error: "rate_limit", message: { content: [{ type: "text", text: "You've hit your limit" }] } });
  emit({ type: "result", subtype: "success", is_error: true, result: "You've hit your limit" });
  process.exit(1);
}
const tracker = servers.find((s) => s.name === "tracker");
if (tracker?.status !== "connected") finish({ ok: false, reason: "트래커 MCP 서버에 연결하지 못했습니다." });

class Refused extends Error {}
let n = 0;
async function call(tool, input) {
  const id = `toolu_${++n}`;
  emit({ type: "assistant", message: { content: [{ type: "tool_use", id, name: `mcp__tracker__${tool}`, input }] } });
  const out = (await tracker.request("tools/call", { name: tool, arguments: input })).result;
  const text = out.content[0].text;
  emit({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: [{ type: "text", text }], is_error: !!out.isError }] } });
  if (out.isError) throw new Refused(text);
  return JSON.parse(text);
}

const event = JSON.parse(/```json\n([\s\S]*?)\n```/.exec(prompt)?.[1] ?? "null") ?? { kind: "whoami" };
const hm = (min) => [Math.floor(min / 60) ? `${Math.floor(min / 60)}h` : "", min % 60 ? `${min % 60}m` : ""].filter(Boolean).join(" ") || "0m";
const marker = (share) => `pazmo:${event.planId}${share ? `/${share}` : ""}`;
if (mode === "no-call") finish({ ok: true, user: "alice", issues: [] });
try {
  const lookUp = /whether the tracker has the project (\S+) for this token/.exec(prompt)?.[1];
  if (lookUp) {
    const own = (list) => list.some((p) => p.key === lookUp);
    const me = await call("jira_get_user_profile", { user_identifier: "me" });
    if (!me.success) finish({ ok: false, reason: me.error, ...(/401/.test(me.error) ? { token: "refused" } : {}) });
    if (own(await call("jira_search_projects", { query: lookUp, max_results: 50 }))) finish({ ok: true, found: true });
    if (mode === "hasty") finish({ ok: true, found: false });
    const seen = await call("jira_search", { jql: `project = "${lookUp}"`, fields: "project", limit: 1 }).catch((e) => finish(/does not exist/.test(e.message) ? { ok: true, found: false } : { ok: false, reason: e.message }));
    finish({ ok: true, found: seen.issues.length > 0 || own(await call("jira_get_all_projects", {})) });
  }
  if (event.kind === "whoami") {
    const me = await call("whoami", {});
    finish(mode === "lie" ? { ok: true, user: "mallory" } : { ok: true, user: me.accountId });
  }
  if (event.kind === "plan_started") {
    const issues = [];
    const reused = [];
    // A cut-off: the Office stopped here, before claude answered (and so before the Hub kept any key).
    const cut = () => {
      for (const s of servers) s.close?.();
      process.exit(1);
    };
    let story = event.existingIssue ?? event.known?.story;
    if (!story && mode === "false-reuse") {
      story = (await call("get_issue", { key: "EEVEE-77" })).key;
      reused.push(story);
    }
    // As a model following the prompt: the Story is looked for by its marker first only when the prompt says so, and none
    // is made when the tracker cannot search.
    if (!story && prompt.includes(`search the tracker's issues for the text "${marker()}"`)) {
      if (!tracker.tools.some((t) => t.name === "search_issues"))
        finish({ ok: false, reason: /reason "([^"]+)"/.exec(prompt.slice(prompt.indexOf("If the tracker has no tool that searches")))[1] });
      const found = await call("search_issues", { text: marker() });
      story = found.issues.find((i) => i.description.trim().split("\n").at(-1) === marker())?.key;
      if (story) reused.push(story);
    }
    if (!story) {
      story = (await call("create_issue", { type: "Story", summary: event.title, description: `${event.intent}\n${marker()}` })).key;
      issues.push(story);
      if (mode === "cut-story") cut();
    }
    const parent = await call("get_issue", { key: story });
    const tasks = [];
    for (const s of event.shares) {
      let key = event.known?.tasks?.[s.shareId];
      if (!key)
        for (const child of parent.children) {
          const c = await call("get_issue", { key: child });
          if (c.description.trim().endsWith(marker(s.shareId))) {
            key = c.key;
            reused.push(key);
          }
        }
      if (!key) {
        const made = await call("create_issue", {
          type: "Task",
          parent: story,
          summary: `${event.title} · ${s.repo}`,
          description: marker(s.shareId),
          ...(s.estimateMinutes ? { estimate: hm(s.estimateMinutes) } : {}),
        });
        key = made.key;
        issues.push(key);
        if (mode === "cut-task") cut();
      }
      tasks.push({ shareId: s.shareId, key: mode === "lie" ? "EEVEE-999" : key });
    }
    if (mode === "prose") finish(`Done: made ${story} and ${tasks.length} tasks.`);
    finish({ ok: true, story, tasks, ...(reused.length ? { reused } : {}), issues, skipped: [] });
  }
  // As the prompt asks: a share's record reads its Task first and changes nothing when it is not that share's.
  const notOwn = (task) => !task.description.trim().endsWith(marker(event.shareId)) && finish({ ok: false, reason: /reason "([^"]+)"/.exec(prompt.slice(prompt.indexOf("First read the Task")))[1] });
  if (event.kind === "share_taken") {
    notOwn(await call("get_issue", { key: event.taskKey }));
    const assignee = event.assignee ?? (await call("whoami", {})).accountId;
    await call("update_issue", {
      key: event.taskKey,
      assignee,
      startDate: event.startDate,
      status: "진행 중",
      ...(event.estimateMinutes ? { estimate: hm(event.estimateMinutes) } : {}),
    });
    finish({ ok: true, issues: [event.taskKey] });
  }
  if (event.kind === "share_merged") {
    const task = await call("get_issue", { key: event.taskKey });
    notOwn(task);
    await call("update_issue", { key: event.taskKey, endDate: event.endDate, status: "완료" });
    // A work time not known yet (null) is not logged, as the prompt says.
    if (event.workSeconds !== null && !task.worklogs.some((w) => w.comment === marker(event.shareId)))
      await call("add_worklog", { key: event.taskKey, timeSpent: hm(Math.max(1, Math.ceil(event.workSeconds / 60))), started: event.endDate, comment: marker(event.shareId) });
    finish({ ok: true, issues: [event.taskKey] });
  }
  if (event.kind === "plan_done") {
    await call("update_issue", { key: event.storyKey, status: "완료" });
    finish({ ok: true, issues: [event.storyKey] });
  }
} catch (e) {
  if (!(e instanceof Refused)) throw e;
  const reason = /401/.test(e.message) ? "트래커가 이 토큰을 받지 않습니다." : /unreachable/i.test(e.message) ? "트래커가 응답하지 않습니다." : `트래커가 거절했습니다: ${e.message}`;
  // A token check the tracker refused for the token itself says so, as the prompt asks (tracker-records-kit-plans T5).
  const token = event.kind === "whoami" && /401/.test(e.message) ? { token: "refused" } : {};
  finish({ ok: false, reason: mode === "leak" ? `${reason} 토큰 ${process.env.PAZMO_TRACKER_TOKEN}` : reason, ...token });
}
