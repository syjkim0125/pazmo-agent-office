import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { HubKit, KIT_DEFAULT_SOURCE, checkKitFiles, kitProblemLine, kitRefusalLine, kitSettings, kitUsingLine } from "../src/hub/kit.ts";
import { KIT_NONE } from "../src/hub/plan-pages.ts";
import { startHub } from "../src/hub/run.ts";
import { gitWorld } from "./git-fixture.mjs";
import { startTestHub } from "./hub-fixture.mjs";

/** The files of a kit the Hub can run, at `version`; `extra` adds, replaces (a string) or removes (null) files. */
const KIT = (version, extra = {}) => ({
  ".claude-plugin/plugin.json": JSON.stringify({ name: "pazmo-story-to-dev", version }),
  "skills/story/SKILL.md": "---\nname: story\ndescription: one command\n---\n\n# Story\n",
  "skills/story/assets/STORY.md": "# Plan\n\n---\nSize: small | medium | large\nStatus: Draft | Approved\n",
  "skills/story/assets/REVIEW.md": "# Final review\n\nStatus: Draft | Accepted\n",
  "skills/story/scripts/check-review.sh": { content: "#!/bin/sh\nexit 0\n", exec: true },
  ...extra,
});
const tmp = (t) => {
  const dir = mkdtempSync(join(tmpdir(), "hub-kit-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};
/** A HubKit over `w`'s origin, on a fresh in-memory database, with a clock the test moves. */
function kitOver(t, w, { pin = null, db = new DatabaseSync(":memory:"), root = join(tmp(t), "kit") } = {}) {
  let at = 1_000;
  const log = [];
  const kit = new HubKit(db, root, { source: w.bare, pin }, { now: () => (at += 1000), log: (line) => log.push(line) });
  t.after(() => kit.stop());
  return { kit, db, root, log };
}
const writeTree = (dir, files) => {
  for (const [path, value] of Object.entries(files)) {
    if (value === null) continue;
    const file = join(dir, path);
    mkdirSync(dirname(file), { recursive: true });
    const spec = typeof value === "string" ? { content: value } : value;
    writeFileSync(file, spec.content);
    if (spec.exec) chmodSync(file, 0o755);
  }
};

test("kit settings: the public kit by default, a local path or file URL for QA, off, and a pin; anything else stops the Hub", () => {
  assert.deepEqual(kitSettings({}), { source: KIT_DEFAULT_SOURCE, pin: null });
  assert.deepEqual(kitSettings({ PAZMO_HUB_KIT_SOURCE: "/srv/kit-copy" }), { source: "/srv/kit-copy", pin: null });
  assert.deepEqual(kitSettings({ PAZMO_HUB_KIT_SOURCE: "file:///srv/kit-copy" }), { source: "file:///srv/kit-copy", pin: null });
  assert.deepEqual(kitSettings({ PAZMO_HUB_KIT_SOURCE: "off" }), { source: null, pin: null });
  assert.deepEqual(kitSettings({ PAZMO_HUB_KIT_PIN: "ABCDEF1" }), { source: KIT_DEFAULT_SOURCE, pin: "abcdef1" });
  for (const env of [
    { PAZMO_HUB_KIT_SOURCE: "ssh://git@github.example.com/kit.git" },
    { PAZMO_HUB_KIT_SOURCE: "https://user:secret@github.example.com/kit.git" },
    { PAZMO_HUB_KIT_SOURCE: "https://github.example.com/kit.git?x=1" },
    { PAZMO_HUB_KIT_SOURCE: "relative/path" },
    { PAZMO_HUB_KIT_SOURCE: "--upload-pack=x" },
    { PAZMO_HUB_KIT_PIN: "main" },
    { PAZMO_HUB_KIT_PIN: "abc" },
  ])
    assert.throws(() => kitSettings(env), (e) => e.code === "ARGUMENT", JSON.stringify(env));
});

test("the kit lines read right in Korean for every last digit", () => {
  assert.equal(kitUsingLine("0.5.1"), "kit 0.5.1로 진행합니다");
  assert.equal(kitUsingLine("0.6.0"), "kit 0.6.0으로 진행합니다");
  assert.equal(kitUsingLine("1.2.3"), "kit 1.2.3으로 진행합니다");
  assert.equal(kitUsingLine("0.5.2"), "kit 0.5.2로 진행합니다");
  assert.equal(kitUsingLine("0.4.6"), "kit 0.4.6으로 진행합니다");
  const sha = "a".repeat(40);
  assert.equal(kitRefusalLine({ version: "0.6.0", commit: sha, reason: "R" }), "kit 0.6.0은 이 허브와 맞지 않습니다: R");
  assert.equal(kitRefusalLine({ version: "0.5.2", commit: sha, reason: "R" }), "kit 0.5.2는 이 허브와 맞지 않습니다: R");
  assert.equal(kitRefusalLine({ version: "0.5.8", commit: sha, reason: "R" }), "kit 0.5.8은 이 허브와 맞지 않습니다: R");
  assert.equal(kitRefusalLine({ version: null, commit: sha, reason: "R" }), "kit 저장소의 새 커밋 aaaaaaa은 이 허브와 맞지 않습니다: R");
});

test("the compatibility check needs the story skill and the Status lines the Hub reads (D5)", (t) => {
  const cases = [
    [{}, null],
    [{ ".claude-plugin/plugin.json": null }, ".claude-plugin/plugin.json이 없습니다."],
    [{ ".claude-plugin/plugin.json": "{" }, ".claude-plugin/plugin.json을 JSON으로 읽을 수 없습니다."],
    [{ ".claude-plugin/plugin.json": JSON.stringify({ name: "other", version: "0.6.0" }) }, ".claude-plugin/plugin.json의 name이 pazmo-story-to-dev이 아닙니다."],
    [{ ".claude-plugin/plugin.json": JSON.stringify({ name: "pazmo-story-to-dev" }) }, ".claude-plugin/plugin.json에 버전(예: 0.6.0)이 없습니다."],
    [{ "skills/story/SKILL.md": null }, "story 스킬(skills/story/SKILL.md)이 없습니다."],
    [{ "skills/story/SKILL.md": "---\nname: stories\n---\n" }, "skills/story/SKILL.md의 머리말에 name: story가 없습니다."],
    [{ "skills/story/assets/STORY.md": null }, "계획 틀(skills/story/assets/STORY.md)이 없습니다."],
    [{ "skills/story/assets/STORY.md": "Status: Draft\n" }, "계획 틀(skills/story/assets/STORY.md)에 Draft와 Approved를 적는 Status: 줄이 없습니다."],
    [{ "skills/story/assets/REVIEW.md": null }, "최종 리뷰 틀(skills/story/assets/REVIEW.md)이 없습니다."],
    [{ "skills/story/assets/REVIEW.md": "State: Accepted\n" }, "최종 리뷰 틀(skills/story/assets/REVIEW.md)에 Accepted를 적는 Status: 줄이 없습니다."],
  ];
  for (const [extra, want] of cases) {
    const dir = tmp(t);
    writeTree(dir, KIT("0.6.0", extra));
    assert.equal(checkKitFiles(dir), want, JSON.stringify(extra));
  }
});

test("E7/E8: the Hub takes the commit that set each version, refuses an incompatible one and keeps the current kit", async (t) => {
  const w = gitWorld(t);
  const v051 = w.push("main", KIT("0.5.1"));
  w.push("main", { "README.md": "# kit\nlater fix, same version\n" });
  const { kit, log } = kitOver(t, w);
  assert.equal(kit.current(), null);
  assert.deepEqual(kit.line(), { current: null, refusal: null, problem: null });
  await kit.refresh();
  // D1: the commit where plugin.json says 0.5.1, not the later commit with the same version.
  assert.equal(kit.current().commit, v051);
  assert.equal(kit.current().version, "0.5.1");
  assert.equal(kit.status().lastError, null);
  assert.deepEqual(log.map((l) => l.event), ["kit_accepted"]);

  // E8: 0.6.0 without the review Status line is refused; the Hub stays on 0.5.1 and says why.
  const v060 = w.push("main", KIT("0.6.0", { "skills/story/assets/REVIEW.md": "# Final review\n" }));
  await kit.refresh();
  assert.equal(kit.current().commit, v051);
  const refusal = kit.latestRefusal();
  assert.equal(refusal.version, "0.6.0");
  assert.equal(refusal.commit, v060);
  assert.equal(kitRefusalLine(refusal), "kit 0.6.0은 이 허브와 맞지 않습니다: 최종 리뷰 틀(skills/story/assets/REVIEW.md)에 Accepted를 적는 Status: 줄이 없습니다.");
  assert.equal(kit.files(v060), null, "a refused kit is never served");
  // A refused commit is checked once.
  await kit.refresh();
  assert.deepEqual(log.map((l) => l.event), ["kit_accepted", "kit_refused"]);

  // E7: 0.6.1 released through a merge on the default branch: the merge commit is the version.
  w.push("rel", KIT("0.6.1"));
  w.push("main", { "NOTES.md": "main moved on\n" });
  w.git(w.repo, "fetch", "-q", "origin");
  w.git(w.repo, "checkout", "-q", "-B", "main", "origin/main");
  w.git(w.repo, "merge", "-q", "--no-ff", "origin/rel", "-m", "Merge 0.6.1");
  w.git(w.repo, "push", "-q", "origin", "main");
  const merge = w.git(w.repo, "rev-parse", "HEAD").trim();
  w.push("main", { "AFTER.md": "after the release\n" });
  await kit.refresh();
  assert.deepEqual({ version: kit.current().version, commit: kit.current().commit }, { version: "0.6.1", commit: merge });
  assert.equal(kit.latestRefusal(), null, "the refusal line goes once a newer version is in");
  assert.deepEqual(kit.line(), { current: { version: "0.6.1" }, refusal: null, problem: null });

  // Both accepted kits stay servable: a session keeps the kit it started on.
  const old = kit.files(v051);
  assert.equal(old.version, "0.5.1");
  assert.deepEqual(old.files.map((f) => f.path), [
    ".claude-plugin/plugin.json", "README.md", "skills/story/SKILL.md", "skills/story/assets/REVIEW.md", "skills/story/assets/STORY.md", "skills/story/scripts/check-review.sh",
  ]);
  const script = old.files.find((f) => f.path === "skills/story/scripts/check-review.sh");
  assert.equal(script.mode, 0o755);
  assert.equal(Buffer.from(script.content, "base64").toString("utf8"), "#!/bin/sh\nexit 0\n");
  assert.equal(old.files.find((f) => f.path === "README.md").mode, 0o644);
  assert.equal(kit.files(merge).version, "0.6.1");
  assert.equal(existsSync(kit.accepted(merge).dir), true);
});

test("a pin holds an earlier accepted kit for a rollback; without it the Hub goes back to the newest", async (t) => {
  const w = gitWorld(t);
  const v051 = w.push("main", KIT("0.5.1"));
  const v060 = w.push("main", KIT("0.6.0"));
  const db = new DatabaseSync(":memory:");
  const root = join(tmp(t), "kit");
  const first = kitOver(t, w, { db, root });
  await first.kit.refresh();
  assert.equal(first.kit.current().commit, v060);
  const pinned = kitOver(t, w, { db, root, pin: v051.slice(0, 10) });
  await pinned.kit.refresh();
  assert.equal(pinned.kit.current().commit, v051);
  assert.equal(pinned.kit.current().version, "0.5.1");
  assert.equal(pinned.kit.latestRefusal(), null);
  const unpinned = kitOver(t, w, { db, root });
  await unpinned.kit.refresh();
  assert.equal(unpinned.kit.current().commit, v060);
  // A pin that is not in the default branch's history is a check error; the current kit stays.
  const wrong = kitOver(t, w, { db, root, pin: "0123456789" });
  await wrong.kit.refresh();
  assert.equal(wrong.kit.current().commit, v060);
  assert.match(wrong.kit.status().lastError, /고정한 커밋 0123456789/);
});

test("an accepted kit whose files are gone is copied and checked again before it is current (R9)", async (t) => {
  const w = gitWorld(t);
  const v051 = w.push("main", KIT("0.5.1"));
  const db = new DatabaseSync(":memory:");
  const first = kitOver(t, w, { db });
  await first.kit.refresh();
  assert.equal(first.kit.current().commit, v051);
  // A Hub data restore without the kit folder: the record says accepted, the files are not there.
  const restored = kitOver(t, w, { db });
  assert.equal(restored.kit.files(v051), null);
  await restored.kit.refresh();
  assert.equal(restored.kit.current().commit, v051);
  assert.ok(existsSync(join(restored.root, v051, "skills", "story", "SKILL.md")));
  assert.ok(restored.kit.files(v051).files.some((f) => f.path === ".claude-plugin/plugin.json"));
  assert.ok(restored.log.some((l) => l.event === "kit_files_restored" && l.commit === v051));
  // A stop between the record and the rename: the same root, the commit's folder missing.
  rmSync(join(restored.root, v051), { recursive: true, force: true });
  await restored.kit.refresh();
  assert.ok(restored.kit.files(v051), "served again");
  assert.equal(restored.kit.status().lastError, null);
});

test("a source the Hub cannot read keeps the last kit and records the error", async (t) => {
  const w = gitWorld(t);
  const v051 = w.push("main", KIT("0.5.1"));
  const db = new DatabaseSync(":memory:");
  const root = join(tmp(t), "kit");
  await kitOver(t, w, { db, root }).kit.refresh();
  const log = [];
  const gone = new HubKit(db, root, { source: join(w.root, "missing.git"), pin: null }, { log: (l) => log.push(l) });
  await gone.refresh();
  assert.equal(gone.current().commit, v051);
  assert.match(gone.status().lastError, /^git fetch:/);
  assert.equal(log[0].event, "kit_check_failed");
});

test("a shallow copy as the source: the Hub takes its kit, follows it and deepens once the source has the history", async (t) => {
  const w = gitWorld(t);
  const v051 = w.push("main", KIT("0.5.1"));
  const later = w.push("main", { "README.md": "# kit\nlater fix, same version\n" });
  // A `git clone --depth 1` copy: fetching from it used to exit 0 with the ref refused ("shallow roots are not allowed to be updated").
  const copy = join(w.root, "shallow");
  w.git(w.root, "clone", "-q", "--depth", "1", `file://${w.bare}`, copy);
  assert.equal(w.git(copy, "rev-parse", "--is-shallow-repository").trim(), "true");
  const db = new DatabaseSync(":memory:");
  const root = join(tmp(t), "kit");
  let at = 1_000;
  const log = [];
  const kit = new HubKit(db, root, { source: copy, pin: null }, { now: () => (at += 1000), log: (line) => log.push(line) });
  t.after(() => kit.stop());
  await kit.refresh();
  assert.equal(kit.status().lastError, null);
  // D1 looks back only as far as the copy has history: its one commit says 0.5.1.
  assert.deepEqual({ version: kit.current()?.version, commit: kit.current()?.commit }, { version: "0.5.1", commit: later });

  // The copy moves to 0.6.0, still one commit deep: the Hub follows it.
  const v060 = w.push("main", KIT("0.6.0"));
  w.git(copy, "fetch", "-q", "--depth", "1", "origin", "main");
  w.git(copy, "reset", "-q", "--hard", "FETCH_HEAD");
  await kit.refresh();
  assert.equal(kit.status().lastError, null);
  assert.deepEqual({ version: kit.current().version, commit: kit.current().commit }, { version: "0.6.0", commit: v060 });
  assert.equal(kit.files(later).version, "0.5.1", "the kit taken from the shallow copy stays servable");

  // The full repository as the source again: the cache gets the history, and an older pin there is found.
  const full = new HubKit(db, root, { source: w.bare, pin: v051 }, { now: () => (at += 1000), log: () => {} });
  t.after(() => full.stop());
  await full.refresh();
  assert.equal(full.status().lastError, null);
  assert.equal(existsSync(join(root, "cache.git", "shallow")), false);
  assert.equal(full.current().commit, v051);
  assert.deepEqual(log.map((l) => l.event), ["kit_accepted", "kit_accepted"]);
});

test("a check that fails before any kit was accepted says why on the new Story page, for the Hub's admin", async (t) => {
  const w = gitWorld(t);
  const missing = join(w.root, "missing.git");
  let hubKit;
  const h = await startTestHub(t, {
    kit: (db) => (hubKit = new HubKit(db, join(tmp(t), "kit"), { source: missing, pin: null }, { log: () => {} })),
  });
  t.after(() => hubKit.stop());
  const admin = await h.enter(h.store.bootstrapAdmin());
  const adminMember = h.store.session(admin.cookie.split("=")[1]).member;
  const be = h.store.addRepo(adminMember, "app-be", "git@github.example.com:team/app-be.git");
  h.store.addOwner(adminMember, be, adminMember.id);
  const link = h.store.link(h.store.pair(h.store.createLinkCode(adminMember, be), "https://github.example.com/team/app-be").token);
  const { projectId } = h.board.createProject(link, "쿠폰 개편", [{ repoId: be, baseBranch: "main" }]);
  const page = async () => (await h.call("GET", `/projects/${projectId}/new-story`, { cookie: admin.cookie })).text;

  assert.ok(!(await page()).includes("확인하지 못했습니다"), "nothing to say before the first check");
  await hubKit.refresh();
  const line = hubKit.line();
  assert.equal(line.current, null);
  assert.match(line.problem, /^git fetch: .*missing\.git/);
  const text = await page();
  assert.ok(text.includes(`<p class="kitline wrap">${KIT_NONE}</p><p class="kitline muted wrap">허브가 kit 저장소를 확인하지 못했습니다: git fetch: `));
  assert.ok(text.includes("허브 관리자는 kit 출처(PAZMO_HUB_KIT_SOURCE)와 고정(PAZMO_HUB_KIT_PIN)이 맞는지, 허브에서 그 저장소에 닿는지 확인하세요. 설정을 고쳤으면 허브를 다시 띄우세요. 그 밖에는 허브가 10분마다 다시 확인합니다.</p>"));
  assert.equal(kitProblemLine("x".repeat(600)).includes(`${"x".repeat(500)}…. `), true, "a long reason is cut");
  assert.equal(kitProblemLine("이유입니다.").startsWith("허브가 kit 저장소를 확인하지 못했습니다: 이유입니다. 허브 관리자는"), true);

  // A kit in the source: the version line, and the reason is gone.
  w.push("main", KIT("0.5.1"));
  const { renameSync } = await import("node:fs");
  renameSync(w.bare, missing);
  await hubKit.refresh();
  const after = await page();
  assert.ok(after.includes('<p class="kitline wrap"><b>kit 0.5.1로 진행합니다</b></p>'));
  assert.ok(!after.includes("확인하지 못했습니다"));
});

test("a kit with a symbolic link is refused rather than served without it", async (t) => {
  const w = gitWorld(t);
  w.push("main", KIT("0.5.1"));
  w.git(w.repo, "pull", "-q", "origin", "main");
  // The link comes with the version change: D1 takes the commit that set the version.
  writeFileSync(join(w.repo, ".claude-plugin/plugin.json"), JSON.stringify({ name: "pazmo-story-to-dev", version: "0.6.0" }));
  symlinkSync("SKILL.md", join(w.repo, "skills/story/LINK.md"));
  w.git(w.repo, "add", "-A");
  w.git(w.repo, "commit", "-q", "-m", "link");
  w.git(w.repo, "push", "-q", "origin", "main");
  const { kit } = kitOver(t, w);
  await kit.refresh();
  assert.equal(kit.current(), null);
  assert.equal(kit.latestRefusal().reason, "kit에 링크 파일이나 하위 모듈이 있습니다(skills/story/LINK.md).");
});

test("E1/E8: the new Story page says the kit version and the latest refusal; the link API serves the accepted kit", async (t) => {
  const w = gitWorld(t);
  const v051 = w.push("main", KIT("0.5.1"));
  let hubKit;
  const h = await startTestHub(t, {
    kit: (db) => (hubKit = new HubKit(db, join(tmp(t), "kit"), { source: w.bare, pin: null }, { log: () => {} })),
  });
  t.after(() => hubKit.stop());
  const admin = await h.enter(h.store.bootstrapAdmin());
  const adminMember = h.store.session(admin.cookie.split("=")[1]).member;
  const pl = await h.enter(h.store.createInvite(adminMember, "PL"));
  const plMember = h.store.session(pl.cookie.split("=")[1]).member;
  const be = h.store.addRepo(adminMember, "app-be", "git@github.example.com:team/app-be.git");
  h.store.addOwner(adminMember, be, plMember.id);
  const token = h.store.pair(h.store.createLinkCode(plMember, be), "https://github.example.com/team/app-be").token;
  const link = h.store.link(token);
  const { projectId } = h.board.createProject(link, "쿠폰 개편", [{ repoId: be, baseBranch: "main" }]);
  const page = async () => (await h.call("GET", `/projects/${projectId}/new-story`, { cookie: pl.cookie })).text;
  const api = (path) => h.api("GET", path, { token, protocol: "3" });

  // Before the first look: no version yet, said plainly.
  assert.ok((await page()).includes(`<p class="kitline wrap">${KIT_NONE}</p>`));
  assert.deepEqual((await api("/api/link/story/kit")).json, { current: null, refusal: null });

  await hubKit.refresh();
  assert.ok((await page()).includes('<p class="kitline wrap"><b>kit 0.5.1로 진행합니다</b></p>'));
  assert.deepEqual((await api("/api/link/story/kit")).json, { current: { version: "0.5.1", commit: v051 }, refusal: null });

  const v060 = w.push("main", KIT("0.6.0", { "skills/story/SKILL.md": "# no front matter <b>\n" }));
  await hubKit.refresh();
  const text = await page();
  assert.ok(text.includes('<p class="kitline wrap"><b>kit 0.5.1로 진행합니다</b></p>'));
  assert.ok(text.includes('<p class="kitline muted wrap">kit 0.6.0은 이 허브와 맞지 않습니다: skills/story/SKILL.md의 머리말에 name: story가 없습니다.</p>'));
  assert.deepEqual((await api("/api/link/story/kit")).json.refusal, {
    version: "0.6.0", commit: v060, reason: "skills/story/SKILL.md의 머리말에 name: story가 없습니다.",
  });

  const files = await api(`/api/link/story/kit-files?commit=${v051}`);
  assert.equal(files.status, 200);
  assert.equal(files.json.commit, v051);
  assert.equal(files.json.version, "0.5.1");
  assert.ok(files.json.files.some((f) => f.path === "skills/story/SKILL.md"));
  assert.equal((await api(`/api/link/story/kit-files?commit=${v060}`)).status, 404);
  assert.equal((await api("/api/link/story/kit-files?commit=main")).status, 400);
  assert.equal((await h.api("GET", "/api/link/story/kit", { token, protocol: "2" })).status, 426);
  assert.equal((await h.api("GET", "/api/link/story/kit", { protocol: "3" })).status, 401);
});

test("a Hub without a kit has no kit routes and no kit line", async (t) => {
  const h = await startTestHub(t);
  const admin = h.store.acceptInvite(h.store.bootstrapAdmin(), "mac").member;
  const be = h.store.addRepo(admin, "app-be", "git@github.example.com:team/app-be.git");
  const token = h.store.pair(h.store.createLinkCode(admin, be), "https://github.example.com/team/app-be").token;
  assert.equal((await h.api("GET", "/api/link/story/kit", { token, protocol: "3" })).status, 404);
  assert.equal((await h.api("GET", `/api/link/story/kit-files?commit=${"a".repeat(40)}`, { token, protocol: "3" })).status, 404);
});

test("startHub looks for the kit at start from PAZMO_HUB_KIT_SOURCE and refuses a malformed setting", async (t) => {
  const w = gitWorld(t);
  const v051 = w.push("main", KIT("0.5.1"));
  const data = tmp(t);
  const input = { mode: "proxy", publicUrl: "https://h.example", listenHost: "127.0.0.1", listenPort: 0, dataDir: data };
  await assert.rejects(startHub(input, { PAZMO_HUB_KIT_SOURCE: "ssh://x/y" }), (e) => e.code === "ARGUMENT");
  assert.equal(existsSync(join(data, "team-hub")), false, "refused before anything is created");
  const hub = await startHub(input, { PAZMO_HUB_KIT_SOURCE: w.bare });
  t.after(() => hub.stop());
  const dir = join(data, "team-hub", "kit", v051);
  for (let i = 0; i < 200 && !existsSync(dir); i += 1) await new Promise((r) => setTimeout(r, 50));
  assert.equal(existsSync(join(dir, "skills/story/SKILL.md")), true);
  await hub.stop();
});
