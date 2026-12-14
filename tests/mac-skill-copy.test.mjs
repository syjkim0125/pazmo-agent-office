import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { installUploadGuide } from "../src/cli/mac.ts";
import { packageRoot } from "../src/cli/project.ts";

// The guide is written byte-for-byte as the repo's skill file, so claude reads its front matter at byte 0; whether a
// copy is ours lives in a sidecar `.pazmo-managed` holding the sha256 of the SKILL.md we wrote.
const source = readFileSync(join(packageRoot, "skills", "pazmo-hub-upload", "SKILL.md"), "utf8");
const sha = (text) => createHash("sha256").update(text).digest("hex");

function home(t) {
  const dir = mkdtempSync(join(tmpdir(), "pazmo-guide-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const dir = (h) => join(h, ".claude", "skills", "pazmo-hub-upload");
const target = (h) => join(dir(h), "SKILL.md");
const mark = (h) => join(dir(h), ".pazmo-managed");
const put = (path, text) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};
const noTemp = (h) => assert.deepEqual(readdirSync(dir(h)).filter((f) => f.endsWith(".tmp")), [], "no temp file left");

test("writes the guide when missing", (t) => {
  const h = home(t);
  assert.equal(installUploadGuide(h), "written");
  const written = readFileSync(target(h), "utf8");
  assert.equal(written, source, "byte-for-byte the repo's skill file");
  assert.ok(written.startsWith("---\nname: pazmo-hub-upload\n"), "front matter at byte 0");
  assert.equal(readFileSync(mark(h), "utf8").trim(), sha(source));
  noTemp(h);
  assert.equal(installUploadGuide(h), "same");
  assert.equal(readFileSync(target(h), "utf8"), source);
});

test("replaces our own older copy", (t) => {
  const h = home(t);
  const old = "---\nname: pazmo-hub-upload\ndescription: older\n---\n# older guide\n";
  put(target(h), old);
  put(mark(h), `${sha(old)}\n`);
  assert.equal(installUploadGuide(h), "written");
  assert.equal(readFileSync(target(h), "utf8"), source);
  assert.equal(readFileSync(mark(h), "utf8").trim(), sha(source));
  noTemp(h);
  // A SKILL.md the PL removed is written again, whatever the sidecar says.
  rmSync(target(h));
  assert.equal(installUploadGuide(h), "written");
  assert.equal(readFileSync(target(h), "utf8"), source);
});

test("keeps a user-edited guide", (t) => {
  const h = home(t);
  const old = "# older guide\n";
  // Ours once, edited since: the sidecar hash no longer matches.
  const edited = "# older guide, edited by the PL\n";
  put(target(h), edited);
  put(mark(h), `${sha(old)}\n`);
  assert.equal(installUploadGuide(h), "kept-user-edit");
  assert.equal(readFileSync(target(h), "utf8"), edited);
  assert.equal(readFileSync(mark(h), "utf8").trim(), sha(old), "the sidecar is left alone too");
  // No sidecar at all: the PL's own file, even when it reads like ours.
  rmSync(mark(h));
  for (const text of ["# my own guide\n", source]) {
    put(target(h), text);
    assert.equal(installUploadGuide(h), "kept-user-edit");
    assert.equal(readFileSync(target(h), "utf8"), text);
    assert.equal(existsSync(mark(h)), false);
  }
});

test("keeps a symlinked guide or folder", (t) => {
  const h = home(t);
  const elsewhere = home(t);
  // A linked SKILL.md whose target reads like our current copy, with a matching sidecar: never written through.
  const linked = join(elsewhere, "SKILL.md");
  writeFileSync(linked, "# dotfiles guide\n");
  mkdirSync(dir(h), { recursive: true });
  symlinkSync(linked, target(h));
  put(mark(h), `${sha("# dotfiles guide\n")}\n`);
  assert.equal(installUploadGuide(h), "kept-user-edit");
  assert.ok(lstatSync(target(h)).isSymbolicLink(), "still the PL's link");
  assert.equal(readFileSync(linked, "utf8"), "# dotfiles guide\n");
  // A linked guide folder, or a linked skills folder: nothing is written into the folder it points at.
  for (const level of [dir(h), dirname(dir(h))]) {
    const h2 = home(t);
    const real = home(t);
    const at = level === dir(h) ? dir(h2) : dirname(dir(h2));
    mkdirSync(dirname(at), { recursive: true });
    symlinkSync(real, at);
    assert.equal(installUploadGuide(h2), "kept-user-edit", at);
    assert.deepEqual(readdirSync(real), [], "the linked folder stays empty");
  }
});

test("a failed write leaves no temp file", (t) => {
  const h = home(t);
  // The sidecar's place is taken by a folder, so its rename fails after the temp files were written.
  mkdirSync(join(mark(h), "x"), { recursive: true });
  assert.throws(() => installUploadGuide(h));
  noTemp(h);
  assert.equal(existsSync(target(h)), false, "no guide without its sidecar");
});

// ---- claude-plugin-installs-office T6 (E8, E6): where Claude Code's pazmo-office plugin carries the guides ----

import { claudePluginGuide, installFinishGuide } from "../src/cli/mac.ts";
import { claudePlugin, GUIDES, PLUGIN_CASES } from "./claude-plugin-fixture.mjs";

/** An organization settings file of the test's own, in place of /Library/Application Support/ClaudeCode's. */
const managed = (h) => join(h, "managed-settings.json");

test("claude-plugin-installs-office T6, D12: the plugin's guide counts only where Claude Code keeps the plugin turned on in every folder, for this user or by the organization, with the guide in its installed copy", (t) => {
  for (const { what, setup, counts } of PLUGIN_CASES) {
    const h = home(t);
    setup(h);
    for (const guide of GUIDES) assert.equal(claudePluginGuide(h, guide, managed(h)), counts.includes(guide), `${what}: ${guide}`);
  }
  // The organization's settings file turns it off as the server's does.
  const h = home(t);
  claudePlugin(h);
  put(managed(h), JSON.stringify({ enabledPlugins: { "pazmo-office@pazmo-agent-office": false } }));
  assert.equal(claudePluginGuide(h, "pazmo-hub-upload", managed(h)), false);
  put(managed(h), JSON.stringify({ enabledPlugins: { "pazmo-office@pazmo-agent-office": true } }));
  assert.equal(claudePluginGuide(h, "pazmo-hub-upload", managed(h)), true);
  // A copy this user cannot search (EACCES), or a record whose path runs through a file (ENOTDIR): what it cannot read
  // counts as no plugin, never as an error that stops mac connect.
  const shut = home(t);
  claudePlugin(shut);
  const copy = join(shut, ".claude", "plugins", "cache", "pazmo-agent-office");
  chmodSync(copy, 0o000);
  try {
    for (const guide of GUIDES) assert.equal(claudePluginGuide(shut, guide, managed(shut)), false, `unsearchable copy: ${guide}`);
  } finally {
    chmodSync(copy, 0o755);
  }
  const through = home(t);
  put(join(through, "a-file"), "not a folder\n");
  claudePlugin(through, { installPath: join(through, "a-file") });
  for (const guide of GUIDES) assert.equal(claudePluginGuide(through, guide, managed(through)), false, `a path through a file: ${guide}`);
});

test("claude-plugin-installs-office T6, E8: where the plugin carries the guide, mac connect writes none, removes the one it wrote and keeps the PL's; without the plugin it is written again", (t) => {
  // None there: none is written, and nothing is made.
  const fresh = home(t);
  claudePlugin(fresh);
  assert.equal(installUploadGuide(fresh, managed(fresh)), "plugin");
  assert.equal(installFinishGuide(fresh, managed(fresh)), "plugin");
  assert.equal(existsSync(join(fresh, ".claude", "skills")), false);

  // Ours, written before the plugin: removed with its sidecar and its folder.
  const h = home(t);
  assert.equal(installUploadGuide(h, managed(h)), "written");
  claudePlugin(h);
  assert.equal(installUploadGuide(h, managed(h)), "plugin-removed");
  assert.equal(existsSync(dir(h)), false);
  assert.equal(installUploadGuide(h, managed(h)), "plugin");
  // The plugin turned off: the guide goes back to ~/.claude/skills, as it did before.
  claudePlugin(h, { enabled: false });
  assert.equal(installUploadGuide(h, managed(h)), "written");
  assert.equal(readFileSync(target(h), "utf8"), source);

  // Ours beside a file of the PL's: the guide and its sidecar go, the folder and the PL's file stay.
  const other = home(t);
  installUploadGuide(other, managed(other));
  put(join(dir(other), "notes.md"), "# mine\n");
  claudePlugin(other);
  assert.equal(installUploadGuide(other, managed(other)), "plugin-removed");
  assert.deepEqual(readdirSync(dir(other)), ["notes.md"]);

  // A sidecar left without its guide goes too.
  const left = home(t);
  put(mark(left), `${sha(source)}\n`);
  claudePlugin(left);
  assert.equal(installUploadGuide(left, managed(left)), "plugin");
  assert.equal(existsSync(dir(left)), false);

  // The PL's: changed, without the sidecar, or reached through a link. Each stays as it is.
  const edited = home(t);
  installUploadGuide(edited, managed(edited));
  put(target(edited), "# 내가 고친 안내\n");
  claudePlugin(edited);
  assert.equal(installUploadGuide(edited, managed(edited)), "plugin-kept-user-edit");
  assert.equal(readFileSync(target(edited), "utf8"), "# 내가 고친 안내\n");
  assert.ok(existsSync(mark(edited)));
  const own = home(t);
  put(target(own), source);
  claudePlugin(own);
  assert.equal(installUploadGuide(own, managed(own)), "plugin-kept-user-edit");
  assert.equal(readFileSync(target(own), "utf8"), source);
  for (const withGuide of [true, false]) {
    const linked = home(t);
    const real = home(t);
    if (withGuide) {
      put(join(real, "pazmo-hub-upload", "SKILL.md"), source);
      put(join(real, "pazmo-hub-upload", ".pazmo-managed"), `${sha(source)}\n`);
    }
    mkdirSync(join(linked, ".claude"), { recursive: true });
    symlinkSync(real, join(linked, ".claude", "skills"));
    claudePlugin(linked);
    assert.equal(installUploadGuide(linked, managed(linked)), withGuide ? "plugin-kept-user-edit" : "plugin");
    assert.deepEqual(readdirSync(real), withGuide ? ["pazmo-hub-upload"] : [], "nothing removed through the link");
  }
});
