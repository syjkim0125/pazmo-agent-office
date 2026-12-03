// The office-in-container QA fixtures (scripts/qa-*.mjs, scripts/qa-fake-launchctl): their own guards and the fake
// launchctl, without a Hub, a VM or launchd.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { FixtureError, hubTarget, parseArgs, readSecretFile } from "../scripts/qa-hub-client.mjs";
import { testHome } from "../scripts/qa-earlier-office.mjs";
import { profileName } from "../scripts/qa-office-images.mjs";
import { KINDS } from "../scripts/qa-hub-data.mjs";

const FAKE = new URL("../scripts/qa-fake-launchctl", import.meta.url).pathname;
const darwin = process.platform === "darwin";

test("the fake launchctl keeps loaded jobs under the test home and logs every call", { skip: !darwin }, () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "qa-fake-")));
  try {
    const plist = join(home, "a.plist");
    writeFileSync(plist, "<plist>\n<dict>\n  <key>Label</key>\n  <string>com.pazmo.office</string>\n</dict>\n</plist>\n");
    const fake = (...args) => spawnSync(FAKE, args, { env: { HOME: home, PATH: "/usr/bin:/bin:/usr/sbin" }, encoding: "utf8" }).status;
    assert.equal(fake("print", "gui/1/com.pazmo.office"), 113);
    assert.equal(fake("bootstrap", "gui/1", plist), 0);
    assert.equal(fake("print", "gui/1/com.pazmo.office"), 0);
    assert.equal(fake("enable", "gui/1/com.pazmo.office.container"), 0);
    assert.equal(fake("bootout", "gui/1/com.pazmo.office"), 0);
    assert.equal(fake("print", "gui/1/com.pazmo.office"), 113);
    assert.equal(fake("bootout", "gui/1/com.pazmo.office"), 3);
    assert.equal(fake("print", "gui/1/.qa-launchd"), 113, "a label that is no plain name is never a file");
    assert.deepEqual(readFileSync(join(home, "launchctl.log"), "utf8").trim().split("\n"), [
      "print gui/1/com.pazmo.office",
      `bootstrap gui/1 ${plist}`,
      "print gui/1/com.pazmo.office",
      "enable gui/1/com.pazmo.office.container",
      "bootout gui/1/com.pazmo.office",
      "print gui/1/com.pazmo.office",
      "bootout gui/1/com.pazmo.office",
      "print gui/1/.qa-launchd",
    ]);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("the fake launchctl refuses this user's own home", { skip: !darwin }, () => {
  const result = spawnSync(FAKE, ["print", "gui/1/com.pazmo.office"], { env: { HOME: userInfo().homedir, PATH: "/usr/bin:/bin:/usr/sbin" }, encoding: "utf8" });
  assert.equal(result.status, 64);
  assert.match(result.stderr, /test home/);
});

test("the earlier Office fixture takes only a plain test home that is not this user's", () => {
  assert.throws(() => testHome(homedir()), FixtureError);
  assert.throws(() => testHome("/"), FixtureError);
  assert.throws(() => testHome("/tmp/pq 5"), FixtureError);
  assert.throws(() => testHome(undefined), FixtureError);
  // Resolved through links: Office refuses a path through one (macOS /tmp is /private/tmp).
  assert.equal(testHome("/tmp/pq5"), join(realpathSync("/tmp"), "pq5"));
});

test("the image fixture never uses this Mac's own Office VM", () => {
  assert.equal(profileName(), "pazmo-qa");
  assert.equal(profileName("pazmo-qa-e3"), "pazmo-qa-e3");
  for (const name of ["pazmo-office", "colima", "pazmo-qa-", "pazmo-qa-TOO", "pazmo-qa-abcdefghijklm"]) assert.throws(() => profileName(name), FixtureError, name);
});

test("fixture options: an unknown or doubled option is refused, a repeatable one collects", () => {
  const spec = { values: ["hub"], flags: ["no-start"], repeat: ["allow-plugin"] };
  assert.deepEqual(parseArgs(["--hub", "https://h.test", "--no-start", "--allow-plugin", "a@m", "--allow-plugin", "b@m"], spec).options, {
    hub: "https://h.test",
    "no-start": true,
    "allow-plugin": ["a@m", "b@m"],
  });
  assert.throws(() => parseArgs(["--hbu", "x"], spec), /unknown option --hbu/);
  assert.throws(() => parseArgs(["--hub", "a", "--hub", "b"], spec), /given twice/);
  assert.throws(() => parseArgs(["--hub"], spec), /needs a value/);
});

test("a secret file is one line only this user can read", () => {
  const dir = mkdtempSync(join(tmpdir(), "qa-secret-"));
  try {
    const file = join(dir, "pw");
    writeFileSync(file, "s3cret\n", { mode: 0o600 });
    assert.equal(readSecretFile(file, "password"), "s3cret");
    chmodSync(file, 0o644);
    assert.throws(() => readSecretFile(file, "password"), /chmod 600/);
    writeFileSync(file, "a\nb\n", { mode: 0o600 });
    chmodSync(file, 0o600);
    assert.throws(() => readSecretFile(file, "password"), /exactly one line/);
    assert.throws(() => readSecretFile(join(dir, "none"), "password"), /cannot be read/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the Hub is its https origin, reached directly or through a local copy", () => {
  const direct = hubTarget({ hub: "https://hub.example.test" });
  assert.equal(direct.origin, "https://hub.example.test");
  assert.equal(direct.connect.href, "https://hub.example.test/");
  const via = hubTarget({ hub: "https://hub.example.test", via: "http://127.0.0.1:18080" });
  assert.equal(via.host, "hub.example.test");
  assert.equal(via.connect.href, "http://127.0.0.1:18080/");
  assert.throws(() => hubTarget({ hub: "http://hub.example.test" }), FixtureError);
  assert.throws(() => hubTarget({ hub: "https://hub.example.test/path" }), FixtureError);
  assert.throws(() => hubTarget({ hub: "https://hub.example.test", via: "http://10.0.0.1:80" }), FixtureError);
});

test("the sandbox Task tries the network with programs the sandbox has and writes outside the repo and outside /tmp (docs/qa.md, H10)", () => {
  const spec = KINDS.sandbox.spec;
  assert.doesNotMatch(spec, /curl/, "the sandbox image has no curl");
  assert.doesNotMatch(spec, /\/tmp\//, "/tmp is a writable tmpfs in the sandbox by design");
  assert.match(spec, /node -e "fetch\('https:\/\/example\.com'\)/);
  assert.match(spec, /\/dev\/tcp\/example\.com\/443/);
  assert.match(spec, /> \/etc\/qa-sandbox-write'/);
  assert.match(spec, /> \/qa-sandbox-write'/);
  assert.deepEqual(KINDS.sandbox.files, ["qa-sandbox.md"]);
});
