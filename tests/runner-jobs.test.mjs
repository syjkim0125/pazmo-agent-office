import assert from "node:assert/strict";
import test from "node:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { roleJobFactory } from "../src/runtime/runner-jobs.ts";
import { runnerNotReady } from "../src/runners/runner-account.ts";
import { digest } from "../src/core/candidates.ts";
import { tempRoot } from "./runner-fixture.mjs";

function harness({ choice, choose, loggedIn = true, passed = true, codexRuntime, qualify, rediscover, allowedPlugins, pluginDataDir, failingClaude } = {}) {
  const root = tempRoot();
  const bins = {};
  for (const name of ["codex", "claude"]) {
    bins[name] = join(root, name);
    writeFileSync(bins[name], name + " binary", { mode: 0o700 });
  }
  const install = (runner) => ({
    runner, status: "ready", path: bins[runner], version: runner === "codex" ? "0.160.0" : "2.1.280",
    sha256: digest(runner + " binary"), loggedIn, hint: `login ${runner}`,
  });
  const calls = { qualify: [], codex: [], claude: [], evidence: [] };
  const inner = (kind) => (options, prompt) => {
    calls[kind].push({ options, prompt });
    return { binary: options.binary, timeoutMs: options.timeoutMs, supervise: async () => ({ closed: true, result: { exitCode: 0, error: null, stdout: kind } }) };
  };
  let current = choice ?? { runner: "claude", model: "haiku", reasoning: "low" };
  const factory = roleJobFactory({
    choice: (role, taskId) => (choose ? choose(role, taskId) : current),
    installs: () => ({ codex: install("codex"), claude: install("claude") }),
    rediscover: rediscover?.(install, bins),
    qualify: qualify ?? (async (inst, model) => {
      calls.qualify.push({ runner: inst.runner, model, sha256: inst.sha256 });
      return { passed, checks: [{ name: "turn-completed", passed }, { name: "no-host-write", passed: true }], catalog: { path: "/cat.json", digest: "d".repeat(64) } };
    }),
    evidence: { record: (r) => calls.evidence.push(r) },
    executor: "/qualified/executor",
    authHome: "/Users/u/.codex",
    home: "/Users/u",
    pinnedController: "/pinned/controller",
    codexRuntime,
    ...(allowedPlugins ? { allowedPlugins } : {}),
    ...(pluginDataDir ? { pluginDataDir } : {}),
    openExecutor: () => { throw Error("unused"); },
    timeoutMs: 240000,
    jobs: { codex: inner("codex"), claude: inner("claude") },
    ...(failingClaude ? { failingClaude } : {}),
  });
  return { factory, calls, bins, setChoice: (c) => (current = c) };
}
const supervise = (job) => job.supervise("a".repeat(64), 1000, new AbortController().signal);

test("the runner is chosen by role and task, so one task can run two different CLIs", async () => {
  const seen = [];
  const h = harness({
    choose: (role, taskId) => {
      seen.push([role, taskId]);
      return role === "reviewer"
        ? { runner: "claude", model: "haiku", reasoning: null }
        : { runner: "codex", model: "gpt-5.5", reasoning: "high" };
    },
  });
  const review = h.factory("reviewer", "t1", "Review this");
  const build = h.factory("engineer", "t1", "Build this");
  assert.deepEqual(seen, [["reviewer", "t1"], ["engineer", "t1"]], "choice receives the role and the task id");
  await supervise(review);
  await supervise(build);
  assert.equal(h.calls.claude.length, 1);
  assert.equal(h.calls.codex.length, 1);
  assert.equal(h.calls.claude[0].prompt, "Review this");
  assert.equal(h.calls.codex[0].prompt, "Build this");
  assert.deepEqual(
    h.calls.evidence.map((e) => [e.taskId, e.role, e.runner, e.model]),
    [["t1", "reviewer", "claude", "haiku"], ["t1", "engineer", "codex", "gpt-5.5"]],
  );
});

test("a claude choice runs the qualified claude job and records its identity", async () => {
  const h = harness();
  const job = h.factory("reviewer", "task-1", "Review this");
  assert.equal(job.binary, "/qualified/executor");
  const out = await supervise(job);
  assert.equal(out.result.stdout, "claude");
  assert.deepEqual(h.calls.qualify, [{ runner: "claude", model: "haiku", sha256: digest("claude binary") }]);
  const { options, prompt } = h.calls.claude[0];
  assert.equal(prompt, "Review this");
  assert.deepEqual(options.selection, { binary: h.bins.claude, sha256: digest("claude binary"), model: "haiku", effort: "low" });
  assert.equal(options.home, "/Users/u");
  assert.equal(options.env, undefined, "live claude never receives extra environment");
  assert.deepEqual(h.calls.evidence, [{ taskId: "task-1", role: "reviewer", runner: "claude", version: "2.1.280", sha256: digest("claude binary"), model: "haiku", reasoning: "low" }]);
});

test("a claude job gets the plugin list read for this run, and its record names it (M3)", async () => {
  let list = ["a@m"];
  let reads = 0;
  const h = harness({ allowedPlugins: () => (reads++, list) });
  await supervise(h.factory("pm", "t1", "x"));
  assert.deepEqual(h.calls.claude[0].options.allowedPlugins, ["a@m"]);
  assert.deepEqual(h.calls.evidence[0].allowedPlugins, ["a@m"]);
  // Read again for the next run: a running Office picks up a change.
  list = ["a@m", "b@m"];
  await supervise(h.factory("pm", "t1", "x"));
  assert.deepEqual(h.calls.claude[1].options.allowedPlugins, ["a@m", "b@m"]);
  assert.equal(reads, 2);
  assert.equal("pluginDataDir" in h.calls.claude[0].options, false, "the default data root is not named");
  // An Office on another data root names it in the refusal's command.
  const named = harness({ allowedPlugins: () => [], pluginDataDir: "/Users/u/qa-data" });
  await supervise(named.factory("pm", "t1", "x"));
  assert.equal(named.calls.claude[0].options.pluginDataDir, "/Users/u/qa-data");
  // An empty list is as before: nothing passed, nothing recorded.
  list = [];
  await supervise(h.factory("pm", "t1", "x"));
  assert.equal("allowedPlugins" in h.calls.claude[2].options, false);
  assert.equal("allowedPlugins" in h.calls.evidence[2], false);
  // An unreadable list is an empty one (fail closed).
  const broken = harness({ allowedPlugins: () => { throw Object.assign(Error("x"), { code: "PLUGIN_LIST_INVALID" }); } });
  const out = await supervise(broken.factory("pm", "t1", "x"));
  assert.equal(out.result.error, null);
  assert.equal("allowedPlugins" in broken.calls.claude[0].options, false);
  // codex never reads it.
  const codex = harness({ choice: { runner: "codex", model: "gpt-5.5", reasoning: null }, allowedPlugins: () => { throw Error("must not read"); } });
  await supervise(codex.factory("pm", "t1", "x"));
  assert.equal("allowedPlugins" in codex.calls.evidence[0], false);
});

test("a codex choice runs with the qualified catalog and reasoning", async () => {
  const h = harness({ choice: { runner: "codex", model: "gpt-6-sol", reasoning: "high" } });
  await supervise(h.factory("engineer", "task-2", "Implement"));
  const { options } = h.calls.codex[0];
  assert.deepEqual(options.selection, {
    binary: h.bins.codex, sha256: digest("codex binary"), model: "gpt-6-sol",
    catalog: { path: "/cat.json", digest: "d".repeat(64) }, reasoning: "high",
  });
  assert.equal(options.authHome, "/Users/u/.codex");
  assert.equal(options.controller, undefined);
});

test("the choice is fixed when the job is created", async () => {
  const h = harness();
  const job = h.factory("pm", "task-3", "Clarify");
  h.setChoice({ runner: "codex", model: "gpt-5.5", reasoning: null });
  await supervise(job);
  assert.equal(h.calls.claude.length, 1);
  assert.equal(h.calls.codex.length, 0);
});

test("a logged-out runner fails before qualification or any model process", async () => {
  const h = harness({ loggedIn: false });
  const out = await supervise(h.factory("pm", "t", "x"));
  assert.equal(out.closed, true, "nothing started, so no recovery is needed");
  assert.equal(out.result.error, "RUNNER_NOT_READY claude: login claude", "names the runner, then its hint");
  // The team Office reads this very refusal as a runner to wait for.
  assert.deepEqual(runnerNotReady(out.result.error), { runner: "claude", kind: "not_ready", message: "login claude", resetsAt: null });
  assert.equal(h.calls.qualify.length, 0);
  assert.equal(h.calls.claude.length, 0);
});

test("a runner the last discovery saw not ready is discovered again first: logged in since, it runs (D39)", async () => {
  let discoveries = 0;
  const h = harness({
    loggedIn: false,
    rediscover: (install) => async () => {
      discoveries++;
      return { codex: install("codex"), claude: { ...install("claude"), loggedIn: true, hint: "준비됨" } };
    },
  });
  const out = await supervise(h.factory("engineer", "t", "x"));
  assert.equal(out.result.error, null);
  assert.equal(discoveries, 1);
  assert.equal(h.calls.claude.length, 1);
});

test("a runner still not ready after that discovery is refused with the fresh hint, before qualification (D39)", async () => {
  let discoveries = 0;
  const h = harness({
    loggedIn: false,
    rediscover: (install) => async () => {
      discoveries++;
      return { codex: install("codex"), claude: { ...install("claude"), status: "missing", path: undefined, hint: "install claude" } };
    },
  });
  const out = await supervise(h.factory("reviewer", "t", "x"));
  assert.equal(out.closed, true);
  assert.equal(out.result.error, "RUNNER_NOT_READY claude: install claude");
  assert.equal(discoveries, 1, "one discovery per refused run");
  assert.equal(h.calls.qualify.length, 0);
  assert.equal(h.calls.claude.length, 0);
});

test("a discovery that fails ends in a clean refusal from the last one, not a run of unknown state (D39)", async () => {
  const h = harness({ loggedIn: false, rediscover: () => async () => { throw new Error("CANDIDATE_CHANGED"); } });
  const out = await supervise(h.factory("engineer", "t", "x"));
  assert.equal(out.closed, true);
  assert.equal(out.result.error, "RUNNER_NOT_READY claude: login claude");
  assert.equal(h.calls.qualify.length, 0);
});

test("a codex runner that is ready and unchanged is not discovered again (D39, D40)", async () => {
  let discoveries = 0;
  const h = harness({
    choice: { runner: "codex", model: "gpt-5.5", reasoning: null },
    rediscover: (install) => async () => (discoveries++, { codex: install("codex"), claude: install("claude") }),
  });
  const out = await supervise(h.factory("engineer", "t", "x"));
  assert.equal(out.result.error, null);
  assert.equal(discoveries, 0);
  assert.equal(h.calls.codex.length, 1);
});

test("a claude job is discovered again though the last discovery saw it ready: a hook listed since refuses it (D29, D40)", async () => {
  let discoveries = 0;
  const h = harness({
    rediscover: (install) => async () => {
      discoveries++;
      return { codex: install("codex"), claude: { ...install("claude"), blocked: "SessionEnd hook (policySettings)", hint: "remove the hook" } };
    },
  });
  for (const role of ["pm", "lead", "engineer", "reviewer"]) {
    const out = await supervise(h.factory(role, "t", "x"));
    assert.equal(out.closed, true);
    assert.equal(out.result.error, "RUNNER_NOT_READY claude: remove the hook", role);
    // The team Office waits on this refusal like D39's (runner-account.ts).
    assert.equal(runnerNotReady(out.result.error)?.runner, "claude");
  }
  assert.equal(discoveries, 4);
  assert.equal(h.calls.qualify.length, 0);
  assert.equal(h.calls.claude.length, 0);
  assert.equal(h.calls.evidence.length, 0);
});

test("a claude job cancelled while its rediscovery runs is refused as CANCELLED, before qualification (D40)", async () => {
  for (const blocked of [null, "SessionEnd hook (policySettings)"]) {
    let release;
    const h = harness({
      rediscover: (install) => () =>
        new Promise((resolve) => {
          const claude = blocked ? { ...install("claude"), blocked, hint: "remove the hook" } : install("claude");
          release = () => resolve({ codex: install("codex"), claude });
        }),
    });
    const abort = new AbortController();
    const pending = h.factory("engineer", "t", "x").supervise("a".repeat(64), 1000, abort.signal);
    abort.abort();
    release();
    const out = await pending;
    assert.equal(out.closed, true);
    assert.equal(out.result.error, "CANCELLED", `blocked: ${blocked}`);
    assert.equal(h.calls.qualify.length, 0);
    assert.equal(h.calls.claude.length, 0);
  }
});

test("a claude job still ready after that discovery runs, one discovery per job (D40)", async () => {
  let discoveries = 0;
  const h = harness({ rediscover: (install) => async () => (discoveries++, { codex: install("codex"), claude: install("claude") }) });
  assert.equal((await supervise(h.factory("engineer", "t", "x"))).result.error, null);
  assert.equal((await supervise(h.factory("reviewer", "t", "x"))).result.error, null);
  assert.equal(discoveries, 2);
  assert.equal(h.calls.claude.length, 2);
});

test("a claude job whose fresh discovery fails runs from the last one: a failed discovery judges nothing (D29, D40)", async () => {
  let discoveries = 0;
  const h = harness({ rediscover: () => async () => (discoveries++, Promise.reject(new Error("CANDIDATE_CHANGED"))) });
  const out = await supervise(h.factory("engineer", "t", "x"));
  assert.equal(discoveries, 1);
  assert.equal(out.result.error, null);
  assert.equal(h.calls.claude.length, 1);
});

test("a binary changed since discovery is refused before qualification", async () => {
  const h = harness();
  writeFileSync(h.bins.claude, "auto-updated claude");
  const out = await supervise(h.factory("pm", "t", "x"));
  assert.equal(out.closed, true);
  assert.equal(out.result.error, "UNVERIFIED_CONTROLLER_BINARY");
  assert.equal(h.calls.qualify.length, 0);
});

test("a binary changed since discovery whose new discovery fails is refused as unverified, not as a runner to wait for (D39)", async () => {
  let discoveries = 0;
  const h = harness({ rediscover: () => async () => (discoveries++, Promise.reject(new Error("CANDIDATE_CHANGED"))) });
  writeFileSync(h.bins.claude, "auto-updated claude");
  const out = await supervise(h.factory("engineer", "t", "x"));
  assert.equal(discoveries, 1);
  assert.equal(out.closed, true, "nothing started, so no recovery is needed");
  // The team Office counts this refusal as an attempt; it waits only on RUNNER_NOT_READY (runner-account.ts).
  assert.equal(out.result.error, "UNVERIFIED_CONTROLLER_BINARY");
  assert.equal(runnerNotReady(out.result.error), null);
  assert.equal(h.calls.qualify.length, 0);
  assert.equal(h.calls.claude.length, 0);
  assert.equal(h.calls.evidence.length, 0);
});

test("a failed qualification blocks the run and names the failed checks", async () => {
  const h = harness({ passed: false });
  const out = await supervise(h.factory("pm", "t", "x"));
  assert.equal(out.closed, true);
  assert.equal(out.result.error, "RUNNER_QUALIFICATION_FAILED: turn-completed");
  assert.equal(h.calls.claude.length, 0);
  assert.equal(h.calls.evidence.length, 0);
});

test("an explicitly pinned codex runtime keeps the original controller path", async () => {
  const h = harness({ choice: { runner: "codex", model: "gpt-6-sol", reasoning: null }, codexRuntime: "pinned" });
  await supervise(h.factory("lead", "t", "Plan"));
  assert.equal(h.calls.qualify.length, 0);
  assert.equal(h.calls.codex[0].options.controller, "/pinned/controller");
  assert.equal(h.calls.codex[0].options.selection, undefined);
});

test("qualification gets the job's cancel signal; cancelling refuses cleanly", async () => {
  let seen;
  const h = harness({
    qualify: (_i, _m, signal) =>
      new Promise((_r, reject) => {
        seen = signal;
        signal.addEventListener("abort", () => reject(new Error("CANCELLED")), { once: true });
      }),
  });
  const abort = new AbortController();
  const pending = h.factory("pm", "t", "x").supervise("a".repeat(64), 1000, abort.signal);
  await new Promise((r) => setTimeout(r, 20));
  abort.abort();
  const out = await pending;
  assert.equal(seen, abort.signal);
  assert.equal(out.closed, true);
  assert.equal(out.result.error, "CANCELLED");
});

test("an error thrown while qualifying is a closed refusal, not an uncertain run", async () => {
  const h = harness({ qualify: async () => { throw new Error("RUNNER_MODEL_UNKNOWN"); } });
  const out = await supervise(h.factory("pm", "t", "x"));
  assert.equal(out.closed, true);
  assert.equal(out.result.error, "RUNNER_QUALIFICATION_FAILED: RUNNER_MODEL_UNKNOWN");
});

test("an updated binary is rediscovered and requalified instead of refused", async () => {
  const h = harness({
    rediscover: (install) => async () => ({ codex: install("codex"), claude: { ...install("claude"), version: "2.1.281", sha256: digest("updated claude") } }),
  });
  writeFileSync(h.bins.claude, "updated claude");
  const out = await supervise(h.factory("pm", "t", "x"));
  assert.equal(out.result.error, null);
  assert.equal(h.calls.qualify[0].sha256, digest("updated claude"));
  assert.equal(h.calls.evidence[0].version, "2.1.281");
});

test("a blocked codex install is refused before qualification", async () => {
  const h = harness({ choice: { runner: "codex", model: "gpt-5.5", reasoning: null } });
  const base = h.factory;
  const out = await supervise(
    (await import("../src/runtime/runner-jobs.ts")).roleJobFactory({
      choice: () => ({ runner: "codex", model: "gpt-5.5", reasoning: null }),
      installs: () => ({ codex: { runner: "codex", status: "ready", path: h.bins.codex, version: "0.160.0", sha256: digest("codex binary"), loggedIn: true, blocked: "~/.codex/AGENTS.md", hint: "move ~/.codex/AGENTS.md" } }),
      qualify: async () => { throw Error("must not qualify"); },
      evidence: { record() {} },
      executor: "/x", authHome: "/h", home: "/u", pinnedController: "/p",
      openExecutor: () => { throw Error("unused"); }, timeoutMs: 1000,
    })("engineer", "t", "x"),
  );
  assert.equal(out.closed, true);
  assert.match(out.result.error, /^RUNNER_NOT_READY codex: move ~\/\.codex\/AGENTS\.md/);
  void base;
});

test("D21: QA's stand-in claude (PAZMO_QA_FAILING_CLAUDE) fails a claude run on purpose after the usual checks, without starting claude; codex runs as usual", async () => {
  const h = harness({ failingClaude: () => true });
  const out = await supervise(h.factory("pm", "plan-1", "Plan this"));
  assert.deepEqual(out, { closed: true, result: { exitCode: 1, signal: null, stdout: "", stderr: "", timedOut: false, error: "QA_FAILING_CLAUDE" } });
  assert.equal(runnerNotReady(out.result.error), null, "the work's failure, not a runner to wait for");
  assert.equal(h.calls.claude.length, 0, "no claude process, so no call to the API");
  assert.equal(h.calls.qualify.length, 1, "qualified as for a real run");
  h.setChoice({ runner: "codex", model: "gpt-5.5", reasoning: null });
  assert.equal((await supervise(h.factory("engineer", "t1", "Build this"))).result.stdout, "codex");
  const off = harness({ failingClaude: () => false });
  assert.equal((await supervise(off.factory("pm", "plan-1", "Plan this"))).result.stdout, "claude");
});

test("container-office-followups E6: an Engineer run of a Task may take 600 s (or QA's PAZMO_QA_ENGINEER_MS); a Reviewer keeps the factory's 240 s", async () => {
  const { ENGINEER_RUN_MS, taskRunMs } = await import("../src/runtime/live.ts");
  assert.equal(ENGINEER_RUN_MS, 600000, "a whole implementation took 6 to 15 minutes in the kit's measurements: 240 s cut it");
  assert.equal(taskRunMs("engineer", {}), 600000);
  assert.equal(taskRunMs("reviewer", {}), undefined, "the factory's limit");
  assert.equal(taskRunMs("engineer", { PAZMO_QA_ENGINEER_MS: "60000" }), 60000);
  assert.equal(taskRunMs("reviewer", { PAZMO_QA_ENGINEER_MS: "60000" }), undefined);
});

test("a job may have its own time limit (a team plan turn's, PLAN_TURN_MS); the factory's is the default", async () => {
  const { PLAN_TURN_MS } = await import("../src/runtime/live.ts");
  assert.equal(PLAN_TURN_MS, 600000, "a Lead's split took 212 to 233 s on a small repo: 240 s cut it");
  const h = harness({});
  const plain = h.factory("engineer", "t1", "Build this");
  const plan = h.factory("lead", "p1", "Split this", PLAN_TURN_MS);
  assert.equal(plain.timeoutMs, 240000);
  assert.equal(plan.timeoutMs, PLAN_TURN_MS);
  await supervise(plan);
  assert.equal(h.calls.claude[0].options.timeoutMs, PLAN_TURN_MS, "the runner's own job gets it too");
  const pinned = harness({ codexRuntime: "pinned", choice: { runner: "codex", model: "gpt-5.5", reasoning: null } });
  assert.equal(pinned.factory("lead", "p1", "Split this", PLAN_TURN_MS).timeoutMs, PLAN_TURN_MS);
});
