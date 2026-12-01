#!/usr/bin/env node
// Usage: node scripts/qa-earlier-office.mjs start|status|stop --home <test home> [start options below]
//
// QA fixture (office-in-container E4, docs/qa.md "A Mac installed the current way"): a Mac set up the earlier way, in a
// separate test home, without touching this Mac's own Office or launchd.
//   start --hub https://<QA hub> --home /tmp/pq5 (--email <member mail> --password-file <file>
//         | --invite <invite link> --email <member mail> --password-file <file> | --session-file <file>)
//         [--via http://127.0.0.1:<port>] [--gh-token-file <file>] [--extra-ca <pem>|none]
//         [--allow-plugin <name@marketplace>]... [--ref main] [--mac-name <name>] [--no-start]
//   status --home /tmp/pq5      what is there, and the earlier Office's own `status --team`
//   stop --home /tmp/pq5        the earlier Office's own `stop --team` (a Task under way refuses it)
// start puts, under the test home, what the earlier install line left on a Mac:
//   - the earlier Office code at <home>/.pazmo/office: `git archive <ref>` (default main) of this repository, with the
//     dependencies of this checkout copied when the lock files are the same (else `npm ci --omit=dev` there);
//   - its data folder <home>/.local/share/pazmo-agent-office with team/mac-link.json: a Mac paired with the Hub through
//     the Hub's Mac API (start, the member's allow on /mac/approve, token), never the earlier code's `mac connect`
//     (it calls /bin/launchctl). The member's earlier Mac is retired by the Hub, as any new pairing does;
//   - its LaunchAgent <home>/Library/LaunchAgents/com.pazmo.office.plist (the earlier code's own plist text), "loaded"
//     only in the fake launchctl (scripts/qa-fake-launchctl, records in <home>/.qa-launchd and <home>/launchctl.log);
//   - with --gh-token-file, gh in the test home logged in to the Git hosts of the member's repos (token on standard
//     input, kept in plain text in <home>/.config/gh, never in the keychain), so the earlier Office can clone them;
//   - then the earlier Office itself: `up --team --no-open --data-dir <data folder>` with HOME=<home> (skipped with
//     --no-start). Like any earlier Office it prepares its VM: the Colima profile pazmo-office under <home>/.colima,
//     not this Mac's (~/.colima). Its claude is this Mac's claude run with HOME=<home>.
// It never runs /bin/launchctl and never writes under this user's own home. The last line is RESULT: OK or FAILED.
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { hostname, userInfo } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { hubRequest, hubTarget, MAC_PROTOCOL, macCall, pairMac, parseArgs, refuse, report, runFixture, signIn } from "./qa-hub-client.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FAKE_LAUNCHCTL = join(ROOT, "scripts", "qa-fake-launchctl");
const LABEL = "com.pazmo.office";
const BREW = "/opt/homebrew";
/** Characters PAZMO_QA_LAUNCHCTL and a plist path may hold here. */
const PLAIN_PATH = /^\/[A-Za-z0-9._/-]+$/;
const UP_TIMEOUT_MS = 30 * 60 * 1000;

/** A path with its links resolved (macOS /tmp is /private/tmp, and Office refuses a path through a link). */
function realPath(path) {
  try {
    return realpathSync(path);
  } catch {
    return join(realPath(dirname(path)), basename(path));
  }
}

/** The test home, resolved: absolute, plain, and never this user's own home or a folder that holds it. */
export function testHome(value) {
  if (!value) refuse("--home <test home> is needed, such as --home /tmp/pq5");
  const home = realPath(resolve(value));
  if (!PLAIN_PATH.test(home)) refuse(`--home ${value} must be an absolute path of letters, digits, ., _, / and - only`);
  const own = realPath(userInfo().homedir);
  if (home === "/" || own === home || own.startsWith(`${home}/`)) refuse(`--home ${value} is this user's own home (or holds it); use a test home such as /tmp/pq5`);
  return home;
}

function layout(home) {
  const code = join(home, ".pazmo", "office");
  const data = join(home, ".local", "share", "pazmo-agent-office");
  return {
    home,
    code,
    cli: join(code, "bin", "pazmo-office.mjs"),
    data,
    macLink: join(data, "team", "mac-link.json"),
    plist: join(home, "Library", "LaunchAgents", `${LABEL}.plist`),
    ca: join(home, ".pazmo", "earlier-office-ca.pem"),
  };
}

/** What the earlier Office and its tools run with: the test home, Node 24 and Homebrew, nothing else of this shell. */
function envFor(home, extraCa) {
  const env = {
    HOME: home,
    USER: userInfo().username,
    LOGNAME: userInfo().username,
    PATH: [dirname(process.execPath), `${BREW}/bin`, "/usr/bin", "/bin", "/usr/sbin", "/sbin"].join(":"),
    LANG: "en_US.UTF-8",
    TMPDIR: process.env.TMPDIR ?? "/tmp",
  };
  if (extraCa) env.NODE_EXTRA_CA_CERTS = extraCa;
  return env;
}

function run(exe, args, o = {}) {
  const result = spawnSync(exe, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, ...o });
  if (result.error) refuse(`${exe} ${args[0] ?? ""} did not run: ${result.error.message}`);
  return result;
}

/** The earlier code: `git archive <ref>` of this repository, once. Its dependencies are this checkout's when the lock
 * files match (a copy of node_modules), else its own `npm ci`. */
function earlierCode(l, ref, env) {
  const sha = run("git", ["-C", ROOT, "rev-parse", "--verify", `${ref}^{commit}`]).stdout.trim();
  if (!/^[0-9a-f]{40}$/.test(sha)) refuse(`--ref ${ref} is no commit of this repository`);
  const mark = join(l.code, ".qa-earlier-office-commit");
  if (existsSync(l.cli)) {
    const kept = existsSync(mark) ? readFileSync(mark, "utf8").trim() : "unknown";
    return { sha: kept, note: kept === sha ? "kept" : `kept (${ref} is now ${sha.slice(0, 12)}; remove ${l.code} to take it)` };
  }
  mkdirSync(l.code, { recursive: true });
  const archive = spawnSync("git", ["-C", ROOT, "archive", "--format=tar", sha], { maxBuffer: 512 * 1024 * 1024 });
  if (archive.status !== 0) refuse(`git archive ${ref} failed: ${archive.stderr.toString().trim()}`);
  const untar = spawnSync("tar", ["-x", "-C", l.code], { input: archive.stdout });
  if (untar.status !== 0) refuse(`unpacking the earlier code failed: ${untar.stderr.toString().trim()}`);
  const lock = (dir) => (existsSync(join(dir, "package-lock.json")) ? readFileSync(join(dir, "package-lock.json"), "utf8") : null);
  if (lock(l.code) !== null && lock(l.code) === lock(ROOT) && existsSync(join(ROOT, "node_modules", "ws"))) {
    // A copy (an APFS clone where it can), so the earlier code never reads through a link.
    if (run("cp", ["-cR", join(ROOT, "node_modules"), join(l.code, "node_modules")]).status !== 0 &&
      run("cp", ["-R", join(ROOT, "node_modules"), join(l.code, "node_modules")]).status !== 0)
      refuse(`copying this checkout's node_modules to ${l.code} failed`);
  } else {
    const npm = join(dirname(process.execPath), "npm");
    const ci = run(npm, ["ci", "--omit=dev", "--ignore-scripts", "--no-audit", "--no-fund"], { cwd: l.code, env: env, stdio: ["ignore", "inherit", "inherit"] });
    if (ci.status !== 0) refuse(`npm ci in ${l.code} failed`);
  }
  writeFileSync(mark, `${sha}\n`);
  return { sha, note: "new" };
}

/** The certificates the earlier Office trusts beside Node's: --extra-ca, none, or this Mac's System keychain (what a
 * TLS-inspecting company network needs), as NODE_EXTRA_CA_CERTS. */
function extraCaFile(l, value) {
  if (value === "none") return null;
  if (value) {
    if (!existsSync(value)) refuse(`--extra-ca ${value} does not exist`);
    return resolve(value);
  }
  const pem = run("/usr/bin/security", ["find-certificate", "-a", "-p", "/Library/Keychains/System.keychain"]);
  if (pem.status !== 0 || !pem.stdout.includes("BEGIN CERTIFICATE")) return null;
  mkdirSync(dirname(l.ca), { recursive: true });
  writeFileSync(l.ca, pem.stdout, { mode: 0o644 });
  return l.ca;
}

function writeSecretJson(file, value) {
  const dir = dirname(file);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(value)}\n`, { mode: 0o600, flag: "wx" });
  renameSync(tmp, file);
}

function readMacLink(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

/** The Mac's name as the install line gives it: the host name without `.local`. */
const macName = () => hostname().replace(/\.local$/i, "").trim() || "Mac";

/** gh in the test home, logged in to each Git host of the member's repos with the token file (never the keychain). */
function ghLogin(hosts, tokenFile, env) {
  const gh = `${BREW}/bin/gh`;
  const done = [];
  for (const host of hosts) {
    if (run(gh, ["auth", "status", "--hostname", host], { env }).status === 0) {
      done.push(`${host} (already)`);
      continue;
    }
    const login = run(gh, ["auth", "login", "--hostname", host, "--with-token", "--insecure-storage", "--git-protocol", "https"], {
      env,
      input: readFileSync(tokenFile),
    });
    if (login.status !== 0) refuse(`gh auth login for ${host} in the test home failed: ${login.stderr.trim().split("\n").pop()}`);
    done.push(host);
  }
  return done;
}

async function writePlist(l, node, extraCa) {
  const { launchAgentPlist } = await import(pathToFileURL(join(l.code, "src", "team", "launch-agent.ts")).href);
  const text = launchAgentPlist({ node, cli: l.cli, root: l.data, home: l.home, ...(extraCa ? { extraCa } : {}) });
  mkdirSync(dirname(l.plist), { recursive: true, mode: 0o755 });
  writeFileSync(l.plist, text, { mode: 0o644 });
}

/** The fake launchctl, under the test home: the only launchctl this fixture ever runs. */
function fakeLaunchctl(home, args) {
  if (!PLAIN_PATH.test(FAKE_LAUNCHCTL)) refuse(`${FAKE_LAUNCHCTL} has characters PAZMO_QA_LAUNCHCTL refuses: use a checkout at a plain path`);
  return run(FAKE_LAUNCHCTL, args, { env: { HOME: home, PATH: "/usr/bin:/bin:/usr/sbin" } });
}

function officeStatus(l, env) {
  if (!existsSync(l.cli)) return { line: "no earlier Office code", json: null };
  const result = run(process.execPath, [l.cli, "status", "--team", "--data-dir", l.data], { env });
  let json = null;
  try {
    json = JSON.parse(result.stdout.trim().split("\n").pop() ?? "");
  } catch {
    // Said below as it came.
  }
  if (!json) return { line: `status --team gave no answer (${(result.stderr || result.stdout).trim().split("\n").pop() ?? ""})`, json: null };
  const claim = json.claim ? `, working on Story #${json.claim.storyNumber} Task #${json.claim.taskNumber} (${json.claim.phase})` : "";
  return { line: `${json.status}${json.busy ? " (busy)" : ""}${claim}`, json };
}

/** The earlier Office's `up --team`, streaming its progress lines to stderr. */
function up(l, env) {
  return new Promise((done) => {
    const child = spawn(process.execPath, [l.cli, "up", "--team", "--no-open", "--data-dir", l.data], {
      env,
      cwd: l.home,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => {
      err += chunk;
      process.stderr.write(chunk);
    });
    const timer = setTimeout(() => child.kill("SIGTERM"), UP_TIMEOUT_MS);
    // On exit, not close: a process it leaves running must not hold this fixture open through an inherited pipe.
    child.on("exit", (code) => {
      clearTimeout(timer);
      setTimeout(() => {
        child.stdout.destroy();
        child.stderr.destroy();
        done({ code, out, err });
      }, 200);
    });
  });
}

async function start(o) {
  const l = layout(testHome(o.home));
  if (Number(process.versions.node.split(".")[0]) !== 24) refuse(`run this with Node 24 (this is ${process.version}); the earlier Office runs on the same node`);
  mkdirSync(l.home, { recursive: true });
  const t = hubTarget({ hub: o.hub ?? refuse("--hub https://<QA hub> is needed"), via: o.via });
  const extraCa = extraCaFile(l, o["extra-ca"]);
  const env = envFor(l.home, extraCa);
  const code = earlierCode(l, o.ref ?? "main", env);

  // The Mac connection the earlier install line's `mac connect` would have left, made through the Hub's Mac API.
  // One the Hub has since ended (a later pairing of the member, a disconnect) is made again.
  let link = readMacLink(l.macLink);
  let pairing = "kept";
  let listed = link?.hub === t.origin ? await hubRequest(t, "GET", "/api/mac/repos", { token: link.macToken, protocol: MAC_PROTOCOL }) : null;
  if (!listed || listed.status === 401) {
    const session = await signIn(t, o);
    link = await pairMac(t, session, o["mac-name"] ?? macName());
    writeSecretJson(l.macLink, link);
    pairing = listed ? "new (the Hub had ended the earlier one)" : "new (the Hub retires any earlier Mac of this member)";
    listed = null;
  }
  const repos = (listed?.status === 200 && listed.json ? listed.json : await macCall(t, link.macToken, "GET", "/api/mac/repos")).repos ?? [];
  const hosts = [...new Set(repos.map((r) => String(r.remote).split("/")[0]).filter((h) => /^[a-z0-9.-]+$/.test(h)))].sort();
  const gh = o["gh-token-file"] ? ghLogin(hosts, o["gh-token-file"], env) : null;

  for (const plugin of o["allow-plugin"] ?? []) {
    const allowed = run(process.execPath, [l.cli, "runner", "allow-plugin", plugin, "--data-dir", l.data], { env });
    if (allowed.status !== 0) refuse(`runner allow-plugin ${plugin} failed: ${allowed.stderr.trim().split("\n").pop()}`);
  }

  await writePlist(l, process.execPath, extraCa);
  const loaded = fakeLaunchctl(l.home, ["bootstrap", `gui/${process.getuid()}`, l.plist]);
  if (loaded.status !== 0) refuse(`the fake launchctl did not record the LaunchAgent: ${loaded.stderr.trim()}`);

  let started = "not started (--no-start)";
  if (!o["no-start"]) {
    const result = await up(l, env);
    if (result.code !== 0)
      refuse(`the earlier Office's up --team ended with exit ${result.code}: ${(result.err || result.out).trim().split("\n").slice(-3).join(" | ")}`);
    started = "up --team finished";
  }
  const status = officeStatus(l, env);
  report([
    ["home", l.home],
    ["earlier Office code", `${l.code} (commit ${code.sha.slice(0, 12)}, ${code.note})`],
    ["data folder", l.data],
    ["Mac connection", `${l.macLink} (Mac "${link.name}" of ${link.memberName} on ${link.hub}; pairing ${pairing})`],
    ["member's repos", repos.length ? repos.map((r) => r.name).join(", ") : "none yet"],
    ["gh in the test home", gh ? (gh.length ? gh.join(", ") : "no Git host to log in to") : "not logged in (no --gh-token-file): the earlier Office cannot clone"],
    ["company certificates", extraCa ?? "none"],
    ["LaunchAgent", `${l.plist} (loaded in the fake launchctl only)`],
    ["fake launchctl", `${FAKE_LAUNCHCTL} (use as PAZMO_QA_LAUNCHCTL with HOME=${l.home}; calls in ${join(l.home, "launchctl.log")})`],
    ["start", started],
    ["earlier Office", status.line],
    ["stop it", `node scripts/qa-earlier-office.mjs stop --home ${l.home}`],
  ]);
  if (!o["no-start"] && status.json?.status !== "running") refuse(`the earlier Office is ${status.line}, not running`);
}

async function status(o) {
  const l = layout(testHome(o.home));
  const env = envFor(l.home, existsSync(l.ca) ? l.ca : null);
  const link = readMacLink(l.macLink);
  const loaded = fakeLaunchctl(l.home, ["print", `gui/${process.getuid()}/${LABEL}`]).status === 0;
  const s = officeStatus(l, env);
  report([
    ["home", l.home],
    ["Mac connection", link ? `${l.macLink} (Mac "${link.name}" on ${link.hub})` : "none"],
    ["LaunchAgent", existsSync(l.plist) ? `${l.plist}${loaded ? " (loaded in the fake launchctl)" : " (not loaded in the fake launchctl)"}` : loaded ? "no file, but loaded in the fake launchctl" : "none"],
    ["earlier Office", s.line],
  ]);
}

async function stop(o) {
  const l = layout(testHome(o.home));
  if (!existsSync(l.cli)) refuse(`no earlier Office code at ${l.code}`);
  const env = envFor(l.home, existsSync(l.ca) ? l.ca : null);
  const result = run(process.execPath, [l.cli, "stop", "--team", "--data-dir", l.data], { env });
  const s = officeStatus(l, env);
  report([["earlier Office", s.line]]);
  if (result.status !== 0) {
    const said = `${result.stderr}${result.stdout}`;
    refuse(said.includes('"TASK_ACTIVE"') ? "the earlier Office is working on a Task (TASK_ACTIVE) and stays on" : `stop --team failed: ${said.trim().split("\n").pop()}`);
  }
}

const COMMANDS = { start, status, stop };

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await runFixture(async () => {
    const [command, ...rest] = process.argv.slice(2);
    const fixture = COMMANDS[command] ?? refuse("the first word is start, status or stop (see the usage at the top of this file)");
    const { options, words } = parseArgs(rest, {
      values: ["hub", "via", "home", "email", "password-file", "invite", "session-file", "gh-token-file", "extra-ca", "ref", "mac-name"],
      flags: ["no-start"],
      repeat: ["allow-plugin"],
    });
    if (words.length) refuse(`unexpected ${words.join(" ")}`);
    await fixture(options);
  });
}

// For the fixture's own tests.
export { layout, envFor };
