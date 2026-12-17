import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { installScript, macCommandFile } from "../src/hub/installer.ts";
import { setupLines, waitingLines } from "../src/cli/mac.ts";

// Claude Code's pazmo-office plugin and its install launcher (claude-plugin-installs-office T3, D3). No test opens a
// Terminal window, runs a real install line or reaches the network: every tool the launcher calls is a stand-in on PATH,
// and HOME is a folder of the test's own.
const ROOT = fileURLToPath(new URL("..", import.meta.url));
const PLUGIN = join(ROOT, "plugins", "pazmo-office");
const LAUNCHER = join(PLUGIN, "scripts", "office-install.sh");
const STANDIN = join(ROOT, "scripts", "qa-fake-terminal");
const HUB = "https://pazmo-hub.apps.example.com";
const HOST = "pazmo-hub.apps.example.com";
const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const E2_SAID = `${HOST}에 Office를 설치합니다. 새 터미널 창의 안내를 따라 주세요. 끝나면 알려 주세요.`;
const ALL_PASS = "허브의 /mac에서 [허브로 가기]를 누르세요.";
const BREW_INSTALL = '/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"';
const notAHub = (shown) => `이 주소에서 설치 한 줄을 받지 못했습니다: ${shown}. 허브의 /mac 화면에 있는 문장을 그대로 붙여 넣으세요.`;
// What a login dialog in the window prints: it must never come back to the conversation (E6).
const SECRET = "QA-LOGIN-CODE-7F3K-9QXZ";
// The stand-in for the window and the mode check use macOS's own dscl and stat.
const darwin = process.platform === "darwin";

// One stand-in for each tool the launcher and the window call. Each records its call; FAKE_* say what it answers.
const FAKES = {
  uname: `#!/bin/sh
echo "uname $*" >>"$FAKE_LOG"
case "$1" in -s) echo "\${FAKE_OS:-Darwin}" ;; -m) echo "\${FAKE_ARCH:-arm64}" ;; esac
`,
  sysctl: `#!/bin/sh
echo "sysctl $*" >>"$FAKE_LOG"
echo "\${FAKE_ARM64:-0}"
`,
  // The launcher's check asks with -o <file> (FAKE_CHECK_BODY's file goes there); the window pipes it to sh
  // (FAKE_WINDOW_BODY's file on standard output).
  curl: `#!/bin/sh
echo "curl $*" >>"$FAKE_LOG"
if [ -n "\${FAKE_CURL_FAIL:-}" ]; then echo "curl: (60) SSL certificate problem" >&2; exit 60; fi
OUT=""
while [ $# -gt 0 ]; do
  if [ "$1" = -o ]; then OUT="$2"; shift; fi
  shift
done
if [ -n "$OUT" ]; then cat "$FAKE_CHECK_BODY" >"$OUT"; else cat "$FAKE_WINDOW_BODY"; fi
`,
  open: `#!/bin/sh
echo "open $*" >>"$FAKE_LOG"
if [ -n "\${FAKE_OPEN_COPY:-}" ]; then cat "$3" >"$FAKE_OPEN_COPY"; stat -f '%Lp %N' "$3" "\${3%/*}" >"$FAKE_OPEN_COPY.modes"; fi
exit "\${FAKE_OPEN_EXIT:-0}"
`,
};

function fixture(t, { brew = true } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "pazmo-plugin-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, "home");
  const tmp = join(root, "tmp");
  const bin = join(root, "bin");
  const brewPrefix = join(root, "brew");
  for (const d of [home, tmp, bin, join(brewPrefix, "bin")]) mkdirSync(d, { recursive: true });
  for (const [name, body] of Object.entries(FAKES)) {
    writeFileSync(join(bin, name), body);
    chmodSync(join(bin, name), 0o755);
  }
  if (brew) {
    writeFileSync(join(brewPrefix, "bin", "brew"), "#!/bin/sh\necho \"brew $*\" >>\"$FAKE_LOG\"\n");
    chmodSync(join(brewPrefix, "bin", "brew"), 0o755);
  }
  const log = join(root, "calls.log");
  writeFileSync(log, "");
  // The hub's install line as the hub serves it.
  const checkBody = join(root, "install.sh");
  writeFileSync(checkBody, installScript({ hub: HUB, officeCommit: COMMIT }));
  const windowBody = join(root, "window-install.sh");
  writeFileSync(windowBody, "#!/bin/sh\necho window ran\n");
  const env = {
    HOME: home,
    TMPDIR: tmp,
    PATH: `${bin}:/usr/bin:/bin:/usr/sbin:/sbin`,
    PAZMO_BREW_PREFIX: brewPrefix,
    FAKE_LOG: log,
    FAKE_CHECK_BODY: checkBody,
    FAKE_WINDOW_BODY: windowBody,
  };
  const run = (args, more = {}) => {
    const r = spawnSync("/bin/sh", [LAUNCHER, ...args], { env: { ...env, ...more }, encoding: "utf8" });
    return { code: r.status, out: r.stdout, err: r.stderr, lines: r.stdout.split("\n").filter((l) => l !== "") };
  };
  const calls = () => readFileSync(log, "utf8").split("\n").filter(Boolean);
  const record = (lines) => {
    mkdirSync(join(home, ".pazmo"), { recursive: true });
    writeFileSync(join(home, ".pazmo", "install-status"), `${lines.join("\n")}\n`, { mode: 0o600 });
  };
  // ~/.pazmo/bin/pazmo-office, answering mac status with FAKE_MAC_STATUS, or refusing with FAKE_MAC_REFUSE on stderr.
  const macCommand = () => {
    mkdirSync(join(home, ".pazmo", "bin"), { recursive: true });
    const file = join(home, ".pazmo", "bin", "pazmo-office");
    writeFileSync(
      file,
      `#!/bin/sh
echo "pazmo-office $*" >>"$FAKE_LOG"
if [ -n "\${FAKE_MAC_REFUSE:-}" ]; then printf '%s\\n' "$FAKE_MAC_REFUSE" >&2; exit 1; fi
printf '%s' "$FAKE_MAC_STATUS"
`,
    );
    chmodSync(file, 0o755);
  };
  return { root, home, tmp, env, run, calls, record, macCommand, windowBody, checkBody };
}

const row = (key, label, state, text = "", command) => ({ key, label, state, text, ...(command ? { command } : {}) });
const passing = () => [
  row("mac", "Mac 연결됨", "pass", "Mac「qa-mac」이 연결됨"),
  row("office", "Office 켜짐", "pass", "Office가 켜져 있음"),
  row("runners", "실행기 준비됨", "pass", "준비됨"),
  row("repos", "담당 레포 연결됨", "pass", "app-be"),
];
const doneRecord = (time = "2026-12-14T01:02:03Z") => [
  `hub=${HUB}`,
  `time=${time}`,
  "state=done",
  "step=",
  "passed=필요한 프로그램 설치",
  "passed=Office 준비",
  "passed=Claude 로그인",
  "passed=GitHub 로그인",
  "passed=내 Mac 연결",
];

test("claude-plugin-installs-office T3, E1: the marketplace pazmo-agent-office in this repository lists the plugin pazmo-office, a skill and its launcher only", () => {
  const market = JSON.parse(readFileSync(join(ROOT, ".claude-plugin", "marketplace.json"), "utf8"));
  // E1's commands: claude plugin marketplace add syjkim0125/pazmo-agent-office, claude plugin install pazmo-office@pazmo-agent-office.
  assert.equal(market.name, "pazmo-agent-office");
  assert.equal(typeof market.owner?.name, "string");
  assert.deepEqual(market.plugins.map((p) => [p.name, p.source]), [["pazmo-office", "./plugins/pazmo-office"]]);
  const manifest = JSON.parse(readFileSync(join(PLUGIN, ".claude-plugin", "plugin.json"), "utf8"));
  assert.equal(manifest.name, "pazmo-office");
  // No version: each commit of the plugin is a new one, so the plugin never stays behind on a pinned string.
  assert.equal(manifest.version, undefined);
  for (const key of ["hooks", "mcpServers", "agents", "commands", "lspServers", "monitors"]) assert.equal(manifest[key], undefined, key);
  for (const dir of ["agents", "commands"]) assert.equal(existsSync(join(PLUGIN, dir)), false, dir);
  // my-turn-on-hub E2, E5: one hook, at a new conversation only, running the plugin's own script with sh.
  assert.deepEqual(readdirSync(join(PLUGIN, "hooks")), ["hooks.json"]);
  assert.deepEqual(JSON.parse(readFileSync(join(PLUGIN, "hooks", "hooks.json"), "utf8")), {
    hooks: { SessionStart: [{ matcher: "startup", hooks: [{ type: "command", command: 'sh "${CLAUDE_PLUGIN_ROOT}/scripts/office-waiting.sh"', timeout: 10 }] }] },
  });
  assert.equal(existsSync(join(PLUGIN, ".mcp.json")), false);
  assert.deepEqual(readdirSync(join(PLUGIN, ".claude-plugin")), ["plugin.json"]);

  const skill = readFileSync(join(PLUGIN, "skills", "office-install", "SKILL.md"), "utf8");
  assert.match(skill, /^---\nname: office-install\ndescription: Use when the person asks to install the Pazmo team Office/);
  assert.match(skill, /허브에 Office 설치해줘/);
  // The skill runs the launcher it ships, by the plugin's own path, with sh (a cached copy may lose its mode).
  const runs = [...skill.matchAll(/`sh "\$\{CLAUDE_PLUGIN_ROOT\}\/([^"]+)" (launch|status)\b/g)];
  assert.ok(runs.length >= 2);
  for (const [, path] of runs) assert.equal(join(PLUGIN, path), LAUNCHER);
  // E6: no restart, no Office change without the person's yes; no kit; no code in the conversation.
  assert.match(skill, /Only when the person says yes, go to step 2/);
  // E2, E3: the launcher's lines are said one by one, word for word, with nothing of Claude's own around them.
  const flat = skill.replace(/\n\s*/g, " ");
  assert.ok(flat.includes("Give its lines one by one, each word for word, in its order"));
  assert.ok(flat.includes("add no sentence of your own before or after them"));
  assert.match(skill, /Never install a plugin \(the kit pazmo-story-to-dev included\)/);
  assert.match(skill, /Never ask for, accept, repeat or write down a Claude login code/);
  assert.equal(spawnSync("/bin/sh", ["-n", LAUNCHER]).status, 0);
  // The Office image is built from an allow list: the plugin never goes into the container Office (E6).
  const dockerignore = readFileSync(join(ROOT, ".dockerignore"), "utf8").split("\n");
  assert.equal(dockerignore.some((l) => /^!(plugins|\.claude-plugin)/.test(l)), false);
});

test("claude-plugin-installs-office T3, E2, D3: launch opens one Terminal window that runs the hub's install line from a file only this user reads, and says so", { skip: !darwin }, (t) => {
  const f = fixture(t);
  const copy = join(f.root, "window.command");
  const r = f.run(["launch", HUB], { FAKE_OPEN_COPY: copy });
  assert.equal(r.code, 0, r.err);
  assert.equal(r.lines[0], E2_SAID);
  assert.match(r.lines[1], /^since=\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
  assert.equal(r.lines.length, 2);
  const calls = f.calls();
  // The install line is read once over https, never run here; one window opens.
  const curls = calls.filter((c) => c.startsWith("curl "));
  assert.equal(curls.length, 1);
  assert.match(curls[0], /^curl -fsSL --proto =https --proto-redir =https .* -o \S+ https:\/\/pazmo-hub\.apps\.example\.com\/install\.sh$/);
  const opens = calls.filter((c) => c.startsWith("open "));
  assert.equal(opens.length, 1);
  assert.match(opens[0], /^open -a Terminal \S+\/pazmo-office-install\.command$/);
  const file = opens[0].split(" ")[3];
  assert.ok(file.startsWith(`${f.tmp}/pazmo-office-install.`), "in a folder of its own under TMPDIR");
  // The file runs exactly the line /mac gives, and removes itself and its folder as it starts.
  const body = readFileSync(copy, "utf8").split("\n");
  assert.equal(body[0], "#!/bin/sh");
  assert.equal(body.at(-2), `curl -fsSL '${HUB}/install.sh' | sh`);
  assert.equal(body.filter((l) => l && !l.startsWith("#")).length, 2);
  const modes = readFileSync(`${copy}.modes`, "utf8");
  assert.match(modes, /^700 \S+\/pazmo-office-install\.command\n700 \S+\/pazmo-office-install\.[A-Za-z0-9]+\n$/);
  assert.equal(calls.some((c) => c.startsWith("brew ")), false, "nothing installed from here");
  assert.equal(existsSync(join(f.home, ".pazmo")), false, "launch writes nothing under ~/.pazmo");
});

test("claude-plugin-installs-office T3, E2: the hub is the one its install line names: an https address of it with a path, a bare host or :443 opens the same line", (t) => {
  for (const given of [`${HUB}/`, `${HUB}/mac`, HOST, `https://PAZMO-HUB.apps.example.com:443`, `  ${HUB}  `]) {
    const f = fixture(t);
    const copy = join(f.root, "window.command");
    const r = f.run(["launch", given], { FAKE_OPEN_COPY: copy });
    assert.equal(r.code, 0, `${given}: ${r.out}${r.err}`);
    assert.equal(r.lines[0], E2_SAID, given);
    assert.ok(f.calls().some((c) => c.endsWith(` ${HUB}/install.sh`)), given);
    assert.equal(readFileSync(copy, "utf8").split("\n").at(-2), `curl -fsSL '${HUB}/install.sh' | sh`, given);
  }
});

test("claude-plugin-installs-office T3, E2, E6: in the window (the QA stand-in) the install line runs with the run's settings, and nothing it prints comes back to the conversation", { skip: !darwin }, async (t) => {
  const f = fixture(t);
  // A stand-in install line: it prints a login code as a dialog would, notes its PAZMO_ settings and leaves the record.
  writeFileSync(
    f.windowBody,
    `#!/bin/sh
echo "Claude 로그인: 브라우저에 나온 코드를 붙여넣으세요 ${SECRET}"
env | grep '^PAZMO_' | sort >"$HOME/window-env"
mkdir -p "$HOME/.pazmo"
printf '%s\\n' "hub=${HUB}" "time=$(date -u +%Y-%m-%dT%H:%M:%SZ)" state=done step= >"$HOME/.pazmo/install-status"
`,
  );
  f.macCommand();
  const status = setupLines(HUB, { rows: passing(), ready: true, version: "Office 0123456 · 허브와 같음" });
  const r = f.run(["launch", HUB], { PAZMO_QA_TERMINAL: STANDIN, PAZMO_QA_NAME: "pazmo-qa" });
  assert.equal(r.code, 0, r.err);
  assert.equal(r.lines[0], E2_SAID);
  assert.equal(f.calls().some((c) => c.startsWith("open ")), false, "the stand-in, not open");
  const windowLog = join(f.home, "terminal-window.log");
  for (let i = 0; i < 100 && !(existsSync(windowLog) && readFileSync(windowLog, "utf8").includes("=== exit ")); i++)
    await new Promise((done) => setTimeout(done, 50));
  const shown = readFileSync(windowLog, "utf8");
  assert.match(shown, /^=== window \S+ ===\nClaude 로그인: .*QA-LOGIN-CODE-7F3K-9QXZ\n=== exit 0 ===\n$/);
  assert.match(readFileSync(join(f.home, "terminal.log"), "utf8"), /^open -a Terminal \S+\/pazmo-office-install\.command\n$/);
  // The window got the run's PAZMO_QA_ settings but not the stand-in's own name, which the install line would refuse.
  assert.equal(readFileSync(join(f.home, "window-env"), "utf8"), `PAZMO_BREW_PREFIX=${f.env.PAZMO_BREW_PREFIX}\nPAZMO_QA_NAME=pazmo-qa\n`);
  // The window's file and its folder are gone once it started.
  assert.deepEqual(readdirSync(f.tmp), []);

  const since = r.lines[1].slice("since=".length);
  const after = f.run(["status", "--since", since], { FAKE_MAC_STATUS: status });
  assert.equal(after.code, 0);
  assert.equal(after.out, `${status}${ALL_PASS}\n`);
  for (const said of [r.out, r.err, after.out, after.err]) assert.equal(said.includes(SECRET), false);
});

test("claude-plugin-installs-office T3, E4: a Mac that is not Apple Silicon gets the line that says so, and no window", (t) => {
  for (const [os, arch, arm64] of [["Darwin", "x86_64", "0"], ["Linux", "aarch64", "0"], ["Darwin", "i386", "1"]]) {
    const f = fixture(t);
    const r = f.run(["launch", HUB], { FAKE_OS: os, FAKE_ARCH: arch, FAKE_ARM64: arm64 });
    assert.equal(r.code, 3);
    assert.equal(r.out, "이 설치는 Apple Silicon Mac에서만 됩니다.\n");
    assert.equal(f.calls().some((c) => /^(curl|open) /.test(c)), false, `${os} ${arch}`);
  }
  // A terminal under Rosetta on an Apple Silicon Mac is taken, as the install line takes it.
  const f = fixture(t);
  const r = f.run(["launch", HUB], { FAKE_ARCH: "x86_64", FAKE_ARM64: "1" });
  assert.equal(r.code, 0, r.out);
  assert.equal(r.lines[0], E2_SAID);
});

test("claude-plugin-installs-office T3, E4: without Homebrew it says the install line's sentence and Homebrew's command, and opens no window", (t) => {
  const f = fixture(t, { brew: false });
  const r = f.run(["launch", HUB]);
  assert.equal(r.code, 3);
  assert.deepEqual(r.lines, [
    "Homebrew가 아직 없습니다. 아래 명령을 터미널에 붙여넣어 Homebrew를 먼저 설치하세요.",
    `  ${BREW_INSTALL}`,
    "Homebrew를 설치한 뒤 다시 설치해 달라고 하세요.",
  ]);
  // The same sentence as the install line's own.
  assert.ok(readFileSync(f.checkBody, "utf8").includes(`echo "${r.lines[0]}" >&2`));
  assert.equal(f.calls().some((c) => c.startsWith("open ")), false);
  assert.deepEqual(readdirSync(f.tmp), [], "nothing left behind");
  // Under Rosetta, Homebrew is installed as arm64, as the install line says.
  const rosetta = fixture(t, { brew: false });
  assert.equal(rosetta.run(["launch", HUB], { FAKE_ARCH: "x86_64", FAKE_ARM64: "1" }).lines[1], `  arch -arm64 ${BREW_INSTALL}`);
});

test("claude-plugin-installs-office T3, E4, E6: an address that gives no hub install line is named back without its path, and no window opens", (t) => {
  const cases = [
    // A hub on its own certificate (curl does not trust it) or one without /install.sh (404): curl fails.
    { given: "https://127.0.0.1:18444", shown: "https://127.0.0.1:18444", more: { FAKE_CURL_FAIL: "1" } },
    // A page that is no sh script, or a script that names no hub.
    { given: "https://example.com", shown: "https://example.com", body: "<!doctype html><title>x</title>\n" },
    { given: "https://example.com", shown: "https://example.com", body: "#!/bin/sh\necho hello\n" },
    // Not https: never asked.
    { given: "http://pazmo-hub.apps.example.com", shown: "http://pazmo-hub.apps.example.com", asked: false },
    { given: "ftp://hub/x", shown: "ftp://hub", asked: false },
    // An invite link pasted in place of the address: its token is not said back.
    { given: "https://user:pw@hub.example.com/invite/abcDEF123secret", shown: "https://hub.example.com", asked: false },
    { given: "https://hub.example.com/invite/abcDEF123secret?x=1", shown: "https://hub.example.com", more: { FAKE_CURL_FAIL: "1" } },
    { given: "hub.example.com/invite/abcDEF123secret", shown: "hub.example.com", more: { FAKE_CURL_FAIL: "1" } },
    { given: "https://hub.example.com#secret", shown: "https://hub.example.com", more: { FAKE_CURL_FAIL: "1" } },
    { given: "허브 주소", shown: "허브 주소", asked: false },
  ];
  for (const c of cases) {
    const f = fixture(t);
    if (c.body) writeFileSync(f.checkBody, c.body);
    const r = f.run(["launch", c.given], c.more);
    assert.equal(r.code, 3, c.given);
    assert.equal(r.out, `${notAHub(c.shown)}\n`, c.given);
    assert.equal(r.out.includes("secret"), false);
    const calls = f.calls();
    assert.equal(calls.some((x) => x.startsWith("open ")), false, c.given);
    assert.equal(calls.some((x) => x.startsWith("curl ")), c.asked !== false, c.given);
    assert.deepEqual(readdirSync(f.tmp), [], `${c.given}: nothing left behind`);
  }
});

test("claude-plugin-installs-office T3, E5: a Mac already connected to the hub is started the same way; a record from before this launch is not read as this run's", (t) => {
  const f = fixture(t);
  f.record(doneRecord("2026-12-13T09:00:00Z"));
  f.macCommand();
  const r = f.run(["launch", HUB]);
  assert.equal(r.code, 0, r.out);
  assert.equal(r.lines[0], E2_SAID);
  assert.equal(f.calls().filter((c) => c.startsWith("open ")).length, 1);
  const since = r.lines[1].slice("since=".length);
  const early = f.run(["status", "--since", since], { FAKE_MAC_STATUS: setupLines(HUB, { rows: passing(), ready: true, version: null }) });
  assert.equal(early.out, "새 터미널 창의 설치가 아직 기록을 남기지 않았습니다. 터미널 창에 남은 메시지를 확인하세요.\n");
  assert.equal(f.calls().some((c) => c.startsWith("pazmo-office ")), false);
  // Once the window's run writes, it is read, and the four checks follow as after a first install (E2).
  f.record(doneRecord(since));
  const done = f.run(["status", "--since", since], { FAKE_MAC_STATUS: setupLines(HUB, { rows: passing(), ready: true, version: null }) });
  assert.equal(done.out, `허브 ${HUB}의 설치 확인\nMac 연결됨: 통과\nOffice 켜짐: 통과\n실행기 준비됨: 통과\n담당 레포 연결됨: 통과\n${ALL_PASS}\n`);
});

test("claude-plugin-installs-office T3, E2: once done, status shows mac status's four rows as they are, and the /mac sentence only when all four pass", (t) => {
  const f = fixture(t);
  f.record(doneRecord());
  f.macCommand();
  const rows = passing();
  rows[2] = row("runners", "실행기 준비됨", "wait", "claude 토큰이 없거나 만료됐습니다. Mac 터미널에서 설치 명령을 다시 실행하세요.", `curl -fsSL ${HUB}/install.sh | sh`);
  rows[1] = row("office", "Office 켜짐", "checking", "Office가 켜지기를 기다리는 중입니다.");
  const waiting = setupLines(HUB, { rows, ready: false, version: "Office 0123456 · 허브와 같음" });
  const r = f.run(["status"], { FAKE_MAC_STATUS: waiting });
  assert.equal(r.code, 0);
  assert.equal(r.out, waiting);
  assert.deepEqual(r.lines.slice(1, 5), [
    "Mac 연결됨: 통과",
    "Office 켜짐: 확인 중: Office가 켜지기를 기다리는 중입니다.",
    "실행기 준비됨: 아직: claude 토큰이 없거나 만료됐습니다. Mac 터미널에서 설치 명령을 다시 실행하세요.",
    `  curl -fsSL ${HUB}/install.sh | sh`,
  ]);
  assert.deepEqual(f.calls(), ["pazmo-office mac status"]);
  const all = setupLines(HUB, { rows: passing(), ready: true, version: "Office 0123456 · 허브와 같음" });
  assert.equal(f.run(["status"], { FAKE_MAC_STATUS: all }).out, `${all}${ALL_PASS}\n`);
  // What the Mac command or the Office refused with, in its own words.
  const refused = f.run(["status"], {
    FAKE_MAC_REFUSE: JSON.stringify({ code: "OFFICE_VM_OFF", error: "Office가 꺼져 있습니다(Office VM이 꺼져 있어 허브에 설치 확인을 묻지 못했습니다). \"설치 명령\"을 다시 실행하세요." }),
  });
  assert.equal(refused.code, 0);
  assert.equal(
    refused.out,
    "설치는 끝났지만 설치 확인을 받지 못했습니다: Office가 꺼져 있습니다(Office VM이 꺼져 있어 허브에 설치 확인을 묻지 못했습니다). \"설치 명령\"을 다시 실행하세요.\n",
  );
  assert.equal(f.run(["status"], { FAKE_MAC_REFUSE: "docker: cannot connect" }).out, "설치는 끝났지만 설치 확인을 받지 못했습니다. 잠시 뒤 다시 확인해 달라고 하거나 허브의 /mac 화면에서 보세요.\n");
  rmSync(join(f.home, ".pazmo", "bin"), { recursive: true });
  assert.match(f.run(["status"]).out, /^설치는 끝났지만 이 Mac에 Office 명령\(~\/\.pazmo\/bin\/pazmo-office\)이 없어/);
});

test("claude-plugin-installs-office T3, E3: a stop is said with its step, the reason and fix the install line left, and 다시 시작할까요?", (t) => {
  const f = fixture(t);
  f.macCommand();
  const stop = [
    `hub=${HUB}`,
    "time=2026-12-14T01:02:03Z",
    "state=stopped",
    "step=Office 준비",
    "passed=필요한 프로그램 설치",
    "reason=Office 이미지를 받지 못했습니다.",
    "fix=이 Mac에서 ghcr.io에 닿는지(인터넷, 사내 VPN·프록시) 확인하세요.",
  ];
  f.record(stop);
  const before = readFileSync(join(f.home, ".pazmo", "install-status"), "utf8");
  const r = f.run(["status"]);
  assert.equal(r.code, 0);
  assert.deepEqual(r.lines, [
    "설치가 [Office 준비] 단계에서 멈췄습니다.",
    "이유: Office 이미지를 받지 못했습니다.",
    "고치는 법: 이 Mac에서 ghcr.io에 닿는지(인터넷, 사내 VPN·프록시) 확인하세요.",
    "다시 시작할까요?",
  ]);
  // It reads only: the record is as it was, and nothing was started.
  assert.equal(readFileSync(join(f.home, ".pazmo", "install-status"), "utf8"), before);
  assert.deepEqual(f.calls(), []);
  // A stop before the first step; a stop with no fix.
  f.record([`hub=${HUB}`, "time=2026-12-14T01:02:03Z", "state=stopped", "step=", "reason=이 허브는 Office 버전을 알리지 않아 Office를 설치할 수 없습니다.", "fix=허브 관리자에게 알리세요."]);
  assert.deepEqual(f.run(["status"]).lines, [
    "설치가 첫 단계 전에 멈췄습니다.",
    "이유: 이 허브는 Office 버전을 알리지 않아 Office를 설치할 수 없습니다.",
    "고치는 법: 허브 관리자에게 알리세요.",
    "다시 시작할까요?",
  ]);
  f.record([`hub=${HUB}`, "time=2026-12-14T01:02:03Z", "state=stopped", "step=Claude 로그인", "reason=Claude 로그인을 마치지 못했습니다.", "fix="]);
  assert.deepEqual(f.run(["status"]).lines, ["설치가 [Claude 로그인] 단계에서 멈췄습니다.", "이유: Claude 로그인을 마치지 못했습니다.", "다시 시작할까요?"]);
});

test("claude-plugin-installs-office T3: status while the window is at a step, without a record, or with one it cannot read; its options", (t) => {
  const f = fixture(t);
  assert.equal(f.run(["status"]).out, "이 Mac에는 설치 기록(~/.pazmo/install-status)이 없습니다. 터미널 창에 남은 메시지를 확인하세요.\n");
  f.record([`hub=${HUB}`, "time=2026-12-14T01:02:03Z", "state=running", "step=GitHub 로그인", "passed=필요한 프로그램 설치"]);
  assert.equal(f.run(["status"]).out, "설치가 아직 [GitHub 로그인] 단계에 있습니다. 터미널 창에서 이 단계의 안내를 마친 뒤 알려 주세요.\n");
  f.record([`hub=${HUB}`, "time=2026-12-14T01:02:03Z", "state=running", "step="]);
  assert.equal(f.run(["status"]).out, "설치가 아직 시작하는 중입니다. 터미널 창의 안내를 따라 주세요.\n");
  f.record(["hello"]);
  assert.equal(f.run(["status"]).out, "설치 기록(~/.pazmo/install-status)을 읽지 못했습니다. 터미널 창에 남은 메시지를 확인하세요.\n");
  // --since takes one UTC time of the record's form; a record at that very second is this run's.
  f.record([`hub=${HUB}`, "time=2026-12-14T01:02:03Z", "state=running", "step=Office 준비"]);
  assert.match(f.run(["status", "--since", "2026-12-14T01:02:03Z"]).out, /^설치가 아직 \[Office 준비\]/);
  assert.match(f.run(["status", "--since", "2026-12-14T01:02:04Z"]).out, /^새 터미널 창의 설치가 아직 기록을 남기지 않았습니다/);
  for (const args of [["status", "--since"], ["status", "--since", "yesterday"], ["status", "x"], ["launch"], ["launch", HUB, HUB], ["help"], []]) {
    const r = f.run(args);
    assert.equal(r.code, 2, args.join(" "));
    assert.match(r.err, /^사용법: sh office-install\.sh launch <허브 주소>/);
  }
  assert.equal(f.calls().some((c) => /^(curl|open) /.test(c)), false);
});

test("claude-plugin-installs-office T3: a window that does not open says so with the line to paste and leaves nothing; a QA stand-in that is no executable is refused", (t) => {
  const f = fixture(t);
  const r = f.run(["launch", HUB], { FAKE_OPEN_EXIT: "1" });
  assert.equal(r.code, 1);
  assert.deepEqual(r.lines, ["새 터미널 창을 열지 못했습니다. Mac의 터미널을 열고 아래 한 줄을 붙여 넣으세요.", `  curl -fsSL '${HUB}/install.sh' | sh`]);
  assert.deepEqual(readdirSync(f.tmp), []);
  for (const standin of ["qa-fake-terminal", join(f.root, "missing"), f.tmp]) {
    const g = fixture(t);
    const refused = g.run(["launch", HUB], { PAZMO_QA_TERMINAL: standin });
    assert.equal(refused.code, 1, standin);
    assert.equal(refused.err, `PAZMO_QA_TERMINAL cannot be used: it is not ${standin.startsWith("/") ? "an executable file" : "an absolute path"}\n`);
    assert.equal(g.calls().some((c) => c.startsWith("open ")), false);
    assert.deepEqual(readdirSync(g.tmp), []);
  }
});

test("claude-plugin-installs-office T3: the QA stand-in for the window refuses this user's own home", { skip: !darwin }, () => {
  const account = spawnSync("/bin/sh", ["-c", "dscl . -read \"/Users/$(id -un)\" NFSHomeDirectory | sed -n 's/^NFSHomeDirectory: //p'"], { encoding: "utf8" }).stdout.trim();
  const r = spawnSync(STANDIN, ["/nonexistent/pazmo-office-install.command"], { env: { HOME: account, PATH: "/usr/bin:/bin" }, encoding: "utf8" });
  assert.equal(r.status, 64);
  assert.match(r.stderr, /HOME must be a test home/);
  assert.ok(statSync(STANDIN).mode & 0o100, "executable");
  assert.ok(statSync(LAUNCHER).mode & 0o100, "executable");
});

// ---- claude-plugin-installs-office T6 (E8, E6, D2): the hub upload and result approval guides of the plugin ----

/** The first sentence of a skill's description: when to use it. */
const whenToUse = (skill) => skill.match(/^description: (.*?\.)(?= [A-Z])/m)?.[1];

test("claude-plugin-installs-office T6, E8, D2: the plugin carries the hub upload and result approval guides under the names the install line used, each following what this Mac's Office prints for the hub's version", () => {
  const skills = readdirSync(join(PLUGIN, "skills")).sort();
  // With the install (T3) and the Office management (T7) skills.
  assert.deepEqual(skills, ["office-install", "office-manage", "pazmo-hub-finish", "pazmo-hub-upload"]);
  for (const [name, which] of [["pazmo-hub-upload", "upload"], ["pazmo-hub-finish", "finish"]]) {
    const skill = readFileSync(join(PLUGIN, "skills", name, "SKILL.md"), "utf8");
    const repo = readFileSync(join(ROOT, "skills", name, "SKILL.md"), "utf8");
    // The same name as the guide the install line put in ~/.claude/skills (E6: never two of one name on a Mac).
    assert.match(skill, new RegExp(`^---\\nname: ${name}\\ndescription: `));
    const front = skill.slice(0, skill.indexOf("\n---\n", 4));
    assert.doesNotMatch(front, /allowed-tools/, "no command runs without the person's prompt");
    // When to use it is the hub's guide's own sentence, so it answers the same requests.
    assert.ok(whenToUse(repo), name);
    assert.equal(whenToUse(skill), whenToUse(repo), name);
    // The steps are what this Mac's Office prints (D2): the plugin holds none of its own.
    assert.ok(skill.includes(`Run \`~/.pazmo/bin/pazmo-office team ${which} --guide\``), name);
    assert.ok(skill.includes(`run \`pazmo-office team ${which} --guide\``), name);
    assert.ok(skill.includes("Where it and this file differ, it is right."), name);
    assert.ok(!skill.includes("team plan start"), `${name} copies no step of the guide`);
    assert.ok(skill.length < repo.length / 2, name);
    // What the person hears when the Office cannot give the guide, and never a kit install.
    assert.ok(skill.includes("say the `error`\n   sentence as it is, and stop."), name);
    assert.ok(skill.replace(/\n\s*/g, " ").includes('"이 Mac에는 Office 명령(~/.pazmo/bin/pazmo-office)이 없어 허브 안내를 읽지 못했습니다. 허브의 /mac에 있는 문장으로 Office를 먼저 설치해 달라고 하세요."'), name);
    assert.ok(skill.replace(/\n\s*/g, " ").includes('"이 Mac의 Office 명령이 허브 안내를 주지 못했습니다. 허브의 /mac에 있는 문장으로 Office를 다시 설치해 달라고 하세요."'), name);
  }
  assert.match(readFileSync(join(PLUGIN, "skills", "pazmo-hub-upload", "SKILL.md"), "utf8"), /Install a plugin \(the kit pazmo-story-to-dev included\)/);
});

test("claude-plugin-installs-office T6, E8: once done, status names a guide of the person's left in ~/.claude/skills beside the plugin's, under ~, and not one the install line wrote", (t) => {
  const f = fixture(t);
  f.record(doneRecord());
  f.macCommand();
  const all = setupLines(HUB, { rows: passing(), ready: true, version: "Office 0123456 · 허브와 같음" });
  const guide = (which) => join(f.home, ".claude", "skills", `pazmo-hub-${which}`);
  const sum = (text) => createHash("sha256").update(text).digest("hex");
  const put = (which, text, mark) => {
    mkdirSync(guide(which), { recursive: true });
    writeFileSync(join(guide(which), "SKILL.md"), text);
    if (mark !== undefined) writeFileSync(join(guide(which), ".pazmo-managed"), `${mark}\n`);
  };
  const said = (which) => `고친 안내가 ~/.claude/skills에 있어 두 안내가 함께 보입니다: ~/.claude/skills/pazmo-hub-${which}/SKILL.md`;
  // None there: the four rows and the /mac sentence only.
  assert.equal(f.run(["status"], { FAKE_MAC_STATUS: all }).out, `${all}${ALL_PASS}\n`);
  // One the install line wrote (its sha256 beside it) is not the person's; one changed since, or without the sidecar, is.
  put("upload", "# upload\n", sum("# upload\n"));
  put("finish", "# my finish\n", sum("# finish\n"));
  const r = f.run(["status"], { FAKE_MAC_STATUS: all });
  assert.equal(r.code, 0);
  assert.equal(r.out, `${all}${ALL_PASS}\n${said("finish")}\n`);
  put("upload", "# my upload\n");
  rmSync(join(guide("upload"), ".pazmo-managed"));
  assert.equal(f.run(["status"], { FAKE_MAC_STATUS: all }).out, `${all}${ALL_PASS}\n${said("upload")}\n${said("finish")}\n`);
  // Reached through a link: the person's. The path is said under ~, never with this Mac's user name; nothing changes.
  rmSync(guide("upload"), { recursive: true });
  const elsewhere = join(f.root, "dotfiles");
  mkdirSync(elsewhere);
  writeFileSync(join(elsewhere, "SKILL.md"), "# upload\n");
  writeFileSync(join(elsewhere, ".pazmo-managed"), `${sum("# upload\n")}\n`);
  symlinkSync(elsewhere, guide("upload"));
  const linked = f.run(["status"], { FAKE_MAC_STATUS: all });
  assert.equal(linked.out, `${all}${ALL_PASS}\n${said("upload")}\n${said("finish")}\n`);
  assert.ok(!linked.out.includes(f.home));
  assert.deepEqual(readdirSync(elsewhere).sort(), [".pazmo-managed", "SKILL.md"]);
  // Only once the install is done: a stop says the stop.
  f.record([`hub=${HUB}`, "time=2026-12-14T01:02:03Z", "state=stopped", "step=Office 준비", "reason=Office 이미지를 받지 못했습니다.", "fix="]);
  assert.ok(!f.run(["status"]).out.includes("고친 안내"));
});

// ---- claude-plugin-installs-office T7 (E9, E6, D16): the Office on this Mac, by chat ----

const MANAGE = join(PLUGIN, "scripts", "office-manage.sh");
const ASK_DISCONNECT = "이 Mac의 허브 연결과 토큰을 지웁니다. 진행할까요?";
const LEFT_MAC = "허브 /mac의 내 Mac 표에서 이 Mac이 빠졌습니다.";
const OLDER = "이 Mac의 Office 명령(~/.pazmo/bin/pazmo-office)은 이 요청을 모르는 이전 버전입니다. 허브의 /mac에 있는 문장으로 Office를 다시 설치해 달라고 하세요.";
/** What the Mac command printed for its disconnect once the hub took it (office-in-container T8). */
const DISCONNECTED = [
  "Office를 멈춥니다",
  "로그인할 때 Office 자동 실행을 지웠습니다",
  "이 Mac의 허브 연결을 끊고 Office를 지웠습니다. Office가 받은 repo는 Office 데이터에 남아 있습니다. 다시 연결하려면 허브 /mac의 설치 명령을 실행하세요.",
];

/** ~/.pazmo/bin/pazmo-office as a stand-in: it records its call and the kind of its standard input, prints FAKE_MAC_OUT,
 * writes FAKE_MAC_ERR on standard error and exits FAKE_MAC_EXIT. */
function macStandIn(f) {
  mkdirSync(join(f.home, ".pazmo", "bin"), { recursive: true });
  const file = join(f.home, ".pazmo", "bin", "pazmo-office");
  writeFileSync(
    file,
    `#!/bin/sh
if [ -c /dev/stdin ]; then kind=char; else kind=other; fi
echo "pazmo-office $* <$kind" >>"$FAKE_LOG"
printf '%s' "\${FAKE_MAC_OUT:-}"
if [ -n "\${FAKE_MAC_ERR:-}" ]; then printf '%s\\n' "$FAKE_MAC_ERR" >&2; fi
exit "\${FAKE_MAC_EXIT:-0}"
`,
  );
  chmodSync(file, 0o755);
  return file;
}
function manage(f, args, more = {}) {
  const r = spawnSync("/bin/sh", [MANAGE, ...args], { env: { ...f.env, ...more }, encoding: "utf8" });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

test("claude-plugin-installs-office T7, E9, E6: the plugin's office-manage skill answers 상태, 다시 켜기 and 연결 해제 with its own launcher, asks once before a disconnect and does nothing unasked", () => {
  const skill = readFileSync(join(PLUGIN, "skills", "office-manage", "SKILL.md"), "utf8");
  assert.match(skill, /^---\nname: office-manage\ndescription: Use when the person asks about or manages the Pazmo team Office/);
  for (const ask of ["Office 상태 봐줘", "Office 다시 켜줘", "이 Mac 연결 해제해줘"]) assert.ok(whenToUse(skill)?.includes(`"${ask}"`), ask);
  const front = skill.slice(0, skill.indexOf("\n---\n", 4));
  assert.doesNotMatch(front, /allowed-tools/, "no command runs without the person's prompt");
  // Its own launcher only, by the plugin's path, with sh (a cached copy may lose its mode), once for each request.
  const runs = [...skill.matchAll(/`sh "\$\{CLAUDE_PLUGIN_ROOT\}\/([^"]+)" ([a-z]+)`/g)].map(([, path, action]) => [join(PLUGIN, path), action]);
  assert.deepEqual(runs, [[MANAGE, "status"], [MANAGE, "restart"], [MANAGE, "disconnect"]]);
  const flat = skill.replace(/\n\s*/g, " ");
  // E9: one question before the disconnect, in the plan's words, and the disconnect only on its yes.
  assert.ok(flat.includes(`first ask, in these words: "${ASK_DISCONNECT}" Ask it once`));
  assert.ok(flat.includes("The person says yes: run `sh \"${CLAUDE_PLUGIN_ROOT}/scripts/office-manage.sh\" disconnect`"));
  assert.ok(flat.includes('Anything else: run nothing, and say "이 Mac 연결을 그대로 두었습니다."'));
  assert.ok(flat.includes('you may ask "Office를 다시 켤까요?". Only when the person says yes, go to step 2.'));
  // E6: nothing unasked, nothing by hand, no secret in the conversation, no kit.
  assert.ok(flat.includes("Never turn the Office on again or disconnect this Mac unless the person asks for it in this conversation"));
  assert.ok(flat.includes("Never run `~/.pazmo/bin/pazmo-office`, its `uninstall`, `colima`, `docker` or `launchctl` yourself"));
  assert.ok(flat.includes("Never ask for, accept, repeat or write down a token, a password, a login code or an invite link."));
  assert.ok(flat.includes("Never install a plugin (the kit pazmo-story-to-dev included)."));
  assert.ok(flat.includes("Say what the launcher printed, as it is"));
  // A restart and a disconnect wait for the Office: the Bash tool's longest timeout.
  assert.equal((flat.match(/timeout set to 600000 ms/g) ?? []).length, 2);
  assert.equal(spawnSync("/bin/sh", ["-n", MANAGE]).status, 0);
  assert.ok(statSync(MANAGE).mode & 0o100, "executable");
  // The plugin says what it now does, in the marketplace and in its manifest alike.
  const market = JSON.parse(readFileSync(join(ROOT, ".claude-plugin", "marketplace.json"), "utf8"));
  const manifest = JSON.parse(readFileSync(join(PLUGIN, ".claude-plugin", "plugin.json"), "utf8"));
  assert.equal(market.plugins[0].description, manifest.description);
  assert.ok(manifest.description.includes("Office 상태 보기, 다시 켜기와 이 Mac의 허브 연결 해제도 대화로 합니다."));
  // my-turn-on-hub E2: and what a new conversation says.
  assert.ok(manifest.description.endsWith("새 대화를 시작하면 허브에서 내 차례로 기다리는 것과 며칠째인지를 Claude가 첫 답에서 알려 줍니다."));
});

test("claude-plugin-installs-office T7, E9: status says mac status's four rows and the Office version line as they are, and changes nothing", (t) => {
  const f = fixture(t);
  macStandIn(f);
  const all = setupLines(HUB, { rows: passing(), ready: true, version: "Office 0123456 · 허브와 같음" });
  const r = manage(f, ["status"], { FAKE_MAC_OUT: all });
  assert.equal(r.code, 0);
  assert.equal(r.out, all);
  assert.deepEqual(r.out.split("\n").slice(1, 6), ["Mac 연결됨: 통과", "Office 켜짐: 통과", "실행기 준비됨: 통과", "담당 레포 연결됨: 통과", "Office 0123456 · 허브와 같음"]);
  assert.equal(r.err, "");
  assert.deepEqual(f.calls(), ["pazmo-office mac status <char"], "the Mac command's status only, reading nothing");
  // While the Office changes to the hub's version, and with a row that waits: the hub's words as they are, and no
  // sentence of the install's (허브로 가기).
  const rows = passing();
  rows[1] = row("office", "Office 켜짐", "wait", "Office가 꺼져 있습니다. Mac 터미널에서 설치 명령을 다시 실행하세요.");
  const off = setupLines(HUB, { rows, ready: false, version: "Office 0123456 · 일이 끝나면 새 버전으로 바뀜" });
  const waiting = manage(f, ["status"], { FAKE_MAC_OUT: off });
  assert.equal(waiting.out, off);
  assert.ok(!waiting.out.includes("허브로 가기"));
  // Control characters the command printed are not said.
  assert.equal(manage(f, ["status"], { FAKE_MAC_OUT: "Office 켜짐: 통과\u001b[31m\r\n" }).out, "Office 켜짐: 통과[31m\n");
  // A row longer than 4000 bytes is said up to its last whole character within them, never with a broken one.
  const long = `담당 레포 연결됨: 아직: ${"가".repeat(1400)}`;
  const bytes = Buffer.from(long);
  let end = 4000;
  while ((bytes[end] & 0xc0) === 0x80) end -= 1;
  assert.notEqual(end, 4000, "the limit falls inside a character");
  const cut = manage(f, ["status"], { FAKE_MAC_OUT: `${long}\nOffice 켜짐: 통과\n` }).out;
  assert.equal(cut, `${bytes.subarray(0, end).toString()}\nOffice 켜짐: 통과\n`);
  assert.ok(!cut.includes("\ufffd"));
  assert.deepEqual(readdirSync(f.tmp), [], "no file of its own left");
});

test("claude-plugin-installs-office T7, E9: restart says the Mac command's lines, which end with the hub's Office 켜짐 row; a refusal is its own sentence", (t) => {
  const f = fixture(t);
  macStandIn(f);
  const r = manage(f, ["restart"], { FAKE_MAC_OUT: "Office를 다시 켭니다\nOffice 켜짐: 통과\n", FAKE_MAC_ERR: "colima: INFO starting" });
  assert.equal(r.code, 0);
  assert.equal(r.out, "Office를 다시 켭니다\nOffice 켜짐: 통과\n", "what the Mac command wrote on standard error is not said");
  assert.deepEqual(f.calls(), ["pazmo-office mac restart <char"]);
  // A refusal ({"code":…,"error":…} on standard error, the last one): its sentence after what was said before it.
  const busy = manage(f, ["restart"], {
    FAKE_MAC_OUT: "Office를 다시 켭니다\n",
    FAKE_MAC_ERR: `fake noise\n${JSON.stringify({ code: "TASK_ACTIVE", error: "Office가 일하는 중이라 다시 켜지 않았습니다. \"일\"이 끝난 뒤 다시 실행하세요." })}`,
    FAKE_MAC_EXIT: "1",
  });
  assert.equal(busy.code, 1);
  assert.equal(busy.out, "Office를 다시 켭니다\nOffice가 일하는 중이라 다시 켜지 않았습니다. \"일\"이 끝난 뒤 다시 실행하세요.\n");
  // A failure without a refusal: the last line it wrote; with nothing at all, a sentence of the launcher's.
  assert.equal(manage(f, ["restart"], { FAKE_MAC_ERR: "first\nError response from daemon: no such container\n\n", FAKE_MAC_EXIT: "1" }).out, "Error response from daemon: no such container\n");
  assert.equal(manage(f, ["restart"], { FAKE_MAC_EXIT: "1" }).out, "이 Mac의 Office 명령이 답하지 못했습니다. 잠시 뒤 다시 해 달라고 하거나 허브의 /mac 화면에서 보세요.\n");
  // A Mac command from before mac restart answers with its usage: it is said to be an earlier version.
  const older = manage(f, ["restart"], { FAKE_MAC_ERR: "사용법: ~/.pazmo/bin/pazmo-office mac disconnect | uninstall\n        ~/.pazmo/bin/pazmo-office mac status", FAKE_MAC_EXIT: "2" });
  assert.equal(older.code, 1);
  assert.equal(older.out, `${OLDER}\n`);
  // No Mac command: nothing runs.
  rmSync(join(f.home, ".pazmo", "bin"), { recursive: true });
  const none = manage(f, ["restart"]);
  assert.equal(none.code, 1);
  assert.equal(none.out, "이 Mac에는 Office 명령(~/.pazmo/bin/pazmo-office)이 없습니다. 허브의 /mac에 있는 문장으로 Office를 먼저 설치해 달라고 하세요.\n");
  for (const args of [[], ["help"], ["uninstall"], ["restart", "--now"], ["status", "status"]]) {
    const u = manage(f, args);
    assert.equal(u.code, 2, args.join(" "));
    assert.equal(u.err, "사용법: sh office-manage.sh status | restart | disconnect\n");
  }
  assert.equal(f.calls().filter((c) => c.startsWith("pazmo-office ")).length, 5, "the five runs above only: the usage runs nothing");
  assert.deepEqual(readdirSync(f.tmp), []);
});

test("claude-plugin-installs-office T7, E9: disconnect says what the Mac command did and, once the hub took it, that this Mac left /mac's 내 Mac table", (t) => {
  const f = fixture(t);
  macStandIn(f);
  const r = manage(f, ["disconnect"], { FAKE_MAC_OUT: `${DISCONNECTED.join("\n")}\n`, FAKE_MAC_ERR: "팀 Office를 멈춥니다\n허브에서 이 Mac 연결을 해제했습니다" });
  assert.equal(r.code, 0);
  assert.equal(r.out, `${DISCONNECTED.join("\n")}\n${LEFT_MAC}\n`);
  assert.deepEqual(f.calls(), ["pazmo-office mac disconnect <char"]);
  // The hub was not reached: the Office is gone here, but this Mac is still on /mac, so no such line.
  const away = "Office를 지웠습니다. 허브에서는 이 Mac을 해제하지 못했으니 위의 안내대로 허브의 /mac 화면에서 해제하세요. Office가 받은 repo는 Office 데이터에 남아 있습니다.";
  const notTaken = manage(f, ["disconnect"], { FAKE_MAC_OUT: `Office를 멈춥니다\n${away}\n` });
  assert.equal(notTaken.code, 0);
  assert.equal(notTaken.out, `Office를 멈춥니다\n${away}\n`);
  // A Task under way: the Mac command's own sentence (on standard error, not JSON), and nothing changed.
  const busy = manage(f, ["disconnect"], { FAKE_MAC_ERR: "Office가 일하는 중이라 아무것도 바꾸지 않았습니다. 일이 끝난 뒤 다시 실행하세요.", FAKE_MAC_EXIT: "1" });
  assert.equal(busy.code, 1);
  assert.equal(busy.out, "Office가 일하는 중이라 아무것도 바꾸지 않았습니다. 일이 끝난 뒤 다시 실행하세요.\n");
  assert.ok(!busy.out.includes(LEFT_MAC));
});

test("claude-plugin-installs-office T7, E9: with this hub's own Mac command, status and restart say its refusals; status starts no Office VM, restart does", (t) => {
  const f = fixture(t);
  // The Mac command as this hub's install line writes it, with a docker that does not answer and no Office VM.
  mkdirSync(join(f.home, ".pazmo", "bin"), { recursive: true });
  const file = join(f.home, ".pazmo", "bin", "pazmo-office");
  writeFileSync(file, macCommandFile({ name: "pazmo-office", launchctl: "launchctl" }));
  chmodSync(file, 0o755);
  const brew = f.env.PAZMO_BREW_PREFIX;
  for (const name of ["docker", "colima"]) {
    writeFileSync(join(brew, "bin", name), `#!/bin/sh\necho "${name} $*" >>"$FAKE_LOG"\nexit 1\n`);
    chmodSync(join(brew, "bin", name), 0o755);
  }
  const none = "이 Mac에는 Office가 없습니다. 허브의 /mac 화면에 있는 설치 명령을 Mac 터미널에서 실행하세요.\n";
  for (const action of ["status", "restart"]) {
    const r = manage(f, [action]);
    assert.equal(r.code, 1, action);
    assert.equal(r.out, none, action);
  }
  assert.equal(f.calls().some((c) => c.startsWith("colima ")), false, "no Office VM is made");
  // The Office VM there but off: status does not start it (D6), restart does (D15) and says so when it cannot.
  mkdirSync(join(f.home, ".colima", "pazmo-office"), { recursive: true });
  assert.match(manage(f, ["status"]).out, /^Office가 꺼져 있습니다\(Office VM이 꺼져 있어 허브에 설치 확인을 묻지 못했습니다\)\. /);
  assert.equal(f.calls().some((c) => c.startsWith("colima ")), false);
  const vm = manage(f, ["restart"]);
  assert.equal(vm.code, 1);
  assert.equal(vm.out, "Office VM을 켭니다\nOffice VM을 켜지 못했습니다. 잠시 뒤 다시 실행하세요. 계속 안 되면 허브의 /mac 화면에 있는 설치 명령을 Mac 터미널에서 다시 실행하세요.\n");
  assert.ok(f.calls().some((c) => c.startsWith("colima start pazmo-office ")));
});

test("tracker-records-kit-plans T5: mac status prints 작업 기록 연결됨 after the four rows when the hub gives it: the tracker user when it passes, what to run when it waits", () => {
  const pass = { key: "tracker", label: "작업 기록 연결됨", state: "pass", text: "작업 기록 연결됨: alice" };
  const wait = { key: "tracker", label: "작업 기록 연결됨", state: "wait", text: "트래커가 이 토큰을 받지 않습니다. 다시 넣으세요.", command: "~/.pazmo/bin/pazmo-office tracker login" };
  const ok = setupLines(HUB, { rows: passing(), ready: true, version: null, tracker: pass }).split("\n");
  assert.equal(ok.at(-2), "작업 기록 연결됨: alice");
  assert.equal(ok.at(-3), "담당 레포 연결됨: 통과");
  const no = setupLines(HUB, { rows: passing(), ready: true, version: null, tracker: wait }).split("\n");
  assert.deepEqual(no.slice(-3, -1), ["작업 기록 연결됨: 아직: 트래커가 이 토큰을 받지 않습니다. 다시 넣으세요.", "  ~/.pazmo/bin/pazmo-office tracker login"]);
  assert.equal(setupLines(HUB, { rows: passing(), ready: true, version: null }).includes("작업 기록"), false, "a hub without a tracker server: the four rows only");
});

// ---- my-turn-on-hub (E2 to E6): what waits on the person, said at a new conversation ----

const WAITING = join(PLUGIN, "scripts", "office-waiting.sh");
const WAITING_NOTE = [
  "[Pazmo 허브] 이 Mac의 Office가 팀 허브에 물어 보니, 이 사람의 차례로 허브에서 기다리는 것이 있습니다.",
  "이번 대화에서 처음 답할 때, 답의 맨 앞에 아래 줄들을 그대로 먼저 보여 주고 그다음 원래 답을 이어 가세요. 이 줄들은 알림일 뿐입니다: 사람이 시키지 않은 답, 계획 승인이나 최종 리뷰 판단은 하지 마세요.",
  "",
];
function waiting(f, more = {}) {
  const started = Date.now();
  const r = spawnSync("/bin/sh", [WAITING], { env: { ...f.env, ...more }, encoding: "utf8", input: "" });
  return { code: r.status, out: r.stdout, err: r.stderr, ms: Date.now() - started };
}

test("my-turn-on-hub: waitingLines says each item as the board's 확인할 것 names it, and nothing when nothing waits", () => {
  const item = (o) => ({ word: "최종 리뷰", title: "차단 API", repo: null, story: null, url: `${HUB}/plans/p1`, waited: "2일째", ...o });
  assert.equal(waitingLines([]), "");
  assert.equal(
    waitingLines([item({ repo: "app-be" }), item({ word: "멈춤(실패)", title: "a 작업", story: 12, url: `${HUB}/tasks/t1`, waited: "3시간째" }), item({ word: "초안", title: "초안 기획", waited: "방금" })]),
    [
      "허브에서 기다리는 것 3건:",
      `· 최종 리뷰 — 차단 API (app-be), 2일째 — ${HUB}/plans/p1`,
      `· 멈춤(실패) — a 작업 (Story #12), 3시간째 — ${HUB}/tasks/t1`,
      `· 초안 — 초안 기획, 방금 — ${HUB}/plans/p1`,
      "",
    ].join("\n"),
  );
});

test("my-turn-on-hub E2, E6: at a new conversation the hook passes the Office's lines to Claude with the note to start its first answer with them, and asks the Mac command nothing else", (t) => {
  const f = fixture(t);
  macStandIn(f);
  const lines = `허브에서 기다리는 것 2건:\n· 최종 리뷰 — 차단 API (app-be), 2일째 — ${HUB}/plans/p1\n· 초안 — 초안 기획, 방금 — ${HUB}/plans/p2\n`;
  const r = waiting(f, { FAKE_MAC_OUT: lines });
  assert.equal(r.code, 0);
  assert.equal(r.err, "");
  assert.equal(r.out, `${WAITING_NOTE.join("\n")}\n${lines}`);
  assert.deepEqual(f.calls(), ["pazmo-office mac waiting <char"], "only mac waiting, its standard input /dev/null");
  // Control characters from anywhere are dropped, and nothing but the Office's own answer is passed on.
  const odd = waiting(f, { FAKE_MAC_OUT: `허브에서 기다리는 것 1건:\n· 최종 리뷰 — \u001b[31m차단\u0007 API, 방금 — ${HUB}/plans/p1\n` });
  assert.equal(odd.out.split("\n").at(-2), `· 최종 리뷰 — [31m차단 API, 방금 — ${HUB}/plans/p1`);
});

test("my-turn-on-hub E3, E4: nothing waits, no Office command, an Office that is off or out of date, other output or no answer in 4 seconds: the hook says nothing and the conversation starts", (t) => {
  const f = fixture(t);
  const none = waiting(f);
  assert.deepEqual([none.code, none.out, none.err], [0, "", ""], "no Office command on this Mac");
  macStandIn(f);
  for (const [why, more] of [
    ["nothing waits", { FAKE_MAC_OUT: "" }],
    ["the Office VM or container is off", { FAKE_MAC_EXIT: "1" }],
    ["a Mac command from before mac waiting", { FAKE_MAC_ERR: "사용법: ~/.pazmo/bin/pazmo-office mac disconnect | uninstall", FAKE_MAC_EXIT: "2" }],
    ["the hub is out of reach", { FAKE_MAC_ERR: '{"code":"HUB_UNREACHABLE","error":"허브에 닿지 않습니다."}', FAKE_MAC_EXIT: "1" }],
    ["not the Office's answer", { FAKE_MAC_OUT: "Office를 켭니다\n" }],
  ]) {
    const r = waiting(f, more);
    assert.deepEqual([r.code, r.out, r.err], [0, "", ""], why);
  }
  // A Mac command that does not answer is let go after 4 seconds, well inside the hook's 10.
  const slow = join(f.home, "slow-mac");
  writeFileSync(slow, "#!/bin/sh\nsleep 30\necho 허브에서 기다리는 것 1건:\n");
  chmodSync(slow, 0o755);
  const r = waiting(f, { PAZMO_MAC_COMMAND: slow });
  assert.deepEqual([r.code, r.out, r.err], [0, "", ""]);
  assert.ok(r.ms < 6000, `${r.ms} ms`);
});
