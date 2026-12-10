// The team Office in its image (docs/stories/office-in-container.md, T2): the image's claude with the member's token
// from the data volume (never an argument or a log, E9), the image's docker on the Office VM's socket, git and gh with
// the company certificate, no Mac plugin check, and the image's main process that keeps the team Office on.
import test from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CONTAINER_MARKER,
  claudeContainerEnv,
  companyCertificates,
  inOfficeContainer,
  prepareContainerCa,
  readClaudeToken,
  toolContainerEnv,
} from "../src/runtime/container.ts";
import { HOLD_MS, forgetEarlierContainer, serviceEnv, start, stopTeam, teamHeld } from "../src/cli/lifecycle.ts";
import { followOfficeLog, runContainerOffice } from "../src/cli/container.ts";
import { noteChangeInLog, officeLogFromPath, officeLogPath } from "../src/team/office-update.ts";
import { launchLogPath } from "../src/team/launch-agent.ts";
import { initTeam, OfficeError } from "../src/cli/project.ts";
import { dockerClient } from "../src/runners/container-verifier.ts";
import { discoverRunner, nativeBinary } from "../src/runners/runner-discovery.ts";
import { defaultRunnerChoice } from "../src/runtime/runner-settings.ts";
import { claudeProfile } from "../src/runners/claude-profile.ts";
import { hubCall } from "../src/runtime/hub-link.ts";
import { writeCompanyCa } from "../src/cli/container-setup.ts";
import { startTestHub } from "./hub-fixture.mjs";

const IN = { [CONTAINER_MARKER]: "1" };
const TOKEN = "sk-ant-oat01-test-only-not-a-real-token-0123456789";
const CERT = "-----BEGIN CERTIFICATE-----\nMIIBszCCAVmgAwIBAgIUQ29tcGFueVRlc3RPbmx5\n-----END CERTIFICATE-----";

function scratch(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "office-container-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const files = { claudeToken: join(root, "claude-oauth-token"), companyCa: join(root, "company-ca.pem"), caBundle: join(root, "ca-bundle.pem") };
  return { root, files };
}
/** Runs `fn` as if in the Office image (the marker in this process's environment), then puts it back. */
async function inImage(fn) {
  const before = process.env[CONTAINER_MARKER];
  process.env[CONTAINER_MARKER] = "1";
  try {
    return await fn();
  } finally {
    if (before === undefined) delete process.env[CONTAINER_MARKER];
    else process.env[CONTAINER_MARKER] = before;
  }
}

test("only the image's marker makes this the Office image", () => {
  assert.equal(inOfficeContainer({}), false);
  assert.equal(inOfficeContainer({ [CONTAINER_MARKER]: "0" }), false);
  assert.equal(inOfficeContainer(IN), true);
});

test("the claude token is read only from a private file of ours holding one line; anything else is no token (H1)", (t) => {
  const { root, files } = scratch(t);
  assert.equal(readClaudeToken(files), null, "missing");
  writeFileSync(files.claudeToken, `${TOKEN}\n`, { mode: 0o600 });
  assert.equal(readClaudeToken(files), TOKEN);
  chmodSync(files.claudeToken, 0o644);
  assert.equal(readClaudeToken(files), null, "readable by others");
  chmodSync(files.claudeToken, 0o600);
  writeFileSync(files.claudeToken, "two words\n");
  assert.equal(readClaudeToken(files), null, "not one token");
  const elsewhere = join(root, "elsewhere");
  writeFileSync(elsewhere, TOKEN, { mode: 0o600 });
  rmSync(files.claudeToken);
  symlinkSync(elsewhere, files.claudeToken);
  assert.equal(readClaudeToken(files), null, "a link");
});

test("a claude for the real API gets the token and the company certificate in its environment; a fixture run never gets the token; nothing outside the image (E9)", (t) => {
  const { files } = scratch(t);
  writeFileSync(files.claudeToken, TOKEN, { mode: 0o600 });
  writeFileSync(files.companyCa, `${CERT}\n`);
  assert.deepEqual(claudeContainerEnv({ auth: true, env: {}, files }), {});
  assert.deepEqual(claudeContainerEnv({ auth: true, env: IN, files }), { NODE_EXTRA_CA_CERTS: files.companyCa, CLAUDE_CODE_OAUTH_TOKEN: TOKEN });
  assert.deepEqual(claudeContainerEnv({ auth: false, env: IN, files }), { NODE_EXTRA_CA_CERTS: files.companyCa });
  rmSync(files.companyCa);
  assert.deepEqual(claudeContainerEnv({ auth: true, env: IN, files }), { CLAUDE_CODE_OAUTH_TOKEN: TOKEN });
  // The profile's arguments never carry it, in the image or not.
  const profile = claudeProfile({ home: "/h", mcpConfig: "/h/mcp.json", model: "m" });
  assert.equal(profile.args.some((a) => a.includes("sk-ant")), false);
});

test("git and gh get the bundle with the company certificate; the bundle is the public roots plus it, and goes when the certificate does (D1)", (t) => {
  const { root, files } = scratch(t);
  const roots = join(root, "roots.crt");
  writeFileSync(roots, "-----BEGIN CERTIFICATE-----\nUHVibGljUm9vdA==\n-----END CERTIFICATE-----\n");
  const env = { ...IN };
  assert.equal(prepareContainerCa({ env, files, systemBundle: roots, trust: false }), 0);
  assert.deepEqual(toolContainerEnv({ env, files }), {});
  writeFileSync(files.companyCa, `junk before\n${CERT}\njunk after\n`);
  assert.deepEqual(companyCertificates(files), [CERT]);
  assert.equal(prepareContainerCa({ env, files, systemBundle: roots, trust: false }), 1);
  assert.equal(readFileSync(files.caBundle, "utf8"), `${readFileSync(roots, "utf8").trimEnd()}\n${CERT}\n`);
  assert.deepEqual(toolContainerEnv({ env, files }), { GIT_SSL_CAINFO: files.caBundle, SSL_CERT_FILE: files.caBundle });
  assert.deepEqual(toolContainerEnv({ env: {}, files }), {}, "outside the image nothing");
  rmSync(files.companyCa);
  assert.equal(prepareContainerCa({ env, files, systemBundle: roots, trust: false }), 0);
  assert.equal(existsSync(files.caBundle), false);
  assert.equal(prepareContainerCa({ env: {}, files, systemBundle: roots }), 0, "outside the image it does nothing");
});

test("D1: a team Office running on calls the Hub with a company certificate the install line run again wrote since it started, and stops trusting one taken away", async (t) => {
  const { root, files } = scratch(t);
  const roots = join(root, "roots.crt");
  writeFileSync(roots, "-----BEGIN CERTIFICATE-----\nUHVibGljUm9vdA==\n-----END CERTIFICATE-----\n");
  // The Hub behind the company's TLS inspection: its certificate is signed by a CA the public roots do not have.
  const ctx = await startTestHub(t);
  const env = { ...IN };
  const reach = (options) =>
    hubCall({ hub: ctx.hub.url, caPem: null, fingerprint: null }, "GET", "/healthz", undefined, undefined, options).then(
      () => "reached",
      (error) => (error.code === "HUB_TLS_UNTRUSTED" ? "untrusted" : "reached"),
    );
  // The Office started with no company certificate on this Mac.
  assert.equal(prepareContainerCa({ env, files, systemBundle: roots }), 0);
  assert.equal(await reach(), "untrusted");
  // The install line run again: `container ca` in a container of its own writes it; the running Office is kept.
  assert.equal(writeCompanyCa(ctx.tls.caPem, { files, env, systemBundle: roots }), 1);
  assert.equal(await reach(), "reached");
  assert.equal(env.NODE_EXTRA_CA_CERTS, files.companyCa, "the programs it starts get it too");
  assert.equal(env.GIT_SSL_CAINFO, files.caBundle);
  // Gone from the keychain at the next run: gone from the running Office's next connection too.
  assert.equal(writeCompanyCa("", { files, env, systemBundle: roots }), 0);
  assert.equal(await reach({ keepAlive: false }), "untrusted");
  assert.equal(env.NODE_EXTRA_CA_CERTS, undefined);
});

test("the team service gets the image's marker in the image only; the lean service never", () => {
  assert.equal(serviceEnv("team", "/d", { ...IN })[CONTAINER_MARKER], "1");
  assert.equal(serviceEnv("team", "/d", {})[CONTAINER_MARKER], undefined);
  assert.equal(serviceEnv("lean", "/d", { ...IN })[CONTAINER_MARKER], undefined);
});

test("in the image the team service gets the QA settings the container was given (D21); outside it, and the lean service, never", () => {
  const qa = {
    PAZMO_QA_NAME: "pazmo-qa-a1",
    PAZMO_QA_IMAGE_REPOSITORY: "localhost:5000/pazmo-office",
    PAZMO_QA_UPDATE_RETRY_SECONDS: "60",
    PAZMO_QA_FAILING_CLAUDE: "1",
  };
  const env = serviceEnv("team", "/d", { ...IN, ...qa, PAZMO_QA_TOKEN_STDIN: "1" });
  for (const [name, value] of Object.entries(qa)) assert.equal(env[name], value, name);
  assert.equal(env.PAZMO_QA_TOKEN_STDIN, undefined, "the token setting stays with its one command");
  assert.equal(Object.keys(serviceEnv("team", "/d", qa)).some((n) => n.startsWith("PAZMO_QA_")), false);
  assert.equal(Object.keys(serviceEnv("lean", "/d", { ...IN, ...qa })).some((n) => n.startsWith("PAZMO_QA_")), false);
  assert.throws(() => serviceEnv("team", "/d", { ...IN, PAZMO_QA_NAME: "pazmo-office" }), { code: "QA_SETTING" });
});

test("in the image the docker client is the image's docker on the mounted socket, never a Mac's", async () => {
  await inImage(() => {
    assert.throws(() => dockerClient("/Users/u/.colima/pazmo-office/docker.sock"), /dedicated Pazmo VM socket/);
    dockerClient("/run/docker.sock").dispose();
  });
  assert.throws(() => dockerClient("/run/docker.sock"), /dedicated Pazmo VM socket/, "on a Mac only the VM's socket");
});

test("in the image codex is not looked for (O1) and agents default to claude even before its login", async () => {
  await inImage(async () => {
    const codex = await discoverRunner("codex", { pathEnv: "/usr/bin:/bin", home: "/nowhere", run: async () => assert.fail("not run") });
    assert.equal(codex.status, "missing");
    assert.match(codex.hint, /claude만/);
    assert.equal(defaultRunnerChoice(undefined).runner, "claude");
  });
  assert.equal(defaultRunnerChoice(undefined).runner, "codex", "a Mac keeps its default");
});

test("a Linux (ELF) binary counts as a runner only in the image on Linux", (t) => {
  const { root } = scratch(t);
  const elf = join(root, "claude");
  writeFileSync(elf, Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0]));
  chmodSync(elf, 0o755);
  assert.equal(nativeBinary(elf), null, "outside the image");
  if (process.platform !== "linux") return;
  return inImage(() => assert.equal(nativeBinary(elf), elf));
});

test("the image's main process starts the team Office, watches it, starts it again when it stopped, says a start that cannot happen once, and stops it when the container stops", async () => {
  const stopping = new AbortController();
  const said = [];
  let status = "stopped";
  let ups = 0;
  let stops = 0;
  let ticks = 0;
  const failures = [new OfficeError("NO_REPOS", "not connected"), new OfficeError("NO_REPOS", "not connected")];
  await runContainerOffice(
    {
      up: async () => {
        ups++;
        const failure = failures.shift();
        if (failure) throw failure;
        status = "running";
      },
      status: async () => ({ status }),
      stop: async () => {
        stops++;
        status = "stopped";
      },
      say: (line) => said.push(line),
      sleep: async () => {
        ticks++;
        if (ticks === 4) status = "stopped"; // a restart stopped it
        if (ticks === 6) stopping.abort();
      },
    },
    stopping.signal,
  );
  assert.equal(ups, 4, "two refused starts, the start, and the start after it stopped");
  assert.equal(said.length, 1, said.join("\n"));
  assert.match(said[0], /NO_REPOS: not connected/);
  assert.equal(stops, 1);
});

test("while a stop for replacing or removing the container holds the Office off, the main process does not start it again", async () => {
  const stopping = new AbortController();
  const said = [];
  let ups = 0;
  let held = true;
  let ticks = 0;
  const refusals = [new OfficeError("OFFICE_HELD", "held")];
  await runContainerOffice(
    {
      up: async () => {
        ups++;
        const refusal = refusals.shift();
        if (refusal) throw refusal;
      },
      status: async () => ({ status: "stopped" }),
      stop: async () => {},
      held: () => held,
      say: (line) => said.push(line),
      sleep: async (ms) => {
        ticks++;
        assert.equal(ms, 5000, "held, it looks again as often as at a running Office");
        if (ticks === 3) held = false; // the hold ran out: the container did not stop after all
        if (ticks === 5) stopping.abort();
      },
    },
    stopping.signal,
  );
  assert.equal(ups, 2, "none while held; then a start that a hold taken meanwhile refused, and the next");
  assert.deepEqual(said, [], "a hold is no failure to say");
});

test("stop --team --hold: no team start runs until the container stops; a refused stop takes its hold back; a new container clears it", async (t) => {
  const { root } = scratch(t);
  const clock = Date.now(); // a start reads the real clock
  assert.equal(teamHeld(root, clock), false);
  assert.deepEqual(await stopTeam(root, { hold: true, now: () => clock }), { status: "stopped", execution: "locked" });
  assert.equal(teamHeld(root, clock), true);
  const p = initTeam(root);
  await assert.rejects(start(p, 0, undefined, "team", { installed: () => true }), { code: "OFFICE_HELD" });
  assert.equal(existsSync(join(p.dataDir, "start.lock")), false, "the start lock is let go");
  assert.equal(teamHeld(root, clock + HOLD_MS - 1), true);
  assert.equal(teamHeld(root, clock + HOLD_MS), false, "a hold its caller left behind runs out");
  forgetEarlierContainer(root);
  assert.equal(teamHeld(root, clock), false, "the container's next main process clears it");

  // A stop that fails (here a start under way holds the start lock) leaves no hold behind.
  mkdirSync(join(p.dataDir, "start.lock"));
  writeFileSync(join(p.dataDir, "start.lock", "pid"), String(process.pid));
  await assert.rejects(stopTeam(root, { hold: true, now: () => clock }), { code: "UNKNOWN" });
  assert.equal(teamHeld(root, clock), false);
  // Without --hold nothing is held.
  rmSync(join(p.dataDir, "start.lock"), { recursive: true });
  await stopTeam(root);
  assert.equal(teamHeld(root, clock), false);
});

test("a new container forgets the team Office state an earlier container left: its pids mean nothing here", (t) => {
  const { root } = scratch(t);
  forgetEarlierContainer(root);
  const p = initTeam(root);
  const instance = "0123456789abcdef0123456789abcdef";
  writeFileSync(join(p.dataDir, "running.json"), JSON.stringify({ version: 1, engine: "team", project: p.project, pid: 7, port: 1, token: "a".repeat(64), instance }));
  writeFileSync(join(p.dataDir, `operator-${instance}.json`), "{}");
  mkdirSync(join(p.dataDir, "start.lock"));
  writeFileSync(join(p.dataDir, "start.lock", "pid"), "7");
  forgetEarlierContainer(root);
  assert.equal(existsSync(join(p.dataDir, "running.json")), false);
  assert.equal(existsSync(join(p.dataDir, `operator-${instance}.json`)), false);
  assert.equal(existsSync(join(p.dataDir, "start.lock")), false);
  assert.equal(existsSync(join(p.directory, "manifest.json")), true, "nothing else is touched");
});

test("repo-add-while-office-runs E1: the main process also follows the Office's own mac restart lines (launchd.log) onto the container's output, from where that file ends, whole lines only", async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "office-log-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "team"), { recursive: true });
  const restartLog = launchLogPath(root);
  writeFileSync(restartLog, "an earlier restart's line\n");
  const out = [];
  let wake;
  const looked = () => new Promise((resolve) => (wake = resolve));
  const sleep = async () => {
    wake?.();
    await new Promise((resolve) => setImmediate(resolve));
  };
  const stop = new AbortController();
  let next = looked();
  const following = followOfficeLog({ root, write: (b) => out.push(b.toString("utf8")), sleep }, stop.signal);
  await next;
  writeFileSync(restartLog, "팀 Office를 멈춥니다\napp-be: clone했", { flag: "a" });
  next = looked();
  await next;
  next = looked();
  await next;
  assert.deepEqual(out, ["팀 Office를 멈춥니다\n"], "only what came after the start, and no half line");
  writeFileSync(restartLog, "습니다\napp-be: 팀 Office에 등록했습니다\n", { flag: "a" });
  next = looked();
  await next;
  next = looked();
  await next;
  assert.equal(out.join(""), "팀 Office를 멈춥니다\napp-be: clone했습니다\napp-be: 팀 Office에 등록했습니다\n");
  stop.abort();
  await following;
});

test("E3: the main process follows the Office's own log onto the container's output, from where the file ends or the replacer's mark; a shrunk log is read from its start", async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "office-log-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "team"), { recursive: true });
  const log = officeLogPath(root);
  writeFileSync(log, "an earlier container's line\n");
  const out = [];
  let wake;
  const looked = () => new Promise((resolve) => (wake = resolve));
  const run = async (stop) => {
    const sleep = async () => {
      wake?.();
      await new Promise((resolve) => setImmediate(resolve));
    };
    return followOfficeLog({ root, write: (b) => out.push(b.toString("utf8")), sleep }, stop.signal);
  };
  let stop = new AbortController();
  let next = looked();
  let following = run(stop);
  await next;
  writeFileSync(log, "team: Office bbbbbbb 켜짐\n", { flag: "a" });
  next = looked();
  await next;
  next = looked();
  await next;
  assert.deepEqual(out, ["team: Office bbbbbbb 켜짐\n"], "only what came after the start");
  writeFileSync(log, "x\n");
  next = looked();
  await next;
  next = looked();
  await next;
  assert.equal(out.at(-1), "x\n", "a log started again is read from its start");
  stop.abort();
  await following;

  // The replacer notes the change in the log and marks it: the next container begins with it, and the mark is used once.
  out.length = 0;
  noteChangeInLog(root, "team: Office를 aaaaaaa에서 bbbbbbb로 바꿉니다");
  writeFileSync(log, "team: the old Office stopped\n", { flag: "a" });
  assert.equal(JSON.parse(readFileSync(officeLogFromPath(root), "utf8")), 2);
  stop = new AbortController();
  next = looked();
  following = run(stop);
  await next;
  assert.equal(out.join(""), "team: Office를 aaaaaaa에서 bbbbbbb로 바꿉니다\nteam: the old Office stopped\n");
  assert.equal(existsSync(officeLogFromPath(root)), false);
  stop.abort();
  await following;
});
