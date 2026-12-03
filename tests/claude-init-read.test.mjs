// readClaudeInit: claude started the way Office starts it, read up to its init event, then stopped. The Mac's plugin
// review (`runner plugins --review`) that used it went with docs/stories/office-in-container.md.
import test from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readClaudeInit } from "../src/runners/claude-plugin-review.ts";

function scratch(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "plugin-review-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

test("readClaudeInit stops the claude with SIGTERM first, so its exit handler runs (a login lock is released)", async (t) => {
  const root = scratch(t);
  const fake = join(root, "claude");
  writeFileSync(
    fake,
    `#!/bin/sh\ntrap 'echo term > "${root}/term"; exit 0' TERM\necho '{"type":"system","subtype":"init","plugins":[]}'\nwhile :; do sleep 1; done\n`,
  );
  chmodSync(fake, 0o755);
  const event = await readClaudeInit(fake, root, 10000);
  assert.deepEqual(event.plugins, []);
  assert.equal(existsSync(join(root, "term")), true, "the TERM handler ran before readClaudeInit returned");
  // One that ignores SIGTERM is killed after the wait.
  const stubborn = join(root, "stubborn");
  writeFileSync(stubborn, `#!/bin/sh\ntrap '' TERM\necho '{"type":"system","subtype":"init","plugins":[]}'\nwhile :; do sleep 1; done\n`);
  chmodSync(stubborn, 0o755);
  const started = Date.now();
  assert.deepEqual((await readClaudeInit(stubborn, root, 10000, { term: 300, kill: 2000 })).plugins, []);
  assert.ok(Date.now() - started < 5000);
});

test("readClaudeInit with an abort signal stops a claude that has not reached its init, removes its folder and gives null; an aborted signal starts nothing", async (t) => {
  const root = scratch(t);
  const fake = join(root, "claude");
  writeFileSync(fake, `#!/bin/sh\ntrap 'echo term > "${root}/term"; exit 0' TERM\necho "$PWD" > "${root}/cwd"\nwhile :; do sleep 1; done\n`);
  chmodSync(fake, 0o755);
  const stop = new AbortController();
  const started = Date.now();
  const reading = readClaudeInit(fake, root, 30000, undefined, false, stop.signal);
  for (let i = 0; i < 400 && !existsSync(join(root, "cwd")); i++) await new Promise((resolve) => setTimeout(resolve, 10));
  stop.abort();
  assert.equal(await reading, null);
  assert.ok(Date.now() - started < 10000, "it did not wait for the timeout");
  assert.equal(existsSync(join(root, "term")), true, "the claude was stopped with SIGTERM");
  const cwd = readFileSync(join(root, "cwd"), "utf8").trim();
  assert.match(cwd, /pazmo-plugin-review-/);
  assert.equal(existsSync(cwd), false, "its folder is removed");
  rmSync(join(root, "cwd"));
  assert.equal(await readClaudeInit(fake, root, 30000, undefined, false, stop.signal), null);
  assert.equal(existsSync(join(root, "cwd")), false, "an aborted signal starts no claude");
});

test("readClaudeInit reads up to the init event and stops the process; a binary with no init gives null", async (t) => {
  const root = scratch(t);
  // A claude that prints its init, then would run forever.
  const fake = join(root, "claude");
  writeFileSync(
    fake,
    `#!/bin/sh\necho 'not json'\necho '{"type":"system","subtype":"init","plugins":[{"name":"a","source":"a@m"}]}'\necho started > "${root}/started"\nexec sleep 60\n`,
  );
  chmodSync(fake, 0o755);
  const started = Date.now();
  const event = await readClaudeInit(fake, root, 10000);
  assert.deepEqual(event.plugins, [{ name: "a", source: "a@m" }]);
  assert.ok(Date.now() - started < 9000, "it did not wait for the process");
  const mute = join(root, "mute");
  writeFileSync(mute, "#!/bin/sh\nexit 0\n");
  chmodSync(mute, 0o755);
  assert.equal(await readClaudeInit(mute, root, 5000), null);
  assert.equal(await readClaudeInit(join(root, "nowhere"), root, 5000), null);
});
