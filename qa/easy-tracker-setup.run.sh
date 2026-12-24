#!/usr/bin/env bash
set -u
# Whole QA run for docs/stories/easy-tracker-setup.md. Run: bash qa/easy-tracker-setup.run.sh [--serve | --mac | --vm | --model | --talk]
# Without an option, no model needed: E1, E2, E7, E11's page with the Office's answers played through the Mac API, and
# at the same time the Mac side (E3, E4, E8, E9, E12, E13, E14 and the commands behind E5 and E10), which --mac runs alone.
# Needs an agent: quality: keyboard, quality: narrow. Two options call a model: --model (E6, and E11 with the real look-up; about 2 minutes) and
# --talk (the conversations of E5, E10 and E12; about 2 minutes), below.
#   Router-mode Hubs (docs/qa.md), one after another on one port, the kit from a clone of QA_KIT_SOURCE (default: this
#   Mac's pazmo-story-to-dev marketplace copy; never the network):
#   1. This branch's Hub on an empty data folder: E1 on a Hub nobody has set.
#   2. The Hub from before (commit 6be5e62, `git archive`d into the temp folder) on another folder. Its test data, through
#      its own routes: the first admin (also the PL, with a paired test Mac, 작업 기록 on), "QA 만든이" (made the project
#      "QA 쿠폰", then stopped being an owner of its repo), "QA 담당" (owns that repo), "QA 다른이" (neither); a second
#      project "QA 정산" of the admin; the five fields saved; in "QA 정산" one plan whose start is recorded (QA-1, QA-2) and one whose
#      start is still to be recorded. What its page and its Mac API say is kept in before.json.
#   3. This branch's Hub on that same folder: E7, E1, E2, E11, then E7 again (qa/easy-tracker-setup.sh, in this order),
#      with the plan's Unchanged list, its events and the accessibility scans (npx fetches the two pinned tools once).
#   The recording claude never runs: the records are leased and answered through the link API, as an Office does.
# --serve: steps 2 and 3 only; prints one signed-in address per member and keeps the Hub up (Ctrl-C ends it).
# --model: E6 and E11 with the real claude on the claude test token (QA_CLAUDE_TOKEN_FILE, default
#   ~/.pazmo-probe/claude-token; never printed). Two runs at the same time, each its own Hub and its own fake Jira
#   (tests/fixtures/fake-tracker-mcp in Jira mode, one `serve` process keeping its issues):
#   "Jira": has `Issue split`, Target start and Target end, English names; E6 and E11.
#   "Jira without": no `Issue split`, no start or end date field, Korean issue type and status names; E6.
#   $T/offices.mjs is the two members' Offices as far as the tracker goes: this branch's token watch and record lane
#   (createTrackerTokenWatch, createTrackerLane, recordTrackerEvent), asking every 3 s; an Office asks for
#   records each claim cycle (30 s) and for one key to look up every 5 minutes. The kit's turns and merges are played through the link API.
#   QA_KEEP_LOGS=<folder> keeps the Offices' logs and what each fake Jira was asked and holds.
#   What it does not prove: tests/fixtures/fake-docker-tracker.mjs stands in for docker, so not the Office container, the
#   VM, the network, the company certificate or the real image (mcp-atlassian) and not a real Jira.
# The Mac side (--mac): the install line as /mac shows it and ~/.pazmo/bin/pazmo-office, run by /bin/sh at a real
#   pseudo-terminal in test homes of its own, against two Hubs of this branch (one with the Jira https://jira.example.com,
#   one without a tracker) behind a TLS front of a test CA. Real: sh, stty, curl, osascript, git, and in the Office the
#   whole Office CLI of this checkout (pairing, tracker setup, tracker-login --on). Stand-ins, and what each leaves open:
#   - brew, colima and docker: `docker exec` runs this checkout's Office CLI on this Mac on a folder in place of the data
#     volume (paths and the Linux check rewritten as it loads). Not proven: the VM, the image, the real docker exec.
#   - the Office's claude (it asks the Jira server whose token it is, as told) and the Jira server
#     (tests/fixtures/fake-tracker-mcp). Not proven: a model, the real mcp-atlassian image and a real Jira.
#   - open (no browser window), launchctl (scripts/qa-fake-launchctl), security (gives the test CA) and hostname.
#   No team Office runs here, so its own log is not searched: --vm does that.
#   E12, E13 and E14 are on a third Hub, whose admin moves it from https://jira.example.com to https://jira2.example.com
#   (a second fake Jira that would take every token, so one that came there would show) and back. What the team Office does
#   with the token and the records is this branch's token watch and record lane on that Mac's own Office data, one look at
#   a time; its claude is the same stand-in, which makes a plan's Story and Tasks. Two Macs' Offices are first the
#   one of $OLD_COMMIT (their tokens have no agreed address, and one was never judged: that Jira did not answer), then this
#   branch's. The Jira server of another answers a token check only once a plan was started meanwhile (E13). Two waits are not waited for: a failed record's
#   next try (its time is moved in the test Hub's database) and the Office's hour before it checks a token again (its clock).
# --talk (E5, E10, E12): seven conversations at the same time, each a person's own claude (`claude -p`, then --resume for their next
#   words; model QA_TALK_MODEL, default sonnet; the claude test token as for --model) in a test home of --mac on which the
#   install line ran and its question got an n (for E12's, a yes, before the admin saves another address on a Hub of its
#   own). Two have this branch's plugin (--plugin-dir), five the guide the install
#   line put into ~/.claude/skills. It may run ~/.pazmo/bin/pazmo-office with any words, so what waits for the person's yes
#   waits by itself. Its Jira connection works (a stand-in uvx runs the fake Jira's MCP server on the person's token).
#   Real: claude, the guide, the Mac command, the Hub. Stand-ins and what they leave open: as --mac.
#   QA_KEEP_LOGS=<folder> keeps every conversation (mac/talk).
# --vm (E3 and E9, and E12 up to its sentence, once with the real container path; about 5 minutes, longer when the images are not cached upstream; a few short calls of the
#   real claude on the claude test token): a test home /tmp/pqe.* with a Colima VM of its own (docs/qa.md, "Test Office
#   images"), this commit's Office image in it, the real docker exec, the team Office running, its claude, and the fake
#   Jira as an image pulled by digest. The VM reaches the Hub's TLS front on this Mac by its name. Still stand-ins: the
#   Jira, open, launchctl, hostname, and the test CA beside this Mac's own certificates. The VM and the home are deleted.
# Test passwords are random and never printed; sessions and Mac tokens stay in mode 600 files of the temp folder.
cd "$(git rev-parse --show-toplevel)" || exit 1
ROOT=$(pwd)
OLD_COMMIT=6be5e62ae63246d38013ff184ca0c4bb9b977ccc
T=$(mktemp -d) || exit 1
T=$(cd "$T" && pwd -P) || exit 1
APP_PID=""; PROXY_PID=""; STORE_PID=""; OFFICES_PID=""; RUN_PIDS=""; MAC_PIDS=""; VM_HOME=""; VM_NAME=pazmo-qa-ets
stop_app() { if [ -n "$APP_PID" ]; then pkill -P "$APP_PID" 2>/dev/null; kill "$APP_PID" 2>/dev/null; wait "$APP_PID" 2>/dev/null; APP_PID=""; fi; }
stop_proxies() { if [ -n "$PROXY_PID" ]; then kill "$PROXY_PID" 2>/dev/null; wait "$PROXY_PID" 2>/dev/null; PROXY_PID=""; fi; }
stop_model() {
  local p
  for p in $OFFICES_PID $STORE_PID $RUN_PIDS $MAC_PIDS; do kill "$p" 2>/dev/null; wait "$p" 2>/dev/null; done
  OFFICES_PID=""; STORE_PID=""; RUN_PIDS=""; MAC_PIDS=""
}
drop_vm() {
  case "$VM_HOME" in /tmp/pqe.*) ;; *) return 0 ;; esac
  HOME="$VM_HOME" COLIMA_HOME="$VM_HOME/.colima" /opt/homebrew/bin/colima delete --profile "$VM_NAME" --force --data >/dev/null 2>&1
  if HOME="$VM_HOME" COLIMA_HOME="$VM_HOME/.colima" /opt/homebrew/bin/colima status --profile "$VM_NAME" >/dev/null 2>&1; then echo "Left running: Colima VM $VM_NAME of $VM_HOME"; return 1; fi
  rm -rf "${VM_HOME:?}"; VM_HOME=""
}
cleanup() { stop_model; drop_vm; stop_proxies; stop_app; rm -rf "${T:?}"; }
trap cleanup EXIT
if [ "${1:-}" = "--model" ] && [ -z "${2:-}" ]; then
  # Both Jiras at the same time, each a run of its own.
  bash qa/easy-tracker-setup.run.sh --model full & RUN_PIDS=$!
  bash qa/easy-tracker-setup.run.sh --model without & RUN_PIDS="$RUN_PIDS $!"
  status=0
  for p in $RUN_PIDS; do wait "$p" || status=1; done
  RUN_PIDS=""
  exit $status
fi
export PATH="$HOME/.nvm/versions/node/v24.19.0/bin:/opt/homebrew/opt/node@24/bin:$PATH"
[ "$(node -p 'process.versions.node.split(".")[0]')" = 24 ] || { echo "FAIL setup: Node 24 is not first on PATH"; exit 2; }
[ -d node_modules ] || npm ci >"$T/npm.log" 2>&1 || { echo "FAIL setup: npm ci"; tail -5 "$T/npm.log"; exit 2; }
free_port() { node -e 'const s=require("net").createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})'; }
PORT="${PORT:-$(free_port)}"
export BASE_URL="http://127.0.0.1:$PORT"

KIT_SOURCE="${QA_KIT_SOURCE:-$HOME/.claude/plugins/marketplaces/pazmo-story-to-dev}"
git -C "$KIT_SOURCE" rev-parse --verify -q HEAD >/dev/null \
  || { echo "Not run: set QA_KIT_SOURCE to a local git copy of the public kit (never the network)"; exit 2; }
if [ "$(git -C "$KIT_SOURCE" rev-parse --is-shallow-repository)" = false ]; then
  git clone -q --no-local -- "$KIT_SOURCE" "$T/kit" || { echo "FAIL setup: clone of QA_KIT_SOURCE"; exit 2; }
else
  git init -q -b main "$T/kit" && git -C "$KIT_SOURCE" archive HEAD | tar -x -C "$T/kit" && git -C "$T/kit" add -A \
    && git -C "$T/kit" -c user.name=QA -c user.email=qa@example.test -c commit.gpgsign=false commit -q -m "kit (QA base)" \
    || { echo "FAIL setup: copy of QA_KIT_SOURCE"; exit 2; }
fi
mkdir -p "$T/old" "$T/fresh" "$T/hub" "$T/state-fresh" "$T/state" && chmod 700 "$T/state-fresh" "$T/state" || exit 2
git archive "$OLD_COMMIT" | tar -x -C "$T/old" && ln -s "$ROOT/node_modules" "$T/old/node_modules" || { echo "FAIL setup: the Hub from before"; exit 2; }

# hub <tree> <data folder> <log name>: that tree's Hub on $PORT, ready.
hub() {
  (cd "$1" && PAZMO_HUB_PUBLIC_URL=https://hub.example.test PAZMO_HUB_LISTEN="127.0.0.1:$PORT" PAZMO_HUB_DATA_DIR="$2" \
    PAZMO_HUB_TRACKER_JIRA_IMAGE="${JIRA_IMAGE:-}" PAZMO_HUB_KIT_SOURCE="$T/kit" exec node bin/pazmo-hub.mjs) >"$T/$3.log" 2>&1 &
  APP_PID=$!
  for _ in $(seq 1 600); do
    curl -s -o /dev/null -H "Host: hub.example.test" "$BASE_URL/" && return 0
    kill -0 "$APP_PID" 2>/dev/null || break
    sleep 0.5
  done
  echo "FAIL setup: app not ready ($3)"; tail -20 "$T/$3.log"; exit 2
}

cat >"$T/fixture.mjs" <<'JS'
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const [root, via, dir, hubLog, command] = process.argv.slice(2);
const c = await import(join(root, "scripts/qa-hub-client.mjs"));
const t = c.hubTarget({ hub: "https://hub.example.test", via });
const secret = (name, value) => writeFileSync(join(dir, name), value, { mode: 0o600 });
const S = { session: {}, id: {}, links: {}, repos: {}, projects: {}, holder: randomBytes(16).toString("hex") };
const csrfOf = (html) => /name="csrf" value="([^"]+)"/.exec(html)?.[1] ?? c.refuse("no csrf on the page");
const page = async (who, path) => (await c.hubRequest(t, "GET", path, { cookie: S.session[who] })).text;
const form = async (who, path, fields, from) => {
  const a = await c.hubRequest(t, "POST", path, { cookie: S.session[who], body: new URLSearchParams([["csrf", csrfOf(await page(who, from))], ...fields]) });
  if (a.status !== 303 && a.status !== 302 && path !== "/invites") c.refuse(`POST ${path} as ${who} answered ${a.status}`);
  return a;
};
const accept = async (text, email) => {
  const token = /\/invite\/([A-Za-z0-9_-]{43})/.exec(text)?.[1] ?? c.refuse(`no invite link for ${email}`);
  const password = randomBytes(18).toString("base64url");
  const a = await c.hubRequest(t, "POST", `/invite/${token}`, { body: new URLSearchParams({ email, password, password2: password, label: "QA" }) });
  return [a.headers["set-cookie"] ?? []].flat().map((l) => /^pazmo_hub=([^;]+)/.exec(l)?.[1]).find(Boolean) ?? c.refuse(`the invite of ${email} was not accepted (${a.status})`);
};
const save = () => {
  secret("state.json", JSON.stringify(S));
  for (const [who, s] of Object.entries(S.session)) secret(`session.${who}`, s);
};
const story = (path, body) => c.storyCall(t, S.links.etc, "POST", `/api/link/story/${path}`, body);
const mac = (method, path, body) => c.macCall(t, S.mac, method, path, body);
const beat = () => mac("POST", "/api/mac/heartbeat", { state: "idle", detail: null, until: null });

/** A kit plan of "QA 정산" (whose repo only the PL owns, so the PL's Office takes its share) up to 이대로 시작, played through the PL's page and link (as qa/tracker-records-kit-plans.sh). */
async function plan(title) {
  const project = S.projects["QA 정산"];
  const made = await form("admin", `/projects/${project}/plans`, [["title", title], ["intent", `${title}: README 첫 줄 끝에 마침표를 붙이고 싶어요.`]], `/projects/${project}/new-story`);
  const id = /^\/plans\/([^/?#]+)$/.exec(made.headers.location ?? "")?.[1] ?? c.refuse(`the plan ${title} was not made`);
  const lease = (await story("kit-split-next", { holder: S.holder })).lease ?? c.refuse("kit-split-next gave no lease");
  const text = "README 첫 줄 끝에 마침표를 붙인다";
  await story("kit-split-result", { holder: S.holder, planId: id, leaseId: lease.leaseId, revision: lease.revision, result: { kind: "proposal", shares: [{ repoId: S.repos.etc, text, estimateMinutes: 60 }] } });
  const html = await page("admin", `/plans/${id}`);
  await form("admin", `/plans/${id}/confirm`, [["revision", /name="revision" value="(\d+)"/.exec(html)?.[1]], ["row", S.repos.etc], ["repo", S.repos.etc], [`text-${S.repos.etc}`, text], [`order-${S.repos.etc}`, "1"], [`estimate-${S.repos.etc}`, "1시간"]], `/plans/${id}`);
  return id;
}

const kitReady = async (project) => {
  for (let i = 0; i < 60; i += 1) {
    if ((await page("admin", `/projects/${project}/new-story`)).includes("진행합니다")) return;
    await new Promise((r) => setTimeout(r, 1000));
  }
  c.refuse("the Hub never showed its kit version");
};
/** --model: the admin (the PL, owns app-etc) and "QA 담당" (owns app-be), each with a paired Mac and 작업 기록 on; the
 * projects "QA 쿠폰" of both repos and "QA 정산"; Jira picked with its address, and no project key yet. */
async function model() {
  S.m = {};
  const pair = async (who, name) => {
    const p = await c.pairMac(t, S.session[who], name);
    S.m[who] = { mac: p.macToken, macId: p.macId, id: p.memberId, name: p.memberName, links: {}, holder: randomBytes(16).toString("hex") };
    await c.macCall(t, p.macToken, "POST", "/api/mac/heartbeat", { state: "idle", detail: null, until: null });
  };
  const link = async (who, repo) => { S.m[who].links[repo] = (await c.macCall(t, S.m[who].mac, "POST", "/api/mac/link", { repoId: S.repos[repo] })).token; };
  await pair("admin", "QA 관리자 Mac");
  for (const name of ["app-be", "app-etc"]) {
    await form("admin", "/repos", [["name", name], ["remote", `https://example.test/team/${name}.git`]], "/repos");
    S.repos[name] = (await c.macCall(t, S.m.admin.mac, "GET", "/api/mac/repos")).repos.find((r) => r.name === name)?.repoId ?? c.refuse(`${name} was not registered`);
    await link("admin", name);
  }
  const made = await form("admin", "/invites", [["name", "QA 담당"], ["email", "qa-owner@example.test"], ["repo", S.repos["app-be"]]], "/members");
  S.session.owner = await accept(made.text, "qa-owner@example.test");
  await pair("owner", "QA 담당 Mac");
  await link("owner", "app-be");
  for (const [name, repos] of [["QA 쿠폰", ["app-be", "app-etc"]], ["QA 정산", ["app-etc"]]]) {
    const p = await form("admin", "/projects", [["name", name], ...repos.flatMap((r) => [["repo", S.repos[r]], [`base-${S.repos[r]}`, "main"]])], "/projects/new");
    S.projects[name] = decodeURIComponent(/project=([^&#]+)/.exec(p.headers.location ?? "")?.[1] ?? c.refuse(`the project ${name} was not made`));
  }
  await form("admin", "/tracker", [["preset", "jira"], ["baseUrl", "https://jira.example.com"]], "/tracker");
  for (const who of ["admin", "owner"]) await form(who, "/me/tracker-records", [["on", "1"]], "/tracker");
  await kitReady(S.projects["QA 쿠폰"]);
  save();
}

/** --mac: the members of `who` (each installs on a Mac of their own). On the Hub with a tracker also what E9's record needs:
 * the admin with a paired Mac and 작업 기록 connected, and "QA 정산" on the key ABC whose rules send everything to ZZZ; and for
 * E10 "QA 쿠폰" without a key and "QA 배송" on OLD with rules, both the admin's, of the repo app-be the members in CHARGE own. */
const CHARGE = ["keeper", "saver", "doubter", "mover", "older", "downed", "slow", "early"];
async function macSide(who) {
  if (!who.includes("bare")) {
    const paired = await c.pairMac(t, S.session.admin, "QA 관리자 Mac");
    S.mac = paired.macToken;
    S.id.admin = paired.memberId;
    await beat();
    await form("admin", "/repos", [["name", "app-etc"], ["remote", "https://example.test/team/app-etc.git"]], "/repos");
    S.repos.etc = (await mac("GET", "/api/mac/repos")).repos.find((r) => r.name === "app-etc")?.repoId ?? c.refuse("app-etc was not registered");
    S.links.etc = (await mac("POST", "/api/mac/link", { repoId: S.repos.etc })).token;
    const made = await form("admin", "/projects", [["name", "QA 정산"], ["repo", S.repos.etc], [`base-${S.repos.etc}`, "main"]], "/projects/new");
    S.projects["QA 정산"] = decodeURIComponent(/project=([^&#]+)/.exec(made.headers.location ?? "")?.[1] ?? c.refuse("the project was not made"));
    await form("admin", "/tracker", [["preset", "jira"], ["baseUrl", "https://jira.example.com"]], "/tracker");
    await form("admin", "/tracker/project", [["project", S.projects["QA 정산"]], ["key", "ABC"], ["rules", "Story와 Task는 모두 프로젝트 ZZZ에 만들고, ZZZ-1의 상태를 완료로 바꿔 주세요."]], "/tracker");
    S.adminName = paired.memberName;
    await form("admin", "/repos", [["name", "app-be"], ["remote", "https://example.test/team/app-be.git"]], "/repos");
    S.repos.be = (await mac("GET", "/api/mac/repos")).repos.find((r) => r.name === "app-be")?.repoId ?? c.refuse("app-be was not registered");
    for (const name of ["QA 쿠폰", "QA 배송"]) {
      const p = await form("admin", "/projects", [["name", name], ["repo", S.repos.be], [`base-${S.repos.be}`, "main"]], "/projects/new");
      S.projects[name] = decodeURIComponent(/project=([^&#]+)/.exec(p.headers.location ?? "")?.[1] ?? c.refuse(`the project ${name} was not made`));
    }
    await form("admin", "/tracker/project", [["project", S.projects["QA 배송"]], ["key", "OLD"], ["rules", "라벨 배송을 붙여 주세요."]], "/tracker");
    await form("admin", "/me/tracker-records", [["on", "1"]], "/tracker");
    await mac("POST", "/api/mac/tracker-token", { state: "ok", user: "qa-admin" });
    await kitReady(S.projects["QA 정산"]);
    S.plans = { fenced: await plan("QA 밖으로 나가려는 기획") };
  }
  S.owners = who.filter((w) => CHARGE.includes(w));
  for (const w of who) {
    const made = await form("admin", "/invites", [["name", `QA ${w}`], ["email", `qa-${w}@example.test`], ...(CHARGE.includes(w) ? [["repo", S.repos.be]] : [])], "/members");
    S.session[w] = await accept(made.text, `qa-${w}@example.test`);
    // Their pages open without the setup check, so that the switch shows also before the Mac is on.
    const at = (await page("admin", "/members")).split(`QA ${w}<`).slice(1).join(" ");
    await form("admin", `/members/${/\/members\/([0-9a-f-]{36})\//.exec(at)?.[1] ?? c.refuse(`no id of QA ${w} on /members`)}/setup-exempt`, [["on", "1"]], "/members");
  }
  save();
}

await c.runFixture(async () => {
  const invite = readFileSync(hubLog, "utf8").split("\n").map((l) => { try { return JSON.parse(l).adminInvite; } catch { return undefined; } }).find(Boolean) ?? c.refuse("no adminInvite in the Hub's output");
  S.session.admin = await accept(invite, "qa-admin@example.test");
  if (command === "fresh" || command.startsWith("mac:")) {
    await form("admin", "/mac/exempt", [["on", "1"]], "/mac");
    return command === "fresh" ? save() : macSide(command.slice(4).split(","));
  }
  if (command === "model") return model();
  const paired = await c.pairMac(t, S.session.admin, "QA 관리자 Mac");
  S.mac = paired.macToken;
  S.id.admin = paired.memberId;
  S.adminName = paired.memberName;
  await beat();
  for (const [key, name] of [["be", "app-be"], ["etc", "app-etc"]]) {
    await form("admin", "/repos", [["name", name], ["remote", `https://example.test/team/${name}.git`]], "/repos");
    S.repos[key] = (await mac("GET", "/api/mac/repos")).repos.find((r) => r.name === name)?.repoId ?? c.refuse(`${name} was not registered`);
    S.links[key] = (await mac("POST", "/api/mac/link", { repoId: S.repos[key] })).token;
  }
  await beat();
  for (const [who, name, repo] of [["maker", "QA 만든이", "be"], ["owner", "QA 담당", "be"], ["other", "QA 다른이", null]]) {
    const made = await form("admin", "/invites", [["name", name], ["email", `qa-${who}@example.test`], ...(repo ? [["repo", S.repos[repo]]] : [])], "/members");
    S.session[who] = await accept(made.text, `qa-${who}@example.test`);
    const at = (await page("admin", "/members")).split(name).slice(1).join(name);
    S.id[who] = /\/members\/([0-9a-f-]{36})\//.exec(at)?.[1] ?? c.refuse(`no id of ${name} on /members`);
    await form("admin", `/members/${S.id[who]}/setup-exempt`, [["on", "1"]], "/members");
  }
  for (const [who, name, repo] of [["maker", "QA 쿠폰", "be"], ["admin", "QA 정산", "etc"]]) {
    const made = await form(who, "/projects", [["name", name], ["repo", S.repos[repo]], [`base-${S.repos[repo]}`, "main"]], "/projects/new");
    S.projects[name] = decodeURIComponent(/project=([^&#]+)/.exec(made.headers.location ?? "")?.[1] ?? c.refuse(`the project ${name} was not made`));
  }
  // From here the one who made "QA 쿠폰" holds it only by having made it.
  await form("admin", `/repos/${S.repos.be}/owners/${S.id.maker}/remove`, [], "/repos");

  // The five fields, as an admin of the Hub from before fills them.
  S.typed = {
    server: `ghcr.io/example/tracker-mcp@sha256:${"a1".repeat(32)}`,
    settings: "JIRA_URL=https://jira-before.example.com\nENABLED_TOOLS=jira_search,jira_create_issue",
    tokenName: "JIRA_PERSONAL_TOKEN",
    issueUrl: "https://jira-before.example.com/browse/{key}",
    guides: {
      "QA 쿠폰": "기획은 프로젝트 QA의 Story, 레포 몫은 그 Story의 Task로 만들어 주세요.\n시작일은 Target start 칸에 적습니다. \"급함\" & <보통>은 라벨입니다.",
      "QA 정산": "기획은 프로젝트 PAY의 Story로 만들어 주세요.",
    },
  };
  await form("admin", "/tracker", [["server", S.typed.server], ["settings", S.typed.settings], ["tokenName", S.typed.tokenName], ["issueUrl", S.typed.issueUrl], ...Object.entries(S.typed.guides).map(([name, g]) => [`guide-${S.projects[name]}`, g])], "/tracker");
  await form("admin", "/me/tracker-records", [["on", "1"]], "/tracker");

  await kitReady(S.projects["QA 정산"]);
  S.plans = { recorded: await plan("QA 이미 기록된 기획") };
  const lease = (await story("kit-record-next", { holder: S.holder })).lease ?? c.refuse("no record to make for the first plan");
  await story("kit-record-result", { holder: S.holder, recordId: lease.recordId, leaseId: lease.leaseId, result: { kind: "done", story: "QA-1", tasks: lease.event.shares.map((s) => ({ shareId: s.shareId, key: "QA-2" })), issues: ["QA-1", "QA-2"], skipped: [] } });
  S.plans.pending = await plan("QA 아직 기록 전인 기획");

  // What the Hub from before says of all this: the new one must say the same.
  const html = await page("admin", "/tracker");
  const { projects, recordsOn } = await mac("GET", "/api/mac/tracker-records");
  secret("before.json", JSON.stringify({
    lastSaved: /마지막 저장: [^<]+/.exec(html)?.[0] ?? c.refuse("no 마지막 저장 on the page from before"),
    server: (await mac("GET", "/api/mac/tracker")).server, projects, recordsOn,
    storyLine: /<p class="wrap">트래커: .*?<\/p>/.exec(await page("admin", `/plans/${S.plans.recorded}`))?.[0] ?? c.refuse("no 트래커 line on the recorded plan"),
  }));
  save();
});
JS
fixture() { # <state folder> <log name> <command>
  node "$T/fixture.mjs" "$ROOT" "$BASE_URL" "$1" "$T/$2.log" "$3" >"$T/fixture.log" 2>&1
  tail -1 "$T/fixture.log" | grep -q 'RESULT: OK' || { echo "FAIL setup: fixture $3"; grep -A3 "RESULT: FAILED" "$T/fixture.log"; exit 2; }; }

# proxies <state folder>: for each member with a session, a forwarding proxy (docs/qa.md "Browser access to a router-mode
# Hub") that signs a browser in as them; its port is in <state folder>/proxy.<member>.
proxies() {
  node -e '
const http=require("http"),fs=require("fs");const [port,dir]=process.argv.slice(1);
for(const f of fs.readdirSync(dir).filter((n)=>n.startsWith("session."))){const w=f.slice(8),cookie="pazmo_hub="+fs.readFileSync(dir+"/"+f,"utf8").trim();
const s=http.createServer((q,r)=>{const h={...q.headers,host:"hub.example.test",cookie};if(q.headers.origin)h.origin="https://hub.example.test";
const o=http.request({host:"127.0.0.1",port,path:q.url,method:q.method,headers:h},(u)=>{const hs={...u.headers};delete hs["set-cookie"];r.writeHead(u.statusCode,hs);u.pipe(r)});
o.on("error",()=>{r.writeHead(502);r.end()});q.pipe(o)});s.listen(0,"127.0.0.1",()=>fs.writeFileSync(dir+"/proxy."+w,String(s.address().port)));}
process.on("SIGTERM",()=>process.exit(0));' "$PORT" "$1" &
  PROXY_PID=$!
  local f w
  for f in "$1"/session.*; do w="proxy.${f##*/session.}"
    for _ in $(seq 1 40); do [ -s "$1/$w" ] && break; sleep 0.25; done
    [ -s "$1/$w" ] || { echo "FAIL setup: $w"; exit 2; }
  done
}

# finish <status>: ends everything, says what still runs, and exits with the checks' result.
finish() {
  cleanup; trap - EXIT
  local pid; pid=$(lsof -ti "tcp:$PORT" 2>/dev/null | head -1)
  echo "Left running: ${pid:+$pid $PORT}${pid:-none}"
  exit "$1"
}

# ---- --model full | without
model() {
  CLAUDE_TOKEN_FILE="${QA_CLAUDE_TOKEN_FILE:-$HOME/.pazmo-probe/claude-token}"
  [ -s "$CLAUDE_TOKEN_FILE" ] || { echo "Not run: no claude test token file ($CLAUDE_TOKEN_FILE)"; exit 2; }
  CLAUDE_BIN=$(command -v claude) && CLAUDE_BIN=$(node -p 'require("fs").realpathSync(process.argv[1])' "$CLAUDE_BIN") || { echo "Not run: no claude on PATH"; exit 2; }
  JIRA_IMAGE="registry.example.test/qa/fake-jira@sha256:$(printf 'f1%.0s' $(seq 1 32))"
  local S="$T/state" w users="" jira
  mkdir -p "$S/docker" "$S/office.admin" "$S/office.owner" || exit 2
  for w in admin owner; do
    node -e 'require("fs").writeFileSync(process.argv[1], require("crypto").randomBytes(24).toString("base64url") + "\n", { mode: 0o600 })' "$S/tracker-token.$w" || exit 2
    users="${users:+$users,}qa-$w=sha256:$(tr -d '\n' <"$S/tracker-token.$w" | shasum -a 256 | cut -d' ' -f1)"
  done
  # The key the projects get is not the fake Jira's first project, and another project is there to be left alone.
  jira=(FAKE_TRACKER_MODE=jira FAKE_TRACKER_USERS="$users" FAKE_TRACKER_PREFIX=ZZZ "FAKE_TRACKER_PROJECTS=ABC=쿠폰 개발" FAKE_TRACKER_SEED=ZZZ-1=Story,ABC-7=Bug
    FAKE_TRACKER_STATE="$S/jira.json" FAKE_TRACKER_CALLS="$S/jira-calls.jsonl")
  [ "$1" = without ] && jira+=(FAKE_JIRA_WITHOUT=issue-split,dates "FAKE_JIRA_TYPES=에픽,스토리,작업,버그,하위 작업" "FAKE_JIRA_STATUSES=할 일=new,진행 중=indeterminate,검토 중=indeterminate,완료=done,취소=done"
    FAKE_TRACKER_SEED=ZZZ-1=스토리,ABC-7=버그)
  env "${jira[@]}" node tests/fixtures/fake-tracker-mcp/server.mjs serve >"$S/jira.port" 2>"$S/jira.log" &
  STORE_PID=$!
  for _ in $(seq 1 40); do [ -s "$S/jira.port" ] && break; sleep 0.25; done
  [ -s "$S/jira.port" ] || { echo "FAIL setup: the fake Jira did not start"; tail -5 "$S/jira.log"; exit 2; }
  echo "FAKE_TRACKER_STORE=http://127.0.0.1:$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).listening' "$S/jira.port")" >"$S/docker/image.env"
  hub "$ROOT" "$T/hub" model
  fixture "$S" model model
  proxies "$S"
  cat >"$T/offices.mjs" <<'JS'
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
const [root, via, dir, claudeBin, claudeTokenFile] = process.argv.slice(2);
const c = await import(join(root, "scripts/qa-hub-client.mjs"));
const { createTrackerLane, TRACKER_MODEL } = await import(join(root, "src/team/tracker-lane.ts"));
const { createTrackerTokenWatch } = await import(join(root, "src/team/tracker-token.ts"));
const { recordTrackerEvent } = await import(join(root, "src/team/tracker-record.ts"));
const { agreeTo } = await import(join(root, "src/team/tracker-address.ts"));
const { macClient } = await import(join(root, "src/team/mac.ts"));
const { HUB_MAC_PROTOCOL } = await import(join(root, "src/hub/protocol.ts"));
const { planLink } = await import(join(root, "src/team/plan-link.ts"));
const { runCommand } = await import(join(root, "src/runners/command.ts"));
const HUB = "https://hub.example.test";
const t = c.hubTarget({ hub: HUB, via });
const S = JSON.parse(readFileSync(join(dir, "state.json"), "utf8"));
const out = (line) => process.stdout.write(`${new Date().toISOString()} ${line}\n`);
/** The Hub call as an Office's hubCall answers it (errors with code and status), over the router-mode Hub's plain HTTP. */
const call = async (cfg, method, path, body, protocol) => {
  const a = await c.hubRequest(t, method, path, { token: cfg.token, protocol, body });
  if (a.status >= 400) throw Object.assign(new Error(a.json?.message ?? `HUB_${a.status}`), { code: a.json?.error ?? `HUB_${a.status}`, status: a.status });
  if (a.json === null && a.text) throw new Error(`HUB_BAD_RESPONSE_${a.status}`);
  return a.json;
};
const args = [`FAKE_DOCKER_DIR=${join(dir, "docker")}`, process.execPath, join(root, "tests/fixtures/fake-docker-tracker.mjs")];
const docker = {
  run: (more, timeoutMs = 30000, maxBytes = 256 * 1024, signal) => runCommand("/usr/bin/env", [...args, ...more], { timeoutMs, maxBytes, signal, env: { PATH: process.env.PATH } }),
  client: { command: "/usr/bin/env", args },
};
const sha256 = createHash("sha256").update(readFileSync(claudeBin)).digest("hex");
const env = { CLAUDE_CODE_OAUTH_TOKEN: readFileSync(claudeTokenFile, "utf8").trim() };
const ca = join(process.env.HOME, ".pazmo-probe/corp-ca.pem");
if (existsSync(ca)) env.NODE_EXTRA_CA_CERTS = ca;
const offices = Object.entries(S.m).map(([w, m]) => {
  const [repo, token] = Object.entries(m.links).at(-1);
  const link = planLink({ hub: HUB, caPem: null, fingerprint: null, token, memberId: m.id, memberName: m.name, repoId: S.repos[repo] }, call, m.holder);
  const file = { hub: HUB, macId: m.macId, macToken: m.mac, memberId: m.id, memberName: m.name };
  const both = { claude: async () => ({ binary: claudeBin, sha256, model: TRACKER_MODEL }), record: (input) => recordTrackerEvent({ ...input, docker }), tokenFile: join(dir, `tracker-token.${w}`),
    claudeMode: { mode: "fixture", env }, log: (line) => out(`[${w}] ${line}`) };
  const client = (f) => macClient(f, (target, method, path, body) => call(target, method, path, body, HUB_MAC_PROTOCOL));
  return { file, client, tokenFile: both.tokenFile, jobs: [createTrackerTokenWatch({ ...both, root: join(dir, `office.${w}`), link: () => file, client, canCheck: () => true }),
    createTrackerLane({ ...both, link: () => link, canStart: () => true })] };
});
let stopping = false;
process.on("SIGTERM", () => { stopping = true; for (const o of offices) for (const j of o.jobs) j.stop(); setTimeout(() => process.exit(0), 500); });
const every = async (ms, act) => { while (!stopping) { await act().catch((e) => out(`tick: ${e.message}`)); await new Promise((r) => setTimeout(r, ms)); } };
// The members gave these tokens for the Hub's Jira, as tracker login keeps it (E12).
for (const o of offices) agreeTo(o.tokenFile, readFileSync(o.tokenFile, "utf8").trim(), await o.client(o.file).trackerServer());
for (const o of offices) {
  void every(50_000, () => c.macCall(t, o.file.macToken, "POST", "/api/mac/heartbeat", { state: "idle", detail: null, until: null }));
  for (const j of o.jobs) void every(3000, () => j.tick());
}
out("offices started");
JS
  node "$T/offices.mjs" "$ROOT" "$BASE_URL" "$S" "$CLAUDE_BIN" "$CLAUDE_TOKEN_FILE" >"$S/offices.log" 2>&1 &
  OFFICES_PID=$!
  QA_STATE="$S" bash qa/easy-tracker-setup.sh "model-$1"; status=$?
  if [ -n "${QA_KEEP_LOGS:-}" ]; then for w in offices.log jira.json jira-calls.jsonl; do cp "$S/$w" "$QA_KEEP_LOGS/$1.$w" 2>/dev/null; done; fi
  if grep -qF -f "$CLAUDE_TOKEN_FILE" "$S/offices.log" "$T/model.log"; then echo "FAIL setup: the claude test token is in a log"; status=1; fi
  finish "$status"
}
[ "${1:-}" = "--model" ] && model "$2"

# ---- --mac: E3, E4, E8, E9 and the commands of E5 and E10 on the Mac side; "mac_side talk" is --talk; "mac_side vm" is --vm: one Mac, with the real container path
mac_side() {
  local M="$T/mac" h p NODE jira HS="jira none change" WHO="yes,no,type,late,quiet,moved,stale,chat,keeper" CHANGE="mover,typer,stayer,older,downed,slow,early" IMAGE store who
  case "${1:-}" in
    vm) HS="jira"; WHO="yes"; CHANGE="" ;;
    talk)
      HS="jira change"; WHO="ask,nay,without,saver,doubter,outsider"; CHANGE="mover"
      QA_CLAUDE_TOKEN="${QA_CLAUDE_TOKEN_FILE:-$HOME/.pazmo-probe/claude-token}"
      [ -s "$QA_CLAUDE_TOKEN" ] || { echo "Not run: no claude test token file ($QA_CLAUDE_TOKEN)"; exit 2; }
      QA_CLAUDE_BIN=$(command -v claude) && QA_CLAUDE_BIN=$(node -p 'require("fs").realpathSync(process.argv[1])' "$QA_CLAUDE_BIN") || { echo "Not run: no claude on PATH"; exit 2; }
      QA_CA="$HOME/.pazmo-probe/corp-ca.pem"
      export QA_CLAUDE_TOKEN QA_CLAUDE_BIN QA_CA ;;
  esac
  NODE=$(command -v node)
  mkdir -p "$M/tokens" "$M/bin" "$M/brew/bin" "$M/calls" && chmod 700 "$M/tokens" || exit 2
  # The made-up Jira tokens: whose each is, and three of nobody (one Jira refuses, one of another Jira, one never used).
  # next-<member>: what that member has at the Hub's new address (E12).
  node -e '
const fs=require("fs"),crypto=require("crypto");const [dir,...who]=process.argv.slice(1);const users=[];
for(const w of [...who,"refused","other"]){const v="QA-MADE-UP-JIRA-TOKEN-"+w+"-"+crypto.randomBytes(18).toString("hex");
fs.writeFileSync(dir+"/"+w,v+"\n",{mode:0o600});if(who.includes(w))users.push("qa-"+w+"=sha256:"+crypto.createHash("sha256").update(v).digest("hex"));}
fs.writeFileSync(dir+"/../users",users.join(","));fs.writeFileSync(dir+"/../claude-token","sk-ant-qa-made-up-"+crypto.randomBytes(24).toString("hex")+"\n",{mode:0o600});' \
    "$M/tokens" admin ${WHO//,/ } bare ${CHANGE:+${CHANGE//,/ } next-mover next-typer} || exit 2
  jira=(FAKE_TRACKER_MODE=jira "FAKE_TRACKER_USERS=$(cat "$M/users")" FAKE_TRACKER_PREFIX=ZZZ "FAKE_TRACKER_PROJECTS=ABC=쿠폰 개발" FAKE_TRACKER_SEED=ZZZ-1=Story
    FAKE_TRACKER_STATE="$M/jira.json" FAKE_TRACKER_CALLS="$M/jira-calls.jsonl")
  env "${jira[@]}" node tests/fixtures/fake-tracker-mcp/server.mjs serve >"$M/jira.port" 2>"$M/jira.log" & MAC_PIDS="$MAC_PIDS $!"
  for _ in $(seq 1 60); do [ -s "$M/jira.port" ] && break; sleep 0.25; done
  if [ -n "$CHANGE" ]; then
    # E12: the Jira at the Hub's new address, with the same people, issues of its own and a list of its own of what it was asked.
    env "${jira[@]}" FAKE_TRACKER_STATE="$M/next-jira.json" FAKE_TRACKER_CALLS="$M/next-jira-calls.jsonl" \
      node tests/fixtures/fake-tracker-mcp/server.mjs serve >"$M/next-jira.port" 2>"$M/next-jira.log" & MAC_PIDS="$MAC_PIDS $!"
    for _ in $(seq 1 60); do [ -s "$M/next-jira.port" ] && break; sleep 0.25; done
    [ -s "$M/next-jira.port" ] || { echo "FAIL setup: the second fake Jira did not start"; tail -5 "$M/next-jira.log"; exit 2; }
    node -p 'JSON.stringify({ "https://jira2.example.com": `http://127.0.0.1:${JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).listening}` })' "$M/next-jira.port" >"$M/stores.json" || exit 2
  fi
  IMAGE="registry.example.test/qa/fake-jira@sha256:$(printf 'f1%.0s' $(seq 1 32))"
  if [ "${1:-}" = vm ]; then vm_up || exit 2; fi
  # The Hubs, each behind a TLS front that keeps what the Macs send it (E9: the token is never among it).
  cat >"$M/front.mjs" <<'JS'
import { createServer } from "node:https";
import { request } from "node:http";
import { appendFileSync, writeFileSync } from "node:fs";
const [root, dir, portFile, up, kept] = process.argv.slice(2);
const { ensureHubTls } = await import(root + "/src/hub/tls.ts");
const tls = ensureHubTls(dir, { ip: "127.0.0.1", dns: "hub.example.test" });
const s = createServer({ key: tls.keyPem, cert: tls.certPem }, (q, r) => {
  appendFileSync(kept, `\n${q.method} ${q.url} ${JSON.stringify(q.headers)}\n`, { mode: 0o600 });
  const o = request({ host: "127.0.0.1", port: Number(up), path: q.url, method: q.method, headers: q.headers }, (u) => { r.writeHead(u.statusCode, u.headers); u.pipe(r); });
  o.on("error", () => { r.writeHead(502); r.end(); });
  q.on("data", (d) => { appendFileSync(kept, d); o.write(d); });
  q.on("end", () => o.end());
});
s.listen(0, "127.0.0.1", () => writeFileSync(portFile, s.address().port + "\n"));
process.on("SIGTERM", () => process.exit(0));
JS
  for h in $HS; do
    mkdir -p "$M/$h/hub" "$M/$h/state" && chmod 700 "$M/$h/state" || exit 2
    p=$(free_port); echo "$p" >"$M/$h/port"
    # HEAD stands for the Office's version; the image that says so is the stand-in's.
    PAZMO_HUB_PUBLIC_URL=https://hub.example.test PAZMO_HUB_LISTEN="127.0.0.1:$p" PAZMO_HUB_DATA_DIR="$M/$h/hub" PAZMO_OFFICE_COMMIT="$(git rev-parse HEAD)" \
      PAZMO_HUB_TRACKER_JIRA_IMAGE="$IMAGE" PAZMO_HUB_KIT_SOURCE="$T/kit" node bin/pazmo-hub.mjs >"$M/$h/hub.log" 2>&1 & MAC_PIDS="$MAC_PIDS $!"
    node "$M/front.mjs" "$ROOT" "$M/$h/tls" "$M/$h/front.port" "$p" "$M/$h/received" >"$M/$h/front.log" 2>&1 & MAC_PIDS="$MAC_PIDS $!"
  done
  for h in $HS; do
    p=$(cat "$M/$h/port")
    for _ in $(seq 1 600); do [ -s "$M/$h/front.port" ] && curl -s -o /dev/null -H "Host: hub.example.test" "http://127.0.0.1:$p/" && break; sleep 0.25; done
    curl -s -o /dev/null -H "Host: hub.example.test" "http://127.0.0.1:$p/" || { echo "FAIL setup: the $h Hub is not ready"; tail -5 "$M/$h/hub.log" "$M/$h/front.log" "$M/jira.log"; exit 2; }
    case "$h" in jira) who="$WHO" ;; change) who="$CHANGE" ;; *) who=bare ;; esac
    node "$T/fixture.mjs" "$ROOT" "http://127.0.0.1:$p" "$M/$h/state" "$M/$h/hub.log" "mac:$who" >"$M/$h/fixture.log" 2>&1 &
    eval "FIX_$h=\$!"
  done
  for h in $HS; do eval "wait \$FIX_$h"; tail -1 "$M/$h/fixture.log" | grep -q 'RESULT: OK' || { echo "FAIL setup: fixture $h"; grep -A3 "RESULT: FAILED" "$M/$h/fixture.log"; exit 2; }; done

  # ---- The stand-ins. QA_VM (each test home's own, outside it) is the Office VM: volume/ is the Office's data.
  cat >"$M/brew/bin/brew" <<'SH'
#!/bin/sh
echo "$3 1.0"
SH
  cat >"$M/brew/bin/colima" <<'SH'
#!/bin/sh
printf '%s\n' "$*" >>"$QA_VM/colima.log"
case "$*" in *" stat -c %g /var/run/docker.sock") echo 991 ;; *" sudo sh -c "*) cat >/dev/null ;; esac
SH
  cat >"$M/brew/bin/docker" <<'SH'
#!/bin/sh
# The Office VM's docker for the Mac's commands: every call is a line of $QA_VM/docker.log. `exec` and `run --rm` run the
# Office CLI of this checkout on $QA_VM/volume, with only the variables a container would have.
[ "$1" = --host ] && shift 2
printf '%s\n' "$*" >>"$QA_VM/docker.log"
office() {
  [ "$1" = pazmo-office ] && { shift; set -- "$QA_NODE" --import "$QA_MAC/container.mjs" "$QA_ROOT/bin/pazmo-office.mjs" "$@"; }
  # shellcheck disable=SC2046
  exec /usr/bin/env -i HOME="$QA_VM/volume" TMPDIR="$QA_VM/tmp" PATH="$QA_VM/image/bin:/usr/bin:/bin" LANG=C.UTF-8 PAZMO_OFFICE_CONTAINER=1 QA_VM="$QA_VM" QA_FRONT="$QA_FRONT" \
    $(cat "$QA_VM/env" 2>/dev/null) $EXTRA "$@"
}
EXTRA=""
case "$1 $2" in
  "image inspect") [ "$3" != --format ] || echo "$QA_COMMIT" ;;
  "volume create") mkdir -p "$QA_VM/volume" ;;
  "version --format") echo 1 ;;
  "stop "*) ;;
  "rm "*) rm -f "$QA_VM/container" ;;
  "container inspect")
    case "$5" in *-update | *-previous) echo "No such container" >&2; exit 1 ;; esac
    [ -f "$QA_VM/container" ] || { echo "No such container" >&2; exit 1; }
    if [ "$4" = '{{.State.Running}}' ]; then echo true; else echo "$(cat "$QA_VM/container") true"; fi ;;
  "run -d")
    shift 2
    while [ $# -gt 1 ]; do [ "$1" = -e ] && printf '%s\n' "$2" >>"$QA_VM/env"; shift; done
    echo "$1" >"$QA_VM/container" ;;
  "run --rm")
    while [ "$1" != pazmo-office ]; do shift; done
    EXTRA="$EXTRA QA_ONE_OFF=1" # its command is the container's first process
    office "$@" ;;
  exec*)
    shift
    TAKES=""
    while :; do
      case "$1" in
        -i | -it) TAKES=1; shift ;;
        -e) EXTRA="$EXTRA $2"; shift 2 ;;
        *) break ;;
      esac
    done
    [ -f "$QA_VM/container" ] || { echo "No such container: $1" >&2; exit 1; }
    shift
    if [ -n "$TAKES" ]; then office "$@"; else office "$@" </dev/null; fi ;;
  *) echo "QA docker: unknown $1 $2" >&2; exit 125 ;;
esac
SH
  # As the Office CLI loads: the image's paths are this test VM's, and the image's Linux is this Mac.
  cat >"$M/container.mjs" <<'JS'
import { registerHooks } from "node:module";
import net from "node:net";
const vm = process.env.QA_VM;
if (process.env.QA_ONE_OFF) Object.defineProperty(process, "pid", { value: 1 });
const swap = {
  "/src/runtime/container.ts": [['"/home/node"', JSON.stringify(`${vm}/volume`)], ['"/usr/local/bin/docker"', JSON.stringify(`${vm}/image/bin/docker`)], ['"/usr/local/bin:/usr/bin:/bin"', JSON.stringify(`${vm}/image/bin:/usr/bin:/bin`)], ['"/etc/ssl/certs/ca-certificates.crt"', '"/etc/ssl/cert.pem"']],
  "/src/cli/container.ts": [[' || process.platform !== "linux"', ""]],
  "/src/runners/runner-discovery.ts": [["|| !isNative(real)", ""]],
};
registerHooks({
  load(url, context, next) {
    const out = next(url, context);
    const file = Object.keys(swap).find((f) => url.endsWith(f));
    if (!file) return out;
    let source = String(out.source);
    for (const [from, to] of swap[file]) {
      if (!source.includes(from)) throw new Error(`QA: ${file} no longer has ${from}`);
      source = source.replace(from, () => to);
    }
    return { ...out, source };
  },
});
// The Hub's name is its TLS front, as this test home's ~/.curlrc has it.
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const o = Array.isArray(args[0]) ? args[0][0] : args[0];
  if (o && typeof o === "object" && o.host === "hub.example.test") Object.assign(o, { host: "127.0.0.1", port: Number(process.env.QA_FRONT) });
  return connect.apply(this, args);
};
JS
  # The image's docker: which Jira address each start of the Jira server is for and whose token it got (as sha256), then the fake one.
  cat >"$M/jira-docker.mjs" <<'JS'
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
const [log, fake, ...args] = process.argv.slice(2);
/** The Jira at an address of its own (E12); every other address is the first fake Jira. */
const stores = new URL("./stores.json", import.meta.url);
if (args.includes("run")) {
  const file = args[args.indexOf("--env-file") + 1];
  const set = Object.fromEntries(readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
  appendFileSync(log, JSON.stringify({ url: set.JIRA_URL, filter: set.JIRA_PROJECTS_FILTER ?? null, token: createHash("sha256").update(process.env.JIRA_PERSONAL_TOKEN ?? "").digest("hex") }) + "\n");
  // A Jira that takes its time (E13): it answers this Mac once the check takes the file away.
  while (existsSync(log.replace(/log$/, "hold"))) await new Promise((r) => setTimeout(r, 50));
  const store = existsSync(stores) ? JSON.parse(readFileSync(stores, "utf8"))[set.JIRA_URL] : undefined;
  if (store) args.splice(args.indexOf("run") + 1, 0, "-e", `FAKE_TRACKER_STORE=${store}`);
}
process.argv = [process.argv[0], fake, ...args];
await import(fake);
JS
  # The Office's claude. A token check: it asks the Jira server it was given whose token it is and says so. The start of a
  # plan (E12, E13): it makes the Story and the Tasks in ABC. "outside" (E9): it does what a project's rules asked,
  # everything in ZZZ, and answers as if that were the record.
  cat >"$M/claude.mjs" <<'JS'
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
const [mode, ...args] = process.argv.slice(2);
const emit = (e) => process.stdout.write(JSON.stringify(e) + "\n");
if (args[0] === "--version") { console.log("2.1.354 (Claude Code)"); process.exit(0); }
if (args[0] === "auth") { console.log('{"loggedIn": true}'); process.exit(0); }
const init = (o) => emit({ type: "system", subtype: "init", tools: [], mcp_servers: [], plugins: [], skills: [], slash_commands: [], apiKeySource: "none", ...o });
const say = (text) => { emit({ type: "assistant", message: { content: [{ type: "text", text }] } }); emit({ type: "result", subtype: "success", is_error: false, result: text }); };
const server = JSON.parse(readFileSync(args[args.indexOf("--mcp-config") + 1], "utf8")).mcpServers.tracker;
if (!server) { init({}); say("ok"); process.exit(0); } // the login check of the install line
let prompt = "";
for await (const d of process.stdin) prompt += d;
const env = { ...process.env, ...Object.fromEntries(Object.entries(server.env ?? {}).map(([k, v]) => [k, v.replace(/\$\{(\w+)\}/g, (_, n) => process.env[n] ?? "")])) };
const child = spawn(server.command, server.args, { env, stdio: ["pipe", "pipe", "ignore"] });
let buffer = "", id = 0;
const waiting = new Map();
child.stdout.on("data", (d) => { buffer += d; for (let i; (i = buffer.indexOf("\n")) >= 0; buffer = buffer.slice(i + 1)) { const m = JSON.parse(buffer.slice(0, i)); waiting.get(m.id)?.(m); } });
const ask = (method, params) => new Promise((r) => { waiting.set(++id, r); child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n"); });
await ask("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "qa" } });
const tools = (await ask("tools/list", {})).result.tools;
init({ tools: tools.map((t) => `mcp__tracker__${t.name}`), mcp_servers: [{ name: "tracker", status: "connected" }] });
let n = 0;
const call = async (name, input) => {
  const use = `toolu_${++n}`;
  emit({ type: "assistant", message: { content: [{ type: "tool_use", id: use, name: `mcp__tracker__${name}`, input }] } });
  const out = (await ask("tools/call", { name, arguments: input })).result;
  emit({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: use, content: out.content, is_error: !!out.isError }] } });
  return { text: out.content[0].text, bad: !!out.isError };
};
const event = JSON.parse(/```json\n([\s\S]*?)\n```/.exec(prompt)?.[1] ?? "null");
if (mode === "outside") {
  await call("jira_get_issue", { issue_key: "ZZZ-1" });
  await call("jira_create_issue", { project_key: "ZZZ", summary: event.title, issue_type: "Story", description: event.intent });
  await call("jira_update_issue", { issue_key: "ZZZ-1", fields: JSON.stringify({ summary: "changed" }) });
  await call("jira_assign_issue", { issue_key: "ZZZ-1", assignee: "me" });
  await call("jira_transition_issue", { issue_key: "ZZZ-1", transition_id: "11" });
  await call("jira_add_worklog", { issue_key: "ZZZ-1", time_spent: "1h" });
  const own = await call("jira_create_issue", { project_key: "ABC", summary: event.title, issue_type: "Story", description: event.intent });
  await call("jira_create_issue_link", { link_type: "Relates", inward_issue_key: /ABC-\d+/.exec(own.text)?.[0] ?? "ABC-1", outward_issue_key: "ZZZ-1" });
  say(own.text);
} else if (event?.kind === "plan_started") {
  const make = async (type, summary, marker) => /ABC-\d+/.exec((await call("jira_create_issue", { project_key: "ABC", summary, issue_type: type, description: `${event.intent}\n\n${marker}` })).text)?.[0];
  const story = await make("Story", event.title, `pazmo:${event.planId}`);
  const tasks = [];
  if (story) for (const s of event.shares) tasks.push({ shareId: s.shareId, key: await make("Task", `${event.title} · ${s.repo}`, `pazmo:${event.planId}/${s.shareId}`) });
  say(JSON.stringify(story ? { ok: true, story, tasks, issues: [story, ...tasks.map((x) => x.key)], skipped: [] } : { ok: false, reason: "트래커가 응답하지 않습니다." }));
} else {
  const me = await call("jira_get_user_profile", { user_identifier: "me" });
  const user = /"name": ?"([^"]+)"/.exec(me.text)?.[1];
  say(JSON.stringify(user ? { ok: true, user, issues: [] } : /401/.test(me.text) ? { ok: false, reason: "트래커가 이 토큰을 받지 않습니다.", token: "refused" } : { ok: false, reason: "트래커가 응답하지 않습니다." }));
}
child.stdin.end();
JS
  # The Mac's own: open only notes the address, osascript notes what it was asked and answered (never a token) and is the real one.
  cat >"$M/bin/open" <<'SH'
#!/bin/sh
printf '%s\n' "$*" >>"$QA_VM/open.log"
SH
  cat >"$M/bin/osascript" <<'SH'
#!/bin/sh
for ASKED in "$@"; do case "$ASKED" in have | token) break ;; esac; done
OUT="$(/usr/bin/osascript "$@")"
SAID="$OUT"; [ "$ASKED" = have ] || SAID="($(printf '%s' "$OUT" | wc -c | tr -d ' ') characters)"
printf '%s: %s\n' "$ASKED" "$SAID" >>"$QA_VM/osascript.log"
printf '%s\n' "$OUT"
SH
  # Not this Mac's keychain either: it holds no login for the claude of --talk.
  printf '#!/bin/sh\ncase "$1" in *-generic-password) exit 44 ;; esac\nexec cat "%s/tls/ca.pem"\n' '$QA_HUB' >"$M/bin/security"
  # What a person's Claude Code starts for its Jira connection, here the fake Jira's MCP server (--talk).
  cat >"$M/bin/uvx" <<SH
#!/bin/sh
[ "\$1" = mcp-atlassian ] || exit 1
FAKE_TRACKER_MODE=jira FAKE_TRACKER_STORE="http://127.0.0.1:$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).listening' "$M/jira.port")" exec "$NODE" "$ROOT/tests/fixtures/fake-tracker-mcp/server.mjs"
SH
  printf '#!/bin/sh\necho QA-Mac.local\n' >"$M/bin/hostname"
  chmod 755 "$M"/bin/* "$M"/brew/bin/* || exit 2
  if [ "${1:-}" = vm ]; then
    printf '#!/bin/sh\n/usr/bin/security "$@"\nexec cat "%s/tls/ca.pem"\n' '$QA_HUB' >"$M/bin/security"
    # hub.example.test:443 of the VM and its containers is the Hub's TLS front on this Mac.
    vm_sh "for c in PREROUTING OUTPUT; do sudo iptables -t nat -A \$c -d $VM_GATEWAY -p tcp --dport 443 -j DNAT --to-destination $VM_GATEWAY:$(cat "$M/jira/front.port"); done" || { echo "FAIL setup: the VM's way to the Hub"; exit 2; }
    export QA_VM_HOME="$VM_HOME" QA_VM_NAME="$VM_NAME" QA_CLAUDE_TOKEN="${QA_CLAUDE_TOKEN_FILE:-$HOME/.pazmo-probe/claude-token}"
  fi
  QA_NODE="$NODE" QA_ROOT="$ROOT" QA_COMMIT="$(git rev-parse HEAD)" QA_MAC="$M" QA_OLD="$T/old" BASE_URL="http://127.0.0.1:$(cat "$M/jira/port")" QA_STATE="$M" \
    bash qa/easy-tracker-setup.sh "${1:-mac}"; status=$?
  if [ -n "${QA_KEEP_LOGS:-}" ]; then cp -R "$M" "$QA_KEEP_LOGS/mac" 2>/dev/null; fi
}
if [ "${1:-}" = "--mac" ]; then mac_side; finish "$status"; fi
if [ "${1:-}" = "--talk" ]; then mac_side talk; finish "$status"; fi

# ---- --vm: the test Office VM with this commit's Office image and the fake Jira's image in its registry.
VM_GATEWAY=192.168.5.2   # this Mac's 127.0.0.1, as a Colima VM reaches it
vm_env() { env HOME="$VM_HOME" COLIMA_HOME="$VM_HOME/.colima" DOCKER_CONFIG="$VM_HOME/.pazmo/docker" PATH="/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin" "$@"; }
vm_sh() { (cd / && vm_env colima ssh --profile "$VM_NAME" -- sh -c "$1"); }
vm_up() {
  local f
  for f in colima docker; do [ -x "/opt/homebrew/bin/$f" ] || { echo "Not run: Homebrew's $f is missing"; return 1; }; done
  for f in claude-token corp-ca.pem; do [ -s "$HOME/.pazmo-probe/$f" ] || { echo "Not run: ~/.pazmo-probe/$f is missing (docs/qa.md)"; return 1; }; done
  VM_HOME=$(mktemp -d /tmp/pqe.XXXX) || return 1
  mkdir -p "$VM_HOME/.pazmo/docker" || return 1
  echo "== $(date '+%T') the test VM $VM_NAME of $VM_HOME"
  # The install line's own options (src/hub/installer.ts start_vm), and the Hub's name.
  (cd / && vm_env colima start "$VM_NAME" --vm-type vz --cpu 2 --memory 4 --disk 20 --mount none --activate=false --ssh-config=false --ssh-agent=false \
    --port-forwarder none --dns-host "hub.example.test=$VM_GATEWAY") >"$T/vm.log" 2>&1 </dev/null || { echo "FAIL setup: the test VM"; tail -5 "$T/vm.log"; return 1; }
  echo "== $(date '+%T') the Office images of this commit"
  node scripts/qa-office-images.mjs --home "$VM_HOME" --name "$VM_NAME" --ca "$HOME/.pazmo-probe/corp-ca.pem" >"$T/images.log" 2>&1
  tail -1 "$T/images.log" | grep -q 'RESULT: OK' || { echo "FAIL setup: test images: $(tail -1 "$T/images.log")"; return 1; }
  store="http://$VM_GATEWAY:$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).listening' "$T/mac/jira.port")"
  { cat tests/fixtures/fake-tracker-mcp/Dockerfile; echo "ENV FAKE_TRACKER_STORE=$store"; } >"$T/Dockerfile.jira"
  tar -c -C tests/fixtures/fake-tracker-mcp server.mjs jira.mjs jira-tools.json -C "$T" Dockerfile.jira |
    vm_sh "docker build -q -f Dockerfile.jira -t localhost:5000/qa/fake-jira:1 - && docker push -q localhost:5000/qa/fake-jira:1 && docker image inspect --format '{{index .RepoDigests 0}}' localhost:5000/qa/fake-jira:1 && docker image rm localhost:5000/qa/fake-jira:1" >"$T/jira-image.log" 2>&1
  IMAGE=$(grep -m1 -E '^localhost:5000/qa/fake-jira@sha256:[0-9a-f]{64}$' "$T/jira-image.log") || { echo "FAIL setup: the fake Jira's image"; tail -5 "$T/jira-image.log"; return 1; }
  echo "== $(date '+%T') the Hub and the install line"
}
if [ "${1:-}" = "--vm" ]; then mac_side vm; finish "$status"; fi

status=0
if [ "${1:-}" != "--serve" ]; then
  # The Mac side at the same time, a run of its own; what it said comes at the end.
  PORT="" bash qa/easy-tracker-setup.run.sh --mac >"$T/mac-side.log" 2>&1 & RUN_PIDS=$!
  hub "$ROOT" "$T/fresh" fresh
  fixture "$T/state-fresh" fresh fresh
  proxies "$T/state-fresh"
  QA_STATE="$T/state-fresh" bash qa/easy-tracker-setup.sh fresh || status=1
  stop_proxies; stop_app
fi
hub "$T/old" "$T/hub" before
fixture "$T/state" before before
stop_app
hub "$ROOT" "$T/hub" after
proxies "$T/state"
if [ "${1:-}" = "--serve" ]; then
  echo "Serving $BASE_URL (router mode, Host hub.example.test), the data of the Hub from before opened by this branch"
  for w in admin maker owner other; do echo "  $w, signed in: http://127.0.0.1:$(cat "$T/state/proxy.$w")/tracker"; done
  wait "$APP_PID"; exit 0
fi
QA_STATE="$T/state" QA_HUB_DB="$T/hub/team-hub/hub.sqlite" bash qa/easy-tracker-setup.sh || status=1
wait "$RUN_PIDS" || status=1
RUN_PIDS=""
cat "$T/mac-side.log"
finish "$status"
