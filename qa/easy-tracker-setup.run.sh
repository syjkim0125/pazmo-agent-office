#!/usr/bin/env bash
set -u
# Whole QA run for docs/stories/easy-tracker-setup.md. Run: bash qa/easy-tracker-setup.run.sh [--serve | --model]
# Without an option, no model needed: E1, E2, E7, and E11's page with the Office's answers played through the Mac API.
# Needs an agent: none for these. E6, and E11 with the real look-up, call a model (about 2 minutes): --model, below.
# E3, E4, E5, E8, E9 and E10 are not here yet.
#   Router-mode Hubs (docs/qa.md), one after another on one port, the kit from a clone of QA_KIT_SOURCE (default: this
#   Mac's pazmo-story-to-dev marketplace copy; never the network):
#   1. This branch's Hub on an empty data folder: E1 on a Hub nobody has set.
#   2. The Hub from before (commit 6be5e62, `git archive`d into the temp folder) on another folder. Its test data, through
#      its own routes: the first admin (also the PL, with a paired test Mac, 작업 기록 on), "QA 만든이" (made the project
#      "QA 쿠폰", then stopped being an owner of its repo), "QA 담당" (owns that repo), "QA 다른이" (neither); a second
#      project "QA 정산" of the admin; the five fields saved; in "QA 정산" one plan whose start is recorded (QA-1, QA-2) and one whose
#      start is still to be recorded. What its page and its Mac API say is kept in before.json.
#   3. This branch's Hub on that same folder: E7, E1, E2, E11, then E7 again (qa/easy-tracker-setup.sh, in this order).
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
# Test passwords are random and never printed; sessions and Mac tokens stay in mode 600 files of the temp folder.
cd "$(git rev-parse --show-toplevel)" || exit 1
ROOT=$(pwd)
OLD_COMMIT=6be5e62ae63246d38013ff184ca0c4bb9b977ccc
T=$(mktemp -d) || exit 1
T=$(cd "$T" && pwd -P) || exit 1
APP_PID=""; PROXY_PID=""; STORE_PID=""; OFFICES_PID=""; RUN_PIDS=""
stop_app() { if [ -n "$APP_PID" ]; then pkill -P "$APP_PID" 2>/dev/null; kill "$APP_PID" 2>/dev/null; wait "$APP_PID" 2>/dev/null; APP_PID=""; fi; }
stop_proxies() { if [ -n "$PROXY_PID" ]; then kill "$PROXY_PID" 2>/dev/null; wait "$PROXY_PID" 2>/dev/null; PROXY_PID=""; fi; }
stop_model() {
  local p
  for p in $OFFICES_PID $STORE_PID $RUN_PIDS; do kill "$p" 2>/dev/null; wait "$p" 2>/dev/null; done
  OFFICES_PID=""; STORE_PID=""; RUN_PIDS=""
}
cleanup() { stop_model; stop_proxies; stop_app; rm -rf "${T:?}"; }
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

await c.runFixture(async () => {
  const invite = readFileSync(hubLog, "utf8").split("\n").map((l) => { try { return JSON.parse(l).adminInvite; } catch { return undefined; } }).find(Boolean) ?? c.refuse("no adminInvite in the Hub's output");
  S.session.admin = await accept(invite, "qa-admin@example.test");
  if (command === "fresh") {
    await form("admin", "/mac/exempt", [["on", "1"]], "/mac");
    return save();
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
    settings: "JIRA_URL=https://jira.before.example\nENABLED_TOOLS=jira_search,jira_create_issue",
    tokenName: "JIRA_PERSONAL_TOKEN",
    issueUrl: "https://jira.before.example/browse/{key}",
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
  return { file, jobs: [createTrackerTokenWatch({ ...both, root: join(dir, `office.${w}`), link: () => file, client: (f) => macClient(f, (target, method, path, body) => call(target, method, path, body, HUB_MAC_PROTOCOL)), canCheck: () => true }),
    createTrackerLane({ ...both, link: () => link, canStart: () => true })] };
});
let stopping = false;
process.on("SIGTERM", () => { stopping = true; for (const o of offices) for (const j of o.jobs) j.stop(); setTimeout(() => process.exit(0), 500); });
const every = async (ms, act) => { while (!stopping) { await act().catch((e) => out(`tick: ${e.message}`)); await new Promise((r) => setTimeout(r, ms)); } };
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

status=0
if [ "${1:-}" != "--serve" ]; then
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
QA_STATE="$T/state" bash qa/easy-tracker-setup.sh || status=1
finish "$status"
