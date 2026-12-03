// docs/stories/office-in-container.md (H5, T9): the PL's hub upload and result approval from a Mac whose Office runs
// in its container. The Mac's ~/.pazmo/bin/pazmo-office (tests/hub-installer.test.mjs) hands what is on the Mac to
// `container upload` and `container finish` in the Office container; these run `team upload` and `team finish` there.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { containerTeamCommand, finishFromMac, readFinishInput, recordFromInput, splitUploadInput, uploadFromMac } from "../src/cli/container-team.ts";
import { finishRecordPath, runFinish } from "../src/team/finish.ts";
import { macLinkOf } from "../src/team/upload.ts";
import { CONTAINER_MARKER } from "../src/runtime/container.ts";

const cli = new URL("../bin/pazmo-office.mjs", import.meta.url).pathname;
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
function scratch(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "pazmo-container-team-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const framed = (story, tasks) => Buffer.concat([Buffer.from(`${Buffer.byteLength(story)}\n`), Buffer.from(story), Buffer.from(tasks)]);

test("the Mac's Story and Task files are split again byte for byte; anything else is refused", () => {
  const story = "# Story: 쿠폰\r\n\n## QA\n- Q1 [M1] (script). 된다\n";
  const { story: s, tasks } = splitUploadInput(framed(story, '{"tasks":[]}\n'));
  assert.equal(s.toString("utf8"), story, "CRLF and Korean kept: the Hub keys a Story by its text");
  assert.equal(tasks.toString("utf8"), '{"tasks":[]}\n');
  assert.deepEqual(splitUploadInput(Buffer.from("0\n{}")), { story: Buffer.alloc(0), tasks: Buffer.from("{}") });
  for (const bad of ["", "x\nabc", "5\nabc", "\nabc", " 3\nabc", "1234567890\nabc", "3"])
    assert.throws(() => splitUploadInput(Buffer.from(bad)), { code: "ARGUMENT" }, JSON.stringify(bad));
});

test("container upload runs team upload on the files in a folder of its own, which is gone when it ends", async (t) => {
  const tmp = scratch(t);
  const story = "# Story: x\n";
  const seen = [];
  const out = await uploadFromMac(framed(story, "{}\n"), {
    project: "팀 프로젝트",
    root: "/data",
    tmp,
    upload: async (o) => {
      seen.push({ ...o, storyText: readFileSync(o.story, "utf8"), tasksText: readFileSync(o.tasks, "utf8"), mode: statSync(join(o.story, "..")).mode & 0o777 });
      return { storyId: "s-1", number: 8, opened: true, already: false };
    },
  });
  assert.deepEqual(out, { storyId: "s-1", number: 8, opened: true, already: false });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].root, "/data");
  assert.equal(seen[0].project, "팀 프로젝트");
  assert.equal(seen[0].storyText, story);
  assert.equal(seen[0].tasksText, "{}\n");
  assert.equal(seen[0].mode, 0o700);
  assert.deepEqual(readdirSync(tmp), []);

  // No project given: none is passed. A refusal leaves nothing behind either.
  await assert.rejects(
    uploadFromMac(framed(story, "{}"), {
      tmp,
      root: "/data",
      upload: async (o) => {
        assert.equal("project" in o, false);
        throw Object.assign(new Error("Story가 아직 승인되지 않았습니다"), { code: "UPLOAD_G1" });
      },
    }),
    { code: "UPLOAD_G1" },
  );
  assert.deepEqual(readdirSync(tmp), []);
});

test("the Mac says whether it has the PL's record", () => {
  assert.equal(recordFromInput(Buffer.from("none\n")), null);
  assert.deepEqual(recordFromInput(Buffer.from('record\n{"gate":"G4"}\n')), Buffer.from('{"gate":"G4"}\n'));
  assert.deepEqual(recordFromInput(Buffer.from("record\n")), Buffer.alloc(0));
  for (const bad of ["", "none", "{}", "records\n{}"]) assert.throws(() => recordFromInput(Buffer.from(bad)), { code: "ARGUMENT" }, bad);
});

const SHA40 = (c) => c.repeat(40);
const viewOf = (over = {}) => ({
  storyId: "story-1", number: 7, title: "쿠폰", state: "awaiting_g4", fingerprint: "f".repeat(64), summary: "Story 검사 통과.",
  branches: [{ repoId: "repo-be", repoName: "app-be", baseBranch: "main", storyBase: "feature/story-7/base" }],
  checks: {}, verified: { "repo-be": SHA40("a") }, approval: null, repos: {},
  ...over,
});
function fakeLink(view = viewOf()) {
  const l = {
    view,
    approved: [],
    async finishView() {
      return structuredClone(l.view);
    },
    async approve(storyId, a) {
      l.approved.push(a);
      const already = l.view.approval?.recordHash === a.recordHash;
      l.view.approval = { macName: "PL의 MacBook", at: 1, recordHash: a.recordHash };
      return { already };
    },
    async recheck() {},
  };
  return l;
}
const MAC_RECORD = "/Users/pl/.pazmo/approvals/story-7-g4.json";

test("the record the Mac sends is read up to its real limit, and one past it is refused naming that limit", async () => {
  const record = Buffer.concat([Buffer.from("record\n"), Buffer.alloc(1024 * 1024, 0x61)]);
  assert.deepEqual(await readFinishInput(Readable.from([record])), record);
  await assert.rejects(readFinishInput(Readable.from([record, Buffer.alloc(16, 0x61)])), (error) => {
    assert.equal(error.code, "FINISH_RECORD");
    assert.match(error.message, /1MB를 넘습니다/);
    assert.doesNotMatch(error.message, /64KB/);
    return true;
  });
});

test("container finish: the record the PL's claude writes is the Mac's; it is here for one run only, and once the hub took it the Mac is told its new name", async (t) => {
  const root = scratch(t);
  const link = fakeLink();
  const finish = (r, story) => runFinish({ root: r, story, link, today: "2026-12-01" });
  const path = finishRecordPath(root, 7);

  const first = await finishFromMac({ story: 7, record: MAC_RECORD, given: null, root, finish });
  assert.equal(first.status, "needs-approval");
  assert.equal(first.record.path, MAC_RECORD, "claude writes it on the Mac");
  assert.equal(first.record.template.storyFingerprint, "f".repeat(64));
  assert.equal("recordSetAside" in first, false);
  assert.equal(statSync(join(path, "..")).mode & 0o777, 0o700);

  // A record that does not bind to what was checked: refused, and nothing of it stays here.
  const stale = Buffer.from(JSON.stringify({ ...first.record.template, storyFingerprint: "0".repeat(64), responseRef: "PL: 승인" }));
  await assert.rejects(finishFromMac({ story: 7, record: MAC_RECORD, given: stale, root, finish }), { code: "FINISH_STALE" });
  assert.equal(existsSync(path), false);
  // The PL's claude deleted it on the Mac: none is here either, so the next run asks again.
  assert.equal((await finishFromMac({ story: 7, record: MAC_RECORD, given: null, root, finish })).status, "needs-approval");

  const record = Buffer.from(JSON.stringify({ ...first.record.template, responseRef: '보여 준 것: 검사 통과. 질문: 승인할까요? PL: "승인"' }, null, 2));
  const out = await finishFromMac({ story: 7, record: MAC_RECORD, given: record, root, finish });
  assert.equal(out.status, "approved");
  assert.equal(link.approved[0].recordHash, sha(record), "the hub binds the approval to the Mac's bytes");
  const name = `story-7-g4.${sha(record).slice(0, 12)}.approved.json`;
  assert.equal(out.recordSetAside, name);
  assert.deepEqual(readdirSync(join(path, "..")), [name], "the Office keeps the approval's record as on a Mac");
  assert.deepEqual(readFileSync(join(path, "..", name)), record);

  // Run again with the same record (the Mac could not move it): the hub has this approval; the same name.
  const again = await finishFromMac({ story: 7, record: MAC_RECORD, given: record, root, finish });
  assert.equal(again.status, "approved");
  assert.equal(again.recordSetAside, name);
  // A record that lost to the PL's web approval is set aside as superseded.
  const other = Buffer.from(`${record.toString("utf8")}\n`);
  const lost = await finishFromMac({ story: 7, record: MAC_RECORD, given: other, root, finish });
  assert.equal(lost.recordSetAside, `story-7-g4.${sha(other).slice(0, 12)}.superseded.json`);
  const big = Buffer.alloc(70 * 1024, 0x20);
  const bigOut = await finishFromMac({ story: 7, record: MAC_RECORD, given: big, root, finish, now: () => 42 });
  assert.equal(bigOut.recordSetAside, "story-7-g4.big-42.superseded.json");
  assert.equal(existsSync(path), false);
});

test("container finish takes only the Mac's own record file name, as an absolute path", async (t) => {
  const root = scratch(t);
  const finish = async () => assert.fail("not run");
  for (const record of ["story-7-g4.json", "/Users/pl/.pazmo/approvals/story-8-g4.json", "/x/story-7-g4.json\n", `/${"a".repeat(1100)}/story-7-g4.json`])
    await assert.rejects(finishFromMac({ story: 7, record, given: null, root, finish }), { code: "ARGUMENT" }, record);
  assert.equal(existsSync(join(root, "team")), false);
});

test("container upload and finish run only in the Office image, and take only their own options", async () => {
  await assert.rejects(containerTeamCommand("upload", { input: Readable.from([]) }), { code: "PLATFORM" });
  await assert.rejects(containerTeamCommand("finish", { story: "7", record: MAC_RECORD, input: Readable.from([]) }), { code: "PLATFORM" });
  for (const [args, code] of [
    [["container", "upload", "--story", "x"], "ARGUMENT"],
    [["container", "upload", "--tasks", "x"], "ARGUMENT"],
    [["container", "finish", "--story", "7", "--project", "p"], "ARGUMENT"],
    [["container", "finish", "--story", "7", "--record", MAC_RECORD], "PLATFORM"],
    [["container", "upload", "--project", "p"], "PLATFORM"],
    [["team", "list", "--record", MAC_RECORD], "ARGUMENT"],
  ]) {
    const r = spawnSync(process.execPath, [cli, ...args], { encoding: "utf8", input: "" });
    assert.equal(r.status, 1, args.join(" "));
    assert.equal(JSON.parse(r.stderr).code, code, `${args.join(" ")}: ${r.stderr}`);
  }
});

test("in the Office image, team upload sends the PL to the hub's install line, not to mac connect, to connect the Mac or get a repo", (t) => {
  const root = scratch(t);
  mkdirSync(join(root, "team"), { recursive: true });
  const before = process.env[CONTAINER_MARKER];
  t.after(() => (before === undefined ? delete process.env[CONTAINER_MARKER] : (process.env[CONTAINER_MARKER] = before)));
  assert.throws(() => macLinkOf(root), (e) => e.code === "UPLOAD_LINK" && /pazmo-office mac connect/.test(e.message));
  process.env[CONTAINER_MARKER] = "1";
  assert.throws(() => macLinkOf(root), (e) => e.code === "UPLOAD_LINK" && /Mac 터미널에서 허브 \/mac의 설치 명령을 다시 실행해 먼저 연결하세요/.test(e.message));
});
