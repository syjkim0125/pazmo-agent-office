// The 실행기 준비됨 check of the team Office in its image (docs/stories/office-in-container.md, T3, E5; D8, D9): the
// image it was started from, the member's token, the image's claude, and one short turn against the real API that says
// whether the token holds and the API is reached (a refusal costs nothing; an answered turn is made again only when
// its answer may have changed).
import test from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { claudeReachOf, probeClaudeLogin, PROBE_MODEL } from "../src/runners/claude-login-probe.ts";
import { LOGIN_CHECK_TTL_MS, NOT_OK_RECHECK_MS, createContainerRunnerCheck, officeImageState, selfContainerId } from "../src/runtime/container-runner.ts";
import { CONTAINER_HOME } from "../src/runtime/container.ts";

const TOKEN = "sk-ant-oat01-test-only-not-a-real-token-0123456789";
const CERT = "-----BEGIN CERTIFICATE-----\nMIIBszCCAVmgAwIBAgIUQ29tcGFueVRlc3RPbmx5\n-----END CERTIFICATE-----";
const ID = "21050153b6e490a4f2e9daf097233d7ef8d5ed69867d89fdcfe5fc87fa7dc63d";
const MOUNTINFO = `1 0 0:1 / / rw - overlay overlay rw\n2 1 254:1 /docker/containers/${ID}/hostname /etc/hostname rw - ext4 /dev/vda1 rw\n`;

function scratch(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "container-runner-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

// The events claude 2.1.280 gave in the image when the API refused the turn or was not reached (2026-11-30).
const refused = (error, extra = {}, words = "API Error") => ({
  type: "assistant",
  error,
  is_api_error_message: true,
  ...extra,
  message: { model: "<synthetic>", content: [{ type: "text", text: words }] },
});

test("claudeReachOf: what each event after init says about the token and the way to the API", () => {
  assert.equal(claudeReachOf(refused("authentication_failed", {}, "Failed to authenticate. API Error: 401 OAuth access token is invalid.")), "login");
  assert.equal(
    claudeReachOf(refused("server_error", { api_error: "tls_untrusted_ca" }, "API Error: Unable to connect to API: Self-signed certificate detected (SELF_SIGNED_CERT_IN_CHAIN).")),
    "ca",
  );
  assert.equal(claudeReachOf(refused("server_error", {}, "Unable to connect: unable to get local issuer certificate")), "ca", "the words when no api_error is given");
  assert.equal(claudeReachOf(refused("rate_limit")), "limit");
  assert.equal(claudeReachOf(refused("billing_error")), "billing");
  assert.equal(claudeReachOf(refused("server_error", {}, "API Error: Connection error.")), "network");
  assert.equal(claudeReachOf({ type: "assistant", message: { content: [{ type: "text", text: "ok" }] } }), "ok");
  assert.equal(claudeReachOf({ type: "result", is_error: false, result: "ok" }), "ok");
  assert.equal(claudeReachOf({ type: "result", is_error: true, result: "API Error: Connection error." }), "network");
  // Nothing yet: retries and other system events.
  assert.equal(claudeReachOf({ type: "system", subtype: "api_retry", error_status: 401, error: "authentication_failed" }), undefined);
  assert.equal(claudeReachOf({ type: "system", subtype: "init" }), undefined);
  assert.equal(claudeReachOf(null), undefined);
});

/** A fake claude that writes its arguments and whether it got a token, then prints `lines`, then `then` (sh). */
function fakeClaude(root, lines, then = "exit 0") {
  const path = join(root, `claude-${Math.random().toString(36).slice(2)}`);
  const out = lines.map((l) => `echo '${JSON.stringify(l)}'`).join("\n");
  writeFileSync(
    path,
    `#!/bin/sh\nprintf '%s\\n' "$@" > "${path}.args"\n[ -n "$CLAUDE_CODE_OAUTH_TOKEN" ] && echo yes > "${path}.token"\ntrap 'echo term > "${path}.term"; exit 0' TERM\n${out}\n${then}\n`,
  );
  chmodSync(path, 0o755);
  return path;
}

test("probeClaudeLogin starts claude the way Office does with the cheapest model and reads it to the API's first answer, then stops it", async (t) => {
  const root = scratch(t);
  const init = { type: "system", subtype: "init", tools: [], mcp_servers: [] };
  const answered = fakeClaude(root, [init, { type: "assistant", message: { content: [{ type: "text", text: "ok" }] } }], "while :; do sleep 1; done");
  assert.equal(await probeClaudeLogin(answered, root, { timeoutMs: 10000 }), "ok");
  const args = readFileSync(`${answered}.args`, "utf8").split("\n");
  assert.equal(args[args.indexOf("--model") + 1], PROBE_MODEL);
  assert.equal(PROBE_MODEL, "haiku");
  assert.ok(args.includes("--setting-sources") && args.includes("--strict-mcp-config"), "the Office profile");
  assert.equal(existsSync(`${answered}.term`), true, "the claude was stopped once it answered");
  assert.equal(existsSync(`${answered}.token`), false, "outside the image no token is given");

  // claude prints a retry, then its refusal and its result, and exits.
  const login = fakeClaude(root, [init, { type: "system", subtype: "api_retry", error_status: 401, error: "authentication_failed" }, refused("authentication_failed")]);
  assert.equal(await probeClaudeLogin(login, root, { timeoutMs: 10000 }), "login");
  const ca = fakeClaude(root, [init, refused("server_error", { api_error: "tls_untrusted_ca" })]);
  assert.equal(await probeClaudeLogin(ca, root, { timeoutMs: 10000 }), "ca");
  // An answer only before init does not count; an exit after init with none is the network; none at all is not ready.
  assert.equal(await probeClaudeLogin(fakeClaude(root, [{ type: "assistant", message: { content: [] } }]), root, { timeoutMs: 10000 }), "not_ready");
  assert.equal(await probeClaudeLogin(fakeClaude(root, [init]), root, { timeoutMs: 10000 }), "network");
  assert.equal(await probeClaudeLogin(fakeClaude(root, [init], "while :; do sleep 1; done"), root, { timeoutMs: 1500 }), "network", "no answer in time");
  assert.equal(await probeClaudeLogin(join(root, "nowhere"), root, { timeoutMs: 5000 }), "not_ready");
  // Its last line counts even when no newline follows it before it exits.
  const unterminated = fakeClaude(root, [init], `printf '%s' '${JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "ok" })}'\nexit 0`);
  assert.equal(await probeClaudeLogin(unterminated, root, { timeoutMs: 10000 }), "ok");
  const refusedLast = fakeClaude(root, [init], `printf '%s' '${JSON.stringify(refused("authentication_failed"))}'\nexit 0`);
  assert.equal(await probeClaudeLogin(refusedLast, root, { timeoutMs: 10000 }), "login");
});

test("createContainerRunnerCheck probes claude in the image user's home by default, never the service's own HOME", async (t) => {
  const root = scratch(t);
  const files = { claudeToken: join(root, "claude-oauth-token"), companyCa: join(root, "company-ca.pem"), caBundle: join(root, "ca-bundle.pem") };
  writeFileSync(files.claudeToken, `${TOKEN}\n`, { mode: 0o600 });
  const homes = [];
  const check = createContainerRunnerCheck({
    catalog: async () => ({
      installs: {
        claude: { runner: "claude", status: "ready", path: "/usr/local/bin/claude", version: "2.1.280", sha256: "a".repeat(64), loggedIn: true, hint: "" },
        codex: { runner: "codex", status: "missing", loggedIn: false, hint: "" },
      },
      models: {},
    }),
    now: () => 0,
    files,
    mountinfo: () => MOUNTINFO,
    docker: () => ({
      run: async (args) => ({ exitCode: 0, signal: null, stderr: "", timedOut: false, error: null, stdout: args[0] === "container" ? "pazmo-office:local" : "sha256:abc" }),
      dispose: () => {},
    }),
    probe: async (binary, home) => (homes.push(home), "ok"),
  });
  assert.equal(await check(), null);
  assert.deepEqual(homes, [CONTAINER_HOME]);
});

test("selfContainerId and officeImageState: the image this container was started from, on the Office VM's docker", async () => {
  assert.equal(selfContainerId(MOUNTINFO), ID);
  assert.equal(selfContainerId("1 0 0:1 / / rw - overlay overlay rw\n"), null);
  const calls = [];
  const docker = (answers) => async (args) => {
    calls.push(args);
    return { exitCode: 0, signal: null, stderr: "", timedOut: false, error: null, stdout: "", ...answers(args) };
  };
  const ref = "ghcr.io/syjkim0125/pazmo-office:0123456789abcdef0123456789abcdef01234567";
  const present = docker((args) => (args[0] === "container" ? { stdout: `${ref}\n` } : { stdout: "sha256:abc\n" }));
  assert.equal(await officeImageState(present, ID), "present");
  assert.deepEqual(calls, [
    ["container", "inspect", ID, "--format", "{{.Config.Image}}"],
    ["image", "inspect", ref, "--format", "{{.Id}}"],
  ]);
  assert.equal(await officeImageState(docker((args) => (args[0] === "container" ? { stdout: ref } : { exitCode: 1, stderr: `Error: No such image: ${ref}` })), ID), "missing");
  // The image's answer that is not docker's "no such image" says nothing about the image: a daemon error, a timeout.
  const image = (answer) => docker((args) => (args[0] === "container" ? { stdout: ref } : answer));
  assert.equal(await officeImageState(image({ exitCode: 1, stderr: "Error response from daemon: i/o timeout" }), ID), "unreached");
  assert.equal(await officeImageState(image({ exitCode: null, timedOut: true, error: "timed out" }), ID), "unreached");
  assert.equal(await officeImageState(image({ exitCode: 1, timedOut: true, stderr: "No such image" }), ID), "unreached");
  assert.equal(await officeImageState(image({ exitCode: null, error: "spawn ENOENT" }), ID), "unreached");
  assert.equal(await officeImageState(docker(() => ({ exitCode: 1, stderr: "Cannot connect to the Docker daemon" })), ID), "unreached");
  assert.equal(await officeImageState(docker(() => ({ exitCode: null, error: "spawn ENOENT" })), ID), "unreached");
  assert.equal(await officeImageState(present, null), "unknown");
});

test("createContainerRunnerCheck: the first problem that holds, and the login turn made again only when its answer may have changed (D9)", async (t) => {
  const root = scratch(t);
  const files = { claudeToken: join(root, "claude-oauth-token"), companyCa: join(root, "company-ca.pem"), caBundle: join(root, "ca-bundle.pem") };
  const ready = { runner: "claude", status: "ready", path: "/usr/local/bin/claude", version: "2.1.280", sha256: "a".repeat(64), loggedIn: true, hint: "준비됨" };
  let install = ready;
  let image = "present";
  let reach = "ok";
  let clock = 1_700_000_000_000;
  const probes = [];
  const disposed = [];
  const check = createContainerRunnerCheck({
    catalog: async () => ({ installs: { claude: install, codex: { runner: "codex", status: "missing", loggedIn: false, hint: "" } }, models: {} }),
    now: () => clock,
    home: root,
    files,
    mountinfo: () => MOUNTINFO,
    docker: () => ({
      run: async (args) => ({
        exitCode: args[0] === "image" && image === "missing" ? 1 : image === "unreached" ? 1 : 0,
        signal: null, stderr: args[0] === "image" && image === "missing" ? "Error: No such image: pazmo-office:local" : "", timedOut: false, error: null,
        stdout: args[0] === "container" ? "pazmo-office:local" : "sha256:abc",
      }),
      dispose: () => disposed.push(1),
    }),
    probe: async (binary, home) => {
      probes.push([binary, home]);
      return reach;
    },
  });

  assert.equal(await check(), "login", "no token yet");
  writeFileSync(files.claudeToken, `${TOKEN}\n`, { mode: 0o600 });
  image = "missing";
  assert.equal(await check(), "image", "the image first");
  image = "unreached";
  assert.equal(await check(), "not_ready");
  image = "present";
  install = { ...ready, loggedIn: false };
  assert.equal(await check(), "not_ready", "the image's claude is not ready");
  assert.equal(probes.length, 0, "no turn before all of that holds");
  install = ready;

  assert.equal(await check(), null);
  assert.deepEqual(probes, [["/usr/local/bin/claude", root]]);
  assert.equal(await check(), null);
  assert.equal(probes.length, 1, "an answered turn is not made again while nothing changed");
  writeFileSync(files.companyCa, `${CERT}\n`);
  assert.equal(await check(), null);
  assert.equal(probes.length, 2, "a new company certificate");
  writeFileSync(files.claudeToken, `${TOKEN}x\n`, { mode: 0o600 });
  reach = "login";
  assert.equal(await check(), "login", "a new token the API refuses");
  assert.equal(probes.length, 3, "a new token is asked at once");
  // container-office-followups E3: an answer that is not ok holds a minute while nothing changed.
  for (const answer of ["login", "network", "ca", "limit", "billing"]) {
    reach = answer;
    clock += NOT_OK_RECHECK_MS;
    const before = probes.length;
    assert.equal(await check(), answer, `${answer} after a minute`);
    assert.equal(probes.length, before + 1);
    clock += NOT_OK_RECHECK_MS - 1;
    assert.equal(await check(), answer, `${answer} within the minute`);
    assert.equal(probes.length, before + 1, `${answer}: not asked again within the minute`);
  }
  writeFileSync(files.claudeToken, `${TOKEN}\n`, { mode: 0o600 });
  reach = "ok";
  assert.equal(await check(), null, "a token written again (the install line) is asked at once");
  assert.equal(probes.length, 9);
  writeFileSync(files.claudeToken, `${TOKEN}x\n`, { mode: 0o600 });
  assert.equal(await check(), null);
  install = { ...ready, sha256: "b".repeat(64) };
  assert.equal(await check(), null);
  assert.equal(probes.length, 11, "another claude");
  clock += LOGIN_CHECK_TTL_MS - 1;
  await check();
  assert.equal(probes.length, 11);
  clock += 1;
  reach = "ca";
  assert.equal(await check(), "ca", "after the time a revoked token or a lost certificate shows");
  assert.equal(probes.length, 12);
  assert.equal(disposed.length, 23, "every docker client is disposed, one per check");
});
