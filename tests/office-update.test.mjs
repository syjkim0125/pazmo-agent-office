// The team Office follows the Hub's version in its image (docs/stories/office-in-container.md E3, E7, T6): it gets the
// Hub's image while it works, holds new work until nothing runs, then a replacer beside it changes the Office container
// to that image and keeps it only once it runs that commit.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CONTAINER_MARKER } from "../src/runtime/container.ts";
import { OFFICE_IMAGE_REPOSITORY, officeImage, officeRunArgs } from "../src/team/office-image.ts";
import {
  PULL_RETRY_MS,
  REPLACE_RETRY_MS,
  UPDATE_HOLD_MS,
  createOfficeUpdater,
  officeLogFromPath,
  officeLogPath,
  prepareOfficeImage,
  readRetiredImage,
  readUpdateRecord,
  removeRetiredImage,
  replaceOfficeContainer,
  retiredImagePath,
  startOfficeReplacer,
  writeRetiredImage,
  writeUpdateRecord,
} from "../src/team/office-update.ts";
import { officeVersion, versionFileCommit, withOfficeLine } from "../src/team/office-version.ts";
import { teamDir } from "../src/team/registry.ts";

const OWN = "a".repeat(40);
const HUB = "b".repeat(40);
const SELF = "c".repeat(64);
const IMAGE_ID = `sha256:${"d".repeat(64)}`;
const ok = (stdout = "") => ({ exitCode: 0, signal: null, stdout, stderr: "", timedOut: false, error: null });
const no = (stderr = "boom") => ({ exitCode: 1, signal: null, stdout: "", stderr, timedOut: false, error: null });
const flush = async () => {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve));
};

function scratch(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "office-update-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(teamDir(root), { recursive: true });
  return root;
}

/** A docker that records each command and answers from `answer(args)` (default: success with no output). */
function fakeDocker(answer = () => ok()) {
  const calls = [];
  const run = async (args) => {
    calls.push(args.join(" "));
    return answer(args);
  };
  return { run, calls };
}

test("D3: the Office's version is the commit its image's version.json names; only in the image does it follow the Hub", (t) => {
  const root = scratch(t);
  const file = join(root, "version.json");
  assert.equal(versionFileCommit(file), null, "no file: none");
  writeFileSync(file, '{"commit":null}\n');
  assert.equal(versionFileCommit(file), null, "a local build names none");
  writeFileSync(file, `{"commit":"${OWN}"}\n`);
  assert.equal(versionFileCommit(file), OWN);
  assert.deepEqual(officeVersion({ file, env: { [CONTAINER_MARKER]: "1" } }), { commit: OWN, auto: true });
  assert.deepEqual(officeVersion({ file, env: {} }), { commit: OWN, auto: false }, "outside the image it never changes itself");
  writeFileSync(file, '{"commit":"ABC"}\n');
  assert.deepEqual(officeVersion({ file, env: { [CONTAINER_MARKER]: "1" } }), { commit: null, auto: false });
});

test("E7: a stop reason ends with `Office <short commit>` within the Hub's limit, never splitting a pair; none without a commit", () => {
  assert.equal(withOfficeLine("빌드 실패", OWN, 4000), `빌드 실패\nOffice ${OWN.slice(0, 7)}`);
  assert.equal(withOfficeLine("빌드 실패", null, 4000), "빌드 실패");
  const cut = withOfficeLine("x".repeat(30), OWN, 20);
  assert.equal(cut.length, 20);
  assert.ok(cut.endsWith("\nOffice aaaaaaa"));
  const pair = withOfficeLine(`${"x".repeat(4)}😀😀`, OWN, 20);
  assert.equal(pair, "xxxx\nOffice aaaaaaa", "the cut drops the half pair");
});

test("D10: the replacer starts the Office container with the install line's own docker run", () => {
  const image = officeImage(HUB);
  assert.equal(
    ["docker", ...officeRunArgs(image, 991)].join(" "),
    `docker run -d --name pazmo-office --init --stop-timeout 30 --log-opt max-size=10m --log-opt max-file=3 -v pazmo-office-data:/home/node -v /var/run/docker.sock:/run/docker.sock --group-add 991 ${image}`,
  );
  assert.throws(() => officeRunArgs(image, -1));
});

test("D11: the Hub's image is pulled only when the VM lacks it, and used only when its revision label names that commit", async () => {
  const image = officeImage(HUB);
  const label = `image inspect --format {{index .Config.Labels "org.opencontainers.image.revision"}} ${image}`;
  const here = fakeDocker(() => ok(`${HUB}\n`));
  assert.deepEqual(await prepareOfficeImage(here.run, HUB), { ok: true });
  assert.deepEqual(here.calls, [label]);

  let pulled = false;
  const missing = fakeDocker((args) => (args[0] === "pull" ? ((pulled = true), ok()) : pulled ? ok(HUB) : no("No such image")));
  assert.deepEqual(await prepareOfficeImage(missing.run, HUB), { ok: true });
  assert.deepEqual(missing.calls, [label, `pull ${image}`, label]);

  const unpublished = fakeDocker((args) => (args[0] === "pull" ? no("manifest unknown") : no("No such image")));
  const r = await prepareOfficeImage(unpublished.run, HUB);
  assert.equal(r.ok, false);
  assert.match(r.reason, /^Office 이미지 bbbbbbb를 받지 못했습니다\(exit 1: manifest unknown\)$/);

  const other = fakeDocker(() => ok(OWN));
  assert.deepEqual(await prepareOfficeImage(other.run, HUB), { ok: false, reason: "Office 이미지 bbbbbbb가 그 커밋으로 만든 이미지가 아닙니다" });
});

test("T6: the replacer runs beside the Office on the very image it runs, with the data volume and the VM's socket", async () => {
  const d = fakeDocker((args) => (args[0] === "container" ? ok(`${IMAGE_ID}\n`) : ok("id\n")));
  await startOfficeReplacer(d.run, { selfId: SELF, target: HUB, gid: 991 });
  assert.deepEqual(d.calls, [
    `container inspect --format {{.Image}} ${SELF}`,
    `run -d --rm --name pazmo-office-update --init -v pazmo-office-data:/home/node -v /var/run/docker.sock:/run/docker.sock --group-add 991 ${IMAGE_ID} pazmo-office container replace --from ${SELF} --to ${HUB}`,
  ]);
  const busy = fakeDocker((args) => (args[0] === "container" ? ok(IMAGE_ID) : no('Conflict. The container name "/pazmo-office-update" is already in use')));
  await assert.rejects(startOfficeReplacer(busy.run, { selfId: SELF, target: HUB, gid: 991 }), /Office를 바꾸는 컨테이너를 시작하지 못했습니다/);
});

/** The updater with fakes: an image that `prepare` gets as `pulls` says, a replace that records, a clock. */
function updater(t, o = {}) {
  const root = o.root ?? scratch(t);
  const u = {
    root,
    clock: 1_000_000,
    idle: o.idle ?? true,
    prepared: [],
    replaced: [],
    logs: [],
    prepareAnswer: { ok: true },
    replaceError: null,
  };
  u.updater = createOfficeUpdater({
    version: o.version ?? { commit: OWN, auto: true },
    root,
    idle: () => u.idle,
    prepare: async (target) => {
      u.prepared.push(target);
      return u.prepareAnswer;
    },
    replace: async (target) => {
      u.replaced.push(target);
      if (u.replaceError) throw u.replaceError;
    },
    log: (line) => u.logs.push(line),
    now: () => u.clock,
  });
  u.tick = async () => {
    await u.updater.tick();
    await flush();
  };
  return u;
}

test("E3: a working Office gets the Hub's image while it works, then holds new work until nothing runs, then replaces its container", async (t) => {
  const u = updater(t, { idle: false });
  await u.tick();
  assert.equal(u.updater.report(), null, "the Hub named nothing yet");
  u.updater.observe(HUB);
  await u.tick();
  assert.deepEqual(u.prepared, [HUB]);
  assert.equal(u.updater.holding(), false, "the pull does not hold the work");
  assert.deepEqual(u.updater.report(), { state: "waiting", target: HUB, reason: null });
  await u.tick();
  assert.equal(u.updater.holding(), true, "with the image here, new work is held while a Task runs");
  assert.deepEqual(u.replaced, [], "a running Task is never cut");
  assert.deepEqual(u.updater.report(), { state: "waiting", target: HUB, reason: null });
  u.idle = true;
  await u.tick();
  assert.deepEqual(u.replaced, [HUB]);
  assert.equal(u.updater.holding(), true, "held until the replacer stops this Office");
  assert.deepEqual(u.prepared, [HUB], "pulled once");
  assert.ok(u.logs.some((l) => l.includes("Office를 aaaaaaa에서 bbbbbbb로 바꿉니다")), u.logs.join("\n"));
  // The replacer never came back: past the hold, work is taken again and the try counts as failed.
  u.clock += UPDATE_HOLD_MS;
  await u.tick();
  assert.equal(u.updater.holding(), false);
  assert.deepEqual(u.updater.report(), { state: "failed", target: HUB, reason: "Office 컨테이너를 바꾸는 일이 끝나지 않았습니다" });
  assert.equal(readUpdateRecord(u.root).retryAt, u.clock + REPLACE_RETRY_MS);
  u.clock += REPLACE_RETRY_MS;
  await u.tick();
  await u.tick();
  assert.deepEqual(u.replaced, [HUB, HUB], "tried again at the retry time");
});

test("E3: the change is reported as waiting from the heartbeat that names the Hub's commit, before any tick (a plan step runs inside a claim tick)", async (t) => {
  const u = updater(t, { idle: false });
  u.updater.observe(HUB);
  assert.deepEqual(u.updater.report(), { state: "waiting", target: HUB, reason: null }, "no tick has run yet");
  assert.deepEqual([u.prepared, u.updater.holding()], [[], false], "a report changes nothing");
  // A failed try is reported as failed until its retry time, also before the next tick.
  await u.tick();
  u.prepareAnswer = { ok: false, reason: "Office 이미지 bbbbbbb를 받지 못했습니다(exit 1: manifest unknown)" };
  u.updater.observe(OWN);
  await u.tick();
  u.updater.observe(HUB);
  await u.tick();
  assert.deepEqual(u.updater.report(), { state: "failed", target: HUB, reason: u.prepareAnswer.reason });
  u.clock += PULL_RETRY_MS;
  assert.deepEqual(u.updater.report(), { state: "waiting", target: HUB, reason: null });
  u.updater.observe(OWN);
  assert.equal(u.updater.report(), null, "the Hub back on this Office's commit");
});

test("E3: an Office on the Hub's commit, outside its image, or without a commit changes nothing and reports nothing", async (t) => {
  for (const version of [{ commit: OWN, auto: true }, { commit: OWN, auto: false }, { commit: null, auto: false }]) {
    const u = updater(t, { version });
    u.updater.observe(version.commit === OWN && version.auto ? OWN : HUB);
    await u.tick();
    await u.tick();
    assert.deepEqual([u.prepared, u.replaced, u.updater.holding(), u.updater.report()], [[], [], false, null]);
  }
});

test("E3: an image not published yet is asked for again after PULL_RETRY_MS, the Office working on meanwhile; a Hub rolled back is followed back", async (t) => {
  const u = updater(t);
  u.prepareAnswer = { ok: false, reason: "Office 이미지 bbbbbbb를 받지 못했습니다(exit 1: manifest unknown)" };
  u.updater.observe(HUB);
  await u.tick();
  await u.tick();
  assert.deepEqual(u.updater.report(), { state: "failed", target: HUB, reason: u.prepareAnswer.reason });
  assert.equal(u.updater.holding(), false);
  assert.deepEqual(u.prepared, [HUB]);
  u.clock += PULL_RETRY_MS - 1;
  await u.tick();
  assert.deepEqual(u.prepared, [HUB]);
  u.clock += 1;
  u.prepareAnswer = { ok: true };
  await u.tick();
  await u.tick();
  assert.deepEqual([u.prepared, u.replaced], [[HUB, HUB], [HUB]]);
  // The Hub goes back to this Office's commit: nothing is held or reported any more.
  u.updater.observe(OWN);
  await u.tick();
  assert.deepEqual([u.updater.holding(), u.updater.report()], [false, null]);
});

test("T6: the replacer's record comes back to the Office: a Task that started meanwhile is waited out at once; a version that did not start waits REPLACE_RETRY_MS", async (t) => {
  const u = updater(t);
  u.updater.observe(HUB);
  await u.tick();
  await u.tick();
  assert.deepEqual(u.replaced, [HUB]);
  writeUpdateRecord(u.root, { target: HUB, from: OWN, reason: "Office가 일하는 중이라 바꾸지 않았습니다", at: u.clock, retryAt: u.clock });
  u.idle = false;
  await u.tick();
  await u.tick();
  assert.equal(u.updater.holding(), true, "it waits for the Task again, holding new work");
  assert.deepEqual(u.updater.report(), { state: "waiting", target: HUB, reason: null });
  u.idle = true;
  await u.tick();
  assert.deepEqual(u.replaced, [HUB, HUB]);
  u.clock += 1000;
  writeUpdateRecord(u.root, { target: HUB, from: OWN, reason: "새 버전이 켜지지 않았습니다(…). 이전 버전으로 다시 켰습니다", at: u.clock, retryAt: u.clock + REPLACE_RETRY_MS });
  await u.tick();
  assert.equal(u.updater.holding(), false);
  assert.equal(u.updater.report().state, "failed");
  await u.tick();
  assert.deepEqual(u.replaced, [HUB, HUB]);
  // A replacer that could not even start is said and waited out as a failed pull.
  const v = updater(t);
  v.replaceError = new Error("Office를 바꾸는 컨테이너를 시작하지 못했습니다(exit 125)");
  v.updater.observe(HUB);
  await v.tick();
  await v.tick();
  assert.deepEqual(v.updater.report(), { state: "failed", target: HUB, reason: "Office를 바꾸는 컨테이너를 시작하지 못했습니다(exit 125)" });
  assert.equal(v.updater.holding(), false);
});

/** A VM's docker for the replacer: the Office container `SELF` on the old image, the new image labelled `HUB`. */
function vm(o = {}) {
  const old = officeImage(OWN);
  return fakeDocker((args) => {
    const line = args.join(" ");
    if (line.startsWith("container inspect")) return ok(`${o.id ?? SELF} ${old}\n`);
    if (line.startsWith("image inspect")) return ok(o.label ?? HUB);
    if (line === "rm pazmo-office-previous") return o.stale ?? no("Error response from daemon: No such container: pazmo-office-previous");
    if (line.startsWith("exec pazmo-office pazmo-office stop --team")) return o.stop ?? ok('{"status":"stopped"}');
    if (line.startsWith("run -d --name pazmo-office")) return o.run ?? ok("newid\n");
    return ok();
  });
}

test("T6: the replacer stops the Office by its own stop, keeps the old container until the new one runs the Hub's commit, then removes it and leaves its image for the new Office", async (t) => {
  const root = scratch(t);
  const d = vm();
  const seen = [{ status: "stopped", commit: null }, { status: "running", commit: HUB }];
  const said = [];
  const r = await replaceOfficeContainer({ run: d.run, from: SELF, to: HUB, root, gid: 991, status: async () => seen.shift(), say: (l) => said.push(l), sleep: async () => {} });
  assert.deepEqual(r, { replaced: true, from: OWN, to: HUB });
  const image = officeImage(HUB);
  assert.deepEqual(d.calls, [
    "container inspect --format {{.Id}} {{.Config.Image}} pazmo-office",
    `image inspect --format {{index .Config.Labels "org.opencontainers.image.revision"}} ${image}`,
    "rm pazmo-office-previous",
    "exec pazmo-office pazmo-office stop --team --hold",
    "stop pazmo-office",
    "rename pazmo-office pazmo-office-previous",
    `run -d --name pazmo-office --init --stop-timeout 30 --log-opt max-size=10m --log-opt max-file=3 -v pazmo-office-data:/home/node -v /var/run/docker.sock:/run/docker.sock --group-add 991 ${image}`,
    "rm pazmo-office-previous",
  ]);
  assert.equal(readRetiredImage(root), officeImage(OWN));
  assert.equal(readUpdateRecord(root), null);
  assert.deepEqual(said, ["Office를 aaaaaaa에서 bbbbbbb로 바꿉니다", "Office를 bbbbbbb로 바꿨습니다"]);
});

test("T6: a Task that started meanwhile refuses the stop, and nothing changes; a container that is no longer the one that asked is left alone", async (t) => {
  const root = scratch(t);
  const busy = vm({ stop: no('{"code":"TASK_ACTIVE","message":"A Task is running."}') });
  const r = await replaceOfficeContainer({ run: busy.run, from: SELF, to: HUB, root, gid: 991, now: () => 5, say: () => {} });
  assert.equal(r.replaced, false);
  assert.deepEqual(readUpdateRecord(root), { target: HUB, from: OWN, reason: "Office가 일하는 중이라 바꾸지 않았습니다", at: 5, retryAt: 5 });
  assert.equal(busy.calls.some((c) => c.startsWith("stop ") || c.startsWith("rename") || c.startsWith("run ")), false, busy.calls.join("\n"));

  const other = scratch(t);
  const moved = vm({ id: "e".repeat(64) });
  const s = await replaceOfficeContainer({ run: moved.run, from: SELF, to: HUB, root: other, gid: 991, say: () => {} });
  assert.equal(s.replaced, false);
  assert.deepEqual(moved.calls, ["container inspect --format {{.Id}} {{.Config.Image}} pazmo-office"]);
  assert.equal(readUpdateRecord(other), null, "whoever changed it is not this replacer's to record");

  const wrong = vm({ label: OWN });
  const w = await replaceOfficeContainer({ run: wrong.run, from: SELF, to: HUB, root, gid: 991, now: () => 9, say: () => {} });
  assert.equal(w.replaced, false);
  assert.equal(readUpdateRecord(root).retryAt, 9 + PULL_RETRY_MS);
  assert.equal(wrong.calls.some((c) => c.startsWith("exec")), false);
});

test("D28: the change goes in the Office's log, marked for the next container, only once the Office stopped for it; a stop a Task refuses leaves neither, and a change that fails later leaves no mark", async (t) => {
  const root = scratch(t);
  writeFileSync(officeLogPath(root), "team: Office aaaaaaa 켜짐\n", { mode: 0o600 });
  const busy = vm({ stop: no('{"code":"TASK_ACTIVE","message":"A Task is running."}') });
  for (let i = 0; i < 2; i++) {
    const r = await replaceOfficeContainer({ run: busy.run, from: SELF, to: HUB, root, gid: 991, say: () => {} });
    assert.equal(r.replaced, false);
  }
  assert.equal(readFileSync(officeLogPath(root), "utf8"), "team: Office aaaaaaa 켜짐\n", "no change line while a Task refuses");
  assert.equal(existsSync(officeLogFromPath(root)), false, "no mark for a later start to replay from");

  // Stopped, but the container would not stop: the line stays (the change began), the mark goes.
  const stuck = fakeDocker((args) => (args.join(" ") === "stop pazmo-office" ? no("timeout") : vm().run(args)));
  const s = await replaceOfficeContainer({ run: stuck.run, from: SELF, to: HUB, root, gid: 991, say: () => {} });
  assert.equal(s.replaced, false);
  assert.match(readFileSync(officeLogPath(root), "utf8"), /team: Office를 aaaaaaa에서 bbbbbbb로 바꿉니다\n$/);
  assert.equal(existsSync(officeLogFromPath(root)), false);

  // A change that takes: marked where its line starts, for the new container.
  const fresh = scratch(t);
  writeFileSync(officeLogPath(fresh), "team: Office aaaaaaa 켜짐\n", { mode: 0o600 });
  const before = readFileSync(officeLogPath(fresh)).length;
  const seen = [{ status: "running", commit: HUB }];
  const d = vm();
  const r = await replaceOfficeContainer({ run: d.run, from: SELF, to: HUB, root: fresh, gid: 991, status: async () => seen.shift(), say: () => {}, sleep: async () => {} });
  assert.equal(r.replaced, true);
  assert.equal(JSON.parse(readFileSync(officeLogFromPath(fresh), "utf8")), before);
});

test("T6: a new version that does not run the Hub's commit in time is removed and the old container started again, recorded for REPLACE_RETRY_MS", async (t) => {
  const root = scratch(t);
  const d = vm();
  let clock = 0;
  const r = await replaceOfficeContainer({
    run: d.run,
    from: SELF,
    to: HUB,
    root,
    gid: 991,
    status: async () => ({ status: "running", commit: null }),
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
    },
    waitMs: 9000,
    say: () => {},
  });
  assert.equal(r.replaced, false);
  assert.deepEqual(d.calls.slice(-3), ["rm -f pazmo-office", "rename pazmo-office-previous pazmo-office", "start pazmo-office"]);
  const record = readUpdateRecord(root);
  assert.equal(record.reason, "새 버전이 켜지지 않았습니다(켜진 Office가 버전을 알리지 않는 Office입니다). 이전 버전으로 다시 켰습니다");
  assert.equal(record.retryAt - record.at, REPLACE_RETRY_MS);
  assert.equal(readRetiredImage(root), null);
  assert.equal(existsSync(retiredImagePath(root)), false);
});

test("T6: the new Office removes the image the change left behind once nothing uses it, never its own", async (t) => {
  const root = scratch(t);
  writeRetiredImage(root, officeImage(OWN));
  const inUse = fakeDocker(() => no("conflict: unable to remove repository reference (must force) - container is using its referenced image"));
  await removeRetiredImage(inUse.run, root, HUB);
  assert.equal(readRetiredImage(root), officeImage(OWN), "kept to try again at the next check");
  const free = fakeDocker(() => ok());
  await removeRetiredImage(free.run, root, HUB);
  assert.deepEqual(free.calls, [`image rm ${officeImage(OWN)}`]);
  assert.equal(readRetiredImage(root), null);
  writeRetiredImage(root, officeImage(HUB));
  const own = fakeDocker();
  await removeRetiredImage(own.run, root, HUB);
  assert.deepEqual(own.calls, []);
  assert.equal(readRetiredImage(root), null);
  writeFileSync(retiredImagePath(root), JSON.stringify({ version: 1, image: "docker.io/library/node:24" }));
  assert.equal(readRetiredImage(root), null, "only an Office image is ever removed");
  assert.ok(OFFICE_IMAGE_REPOSITORY.startsWith("ghcr.io/"));
  assert.ok(readFileSync(retiredImagePath(root), "utf8"));
});
