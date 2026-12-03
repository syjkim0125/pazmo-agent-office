import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative } from "node:path";
import test from "node:test";
import { freezeCandidate } from "../src/core/candidates.ts";
import { runCommand } from "../src/runners/command.ts";
import {
  applyCandidate,
  changedFiles,
  checkoutStoryBase,
  commitAll,
  prepareStoryMerge,
  ensureCheckout,
  extractTree,
  fetchBaseTip,
  inMerge,
  listTree,
  mergeStoryBase,
  NO_AUTHOR_REASON,
  pushDevBranch,
  pushStoryBase,
  pushTaskBranch,
  revertDevMerge,
  startTaskBranch,
} from "../src/team/branch.ts";
import { gitWorld } from "./git-fixture.mjs";

const BASE = "feature/story-1/base";
const TASK = "feature/story-1/task-1";

const env = (w, extra = {}) => ({ home: w.home, pathEnv: process.env.PATH, ...extra });
const checkoutOf = (w) => join(w.root, "data", "story-checkout");

/** Delegates to the real runner and records every git call. */
function spy() {
  const calls = [];
  return {
    calls,
    run: (exe, argv, options) => {
      calls.push({ exe, argv, options });
      return runCommand(exe, argv, options);
    },
  };
}
/** The git subcommand of an argv that starts with `-c key=value` pairs. */
function subcommand(argv) {
  let i = 0;
  while (argv[i] === "-c") i += 2;
  return argv[i];
}
/** A `run` whose git always ends the given way. */
const failing = (stderr, extra = {}) => async () => ({
  exitCode: 128,
  signal: null,
  stdout: "",
  stderr,
  timedOut: false,
  error: null,
  ...extra,
});

function walk(dir, base = dir, out = {}) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === ".git") continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, base, out);
    else out[relative(base, full)] = `${readFileSync(full, "utf8")}|${(statSync(full).mode & 0o777).toString(8)}`;
  }
  return out;
}
/** What the person can see of their own repo. */
function snapshot(w) {
  return {
    head: w.git(w.repo, "rev-parse", "HEAD").trim(),
    branch: w.git(w.repo, "symbolic-ref", "HEAD").trim(),
    status: w.git(w.repo, "status", "--porcelain", "--untracked-files=all"),
    refs: w.git(w.repo, "for-each-ref"),
    files: walk(w.repo),
    fetchHead: existsSync(join(w.repo, ".git", "FETCH_HEAD")),
  };
}
/** Only the local Task branch may be new, and Office's fetch/push may create or move the person's
 * remote-tracking refs for Story branches. No other ref changes, and no FETCH_HEAD appears. */
function assertRepoUntouched(w, before) {
  const after = snapshot(w);
  const refs = (text) =>
    text
      .split("\n")
      .filter(
        (line) =>
          line && !line.endsWith(`refs/heads/${TASK}`) && !/\trefs\/remotes\/origin\/feature\/story-/.test(line),
      );
  assert.equal(after.head, before.head);
  assert.equal(after.branch, before.branch);
  assert.equal(after.status, before.status);
  assert.deepEqual(after.files, before.files);
  assert.deepEqual(refs(after.refs), refs(before.refs));
  assert.equal(after.fetchHead, before.fetchHead);
}

const listFiles = (w, dir) => [...new Set(w.git(dir, "ls-files", "-z").split("\0").filter(Boolean))];
const frozenDir = (w) => {
  const dir = join(w.root, "frozen");
  mkdirSync(dir, { recursive: true });
  return dir;
};
/** A frozen candidate of everything git tracks in `dir`, the way the engine freezes the checkout. */
const baselineOf = (w, dir) => freezeCandidate(dir, listFiles(w, dir), frozenDir(w));
const treeOf = (w, dir) =>
  Object.fromEntries(
    listFiles(w, dir).map((path) => [
      path,
      { content: readFileSync(join(dir, path), "utf8"), exec: (statSync(join(dir, path)).mode & 0o111) !== 0 },
    ]),
  );
/** A frozen candidate of `files` (path -> text, { content, exec } or { link: target }), as the Engineer's output would be. */
function freezeFiles(w, files) {
  const dir = mkdtempSync(join(w.root, "cand-"));
  for (const [path, value] of Object.entries(files)) {
    const spec = typeof value === "string" ? { content: value } : value;
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    if (spec.link !== undefined) {
      symlinkSync(spec.link, join(dir, path));
      continue;
    }
    writeFileSync(join(dir, path), spec.content);
    chmodSync(join(dir, path), spec.exec ? 0o755 : 0o644);
  }
  return freezeCandidate(dir, Object.keys(files), frozenDir(w));
}
const headOf = (w, dir) => w.git(dir, "rev-parse", "HEAD").trim();

/** A checkout on the Task branch whose merge with a moved Story base conflicts in conflict.txt. */
async function conflicted(t) {
  const w = gitWorld(t);
  w.push(BASE, { "conflict.txt": "base\n", "keep.txt": "keep\n" });
  w.push(TASK, { "conflict.txt": "task\n" }, BASE);
  w.push(BASE, { "conflict.txt": "base moved\n" });
  const checkout = checkoutOf(w);
  const e = env(w);
  await ensureCheckout(w.repo, checkout, e);
  await startTaskBranch(checkout, { branch: TASK, storyBase: BASE }, e);
  const result = await mergeStoryBase(checkout, BASE, e);
  return { w, checkout, e, result };
}

test("the checkout is a worktree of the registered repo and the repo's HEAD, branch and status never change", async (t) => {
  const w = gitWorld(t);
  w.push(BASE, { "src/a.txt": "base\n" });
  // The person is mid-work in their own folder: one edited file and one untracked file.
  writeFileSync(join(w.repo, "README.md"), "edited by the person\n");
  writeFileSync(join(w.repo, "notes.txt"), "untracked\n");
  const before = snapshot(w);
  const checkout = checkoutOf(w);
  const e = env(w);

  await ensureCheckout(w.repo, checkout, e);
  assert.equal(w.git(checkout, "rev-parse", "--path-format=absolute", "--git-common-dir").trim(), join(w.repo, ".git"));
  assert.match(w.git(w.repo, "worktree", "list"), /story-checkout/);
  await ensureCheckout(w.repo, checkout, e); // an existing worktree of the repo is accepted as it is

  await startTaskBranch(checkout, { branch: TASK, storyBase: BASE }, e);
  const baseline = baselineOf(w, checkout);
  const candidate = freezeFiles(w, { ...treeOf(w, checkout), "src/a.txt": "changed\n", "src/new.txt": "new\n" });
  await applyCandidate(checkout, baseline, candidate);
  const { sha, changed } = await commitAll(checkout, "work", e);
  assert.equal(changed, true);
  await pushTaskBranch(checkout, TASK, sha, e);
  w.push(BASE, { "src/b.txt": "moved\n" });
  const merged = await mergeStoryBase(checkout, BASE, e);
  assert.equal(merged.kind, "merged");
  await pushTaskBranch(checkout, TASK, merged.sha, e);
  assert.equal(w.git(w.bare, "rev-parse", `refs/heads/${TASK}`).trim(), merged.sha);

  assertRepoUntouched(w, before);
  assert.deepEqual(readdirSync(join(w.repo, ".git", "worktrees")), ["story-checkout"]);
});

test("a folder that is not a linked worktree of the registered repo is refused, the repo's own folder included", async (t) => {
  const w = gitWorld(t);
  const other = gitWorld(t);
  const e = env(w);
  const before = snapshot(w);

  await assert.rejects(ensureCheckout(w.repo, w.repo, e), { code: "GIT_FAILED", message: /not a worktree/ });
  const stray = join(w.root, "stray");
  mkdirSync(stray);
  writeFileSync(join(stray, "file.txt"), "not a checkout\n");
  await assert.rejects(ensureCheckout(w.repo, stray, e), { code: "GIT_FAILED", message: /not a worktree/ });
  const foreign = join(other.root, "story-checkout");
  await ensureCheckout(other.repo, foreign, env(other));
  await assert.rejects(ensureCheckout(w.repo, foreign, e), { code: "GIT_FAILED", message: /not a worktree/ });

  assertRepoUntouched(w, before);
  assert.equal(existsSync(join(w.repo, ".git", "worktrees")), false);
});

test("a new Task branch starts at the Story base; a rerun continues the remote Task branch", async (t) => {
  const w = gitWorld(t);
  const base = w.push(BASE, { "a.txt": "base\n" });
  const checkout = checkoutOf(w);
  const e = env(w);
  await ensureCheckout(w.repo, checkout, e);

  const first = await startTaskBranch(checkout, { branch: TASK, storyBase: BASE }, e);
  assert.equal(first.head, base);
  assert.equal(w.git(checkout, "symbolic-ref", "--short", "HEAD").trim(), TASK);
  assert.equal(readFileSync(join(checkout, "a.txt"), "utf8"), "base\n");
  assert.equal(w.git(w.repo, "rev-parse", `refs/heads/${TASK}`).trim(), base);

  // An earlier attempt's push is on the origin, and the Story base has moved since.
  const work = w.push(TASK, { "b.txt": "work\n" }, BASE);
  w.push(BASE, { "c.txt": "later\n" });
  const second = await startTaskBranch(checkout, { branch: TASK, storyBase: BASE }, e);
  assert.equal(second.head, work);
  assert.equal(readFileSync(join(checkout, "b.txt"), "utf8"), "work\n");
  assert.equal(existsSync(join(checkout, "c.txt")), false);
  assert.equal(w.git(w.repo, "rev-parse", `refs/heads/${TASK}`).trim(), work);
});

test("startTaskBranch resets what an earlier attempt left in the Office checkout, and keeps .pazmo-office and ignored files", async (t) => {
  const w = gitWorld(t);
  w.push(BASE, { "a.txt": "base\n", ".gitignore": "build/\n" });
  const checkout = checkoutOf(w);
  const e = env(w);
  await ensureCheckout(w.repo, checkout, e);
  const first = await startTaskBranch(checkout, { branch: TASK, storyBase: BASE }, e);

  // Left over: a half-applied candidate (edited, staged and untracked files) and Office's own folders.
  writeFileSync(join(checkout, "a.txt"), "half applied\n");
  writeFileSync(join(checkout, "stray.txt"), "left over\n");
  mkdirSync(join(checkout, "newdir"));
  writeFileSync(join(checkout, "newdir", "x.txt"), "x\n");
  w.git(checkout, "add", "newdir/x.txt");
  mkdirSync(join(checkout, "build"));
  writeFileSync(join(checkout, "build", "out.txt"), "ignored output\n");
  mkdirSync(join(checkout, ".pazmo-office", "plans"), { recursive: true });
  writeFileSync(join(checkout, ".pazmo-office", "plans", "story.md"), "# plan\n"); // no self-ignore here

  assert.deepEqual(await startTaskBranch(checkout, { branch: TASK, storyBase: BASE }, e), first);

  assert.equal(readFileSync(join(checkout, "a.txt"), "utf8"), "base\n");
  assert.equal(existsSync(join(checkout, "stray.txt")), false);
  assert.equal(existsSync(join(checkout, "newdir")), false);
  assert.equal(readFileSync(join(checkout, "build", "out.txt"), "utf8"), "ignored output\n");
  assert.equal(readFileSync(join(checkout, ".pazmo-office", "plans", "story.md"), "utf8"), "# plan\n");
  assert.equal(w.git(checkout, "status", "--porcelain", "--", ".", ":(exclude).pazmo-office"), "");
  assert.equal(headOf(w, checkout), first.head);
});

test("an abandoned merge of another Task's branch is aborted and the new Task starts clean", async (t) => {
  const { w, checkout, e } = await conflicted(t);
  const other = "feature/story-1/task-2";
  const taskTip = headOf(w, checkout); // the branch before its merge, which was never committed
  const baseTip = w.git(w.bare, "rev-parse", `refs/heads/${BASE}`).trim();
  assert.equal(inMerge(checkout), true);

  assert.deepEqual(await startTaskBranch(checkout, { branch: other, storyBase: BASE }, e), { head: baseTip });

  assert.equal(inMerge(checkout), false);
  assert.equal(w.git(checkout, "symbolic-ref", "--short", "HEAD").trim(), other);
  assert.equal(w.git(checkout, "status", "--porcelain"), "");
  assert.equal(readFileSync(join(checkout, "conflict.txt"), "utf8"), "base moved\n");
  assert.equal(w.git(w.repo, "rev-parse", `refs/heads/${TASK}`).trim(), taskTip);
});

test("checkoutStoryBase puts the Office checkout, detached, on the origin's latest Story base and clears what was left (D47)", async (t) => {
  const { w, checkout, e } = await conflicted(t);
  const taskTip = headOf(w, checkout);
  mkdirSync(join(checkout, ".pazmo-office"), { recursive: true });
  writeFileSync(join(checkout, ".pazmo-office", "keep.txt"), "office\n");
  writeFileSync(join(checkout, "stray.txt"), "left over\n");
  const moved = w.push(BASE, { "later.txt": "later\n" });

  assert.deepEqual(await checkoutStoryBase(checkout, { storyBase: BASE, repo: w.repo }, e), { head: moved });

  assert.equal(inMerge(checkout), false, "the abandoned merge is aborted");
  assert.throws(() => w.git(checkout, "symbolic-ref", "-q", "HEAD"), "detached: HEAD names no branch");
  assert.equal(readFileSync(join(checkout, "later.txt"), "utf8"), "later\n");
  assert.equal(readFileSync(join(checkout, "conflict.txt"), "utf8"), "base moved\n");
  assert.equal(existsSync(join(checkout, "stray.txt")), false);
  assert.equal(readFileSync(join(checkout, ".pazmo-office", "keep.txt"), "utf8"), "office\n");
  assert.equal(w.git(w.repo, "rev-parse", `refs/heads/${TASK}`).trim(), taskTip, "the Task branch is kept");
  // The next Task starts as before from this state.
  assert.deepEqual(await startTaskBranch(checkout, { branch: "feature/story-1/task-2", storyBase: BASE }, e), { head: moved });
});

test("checkoutStoryBase refuses the person's repo, a name outside feature/story-<N>/base and a base the origin lacks", async (t) => {
  const w = gitWorld(t);
  w.push(BASE, { "a.txt": "base\n" });
  writeFileSync(join(w.repo, "notes.txt"), "untracked\n");
  const before = snapshot(w);
  const e = env(w);
  await assert.rejects(checkoutStoryBase(w.repo, { storyBase: BASE }, e), { code: "GIT_FAILED", message: /linked worktree/ });
  assert.equal(readFileSync(join(w.repo, "notes.txt"), "utf8"), "untracked\n");
  assertRepoUntouched(w, before);
  const checkout = checkoutOf(w);
  await ensureCheckout(w.repo, checkout, e);
  for (const storyBase of ["main", "feature/story-1/task-1", "--upload-pack=x", "feature/story-1/base/x"])
    await assert.rejects(checkoutStoryBase(checkout, { storyBase }, e), { code: "GIT_FAILED", message: /feature\/story-<N>\/base/ });
  await assert.rejects(checkoutStoryBase(checkout, { storyBase: "feature/story-9/base" }, e), { code: "GIT_FAILED" });
});

test("prepareStoryMerge: a Story base holding the base branch is current; a moved base branch is merged in and pushed as a fast-forward (D48)", async (t) => {
  const w = gitWorld(t);
  const verified = w.push(BASE, { "story.txt": "story\n" });
  const checkout = checkoutOf(w);
  const e = env(w);
  await ensureCheckout(w.repo, checkout, e);
  const task = { storyBase: BASE, baseBranch: "main", verified, repo: w.repo };

  assert.deepEqual(await prepareStoryMerge(checkout, task, e), { kind: "current", head: verified, check: false });

  const mainTip = w.push("main", { "main.txt": "moved\n" });
  const merged = await prepareStoryMerge(checkout, task, e);
  assert.equal(merged.kind, "merged");
  assert.equal(w.git(w.bare, "rev-parse", `refs/heads/${BASE}`).trim(), merged.head, "pushed to the Story base");
  assert.deepEqual(w.git(w.bare, "rev-list", "--parents", "-n", "1", merged.head).trim().split(" ").slice(1), [verified, mainTip]);
  assert.equal(readFileSync(join(checkout, "main.txt"), "utf8"), "moved\n");
  assert.equal(readFileSync(join(checkout, "story.txt"), "utf8"), "story\n");

  // Again (a restart after the push): the Story base holds the base branch now, and base branch commits came in.
  assert.deepEqual(await prepareStoryMerge(checkout, task, e), { kind: "current", head: merged.head, check: true });
  assert.equal(w.git(w.bare, "rev-parse", "refs/heads/main").trim(), mainTip, "the base branch itself is never written");
});

test("prepareStoryMerge: a merge on the Story base that is not a clean merge of the base branch is moved, so nothing unchecked reaches main (D48)", async (t) => {
  const w = gitWorld(t);
  const verified = w.push(BASE, { "story.txt": "story\n" });
  const checkout = checkoutOf(w);
  const e = env(w);
  await ensureCheckout(w.repo, checkout, e);
  const task = { storyBase: BASE, baseBranch: "main", verified, repo: w.repo };
  const mainTip = w.push("main", { "main.txt": "moved\n" });
  // Someone else's clone of the origin, where the bad merges are made and pushed.
  const other = join(w.root, "other");
  w.git(w.root, "clone", "-q", w.bare, other);
  w.git(other, "checkout", "-q", BASE);
  const pushOther = () => w.git(other, "push", "-q", "-f", "origin", `HEAD:refs/heads/${BASE}`);
  const reset = () => w.git(other, "reset", "-q", "--hard", verified);

  // An evil merge: main merged in, and a file nobody checked added in the same commit.
  w.git(other, "merge", "-q", "--no-commit", "--no-ff", `origin/main`);
  writeFileSync(join(other, "evil.txt"), "unchecked\n");
  w.git(other, "add", "evil.txt");
  w.git(other, "commit", "-q", "-m", "Merge main");
  pushOther();
  assert.deepEqual(await prepareStoryMerge(checkout, task, e), { kind: "moved" }, "a merge that adds a file");

  // A hand-made commit with the right parents and any tree.
  reset();
  const tree = w.git(other, "rev-parse", "HEAD^{tree}").trim();
  const forged = w.git(other, "commit-tree", tree, "-p", verified, "-p", mainTip, "-m", "Merge main").trim();
  w.git(other, "reset", "-q", "--hard", forged);
  pushOther();
  assert.deepEqual(await prepareStoryMerge(checkout, task, e), { kind: "moved" }, "a merge whose tree is not git's merge of its parents");

  // A clean merge, but of a branch that is not the base branch.
  reset();
  w.push("side", { "side.txt": "side\n" });
  w.git(other, "fetch", "-q", "origin");
  w.git(other, "merge", "-q", "--no-ff", "--no-edit", "origin/side");
  pushOther();
  assert.deepEqual(await prepareStoryMerge(checkout, task, e), { kind: "moved" }, "a merge of another branch");

  // The Office's own clean merge of main is still taken, and only checked again.
  reset();
  pushOther();
  const own = await prepareStoryMerge(checkout, task, e);
  assert.equal(own.kind, "merged");
  assert.deepEqual(await prepareStoryMerge(checkout, task, e), { kind: "current", head: own.head, check: true });
});

test("prepareStoryMerge: other commits on the Story base after its check are moved; a conflict is aborted and nothing is pushed", async (t) => {
  const w = gitWorld(t);
  const verified = w.push(BASE, { "a.txt": "story\n" });
  const checkout = checkoutOf(w);
  const e = env(w);
  await ensureCheckout(w.repo, checkout, e);
  const task = { storyBase: BASE, baseBranch: "main", verified, repo: w.repo };

  const later = w.push(BASE, { "late.txt": "pushed after the check\n" });
  assert.deepEqual(await prepareStoryMerge(checkout, task, e), { kind: "moved" });
  assert.deepEqual(await prepareStoryMerge(checkout, { ...task, verified: "f".repeat(40) }, e), { kind: "moved" }, "an unknown checked commit");

  w.push("main", { "a.txt": "main\n" });
  const result = await prepareStoryMerge(checkout, { ...task, verified: later }, e);
  assert.deepEqual(result, { kind: "conflict", head: later, files: ["a.txt"] }, "with the Story base head its PR is opened at");
  assert.equal(inMerge(checkout), false, "the merge is aborted");
  assert.equal(w.git(checkout, "status", "--porcelain", "--", ".", ":(exclude).pazmo-office"), "");
  assert.equal(w.git(w.bare, "rev-parse", `refs/heads/${BASE}`).trim(), later, "nothing pushed");

  for (const baseBranch of ["feature/story-1/base", "feature/story-1/task-2", "--force"])
    await assert.rejects(prepareStoryMerge(checkout, { ...task, baseBranch }, e), { code: "GIT_FAILED" });
  await assert.rejects(prepareStoryMerge(w.repo, task, e), { code: "GIT_FAILED", message: /linked worktree/ });
});

test("startTaskBranch refuses the person's own repo, a folder inside the checkout and a plain folder, and resets nothing", async (t) => {
  const w = gitWorld(t);
  w.push(BASE, { "a.txt": "base\n" });
  // The person is mid-merge in their own folder, with an uncommitted edit and an untracked file besides.
  w.git(w.repo, "checkout", "-q", "-b", "side");
  writeFileSync(join(w.repo, "README.md"), "side\n");
  w.git(w.repo, "commit", "-q", "-am", "side");
  w.git(w.repo, "checkout", "-q", "main");
  writeFileSync(join(w.repo, "README.md"), "main\n");
  w.git(w.repo, "commit", "-q", "-am", "main");
  assert.throws(() => w.git(w.repo, "merge", "-q", "side"), "the person's merge conflicts");
  writeFileSync(join(w.repo, "notes.txt"), "untracked\n");
  const before = snapshot(w);
  const readme = readFileSync(join(w.repo, "README.md"), "utf8");
  const e = env(w);

  await assert.rejects(startTaskBranch(w.repo, { branch: TASK, storyBase: BASE }, e), {
    code: "GIT_FAILED",
    message: /linked worktree/,
  });
  assert.equal(inMerge(w.repo), true, "the person's merge is not aborted");
  assert.equal(readFileSync(join(w.repo, "README.md"), "utf8"), readme);
  assert.equal(readFileSync(join(w.repo, "notes.txt"), "utf8"), "untracked\n");
  assertRepoUntouched(w, before);
  assert.equal(w.git(w.repo, "branch", "--list", TASK), "", "no Task branch was made");

  const checkout = checkoutOf(w);
  await ensureCheckout(w.repo, checkout, e);
  const inside = join(checkout, "sub");
  mkdirSync(inside);
  writeFileSync(join(checkout, "stray.txt"), "left over\n");
  await assert.rejects(startTaskBranch(inside, { branch: TASK, storyBase: BASE }, e), { code: "GIT_FAILED", message: /linked worktree/ });
  assert.equal(readFileSync(join(checkout, "stray.txt"), "utf8"), "left over\n", "the checkout above it is not cleaned");
  const plain = join(w.root, "plain");
  mkdirSync(plain);
  writeFileSync(join(plain, "file.txt"), "kept\n");
  await assert.rejects(startTaskBranch(plain, { branch: TASK, storyBase: BASE }, e), { code: "GIT_FAILED" });
  assert.equal(readFileSync(join(plain, "file.txt"), "utf8"), "kept\n");
  assertRepoUntouched(w, before);
});

test("startTaskBranch refuses a person's repo that is itself a linked worktree, under any name, and resets nothing in it", async (t) => {
  const w = gitWorld(t);
  w.push(BASE, { "a.txt": "base\n" });
  const e = env(w);
  // The person works in linked worktrees of their own: one is the folder they registered.
  const person = (name) => {
    const folder = join(w.root, "work", name);
    w.git(w.repo, "worktree", "add", "-q", "-b", `side-${name.replaceAll("/", "-")}`, folder);
    writeFileSync(join(folder, "README.md"), "uncommitted\n");
    writeFileSync(join(folder, "notes.txt"), "untracked\n");
    return folder;
  };
  const kept = (folder) => [
    w.git(folder, "rev-parse", "HEAD").trim(),
    w.git(folder, "symbolic-ref", "HEAD").trim(),
    w.git(folder, "status", "--porcelain", "--untracked-files=all"),
  ];

  // A linked worktree that is not the Office's story-checkout folder.
  const feature = person("feature");
  const featureBefore = kept(feature);
  await assert.rejects(startTaskBranch(feature, { branch: TASK, storyBase: BASE }, e), { code: "GIT_FAILED", message: /story-checkout/ });
  assert.deepEqual(kept(feature), featureBefore);
  assert.equal(readFileSync(join(feature, "README.md"), "utf8"), "uncommitted\n");

  // One that happens to be named story-checkout is still the registered repo, and that is never the checkout.
  const named = person("x/story-checkout");
  const before = kept(named);
  await assert.rejects(startTaskBranch(named, { branch: TASK, storyBase: BASE, repo: named }, e), { code: "GIT_FAILED", message: /registered repo/ });
  assert.deepEqual(kept(named), before);

  // A symlink named story-checkout that leads to a person's worktree is refused too: the top level counts.
  const link = join(w.root, "data2", "story-checkout");
  mkdirSync(join(w.root, "data2"));
  symlinkSync(feature, link);
  await assert.rejects(startTaskBranch(link, { branch: TASK, storyBase: BASE }, e), { code: "GIT_FAILED", message: /story-checkout/ });
  assert.deepEqual(kept(feature), featureBefore);
  assert.equal(readFileSync(join(feature, "README.md"), "utf8"), "uncommitted\n");
  assert.equal(w.git(w.repo, "branch", "--list", TASK), "", "no Task branch was made");

  // The Office's own checkout of the same repo is fine.
  const checkout = checkoutOf(w);
  await ensureCheckout(w.repo, checkout, e);
  await startTaskBranch(checkout, { branch: TASK, storyBase: BASE, repo: w.repo }, e);
  assert.equal(w.git(checkout, "symbolic-ref", "--short", "HEAD").trim(), TASK);
});

test("startTaskBranch, mergeStoryBase and pushTaskBranch refuse names outside the Story Task scheme before running git", async (t) => {
  const w = gitWorld(t);
  const { calls, run } = spy();
  const e = env(w, { run });
  const checkout = checkoutOf(w);
  for (const branch of ["main", "-fdangerous", `${TASK}\n`, "feature/story-1/base"])
    await assert.rejects(startTaskBranch(checkout, { branch, storyBase: BASE }, e), { code: "GIT_FAILED" });
  for (const storyBase of ["", "-x", "--upload-pack=sh", "a..b", "a b", "/abs", "x/", "x.lock"]) {
    await assert.rejects(startTaskBranch(checkout, { branch: TASK, storyBase }, e), { code: "GIT_FAILED" });
    await assert.rejects(mergeStoryBase(checkout, storyBase, e), { code: "GIT_FAILED" });
  }
  assert.deepEqual(calls, []);
});

test("applyCandidate writes changed files with their exec bit and deletes removed ones", async (t) => {
  const w = gitWorld(t);
  w.push(BASE, {
    "run.sh": { content: "echo old\n", exec: true },
    "tool.sh": { content: "echo tool\n", exec: true },
    "keep.txt": "keep\n",
    "mode.txt": "mode\n",
    "gone.txt": "gone\n",
    "sub/gone2.txt": "gone too\n",
  });
  const checkout = checkoutOf(w);
  const e = env(w);
  await ensureCheckout(w.repo, checkout, e);
  await startTaskBranch(checkout, { branch: TASK, storyBase: BASE }, e);
  const baseline = baselineOf(w, checkout);
  const files = treeOf(w, checkout);
  delete files["gone.txt"];
  delete files["sub/gone2.txt"];
  Object.assign(files, {
    "run.sh": { content: "echo new\n", exec: true }, // content changed
    "mode.txt": { content: "mode\n", exec: true }, // only the exec bit changed
    "added.sh": { content: "echo added\n", exec: true },
    "deep/er/new.txt": "new\n",
  });
  const candidate = freezeFiles(w, files);
  const keptBefore = statSync(join(checkout, "keep.txt")).mtimeMs;

  assert.deepEqual(await applyCandidate(checkout, baseline, candidate), { written: 4, deleted: 2 });

  const mode = (path) => statSync(join(checkout, path)).mode & 0o777;
  assert.equal(readFileSync(join(checkout, "run.sh"), "utf8"), "echo new\n");
  assert.equal(mode("run.sh") & 0o111, 0o111);
  assert.equal(mode("mode.txt") & 0o111, 0o111);
  assert.equal(mode("added.sh") & 0o111, 0o111);
  assert.equal(mode("tool.sh") & 0o111, 0o111);
  assert.equal(mode("keep.txt") & 0o111, 0);
  assert.equal(mode("deep/er/new.txt") & 0o111, 0);
  assert.equal(readFileSync(join(checkout, "deep/er/new.txt"), "utf8"), "new\n");
  assert.equal(existsSync(join(checkout, "gone.txt")), false);
  assert.equal(existsSync(join(checkout, "sub")), false); // the emptied folder goes too
  assert.equal(statSync(join(checkout, "keep.txt")).mtimeMs, keptBefore);
  // Applying the same candidate again changes nothing.
  assert.deepEqual(await applyCandidate(checkout, baseline, candidate), { written: 0, deleted: 0 });
  // And git sees exactly the change the candidate describes.
  assert.deepEqual(
    w
      .git(checkout, "status", "--porcelain", "--untracked-files=all")
      .split("\n")
      .filter(Boolean)
      .map((line) => line.slice(3))
      .sort(),
    ["added.sh", "deep/er/new.txt", "gone.txt", "mode.txt", "run.sh", "sub/gone2.txt"],
  );
});

test("changedFiles counts the paths added, deleted or changed in content, exec bit or link target", async (t) => {
  const w = gitWorld(t);
  const before = freezeFiles(w, { "same.txt": "same\n", "edit.txt": "old\n", "gone.txt": "gone\n", "run.sh": "echo\n", "link": { link: "same.txt" } });
  assert.equal(changedFiles(before, before), 0);
  const after = freezeFiles(w, {
    "same.txt": "same\n",
    "edit.txt": "new\n",
    "run.sh": { content: "echo\n", exec: true },
    "link": { link: "edit.txt" },
    "added.txt": "added\n",
  });
  assert.equal(changedFiles(before, after), 5, "edit.txt, run.sh, link, added.txt and the deleted gone.txt");
  assert.throws(() => changedFiles(before, { digest: "x", directory: join(w.root, "nowhere") }), { code: "CANDIDATE_CHANGED" });
});

test("applyCandidate never writes through a symlinked folder and refuses a candidate that changed", async (t) => {
  const w = gitWorld(t);
  const checkout = join(w.root, "plain");
  const outside = join(w.root, "outside");
  mkdirSync(checkout);
  mkdirSync(outside);
  symlinkSync(outside, join(checkout, "link"));
  const empty = freezeFiles(w, { "x.txt": "x\n" });
  const through = freezeFiles(w, { "link/evil.txt": "evil\n" });
  await assert.rejects(applyCandidate(checkout, empty, through), { code: "UNSAFE_PATH" });
  assert.equal(existsSync(join(outside, "evil.txt")), false);

  const tampered = freezeFiles(w, { "a.txt": "a\n" });
  chmodSync(join(tampered.directory, "tree", "a.txt"), 0o644);
  writeFileSync(join(tampered.directory, "tree", "a.txt"), "tampered\n");
  await assert.rejects(applyCandidate(checkout, empty, tampered), { code: "CANDIDATE_CHANGED" });
  assert.equal(existsSync(join(checkout, "a.txt")), false);
});

test("commitAll commits only when something changed and returns the new head", async (t) => {
  const w = gitWorld(t);
  const base = w.push(BASE, { "a.txt": "base\n" });
  const checkout = checkoutOf(w);
  const e = env(w);
  await ensureCheckout(w.repo, checkout, e);
  await startTaskBranch(checkout, { branch: TASK, storyBase: BASE }, e);

  assert.deepEqual(await commitAll(checkout, "nothing to do", e), { sha: base, changed: false });
  assert.equal(headOf(w, checkout), base);

  writeFileSync(join(checkout, "a.txt"), "changed\n");
  writeFileSync(join(checkout, "b.txt"), "added\n");
  const done = await commitAll(checkout, "Story 1 Task 1: change a and add b", e);
  assert.equal(done.changed, true);
  assert.equal(done.sha, headOf(w, checkout));
  assert.notEqual(done.sha, base);
  assert.equal(w.git(checkout, "log", "-1", "--format=%s").trim(), "Story 1 Task 1: change a and add b");
  assert.equal(w.git(checkout, "log", "-1", "--format=%an <%ae>").trim(), "Test Person <person@example.com>");
  assert.equal(w.git(checkout, "status", "--porcelain"), "");
});

test("D29: commitAll without a commit author gives the reason in Korean with what to do, not git's own words", async (t) => {
  const w = gitWorld(t);
  w.push(BASE, { "a.txt": "base\n" });
  const checkout = checkoutOf(w);
  const e = env(w);
  await ensureCheckout(w.repo, checkout, e);
  await startTaskBranch(checkout, { branch: TASK, storyBase: BASE }, e);
  // The Office container's git before the install line gave it an author. useConfigOnly keeps
  // git from making one up from this machine's host name.
  writeFileSync(join(w.home, ".gitconfig"), "[user]\n\tuseConfigOnly = true\n");
  writeFileSync(join(checkout, "a.txt"), "changed\n");
  await assert.rejects(commitAll(checkout, "Story 1 Task 1", e), (error) => {
    assert.equal(error.code, "GIT_FAILED");
    assert.equal(error.message, NO_AUTHOR_REASON);
    return true;
  });
});

test("commitAll finishes a merge whose conflicts the candidate resolved, and refuses one that still has conflict markers", async (t) => {
  const { w, checkout, e, result } = await conflicted(t);
  assert.deepEqual(result, { kind: "conflict", files: ["conflict.txt"] });
  assert.equal(inMerge(checkout), true);
  assert.match(readFileSync(join(checkout, "conflict.txt"), "utf8"), /^<<<<<<< /m);
  const stuck = headOf(w, checkout);
  const baseline = baselineOf(w, checkout);

  // The Engineer returned the conflict markers untouched.
  await applyCandidate(checkout, baseline, baseline);
  await assert.rejects(commitAll(checkout, "finish the merge", e), { code: "GIT_FAILED", message: /conflict\.txt/ });
  assert.equal(inMerge(checkout), true);
  assert.equal(headOf(w, checkout), stuck);

  // The Engineer resolved it.
  await applyCandidate(checkout, baseline, freezeFiles(w, { ...treeOf(w, checkout), "conflict.txt": "resolved\n" }));
  const done = await commitAll(checkout, "finish the merge", e);
  assert.equal(done.changed, true);
  assert.equal(done.sha, headOf(w, checkout));
  assert.equal(inMerge(checkout), false);
  assert.equal(w.git(checkout, "rev-list", "--parents", "-n1", "HEAD").trim().split(" ").length, 3); // two parents
  assert.equal(w.git(checkout, "rev-parse", "HEAD^1").trim(), stuck);
  assert.equal(readFileSync(join(checkout, "conflict.txt"), "utf8"), "resolved\n");
  assert.equal(w.git(checkout, "status", "--porcelain"), "");
});

test("a merge resolved to the branch's own content still ends with its merge commit", async (t) => {
  const { w, checkout, e } = await conflicted(t);
  const baseline = baselineOf(w, checkout);
  await applyCandidate(checkout, baseline, freezeFiles(w, { ...treeOf(w, checkout), "conflict.txt": "task\n" }));
  const done = await commitAll(checkout, "keep the Task side", e);
  assert.equal(done.changed, true);
  assert.equal(inMerge(checkout), false);
  assert.equal(readFileSync(join(checkout, "conflict.txt"), "utf8"), "task\n");
  assert.equal(w.git(checkout, "rev-list", "--parents", "-n1", "HEAD").trim().split(" ").length, 3);
});

test("startTaskBranch during a merge changes nothing and returns the current head", async (t) => {
  const { w, checkout, e } = await conflicted(t);
  const head = headOf(w, checkout);
  const status = w.git(checkout, "status", "--porcelain");
  const marked = readFileSync(join(checkout, "conflict.txt"), "utf8");
  const { calls, run } = spy();

  assert.deepEqual(await startTaskBranch(checkout, { branch: TASK, storyBase: BASE }, { ...e, run }), { head });
  assert.equal(inMerge(checkout), true);
  assert.equal(headOf(w, checkout), head);
  assert.equal(w.git(checkout, "status", "--porcelain"), status);
  assert.equal(readFileSync(join(checkout, "conflict.txt"), "utf8"), marked);
  // It only checked the folder is a linked worktree, then looked at the current branch and the head: no fetch,
  // reset, clean or checkout.
  assert.deepEqual(
    calls.map((call) => subcommand(call.argv)),
    ["rev-parse", "symbolic-ref", "rev-parse"],
  );
});

test("a commit never contains .pazmo-office files", async (t) => {
  const w = gitWorld(t);
  w.push(BASE, { "a.txt": "base\n" });
  const checkout = checkoutOf(w);
  const e = env(w);
  await ensureCheckout(w.repo, checkout, e);
  const { head } = await startTaskBranch(checkout, { branch: TASK, storyBase: BASE }, e);
  const plan = join(checkout, ".pazmo-office", "plans", "story-1-task-1-a1");
  mkdirSync(plan, { recursive: true });
  writeFileSync(join(checkout, ".pazmo-office", ".gitignore"), "*\n");
  writeFileSync(join(plan, "story.md"), "# plan\n");

  // Only .pazmo-office changed: there is nothing to commit.
  assert.deepEqual(await commitAll(checkout, "nothing", e), { sha: head, changed: false });

  writeFileSync(join(checkout, "a.txt"), "changed\n");
  const done = await commitAll(checkout, "change a", e);
  assert.equal(done.changed, true);
  assert.deepEqual(w.git(checkout, "show", "--name-only", "--format=", "HEAD").trim().split("\n"), ["a.txt"]);
  assert.equal(w.git(checkout, "ls-files").includes(".pazmo-office"), false);

  // The folder keeps out of the commit even if its own .gitignore is missing.
  rmSync(join(checkout, ".pazmo-office", ".gitignore"));
  assert.deepEqual(await commitAll(checkout, "still nothing", e), { sha: done.sha, changed: false });
  writeFileSync(join(checkout, "a.txt"), "changed again\n");
  await commitAll(checkout, "change a again", e);
  assert.deepEqual(w.git(checkout, "show", "--name-only", "--format=", "HEAD").trim().split("\n"), ["a.txt"]);
  assert.equal(w.git(checkout, "ls-files").includes(".pazmo-office"), false);
});

test("pushTaskBranch refuses main, feature/story-1/base and a branch with a plus sign (PUSH_REFUSED) and never runs git for them", async (t) => {
  const w = gitWorld(t);
  const sha = w.push(BASE, { "a.txt": "base\n" });
  const refs = w.git(w.bare, "for-each-ref");
  const { calls, run } = spy();
  const e = env(w, { run });
  const checkout = checkoutOf(w);

  for (const branch of [
    "main",
    "master",
    BASE,
    `+${TASK}`,
    `${TASK}:${TASK}`,
    `${TASK}:refs/heads/main`,
    ` ${TASK}`,
    `${TASK}\n`,
    `${TASK}/extra`,
    "feature/story-x/task-1",
    "feature/story-1/task-",
    `refs/heads/${TASK}`,
    "",
  ])
    await assert.rejects(pushTaskBranch(checkout, branch, sha, e), { code: "PUSH_REFUSED" }, JSON.stringify(branch));
  for (const bad of ["HEAD", `${sha}:refs/heads/main`, `+${sha}`, sha.slice(0, 7), `${sha}\n`, ""])
    await assert.rejects(pushTaskBranch(checkout, TASK, bad, e), { code: "PUSH_REFUSED" }, JSON.stringify(bad));

  assert.deepEqual(calls, []);
  assert.equal(w.git(w.bare, "for-each-ref"), refs);
});

test("pushTaskBranch pushes only refs/heads/<branch> and the bare repo shows it", async (t) => {
  const w = gitWorld(t);
  w.push(BASE, { "a.txt": "base\n" });
  const checkout = checkoutOf(w);
  const e = env(w);
  await ensureCheckout(w.repo, checkout, e);
  await startTaskBranch(checkout, { branch: TASK, storyBase: BASE }, e);
  writeFileSync(join(checkout, "a.txt"), "work\n");
  const { sha } = await commitAll(checkout, "work", e);
  const before = w.git(w.bare, "for-each-ref").split("\n").filter(Boolean);
  const { calls, run } = spy();

  await pushTaskBranch(checkout, TASK, sha, { ...e, run });

  assert.equal(calls.length, 1);
  const { argv } = calls[0];
  assert.deepEqual(argv.slice(-3), ["push", "origin", `${sha}:refs/heads/${TASK}`]);
  assert.equal(subcommand(argv), "push");
  assert.equal(
    argv.some((arg) => arg === "-f" || arg.startsWith("--force") || arg.startsWith("+")),
    false,
  );
  assert.equal(w.git(w.bare, "rev-parse", `refs/heads/${TASK}`).trim(), sha);
  const after = w.git(w.bare, "for-each-ref").split("\n").filter(Boolean);
  assert.deepEqual(
    after.filter((line) => !before.includes(line)),
    [`${sha} commit\trefs/heads/${TASK}`],
  );
  assert.deepEqual(before.filter((line) => !after.includes(line)), []);

  // A push that is not a fast-forward is refused and the remote keeps its work: there is no force.
  const remoteWork = w.push(TASK, { "b.txt": "remote work\n" });
  await assert.rejects(pushTaskBranch(checkout, TASK, sha, e), { code: "GIT_FAILED", message: /^! \[rejected\]/ });
  assert.equal(w.git(w.bare, "rev-parse", `refs/heads/${TASK}`).trim(), remoteWork);
});

test("the person's push.followTags does not send an annotated tag along with the Task branch", async (t) => {
  const w = gitWorld(t);
  w.git(w.root, "config", "--global", "push.followTags", "true");
  w.push(BASE, { "a.txt": "base\n" });
  const checkout = checkoutOf(w);
  const e = env(w);
  await ensureCheckout(w.repo, checkout, e);
  await startTaskBranch(checkout, { branch: TASK, storyBase: BASE }, e);
  writeFileSync(join(checkout, "a.txt"), "work\n");
  const { sha } = await commitAll(checkout, "work", e);
  w.git(checkout, "tag", "-a", "v-task", "-m", "a tag the person made", sha);

  await pushTaskBranch(checkout, TASK, sha, e);
  assert.equal(w.git(w.bare, "rev-parse", `refs/heads/${TASK}`).trim(), sha);
  assert.equal(w.git(w.bare, "for-each-ref", "refs/tags"), "");

  // Control: the same setting does carry the tag when git is not told otherwise.
  w.git(checkout, "push", "origin", `${sha}:refs/heads/control`);
  assert.match(w.git(w.bare, "for-each-ref", "refs/tags"), /refs\/tags\/v-task/);
});

test("mergeStoryBase reports up-to-date, merged (base moved) and conflict with files, leaving conflict markers", async (t) => {
  const w = gitWorld(t);
  w.push(BASE, { "a.txt": "a\n", "c.txt": "c\n" });
  const checkout = checkoutOf(w);
  const e = env(w);
  await ensureCheckout(w.repo, checkout, e);
  await startTaskBranch(checkout, { branch: TASK, storyBase: BASE }, e);
  writeFileSync(join(checkout, "t.txt"), "task work\n");
  await commitAll(checkout, "task work", e);

  assert.deepEqual(await mergeStoryBase(checkout, BASE, e), { kind: "up-to-date" });

  const moved = w.push(BASE, { "b.txt": "b\n" });
  const merged = await mergeStoryBase(checkout, BASE, e);
  assert.equal(merged.kind, "merged");
  assert.equal(merged.sha, headOf(w, checkout));
  assert.equal(w.git(checkout, "rev-parse", "HEAD^2").trim(), moved);
  assert.equal(readFileSync(join(checkout, "b.txt"), "utf8"), "b\n");
  assert.equal(readFileSync(join(checkout, "t.txt"), "utf8"), "task work\n");
  assert.equal(inMerge(checkout), false);
  assert.deepEqual(await mergeStoryBase(checkout, BASE, e), { kind: "up-to-date" });

  writeFileSync(join(checkout, "c.txt"), "task side\n");
  await commitAll(checkout, "touch c", e);
  w.push(BASE, { "c.txt": "base side\n" });
  const conflict = await mergeStoryBase(checkout, BASE, e);
  assert.deepEqual(conflict, { kind: "conflict", files: ["c.txt"] });
  assert.equal(inMerge(checkout), true);
  assert.match(readFileSync(join(checkout, "c.txt"), "utf8"), /^<<<<<<< /m);
  assert.match(readFileSync(join(checkout, "c.txt"), "utf8"), /^>>>>>>> /m);
});

test("a Task branch behind the base with no commit of its own fast-forwards and reports merged", async (t) => {
  const w = gitWorld(t);
  w.push(BASE, { "a.txt": "a\n" });
  const checkout = checkoutOf(w);
  const e = env(w);
  await ensureCheckout(w.repo, checkout, e);
  await startTaskBranch(checkout, { branch: TASK, storyBase: BASE }, e);
  const moved = w.push(BASE, { "b.txt": "b\n" });
  assert.deepEqual(await mergeStoryBase(checkout, BASE, e), { kind: "merged", sha: moved });
  assert.equal(headOf(w, checkout), moved);
});

test("env passed to git is exactly HOME, PATH, LANG, GIT_TERMINAL_PROMPT (and SSH_AUTH_SOCK when given)", async (t) => {
  const w = gitWorld(t);
  w.push(BASE, { "a.txt": "base\n" });
  const real = process.env.PATH.split(":").find((dir) => existsSync(join(dir, "git")));
  // The git that runs is the one on the person's PATH, not a fixed /usr/bin/git.
  const bin = join(w.root, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "git"), `#!/bin/sh\nexec ${JSON.stringify(join(real, "git"))} "$@"\n`);
  chmodSync(join(bin, "git"), 0o755);
  const pathEnv = `${bin}:${process.env.PATH}`;
  const checkout = checkoutOf(w);

  for (const sock of [undefined, "/tmp/agent.sock"]) {
    const { calls, run } = spy();
    const e = { home: w.home, pathEnv, run, ...(sock ? { sshAuthSock: sock } : {}) };
    rmSync(checkout, { recursive: true, force: true }); // the second round finds a deleted checkout
    await ensureCheckout(w.repo, checkout, e);
    await startTaskBranch(checkout, { branch: TASK, storyBase: BASE }, e);
    writeFileSync(join(checkout, "a.txt"), `work ${sock}\n`);
    const { sha } = await commitAll(checkout, "work", e);
    await pushTaskBranch(checkout, TASK, sha, e);
    w.push(BASE, { [`m-${sock ? 1 : 0}.txt`]: "moved\n" });
    await mergeStoryBase(checkout, BASE, e);

    const subs = new Set(calls.map((call) => subcommand(call.argv)));
    for (const needed of ["worktree", "reset", "clean", "fetch", "ls-remote", "checkout", "add", "commit", "push", "merge"])
      assert.ok(subs.has(needed), `${needed} ran`);
    for (const { exe, argv, options } of calls) {
      assert.equal(exe, join(bin, "git"));
      assert.deepEqual(argv.slice(0, 2), ["-c", "core.hooksPath=/dev/null"]);
      assert.deepEqual(options.env, {
        HOME: w.home,
        PATH: pathEnv,
        LANG: "C",
        GIT_TERMINAL_PROMPT: "0",
        ...(sock ? { SSH_AUTH_SOCK: sock } : {}),
      });
      assert.equal(options.maxBytes, 2 * 1024 * 1024);
      assert.equal(
        options.timeoutMs,
        ["fetch", "ls-remote", "push"].includes(subcommand(argv)) ? 120000 : 30000,
        subcommand(argv),
      );
      // Never the person's repo: git runs in the Office checkout, or in the repo only to add the worktree.
      assert.ok([checkout, w.repo].includes(options.cwd));
      if (options.cwd === w.repo) assert.equal(subcommand(argv), "worktree");
    }
  }
});

test("a failed git command is GIT_FAILED with the first stderr line, at most 160 characters", async (t) => {
  const w = gitWorld(t);
  const checkout = checkoutOf(w);
  const stderr = `fatal: ${"x".repeat(300)}\nsecond line\n`;
  const long = await ensureCheckout(w.repo, checkout, env(w, { run: failing(stderr) })).catch((error) => error);
  assert.equal(long.code, "GIT_FAILED");
  assert.equal(long.message, `fatal: ${"x".repeat(153)}`);
  assert.equal(long.message.length, 160);

  // A push rejection's first line is only the `To <url>` header, so the message names the refusal instead.
  const sha = "a".repeat(40);
  const rejected = failing(
    "To github.example.com:team/be.git\n ! [remote rejected] a -> b (protected branch hook declined)\nerror: failed to push some refs\n",
    { exitCode: 1 },
  );
  await assert.rejects(pushTaskBranch(checkout, TASK, sha, env(w, { run: rejected })), {
    code: "GIT_FAILED",
    message: "! [remote rejected] a -> b (protected branch hook declined)",
  });

  // The header is skipped for a push only: any other command's first line is its message as it is.
  await assert.rejects(mergeStoryBase(checkout, BASE, env(w, { run: failing("To somewhere\nfatal: not a push\n") })), {
    code: "GIT_FAILED",
    message: "To somewhere",
  });

  await assert.rejects(
    pushTaskBranch(checkout, TASK, sha, env(w, { run: failing("", { exitCode: null, timedOut: true, error: "TIMEOUT" }) })),
    { code: "GIT_FAILED", message: /timed out/ },
  );
  await assert.rejects(
    pushTaskBranch(checkout, TASK, sha, env(w, { run: failing("", { exitCode: 1 }) })),
    { code: "GIT_FAILED", message: /exit 1/ },
  );
  await assert.rejects(ensureCheckout(w.repo, checkout, { home: w.home, pathEnv: join(w.root, "no-bin") }), {
    code: "GIT_FAILED",
    message: /git was not found/,
  });
});

test("a merge that fails without conflicts is GIT_FAILED, not a conflict", async (t) => {
  const w = gitWorld(t);
  w.push(BASE, { "a.txt": "a\n" });
  const checkout = checkoutOf(w);
  const e = env(w);
  await ensureCheckout(w.repo, checkout, e);
  await startTaskBranch(checkout, { branch: TASK, storyBase: BASE }, e);
  writeFileSync(join(checkout, "t.txt"), "task\n");
  await commitAll(checkout, "task", e);
  w.push(BASE, { "b.txt": "b\n" });
  const flaky = (exe, argv, options) =>
    subcommand(argv) === "merge"
      ? failing("error: Your local changes would be overwritten by merge:\n\tfoo\n", { exitCode: 1 })()
      : runCommand(exe, argv, options);
  await assert.rejects(mergeStoryBase(checkout, BASE, { ...e, run: flaky }), {
    code: "GIT_FAILED",
    message: "error: Your local changes would be overwritten by merge:",
  });
});

test("inMerge is false for a checkout without a merge and for a folder that is not a checkout", async (t) => {
  const w = gitWorld(t);
  w.push(BASE, { "a.txt": "a\n" });
  const checkout = checkoutOf(w);
  await ensureCheckout(w.repo, checkout, env(w));
  assert.equal(inMerge(checkout), false);
  assert.equal(inMerge(join(w.root, "nowhere")), false);
  assert.equal(inMerge(realpathSync(w.root)), false);
});

test("ensureCheckout recreates a deleted checkout and removes only that checkout's stale registration", async (t) => {
  const w = gitWorld(t);
  const e = env(w);
  // The person's own worktree on a volume that is not mounted: registered, its folder gone.
  const away = join(w.root, "unmounted");
  w.git(w.repo, "worktree", "add", "-q", "--detach", away);
  rmSync(away, { recursive: true });
  const checkout = checkoutOf(w);
  await ensureCheckout(w.repo, checkout, e);

  for (const wipe of [
    () => rmSync(checkout, { recursive: true }), // deleted
    () => {
      rmSync(checkout, { recursive: true });
      mkdirSync(checkout); // or emptied
    },
  ]) {
    wipe();
    await ensureCheckout(w.repo, checkout, e);
    assert.equal(readFileSync(join(checkout, "README.md"), "utf8"), "# origin\n");
    assert.deepEqual(readdirSync(join(w.repo, ".git", "worktrees")).sort(), ["story-checkout", "unmounted"]);
  }
  // The person's entry is still registered (no prune), and the recreated checkout is a normal worktree.
  assert.match(w.git(w.repo, "worktree", "list", "--porcelain"), /unmounted/);
  assert.equal(w.git(checkout, "rev-parse", "--is-inside-work-tree").trim(), "true");
});

test("git is taken only from an absolute PATH entry", async (t) => {
  const w = gitWorld(t);
  const bin = join(w.root, "relative-bin");
  mkdirSync(bin);
  const marker = join(w.root, "ran");
  writeFileSync(join(bin, "git"), `#!/bin/sh\ntouch ${JSON.stringify(marker)}\nexit 1\n`);
  chmodSync(join(bin, "git"), 0o755);
  await assert.rejects(
    ensureCheckout(w.repo, checkoutOf(w), { home: w.home, pathEnv: relative(process.cwd(), bin) }),
    { code: "GIT_FAILED", message: /git was not found/ },
  );
  assert.equal(existsSync(marker), false);
});

test("mergeStoryBase merges a diverged base even when the person's config says merge.ff=only", async (t) => {
  const w = gitWorld(t);
  w.git(w.root, "config", "--global", "merge.ff", "only");
  w.push(BASE, { "a.txt": "a\n" });
  const checkout = checkoutOf(w);
  const e = env(w);
  await ensureCheckout(w.repo, checkout, e);
  await startTaskBranch(checkout, { branch: TASK, storyBase: BASE }, e);
  writeFileSync(join(checkout, "t.txt"), "task\n");
  await commitAll(checkout, "task", e);
  w.push(BASE, { "b.txt": "b\n" });

  const merged = await mergeStoryBase(checkout, BASE, e);
  assert.equal(merged.kind, "merged");
  assert.equal(w.git(checkout, "rev-list", "--parents", "-n1", "HEAD").trim().split(" ").length, 3);
});

test("applyCandidate writes symlink entries, repoints them and swaps them with files without following them", async (t) => {
  const w = gitWorld(t);
  const checkout = join(w.root, "plain");
  mkdirSync(checkout);
  let previous = freezeFiles(w, { "keep.txt": "keep\n" });
  const apply = async (files) => {
    const next = freezeFiles(w, files);
    const result = await applyCandidate(checkout, previous, next);
    previous = next;
    return result;
  };
  const target = (path) => {
    const stat = lstatSync(join(checkout, path), { throwIfNoEntry: false });
    return stat?.isSymbolicLink() ? readlinkSync(join(checkout, path)) : null;
  };
  const files = { "keep.txt": "keep\n", "other.txt": "other\n" };

  assert.deepEqual(await apply({ ...files, link: { link: "keep.txt" } }), { written: 3, deleted: 0 });
  assert.equal(target("link"), "keep.txt");
  assert.deepEqual(await apply({ ...files, link: { link: "keep.txt" } }), { written: 0, deleted: 0 });

  assert.deepEqual(await apply({ ...files, link: { link: "other.txt" } }), { written: 1, deleted: 0 });
  assert.equal(target("link"), "other.txt");

  // A file where a symlink was: the symlink is replaced, never written through to other.txt.
  assert.deepEqual(await apply({ ...files, link: "now a file\n" }), { written: 1, deleted: 0 });
  assert.equal(target("link"), null);
  assert.equal(readFileSync(join(checkout, "link"), "utf8"), "now a file\n");
  assert.equal(readFileSync(join(checkout, "other.txt"), "utf8"), "other\n");

  assert.deepEqual(await apply({ ...files, link: { link: "keep.txt" } }), { written: 1, deleted: 0 });
  assert.equal(target("link"), "keep.txt");

  // Deleting the symlink removes the link, not what it points at.
  assert.deepEqual(await apply(files), { written: 0, deleted: 1 });
  assert.equal(lstatSync(join(checkout, "link"), { throwIfNoEntry: false }), undefined);
  assert.equal(readFileSync(join(checkout, "keep.txt"), "utf8"), "keep\n");
});

test("a conflicted file the candidate deleted counts as resolved", async (t) => {
  const w = gitWorld(t);
  w.push(BASE, { "gone.txt": "base\n", "keep.txt": "keep\n" });
  w.push(TASK, { "gone.txt": "task edit\n" }, BASE);
  w.push(BASE, { "gone.txt": null });
  const checkout = checkoutOf(w);
  const e = env(w);
  await ensureCheckout(w.repo, checkout, e);
  await startTaskBranch(checkout, { branch: TASK, storyBase: BASE }, e);
  assert.deepEqual(await mergeStoryBase(checkout, BASE, e), { kind: "conflict", files: ["gone.txt"] });

  const baseline = baselineOf(w, checkout);
  const tree = treeOf(w, checkout);
  delete tree["gone.txt"];
  await applyCandidate(checkout, baseline, freezeFiles(w, tree));
  const done = await commitAll(checkout, "drop gone.txt", e);
  assert.equal(done.changed, true);
  assert.equal(inMerge(checkout), false);
  assert.equal(existsSync(join(checkout, "gone.txt")), false);
  assert.equal(w.git(checkout, "rev-list", "--parents", "-n1", "HEAD").trim().split(" ").length, 3);
});

test("a conflicted file too large to scan counts as still marked", async (t) => {
  const line = (i) => `${String(i).padStart(5, "0")} ${"x".repeat(1000)}\n`;
  const big = (edit) => Array.from({ length: 9000 }, (_, i) => (i === 4 ? edit : line(i))).join("");
  const w = gitWorld(t);
  w.push(BASE, { "big.txt": big(line(4)) });
  w.push(TASK, { "big.txt": big("task side\n") }, BASE);
  w.push(BASE, { "big.txt": big("base side\n") });
  const checkout = checkoutOf(w);
  const e = env(w);
  await ensureCheckout(w.repo, checkout, e);
  await startTaskBranch(checkout, { branch: TASK, storyBase: BASE }, e);
  assert.deepEqual(await mergeStoryBase(checkout, BASE, e), { kind: "conflict", files: ["big.txt"] });

  // Resolved, as far as anyone can tell, but over 8 MiB: it cannot be checked, so it is not committed.
  writeFileSync(join(checkout, "big.txt"), big("resolved\n"));
  assert.ok(statSync(join(checkout, "big.txt")).size > 8 * 1024 * 1024);
  await assert.rejects(commitAll(checkout, "finish", e), {
    code: "GIT_FAILED",
    message: "Conflict markers may remain in big.txt",
  });
  assert.equal(inMerge(checkout), true);
});

test("an unreadable conflicted file, or one that is no longer a regular file, counts as still marked", { skip: process.getuid?.() === 0 }, async (t) => {
  const { w, checkout, e } = await conflicted(t);
  const file = join(checkout, "conflict.txt");
  const stuck = headOf(w, checkout);
  const refusal = "Conflict markers may remain in conflict.txt"; // from Office's own check, not git's add error

  writeFileSync(file, "resolved\n");
  chmodSync(file, 0o000);
  await assert.rejects(commitAll(checkout, "finish", e), { code: "GIT_FAILED", message: refusal });
  chmodSync(file, 0o644);

  rmSync(file);
  symlinkSync("keep.txt", file);
  await assert.rejects(commitAll(checkout, "finish", e), { code: "GIT_FAILED", message: refusal });
  assert.equal(inMerge(checkout), true);
  assert.equal(headOf(w, checkout), stuck);

  rmSync(file);
  writeFileSync(file, "resolved\n");
  assert.equal((await commitAll(checkout, "finish", e)).changed, true);
  assert.equal(inMerge(checkout), false);
});

/** The checkout's private git dir (a linked worktree's), which holds its FETCH_HEAD and index. */
const worktreeGitDir = (w, checkout) => w.git(checkout, "rev-parse", "--path-format=absolute", "--git-dir").trim();

/** Pushes to the origin a branch `with-links` holding a plain file, an executable, a symlink and a gitlink. */
function pushWithLinks(w) {
  const scratch = join(w.root, "scratch");
  w.git(w.root, "clone", "-q", w.bare, scratch);
  mkdirSync(join(scratch, "bin"));
  writeFileSync(join(scratch, "bin", "run.sh"), "echo run\n");
  chmodSync(join(scratch, "bin", "run.sh"), 0o755);
  symlinkSync("README.md", join(scratch, "link"));
  const initial = w.git(scratch, "rev-parse", "HEAD").trim();
  w.git(scratch, "add", "-A");
  w.git(scratch, "update-index", "--add", "--cacheinfo", `160000,${initial},vendor/sub`);
  w.git(scratch, "commit", "-q", "-m", "links");
  w.git(scratch, "push", "-q", "origin", "HEAD:refs/heads/with-links");
  return w.git(scratch, "rev-parse", "HEAD").trim();
}

test("fetchBaseTip returns the origin's base branch tip into FETCH_HEAD only and adds no remote-tracking ref; a name with '..' is GIT_FAILED before git runs", async (t) => {
  const w = gitWorld(t);
  const tip = w.push("develop", { "web/index.html": "<p>develop</p>\n" });
  const checkout = checkoutOf(w);
  const e = env(w);
  await ensureCheckout(w.repo, checkout, e);
  const before = snapshot(w);

  assert.equal(await fetchBaseTip(checkout, "develop", e), tip);
  assert.equal(w.git(checkout, "rev-parse", "FETCH_HEAD").trim(), tip);
  assert.ok(existsSync(join(worktreeGitDir(w, checkout), "FETCH_HEAD")));
  const after = snapshot(w);
  assert.equal(after.refs, before.refs); // no refs/remotes/origin/develop, no local develop
  assert.doesNotMatch(after.refs, /develop/);
  assert.equal(after.fetchHead, false);
  assert.equal(after.head, before.head);
  assert.equal(after.status, before.status);
  assert.equal(await fetchBaseTip(checkout, "main", e), w.git(w.bare, "rev-parse", "refs/heads/main").trim());

  const { calls, run } = spy();
  for (const name of ["a..b", "", "-x", "--upload-pack=sh", "a b", "/abs", "x/", "x.lock"])
    await assert.rejects(fetchBaseTip(checkout, name, env(w, { run })), { code: "GIT_FAILED" });
  assert.deepEqual(calls, []);
});

test("listTree lists blobs and symlinks with sizes and leaves out gitlinks", async (t) => {
  const w = gitWorld(t);
  const sha = pushWithLinks(w);
  const checkout = checkoutOf(w);
  const { calls, run } = spy();
  const e = env(w, { run });
  await ensureCheckout(w.repo, checkout, e);
  assert.equal(await fetchBaseTip(checkout, "with-links", e), sha);

  assert.deepEqual(await listTree(checkout, sha, e), [
    { path: "README.md", size: Buffer.byteLength("# origin\n"), link: false },
    { path: "bin/run.sh", size: Buffer.byteLength("echo run\n"), link: false },
    { path: "link", size: Buffer.byteLength("README.md"), link: true },
  ]);
  const listing = calls.find((call) => subcommand(call.argv) === "ls-tree");
  assert.equal(listing.options.maxBytes, 16 * 1024 * 1024);
  assert.equal(listing.options.cwd, checkout);
  // Only a full commit id goes to git.
  await assert.rejects(listTree(checkout, "with-links", e), { code: "GIT_FAILED" });
});

test("extractTree writes the tree of a commit into an empty folder through a private index; the checkout's index, HEAD and status stay the same; a folder with files is GIT_FAILED", async (t) => {
  const w = gitWorld(t);
  const sha = pushWithLinks(w);
  const checkout = checkoutOf(w);
  const { calls, run } = spy();
  const e = env(w, { run });
  await ensureCheckout(w.repo, checkout, e);
  await fetchBaseTip(checkout, "with-links", e);
  // The checkout holds a staged change and an untracked file that must survive as they are.
  writeFileSync(join(checkout, "README.md"), "staged\n");
  w.git(checkout, "add", "README.md");
  writeFileSync(join(checkout, "loose.txt"), "untracked\n");
  const index = join(worktreeGitDir(w, checkout), "index");
  const state = () => ({
    head: headOf(w, checkout),
    status: w.git(checkout, "status", "--porcelain", "--untracked-files=all"),
    index: readFileSync(index).toString("hex"),
  });
  const before = state();
  const person = snapshot(w);
  const parent = join(w.root, "plan", "tree");
  mkdirSync(parent, { recursive: true });
  const target = join(parent, "app-be");
  calls.length = 0;

  await extractTree(checkout, sha, target, e);

  assert.equal(readFileSync(join(target, "README.md"), "utf8"), "# origin\n");
  assert.equal(readFileSync(join(target, "bin", "run.sh"), "utf8"), "echo run\n");
  assert.notEqual(statSync(join(target, "bin", "run.sh")).mode & 0o111, 0);
  assert.equal(readlinkSync(join(target, "link")), "README.md");
  assert.equal(existsSync(join(target, "vendor", "sub", "README.md")), false);
  assert.equal(existsSync(join(target, ".git")), false);
  assert.deepEqual(readdirSync(parent), ["app-be"]); // the private index is gone
  assert.deepEqual(state(), before);
  assertRepoUntouched(w, person);
  const indexed = calls.filter((call) => ["read-tree", "checkout-index"].includes(subcommand(call.argv)));
  assert.deepEqual(indexed.map((call) => subcommand(call.argv)), ["read-tree", "checkout-index"]);
  const privateIndex = indexed[0].options.env.GIT_INDEX_FILE;
  assert.equal(dirname(privateIndex), parent);
  assert.notEqual(privateIndex, index);
  assert.equal(indexed[1].options.env.GIT_INDEX_FILE, privateIndex);
  for (const call of calls.filter((call) => !indexed.includes(call)))
    assert.equal(call.options.env.GIT_INDEX_FILE, undefined);

  calls.length = 0;
  await assert.rejects(extractTree(checkout, sha, target, e), { code: "GIT_FAILED" });
  await assert.rejects(extractTree(checkout, "with-links", join(parent, "other"), e), { code: "GIT_FAILED" });
  assert.deepEqual(calls, []);
});

test("extractTree writes a link as a link even when the person's git config says core.symlinks=false", async (t) => {
  const w = gitWorld(t);
  const sha = pushWithLinks(w);
  w.git(w.root, "config", "--global", "core.symlinks", "false");
  const checkout = checkoutOf(w);
  const e = env(w);
  await ensureCheckout(w.repo, checkout, e);
  await fetchBaseTip(checkout, "with-links", e);
  const target = join(w.root, "plan", "tree", "app-be");
  mkdirSync(dirname(target), { recursive: true });

  await extractTree(checkout, sha, target, e);

  assert.equal(lstatSync(join(target, "link")).isSymbolicLink(), true);
  assert.equal(readlinkSync(join(target, "link")), "README.md");
});

// Task 8: the second write to a remote, a Story base at the commit the plan recorded.
const STORY_BASE = "feature/story-7/base";
const BASE_EXISTS = `레포에 ${STORY_BASE}가 이미 다른 커밋으로 있습니다. 그 브랜치를 확인한 뒤 다시 시도하세요.`;
const refsOf = (w) => w.git(w.bare, "for-each-ref").split("\n").filter(Boolean);
const gitSteps = (calls) => calls.map((call) => subcommand(call.argv));

test("pushStoryBase creates feature/story-<N>/base at the commit and the bare origin shows it; the same commit already there is exists; another commit there is BASE_EXISTS and nothing is pushed", async (t) => {
  const w = gitWorld(t);
  const main = w.git(w.bare, "rev-parse", "refs/heads/main").trim();
  const develop = w.push("develop", { "web/index.html": "<p>develop</p>\n" });
  const checkout = checkoutOf(w);
  const e = env(w);
  await ensureCheckout(w.repo, checkout, e);
  assert.equal(await fetchBaseTip(checkout, "develop", e), develop);
  const before = refsOf(w);
  const repoBefore = snapshot(w);
  const made = spy();

  assert.equal(await pushStoryBase(checkout, STORY_BASE, develop, { ...e, run: made.run }), "created");
  assert.equal(w.git(w.bare, "rev-parse", `refs/heads/${STORY_BASE}`).trim(), develop);
  const after = refsOf(w);
  assert.deepEqual(after.filter((line) => !before.includes(line)), [`${develop} commit\trefs/heads/${STORY_BASE}`]);
  assert.deepEqual(before.filter((line) => !after.includes(line)), []);
  assert.deepEqual(gitSteps(made.calls), ["ls-remote", "push"]);
  const { argv } = made.calls[1];
  assert.deepEqual(argv.slice(-3), ["push", "origin", `${develop}:refs/heads/${STORY_BASE}`]);
  assert.equal(argv.some((arg) => arg === "-f" || arg.startsWith("--force") || arg.startsWith("+")), false);
  assertRepoUntouched(w, repoBefore);

  // The same commit already there (an earlier attempt made it): nothing is pushed.
  const again = spy();
  assert.equal(await pushStoryBase(checkout, STORY_BASE, develop, { ...e, run: again.run }), "exists");
  assert.deepEqual(gitSteps(again.calls), ["ls-remote"]);

  // Another commit there: the Story base is not moved, whatever made it.
  const other = spy();
  await assert.rejects(pushStoryBase(checkout, STORY_BASE, main, { ...e, run: other.run }), {
    code: "BASE_EXISTS",
    message: BASE_EXISTS,
  });
  assert.deepEqual(gitSteps(other.calls), ["ls-remote"]);
  assert.equal(w.git(w.bare, "rev-parse", `refs/heads/${STORY_BASE}`).trim(), develop);
  assert.deepEqual(refsOf(w), after);
});

test("pushStoryBase refuses main, a task branch, a plus sign and a short sha with PUSH_REFUSED before git runs; the person's push.followTags sends no tag along", async (t) => {
  const w = gitWorld(t);
  const sha = w.git(w.bare, "rev-parse", "refs/heads/main").trim();
  const refs = w.git(w.bare, "for-each-ref");
  const { calls, run } = spy();
  const e = env(w, { run });
  const checkout = checkoutOf(w);

  for (const branch of [
    "main",
    "develop",
    TASK,
    `+${STORY_BASE}`,
    `${STORY_BASE}:refs/heads/main`,
    `refs/heads/${STORY_BASE}`,
    ` ${STORY_BASE}`,
    `${STORY_BASE}\n`,
    `${STORY_BASE}/extra`,
    "feature/story-x/base",
    "feature/story-/base",
    "feature/story-7/base/",
    "",
  ])
    await assert.rejects(pushStoryBase(checkout, branch, sha, e), { code: "PUSH_REFUSED" }, JSON.stringify(branch));
  for (const bad of ["HEAD", "main", `${sha}:refs/heads/main`, `+${sha}`, sha.slice(0, 7), `${sha}\n`, ""])
    await assert.rejects(pushStoryBase(checkout, STORY_BASE, bad, e), { code: "PUSH_REFUSED" }, JSON.stringify(bad));
  assert.deepEqual(calls, []);
  assert.equal(w.git(w.bare, "for-each-ref"), refs);
  // The Task branch guard is not loosened by the Story base's: a Story base is still not a Task branch.
  await assert.rejects(pushTaskBranch(checkout, STORY_BASE, sha, e), { code: "PUSH_REFUSED" });

  w.git(w.root, "config", "--global", "push.followTags", "true");
  const tip = w.push("develop", { "a.txt": "develop\n" });
  const real = env(w);
  await ensureCheckout(w.repo, checkoutOf(w), real);
  await fetchBaseTip(checkoutOf(w), "develop", real);
  w.git(checkoutOf(w), "tag", "-a", "v-base", "-m", "a tag the person made", tip);
  assert.equal(await pushStoryBase(checkoutOf(w), STORY_BASE, tip, real), "created");
  assert.equal(w.git(w.bare, "rev-parse", `refs/heads/${STORY_BASE}`).trim(), tip);
  assert.equal(w.git(w.bare, "for-each-ref", "refs/tags"), "");
});

test("a push the origin refuses is judged again by ls-remote: the same commit made meanwhile is exists, another commit is BASE_EXISTS, none is GIT_FAILED with git's line", async (t) => {
  const w = gitWorld(t);
  const main = w.git(w.bare, "rev-parse", "refs/heads/main").trim();
  const develop = w.push("develop", { "web/index.html": "<p>develop</p>\n" });
  const checkout = checkoutOf(w);
  const e = env(w);
  await ensureCheckout(w.repo, checkout, e);
  await fetchBaseTip(checkout, "develop", e);
  /** A git whose push is refused, after `meanwhile` (another push landing first) has run. */
  const refusedPush = (meanwhile) => (exe, argv, options) => {
    if (subcommand(argv) !== "push") return runCommand(exe, argv, options);
    meanwhile();
    return {
      exitCode: 1,
      signal: null,
      stdout: "",
      stderr: `To ${w.bare}\n ! [remote rejected] ${develop} -> ${STORY_BASE} (pre-receive hook declined)\nerror: failed to push some refs\n`,
      timedOut: false,
      error: null,
    };
  };
  const setRef = (sha) => () => w.git(w.bare, "update-ref", `refs/heads/${STORY_BASE}`, sha);

  assert.equal(await pushStoryBase(checkout, STORY_BASE, develop, env(w, { run: refusedPush(setRef(develop)) })), "exists");
  w.git(w.bare, "update-ref", "-d", `refs/heads/${STORY_BASE}`);
  await assert.rejects(pushStoryBase(checkout, STORY_BASE, develop, env(w, { run: refusedPush(setRef(main)) })), {
    code: "BASE_EXISTS",
    message: BASE_EXISTS,
  });
  w.git(w.bare, "update-ref", "-d", `refs/heads/${STORY_BASE}`);
  await assert.rejects(pushStoryBase(checkout, STORY_BASE, develop, env(w, { run: refusedPush(() => {}) })), {
    code: "GIT_FAILED",
    message: `! [remote rejected] ${develop} -> ${STORY_BASE} (pre-receive hook declined)`,
  });
  assert.equal(w.git(w.bare, "for-each-ref", `refs/heads/${STORY_BASE}`), "");
  // The second look cannot reach origin: the push's own refusal is what the person sees.
  let lists = 0;
  const lostAfterPush = (exe, argv, options) => {
    if (subcommand(argv) === "ls-remote" && ++lists > 1) return failing("fatal: unable to access origin")();
    return refusedPush(() => {})(exe, argv, options);
  };
  await assert.rejects(pushStoryBase(checkout, STORY_BASE, develop, env(w, { run: lostAfterPush })), {
    code: "GIT_FAILED",
    message: `! [remote rejected] ${develop} -> ${STORY_BASE} (pre-receive hook declined)`,
  });
  assert.equal(lists, 2);
});

// D50: a verified commit goes to dev only through its own branch (never the Story base), and a merged one is reverted
// on a branch of its own; people review and merge both.
const toDev = (sha) => `feature/story-1/to-dev-${sha.slice(0, 12)}`;
const revertDev = (sha) => `feature/story-1/revert-dev-${sha.slice(0, 12)}`;

test("pushDevBranch pushes a verified commit of the Story base to its to-dev branch once; the Story base stays (D50)", async (t) => {
  const w = gitWorld(t);
  const verified = w.push(BASE, { "story.txt": "story\n" });
  const devTip = w.push("dev", { "dev.txt": "dev\n" });
  const checkout = checkoutOf(w);
  const e = env(w);
  await ensureCheckout(w.repo, checkout, e);
  assert.equal(await pushDevBranch(checkout, { storyBase: BASE, branch: toDev(verified), sha: verified }, e), "pushed");
  assert.equal(w.git(w.bare, "rev-parse", `refs/heads/${toDev(verified)}`).trim(), verified);
  assert.equal(w.git(w.bare, "rev-parse", `refs/heads/${BASE}`).trim(), verified, "the Story base is not written");
  assert.equal(w.git(w.bare, "rev-parse", "refs/heads/dev").trim(), devTip, "nor dev");
  // A person resolved a conflict on the branch: it moved, and the Office leaves it.
  const other = join(w.root, "other");
  w.git(w.root, "clone", "-q", w.bare, other);
  w.git(other, "checkout", "-q", toDev(verified));
  writeFileSync(join(other, "fix.txt"), "resolved\n");
  w.git(other, "add", "fix.txt");
  w.git(other, "commit", "-q", "-m", "resolve");
  w.git(other, "push", "-q", "origin", toDev(verified));
  const moved = w.git(other, "rev-parse", "HEAD").trim();
  assert.equal(await pushDevBranch(checkout, { storyBase: BASE, branch: toDev(verified), sha: verified }, e), "exists");
  assert.equal(w.git(w.bare, "rev-parse", `refs/heads/${toDev(verified)}`).trim(), moved);
  await assert.rejects(pushDevBranch(checkout, { storyBase: BASE, branch: toDev(devTip), sha: devTip }, e), { code: "GIT_FAILED", message: /Story base/ }, "a commit not on the Story base");
  for (const branch of [BASE, TASK, "dev", "feature/story-1/to-dev-xyz", revertDev(verified)])
    await assert.rejects(pushDevBranch(checkout, { storyBase: BASE, branch, sha: verified }, e), { code: "PUSH_REFUSED" }, branch);
  await assert.rejects(pushDevBranch(checkout, { storyBase: BASE, branch: toDev(verified), sha: "abc" }, e), { code: "PUSH_REFUSED" });
});

/** dev with the to-dev branch merged into it the way GitHub merges a PR (`--no-ff`, or squashed), pushed. */
function mergeIntoDev(w, branch, how = "merge") {
  const other = join(w.root, `merge-${how}`);
  w.git(w.root, "clone", "-q", w.bare, other);
  w.git(other, "checkout", "-q", "dev");
  if (how === "merge") w.git(other, "merge", "-q", "--no-ff", "-m", "Merge PR", `origin/${branch}`);
  else {
    w.git(other, "merge", "-q", "--squash", `origin/${branch}`);
    w.git(other, "commit", "-q", "-m", "Squashed PR");
  }
  w.git(other, "push", "-q", "origin", "dev");
  return { other, sha: w.git(other, "rev-parse", "HEAD").trim() };
}

test("revertDevMerge reverts a merged dev PR on its own branch from dev, once (D50)", async (t) => {
  const w = gitWorld(t);
  w.push("dev", { "dev.txt": "dev\n" });
  const verified = w.push(BASE, { "story.txt": "story\n" });
  const checkout = checkoutOf(w);
  const e = env(w);
  await ensureCheckout(w.repo, checkout, e);
  await pushDevBranch(checkout, { storyBase: BASE, branch: toDev(verified), sha: verified }, e);
  const { sha: mergeCommit } = mergeIntoDev(w, toDev(verified));
  const task = { devBranch: "dev", merges: [{ commit: mergeCommit, head: verified }], branch: revertDev(mergeCommit), repo: w.repo };
  const done = await revertDevMerge(checkout, task, e);
  assert.equal(done.kind, "pushed");
  assert.equal(w.git(w.bare, "rev-parse", `refs/heads/${revertDev(mergeCommit)}`).trim(), done.head);
  assert.equal(w.git(w.bare, "rev-parse", `${done.head}^`).trim(), mergeCommit, "on dev's tip");
  assert.throws(() => w.git(w.bare, "cat-file", "-e", `${done.head}:story.txt`), "the Story's change is reverted");
  assert.equal(w.git(w.bare, "show", `${done.head}:dev.txt`), "dev\n", "dev's own work stays");
  assert.equal(w.git(w.bare, "rev-parse", "refs/heads/dev").trim(), mergeCommit, "dev itself is not written");
  assert.deepEqual(await revertDevMerge(checkout, task, e), { kind: "exists" });
});

test("revertDevMerge reverts every dev merge of the Story, newest first, so an earlier round's change leaves dev too (D50, review 1 I1)", async (t) => {
  const w = gitWorld(t);
  w.push("dev", { "dev.txt": "dev\n" });
  const a = w.push(BASE, { "a.txt": "a\n" });
  const checkout = checkoutOf(w);
  const e = env(w);
  await ensureCheckout(w.repo, checkout, e);
  await pushDevBranch(checkout, { storyBase: BASE, branch: toDev(a), sha: a }, e);
  const { sha: m1 } = mergeIntoDev(w, toDev(a));
  const b = w.push(BASE, { "b.txt": "b\n" });
  await pushDevBranch(checkout, { storyBase: BASE, branch: toDev(b), sha: b }, e);
  const other = join(w.root, "second");
  w.git(w.root, "clone", "-q", w.bare, other);
  w.git(other, "checkout", "-q", "dev");
  w.git(other, "merge", "-q", "--no-ff", "-m", "Merge PR 2", `origin/${toDev(b)}`);
  w.git(other, "push", "-q", "origin", "dev");
  const m2 = w.git(other, "rev-parse", "HEAD").trim();
  void m1;
  const done = await revertDevMerge(checkout, { devBranch: "dev", merges: [{ commit: m2, head: b }, { commit: m1, head: a }], branch: revertDev(m2), repo: w.repo }, e);
  assert.equal(done.kind, "pushed");
  for (const file of ["a.txt", "b.txt"]) assert.throws(() => w.git(w.bare, "cat-file", "-e", `${done.head}:${file}`), file);
  assert.equal(w.git(w.bare, "show", `${done.head}:dev.txt`), "dev\n");
});

test("revertDevMerge refuses a squashed or rebased dev PR, which may be only part of the PR, and pushes nothing (D50, review 1 I3)", async (t) => {
  const s = gitWorld(t);
  s.push("dev", { "dev.txt": "dev\n" });
  const v = s.push(BASE, { "story.txt": "story\n" });
  const checkout = checkoutOf(s);
  await ensureCheckout(s.repo, checkout, env(s));
  await pushDevBranch(checkout, { storyBase: BASE, branch: toDev(v), sha: v }, env(s));
  const { sha: squash } = mergeIntoDev(s, toDev(v), "squash");
  assert.deepEqual(await revertDevMerge(checkout, { devBranch: "dev", merges: [{ commit: squash, head: v }], branch: revertDev(squash), repo: s.repo }, env(s)), { kind: "unsupported", commit: squash });
  assert.equal(s.git(s.bare, "ls-remote", "--heads", s.bare, revertDev(squash)).trim(), "", "nothing pushed");
});

test("revertDevMerge refuses a two-parent commit whose second parent is not the PR's head, such as a fast-forward onto a merge (D50, review 2 I-B)", async (t) => {
  const w = gitWorld(t);
  w.push("dev", { "dev.txt": "dev\n" });
  const verified = w.push(BASE, { "story.txt": "story\n" });
  const checkout = checkoutOf(w);
  const e = env(w);
  await ensureCheckout(w.repo, checkout, e);
  await pushDevBranch(checkout, { storyBase: BASE, branch: toDev(verified), sha: verified }, e);
  const { sha: mergeCommit } = mergeIntoDev(w, toDev(verified));
  const devBefore = w.git(w.bare, "rev-parse", `${mergeCommit}^1`).trim();
  // The PR side is the first parent here, as when dev fast-forwards to a commit that is itself a merge.
  assert.deepEqual(
    await revertDevMerge(checkout, { devBranch: "dev", merges: [{ commit: mergeCommit, head: devBefore }], branch: revertDev(mergeCommit), repo: w.repo }, e),
    { kind: "unsupported", commit: mergeCommit },
  );
  assert.equal(w.git(w.bare, "ls-remote", "--heads", w.bare, revertDev(mergeCommit)).trim(), "", "nothing pushed");
});

test("revertDevMerge: a revert that conflicts leaves the checkout clean and pushes nothing; a merge not in dev is missing (D50)", async (t) => {
  const w = gitWorld(t);
  w.push("dev", { "dev.txt": "dev\n" });
  const verified = w.push(BASE, { "story.txt": "story\n" });
  const checkout = checkoutOf(w);
  const e = env(w);
  await ensureCheckout(w.repo, checkout, e);
  await pushDevBranch(checkout, { storyBase: BASE, branch: toDev(verified), sha: verified }, e);
  const { other, sha: mergeCommit } = mergeIntoDev(w, toDev(verified));
  // dev changed the same lines after the merge.
  writeFileSync(join(other, "story.txt"), "changed on dev\n");
  w.git(other, "commit", "-q", "-am", "dev edit");
  w.git(other, "push", "-q", "origin", "dev");
  const task = { devBranch: "dev", merges: [{ commit: mergeCommit, head: verified }], branch: revertDev(mergeCommit), repo: w.repo };
  assert.deepEqual(await revertDevMerge(checkout, task, e), { kind: "conflict", files: ["story.txt"] });
  assert.equal(w.git(checkout, "status", "--porcelain").trim(), "", "clean");
  assert.equal(w.git(w.bare, "ls-remote", "--heads", w.bare, revertDev(mergeCommit)).trim(), "", "nothing pushed");
  assert.deepEqual(await revertDevMerge(checkout, { ...task, merges: [{ commit: "0".repeat(40), head: verified }], branch: revertDev("0".repeat(12)) }, e), { kind: "missing" }, "a commit git does not know");
  const notInDev = w.push("main", { "m.txt": "m\n" });
  assert.deepEqual(await revertDevMerge(checkout, { ...task, merges: [{ commit: notInDev, head: verified }], branch: revertDev(notInDev) }, e), { kind: "missing" });
  await assert.rejects(revertDevMerge(checkout, { ...task, branch: toDev(mergeCommit) }, e), { code: "PUSH_REFUSED" });
  await assert.rejects(revertDevMerge(checkout, { ...task, devBranch: BASE }, e), { code: "GIT_FAILED" });
  await assert.rejects(revertDevMerge(checkout, { ...task, merges: [] }, e), { code: "GIT_FAILED" });
});

test("revertDevMerge: a revert git cannot commit (a signing hook fails) is a GIT_FAILED, and the checkout is not left mid-revert (D50, review 2 M-B)", async (t) => {
  const w = gitWorld(t);
  w.push("dev", { "dev.txt": "dev\n" });
  const verified = w.push(BASE, { "story.txt": "story\n" });
  const checkout = checkoutOf(w);
  const e = env(w);
  await ensureCheckout(w.repo, checkout, e);
  await pushDevBranch(checkout, { storyBase: BASE, branch: toDev(verified), sha: verified }, e);
  const { sha: mergeCommit } = mergeIntoDev(w, toDev(verified));
  // A signing program that always fails makes `git revert` stop with exit 128 after staging its change.
  writeFileSync(join(w.home, ".gitconfig"), `${readFileSync(join(w.home, ".gitconfig"), "utf8")}[commit]\n\tgpgsign = true\n[gpg]\n\tprogram = /usr/bin/false\n`);
  const task = { devBranch: "dev", merges: [{ commit: mergeCommit, head: verified }], branch: revertDev(mergeCommit), repo: w.repo };
  await assert.rejects(revertDevMerge(checkout, task, e), { code: "GIT_FAILED" });
  assert.equal(w.git(checkout, "status", "--porcelain").trim(), "", "clean");
  assert.equal(inMerge(checkout), false);
  assert.equal(w.git(w.bare, "ls-remote", "--heads", w.bare, revertDev(mergeCommit)).trim(), "", "nothing pushed");
});

test("revertDevMerge: a merge a person already reverted on dev is missing, and the checkout is left clean (D50, review 1 M5)", async (t) => {
  const w = gitWorld(t);
  w.push("dev", { "dev.txt": "dev\n" });
  const verified = w.push(BASE, { "story.txt": "story\n" });
  const checkout = checkoutOf(w);
  const e = env(w);
  await ensureCheckout(w.repo, checkout, e);
  await pushDevBranch(checkout, { storyBase: BASE, branch: toDev(verified), sha: verified }, e);
  const { other, sha: mergeCommit } = mergeIntoDev(w, toDev(verified));
  w.git(other, "revert", "--no-edit", "-m", "1", mergeCommit);
  w.git(other, "push", "-q", "origin", "dev");
  const task = { devBranch: "dev", merges: [{ commit: mergeCommit, head: verified }], branch: revertDev(mergeCommit), repo: w.repo };
  assert.deepEqual(await revertDevMerge(checkout, task, e), { kind: "missing" });
  assert.equal(w.git(checkout, "status", "--porcelain").trim(), "", "clean");
  assert.equal(w.git(w.bare, "ls-remote", "--heads", w.bare, revertDev(mergeCommit)).trim(), "", "nothing pushed");
});
