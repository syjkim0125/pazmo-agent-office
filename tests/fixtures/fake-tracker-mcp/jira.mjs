// The fake tracker's Jira mode (easy-tracker-setup T2): a Jira Data Center behind the 18 tools of mcp-atlassian 0.24.10
// that the Hub's Jira preset turns on (src/hub/tracker-presets.ts), so that a pass on it means something for the real one.
//
// Two layers, as in life:
// - `FakeJira.request()` is Jira's own REST API (v2), as far as those tools call it: issue types, create fields, link
//   types, fields and statuses are looked up, a field that is not on the screen is refused, Done is not reached from
//   To Do in one step, and `~` searches words, not characters.
// - `callJiraTool()` is mcp-atlassian: its tool names, arguments and schemas (jira-tools.json is what the real server
//   answers to tools/list, 0.24.10), Markdown turned into wiki markup on the way in and back on the way out, the
//   simplified issue it returns (only the fields asked for), JIRA_PROJECTS_FILTER, and its error texts. Where the real
//   one swallows a failure and answers with an empty list, so does this one.
//
// Settings are in server.mjs's header.
import { readFileSync } from "node:fs";

export const JIRA_TOOLS = JSON.parse(readFileSync(new URL("./jira-tools.json", import.meta.url), "utf8"));

const list = (raw) => (raw ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const pairs = (raw) => list(raw).map((e) => (e.includes("=") ? [e.slice(0, e.indexOf("=")).trim(), e.slice(e.indexOf("=") + 1).trim()] : [e, ""]));

// ---- Jira's REST API ----

const CATEGORY = {
  new: { id: 2, key: "new", colorName: "blue-gray", name: "To Do" },
  indeterminate: { id: 4, key: "indeterminate", colorName: "yellow", name: "In Progress" },
  done: { id: 3, key: "done", colorName: "green", name: "Done" },
};
const custom = (id, name, type, kind) => ({
  id: `customfield_${id}`, name, custom: true, orderable: true, navigable: true, searchable: true,
  clauseNames: [`cf[${id}]`, name], schema: { type, custom: `com.atlassian.jira.plugin.system.customfieldtypes:${kind}`, customId: id },
});
const system = (id, name, type, clause = id) => ({ id, name, custom: false, orderable: true, navigable: true, searchable: true, clauseNames: [clause], schema: { type, system: id } });
const DATE_FIELDS = [custom(10301, "Target start", "date", "datepicker"), custom(10302, "Target end", "date", "datepicker")];
const REQUIRED = custom(10500, "Team", "option", "select");
const ZONE = "+0900";

/** A date as Jira writes it, in the server's zone. */
const stamp = (ms) => new Date(ms + 9 * 3600_000).toISOString().replace("Z", ZONE);
const bad = (errorMessages, errors = {}) => ({ status: 400, body: { errorMessages: [errorMessages].flat(), errors } });
const ok = (body, status = 200) => ({ status, body });

const DURATION = /^(?:(\d+)w)?\s*(?:(\d+)d)?\s*(?:(\d+)h)?\s*(?:(\d+)m)?$/;
/** Seconds of a Jira duration (a day is 8 hours, a week 5 days), or null. A bare number is minutes. */
function seconds(text) {
  const t = String(text ?? "").trim();
  if (/^\d+$/.test(t)) return Number(t) * 60;
  const m = t && DURATION.exec(t);
  if (!m) return null;
  const [w, d, h, min] = m.slice(1).map((x) => Number(x ?? 0));
  return ((w * 5 + d) * 8 + h) * 3600 + min * 60;
}
function pretty(total) {
  let left = Math.round(total / 60);
  const out = [];
  for (const [unit, size] of [["w", 2400], ["d", 480], ["h", 60], ["m", 1]]) {
    const n = Math.floor(left / size);
    if (n) out.push(`${n}${unit}`);
    left -= n * size;
  }
  return out.join(" ") || "0m";
}

/**
 * The words Jira's text index keeps of a text: runs of letters and digits, lower case. `pazmo:<uuid>` is the same run of
 * words in `pazmo:<uuid>/<share>`, so a phrase search for a plan's marker finds its Tasks as well.
 */
const words = (text) => (String(text ?? "").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
/** `~`: a value in double quotes (escaped in the JQL) is a phrase of whole words in order; otherwise every word, anywhere. */
function textMatches(haystack, query) {
  const have = words(haystack);
  const phrase = /^\s*"([\s\S]*)"\s*$/.exec(query);
  const want = words(phrase ? phrase[1] : query);
  if (!want.length) return false;
  if (!phrase) return want.every((w) => have.includes(w));
  return have.some((_, i) => want.every((w, j) => have[i + j] === w));
}

/** Splits JQL into strings, words, operators and punctuation; a quoted string is unescaped. */
function jqlTokens(jql) {
  const out = [];
  const re = /\s+|"((?:[^"\\]|\\[\s\S])*)"|'((?:[^'\\]|\\[\s\S])*)'|(!=|!~|>=|<=|[=~<>])|([(),])|([^\s"'=~<>!(),]+)/gy;
  while (re.lastIndex < jql.length) {
    const at = re.lastIndex;
    const m = re.exec(jql);
    if (!m) throw new JqlError(`Error in the JQL Query: The character '${jql[at]}' is a reserved JQL character. You must enclose it in a string or use the escape '\\u${jql.charCodeAt(at).toString(16).padStart(4, "0")}' instead. (line 1, character ${at + 1})`);
    const string = m[1] ?? m[2];
    if (string !== undefined) out.push({ kind: "value", text: string.replace(/\\([\s\S])/g, "$1"), quoted: true });
    else if (m[3]) out.push({ kind: "op", text: m[3] });
    else if (m[4]) out.push({ kind: "punct", text: m[4] });
    else if (m[5]) out.push({ kind: "value", text: m[5], quoted: false });
  }
  return out;
}
class JqlError extends Error {}

/** A fake Jira over a state object; `load` and `save` keep it (server.mjs: a file or memory). */
export class FakeJira {
  constructor({ env, users, load, save }) {
    this.env = env;
    this.load = load;
    this.save = save;
    this.base = (env.JIRA_URL || "https://jira.example.com").replace(/\/+$/, "");
    this.users = users.map((u, i) => ({ name: u.user, key: `JIRAUSER${10100 + i}`, emailAddress: `${u.user}@example.com`, displayName: u.user, active: true, timeZone: "Asia/Seoul" }));
    const prefix = (env.FAKE_TRACKER_PREFIX || "ABC").trim();
    this.projects = [[prefix, ""], ...pairs(env.FAKE_TRACKER_PROJECTS)].map(([key, name], i) => ({ id: String(10000 + i), key, name: name || `${key} project` }));
    this.types = list(env.FAKE_JIRA_TYPES || "Epic,Story,Task,Bug,Sub-task").map((name, i) => ({ id: String(10200 + i), name, description: "", subtask: /^(sub-?task|하위 ?작업)$/i.test(name) }));
    this.statuses = pairs(env.FAKE_JIRA_STATUSES || "To Do=new,In Progress=indeterminate,In Review=indeterminate,Done=done,Cancelled=done").map(([name, category], i) => ({ id: String(10400 + i), name, category }));
    this.without = new Set(list(env.FAKE_JIRA_WITHOUT));
    this.resolution = env.FAKE_JIRA_RESOLUTION === "required";
    this.required = env.FAKE_JIRA_REQUIRED === "1";
    this.linkTypes = [
      { id: "10000", name: "Blocks", inward: "is blocked by", outward: "blocks" },
      { id: "10001", name: "Cloners", inward: "is cloned by", outward: "clones" },
      { id: "10002", name: "Duplicate", inward: "is duplicated by", outward: "duplicates" },
      { id: "10003", name: "Issue split", inward: "split from", outward: "split to" },
      { id: "10004", name: "Relates", inward: "relates to", outward: "relates to" },
    ].filter((l) => !(l.name === "Issue split" && this.without.has("issue-split")));
    // `dates`: this Jira has no such field. `dates-screen`: it has, but not on this project's screens.
    this.fields = [
      system("summary", "Summary", "string"), system("issuetype", "Issue Type", "issuetype"), system("project", "Project", "project"),
      system("description", "Description", "string"), system("assignee", "Assignee", "user"), system("reporter", "Reporter", "user"),
      system("status", "Status", "status"), system("resolution", "Resolution", "resolution"), system("labels", "Labels", "array"),
      system("created", "Created", "datetime"), system("updated", "Updated", "datetime"), system("duedate", "Due Date", "date", "due"),
      system("issuelinks", "Linked Issues", "array"), system("worklog", "Log Work", "array"), system("comment", "Comment", "comments-page"),
      system("timetracking", "Time Tracking", "timetracking"), system("timeoriginalestimate", "Original Estimate", "number", "originalEstimate"),
      custom(10100, "Sprint", "array", "gh-sprint"), custom(10101, "Epic Link", "any", "gh-epic-link"), custom(10102, "Story Points", "number", "float"),
      ...(this.without.has("dates") ? [] : DATE_FIELDS),
      ...(this.required ? [REQUIRED] : []),
    ];
    const off = ["status", "resolution", "created", "updated", "worklog", "comment", "timeoriginalestimate",
      ...(this.without.has("dates-screen") ? DATE_FIELDS.map((f) => f.id) : []), ...(this.without.has("estimate") ? ["timetracking"] : [])];
    this.screen = this.fields.filter((f) => !off.includes(f.id));
  }

  state() {
    const state = this.load() ?? {};
    state.next ??= {};
    state.nextId ??= 20000;
    state.issues ??= {};
    state.links ??= [];
    for (const [key, type] of pairs(this.env.FAKE_TRACKER_SEED)) {
      const [project, n] = [key.slice(0, key.lastIndexOf("-")), Number(key.slice(key.lastIndexOf("-") + 1))];
      if (!state.issues[key]) state.issues[key] = this.#blank(state, key, type || "Story", `${key} (seeded)`, "이미 있던 이슈입니다.", null);
      if (n >= (state.next[project] ?? 1)) state.next[project] = n + 1;
    }
    return state;
  }
  #blank(state, key, type, summary, description, by) {
    const at = Date.now();
    return {
      id: String(state.nextId++), key, project: key.slice(0, key.lastIndexOf("-")), type, summary, description, reporter: by, assignee: null,
      status: this.statuses.find((s) => s.category === "new").name, resolution: null, estimate: null, remaining: null, duedate: null, labels: [], custom: {},
      worklogs: [], comments: [], created: at, updated: at,
    };
  }
  #user = (name) => this.users.find((u) => u.name === name) ?? null;
  #status(name) {
    const s = this.statuses.find((x) => x.name === name);
    return { id: s.id, name: s.name, description: "", iconUrl: `${this.base}/images/icons/statuses/generic.png`, statusCategory: CATEGORY[s.category] };
  }
  #type(name) {
    return { ...this.types.find((t) => t.name === name) ?? { id: "0", name, subtask: false }, iconUrl: `${this.base}/images/icons/issuetypes/story.svg` };
  }
  #worklog = (w) => ({ id: w.id, author: this.#user(w.author), comment: w.comment, created: stamp(w.at), updated: stamp(w.at), started: w.started, timeSpent: pretty(w.seconds), timeSpentSeconds: w.seconds });

  /** An issue as GET /issue/{key} gives it, with only the fields asked for ("*all" or none: every one). */
  #issue(state, i, asked) {
    const spent = i.worklogs.reduce((n, w) => n + w.seconds, 0);
    const side = (key) => {
      const o = state.issues[key];
      return { id: o.id, key: o.key, self: `${this.base}/rest/api/2/issue/${o.id}`, fields: { summary: o.summary, status: this.#status(o.status), issuetype: this.#type(o.type) } };
    };
    const fields = {
      summary: i.summary, issuetype: this.#type(i.type), project: { ...this.projects.find((p) => p.key === i.project), self: `${this.base}/rest/api/2/project/${i.project}` },
      description: i.description || null, assignee: i.assignee && this.#user(i.assignee), reporter: i.reporter && this.#user(i.reporter),
      status: this.#status(i.status), resolution: i.resolution && { id: "10000", name: i.resolution }, labels: i.labels, created: stamp(i.created), updated: stamp(i.updated),
      duedate: i.duedate, subtasks: [],
      // The source of a link sees the other as `outwardIssue`, its target sees the source as `inwardIssue`.
      issuelinks: state.links.filter((l) => l.source === i.key || l.target === i.key).map((l) => ({
        id: l.id, type: this.linkTypes.find((t) => t.name === l.type), ...(l.source === i.key ? { outwardIssue: side(l.target) } : { inwardIssue: side(l.source) }),
      })),
      worklog: { startAt: 0, maxResults: 20, total: i.worklogs.length, worklogs: i.worklogs.map(this.#worklog) },
      comment: { comments: i.comments, total: i.comments.length, maxResults: i.comments.length, startAt: 0 },
      timetracking: {
        ...(i.estimate ? { originalEstimate: pretty(i.estimate), originalEstimateSeconds: i.estimate } : {}),
        ...(i.remaining !== null ? { remainingEstimate: pretty(i.remaining), remainingEstimateSeconds: i.remaining } : {}),
        ...(spent ? { timeSpent: pretty(spent), timeSpentSeconds: spent } : {}),
      },
      ...Object.fromEntries(this.fields.filter((f) => f.custom).map((f) => [f.id, i.custom[f.id] ?? null])),
    };
    const want = !asked || asked === "*all" ? null : list(asked);
    return { id: i.id, key: i.key, self: `${this.base}/rest/api/2/issue/${i.id}`, fields: want ? Object.fromEntries(Object.entries(fields).filter(([k]) => want.includes(k))) : fields };
  }

  /** The values of a create or an edit, checked as Jira does: all of them or none. Gives the change, or the errors. */
  #values(fields) {
    const errors = {};
    const set = {};
    for (const [id, value] of Object.entries(fields)) {
      if (["project", "issuetype"].includes(id)) continue;
      const field = this.screen.find((f) => f.id === id);
      if (!field) errors[id] = `Field '${id}' cannot be set. It is not on the appropriate screen, or unknown.`;
      else if (id === "summary") {
        if (typeof value !== "string" || !value.trim()) errors.summary = "You must specify a summary of the issue.";
        else if (/[\r\n]/.test(value)) errors.summary = "The summary is invalid because it contains newline characters.";
        else if (value.length > 255) errors.summary = "Summary must be less than 255 characters.";
        else set.summary = value;
      } else if (id === "description") set.description = typeof value === "string" || value === null ? value ?? "" : (errors.description = "Operation value must be a string", "");
      else if (id === "assignee" || id === "reporter") {
        const name = value && (value.name ?? null);
        if (value && !this.#user(name)) errors[id] = `User '${name}' does not exist.`;
        else set[id] = name;
      } else if (id === "timetracking") {
        for (const [k, at] of [["originalEstimate", "estimate"], ["remainingEstimate", "remaining"]]) {
          if (value?.[k] === undefined) continue;
          const s = seconds(value[k]);
          if (s === null) errors[`timetracking_${k.toLowerCase()}`] = `The ${k === "originalEstimate" ? "original" : "remaining"} estimate specified is not valid.`;
          else set[at] = s;
        }
        if (set.estimate !== undefined) set.remaining ??= set.estimate;
      } else if (field.schema.type === "date") {
        if (value !== null && !/^\d{4}-\d{2}-\d{2}$/.test(String(value))) errors[id] = "Error parsing date string: " + value;
        else if (id === "duedate") set.duedate = value;
        else (set.custom ??= {})[id] = value;
      } else if (id === "labels") set.labels = value;
      else if (field.custom) (set.custom ??= {})[id] = value;
      else errors[id] = `Field '${id}' cannot be set. It is not on the appropriate screen, or unknown.`;
    }
    return Object.keys(errors).length ? { errors } : { set };
  }
  #apply(i, set) {
    const { custom: c, ...rest } = set;
    Object.assign(i, rest, { updated: Date.now() });
    Object.assign(i.custom, c ?? {});
  }

  /** The transitions out of a status. Done is only reached from a status in progress; a cancel is offered everywhere. */
  #transitions(from) {
    const at = this.statuses.find((s) => s.name === from);
    const done = this.statuses.find((s) => s.category === "done");
    const to = this.statuses.filter((s) => {
      if (s.name === from) return false;
      if (at.category === "done") return s.category === "new";
      return at.category === "new" ? s.category === "indeterminate" && s === this.statuses.find((x) => x.category === "indeterminate") || (s.category === "done" && s !== done) : true;
    });
    const name = (s) => (s.category === "new" ? (at.category === "done" ? "Reopen Issue" : "Stop Progress") : s === done ? "Resolve Issue" : s.category === "done" ? "Cancel Issue" : at.category === "new" ? "Start Progress" : `Move to ${s.name}`);
    return to.map((s) => ({
      id: String(11 + this.statuses.indexOf(s) * 10), name: name(s), to: this.#status(s.name), hasScreen: s === done && this.resolution,
      fields: s === done && this.resolution ? { resolution: { required: true, name: "Resolution", schema: { type: "resolution", system: "resolution" }, allowedValues: [{ id: "10000", name: "Done" }, { id: "10001", name: "Won't Do" }] } } : {},
    }));
  }

  // ---- JQL ----

  #search(state, jql) {
    const tokens = jqlTokens(jql);
    let at = 0;
    const peek = () => tokens[at];
    const word = (w) => peek()?.kind === "value" && !peek().quoted && peek().text.toLowerCase() === w;
    const take = (w) => (word(w) ? (at++, true) : false);
    const punct = (p) => (peek()?.kind === "punct" && peek().text === p ? (at++, true) : false);
    const expected = (what) => new JqlError(`Error in the JQL Query: Expecting ${what} but got ${peek() ? `'${peek().text}'` : "the end of the query"}.`);
    const value = () => {
      if (peek()?.kind !== "value") throw expected("a value, list or function");
      const v = tokens[at++];
      if (v.quoted || !punct("(")) return { text: v.text };
      const args = [];
      while (!punct(")")) {
        if (peek()?.kind !== "value") throw expected("')'");
        args.push(tokens[at++].text);
        punct(",");
      }
      return { fn: v.text.toLowerCase(), args };
    };
    const or = () => {
      const all = [and()];
      while (take("or")) all.push(and());
      return (i) => all.some((f) => f(i));
    };
    const and = () => {
      const all = [not()];
      while (take("and")) all.push(not());
      return (i) => all.every((f) => f(i));
    };
    const not = () => {
      if (take("not")) {
        const f = not();
        return (i) => !f(i);
      }
      if (punct("(")) {
        const f = or();
        if (!punct(")")) throw expected("')'");
        return f;
      }
      return clause();
    };
    const clause = () => {
      if (peek()?.kind !== "value") throw expected("a field name");
      const name = tokens[at++].text;
      const field = name.toLowerCase();
      let op;
      if (peek()?.kind === "op") op = tokens[at++].text;
      else if (take("in")) op = "in";
      else if (take("not")) op = take("in") ? "not in" : (() => { throw expected("'IN'"); })();
      else if (take("is")) op = take("not") ? "is not" : "is";
      else throw expected("either '=', '!=', '<', '>', '<=', '>=', '~', '!~', 'IN' or 'IS'");
      let values;
      if (op.endsWith("in") && punct("(")) {
        values = [value()];
        while (punct(",")) values.push(value());
        if (!punct(")")) throw expected("')'");
      } else values = [value()];
      return this.#clause(state, name, field, op, values);
    };
    let match = () => true;
    if (tokens.length && !word("order")) match = or();
    if (take("order")) at = tokens.length;
    if (at < tokens.length) throw expected("either 'OR' or 'AND'");
    return Object.values(state.issues).filter(match).reverse();
  }
  #clause(state, name, field, op, values) {
    const none = (v) => ["empty", "null"].includes(v.text?.toLowerCase());
    const texts = { summary: (i) => i.summary, description: (i) => i.description, comment: (i) => i.comments.map((c) => c.body).join("\n"), text: (i) => [i.summary, i.description, ...i.comments.map((c) => c.body)].join("\n") };
    if (texts[field]) {
      if (op === "is" || op === "is not") return (i) => (texts[field](i) === "") === (op === "is");
      if (op !== "~" && op !== "!~") throw new JqlError(`The operator '${op}' is not supported by the '${name}' field.`);
      return (i) => textMatches(texts[field](i), values[0].text) === (op === "~");
    }
    const exact = {
      project: (i, v) => i.project === this.projects.find((p) => [p.key, p.name, p.id].some((x) => x.toLowerCase() === v.toLowerCase()))?.key,
      issuetype: (i, v) => i.type.toLowerCase() === v.toLowerCase(),
      status: (i, v) => i.status.toLowerCase() === v.toLowerCase(),
      assignee: (i, v) => i.assignee === v, reporter: (i, v) => i.reporter === v, labels: (i, v) => i.labels.includes(v),
      key: (i, v) => i.key === v.toUpperCase() || i.id === v,
      parent: () => false,
    };
    const field2 = { type: "issuetype", issue: "key", issuekey: "key", id: "key" }[field] ?? field;
    if (["created", "updated"].includes(field2)) return () => true;
    if (!exact[field2]) throw new JqlError(`Field '${name}' does not exist or you do not have permission to view it.`);
    const known = { project: (v) => this.projects.some((p) => [p.key, p.name, p.id].some((x) => x.toLowerCase() === v.toLowerCase())), issuetype: (v) => this.types.some((t) => t.name.toLowerCase() === v.toLowerCase()), status: (v) => this.statuses.some((s) => s.name.toLowerCase() === v.toLowerCase()) }[field2];
    const checks = values.map((v) => {
      if (v.fn === "currentuser") return (i) => exact[field2](i, this.me);
      if (v.fn === "linkedissues" && field2 === "key") {
        const [key, type] = v.args;
        if (!state.issues[key]) throw new JqlError(`Issue '${key}' could not be found in function 'linkedIssues'.`);
        const side = (l) => { const t = this.linkTypes.find((x) => x.name === l.type); return l.source === key ? [l.target, t.outward] : l.target === key ? [l.source, t.inward] : [null, ""]; };
        const linked = new Set(state.links.map(side).filter(([k, how]) => k && (!type || how === type)).map(([k]) => k));
        return (i) => linked.has(i.key);
      }
      if (v.fn) throw new JqlError(`Unable to find JQL function '${v.fn}(${v.args.join(", ")})'.`);
      if (none(v)) return (i) => (field2 === "assignee" ? i.assignee === null : false);
      if (known && !known(v.text)) throw new JqlError(`The value '${v.text}' does not exist for the field '${name}'.`);
      if (field2 === "key" && !state.issues[v.text.toUpperCase()] && !Object.values(state.issues).some((i) => i.id === v.text)) throw new JqlError(`An issue with key '${v.text}' does not exist for field '${name}'.`);
      return (i) => exact[field2](i, v.text);
    });
    const negative = ["!=", "not in", "is not"].includes(op);
    return (i) => checks.some((f) => f(i)) !== negative;
  }

  /** One REST call as `user` (null: the token is refused): the status and the body Jira answers with. */
  request(user, method, path, { query = {}, body = {} } = {}) {
    if (!user) return { status: 401, body: null };
    this.me = user;
    const state = this.state();
    const parts = path.split("/").map(decodeURIComponent);
    const [root, a, b, c, d] = parts;
    const find = (key) => state.issues[key] ?? Object.values(state.issues).find((i) => i.id === key || i.key === String(key).toUpperCase());
    const missing = { status: 404, body: { errorMessages: ["Issue Does Not Exist"], errors: {} } };
    const project = (key) => this.projects.find((p) => p.key === key || p.id === key);
    const noProject = { status: 404, body: { errorMessages: [`No project could be found with key '${root === "project" ? a : c}'.`], errors: {} } };
    const at = `${method} ${root}`;
    if (at === "GET myself") return ok(this.#user(user));
    if (at === "GET serverInfo") return ok({ baseUrl: this.base, version: "9.12.0", deploymentType: "Server" });
    if (at === "GET field") return ok(this.fields);
    if (at === "GET issueLinkType") return ok({ issueLinkTypes: this.linkTypes.map((l) => ({ ...l, self: `${this.base}/rest/api/2/issueLinkType/${l.id}` })) });
    if (at === "GET project") {
      if (a) return project(a) ? ok(project(a)) : noProject;
      return ok(this.projects);
    }
    if (at === "GET projects") {
      const q = String(query.query ?? "").toLowerCase();
      return ok({ projects: this.projects.filter((p) => p.key.toLowerCase().startsWith(q) || p.name.toLowerCase().includes(q)).map((p) => ({ ...p, html: p.name })), total: this.projects.length });
    }
    if (at === "GET user") {
      if (a === "search") return ok(this.users.filter((u) => [u.name, u.emailAddress, u.displayName].some((x) => x.toLowerCase().includes(String(query.username ?? "").toLowerCase()))));
      const u = this.users.find((x) => x.name === query.username || x.key === query.key);
      return u ? ok(u) : { status: 404, body: { errorMessages: [`The user named '${query.username ?? query.key}' does not exist`], errors: {} } };
    }
    if (at === "GET search") {
      let found;
      try {
        found = this.#search(state, String(query.jql ?? ""));
      } catch (e) {
        if (e instanceof JqlError) return bad(e.message);
        throw e;
      }
      const start = Number(query.startAt ?? 0), max = Number(query.maxResults ?? 50);
      return ok({ startAt: start, maxResults: max, total: found.length, issues: found.slice(start, start + max).map((i) => this.#issue(state, i, query.fields)) });
    }
    if (at === "GET issue" && a === "createmeta") {
      const p = project(b);
      if (!p) return { status: 400, body: { errorMessages: [`No project could be found with key or id '${b}'.`], errors: {} } };
      if (!d) return ok({ startAt: 0, maxResults: 50, total: this.types.length, isLast: true, values: this.types });
      if (!this.types.some((t) => t.id === d)) return { status: 400, body: { errorMessages: [`Issue type with id '${d}' is not available for this project.`], errors: {} } };
      const needed = ["summary", "issuetype", "project", ...(this.required ? [REQUIRED.id] : [])];
      const values = this.screen.map((f) => ({ required: needed.includes(f.id), schema: f.schema, name: f.name, fieldId: f.id, hasDefaultValue: false, operations: ["set"], ...(f === REQUIRED ? { allowedValues: [{ id: "1", value: "A" }, { id: "2", value: "B" }] } : {}) }));
      return ok({ startAt: 0, maxResults: 50, total: values.length, isLast: true, values });
    }
    if (at === "POST issue" && !a) {
      const f = body.fields ?? {};
      const p = project(f.project?.key ?? f.project?.id);
      if (!p) return bad([], { project: "valid project is required" });
      const type = this.types.find((t) => t.name === f.issuetype?.name || t.id === f.issuetype?.id);
      if (!type) return bad([], { issuetype: "valid issue type is required" });
      if (type.subtask) return bad([], { parent: "Issue type is a sub-task but parent issue key or id not specified." });
      const { errors = {}, set } = this.#values(f);
      if (!f.summary) errors.summary ??= "You must specify a summary of the issue.";
      if (this.required && !f[REQUIRED.id]) errors[REQUIRED.id] = `${REQUIRED.name} is required.`;
      if (Object.keys(errors).length) return bad([], errors);
      const n = state.next[p.key] ?? 1;
      const made = this.#blank(state, `${p.key}-${n}`, type.name, "", "", user);
      this.#apply(made, set);
      state.next[p.key] = n + 1;
      state.issues[made.key] = made;
      this.save(state);
      return ok({ id: made.id, key: made.key, self: `${this.base}/rest/api/2/issue/${made.id}` }, 201);
    }
    if (at === "POST issueLink") {
      const type = this.linkTypes.find((t) => t.name.toLowerCase() === String(body.type?.name).toLowerCase());
      if (!type) return { status: 404, body: { errorMessages: [`No issue link type with name '${body.type?.name}' found.`], errors: {} } };
      const source = find(body.inwardIssue?.key), target = find(body.outwardIssue?.key);
      if (!source || !target) return missing;
      // A second link of the same two is kept as one more, so that a run that links twice shows.
      state.links.push({ id: String(state.nextId++), type: type.name, source: source.key, target: target.key, by: user });
      this.save(state);
      return ok(null, 201);
    }
    if (root !== "issue") return { status: 404, body: { errorMessages: [`null for uri: ${path}`], errors: {} } };
    const i = find(a);
    if (!i) return missing;
    if (method === "GET" && !b) return ok(this.#issue(state, i, query.fields));
    if (method === "PUT" && !b) {
      const { errors, set } = this.#values(body.fields ?? {});
      if (errors) return bad([], errors);
      this.#apply(i, set);
    } else if (method === "PUT" && b === "assignee") {
      if (body.name && !this.#user(body.name)) return bad([], { assignee: `User '${body.name}' does not exist.` });
      this.#apply(i, { assignee: body.name ?? null });
    } else if (b === "transitions") {
      const open = this.#transitions(i.status);
      if (method === "GET") return ok({ expand: "transitions", transitions: open.map(({ fields, ...t }) => (query.expand ? { ...t, fields } : t)) });
      const t = open.find((x) => x.id === String(body.transition?.id));
      if (!t) return bad(`It seems that you have tried to perform an illegal workflow operation. Transition id '${body.transition?.id}' is not valid for this issue.`);
      const resolution = body.fields?.resolution;
      if (t.fields.resolution && !resolution) return bad([], { resolution: "Resolution is required." });
      if (resolution && !t.hasScreen) return bad([], { resolution: "Field 'resolution' cannot be set. It is not on the appropriate screen, or unknown." });
      if (resolution && !t.fields.resolution.allowedValues.some((r) => r.name === resolution.name || r.id === resolution.id)) return bad([], { resolution: `Resolution name '${resolution.name}' is not valid` });
      this.#apply(i, { status: t.to.name, resolution: t.to.statusCategory.key === "done" ? resolution?.name ?? i.resolution : null });
    } else if (b === "worklog") {
      if (method === "GET") return ok({ startAt: 0, maxResults: 100, total: i.worklogs.length, worklogs: i.worklogs.map(this.#worklog) });
      if (body.started !== undefined && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}[+-]\d{4}$/.test(body.started))
        return bad(`Can not deserialize value of type java.util.Date from String \"${body.started}\": expected format \"yyyy-MM-dd'T'HH:mm:ss.SSSZ\"`);
      if (!(body.timeSpentSeconds > 0)) return bad([], { timeLogged: "You must indicate the time spent working." });
      const w = { id: String(state.nextId++), author: user, comment: body.comment ?? "", started: body.started ?? stamp(Date.now()), seconds: body.timeSpentSeconds, at: Date.now() };
      i.worklogs.push(w);
      this.#apply(i, i.remaining === null ? {} : { remaining: Math.max(0, i.remaining - w.seconds) });
      this.save(state);
      return ok(this.#worklog(w), 201);
    } else if (b === "comment" && method === "POST") {
      i.comments.push({ id: String(state.nextId++), body: body.body, author: this.#user(user), created: stamp(Date.now()), updated: stamp(Date.now()) });
      this.#apply(i, {});
    } else return { status: 405, body: { errorMessages: [`${method} ${path} is not part of the fake Jira`], errors: {} } };
    this.save(state);
    return ok(null, 204);
  }
}

// ---- mcp-atlassian 0.24.10 ----

class ToolError extends Error {}
/** A call Jira refused: what atlassian-python-api makes of the answer. */
class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const REFUSED = (status) => `Authentication failed for Jira API (${status}). Token may be expired or invalid. Please verify credentials.`;

/** preprocessing/jira.py markdown_to_jira, without tables, colours and images. */
export function markdownToJira(text) {
  if (!text) return "";
  const kept = [];
  const keep = (s) => `\u0000${kept.push(s) - 1}\u0000`;
  let out = text
    .replace(/```([\w#+.-]*)\n([\s\S]+?)```/g, (_, lang, code) => keep(`{code${/^(java|javascript|python|sql|xml|bash|json|html)$/i.test(lang) ? `:${lang.toLowerCase()}` : ""}}\n${code}{code}`))
    .replace(/`([^`]+)`/g, (_, code) => keep(`{{${code}}}`))
    .replace(/^(?=[^\n]*\S)(.*?)\n([=-])+$/gm, (_, title, c) => `h${c === "=" ? 1 : 2}. ${title}`)
    .replace(/^(#+) (.*)$/gm, (_, h, title) => `h${h.length}. ${title}`)
    .replace(/(!?\[[^\]\n]*\]\()([^)]+)(\))/g, (_, a, url, z) => a + keep(url) + z);
  out = out.split("\n").map((line) => {
    const l = line.replace(/(?<=[^\W_]|[가-힣])_+(?=[^\W_]|[가-힣])/g, (m) => "\\_".repeat(m.length));
    if (/^[*_]+\s/.test(l)) return l;
    return l.replace(/(?<!\\)([*_]+)(?=\S)(.*?\S)\1/g, (_, m, s) => (m.length === 1 ? `_${s}_` : m.length === 2 ? `*${s}*` : `_*${s}*_`));
  }).join("\n")
    .replace(/^(\s*)[-+*] (.*)$/gm, (_, sp, s) => `${"*".repeat(Math.floor(sp.length / 2) + 1)} ${s}`)
    .replace(/^(\s*)\d+\. (.*)$/gm, (_, sp, s) => `${"#".repeat(Math.floor(sp.length / 2) + 1)} ${s}`)
    .replace(/~~(.*?)~~/g, "-$1-")
    .replace(/\[([^\]\n]+)\]\(([^)]+)\)/g, "[$1|$2]");
  for (let n = 0; n < 2; n++) out = out.replace(/\u0000(\d+)\u0000/g, (_, k) => kept[Number(k)]);
  return out;
}
/** preprocessing/jira.py clean_jira_text, without tables, colours, panels, images and + ^ ~ markup. */
export function jiraToMarkdown(text) {
  if (!text) return "";
  const kept = [];
  const keep = (s) => `\u0000${kept.push(s) - 1}\u0000`;
  return text
    .replace(/\{code(?::([a-z]+))?\}([\s\S]*?)\{code\}/g, (_, lang = "", code) => keep(`\`\`\`${lang}\n${code}\n\`\`\``))
    .replace(/\{\{([^}]+)\}\}/g, (_, code) => keep(`\`${code}\``))
    .replace(/^((?:#|-|\+|\*)+) (.*)$/gm, (_, marks, s) => `${"  ".repeat(marks.length - 1)}${marks.endsWith("#") ? "1." : "-"} ${s}`)
    .replace(/(?<!\\)([*_])(.*?)(?<!\\)\1/g, (_, m, s) => (m === "*" ? `**${s}**` : `*${s}*`))
    .replace(/^h([0-6])\.(.*)$/gm, (_, n, s) => "#".repeat(Number(n)) + s)
    .replace(/\[([^|\]]+)\|(.+?)\]/g, "[$1]($2)")
    .replace(/\[([^\]\n]+)\](?=[^(])/g, "$1")
    .replace(/\u0000(\d+)\u0000/g, (_, k) => kept[Number(k)])
    .trim();
}

const DEFAULT_FIELDS = "assignee,created,description,issuetype,labels,priority,reporter,status,summary,updated,versions";
const user = (u) => u && { account_id: null, display_name: u.displayName, name: u.name, email: u.emailAddress, avatar_url: null, key: u.key };
const status = (s) => ({ name: s.name, category: s.statusCategory.name, color: s.statusCategory.colorName });
/** python's str(datetime) of a Jira date. */
const pyDate = (s) => (s ? s.replace("T", " ").replace(/\.(\d{3})/, (_, ms) => (ms === "000" ? "" : `.${ms}000`)).replace(/([+-]\d{2})(\d{2})$/, "$1:$2") : "");
/** Dates of an issue: `2026-12-23 09:00:00 KST`, in the zone of the container (JIRA is asked in UTC there). */
const shown = (s) => (s ? `${new Date(s.replace(/(\d{2})$/, ":$1")).toISOString().slice(0, 19).replace("T", " ")} UTC` : undefined);
const compact = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null));

/** JiraIssue.to_simplified_dict: the fields asked for (null: all the API gave, without the custom ones). */
function simplified(issue, asked, { browse, allowed, names }) {
  const f = issue.fields;
  const want = asked && asked !== "*all" ? list(asked) : null;
  const has = (name) => !want || want.includes(name);
  const linked = (o) => o && { id: o.id, key: o.key, self: o.self, fields: { summary: o.fields.summary, status: status(o.fields.status), issuetype: { name: o.fields.issuetype.name } } };
  // JIRA_PROJECTS_FILTER takes links to other projects out of what is shown.
  const links = (f.issuelinks ?? []).filter((l) => !allowed || [l.inwardIssue, l.outwardIssue].every((o) => !o || allowed.has(o.key.slice(0, o.key.lastIndexOf("-")))));
  const time = f.timetracking ?? {};
  const out = {
    id: issue.id, key: issue.key,
    summary: has("summary") ? f.summary ?? "" : undefined,
    url: has("url") ? issue.self : undefined,
    browse_url: browse ? `${browse}/browse/${issue.key}` : undefined,
    description: has("description") ? f.description || undefined : undefined,
    status: has("status") && f.status ? status(f.status) : undefined,
    issue_type: has("issuetype") && f.issuetype ? { name: f.issuetype.name } : undefined,
    project: has("project") && f.project ? { key: f.project.key, name: f.project.name } : undefined,
    resolution: has("resolution") && f.resolution ? { name: f.resolution.name, id: f.resolution.id } : undefined,
    duedate: has("duedate") ? f.duedate : undefined,
    worklog: has("worklog") ? f.worklog : undefined,
    assignee: has("assignee") ? user(f.assignee) ?? { display_name: "Unassigned" } : undefined,
    reporter: has("reporter") ? user(f.reporter) : undefined,
    labels: has("labels") && f.labels?.length ? f.labels : undefined,
    timetracking: has("timetracking") && Object.keys(time).length ? compact({ original_estimate: time.originalEstimate, remaining_estimate: time.remainingEstimate, time_spent: time.timeSpent }) : undefined,
    created: has("created") ? shown(f.created) : undefined, updated: has("updated") ? shown(f.updated) : undefined,
    comments: has("comment") && f.comment?.comments.length ? f.comment.comments.map((c) => ({ body: c.body, created: shown(c.created), updated: shown(c.updated), author: user(c.author) })) : undefined,
    issuelinks: has("issuelinks") && links.length ? links.map((l) => compact({ id: l.id, type: { ...l.type }, inward_issue: linked(l.inwardIssue), outward_issue: linked(l.outwardIssue) })) : undefined,
  };
  if (asked)
    for (const [id, value] of Object.entries(f)) {
      if (!id.startsWith("customfield_") || (want && !want.includes(id))) continue;
      const v = value && typeof value === "object" ? value.value ?? value : value;
      out[names?.[id] ?? id] = { value: v, ...(names?.[id] ? { name: names[id] } : {}) };
    }
  return compact(out);
}

/** The best place of `needle` in `text`, 0 to 100 (thefuzz.partial_ratio, near enough to sort field names by). */
function partial(needle, text) {
  const [a, b] = needle.length <= text.length ? [needle, text] : [text, needle];
  if (!a) return 0;
  let best = 0;
  for (let at = 0; at <= b.length - a.length; at++) {
    const part = b.slice(at, at + a.length);
    let row = new Array(part.length + 1).fill(0);
    for (const c of a) {
      const next = [0];
      for (let j = 0; j < part.length; j++) next.push(part[j] === c ? row[j] + 1 : Math.max(row[j + 1], next[j]));
      row = next;
    }
    best = Math.max(best, row.at(-1) / a.length);
  }
  return Math.round(best * 100);
}

/** The arguments against the tool's schema, as FastMCP's pydantic says it. */
const more = (type) => `\n    For further information visit https://errors.pydantic.dev/2.14/v/${type}`;
const kind = (v) => (Array.isArray(v) ? "list" : v === null ? "NoneType" : { string: "str", number: "int", boolean: "bool", object: "dict" }[typeof v]);
function checked(tool, args) {
  const { properties, required = [] } = tool.inputSchema;
  const problems = [];
  const out = {};
  for (const name of required) if (args[name] === undefined) problems.push(`${name}\n  Missing required argument [type=missing_argument, input_value=${JSON.stringify(args)}, input_type=dict]${more("missing_argument")}`);
  for (const [name, value] of Object.entries(args)) {
    const p = properties[name];
    if (!p) {
      problems.push(`${name}\n  Unexpected keyword argument [type=unexpected_keyword_argument, input_value=${JSON.stringify(value)}, input_type=${kind(value)}]${more("unexpected_keyword_argument")}`);
      continue;
    }
    const kinds = p.anyOf ?? [p];
    const fits = kinds.some((k) => (k.type === "null" ? value === null : k.type === "integer" ? Number.isInteger(Number(value)) && value !== null && value !== "" : k.type === "boolean" ? ["true", "false"].includes(String(value)) : typeof value === k.type));
    const string = kinds.find((k) => k.type === "string" && k.pattern);
    if (!fits) problems.push(`${name}\n  Input should be a valid ${kinds[0].type} [type=${kinds[0].type}_type, input_value=${JSON.stringify(value)}, input_type=${kind(value)}]${more(`${kinds[0].type}_type`)}`);
    else if (typeof value === "string" && string && !new RegExp(string.pattern).test(value)) problems.push(`${name}\n  String should match pattern '${string.pattern}' [type=string_pattern_mismatch, input_value='${value}', input_type=str]${more("string_pattern_mismatch")}`);
    out[name] = kinds.some((k) => k.type === "integer") && value !== null ? Number(value) : kinds.some((k) => k.type === "boolean") ? String(value) === "true" : value;
  }
  if (problems.length) throw new ToolError(`${problems.length} validation error${problems.length > 1 ? "s" : ""} for call[${tool.name.replace(/^jira_/, "")}]\n${problems.join("\n")}`);
  for (const [name, p] of Object.entries(properties)) if (out[name] === undefined) out[name] = p.default ?? null;
  return out;
}

/**
 * One tools/call of mcp-atlassian on `jira` as `who` (null: a refused token). `down`: Jira does not answer.
 * `filter`: the server's JIRA_PROJECTS_FILTER. Gives the text and whether it is an error.
 */
export function callJiraTool(jira, name, given, { who, down = false, filter = "" }) {
  const tool = JIRA_TOOLS.find((t) => t.name === name);
  const short = name.replace(/^jira_/, "");
  const host = new URL(jira.base).hostname;
  const lost = `HTTPSConnectionPool(host='${host}', port=443): Max retries exceeded (Caused by ConnectTimeoutError('Connection to ${host} timed out.'))`;
  const api = (method, path, o) => {
    if (down) throw new Error(lost);
    const r = jira.request(who, method, path, o);
    if (r.status === 401) throw new HttpError(401, "Unauthorized (401)");
    if (r.status >= 400) throw new HttpError(r.status, [...r.body.errorMessages, ...Object.values(r.body.errors)].join("\n"));
    return r.body;
  };
  // get_fields, get_project_issue_types and get_create_fields log a failure and give an empty list.
  const orEmpty = (f) => {
    try {
      return f();
    } catch {
      return [];
    }
  };
  // A refused token: most tools say REFUSED (at the end of this function); a create says only what the HTTP client said.
  const refused = (f) => {
    try {
      return f();
    } catch (e) {
      throw e.status === 401 || e.status === 403 ? new Error(REFUSED(e.status)) : e;
    }
  };
  const raw401 = (f) => {
    try {
      return f();
    } catch (e) {
      throw new Error(e.message);
    }
  };
  const seg = encodeURIComponent;
  const allowed = filter.trim() ? new Set(list(filter).map((k) => k.toUpperCase())) : null;
  const denied = (kind, value) => new ToolError(`Error calling tool '${short}': Jira ${kind} '${value}' is outside the configured JIRA_PROJECTS_FILTER or could not be verified.`);
  const show = (issue, asked, o = {}) => simplified(issue, asked, { allowed, ...o });
  const parse = (raw, what) => {
    if (raw === null || (typeof raw === "string" && !raw.trim())) return {};
    let v;
    try {
      v = JSON.parse(raw);
    } catch (e) {
      throw new Error(`${what} is not valid JSON: ${e.message}`);
    }
    if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error(`${what} is not a JSON object (dict).`);
    return v;
  };
  const getIssue = (key, fields = DEFAULT_FIELDS, names) => {
    if (allowed && !list(filter).includes(key.split("-")[0])) throw new Error(`Error retrieving issue ${key}: Issue with project prefix '${key.split("-")[0]}' are restricted by configuration`);
    let issue;
    try {
      issue = api("GET", `issue/${seg(key)}`, { query: { fields } });
    } catch (e) {
      if (e.status === 401 || e.status === 403) throw new Error(REFUSED(e.status));
      if (e.status === 404) throw new Error(`Issue ${key} not found. Verify the issue key and project access.`);
      if (!e.status) throw new Error(`Could not connect to Jira at ${jira.base}. Check that JIRA_URL is correct and the instance is reachable.`);
      throw e;
    }
    if (issue.fields.description) issue.fields.description = jiraToMarkdown(issue.fields.description);
    return show(issue, fields, { browse: jira.base, names });
  };
  const account = (id) => {
    if (/^accountid:/.test(id)) return id.slice(10);
    const same = (x) => String(x).toLowerCase() === id.toLowerCase();
    const u = orEmpty(() => api("GET", "user/search", { query: { username: /^JIRAUSER\d+$/i.test(id) ? "" : id } })).find((x) => [x.name, x.key, x.displayName, x.emailAddress].some(same));
    if (!u) throw new Error(`Could not find account ID for user: ${id}`);
    return u.name;
  };
  /** Names and ids of fields to the API's fields; a name this Jira does not know is dropped, as the real one drops it. */
  const fieldsOf = (values) => {
    const known = orEmpty(() => api("GET", "field"));
    if (!known.length) return { ...values, ...(values.description ? { description: markdownToJira(values.description) } : {}) };
    const out = {};
    for (const [k, v] of Object.entries(values)) {
      if (["parent", "assignee"].includes(k)) continue;
      const id = known.find((f) => f.name.toLowerCase() === k.toLowerCase() || f.id.toLowerCase() === k.toLowerCase())?.id ?? (k.startsWith("customfield_") ? k : null);
      if (!id || id === "project") continue;
      out[id] = id === "description" && v ? markdownToJira(v) : v;
    }
    return out;
  };
  const transitions = (key, expand) =>
    api("GET", `issue/${seg(key)}/transitions`, { query: expand ? { expand: "transitions.fields" } : {} }).transitions.map((t) => {
      const needed = Object.entries(t.fields ?? {}).filter(([, f]) => f.required).map(([k, f]) => ({ key: k, name: f.name, schema: f.schema, allowed_values: f.allowedValues }));
      const c = t.to.statusCategory;
      return {
        id: t.id, name: t.name, to: { id: t.to.id, name: t.to.name, statusCategory: { id: String(c.id), key: c.key, name: c.name } }, to_status: t.to.name,
        has_screen: t.hasScreen, is_conditional: false, ...(needed.length ? { required_fields: needed } : {}),
      };
    });
  const transition = (key, wanted, fields = {}, update = null) => {
    const open = transitions(key);
    const t = open.find((x) => x.id === wanted) ?? open.find((x) => x.name.toLowerCase() === wanted.toLowerCase());
    if (!t) throw new Error(`Transition '${wanted}' not found. Available options: ${open.map((x) => `${x.name} (${x.id})`).join(", ") || "none"}`);
    api("POST", `issue/${seg(key)}/transitions`, { body: { transition: { id: t.id }, fields, ...(update ? { update } : {}) } });
  };
  const worklog = (w) => ({ id: w.id, comment: jiraToMarkdown(w.comment), created: pyDate(w.created), updated: pyDate(w.updated), started: pyDate(w.started), time_spent: w.timeSpent, time_spent_seconds: w.timeSpentSeconds, author: w.author.displayName });
  const logWork = (key, spent, comment, started) => {
    const unit = { w: 604800, d: 86400, h: 3600, m: 60 };
    const total = [...spent.matchAll(/(\d+)([wdhm])/g)].reduce((n, [, v, u]) => n + Number(v) * unit[u], 0) || Number.parseInt(spent, 10) || 60;
    try {
      return api("POST", `issue/${seg(key)}/worklog`, { body: { timeSpentSeconds: total, ...(comment ? { comment: markdownToJira(comment) } : {}), ...(started ? { started } : {}) } });
    } catch (e) {
      throw new Error(`Error adding worklog: ${e.message}`);
    }
  };
  const wrapped = (what, f) => {
    try {
      return f();
    } catch (e) {
      throw e.status ? e : new Error(`${what}: ${e.message}`);
    }
  };

  const run = {
    jira_get_user_profile: (a) => {
      try {
        if (a.user_identifier.toLowerCase() === "me") return { success: true, user: user(api("GET", "myself")) };
        const u = api("GET", "user/search", { query: { username: a.user_identifier } }).find((x) => [x.name, x.key, x.displayName, x.emailAddress].includes(a.user_identifier));
        if (!u) throw new Error(`User '${a.user_identifier}' not found.`);
        return { success: true, user: user(u) };
      } catch (e) {
        return { success: false, error: e.status === 401 ? REFUSED(401) : e.status ? e.message : a.user_identifier === "me" ? `Error processing current user profile: ${e.message}` : e.message, user_identifier: a.user_identifier };
      }
    },
    jira_get_issue: (a) => {
      const sections = a.include === "all" ? ["transitions", "worklogs", "comments", "remote_links", "watchers", "changelog"] : list(a.include).map((s) => ({ worklog: "worklogs", comment: "comments" })[s] ?? s);
      const names = a.use_display_names ? Object.fromEntries(orEmpty(() => api("GET", "field")).filter((f) => f.custom).map((f) => [f.id, f.name])) : undefined;
      const fields = sections.includes("comments") && a.fields !== "*all" ? `${a.fields},comment` : a.fields;
      const out = getIssue(a.issue_key, fields.split(",").map((s) => s.trim()).filter(Boolean).join(","), names);
      if (sections.includes("comments")) out.comments ??= [];
      if (sections.includes("changelog")) out.changelogs ??= [];
      if (sections.includes("remote_links")) out.remote_links = [];
      if (sections.includes("transitions")) out.transitions = transitions(a.issue_key);
      if (sections.includes("watchers")) out.watchers = {};
      if (sections.includes("worklogs")) out.worklogs = run.jira_get_worklog(a).worklogs;
      return out;
    },
    jira_search: (a) => {
      const order = /\border\s+by\b[\s\S]*$/i.exec(a.jql)?.[0] ?? "";
      let jql = a.jql.slice(0, a.jql.length - order.length).trim();
      for (const keys of [filter, a.projects_filter]) if (keys?.trim()) jql = `${jql ? `(${jql}) AND ` : ""}(project IN (${list(keys).map((k) => `"${k}"`).join(", ")}))`;
      if (allowed) {
        const foreign = [...a.jql.matchAll(/\b(?:key|issuekey|issue|id|parent)\s*(?:=|!=|in|not\s+in)\s*\(?([^)]*)/gi), ...a.jql.matchAll(/linkedIssues\(([^)]*)/gi)]
          .flatMap((m) => m[1].match(/[A-Za-z][A-Za-z0-9_]*-\d+/g) ?? []).find((k) => !allowed.has(k.split("-")[0].toUpperCase()));
        if (foreign) throw new Error(`Error searching issues: JQL references issue '${foreign}' outside the configured JIRA_PROJECTS_FILTER or could not be verified.`);
      }
      const names = a.use_display_names ? Object.fromEntries(orEmpty(() => api("GET", "field")).filter((f) => f.custom).map((f) => [f.id, f.name])) : undefined;
      const r = wrapped("Error searching issues", () => api("GET", "search", { query: { jql: `${jql} ${order}`.trim(), fields: a.fields, startAt: a.start_at, maxResults: Math.min(a.limit, 50) } }));
      return { total: r.total, start_at: r.startAt, max_results: r.maxResults, issues: r.issues.map((i) => show(i, a.fields, { browse: jira.base, names })) };
    },
    jira_get_all_projects: () => orEmpty(() => api("GET", "project")).filter((p) => !allowed || allowed.has(p.key)).map(({ key, name: n }) => ({ key, name: n })),
    jira_search_projects: (a) => orEmpty(() => api("GET", "projects/picker", { query: { query: a.query } }).projects).filter((p) => !allowed || allowed.has(p.key)).slice(0, a.max_results),
    jira_get_project_issue_types: (a) => orEmpty(() => api("GET", `issue/createmeta/${seg(a.project_key)}/issuetypes`).values).map((t) => ({ id: t.id, name: t.name, description: t.description, subtask: t.subtask })),
    jira_get_create_fields: (a) => orEmpty(() => api("GET", `issue/createmeta/${seg(a.project_key)}/issuetypes/${seg(a.issue_type_id)}`).values).map((f) => ({ field_id: f.fieldId, name: f.name, required: f.required, schema: f.schema })),
    jira_search_fields: (a) => {
      const fields = orEmpty(() => api("GET", "field"));
      if (!a.keyword) return fields.slice(0, a.limit);
      const score = (f) => Math.max(...[f.id, f.name, ...f.clauseNames].map((n) => partial(a.keyword.toLowerCase(), n.toLowerCase())));
      return fields.map((f) => [score(f), f]).sort((x, y) => y[0] - x[0]).slice(0, a.limit).map(([, f]) => f);
    },
    jira_get_field_options: (a) => {
      if (!a.project_key || !a.issue_type) throw new Error("project_key and issue_type are required for Server/DC");
      return a.field_id === REQUIRED.id && jira.required ? [{ id: "1", value: "A" }, { id: "2", value: "B" }] : [];
    },
    jira_get_link_types: (a) => wrapped("Error getting issue link types", () => api("GET", "issueLinkType")).issueLinkTypes.filter((l) => !a.name_filter || l.name.toLowerCase().includes(a.name_filter.toLowerCase())).map(({ id, name: n, inward, outward, self }) => ({ id, name: n, inward, outward, self })),
    jira_get_transitions: (a) => wrapped("Error getting transitions", () => transitions(a.issue_key, a.expand_fields)),
    jira_get_worklog: (a) => {
      try {
        return { worklogs: api("GET", `issue/${seg(a.issue_key)}/worklog`).worklogs.map(worklog) };
      } catch (e) {
        throw new Error(`Error getting worklogs: ${e.message}`);
      }
    },
    jira_create_issue: (a) => {
      const extra = parse(a.additional_fields, "additional_fields");
      if (!a.summary) throw new Error("Summary is required to create an issue. Provide a non-empty summary.");
      if (extra.parent) throw new HttpError(400, "Field 'parent' cannot be set. It is not on the appropriate screen, or unknown.");
      const fields = { project: { key: a.project_key }, summary: a.summary, issuetype: { name: a.issue_type }, ...(a.description ? { description: markdownToJira(a.description) } : {}), ...fieldsOf(extra) };
      const assignee = a.assignee ?? extra.assignee;
      if (assignee) {
        try {
          fields.assignee = { name: account(assignee) };
        } catch (e) {
          throw new Error(`Could not resolve assignee: ${e.message}`);
        }
      }
      const { key } = raw401(() => api("POST", "issue", { body: { fields } }));
      return { message: "Issue created successfully", issue: show(api("GET", `issue/${seg(key)}`), null) };
    },
    jira_update_issue: (a) => {
      const all = { ...parse(a.fields, "fields"), ...parse(a.additional_fields, "additional_fields") };
      if (a.transition) delete all.status;
      const done = [], failed = [];
      const step = (label, what, f) => {
        try {
          f();
          done.push(label);
        } catch (e) {
          failed.push(`${what}: ${e.message}`);
        }
      };
      if (Object.keys(all).length)
        step("fields_updated", "fields_updated", () => {
          try {
            const { status: to, assignee, parent: _p, ...rest } = all;
            const fields = { ...fieldsOf(rest), ...(assignee === undefined ? {} : { assignee: assignee ? (typeof assignee === "object" ? assignee : { name: account(assignee) }) : null }) };
            if (Object.keys(fields).length) api("PUT", `issue/${seg(a.issue_key)}`, { body: { fields } });
            if (to !== undefined) {
              const name2 = typeof to === "object" ? to.name : String(to);
              const t = refused(() => transitions(a.issue_key)).find((x) => [x.to_status.toLowerCase(), x.name.toLowerCase()].includes(name2.toLowerCase()));
              if (!t) throw new Error(`Could not find transition to status '${name2}'`);
              transition(a.issue_key, t.id);
            }
          } catch (e) {
            throw new Error(`Failed to update issue ${a.issue_key}: ${e.message}`);
          }
        });
      if (a.transition) step(`transitioned_to:${a.transition}`, "transition", () => transition(a.issue_key, a.transition));
      if (a.comment) step("comment_added", "comment", () => api("POST", `issue/${seg(a.issue_key)}/comment`, { body: { body: markdownToJira(a.comment) } }));
      if (a.worklog) step("worklog_added", "worklog", () => logWork(a.issue_key, a.worklog, null, a.worklog_started));
      let issue = { key: a.issue_key };
      try {
        issue = getIssue(a.issue_key, a.return_fields);
      } catch (e) {
        failed.push(`refetch: ${e.message}`);
      }
      const message = failed.length ? (done.length ? "Issue update completed with errors" : "Issue update failed") : done.length ? "Issue updated successfully" : "No issue updates were requested";
      return { message, issue, operations_performed: done, operations_failed: failed };
    },
    jira_assign_issue: (a) => {
      try {
        const given2 = a.assignee?.trim().startsWith("{") ? JSON.parse(a.assignee) : a.assignee;
        const who2 = !given2 ? null : typeof given2 === "object" ? given2.name ?? given2.username ?? given2.key : account(given2);
        api("PUT", `issue/${seg(a.issue_key)}/assignee`, { body: { name: who2 } });
        return { message: `Issue ${a.issue_key} assigned successfully`, issue: getIssue(a.issue_key) };
      } catch (e) {
        throw new Error(`Failed to assign issue ${a.issue_key}: Failed to assign issue ${a.issue_key}: ${e.message}`);
      }
    },
    jira_create_issue_link: (a) => {
      wrapped("Error creating issue link", () => api("POST", "issueLink", { body: { type: { name: a.link_type }, inwardIssue: { key: a.inward_issue_key }, outwardIssue: { key: a.outward_issue_key } } }));
      return { success: true, message: `Link created between ${a.inward_issue_key} and ${a.outward_issue_key}`, link_type: a.link_type, inward_issue: a.inward_issue_key, outward_issue: a.outward_issue_key };
    },
    jira_transition_issue: (a) => {
      transition(a.issue_key, a.transition_id, parse(a.fields, "fields"), a.update_data ? parse(a.update_data, "update_data") : null);
      if (a.comment) api("POST", `issue/${seg(a.issue_key)}/comment`, { body: { body: markdownToJira(a.comment) } });
      return { message: `Issue ${a.issue_key} transitioned successfully`, issue: getIssue(a.issue_key) };
    },
    jira_add_worklog: (a) => {
      if (a.original_estimate) orEmpty(() => api("PUT", `issue/${seg(a.issue_key)}`, { body: { fields: { timetracking: { originalEstimate: a.original_estimate } } } }));
      const w = logWork(a.issue_key, a.time_spent, a.comment, a.started);
      return { message: "Worklog added successfully", worklog: { ...worklog(w), original_estimate_updated: !!a.original_estimate, remaining_estimate_updated: !!a.remaining_estimate } };
    },
  };

  try {
    const args = checked(tool, given);
    // servers/scope_guard.py: with the filter, every issue and project a tool names is looked up and checked first.
    if (allowed) {
      for (const p of ["issue_key", "inward_issue_key", "outward_issue_key"]) {
        if (args[p] === undefined || args[p] === null) continue;
        let of = null;
        try {
          of = api("GET", `issue/${seg(args[p])}`, { query: { fields: "project" } }).fields.project.key;
        } catch {}
        if (!of || !allowed.has(of)) throw denied("issue", args[p]);
      }
      if (typeof args.project_key === "string" && !allowed.has(args.project_key.toUpperCase())) throw denied("project", args.project_key);
    }
    return { text: JSON.stringify(run[name](args), null, 2), isError: false };
  } catch (e) {
    if (e instanceof ToolError) return { text: e.message, isError: true };
    if (e.status === 401 || e.status === 403) return { text: `Error calling tool '${short}': ${REFUSED(e.status)}`, isError: true };
    return { text: `Error calling tool '${short}': ${e.message}`, isError: true };
  }
}
