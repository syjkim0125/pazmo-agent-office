// What the install line runs in the Office container (docs/stories/office-in-container.md, T4): the Mac's company
// certificates into the data volume, the member's claude token through `claude setup-token` (never on the terminal,
// E9), and gh's login to the company's Git host.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough, Writable } from "node:stream";
import { ensureHubTls } from "../src/hub/tls.ts";
import { CONTAINER_MARKER, forgetContainerLogins, readClaudeToken } from "../src/runtime/container.ts";
import { macLinkPath, readMacLink, writeMacLink } from "../src/team/mac.ts";
import {
  certificatesOf,
  claudeLogin,
  GH_AFTER_CONNECT,
  GH_NO_REPOS,
  ghLogin,
  ghLoginForMember,
  importMacLink,
  ownGitHosts,
  plainText,
  readInput,
  removeFromVolume,
  runSetupToken,
  writeClaudeToken,
  writeCompanyCa,
} from "../src/cli/container-setup.ts";

const TOKEN = "sk-ant-oat01-test-only-not-a-real-token-0123456789abcdefghijklmnop";
const URL_ = "https://claude.com/cai/oauth/authorize?code=true&client_id=test&response_type=code&state=abc";

function scratch(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "container-setup-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const files = {
    claudeToken: join(root, "secrets", "claude-oauth-token"),
    companyCa: join(root, "secrets", "company-ca.pem"),
    caBundle: join(root, "secrets", "ca-bundle.pem"),
  };
  return { root, files };
}

/** Real certificates: the hub's own CA and server certificate. */
function certificates(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "container-setup-tls-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const tls = ensureHubTls(join(dir, "tls"), { ip: "127.0.0.1" });
  return { ca: tls.caPem.trim(), cert: tls.certPem.trim() };
}

test("the company certificates are the System keychain's that parse, each once; none removes them, and the bundle follows (D1)", (t) => {
  const { root, files } = scratch(t);
  const { ca, cert } = certificates(t);
  const roots = join(root, "roots.pem");
  writeFileSync(roots, "# public roots\n");
  const env = { [CONTAINER_MARKER]: "1" };
  const junk = "-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----";
  assert.deepEqual(certificatesOf(`${ca}\n${junk}\n${cert}\n${ca}\n`), [ca, cert]);

  assert.equal(writeCompanyCa(`${ca}\n${junk}\n${ca}\n`, { files, env, systemBundle: roots }), 1);
  assert.equal(readFileSync(files.companyCa, "utf8"), `${ca}\n`);
  assert.equal(statSync(files.companyCa).mode & 0o777, 0o644);
  assert.equal(readFileSync(files.caBundle, "utf8"), `# public roots\n${ca}\n`);

  // Read again on every run: a certificate gone from the keychain is gone from the Office too.
  assert.equal(writeCompanyCa("", { files, env, systemBundle: roots }), 0);
  assert.equal(existsSync(files.companyCa), false);
  assert.equal(existsSync(files.caBundle), false);
});

test("readInput refuses a stream past its limit", async () => {
  const input = new PassThrough();
  input.end("x".repeat(20));
  await assert.rejects(readInput(input, 10), { code: "CA_INPUT" });
  const small = new PassThrough();
  small.end("abc");
  assert.equal(await readInput(small, 10), "abc");
});

test("the token file is the member's alone (600) and replaces the one before", (t) => {
  const { files } = scratch(t);
  writeClaudeToken("sk-ant-oat01-old-token-0123456789", files);
  writeClaudeToken(TOKEN, files);
  assert.equal(statSync(files.claudeToken).mode & 0o777, 0o600);
  assert.equal(readClaudeToken(files), TOKEN);
});

test("plainText drops links, colours and cursor moves, a move right being a space", () => {
  assert.equal(plainText(`\x1b]8;id=1;${URL_}\x07link\x1b]8;;\x07 \x1b[1mbold\x1b[22m\x1b[2Cend\r\n`), "link bold  end\n");
});

/** A `claude setup-token` as its terminal shows it: the address, then on a code the token (or a refusal). */
function fakeSetupToken({ answer = "token", url = true } = {}) {
  const stdout = new PassThrough();
  const typed = [];
  let end;
  const exited = new Promise((resolve) => (end = resolve));
  let stopped = false;
  const stdin = new Writable({
    write(chunk, _enc, done) {
      typed.push(String(chunk));
      setImmediate(() => {
        if (answer === "token")
          stdout.write(`\x1b[2K\x1b[1G  Your OAuth token (valid for 1 year):\r\n\r\n  \x1b[32m${TOKEN}\x1b[39m\r\n\r\n  Store this token securely.\r\n`);
        else if (answer === "refused") stdout.write(`  OAuth error: invalid code ${TOKEN.slice(0, 20)}\r\n`);
        if (answer !== "hang") end();
      });
      done();
    },
  });
  setImmediate(() => {
    stdout.write("\x1b[?25l Welcome to Claude Code\r\n");
    if (url) stdout.write(`  Browser didn't open? Use the url below\r\n  \x1b]8;id=a;${URL_}\x07${URL_}\x1b]8;;\x07\r\n  Paste code here if prompted >`);
    else end();
  });
  return { child: { stdout, stdin, exited, stop: () => (stopped = true) }, typed, stopped: () => stopped };
}

test("setup-token: the address is shown, the code typed in, and the token taken off claude's screen, never shown (E9)", async () => {
  const fake = fakeSetupToken();
  const said = [];
  const asked = [];
  const token = await runSetupToken(fake.child, { ask: async (q) => (asked.push(q), " CODE#123 "), say: (l) => said.push(l) });
  assert.equal(token, TOKEN);
  assert.deepEqual(fake.typed, ["CODE#123\r"]);
  assert.ok(said.includes(URL_), said.join("\n"));
  assert.deepEqual(asked, ["코드: "]);
  assert.ok(fake.stopped(), "claude is stopped once the token is taken");
  assert.equal(said.some((l) => l.includes("sk-ant-")), false);
});

test("setup-token: a refusal says what claude said with tokens hidden; no address, no code or no answer gives no token", async () => {
  const refused = fakeSetupToken({ answer: "refused" });
  const said = [];
  assert.equal(await runSetupToken(refused.child, { ask: async () => "bad", say: (l) => said.push(l) }), null);
  assert.ok(said.some((l) => l.includes("OAuth error: invalid code [토큰 가림]")), said.join("\n"));
  assert.equal(said.some((l) => l.includes("sk-ant-")), false);

  const none = fakeSetupToken({ url: false });
  const said2 = [];
  assert.equal(await runSetupToken(none.child, { ask: async () => "x", say: (l) => said2.push(l) }), null);
  assert.ok(said2.includes("claude 로그인 화면을 받지 못했습니다."));

  const cancelled = fakeSetupToken();
  assert.equal(await runSetupToken(cancelled.child, { ask: async () => null, say: () => {} }), null);
  assert.deepEqual(cancelled.typed, []);
  assert.ok(cancelled.stopped());

  const hang = fakeSetupToken({ answer: "hang" });
  assert.equal(await runSetupToken(hang.child, { ask: async () => "x", say: () => {}, tokenMs: 50 }), null);
  assert.ok(hang.stopped());
});

test("claude-login keeps a token the API answers, and replaces a missing or refused one through setup-token (D8, H1)", async (t) => {
  const base = (files, probes, over = {}) => {
    const said = [];
    const tried = [];
    return {
      said,
      tried,
      deps: {
        files,
        home: "/home/node",
        claude: async () => "/usr/local/bin/claude",
        probe: async () => {
          tried.push(readClaudeToken(files));
          return probes.shift();
        },
        setupToken: () => fakeSetupToken().child,
        ask: async () => "CODE",
        say: (l) => said.push(l),
        ...over,
      },
    };
  };
  // A token the API answers: kept, nothing asked.
  const kept = scratch(t);
  writeClaudeToken("sk-ant-oat01-kept-token-0123456789", kept.files);
  const k = base(kept.files, ["ok"], { ask: async () => assert.fail("nothing to ask") });
  assert.deepEqual(await claudeLogin(k.deps), { claude: "kept" });
  assert.ok(k.said.includes("Claude 로그인이 이미 되어 있습니다"));

  // A refused one (expired or revoked): a new login, and the new token is tried.
  const refused = scratch(t);
  writeClaudeToken("sk-ant-oat01-revoked-token-0123456789", refused.files);
  const r = base(refused.files, ["login", "ok"]);
  assert.deepEqual(await claudeLogin(r.deps), { claude: "logged-in" });
  assert.deepEqual(r.tried, ["sk-ant-oat01-revoked-token-0123456789", TOKEN]);
  assert.equal(readClaudeToken(refused.files), TOKEN);
  assert.equal(statSync(refused.files.claudeToken).mode & 0o777, 0o600);
  assert.equal(r.said.some((l) => l.includes(TOKEN)), false, "the token is never said");

  // None: straight to the login.
  const missing = scratch(t);
  const m = base(missing.files, ["ok"]);
  assert.deepEqual(await claudeLogin(m.deps), { claude: "logged-in" });
  assert.deepEqual(m.tried, [TOKEN]);

  // No terminal: no login can happen.
  const noTty = scratch(t);
  await assert.rejects(claudeLogin({ ...base(noTty.files, []).deps, ask: null }), { code: "CLAUDE_LOGIN_TTY" });

  // The new token refused too, or a login that gave none.
  const bad = scratch(t);
  await assert.rejects(claudeLogin(base(bad.files, ["login"]).deps), { code: "CLAUDE_LOGIN_FAILED" });
  const gave = scratch(t);
  await assert.rejects(
    claudeLogin({ ...base(gave.files, []).deps, setupToken: () => fakeSetupToken({ answer: "refused" }).child }),
    { code: "CLAUDE_LOGIN_FAILED" },
  );
  assert.equal(readClaudeToken(gave.files), null);
});

test("claude-login stops on a certificate or network failure, and keeps a login the account's limit refuses", async (t) => {
  for (const [reach, code] of [["ca", "CLAUDE_CA"], ["network", "CLAUDE_NETWORK"], ["not_ready", "CLAUDE_NOT_READY"]]) {
    const { files } = scratch(t);
    writeClaudeToken("sk-ant-oat01-some-token-0123456789", files);
    await assert.rejects(
      claudeLogin({ files, claude: async () => "/c", probe: async () => reach, ask: null, say: () => {} }),
      { code },
      reach,
    );
  }
  const { files } = scratch(t);
  writeClaudeToken("sk-ant-oat01-some-token-0123456789", files);
  const result = await claudeLogin({ files, claude: async () => "/c", probe: async () => "limit", ask: null, say: () => {} });
  assert.equal(result.claude, "kept");
  assert.match(result.note, /사용 한도/);
  await assert.rejects(claudeLogin({ files, claude: async () => null, say: () => {} }), { code: "CLAUDE_NOT_READY" });
});

test("gh-login keeps a login gh has, logs in at the terminal otherwise, and refuses a host gh could not take (H2)", async () => {
  const said = [];
  assert.deepEqual(await ghLogin("github.example.com", { status: async () => true, login: async () => assert.fail("no login"), say: (l) => said.push(l) }), {
    github: "github.example.com",
    login: "kept",
  });
  let logged = false;
  const logins = [];
  assert.deepEqual(
    await ghLogin("github.example.com", {
      status: async () => logged,
      login: async (h) => (logins.push(h), (logged = true)),
      say: (l) => said.push(l),
    }),
    { github: "github.example.com", login: "logged-in" },
  );
  assert.deepEqual(logins, ["github.example.com"]);
  assert.ok(said.some((l) => l.includes("https://github.example.com/login/device")));
  await assert.rejects(ghLogin("github.example.com", { status: async () => false, login: null, say: () => {} }), { code: "GH_LOGIN_TTY" });
  await assert.rejects(ghLogin("github.example.com", { status: async () => false, login: async () => {}, say: () => {} }), { code: "GH_LOGIN_FAILED" });
  for (const host of ["", "a b", "x;id", "-h", "Upper.example.com"])
    await assert.rejects(ghLogin(host, { status: async () => true, say: () => {} }), { code: "ARGUMENT" }, host);
});

test("D25: GitHub 로그인 logs in to the Git hosts of this member's own repos once the Mac is connected; before, it says mac connect will", async (t) => {
  const { root } = scratch(t);
  const hub = "https://pazmo-hub.example.com";
  const data = join(root, "data");
  const said = [];
  const logins = [];
  let answer = { repos: [] };
  const asked = [];
  const call = async (target, method, path) => {
    asked.push([target.hub, method, path]);
    if (answer instanceof Error) throw answer;
    return answer;
  };
  const d = { root: data, call, say: (line) => said.push(line), login: async (host) => logins.push(host) };

  // Not connected yet: whose repos these are is known after pairing, in mac connect.
  assert.deepEqual(await ghLoginForMember(hub, d), { github: [], login: "after-connect" });
  assert.deepEqual([said, logins, asked], [[GH_AFTER_CONNECT], [], []]);

  const link = { version: 1, hub, macId: "mac-1", macToken: "m".repeat(43), memberId: "member-1", memberName: "팀원", name: "Team-MacBook-Pro" };
  writeMacLink(data, link);
  answer = {
    repos: [
      { repoId: "r1", name: "app-be", remote: "git.corp.example.com/team/app-be", linked: true },
      { repoId: "r2", name: "app-fe", remote: "git.corp.example.com/team/app-fe", linked: false },
      { repoId: "r3", name: "tools", remote: "github.com/team/tools", linked: false },
    ],
  };
  said.length = 0;
  assert.deepEqual(await ghLoginForMember(`${hub}/`, d), { github: ["git.corp.example.com", "github.com"], login: "logged-in" });
  assert.deepEqual(logins, ["git.corp.example.com", "github.com"], "each host of my repos once; another member's never asked");
  assert.deepEqual(asked, [[hub, "GET", "/api/mac/repos"]]);

  logins.length = 0;
  answer = { repos: [] };
  assert.deepEqual(await ghLoginForMember(hub, d), { github: [], login: "no-repos" });
  assert.deepEqual(said, [GH_NO_REPOS]);

  // A hub that no longer knows this Mac: mac connect pairs again and logs in then.
  said.length = 0;
  answer = Object.assign(new Error("UNAUTHORIZED"), { status: 401, code: "UNAUTHORIZED" });
  assert.deepEqual(await ghLoginForMember(hub, d), { github: [], login: "after-connect" });
  assert.deepEqual(said, [GH_AFTER_CONNECT]);
  // A connection to another hub is none.
  assert.deepEqual(await ghLoginForMember("https://other-hub.example.com", d), { github: [], login: "after-connect" });
  // A hub that cannot be reached stops the step, with the command to run again.
  answer = Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" });
  await assert.rejects(ghLoginForMember(hub, d), (error) => error.code === "HUB_UNREACHABLE" && error.message.includes(`${hub}/install.sh`));
  assert.equal(logins.length, 0);
  await assert.rejects(ghLoginForMember("http://pazmo-hub.example.com", d), { code: "ARGUMENT" });
  // Only a host gh can take.
  assert.deepEqual(ownGitHosts([{ remote: "github.com/a/b" }, { remote: "Bad Host/a" }, { remote: "git.example.com:8443/a/b" }, { remote: "github.com/c/d" }]), ["github.com"]);
});

test("mac-link: the earlier Office's connection to this hub goes into the volume (600) unless the volume has one to it; another hub's or a broken file is left out (E4)", (t) => {
  const { root } = scratch(t);
  const hub = "https://pazmo-hub.example.com";
  const link = {
    version: 1,
    hub,
    macId: "mac-1",
    macToken: "m".repeat(43),
    memberId: "member-1",
    memberName: "팀원",
    name: "Team-MacBook-Pro",
  };
  const said = [];
  const say = (line) => said.push(line);
  const data = join(root, "data");

  assert.deepEqual(importMacLink(JSON.stringify(link), hub, { root: data, say }), { macLink: "moved" });
  assert.deepEqual(readMacLink(data), link);
  assert.equal(statSync(macLinkPath(data)).mode & 0o777, 0o600);
  assert.deepEqual(said, ["옛 Office의 Mac 연결을 Office 컨테이너로 옮겼습니다"]);

  // Run again: the volume's own connection to this hub stays, whatever the Mac still has.
  const own = { ...link, macId: "mac-2", macToken: "c".repeat(43) };
  writeMacLink(data, own);
  assert.deepEqual(importMacLink(JSON.stringify(link), hub, { root: data, say }), { macLink: "kept" });
  assert.equal(readMacLink(data).macId, "mac-2");

  // One the volume has to another hub, or cannot use, is replaced.
  writeMacLink(data, { ...own, hub: "https://other-hub.example.com" });
  assert.deepEqual(importMacLink(JSON.stringify(link), hub, { root: data, say }), { macLink: "moved" });
  assert.equal(readMacLink(data).macId, "mac-1");
  writeFileSync(macLinkPath(data), "not json", { mode: 0o600 });
  assert.deepEqual(importMacLink(JSON.stringify(link), hub, { root: data, say }), { macLink: "moved" });
  assert.equal(readMacLink(data).macId, "mac-1");

  // The earlier Office's connection to another hub, or a file that is not one, is not taken: mac connect pairs.
  const other = join(root, "other");
  said.length = 0;
  assert.deepEqual(importMacLink(JSON.stringify({ ...link, hub: "https://other-hub.example.com" }), hub, { root: other, say }), {
    macLink: "other-hub",
  });
  assert.deepEqual(importMacLink(`{"hub":"${hub}","macToken":"${link.macToken}"}`, hub, { root: other, say }), { macLink: "invalid" });
  assert.deepEqual(importMacLink(`garbage ${link.macToken}`, hub, { root: other, say }), { macLink: "invalid" });
  assert.equal(existsSync(macLinkPath(other)), false);
  assert.equal(said.some((line) => line.includes(link.macToken)), false, "the token is never said (E9)");
  assert.match(said[0], /다른 허브\(https:\/\/other-hub\.example\.com\)/);

  assert.throws(() => importMacLink(JSON.stringify(link), "http://pazmo-hub.example.com", { root: other, say }), { code: "ARGUMENT" });
});

// ---- T8: the Mac's ~/.pazmo/bin/pazmo-office mac disconnect | uninstall, on the data volume ----

test("forgetContainerLogins removes the claude token and gh's login, a link as a link, and says which were there", (t) => {
  const { root, files } = scratch(t);
  const ghHosts = join(root, ".config", "gh", "hosts.yml");
  mkdirSync(join(ghHosts, ".."), { recursive: true });
  mkdirSync(join(files.claudeToken, ".."), { recursive: true });
  writeFileSync(files.claudeToken, `${TOKEN}\n`, { mode: 0o600 });
  writeFileSync(ghHosts, "github.example.com:\n    oauth_token: test-only\n");
  const config = join(root, ".config", "gh", "config.yml");
  writeFileSync(config, "git_protocol: https\n");
  writeFileSync(files.companyCa, "certificates stay\n");
  assert.deepEqual(forgetContainerLogins({ files, ghHosts }), { claude: true, github: true });
  assert.equal(existsSync(files.claudeToken), false);
  assert.equal(existsSync(ghHosts), false);
  assert.ok(existsSync(config), "gh's settings stay");
  assert.ok(existsSync(files.companyCa), "the company certificate stays");
  assert.deepEqual(forgetContainerLogins({ files, ghHosts }), { claude: false, github: false });

  const target = join(root, "elsewhere");
  writeFileSync(target, "not ours\n");
  symlinkSync(target, files.claudeToken);
  assert.deepEqual(forgetContainerLogins({ files, ghHosts }), { claude: true, github: false });
  assert.equal(readFileSync(target, "utf8"), "not ours\n", "a link is never followed");
});

test("container disconnect|uninstall run only as the first process of a container of their own; the stopped Office's state goes first", async () => {
  const order = [];
  const deps = {
    pid: 1,
    root: "/home/node/.local/share/pazmo-agent-office",
    forgetEarlier: (root) => order.push(`forgetEarlier ${root}`),
    trustCa: () => order.push("trustCa"),
    disconnect: async (root) => (order.push(`disconnect ${root}`), { disconnected: true, hubRevoked: true, loginsRemoved: true }),
    forgetLogins: () => order.push("forgetLogins"),
    say: (line) => order.push(`say ${line}`),
  };
  assert.deepEqual(await removeFromVolume("disconnect", deps), { disconnected: true, hubRevoked: true, loginsRemoved: true });
  assert.deepEqual(order, [`forgetEarlier ${deps.root}`, "trustCa", `disconnect ${deps.root}`], "mac disconnect removes the logins itself");

  order.length = 0;
  assert.deepEqual(await removeFromVolume("uninstall", deps), { uninstalled: true, loginsRemoved: true });
  assert.deepEqual(order, [`forgetEarlier ${deps.root}`, "forgetLogins", "say Office 데이터에서 claude와 GitHub 로그인을 지웠습니다"]);

  // In the running Office container (docker exec) it would take the live Office's state away: refused, nothing done.
  order.length = 0;
  for (const action of ["disconnect", "uninstall"])
    await assert.rejects(removeFromVolume(action, { ...deps, pid: 42 }), (error) => {
      assert.equal(error.code, "CONTAINER_ONE_OFF");
      assert.match(error.message, /~\/\.pazmo\/bin\/pazmo-office/);
      return true;
    });
  assert.deepEqual(order, []);
});
