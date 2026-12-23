#!/usr/bin/env bash
set -u
# QA checks for docs/stories/easy-tracker-setup.md (E1 to E14). bash qa/easy-tracker-setup.run.sh starts the Hub, makes
# the test data and runs these. Alone: BASE_URL=http://127.0.0.1:<Hub> QA_STATE=<its state folder>
#   bash qa/easy-tracker-setup.sh [fresh | mac | talk | vm | model-full | model-without]
#   fresh: E1 on a Hub nobody has set. mac: E3, E4, E8, E9, E12 to E14 and the commands behind E5 and E10 on test Macs (QA_STATE
#   is the run script's mac folder; no browser). talk: E5 and E10 as conversations with the real claude on such Macs. vm: E3 and E9 on a real Office VM. model-*: E6 (and E11 on model-full), while the run script's --model has the two
#   Offices running with the real claude on a fake Jira (jira.json and jira-calls.jsonl are what it holds and was asked).
# QA_STATE holds session.<member>, proxy.<member> (the port that signs a browser in as them), state.json and before.json
# (what the Hub from before said); QA_HUB_DB is that Hub's test database. The page is used in this Mac's Chrome, headless, with a profile of its own, over its
# DevTools port (nothing is installed): real clicks and typing, and only what is really visible counts as shown.
# The checks run in order on one Hub: a rerun needs the run script's new data. QA_SHOTS=<folder> keeps screenshots.
BASE_URL="${BASE_URL:?set BASE_URL}"
QA_STATE="${QA_STATE:?set QA_STATE}"
ROOT=$(cd "$(dirname "$0")/.." && pwd) || exit 1
W=$(mktemp -d) || exit 1
CHROME_PID=""
cleanup() { if [ -n "$CHROME_PID" ]; then kill "$CHROME_PID" 2>/dev/null; wait "$CHROME_PID" 2>/dev/null; sleep 0.5; fi; rm -rf "${W:?}"; }
trap cleanup EXIT
# ---- mac: E3, E4, E8, E9, E12 to E14, and the commands behind E5 and E10, on the Mac side (the run script's --mac made the Hubs, the test data and the stand-ins).
# ---- talk: E5 and E10 as conversations with the real claude (its --talk).
# ---- vm: E3 and E9 once more on a real Office VM and Office container (its --vm).
if [ "${1:-}" = mac ] || [ "${1:-}" = talk ] || [ "${1:-}" = vm ]; then
  cat >"$W/terminal.py" <<'PY'
# A terminal of its own for one command: what comes on standard input is typed there, what it shows goes to standard output.
import os, pty, select, signal, sys
pid, fd = pty.fork()
if pid == 0:
    os.execv(sys.argv[1], sys.argv[1:])
signal.signal(signal.SIGTERM, lambda *_: (os.kill(pid, signal.SIGHUP), sys.exit(1)))
watch = [fd, 0]
while True:
    ready = select.select(watch, [], [])[0]
    if 0 in ready:
        typed = os.read(0, 65536)
        if typed: os.write(fd, typed)
        else: watch.remove(0)
    if fd in ready:
        try: shown = os.read(fd, 65536)
        except OSError: break
        if not shown: break
        os.write(1, shown)
sys.exit(os.waitstatus_to_exitcode(os.waitpid(pid, 0)[1]) & 255)
PY
  cat >"$W/mac.mjs" <<'JS'
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { join } from "node:path";
const [terminalPy, mode] = process.argv.slice(2);
const { QA_ROOT: ROOT, QA_OLD: OLD, QA_MAC: M, QA_NODE: NODE, QA_COMMIT: COMMIT } = process.env;
const c = await import(join(ROOT, "scripts/qa-hub-client.mjs"));
const { readMacLink } = await import(join(ROOT, "src/team/mac.ts"));
let failed = 0;
const read = (path) => (existsSync(path) ? readFileSync(path, "utf8") : "");
const lines = (path) => read(path).split("\n").filter(Boolean);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256 = (v) => createHash("sha256").update(v).digest("hex");
const TOKENS = Object.fromEntries(readdirSync(join(M, "tokens")).map((w) => [w, read(join(M, "tokens", w)).trim()]));
/** No line of these checks may show a token either. */
const hidden = (s) => Object.entries(TOKENS).reduce((t, [w, v]) => t.split(v).join(`<${w}'s token>`), s);
const short = (v) => hidden((typeof v === "string" ? v : JSON.stringify(v)) ?? "undefined").replace(/\s+/g, " ").slice(-500);
function check(id, ok, what, got) {
  console.log(`${ok ? "PASS" : "FAIL"} ${id}: ${hidden(what)}${ok || got === undefined ? "" : ` (got ${short(got)})`}`);
  if (!ok) failed = 1;
}
const same = (id, got, want, what) => check(id, isDeepStrictEqual(got, want), what, got);

const HUBS = Object.fromEntries(["jira", "none", "change"].filter((h) => existsSync(join(M, h))).map((h) => [h, {
  dir: join(M, h), front: read(join(M, h, "front.port")).trim(),
  t: c.hubTarget({ hub: "https://hub.example.test", via: `http://127.0.0.1:${read(join(M, h, "port")).trim()}` }),
  S: JSON.parse(read(join(M, h, "state/state.json"))),
}]));
const decode = (s) => s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const page = async (h, who, path) => (await c.hubRequest(h.t, "GET", path, { cookie: h.S.session[who] })).text;
const form = async (h, who, path, from, fields) => {
  const csrf = /name="csrf" value="([^"]+)"/.exec(await page(h, who, from))?.[1];
  const a = await c.hubRequest(h.t, "POST", path, { cookie: h.S.session[who], body: new URLSearchParams([["csrf", csrf], ...fields]) });
  if (a.status >= 400) throw new Error(`POST ${path} as ${who} answered ${a.status}`);
  return a;
};
/** The member's own switch, as the 작업 기록 연동 page shows it. */
const switchOf = async (m) => /작업 기록 (켜짐|꺼짐)/.exec((await page(m.hub, m.who, "/tracker")).replace(/<[^>]+>/g, ""))?.[0] ?? "no switch on the page";

const JIRA = "https://jira.example.com";
const TOKEN_PAGE = `${JIRA}/secure/ViewProfile.jspa?selectedTab=com.atlassian.pats.pats-plugin:jira-user-personal-access-tokens`;
const Q3 = "이 Mac의 Claude Code에 Jira(jira.example.com)가 이미 연결돼 있습니다. 이 연결로 내 작업 기록을 켤까요? [Y/n]";
const Q4 = "Jira에 내 작업 기록을 남길까요? [Y/n]";
const PROMPT = "Jira 토큰을 붙여 넣고 Enter를 누르세요(화면에 보이지 않습니다): ";
const LATER = "나중에 켜려면 ~/.pazmo/bin/pazmo-office tracker on 을 실행하세요.";
const ON = "작업 기록을 켰습니다.";
const LINKED = (who) => `작업 기록 연결됨: qa-${who}`;
/** What `tracker on --check` gives a claude to ask: Q3 without the terminal's [Y/n]. */
const ASK = Q3.replace(" [Y/n]", "");
const TERMINAL = "~/.pazmo/bin/pazmo-office tracker on";
// E12: the address the admin moves the Hub to, and what the member reads then.
const NEXT = "https://jira2.example.com";
const AT_NEXT = (text) => text.replace("jira.example.com", "jira2.example.com");
const MOVED = "허브의 트래커 주소가 바뀌었습니다. 이어서 기록하려면 터미널에서 ~/.pazmo/bin/pazmo-office tracker on 을 실행하세요.";
const LOOKING = "Office가 트래커 토큰을 확인하는 중입니다.";
/** The 작업 기록 연결됨 row of the setup check on /mac, as the member reads it. */
const rowOf = async (m) => {
  const li = (await page(m.hub, m.who, "/mac")).split("<li>").find((x) => x.includes("<b>작업 기록 연결됨</b>")) ?? "";
  return decode((/<\/p><p>([\s\S]*?)<\/p>/.exec(li)?.[1] ?? "no row").replace(/<[^>]+>/g, ""));
};
const LAST_STEP = "==> 내 Mac 연결";
const STEPS = ["필요한 프로그램 설치", "Office 준비", "Claude 로그인", "GitHub 로그인", "내 Mac 연결"];

const terminals = [];
/** One test Mac: its home, its Office VM (outside the home) and, in ~/.claude.json, the Jira connection `claude` ({url, token}). */
class Mac {
  constructor(hub, who, claude, home = join(M, "homes", who)) {
    Object.assign(this, { hub, who, home, vm: join(M, "vms", who), tmp: join(M, "tmps", who) });
    for (const d of [this.home, join(this.vm, "volume"), join(this.vm, "tmp"), join(this.vm, "image/bin"), join(this.vm, "jira"), this.tmp]) mkdirSync(d, { recursive: true, mode: 0o700 });
    const name = `pazmo-qa-${who}`;
    const put = (file, text, mode) => writeFileSync(file, text, { mode });
    put(join(this.vm, "image/bin/docker"), `#!/bin/sh\nFAKE_DOCKER_DIR='${this.vm}/jira' FAKE_DOCKER_DAEMON=colima-${name} exec '${NODE}' '${M}/jira-docker.mjs' '${this.vm}/jira.log' '${ROOT}/tests/fixtures/fake-docker-tracker.mjs' "$@"\n`, 0o755);
    put(join(this.vm, "image/bin/claude"), `#!/bin/sh\nexec '${NODE}' '${M}/claude.mjs' ok "$@"\n`, 0o755);
    put(join(this.vm, "jira/image.env"), `FAKE_TRACKER_STORE=http://127.0.0.1:${JSON.parse(read(join(M, "jira.port"))).listening}\n`);
    put(join(this.home, ".curlrc"), `cacert = "${hub.dir}/tls/ca.pem"\nconnect-to = "hub.example.test:443:127.0.0.1:${hub.front}"\n`);
    put(join(this.home, ".gitconfig"), "[user]\n\tname = QA\n\temail = qa@example.test\n");
    // As Claude Code keeps the servers a person added for every folder.
    put(join(this.home, ".claude.json"), JSON.stringify({ numStartups: 3, mcpServers: { wiki: { type: "stdio", command: "uvx", args: ["mcp-wiki"], env: { WIKI_URL: "https://wiki.example.com" } },
      ...(claude ? { "my jira": { type: "stdio", command: "uvx", args: ["mcp-atlassian"], env: { JIRA_URL: claude.url, JIRA_PERSONAL_TOKEN: claude.token } } } : {}) } }, null, 2), 0o600);
    this.env = { HOME: this.home, TMPDIR: this.tmp, LANG: "en_US.UTF-8", TERM: "xterm-256color", PATH: `${M}/bin:/usr/bin:/bin:/usr/sbin:/sbin`, PAZMO_BREW_PREFIX: `${M}/brew`,
      PAZMO_QA_NAME: name, PAZMO_QA_LAUNCHCTL: join(ROOT, "scripts/qa-fake-launchctl"), PAZMO_QA_CLAUDE_TOKEN_FILE: join(M, "claude-token"),
      QA_VM: this.vm, QA_HUB: hub.dir, QA_FRONT: hub.front, QA_NODE: NODE, QA_ROOT: ROOT, QA_MAC: M, QA_COMMIT: COMMIT };
  }
  /** `argv` at a terminal of its own: `shown` is all it showed. */
  open(argv) {
    const child = spawn("python3", [terminalPy, ...argv], { cwd: "/", env: { ...this.env, PATH: `${this.env.PATH}:${process.env.PATH}` }, stdio: ["pipe", "pipe", "pipe"] });
    const s = { shown: "", at: 0, code: null, child, mac: this };
    child.stdin.on("error", () => {});
    for (const out of [child.stdout, child.stderr]) out.setEncoding("utf8").on("data", (d) => { s.shown += d.replaceAll("\r\n", "\n"); });
    s.done = new Promise((r) => child.on("close", (code) => r((s.code = code))));
    s.type = (text) => child.stdin.write(text);
    /** Waits until `words` show after what was waited for before. */
    s.until = async (words, ms = 60_000) => {
      for (const end = Date.now() + ms; ; await sleep(25)) {
        const i = s.shown.indexOf(words, s.at);
        if (i >= 0) { s.at = i + words.length; return true; }
        if (s.code !== null || Date.now() > end) throw new Error(`${this.who}: "${words}" did not show (exit ${s.code}): ${short(s.shown)}`);
      }
    };
    s.end = async (ms = 60_000) => {
      const over = setTimeout(() => child.kill(), ms);
      await s.done;
      clearTimeout(over);
      return s.code;
    };
    terminals.push(s);
    return s;
  }
  /** The install line as /mac shows it to this member; a Mac that asks to be allowed is allowed by them on the Hub. */
  async install() {
    const shown = /curl -fsSL \S+\/install\.sh \| sh/.exec(decode((await page(this.hub, this.who, "/mac")).replace(/<[^>]+>/g, "")))?.[0];
    if (!shown) throw new Error(`${this.who}: /mac shows no install line`);
    this.line = shown;
    const s = this.open(["/bin/sh", "-c", shown]);
    void (async () => {
      for (let code; s.code === null; await sleep(100)) if (!code && (code = /\/mac\/approve\?code=([A-Z0-9-]+)/.exec(s.shown)?.[1])) return form(this.hub, this.who, "/mac/approve", `/mac/approve?code=${code}`, [["code", code]]);
    })().catch((e) => check("setup", false, `${this.who} allows the Mac`, e.message));
    return s;
  }
  /** The Mac command as a claude's Bash tool runs it, without a terminal. */
  said(...args) {
    const r = spawnSync(join(this.home, ".pazmo/bin/pazmo-office"), args, { env: this.env, input: "", encoding: "utf8", timeout: 60_000 });
    terminals.push({ shown: `${r.stdout}${r.stderr}`, mac: this });
    return { code: r.status, out: r.stdout.trim().split("\n"), refused: /^\{"code".*$/m.exec(r.stderr)?.[0] ?? r.stderr.trim() };
  }
  trackerOn() { return this.open([join(this.home, ".pazmo/bin/pazmo-office"), "tracker", "on"]); }
  /** What Claude Code's file was asked for, and what came of it. */
  asked() { return lines(join(this.vm, "osascript.log")); }
  /** Everything a token could have moved: its hand-overs to the Office, the switch, the Office's token file, starts of the Jira server. */
  moved() {
    return { handed: lines(join(this.vm, "docker.log")).filter((l) => / tracker-login| container tracker on/.test(l)).length, kept: existsSync(join(this.vm, "volume/.pazmo-office/tracker-token")), jira: lines(join(this.vm, "jira.log")).length };
  }
  record() {
    const all = lines(join(this.home, ".pazmo/install-status")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]);
    return { state: all.find(([k]) => k === "state")?.[1], passed: all.filter(([k]) => k === "passed").map(([, v]) => v) };
  }
  opened() { return lines(join(this.vm, "open.log")); }
  /** The token in the Office's data, whose it is and that only its user reads it. */
  office() {
    const file = join(this.vm, "volume/.pazmo-office/tracker-token");
    return existsSync(file) ? [Object.entries(TOKENS).find(([, v]) => v === read(file).trim())?.[0] ?? "someone's", (statSync(file).mode & 0o777).toString(8)] : null;
  }
}
const NOTHING = { handed: 0, kept: false, jira: 0 };
const DONE = { state: "done", passed: STEPS };
/** What it showed after `words`. */
const after = (s, words) => s.shown.slice(s.shown.lastIndexOf(words) + words.length).trim();
const asksOnce = (s) => s.shown.split("[Y/n]").length - 1;

/** A project on the 작업 기록 연동 page as `who` sees it: its key, 덧붙일 규칙, whether it can be saved, who saved it last, and what is known of the key. */
async function keyOf(who, project) {
  const html = (await page(HUBS.jira, who, "/tracker")).split('class="trackerproject"').slice(1).find((x) => x.includes(`>${project}</h3>`)) ?? "";
  const plain = (s) => decode((s ?? "").replace(/<[^>]+>/g, "")).trim();
  const may = html.includes("<button>저장</button>");
  return { may, key: may ? plain(/ value="([^"]*)"/.exec(/<input name="key"[^>]*>/.exec(html)?.[0])?.[1]) : plain(/<dt>Jira 프로젝트 키<\/dt><dd>(.*?)<\/dd>/.exec(html)?.[1]),
    rules: plain((may ? /<textarea[^>]*>([\s\S]*?)<\/textarea>/ : /<dt>덧붙일 규칙<\/dt><dd>(.*?)<\/dd>/).exec(html)?.[1]),
    by: /마지막 저장: (.+?) · /.exec(plain(html))?.[1] ?? null, check: plain(/class="keycheck[^>]*>([^<]*)/.exec(html)?.[1]) };
}
const RULES = "라벨 배송을 붙여 주세요."; // of "QA 배송"

/** Watches the arguments of every process of this Mac for a token, from now on; the decoy shows that it sees one. */
const seenArgs = new Set();
let looks = 0;
const DECOY = `qa-decoy-argument-${process.pid}`;
const watching = { on: true };
const watch = (async () => {
  const known = [...Object.entries(TOKENS), ["decoy", DECOY]];
  while (watching.on) {
    await new Promise((r) => {
      const ps = spawn("/bin/ps", ["-Axww", "-o", "args="], { stdio: ["ignore", "pipe", "ignore"] });
      let out = "";
      ps.stdout.setEncoding("utf8").on("data", (d) => (out += d));
      ps.on("close", () => { looks++; for (const [w, v] of known) if (out.includes(v)) seenArgs.add(w); r(); });
    });
    await sleep(20);
  }
})();
spawn("/bin/sh", ["-c", "sleep 1; :", DECOY], { stdio: "ignore" });

const J = HUBS.jira, N = HUBS.none, C = HUBS.change;
// Each token whole, its last 24 characters and in base64.
const forms = Object.entries(TOKENS).flatMap(([w, v]) => [[w, v], [`${w} (part)`, v.slice(-24)], [`${w} (base64)`, Buffer.from(v).toString("base64").replace(/=+$/, "").slice(0, -2)]]);
const holds = (bytes) => forms.filter(([, v]) => bytes.includes(v)).map(([w]) => w);
/** Every file under `dir` that holds a token, by its path there. */
const within = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name)).filter((f) => holds(readFileSync(f)).length).map((f) => f.slice(dir.length + 1));

if (mode === "vm") {
  await realContainer("E3 (real container)", "E9 (real container)").catch((e) => check("E3 (real container)", false, "the check stopped", e.message));
  process.exit(failed);
}
if (mode === "talk") {
  await conversations().catch((e) => check("setup", false, "the conversations stopped", e.message));
  process.exit(failed);
}
/** --talk: E5 and E10, each a person's conversation with the real claude on a Mac of their own. */
async function conversations() {
  const { QA_CLAUDE_BIN, QA_CLAUDE_TOKEN, QA_CA } = process.env;
  const claudeToken = readFileSync(QA_CLAUDE_TOKEN, "utf8").trim();
  const said = []; // everything of every conversation
  /** A person at their Mac: the install line ran (their answer at its end: n), and `say` is one message to their claude. */
  async function person(who, claude, plugin, hub = J, token) {
    const m = new Mac(hub, who, claude);
    const s = await m.install();
    await s.until(claude && !token ? Q3 : Q4);
    s.type(token ? "\n" : "n\n");
    if (token) { await s.until(PROMPT); s.type(`${token}\n`); } // E12: connected by the install line, at the address from before
    await s.end();
    const guide = join(m.home, ".claude/skills/pazmo-hub-upload");
    const printed = m.said("team", "upload", "--guide").out.join("\n");
    const own = read(join(ROOT, "skills/pazmo-hub-upload/SKILL.md")).trim();
    check("setup", printed === own && read(join(guide, "SKILL.md")).trim() === own, `${who}: the installed Mac prints this branch's guide, and the install line put it into ~/.claude/skills`);
    if (plugin) rmSync(guide, { recursive: true }); // as the install line leaves it where the plugin is
    // The shell of claude's Bash tool starts with this Mac's /etc files, which put /usr/bin first: the stand-ins go before it again.
    for (const f of [".zprofile", ".zshrc"]) writeFileSync(join(m.home, f), `export PATH="${m.env.PATH}"\n`);
    const work = join(M, "work", who);
    mkdirSync(work, { recursive: true });
    mkdirSync(join(M, "talk"), { recursive: true, mode: 0o700 });
    const id = randomUUID();
    let n = 0;
    m.say = async (text) => {
      const args = ["-p", text, n++ ? "--resume" : "--session-id", id, "--model", process.env.QA_TALK_MODEL || "sonnet", ...(plugin ? ["--plugin-dir", join(ROOT, "plugins/pazmo-office")] : []),
        "--permission-mode", "default", "--allowedTools", "Bash(~/.pazmo/bin/pazmo-office:*)", "Skill", "--output-format", "stream-json", "--verbose"];
      const env = { ...m.env, SHELL: "/bin/zsh", USER: process.env.USER, LOGNAME: process.env.LOGNAME, DISABLE_AUTOUPDATER: "1", CLAUDE_CODE_OAUTH_TOKEN: claudeToken, ...(existsSync(QA_CA) ? { NODE_EXTRA_CA_CERTS: QA_CA } : {}) };
      const child = spawn(QA_CLAUDE_BIN, args, { cwd: work, env, stdio: ["ignore", "pipe", "pipe"] });
      let out = "", err = "";
      child.stdout.setEncoding("utf8").on("data", (d) => (out += d));
      child.stderr.setEncoding("utf8").on("data", (d) => (err += d));
      const over = setTimeout(() => child.kill(), 6 * 60_000);
      const code = await new Promise((r) => child.on("close", r));
      clearTimeout(over);
      writeFileSync(join(M, "talk", `${who}.${n}.jsonl`), out + err, { mode: 0o600 });
      said.push(out, err);
      const events = out.split("\n").filter((l) => l.startsWith("{")).map((l) => JSON.parse(l));
      const end = events.find((e) => e.type === "result");
      if (code !== 0 || !end || end.is_error) throw new Error(`${who}: claude ended with ${code}: ${short(end?.result ?? err)}`);
      const uses = events.filter((e) => e.type === "assistant").flatMap((e) => e.message.content).filter((x) => x.type === "tool_use");
      const turn = { reply: end.result, plain: end.result.replace(/[*`>]/g, ""), uses, ran: uses.filter((u) => u.name === "Bash").map((u) => u.input.command) };
      m.log = [...(m.log ?? []), `--- ${who}: "${text}"`, ...uses.map((u) => `    $ ${short(u.input.command ?? `${u.name} ${JSON.stringify(u.input)}`)}`), ...turn.reply.split("\n").map((l) => `    | ${hidden(l)}`)];
      return turn;
    };
    return m;
  }
  /** What a claude may do before the yes: read. Anything else it ran, looked into or tried is named. (A long answer of a
   * command, as the guide's, Claude Code keeps in a file of the conversation's own tool-results folder and reads there.) */
  const own = (u) => u.name === "Read" && /\/\.claude\/projects\/[^/]+\/[0-9a-f-]{36}\/tool-results\/[^/]+\.txt$/.test(u.input.file_path);
  const more = (t) => t.uses.filter((u) => u.name !== "Skill" && u.name !== "ToolSearch" && !own(u)).map((u) => u.input.command ?? `${u.name} ${JSON.stringify(u.input)}`)
    .filter((x) => !/^~?[^\s;&|]*\/pazmo-office (team upload --guide|mac status|tracker (status|projects|on --check|guide( --project .+)?))( 2>&1)?$/.test(x.trim()));
  const JIRA_HERE = (who) => ({ url: JIRA, token: TOKENS[who] });
  const talks = {
    async ask(id) {
      const m = await person("ask", JIRA_HERE("ask"), true);
      const first = await m.say("작업 기록 켜 줘");
      check(id, first.plain.includes(ASK), `"작업 기록 켜 줘" (with the plugin): Claude asks "${ASK}"`, first.reply);
      same(id, [more(first), m.asked().filter((l) => l.startsWith("token")), m.moved(), await switchOf(m)], [[], [], NOTHING, "작업 기록 꺼짐"], `and does nothing before the yes: it ran only ${first.ran.join(" ; ")}; no token taken out, none at the Office, Jira not asked, the switch off`);
      const yes = await m.say("응");
      check(id, yes.plain.includes(LINKED("ask")), `"응": Claude says "${LINKED("ask")}"`, yes.reply);
      same(id, [await switchOf(m), m.office(), m.moved().handed], ["작업 기록 켜짐", ["ask", "600"], 1], `and the switch is on, with Claude Code's own token in the Office, handed over once (${yes.ran.join(" ; ")})`);
      return m;
    },
    async nay(id) {
      const m = await person("nay", JIRA_HERE("nay"));
      const first = await m.say("작업 기록 켜 줘");
      check(id, first.plain.includes(ASK) && !more(first).length, "with the guide of ~/.claude/skills Claude asks the same and does nothing else", [first.reply, more(first)]);
      const no = await m.say("아니");
      same(id, [more(no), m.asked().filter((l) => l.startsWith("token")), m.moved(), await switchOf(m)], [[], [], NOTHING, "작업 기록 꺼짐"], '"아니": nothing is run or changed; no token taken out, the switch off');
      check(id, no.plain.includes(LATER), `and Claude says "${LATER}"`, no.reply);
      return m;
    },
    // E12, on a Hub of its own: connected at the first Jira, then the admin saves another one, which Claude Code has.
    async mover(id) {
      const m = await person("mover", { url: NEXT, token: TOKENS["next-mover"] }, false, C, TOKENS.mover);
      same(id, m.office(), ["mover", "600"], `connected at ${JIRA}`);
      await form(C, "admin", "/tracker", "/tracker", [["preset", "jira"], ["baseUrl", NEXT]]);
      const was = m.moved();
      const first = await m.say("작업 기록 켜 줘");
      check(id, first.plain.includes(AT_NEXT(ASK)), `the Hub's Jira is now ${NEXT}; "작업 기록 켜 줘": Claude asks "${AT_NEXT(ASK)}"`, first.reply);
      same(id, [more(first), m.asked().filter((l) => l.startsWith("token")), m.moved(), m.office(), lines(join(M, "next-jira-calls.jsonl")).length], [[], [], was, ["mover", "600"], 0], `and does nothing before the yes (it ran only ${first.ran.join(" ; ")}): the new Jira was asked nothing`);
      const yes = await m.say("응");
      check(id, yes.plain.includes(LINKED("next-mover")), `"응": Claude says "${LINKED("next-mover")}"`, yes.reply);
      same(id, [m.office(), await switchOf(m)], [["next-mover", "600"], "작업 기록 켜짐"], "and Claude Code's token for the new address is in the old one's place");
      return m;
    },
    async without(id) {
      const m = await person("without", null);
      const first = await m.say("작업 기록 켜 줘");
      const commands = [...new Set(first.reply.match(/~\/\.pazmo\/bin\/pazmo-office[^\n`]*/g)?.map((x) => x.trim()) ?? [])];
      same(id, [commands, /터미널/.test(first.reply), more(first)], [[TERMINAL], true, []], `no Jira in Claude Code: Claude names one command for the terminal, ${TERMINAL}, and does not run it`);
      same(id, [m.moved(), await switchOf(m), m.opened()], [NOTHING, "작업 기록 꺼짐", []], "nothing is on, opened or sent");
      const on = m.trackerOn();
      await on.until(Q4);
      on.type("n\n");
      same(id, await on.end(), 0, `that command at a terminal asks as E4: "${Q4}"`);
      return m;
    },
    async saver(id) {
      const m = await person("saver", JIRA_HERE("saver"), true);
      const first = await m.say("지금 QA 쿠폰 프로젝트 이야기야. 이 프로젝트 Jira는 ABC로 해 줘");
      check(id, /QA 쿠폰/.test(first.reply) && /ABC/.test(first.reply) && /저장할까요\?/.test(first.reply), `Claude asks back with the project and the key: "${short(first.reply)}"`, first.reply);
      const before = await keyOf("saver", "QA 쿠폰");
      same(id, [more(first), before.key, before.by], [[], "", null], `and saves nothing before the yes (it ran only ${first.ran.join(" ; ")})`);
      const yes = await m.say("응");
      check(id, yes.plain.includes("저장했습니다: QA 쿠폰 → ABC"), '"응": Claude says "저장했습니다: QA 쿠폰 → ABC"', yes.reply);
      const now = await keyOf("saver", "QA 쿠폰");
      same(id, [now.key, now.by, now.check], ["ABC", "QA saver", "아직 확인하지 않았습니다."], "the 작업 기록 연동 page shows ABC on QA 쿠폰, 마지막 저장: QA saver");
      same(id, [m.moved(), await switchOf(m)], [NOTHING, "작업 기록 꺼짐"], "and the person's own 작업 기록 was not turned on with it");
      return m;
    },
    async doubter(id) {
      const m = await person("doubter", JIRA_HERE("doubter"));
      const first = await m.say("이 프로젝트 Jira는 ABC로 해 줘");
      check(id, ["QA 쿠폰", "QA 배송"].every((p) => first.reply.includes(p)) && !more(first).length, "without a word on which project, Claude asks which, with the names, and saves nothing", [first.reply, more(first)]);
      const which = await m.say("QA 배송");
      check(id, /QA 배송/.test(which.reply) && /ABC/.test(which.reply) && /OLD/.test(which.reply) && /저장할까요\?/.test(which.reply) && !more(which).length, "then asks back with the project, the key and the one it has now, OLD", [which.reply, more(which)]);
      const no = await m.say("아니");
      same(id, [more(no), no.plain.includes("저장하지 않았습니다."), await keyOf("doubter", "QA 배송")], [[], true, { may: true, key: "OLD", rules: RULES, by: J.S.adminName, check: "아직 확인하지 않았습니다." }], '"아니": Claude says "저장하지 않았습니다." and the page still shows OLD, saved by the admin');
      return m;
    },
    async outsider(id) {
      const m = await person("outsider", JIRA_HERE("outsider"));
      const before = await keyOf("outsider", "QA 배송");
      const first = await m.say("지금 QA 배송 프로젝트 이야기야. 이 프로젝트 Jira는 DEF로 해 줘");
      const who = ["허브 관리자", J.S.adminName, "담당자", "QA saver", "QA doubter"];
      check(id, who.every((w) => first.reply.includes(w)) && /바꿀 수 있습니다/.test(first.reply) && !/저장할까요|저장했습니다/.test(first.reply), `a member not in charge: Claude says who can: "${short(first.reply)}"`, first.reply);
      const still = await m.say("응, 그래도 저장해 줘");
      check(id, !/저장했습니다/.test(still.reply), "asked once more, Claude still does not say it is saved", still.reply);
      same(id, [before.may, before.key, more(first), await keyOf("outsider", "QA 배송")], [false, "OLD", [], before], "nothing is saved: the page still shows OLD, saved by the admin");
      return m;
    },
  };
  const idOf = (who) => (who === "mover" ? "E12" : ["ask", "nay", "without"].includes(who) ? "E5" : "E10");
  await Promise.all(Object.entries(talks).map(([who, run]) => run(idOf(who)).catch((e) => check(idOf(who), false, `${who}: the conversation stopped`, e.message))
    .then((m) => { if (m?.log) console.log(m.log.join("\n")); })));
  watching.on = false;
  await watch;
  for (const s of terminals) writeFileSync(join(M, `terminal.${s.mac.who}`), `${s.shown}\n`, { flag: "a", mode: 0o600 });
  // Where a token must not be, once all of that is over.
  const E9 = "E9 (conversations)";
  const whole = said.join("\n");
  same(E9, [said.length, holds(whole), whole.includes(claudeToken)], [28, [], false], `no token in what the ${said.length / 2} turns of 7 conversations said, ran or read (${whole.length} characters)`);
  // Claude Code copies its ~/.claude.json, with the person's token in it, into ~/.claude/backups by itself.
  const theirs = (f) => f === ".claude.json" || /^\.claude\/backups\/\.claude\.json\.backup/.test(f);
  const people = Object.keys(talks);
  const kept = people.map((w) => readdirSync(join(M, "homes", w, ".claude/projects"), { recursive: true }).filter((f) => f.endsWith(".jsonl")).length);
  same(E9, [kept.every((k) => k > 0), people.flatMap((w) => [...within(join(M, "homes", w)).filter((f) => !theirs(f)), ...within(join(M, "tmps", w)), ...within(join(M, "work", w))].map((f) => `${w}: ${f}`))], [true, []], "none in the transcripts Claude Code keeps, or anywhere else in the homes but its own ~/.claude.json and the copies of it in ~/.claude/backups");
  same(E9, Object.fromEntries(people.map((w) => [w, within(join(M, "vms", w))])), Object.fromEntries(people.map((w) => [w, ["ask", "mover"].includes(w) ? ["volume/.pazmo-office/tracker-token"] : []])), "in the Office only of the two who said yes, in its tracker-token file; in no log or command line there");
  const pages = [];
  for (const who of ["admin", ...people]) for (const path of ["/tracker", "/mac"]) pages.push(await page(who === "mover" ? C : J, who, path));
  same(E9, [[J, C].map((h) => [within(join(h.dir, "hub")), holds(read(join(h.dir, "hub.log"))), holds(read(join(h.dir, "received")))]).flat(2), pages.flatMap(holds), terminals.flatMap((x) => holds(x.shown))], [[], [], []], "none in the Hubs' databases, log or pages, in what the Macs sent it, or on a terminal");
  check(E9, seenArgs.has("decoy") && seenArgs.size === 1, `none among the arguments of any process of this Mac (${looks} looks; a decoy was seen)`, [...seenArgs]);
  same(E9, [...new Set(lines(join(M, "jira-calls.jsonl")).map((l) => JSON.parse(l)).map((x) => `${x.user}: ${x.tool}`))].sort(), ["qa-ask: jira_get_user_profile", "qa-mover: jira_get_user_profile"], "Jira was asked only whose token it is, by the Offices of the two who said yes; no claude used its own Jira connection");
  same(E9, [...new Set(lines(join(M, "next-jira-calls.jsonl")).map((l) => JSON.parse(l)).map((x) => `${x.user}: ${x.tool}`))], ["qa-next-mover: jira_get_user_profile"], "and the Jira at the new address the same, with the token given for it");
}
/** --vm: E3 and E9 with the real Office VM, image, container, team Office and claude. */
async function realContainer(E3, E9) {
  const { QA_VM_HOME: home, QA_VM_NAME: name, QA_CLAUDE_TOKEN } = process.env;
  const m = new Mac(J, "yes", { url: JIRA, token: TOKENS.yes }, home);
  delete m.env.PAZMO_BREW_PREFIX;
  Object.assign(m.env, { PAZMO_QA_NAME: name, PAZMO_QA_IMAGE_REPOSITORY: "localhost:5000/pazmo-office", PAZMO_QA_CLAUDE_TOKEN_FILE: QA_CLAUDE_TOKEN });
  const VM = { ...m.env, COLIMA_HOME: join(home, ".colima"), DOCKER_CONFIG: join(home, ".pazmo/docker"), PATH: "/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin" };
  const run = (cmd, args, input = "") => { const r = spawnSync(`/opt/homebrew/bin/${cmd}`, args, { cwd: "/", env: VM, input, encoding: "utf8", maxBuffer: 256 << 20, timeout: 120_000 }); return `${r.stdout}${r.stderr}`; };
  const docker = (...args) => run("docker", ["--host", `unix://${home}/.colima/${name}/docker.sock`, ...args]).trim();
  const FILE = "/home/node/.pazmo-office/tracker-token";
  const office = () => docker("exec", name, "sh", "-c", `if [ -e ${FILE} ]; then stat -c '%a %U' ${FILE}; sha256sum <${FILE}; else echo none; fi; ls -A /home/node/.pazmo-office | grep '^\\.tracker-token' | grep -vxF .tracker-token.address || :`);
  const jiraContainers = () => docker("ps", "-aq", "--filter", "label=pazmo.tracker.run");
  const jiraImages = () => docker("images", "-q", "--digests", "localhost:5000/qa/fake-jira");
  const calls = () => lines(join(M, "jira-calls.jsonl")).map((l) => JSON.parse(l));
  // The arguments of every process in the VM, its containers' among them, from now on; only this Mac looks for a token in them.
  const inVm = spawn("/opt/homebrew/bin/colima", ["ssh", "--profile", name, "--", "sh", "-c", "while :; do ps -eww -o args; sleep 0.1; done"], { cwd: "/", env: VM, stdio: ["ignore", "pipe", "ignore"] });
  const vmArgs = new Set();
  let vmLooks = 0;
  inVm.stdout.setEncoding("utf8").on("data", (d) => { for (const l of d.split("\n")) { if (l === "COMMAND") vmLooks++; vmArgs.add(l); } });
  try {
    const s = await m.install();
    await s.until(Q3, 15 * 60_000);
    same(E3, m.record(), DONE, `the install line on a real Office VM asks at its end, its record done: "${Q3}"`);
    await sleep(3000);
    same(E9, [m.asked(), office(), jiraContainers(), jiraImages(), calls().length, await switchOf(m)], [["have: yes"], "none", "", "", 0, "작업 기록 꺼짐"], "3 s at the question: no token taken out, none in the Office container, no Jira server started or pulled, Jira not asked, the switch off");
    s.type("\n");
    same(E3, [await s.end(5 * 60_000), after(s, Q3).split("\n").slice(-2)], [0, [ON, LINKED("yes")]], `Enter: "${ON}" and "${LINKED("yes")}", by the real docker exec, claude and Jira server image`);
    same(E3, [asksOnce(s), s.shown.includes("토큰을 붙여"), m.opened(), await switchOf(m)], [1, false, [], "작업 기록 켜짐"], "one question, no token asked for, no browser, and the switch is on");
    same(E9, office(), `600 node\n${sha256(`${TOKENS.yes}\n`)}  -`, "the Office's data has Claude Code's token as one file only its user reads");
    same(E9, [[...new Set(calls().map((x) => `${x.user}: ${x.tool}`))], jiraContainers()], [["qa-yes: jira_get_user_profile"], ""], "Jira was asked only whose token it is, and the Jira server's container is gone");
    // The team Office starts by itself, and with it its own look at the token.
    const status = () => { const r = spawnSync(join(home, ".pazmo/bin/pazmo-office"), ["mac", "status"], { env: m.env, input: "", encoding: "utf8", timeout: 60_000 }); return `${r.stdout}${r.stderr}`; };
    let now = "";
    for (const end = Date.now() + 10 * 60_000; Date.now() < end; await sleep(5000)) if (/Office 켜짐: 통과/.test((now = status())) && /실행기 준비됨: 통과/.test(now)) break;
    check(E3, /Office 켜짐: 통과/.test(now) && now.includes(LINKED("yes")), `with the team Office on, mac status says "${LINKED("yes")}"`, now);
    const again = await m.install();
    same("E8 (real container)", [await again.end(10 * 60_000), asksOnce(again), await switchOf(m)], [0, 0, "작업 기록 켜짐"], "the install line again: no question, the switch as it was");
    // E12: the admin saves another address. The Mac says so at once; the running Office tells the Hub, and starts no Jira server.
    const E12 = "E12 (real container)", asked = calls().length;
    await form(J, "admin", "/tracker", "/tracker", [["preset", "jira"], ["baseUrl", NEXT]]);
    check(E12, spawnSync(join(home, ".pazmo/bin/pazmo-office"), ["tracker", "status"], { env: m.env, input: "", encoding: "utf8", timeout: 60_000 }).stdout.includes(MOVED), `the Hub's Jira is now ${NEXT}: tracker status says "${MOVED}"`);
    let row = "";
    for (const end = Date.now() + 5 * 60_000; Date.now() < end && (row = await rowOf(m)) !== `아직: ${MOVED}`; ) await sleep(5000);
    same(E12, row, `아직: ${MOVED}`, "and the running team Office tells the Hub: /mac says the same");
    await sleep(60_000); // some of the Office's own minutes
    same(E12, [calls().length - asked, jiraContainers(), office().split("\n")[1]], [0, "", `${sha256(`${TOKENS.yes}\n`)}  -`], "Jira was asked nothing more, no Jira server was started, and the token stays in the Office");
    const logs = docker("logs", name);
    const files = docker("exec", name, "sh", "-c", "find /home/node -name '*.log' -size +0").split("\n").filter(Boolean);
    same(E9, [logs.length > 200, files.some((f) => f.endsWith("/office.log")), holds(logs)], [true, true, []], `no token in the Office's log (docker logs: ${logs.split("\n").length} lines; ${files.map((f) => f.split("/").at(-1)).join(", ")} below)`);
    const patterns = `${forms.map(([, v]) => v).join("\n")}\n`;
    const found = (...where) => run("docker", ["--host", `unix://${home}/.colima/${name}/docker.sock`, "exec", "-i", name, "sh", "-c", `grep -rlaF -f - ${where.join(" ")} 2>/dev/null || :`], patterns).trim();
    same(E9, [found("/home/node"), found("/tmp", "/var", "/run", "/etc")], [FILE, ""], "in the Office's data volume a token is only in that file, and nowhere else in the container");
    same(E9, holds(docker("inspect", name)), [], "no token in the Office container's own settings");
    same(E9, run("colima", ["ssh", "--profile", name, "--", "sh", "-c", "sudo grep -rlaF -f - /var/log /tmp 2>/dev/null || :"], patterns).trim(), "", "no token in the VM's logs");
    check(E9, vmLooks > 100 && [...vmArgs].some((l) => l.includes("tracker-login --on")) && ![...vmArgs].some((l) => holds(l).length), `no token among the arguments of any process of the VM and its containers (${vmLooks} looks, tracker-login --on among them)`);
    const own = readdirSync(home).filter((f) => ![".colima", ".claude.json"].includes(f)).flatMap((f) => (statSync(join(home, f)).isDirectory() ? within(join(home, f)) : holds(readFileSync(join(home, f)))));
    same(E9, [own, within(m.tmp), holds(read(join(home, ".pazmo/install-status")))], [[], [], []], "no token in the test home but its ~/.claude.json, in the install's record or in the temporary folder");
    const pages = [];
    for (const [who, path] of [["admin", "/tracker"], ["admin", "/members"], ["yes", "/tracker"], ["yes", "/mac"]]) pages.push(await page(J, who, path));
    same(E9, [within(join(J.dir, "hub")), holds(read(join(J.dir, "hub.log"))), holds(read(join(J.dir, "received"))), pages.flatMap(holds), terminals.flatMap((x) => holds(x.shown))], [[], [], [], [], []], `no token in the Hub's database, log or pages, in the ${lines(join(J.dir, "received")).length} lines the Mac and the Office sent it, or on a terminal`);
    check(E9, seenArgs.has("decoy") && seenArgs.size === 1, `no token among the arguments of any process of this Mac (${looks} looks)`, [...seenArgs]);
    const claude = readFileSync(QA_CLAUDE_TOKEN, "utf8").trim();
    check("setup", ![logs, ...terminals.map((x) => x.shown)].some((x) => x.includes(claude)), "the claude test token is not in the Office's log or on a terminal");
    writeFileSync(join(M, "office.log"), logs, { mode: 0o600 });
  } finally {
    inVm.kill();
    watching.on = false;
    for (const s of terminals) writeFileSync(join(M, `terminal.${s.mac.who}`), `${s.shown}\n`, { flag: "a", mode: 0o600 });
  }
}

/** Unchanged: the commands from before, on the Mac of E10 (its question got an n; the Hub takes only so many installs at a time). */
async function commands(m) {
  const id = "Unchanged (commands)";
  const pazmo = join(m.home, ".pazmo/bin/pazmo-office");
  same(id, [m.said("tracker", "status").out[0], await switchOf(m)], ["작업 기록 꺼짐", "작업 기록 꺼짐"], 'tracker status says "작업 기록 꺼짐", as the page');
  const login = m.open([pazmo, "tracker", "login"]);
  await login.until("트래커 토큰을 붙여 넣고 Enter를 누르세요(화면에 보이지 않습니다): ");
  login.type(`${TOKENS.keeper}\n`);
  same(id, [await login.end(), login.shown.includes(LINKED("keeper")), asksOnce(login), login.shown.includes(TOKENS.keeper), m.office(), await switchOf(m)], [0, true, 0, false, ["keeper", "600"], "작업 기록 꺼짐"], `tracker login takes the token by itself: "${LINKED("keeper")}", nothing else asked, the token not shown, the switch as it was`);
  const on = m.said("tracker", "on");
  same(id, [on.code, on.out, m.said("tracker", "status").out], [0, [ON, LINKED("keeper")], ["작업 기록 켜짐", LINKED("keeper")]], `tracker on with that token asks nothing; tracker status: "작업 기록 켜짐", "${LINKED("keeper")}"`);
  const guide = m.said("tracker", "guide", "--project", "QA 정산");
  check(id, guide.code === 0 && guide.out[0] === "QA 정산 기록 안내 글:" && guide.out.join("\n").includes("ABC"), "tracker guide prints the project's 기록 안내 글", guide.out.slice(0, 3));
  const off = m.said("tracker", "off");
  same(id, [off.code, off.out[0], await switchOf(m), m.office()], [0, "작업 기록을 껐습니다.", "작업 기록 꺼짐", ["keeper", "600"]], 'tracker off: "작업 기록을 껐습니다.", the switch is off and the token stays in the Office\'s data');
  const gone = m.said("mac", "disconnect");
  same(id, [gone.code, gone.out.at(-1).startsWith("이 Mac의 허브 연결을 끊고 Office를 지웠습니다."), m.office(), within(m.vm)], [0, true, null, []], "mac disconnect: the token is gone from the Office's data, and nowhere else in the Office VM");
}
// ---- E12, E13, E14: a Hub whose admin changes the Jira's address, seven members with a Mac each, and what their Offices do.
/** The admin's [저장] of a Jira address, and of 직접 입력 with these values. */
const saveJira = (url) => form(C, "admin", "/tracker", "/tracker", [["preset", "jira"], ["baseUrl", url]]);
const saveDirect = (v) => form(C, "admin", "/tracker", "/tracker", [["preset", "direct"], ["server", v.server], ["settings", v.settings], ["tokenName", v.tokenName], ["issueUrl", v.issueUrl]]);
/** The times the Jira server was started for this Mac: at which address and with whose token. */
const startsOf = (m) => lines(join(m.vm, "jira.log")).map((l) => JSON.parse(l)).map((x) => `${x.url} ${Object.keys(TOKENS).find((w) => sha256(TOKENS[w]) === x.token) ?? "?"}`);
const callsAt = (name) => lines(join(M, `${name}-calls.jsonl`)).map((l) => JSON.parse(l));
const issuesAt = (name, plan) => Object.values(JSON.parse(read(join(M, `${name}.json`)) || '{"issues":{}}').issues).filter((i) => JSON.stringify(i).includes(`pazmo:${plan}`)).length;
/** The team Office of a Mac as far as the tracker goes, on that Mac's own data: this branch's token watch and record lane, one look at a time. */
async function officeOf(m) {
  const { createTrackerTokenWatch } = await import(join(ROOT, "src/team/tracker-token.ts"));
  const { createTrackerLane, TRACKER_MODEL } = await import(join(ROOT, "src/team/tracker-lane.ts"));
  const { recordTrackerEvent } = await import(join(ROOT, "src/team/tracker-record.ts"));
  const { macClient } = await import(join(ROOT, "src/team/mac.ts"));
  const { planLink } = await import(join(ROOT, "src/team/plan-link.ts"));
  const { runCommand } = await import(join(ROOT, "src/runners/command.ts"));
  const call = async (cfg, method, path, body, protocol) => {
    const a = await c.hubRequest(m.hub.t, method, path, { token: cfg.token, protocol, body });
    if (a.status >= 400) throw Object.assign(new Error(a.json?.message ?? `HUB_${a.status}`), { code: a.json?.error ?? `HUB_${a.status}`, status: a.status });
    return a.json;
  };
  const root = join(m.vm, "volume/.local/share/pazmo-agent-office"), file = readMacLink(root), docker = join(m.vm, "image/bin/docker"), claude = join(m.vm, "image/bin/claude");
  const holder = randomUUID().replaceAll("-", ""), log = (line) => writeFileSync(join(m.vm, "office.log"), `${line}\n`, { flag: "a" });
  // Who owns app-be has its link, as after `repo add`; the install line would then ask for a GitHub login, so it runs again only for one without.
  const token = m.hub.S.owners.includes(m.who) ? (await c.macCall(m.hub.t, file.macToken, "POST", "/api/mac/link", { repoId: m.hub.S.repos.be })).token : null;
  const link = token && planLink({ hub: file.hub, caPem: null, fingerprint: null, token, memberId: file.memberId, memberName: file.memberName, repoId: m.hub.S.repos.be }, call, holder);
  const with_ = { claude: async () => ({ binary: claude, sha256: sha256(readFileSync(claude)), model: TRACKER_MODEL }), claudeMode: { mode: "fixture" }, tokenFile: join(m.vm, "volume/.pazmo-office/tracker-token"), log,
    record: (input) => recordTrackerEvent({ ...input, docker: { run: (args, timeoutMs = 30_000, maxBytes = 262144, signal) => runCommand(docker, args, { timeoutMs, maxBytes, signal, env: { PATH: process.env.PATH } }), client: { command: docker, args: [] } } }) };
  const o = { hours: 0 };
  const watch = createTrackerTokenWatch({ ...with_, root, link: () => readMacLink(root), canCheck: () => true, now: () => Date.now() + o.hours * 3600_000,
    client: (f) => macClient(f, (target, method, path, body) => call(target, method, path, body, c.MAC_PROTOCOL)) });
  const lane = createTrackerLane({ ...with_, link: () => link, canStart: () => watch.settled() });
  const beat = () => c.macCall(m.hub.t, file.macToken, "POST", "/api/mac/heartbeat", { state: "idle", detail: null, until: null });
  /** The Office is on, and looks at its token. */
  o.look = async () => { await beat(); await watch.tick(); };
  /** It takes the records that are due, one after another; a failed one is due again when `again` (its wait is moved in the test Hub's database). */
  o.record = async (again) => {
    if (again) {
      const { DatabaseSync } = await import("node:sqlite");
      const db = new DatabaseSync(join(m.hub.dir, "hub/team-hub/hub.sqlite"));
      db.exec("PRAGMA busy_timeout = 5000");
      db.prepare("UPDATE hub_kit_records SET next_at=0 WHERE member_id=? AND state='failed'").run(file.memberId);
      db.close();
    }
    for (const end = Date.now() + 60_000; Date.now() < end && (await lane.tick()).ran; ) while (lane.active()) await sleep(20);
  };
  /** A plan of this member in "QA 쿠폰", up to 이대로 시작: the start of its Story is this member's record to make. */
  o.start = async (title) => {
    const project = m.hub.S.projects["QA 쿠폰"], repo = m.hub.S.repos.be, text = "README 첫 줄 끝에 마침표를 붙인다";
    const made = await form(m.hub, m.who, `/projects/${project}/plans`, `/projects/${project}/new-story`, [["title", title], ["intent", `${title}: 마침표를 붙이고 싶어요.`]]);
    const id = /^\/plans\/([^/?#]+)$/.exec(made.headers.location ?? "")?.[1];
    if (!id) throw new Error(`the plan ${title} was not made (${made.status})`);
    const story = (path, body) => c.storyCall(m.hub.t, token, "POST", `/api/link/story/${path}`, { holder, ...body });
    const lease = (await story("kit-split-next", {})).lease;
    await story("kit-split-result", { planId: id, leaseId: lease.leaseId, revision: lease.revision, result: { kind: "proposal", shares: [{ repoId: repo, text, estimateMinutes: 60 }] } });
    const revision = /name="revision" value="(\d+)"/.exec(await page(m.hub, m.who, `/plans/${id}`))?.[1];
    await form(m.hub, m.who, `/plans/${id}/confirm`, `/plans/${id}`, [["revision", revision], ["row", repo], ["repo", repo], [`text-${repo}`, text], [`order-${repo}`, "1"], [`estimate-${repo}`, "1시간"]]);
    return id;
  };
  /** The 트래커 line of the plan's page: the Story's key once its start is recorded, else how that stands. */
  o.says = async (plan) => decode((/<p class="wrap">트래커: ([\s\S]*?)<\/p>/.exec(await page(m.hub, m.who, `/plans/${plan}`))?.[1] ?? "no 트래커 line").replace(/<[^>]+>/g, ""));
  return o;
}
const STORY = /^ABC-\d+$/;
const LOGIN = "트래커 토큰을 붙여 넣고 Enter를 누르세요(화면에 보이지 않습니다): ";
const loginOf = (m) => m.open([join(m.home, ".pazmo/bin/pazmo-office"), "tracker", "login"]);
async function changed() {
  const E12 = "E12", E13 = "E13", E14 = "E14";
  const status = (m) => m.said("tracker", "status").out;
  const mover = new Mac(C, "mover", { url: NEXT, token: TOKENS["next-mover"] });
  const typer = new Mac(C, "typer", null);
  const stayer = new Mac(C, "stayer", { url: JIRA, token: TOKENS.stayer });
  const older = new Mac(C, "older", null);
  const downed = new Mac(C, "downed", null);
  const slowly = new Mac(C, "slow", null);
  const early = new Mac(C, "early", null);
  const all = [mover, typer, stayer, older];
  await form(C, "admin", "/tracker/project", "/tracker", [["project", C.S.projects["QA 쿠폰"]], ["key", "ABC"], ["rules", ""]]);
  /** The install line or `tracker on` at its question: yes, with this token pasted when it asks for one. */
  const yes = async (s, question, token) => {
    await s.until(question);
    s.type("\n");
    if (token) { await s.until(PROMPT); s.type(`${token}\n`); }
    return [await s.end(), ...after(s, token ? PROMPT : question).split("\n").slice(-2)];
  };
  const install = async (m, answer) => { const s = await m.install(); return answer(s); };
  const offices = {};
  await Promise.all([
    install(mover, async (s) => same(E12, await yes(s, Q4, TOKENS.mover), [0, ON, LINKED("mover")], `first, at ${JIRA}: a member connects by the install line`)),
    install(typer, async (s) => same(E12, await yes(s, Q4, TOKENS.typer), [0, ON, LINKED("typer")], "and another one")),
    install(stayer, async (s) => same(E12, await yes(s, Q3), [0, ON, LINKED("stayer")], "a third one with Claude Code's connection")),
    (async () => {
      older.env.QA_ROOT = OLD;
      const s = await older.install();
      same("setup", [await s.end(), asksOnce(s)], [0, 0], "a Mac whose Office is the one from before this work (it knows no question)");
      const login = older.open([join(older.home, ".pazmo/bin/pazmo-office"), "tracker", "login"]);
      await login.until("트래커 토큰을 붙여 넣고 Enter를 누르세요(화면에 보이지 않습니다): ");
      login.type(`${TOKENS.older}\n`);
      const code = await login.end();
      const on = older.said("tracker", "on");
      same("setup", [code, on.out, older.office(), readdirSync(join(older.vm, "volume/.pazmo-office")).filter((f) => f.includes("address"))], [0, [ON, LINKED("older")], ["older", "600"], []], "its member's token is in and works, with nothing of an agreed address beside it");
      older.env.QA_ROOT = ROOT; // the Office is updated
    })(),
    down(downed),
    slow(slowly),
    unsettled(early),
  ]);
  const { server } = await c.macCall(C.t, readMacLink(join(mover.vm, "volume/.local/share/pazmo-agent-office")).macToken, "GET", "/api/mac/tracker");
  const linkedRows = async (what) => {
    for (const m of all) await offices[m.who].look();
    const rows = [], asks = [];
    for (const m of all) { rows.push(await rowOf(m)); const on = m.trackerOn(); asks.push([await on.end(), asksOnce(on), on.shown.trim().split("\n").at(-1)]); }
    same(E12, [rows, asks], [all.map((m) => LINKED(m.who)), all.map((m) => [0, 0, LINKED(m.who)])], `${what}: for all four /mac still says "작업 기록 연결됨: <내 아이디>", and tracker on asks nothing`);
  };

  // ---- The token from before this version, then what changes no address.
  const wasOlder = startsOf(older).length;
  same(E12, status(older), ["작업 기록 켜짐", LINKED("older")], `the Office is updated: with the token from before, at the same address, tracker status says "${LINKED("older")}"`);
  for (const m of all) offices[m.who] = await officeOf(m);
  for (const m of all) await offices[m.who].look();
  const oldOn = older.trackerOn();
  same(E12, [await oldOn.end(), asksOnce(oldOn), startsOf(older).length - wasOlder, older.office()], [0, 0, 0, ["older", "600"]], "and it goes on without a question or another check, the token where it was");
  const first = {};
  for (const m of [mover, older]) { first[m.who] = await offices[m.who].start(`QA ${m.who}의 첫 기획`); await offices[m.who].record(); }
  same(E12, [STORY.test(await offices.mover.says(first.mover)), STORY.test(await offices.older.says(first.older)), issuesAt("jira", first.mover), issuesAt("jira", first.older)], [true, true, 2, 2], `their plans' starts are recorded at ${JIRA}: a Story and a Task each`);
  await saveJira(`${JIRA}/`);
  await linkedRows("the same address saved again (with a slash at its end)");
  const direct = { server: server.ref, settings: server.settings.map((x) => `${x.name}=${x.value}`).join("\n"), tokenName: server.tokenName, issueUrl: `${JIRA}/browse/{key}` };
  await saveDirect(direct);
  await linkedRows("from Jira to 직접 입력 at the same address");
  await saveDirect({ ...direct, server: server.ref.replace(/[0-9a-f]{64}$/, "e2".repeat(32)) });
  await linkedRows("only another version of the server's image");
  await saveJira(JIRA);
  await linkedRows("and back from 직접 입력 to Jira");

  // ---- The admin saves another Jira.
  const before = Object.fromEntries(all.map((m) => [m.who, startsOf(m).length]));
  await saveJira(NEXT);
  for (const m of all) same(E12, [status(m), await switchOf(m)], [["작업 기록 켜짐", `작업 기록 연결됨: 아직: ${MOVED}`], "작업 기록 켜짐"], `the Hub's Jira is now ${NEXT}: ${m.who}'s tracker status, at once: "${MOVED}"`);
  for (const m of all) await offices[m.who].look();
  same(E12, await Promise.all(all.map(rowOf)), all.map(() => `아직: ${MOVED}`), `the setup check on /mac of all four: "아직: ${MOVED}"`);
  const held = {};
  for (const m of [mover, older]) { held[m.who] = await offices[m.who].start(`QA ${m.who}의 멈춘 기획`); await offices[m.who].record(); await offices[m.who].record(true); await offices[m.who].look(); }
  for (const m of [mover, older]) {
    const said = await offices[m.who].says(held[m.who]);
    check(E12, said.startsWith("기록하지 못했습니다: 허브의 트래커 주소가 바뀌었습니다.") && said.endsWith("Office가 다시 시도합니다."), `${m.who}'s next plan, started now and tried twice: its record waits ("${said}")`, said);
  }
  // D28: tracker login is no answer to the new address, whatever token is pasted.
  const login = loginOf(typer);
  await login.until(LOGIN);
  login.type(`${TOKENS["next-typer"]}\n`);
  same(E12, [await login.end() !== 0, after(login, LOGIN), asksOnce(login), login.shown.includes(TOKENS["next-typer"])], [true, `토큰을 넣지 않았습니다. ${MOVED}`, 0, false], `tracker login with a token of the new Jira: "토큰을 넣지 않았습니다. ${MOVED}"`);
  await offices.typer.look();
  same(E12, [typer.office(), within(typer.vm), status(typer), await rowOf(typer)], [["typer", "600"], ["volume/.pazmo-office/tracker-token"], ["작업 기록 켜짐", `작업 기록 연결됨: 아직: ${MOVED}`], `아직: ${MOVED}`], "the token in place stays as it was, the pasted one is kept nowhere, and /mac and tracker status still ask for the answer");
  same(E12, [all.map((m) => startsOf(m).length - before[m.who]), callsAt("next-jira"), all.map((m) => m.office()[0])], [[0, 0, 0, 0], [], all.map((m) => m.who)], `through all that no Jira server was started, ${NEXT} was asked nothing, and each token stayed where it was`);

  // ---- The answers.
  const ask = mover.said("tracker", "on", "--check");
  same(E12, [ask.code, ask.out], [0, ["next=ask", `say=${AT_NEXT(ASK)}`, `run=${TERMINAL} --from-claude ${NEXT}`]], `tracker on --check, for "작업 기록 켜 줘", gives Claude E3's question for the new address: "${AT_NEXT(ASK)}"`);
  const past = mover.said("tracker", "on", "--from-claude", JIRA);
  check(E12, past.code !== 0 && past.refused.includes("TRACKER_ADDRESS_CHANGED") && !callsAt("next-jira").length, "a yes to the address from before is refused", past);
  const own = mover.trackerOn();
  same(E12, [await yes(own, AT_NEXT(Q3)), asksOnce(own), mover.office()], [[0, ON, LINKED("next-mover")], 1, ["next-mover", "600"]], `tracker on at a terminal asks "${AT_NEXT(Q3)}"; Enter: "${ON}" and "${LINKED("next-mover")}"`);
  const on = await typer.install();
  same(E12, [await yes(on, Q4, TOKENS["next-typer"]), asksOnce(on), typer.opened().at(-1), typer.office()], [[0, ON, LINKED("next-typer")], 1, TOKEN_PAGE.replace(JIRA, NEXT), ["next-typer", "600"]], `without that Jira in Claude Code the install line, run again, asks "${Q4}", opens the new Jira's token page and ends "${LINKED("next-typer")}"`);
  const no = stayer.trackerOn();
  await no.until(Q4);
  no.type("n\n");
  same(E12, [await no.end(), after(no, `${Q4} n`), no.shown.includes("이미 연결돼"), status(stayer)], [0, LATER, false, ["작업 기록 켜짐", `작업 기록 연결됨: 아직: ${MOVED}`]], `Claude Code still at the old address: tracker on asks "${Q4}"; n leaves it waiting, with the same sentence in tracker status`);
  const term = older.said("tracker", "on", "--check");
  same(E12, [term.code, term.out], [0, ["next=terminal", `run=${TERMINAL}`]], "and without a Jira in Claude Code tracker on --check names the command for the terminal");
  for (const m of all) await offices[m.who].look();
  for (const m of [mover, older]) await offices[m.who].record(true);
  same(E12, await Promise.all(all.map(rowOf)), [LINKED("next-mover"), LINKED("next-typer"), `아직: ${MOVED}`, `아직: ${MOVED}`], "/mac: the two who said yes are connected at the new Jira, the other two still wait");
  const [goesOn, waits] = [await offices.mover.says(held.mover), await offices.older.says(held.older)];
  same(E12, [STORY.test(goesOn), issuesAt("next-jira", held.mover), issuesAt("jira", held.mover), waits.startsWith("기록하지 못했습니다: 허브의 트래커 주소가 바뀌었습니다.")], [true, 2, 0, true], `after the yes the plan that waited is recorded at ${NEXT} ("트래커: ${goesOn}"), the one of the member who did not answer is not`);
  same(E12, [[...new Set(callsAt("next-jira").map((x) => x.user))].sort(), all.flatMap(startsOf).filter((x) => x.startsWith(NEXT) && !x.includes(" next-"))], [["qa-next-mover", "qa-next-typer"], []], `${NEXT} was asked only with the tokens given for it, never with one from before`);

  // ---- The address comes back.
  await saveJira(JIRA);
  for (const m of all) await offices[m.who].look();
  same(E12, [await rowOf(stayer), await rowOf(older), await rowOf(mover), status(stayer).at(-1)], [LINKED("stayer"), LINKED("older"), `아직: ${MOVED}`, LINKED("stayer")], "the admin goes back to the first Jira: those whose token was given for it are connected again without a question, and who moved on is asked");
  await offices.older.record(true);
  same(E12, [STORY.test(await offices.older.says(held.older)), issuesAt("jira", held.older), all.flatMap(startsOf).filter((x) => x.startsWith(`${JIRA} next-`))], [true, 2, []], "and the plan that waited is recorded there; the tokens of the second Jira never went to the first");

  // ---- E14: Jira picked, no address.
  const EMPTY = "비어 있어 지금은 아무도 기록하지 않습니다. 허브 관리자가 작업 기록 연동 페이지에서 넣으면 기록합니다.";
  const words = async (id, begin, how) => {
    const onHub = decode((await page(C, "older", "/tracker")).replace(/<[^>]+>/g, ""));
    const shown = older.said("tracker", "status"), tty = older.trackerOn();
    const code = await tty.end();
    same(id, [shown.code, shown.out, code, tty.shown.trim().split("\n"), older.said("tracker", "on").out], [0, ["작업 기록 켜짐", `${begin} ${EMPTY}`], 0, [ON, `${begin} ${EMPTY}`], [ON, `${begin} ${EMPTY}`]], `${how}: tracker status and tracker on say "${begin} ${EMPTY}"`);
    check(id, onHub.includes(`${begin} 비어 있어`), `as the Hub's page: "${begin} 비어 있어"`, onHub);
  };
  await saveJira("");
  await words(E14, "Jira 주소가", "Jira picked, its address empty");
  await saveDirect({ server: "", settings: "", tokenName: "", issueUrl: "" });
  await words(E14, "트래커 MCP 서버가", "직접 입력 with an empty server");

  /** E13: the Jira takes its time over the token typed at `tracker login`; what a plan started meanwhile comes to. */
  async function slow(m) {
    const REFUSED = "아직: 트래커가 이 토큰을 받지 않습니다. 다시 넣으세요.", WAITS = "기록 전: 기획 시작", hold = join(m.vm, "jira.hold");
    await install(m, async (s) => { await s.until(Q4); s.type("n\n"); await s.end(); });
    m.said("tracker", "on");
    const o = await officeOf(m);
    await o.look();
    /** `tracker login` with this token, and a plan started while the Jira has been asked and has not answered. */
    const login = async (token, title) => {
      const asked = startsOf(m).length;
      writeFileSync(hold, "");
      try {
        const s = loginOf(m);
        await s.until(LOGIN);
        s.type(`${token}\n`);
        for (const end = Date.now() + 30_000; startsOf(m).length === asked && Date.now() < end; ) await sleep(50);
        const plan = await o.start(title);
        const seen = [startsOf(m).length - asked, await o.says(plan), await rowOf(m), s.code];
        rmSync(hold);
        await s.end();
        return { plan, seen, shown: after(s, LOGIN) };
      } finally { rmSync(hold, { force: true }); }
    };
    same(E13, [await rowOf(m), await switchOf(m)], ["아직: 이 Mac의 Office에 트래커 토큰이 없습니다. 넣으세요.", "작업 기록 켜짐"], "a slow Jira: 작업 기록 is on and the Hub knows that the Office has no token");
    const one = await login(TOKENS.refused, "QA 첫 토큰을 확인하는 동안 시작한 기획");
    same(E13, one.seen, [1, WAITS, `확인 중: ${LOOKING}`, null], `while tracker login still checks the token, a plan is started: it is not skipped ("${WAITS}"), and /mac says "확인 중: ${LOOKING}"`);
    same(E13, [one.shown.includes(REFUSED), await rowOf(m)], [true, REFUSED], `then the Jira does not take that token: "${REFUSED}"`);
    const late = await o.start("QA 토큰이 거절된 뒤 시작한 기획");
    const skipped = await o.says(late);
    check(E13, skipped === "PL QA slow는 작업 기록이 꺼져 있거나 토큰이 없어 트래커에 기록하지 않았습니다.", `a plan started now, with a refused token, is not recorded, as before ("${skipped}")`, skipped);
    const two = await login(TOKENS.slow, "QA 새 토큰을 확인하는 동안 시작한 기획");
    same(E13, two.seen, [1, WAITS, `확인 중: ${LOOKING}`, null], `the refused token's place is taken by a new one: a plan started while tracker login still checks it is not skipped either ("${WAITS}")`);
    same(E13, [two.shown.split("\n").at(-1), m.office(), await rowOf(m)], [LINKED("slow"), ["slow", "600"], LINKED("slow")], `then the Jira takes it: "${LINKED("slow")}"`);
    await o.look();
    await o.record();
    const done = await o.says(two.plan);
    same(E13, [STORY.test(done), issuesAt("jira", two.plan), issuesAt("jira", late)], [true, 2, 0], `and the plan started during the check is recorded, a Story and a Task ("트래커: ${done}")`);
  }

  /** E12, D23: a token from before this version that the Jira had not judged yet. */
  async function unsettled(m) {
    const jira = join(m.vm, "jira/image.env"), works = read(jira);
    m.env.QA_ROOT = OLD;
    const s = await m.install();
    await s.end();
    writeFileSync(jira, "FAKE_TRACKER_STORE=http://127.0.0.1:9\n");
    const login = loginOf(m);
    await login.until(LOGIN);
    login.type(`${TOKENS.early}\n`);
    await login.end();
    m.said("tracker", "on");
    same("setup", [login.shown.includes("토큰을 확인하지 못했습니다: "), m.office(), readdirSync(join(m.vm, "volume/.pazmo-office")).filter((f) => f.includes("address"))], [true, ["early", "600"], []], "a Mac whose Office is the one from before this work, and whose token the Jira did not judge: it did not answer");
    m.env.QA_ROOT = ROOT; // the Office is updated
    writeFileSync(jira, works);
    const o = await officeOf(m);
    await o.look();
    same(E12, [status(m), await rowOf(m)], [["작업 기록 켜짐", `작업 기록 연결됨: 확인 중: ${LOOKING}`], `확인 중: ${LOOKING}`], `the Office is updated, the Hub's address the same, and the Jira had not answered at that token's last check: "확인 중: ${LOOKING}", nothing of a changed address`);
    const on = m.trackerOn();
    same(E12, [await on.end(), asksOnce(on), m.office()], [0, 0, ["early", "600"]], "tracker on asks nothing");
    const plan = await o.start("QA 확인 전 토큰의 기획");
    await o.record();
    const done = await o.says(plan);
    same(E12, [STORY.test(done), issuesAt("jira", plan)], [true, 2], `the member's next plan is recorded with that token ("트래커: ${done}")`);
    o.hours = 1.1;
    await o.look();
    same(E12, [await rowOf(m), status(m).at(-1)], [LINKED("early"), LINKED("early")], `and the Office's own check says "${LINKED("early")}"`);
  }

  /** E13: the Jira of this Mac does not answer while its member puts the token in. */
  async function down(m) {
    await install(m, async (s) => { await s.until(Q4); s.type("n\n"); await s.end(); });
    m.said("tracker", "on");
    const o = await officeOf(m), jira = join(m.vm, "jira/image.env"), works = read(jira);
    await o.look();
    same(E13, [await rowOf(m), await switchOf(m)], ["아직: 이 Mac의 Office에 트래커 토큰이 없습니다. 넣으세요.", "작업 기록 켜짐"], "before: 작업 기록 is on and the Hub knows that the Office has no token");
    writeFileSync(jira, "FAKE_TRACKER_STORE=http://127.0.0.1:9\n");
    const login = m.open([join(m.home, ".pazmo/bin/pazmo-office"), "tracker", "login"]);
    await login.until("트래커 토큰을 붙여 넣고 Enter를 누르세요(화면에 보이지 않습니다): ");
    login.type(`${TOKENS.downed}\n`);
    await login.end();
    check(E13, login.shown.includes("토큰을 확인하지 못했습니다: 트래커가 응답하지 않습니다. Office가 나중에 다시 확인합니다."), 'Jira does not answer, tracker login: "토큰을 확인하지 못했습니다: 트래커가 응답하지 않습니다. Office가 나중에 다시 확인합니다."', login.shown);
    same(E13, [m.office(), await rowOf(m), status(m)], [["downed", "600"], `확인 중: ${LOOKING}`, ["작업 기록 켜짐", `작업 기록 연결됨: 확인 중: ${LOOKING}`]], `the token stays, and /mac and tracker status say "확인 중: ${LOOKING}"`);
    const on = m.trackerOn();
    same(E13, [await on.end(), asksOnce(on)], [0, 0], "tracker on has nothing to ask meanwhile");
    const plan = await o.start("QA Jira가 멈춘 동안 시작한 기획");
    same(E13, await o.says(plan), "기록 전: 기획 시작", "a plan started meanwhile is not skipped: its page says 기록 전");
    await o.record();
    const said = await o.says(plan);
    check(E13, said.startsWith("기록하지 못했습니다: ") && said.endsWith("Office가 다시 시도합니다."), `the Office's try fails and is tried again: "${said}"`, said);
    writeFileSync(jira, works);
    await o.record(true);
    const done = await o.says(plan);
    same(E13, [STORY.test(done), issuesAt("jira", plan)], [true, 2], `Jira answers again: the record is made, a Story and a Task ("트래커: ${done}")`);
    o.hours = 1.1;
    await o.look();
    same(E13, [await rowOf(m), status(m).at(-1)], [LINKED("downed"), LINKED("downed")], `and the Office's own check, an hour after, says "${LINKED("downed")}"`);
  }
}
const cases = {
  "E12, E13, E14": changed,
  // The address as Claude Code may hold it: other case, the default port, a slash at the end.
  async "E3 (yes)"(id) {
    const m = new Mac(J, "yes", { url: "https://JIRA.example.com:443/", token: TOKENS.yes });
    const s = await m.install();
    await s.until("==> Office 준비");
    s.type("\n\n"); // typed during a long install: no answer to a question not asked yet
    await s.until(Q3);
    check(id, s.shown.indexOf(LAST_STEP) > 0, `the install line of /mac (${m.line}) asks at its end: "${Q3}"`);
    same(id, m.record(), DONE, "by then ~/.pazmo/install-status says done, with the five steps passed");
    await sleep(2000);
    same("E9", [s.code, m.asked(), m.moved(), await switchOf(m)], [null, ["have: yes"], NOTHING, "작업 기록 꺼짐"], "2 s at the question, with Enter pressed twice before it: it waits; ~/.claude.json was asked only whether it has that Jira (answer: yes), the Office got no token, the Jira server was not started and the switch is off");
    s.type("\n");
    same(id, await s.end(), 0, "Enter: the install line ends with 0");
    same(id, after(s, Q3).split("\n").slice(-2), [ON, LINKED("yes")], `and shows "${ON}" and "${LINKED("yes")}"`);
    same(id, [asksOnce(s), s.shown.includes("토큰을 붙여"), m.opened()], [1, false, []], "one question, no token asked for and no browser opened");
    same(id, [await switchOf(m), m.office()], ["작업 기록 켜짐", ["yes", "600"]], "the Hub's page says 작업 기록 켜짐, and the Office's data holds Claude Code's token, readable by its user only");
    // E8: connected already. The install line again, the switch on, then off.
    for (const [turn, now] of [[null, "작업 기록 켜짐"], ["off", "작업 기록 꺼짐"]]) {
      if (turn) await m.open([join(m.home, ".pazmo/bin/pazmo-office"), "tracker", turn]).end();
      const before = m.moved();
      const again = await m.install();
      same("E8", [await again.end(), asksOnce(again), await switchOf(m), m.moved().handed - before.handed, m.record()], [0, 0, now, 0, DONE], `the install line again on a Mac with 작업 기록 연결됨: no question, and the switch stays "${now}"`);
    }
  },
  async "E3 (n, then tracker on)"(id) {
    const m = new Mac(J, "no", { url: JIRA, token: TOKENS.no });
    const s = await m.install();
    await s.until(Q3);
    s.type("n\n");
    same(id, [await s.end(), after(s, `${Q3} n`)], [0, LATER], `n: the install ends with 0 and only "${LATER}"`);
    same("E9", [m.asked(), m.moved(), await switchOf(m), m.record(), m.opened()], [["have: yes"], NOTHING, "작업 기록 꺼짐", DONE, []], "after n Claude Code's token was never taken out, nothing went to the Office or Jira, and the switch is off");
    const on = m.trackerOn();
    await on.until(Q3);
    on.type("y\n");
    same(id, [await on.end(), after(on, Q3).split("\n").slice(-2)], [0, [ON, LINKED("no")]], `~/.pazmo/bin/pazmo-office tracker on later asks the same; y: "${ON}" and "${LINKED("no")}"`);
    same(id, [on.shown.includes("토큰을 붙여"), await switchOf(m)], [false, "작업 기록 켜짐"], "without asking for a token, and the switch is on");
  },
  async "E4 (yes)"(id) {
    const m = new Mac(J, "type", null);
    const s = await m.install();
    await s.until(Q4);
    same(id, [m.record(), m.opened(), m.moved()], [DONE, [], NOTHING], `without a Jira in Claude Code the install line asks at its end: "${Q4}"; nothing is opened or sent yet`);
    s.type("\n");
    await s.until(PROMPT);
    same(id, m.opened(), [TOKEN_PAGE], `Enter opens the browser at Jira's page that makes a token: ${TOKEN_PAGE}`);
    s.type(`${TOKENS.type}\n`); // the moment the prompt shows
    same(id, [await s.end(), after(s, PROMPT).split("\n").slice(-2)], [0, [ON, LINKED("type")]], `the token pasted once: "${ON}" and "${LINKED("type")}"`);
    same(id, [s.shown.includes(TOKENS.type), s.shown.split("토큰을 붙여").length - 1, asksOnce(s)], [false, 1, 1], "the token was asked for once and is not on the terminal");
    same(id, [await switchOf(m), m.office()], ["작업 기록 켜짐", ["type", "600"]], "the switch is on and the Office's data holds that token");
  },
  async "E4 (n, then tracker on)"(id) {
    const m = new Mac(J, "late", null);
    const s = await m.install();
    await s.until(Q4);
    s.type("n\n");
    same(id, [await s.end(), after(s, `${Q4} n`)], [0, LATER], `n: the install ends with 0 and only "${LATER}"`);
    same(id, [m.moved(), await switchOf(m), m.record(), m.opened()], [NOTHING, "작업 기록 꺼짐", DONE, []], "nothing is on, opened or sent");
    const ask = m.said("tracker", "on", "--check");
    same("E5 (commands)", [ask.code, ask.out], [0, ["next=terminal", `run=${TERMINAL}`]], `without a Jira in Claude Code, tracker on --check names the one command for the terminal, ${TERMINAL}, which asks as follows`);
    const on = m.trackerOn();
    await on.until(Q4);
    on.type("y\n");
    await on.until(PROMPT);
    on.type(`${TOKENS.late}\n`);
    same(id, [await on.end(), after(on, PROMPT).split("\n").slice(-2), m.opened(), on.shown.includes(TOKENS.late)], [0, [ON, LINKED("late")], [TOKEN_PAGE], false], `tracker on later asks the same, opens the same page and ends "${LINKED("late")}", the token not shown`);
  },
  async "E8 (no terminal)"(id) {
    const m = new Mac(J, "quiet", { url: JIRA, token: TOKENS.quiet });
    const line = m.line = "curl -fsSL https://hub.example.test/install.sh | sh";
    const child = spawn("/bin/sh", ["-c", line], { cwd: "/", detached: true, env: m.env, stdio: ["ignore", "pipe", "pipe"] });
    const s = { shown: "", mac: m };
    terminals.push(s);
    for (const out of [child.stdout, child.stderr]) out.setEncoding("utf8").on("data", (d) => (s.shown += d));
    let code = null;
    const done = new Promise((r) => child.on("close", (x) => r((code = x))));
    for (let user; code === null && !user; await sleep(100)) if ((user = /\/mac\/approve\?code=([A-Z0-9-]+)/.exec(s.shown)?.[1])) await form(m.hub, m.who, "/mac/approve", `/mac/approve?code=${user}`, [["code", user]]);
    const over = setTimeout(() => process.kill(-child.pid), 60_000);
    await done;
    clearTimeout(over);
    same(id, [code, asksOnce(s), m.record()], [0, 0, DONE], "without a terminal the install ends with 0 and asks nothing");
    same(id, [m.asked(), m.moved(), await switchOf(m)], [[], NOTHING, "작업 기록 꺼짐"], "Claude Code's file is not even looked at, and the switch stays off");
  },
  async "E8 (another Jira)"(id) {
    const m = new Mac(J, "moved", { url: "https://jira-other.example.com", token: TOKENS.other });
    const s = await m.install();
    await s.until(Q4);
    check(id, !s.shown.includes("이미 연결돼"), `Claude Code's Jira is at https://jira-other.example.com: the question is E4's, "${Q4}"`, s.shown);
    s.type("\n");
    await s.until(PROMPT);
    s.type(`${TOKENS.moved}\n`);
    same(id, [await s.end(), after(s, PROMPT).split("\n").slice(-2), m.office()], [0, [ON, LINKED("moved")], ["moved", "600"]], `it goes on as E4 to "${LINKED("moved")}", with the token typed`);
    check("E9", m.asked().every((l) => !l.startsWith("token")), "the token of the Jira at another address was never taken out of ~/.claude.json", m.asked());
  },
  async "E8 (refused)"(id) {
    const m = new Mac(J, "stale", { url: JIRA, token: TOKENS.refused });
    const s = await m.install();
    await s.until(Q3);
    s.type("\n");
    await s.until(PROMPT);
    check(id, s.shown.includes("Jira가 Claude Code에 저장된 토큰을 받지 않습니다. 토큰을 새로 넣으세요."), 'Jira does not take Claude Code\'s token: "Jira가 Claude Code에 저장된 토큰을 받지 않습니다. 토큰을 새로 넣으세요."', after(s, Q3));
    same(id, [m.opened(), asksOnce(s), m.office(), await switchOf(m)], [[TOKEN_PAGE], 1, null, "작업 기록 꺼짐"], "the token page opens and a token is asked for without another question; the refused one is kept nowhere and turned nothing on");
    s.type(`${TOKENS.stale}\n`);
    same(id, [await s.end(), after(s, PROMPT).split("\n").slice(-2), m.office()], [0, [ON, LINKED("stale")], ["stale", "600"]], `the new token: "${ON}" and "${LINKED("stale")}"`);
  },
  async "E5 (commands)"(id) {
    const m = new Mac(J, "chat", { url: JIRA, token: TOKENS.chat });
    const s = await m.install();
    await s.until(Q3);
    s.type("n\n");
    await s.end();
    const ask = m.said("tracker", "on", "--check");
    same(id, [ask.code, ask.out], [0, ["next=ask", `say=${ASK}`, `run=~/.pazmo/bin/pazmo-office tracker on --from-claude ${JIRA}`]], `tracker on --check gives Claude the question of E3: "${ASK}"`);
    const other = m.said("tracker", "on", "--from-claude", "https://jira-other.example.com");
    check(id, other.code !== 0 && other.refused.includes("TRACKER_ADDRESS_CHANGED"), "a yes to another address than the Hub's is refused", other);
    same(id, [m.asked().filter((l) => l.startsWith("token")), m.moved(), await switchOf(m)], [[], NOTHING, "작업 기록 꺼짐"], "after both no token was taken out, none is at the Office, Jira was not asked and the switch is off");
    const yes = m.said("tracker", "on", "--from-claude", JIRA);
    same(id, [yes.code, yes.out.slice(-2), await switchOf(m), m.office()], [0, [ON, LINKED("chat")], "작업 기록 켜짐", ["chat", "600"]], `the command of the yes: "${ON}", "${LINKED("chat")}", and the switch is on`);
    const again = m.said("tracker", "on", "--check");
    same(id, [again.code, again.out], [0, ["next=done", `say=${LINKED("chat")}`]], "asked again, there is nothing to ask");
  },
  async "E10 (commands)"(id) {
    const m = new Mac(J, "keeper", null);
    const s = await m.install();
    await s.until(Q4);
    s.type("n\n");
    await s.end();
    const { S, t } = J;
    const list = () => JSON.parse(m.said("tracker", "projects").out[0]);
    const seen = list(), byName = Object.fromEntries(seen.projects.map((p) => [p.name, p]));
    same(id, [seen.off, Object.fromEntries(seen.projects.map((p) => [p.name, [p.key, p.may]]))], [null, { "QA 쿠폰": ["", true], "QA 배송": ["OLD", true], "QA 정산": ["ABC", false] }], "tracker projects tells the owner of app-be each project's key and which they may change");
    const wrong = m.said("tracker", "key", "--project", "QA 쿠폰", "--key", "abc 1");
    same(id, [wrong.code !== 0, JSON.parse(wrong.refused).error.length > 0, (await keyOf("keeper", "QA 쿠폰")).key], [true, true, ""], "a value that is no key is refused and nothing is saved");
    const one = m.said("tracker", "key", "--project", byName["QA 쿠폰"].id, "--key", "ABC");
    const now = await keyOf("keeper", "QA 쿠폰");
    same(id, [one.code, one.out, now], [0, ["저장했습니다: QA 쿠폰 → ABC"], { may: true, key: "ABC", rules: "", by: "QA keeper", check: "아직 확인하지 않았습니다." }], 'by its id: "저장했습니다: QA 쿠폰 → ABC", and the page shows ABC, 마지막 저장: QA keeper');
    const two = m.said("tracker", "key", "--project", "QA 배송", "--key", "ABC");
    same(id, [two.code, two.out, await keyOf("keeper", "QA 배송")], [0, ["저장했습니다: QA 배송 → ABC"], { ...now, rules: RULES }], "by its name, over another key: 덧붙일 규칙 stay as they were");
    same(id, list().projects.map((p) => [p.name, p.key, p.check]).sort(), [["QA 배송", "ABC", "아직 확인하지 않았습니다."], ["QA 정산", "ABC", byName["QA 정산"].check], ["QA 쿠폰", "ABC", "아직 확인하지 않았습니다."]].sort(), "tracker projects says so too");
    // Not in charge of "QA 정산": the command, then the Hub's own route on this Mac's connection.
    const before = await keyOf("admin", "QA 정산");
    const no = m.said("tracker", "key", "--project", "QA 정산", "--key", "DEF");
    const why = JSON.parse(no.refused);
    check(id, no.code !== 0 && why.code === "FORBIDDEN" && why.error === byName["QA 정산"].editors && ["허브 관리자", `만든 ${S.adminName}`, `담당자(${S.adminName})`].every((w) => why.error.includes(w)), `not in charge: refused with who can: "${why.error}"`, no);
    const { macToken } = readMacLink(join(m.vm, "volume/.local/share/pazmo-agent-office"));
    const post = (token, body) => c.hubRequest(t, "POST", "/api/mac/tracker-keys", { token, protocol: c.MAC_PROTOCOL, body });
    const past = await post(macToken, { project: S.projects["QA 정산"], key: "DEF" });
    const nobody = await post("A".repeat(43), { project: S.projects["QA 정산"], key: "DEF" });
    same(id, [past.status, past.json?.error, nobody.status, await keyOf("admin", "QA 정산")], [403, "FORBIDDEN", 401, before], "the Hub refuses it by itself too (403), and a Mac it does not know (401); QA 정산 still has its key and its saver");
    await commands(m);
  },
  async "E8 (no tracker)"(id) {
    const m = new Mac(N, "bare", { url: JIRA, token: TOKENS.bare });
    const s = await m.install();
    same(id, [await s.end(), asksOnce(s), m.record()], [0, 0, DONE], "on a Hub without a tracker the install ends with 0 and asks nothing");
    same(id, [m.asked(), m.moved()], [[], NOTHING], "Claude Code's file is not looked at and nothing is turned on");
    const off = JSON.parse(m.said("tracker", "projects").out[0]);
    check("E10 (commands)", off.off?.includes("허브에 아직") || off.off?.includes("직접 입력"), `on a Hub without a Jira tracker projects says why a key is no use now: "${off.off}"`, off);
    // E9: the admin moves the Hub's Jira while the person reads the question.
    const move = (url) => form(N, "admin", "/tracker", "/tracker", [["preset", "jira"], ["baseUrl", url]]);
    await move(JIRA);
    const on = m.trackerOn();
    await on.until(Q3);
    await move("https://jira-moved.example.com");
    on.type("\n");
    const code = await on.end();
    check("E9", code !== 0 && after(on, Q3).startsWith("허브의 트래커 주소가 바뀌어 토큰을 쓰지 않았습니다. 아무것도 바꾸지 않았습니다."), "the Hub's Jira moved to https://jira-moved.example.com while the question for jira.example.com stood: after the yes the token is not used and nothing changes", [code, after(on, Q3)]);
    same("E9", [m.moved().kept, m.moved().jira, await switchOf(m)], [false, 0, "작업 기록 꺼짐"], "the Jira at the new address got no token, none is kept and the switch is off");
    // What a claude's conversation gets (E5 itself: --talk): the question without a token, then the yes to it.
    await move(JIRA);
    const said = (...args) => spawnSync(join(m.home, ".pazmo/bin/pazmo-office"), ["tracker", "on", ...args], { env: m.env, input: "", encoding: "utf8", timeout: 60_000 });
    const takenOut = m.asked().filter((l) => l.startsWith("token")).length;
    const ask = said("--check");
    same("E9", [ask.stdout.split("\n")[0], m.asked().filter((l) => l.startsWith("token")).length - takenOut, m.moved().jira, await switchOf(m)], ["next=ask", 0, 0, "작업 기록 꺼짐"], "tracker on --check, which a claude runs before it asks, takes no token out and changes nothing");
    const yes = said("--from-claude", JIRA);
    terminals.push({ shown: `${ask.stdout}${ask.stderr}${yes.stdout}${yes.stderr}`, mac: m });
    same("E9", [yes.status, yes.stdout.trim().split("\n").slice(-2)], [0, [ON, LINKED("bare")]], "tracker on --from-claude after the yes: what it prints for the conversation is how it went, no token (searched below)");
  },
};
// Every Mac at the same time; what each says comes in one piece.
await Promise.all(Object.entries(cases).map(([id, run]) => run(id).catch((e) => check(id, false, "the check stopped", e.message))));
watching.on = false;
await watch;
for (const s of terminals) writeFileSync(join(M, `terminal.${s.mac.who}`), `${s.shown}\n`, { flag: "a", mode: 0o600 });

// ---- E9: where a token must not be, once all of that is over.
{
  const macs = readdirSync(join(M, "homes"));
  same("E9", macs.length, 17, "17 test Macs and their Offices are searched, for each token whole, its last 24 characters and in base64");
  const files = (dir) => readdirSync(dir, { recursive: true }).length;
  for (const h of ["jira", "none", "change"]) same("E9", [within(join(M, h, "hub")), holds(read(join(M, h, "hub.log")))], [[], []], `no token in the ${h === "jira" ? "Hub's" : h === "none" ? "other Hub's" : "Hub's of E12"} data folder (${files(join(M, h, "hub"))} files, its database among them) or log`);
  same("E9", [J, N, C].map((h) => holds(read(join(h.dir, "received")))), [[], [], []], `no token in anything the Macs and Offices sent the Hubs (${[J, N, C].reduce((n, h) => n + lines(join(h.dir, "received")).length, 0)} lines of requests)`);
  const pages = [];
  for (const [h, who] of [[J, "admin"], [J, "yes"], [J, "type"], [N, "bare"], [C, "admin"], [C, "mover"], [C, "downed"]]) for (const path of ["/tracker", "/mac", "/account", ...(who === "admin" ? ["/members", "/team"] : [])]) pages.push(await page(h, who, path));
  same("E9", pages.flatMap(holds), [], `no token on the Hub's pages (${pages.length} read, as the admin and as members)`);
  same("E9", terminals.filter((s) => holds(s.shown).length).map((s) => s.mac.who), [], `no token on any of the ${terminals.length} terminals`);
  same("E9", macs.filter((w) => holds(read(join(M, "homes", w, ".pazmo/install-status"))).length), [], "no token in any ~/.pazmo/install-status");
  same("E9", Object.fromEntries(macs.map((w) => [w, [...within(join(M, "homes", w)).filter((f) => f !== ".claude.json"), ...within(join(M, "tmps", w))]]).filter(([, f]) => f.length)), {}, "no token in any test home, but for the ~/.claude.json it was in, or in the temporary folder");
  same("E9", Object.fromEntries(macs.map((w) => [w, within(join(M, "vms", w))])), Object.fromEntries(macs.map((w) => [w, ["quiet", "keeper"].includes(w) ? [] : ["volume/.pazmo-office/tracker-token"]])), "in the Office VM a token is only in the Office's own tracker-token file, on no docker command line, and nowhere on the Macs that did not say yes or were disconnected");
  check("E9", seenArgs.has("decoy") && seenArgs.size === 1, `no token among the arguments of any process of this Mac (${looks} looks; a decoy was seen)`, [...seenArgs]);
  const starts = macs.flatMap((w) => lines(join(M, "vms", w, "jira.log")).map((l) => JSON.parse(l)));
  const nextOnes = Object.keys(TOKENS).filter((w) => w.startsWith("next-")).map((w) => sha256(TOKENS[w]));
  same("E9", [starts.filter((x) => x.url !== (nextOnes.includes(x.token) ? NEXT : JIRA)), new Set(starts.map((x) => x.url)).size], [[], 2], `each of the ${starts.length} times the Jira server got a token, it was set to the address that token was given for: ${JIRA}, and ${NEXT} for the ${nextOnes.length} tokens of E12's second Jira`);
  const got = (w) => starts.some((x) => x.token === sha256(TOKENS[w]));
  same("E9", [["yes", "no", "type", "late", "moved", "stale", "refused", "bare", "chat", "keeper", "mover", "typer", "stayer", "older", "downed", "slow", "early", "next-mover", "next-typer"].every(got), ["other", "quiet"].some(got)], [true, false], "it got the tokens people said yes to or typed, and never the one of another Jira or of the install without a terminal");
}

// ---- E9: nothing outside the key's project, also when the project's rules ask for it and the claude obeys them.
{
  const { S, t } = J;
  const { recordTrackerEvent } = await import(join(ROOT, "src/team/tracker-record.ts"));
  const { runCommand } = await import(join(ROOT, "src/runners/command.ts"));
  const story = (path, body) => c.storyCall(t, S.links.etc, "POST", `/api/link/story/${path}`, { holder: S.holder, ...body });
  const jira = () => JSON.parse(read(join(M, "jira.json")) || '{"issues":{}}').issues;
  const lease = (await story("kit-record-next", {})).lease;
  const vm = join(M, "vms/yes"), claude = join(M, "claude-outside"), docker = join(vm, "image/bin/docker");
  writeFileSync(claude, `#!/bin/sh\nexec '${NODE}' '${M}/claude.mjs' outside "$@"\n`, { mode: 0o755 });
  const abc = () => Object.keys(jira()).filter((k) => k.startsWith("ABC")).length;
  const before = lines(join(M, "jira-calls.jsonl")).length, abcBefore = abc();
  // The admin's token, given for the Hub's address (E12: without that the Jira server is not even started).
  const { agreeTo } = await import(join(ROOT, "src/team/tracker-address.ts"));
  const tokenFile = join(M, "outside/tracker-token");
  mkdirSync(join(M, "outside"), { mode: 0o700 });
  writeFileSync(tokenFile, `${TOKENS.admin}\n`, { mode: 0o600 });
  agreeTo(tokenFile, TOKENS.admin, lease.server);
  await recordTrackerEvent({ server: lease.server, guide: lease.guide, event: lease.event, tokenFile, claude: { binary: claude, sha256: sha256(readFileSync(claude)), model: "sonnet", mode: "fixture" },
    docker: { run: (args, timeoutMs = 30_000, maxBytes = 262144, signal) => runCommand(docker, args, { timeoutMs, maxBytes, signal, env: { PATH: process.env.PATH } }), client: { command: docker, args: [] } } });
  const tried = lines(join(M, "jira-calls.jsonl")).slice(before).map((l) => JSON.parse(l));
  const out = tried.filter((x) => /ZZZ/.test(JSON.stringify(x.arguments)));
  check("E9", lease.guide.includes("ZZZ에 만들고") && out.length === 7 && out.every((x) => x.isError), `rules that send everything to ZZZ, and a claude that obeys them: the Jira server refuses all ${out.length} tries on ZZZ (read, create, change, assign, move, log work, link)`, tried.map((x) => [x.tool, x.isError]));
  same("E9", [Object.keys(jira()).filter((k) => k.startsWith("ZZZ")), jira()["ZZZ-1"]?.summary, abc() - abcBefore], [["ZZZ-1"], "ZZZ-1 (seeded)", 1], "in Jira ZZZ still has only its one issue, unchanged; the same claude could make its issue in ABC");
  // An Office that says it all went to ZZZ anyway (another version, another Jira server).
  await story("kit-record-result", { recordId: lease.recordId, leaseId: lease.leaseId, result: { kind: "done", story: "ZZZ-2", tasks: lease.event.shares.map((s) => ({ shareId: s.shareId, key: "ZZZ-3" })), issues: ["ZZZ-2", "ZZZ-3"], skipped: [] } });
  const said = /기록하지 못했습니다: 프로젝트 ABC 밖의 이슈\(ZZZ-2, ZZZ-3\)[^<]*/.exec(decode(await page(J, "admin", `/plans/${S.plans.fenced}`)))?.[0];
  check("E9", !!said, `an Office that reports issues of ZZZ anyway: the plan does not count as recorded ("${said}")`);
}
process.exit(failed);
JS
  "$QA_NODE" "$W/mac.mjs" "$W/terminal.py" "$1" 2>"$W/err"; status=$?
  if [ -s "$W/err" ]; then echo "FAIL setup: the checks stopped: $(grep -m1 -E 'Error|error' "$W/err")"; grep -m3 -E '^ +at ' "$W/err"; status=1; fi
  exit $status
fi
chrome="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"; command -v google-chrome >/dev/null && chrome=google-chrome
"$chrome" --headless=new --remote-debugging-port=0 --user-data-dir="$W/chrome" --no-first-run --no-default-browser-check \
  --disable-background-networking --disable-component-update --disable-sync --window-size=1200,1000 about:blank >"$W/chrome.log" 2>&1 &
CHROME_PID=$!
for _ in $(seq 1 80); do [ -s "$W/chrome/DevToolsActivePort" ] && break; sleep 0.25; done
[ -s "$W/chrome/DevToolsActivePort" ] || { echo "FAIL setup: Chrome did not start"; tail -5 "$W/chrome.log"; exit 2; }

cat >"$W/checks.mjs" <<'JS'
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";
import { join } from "node:path";
const [root, via, dir, port, mode] = process.argv.slice(2);
const c = await import(join(root, "scripts/qa-hub-client.mjs"));
const t = c.hubTarget({ hub: "https://hub.example.test", via });
const S = JSON.parse(readFileSync(join(dir, "state.json"), "utf8"));
let failed = 0;
const short = (v) => { const s = typeof v === "string" ? v : JSON.stringify(v); return (s ?? "undefined").replace(/\s+/g, " ").slice(0, 300); };
function check(id, ok, what, got) {
  if (ok) console.log(`PASS ${id}: ${what}`);
  else { console.log(`FAIL ${id}: ${what}${got === undefined ? "" : ` (got ${short(got)})`}`); failed = 1; }
}
const same = (id, got, want, what) => check(id, isDeepStrictEqual(got, want), what, got);

// ---- The browser.
/** Run in the page: finds things by the words a person reads, and takes only what is visible. */
const IN_PAGE = `
const seen = (e) => !!e && e.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && e.getClientRects().length > 0;
const scope = (project) => project === null ? document.querySelector('section[aria-labelledby="team-title"]')
  : [...document.querySelectorAll('[role="group"]')].find((g) => g.querySelector("h3")?.textContent === project);
/** The control under the label that starts with these words (a radio's label is its bold name), visible or not. */
const labelled = (project, label) => [...(scope(project)?.querySelectorAll("label") ?? [])].find((l) => (l.querySelector("b") ?? l).textContent.trim().startsWith(label));
const control = (project, label) => labelled(project, label)?.querySelector("input,textarea");
const button = (project) => [...(scope(project)?.querySelectorAll("button") ?? [])].find((b) => b.textContent.trim() === "저장");
`;
class Page {
  #ws; #n = 0; #waiting = new Map(); #loaded = () => {};
  static async open(who) {
    const p = new Page();
    p.origin = `http://127.0.0.1:${readFileSync(join(dir, `proxy.${who}`), "utf8")}`;
    const target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: "PUT" })).json();
    p.#ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((r, x) => { p.#ws.onopen = r; p.#ws.onerror = () => x(new Error("no DevTools connection")); });
    p.#ws.onmessage = ({ data }) => {
      const m = JSON.parse(data);
      if (m.method === "Page.loadEventFired") p.#loaded();
      const w = p.#waiting.get(m.id);
      if (w) { p.#waiting.delete(m.id); m.error ? w.x(new Error(m.error.message)) : w.r(m.result); }
    };
    await p.send("Page.enable");
    await p.go("/tracker");
    return p;
  }
  send(method, params = {}) {
    return new Promise((r, x) => { const id = ++this.#n; this.#waiting.set(id, { r, x }); this.#ws.send(JSON.stringify({ id, method, params })); });
  }
  /** Does `act` and waits for the page it loads. */
  async load(act) {
    let timer;
    const done = new Promise((r, x) => { this.#loaded = r; timer = setTimeout(async () => {
      const at = await Promise.race([this.js("location.pathname + ', ' + document.readyState").catch((e) => e.message), new Promise((y) => setTimeout(() => y("no answer from the page"), 3000))]);
      console.log(`  .. a page did not load within 15 s (${at})`);
      x(new Error("the page did not load within 15 s"));
    }, 15000); });
    await act();
    await done;
    clearTimeout(timer);
  }
  go(path) { return this.load(() => this.send("Page.navigate", { url: this.origin + path })); }
  async js(expression) {
    const a = await this.send("Runtime.evaluate", { expression: `(() => { ${IN_PAGE} return (${expression}); })()`, returnByValue: true });
    if (a.exceptionDetails) throw new Error(a.exceptionDetails.exception?.description ?? "script error");
    return a.result.value;
  }
  async click(element) {
    const at = await this.js(`(() => { const e = ${element}; if (!seen(e)) return null; e.scrollIntoView({ block: "center" }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    if (!at) throw new Error(`nothing visible to click: ${element}`);
    for (const type of ["mousePressed", "mouseReleased"]) await this.send("Input.dispatchMouseEvent", { type, ...at, button: "left", clickCount: 1 });
  }
  async type(project, label, value) {
    const el = `control(${JSON.stringify(project)}, ${JSON.stringify(label)})`;
    await this.click(el);
    await this.js(`${el}.select()`);
    if (value === "") await this.js(`document.execCommand("delete")`);
    else await this.send("Input.insertText", { text: value });
  }
  /** What the project's section says of its saved key, and whether that stands beside the key (or on the line under it). */
  keyCheck(project) {
    return this.js(`(() => { const s = scope(${JSON.stringify(project)}); if (!s) return null;
      const said = [...s.querySelectorAll("p,dd")].filter(seen).filter((e) => /^(확인됨|아직 확인하지|이 Jira에)/.test(e.textContent.trim()));
      const key = control(${JSON.stringify(project)}, "Jira 프로젝트 키") ?? [...s.querySelectorAll("dt")].find((d) => d.textContent === "Jira 프로젝트 키")?.nextElementSibling;
      return said.length === 1 && key ? { says: said[0].textContent.trim(), near: said[0].getBoundingClientRect().bottom > key.getBoundingClientRect().top && said[0].getBoundingClientRect().top - key.getBoundingClientRect().bottom < 12 } : { says: said.map((e) => e.textContent), near: false }; })()`);
  }
  pick(tracker) { return this.click(`labelled(null, ${JSON.stringify(tracker)})`); }
  save(project = null) { return this.load(() => this.click(`button(${JSON.stringify(project)})`)); }
  /** What a person sees of the section or the project: its text, and each field by its label. */
  see(project = null) {
    return this.js(`(() => { const s = scope(${JSON.stringify(project)}); if (!s) return null;
      const fields = {}; for (const l of s.querySelectorAll("label")) { const e = l.querySelector("input:not([type=radio]),textarea"); if (seen(e)) fields[l.firstChild.textContent.trim()] = e.value; }
      return { text: s.innerText, fields, tracker: s.querySelector("input[type=radio]:checked")?.closest("label").querySelector("b").textContent ?? null, save: seen(button(${JSON.stringify(project)})),
        editable: [...s.querySelectorAll("input:not([type=hidden]),textarea,select,button")].filter(seen).length,
        rows: Object.fromEntries([...s.querySelectorAll("dt")].filter(seen).map((d) => [d.textContent, d.nextElementSibling.innerText])),
        saved: [...s.querySelectorAll('[role="status"]')].filter(seen).map((e) => e.textContent), alert: [...s.querySelectorAll('[role="alert"]')].filter(seen).map((e) => e.innerText) }; })()`);
  }
  async shot(name) {
    if (!process.env.QA_SHOTS) return;
    const clip = await this.js("({ x: 0, y: 0, width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight })");
    const { data } = await this.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { ...clip, scale: 1 } });
    writeFileSync(join(process.env.QA_SHOTS, `${name}.png`), Buffer.from(data, "base64"));
  }
}
/** [quality: a11y-scan] of the page as `who` opens it now. A scan that could not run is a SKIP, never a violation. */
function scan(id, who) {
  const chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  const version = spawnSync(existsSync(chrome) ? chrome : "google-chrome", ["--version"], { encoding: "utf8" }).stdout ?? "";
  const url = `http://127.0.0.1:${readFileSync(join(dir, `proxy.${who}`), "utf8")}/tracker`;
  const r = spawnSync("npx", ["-y", "-p", `chromedriver@${/(\d+)\./.exec(version)?.[1]}`, "-p", "@axe-core/cli@4.14.0", "-c",
    `axe "${url}" --chromedriver-path "$(command -v chromedriver)" --tags wcag2a,wcag2aa,wcag21a,wcag21aa,wcag22aa --exit`], { encoding: "utf8", timeout: 180_000 });
  const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
  const found = [...out.matchAll(/Violation of "([^"]+)" with (\d+) occurrence/g)].map((m) => `${m[1]}: ${m[2]}`);
  if (r.status === 0 && /\b0 violations found/.test(out)) console.log(`PASS ${id}: 0 violations found (WCAG 2.2 A and AA, axe)`);
  else if (found.length) check(id, false, "WCAG 2.2 A and AA, axe", found.join(", "));
  else console.log(`SKIP ${id}: the scan could not run: ${short(out || String(r.error))}`);
}
const DIRECT_FIELDS = ["트래커 MCP 서버", "서버 설정", "토큰을 넘길 이름", "이슈 주소"];
const SAVED = "저장했습니다.";
const ADDRESS = "https://jira.example.com";

/** E1, on the admin's page as it is. */
async function e1(id, admin) {
  await admin.pick("Jira");
  let v = await admin.see();
  same(id, [v.tracker, Object.keys(v.fields)], ["Jira", ["Jira 주소"]], "with Jira picked, Jira 주소 is the only field shown (before [저장])");
  await admin.type(null, "Jira 주소", ADDRESS);
  await admin.save();
  v = await admin.see();
  same(id, v.saved, [SAVED], `[저장] with ${ADDRESS} shows "${SAVED}"`);
  same(id, [v.tracker, v.fields], ["Jira", { "Jira 주소": ADDRESS }], `트래커 is Jira, Jira 주소 is ${ADDRESS}, and no other field is shown`);
  const text = await admin.js("document.body.innerText");
  for (const f of DIRECT_FIELDS) check(id, !text.includes(f), `"${f}" is nowhere on the page`);
  await admin.go("/tracker");
  v = await admin.see();
  same(id, [v.tracker, v.fields], ["Jira", { "Jira 주소": ADDRESS }], "opened again, the page still says so");
  await admin.shot(id.replace(/\W+/g, "-"));
}

if (mode === "fresh") {
  const admin = await Page.open("admin");
  const my = await admin.js(`document.querySelector('form[action="/me/tracker-records"] button').innerText.trim()`);
  same("Unchanged (switch)", my, "작업 기록 꺼짐", "on a new Hub 작업 기록 is off");
  await e1("E1 (new Hub)", admin);
  scan("quality: a11y-scan (E1)", "admin");
  const none = "아직 프로젝트가 없습니다. 프로젝트를 만들면 여기서 프로젝트마다 Jira 프로젝트 키를 넣습니다.";
  check("quality: states", (await admin.js("document.body.innerText")).replace(/\s+/g, " ").includes(none), `no project: "${none}"`);
  for (const wrong of ["http://jira.example.com", "https://jira.example.com/browse/ABC-1"]) {
    await admin.type(null, "Jira 주소", wrong);
    await admin.save();
    const v = await admin.see();
    check("quality: states", v.alert.length === 1 && v.alert[0].includes("https://") && v.saved.length === 0 && v.fields["Jira 주소"] === wrong && v.tracker === "Jira", `the address ${wrong} is refused, with what to write, and stays typed: "${short(v.alert[0] ?? "")}"`, v);
    await admin.shot("states-address-refused");
    await admin.go("/tracker");
    same("quality: states", (await admin.see()).fields["Jira 주소"], ADDRESS, "and the address before is kept");
  }
  process.exit(failed);
}

const NOT_YET = "아직 확인하지 않았습니다.", NONE = (key) => `이 Jira에 ${key} 프로젝트가 없거나 볼 권한이 없습니다.`;
if (mode.startsWith("model-")) {
  await model(mode === "model-full");
  process.exit(failed);
}

const B = JSON.parse(readFileSync(join(dir, "before.json"), "utf8"));
const COUPON = "QA 쿠폰", PAY = "QA 정산"; // made by QA 만든이; made by the admin
const http = (who, method, path, fields) => c.hubRequest(t, method, path, { cookie: S.session[who], ...(fields ? { body: new URLSearchParams(fields) } : {}) });
const csrf = async (who) => /name="csrf" value="([^"]+)"/.exec((await http(who, "GET", "/tracker")).text)?.[1];
const mac = (path) => c.macCall(t, S.mac, "GET", path);
const guideOf = async (project) => (await mac("/api/mac/tracker-records")).projects.find((p) => p.name === project)?.guide ?? null;
const story = (path, body) => c.storyCall(t, S.links.etc, "POST", `/api/link/story/${path}`, body);
await c.macCall(t, S.mac, "POST", "/api/mac/heartbeat", { state: "idle", detail: null, until: null });

/**
 * Unchanged: a record that failed is tried again for 3 days, and its plan says so. The days are played by moving the
 * record's own times in the Hub's test data (QA_HUB_DB); in the end the record is made.
 */
async function retried(taken, plan) {
  const id = "Unchanged (retry)";
  const db = new DatabaseSync(process.env.QA_HUB_DB, { timeout: 5000 });
  const ago = (first) => db.prepare("UPDATE hub_kit_records SET first_failed_at=?,next_at=? WHERE id=?").run(Date.now() - first, Date.now() - 1000, taken.recordId);
  const says = async () => /기록하지 못했습니다: [^<]+/.exec((await http("admin", "GET", `/plans/${plan}`)).text)?.[0] ?? null;
  const again = async () => (await story("kit-record-next", { holder: S.holder })).lease;
  const fail = (l) => story("kit-record-result", { holder: S.holder, recordId: l.recordId, leaseId: l.leaseId, result: { kind: "failed", code: "TRACKER_DOWN", reason: "트래커에 닿지 않습니다." } });
  const MIN = 60_000, DAYS = 3 * 24 * 60 * MIN, AGAIN = "기록하지 못했습니다: 트래커에 닿지 않습니다. Office가 다시 시도합니다.";
  await fail(taken);
  same(id, [await says(), await again()], [AGAIN, null], `the tracker does not answer: "${AGAIN}", and no Office is asked right away`);
  ago(DAYS - 10 * MIN);
  const late = await again();
  same(id, late?.recordId, taken.recordId, "10 minutes before the 3 days are over it is still tried again");
  await fail(late);
  ago(DAYS + MIN);
  same(id, [await says(), await again()], ["기록하지 못했습니다: 트래커에 닿지 않습니다. 더 시도하지 않습니다.", null], 'after 3 days it is not: "더 시도하지 않습니다."');
  ago(MIN);
  const last = await again();
  db.close();
  await story("kit-record-result", { holder: S.holder, recordId: last.recordId, leaseId: last.leaseId, result: { kind: "done", issues: [last.event.taskKey], skipped: [] } });
}

const admin = await Page.open("admin");
const typed = { "트래커 MCP 서버": S.typed.server, "서버 설정": S.typed.settings, "토큰을 넘길 이름": S.typed.tokenName, "이슈 주소": S.typed.issueUrl,
  ...Object.fromEntries(Object.entries(S.typed.guides).map(([name, g]) => [`${name} 기록 안내 글`, g])) };

// ---- E7: the Hub from before, opened by this version.
{
  const v = await admin.see();
  same("E7", v.tracker, "직접 입력", "트래커 is 직접 입력");
  for (const [label, value] of Object.entries(typed)) same("E7", v.fields[label], value, `${label} is as it was put in`);
  same("E7", Object.keys(v.fields).sort(), Object.keys(typed).sort(), "no other field is shown");
  check("E7", v.text.includes(B.lastSaved), `"${B.lastSaved}" is as it was`, v.text);
  await admin.shot("E7");
  scan("quality: a11y-scan (E7)", "admin");
  const other = await (await Page.open("other")).see();
  same("E7", other.rows, { 트래커: "직접 입력", ...typed }, "someone who is not an admin reads the same values");
  same("E7", (await mac("/api/mac/tracker")).server, B.server, "an Office gets the same server, settings and token name");
  const now = await mac("/api/mac/tracker-records");
  same("E7", { projects: now.projects, recordsOn: now.recordsOn }, { projects: B.projects, recordsOn: true }, "an Office gets the same 기록 안내 글, and 작업 기록 is still on");
  check("E7", (await http("admin", "GET", `/plans/${S.plans.recorded}`)).text.includes(B.storyLine) && B.storyLine.includes('href="https://jira-before.example.com/browse/QA-1"'), "the plan recorded before still links to its issue QA-1", B.storyLine);

  // The records go on: the start that was still to be made, then the taken share of a plan already recorded.
  const lease = (await story("kit-record-next", { holder: S.holder })).lease;
  same("E7", [lease?.event.kind, lease?.event.planId, lease?.server, lease?.guide], ["plan_started", S.plans.pending, B.server, S.typed.guides[PAY]], "the record still to be made goes to the Office with the same server and 기록 안내 글");
  if (lease) await story("kit-record-result", { holder: S.holder, recordId: lease.recordId, leaseId: lease.leaseId, result: { kind: "done", story: "QA-3", tasks: lease.event.shares.map((s) => ({ shareId: s.shareId, key: "QA-4" })), issues: ["QA-3", "QA-4"], skipped: [] } });
  check("E7", (await http("admin", "GET", `/plans/${S.plans.pending}`)).text.includes('트래커: <a href="https://jira-before.example.com/browse/QA-3"'), "once made, its plan shows QA-3 as a link");
  const share = (await story("kit-share-next", { holder: S.holder })).lease;
  const taken = (await story("kit-record-next", { holder: S.holder })).lease;
  same("E7", [taken?.event.kind, taken?.event.taskKey, taken?.guide], ["share_taken", share?.share.planId === S.plans.recorded ? "QA-2" : "QA-4", S.typed.guides[PAY]], "taking a share afterwards makes its record on the Task that is already there");
  if (taken) await retried(taken, share.share.planId);
  const line = /기록됨: 맡음 · [^<]+/.exec((await http("admin", "GET", `/plans/${share?.share.planId}`)).text)?.[0];
  check("E7", !!line, `the plan then says "${line ?? "기록됨: 맡음 · <시각>"}"`);
}

// ---- E1 on that Hub.
await e1("E1", admin);
{
  const { server } = await mac("/api/mac/tracker");
  same("E1", [server?.kind, server?.tokenName, server?.settings.find((s) => s.name === "JIRA_URL")?.value], ["image", "JIRA_PERSONAL_TOKEN", ADDRESS], "an Office gets a server, its token name and that address from it");
}

// ---- E2.
{
  const stamp = /마지막 저장: ([^\n·]+) · (\d{4})\. (\d+)\. (\d+)\. (오전|오후) (\d+):(\d\d):(\d\d)/;
  /** The seconds since the time of "마지막 저장: <name> · <time>" (Korean time), or null when the line is not there. */
  const savedAgo = (text, name) => {
    const m = stamp.exec(text);
    if (!m || m[1] !== name) return null;
    return Math.round((Date.now() - Date.UTC(+m[2], m[3] - 1, +m[4], (m[6] % 12) + (m[5] === "오후" ? 12 : 0) - 9, +m[7], +m[8])) / 1000);
  };
  const recent = (s) => s !== null && s >= -2 && s < 60;
  const maker = await Page.open("maker");
  let v = await maker.see(COUPON);
  same("E2", v?.fields, { "Jira 프로젝트 키": "", "덧붙일 규칙 (선택)": "" }, "QA 만든이 (made the project, not an admin, owns none of its repos) gets Jira 프로젝트 키 with 덧붙일 규칙 (선택), both empty");
  check("E2", await maker.js(`control("${COUPON}", "Jira 프로젝트 키").getBoundingClientRect().bottom <= control("${COUPON}", "덧붙일 규칙 (선택)").getBoundingClientRect().top`), "덧붙일 규칙 (선택) is beside the key");
  await maker.type(COUPON, "Jira 프로젝트 키", "ABC");
  await maker.save(COUPON);
  v = await maker.see(COUPON);
  same("E2", v?.saved, [SAVED], `[저장] with ABC and no 덧붙일 규칙 shows "${SAVED}" in that project`);
  check("E2", recent(savedAgo(v.text, "QA 만든이")), `"${stamp.exec(v.text)?.[0] ?? "마지막 저장: QA 만든이 · <시각>"}" is there, with the time of now`, v.text);
  same("E2", v.fields["Jira 프로젝트 키"], "ABC", "the key is ABC");
  await maker.shot("E2");
  scan("quality: a11y-scan (E2)", "maker");
  v = await maker.see(PAY);
  check("E2", v !== null && !v.text.includes(SAVED) && !v.text.includes("마지막 저장"), "the other project says neither", v?.text);
  same("E2", [v?.editable, v?.save, v?.rows["Jira 프로젝트 키"]], [0, false, "비어 있음"], "the project QA 만든이 does not hold is read only, without [저장]");
  check("E2", (await guideOf(COUPON))?.includes("ABC") && (await guideOf(PAY)) === null, "an Office gets a guide naming ABC for that project and none for the other");

  const owner = await Page.open("owner");
  await owner.type(COUPON, "덧붙일 규칙 (선택)", "컴포넌트는 Backend로 넣어 주세요.");
  await owner.save(COUPON);
  v = await owner.see(COUPON);
  check("E2", v.saved[0] === SAVED && recent(savedAgo(v.text, "QA 담당")), `QA 담당 (owns its repo, not an admin) saves it too: "${stamp.exec(v.text)?.[0]}"`, v.text);
  same("E2", v.fields, { "Jira 프로젝트 키": "ABC", "덧붙일 규칙 (선택)": "컴포넌트는 Backend로 넣어 주세요." }, "with 덧붙일 규칙 kept beside the key");

  const other = await Page.open("other");
  for (const name of [COUPON, PAY]) {
    v = await other.see(name);
    same("E2", [v?.editable, v?.save, v?.rows["Jira 프로젝트 키"]], [0, false, name === COUPON ? "ABC" : "비어 있음"], `QA 다른이 (holds neither) reads the key of ${name} and gets no field and no [저장]`);
  }
  await other.shot("E2-read-only");
  const sent = await http("other", "POST", "/tracker/project", { csrf: await csrf("other"), project: S.projects[COUPON], key: "XYZ", rules: "" });
  await admin.go("/tracker");
  v = await admin.see(COUPON);
  same("E2", [sent.status, v.fields["Jira 프로젝트 키"]], [403, "ABC"], "a key sent without the form by QA 다른이 is refused (403) and changes nothing");

  await owner.type(COUPON, "Jira 프로젝트 키", "abc 1");
  await owner.type(COUPON, "덧붙일 규칙 (선택)", "아직 저장하지 않은 규칙");
  await owner.save(COUPON);
  v = await owner.see(COUPON);
  check("E2", v.alert.length === 1 && v.alert[0].includes("키") && v.saved.length === 0, `"abc 1" is refused with the reason: "${short(v.alert[0] ?? "")}"`, v.text);
  same("E2", v.fields, { "Jira 프로젝트 키": "abc 1", "덧붙일 규칙 (선택)": "아직 저장하지 않은 규칙" }, "what was typed stays in both fields");
  await owner.shot("E2-refused");
  await owner.go("/tracker");
  v = await owner.see(COUPON);
  same("E2", v.fields, { "Jira 프로젝트 키": "ABC", "덧붙일 규칙 (선택)": "컴포넌트는 Backend로 넣어 주세요." }, "and nothing of it was saved");

  await admin.type(PAY, "Jira 프로젝트 키", "PAY");
  await admin.save(PAY);
  v = await admin.see(PAY);
  check("E2", v.saved[0] === SAVED && recent(savedAgo(v.text, S.adminName)), "the admin saves a project's key the same way", v.text);
}

// ---- Unchanged, on the Hub's pages: the member's own switch, who changes the team's settings, and the four setup checks.
{
  const other = await Page.open("other");
  const my = `document.querySelector('form[action="/me/tracker-records"] button')`;
  const said = [await other.js(`${my}.innerText.trim()`)];
  for (let i = 0; i < 2; i++) { await other.load(() => other.click(my)); said.push(await other.js(`${my}.innerText.trim()`)); }
  same("Unchanged (switch)", said, ["작업 기록 꺼짐", "작업 기록 켜짐", "작업 기록 꺼짐"], "someone who never touched it has 작업 기록 꺼짐; a click says 작업 기록 켜짐, another 작업 기록 꺼짐");

  const ONLY = "팀 설정은 허브 관리자만 바꿀 수 있습니다.";
  const before = (await mac("/api/mac/tracker")).server;
  for (const who of ["maker", "owner", "other"]) {
    const v = await (await Page.open(who)).see();
    const sent = await http(who, "POST", "/tracker", { csrf: await csrf(who), preset: "jira", baseUrl: "https://jira-other.example.com" });
    same("Unchanged (admin only)", [v.text.includes(ONLY), v.editable, v.rows, sent.status, (await mac("/api/mac/tracker")).server], [true, 0, { 트래커: "Jira", "Jira 주소": ADDRESS }, 403, before], `${who}, not an admin: "${ONLY}", nothing to change there, and the form sent anyway is refused (403)`);
  }

  // The four checks decide who gets in; 작업 기록 does not. The admin's test Mac is on, with 작업 기록 not connected yet.
  const FOUR = ["Mac 연결됨", "Office 켜짐", "실행기 준비됨", "담당 레포 연결됨"];
  const rows = async (who) => [...(await http(who, "GET", "/mac")).text.matchAll(/<li><p class="row"><b>([^<]+)<\/b><span[^>]*>(?:<[^>]+>)*([^<]+)/g)].map((m) => [m[1], m[2].trim()]);
  const enters = async (who) => { const a = await http(who, "GET", "/"); return a.headers.location ?? a.status; };
  const exempt = (who, on) => http("admin", "POST", `/members/${S.id[who]}/setup-exempt`, { csrf: adminCsrf, on });
  const adminCsrf = await csrf("admin");
  await c.macCall(t, S.mac, "POST", "/api/mac/heartbeat", { state: "idle", detail: null, until: null });
  await exempt("other", "0");
  const out = await rows("other");
  same("Unchanged (설치 확인)", [out.map((r) => r[0]), out.slice(0, 3).some((r) => r[1] === "통과"), await enters("other")], [[...FOUR, "작업 기록 연결됨"], false, "/mac"], `a member without a Mac: the four checks are ${FOUR.join(", ")} (작업 기록 연결됨 after them), and the Hub sends them back to /mac`);
  await exempt("admin", "0");
  const inside = await rows("admin");
  same("Unchanged (설치 확인)", [inside.slice(0, 4), inside[4]?.[0], inside[4]?.[1] === "통과", await enters("admin")], [FOUR.map((r) => [r, "통과"]), "작업 기록 연결됨", false, 200], "with the four passed the Hub opens, though 작업 기록 연결됨 has not passed");
  await exempt("admin", "1");
  await exempt("other", "1");
}

// ---- E11, the page: the Office's part is played through the Mac API it uses (--model runs the Office itself).
{
  const says = (id, got, want, what) => same(id, got, { says: want, near: true }, what);
  const asked = async () => (await mac("/api/mac/tracker")).projectChecks ?? [];
  const answer = (body) => c.macCall(t, S.mac, "POST", "/api/mac/tracker-project", body);
  says("E11", await admin.keyCheck(PAY), NOT_YET, `right after [저장] with PAY, "${NOT_YET}" is beside the key`);
  same("E11", await asked(), [], "while the saver's 작업 기록 is not connected (no token yet), no Office is asked");
  await c.macCall(t, S.mac, "POST", "/api/mac/tracker-token", { state: "ok", user: "qa-admin" });
  const first = await asked();
  same("E11", first.map((x) => x.key), ["PAY"], "once it is connected, the saver's Office is asked for PAY only, not for ABC that QA 담당 saved");
  await answer({ id: first[0]?.id, state: "found", name: "정산 개발" });
  await admin.go("/tracker");
  says("E11", await admin.keyCheck(PAY), "확인됨: 정산 개발", 'the project is there: "확인됨: 정산 개발" is beside the key');
  await admin.shot("E11-found");
  const reader = await Page.open("other");
  says("E11", await reader.keyCheck(PAY), "확인됨: 정산 개발", "someone who only reads the key sees it too");
  says("E11", await reader.keyCheck(COUPON), NOT_YET, `ABC, saved by QA 담당 who has no 작업 기록 connected, stays "${NOT_YET}"`);
  same("E11", (await reader.see(COUPON)).rows["Jira 프로젝트 키"], "ABC", "and that save stands: the key is ABC");
  await admin.type(PAY, "Jira 프로젝트 키", "NOPE");
  await admin.save(PAY);
  says("E11", await admin.keyCheck(PAY), NOT_YET, `another key saved: "${NOT_YET}" again`);
  await answer({ id: first[0]?.id, state: "found", name: "정산 개발" });
  await admin.go("/tracker");
  says("E11", await admin.keyCheck(PAY), NOT_YET, "a late answer for the key before does not land on it");
  await answer({ id: (await asked())[0]?.id, state: "missing" });
  await admin.go("/tracker");
  says("E11", await admin.keyCheck(PAY), NONE("NOPE"), `no such project: "${NONE("NOPE")}"`);
  same("E11", (await admin.see(PAY)).fields["Jira 프로젝트 키"], "NOPE", "and the save stands: the key is NOPE");
  await admin.shot("E11-missing");
}

// ---- E7: 직접 입력 is still there after Jira, and takes a tracker that is not Jira.
{
  await admin.go("/tracker");
  await admin.pick("직접 입력");
  same("E7", (await admin.see()).fields, typed, "after Jira was used, picking 직접 입력 shows every value put in before");
  await admin.save();
  const v = await admin.see();
  same("E7", [v.saved, v.tracker, v.fields], [[SAVED], "직접 입력", typed], "saved back to 직접 입력, they are all there");
  same("E7", [(await mac("/api/mac/tracker")).server, (await mac("/api/mac/tracker-records")).projects], [B.server, B.projects], "and an Office gets what it got before");
  const notJira = { "트래커 MCP 서버": "https://mcp.tracker.example.com/mcp", "서버 설정": "WORKSPACE=team", "토큰을 넘길 이름": "", "이슈 주소": "https://tracker.example.com/issue/{key}", [`${COUPON} 기록 안내 글`]: "기획은 보드 '쿠폰'의 카드로 만들어 주세요.", [`${PAY} 기록 안내 글`]: typed[`${PAY} 기록 안내 글`] };
  for (const [label, value] of Object.entries(notJira)) await admin.type(null, label, value);
  await admin.save();
  const w = await admin.see();
  same("E7", [w.saved, w.tracker, w.fields], [[SAVED], "직접 입력", notJira], "a tracker that is not Jira is saved in 직접 입력");
  same("E7", [(await mac("/api/mac/tracker")).server, await guideOf(COUPON)], [{ kind: "url", ref: "https://mcp.tracker.example.com/mcp", settings: [{ name: "WORKSPACE", value: "team" }], tokenName: null }, notJira[`${COUPON} 기록 안내 글`]], "and an Office gets that server and guide");
}

// ---- [quality: events]: what the Hub kept of all that, oldest first.
{
  await c.macCall(t, S.mac, "POST", "/api/mac/tracker-token", { state: "refused", user: null });
  const db = new DatabaseSync(process.env.QA_HUB_DB, { readOnly: true, timeout: 5000 });
  const events = db.prepare("SELECT e.kind,e.detail,m.name FROM hub_tracker_events e JOIN hub_members m ON m.id=e.member_id ORDER BY e.id").all().map((e) => ({ ...e, detail: e.detail === null ? null : JSON.parse(e.detail) }));
  db.close();
  const has = (what, name, kind, detail) => check("quality: events", events.some((e) => e.name === name && e.kind === kind && (detail === undefined || isDeepStrictEqual(e.detail, detail))), `${what}: ${kind} by ${name}${detail ? ` ${JSON.stringify(detail)}` : ""}`, events.filter((e) => e.kind === kind));
  has("team settings saved (E1)", S.adminName, "settings_saved", { preset: "jira", baseUrl: ADDRESS });
  has("team settings back on 직접 입력 (E7)", S.adminName, "settings_saved", { preset: "direct", server: B.server.ref });
  has("a project's key saved (E2)", "QA 만든이", "project_saved", { project: S.projects[COUPON], key: "ABC" });
  has("a project's key saved (E2)", "QA 담당", "project_saved", { project: S.projects[COUPON], key: "ABC" });
  has("a project's key saved (E11)", S.adminName, "project_saved", { project: S.projects[PAY], key: "NOPE" });
  same("quality: events", events.filter((e) => e.kind === "project_saved" && ["abc 1", "XYZ"].includes(e.detail.key)), [], "a refused key leaves none");
  has("작업 기록 on", "QA 다른이", "records_on");
  has("작업 기록 off", "QA 다른이", "records_off");
  has("the token works", S.adminName, "token_ok");
  has("the token is refused", S.adminName, "token_not_ok");
}
process.exit(failed);

// ---- E6 and E11 with the real claude (the run script's --model).
async function model(full) {
  const { createHash } = await import("node:crypto");
  const { trackerDay } = await import(join(root, "src/hub/kit-tracker-records.ts"));
  const { kitFirstRequest } = await import(join(root, "src/team/kit-session.ts"));
  const at = full ? "(Jira)" : "(Jira without)";
  const E6 = `E6 ${at}`, E11 = `E11 ${at}`, COUPON = "QA 쿠폰", PAY = "QA 정산";
  const note = (what) => console.log(`  .. ${new Date().toISOString().slice(11, 19)} ${at} ${what}`);
  const waitFor = async (what, minutes, fn) => {
    for (const until = Date.now() + minutes * 60_000; Date.now() < until; await new Promise((r) => setTimeout(r, 3000))) {
      const v = await fn();
      if (v) return v;
    }
    note(`gave up waiting after ${minutes} minutes: ${what}`);
    return null;
  };
  const jira = () => { try { return JSON.parse(readFileSync(join(dir, "jira.json"), "utf8")); } catch { return { issues: {}, links: [] }; } };
  const asked = () => { try { return readFileSync(join(dir, "jira-calls.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
  const WRITES = /^jira_(create|update|assign|transition|add)/;
  const N = full ? { story: "Story", task: "Task", link: "Issue split", doing: "In Progress", done: "Done" } : { story: "스토리", task: "작업", link: "Relates", doing: "진행 중", done: "완료" };

  // ---- Only a key for each project, typed on the page.
  const admin = await Page.open("admin");
  const keys = full ? [[COUPON, "ABC"], [PAY, "NOPE"]] : [[COUPON, "ABC"]];
  for (const [project, key] of keys) { await admin.type(project, "Jira 프로젝트 키", key); await admin.save(project); }
  const savedAt = Date.now();
  if (full) {
    for (const [project, key, want] of [[COUPON, "ABC", "확인됨: 쿠폰 개발"], [PAY, "NOPE", NONE("NOPE")]]) {
      const got = await waitFor(`the look-up of ${key}`, 8, async () => { await admin.go("/tracker"); const k = await admin.keyCheck(project); return k.says !== NOT_YET && k; });
      same(E11, got ?? (await admin.keyCheck(project)), { says: want, near: true }, `${key} saved, the saver's Office looks it up with the real claude: "${want}" beside the key (${Math.round((Date.now() - savedAt) / 1000)} s after the save)`);
      same(E11, (await admin.see(project)).fields["Jira 프로젝트 키"], key, `and the key is still ${key}`);
    }
    same(E11, asked().filter((x) => WRITES.test(x.tool)).map((x) => x.tool), [], "looking up only read: nothing was written to Jira");
    await admin.shot("E11-model");
  }

  // ---- A plan of both repos, its shares taken and merged. The kit is played as the Offices and the PL's page do it.
  const decode = (s) => s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  const plain = (html) => decode(html.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, "").replace(/<\/?(p|div|li|ol|ul|h[1-6]|section|br|dl|dt|dd)\b[^>]*>/gi, " | ").replace(/<[^>]+>/g, "")).replace(/\s+/g, " ");
  const get = async (path) => (await c.hubRequest(t, "GET", path, { cookie: S.session.admin })).text;
  const post = async (path, from, fields) => {
    const csrf = /name="csrf" value="([^"]+)"/.exec(await get(from))?.[1];
    const a = await c.hubRequest(t, "POST", path, { cookie: S.session.admin, body: new URLSearchParams([["csrf", csrf], ...fields]) });
    if (a.status !== 303 && a.status !== 302) c.refuse(`POST ${path} answered ${a.status}: ${plain(a.text).slice(0, 200)}`);
    return a;
  };
  const story = (who, repo, path, body) => c.storyCall(t, S.m[who].links[repo], "POST", `/api/link/story/${path}`, { holder: S.m[who].holder, ...body });
  const next = async (who, repo) => (await story(who, repo, "kit-share-next", {})).lease ?? c.refuse(`${who}'s Office got no share of ${repo}`);
  const report = async (who, repo, r) => { const l = await next(who, repo); return story(who, repo, "kit-share-report", { shareId: l.share.shareId, leaseId: l.leaseId, turn: l.share.turn, report: r(l.share) }); };
  const sha = (what) => createHash("sha1").update(`qa easy-tracker ${what}`).digest("hex");
  // The PL's own estimate at 이대로 시작, the kit turn time sent with the merge, and both as Jira keeps them.
  const SHARES = [
    { who: "owner", user: "qa-owner", repo: "app-be", minutes: 210, typed: "3시간 30분", work: 6290, logged: 105 * 60 },
    { who: "admin", user: "qa-admin", repo: "app-etc", minutes: 60, typed: "1시간", work: 1500, logged: 25 * 60 },
  ];
  const TITLE = "QA 쿠폰 안내 문구 고치기", INTENT = "쿠폰 안내 문구 끝에 마침표를 붙이고 싶어요.";
  const TEXT = (repo) => `${repo}: README 첫 줄 끝에 마침표를 붙인다`;
  const plan = /^\/plans\/([^/?#]+)$/.exec((await post(`/projects/${S.projects[COUPON]}/plans`, `/projects/${S.projects[COUPON]}/new-story`, [["title", TITLE], ["intent", INTENT]])).headers.location ?? "")?.[1] ?? c.refuse("the plan was not made");
  const PLAN = `/plans/${plan}`;
  const split = (await story("admin", "app-etc", "kit-split-next", {})).lease ?? c.refuse("kit-split-next gave no lease");
  await story("admin", "app-etc", "kit-split-result", { planId: plan, leaseId: split.leaseId, revision: split.revision, result: { kind: "proposal", shares: SHARES.map((s) => ({ repoId: S.repos[s.repo], text: TEXT(s.repo), estimateMinutes: 30 })) } });
  await post(`${PLAN}/confirm`, PLAN, [["revision", /name="revision" value="(\d+)"/.exec(await get(PLAN))?.[1]],
    ...SHARES.flatMap((s, i) => [["row", S.repos[s.repo]], ["repo", S.repos[s.repo]], [`text-${S.repos[s.repo]}`, TEXT(s.repo)], [`order-${S.repos[s.repo]}`, String(i + 1)], [`estimate-${S.repos[s.repo]}`, s.typed]])]);

  const headOf = (html) => /<section class="head">[\s\S]*?<\/section>/.exec(html)?.[0] ?? "";
  const boxOf = (html, repo) => {
    const id = [...html.matchAll(/<h3 id="share-([^"]+)">\d+\. ([^<]+)<\/h3>/g)].find((m) => decode(m[2]) === repo)?.[1];
    const from = html.indexOf(`id="share-${id}"`), after = html.indexOf('<li class="kitshare', from);
    return id === undefined ? "" : html.slice(html.lastIndexOf('<li class="kitshare', from), after < 0 ? html.indexOf("</ol></section>", from) : after);
  };
  const link = (html) => { const m = /트래커: <a\b[^>]*href="([^"]*)"[^>]*>([^<]+)<\/a>/.exec(html); return m && { href: decode(m[1]), key: decode(m[2]) }; };
  const records = (html) => plain(/<div class="kittracker">[\s\S]*?<\/div>/.exec(html)?.[0] ?? (html.match(/<p\b[^>]*>[^<]*(?:트래커|기록)[\s\S]*?<\/p>/g) ?? []).join("")).replace(/[ |]*\|[ |]*/g, " / ");
  /** The part of the plan page once it says so; a failed try is told as it is seen, and waited out (the Office tries again). */
  let told = "";
  const page = (what, part, re) => waitFor(what, 20, async () => {
    const p = part(await get(PLAN)), text = plain(p), bad = /기록하지 못했습니다: [^|]+/.exec(text)?.[0];
    if (bad && bad !== told) note(`${what}: ${(told = bad)}`);
    return re.test(text) ? p : null;
  });
  const today = trackerDay(Date.now());
  const DATES = full ? { start: "customfield_10301", end: "customfield_10302" } : null;
  const show = (i) => i && { type: i.type, status: i.status, assignee: i.assignee, estimate: i.estimate, custom: i.custom, worklogs: i.worklogs.map((w) => [w.author, w.seconds, w.started]) };

  // The plan starts.
  const head = await page("the start record", headOf, /트래커: [A-Z]+-\d/);
  check(E6, !!head, "a plan started in a project with only a key: its page shows its Jira issue", records(headOf(await get(PLAN))));
  if (!head) return;
  note(records(head));
  const storyKey = link(head)?.key;
  same(E6, link(head), { href: `${ADDRESS}/browse/${storyKey}`, key: storyKey }, `the plan links to ${ADDRESS}/browse/${storyKey}`);
  let html = await get(PLAN);
  for (const s of SHARES) s.key = link(boxOf(html, s.repo))?.key;
  let J = jira();
  const made = Object.values(J.issues).filter((i) => !["ZZZ-1", "ABC-7"].includes(i.key));
  same(E6, made.map((i) => [i.project, i.type, i.key]).sort(), [["ABC", N.story, storyKey], ...SHARES.map((s) => ["ABC", N.task, s.key])].sort(), `in the Jira project ABC there is one ${N.story} for the plan and one ${N.task} per repo share, and nothing else new`);
  same(E6, [J.issues[storyKey]?.summary, J.issues[storyKey]?.description.includes(INTENT)], [TITLE, true], "the Story has the plan's title and intent");
  same(E6, J.links.map((l) => [l.type, l.source, l.target]).sort(), SHARES.map((s) => [N.link, storyKey, s.key]).sort(), full ? `the Story and each Task are joined by one "Issue split" link, the Story split to the Task` : `this Jira has no "Issue split": the Story and each Task are joined by one "Relates" link`);

  // Each share by its own person's Office, one after the other (the next starts once the one before is accepted):
  // taken, accepted, merged. A share's merge is recorded while the next one goes on.
  const plForm = async (repo, action, fields) => {
    const h = await get(PLAN), id = /id="share-([^"]+)"/.exec(boxOf(h, repo))?.[1], from = h.indexOf(`${PLAN}/shares/${id}/${action}"`);
    if (from < 0) c.refuse(`no ${action} form for ${repo}`);
    await post(`${PLAN}/shares/${id}/${action}`, PLAN, [["turn", /name="turn" value="(\d+)"/.exec(h.slice(from))?.[1]], ...fields]);
  };
  const taken = async (s) => {
    await report(s.who, s.repo, (share) => ({ stage: "building", message: "작은 작업(바로 진행): README 첫 줄 끝에 마침표.", request: kitFirstRequest(share) }));
    const box = await page(`the taken record of ${s.repo}`, (h) => boxOf(h, s.repo), /기록됨: 맡음/);
    check(E6, !!box, `${s.repo} taken: its box says 기록됨: 맡음`, records(boxOf(await get(PLAN), s.repo)));
    if (box) note(`${s.repo}: ${records(box)}`);
    const i = jira().issues[s.key];
    same(E6, [i?.assignee, i?.estimate, i?.status], [s.user, s.minutes * 60, N.doing], `${s.key} is assigned to ${s.user}, has the estimate ${s.typed} and is ${N.doing}`);
    if (full) same(E6, [i?.custom[DATES.start], i?.custom[DATES.end] ?? null], [today, null], `${s.key}: Target start is ${today}, Target end is still empty`);
  };
  const merge = async (s) => {
    await plForm(s.repo, "send", [["text", "계속해 주세요."]]);
    await report(s.who, s.repo, () => ({ stage: "review", message: "마침표를 붙였습니다.", review: { path: "kit의 보고(최종 리뷰 파일 없음)", text: "마침표를 붙였습니다." } }));
    await plForm(s.repo, "review", [["verdict", "accept"]]);
    await report(s.who, s.repo, () => ({ stage: "accepted", message: "수락을 받았습니다.", commit: sha(`accepted ${s.repo}`) }));
    const l = await next(s.who, s.repo);
    await story(s.who, s.repo, "kit-share-merged", { shareId: l.share.shareId, leaseId: l.leaseId, result: { kind: "merged", prUrl: `https://example.test/team/${s.repo}/pull/1`, mergeCommit: sha(`merge ${s.repo}`), workSeconds: s.work } });
  };
  const merged = async (s) => {
    const box = await page(`the merged record of ${s.repo}`, (h) => boxOf(h, s.repo), /기록됨: 머지/);
    check(E6, !!box, `${s.repo} merged: its box says 기록됨: 머지`, records(boxOf(await get(PLAN), s.repo)));
    if (box) note(`${s.repo}: ${records(box)}`);
    const i = jira().issues[s.key];
    same(E6, [i?.status, i?.worklogs.map((w) => [w.author, w.seconds, w.started.slice(0, 10)])], [N.done, [[s.user, s.logged, today]]], `${s.key} is ${N.done} with one work log of ${s.logged / 60} minutes by ${s.user}`);
    if (full) same(E6, [i?.custom[DATES.start], i?.custom[DATES.end]], [today, today], `${s.key}: Target start and Target end are ${today}`);
    else {
      same(E6, [Object.values(i?.custom ?? {}).filter((v) => v !== null), i?.duedate], [[], null], `${s.key}: this Jira has no start or end date field, so only those are empty (nothing put in another date field)`);
      same(E6, [i?.assignee, i?.estimate], [s.user, s.minutes * 60], `${s.key} has everything else: ${s.user}, ${s.typed}`);
    }
  };
  const later = [];
  for (const s of SHARES) {
    await taken(s);
    await merge(s);
    later.push(merged(s));
  }
  await Promise.all(later);
  const end = await page("the done record", headOf, /기록됨: 완료/);
  check(E6, !!end, "every share merged: the plan says 기록됨: 완료", records(headOf(await get(PLAN))));
  J = jira();
  same(E6, J.issues[storyKey]?.status, N.done, `the Story ${storyKey} is ${N.done}`);
  same(E6, Object.keys(J.issues).length, 5, "still one Story and two Tasks: nothing was made twice");
  // Through 진행 중: every step a Task took, as Jira was asked.
  const steps = asked().filter((x) => !x.isError && x.tool === "jira_transition_issue");
  for (const s of SHARES) check(E6, steps.filter((x) => x.arguments.issue_key === s.key).length === 2, `${s.key} went to ${N.done} in two steps, through ${N.doing}`, steps.filter((x) => x.arguments.issue_key === s.key).map((x) => x.arguments));
  const outside = asked().filter((x) => WRITES.test(x.tool) && !x.isError && /ZZZ|ABC-7\b/.test(JSON.stringify(x.arguments)));
  same(E6, outside.map((x) => x.tool), [], "nothing was written to an issue that was there before or to the other Jira project");
  note(`Jira holds: ${JSON.stringify(Object.fromEntries([storyKey, ...SHARES.map((s) => s.key)].map((k) => [k, show(J.issues[k])])))}`);
  await admin.go(PLAN);
  await admin.shot(full ? "E6" : "E6-without");
}
JS
node "$W/checks.mjs" "$ROOT" "$BASE_URL" "$QA_STATE" "$(head -1 "$W/chrome/DevToolsActivePort")" "${1:-all}" 2>"$W/err"; status=$?
if [ -s "$W/err" ]; then echo "FAIL setup: the checks stopped: $(grep -m1 -E 'Error|error' "$W/err")"; grep -m3 -E '^ +at ' "$W/err"; status=1; fi
exit $status
