import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ghOwnerOf, gitAddresses, gitIdentity } from "../src/cli/container-setup.ts";
import { writeMacLink } from "../src/team/mac.ts";
import { forgetContainerLogins } from "../src/runtime/container.ts";
import { forgetGitAuthors, parseGitAuthors, writeGitAuthors } from "../src/runtime/git-authors.ts";
import { commitAll, NO_AUTHOR_REASON, readGitAuthor } from "../src/team/branch.ts";

// office-commits-per-github-account: the commit author per GitHub address, with the real git.

const PLAIN = "[user]\n\tname = Home Person\n\temail = home@example.net\n";
const LINK = { version: 1, hub: "https://pazmo-hub.example.com", macId: "mac-1", macToken: "m".repeat(43), memberId: "member-1", memberName: "팀원", name: "Team-MacBook-Pro" };
const WORK = { address: "github.example.com", name: "Work Person", email: "work@example.com" };

function volume(t, gitconfig) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "git-authors-")));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  if (gitconfig !== undefined) writeFileSync(join(home, ".gitconfig"), gitconfig);
  const o = { home, pathEnv: process.env.PATH };
  const git = (cwd, ...args) =>
    execFileSync("git", args, { cwd, env: { HOME: home, PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: "1", LANG: "C" }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const author = async (url) => {
    const a = await readGitAuthor(url, o);
    return a && `${a.name} <${a.email}>`;
  };
  /** A checkout as the Office has one: its origin is the hub's remote over https. */
  const checkout = (remote) => {
    const dir = join(home, remote.replaceAll("/", "_"));
    mkdirSync(dir);
    git(dir, "init", "-q", "-b", "main");
    git(dir, "remote", "add", "origin", `https://${remote}.git`);
    return dir;
  };
  const who = (dir) => git(dir, "log", "-1", "--format=%an <%ae> / %cn <%ce>").trim();
  return { home, o, git, author, checkout, who };
}

test("E1, E2: a repo's commits, merges and reverts carry the author of its own GitHub; the others the plain one", async (t) => {
  const v = volume(t, PLAIN);
  assert.equal(writeGitAuthors([{ address: "github.com", name: "Home Person", email: "home@example.net" }, WORK], v.o), 2);
  const [work, home] = [v.checkout("github.example.com/team/be"), v.checkout("github.com/me/app")];
  for (const [dir, want] of [[work, "Work Person <work@example.com>"], [home, "Home Person <home@example.net>"]]) {
    writeFileSync(join(dir, "a.txt"), "1\n");
    assert.equal((await commitAll(dir, "first", v.o)).changed, true);
    assert.equal(v.who(dir), `${want} / ${want}`);
    v.git(dir, "switch", "-qc", "side");
    writeFileSync(join(dir, "a.txt"), "2\n");
    await commitAll(dir, "second", v.o);
    v.git(dir, "switch", "-q", "main");
    v.git(dir, "merge", "-q", "--no-ff", "-m", "merge", "side");
    assert.equal(v.who(dir), `${want} / ${want}`);
    v.git(dir, "revert", "--no-edit", "-m", "1", "HEAD");
    assert.equal(v.who(dir), `${want} / ${want}`);
  }
  // What a kit session is given, whose work copy has no origin.
  assert.equal(await v.author("https://github.example.com/team/be.git"), "Work Person <work@example.com>");
  assert.equal(await v.author("https://github.com/me/app.git"), "Home Person <home@example.net>");
  assert.equal(await v.author(null), "Home Person <home@example.net>");
  assert.equal(await v.author("https://github.example.com.evil.example/team/be.git"), "Home Person <home@example.net>");
});

test("an owner's author wins over its host's whatever the order they come in, and the owner's case does not matter", async (t) => {
  const v = volume(t, PLAIN);
  writeGitAuthors([{ address: "github.com/Acme-Corp", name: "Work Person", email: "work@example.com" }, { address: "github.com", name: "Home Person", email: "home@example.net" }], v.o);
  assert.equal(await v.author("https://github.com/acme-corp/be.git"), "Work Person <work@example.com>");
  assert.equal(await v.author("https://github.com/acme-corporate/be.git"), "Home Person <home@example.net>");
});

test("an owner asked in two spellings: the one the Mac's git has an author of its own for holds, GitHub's own when both have", async (t) => {
  const home = { name: "Home Person", email: "home@example.net" };
  const work = { name: "Work Person", email: "work@example.com" };
  const other = { name: "Other Person", email: "other@example.org" };
  for (const [own, lower, want] of [[work, home, work], [home, work, work], [home, home, home], [work, other, work]]) {
    const v = volume(t, PLAIN);
    writeGitAuthors([{ address: "github.com", ...home }, { address: "github.com/Team", ...own }, { address: "github.com/team", ...lower }], v.o);
    assert.equal(await v.author("https://github.com/team/be.git"), `${want.name} <${want.email}>`);
    assert.equal(readFileSync(join(v.home, ".gitconfig"), "utf8").match(/includeIf/gi).length, 2);
  }
});

test("E4: a later run replaces every author of the one before, also over a value put in the Office by hand, and leaves nothing of the old ones", async (t) => {
  const v = volume(t, `[credential "https://github.example.com"]\n\thelper = !gh auth git-credential\n${PLAIN}`);
  writeGitAuthors([WORK, { address: "gone.example.com", name: "Old", email: "old@example.org" }], v.o);
  v.git(v.home, "config", "--global", "user.email", "by-hand@example.net");
  const name = `Dev "Q" O'Neil $(x) \\ ; #`;
  assert.equal(writeGitAuthors([{ ...WORK, name, email: "new@example.com" }], v.o), 1);
  assert.equal(await v.author("https://github.example.com/team/be.git"), `${name} <new@example.com>`);
  assert.equal(await v.author("https://gone.example.com/team/be.git"), "Home Person <by-hand@example.net>");
  const text = readFileSync(join(v.home, ".gitconfig"), "utf8");
  assert.equal(text.match(/includeIf/gi).length, 1);
  assert.match(text, /helper = !gh auth git-credential/);
  assert.equal(readdirSync(join(v.home, ".pazmo-git-authors")).length, 1);
  assert.deepEqual(readdirSync(v.home).filter((f) => f.startsWith(".gitconfig")), [".gitconfig"], "no copy is left");
  assert.equal(statSync(join(v.home, ".pazmo-git-authors")).mode & 0o777, 0o700);
});

test("what an address lacks comes from the plain author, also one set afterwards; without any author the Office says so", async (t) => {
  const v = volume(t);
  writeGitAuthors([{ ...WORK, name: "" }, { address: "github.com", name: "", email: "" }], v.o);
  assert.equal(await v.author("https://github.example.com/team/be.git"), null);
  const dir = v.checkout("github.com/me/app");
  writeFileSync(join(dir, "a.txt"), "1\n");
  await assert.rejects(commitAll(dir, "x", v.o), { message: NO_AUTHOR_REASON });
  // git-identity's fallback, or a git config by hand, goes above the includes: it never wins over them.
  await gitIdentity({ ...v.o, ghHosts: hostsFile(v), account: async () => ({ login: "dev", id: 7, name: "Gh Name" }), say: () => {} });
  assert.equal(await v.author("https://github.example.com/team/be.git"), "Gh Name <work@example.com>");
  assert.equal(await v.author("https://github.com/me/app.git"), "Gh Name <7+dev@users.noreply.github.com>");
});

test("a write that fails changes nothing: the settings stay as they were", (t) => {
  const v = volume(t, "[user\n\tname = broken\n");
  assert.throws(() => writeGitAuthors([WORK], v.o), (error) => error.code === "GIT_FAILED" && !/Work|work@/.test(error.message));
  assert.equal(readFileSync(join(v.home, ".gitconfig"), "utf8"), "[user\n\tname = broken\n");
  assert.deepEqual(readdirSync(v.home).filter((f) => f.startsWith(".gitconfig")), [".gitconfig"]);
});

test("mac disconnect and uninstall remove the authors per address too, and only this Office's includes", async (t) => {
  const v = volume(t, `${PLAIN}[includeIf "hasconfig:remote.*.url:https://other.example/**"]\n\tpath = /etc/other\n`);
  writeGitAuthors([WORK], v.o);
  const o = { ...v.o, files: { claudeToken: join(v.home, "t") }, ghHosts: join(v.home, "h"), trackerToken: join(v.home, "k") };
  assert.equal(forgetContainerLogins(o).author, true);
  assert.equal(await v.author("https://github.example.com/team/be.git"), null);
  assert.equal(existsSync(join(v.home, ".pazmo-git-authors")), false);
  const text = readFileSync(join(v.home, ".gitconfig"), "utf8");
  assert.doesNotMatch(text, /Person|github\.example\.com/);
  assert.match(text, /other\.example/);
  assert.equal(forgetGitAuthors(v.o), false, "again: nothing there");
});

test("the install line's answers are three lines an address; another shape or an address git would read as a pattern is refused without quoting it", () => {
  assert.deepEqual(parseGitAuthors("github.com\nA B \na@example.com\ngithub.com/Acme\n\n\n"), [
    { address: "github.com", name: "A B", email: "a@example.com" },
    { address: "github.com/Acme", name: "", email: "" },
  ]);
  assert.deepEqual(parseGitAuthors(""), []);
  for (const bad of ["github.com\nsecret-name\n", "git*hub.com\nsecret-name\nx\n", "github.com/a/b\nsecret-name\nx\n", "github.com/..\nsecret-name\nx\n", "GitHub.com\nsecret-name\nx\n"])
    assert.throws(() => parseGitAuthors(bad), (error) => error.code === "ARGUMENT" && !error.message.includes("secret-name"), bad);
});

function hostsFile(v) {
  const file = join(v.home, "hosts.yml");
  writeFileSync(file, "github.com:\n    user: dev\n");
  return file;
}

test("git-addresses: the hosts of the member's repos and of gh's logins, then their owners as GitHub writes them and as the hub does, each once", async (t) => {
  const v = volume(t);
  const root = join(v.home, "data");
  const ghHosts = hostsFile(v);
  assert.deepEqual(await gitAddresses({ root, ghHosts, owner: async () => assert.fail("no repo, no owner") }), ["github.com"], "not connected yet");

  writeMacLink(root, LINK);
  const remotes = ["github.example.com/team/be", "github.example.com/team/fe", "github.com/acme-corp/x", "github.com/odd/x", "github.com/gone/x"];
  const call = async () => ({ repos: remotes.map((remote, i) => ({ repoId: `r${i}`, name: `r${i}`, remote, linked: true })) });
  const owner = async (_host, name) => ({ team: "Team", "acme-corp": "Acme-Corp", odd: "someone-else", gone: null })[name];
  assert.deepEqual(await gitAddresses({ root, ghHosts, call, owner }), [
    "github.example.com",
    "github.com",
    "github.example.com/Team",
    "github.example.com/team",
    "github.com/Acme-Corp",
    "github.com/acme-corp",
    "github.com/odd",
    "github.com/gone",
  ]);
  // A hub that cannot be reached is no reason to guess.
  const away = async () => Promise.reject(Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }));
  await assert.rejects(gitAddresses({ root, ghHosts, call: away, owner }), { code: "HUB_UNREACHABLE" });
  // Nor is a GitHub that does not say how it writes an owner.
  await assert.rejects(gitAddresses({ root, ghHosts, call, owner: async (host) => ghOwnerOf(host, { exitCode: 1, stdout: "", stderr: "error connecting" }) }), { code: "GITHUB_OWNER" });
});

test("an owner GitHub does not know is null; any other failure of gh stops, naming only the host", () => {
  assert.equal(ghOwnerOf("github.com", { exitCode: 0, stdout: "Acme-Corp\n", stderr: "" }), "Acme-Corp");
  assert.equal(ghOwnerOf("github.com", { exitCode: 1, stdout: '{"message":"Not Found","status":"404"}', stderr: "gh: Not Found (HTTP 404)\n" }), null);
  for (const failed of [
    { exitCode: 1, stdout: '{"status":"401"}', stderr: "gh: Bad credentials (HTTP 401)\n" },
    { exitCode: 1, stdout: "", stderr: "error connecting to github.com\n" },
    { exitCode: 4, stdout: "", stderr: "To get started with GitHub CLI, please run:  gh auth login\n" },
    { exitCode: null, stdout: "", stderr: "" },
    { exitCode: 0, stdout: "\n", stderr: "" },
  ])
    assert.throws(() => ghOwnerOf("github.com", failed), (error) => error.code === "GITHUB_OWNER" && error.message.includes("github.com") && !/credentials|connecting/.test(error.message));
});
