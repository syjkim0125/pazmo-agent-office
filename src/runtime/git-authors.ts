import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fail } from "../cli/project.ts";

/**
 * The commit author per GitHub address in the Office image (docs/stories/office-commits-per-github-account.md). The
 * install line asks this Mac's own git who commits at each address of the member's repos (`container git-addresses`)
 * and gives the answers to `container git-authors`. They are kept as git's own conditional includes in the data
 * volume's `~/.gitconfig`, so that every git command in a checkout whose origin is at that address uses them by itself;
 * the plain `user.name` and `user.email` (D29) stay for the rest.
 */

/** A Git host (`github.example.com`) or an owner at one (`github.example.com/Team`): nothing git's patterns read. */
export const GIT_ADDRESS = /^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?(?:\/[A-Za-z0-9_][A-Za-z0-9_.-]{0,99})?$/;

export type GitAuthor = { address: string; name: string; email: string };
type Home = { home: string; pathEnv: string };

/** The folder of the included files, each writing's in a folder of its own. */
const authorsDir = (home: string) => join(home, ".pazmo-git-authors");

/** git's settings only: no output but `-z` lists, 1 is "no such key". */
function gitConfig(o: Home, args: string[], ok: number[] = [0]): { status: number; out: string } {
  const r = spawnSync("git", ["config", ...args], {
    cwd: o.home,
    env: { HOME: o.home, PATH: o.pathEnv, LANG: "C" },
    stdio: ["ignore", "pipe", "ignore"],
    encoding: "utf8",
    timeout: 10000,
  });
  // Never the arguments: they carry the person's name and email.
  if (r.status === null || !ok.includes(r.status)) return fail("GIT_FAILED", "Office 데이터의 git 설정에서 커밋 작성자를 바꾸지 못했습니다. 다시 실행하세요.");
  return { status: r.status, out: r.stdout };
}

/** Takes this module's includes out of the settings `file` (`--global` or `--file <path>`); how many there were. */
function dropIncludes(o: Home, file: string[]): number {
  const list = gitConfig(o, [...file, "-z", "--get-regexp", "^includeif\\..*\\.path$"], [0, 1]).out;
  const sections = new Set<string>();
  for (const entry of list.split("\0")) {
    const cut = entry.indexOf("\n");
    if (cut > 0 && entry.slice(cut + 1).startsWith(`${authorsDir(o.home)}/`)) sections.add(entry.slice(0, cut).replace(/\.path$/, ""));
  }
  for (const section of sections) gitConfig(o, [...file, "--remove-section", section]);
  return sections.size;
}

/**
 * What the install line sends: three lines per address, the address, the name and the email this Mac's git gives there,
 * each empty when it has none. Anything else is refused without quoting it.
 */
export function parseGitAuthors(text: string): GitAuthor[] {
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  if (lines.length % 3) fail("ARGUMENT", "커밋 작성자 입력은 주소마다 세 줄이어야 합니다.");
  const authors: GitAuthor[] = [];
  const plain = (value: string) => value.replace(/[\x00-\x1f\x7f]+/g, " ").trim();
  for (let i = 0; i < lines.length; i += 3) {
    if (!GIT_ADDRESS.test(lines[i])) fail("ARGUMENT", "커밋 작성자 입력의 GitHub 주소를 쓸 수 없습니다.");
    authors.push({ address: lines[i], name: plain(lines[i + 1]), email: plain(lines[i + 2]) });
  }
  return authors;
}

/**
 * The hosts, then their owners, each once whatever its case. Of an owner's spellings, the first whose author is not just
 * its host's holds: the person set that one for the owner. The first of them (GitHub's own) when none is.
 */
function onePerAddress(authors: readonly GitAuthor[]): GitAuthor[] {
  const hosts = new Map<string, GitAuthor>();
  const owners = new Map<string, GitAuthor>();
  const same = (a: GitAuthor, b?: GitAuthor) => a.name === (b?.name ?? "") && a.email === (b?.email ?? "");
  for (const a of authors) if (!a.address.includes("/")) hosts.set(a.address, a);
  for (const a of authors) {
    if (!a.address.includes("/")) continue;
    const key = a.address.toLowerCase();
    const host = hosts.get(key.split("/")[0]);
    const held = owners.get(key);
    if (!held || (same(held, host) && !same(a, host))) owners.set(key, a);
  }
  return [...hosts.values(), ...owners.values()];
}

/**
 * `authors` in place of the ones an earlier run put there. A host comes before its owners, so that the owner's answer,
 * read last, holds; an owner asked in two spellings has one answer (`onePerAddress`). The settings change in one rename: a commit made meanwhile has the old authors or the new ones, never
 * only the plain ones.
 */
export function writeGitAuthors(authors: readonly GitAuthor[], o: Home): number {
  const settings = join(o.home, ".gitconfig");
  const run = randomUUID();
  const next = `${settings}.${run}`;
  const root = authorsDir(o.home);
  const dir = join(root, run);
  let kept = 0;
  try {
    if (existsSync(settings)) copyFileSync(settings, next);
    else writeFileSync(next, "", { mode: 0o600 });
    const file = ["--file", next];
    dropIncludes(o, file);
    // It keeps a [user] section above the includes whatever is set or removed in it later: git appends a section it
    // does not find, and one after the includes would win over them. git also never makes an author up.
    gitConfig(o, [...file, "user.useConfigOnly", "true"]);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    chmodSync(root, 0o700);
    for (const a of onePerAddress(authors)) {
      if (!a.name && !a.email) continue;
      const path = join(dir, String(kept++));
      writeFileSync(path, "", { mode: 0o600 });
      if (a.name) gitConfig(o, ["--file", path, "--", "user.name", a.name]);
      if (a.email) gitConfig(o, ["--file", path, "--", "user.email", a.email]);
      // The Office's origins are the hub's remotes, in lower case (src/hub/remote.ts). So is the section's name: git
      // lists it that way, and --remove-section (dropIncludes) finds it only as it was written.
      gitConfig(o, [...file, "--", `includeif.hasconfig:remote.*.url:https://${a.address.toLowerCase()}/**.path`, path]);
    }
    renameSync(next, settings);
  } catch (error) {
    rmSync(next, { force: true });
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
  for (const name of readdirSync(root)) if (name !== run) rmSync(join(root, name), { recursive: true, force: true });
  return kept;
}

/** Removes every author `writeGitAuthors` put there (`mac disconnect`, `uninstall`); whether there was one. */
export function forgetGitAuthors(o: Home): boolean {
  const dir = authorsDir(o.home);
  const there = existsSync(dir) && readdirSync(dir).some((run) => readdirSync(join(dir, run)).length > 0);
  // The files first: they hold the names and emails, and git passes over an include whose file is gone.
  rmSync(dir, { recursive: true, force: true });
  return dropIncludes(o, ["--global"]) > 0 || there;
}
