#!/usr/bin/env node
// Fake tracker MCP server: test and QA equipment for docs/stories/tracker-records-kit-plans.md (T2), not product code.
// It stands in for a team's tracker (Jira, Notion, ...) behind the tracker MCP server an admin puts on the Hub, so the
// Office's recording run can be checked without a real tracker. Plain Node, no dependency.
//
// Run it the way the Office runs an admin's server (MCP over stdio: JSON-RPC 2.0, one message per line):
//   node tests/fixtures/fake-tracker-mcp/server.mjs
//   docker build -t fake-tracker-mcp tests/fixtures/fake-tracker-mcp
//   docker run -i --rm -e JIRA_PERSONAL_TOKEN=<token> -e FAKE_TRACKER_AUTH_VAR=JIRA_PERSONAL_TOKEN -e ... fake-tracker-mcp
//
// Settings (environment; none of these names reads as secret to the Hub's 서버 설정 check):
//   FAKE_TRACKER_AUTH_VAR         the variable the presented token is in (default TRACKER_TOKEN), e.g. JIRA_PERSONAL_TOKEN
//   FAKE_TRACKER_USERS            the tokens the tracker accepts and whose they are: `user=token` or `user=sha256:<hex>`,
//                                 comma separated. The hash form keeps test tokens off the Hub when this is a 서버 설정.
//   FAKE_TRACKER_PREFIX           issue key prefix (default ABC): keys are ABC-1, ABC-2, ...
//   FAKE_TRACKER_PROJECTS         other project keys create_issue may name (comma separated), e.g. EEVEE,CHKP
//   FAKE_TRACKER_STATUSES         the status names update_issue takes (default 할 일,진행 중,완료). A new issue has none.
//   FAKE_TRACKER_SEED             issues that already exist (E6): `EEVEE-77` or `EEVEE-77=Story`, comma separated
//   FAKE_TRACKER_STATE            JSON file the issues live in, shared by every run (default: memory, this run only)
//   FAKE_TRACKER_CALLS            file every tools/call is appended to as one JSON line (tool, arguments, user, result).
//                                 The token is never written.
//   FAKE_TRACKER_NO_SEARCH=1      no search_issues tool, as a tracker MCP server that cannot search
//   FAKE_TRACKER_UNREACHABLE=1    every tools/call fails as if the tracker did not answer (E8)
//   FAKE_TRACKER_UNREACHABLE_FILE while this file exists, the same
//
// Jira mode (easy-tracker-setup T2, jira.mjs): the tools, arguments and answers of mcp-atlassian 0.24.10 on a Jira Data
// Center, for the Hub's Jira preset. It is on by itself when ENABLED_TOOLS names jira_ tools, as the preset's settings
// do, or with FAKE_TRACKER_MODE=jira. The preset's own settings are read as the real server reads them:
//   JIRA_URL, JIRA_PERSONAL_TOKEN (the presented token, unless FAKE_TRACKER_AUTH_VAR names another),
//   ENABLED_TOOLS                 only these tools (default all 18 of jira-tools.json); TOOLSETS is ignored
//   JIRA_PROJECTS_FILTER          refuses every issue and project outside these keys
// FAKE_TRACKER_USERS, _PREFIX, _PROJECTS (`KEY` or `KEY=Name`), _SEED, _STATE, _CALLS, _UNREACHABLE(_FILE) and _STORE
// mean the same; one state file holds one mode. More for this mode:
//   FAKE_JIRA_WITHOUT             what this Jira lacks, comma separated: `issue-split` (the link type), `dates` (the
//                                 fields Target start and Target end), `dates-screen` (they exist, but the project's
//                                 screens do not have them: a write is refused), `estimate` (no time tracking on them)
//   FAKE_JIRA_TYPES               issue type names (default Epic,Story,Task,Bug,Sub-task), e.g. 에픽,스토리,작업,하위 작업
//   FAKE_JIRA_STATUSES            `Name=new|indeterminate|done`, in order; the first `done` is reached from a status in
//                                 progress only, the others are cancels
//   FAKE_JIRA_RESOLUTION=required the step to done needs a resolution
//   FAKE_JIRA_REQUIRED=1          a create needs the field Team, which nobody told the recording run about
// The Hub sends an Office only the preset's settings, so these belong to the image: a Dockerfile of
//   FROM fake-tracker-mcp / ENV FAKE_TRACKER_USERS=... FAKE_TRACKER_STORE=http://host.docker.internal:<port>
// (with the rest on the store process), or `image.env` for tests/fixtures/fake-docker-tracker.mjs.
//
// A container started with `--rm` and no volume loses its files. For that case one process keeps the state instead:
//   node server.mjs serve          (FAKE_TRACKER_HOST default 127.0.0.1, FAKE_TRACKER_PORT default 0 = any free port;
//                                   prints {"listening":<port>} on stdout; reads the settings above itself)
// and each stdio server started with FAKE_TRACKER_STORE=http://<host>:<port> passes every tools/call to it with the
// presented token. Stopping that process is another way to make the tracker unreachable.
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { FakeJira, JIRA_TOOLS, callJiraTool } from "./jira.mjs";

const env = process.env;
const list = (raw) => (raw ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const sha256 = (s) => createHash("sha256").update(s, "utf8").digest("hex");

const JIRA = env.FAKE_TRACKER_MODE === "jira" || (!env.FAKE_TRACKER_MODE && list(env.ENABLED_TOOLS).some((n) => n.startsWith("jira_")));
const PREFIX = (env.FAKE_TRACKER_PREFIX || "ABC").trim();
const PROJECTS = new Set([PREFIX, ...list(env.FAKE_TRACKER_PROJECTS)]);
const STATUSES = list(env.FAKE_TRACKER_STATUSES ?? "할 일,진행 중,완료");
const USERS = list(env.FAKE_TRACKER_USERS).map((entry) => {
  const at = entry.indexOf("=");
  const user = entry.slice(0, at).trim();
  const value = entry.slice(at + 1).trim();
  return { user, hash: value.startsWith("sha256:") ? value.slice(7).toLowerCase() : sha256(value) };
}).filter((u) => u.user !== "");
const UNKNOWN_FIELD = "400 Bad Request: the tracker has no field";

class ToolError extends Error {}
const fail = (message) => {
  throw new ToolError(message);
};

// ---- The tracker: issues, who the token is, and the calls file ----

function unreachable() {
  return env.FAKE_TRACKER_UNREACHABLE === "1" || (!!env.FAKE_TRACKER_UNREACHABLE_FILE && existsSync(env.FAKE_TRACKER_UNREACHABLE_FILE));
}

let memory = null;
function load() {
  let state = memory && structuredClone(memory);
  if (env.FAKE_TRACKER_STATE && existsSync(env.FAKE_TRACKER_STATE)) state = JSON.parse(readFileSync(env.FAKE_TRACKER_STATE, "utf8"));
  state ??= { next: {}, issues: {} };
  for (const entry of list(env.FAKE_TRACKER_SEED)) {
    const [key, type = "Story"] = entry.split("=").map((s) => s.trim());
    if (!state.issues[key]) state.issues[key] = issue(key, { type, summary: `${key} (seeded)` }, null);
    const [project, n] = [key.slice(0, key.lastIndexOf("-")), Number(key.slice(key.lastIndexOf("-") + 1))];
    if (n >= (state.next[project] ?? 1)) state.next[project] = n + 1;
  }
  return state;
}
function save(state) {
  memory = state;
  write(state);
}
function write(state) {
  if (!env.FAKE_TRACKER_STATE) return;
  const tmp = `${env.FAKE_TRACKER_STATE}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(state, null, 2) + "\n");
  renameSync(tmp, env.FAKE_TRACKER_STATE);
}

function issue(key, f, by) {
  const now = new Date().toISOString();
  return {
    key,
    type: f.type,
    summary: f.summary,
    description: f.description ?? "",
    parent: f.parent ?? null,
    assignee: null,
    startDate: null,
    endDate: null,
    estimate: null,
    status: null,
    worklogs: [],
    createdBy: by,
    createdAt: now,
    updatedAt: now,
  };
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DURATION = /^(?:(\d+)w)?\s*(?:(\d+)d)?\s*(?:(\d+)h)?\s*(?:(\d+)m)?$/;
/** A Jira-style duration ("4h", "1h 30m", "2d"; a day is 8h, a week 5d) in seconds. */
function seconds(field, value) {
  const m = typeof value === "string" ? DURATION.exec(value.trim()) : null;
  if (!m || value.trim() === "") fail(`400 Bad Request: ${field} must be a duration like "4h" or "1h 30m", not ${JSON.stringify(value)}.`);
  const [w, d, h, min] = m.slice(1).map((x) => Number(x ?? 0));
  const total = ((w * 5 + d) * 8 + h) * 3600 + min * 60;
  if (total <= 0) fail(`400 Bad Request: ${field} must be more than 0.`);
  return total;
}
function text(field, value, { optional = false } = {}) {
  if (value === undefined && optional) return undefined;
  if (typeof value !== "string" || value.trim() === "") fail(`400 Bad Request: ${field} must be a non-empty string.`);
  return value;
}
function only(args, allowed) {
  for (const k of Object.keys(args)) if (!allowed.includes(k)) fail(`${UNKNOWN_FIELD} "${k}". Fields: ${allowed.join(", ")}.`);
}
function find(state, key) {
  const found = typeof key === "string" ? state.issues[key] : undefined;
  if (!found) fail(`404 Not Found: issue ${JSON.stringify(key)} does not exist.`);
  return found;
}
function view(state, i) {
  const children = Object.values(state.issues).filter((c) => c.parent === i.key).map((c) => c.key);
  return { ...i, children };
}
/** The fields update_issue (and create_issue) set; null clears one. */
function setFields(i, args) {
  if ("assignee" in args) {
    if (args.assignee !== null && !USERS.some((u) => u.user === args.assignee)) fail(`400 Bad Request: assignee ${JSON.stringify(args.assignee)} is not a user of this tracker.`);
    i.assignee = args.assignee;
  }
  for (const f of ["startDate", "endDate"])
    if (f in args) {
      if (args[f] !== null && !(typeof args[f] === "string" && DATE.test(args[f]))) fail(`400 Bad Request: ${f} must be a date YYYY-MM-DD, not ${JSON.stringify(args[f])}.`);
      i[f] = args[f];
    }
  if ("estimate" in args) i.estimate = args.estimate === null ? null : { seconds: seconds("estimate", args.estimate), text: args.estimate.trim() };
  if ("status" in args) {
    if (args.status !== null && !STATUSES.includes(args.status)) fail(`400 Bad Request: status ${JSON.stringify(args.status)} does not exist. Statuses: ${STATUSES.join(", ")}.`);
    i.status = args.status;
  }
  if ("summary" in args) i.summary = text("summary", args.summary);
  if ("description" in args) i.description = typeof args.description === "string" ? args.description : fail("400 Bad Request: description must be a string.");
}

const FIELDS = {
  assignee: { type: ["string", "null"], description: "The user id the issue is assigned to (whoami gives yours)." },
  startDate: { type: ["string", "null"], description: "Start date, YYYY-MM-DD." },
  endDate: { type: ["string", "null"], description: "End date, YYYY-MM-DD." },
  estimate: { type: ["string", "null"], description: 'Original estimate, a duration like "4h" or "1h 30m".' },
  status: { type: ["string", "null"], description: `Status name: one of ${STATUSES.join(", ")}.` },
};
const TOOLS = [
  {
    name: "whoami",
    description: "The tracker user id the token belongs to.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "create_issue",
    description: "Create an issue (a Story, or a Task under a parent issue). Returns the new issue with its key.",
    inputSchema: {
      type: "object",
      properties: {
        project: { type: "string", description: `Project key: ${[...PROJECTS].join(", ")} (default ${PREFIX}).` },
        type: { type: "string", enum: ["Story", "Task"] },
        summary: { type: "string" },
        description: { type: "string" },
        parent: { type: "string", description: "Key of the parent issue, e.g. a Story for a Task." },
        ...FIELDS,
      },
      required: ["type", "summary"],
      additionalProperties: false,
    },
  },
  {
    name: "update_issue",
    description: "Change fields of an issue: assignee, start date, end date, estimate, status, summary, description.",
    inputSchema: {
      type: "object",
      properties: { key: { type: "string" }, summary: { type: "string" }, description: { type: "string" }, ...FIELDS },
      required: ["key"],
      additionalProperties: false,
    },
  },
  {
    name: "get_issue",
    description: "Read an issue with its fields, work logs and the keys of the issues under it (children).",
    inputSchema: { type: "object", properties: { key: { type: "string" } }, required: ["key"], additionalProperties: false },
  },
  {
    name: "search_issues",
    description: "Find issues whose summary or description contains the text (case-insensitive). Returns each with its fields and children.",
    inputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"], additionalProperties: false },
  },
  {
    name: "add_worklog",
    description: "Log work on an issue as the token's user.",
    inputSchema: {
      type: "object",
      properties: {
        key: { type: "string" },
        timeSpent: { type: "string", description: 'A duration like "2h 15m".' },
        started: { type: "string", description: "The day the work was done, YYYY-MM-DD (default today)." },
        comment: { type: "string" },
      },
      required: ["key", "timeSpent"],
      additionalProperties: false,
    },
  },
].filter((t) => !(t.name === "search_issues" && env.FAKE_TRACKER_NO_SEARCH === "1"));

/** One tools/call against the tracker as the presented token: the result object, or a ToolError. */
function run(tool, args, user) {
  const state = load();
  const touch = (i) => {
    i.updatedAt = new Date().toISOString();
    save(state);
  };
  switch (tool) {
    case "whoami":
      only(args, []);
      return { accountId: user };
    case "get_issue":
      only(args, ["key"]);
      return view(state, find(state, args.key));
    case "search_issues": {
      only(args, ["text"]);
      const needle = text("text", args.text).toLowerCase();
      const issues = Object.values(state.issues).filter((i) => `${i.summary}\n${i.description}`.toLowerCase().includes(needle));
      return { total: issues.length, issues: issues.map((i) => view(state, i)) };
    }
    case "create_issue": {
      only(args, ["project", "type", "summary", "description", "parent", ...Object.keys(FIELDS)]);
      const project = args.project === undefined ? PREFIX : args.project;
      if (!PROJECTS.has(project)) fail(`404 Not Found: project ${JSON.stringify(project)} does not exist.`);
      if (args.type !== "Story" && args.type !== "Task") fail(`400 Bad Request: type must be Story or Task, not ${JSON.stringify(args.type)}.`);
      text("summary", args.summary);
      if (args.parent !== undefined) find(state, args.parent);
      const n = state.next[project] ?? 1;
      const created = issue(`${project}-${n}`, args, user);
      const { project: _p, type: _t, summary: _s, description: _d, parent: _r, ...fields } = args;
      setFields(created, fields);
      state.next[project] = n + 1;
      state.issues[created.key] = created;
      touch(created);
      return view(state, created);
    }
    case "update_issue": {
      only(args, ["key", "summary", "description", ...Object.keys(FIELDS)]);
      const i = find(state, args.key);
      const { key: _k, ...fields } = args;
      setFields(i, fields);
      touch(i);
      return view(state, i);
    }
    case "add_worklog": {
      only(args, ["key", "timeSpent", "started", "comment"]);
      const i = find(state, args.key);
      const started = args.started ?? new Date().toISOString().slice(0, 10);
      if (!(typeof started === "string" && DATE.test(started.slice(0, 10)))) fail(`400 Bad Request: started must be a date YYYY-MM-DD, not ${JSON.stringify(args.started)}.`);
      const log = {
        id: String(i.worklogs.length + 1),
        author: user,
        timeSpentSeconds: seconds("timeSpent", args.timeSpent),
        timeSpent: args.timeSpent.trim(),
        started,
        comment: args.comment ?? "",
        at: new Date().toISOString(),
      };
      i.worklogs.push(log);
      touch(i);
      return { key: i.key, worklog: log };
    }
    default:
      return undefined;
  }
}

function userOf(token) {
  if (typeof token !== "string" || token === "") return null;
  const hash = sha256(token);
  return USERS.find((u) => u.hash === hash)?.user ?? null;
}

const result = (value) => ({ content: [{ type: "text", text: JSON.stringify(value, null, 2) }] });
const toolError = (message) => ({ content: [{ type: "text", text: message }], isError: true });

// ---- Jira mode ----

const jiraTools = JIRA_TOOLS.filter((t) => !env.ENABLED_TOOLS || list(env.ENABLED_TOOLS).includes(t.name));
/** mcp-atlassian answers with the text, and the same text as structured content. */
const jiraResult = ({ text, isError }) => ({ content: [{ type: "text", text }], ...(isError ? { isError } : { structuredContent: { result: text } }) });
let jira = null;
let jiraMemory = null;
/** A tools/call in Jira mode; `server`: the JIRA_URL and JIRA_PROJECTS_FILTER of the server the call came to. */
function callJira(tool, args, token, server) {
  if (!JIRA_TOOLS.some((t) => t.name === tool)) return jiraResult({ text: `Unknown tool: ${tool}`, isError: true });
  jira ??= new FakeJira({
    env,
    users: USERS,
    load: () => (env.FAKE_TRACKER_STATE && existsSync(env.FAKE_TRACKER_STATE) ? JSON.parse(readFileSync(env.FAKE_TRACKER_STATE, "utf8")) : jiraMemory && structuredClone(jiraMemory)),
    save: (state) => {
      jiraMemory = state;
      write(state);
    },
  });
  if (server.url) jira.base = server.url.replace(/\/+$/, "");
  const user = userOf(token);
  const out = callJiraTool(jira, tool, args ?? {}, { who: user, down: unreachable(), filter: server.filter ?? "" });
  log({ tool, arguments: args ?? {}, user, isError: out.isError, result: out.isError ? out.text : JSON.parse(out.text) }, token);
  return jiraResult(out);
}

function log(entry, token) {
  if (!env.FAKE_TRACKER_CALLS) return;
  const line = JSON.stringify({ at: new Date().toISOString(), ...entry });
  appendFileSync(env.FAKE_TRACKER_CALLS, (token ? line.split(token).join("[token]") : line) + "\n");
}

/** A tools/call as the tracker answers it, written to the calls file. Unknown tools give null (a protocol error). */
function call(tool, args, token) {
  if (!TOOLS.some((t) => t.name === tool)) return null;
  const user = userOf(token);
  let out;
  if (unreachable()) out = toolError("Tracker unreachable: connect ETIMEDOUT (the tracker did not answer). Try again later.");
  else if (!user) out = toolError(token ? "401 Unauthorized: the tracker refused this token." : "401 Unauthorized: the tracker refused the request: no token was given.");
  else
    try {
      out = result(run(tool, args ?? {}, user));
    } catch (e) {
      if (!(e instanceof ToolError)) throw e;
      out = toolError(e.message);
    }
  log({ tool, arguments: args ?? {}, user, isError: !!out.isError, result: out.isError ? out.content[0].text : JSON.parse(out.content[0].text) }, token);
  return out;
}

// ---- Store mode: one process keeps the tracker for stdio servers in throwaway containers ----

function serve() {
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      let status = 200;
      let out;
      try {
        if (req.method !== "POST" || req.url !== "/call") [status, out] = [404, { error: "not found" }];
        else {
          const { tool, arguments: args, token, jira: server } = JSON.parse(body);
          out = server ? callJira(tool, args, token, server) : call(tool, args, token) ?? (status = 404, { error: `unknown tool ${tool}` });
        }
      } catch (e) {
        [status, out] = [500, { error: String(e?.message ?? e) }];
      }
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(out));
    });
  });
  server.listen(Number(env.FAKE_TRACKER_PORT || 0), env.FAKE_TRACKER_HOST || "127.0.0.1", () => {
    process.stdout.write(JSON.stringify({ listening: server.address().port }) + "\n");
  });
  const stop = () => server.close(() => process.exit(0));
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
}

async function callStore(tool, args, token, server) {
  if (!server && !TOOLS.some((t) => t.name === tool)) return null;
  if (unreachable()) return toolError("Tracker unreachable: connect ETIMEDOUT (the tracker did not answer). Try again later.");
  try {
    const res = await fetch(new URL("/call", env.FAKE_TRACKER_STORE), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ tool, arguments: args, token, jira: server }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return toolError(`Tracker unreachable: HTTP ${res.status}. Try again later.`);
    return await res.json();
  } catch (e) {
    return toolError(`Tracker unreachable: ${e?.cause?.code ?? e?.name ?? "error"} (the tracker did not answer). Try again later.`);
  }
}

// ---- MCP over stdio ----

const PROTOCOL = "2025-06-18";
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n");

async function handle(m) {
  const { id, method, params } = m;
  if (id === undefined || id === null) return; // notifications (notifications/initialized, cancelled): no answer
  switch (method) {
    case "initialize":
      return send({ id, result: { protocolVersion: params?.protocolVersion ?? PROTOCOL, capabilities: { tools: {} }, serverInfo: { name: "fake-tracker", version: "1.0.0" } } });
    case "ping":
      return send({ id, result: {} });
    case "tools/list":
      return send({ id, result: { tools: JIRA ? jiraTools : TOOLS } });
    case "tools/call": {
      const token = env[env.FAKE_TRACKER_AUTH_VAR || (JIRA ? "JIRA_PERSONAL_TOKEN" : "TRACKER_TOKEN")] ?? "";
      const name = params?.name;
      const args = params?.arguments ?? {};
      const server = JIRA ? { url: env.JIRA_URL, filter: env.JIRA_PROJECTS_FILTER } : undefined;
      if (JIRA && !jiraTools.some((t) => t.name === name)) return send({ id, result: jiraResult({ text: `Unknown tool: ${name}`, isError: true }) });
      const out = env.FAKE_TRACKER_STORE ? await callStore(name, args, token, server) : JIRA ? callJira(name, args, token, server) : call(name, args, token);
      if (!out) return send({ id, error: { code: -32602, message: `Unknown tool: ${name}` } });
      return send({ id, result: out });
    }
    default:
      return send({ id, error: { code: -32601, message: `Method not found: ${method}` } });
  }
}

function stdio() {
  let buffer = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (d) => {
    buffer += d;
    let at;
    while ((at = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, at).trim();
      buffer = buffer.slice(at + 1);
      if (line === "") continue;
      let m;
      try {
        m = JSON.parse(line);
      } catch {
        send({ id: null, error: { code: -32700, message: "Parse error" } });
        continue;
      }
      handle(m).catch((e) => send({ id: m.id ?? null, error: { code: -32603, message: String(e?.message ?? e) } }));
    }
  });
}

if (process.argv[2] === "serve") serve();
else stdio();
