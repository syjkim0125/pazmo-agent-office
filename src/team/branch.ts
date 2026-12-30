import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  rmSync,
  rmdirSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import type { Stats } from "node:fs";
import { randomUUID } from "node:crypto";
import { basename, dirname, join, resolve } from "node:path";
import { OfficeError, fail } from "../cli/project.ts";
import { digest, readStable, verifyCandidate } from "../core/candidates.ts";
import type { Candidate, CandidateEntry } from "../core/candidates.ts";
import { runCommand } from "../runners/command.ts";
import { toolContainerEnv } from "../runtime/container.ts";
import type { CommandResult } from "../runners/command.ts";
import { findOnPath } from "./gh.ts";

/** Host-side git for a Story Task, run with the person's own HOME and PATH so their credential helper
 * and ssh agent work. `run` is injectable for tests. */
export type GitEnv = {
  home: string;
  pathEnv: string;
  sshAuthSock?: string;
  run?: typeof runCommand;
};

/** The folder of the Office's own checkout of a repo, in the repo's data directory (`<repo dataDir>/story-checkout`).
 * `startTaskBranch` resets only a folder of this name. */
export const STORY_CHECKOUT = "story-checkout";
const REMOTE_TIMEOUT_MS = 120000;
const LOCAL_TIMEOUT_MS = 30000;
/** A whole repo comes down in one clone; ten minutes, not the two of a fetch. */
const CLONE_TIMEOUT_MS = 600000;
const MAX_BYTES = 2 * 1024 * 1024;
/** A whole tree's listing (`listTree`): about 150000 paths. */
const TREE_LISTING_BYTES = 16 * 1024 * 1024;
const MESSAGE_MAX = 160;
const TASK_BRANCH = /^feature\/story-\d+\/task-\d+$/;
const STORY_BASE = /^feature\/story-\d+\/base$/;
const OBJECT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const PLAIN_REF = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;
// A conflict marker line the way git's own `diff --check` reads it.
const CONFLICT_MARKER = /^(?:<{7}|>{7})(?: |$)/m;
const MAX_SCAN_BYTES = 8 * 1024 * 1024;
// `.pazmo-office` ignores itself, but a commit must not depend on that file being there.
const PATHSPEC = [".", ":(exclude).pazmo-office"];

/** What git says when it has no author or committer for a commit (no user.name or user.email it can use). */
const NO_AUTHOR = /Author identity unknown|Committer identity unknown|Please tell me who you are|unable to auto-detect email address|empty ident name/i;
/** The reason a commit, merge or revert without one gives instead (D29): what the person does about it. */
export const NO_AUTHOR_REASON =
  "커밋 작성자(git user.name·user.email)가 없어 커밋하지 못했습니다. Mac에서 git config --global user.name과 user.email을 정한 뒤 설치 명령을 다시 실행하세요.";

/** What git says when an https clone or fetch had no credentials it could use (prompts are off). */
export const CREDENTIALS_REFUSED = /terminal prompts disabled|Authentication failed/i;

/** The first line that says what went wrong, at most 160 characters. A rejected push opens with a
 * `To <url>` header, so for a push the refusal is the line after it. A clone opens with `Cloning into`;
 * its credential refusal, when there is one, may follow a `remote:` line and is the line that matters. */
function reason(text: string, command?: string): string {
  if (NO_AUTHOR.test(text)) return NO_AUTHOR_REASON;
  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const first =
    command === "push"
      ? lines.find((line) => !/^To \S/.test(line))
      : command === "clone"
        ? (lines.find((line) => CREDENTIALS_REFUSED.test(line)) ?? lines.find((line) => !/^Cloning into /.test(line)))
        : lines[0];
  return (first ?? lines[0] ?? "").slice(0, MESSAGE_MAX);
}

/** `indexFile` points git at a private index (`GIT_INDEX_FILE`); `maxBytes` raises the output bound. Neither has a
 * default value: a command without them runs exactly as before. */
type GitOptions = {
  remote?: boolean;
  ok?: number[];
  config?: string[];
  timeoutMs?: number;
  indexFile?: string;
  maxBytes?: number;
};

/** One git command. Hooks are always off; anything but an exit status in `ok` is `GIT_FAILED`. */
async function git(
  cwd: string,
  argv: string[],
  env: GitEnv,
  o: GitOptions = {},
): Promise<CommandResult> {
  const exe = findOnPath(env.pathEnv, "git");
  if (!exe) return fail("GIT_FAILED", "git was not found on PATH.");
  const config = ["core.hooksPath=/dev/null", ...(o.config ?? [])];
  const result = await (env.run ?? runCommand)(
    exe,
    [...config.flatMap((setting) => ["-c", setting]), ...argv],
    {
      cwd,
      timeoutMs: o.timeoutMs ?? (o.remote ? REMOTE_TIMEOUT_MS : LOCAL_TIMEOUT_MS),
      maxBytes: o.maxBytes ?? MAX_BYTES,
      env: {
        HOME: env.home,
        PATH: env.pathEnv,
        LANG: "C",
        GIT_TERMINAL_PROMPT: "0",
        ...toolContainerEnv(),
        ...(env.sshAuthSock ? { SSH_AUTH_SOCK: env.sshAuthSock } : {}),
        ...(o.indexFile ? { GIT_INDEX_FILE: o.indexFile } : {}),
      },
    },
  );
  const what = `git ${argv[0]}`;
  if (result.timedOut) return fail("GIT_FAILED", `${what} timed out.`);
  if (result.error)
    return fail("GIT_FAILED", `${what} could not finish (${result.error}).`);
  if (result.exitCode === null || !(o.ok ?? [0]).includes(result.exitCode))
    return fail(
      "GIT_FAILED",
      reason(result.stderr, argv[0]) ||
        `${what} failed (exit ${result.exitCode ?? result.signal}).`,
    );
  return result;
}

/** Clones `url` into `target` (a folder that does not exist yet), from `target`'s parent folder. Submodules are not
 * fetched: they would reach other hosts with the person's credentials. */
export async function cloneRepo(url: string, target: string, env: GitEnv): Promise<void> {
  await git(dirname(target), ["clone", "--no-recurse-submodules", "--", url, target], env, {
    timeoutMs: CLONE_TIMEOUT_MS,
  });
}

/** The origin of the repo at `dir` exactly as its config holds it (`remote get-url` would apply the person's
 * insteadOf rules, which differ from person to person); null when it has none. */
export async function originUrl(dir: string, env: GitEnv): Promise<string | null> {
  const result = await git(dir, ["config", "--get", "remote.origin.url"], env, { ok: [0, 1] });
  return result.exitCode === 0 ? result.stdout.trim() : null;
}

function checkBranch(branch: string): void {
  if (!TASK_BRANCH.test(branch))
    fail("GIT_FAILED", "A Task branch must be feature/story-<N>/task-<M>.");
}
// The Story base goes to git as a ref name, so it must not look like an option or a revision range.
function checkBase(base: string, what = "The Story base"): void {
  if (!PLAIN_REF.test(base) || /\.\.|\/\/|\/$|\.$|\.lock(\/|$)/.test(base))
    fail("GIT_FAILED", `${what} is not a plain branch name.`);
}

const headOf = async (checkout: string, env: GitEnv): Promise<string> =>
  (await git(checkout, ["rev-parse", "--verify", "HEAD^{commit}"], env)).stdout.trim();

/** Fetches one branch of origin into FETCH_HEAD only (a per-worktree file), so it adds no remote-tracking
 * ref to the registered repo, and returns its tip. */
async function fetchTip(checkout: string, branch: string, env: GitEnv): Promise<string> {
  await git(
    checkout,
    ["fetch", "--no-tags", "--no-recurse-submodules", "--refmap=", "origin", `refs/heads/${branch}`],
    env,
    { remote: true },
  );
  return (await git(checkout, ["rev-parse", "--verify", "FETCH_HEAD^{commit}"], env)).stdout.trim();
}

/** The tip of a project's base branch on origin, fetched the same way: into FETCH_HEAD only, no remote-tracking ref. */
export async function fetchBaseTip(checkout: string, baseBranch: string, env: GitEnv): Promise<string> {
  checkBase(baseBranch, "The base branch");
  return fetchTip(checkout, baseBranch, env);
}

function checkObject(sha: string): void {
  if (!OBJECT_ID.test(sha)) fail("GIT_FAILED", "A tree is read only by its full commit id.");
}

/** Every file of a commit's tree with its size: blobs and symlinks (`link`), never gitlinks (a submodule is another
 * repo's reference, not a file here). Paths come raw (`-z`), relative to the repo's top. */
export async function listTree(
  checkout: string,
  sha: string,
  env: GitEnv,
): Promise<{ path: string; size: number; link: boolean }[]> {
  checkObject(sha);
  const listing = await git(checkout, ["ls-tree", "-r", "-z", "-l", "--full-tree", sha], env, {
    maxBytes: TREE_LISTING_BYTES,
  });
  const entries: { path: string; size: number; link: boolean }[] = [];
  for (const record of listing.stdout.split("\0")) {
    if (!record) continue;
    const tab = record.indexOf("\t");
    const [mode, type, , size] = record.slice(0, tab).split(/ +/);
    if (type === "commit") continue;
    if (tab < 1 || type !== "blob" || !/^\d+$/.test(size ?? ""))
      fail("GIT_FAILED", "git ls-tree printed an entry that could not be read.");
    entries.push({ path: record.slice(tab + 1), size: Number(size), link: mode === "120000" });
  }
  return entries;
}

/** Writes the tree of commit `sha` into `target` (missing or empty) through a private index next to it, which is
 * removed afterwards. The checkout's own index, HEAD and files are not touched. */
export async function extractTree(checkout: string, sha: string, target: string, env: GitEnv): Promise<void> {
  checkObject(sha);
  const folder = resolve(target);
  let present: string[] = [];
  try {
    present = readdirSync(folder);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT")
      fail("GIT_FAILED", "The folder to extract a tree into is not a folder that can be read.");
  }
  if (present.length) fail("GIT_FAILED", "The folder to extract a tree into is not empty.");
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const indexFile = join(dirname(folder), `.index-${randomUUID()}`);
  try {
    await git(checkout, ["read-tree", sha], env, { indexFile });
    // A link stays a link whatever the person's config says, so a reader sees what the repo holds.
    await git(checkout, ["checkout-index", "-a", "-f", `--prefix=${folder}/`], env, {
      indexFile,
      config: ["core.symlinks=true"],
    });
  } finally {
    rmSync(indexFile, { force: true });
    rmSync(`${indexFile}.lock`, { force: true });
  }
}

/**
 * A repo of its own at `target` (missing or empty) holding only `ref` of `url` (a branch's full ref or a commit id),
 * fetched into FETCH_HEAD with the person's credentials; returns that commit. For a kit session (hub-story-runs-on-kit
 * T6): Office runs git here only before the kit has touched the folder.
 */
export async function fetchInto(target: string, url: string, ref: string, env: GitEnv): Promise<string> {
  if (!/^(?:refs\/heads\/[A-Za-z0-9][A-Za-z0-9._/-]*|[0-9a-f]{40})$/.test(ref) || /\.\.|\/\/|\/$|\.lock(\/|$)/.test(ref))
    fail("GIT_FAILED", "Only a branch's full ref or a full commit id is fetched.");
  if (!/^(?:https:\/\/|file:\/\/\/)[^\s]+$/.test(url)) fail("GIT_FAILED", "A repo is fetched only from an https or file URL.");
  const folder = resolve(target);
  let present: string[] = [];
  try {
    present = readdirSync(folder);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT")
      fail("GIT_FAILED", "The folder to fetch into is not a folder that can be read.");
  }
  if (present.length) fail("GIT_FAILED", "The folder to fetch into is not empty.");
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  await git(folder, ["init", "-q"], env);
  await git(folder, ["fetch", "--no-tags", "--no-recurse-submodules", "--refmap=", "--", url, ref], env, {
    remote: true,
    timeoutMs: CLONE_TIMEOUT_MS,
  });
  return (await git(folder, ["rev-parse", "--verify", "FETCH_HEAD^{commit}"], env)).stdout.trim();
}

/** Puts the repo `fetchInto` made on a local `branch` at `sha` with `url` as its origin, its files checked out. */
export async function startLocalBranch(dir: string, branch: string, sha: string, url: string, env: GitEnv): Promise<void> {
  checkBase(branch, "The base branch");
  checkObject(sha);
  await git(dir, ["checkout", "-q", "-B", branch, sha], env);
  await git(dir, ["remote", "add", "origin", url], env);
}

/**
 * A repo of its own at `target` (missing or empty) holding the HEAD of a git bundle the kit's work copy was exported
 * to (hub-story-runs-on-kit D7, D25); returns that commit. Only the bundle file is read: no git runs in the kit's
 * folder.
 */
export async function fetchKitBundle(target: string, bundle: string, env: GitEnv): Promise<string> {
  const file = resolve(bundle);
  if (!lstatSync(file, { throwIfNoEntry: false })?.isFile()) fail("GIT_FAILED", "The kit bundle is not a file.");
  const folder = resolve(target);
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  await git(folder, ["init", "-q"], env);
  await git(folder, ["fetch", "--no-tags", "--no-recurse-submodules", "--refmap=", "--", file, "HEAD"], env, {
    timeoutMs: CLONE_TIMEOUT_MS,
  });
  return (await git(folder, ["rev-parse", "--verify", "FETCH_HEAD^{commit}"], env)).stdout.trim();
}

/** Whether commit `ancestor` is `descendant` or one of its ancestors, in the repo at `dir`; false when the repo does not
 * have `ancestor` at all. */
export async function isAncestor(dir: string, ancestor: string, descendant: string, env: GitEnv): Promise<boolean> {
  checkObject(ancestor);
  checkObject(descendant);
  const has = await git(dir, ["cat-file", "-e", `${ancestor}^{commit}`], env, { ok: [0, 1, 128] });
  if (has.exitCode !== 0) return false;
  const r = await git(dir, ["merge-base", "--is-ancestor", ancestor, descendant], env, { ok: [0, 1] });
  return r.exitCode === 0;
}

/**
 * Pushes `sha` of the repo at `dir` to `branch` of `url` with the person's credentials (D7: the accepted kit share's
 * branch). Never forced: a branch the origin has at another commit is refused with git's reason; the same commit is
 * nothing to do.
 */
export async function pushKitBranch(dir: string, url: string, sha: string, branch: string, env: GitEnv): Promise<void> {
  checkBase(branch, "The kit branch");
  checkObject(sha);
  if (!/^(?:https:\/\/|file:\/\/\/)[^\s]+$/.test(url)) fail("GIT_FAILED", "A repo is pushed to only by an https or file URL.");
  await git(dir, ["push", "--no-verify", "--", url, `${sha}:refs/heads/${branch}`], env, { remote: true, timeoutMs: CLONE_TIMEOUT_MS });
}

// ---------- share-pool-distribution S3b: an accepted kit share's merge conflict, in a repo `fetchKitBundle` made
// (outside every kit folder: D25).

/** Where `fetchKitBaseInto` keeps the base branch's tip in that repo, and the ref a base bundle carries. */
export const KIT_BASE_REF = "refs/pazmo/base";

/** Fetches `refs/heads/<branch>` of `url` into the repo at `dir` as KIT_BASE_REF, with the person's credentials; its commit. */
export async function fetchKitBaseInto(dir: string, url: string, branch: string, env: GitEnv): Promise<string> {
  checkBase(branch, "The base branch");
  if (!/^(?:https:\/\/|file:\/\/\/)[^\s]+$/.test(url)) fail("GIT_FAILED", "A repo is fetched only from an https or file URL.");
  await git(dir, ["fetch", "--no-tags", "--no-recurse-submodules", "--refmap=", "--", url, `+refs/heads/${branch}:${KIT_BASE_REF}`], env, {
    remote: true,
    timeoutMs: CLONE_TIMEOUT_MS,
  });
  return (await git(dir, ["rev-parse", "--verify", `${KIT_BASE_REF}^{commit}`], env)).stdout.trim();
}

/** The files a merge of `theirs` into `ours` leaves in conflict (`git merge-tree`, no work tree touched); empty when clean. */
export async function mergeConflicts(dir: string, ours: string, theirs: string, env: GitEnv): Promise<string[]> {
  checkObject(ours);
  checkObject(theirs);
  const r = await git(dir, ["merge-tree", "--write-tree", "--name-only", "--no-messages", "-z", ours, theirs], env, { ok: [0, 1] });
  if (r.exitCode === 0) return [];
  // The merged tree's id, then each conflicting path once, each ended by NUL.
  return [...new Set(r.stdout.split("\0").slice(1).filter(Boolean))];
}

/** Of `files`, those that hold a conflict marker line at commit `sha` (a conflict committed as it was left). */
export async function markedFiles(dir: string, sha: string, files: readonly string[], env: GitEnv): Promise<string[]> {
  checkObject(sha);
  if (!files.length) return [];
  const r = await git(dir, ["--literal-pathspecs", "grep", "-l", "-z", "-I", "-E", "^(<{7}|>{7})( |$)", sha, "--", ...files], env, { ok: [0, 1] });
  return r.stdout.split("\0").filter(Boolean).map((line) => line.slice(sha.length + 1));
}

/**
 * The commits of `base`'s first-parent line not in `ours` that changed any of `files`, newest first, at most 200: a
 * PR merged into the base branch is one of them, its merge commit.
 */
export async function commitsTouching(dir: string, ours: string, base: string, files: readonly string[], env: GitEnv): Promise<string[]> {
  checkObject(ours);
  checkObject(base);
  if (!files.length) return [];
  const r = await git(dir, ["--literal-pathspecs", "log", "--first-parent", "-n", "200", "--format=%H", `${ours}..${base}`, "--", ...files], env);
  return r.stdout.split("\n").map((l) => l.trim()).filter((l) => OBJECT_ID.test(l));
}

/** A bundle at `file` of KIT_BASE_REF for a repo that has `ours` (its prerequisite): what the work copy lacks of the base. */
export async function bundleKitBase(dir: string, ours: string, file: string, env: GitEnv): Promise<void> {
  checkObject(ours);
  mkdirSync(dirname(resolve(file)), { recursive: true, mode: 0o700 });
  await git(dir, ["bundle", "create", "--quiet", resolve(file), KIT_BASE_REF, `^${ours}`], env, { timeoutMs: CLONE_TIMEOUT_MS });
}

/**
 * The commit author the person's git gives (`user.name`, `user.email`) in a repo whose origin is `url`, its conditional
 * settings for that address included (office-commits-per-github-account), or null without one. Asked outside any repo,
 * with the origin given to git: a kit commits in a work copy of its own, which has no origin.
 */
export async function readGitAuthor(url: string | null, env: GitEnv): Promise<{ name: string; email: string } | null> {
  const get = async (key: string) => {
    const r = await git("/", ["config", "--get", key], env, { ok: [0, 1], config: url ? [`remote.origin.url=${url}`] : [] });
    return r.exitCode === 0 ? r.stdout.trim() : "";
  };
  const name = await get("user.name");
  const email = await get("user.email");
  return name && email ? { name, email } : null;
}

/** The commit origin's `refs/heads/<branch>` points at, or null when origin has no such branch. */
async function remoteTip(checkout: string, branch: string, env: GitEnv): Promise<string | null> {
  const ref = `refs/heads/${branch}`;
  const listing = await git(checkout, ["ls-remote", "--heads", "origin", ref], env, {
    remote: true,
  });
  const line = listing.stdout.split("\n").find((entry) => entry.split("\t")[1] === ref);
  return line === undefined ? null : line.split("\t")[0].trim();
}

async function remoteHas(checkout: string, branch: string, env: GitEnv): Promise<boolean> {
  return (await remoteTip(checkout, branch, env)) !== null;
}

async function unmerged(checkout: string, env: GitEnv): Promise<string[]> {
  const listing = await git(checkout, ["ls-files", "-u", "-z"], env);
  const paths = listing.stdout
    .split("\0")
    .filter(Boolean)
    .map((entry) => entry.slice(entry.indexOf("\t") + 1));
  return [...new Set(paths)].sort();
}

/** Whether a conflicted file may still hold markers. It fails closed: a file too large to scan, unreadable
 * or not a regular file counts as marked. A file the candidate deleted is resolved. */
function stillMarked(checkout: string, path: string): boolean {
  try {
    const file = join(checkout, path);
    const stat = lstatSync(file, { throwIfNoEntry: false });
    if (!stat) return false;
    if (!stat.isFile() || stat.size > MAX_SCAN_BYTES) return true;
    return CONFLICT_MARKER.test(readFileSync(file, "latin1"));
  } catch {
    return true;
  }
}

function gitDirOf(checkout: string): string | null {
  const dotGit = join(checkout, ".git");
  try {
    if (lstatSync(dotGit).isDirectory()) return dotGit;
    // A linked worktree's .git is a file naming its private git dir (which holds MERGE_HEAD).
    const named = /^gitdir:\s*(.+)$/m.exec(readFileSync(dotGit, "utf8"));
    return named ? resolve(checkout, named[1].trim()) : null;
  } catch {
    return null;
  }
}

/** Whether `git merge` left a merge waiting for its commit. Reads the worktree's own files, no git run. */
export function inMerge(checkout: string): boolean {
  const dir = gitDirOf(checkout);
  return dir !== null && existsSync(join(dir, "MERGE_HEAD"));
}

const sameFolder = (a: string, b: string): boolean => {
  try {
    return realpathSync(a) === realpathSync(b);
  } catch {
    return false;
  }
};

/** The git folders and top level (as git resolves it, symlinks followed) of `folder` when it is a linked worktree
 * whose top level is `folder` itself (not a repo's main folder, not a folder inside a worktree), else null. Reads
 * only. */
async function linkedWorktree(
  folder: string,
  env: GitEnv,
): Promise<{ commonDir: string; top: string } | null> {
  const inside = await git(
    folder,
    ["rev-parse", "--git-dir", "--git-common-dir", "--show-toplevel"],
    env,
    { ok: [0, 128] },
  );
  const [gitDir, commonDir, top] = inside.stdout.trim().split("\n");
  if (inside.exitCode !== 0 || !gitDir || !commonDir || !top) return null;
  if (sameFolder(resolve(folder, gitDir), resolve(folder, commonDir))) return null; // a repo's own folder
  return sameFolder(top, folder) ? { commonDir: resolve(folder, commonDir), top: resolve(folder, top) } : null;
}

/** Makes `checkout` a linked worktree of `repo` (detached, so it owns no branch of the person's). An
 * existing folder must already be one: the repo's own folder or someone else's worktree is refused. */
export async function ensureCheckout(
  repo: string,
  checkout: string,
  env: GitEnv,
): Promise<void> {
  const target = resolve(checkout);
  const empty = (() => {
    try {
      return readdirSync(target).length === 0;
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === "ENOENT";
    }
  })();
  if (empty) {
    // A deleted checkout leaves its registration behind and `worktree add` refuses that path. Remove only
    // this exact path's entry: `worktree prune` would also drop the person's entries for worktrees that
    // are merely on a volume that is not mounted. `worktree remove` rejects an existing folder that has
    // lost its `.git`, so an empty one (nothing to lose) is taken away first.
    try {
      rmdirSync(target);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT")
        fail("GIT_FAILED", "The empty Story checkout folder could not be removed.");
    }
    const stale = await git(repo, ["worktree", "remove", "--force", target], env, {
      ok: [0, 128],
    });
    if (stale.exitCode === 128 && !/not a working tree/.test(stale.stderr))
      fail("GIT_FAILED", reason(stale.stderr) || "git worktree remove failed (exit 128).");
    await git(repo, ["worktree", "add", "--detach", target], env);
    return;
  }
  const notOurs = () =>
    fail("GIT_FAILED", "The Story checkout folder is not a worktree of the registered repo.");
  const linked = await linkedWorktree(target, env);
  if (!linked) return notOurs();
  const ours = (
    await git(repo, ["rev-parse", "--git-common-dir"], env)
  ).stdout.trim();
  if (!sameFolder(linked.commonDir, resolve(repo, ours))) return notOurs();
}

/** Refuses, before anything is reset, a folder that is not the Office's checkout: it must be a linked worktree of
 * its own whose top level is a `story-checkout` folder and not the registered `repo` (when given). */
async function assertOfficeCheckout(checkout: string, repo: string | undefined, env: GitEnv): Promise<void> {
  const linked = await linkedWorktree(checkout, env);
  if (!linked) fail("GIT_FAILED", "The Story checkout is not a linked worktree of its own; nothing was reset.");
  if (basename(linked.top) !== STORY_CHECKOUT)
    fail("GIT_FAILED", `The Story checkout is not the Office's ${STORY_CHECKOUT} folder; nothing was reset.`);
  if (repo !== undefined && sameFolder(linked.top, repo))
    fail("GIT_FAILED", "The Story checkout is the registered repo itself; nothing was reset.");
}

/** Puts the Office checkout, detached, on the origin's latest Story base for a Story check (D47) and returns that
 * commit. Like `startTaskBranch` it refuses any folder that is not the Office's checkout before touching it, and
 * clears what an earlier run left (a merge, uncommitted work); ignored files and `.pazmo-office` stay. It makes no
 * branch: the next Task's `startTaskBranch` starts from wherever this leaves it. */
export async function checkoutStoryBase(
  checkout: string,
  task: { storyBase: string; repo?: string },
  env: GitEnv,
): Promise<{ head: string }> {
  if (!STORY_BASE.test(task.storyBase)) fail("GIT_FAILED", "A Story base must be feature/story-<N>/base.");
  await assertOfficeCheckout(checkout, task.repo, env);
  if (inMerge(checkout)) await git(checkout, ["merge", "--abort"], env);
  await git(checkout, ["reset", "--hard"], env);
  await git(checkout, ["clean", "-fd", "-e", ".pazmo-office"], env);
  const tip = await fetchTip(checkout, task.storyBase, env);
  await git(checkout, ["checkout", "-q", "--detach", tip], env);
  return { head: await headOf(checkout, env) };
}

/** The origin's Story base tip now, or null without one: read only, for a merge refused at its head (D48). */
export async function storyBaseTip(checkout: string, storyBase: string, env: GitEnv): Promise<string | null> {
  if (!STORY_BASE.test(storyBase)) fail("GIT_FAILED", "A Story base must be feature/story-<N>/base.");
  return remoteTip(checkout, storyBase, env);
}

/** How many merges of the base branch above the checked commit are taken as the Office's own (a restart, a base
 * branch that moved again); a longer chain is a Story base that moved. */
const BASE_MERGES_MAX = 20;

/**
 * Whether `tip` is the checked commit `verified` plus only clean merges of the base branch, as `prepareStoryMerge`
 * makes them (D48): following first parents from `tip` down to `verified`, every commit is a merge of exactly two
 * parents whose second parent is in the base branch (`baseTip`) and whose tree is exactly what git merges from those
 * two parents. Any other commit (new work, a merge that changes or adds anything, a merge of another branch, a rewrite)
 * means content nobody checked, so the Story base is checked again. Reads only.
 */
async function onlyBaseMerges(checkout: string, verified: string, tip: string, baseTip: string, env: GitEnv): Promise<boolean> {
  let at = tip;
  for (let n = 0; n < BASE_MERGES_MAX; n++) {
    if (at === verified) return true;
    const parents = (await git(checkout, ["rev-list", "--parents", "-n", "1", at], env)).stdout.trim().split(" ").slice(1);
    if (parents.length !== 2) return false;
    const [first, second] = parents;
    const inBase = await git(checkout, ["merge-base", "--is-ancestor", second, baseTip], env, { ok: [0, 1] });
    if (inBase.exitCode !== 0) return false;
    const merged = await git(checkout, ["merge-tree", "--write-tree", first, second], env, { ok: [0, 1] });
    if (merged.exitCode !== 0) return false;
    const tree = (await git(checkout, ["rev-parse", "--verify", `${at}^{tree}`], env)).stdout.trim();
    if (merged.stdout.split("\n")[0].trim() !== tree) return false;
    at = first;
  }
  return false;
}

/**
 * Readies a repo's Story base for its merge into the base branch after the result approval (D48), on the Office
 * checkout (refused like `checkoutStoryBase` if it is not the Office's). The origin's Story base must be the checked
 * commit `verified` plus, at most, clean merges of the base branch (`onlyBaseMerges`): anything else is `moved`
 * (checked again). If it already
 * holds the base branch's tip it is `current`, checked out detached; `check` says whether base branch commits came in
 * after the check. Otherwise the base branch is merged into it: a conflict is `conflict` (the merge is aborted, the
 * checkout left clean); else the merge is pushed as a fast-forward of the Story base and the checkout stays on it.
 */
export async function prepareStoryMerge(
  checkout: string,
  task: { storyBase: string; baseBranch: string; verified: string; repo?: string },
  env: GitEnv,
): Promise<
  | { kind: "moved" }
  | { kind: "current"; head: string; check: boolean }
  | { kind: "merged"; head: string }
  | { kind: "conflict"; head: string; files: string[] }
> {
  if (!STORY_BASE.test(task.storyBase)) fail("GIT_FAILED", "A Story base must be feature/story-<N>/base.");
  checkBase(task.baseBranch, "The base branch");
  if (STORY_BASE.test(task.baseBranch) || TASK_BRANCH.test(task.baseBranch)) fail("GIT_FAILED", "A Story is never merged into a Story branch.");
  checkObject(task.verified);
  const { head: storyTip } = await checkoutStoryBase(checkout, { storyBase: task.storyBase, repo: task.repo }, env);
  const baseTip = await fetchTip(checkout, task.baseBranch, env);
  if (storyTip !== task.verified && !(await onlyBaseMerges(checkout, task.verified, storyTip, baseTip, env))) return { kind: "moved" };
  const holds = await git(checkout, ["merge-base", "--is-ancestor", baseTip, storyTip], env, { ok: [0, 1] });
  if (holds.exitCode === 0) return { kind: "current", head: storyTip, check: storyTip !== task.verified };
  const merge = await git(
    checkout,
    ["merge", "--no-ff", "--no-edit", "-m", `Merge ${task.baseBranch} into ${task.storyBase}`, baseTip],
    env,
    { ok: [0, 1] },
  );
  if (merge.exitCode !== 0) {
    const files = await unmerged(checkout, env);
    if (inMerge(checkout)) await git(checkout, ["merge", "--abort"], env);
    if (files.length) return { kind: "conflict", head: storyTip, files };
    return fail("GIT_FAILED", reason(merge.stderr) || reason(merge.stdout) || "git merge failed (exit 1).");
  }
  const head = await headOf(checkout, env);
  // A plain push: a fast-forward of the Story base, refused if it moved meanwhile.
  await pushRef(checkout, task.storyBase, head, env);
  return { kind: "merged", head };
}

/** Puts the checkout on the local Task branch: at the remote Task branch's tip if the origin has it
 * (a rerun continues it), else at the Story base. A merge in progress on this same branch changes nothing,
 * so the next attempt can resolve its conflict. The checkout is Office's own, so anything else an earlier
 * attempt left in it (another branch's abandoned merge, uncommitted work) is reset first; ignored files and
 * `.pazmo-office` stay. Before anything is reset, the folder must be the Office's checkout: a linked worktree
 * of its own whose top level is a `story-checkout` folder and not the registered `repo` (when given). The
 * person's repo (a main folder, a folder inside one, or a linked worktree of their own) is refused untouched,
 * whatever the caller passed. */
export async function startTaskBranch(
  checkout: string,
  task: { branch: string; storyBase: string; repo?: string },
  env: GitEnv,
): Promise<{ head: string }> {
  checkBranch(task.branch);
  checkBase(task.storyBase);
  await assertOfficeCheckout(checkout, task.repo, env);
  if (inMerge(checkout)) {
    const current = await git(checkout, ["symbolic-ref", "-q", "--short", "HEAD"], env, {
      ok: [0, 1],
    });
    if (current.stdout.trim() === task.branch) return { head: await headOf(checkout, env) };
    await git(checkout, ["merge", "--abort"], env);
  }
  await git(checkout, ["reset", "--hard"], env);
  await git(checkout, ["clean", "-fd", "-e", ".pazmo-office"], env);
  const base = await fetchTip(checkout, task.storyBase, env);
  const start = (await remoteHas(checkout, task.branch, env))
    ? await fetchTip(checkout, task.branch, env)
    : base;
  await git(checkout, ["checkout", "-q", "-B", task.branch, start], env);
  return { head: await headOf(checkout, env) };
}

function manifestOf(candidate: Candidate): CandidateEntry[] {
  if (!candidate || !verifyCandidate(candidate))
    return fail("CANDIDATE_CHANGED", "A Story Task's change needs valid frozen snapshots.");
  const bytes = readStable(join(candidate.directory, "manifest.json"), 4 * 1024 * 1024);
  if (digest(bytes) !== candidate.digest)
    return fail("CANDIDATE_CHANGED", "Snapshot changed while reading its manifest.");
  return JSON.parse(bytes.toString()).entries;
}

/** How many paths differ between two frozen snapshots: added, deleted, or changed in content, exec bit or
 * link target. A Story Task's summary falls back to this count when its diff evidence cannot be read. */
export function changedFiles(baseline: Candidate, candidate: Candidate): number {
  const shape = (entry: CandidateEntry) =>
    entry.kind === "symlink" ? `link:${entry.target}` : `file:${entry.sha256}:${entry.mode & 0o111}`;
  const before = new Map(manifestOf(baseline).map((entry) => [entry.path, shape(entry)]));
  let changed = 0;
  for (const entry of manifestOf(candidate)) {
    if (before.get(entry.path) !== shape(entry)) changed++;
    before.delete(entry.path);
  }
  return changed + before.size;
}

/** The checkout's file at `path`, with every folder above it a real folder inside `root`. A missing folder
 * is made when `create`, else the file is reported absent. A symlink in the way is never followed. */
function locate(root: string, path: string, create: boolean): string | null {
  let folder = root;
  for (const part of path.split("/").slice(0, -1)) {
    folder = join(folder, part);
    let stat = lstatSync(folder, { throwIfNoEntry: false });
    if (!stat) {
      if (!create) return null;
      mkdirSync(folder);
      stat = lstatSync(folder);
    }
    if (!stat.isDirectory())
      fail("UNSAFE_PATH", "A candidate path crosses a symlink or file in the checkout.");
  }
  return join(root, path);
}

function clear(file: string, stat: Stats): void {
  if (stat.isDirectory())
    fail("UNSAFE_PATH", "A candidate path is a folder in the checkout.");
  unlinkSync(file);
}

/** Makes the checkout hold the candidate's files: those it lacks or has changed (content or exec bit) are
 * written with the manifest's mode, and those the baseline had but the candidate lacks are deleted. Files
 * outside both manifests (`.git`, `.pazmo-office`, `.env*`) are never touched. */
export async function applyCandidate(
  checkout: string,
  baseline: Candidate,
  candidate: Candidate,
): Promise<{ written: number; deleted: number }> {
  const before = manifestOf(baseline);
  const after = manifestOf(candidate);
  const root = realpathSync(checkout);
  const keep = new Set(after.map((entry) => entry.path));
  let written = 0,
    deleted = 0;
  for (const entry of before) {
    if (keep.has(entry.path)) continue;
    const file = locate(root, entry.path, false);
    const stat = file && lstatSync(file, { throwIfNoEntry: false });
    if (!file || !stat) continue;
    clear(file, stat);
    deleted++;
    // git does not track folders, so a folder the deletion emptied goes too.
    for (let dir = dirname(file); dir !== root; dir = dirname(dir)) {
      try {
        rmdirSync(dir);
      } catch {
        break;
      }
    }
  }
  for (const entry of after) {
    const file = locate(root, entry.path, true)!;
    const stat = lstatSync(file, { throwIfNoEntry: false });
    if (entry.kind === "symlink") {
      if (stat?.isSymbolicLink() && readlinkSync(file) === entry.target) continue;
      if (stat) clear(file, stat);
      symlinkSync(entry.target, file);
      written++;
      continue;
    }
    const bytes = readStable(join(candidate.directory, "tree", entry.path), entry.size);
    if (bytes.length !== entry.size || digest(bytes) !== entry.sha256)
      fail("CANDIDATE_CHANGED", "Snapshot changed while copying its bytes.");
    if (
      stat?.isFile() &&
      (stat.mode & 0o111) === (entry.mode & 0o111) &&
      stat.size === entry.size &&
      digest(readFileSync(file)) === entry.sha256
    )
      continue;
    if (stat) clear(file, stat);
    writeFileSync(file, bytes, { flag: "wx", mode: 0o600 });
    // The stored copy is read-only; the manifest keeps the file's true mode.
    chmodSync(file, entry.mode & 0o777);
    written++;
  }
  return { written, deleted };
}

/** `commitAll`'s refusal of a merge whose conflicted files may still hold conflict markers, with those files. */
export class ConflictMarkers extends OfficeError {
  readonly files: string[];
  constructor(files: string[]) {
    super("GIT_FAILED", `Conflict markers may remain in ${files.join(", ")}`.slice(0, MESSAGE_MAX));
    this.files = files;
  }
}

/** Commits everything in the checkout except `.pazmo-office`, and nothing when nothing changed. During a
 * merge it makes the commit that ends it, unless a file git could not merge still holds conflict markers
 * (`ConflictMarkers`). */
export async function commitAll(
  checkout: string,
  message: string,
  env: GitEnv,
): Promise<{ sha: string; changed: boolean }> {
  const merging = inMerge(checkout);
  if (merging) {
    // `git add` would mark a file resolved whatever it contains, so the markers are looked for first.
    const marked = (await unmerged(checkout, env)).filter((path) => stillMarked(checkout, path));
    if (marked.length) throw new ConflictMarkers(marked);
  }
  await git(checkout, ["add", "-A", "--", ...PATHSPEC], env);
  if (!merging) {
    const staged = await git(checkout, ["diff", "--cached", "--quiet"], env, { ok: [0, 1] });
    if (staged.exitCode === 0) return { sha: await headOf(checkout, env), changed: false };
  }
  await git(checkout, ["commit", "-m", message], env);
  return { sha: await headOf(checkout, env), changed: true };
}

/** `git push origin <sha>:refs/heads/<branch>`: no force, no `+`, no other refspec; the config that could add tags
 * or submodule pushes is overridden. Each caller checks its own branch name first. */
async function pushRef(checkout: string, branch: string, sha: string, env: GitEnv): Promise<void> {
  await git(checkout, ["push", "origin", `${sha}:refs/heads/${branch}`], env, {
    remote: true,
    config: ["push.followTags=false", "push.recurseSubmodules=no"],
  });
}

/** One of the two writes to a remote (D41), the other being `pushStoryBase`: a Story Task branch at `sha`. Only a
 * `feature/story-<N>/task-<M>` name and a full commit id are pushed. */
export async function pushTaskBranch(
  checkout: string,
  branch: string,
  sha: string,
  env: GitEnv,
): Promise<void> {
  if (!TASK_BRANCH.test(branch))
    fail("PUSH_REFUSED", "Only feature/story-<N>/task-<M> branches may be pushed.");
  if (!OBJECT_ID.test(sha)) fail("PUSH_REFUSED", "A push needs a full commit id.");
  await pushRef(checkout, branch, sha, env);
}

/**
 * The other write to a remote (D41): a published Story's base `feature/story-<N>/base` made at `sha`, the base branch
 * tip the plan recorded. Only that name and a full commit id are pushed; a base origin already has is never moved. The
 * same commit there is `exists`, another commit `BASE_EXISTS`; a refused push is judged again the same way, since an
 * earlier attempt may have made it meanwhile.
 */
export async function pushStoryBase(
  checkout: string,
  storyBase: string,
  sha: string,
  env: GitEnv,
): Promise<"created" | "exists"> {
  if (!STORY_BASE.test(storyBase))
    fail("PUSH_REFUSED", "Only feature/story-<N>/base branches may be made.");
  if (!OBJECT_ID.test(sha)) fail("PUSH_REFUSED", "A push needs a full commit id.");
  const already = async (): Promise<boolean> => {
    const tip = await remoteTip(checkout, storyBase, env);
    if (tip !== null && tip !== sha)
      fail("BASE_EXISTS", `레포에 ${storyBase}가 이미 다른 커밋으로 있습니다. 그 브랜치를 확인한 뒤 다시 시도하세요.`);
    return tip === sha;
  };
  if (await already()) return "exists";
  try {
    await pushRef(checkout, storyBase, sha, env);
  } catch (error) {
    if (!(error instanceof OfficeError) || error.code !== "GIT_FAILED") throw error;
    let made: boolean;
    try {
      made = await already();
    } catch (second) {
      // Another commit there is the answer; a second look that cannot reach origin leaves the push's own refusal.
      if (second instanceof OfficeError && second.code === "BASE_EXISTS") throw second;
      throw error;
    }
    if (made) return "exists";
    throw error;
  }
  return "created";
}

/** Merges the Story base's current tip into the checked-out Task branch. A conflict is left in place, with
 * its markers, for the next attempt; a Task branch with no commit of its own fast-forwards. `--ff` is
 * explicit so the person's `merge.ff=only` or `merge.ff=false` cannot change what a diverged merge does. */
export async function mergeStoryBase(
  checkout: string,
  storyBase: string,
  env: GitEnv,
): Promise<
  | { kind: "up-to-date" }
  | { kind: "merged"; sha: string }
  | { kind: "conflict"; files: string[] }
> {
  checkBase(storyBase);
  const tip = await fetchTip(checkout, storyBase, env);
  const contained = await git(checkout, ["merge-base", "--is-ancestor", tip, "HEAD"], env, {
    ok: [0, 1],
  });
  if (contained.exitCode === 0) return { kind: "up-to-date" };
  const merge = await git(
    checkout,
    ["merge", "--ff", "--no-edit", "-m", `Merge ${storyBase} into the Task branch`, tip],
    env,
    { ok: [0, 1] },
  );
  if (merge.exitCode === 0) return { kind: "merged", sha: await headOf(checkout, env) };
  const files = await unmerged(checkout, env);
  if (inMerge(checkout) && files.length) return { kind: "conflict", files };
  return fail(
    "GIT_FAILED",
    reason(merge.stderr) || reason(merge.stdout) || "git merge failed (exit 1).",
  );
}

// D50: the branches the PL Office pushes for the PL's QA on dev, each named after the commit it carries or reverts.
const TO_DEV = /^feature\/story-\d+\/to-dev-[0-9a-f]{12}$/;
const REVERT_DEV = /^feature\/story-\d+\/revert-dev-[0-9a-f]{12}$/;

/**
 * Pushes a verified commit of the Story base to its own `feature/story-<N>/to-dev-<sha12>` branch, the head of its PR
 * into dev (D50). The commit must be on the origin's Story base. A branch origin already has is left as it is (`exists`):
 * a person may have resolved a conflict on it. Nothing else is written; the checkout is not moved.
 */
export async function pushDevBranch(
  checkout: string,
  p: { storyBase: string; branch: string; sha: string },
  env: GitEnv,
): Promise<"pushed" | "exists"> {
  if (!TO_DEV.test(p.branch)) fail("PUSH_REFUSED", "Only feature/story-<N>/to-dev-<sha12> branches go to dev.");
  if (!OBJECT_ID.test(p.sha)) fail("PUSH_REFUSED", "A push needs a full commit id.");
  if (!STORY_BASE.test(p.storyBase)) fail("GIT_FAILED", "A Story base must be feature/story-<N>/base.");
  if ((await remoteTip(checkout, p.branch, env)) !== null) return "exists";
  const tip = await fetchTip(checkout, p.storyBase, env);
  // With the Story base fetched, a commit git does not know (128) is no more on it than one it knows elsewhere (1).
  const on = await git(checkout, ["merge-base", "--is-ancestor", p.sha, tip], env, { ok: [0, 1, 128] });
  if (on.exitCode !== 0) fail("GIT_FAILED", "The commit is not on the Story base; nothing was pushed.");
  await pushRef(checkout, p.branch, p.sha, env);
  return "pushed";
}

/** Whether `git revert` left a revert waiting (REVERT_HEAD or a sequencer). Reads the worktree's own files. */
function inRevert(checkout: string): boolean {
  const dir = gitDirOf(checkout);
  return dir !== null && (existsSync(join(dir, "REVERT_HEAD")) || existsSync(join(dir, "sequencer")));
}

/** How many dev merges of one Story one revert takes back. */
const DEV_MERGES_MAX = 20;

/**
 * Reverts every dev PR merge of a Story (`merges`, newest first: each PR's merge commit and the PR head it merged) on
 * dev's tip and pushes the result to `feature/story-<N>/revert-dev-<sha12 of the newest>`, the head of its PR into dev
 * (D50), on the Office checkout (refused like `checkoutStoryBase` if it is not the Office's). Each must be a merge commit
 * whose second parent is that PR's head, reverted against its first parent (dev before the merge). Anything else (a
 * squashed or rebased PR, one parent; a fast-forward, whose first parent is the PR side) may revert only part of the PR
 * or the wrong side, so it is `unsupported` and nothing is pushed (reviews 1 and 2 of U57). A branch origin already has
 * is `exists`; a merge not in dev, or one whose change dev no longer has, is `missing`; a conflict is `conflict`. A
 * revert that does not finish is aborted and the checkout left clean. dev itself is never written.
 */
export async function revertDevMerge(
  checkout: string,
  p: { devBranch: string; merges: { commit: string; head: string }[]; branch: string; repo?: string },
  env: GitEnv,
): Promise<
  | { kind: "pushed"; head: string }
  | { kind: "exists" }
  | { kind: "missing" }
  | { kind: "unsupported"; commit: string }
  | { kind: "conflict"; files: string[] }
> {
  if (!REVERT_DEV.test(p.branch)) fail("PUSH_REFUSED", "Only feature/story-<N>/revert-dev-<sha12> branches revert on dev.");
  checkBase(p.devBranch, "The dev branch");
  if (STORY_BASE.test(p.devBranch) || TASK_BRANCH.test(p.devBranch) || p.devBranch.startsWith("feature/story-"))
    fail("GIT_FAILED", "A Story branch is never a dev branch.");
  if (!Array.isArray(p.merges) || !p.merges.length || p.merges.length > DEV_MERGES_MAX)
    fail("GIT_FAILED", `A revert takes 1 to ${DEV_MERGES_MAX} merge commits.`);
  for (const m of p.merges) {
    checkObject(m.commit);
    checkObject(m.head);
  }
  if ((await remoteTip(checkout, p.branch, env)) !== null) return { kind: "exists" };
  await assertOfficeCheckout(checkout, p.repo, env);
  if (inMerge(checkout)) await git(checkout, ["merge", "--abort"], env);
  if (inRevert(checkout)) await git(checkout, ["revert", "--abort"], env);
  await git(checkout, ["reset", "--hard"], env);
  await git(checkout, ["clean", "-fd", "-e", ".pazmo-office"], env);
  const tip = await fetchTip(checkout, p.devBranch, env);
  for (const { commit, head } of p.merges) {
    // dev is fetched, so a merge commit git does not know (128) is not in dev either.
    const inDev = await git(checkout, ["merge-base", "--is-ancestor", commit, tip], env, { ok: [0, 1, 128] });
    if (inDev.exitCode !== 0) return { kind: "missing" };
    const parents = (await git(checkout, ["rev-list", "--parents", "-n", "1", commit], env)).stdout.trim().split(" ").slice(1);
    if (parents.length !== 2 || parents[1] !== head) return { kind: "unsupported", commit };
  }
  await git(checkout, ["checkout", "-q", "--detach", tip], env);
  // Any failure (a conflict, nothing left, a signing hook) is aborted below, so the checkout never stays mid-revert.
  const revert = await git(checkout, ["revert", "--no-edit", "-m", "1", ...p.merges.map((m) => m.commit)], env, { ok: [0, 1, 128] });
  if (revert.exitCode !== 0) {
    const files = await unmerged(checkout, env);
    if (inRevert(checkout)) await git(checkout, ["revert", "--abort"], env);
    if (files.length) return { kind: "conflict", files };
    // Nothing left to revert (a person reverted it on dev already): git stops without a conflict and changes nothing.
    const left = await git(checkout, ["status", "--porcelain"], env);
    const nothing = revert.exitCode === 1 && !left.stdout.trim();
    await git(checkout, ["reset", "--hard", "-q"], env);
    await git(checkout, ["checkout", "-q", "--detach", tip], env);
    if (nothing) return { kind: "missing" };
    return fail("GIT_FAILED", reason(revert.stderr) || reason(revert.stdout) || `git revert failed (exit ${revert.exitCode}).`);
  }
  const head = await headOf(checkout, env);
  await pushRef(checkout, p.branch, head, env);
  return { kind: "pushed", head };
}
