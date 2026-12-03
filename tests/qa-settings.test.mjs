// QA only (docs/stories/office-in-container.decisions.md D21): the PAZMO_QA_ settings the Office reads in its container.
// Without them every name, image and wait is the production one; each refuses a value it cannot use.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import {
  checkQaSettings,
  officeName,
  officeVmDaemon,
  qaContainerEnv,
  qaEngineerMs,
  qaFailingClaude,
  qaImageRepository,
  qaTokenStdin,
  qaUpdateRetryMs,
} from "../src/runtime/qa-settings.ts";
import { officeImage, officeNames, officeRunArgs } from "../src/team/office-image.ts";
import { createOfficeUpdater, readUpdateRecord, referenceCommit, replaceOfficeContainer } from "../src/team/office-update.ts";
import { teamDir } from "../src/team/registry.ts";
import { claudeLogin, ghLogin, readTokenInput } from "../src/cli/container-setup.ts";
import { assertOfficeContainer } from "../src/cli/container.ts";

const OWN = "a".repeat(40);
const HUB = "b".repeat(40);
const SELF = "c".repeat(64);
const QA = {
  PAZMO_QA_NAME: "pazmo-qa",
  PAZMO_QA_IMAGE_REPOSITORY: "localhost:5000/pazmo-office",
  PAZMO_QA_UPDATE_RETRY_SECONDS: "60",
  PAZMO_QA_FAILING_CLAUDE: "1",
};
const refused = (name) => (error) => error.code === "QA_SETTING" && error.message.startsWith(`${name} cannot be used`);
const ok = (stdout = "") => ({ exitCode: 0, signal: null, stdout, stderr: "", timedOut: false, error: null });

function scratch(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "qa-settings-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(teamDir(root), { recursive: true });
  return root;
}

test("D21: without a QA setting every name, image and wait is the production one", () => {
  const env = {};
  assert.equal(officeName(env), "pazmo-office");
  assert.equal(officeVmDaemon(env), "colima-pazmo-office");
  assert.deepEqual(officeNames(env), {
    container: "pazmo-office",
    volume: "pazmo-office-data",
    replacer: "pazmo-office-update",
    previous: "pazmo-office-previous",
  });
  assert.equal(officeImage(OWN, env), `ghcr.io/syjkim0125/pazmo-office:${OWN}`);
  assert.equal(qaImageRepository(env), null);
  assert.equal(qaUpdateRetryMs(env), null);
  assert.equal(qaFailingClaude(env), false);
  assert.equal(qaTokenStdin(env), false);
  assert.deepEqual(qaContainerEnv(env), []);
  assert.equal(officeRunArgs("img", 991, env).join(" "), "run -d --name pazmo-office --init --stop-timeout 30 --log-opt max-size=10m --log-opt max-file=3 -v pazmo-office-data:/home/node -v /var/run/docker.sock:/run/docker.sock --group-add 991 img");
  // Set to nothing is not set.
  assert.equal(officeName({ PAZMO_QA_NAME: "" }), "pazmo-office");
});

test("D21: under QA's settings the names, the image repository and the waits are QA's, and the containers the Office starts get the same settings", () => {
  assert.equal(officeName(QA), "pazmo-qa");
  assert.equal(officeVmDaemon(QA), "colima-pazmo-qa");
  assert.deepEqual(officeNames(QA), { container: "pazmo-qa", volume: "pazmo-qa-data", replacer: "pazmo-qa-update", previous: "pazmo-qa-previous" });
  assert.equal(officeName({ PAZMO_QA_NAME: "pazmo-qa-e4" }), "pazmo-qa-e4");
  assert.equal(officeImage(OWN, QA), `localhost:5000/pazmo-office:${OWN}`);
  assert.equal(qaImageRepository({ PAZMO_QA_IMAGE_REPOSITORY: "host.lima.internal:5000/qa/pazmo-office" }), "host.lima.internal:5000/qa/pazmo-office");
  assert.equal(qaImageRepository({ PAZMO_QA_IMAGE_REPOSITORY: "registry:5000/pazmo-office" }), "registry:5000/pazmo-office");
  assert.equal(qaUpdateRetryMs(QA), 60_000);
  assert.equal(qaFailingClaude(QA), true);
  assert.equal(referenceCommit(`localhost:5000/pazmo-office:${OWN}`, QA), OWN);
  assert.equal(referenceCommit(`ghcr.io/syjkim0125/pazmo-office:${OWN}`, QA), null, "another repository's image is no Office image here");
  assert.deepEqual(qaContainerEnv(QA), [
    "-e", "PAZMO_QA_NAME=pazmo-qa",
    "-e", "PAZMO_QA_IMAGE_REPOSITORY=localhost:5000/pazmo-office",
    "-e", "PAZMO_QA_UPDATE_RETRY_SECONDS=60",
    "-e", "PAZMO_QA_FAILING_CLAUDE=1",
  ]);
  assert.deepEqual(qaContainerEnv({ ...QA, PAZMO_QA_TOKEN_STDIN: "1" }), qaContainerEnv(QA), "the token setting stays with its one command");
  assert.equal(
    officeRunArgs("img", 991, QA).join(" "),
    "run -d --name pazmo-qa --init --stop-timeout 30 --log-opt max-size=10m --log-opt max-file=3 -v pazmo-qa-data:/home/node -v /var/run/docker.sock:/run/docker.sock --group-add 991 -e PAZMO_QA_NAME=pazmo-qa -e PAZMO_QA_IMAGE_REPOSITORY=localhost:5000/pazmo-office -e PAZMO_QA_UPDATE_RETRY_SECONDS=60 -e PAZMO_QA_FAILING_CLAUDE=1 img",
  );
});

test("D21: each setting refuses a value it cannot use, and a PAZMO_QA_ name that is no setting is refused", () => {
  for (const bad of ["pazmo-office", "pazmo-qa-", "pazmo-qa-ABC", "pazmo-qa-x_y", "pazmo-qa-1234567890123", "qa", "pazmo-qa\n"])
    assert.throws(() => officeName({ PAZMO_QA_NAME: bad }), refused("PAZMO_QA_NAME"), bad);
  for (const bad of ["pazmo-office", "localhost:5000/pazmo-office:tag", "Localhost:5000/x", "ghcr.io", "ghcr.io/x@sha256:00", "ghcr.io/x/", "ghcr.io/ x"])
    assert.throws(() => qaImageRepository({ PAZMO_QA_IMAGE_REPOSITORY: bad }), refused("PAZMO_QA_IMAGE_REPOSITORY"), bad);
  for (const bad of ["9", "3601", "060", "1m", "60.5", "-60"])
    assert.throws(() => qaUpdateRetryMs({ PAZMO_QA_UPDATE_RETRY_SECONDS: bad }), refused("PAZMO_QA_UPDATE_RETRY_SECONDS"), bad);
  assert.equal(qaUpdateRetryMs({ PAZMO_QA_UPDATE_RETRY_SECONDS: "10" }), 10_000);
  assert.equal(qaUpdateRetryMs({ PAZMO_QA_UPDATE_RETRY_SECONDS: "3600" }), 3_600_000);
  for (const bad of ["9999", "600001", "060000", "60s", "1e5", "-60000"])
    assert.throws(() => qaEngineerMs({ PAZMO_QA_ENGINEER_MS: bad }), refused("PAZMO_QA_ENGINEER_MS"), bad);
  assert.equal(qaEngineerMs({}), null, "production: live.ts ENGINEER_RUN_MS");
  assert.equal(qaEngineerMs({ PAZMO_QA_ENGINEER_MS: "10000" }), 10_000);
  assert.equal(qaEngineerMs({ PAZMO_QA_ENGINEER_MS: "600000" }), 600_000);
  assert.deepEqual(qaContainerEnv({ PAZMO_QA_ENGINEER_MS: "60000" }), ["-e", "PAZMO_QA_ENGINEER_MS=60000"], "handed on to the Office's own containers");
  for (const bad of ["0", "true", "yes", "11"]) {
    assert.throws(() => qaFailingClaude({ PAZMO_QA_FAILING_CLAUDE: bad }), refused("PAZMO_QA_FAILING_CLAUDE"));
    assert.throws(() => qaTokenStdin({ PAZMO_QA_TOKEN_STDIN: bad }), refused("PAZMO_QA_TOKEN_STDIN"));
  }
  assert.throws(() => checkQaSettings({ PAZMO_QA_NAMES: "pazmo-qa" }), refused("PAZMO_QA_NAMES"));
  assert.throws(() => checkQaSettings({ PAZMO_QA_CLAUDE_TOKEN_FILE: "/tmp/t" }), refused("PAZMO_QA_CLAUDE_TOKEN_FILE"), "the install line's own settings never reach the Office");
  assert.throws(() => qaContainerEnv({ PAZMO_QA_NAME: "pazmo-office" }), refused("PAZMO_QA_NAME"));
  checkQaSettings({ ...QA, PAZMO_QA_TOKEN_STDIN: "1", PAZMO_OFFICE_CONTAINER: "1" });
});

test("D21: an Office container given a setting it cannot use never runs on it", () => {
  const image = { PAZMO_OFFICE_CONTAINER: "1" };
  if (process.platform !== "linux") return assert.throws(() => assertOfficeContainer({ ...image, PAZMO_QA_NAME: "x" }, "/home/node"), /이미지 안에서만/);
  assert.throws(() => assertOfficeContainer({ ...image, PAZMO_QA_NAME: "x" }, "/home/node"), refused("PAZMO_QA_NAME"));
});

test("D21: the replacer changes the Office under QA's names, starts it with the same settings, and a failed change is tried again after QA's wait", async (t) => {
  const root = scratch(t);
  const calls = [];
  const old = officeImage(OWN, QA);
  const run = async (args) => {
    const line = args.join(" ");
    calls.push(line);
    if (line.startsWith("container inspect")) return ok(`${SELF} ${old}\n`);
    if (line.startsWith("image inspect")) return ok(HUB);
    return ok();
  };
  const seen = [{ status: "running", commit: OWN }];
  const r = await replaceOfficeContainer({ run, from: SELF, to: HUB, root, gid: 991, env: QA, status: async () => seen[0], say: () => {}, sleep: async () => {}, waitMs: 0, now: () => 1000 });
  assert.equal(r.replaced, false);
  const image = `localhost:5000/pazmo-office:${HUB}`;
  assert.deepEqual(calls, [
    "container inspect --format {{.Id}} {{.Config.Image}} pazmo-qa",
    `image inspect --format {{index .Config.Labels "org.opencontainers.image.revision"}} ${image}`,
    "rm pazmo-qa-previous",
    "exec pazmo-qa pazmo-office stop --team --hold",
    "stop pazmo-qa",
    "rename pazmo-qa pazmo-qa-previous",
    officeRunArgs(image, 991, QA).join(" "),
    "rm -f pazmo-qa",
    "rename pazmo-qa-previous pazmo-qa",
    "start pazmo-qa",
  ]);
  const record = readUpdateRecord(root);
  assert.equal(record.from, OWN, "the old image is an Office image of QA's repository");
  assert.equal(record.retryAt - record.at, 60_000, "QA's wait instead of 30 minutes");
});

test("D21: the Office's own change waits QA's retry after a pull that failed", async (t) => {
  const root = scratch(t);
  let clock = 0;
  let pulls = 0;
  const updater = createOfficeUpdater({
    version: { commit: OWN, auto: true },
    root,
    idle: () => true,
    prepare: async () => (pulls++, { ok: false, reason: "no image" }),
    replace: async () => {},
    log: () => {},
    now: () => clock,
    env: { PAZMO_QA_UPDATE_RETRY_SECONDS: "30" },
  });
  updater.observe(HUB);
  await updater.tick();
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(readUpdateRecord(root), { target: HUB, from: OWN, reason: "no image", at: 0, retryAt: 30_000 });
  clock = 29_999;
  await updater.tick();
  assert.equal(pulls, 1, "not before QA's wait");
  clock = 30_000;
  await updater.tick();
  assert.equal(pulls, 2, "tried again after 30 seconds, not 10 minutes");
});

test("D21: with PAZMO_QA_TOKEN_STDIN the claude login takes the token from standard input in place of the browser, tried as one from the browser", async (t) => {
  const root = scratch(t);
  const files = { claudeToken: join(root, "s", "claude-oauth-token"), companyCa: join(root, "s", "ca.pem"), caBundle: join(root, "s", "b.pem") };
  const said = [];
  const token = `sk-ant-oat01-${"q".repeat(40)}`;
  const r = await claudeLogin({
    files,
    home: root,
    claude: async () => "/usr/local/bin/claude",
    probe: async () => "ok",
    setupToken: () => assert.fail("no browser"),
    ask: null,
    tokenInput: async () => token,
    say: (line) => said.push(line),
  });
  assert.deepEqual(r, { claude: "logged-in" });
  assert.ok(said.every((line) => !line.includes(token)), "the token is never said");
  // A made-up token stands in for a revoked one: kept where the Office reads it, and the step fails as the browser's would.
  const other = scratch(t);
  const files2 = { ...files, claudeToken: join(other, "s", "claude-oauth-token") };
  await assert.rejects(
    claudeLogin({ files: files2, home: other, claude: async () => "/c", probe: async () => "login", ask: null, tokenInput: async () => "made-up-token-0123456789", say: () => {} }),
    (error) => error.code === "CLAUDE_LOGIN_FAILED",
  );
  assert.ok(realpathSync(files2.claudeToken));
});

test("D21: the token on standard input is one printable line; anything else is refused without quoting it", async () => {
  assert.equal(await readTokenInput(Readable.from([Buffer.from("ghp_0123456789abcdef0123\n")])), "ghp_0123456789abcdef0123");
  for (const bad of ["", "short\n", "two words token here\n", "line-one-0123456789\nline-two-0123456789\n", "x".repeat(9000)])
    await assert.rejects(readTokenInput(Readable.from([Buffer.from(bad)])), (error) => error.code === "QA_TOKEN_INPUT" && !error.message.includes("line-one"));
});

test("D21: with PAZMO_QA_TOKEN_STDIN the GitHub login uses the token in place of the browser code; a login gh has is kept", async () => {
  let logged = false;
  const hosts = [];
  const said = [];
  const r = await ghLogin("github.com", {
    status: async () => logged,
    login: () => assert.fail("no browser code"),
    tokenLogin: async (host) => {
      hosts.push(host);
      logged = true;
    },
    say: (line) => said.push(line),
  });
  assert.deepEqual(r, { github: "github.com", login: "logged-in" });
  assert.deepEqual(hosts, ["github.com"]);
  assert.ok(!said.some((line) => /login\/device/.test(line)), "no browser code is asked for");
  const kept = await ghLogin("github.com", { status: async () => true, tokenLogin: () => assert.fail("kept"), say: () => {} });
  assert.equal(kept.login, "kept");
  await assert.rejects(ghLogin("github.com", { status: async () => false, tokenLogin: async () => {}, say: () => {} }), (error) => error.code === "GH_LOGIN_FAILED");
});
