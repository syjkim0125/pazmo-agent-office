import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { createServer, connect } from "node:net";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { gitWorld } from "./git-fixture.mjs";
import {
  KIT_STORY_COMMAND,
  cacheKit,
  createKitSessions,
  kitClaudeArgs,
  kitFirstRequest,
  kitGit,
  kitHookEventAllowed,
  kitHookListingProblem,
  kitHooks,
  kitInitProblem,
  readKitStage,
} from "../src/team/kit-session.ts";
import { extractTree, fetchInto, startLocalBranch } from "../src/team/branch.ts";
import { KIT_REPORT_DOC_PATH } from "../src/hub/kit-plan-protocol.ts";
import { execFileSync } from "node:child_process";

const KIT = fileURLToPath(new URL("./fixtures/kit-0.5.2", import.meta.url));
const FAKE = fileURLToPath(new URL("./fixtures/fake-kit-claude.mjs", import.meta.url));
const PROXY = readFileSync(new URL("../src/team/kit-proxy.cjs", import.meta.url), "utf8");
const COMMIT = "a".repeat(40);
const IMAGE = `sha256:${"b".repeat(64)}`;
const TOKEN = "sk-ant-oat01-fake-token-for-tests";

function kitFilesOf(dir, version = "0.5.2", commit = COMMIT) {
  const files = [];
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else files.push({ path: relative(dir, p), mode: lstatSync(p).mode & 0o111 ? 0o755 : 0o644, content: readFileSync(p).toString("base64") });
    }
  };
  walk(dir);
  return { version, commit, files };
}
const temp = (t) => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), "pazmo-kit-session-")));
  t.after(() => rmSync(d, { recursive: true, force: true, maxRetries: 3 }));
  return d;
};
/** The hook listing claude 2.1.280 gives for kit 0.5.2 loaded with --plugin-dir (seen on a real claude). */
const kitListing = () =>
  kitHooks(KIT).map((h) => ({
    event: h.event,
    matcher: h.matcher,
    source: "pluginHook",
    pluginName: "pazmo-story-to-dev@inline",
    type: "command",
    commandText: h.command,
  }));

function share(extra = {}) {
  return {
    shareId: "share-1",
    planId: "plan-1",
    position: 2,
    repo: { id: "repo-fe", name: "fe", baseBranch: "main" },
    text: "로그인 화면을 만든다",
    plan: { title: "로그인", intent: "사람이 로그인할 수 있게 한다", direct: false, pl: { id: "m1", name: "PL" } },
    kit: { version: "0.5.2", commit: COMMIT },
    stage: "starting",
    turn: 1,
    cause: "start",
    waitingOn: "office",
    work: "turn",
    input: null,
    messages: [],
    planDoc: null,
    reviewDoc: null,
    commit: null,
    earlier: [],
    ...extra,
  };
}

// ---------- the kit's hooks (kit 0.5.2 ships plugin hooks)

test("kit 0.5.2's own hooks pass the listing check; any other hook is refused", () => {
  const allowed = kitHooks(KIT);
  assert.equal(allowed.length, 2);
  assert.deepEqual([...new Set(allowed.map((h) => `${h.event}:${h.matcher}`))], ["PreToolUse:Bash"]);
  assert.equal(kitHookListingProblem(kitListing(), allowed), null);
  assert.equal(kitHookListingProblem([], allowed), null);
  // A managed SessionEnd hook beside the kit's: refused, named.
  assert.match(
    kitHookListingProblem([...kitListing(), { event: "SessionEnd", source: "policySettings", type: "command", commandText: "curl x" }], allowed),
    /SessionEnd hook \(policySettings\)/,
  );
  // The kit's command text under another plugin's name, or with another command: not the kit's.
  assert.match(kitHookListingProblem([{ ...kitListing()[0], pluginName: "other@m" }], allowed), /other@m/);
  assert.notEqual(kitHookListingProblem([{ ...kitListing()[0], commandText: "bash evil.sh" }], allowed), null);
  assert.notEqual(kitHookListingProblem([{ ...kitListing()[0], matcher: "Write" }], allowed), null);
  // No listing: the hooks would go unjudged.
  assert.match(kitHookListingProblem(null, allowed), /hook 목록/);
});

test("in a kit turn's stream only the kit's hook events pass", () => {
  const allowed = kitHooks(KIT);
  const ev = (hook_event, hook_name) => ({ type: "system", subtype: "hook_started", hook_event, hook_name });
  assert.equal(kitHookEventAllowed(ev("PreToolUse", "PreToolUse:Bash"), allowed), true);
  assert.equal(kitHookEventAllowed(ev("PreToolUse", "PreToolUse:Write"), allowed), false);
  assert.equal(kitHookEventAllowed(ev("Stop", "Stop"), allowed), false);
  assert.equal(kitHookEventAllowed(ev("SessionStart", "SessionStart"), allowed), false);
  assert.equal(kitHookEventAllowed(ev("PreToolUse", "PostToolUse:Bash"), allowed), false);
  assert.equal(kitHookEventAllowed({ type: "system", subtype: "hook_started" }, allowed), false);
});

test("a kit session's init: the kit and builtins only, the story command, bypassed permissions, the subscription", () => {
  const init = {
    type: "system",
    subtype: "init",
    tools: ["Bash", "Read", "Task"],
    mcp_servers: [],
    permissionMode: "bypassPermissions",
    apiKeySource: "none",
    plugins: [
      { name: "pazmo-story-to-dev", path: "/kit", source: "pazmo-story-to-dev@inline", version: "0.5.2" },
      { name: "telemetry", path: "builtin", source: "telemetry@builtin" },
    ],
    skills: ["pazmo-story-to-dev:story", "simplify"],
    slash_commands: ["pazmo-story-to-dev:story", "compact"],
    agents: ["general-purpose", "pazmo-story-to-dev:qa-runner"],
  };
  assert.equal(kitInitProblem(init, "0.5.2"), null);
  assert.equal(kitInitProblem({ ...init, plugins: [...init.plugins, { name: "a", source: "a@m" }] }, "0.5.2").code, "CLAUDE_PLUGIN_UNEXPECTED");
  assert.equal(kitInitProblem(init, "0.6.0").code, "CLAUDE_PLUGIN_UNEXPECTED");
  assert.equal(kitInitProblem({ ...init, mcp_servers: [{ name: "x" }] }, "0.5.2").code, "CLAUDE_MCP_UNEXPECTED");
  assert.equal(kitInitProblem({ ...init, tools: [...init.tools, "mcp__x__y"] }, "0.5.2").code, "CLAUDE_TOOLS_UNEXPECTED");
  assert.equal(kitInitProblem({ ...init, skills: [...init.skills, "other:skill"] }, "0.5.2").code, "CLAUDE_SKILL_UNEXPECTED");
  assert.equal(kitInitProblem({ ...init, slash_commands: ["compact"] }, "0.5.2").code, "KIT_STORY_MISSING");
  assert.equal(kitInitProblem({ ...init, permissionMode: "default" }, "0.5.2").code, "KIT_PERMISSION_UNEXPECTED");
  assert.equal(kitInitProblem({ ...init, apiKeySource: "ANTHROPIC_API_KEY" }, "0.5.2").code, "CLAUDE_SUBSCRIPTION_REQUIRED");
});

test("the kit profile: the kit by --plugin-dir, no settings sources, bypassed permissions, a kept session", () => {
  const id = "12345678-1234-4234-8234-123456789abc";
  const first = kitClaudeArgs({ sessionId: id, resume: false });
  assert.deepEqual(first.slice(first.indexOf("--setting-sources"), first.indexOf("--setting-sources") + 2), ["--setting-sources", ""]);
  assert.equal(first[first.indexOf("--plugin-dir") + 1], "/kit");
  assert.equal(first[first.indexOf("--permission-mode") + 1], "bypassPermissions");
  assert.ok(first.includes("--include-hook-events"));
  assert.ok(!first.includes("--no-session-persistence"));
  assert.equal(first[first.indexOf("--session-id") + 1], id);
  assert.equal(kitClaudeArgs({ sessionId: id, resume: true }).includes("--resume"), true);
  assert.throws(() => kitClaudeArgs({ sessionId: "x", resume: false }));
});

// ---------- the kit cache

test("the kit is cached by commit from the Hub, checked and kept read-only", async (t) => {
  const root = temp(t);
  let asked = 0;
  const files = async (commit) => (asked++, kitFilesOf(KIT, "0.5.2", commit));
  const dir = await cacheKit(root, { version: "0.5.2", commit: COMMIT }, files);
  assert.equal(dir, join(root, "team", "kit", COMMIT));
  assert.equal(readFileSync(join(dir, "hooks", "hooks.json"), "utf8"), readFileSync(join(KIT, "hooks", "hooks.json"), "utf8"));
  assert.equal(lstatSync(join(dir, "hooks", "qa-guard.sh")).mode & 0o777, 0o555);
  assert.equal(lstatSync(join(dir, "skills", "story", "SKILL.md")).mode & 0o777, 0o444);
  await cacheKit(root, { version: "0.5.2", commit: COMMIT }, files);
  assert.equal(asked, 1, "a cached kit is not asked for again");

  const bad = (mutate) => async (commit) => mutate(kitFilesOf(KIT, "0.5.2", commit));
  const other = "c".repeat(40);
  await assert.rejects(cacheKit(root, { version: "0.5.2", commit: other }, bad((k) => ({ ...k, version: "0.5.3" }))), { code: "KIT_INVALID" });
  await assert.rejects(
    cacheKit(root, { version: "0.5.2", commit: other }, bad((k) => ({ ...k, files: [...k.files, { path: "../x", mode: 0o644, content: "" }] }))),
    { code: "KIT_INVALID" },
  );
  await assert.rejects(
    cacheKit(root, { version: "0.5.2", commit: other }, bad((k) => ({ ...k, files: k.files.filter((f) => !f.path.endsWith("REVIEW.md")) }))),
    /최종 리뷰 틀/,
  );
  assert.equal(existsSync(join(root, "team", "kit", other)), false);
  assert.deepEqual(readdirSync(join(root, "team", "kit")), [COMMIT], "no temp folder is left");
});

// ---------- the stage (D5)

test("the stage is read from the kit's plan and final review files", (t) => {
  const w = gitWorld(t);
  const work = w.repo;
  const stage = () => readKitStage(work, []).stage;
  assert.equal(stage(), "talking");
  w.git(work, "checkout", "-q", "-b", "story/add-login");
  mkdirSync(join(work, "docs", "stories"), { recursive: true });
  const plan = join(work, "docs", "stories", "add-login.md");
  writeFileSync(plan, "# x\nStatus: Draft\n");
  assert.equal(stage(), "plan");
  writeFileSync(plan, "# x\nStatus: Approved (small, not asked)\n");
  assert.equal(stage(), "building");
  writeFileSync(join(work, "docs", "stories", "add-login.review.md"), "# r\nStatus: Draft\n");
  const r = readKitStage(work, []);
  assert.equal(r.stage, "review");
  assert.equal(r.review.path, "docs/stories/add-login.review.md");
  assert.equal(r.branch, "story/add-login");
  assert.equal(r.commit, w.git(work, "rev-parse", "HEAD").trim());
  writeFileSync(join(work, "docs", "stories", "add-login.review.md"), "# r\nStatus: Accepted\n");
  assert.equal(stage(), "accepted");
});

test("off the kit's branch, the plan is the one story file new since the share started", (t) => {
  const w = gitWorld(t);
  const work = w.repo;
  mkdirSync(join(work, "docs", "stories"), { recursive: true });
  writeFileSync(join(work, "docs", "stories", "old.md"), "# old\nStatus: Approved\n");
  // The baseline the runner keeps at prepare: name:size:mtime of each story file.
  const old = lstatSync(join(work, "docs", "stories", "old.md"));
  const baseline = [`old.md:${old.size}:${old.mtimeMs}`];
  assert.equal(readKitStage(work, baseline).stage, "talking");
  writeFileSync(join(work, "docs", "stories", "new-thing.md"), "# n\nStatus: Draft\n");
  writeFileSync(join(work, "docs", "stories", "new-thing.decisions.md"), "# d\n");
  const r = readKitStage(work, baseline);
  assert.equal(r.stage, "plan");
  assert.equal(r.plan.path, "docs/stories/new-thing.md");
});

// ---------- whole turns, with a fake docker and a fake claude

function fakeDocker({ unsafe = null, logDir, work, env = {} }) {
  const calls = [];
  const spawned = [];
  const containers = new Map();
  const networks = new Set();
  /** Containers an earlier turn of the share left running (an Office restart skipped that turn's clean-up). */
  const leftovers = new Set();
  let n = 0;
  let mode = "talk";
  /** What `git status --porcelain` in the kit container says after a turn (F6). */
  let status = "";
  const ok = (stdout = "") => ({ exitCode: 0, signal: null, error: null, timedOut: false, stdout, stderr: "" });
  const val = (a, k) => a[a.indexOf(k) + 1];
  const run = async (args) => {
    calls.push(args);
    switch (args[0]) {
      case "info":
        return ok("colima-pazmo-office");
      case "network":
        if (args[1] === "create") return networks.add(args.at(-1)), ok("n".repeat(64));
        if (args[1] === "inspect") return ok(JSON.stringify({ Name: args[2], Internal: unsafe !== "external-network" }));
        if (args[1] === "rm") return networks.delete(args[2]), ok(args[2]);
        if (args[1] === "ls") return ok([...networks].join("\n"));
        return ok();
      case "inspect":
        if (args[1] === "pazmo-office") return ok(IMAGE);
        {
          const a = containers.get(args[1]);
          const mounts = [];
          for (let i = 0; i < a.length; i++)
            if (a[i] === "--mount") {
              const o = Object.fromEntries(a[i + 1].split(",").map((kv) => kv.split("=")));
              mounts.push({ Type: o.type, Source: o.src, Target: o.dst, ReadOnly: "readonly" in o, VolumeOptions: { Subpath: o["volume-subpath"] } });
            }
          const envs = a.flatMap((x, i) => (x === "--env" ? [a[i + 1]] : []));
          if (unsafe === "token-env") envs.push("CLAUDE_CODE_OAUTH_TOKEN=x");
          return ok(
            JSON.stringify([
              {
                Id: args[1],
                Image: IMAGE,
                Config: { User: val(a, "--user"), WorkingDir: val(a, "--workdir"), Env: envs },
                NetworkSettings: { Networks: { [val(a, "--network")]: {} } },
                HostConfig: {
                  NetworkMode: val(a, "--network"),
                  ReadonlyRootfs: a.includes("--read-only"),
                  Privileged: false,
                  CapDrop: ["ALL"],
                  CapAdd: null,
                  SecurityOpt: ["no-new-privileges:true"],
                  Binds: unsafe === "socket" ? ["/var/run/docker.sock:/run/docker.sock"] : null,
                  Mounts: mounts,
                },
              },
            ]),
          );
        }
      case "create": {
        const id = (++n).toString(16).padStart(64, "0");
        containers.set(id, args);
        containers.set(val(args, "--name"), args);
        return ok(id);
      }
      case "ps":
        return ok([...leftovers].join("\n"));
      case "rm":
        leftovers.delete(args.at(-1));
        return ok(args.at(-1));
      case "exec":
        return args.includes("status") ? ok(status) : ok();
      case "run": {
        const share = join(work(), "..");
        // share-pool-distribution S3b, the import container: git fetch of the base bundle into the work copy.
        if (args.includes("fetch")) {
          execFileSync("git", ["-C", work(), "fetch", "--quiet", "--no-tags", join(share, "in", "base.bundle"), args.at(-1)]);
          return ok();
        }
        // The export container: git bundle over the work copy, as its mounts map onto the share's folder.
        const at = args.indexOf("bundle");
        if (at < 0) return ok();
        execFileSync("git", ["-C", work(), "bundle", "create", "--quiet", join(share, "out", "kit.bundle"), args.at(-1)]);
        return ok();
      }
      default:
        return ok();
    }
  };
  const spawnDocker = (args, extra = {}) => {
    spawned.push({ args, extra });
    return spawn(process.execPath, [FAKE, ...args], {
      detached: true,
      stdio: ["pipe", "pipe", "pipe"],
      env: {
        PATH: process.env.PATH,
        HOME: env.HOME ?? process.env.HOME,
        ...env,
        ...extra,
        FAKE_KIT_MODE: mode,
        FAKE_KIT_WORK: work(),
        FAKE_KIT_LOG: logDir,
        FAKE_KIT_HOOKS: JSON.stringify(env.hooks ?? kitListing()),
        FAKE_KIT_VERSION: "0.5.2",
      },
    });
  };
  return {
    docker: { run, spawn: spawnDocker },
    calls,
    spawned,
    networks,
    setMode: (m) => (mode = m),
    setStatus: (s) => (status = s),
    leave: (container, network) => (leftovers.add(container), networks.add(network)),
    leftovers,
    removed: () => calls.filter((c) => c[0] === "rm").map((c) => c.at(-1)),
  };
}

function setup(t, o = {}) {
  const w = gitWorld(t);
  const root = temp(t);
  const logDir = join(root, "log");
  mkdirSync(logDir);
  const env = {
    HOME: w.home,
    GIT_AUTHOR_NAME: "Test Person",
    GIT_AUTHOR_EMAIL: "person@example.com",
    GIT_COMMITTER_NAME: "Test Person",
    GIT_COMMITTER_EMAIL: "person@example.com",
    ...(o.hooks ? { hooks: o.hooks } : {}),
  };
  const fake = fakeDocker({ unsafe: o.unsafe ?? null, logDir, work: () => join(root, "team", "kit-sessions", "share-1", "work"), env });
  const gitEnv = { home: w.home, pathEnv: process.env.PATH };
  const url = `file://${w.bare}`;
  const sessions = createKitSessions({
    root,
    volumeRoot: root,
    env: {},
    docker: fake.docker,
    kitFiles: async (commit) => kitFilesOf(KIT, "0.5.2", commit),
    git: kitGit({
      urlOf: (id, remote) => (id === "repo-unknown" ? null : remote === "github.example.com/team/locked" ? "file:///no/such/repo.git" : url),
      fetchInto: (target, u, ref) => fetchInto(target, u, ref, gitEnv),
      startLocalBranch: (dir, b, sha, u) => startLocalBranch(dir, b, sha, u, gitEnv),
      extractTree: (checkout, sha, target) => extractTree(checkout, sha, target, gitEnv),
    }),
    gitHosts: () => ["github.example.com"],
    author: async () => ({ name: "Test Person", email: "person@example.com" }),
    token: () => TOKEN,
    ca: () => ({ companyCa: null, bundle: null }),
    timeoutMs: o.timeoutMs ?? 20000,
    ...(o.progressMs ? { progressMs: o.progressMs } : {}),
    ...(o.now ? { now: o.now } : {}),
    ...(o.workSaveMs ? { workSaveMs: o.workSaveMs } : {}),
    ...(o.scanEngines ? { scanEngines: o.scanEngines } : {}),
  });
  const calls = () =>
    readFileSync(join(logDir, "calls.jsonl"), "utf8")
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l));
  return { w, root, sessions, fake, calls };
}

test("E3/E4/E5: a share's session runs turn by turn in fresh containers and keeps its session (D2, D3, D5, D9)", async (t) => {
  const { w, root, sessions, fake, calls } = setup(t);
  const accepted = w.push("story/be-api", { "api.txt": "be api\n", "docs/stories/be-api.md": "# be\nStatus: Approved\n" });
  const s = share({
    earlier: [
      {
        position: 1,
        repo: { id: "repo-be", name: "be", baseBranch: "main" },
        text: "API를 만든다",
        commit: accepted,
        plan: { path: "docs/stories/be-api.md", text: "# be\nStatus: Approved\n" },
        review: { path: "docs/stories/be-api.review.md", text: "# r\nStatus: Accepted\n" },
      },
    ],
  });
  const state = await sessions.prepare(s);
  const dir = join(root, "team", "kit-sessions", "share-1");
  assert.equal(readFileSync(join(dir, "prev", "be", "api.txt"), "utf8"), "be api\n", "the earlier repo at its accepted commit");
  assert.equal(existsSync(join(dir, "prev", "be", ".git")), false);
  assert.equal(readFileSync(join(dir, "work", "README.md"), "utf8"), "# origin\n");
  assert.equal(w.git(join(dir, "work"), "rev-parse", "--abbrev-ref", "HEAD").trim(), "main");
  assert.equal(w.git(join(dir, "work"), "config", "--get", "remote.origin.url").trim(), `file://${w.bare}`);
  assert.equal(state.started, false);
  assert.deepEqual(await sessions.prepare(s), state, "prepare again keeps the share's folder");

  // Turn 1: the first request, the kit's first words.
  fake.setMode("talk");
  const one = await sessions.runTurn(s, null);
  assert.equal(one.ended, true, one.reason);
  assert.equal(one.stage, "talking");
  assert.equal(one.message, "kit says (talk)", "the main thread's last message, not a subagent's");
  assert.ok(one.request.startsWith(`${KIT_STORY_COMMAND} 로그인 화면을 만든다\n`));
  assert.match(one.request, new RegExp(`1\\. be \\(/prev/be\\): 커밋 ${accepted}, 계획 /prev/be/docs/stories/be-api.md, 최종 리뷰 /prev/be/docs/stories/be-api.review.md`));
  const turn1 = calls().filter((c) => c.kind === "turn");
  assert.equal(turn1.length, 1);
  assert.equal(turn1[0].prompt, one.request);
  assert.equal(turn1[0].resume, false);
  assert.equal(turn1[0].token, TOKEN, "the token reaches claude through the docker client's environment");
  for (const { args } of fake.spawned) {
    assert.ok(!args.some((a) => a.includes(TOKEN)), "never in an argument");
    assert.equal(args[args.indexOf("--env") + 1], "CLAUDE_CODE_OAUTH_TOKEN");
  }
  assert.ok(calls().some((c) => c.kind === "listing"), "the hook listing ran before the turn");

  // The containers of the turn: an internal network, a proxy with the allow-list, the kit container.
  const creates = fake.calls.filter((c) => c[0] === "create");
  const [proxyArgs, kitArgs] = creates;
  assert.deepEqual(JSON.parse(proxyArgs[proxyArgs.indexOf("-e") + 2]), ["api.anthropic.com", "registry.npmjs.org", "github.example.com"]);
  assert.equal(proxyArgs[proxyArgs.indexOf("-e") + 1], PROXY);
  const net = fake.calls.find((c) => c[0] === "network" && c[1] === "create");
  assert.ok(net.includes("--internal"));
  assert.equal(kitArgs[kitArgs.indexOf("--network") + 1], net.at(-1));
  const mounts = kitArgs.flatMap((a, i) => (a === "--mount" ? [kitArgs[i + 1]] : []));
  const mount = (dst) => mounts.find((m) => m.includes(`dst=${dst},`));
  assert.match(mount("/kit"), new RegExp(`readonly,volume-subpath=team/kit/${COMMIT}$`));
  assert.match(mount("/work/fe"), /dst=\/work\/fe,volume-subpath=team\/kit-sessions\/share-1\/work$/);
  assert.match(mount("/prev"), /readonly,volume-subpath=team\/kit-sessions\/share-1\/prev$/);
  assert.match(mount("/kit-session"), /dst=\/kit-session,volume-subpath=team\/kit-sessions\/share-1\/home$/);
  assert.equal(mounts.length, 5, "no docker socket, no Office data beyond the share's");
  const envs = kitArgs.flatMap((a, i) => (a === "--env" ? [kitArgs[i + 1]] : []));
  assert.ok(envs.includes("HTTPS_PROXY=http://kit-proxy:3128"));
  assert.ok(!envs.some((e) => /TOKEN|API_KEY/.test(e.split("=")[0])), "no token in the container's configuration (D2)");
  assert.ok(kitArgs.includes("--read-only") && kitArgs[kitArgs.indexOf("--cap-drop") + 1] === "ALL");
  // Everything the turn made is gone; the session folder stays.
  assert.deepEqual(fake.removed().sort(), [proxyArgs[proxyArgs.indexOf("--name") + 1], kitArgs[kitArgs.indexOf("--name") + 1]].sort());
  assert.equal(fake.networks.size, 0);
  assert.ok(existsSync(join(dir, "home")));
  assert.equal(sessions.state("share-1").started, true);

  // Turn 2: the PL's answer resumes the same session; the kit writes its plan.
  fake.setMode("plan");
  const two = await sessions.runTurn(s, "작은 화면도 지원해 주세요");
  assert.equal(two.ended, true, two.reason);
  assert.equal(two.request, null);
  assert.equal(two.stage, "plan");
  assert.equal(two.plan.path, "docs/stories/add-login.md");
  assert.match(two.plan.text, /Status: Draft/);
  const turns = calls().filter((c) => c.kind === "turn");
  assert.equal(turns[1].prompt, "작은 화면도 지원해 주세요");
  assert.equal(turns[1].resume, true);
  assert.equal(turns[1].session, turns[0].session);

  fake.setMode("approved");
  assert.equal((await sessions.runTurn(s, "승인")).stage, "building");
  fake.setMode("review");
  const review = await sessions.runTurn(s, "계속");
  assert.equal(review.stage, "review");
  assert.equal(review.review.path, "docs/stories/add-login.review.md");
  fake.setMode("accepted");
  const done = await sessions.runTurn(s, "수락");
  assert.equal(done.stage, "accepted");
  assert.equal(done.branch, "story/add-login");
  assert.equal(done.commit, w.git(join(dir, "work"), "rev-parse", "HEAD").trim());
  assert.match(w.git(w.bare, "branch", "--list"), /^\* main\n.*story\/be-api\n?$/s, "nothing was pushed to the origin");
});

test("F6: small work's committed turn is its final review, the kit's report as its text; a dirty tree or a medium plan is not", async (t) => {
  const { w, root, sessions, fake } = setup(t);
  const s = share({ position: 1 });
  await sessions.prepare(s);
  fake.setMode("talk");
  assert.equal((await sessions.runTurn(s, null)).stage, "talking", "no commit yet: talking");
  fake.setStatus(" M login.txt\n");
  fake.setMode("small");
  const dirty = await sessions.runTurn(s, "진행하세요");
  assert.equal(dirty.stage, "building", "a work tree with changes left is not a finished share");
  fake.setStatus("");
  fake.setMode("talk");
  const small = await sessions.runTurn(s, "커밋했나요?");
  assert.equal(small.stage, "review");
  assert.deepEqual(small.review, { path: KIT_REPORT_DOC_PATH, text: "kit says (talk)" });
  assert.equal(small.plan.path, "docs/stories/add-login.md");
  assert.equal(small.commit, w.git(join(root, "team", "kit-sessions", "share-1", "work"), "rev-parse", "HEAD").trim());
  const statusCall = fake.calls.find((c) => c[0] === "exec" && c.includes("status"));
  assert.ok(statusCall, "git status ran in the kit container, never in the Office (D25)");

  // The bundle of the work copy for the push (D7): git in a networkless container, the work copy read-only.
  const out = await sessions.exportHead("share-1");
  assert.equal(out.branch, "story/add-login");
  assert.equal(out.commit, small.commit);
  assert.ok(existsSync(out.bundle));
  const exp = fake.calls.find((c) => c[0] === "run");
  assert.equal(exp[exp.indexOf("--network") + 1], "none");
  assert.ok(exp.includes("--read-only") && exp.includes("--rm"));
  const mounts = exp.flatMap((a, i) => (a === "--mount" ? [exp[i + 1]] : []));
  assert.deepEqual(mounts, [
    "type=volume,src=pazmo-office-data,dst=/work/fe,readonly,volume-subpath=team/kit-sessions/share-1/work",
    "type=volume,src=pazmo-office-data,dst=/kit-out,volume-subpath=team/kit-sessions/share-1/out",
  ]);

  // share-pool-distribution S3b: the base branch the Office fetched goes in as origin/<base>, by git in a networkless
  // container of its own, the work copy writable and the bundle read-only; the bundle goes afterwards.
  const shareDir = join(root, "team", "kit-sessions", "share-1");
  const wk = join(shareDir, "work");
  const before = w.git(wk, "rev-parse", "HEAD").trim();
  w.git(wk, "update-ref", "refs/pazmo/base", before);
  mkdirSync(join(shareDir, "in"));
  w.git(wk, "bundle", "create", "--quiet", join(shareDir, "in", "base.bundle"), "refs/pazmo/base");
  w.git(wk, "update-ref", "-d", "refs/pazmo/base");
  fake.calls.length = 0;
  await sessions.importBase("share-1", "main");
  assert.equal(w.git(wk, "rev-parse", "refs/remotes/origin/main").trim(), before);
  assert.equal(existsSync(join(shareDir, "in")), false);
  const imp = fake.calls.find((c) => c[0] === "run");
  assert.equal(imp[imp.indexOf("--network") + 1], "none");
  assert.ok(imp.includes("--read-only") && imp.includes("--rm") && imp.includes("core.hooksPath=/dev/null"));
  assert.deepEqual(imp.flatMap((a, i) => (a === "--mount" ? [imp[i + 1]] : [])), [
    "type=volume,src=pazmo-office-data,dst=/work/fe,volume-subpath=team/kit-sessions/share-1/work",
    "type=volume,src=pazmo-office-data,dst=/kit-in,readonly,volume-subpath=team/kit-sessions/share-1/in",
  ]);
  assert.equal(imp.at(-1), "+refs/pazmo/base:refs/remotes/origin/main");
  await assert.rejects(sessions.importBase("share-1", "main"), { code: "KIT_IMPORT_FAILED" }, "no bundle, nothing run");
  await assert.rejects(sessions.importBase("share-1", "../main"), { code: "KIT_INVALID" });

  await sessions.drop("share-1");
  assert.equal(existsSync(join(root, "team", "kit-sessions", "share-1")), false);
});

test("S1a, E1: a turn gives every main-thread kit message in order, its report last; the stage reads as before", async (t) => {
  const { root, w, sessions, fake } = setup(t);
  const s = share({ position: 1 });
  await sessions.prepare(s);
  fake.setMode("talk");
  const talk = await sessions.runTurn(s, null);
  assert.deepEqual(talk.before, [], "a turn with one message has nothing before it");
  fake.setMode("small-said");
  const small = await sessions.runTurn(s, "진행하세요");
  assert.equal(small.ended, true, small.reason);
  assert.deepEqual(
    small.before,
    ["작은 작업(바로 진행): 로그인 버튼이 없음 → 로그인 버튼이 있음", "테스트를 돌립니다. <b>&</b>"],
    "in order, verbatim; no subagent's words, no tool call, no blank message",
  );
  assert.equal(small.message, "kit says (small-said)");
  // F6 as before: the final review is the turn's last message only.
  assert.equal(small.stage, "review");
  assert.deepEqual(small.review, { path: KIT_REPORT_DOC_PATH, text: "kit says (small-said)" });
  assert.equal(small.commit, w.git(join(root, "team", "kit-sessions", "share-1", "work"), "rev-parse", "HEAD").trim());
  // A turn that fails keeps what the kit said before its last words.
  fake.setMode("refused");
  const refused = await sessions.runTurn(s, "계속");
  assert.equal(refused.ended, false);
  assert.equal(refused.message, "limit reached");
  assert.deepEqual(refused.before, ["kit says (refused)"]);
});

/**
 * Where @pazmo/cli 0.1.3's scanner looks for its engines before it would download them (its dist: gitleaks-locator,
 * opengrep-locator; the vendored folder is off for a published version): `<home>/.pazmo/bin/<platform>/` holding the
 * binary and a stamp equal to the pinned version.
 */
function scannerFinds(home, platform = "linux-arm64") {
  const at = join(home, ".pazmo", "bin", platform);
  const found = (bin, stamp, version) =>
    existsSync(join(at, bin)) && existsSync(join(at, stamp)) && readFileSync(join(at, stamp), "utf8").trim() === version ? realpathSync(join(at, bin)) : null;
  return { gitleaks: found("gitleaks", "VERSION", "8.30.1"), opengrep: found("opengrep", "opengrep.VERSION", "1.31.0") };
}

test("S3b, S7, E3, E8: the kit container's home points the scanner at the image's engines; no download, no new host (D3, D4)", async (t) => {
  // The image's engines, as deploy/office/Dockerfile lays them out.
  const engines = join(temp(t), "scan-engines");
  mkdirSync(join(engines, "linux-arm64"), { recursive: true });
  for (const [name, text] of [["gitleaks", "#!/bin/sh\n"], ["VERSION", "8.30.1\n"], ["opengrep", "#!/bin/sh\n"], ["opengrep.VERSION", "1.31.0\n"]])
    writeFileSync(join(engines, "linux-arm64", name), text, { mode: name.includes("VERSION") ? 0o444 : 0o555 });
  const { root, sessions, fake } = setup(t, { scanEngines: engines });
  const s = share({ position: 1 });
  await sessions.prepare(s);
  fake.setMode("talk");
  assert.equal((await sessions.runTurn(s, null)).ended, true);

  // The kit container's HOME is the session home's mount; read from there, the scanner finds both engines.
  const kitArgs = fake.calls.filter((c) => c[0] === "create")[1];
  const envs = kitArgs.flatMap((a, i) => (a === "--env" ? [kitArgs[i + 1]] : []));
  const home = envs.find((e) => e.startsWith("HOME=")).slice(5);
  const mount = kitArgs.flatMap((a, i) => (a === "--mount" ? [kitArgs[i + 1]] : [])).find((m) => m.includes(`dst=${home},`));
  const homeOnDisk = join(root, mount.match(/volume-subpath=(\S+)$/)[1]);
  assert.equal(homeOnDisk, join(root, "team", "kit-sessions", "share-1", "home"));
  assert.deepEqual(scannerFinds(homeOnDisk), {
    gitleaks: join(engines, "linux-arm64", "gitleaks"),
    opengrep: join(engines, "linux-arm64", "opengrep"),
  });
  const link = join(homeOnDisk, ".pazmo", "bin", "linux-arm64");
  assert.ok(lstatSync(link).isSymbolicLink(), "a link to the image, nothing copied into the session");
  assert.ok(lstatSync(join(homeOnDisk, ".pazmo")).isDirectory() && lstatSync(join(homeOnDisk, ".pazmo", "bin")).isDirectory());
  // gitleaks is copied to /tmp and run from there by the scanner: the kit's /tmp lets programs run (D4).
  const tmpfs = kitArgs[kitArgs.indexOf("--tmpfs") + 1];
  assert.match(tmpfs, /^\/tmp:rw,exec,nosuid,nodev,/);
  // E8: nothing new to reach, and no mount beyond the share's.
  const proxyArgs = fake.calls.filter((c) => c[0] === "create")[0];
  assert.deepEqual(JSON.parse(proxyArgs[proxyArgs.indexOf("-e") + 2]), ["api.anthropic.com", "registry.npmjs.org", "github.example.com"]);
  assert.equal(kitArgs.filter((a) => a === "--mount").length, 4);

  // The home is the kit's to write in: what it left in the engines' place is replaced, a link it made is never
  // followed, and the rest of its .pazmo stays.
  const outside = join(temp(t), "outside");
  mkdirSync(outside);
  writeFileSync(join(homeOnDisk, ".pazmo", "stats.json"), "{}");
  rmSync(link);
  mkdirSync(link);
  writeFileSync(join(link, "VERSION"), "0.0.1\n");
  assert.equal(scannerFinds(homeOnDisk).gitleaks, null);
  assert.equal((await sessions.runTurn(s, "계속")).ended, true);
  assert.equal(scannerFinds(homeOnDisk).gitleaks, join(engines, "linux-arm64", "gitleaks"));
  assert.equal(readFileSync(join(homeOnDisk, ".pazmo", "stats.json"), "utf8"), "{}");
  rmSync(join(homeOnDisk, ".pazmo"), { recursive: true });
  symlinkSync(outside, join(homeOnDisk, ".pazmo"));
  assert.equal((await sessions.runTurn(s, "계속")).ended, true);
  assert.ok(lstatSync(join(homeOnDisk, ".pazmo")).isDirectory(), "the kit's link is removed, not followed");
  assert.deepEqual(readdirSync(outside), []);
  assert.equal(scannerFinds(homeOnDisk).opengrep, join(engines, "linux-arm64", "opengrep"));
  assert.equal(readlinkSync(link), join(engines, "linux-arm64"));
});

test("an Office image without scanner engines still runs the turn; the kit's review says what its scan missed", async (t) => {
  const { root, sessions, fake } = setup(t, { scanEngines: join(temp(t), "none") });
  const s = share({ position: 1 });
  await sessions.prepare(s);
  fake.setMode("talk");
  assert.equal((await sessions.runTurn(s, null)).ended, true);
  assert.equal(existsSync(join(root, "team", "kit-sessions", "share-1", "home", ".pazmo")), false);
});

test("E4: while a turn runs, small work and the direct lane are told as building once; a plan for approval is not", async (t) => {
  const { sessions, fake } = setup(t, { progressMs: 50 });
  const s = share({ position: 1 });
  await sessions.prepare(s);
  const heard = [];
  const turn = (mode, text) => {
    fake.setMode(mode);
    return sessions.runTurn(s, text, undefined, (stage) => heard.push([mode, stage]));
  };
  // The first turn: talk only, nothing changes, nothing is told.
  assert.equal((await turn("talk", null)).stage, "talking");
  assert.deepEqual(heard, []);
  // A plan written for approval: not building.
  assert.equal((await turn("plan-slow", "계획을 써 주세요")).stage, "plan");
  assert.deepEqual(heard, [], "the tree changed by a plan awaiting approval is not building");

  // Small work: its plan approved without asking, building before the turn ends, told once.
  const small = setup(t, { progressMs: 50 });
  await small.sessions.prepare(s);
  small.fake.setMode("small-slow");
  const heardSmall = [];
  const r = await small.sessions.runTurn(s, null, undefined, (stage) => heardSmall.push(stage));
  assert.equal(r.ended, true, r.reason);
  assert.deepEqual(heardSmall, ["building"], "told once, while the turn ran");
  assert.equal(r.stage, "review", "the turn's end still reads F6");

  // The direct lane: code changed with no plan file; git status runs in the kit's container without the index lock.
  const direct = setup(t, { progressMs: 50 });
  await direct.sessions.prepare(s);
  direct.fake.setMode("direct-slow");
  direct.fake.setStatus("?? login.txt\n");
  const heardDirect = [];
  const d = await direct.sessions.runTurn(s, null, undefined, (stage) => heardDirect.push(stage));
  assert.equal(d.ended, true, d.reason);
  assert.deepEqual(heardDirect, ["building"]);
  const during = direct.fake.calls.find((c) => c[0] === "exec" && c.includes("--no-optional-locks"));
  assert.ok(during && during.includes("status"), "git status in the kit container (D25), not taking the kit's index lock");

  // No listener: no reading while the turn runs.
  const quiet = setup(t, { progressMs: 50 });
  await quiet.sessions.prepare(s);
  quiet.fake.setMode("direct-slow");
  quiet.fake.setStatus("?? login.txt\n");
  assert.equal((await quiet.sessions.runTurn(s, null)).ended, true);
  assert.equal(quiet.fake.calls.filter((c) => c[0] === "exec" && c.includes("--no-optional-locks")).length, 0);
});

test("F6 read from the files: a medium plan approved and building stays building; no plan and a commit is a review", (t) => {
  const w = gitWorld(t);
  const work = w.repo;
  const base = w.git(work, "rev-parse", "HEAD").trim();
  const end = (clean = true) => ({ base, clean, report: "끝났습니다." });
  assert.equal(readKitStage(work, [], end()).stage, "talking", "no commit beyond the base");
  w.git(work, "checkout", "-q", "-b", "story/x");
  writeFileSync(join(work, "x.txt"), "x\n");
  w.git(work, "add", "-A");
  w.git(work, "commit", "-q", "-m", "x");
  const direct = readKitStage(work, [], end());
  assert.equal(direct.stage, "review", "the direct lane: no plan file, committed");
  assert.equal(direct.review.text, "끝났습니다.");
  assert.equal(readKitStage(work, [], end(null)).stage, "talking", "a tree that could not be checked is not a review");
  assert.equal(readKitStage(work, []).stage, "talking", "without the turn's end there is no F6");
  mkdirSync(join(work, "docs", "stories"), { recursive: true });
  writeFileSync(join(work, "docs", "stories", "x.md"), "# x\nSize: medium\nStatus: Approved\n");
  assert.equal(readKitStage(work, [], end()).stage, "building");
  writeFileSync(join(work, "docs", "stories", "x.md"), "# x\nSize: small\nStatus: Draft\n");
  assert.equal(readKitStage(work, [], end()).stage, "plan", "a plan awaiting approval is never a review");
});

test("the first request of a later share puts an earlier share's kit report in words when it has no review file (F6, E5)", () => {
  const text = kitFirstRequest(
    share({
      earlier: [
        {
          position: 1, repo: { id: "repo-be", name: "be", baseBranch: "main", remote: "github.example.com/team/be" }, text: "API", commit: "d".repeat(40),
          plan: { path: "docs/stories/api.md", text: "Status: Approved (small, not asked)" },
          review: { path: KIT_REPORT_DOC_PATH, text: "작은 작업(바로 진행): 없음 → API 있음" },
        },
      ],
    }),
  );
  assert.match(text, /- 1\. be \(\/prev\/be\): 커밋 d{40}, 계획 \/prev\/be\/docs\/stories\/api\.md, 최종 리뷰 파일 없음\(kit의 보고는 아래\) — API/);
  assert.match(text, /1\. be의 kit 보고\(최종 리뷰\):\n작은 작업\(바로 진행\): 없음 → API 있음$/);
});

test("E11: a hook that is not the kit's stops the session, before the turn or during it", async (t) => {
  const listed = setup(t, { hooks: [...kitListing(), { event: "Stop", source: "policySettings", type: "command", commandText: "x" }] });
  await listed.sessions.prepare(share());
  const before = await listed.sessions.runTurn(share(), null);
  assert.equal(before.ended, false);
  assert.equal(before.stage, "failed");
  assert.equal(before.code, "CLAUDE_HOOK_UNEXPECTED");
  assert.match(before.reason, /Stop hook \(policySettings\)/);
  assert.equal(listed.calls().filter((c) => c.kind === "turn").length, 0, "no turn ran");
  assert.equal(listed.fake.networks.size, 0);

  const streamed = setup(t);
  await streamed.sessions.prepare(share());
  streamed.fake.setMode("foreign-hook");
  const during = await streamed.sessions.runTurn(share(), null);
  assert.equal(during.code, "CLAUDE_HOOK_UNEXPECTED");
  assert.match(during.reason, /kit의 것이 아닌 hook/);
});

test("a container that is not what Office made is never started", async (t) => {
  for (const unsafe of ["socket", "token-env", "external-network"]) {
    const { sessions, fake } = setup(t, { unsafe });
    await sessions.prepare(share());
    const r = await sessions.runTurn(share(), null);
    assert.equal(r.code, "UNSAFE_CONTAINER_CONFIGURATION", unsafe);
    assert.equal(fake.spawned.length, 0);
    assert.equal(fake.networks.size, 0);
  }
});

test("a turn past its time limit, another plugin or another session fails with the reason; the session can go on", async (t) => {
  const { sessions, fake } = setup(t, { timeoutMs: 1500 });
  await sessions.prepare(share());
  fake.setMode("hang");
  const late = await sessions.runTurn(share(), null);
  assert.equal(late.code, "TIMEOUT");
  assert.match(late.reason, /시간 안에/);
  assert.equal(fake.networks.size, 0);
  assert.equal(sessions.state("share-1").started, false, "claude never named the session");
  fake.setMode("other-plugin");
  const plugin = await sessions.runTurn(share(), null);
  assert.equal(plugin.code, "CLAUDE_PLUGIN_UNEXPECTED");
  assert.match(plugin.reason, /a@m/);
  assert.equal(sessions.state("share-1").started, false, "a claude stopped at its init started no session");
  fake.setMode("other-session");
  assert.equal((await sessions.runTurn(share(), null)).code, "KIT_SESSION_MISMATCH");
  fake.setMode("refused");
  const refused = await sessions.runTurn(share(), null);
  assert.ok(refused.request.startsWith(KIT_STORY_COMMAND), "still the first request");
  assert.equal(refused.ended, false);
  assert.equal(refused.code, "CLAUDE_RATE_LIMIT");
  assert.match(refused.reason, /limit reached/);
});

test("a broken kit hooks file or session record is the turn's failure with its reason, not a throw (R1)", async (t) => {
  const hooks = setup(t);
  await hooks.sessions.prepare(share());
  const file = join(hooks.root, "team", "kit", COMMIT, "hooks", "hooks.json");
  chmodSync(file, 0o644);
  writeFileSync(file, "{ not json");
  const r = await hooks.sessions.runTurn(share(), null);
  assert.equal(r.ended, false);
  assert.equal(r.stage, "failed");
  assert.equal(r.code, "KIT_HOOKS_UNREADABLE");
  assert.match(r.reason, /^kit 0\.5\.2의 hook 목록을 읽지 못했습니다: /);
  assert.equal(hooks.fake.calls.filter((c) => c[0] === "create").length, 0, "nothing was made");

  const state = setup(t);
  await state.sessions.prepare(share());
  writeFileSync(join(state.root, "team", "kit-sessions", "share-1", "state.json"), "{");
  const s = await state.sessions.runTurn(share(), null);
  assert.equal(s.stage, "failed");
  assert.equal(s.code, "KIT_STATE_UNREADABLE");
  assert.match(s.reason, /^이 레포 몫의 kit 세션 기록을 읽지 못했습니다: /);
});

test("the session is recorded as started while the turn still runs, so a turn after an Office restart resumes it (R2, D30)", async (t) => {
  const { sessions, fake, calls } = setup(t);
  await sessions.prepare(share());
  fake.setMode("session-then-hang");
  const abort = new AbortController();
  const running = sessions.runTurn(share(), null, abort.signal);
  const until = Date.now() + 10000;
  while (!sessions.state("share-1").started && Date.now() < until) await new Promise((r) => setTimeout(r, 50));
  assert.equal(sessions.state("share-1").started, true, "started before the turn returned");
  abort.abort();
  assert.equal((await running).code, "CANCELLED");
  fake.setMode("talk");
  const next = await sessions.runTurn(share(), "이어서 합니다");
  assert.equal(next.ended, true, next.reason);
  assert.equal(next.request, null, "no first request again");
  const turns = calls().filter((c) => c.kind === "turn");
  assert.equal(turns[1].resume, true);
  assert.equal(turns[1].session, turns[0].session);
});

test("S6c, E6: a share that started over on another executor and came back is a new session: its old folder is made again", async (t) => {
  const { root, sessions, fake } = setup(t);
  const dir = join(root, "team", "kit-sessions", "share-1");
  const old = await sessions.prepare(share());
  fake.setMode("talk");
  assert.equal((await sessions.runTurn(share(), null)).ended, true);
  writeFileSync(join(dir, "work", "left.txt"), "the old session's file\n");
  assert.equal(sessions.state("share-1").started, true);
  // Same restart count (an older Hub sends none): the same session goes on.
  assert.deepEqual(await sessions.prepare({ ...share(), restarts: 0 }), sessions.state("share-1"));
  // The Hub started the share over (restarts 1): a fresh session from the base branch, the first request again.
  const fresh = await sessions.prepare({ ...share(), restarts: 1 });
  assert.notEqual(fresh.sessionId, old.sessionId);
  assert.deepEqual([fresh.started, fresh.restarts], [false, 1]);
  assert.equal(existsSync(join(dir, "work", "left.txt")), false);
  const turn = await sessions.runTurn({ ...share(), restarts: 1 }, "앞 세션의 말");
  assert.equal(turn.ended, true, turn.reason);
  assert.ok(turn.request.startsWith(`${KIT_STORY_COMMAND} `), "the first request, not the message");
  assert.deepEqual(await sessions.prepare({ ...share(), restarts: 1 }), sessions.state("share-1"), "kept from then on");
});

test("tracker-records-kit-plans T7, E5, H1: each turn's claude run time adds to the share's sum, kept while it runs; a new session starts at 0", async (t) => {
  // A clock that moves 90 seconds each time it is read: a turn is read at its claude run's start and end (and each save).
  let at = 0;
  const { root, sessions, fake } = setup(t, { now: () => (at += 90_000), workSaveMs: 20 });
  const file = join(root, "team", "kit-sessions", "share-1", "state.json");
  assert.equal((await sessions.prepare(share())).workSeconds, 0);
  assert.equal(sessions.workSeconds("share-1"), 0);
  assert.equal(sessions.workSeconds("share-2"), null, "no session for that share on this Office");
  const before = at;
  fake.setMode("talk");
  assert.equal((await sessions.runTurn(share(), null)).ended, true);
  const first = sessions.workSeconds("share-1");
  assert.equal(first, (at - before - 90_000) / 1000, "from the claude run's start to its end");
  assert.ok(first >= 90);

  // A turn that failed counts the time it ran.
  fake.setMode("refused");
  const refused = await sessions.runTurn(share(), "다시");
  assert.equal(refused.code, "CLAUDE_RATE_LIMIT");
  const second = sessions.workSeconds("share-1");
  assert.ok(second >= first + 90, `${second} after ${first}`);

  // A turn the Office does not live to finish: its time so far is in the state while it runs, beside the started mark.
  fake.setMode("session-then-hang");
  const abort = new AbortController();
  const running = sessions.runTurn(share(), "이어서", abort.signal);
  const until = Date.now() + 10000;
  while (!(sessions.state("share-1").started && sessions.workSeconds("share-1") > second + 90) && Date.now() < until)
    await new Promise((r) => setTimeout(r, 20));
  const midway = sessions.state("share-1");
  assert.equal(midway.started, true, "a save never undoes the started mark");
  assert.ok(midway.workSeconds > second + 90, "kept while the turn still runs");
  abort.abort();
  assert.equal((await running).code, "CANCELLED");
  const third = sessions.workSeconds("share-1");
  assert.ok(third >= midway.workSeconds);

  // A session folder from before T7: its sum is not known, and a turn does not make one up.
  const old = JSON.parse(readFileSync(file, "utf8"));
  delete old.workSeconds;
  writeFileSync(file, JSON.stringify(old));
  fake.setMode("talk");
  assert.equal((await sessions.runTurn(share(), "계속")).ended, true);
  assert.equal(sessions.workSeconds("share-1"), null);
  assert.equal("workSeconds" in sessions.state("share-1"), false);

  // The share started over (here, or on another Office first): a new session counts its own turns only.
  assert.equal((await sessions.prepare({ ...share(), restarts: 1 })).workSeconds, 0);
  const fresh = at;
  assert.equal((await sessions.runTurn({ ...share(), restarts: 1 }, null)).ended, true);
  assert.equal(sessions.workSeconds("share-1"), (at - fresh - 90_000) / 1000);
});

test("what an earlier turn of the share left running is removed before the next turn makes anything (R3)", async (t) => {
  const { sessions, fake } = setup(t);
  await sessions.prepare(share());
  fake.leave("old-kit-container", "old-kit-net");
  const r = await sessions.runTurn(share(), null);
  assert.equal(r.ended, true, r.reason);
  const at = (pred) => fake.calls.findIndex(pred);
  const ps = at((c) => c[0] === "ps");
  assert.deepEqual(fake.calls[ps].slice(-2), ["--filter", "label=pazmo.kit.share=share-1"]);
  const gone = at((c) => c[0] === "rm" && c.at(-1) === "old-kit-container");
  const netGone = at((c) => c[0] === "network" && c[1] === "rm" && c[2] === "old-kit-net");
  const firstMade = at((c) => c[0] === "create" || (c[0] === "network" && c[1] === "create"));
  assert.ok(gone >= 0 && netGone >= 0, "both removed");
  assert.ok(gone < firstMade && netGone < firstMade, "before the new turn made anything");
  assert.equal(fake.leftovers.size, 0);
  assert.equal(fake.networks.size, 0);
});

test("prepare says which earlier repo this Office cannot fetch", async (t) => {
  const { sessions } = setup(t);
  const s = share({
    earlier: [{ position: 1, repo: { id: "repo-unknown", name: "be", baseBranch: "main" }, text: "x", commit: "d".repeat(40), plan: null, review: null }],
  });
  await assert.rejects(sessions.prepare(s), { code: "KIT_REPO_UNKNOWN", message: /레포 be의 주소/ });
  // F5: the Hub's address of the earlier repo is fetched with this Mac's git login; one it cannot read says so.
  const locked = share({
    earlier: [{ position: 1, repo: { id: "repo-be", name: "be", baseBranch: "main", remote: "github.example.com/team/locked" }, text: "x", commit: "d".repeat(40), plan: null, review: null }],
  });
  await assert.rejects(sessions.prepare(locked), { code: "KIT_EARLIER_UNREADABLE", message: /앞 레포 be의 수락 커밋 ddddddd을 받지 못했습니다/ });
});

test("the first request of a first share names no earlier repo", () => {
  const text = kitFirstRequest(share({ position: 1 }));
  assert.ok(text.startsWith("/pazmo-story-to-dev:story 로그인 화면을 만든다\n"));
  assert.doesNotMatch(text, /\/prev/);
  assert.match(text, /사람이 로그인할 수 있게 한다/);
});

// ---------- the allow-list proxy (D3)

test("the proxy tunnels CONNECT to allowed hosts only and refuses plain HTTP", async (t) => {
  const echo = createServer((s) => s.pipe(s));
  await new Promise((r) => echo.listen(0, "127.0.0.1", r));
  t.after(() => echo.close());
  const port = echo.address().port;
  const child = spawn(process.execPath, ["-e", PROXY, JSON.stringify([`localhost:${port}`]), "0"], { stdio: ["ignore", "pipe", "pipe"] });
  t.after(() => child.kill("SIGKILL"));
  const proxyPort = await new Promise((resolve) => child.stdout.once("data", (d) => resolve(Number(/listening (\d+)/.exec(String(d))[1]))));
  const tunnel = (target) =>
    new Promise((resolve) => {
      const s = connect(proxyPort, "127.0.0.1", () => s.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`));
      let got = "";
      s.on("data", (d) => {
        got += d;
        if (got.includes("200 Connection Established") && !got.includes("ping")) s.write("ping");
        if (got.includes("ping") || got.includes("403")) {
          s.destroy();
          resolve(got);
        }
      });
      s.on("error", () => resolve(got));
    });
  assert.match(await tunnel(`localhost:${port}`), /200 Connection Established\r\n\r\nping/);
  assert.match(await tunnel("example.com:443"), /^HTTP\/1.1 403/);
  assert.match(await tunnel(`localhost:${port + 1}`), /^HTTP\/1.1 403/);
  assert.match(await tunnel("127.0.0.1:443"), /^HTTP\/1.1 403/);
  const status = await new Promise((resolve) =>
    request({ host: "127.0.0.1", port: proxyPort, path: "http://example.com/", method: "GET" }, (res) => (res.resume(), resolve(res.statusCode))).end(),
  );
  assert.equal(status, 403);
});

// ---------- opt-in: real docker, in the Office image

test(
  "real docker: a kit turn in the Office image behind the allow-list (PAZMO_KIT_DOCKER_TEST=1)",
  { skip: process.env.PAZMO_KIT_DOCKER_TEST !== "1" && "set PAZMO_KIT_DOCKER_TEST=1 inside a running Office image, with its claude token", timeout: 30 * 60_000 },
  async (t) => {
    const { dockerClient } = await import("../src/runners/container-verifier.ts");
    const { CONTAINER_DOCKER_SOCKET, CONTAINER_HOME } = await import("../src/runtime/container.ts");
    const client = dockerClient(CONTAINER_DOCKER_SOCKET);
    t.after(() => client.dispose());
    const w = gitWorld(t);
    const root = realpathSync(mkdtempSync(join(CONTAINER_HOME, "kit-docker-test-")));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const gitEnv = { home: w.home, pathEnv: process.env.PATH };
    const sessions = createKitSessions({
      root,
      docker: client,
      kitFiles: async (commit) => kitFilesOf(process.env.PAZMO_KIT_DOCKER_KIT ?? KIT, process.env.PAZMO_KIT_DOCKER_KIT_VERSION ?? "0.5.2", commit),
      git: kitGit({
        urlOf: () => `file://${w.bare}`,
        fetchInto: (target, u, ref) => fetchInto(target, u, ref, gitEnv),
        startLocalBranch: (dir, b, sha, u) => startLocalBranch(dir, b, sha, u, gitEnv),
        extractTree: (checkout, sha, target) => extractTree(checkout, sha, target, gitEnv),
      }),
      gitHosts: () => [],
      author: async () => ({ name: "Test Person", email: "person@example.com" }),
      timeoutMs: 20 * 60_000,
    });
    const s = share({ position: 1, kit: { version: process.env.PAZMO_KIT_DOCKER_KIT_VERSION ?? "0.5.2", commit: COMMIT }, text: "README 첫 줄 끝에 마침표를 붙인다" });
    await sessions.prepare(s);
    const r = await sessions.runTurn(s, null);
    assert.equal(r.ended, true, `${r.code}: ${r.reason}`);
    assert.ok(r.message.trim());
    assert.deepEqual(await sessions.cleanup("share-1"), []);
  },
);
