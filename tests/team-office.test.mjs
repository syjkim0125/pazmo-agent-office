import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { OfficeError, locate } from "../src/cli/project.ts";
import { createLeanOffice } from "../src/lean/office.ts";
import { openLeanDb } from "../src/lean/schema.ts";
import { startLifecycleServer } from "../src/lean/server.ts";
import { branchOps } from "../src/team/executor.ts";
import { createTeamOffice, lifecycleView, sharedGate } from "../src/team/office.ts";
import { writeMacLink } from "../src/team/mac.ts";
import { addTeamRepo, readTeam, teamDir } from "../src/team/registry.ts";
import { openTeamStore } from "../src/team/store.ts";
import { blockHookedClaude } from "../src/runtime/runner-settings.ts";
import { PLAN_ID, fakePlanGit, fakePlanLink, leaseOf, planRecord, scriptedTurns } from "./plan-fixture.mjs";

const TOKEN = "a".repeat(64);
const INSTANCE = "b".repeat(32);
const OK = { ok: true };
const LOGGED_OUT = (host) => ({ ok: false, reason: "logged-out", hint: `gh auth login --hostname ${host}` });
const readyCatalog = () => ({
  installs: {
    codex: { runner: "codex", status: "ready", version: "0.160.0", sha256: "a".repeat(64), path: "/c", loggedIn: true, hint: "준비됨" },
    claude: { runner: "claude", status: "ready", version: "2.1.280", sha256: "b".repeat(64), path: "/k", loggedIn: true, hint: "준비됨" },
  },
  models: {
    codex: [{ slug: "gpt-5.5", reasoningLevels: [{ effort: "high" }] }],
    claude: [{ slug: "default" }],
  },
});
/** Both CLIs installed but logged out: no agent's runners are ready. */
const loggedOutCatalog = () => {
  const catalog = readyCatalog();
  for (const install of Object.values(catalog.installs)) Object.assign(install, { loggedIn: false, hint: "로그인 필요" });
  return catalog;
};
const codex = { runner: "codex", model: "gpt-5.5", effort: "high" };
const claude = { runner: "claude", model: "default", effort: null };
const CHECK = { id: "V1", argv: ["npm", "test"], timeoutMs: 60000 };
const MERGE_COMMIT = "f".repeat(40);
/** Lets every pending promise chain of the fakes run (none of them waits on I/O). */
const flush = async () => {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve));
};
/** Waits, a few ms at a time (up to 10 s, for a loaded machine), until `ready()` holds: for chains that wait
 * on real git or SQLite. */
async function until(ready, what) {
  for (let i = 0; i < 2000; i++) {
    if (ready()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.fail(`timed out waiting: ${what}`);
}
const notYours = () => Object.assign(new Error("not yours"), { status: 409, code: "NOT_YOURS" });

/** A Task as the Hub hands it out (only the fields the Office reads). */
const claimed = (taskId, number = 1, storyNumber = 7, extra = {}) => ({
  taskId,
  claimId: `claim-${taskId}`,
  kind: "work",
  number,
  title: `Task ${taskId}`,
  spec: "Add the endpoint.",
  files: [],
  verify: [CHECK],
  storyVerify: [],
  repoId: "r",
  branch: `feature/story-${storyNumber}/task-${number}`,
  story: {
    id: "s",
    number: storyNumber,
    title: "Story",
    body: "",
    risk: "normal",
    branches: [{ repoId: "r", baseBranch: "main", storyBase: `feature/story-${storyNumber}/base` }],
  },
  upstream: [],
  lastFailure: null,
  ...extra,
});

/** A Story link that records its calls; `claimReply` / `claimOpen` / `claimError` shape the next claim, and
 * `on.<call>` replaces the answer of any other call. */
function fakeLink(name, calls) {
  const link = {
    claimReply: null,
    claimOpen: null,
    claimError: null,
    onClaim: null,
    on: {},
    async inbox() {
      calls.push([name, "inbox"]);
      return link.on.inbox ? link.on.inbox() : { mine: null, alerts: [], verifyReady: [] };
    },
    async claimVerify(storyId) {
      calls.push([name, "claimVerify", storyId]);
      return link.on.claimVerify();
    },
    async verified(taskId, claimId, passed, summary) {
      calls.push([name, "verified", taskId, claimId, passed, summary]);
    },
    async finishView(id) {
      calls.push([name, "finishView", id]);
      return link.on.finishView();
    },
    async finishReport(id, report) {
      calls.push([name, "finishReport", id, report]);
      await link.on.finishReport?.(report);
    },
    async claim() {
      calls.push([name, "claim"]);
      link.onClaim?.();
      const error = link.claimError;
      link.claimError = null;
      if (error) throw error;
      return { task: link.claimReply, open: link.claimOpen };
    },
    async task(taskId, claimId) {
      calls.push([name, "task", taskId, claimId]);
      return claimed(taskId);
    },
    async heartbeat(taskId, claimId, stage) {
      calls.push([name, "heartbeat", taskId, claimId, stage]);
      await link.on.heartbeat?.();
    },
    async mergeLock(taskId, claimId) {
      calls.push([name, "mergeLock", taskId, claimId]);
      return link.on.mergeLock ? link.on.mergeLock() : { granted: true, holder: null };
    },
    async mergeUnlock(taskId, claimId) {
      calls.push([name, "mergeUnlock", taskId, claimId]);
    },
    async merged(report) {
      calls.push([name, "merged", report]);
      return { already: false, ready: [] };
    },
    async failed(taskId, claimId, reason) {
      calls.push([name, "failed", taskId, claimId, reason]);
    },
    async rerun(taskId, memo) {
      calls.push([name, "rerun", taskId, memo]);
      return link.on.rerun();
    },
  };
  return link;
}

/** Host git for the executor: the real `ensureCheckout` (a linked worktree of the repo) and a record of the
 * steps that would reach the origin, which never run here. The Task branch's head is what was pushed last. */
function hostGit(host) {
  const real = branchOps(host);
  const g = {
    calls: [],
    remoteTip: null,
    async ensureCheckout(repo, checkout) {
      g.calls.push(["ensureCheckout", repo, checkout]);
      return real.ensureCheckout(repo, checkout);
    },
    async startTaskBranch(checkout, task) {
      g.calls.push(["startTaskBranch", checkout, task.branch, task.storyBase]);
      return { head: g.remoteTip ?? "b".repeat(40) };
    },
    async applyCandidate() {
      g.calls.push(["applyCandidate"]);
    },
    async commitAll() {
      g.calls.push(["commitAll"]);
      return { sha: "c".repeat(40), changed: true };
    },
    async pushTaskBranch(checkout, branch, sha) {
      g.calls.push(["push", branch, sha]);
      g.remoteTip = sha;
    },
    async mergeStoryBase() {
      g.calls.push(["mergeStoryBase"]);
      return { kind: "up-to-date" };
    },
    inMerge: () => false,
  };
  return g;
}

/** GitHub without gh: `found` is the PR `findPr` answers. */
function fakePr() {
  const p = {
    calls: [],
    found: null,
    async ensurePr(remote, request) {
      p.calls.push(["ensurePr", remote, request.head, request.base]);
      return p.found ?? { number: 9, url: "https://github.example.com/team/alpha/pull/9", state: "OPEN", mergeCommit: null };
    },
    async findPr(remote, request) {
      p.calls.push(["findPr", remote, request.head, request.base]);
      return p.found;
    },
    async mergePr(remote, pr) {
      p.calls.push(["mergePr", remote, pr.number, pr.headSha]);
      return { mergeCommit: MERGE_COMMIT };
    },
  };
  return p;
}

/** Live runtimes as the native engine sees them, one per repo engine: starting a
 * run makes it active and records how many runs the whole world had. A planning turn answers the next of
 * `planAnswers` (plan-fixture's scriptedTurns) and is the runtime's run while it lasts (`verifying`). */
function runtimes() {
  const world = {
    list: [],
    starts: [],
    implementations: [],
    /** Runs the engine asked a runtime to stop. */
    stops: [],
    planAnswers: [],
    /** Each planning turn: the runtime's project and how many runs the whole world had. */
    planTurns: [],
    /** Each Story check run: the runtime's project and the check ids. */
    verifies: [],
    running() {
      return this.list.reduce((n, rt) => n + rt.state.active.length, 0);
    },
  };
  world.create = async (_live, project, dataDir, _ledgers, _token, runners) => {
    const rt = {
      project,
      dataDir,
      /** The engine's runner settings, as live.ts gets them. */
      runners,
      closed: false,
      state: { active: [], verifying: false },
      status: () => ({ execution: "ready", active: rt.state.active, verifying: rt.state.verifying, lastError: null }),
      /** A Story check's run in the VM: every check passes. */
      async verify(candidate, checks) {
        world.verifies.push({ project, checks: checks.map((c) => c.id) });
        return checks.map((c) => ({ id: c.id, verdict: "pass", output: "ok" }));
      },
      planTurn(packet, candidate, signal) {
        world.planTurns.push({ project, runningBefore: world.running() });
        return scriptedTurns(rt.state, world.planAnswers)(packet, candidate, signal);
      },
      startPlanning(taskId) {
        world.starts.push({ project, runningBefore: world.running() });
        rt.state.active = [...rt.state.active, { taskId, kind: "planning" }];
      },
      startImplementation(taskId) {
        world.implementations.push({ project, taskId });
        rt.state.active = [...rt.state.active, { taskId, kind: "implementation" }];
      },
      startUnderstanding() {},
      cancelImplementation(taskId) {
        world.stops.push({ project, taskId });
      },
      abort(taskId) {
        world.stops.push({ project, taskId });
      },
      assertIdle() {
        if (rt.state.active.length) throw new OfficeError("TASK_ACTIVE", "Cancel active tasks first.");
      },
      async close() {
        rt.closed = true;
      },
      /** The run ends: the runtime clears it and tells the engine. */
      async settle() {
        rt.state.active = [];
        await rt.onSettled();
      },
    };
    world.list.push(rt);
    return rt;
  };
  world.of = (project) => world.list.find((rt) => rt.project === project);
  return world;
}

/** A temp data root with git repos registered in the team Office. Offices
 * opened by a test close (newest first) before the directory is removed. */
function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "pazmo-team-office-")));
  const cleanups = [];
  t.after(async () => {
    try {
      for (const cleanup of cleanups.reverse()) await cleanup();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
  // The person's git: a HOME with an identity, so a repo gets its first commit (a checkout needs one).
  const home = join(root, "home");
  mkdirSync(home);
  writeFileSync(join(home, ".gitconfig"), "[user]\n\tname = Test Person\n\temail = person@example.com\n");
  const host = { home, pathEnv: process.env.PATH ?? "" };
  const f = {
    root,
    data: join(root, "data"),
    host,
    defer: (cleanup) => cleanups.push(cleanup),
    logs: [],
    calls: [],
    links: new Map(),
    gh: {},
    ghCalls: [],
    planLinks: new Map(),
    planGit: fakePlanGit(),
    world: runtimes(),
    git: hostGit(host),
    pr: fakePr(),
    /** Real git as the person runs it, in `cwd`. */
    run: (cwd, ...args) =>
      execFileSync("git", ["-C", cwd, ...args], { env: { ...process.env, HOME: home }, encoding: "utf8" }).trim(),
    /** A git repo on `host` with one commit (none with `commit: false`), registered; returns its real path. */
    async repo(name, gitHost = "github.example.com", { commit = true } = {}) {
      const dir = join(root, name);
      mkdirSync(dir);
      execFileSync("git", ["init", "-q", dir]);
      f.run(dir, "remote", "add", "origin", `https://${gitHost}/team/${name}.git`);
      if (commit) f.run(dir, "commit", "-q", "--allow-empty", "-m", "initial");
      return (await addTeamRepo(f.data, dir)).project;
    },
    dataDirOf: (dir) => locate(dir, f.data).dataDir,
    checkoutOf: (dir) => join(f.dataDirOf(dir), "story-checkout"),
    /** Gives the repo a Story link (linkOf answers it for the repo's data directory). */
    link(dir, name) {
      const link = fakeLink(name, f.calls);
      f.links.set(f.dataDirOf(dir), link);
      return link;
    },
    /** Gives the repo a plan link (planLinkOf answers it for the repo's data directory) for Hub repo `repoId`. */
    planLink(dir, name, repoId) {
      const link = fakePlanLink(repoId, f.calls, name);
      f.planLinks.set(f.dataDirOf(dir), link);
      return link;
    },
    /** What `start --team --live` gives the Office, with a fake VM runtime, ready runners, and fakes for the
     * git steps that reach the origin and for gh. */
    live: (extra = {}) => ({
      live: {
        controller: join(root, "no-controller"),
        binary: join(root, "no-binary"),
        authHome: join(root, "no-auth"),
        socket: join(root, "no-docker.sock"),
        userHome: root,
        searchPath: "",
      },
      createRuntime: f.world.create,
      runnerCatalog: async () => readyCatalog(),
      git: f.git,
      pr: f.pr,
      planGit: f.planGit,
      ...extra,
    }),
    async open(extra = {}) {
      const office = await createTeamOffice({
        root: f.data,
        token: TOKEN,
        host,
        linkOf: (dataDir) => f.links.get(dataDir) ?? null,
        planLinkOf: (dataDir) => f.planLinks.get(dataDir) ?? null,
        ghOf: async (gitHost) => {
          f.ghCalls.push(gitHost);
          return f.gh[gitHost] ?? OK;
        },
        log: (line) => f.logs.push(line),
        ...extra,
      });
      cleanups.push(() => office.close());
      return office;
    },
  };
  return f;
}

/** The record a team Office left in its store, written the way a previous run would have. */
function storeOf(f) {
  const store = openTeamStore(teamDir(f.data));
  f.defer(() => store.close());
  return store;
}
/** A claim row as stored, read straight from the file. */
function claimRow(f, taskId) {
  const db = new DatabaseSync(join(teamDir(f.data), "team.sqlite"), { readOnly: true });
  try {
    return { ...db.prepare("SELECT state, reason, phase, claim_id FROM team_claims WHERE task_id = ? ORDER BY id DESC").get(taskId) };
  } finally {
    db.close();
  }
}

/** A task left waiting in one of the repo's engines, as a previous Office could leave it: its run was never
 * started (another engine was running). `where` is "lean" (the single lean Office's own data, on the repo) or
 * "story" (the team Office's Story engine, on the Office's checkout of the repo). */
async function waitingTask(f, dir, title, where = "lean") {
  const p = locate(dir, f.data);
  let db, project, dataDir;
  if (where === "lean") {
    ({ project } = p);
    db = openLeanDb(p.dataDir, project);
    dataDir = join(p.dataDir, "lean");
  } else {
    project = f.checkoutOf(dir);
    await branchOps(f.host).ensureCheckout(dir, project);
    dataDir = join(p.dataDir, "story");
    db = openLeanDb(dataDir, project);
  }
  const idle = { status: () => ({ execution: "ready", active: [], lastError: null }), assertIdle() {}, close: async () => {} };
  const office = await createLeanOffice({
    db,
    project,
    dataDir,
    token: TOKEN,
    runnerCatalog: async () => readyCatalog(),
    createRuntime: async () => idle,
    othersActive: () => true,
  });
  try {
    const agent = await office.agents.create({ name: "Alice", work: codex, review: claude });
    return await office.createTask({ title, body: "", agentId: agent.id, risk: "normal" });
  } finally {
    await office.close();
    db.close();
  }
}

test("each repo gets a lane: no link is no-link, a failed gh login is gh, otherwise ready; gh runs once per host", async (t) => {
  const f = fixture(t);
  const a = await f.repo("alpha");
  const b = await f.repo("beta", "ghe.example.com");
  const c = await f.repo("gamma");
  const d = await f.repo("delta");
  for (const [dir, name] of [[a, "a"], [b, "b"], [c, "c"]]) f.link(dir, name);
  f.gh["ghe.example.com"] = LOGGED_OUT("ghe.example.com");
  const office = await f.open();
  const status = office.status();
  assert.deepEqual(status.repos, [
    { project: a, remote: "github.example.com/team/alpha", state: "ready", gh: OK },
    { project: b, remote: "ghe.example.com/team/beta", state: "gh", gh: LOGGED_OUT("ghe.example.com") },
    { project: c, remote: "github.example.com/team/gamma", state: "ready", gh: OK },
    { project: d, remote: "github.example.com/team/delta", state: "no-link", gh: OK },
  ]);
  assert.deepEqual(f.ghCalls.toSorted(), ["ghe.example.com", "github.example.com"], "one gh check per host");
  assert.deepEqual(
    { paused: status.paused, dailyCap: status.dailyCap, today: status.today, claim: status.claim, busy: status.busy },
    { paused: false, dailyCap: 5, today: 0, claim: null, busy: false },
  );
  assert.ok(f.logs.some((line) => line.includes(b) && line.includes("gh auth login --hostname ghe.example.com")), f.logs.join("\n"));
  assert.ok(f.logs.some((line) => line.includes(d) && line.includes("hub-link")), f.logs.join("\n"));
});

test("container-office-followups E4: in the Office image a repo with no Hub link says to run the install line from 내 Mac 화면 again, never pazmo-office hub-link", async (t) => {
  const before = process.env.PAZMO_OFFICE_CONTAINER;
  process.env.PAZMO_OFFICE_CONTAINER = "1";
  t.after(() => (before === undefined ? delete process.env.PAZMO_OFFICE_CONTAINER : (process.env.PAZMO_OFFICE_CONTAINER = before)));
  const f = fixture(t);
  const a = await f.repo("alpha");
  const d = await f.repo("delta");
  f.link(a, "a");
  const office = await f.open({ containerRunner: async () => null, containerToken: () => true });
  assert.equal(office.status().repos[1].state, "no-link");
  const line = f.logs.find((l) => l.includes(`${d}: not claiming yet`));
  assert.equal(line, `team: ${d}: not claiming yet: no Hub link yet; 허브의 내 Mac 화면(/mac)에서 설치 명령을 복사해 Mac 터미널에서 다시 실행하세요.`, f.logs.join("\n"));
  assert.ok(!f.logs.some((l) => l.includes("hub-link --project")), "no command the Mac cannot run");
});

test("with no linkOf, the repo's own hub-link.json is read: none is no-link, a private one links, an unreadable one is no-link and logged", async (t) => {
  const f = fixture(t);
  const a = await f.repo("alpha");
  const b = await f.repo("beta");
  const c = await f.repo("gamma");
  const config = {
    hub: "https://127.0.0.1:1",
    caPem: null,
    fingerprint: null,
    token: "t".repeat(40),
    memberId: "m",
    memberName: "A",
    repoId: "r",
  };
  for (const [dir, mode] of [[b, 0o600], [c, 0o644]]) {
    const dataDir = f.dataDirOf(dir);
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    writeFileSync(join(dataDir, "hub-link.json"), JSON.stringify(config), { mode });
    chmodSync(join(dataDir, "hub-link.json"), mode);
  }
  const office = await f.open({ linkOf: undefined });
  assert.deepEqual(
    office.status().repos.map((r) => [r.project, r.state]),
    [[a, "no-link"], [b, "ready"], [c, "no-link"]],
  );
  assert.ok(f.logs.some((line) => line.includes(c) && line.includes("HUB_LINK_PERMISSIONS")), f.logs.join("\n"));
});

test("every 300000 ms the lanes that are not ready are checked again, in place, and ready lanes are left alone", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const f = fixture(t);
  const a = await f.repo("alpha");
  const b = await f.repo("beta", "ghe.example.com");
  const d = await f.repo("delta");
  const la = f.link(a, "a");
  f.link(b, "b");
  f.gh["ghe.example.com"] = LOGGED_OUT("ghe.example.com");
  // Live, so the claim tick asks the Hub; no drive timer in this test.
  const office = await f.open(f.live({ driveMs: 1e9 }));
  const states = () => office.status().repos.map((r) => r.state);
  assert.deepEqual(states(), ["ready", "gh", "no-link"]);

  // The Hub refuses alpha's token on the first claim tick: the scheduler takes the lane out of use.
  la.claimError = Object.assign(new Error("unauthorized"), { status: 401, code: "UNAUTHORIZED" });
  t.mock.timers.tick(30000);
  await flush();
  assert.deepEqual(states(), ["relink", "gh", "no-link"]);

  // The member fixes all three: logs in to the other host, links delta, links alpha again.
  f.gh["ghe.example.com"] = OK;
  f.link(d, "d");
  const before = f.ghCalls.length;
  t.mock.timers.tick(269999);
  await flush();
  assert.deepEqual(states(), ["relink", "gh", "no-link"], "nothing is checked again before 300000 ms");
  assert.equal(f.ghCalls.length, before);
  t.mock.timers.tick(1);
  await flush();
  assert.deepEqual(states(), ["ready", "ready", "ready"]);
  // Only the host that failed is asked again; alpha's and delta's gh was fine.
  assert.deepEqual(f.ghCalls.slice(before), ["ghe.example.com"]);
  assert.deepEqual(office.status().repos[1].gh, OK);

  // A lane that is ready is not checked again: its host is not asked on the next round.
  f.gh["github.example.com"] = LOGGED_OUT("github.example.com");
  t.mock.timers.tick(300000);
  await flush();
  assert.deepEqual(f.ghCalls.slice(before), ["ghe.example.com"]);
  assert.deepEqual(states(), ["ready", "ready", "ready"]);
});

test("the claim tick runs every 30000 ms and the heartbeat every 60000 ms; status shows the claim", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const f = fixture(t);
  const a = await f.repo("alpha");
  const la = f.link(a, "a");
  la.claimReply = claimed("t1", 3, 7);
  const office = await f.open(f.live({ driveMs: 1e9 }));
  t.mock.timers.tick(29999);
  await flush();
  assert.deepEqual(f.calls, [], "no tick before 30000 ms");
  t.mock.timers.tick(1);
  await flush();
  assert.deepEqual(f.calls, [["a", "inbox"], ["a", "claim"]]);
  const status = office.status();
  assert.deepEqual(status.claim, { storyNumber: 7, taskNumber: 3, title: "Task t1", project: a, phase: "claimed", attempts: 0, waiting: null });
  assert.equal(status.today, 1);

  f.calls.length = 0;
  t.mock.timers.tick(30000);
  await flush();
  // 60000 ms: the claim tick sees the open record and does nothing; the heartbeat goes out.
  assert.deepEqual(f.calls, [["a", "heartbeat", "t1", "claim-t1", "build"]]);
});

test("a claim tick that rejects is logged, and the timers keep running", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const f = fixture(t);
  const a = await f.repo("alpha");
  const la = f.link(a, "a");
  la.claimReply = claimed("t1");
  // Another writer records a Task while the claim is under way: recording this one is OPEN_CLAIM.
  la.onClaim = () => {
    const store = openTeamStore(teamDir(f.data));
    try {
      store.recordClaim(a, claimed("other"), "claim");
    } finally {
      store.close();
    }
  };
  const office = await f.open(f.live({ driveMs: 1e9 }));
  t.mock.timers.tick(30000);
  await flush();
  assert.ok(f.logs.some((line) => line.includes("claim") && line.includes("OPEN_CLAIM")), f.logs.join("\n"));
  assert.equal(office.status().claim.title, "Task other");
  f.calls.length = 0;
  t.mock.timers.tick(30000);
  await flush();
  assert.deepEqual(f.calls, [["a", "heartbeat", "other", "claim-other", "build"]], "the heartbeat still runs");
});

/** A repo's lean data as stored: its tasks' statuses and how many agents it has. */
function leanRows(f, dir) {
  const db = new DatabaseSync(join(f.dataDirOf(dir), "lean", "office.sqlite"), { readOnly: true });
  try {
    return {
      tasks: db.prepare("SELECT id, status FROM tasks ORDER BY id").all().map((row) => ({ ...row })),
      agents: db.prepare("SELECT COUNT(*) AS n FROM agents").get().n,
    };
  } finally {
    db.close();
  }
}
/** A repo's Story engine data as stored: whose project it is, its agents, and its tasks with their agent. */
function storyRows(f, dir) {
  const db = new DatabaseSync(join(f.dataDirOf(dir), "story", "lean", "office.sqlite"), { readOnly: true });
  try {
    return {
      project: db.prepare("SELECT project FROM lean_instance").get().project,
      agents: db.prepare("SELECT id FROM agents ORDER BY created_at, rowid").all().map((row) => row.id),
      tasks: db.prepare("SELECT id, status, agent_id FROM tasks ORDER BY id").all().map((row) => ({ ...row })),
    };
  } finally {
    db.close();
  }
}
const claims = (f) => f.calls.filter(([, what]) => what === "claim").length;

const MAC_FILE = {
  version: 1,
  hub: "https://pazmo-hub.apps.example.com",
  macId: "mac-1",
  macToken: "T".repeat(43),
  memberId: "m1",
  memberName: "김",
  name: "내 Mac",
};
/** A connected Mac as the team Office sees it, in `config`: its link, a Hub client that records the beats (state,
 * detail) and the macId of every client made, a repo check that answers `pending`, and a restart that counts. */
function fakeMac() {
  const m = { beats: [], untils: [], clients: [], syncs: [], restarts: 0, pending: { add: [], remove: [] } };
  m.config = {
    macLinkOf: () => MAC_FILE,
    macClientFor: (file) => {
      m.clients.push(file.macId);
      return {
        async heartbeat(state, detail, until) {
          m.beats.push([state, detail]);
          m.untils.push(until);
        },
        async repos() {
          return [];
        },
        async link() {
          throw new Error("no repo link in this test");
        },
        async revoke() {},
      };
    },
    macSync: async (file) => {
      m.syncs.push(file.macId);
      return m.pending;
    },
    restartSelf: () => {
      m.restarts++;
    },
  };
  return m;
}

test("start --team without --live claims nothing and status says execution locked", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const f = fixture(t);
  const a = await f.repo("alpha");
  f.link(a, "a").claimReply = claimed("t1");
  // The same recording git and gh a live Office gets: a locked one must call neither.
  const office = await f.open({ git: f.git, pr: f.pr });
  assert.equal(office.status().execution, "locked");
  assert.equal(lifecycleView(office.status()).execution, "locked");
  t.mock.timers.tick(90000);
  await flush();
  assert.equal(claims(f), 0, "nothing is claimed while execution is locked");
  const status = office.status();
  assert.equal(status.claim, null);
  assert.equal(status.blockedBy, null);
  assert.equal(status.execution, "locked");
  // A locked Office runs no git on the repo: its Story checkout is made by a live start.
  assert.equal(existsSync(f.checkoutOf(a)), false);
  assert.deepEqual(f.git.calls, []);
  assert.deepEqual(f.pr.calls, []);
});

test("a team Office opens one story engine per repo on its checkout and never opens <repo dataDir>/lean", async (t) => {
  const f = fixture(t);
  const a = await f.repo("alpha");
  const b = await f.repo("beta");
  // Work left in alpha's single lean Office, and the person's folder with a change they have not committed.
  await waitingTask(f, a, "Waiting in alpha");
  const before = leanRows(f, a);
  writeFileSync(join(a, "notes.txt"), "not committed\n");
  const folder = (dir) => ({
    head: f.run(dir, "rev-parse", "HEAD"),
    branch: f.run(dir, "symbolic-ref", "--short", "HEAD"),
    changes: f.run(dir, "status", "--porcelain"),
  });
  const folders = new Map([a, b].map((dir) => [dir, folder(dir)]));
  let discoveries = 0;
  // A slow start: every reading of the clock is 2 s later, so the repo engines open far more than 5 s apart.
  let clock = 1_700_000_000_000;
  const office = await f.open(
    f.live({
      runnerCatalog: async () => {
        discoveries++;
        return readyCatalog();
      },
      now: () => (clock += 2000),
    }),
  );
  await flush();
  assert.equal(discoveries, 1, "the whole start, every repo engine included, runs one runner discovery");
  for (const dir of [a, b]) {
    const checkout = f.checkoutOf(dir);
    // The Office's own checkout: a detached linked worktree of the repo.
    assert.match(f.run(dir, "worktree", "list", "--porcelain"), new RegExp(`worktree ${checkout}\\nHEAD [0-9a-f]{40}\\ndetached`));
    // Its Story engine: the checkout is the project and <repo dataDir>/story the data, with the default agent.
    const rows = storyRows(f, dir);
    assert.equal(rows.project, checkout);
    assert.equal(rows.agents.length, 1, "the default agent was made");
    assert.deepEqual(rows.tasks, []);
    assert.equal(f.world.of(checkout).dataDir, join(f.dataDirOf(dir), "story"));
    // The checkout is no installed Office project: no manifest is made there.
    assert.equal(existsSync(join(checkout, ".pazmo-office", "manifest.json")), false);
    assert.deepEqual(folder(dir), folders.get(dir), "the person's HEAD, branch and changes are as they were");
  }
  assert.deepEqual(f.world.list.map((rt) => rt.project), [f.checkoutOf(a), f.checkoutOf(b)]);
  assert.equal(existsSync(join(f.dataDirOf(b), "lean")), false, "beta's lean data is never made");
  assert.deepEqual(leanRows(f, a), before, "alpha's waiting lean task is untouched");
  assert.deepEqual(f.world.starts, [], "and it does not start");
  assert.equal(office.status().busy, false);
  assert.equal(office.status().execution, "live");
  // `status --team` says it in the lifecycle's words, as `up --team` and `start --team --live` compare them.
  assert.equal(lifecycleView(office.status()).execution, "ready");
});

test("status --team shows phase, attempts and blockedBy", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const f = fixture(t);
  const a = await f.repo("alpha");
  const la = f.link(a, "a");
  // The Hub has nothing to give: this member's failed Task is in the way.
  la.claimOpen = { storyNumber: 7, taskNumber: 2, repoName: "app-be", state: "failed" };
  const office = await f.open(f.live({ driveMs: 1e9 }));
  assert.equal(office.status().blockedBy, null);
  t.mock.timers.tick(30000);
  await flush();
  assert.deepEqual(office.status().blockedBy, { storyNumber: 7, taskNumber: 2, repoName: "app-be", state: "failed" });
  assert.equal(office.status().claim, null);

  // Once the Hub gives a Task, nothing is in the way and the claim shows where it is.
  la.claimOpen = null;
  la.claimReply = claimed("t1", 3, 7);
  t.mock.timers.tick(30000);
  await flush();
  const status = office.status();
  assert.equal(status.blockedBy, null);
  assert.deepEqual(status.claim, { storyNumber: 7, taskNumber: 3, title: "Task t1", project: a, phase: "claimed", attempts: 0, waiting: null });
  const store = storeOf(f);
  // A runner account problem the attempt waits out (D37): which runner, why, its words, since when and until when.
  const message = "You've hit your org's monthly spend limit · your weekly limit resets 4am (Asia/Seoul)";
  const since = Date.UTC(2026, 10, 2, 9, 0);
  store.setPhase("t1", "claimed", { runnerWait: { runner: "claude", kind: "limit", message, since, retryAt: since + 1800000, runs: 1 } });
  assert.deepEqual(office.status().claim.waiting, {
    runner: "claude",
    kind: "limit",
    message,
    since: "2026-11-02T09:00:00.000Z",
    retryAt: "2026-11-02T09:30:00.000Z",
  });
  // Running it again is no longer waiting.
  store.setPhase("t1", "building");
  assert.equal(office.status().claim.waiting, null);
  store.setPhase("t1", "failed", { attempts: 3, runnerWait: null });
  assert.deepEqual(
    { phase: office.status().claim.phase, attempts: office.status().claim.attempts },
    { phase: "failed", attempts: 3 },
  );
});

test("a hook block one repo's discovery found survives a failed claude listing for the other repo's engine (D29, D39)", async (t) => {
  const f = fixture(t);
  const a = await f.repo("alpha");
  const b = await f.repo("beta");
  const hooked = () => {
    const c = readyCatalog();
    c.installs.claude = blockHookedClaude(c.installs.claude, [{ event: "SessionEnd", source: "policySettings" }]);
    return c;
  };
  let catalog = readyCatalog();
  let clock = 1_700_000_000_000;
  await f.open(f.live({ runnerCatalog: async () => catalog, now: () => clock }));
  await flush();
  const engine = (dir) => f.world.of(f.checkoutOf(dir)).runners.settings;
  // Only alpha's engine sees claude's SessionEnd hook (as its rediscovery before a refusal would) …
  catalog = hooked();
  clock += 5000;
  await engine(a).refresh();
  assert.equal(engine(a).catalog.installs.claude.blocked, "SessionEnd hook (policySettings)");
  assert.equal(engine(b).catalog.installs.claude.blocked, undefined);
  // … then the same claude's model and hook listing fails, at alpha's next look and again at beta's.
  catalog = { ...readyCatalog(), models: { ...readyCatalog().models, claude: [] }, claudeUnlisted: true };
  clock += 5000;
  await engine(a).refresh();
  assert.equal(engine(a).catalog.installs.claude.hint, hooked().installs.claude.hint);
  clock += 5000;
  await engine(b).refresh();
  assert.equal(engine(b).catalog.installs.claude.hint, hooked().installs.claude.hint);
});

test("with --live, a Task is claimed only while every repo engine's runners are ready", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const f = fixture(t);
  const a = await f.repo("alpha");
  await f.repo("beta");
  f.link(a, "a").claimReply = claimed("t1");
  let catalog = loggedOutCatalog();
  // The engines keep a runner discovery for 5 s of this clock.
  let clock = 1_700_000_000_000;
  const office = await f.open(f.live({ runnerCatalog: async () => catalog, now: () => clock, driveMs: 1e9 }));
  const tick = async (ms) => {
    clock += ms;
    t.mock.timers.tick(ms);
    await flush();
  };
  await tick(30000);
  assert.equal(claims(f), 0, "no claim while the runners are logged out");
  // The line names the runners of the engine's agent (made with nothing logged in: codex for both jobs).
  assert.ok(
    f.logs.some((line) => line.includes(a) && line.includes("work codex") && line.includes("review codex")),
    f.logs.join("\n"),
  );

  catalog = readyCatalog();
  await tick(30000);
  assert.equal(claims(f), 1);
  assert.equal(office.status().claim.project, a);
  assert.ok(f.logs.some((line) => line.includes("runners are ready")), f.logs.join("\n"));
  // An open record holds every later claim, ready runners or not.
  await tick(60000);
  assert.equal(claims(f), 1);
});

test("with --live, the heartbeat does not wait for the first drive; until that drive settles a NOT_YOURS keeps a verified or merging record, so a merged PR whose claim the PL released is still reported", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const f = fixture(t);
  const a = await f.repo("alpha");
  const la = f.link(a, "a");
  // What a stop left: the PR was merged and no report written yet. Meanwhile the PL released the claim.
  const store = storeOf(f);
  store.recordClaim(a, claimed("t1"), "claim");
  store.setPhase("t1", "merging");
  // The Hub takes a while to answer the first drive's merge lock ask; a heartbeat falls due meanwhile.
  let refuse;
  la.on.mergeLock = () => new Promise((resolve, reject) => {
    refuse = () => reject(notYours());
  });
  la.on.heartbeat = () => {
    throw notYours();
  };
  f.pr.found = { number: 9, url: "https://github.example.com/team/alpha/pull/9", state: "MERGED", mergeCommit: MERGE_COMMIT };
  const heartbeats = () => f.calls.filter(([, what]) => what === "heartbeat").length;
  // No drive timer: only the start's first drive moves the record.
  await f.open(f.live({ beatMs: 1000, driveMs: 1e9 }));
  await until(() => refuse !== undefined, "the first drive asks for the merge lock");
  t.mock.timers.tick(1000);
  await until(() => heartbeats() === 1, "a heartbeat goes out while the first drive runs");
  await flush();
  assert.deepEqual([claimRow(f, "t1").state, claimRow(f, "t1").phase], ["open", "merging"], "kept, not dropped as NOT_YOURS");
  assert.ok(f.logs.some((line) => /NOT_YOURS.*kept until the start's first drive settles/.test(line)), f.logs.join("\n"));

  refuse();
  await until(() => claimRow(f, "t1").phase === "reporting", "the late path writes the merged report");
  t.mock.timers.tick(1000);
  await until(() => claimRow(f, "t1").state !== "open", "the record closes");
  assert.equal(claimRow(f, "t1").state, "done", "reported, not dropped as NOT_YOURS");
  const merged = f.calls.filter(([, what]) => what === "merged").map(([, , report]) => report);
  assert.ok(merged.length >= 1);
  assert.deepEqual(
    { taskId: merged[0].taskId, claimId: merged[0].claimId, prUrl: merged[0].prUrl, mergeCommit: merged[0].mergeCommit },
    { taskId: "t1", claimId: "claim-t1", prUrl: "https://github.example.com/team/alpha/pull/9", mergeCommit: MERGE_COMMIT },
  );
  assert.deepEqual(f.pr.calls[0], ["findPr", "github.example.com/team/alpha", "feature/story-7/task-1", "feature/story-7/base"]);
});

test("with --live, once the first drive has settled, a heartbeat NOT_YOURS drops a merging record as before", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const f = fixture(t);
  const a = await f.repo("alpha");
  const la = f.link(a, "a");
  const store = storeOf(f);
  store.recordClaim(a, claimed("t1"), "claim");
  store.setPhase("t1", "merging");
  // The first drive cannot reach the Hub for the merge lock: it settles without moving the record.
  la.on.mergeLock = () => {
    throw Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" });
  };
  la.on.heartbeat = () => {
    throw notYours();
  };
  await f.open(f.live({ beatMs: 1000, driveMs: 1e9 }));
  await until(() => f.logs.some((line) => /asking for the merge lock failed/.test(line)), "the first drive settles");
  await flush();
  t.mock.timers.tick(1000);
  await until(() => claimRow(f, "t1").state !== "open", "the record closes");
  assert.deepEqual([claimRow(f, "t1").state, claimRow(f, "t1").reason], ["dropped", "NOT_YOURS"]);
});

test("a locked start leaves a verified or merging record for a live start: no heartbeat, never dropped; the live start reports the merged PR", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const f = fixture(t);
  const a = await f.repo("alpha");
  const la = f.link(a, "a");
  const store = storeOf(f);
  store.recordClaim(a, claimed("t1"), "claim");
  const heartbeats = () => f.calls.filter(([, what]) => what === "heartbeat").length;
  // Any other phase keeps its heartbeat in a locked Office.
  const claimedOnly = await f.open({ git: f.git, pr: f.pr });
  t.mock.timers.tick(60000);
  await flush();
  assert.equal(heartbeats(), 1, "a claimed record is still heartbeated");
  await claimedOnly.close();

  // The PR was merged and the Office stopped before writing the report; meanwhile the PL released the claim.
  la.on.mergeLock = () => {
    throw notYours();
  };
  la.on.heartbeat = () => {
    throw notYours();
  };
  f.pr.found = { number: 9, url: "https://github.example.com/team/alpha/pull/9", state: "MERGED", mergeCommit: MERGE_COMMIT };
  for (const phase of ["verified", "merging"]) {
    store.setPhase("t1", phase);
    const locked = await f.open({ git: f.git, pr: f.pr });
    t.mock.timers.tick(180000);
    await flush();
    assert.equal(heartbeats(), 1, `no heartbeat for a ${phase} record`);
    assert.deepEqual([claimRow(f, "t1").state, claimRow(f, "t1").phase], ["open", phase], "kept as it was");
    assert.ok(f.logs.some((line) => line.includes(phase) && line.includes("--live")), f.logs.join("\n"));
    await locked.close();
  }
  assert.deepEqual(f.git.calls, [], "nothing was driven while locked");

  // A live start drives it at once: the late path reports the merged PR. A heartbeat answered NOT_YOURS before
  // that drive settles leaves the record in place.
  await f.open(f.live({ beatMs: 1000, driveMs: 1e9 }));
  t.mock.timers.tick(1000);
  await until(() => claimRow(f, "t1").phase === "reporting" || claimRow(f, "t1").state !== "open", "the merged report is written");
  t.mock.timers.tick(1000);
  await until(() => claimRow(f, "t1").state !== "open", "the record closes");
  assert.equal(claimRow(f, "t1").state, "done");
  const merged = f.calls.filter(([, what]) => what === "merged").map(([, , report]) => report);
  assert.deepEqual([merged[0].prUrl, merged[0].mergeCommit], ["https://github.example.com/team/alpha/pull/9", MERGE_COMMIT]);
});

test("with --live, the runners are checked once for the start, again every 300000 ms while ready, at each claim tick while not, and never when no claim could follow", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const f = fixture(t);
  const a = await f.repo("alpha");
  await f.repo("beta");
  // A linked repo with nothing to give: every claim tick asks the Hub.
  f.link(a, "a");
  let catalog = readyCatalog();
  let discoveries = 0;
  let clock = 1_700_000_000_000;
  await f.open(
    f.live({
      runnerCatalog: async () => {
        discoveries++;
        return catalog;
      },
      now: () => clock,
      driveMs: 1e9,
    }),
  );
  const tick = async (ms) => {
    clock += ms;
    t.mock.timers.tick(ms);
    await flush();
  };
  assert.equal(discoveries, 1, "one discovery for the start");
  for (let i = 0; i < 9; i++) await tick(30000);
  assert.equal(claims(f), 9, "the idle Office still asks the Hub at every tick");
  assert.equal(discoveries, 1, "and runs no discovery while the runners were ready less than 300000 ms ago");
  await tick(30000);
  assert.equal(discoveries, 2, "300000 ms after the last check");

  catalog = loggedOutCatalog();
  for (let i = 0; i < 10; i++) await tick(30000);
  assert.equal(discoveries, 3, "the next due check finds them logged out");
  assert.equal(claims(f), 19, "and that tick claims nothing");
  await tick(30000);
  await tick(30000);
  assert.equal(discoveries, 5, "while not ready, every claim tick checks again");

  // No claim could follow: the daily cap is reached, then the Office is paused. (A store on the Office's
  // clock, so today's claim counts on the Office's day.)
  const store = openTeamStore(teamDir(f.data), () => clock);
  f.defer(() => store.close());
  store.setDailyCap(1);
  store.recordClaim(a, claimed("t0"), "claim");
  store.finishClaim("t0");
  await tick(30000);
  await tick(30000);
  assert.equal(discoveries, 5, "none while the daily cap is reached");
  store.setDailyCap(null);
  store.setPaused(true);
  await tick(30000);
  assert.equal(discoveries, 5, "none while paused");
  store.setPaused(false);
  catalog = readyCatalog();
  await tick(30000);
  assert.equal(discoveries, 6);
  assert.equal(claims(f), 20, "ready again: the tick asks the Hub");
});

test("a live start that cannot make a repo's checkout fails with GIT_FAILED naming that repo, and closes what it opened", async (t) => {
  const f = fixture(t);
  const a = await f.repo("alpha");
  // No commit yet: git cannot make a worktree of it.
  const b = await f.repo("beta", "github.example.com", { commit: false });
  await assert.rejects(f.open(f.live()), (error) => {
    assert.equal(error.code, "GIT_FAILED");
    assert.ok(error.message.includes(b), error.message);
    return true;
  });
  assert.deepEqual(f.world.list.map((rt) => [rt.project, rt.closed]), [[f.checkoutOf(a), true]]);
});

test("with --live, the open record is driven every 10000 ms: a claimed Task goes to its repo's Story engine on the checkout", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const f = fixture(t);
  const a = await f.repo("alpha");
  await f.repo("beta");
  const la = f.link(a, "a");
  la.claimReply = claimed("t1");
  const office = await f.open(f.live());
  const checkout = f.checkoutOf(a);
  t.mock.timers.tick(30000);
  await flush();
  assert.equal(office.status().claim.phase, "claimed");
  assert.deepEqual(f.git.calls.filter(([what]) => what !== "ensureCheckout"), [], "not driven before the next 10000 ms");

  t.mock.timers.tick(10000);
  await until(() => office.status().claim?.phase === "building", "the Task is building");
  assert.deepEqual(f.git.calls.filter(([what]) => what === "startTaskBranch"), [
    ["startTaskBranch", checkout, "feature/story-7/task-1", "feature/story-7/base"],
  ]);
  assert.equal(existsSync(join(checkout, ".pazmo-office", "plans", "story-7-task-1-a1", "story.md")), true);
  assert.equal(existsSync(join(checkout, ".pazmo-office", "manifest.json")), false);
  // The repo's Story engine took it, under its default agent, and its runtime runs it.
  const rows = storyRows(f, a);
  const engineTask = storeOf(f).openClaim().engineTask;
  assert.deepEqual(rows.tasks.find((task) => task.id === engineTask)?.agent_id, rows.agents[0]);
  assert.deepEqual(f.world.implementations, [{ project: checkout, taskId: engineTask }]);
  assert.equal(office.status().busy, true);
  assert.throws(() => office.assertIdle(), { code: "TASK_ACTIVE" });

  // The heartbeat names the engine's stage.
  t.mock.timers.tick(20000);
  await until(() => f.calls.some(([, what]) => what === "heartbeat"), "the heartbeat");
  assert.deepEqual(f.calls.find(([, what]) => what === "heartbeat"), ["a", "heartbeat", "t1", "claim-t1", "build"]);

  // The PL releases it: the record is dropped and the engine stops its run.
  la.on.heartbeat = () => {
    throw notYours();
  };
  t.mock.timers.tick(60000);
  await until(() => claimRow(f, "t1").state === "dropped", "the record is dropped");
  await until(() => f.world.stops.length > 0, "the engine task is stopped");
  assert.deepEqual(f.world.stops, [{ project: checkout, taskId: engineTask }]);
});

test("with --live, a repo engine that settles drives the open record at once", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const f = fixture(t);
  const a = await f.repo("alpha");
  // A run left in alpha's Story engine keeps it busy until it settles.
  await waitingTask(f, a, "Left running", "story");
  const la = f.link(a, "a");
  la.on.rerun = async () => ({ ...claimed("t1"), claimId: "claim-t1-b" });
  // A failed Task the member asked to run again while the Office was stopped.
  const store = storeOf(f);
  store.recordClaim(a, claimed("t1"), "claim");
  store.setPhase("t1", "failed");
  store.requestRerun("use the v2 endpoint");
  // No drive timer: only the start and an engine settle drive the record.
  const office = await f.open(f.live({ driveMs: 1e9 }));
  await until(() => office.status().claim?.phase === "claimed", "the start drive reran the Task");
  assert.deepEqual(f.calls.find(([, what]) => what === "rerun"), ["a", "rerun", "t1", "use the v2 endpoint"]);
  assert.equal(office.status().busy, true);
  await flush();
  assert.deepEqual(f.world.implementations, [], "nothing more without a drive");

  await f.world.of(f.checkoutOf(a)).settle();
  await until(() => office.status().claim?.phase === "building", "the settle drove the new claim into the engine");
  assert.equal(f.world.implementations.length, 1);
  assert.equal(claimRow(f, "t1").claim_id, "claim-t1-b");
});

test("while a repo engine has a run the Office is busy and does not claim; once the run settles it claims", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const f = fixture(t);
  const a = await f.repo("alpha");
  const b = await f.repo("beta");
  f.link(a, "a");
  const lb = f.link(b, "b");
  lb.claimReply = claimed("t1");
  await waitingTask(f, a, "Waiting in alpha", "story");
  const office = await f.open(f.live({ driveMs: 1e9 }));
  await flush();
  assert.deepEqual(f.world.starts, [{ project: f.checkoutOf(a), runningBefore: 0 }], "alpha's waiting task runs");
  assert.equal(office.status().busy, true);
  assert.throws(() => office.assertIdle(), { code: "TASK_ACTIVE" });

  t.mock.timers.tick(30000);
  await flush();
  assert.equal(claims(f), 0, "nothing is claimed while busy");
  assert.equal(office.status().claim, null);

  await f.world.of(f.checkoutOf(a)).settle();
  await flush();
  assert.equal(office.status().busy, false);
  assert.doesNotThrow(() => office.assertIdle());
  t.mock.timers.tick(30000);
  await flush();
  assert.deepEqual(f.calls.filter(([, what]) => what === "claim"), [["a", "claim"], ["b", "claim"]]);
  assert.equal(office.status().claim.project, b);
});

test("repo engines run one at a time: B's waiting task starts once A's run settles", async (t) => {
  const f = fixture(t);
  const a = await f.repo("alpha");
  const b = await f.repo("beta");
  await waitingTask(f, a, "Waiting in alpha", "story");
  await waitingTask(f, b, "Waiting in beta", "story");
  const office = await f.open({ createRuntime: f.world.create, runnerCatalog: async () => readyCatalog() });
  await flush();
  assert.deepEqual(f.world.starts, [{ project: f.checkoutOf(a), runningBefore: 0 }], "beta waits while alpha runs");
  await f.world.of(f.checkoutOf(a)).settle();
  await flush();
  assert.deepEqual(f.world.starts, [
    { project: f.checkoutOf(a), runningBefore: 0 },
    { project: f.checkoutOf(b), runningBefore: 0 },
  ]);
  assert.equal(office.status().busy, true);
});

test("sharedGate: othersActive skips the engine itself and closed peers, and a throwing peer counts as busy", () => {
  const logs = [];
  const gate = sharedGate((line) => logs.push(line));
  const peer = (busy) => ({ busy, refresh: async () => {} });
  const a = gate.join("a"),
    b = gate.join("b"),
    c = gate.join("c");
  // Not attached yet: an engine still being created has no run.
  assert.equal(a.othersActive(), false);
  a.attach(peer(() => true));
  b.attach(peer(() => false));
  c.attach(peer(() => false));
  assert.equal(a.othersActive(), false, "its own run does not count");
  assert.equal(b.othersActive(), true);
  assert.equal(gate.busy(), true);
  c.leave();
  a.leave();
  assert.equal(b.othersActive(), false, "closed peers are skipped");
  assert.equal(gate.busy(), false);
  const d = gate.join("d");
  d.attach(
    peer(() => {
      throw new Error("status failed");
    }),
  );
  assert.equal(b.othersActive(), true, "a peer that cannot answer is treated as running");
  assert.doesNotThrow(() => d.othersActive());
  assert.equal(gate.busy(), true);
  assert.ok(logs.some((line) => line.includes("d") && line.includes("status failed")), logs.join("\n"));
});

test("sharedGate: onSettled refreshes the others in turn from the one after it; failures are logged; closed peers and a stopped gate are skipped", async () => {
  const logs = [];
  const order = [];
  const gate = sharedGate((line) => logs.push(line));
  const members = ["a", "b", "c", "d"].map((name) => gate.join(name));
  const refresh = (name, fail) => async () => {
    order.push(name);
    if (fail === "reject") throw new Error(`${name} refresh failed`);
  };
  members[0].attach({ busy: () => false, refresh: refresh("a") });
  members[1].attach({ busy: () => false, refresh: refresh("b") });
  members[2].attach({ busy: () => false, refresh: refresh("c", "reject") });
  members[3].attach({
    busy: () => false,
    refresh: () => {
      order.push("d");
      throw new Error("d threw");
    },
  });
  await members[1].onSettled();
  assert.deepEqual(order, ["c", "d", "a"], "starts after b, wraps round, skips b");
  assert.ok(logs.some((line) => line.includes("c refresh failed")), logs.join("\n"));
  assert.ok(logs.some((line) => line.includes("d threw")), logs.join("\n"));

  order.length = 0;
  members[0].leave();
  await members[3].onSettled();
  assert.deepEqual(order, ["b", "c"], "a closed peer is not refreshed");

  order.length = 0;
  gate.stop();
  await members[1].onSettled();
  assert.deepEqual(order, [], "nothing is refreshed once the Office stops");
});

test("beginStop stops the timers; close closes every engine and is idempotent", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const f = fixture(t);
  const a = await f.repo("alpha");
  const b = await f.repo("beta");
  f.link(a, "a").claimReply = claimed("t1");
  const office = await f.open(f.live());
  office.beginStop();
  t.mock.timers.tick(300000);
  await flush();
  assert.deepEqual(f.calls, [], "no claim, heartbeat, drive or recheck after the stop began");
  await office.close();
  await office.close();
  assert.deepEqual(
    f.world.list.map((rt) => [rt.project, rt.closed]),
    [[f.checkoutOf(a), true], [f.checkoutOf(b), true]],
  );
});

test("no registered repo is NO_REPOS", async (t) => {
  const f = fixture(t);
  await assert.rejects(f.open(), { code: "NO_REPOS" });
});

test("with no registered repo but a Mac link, the team Office opens with no lanes and claims nothing", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const f = fixture(t);
  writeMacLink(f.data, MAC_FILE);
  // The Mac link is read from its file (the default); only the Hub is a fake.
  const mac = fakeMac();
  const { macLinkOf: _, ...config } = mac.config;
  const office = await f.open(f.live(config));
  const status = office.status();
  assert.deepEqual(status.repos, []);
  assert.equal(status.execution, "live");
  for (let minute = 0; minute < 5; minute++) {
    t.mock.timers.tick(60000);
    await flush();
  }
  assert.deepEqual(f.calls, [], "no lane, so no claim, heartbeat or drive reached a link");
  assert.deepEqual(f.world.list, [], "no repo engine was opened");
  const after = office.status();
  assert.deepEqual([after.claim, after.blockedBy, after.today, after.busy], [null, null, 0, false]);
  // The Mac counts as on: its state goes to the Hub at the start and every minute.
  assert.equal(mac.beats.length, 6);
  assert.deepEqual(mac.beats[0], ["idle", null]);
  assert.deepEqual([...new Set(mac.clients)], ["mac-1"]);
});

test("presence is locked without --live, limited while the open record waits on its runner or the runners are not ready, working while an engine runs or a record moves, else idle", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const beat = async () => {
    t.mock.timers.tick(60000);
    await flush();
  };

  // Locked: started without --live.
  const locked = fixture(t);
  locked.link(await locked.repo("alpha"), "a");
  const lockedMac = fakeMac();
  await locked.open(lockedMac.config);
  await flush();
  assert.deepEqual(lockedMac.beats, [["locked", null]]);

  // Live, but no runner is logged in: limited, naming the runner.
  const notReady = fixture(t);
  notReady.link(await notReady.repo("alpha"), "a");
  const notReadyMac = fakeMac();
  await notReady.open(notReady.live({ runnerCatalog: async () => loggedOutCatalog(), driveMs: 1e9, ...notReadyMac.config }));
  await flush();
  assert.deepEqual(notReadyMac.beats, [["limited", "codex: not_ready"]]);

  // Live and ready: idle; a claimed record moves (working); it waits on its runner's limit (limited); it failed (idle).
  const f = fixture(t);
  const a = await f.repo("alpha");
  f.link(a, "a").claimReply = claimed("t1", 3, 7);
  const mac = fakeMac();
  const office = await f.open(f.live({ driveMs: 1e9, ...mac.config }));
  await flush();
  assert.deepEqual(mac.beats, [["idle", null]]);
  await beat();
  assert.equal(office.status().claim.phase, "claimed");
  await beat();
  assert.deepEqual(mac.beats.at(-1), ["working", null]);
  const store = storeOf(f);
  const since = Date.UTC(2026, 10, 2, 9, 0);
  store.setPhase("t1", "claimed", {
    runnerWait: { runner: "claude", kind: "limit", message: "weekly limit", since, retryAt: since + 1800000, runs: 1 },
  });
  await beat();
  assert.deepEqual(mac.beats.at(-1), ["limited", "claude: limit"]);
  assert.equal(mac.untils.at(-1), since + 1800000, "a record waiting on its runner carries its retryAt");
  store.setPhase("t1", "failed", { attempts: 3, runnerWait: null });
  await beat();
  assert.deepEqual(mac.beats.at(-1), ["idle", null]);
  assert.equal(mac.untils.at(-1), null);
  assert.ok(mac.untils.slice(0, -2).every((u) => u === null), "other states carry null");

  // A repo engine runs a task: working.
  const busy = fixture(t);
  const b = await busy.repo("beta");
  busy.link(b, "b");
  await waitingTask(busy, b, "Waiting in beta", "story");
  const busyMac = fakeMac();
  const busyOffice = await busy.open(busy.live({ driveMs: 1e9, ...busyMac.config }));
  await flush();
  assert.equal(busyOffice.status().busy, true);
  await beat();
  assert.deepEqual(busyMac.beats.at(-1), ["working", null]);
});

test("while a restart is held the Office claims nothing", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const f = fixture(t);
  const a = await f.repo("alpha");
  f.link(a, "a").claimReply = claimed("t1");
  const mac = fakeMac();
  // The default repo check (a links-only sync) over a fake Hub: the member now also owns beta, not registered here.
  let owned = [{ repoId: "r-beta", name: "beta", remote: "github.example.com/team/beta", linked: false }];
  const { macSync: _, ...config } = mac.config;
  let clock = 1_700_000_000_000;
  await f.open(
    f.live({
      ...config,
      macClientFor: (file) => ({ ...mac.config.macClientFor(file), repos: async () => owned }),
      recheckMs: 10000,
      driveMs: 1e9,
      now: () => clock,
    }),
  );
  const tick = async (ms) => {
    clock += ms;
    t.mock.timers.tick(ms);
    await flush();
  };
  await tick(10000);
  assert.equal(mac.restarts, 1, "the repo check restarts the Office for beta");
  assert.ok(f.logs.some((line) => line.includes("beta")), f.logs.join("\n"));
  assert.deepEqual(readTeam(f.data).repos.map((r) => r.project), [a], "a running Office never changes the registry");
  for (let at = 20000; at <= 590000; at += 10000) await tick(10000);
  assert.equal(claims(f), 0, "nothing is claimed while the restart is held");
  assert.equal(mac.restarts, 1);

  // This Office was never stopped, and beta was set aside meanwhile: past 600000 ms it claims again.
  owned = [];
  for (let at = 600000; at <= 640000; at += 10000) await tick(10000);
  assert.equal(claims(f), 1);
  assert.equal(mac.restarts, 1);
});

/** Only claude is ready, so an engine's default agent runs claude for work and review. */
const claudeOnlyCatalog = () => {
  const catalog = readyCatalog();
  Object.assign(catalog.installs.codex, { status: "missing", loggedIn: false, hint: "없음" });
  delete catalog.models.codex;
  return catalog;
};

test("office-in-container: a live Office whose claude roles are ready claims at once; no Mac plugin check holds it (the per-run init check stays)", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const f = fixture(t);
  f.link(await f.repo("alpha"), "a").claimReply = claimed("t1");
  const mac = fakeMac();
  await f.open(f.live({ ...mac.config, runnerCatalog: async () => claudeOnlyCatalog(), driveMs: 1e9 }));
  await flush();
  assert.deepEqual(mac.beats, [["idle", null]]);
  t.mock.timers.tick(30000);
  await flush();
  assert.equal(claims(f), 1);
  assert.equal(f.logs.some((line) => /plugin/.test(line)), false, f.logs.join("\n"));
});

test("office-in-container E5: in the image, a claude that cannot run holds every claim, goes to the Hub as `claude: <kind>`, is said once in the log, and is checked each claim tick until it can", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const f = fixture(t);
  f.link(await f.repo("alpha"), "a").claimReply = claimed("t1");
  const mac = fakeMac();
  let kind = "login";
  await f.open(f.live({ ...mac.config, runnerCatalog: async () => claudeOnlyCatalog(), containerRunner: async () => kind, driveMs: 1e9 }));
  await flush();
  assert.deepEqual(mac.beats, [["limited", "claude: login"]]);
  for (let i = 0; i < 2; i++) {
    t.mock.timers.tick(30000);
    await flush();
  }
  assert.equal(claims(f), 0, "nothing is claimed");
  assert.deepEqual(mac.beats.at(-1), ["limited", "claude: login"]);
  const said = f.logs.filter((line) => line.includes("not claiming"));
  assert.deepEqual(said, ["team: not claiming: claude: login: the claude token is missing, expired or revoked; run the install line again to log in to Claude"]);
  kind = "ca";
  t.mock.timers.tick(30000);
  await flush();
  t.mock.timers.tick(30000);
  await flush();
  assert.deepEqual(mac.beats.at(-1), ["limited", "claude: ca"]);
  assert.equal(claims(f), 0);
  // Fixed: the next claim tick finds it ready and claims.
  kind = null;
  t.mock.timers.tick(30000);
  await flush();
  assert.equal(claims(f), 1);
  assert.ok(f.logs.includes("team: every repo's runners are ready; claiming again"), f.logs.join("\n"));

  // A check that fails is taken as not ready.
  const broken = fixture(t);
  broken.link(await broken.repo("alpha"), "a");
  const brokenMac = fakeMac();
  await broken.open(broken.live({ ...brokenMac.config, runnerCatalog: async () => claudeOnlyCatalog(), containerRunner: async () => { throw new Error("docker went away"); }, driveMs: 1e9 }));
  await flush();
  assert.deepEqual(brokenMac.beats, [["limited", "claude: not_ready"]]);
  assert.ok(broken.logs.some((line) => line.includes("docker went away")), broken.logs.join("\n"));
});

test("office-in-container E5: the start does not wait for the image's claude check (it may outlast the start's limit); nothing is claimed and no presence goes out until it answers, and a check under way is not started twice", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const f = fixture(t);
  f.link(await f.repo("alpha"), "a").claimReply = claimed("t1");
  const mac = fakeMac();
  let release;
  let checks = 0;
  const answer = new Promise((resolve) => (release = resolve));
  const office = await f.open(
    f.live({ ...mac.config, runnerCatalog: async () => claudeOnlyCatalog(), containerRunner: () => (checks++, answer), driveMs: 1e9 }),
  );
  assert.equal(office.status().execution, "live", "the start is done");
  for (let i = 0; i < 2; i++) {
    t.mock.timers.tick(30000);
    await flush();
  }
  assert.deepEqual(mac.beats, [], "no presence before the answer");
  assert.equal(claims(f), 0);
  assert.equal(checks, 1, "the claim ticks waited for the check under way");
  release(null);
  await flush();
  assert.deepEqual(mac.beats, [["idle", null]]);
  t.mock.timers.tick(30000);
  await flush();
  assert.equal(claims(f), 1);
});

test("office-in-container E5: in the image, the claude check's discovery is the image user's home and PATH the repo engines use, also when the shared discovery ran out while the check waited on docker", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const f = fixture(t);
  f.link(await f.repo("alpha"), "a");
  const mac = fakeMac();
  let clock = 1_700_000_000_000;
  const asked = [];
  let checks = 0;
  await f.open(
    f.live({
      ...mac.config,
      now: () => clock,
      runnerCatalog: async (home, pathEnv) => (asked.push([home, pathEnv]), claudeOnlyCatalog()),
      createContainerRunner: (d) => async () => {
        checks++;
        // Two docker inspects outlast the shared discovery's 5 s before the check reads it.
        clock += 6000;
        await d.catalog();
        // Not ready, so each claim tick checks again.
        return "login";
      },
      driveMs: 1e9,
    }),
  );
  await flush();
  for (let i = 0; i < 2; i++) {
    t.mock.timers.tick(30000);
    await flush();
  }
  assert.ok(checks >= 2, `checked ${checks} times`);
  assert.ok(asked.length > 0);
  assert.deepEqual(new Set(asked.map(([home, pathEnv]) => `${home}|${pathEnv}`)), new Set([`${f.root}|`]), JSON.stringify(asked));
});

test("office-in-container E5: in the image, the runners are checked each claim tick while they are not ready even when no repo could be claimed (its Mac's row follows them)", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const f = fixture(t);
  await f.repo("alpha"); // no link: nothing could be claimed
  const mac = fakeMac();
  let checks = 0;
  let kind = "image";
  await f.open(f.live({ ...mac.config, runnerCatalog: async () => claudeOnlyCatalog(), containerRunner: async () => (checks++, kind), driveMs: 1e9 }));
  await flush();
  assert.deepEqual(mac.beats, [["limited", "claude: image"]]);
  const before = checks;
  t.mock.timers.tick(30000);
  await flush();
  assert.equal(checks, before + 1);
  kind = null;
  for (let i = 0; i < 3; i++) {
    t.mock.timers.tick(30000);
    await flush();
  }
  assert.deepEqual(mac.beats.at(-1), ["idle", null], "the next presence after the check");
});

/** The Office image's claude as the runner check sees it from the token file alone: ready while there is a token,
 * `login` once it is gone; `checks` counts the runner checks (each one in the image may start claude). */
const tokenRunner = () => {
  const r = { token: true, checks: 0, reads: 0 };
  r.config = {
    runnerCatalog: async () => claudeOnlyCatalog(),
    containerRunner: async () => (r.checks++, r.token ? null : "login"),
    containerToken: () => (r.reads++, r.token),
  };
  return r;
};

test("office-in-container H9: right after the token file is gone, the next claim tick claims nothing, without waiting for the next runner check or starting claude, and the next heartbeat says `claude: login`; with the token back it claims", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const f = fixture(t);
  f.link(await f.repo("alpha"), "a").claimReply = claimed("t1");
  const mac = fakeMac();
  const runner = tokenRunner();
  // The runners were found ready at the start; the next scheduled runner check is 5 minutes away.
  await f.open(f.live({ ...mac.config, ...runner.config, driveMs: 1e9 }));
  await flush();
  assert.deepEqual(mac.beats, [["idle", null]]);
  const checks = runner.checks;

  runner.token = false;
  t.mock.timers.tick(30000);
  await flush();
  assert.equal(claims(f), 0, "no Task is claimed with the token file gone");
  assert.equal(runner.checks, checks, "the file check alone: no runner check (no claude) in that tick");
  assert.ok(runner.reads > 0);
  assert.deepEqual(
    f.logs.filter((line) => line.includes("not claiming")),
    ["team: not claiming: claude: login: the claude token is missing, expired or revoked; run the install line again to log in to Claude"],
  );
  t.mock.timers.tick(30000);
  await flush();
  assert.deepEqual(mac.beats.at(-1), ["limited", "claude: login"], "the next heartbeat");
  assert.equal(claims(f), 0);

  // The install line logs in again: the next runner check (at once while not ready) finds it ready, and it claims.
  runner.token = true;
  t.mock.timers.tick(30000);
  await flush();
  assert.equal(claims(f), 1);
  assert.ok(f.logs.includes("team: every repo's runners are ready; claiming again"), f.logs.join("\n"));
});

test("office-in-container H9: a waiting plan step is not leased once the token file is gone; it is with the token back", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const f = fixture(t);
  const a = await f.repo("alpha");
  f.link(a, "a");
  const pa = f.planLink(a, "pa", ALPHA_ID);
  pa.lease = planLease(true);
  f.world.planAnswers.push(PLAN_QUESTIONS);
  const mac = fakeMac();
  const runner = tokenRunner();
  await f.open(f.live({ ...mac.config, ...runner.config, driveMs: 1e9 }));
  await flush();
  const checks = runner.checks;

  runner.token = false;
  t.mock.timers.tick(30000);
  await flush();
  assert.equal(planAsked(f), 0, "no plan step is asked for");
  assert.equal(f.calls.some(([, what]) => what === "result"), false, "and no failed plan result goes to the Hub");
  assert.equal(runner.checks, checks);
  t.mock.timers.tick(30000);
  await flush();
  assert.deepEqual(mac.beats.at(-1), ["limited", "claude: login"]);
  assert.equal(planAsked(f), 0);

  runner.token = true;
  t.mock.timers.tick(30000);
  await until(() => f.calls.some(([, what]) => what === "result"), "the plan result");
  assert.equal(planAsked(f), 1);
});

test("office-in-container H9: outside the image no token file is read before a claim (a Mac Office as before)", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const f = fixture(t);
  f.link(await f.repo("alpha"), "a").claimReply = claimed("t1");
  const mac = fakeMac();
  // Not in the image and no check given: there is no claude token file on this Mac, and none is needed.
  await f.open(f.live({ ...mac.config, runnerCatalog: async () => claudeOnlyCatalog(), driveMs: 1e9 }));
  t.mock.timers.tick(30000);
  await flush();
  assert.equal(claims(f), 1);
  assert.equal(f.logs.some((line) => line.includes("claude: login")), false, f.logs.join("\n"));
});

test("a live Office whose runners are not ready is not restarted for a changed repo set, until they are; a locked one is", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const f = fixture(t);
  f.link(await f.repo("alpha"), "a");
  const mac = fakeMac();
  mac.pending = { add: ["beta"], remove: [] };
  let catalog = loggedOutCatalog;
  let clock = 1_700_000_000_000;
  await f.open(f.live({ ...mac.config, runnerCatalog: async () => catalog(), recheckMs: 10000, driveMs: 1e9, now: () => clock }));
  const tick = async (ms) => {
    clock += ms;
    t.mock.timers.tick(ms);
    await flush();
  };
  for (let at = 10000; at <= 30000; at += 10000) await tick(10000);
  assert.equal(mac.restarts, 0, "stopped now, up would refuse with no logged-in runner and leave it off");
  const waiting = f.logs.filter((line) => line.includes("beta"));
  assert.equal(waiting.length, 1, f.logs.join("\n"));
  assert.match(waiting[0], /CLI/);

  // The person logs in: the next check finds the runners ready and restarts.
  catalog = readyCatalog;
  await tick(10000);
  assert.equal(mac.restarts, 1);

  // Locked: today's behaviour, whatever the runners.
  const locked = fixture(t);
  locked.link(await locked.repo("alpha"), "a");
  const lockedMac = fakeMac();
  lockedMac.pending = { add: ["beta"], remove: [] };
  await locked.open({ ...lockedMac.config, runnerCatalog: async () => loggedOutCatalog(), recheckMs: 10000 });
  t.mock.timers.tick(10000);
  await flush();
  assert.equal(lockedMac.restarts, 1);
});

test("a link the repo check mints reaches its lane at once, not one repo check later", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const f = fixture(t);
  const a = await f.repo("alpha");
  const mac = fakeMac();
  const { macSync: _, ...config } = mac.config;
  const minted = [];
  const office = await f.open({
    ...config,
    // The default repo check (a links-only sync) over a fake Hub: alpha is owned and this Mac holds no link for it.
    macClientFor: (file) => ({
      ...mac.config.macClientFor(file),
      repos: async () => [{ repoId: "r-alpha", name: "alpha", remote: "github.example.com/team/alpha", linked: false }],
      async link(repoId) {
        minted.push(repoId);
        f.link(a, "a"); // what the lane reads once the link file is written
        return { token: "L".repeat(43), member: { id: MAC_FILE.memberId, name: MAC_FILE.memberName }, repoId, repoName: "alpha" };
      },
    }),
    recheckMs: 10000,
  });
  assert.equal(office.status().repos[0].state, "no-link");
  // One tick: the lane check runs first (nothing to read yet), then the Mac's repo check mints alpha's link.
  t.mock.timers.tick(10000);
  await until(() => minted.length === 1, "the repo check mints alpha's link");
  await flush();
  assert.deepEqual(minted, ["r-alpha"]);
  assert.equal(office.status().repos[0].state, "ready", "the lane reads the new link in the same tick");
  assert.ok(f.logs.some((line) => line.includes(`${a}: ready again (was no-link)`)), f.logs.join("\n"));
});

test("a claim under way counts as open: the repo check waits for it and the Office is not restarted", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const f = fixture(t);
  const a = await f.repo("alpha");
  const la = f.link(a, "a");
  let answer;
  la.claim = () => new Promise((resolve) => (answer = resolve));
  const mac = fakeMac();
  await f.open(f.live({ ...mac.config, recheckMs: 10000, driveMs: 1e9 }));
  for (let at = 10000; at <= 30000; at += 10000) {
    t.mock.timers.tick(10000);
    await flush();
  }
  assert.equal(typeof answer, "function", "the claim tick waits on the Hub");
  mac.pending = { add: ["beta"], remove: [] };
  t.mock.timers.tick(10000);
  await flush();
  assert.equal(mac.restarts, 0, "not while the claim is under way");
  assert.equal(f.logs.filter((line) => line.includes("beta")).length, 1, f.logs.join("\n"));
  // The Hub gives a Task: it is open now, and the check keeps waiting without another line.
  answer({ task: claimed("t1"), open: null });
  await flush();
  t.mock.timers.tick(10000);
  await flush();
  assert.equal(mac.restarts, 0);
  assert.equal(f.logs.filter((line) => line.includes("beta")).length, 1);
});

test("a team Office with a Mac link beats presence at start and every 60000 ms, and checks the repo set every 300000 ms", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const f = fixture(t);
  await f.repo("alpha");
  const mac = fakeMac();
  await f.open(mac.config);
  await flush();
  assert.deepEqual(mac.beats, [["locked", null]], "one beat at the start");
  t.mock.timers.tick(59999);
  await flush();
  assert.equal(mac.beats.length, 1);
  t.mock.timers.tick(1);
  await flush();
  assert.equal(mac.beats.length, 2);
  assert.equal(mac.syncs.length, 0);
  for (let minute = 2; minute < 5; minute++) {
    t.mock.timers.tick(60000);
    await flush();
  }
  t.mock.timers.tick(59999);
  await flush();
  assert.equal(mac.syncs.length, 0, "no repo check before 300000 ms");
  t.mock.timers.tick(1);
  await flush();
  assert.equal(mac.beats.length, 6);
  assert.deepEqual(mac.syncs, ["mac-1"]);
  assert.equal(mac.restarts, 0, "nothing to add or remove");
});

test("a Mac link file that cannot be used is said once and the Office sends nothing to the Hub", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const f = fixture(t);
  await f.repo("alpha");
  writeMacLink(f.data, MAC_FILE);
  chmodSync(join(teamDir(f.data), "mac-link.json"), 0o644);
  const mac = fakeMac();
  const { macLinkOf: _, ...config } = mac.config;
  await f.open(config);
  t.mock.timers.tick(300000);
  await flush();
  assert.deepEqual([mac.beats, mac.syncs], [[], []]);
  const lines = f.logs.filter((line) => line.includes("chmod 600"));
  assert.equal(lines.length, 1, f.logs.join("\n"));
  assert.ok(!f.logs.join("\n").includes(MAC_FILE.macToken));
});

test("a registered repo whose folder is gone fails the start with REPO_MISSING, naming the path and team remove, before anything opens", async (t) => {
  const f = fixture(t);
  await f.repo("alpha");
  const b = await f.repo("beta");
  rmSync(b, { recursive: true });
  await assert.rejects(f.open(), (error) => {
    assert.equal(error.code, "REPO_MISSING");
    assert.ok(error.message.includes(b), error.message);
    assert.ok(error.message.includes(`pazmo-office team remove --project ${b}`), error.message);
    return true;
  });
  assert.equal(existsSync(join(teamDir(f.data), "team.sqlite")), false, "the team store was not opened");
});

test("a repo engine that cannot open fails the start and closes the engines opened before it", async (t) => {
  const f = fixture(t);
  const a = await f.repo("alpha");
  const b = await f.repo("beta");
  // beta's Story database belongs to another project.
  const other = join(f.root, "other");
  mkdirSync(other);
  openLeanDb(join(f.dataDirOf(b), "story"), other).close();
  await assert.rejects(f.open({ createRuntime: f.world.create, runnerCatalog: async () => readyCatalog() }), {
    code: "DATA_MISMATCH",
  });
  assert.deepEqual(f.world.list.map((rt) => [rt.project, rt.closed]), [[f.checkoutOf(a), true]]);
});

test("the team server answers only the lifecycle routes, with the Bearer token, on 127.0.0.1", async (t) => {
  const calls = [];
  const s = await startLifecycleServer({
    token: TOKEN,
    instance: INSTANCE,
    project: "/data/team",
    engine: "team",
    port: 0,
    status: () => ({ execution: "locked", repos: [], busy: false }),
    assertIdle: () => calls.push("assertIdle"),
    beginStop: () => calls.push("beginStop"),
    onStop: () => calls.push("onStop"),
  });
  t.after(() => s.close());
  const base = `http://127.0.0.1:${s.port}`;
  const bearer = { Authorization: `Bearer ${TOKEN}` };
  assert.equal((await fetch(`${base}/__pazmo/status`)).status, 401);
  const status = await fetch(`${base}/__pazmo/status`, { headers: bearer });
  assert.equal(status.status, 200);
  assert.deepEqual(await status.json(), {
    execution: "locked",
    repos: [],
    busy: false,
    instance: INSTANCE,
    project: "/data/team",
    status: "running",
    engine: "team",
  });
  for (const path of ["/", "/api/board", "/api/session", "/app.js"])
    assert.equal((await fetch(`${base}${path}`, { headers: bearer })).status, 404, path);
  const stop = await fetch(`${base}/__pazmo/stop`, { method: "POST", headers: bearer });
  assert.equal(stop.status, 200);
  assert.deepEqual(await stop.json(), { instance: INSTANCE, project: "/data/team", status: "stopping" });
  await flush();
  assert.deepEqual(calls, ["assertIdle", "beginStop", "onStop"]);
});

test("the team server refuses a stop while a repo engine runs, and a wrong Host", async (t) => {
  const s = await startLifecycleServer({
    token: TOKEN,
    instance: INSTANCE,
    project: "/data/team",
    engine: "team",
    port: 0,
    status: () => ({}),
    assertIdle: () => {
      throw new OfficeError("TASK_ACTIVE", "busy");
    },
    beginStop: () => assert.fail("a refused stop does not begin stopping"),
  });
  t.after(() => s.close());
  const stop = await fetch(`http://127.0.0.1:${s.port}/__pazmo/stop`, {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN}` },
  });
  assert.equal(stop.status, 409);
  assert.equal((await stop.json()).error, "TASK_ACTIVE");
  const { request } = await import("node:http");
  const misdirected = await new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port: s.port, path: "/__pazmo/status", headers: { Host: "evil.example", Authorization: `Bearer ${TOKEN}` } },
      (res) => {
        res.resume();
        resolve(res.statusCode);
      },
    );
    req.on("error", reject);
    req.end();
  });
  assert.equal(misdirected, 421);
});

const ALPHA_ID = "1a1a1a1a-1111-4222-8333-444455556666";
const BETA_ID = "2b2b2b2b-1111-4222-8333-444455556666";
const PLAN_QUESTIONS = { status: "questions", questions: [{ id: "Q1", text: "어느 화면부터 만들까요?", reason: "범위가 바뀝니다." }] };
/** A queued plan over alpha (and beta, unless `only`), leased as L1 at revision 2. */
const planLease = (only = false) =>
  leaseOf(
    planRecord({
      repos: [
        { id: ALPHA_ID, name: "alpha", baseBranch: "main" },
        ...(only ? [] : [{ id: BETA_ID, name: "beta", baseBranch: "main" }]),
      ],
    }),
    { leaseId: "L1", revision: 2 },
  );
const planCalls = (f) => f.calls.filter(([name]) => name.startsWith("p"));
const planAsked = (f) => f.calls.filter(([name, what]) => name.startsWith("p") && what === "next").length;

test("a live Office leases a queued plan on the claim tick before claiming, runs it on the first ready lane's engine and claims no Task in that tick", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const f = fixture(t);
  const a = await f.repo("alpha");
  const b = await f.repo("beta");
  f.link(a, "a").claimReply = claimed("t1");
  f.link(b, "b");
  const pa = f.planLink(a, "pa", ALPHA_ID);
  f.planLink(b, "pb", BETA_ID);
  pa.lease = planLease();
  f.world.planAnswers.push(PLAN_QUESTIONS);
  const office = await f.open(f.live({ driveMs: 1e9 }));
  t.mock.timers.tick(30000);
  await until(() => f.calls.some(([, what]) => what === "result"), "the plan result");
  await flush();
  assert.deepEqual(f.calls, [
    ["pa", "next"],
    [
      "pa",
      "result",
      PLAN_ID,
      "L1",
      2,
      { kind: "questions", questions: [{ id: "Q1", text: "어느 화면부터 만들까요?", reason: "범위가 바뀝니다.", blocking: false }] },
    ],
  ], "the plan first, and no inbox or claim in that tick");
  assert.deepEqual(f.world.planTurns, [{ project: f.checkoutOf(a), runningBefore: 0 }], "on the first ready lane's engine");
  assert.deepEqual(
    f.planGit.calls.filter(([what]) => what === "fetchBaseTip"),
    [
      ["fetchBaseTip", f.checkoutOf(a), "main"],
      ["fetchBaseTip", f.checkoutOf(b), "main"],
    ],
    "each repo from the Office's own checkout of it",
  );
  assert.ok(existsSync(join(teamDir(f.data), "plans", PLAN_ID, "candidate.json")));
  assert.equal(office.status().claim, null);

  // No plan work left: the next tick claims as before.
  t.mock.timers.tick(30000);
  await until(() => claims(f) === 1, "the claim");
  assert.equal(planAsked(f), 2);
  assert.equal(office.status().claim.title, "Task t1");
});

test("hub-story-runs-on-kit E2 (T5): with no old plan step, a live Office's claim tick leases a kit plan's repo split, runs it on the first ready lane's engine, posts the proposal and claims no Task in that tick", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const f = fixture(t);
  const a = await f.repo("alpha");
  const b = await f.repo("beta");
  f.link(a, "a").claimReply = claimed("t1");
  f.link(b, "b");
  const pa = f.planLink(a, "pa", ALPHA_ID);
  f.planLink(b, "pb", BETA_ID);
  pa.kitLease = {
    leaseId: "K1",
    revision: 1,
    plan: {
      id: PLAN_ID, projectId: "p-1", plMemberId: "m-pl", title: "주문 내역", intent: "주문 내역 화면을 만들고 싶습니다.", direct: false,
      repos: [{ id: ALPHA_ID, name: "alpha", baseBranch: "main" }, { id: BETA_ID, name: "beta", baseBranch: "main" }],
    },
  };
  f.world.planAnswers.push({ shares: [{ repo: "beta", text: "주문 내역 API를 더합니다." }, { repo: "alpha", text: "주문 내역 화면을 만듭니다." }] });
  const office = await f.open(f.live({ driveMs: 1e9 }));
  t.mock.timers.tick(30000);
  await until(() => pa.kitCalls.some(([what]) => what === "kitSplitResult"), "the split result");
  await flush();
  assert.deepEqual(pa.kitCalls, [
    ["kitSplitNext"],
    ["kitSplitResult", PLAN_ID, "K1", 1, { kind: "proposal", shares: [{ repoId: BETA_ID, text: "주문 내역 API를 더합니다." }, { repoId: ALPHA_ID, text: "주문 내역 화면을 만듭니다." }] }],
  ]);
  assert.deepEqual(f.calls, [["pa", "next"]], "the old plan route first, and no inbox or claim in that tick");
  assert.deepEqual(f.world.planTurns, [{ project: f.checkoutOf(a), runningBefore: 0 }], "on the first ready lane's engine");
  assert.ok(existsSync(join(teamDir(f.data), "kit-splits", PLAN_ID, "candidate.json")));
  assert.equal(office.status().claim, null);

  t.mock.timers.tick(30000);
  await until(() => claims(f) === 1, "the claim");
  assert.equal(office.status().claim.title, "Task t1");
});

test("hub-story-runs-on-kit E3 (T7): a live Office's claim tick starts a kit share's turn in the background and goes on to claim a Task in the same tick", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const f = fixture(t);
  const a = await f.repo("alpha");
  const b = await f.repo("beta");
  f.link(a, "a").claimReply = claimed("t1");
  f.link(b, "b");
  f.planLink(a, "pa", ALPHA_ID);
  const pb = f.planLink(b, "pb", BETA_ID);
  pb.kitShare = {
    leaseId: "S1",
    share: {
      shareId: "share-1", planId: PLAN_ID, position: 1, repo: { id: BETA_ID, name: "beta", baseBranch: "main" }, text: "주문 내역 API",
      plan: { title: "주문 내역", intent: "주문 내역을 보고 싶습니다.", direct: false, pl: { id: "m-pl", name: "PL" } },
      kit: { version: "0.5.3", commit: "a".repeat(40) }, stage: "starting", turn: 1, cause: "start", waitingOn: "office", work: "turn",
      input: null, messages: [], planDoc: null, reviewDoc: null, commit: null, earlier: [],
    },
  };
  let finish;
  const turns = [];
  const kitSessions = {
    prepare: async () => ({}),
    runTurn: (share, message, signal) => {
      turns.push({ shareId: share.shareId, aborted: () => signal.aborted });
      return new Promise((resolve) => (finish = resolve));
    },
    drop: async () => {},
  };
  const office = await f.open(f.live({ driveMs: 1e9, kitSessions, kitPublish: { push: async () => assert.fail("no push"), merge: async () => assert.fail("no merge") } }));
  t.mock.timers.tick(30000);
  await until(() => claims(f) === 1, "the claim in the same tick");
  assert.deepEqual(turns.map((x) => x.shareId), ["share-1"], "the kit turn runs on the beta repo's lease");
  // share-pool-distribution D10, D11: the Office says what it holds on the link, and the Hub hears at once which runs.
  assert.deepEqual(pb.shareCalls, [["kitShareNext", []], ["kitShareHeartbeat", "share-1", "S1", true]]);
  assert.equal(office.status().idle, false);
  // The turn is still running: it is the lease's heartbeat that goes on, not a second turn.
  t.mock.timers.tick(60000);
  await until(() => pb.shareCalls.filter(([what]) => what === "kitShareHeartbeat").length === 2, "the share's heartbeat");
  assert.deepEqual(pb.shareCalls.filter(([what]) => what === "kitShareHeartbeat").at(-1), ["kitShareHeartbeat", "share-1", "S1", true], "still the one running");
  // The claim ticks meanwhile ask for one more share, listing the one held (a Hub giving one per link hands it back).
  assert.ok(pb.shareCalls.some(([what, held]) => what === "kitShareNext" && held?.join() === "share-1"));
  assert.equal(turns.length, 1);
  finish({ ended: true, message: "크기: 작음. Q1?", request: "/pazmo-story-to-dev:story 주문 내역 API", stage: "talking", plan: null, review: null, branch: "main", commit: "b".repeat(40), code: null, reason: null });
  await until(() => pb.shareCalls.some(([what]) => what === "kitShareReport"), "the report");
  assert.deepEqual(pb.shareCalls.find(([what]) => what === "kitShareReport"), [
    "kitShareReport", "share-1", "S1", 1, { stage: "talking", message: "크기: 작음. Q1?", request: "/pazmo-story-to-dev:story 주문 내역 API" },
  ]);
  await office.close();
  assert.equal(turns[0].aborted(), false);
});

test("no plan is leased while a Task record is open, while an engine runs, while the runners are not ready, or when the Office is locked", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const claimTick = async () => {
    t.mock.timers.tick(30000);
    await flush();
  };

  // A failed Task this person still holds: the plan waits for it.
  const held = fixture(t);
  const a = await held.repo("alpha");
  held.link(a, "a");
  held.planLink(a, "pa", ALPHA_ID).lease = planLease(true);
  const store = storeOf(held);
  store.recordClaim(a, claimed("t0"), "claim");
  store.setPhase("t0", "failed", { attempts: 3 });
  await held.open(held.live({ driveMs: 1e9 }));
  await claimTick();
  assert.equal(planAsked(held), 0, "not while a Task record is open");

  // A repo engine runs.
  const busy = fixture(t);
  const b = await busy.repo("beta");
  busy.link(b, "b");
  const pb = busy.planLink(b, "pb", BETA_ID);
  pb.lease = leaseOf(planRecord({ repos: [{ id: BETA_ID, name: "beta", baseBranch: "main" }] }));
  busy.world.planAnswers.push(PLAN_QUESTIONS);
  await waitingTask(busy, b, "Waiting in beta", "story");
  const busyOffice = await busy.open(busy.live({ driveMs: 1e9 }));
  await flush();
  assert.equal(busyOffice.status().busy, true);
  await claimTick();
  assert.equal(planAsked(busy), 0, "not while an engine runs");
  await busy.world.of(busy.checkoutOf(b)).settle();
  await claimTick();
  await until(() => busy.world.planTurns.length === 1, "the plan once the run settled");

  // The runners are not ready.
  const notReady = fixture(t);
  const c = await notReady.repo("gamma");
  notReady.link(c, "c");
  notReady.planLink(c, "pc", ALPHA_ID).lease = planLease(true);
  await notReady.open(notReady.live({ runnerCatalog: async () => loggedOutCatalog(), driveMs: 1e9 }));
  await claimTick();
  await claimTick();
  assert.equal(planAsked(notReady), 0, "not while the runners are not ready");

  // Locked: started without --live.
  const locked = fixture(t);
  const d = await locked.repo("delta");
  locked.link(d, "d");
  locked.planLink(d, "pd", ALPHA_ID).lease = planLease(true);
  await locked.open();
  await claimTick();
  assert.equal(planAsked(locked), 0, "not when the Office is locked");
  assert.deepEqual(planCalls(locked), []);
});

test("team pause and the daily cap do not hold a plan, and the runners are checked for it", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const f = fixture(t);
  const a = await f.repo("alpha");
  f.link(a, "a").claimReply = claimed("t1");
  const store = storeOf(f);
  store.setPaused(true);
  const pa = f.planLink(a, "pa", ALPHA_ID);
  pa.lease = planLease(true);
  f.world.planAnswers.push(PLAN_QUESTIONS);
  let catalog = loggedOutCatalog();
  let clock = 1_700_000_000_000;
  await f.open(f.live({ runnerCatalog: async () => catalog, now: () => clock, driveMs: 1e9 }));
  const tick = async (ms) => {
    clock += ms;
    t.mock.timers.tick(ms);
    await flush();
  };
  await tick(30000);
  assert.equal(planAsked(f), 0, "the runners are not ready");
  // The person logs in: the paused Office checks its runners for the plan and runs it.
  catalog = readyCatalog();
  await tick(30000);
  await until(() => f.calls.some(([, what]) => what === "result"), "the plan result");
  assert.equal(f.world.planTurns.length, 1);
  assert.equal(claims(f), 0, "paused: no Task is claimed");
});

test("presence is working during a planning step and the Mac restart waits for it", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const f = fixture(t);
  const a = await f.repo("alpha");
  f.link(a, "a");
  f.planLink(a, "pa", ALPHA_ID).lease = planLease(true);
  f.world.planAnswers.push(PLAN_QUESTIONS);
  let release;
  f.planGit.hold = new Promise((resolve) => (release = resolve));
  const mac = fakeMac();
  mac.pending = { add: ["beta"], remove: [] };
  let clock = 1_700_000_000_000;
  // Claim ticks at 5000, 10000, …; presence and the repo set at 7000, 14000, … (never in the same timer tick here).
  const office = await f.open(f.live({ ...mac.config, claimMs: 5000, beatMs: 7000, recheckMs: 7000, driveMs: 1e9, now: () => clock }));
  const tick = async (ms) => {
    clock += ms;
    t.mock.timers.tick(ms);
    await flush();
  };
  await flush();
  assert.deepEqual(mac.beats, [["idle", null]]);
  await tick(5000);
  await until(() => f.planGit.calls.length === 1, "the plan step fetching its repo");
  assert.equal(office.status().busy, false, "no engine runs yet: the step is fetching");
  await tick(2000);
  assert.deepEqual(mac.beats.at(-1), ["working", null]);
  assert.equal(mac.restarts, 0, "the restart waits for the planning step");
  assert.ok(f.logs.some((line) => line.includes("beta")), f.logs.join("\n"));

  release();
  await until(() => f.calls.some(([, what]) => what === "result"), "the plan result");
  await tick(3000);
  await tick(4000);
  assert.equal(mac.restarts, 1, "restarted once the step finished");
  assert.deepEqual(mac.beats.at(-1), ["idle", null]);
});

test("each team Office start makes one lease holder id and gives it to every repo's plan link, also when a repo is read again; another start gets another", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const f = fixture(t);
  const a = await f.repo("alpha");
  const b = await f.repo("beta");
  f.link(a, "a");
  // beta has no Story link yet: its plan link is read again on the repo check.
  const asked = [];
  const planLinkOf = (dataDir, holder) => {
    asked.push([dataDir, holder]);
    return f.planLinks.get(dataDir) ?? null;
  };
  const first = await f.open({ planLinkOf, recheckMs: 1000 });
  assert.deepEqual(asked.map(([dir]) => dir), [f.dataDirOf(a), f.dataDirOf(b)]);
  const holder = asked[0][1];
  assert.match(holder, /^[a-f0-9]{32}$/);
  assert.ok(asked.every(([, h]) => h === holder), "one id for every repo");
  t.mock.timers.tick(1000);
  await until(() => asked.length > 2, "beta's link read again");
  assert.deepEqual(asked.slice(2).map(([dir, h]) => [dir, h]), [[f.dataDirOf(b), holder]], "the same id when read again");
  await first.close();

  const again = [];
  await f.open({ planLinkOf: (dataDir, h) => (again.push(h), null) });
  assert.equal(again.length, 2);
  assert.notEqual(again[0], holder, "a new start, a new holder");
});

test("no plan step starts while the executor's drive still runs a git step on a checkout, though the heartbeat dropped its record meanwhile; it starts once the drive settles", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const f = fixture(t);
  const a = await f.repo("alpha");
  const la = f.link(a, "a");
  const pa = f.planLink(a, "pa", ALPHA_ID);
  pa.lease = planLease(true);
  f.world.planAnswers.push(PLAN_QUESTIONS);
  // A claim left by the last run: the start's first drive prepares it, and its git step hangs.
  const store = storeOf(f);
  store.recordClaim(a, claimed("t1"), "claim");
  let release;
  f.git.startTaskBranch = async (checkout, task) => {
    f.git.calls.push(["startTaskBranch", checkout, task.branch, task.storyBase]);
    await new Promise((resolve) => (release = resolve));
    return { head: "b".repeat(40) };
  };
  la.on.heartbeat = () => {
    throw notYours();
  };
  await f.open(f.live({ beatMs: 1000, driveMs: 1e9 }));
  await until(() => release !== undefined, "the first drive's git step");
  // The heartbeat drops the record (the PL released the claim) while that git step runs.
  t.mock.timers.tick(1000);
  await until(() => claimRow(f, "t1").state === "dropped", "the record dropped");
  la.on.heartbeat = undefined;
  t.mock.timers.tick(30000);
  await flush();
  assert.equal(planAsked(f), 0, "not while the drive runs");
  assert.deepEqual(f.planGit.calls, [], "no planner git beside the executor's");

  release();
  // Claim ticks until the drive has settled and the plan step ran.
  for (let i = 0; i < 400 && !f.calls.some(([, what]) => what === "result"); i++) {
    t.mock.timers.tick(30000);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.ok(f.calls.some(([, what]) => what === "result"), `the plan result once the drive settled\n${f.logs.join("\n")}`);
  assert.equal(f.world.planTurns.length, 1);
});

/** The Story check Task of Story 7 over alpha, as claim-verify gives it to the PL (D47). */
const storyCheck = () =>
  claimed("v1", 9, 7, {
    kind: "verify",
    title: "Story 검증",
    repoId: null,
    branch: null,
    storyVerify: [{ repoId: ALPHA_ID, checks: [CHECK] }],
    story: {
      id: "s",
      number: 7,
      title: "Story",
      body: "",
      risk: "normal",
      branches: [{ repoId: ALPHA_ID, baseBranch: "main", storyBase: "feature/story-7/base" }],
    },
  });
/** Host git of a Story check that records each call and answers one commit. */
function fakeCheckGit() {
  const g = {
    calls: [],
    async checkoutStoryBase(checkout, task) {
      g.calls.push([checkout, task.storyBase, task.repo]);
      return { head: "a".repeat(40) };
    },
  };
  return g;
}

test("a live PL Office takes a ready Story check on the claim tick before claiming, checks the Story base in the VM and reports it (D47)", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const f = fixture(t);
  const a = await f.repo("alpha");
  const la = f.link(a, "a");
  la.on.inbox = () => ({ mine: null, alerts: [], verifyReady: ["s"] });
  la.on.claimVerify = storyCheck;
  la.claimReply = claimed("t1");
  f.planLink(a, "pa", ALPHA_ID);
  const checkGit = fakeCheckGit();
  await f.open(f.live({ driveMs: 1e9, checkGit }));
  t.mock.timers.tick(30000);
  await until(() => f.calls.some(([, what]) => what === "verified"), "the Story check report");
  await flush();
  assert.deepEqual(
    f.calls.filter(([name]) => name === "a").map(([, what]) => what),
    ["inbox", "claimVerify", "heartbeat", "verified"],
    "no Task claim in the tick that ran the check",
  );
  assert.deepEqual(checkGit.calls, [[f.checkoutOf(a), "feature/story-7/base", a]]);
  assert.deepEqual(f.world.verifies, [{ project: f.checkoutOf(a), checks: ["V1"] }]);
  const verified = f.calls.find(([, what]) => what === "verified");
  assert.deepEqual(verified.slice(2, 5), ["v1", "claim-v1", true]);
  assert.equal(verified[5], `Story 검사 통과: 레포 1개, 검사 1개.\n- alpha @ ${"a".repeat(40)}: V1 통과`);
});

test("a PL Office with an open Task record takes no Story check", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const f = fixture(t);
  const a = await f.repo("alpha");
  const la = f.link(a, "a");
  la.on.inbox = () => ({ mine: null, alerts: [], verifyReady: ["s"] });
  la.on.claimVerify = storyCheck;
  f.planLink(a, "pa", ALPHA_ID);
  const store = storeOf(f);
  store.recordClaim(a, claimed("t0"), "claim");
  store.setPhase("t0", "failed", { attempts: 3 });
  await f.open(f.live({ driveMs: 1e9, checkGit: fakeCheckGit() }));
  for (let i = 0; i < 2; i++) {
    t.mock.timers.tick(30000);
    await flush();
  }
  assert.equal(f.calls.filter(([, what]) => what === "claimVerify").length, 0);
  assert.deepEqual(f.world.verifies, []);
});

test("a paused PL Office goes on with the Story check it already holds (after a restart), so the claim keeps its heartbeat", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const f = fixture(t);
  const a = await f.repo("alpha");
  const la = f.link(a, "a");
  la.on.inbox = () => ({ mine: { taskId: "v1", claimId: "claim-v1", storyId: "s", state: "claimed" }, alerts: [], verifyReady: [] });
  la.task = async (taskId, claimId) => {
    f.calls.push(["a", "task", taskId, claimId]);
    return storyCheck();
  };
  f.planLink(a, "pa", ALPHA_ID);
  storeOf(f).setPaused(true);
  await f.open(f.live({ driveMs: 1e9, checkGit: fakeCheckGit() }));
  t.mock.timers.tick(30000);
  await until(() => f.calls.some(([, what]) => what === "verified"), "the held check's report");
  assert.ok(f.calls.some(([, what, ...rest]) => what === "heartbeat" && rest[2] === "verify"));
  assert.equal(f.calls.filter(([, what]) => what === "claimVerify").length, 0);
});

test("presence is working while a Story check runs and idle once it is reported", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const f = fixture(t);
  const a = await f.repo("alpha");
  const la = f.link(a, "a");
  la.on.inbox = () => ({ mine: null, alerts: [], verifyReady: ["s"] });
  la.on.claimVerify = storyCheck;
  f.planLink(a, "pa", ALPHA_ID);
  const checkGit = fakeCheckGit();
  let release;
  const fetched = checkGit.checkoutStoryBase;
  checkGit.checkoutStoryBase = async (checkout, task) => {
    await new Promise((resolve) => (release = resolve));
    return fetched(checkout, task);
  };
  const mac = fakeMac();
  // Claim ticks at 5000, 10000, …; presence at 7000, 14000, … (never in the same timer tick here).
  await f.open(f.live({ ...mac.config, claimMs: 5000, beatMs: 7000, recheckMs: 1e9, driveMs: 1e9, checkGit }));
  await flush();
  assert.deepEqual(mac.beats.at(-1), ["idle", null]);
  t.mock.timers.tick(5000);
  await until(() => release !== undefined, "the Story check fetching its base");
  t.mock.timers.tick(2000);
  await flush();
  assert.deepEqual(mac.beats.at(-1), ["working", null], "the check is under way: no engine runs yet, the git fetch does");
  release();
  await until(() => f.calls.some(([, what]) => what === "verified"), "the report");
  t.mock.timers.tick(7000);
  await flush();
  assert.deepEqual(mac.beats.at(-1), ["idle", null]);
});

test("a paused PL Office takes no Story check", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const f = fixture(t);
  const a = await f.repo("alpha");
  const la = f.link(a, "a");
  la.on.inbox = () => ({ mine: null, alerts: [], verifyReady: ["s"] });
  la.on.claimVerify = storyCheck;
  f.planLink(a, "pa", ALPHA_ID);
  storeOf(f).setPaused(true);
  await f.open(f.live({ driveMs: 1e9, checkGit: fakeCheckGit() }));
  for (let i = 0; i < 2; i++) {
    t.mock.timers.tick(30000);
    await flush();
  }
  assert.ok(f.calls.some(([, what]) => what === "inbox"), "the claim tick ran");
  assert.equal(f.calls.filter(([, what]) => what === "claimVerify").length, 0);
  assert.deepEqual(f.world.verifies, []);
});

/** An approved Story over alpha as the Hub's finish view gives it (D48); with alpha merged once its PR is merged. */
const finishView = (merged = false) => ({
  storyId: "s", number: 7, title: "Story", state: "awaiting_g4", fingerprint: "f".repeat(64), summary: "통과",
  branches: [{ repoId: ALPHA_ID, repoName: "alpha", baseBranch: "main", storyBase: "feature/story-7/base" }],
  checks: { [ALPHA_ID]: [CHECK] },
  verified: { [ALPHA_ID]: "a".repeat(40) },
  approval: { macName: "PL의 MacBook", at: 1, recordHash: "c".repeat(64) },
  repos: merged ? { [ALPHA_ID]: { state: "merged", prNumber: 10, prUrl: "https://github.example.com/team/alpha/pull/10", mergeCommit: "e".repeat(40), reason: null } } : {},
});

test("a live PL Office merges a Story its PL approved on the claim tick, even while paused, and claims nothing in that tick (D48)", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const f = fixture(t);
  const a = await f.repo("alpha");
  const la = f.link(a, "a");
  let merged = false;
  la.on.inbox = () => ({ mine: null, alerts: [], verifyReady: [], finishReady: ["s"] });
  la.on.finishView = () => finishView(merged);
  la.on.finishReport = (r) => {
    if (r.kind === "repo" && r.state === "merged") merged = true;
  };
  la.claimReply = claimed("t1");
  f.planLink(a, "pa", ALPHA_ID);
  storeOf(f).setPaused(true);
  const prep = [];
  const prCalls = [];
  await f.open(
    f.live({
      driveMs: 1e9,
      finishGit: {
        prepare: async (checkout, task) => {
          prep.push([checkout, task.storyBase, task.baseBranch, task.verified, task.repo]);
          return { kind: "current", head: task.verified, check: false };
        },
      },
      finishPr: {
        ensure: async (remote, p) => {
          prCalls.push(["ensure", remote, p.base, p.head]);
          return { number: 10, url: "https://github.example.com/team/alpha/pull/10", state: "OPEN", mergeCommit: null };
        },
        view: async () => ({ state: "OPEN", mergeCommit: null }),
        merge: async (remote, p) => {
          prCalls.push(["merge", remote, p.number, p.headSha]);
          return { mergeCommit: "e".repeat(40) };
        },
      },
    }),
  );
  t.mock.timers.tick(30000);
  await until(() => f.calls.some(([, what, , r]) => what === "finishReport" && r.kind === "done"), "the Story done");
  await flush();
  assert.deepEqual(prep, [[f.checkoutOf(a), "feature/story-7/base", "main", "a".repeat(40), a]]);
  assert.deepEqual(prCalls, [["ensure", "github.example.com/team/alpha", "main", "feature/story-7/base"], ["merge", "github.example.com/team/alpha", 10, "a".repeat(40)]]);
  assert.deepEqual(
    f.calls.filter(([, what]) => what === "finishReport").map(([, , , r]) => [r.kind, r.state]),
    [["repo", "opened"], ["repo", "merged"], ["done", undefined]],
  );
  assert.equal(claims(f), 0, "no Task claim in that tick, and none while paused");
});

/** office-in-container T6: a connected Mac in the image whose Hub names `hub`, the reports its beats carry, and fake
 * image work that records what it was asked. */
function followingMac(hub) {
  const mac = fakeMac();
  const reports = [];
  const images = { prepared: [], replaced: [], async prepare(target) { images.prepared.push(target); return { ok: true }; }, async replace(target) { images.replaced.push(target); }, async retire() {} };
  const config = {
    ...mac.config,
    macClientFor: (file) => ({
      ...mac.config.macClientFor(file),
      async heartbeat(state, detail, until, report) {
        mac.beats.push([state, detail]);
        reports.push(report);
        return { office: hub };
      },
    }),
    version: { commit: "a".repeat(40), auto: true },
    officeImages: images,
  };
  return { mac, reports, images, config };
}

test("office-in-container E3: an Office whose Task is open gets the Hub's image, says it changes once its work ends, and is not replaced meanwhile", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const hub = "b".repeat(40);
  const f = fixture(t);
  f.link(await f.repo("alpha"), "a").claimReply = claimed("t1");
  const m = followingMac(hub);
  const office = await f.open(f.live({ ...m.config, runnerCatalog: async () => claudeOnlyCatalog(), driveMs: 1e9 }));
  await flush();
  assert.deepEqual(m.reports[0], { office: { commit: "a".repeat(40), auto: true }, update: null });
  assert.ok(f.logs.includes("team: Office aaaaaaa 켜짐"), "the Office record says which version came on");
  t.mock.timers.tick(30000);
  await flush();
  assert.equal(claims(f), 1, "the Task is claimed before the Hub's version is known");
  for (let i = 0; i < 4; i++) {
    t.mock.timers.tick(30000);
    await flush();
  }
  assert.deepEqual(m.images.prepared, [hub]);
  assert.deepEqual(m.images.replaced, [], "a Task that is open is never cut");
  assert.deepEqual(m.reports.at(-1).update, { state: "waiting", target: hub, reason: null });
  assert.equal(office.status().idle, false);
  assert.deepEqual(office.status().office, { commit: "a".repeat(40), auto: true });
  assert.ok(f.logs.some((line) => line.includes("지금 하는 일이 끝나기를 기다립니다")), f.logs.join("\n"));
});

test("office-in-container E3: an idle Office replaces its container with the Hub's image and claims nothing from then on; one on the Hub's commit changes nothing", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const hub = "b".repeat(40);
  const f = fixture(t);
  f.link(await f.repo("alpha"), "a");
  const m = followingMac(hub);
  const office = await f.open(f.live({ ...m.config, runnerCatalog: async () => claudeOnlyCatalog(), driveMs: 1e9 }));
  await flush();
  for (let i = 0; i < 4; i++) {
    t.mock.timers.tick(30000);
    await flush();
  }
  assert.deepEqual(m.images.replaced, [hub]);
  assert.equal(office.status().idle, true);
  const before = claims(f);
  for (let i = 0; i < 4; i++) {
    t.mock.timers.tick(30000);
    await flush();
  }
  assert.equal(claims(f), before, "held while the replacer stops this Office");

  const same = fixture(t);
  same.link(await same.repo("alpha"), "a");
  const n = followingMac("a".repeat(40));
  await same.open(same.live({ ...n.config, runnerCatalog: async () => claudeOnlyCatalog(), driveMs: 1e9 }));
  for (let i = 0; i < 6; i++) {
    t.mock.timers.tick(30000);
    await flush();
  }
  assert.deepEqual([n.images.prepared, n.images.replaced], [[], []]);
  assert.ok(n.reports.every((r) => r.update === null));
  assert.ok(claims(same) > 0);
});

test("tracker-records-kit-plans T5: a team Office whose Mac is connected tells the Hub at its start that it has no tracker token, without claude, and asks the Hub again each Mac check but tells it again only when something changed", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const f = fixture(t);
  f.link(await f.repo("alpha"), "a");
  const mac = fakeMac();
  const SERVER = { kind: "image", ref: `ghcr.io/team/tracker-mcp@sha256:${"a".repeat(64)}`, settings: [], tokenName: "JIRA_PERSONAL_TOKEN" };
  const reports = [];
  let asked = 0;
  await f.open({
    ...mac.config,
    macClientFor: (file) => ({
      ...mac.config.macClientFor(file),
      async tracker() {
        asked++;
        return { server: SERVER, projectChecks: [] };
      },
      async reportTrackerToken(r) {
        reports.push(r);
      },
    }),
    trackerTokenFile: join(f.data, "no-tracker-token"),
    trackerRecord: async () => assert.fail("no claude run for a token that is not there"),
  });
  await flush();
  assert.deepEqual(reports, [{ state: "missing" }]);
  t.mock.timers.tick(300000);
  await flush();
  assert.equal(asked, 2, "asked again at the Mac check");
  assert.deepEqual(reports, [{ state: "missing" }], "the same is not told again");
});
