#!/usr/bin/env bash
set -u
# Whole QA run for docs/stories/tracker-records-kit-plans.md, no QA agent needed. Run: bash qa/tracker-records-kit-plans.run.sh [--serve]
#   The Hub is a router-mode Hub (docs/qa.md) on a fresh empty data folder whose kit source is a clone of QA_KIT_SOURCE
#   (default: this Mac's pazmo-story-to-dev marketplace copy; never the network).
#   Test data through the Hub's own routes: the first admin "QA 관리자" (qa-admin@example.test, the PL), a member who is
#   not an admin "QA 팀원" (app-be), and the executors "QA 담당 A" (rec-a, rec-e), "QA 담당 A2" (rec-a), "QA 담당 B"
#   (rec-b) and "QA 담당 C" (rec-c), each with a paired test Mac and the links of the repos they own; one project
#   "QA 기록 프로젝트" of app-be and rec-a, rec-b, rec-c, rec-e.
#   The tracker (E3, E4, E5, E7, E8): the fake tracker MCP server (tests/fixtures/fake-tracker-mcp), built on the QA Colima VM
#   (profile pazmo-probe; started here when it is stopped, and stopped again at the end), pushed to a throwaway registry
#   in that VM to get the digest the Hub's 트래커 MCP 서버 field takes, and its store (`serve`) as a container there whose
#   stop is "트래커 접속 안 됨". Test tracker tokens are random, mode 600, never printed; the tracker knows only their
#   sha256 (서버 설정 FAKE_TRACKER_USERS is on the store, not on the Hub). QA 담당 B has no token file (E7).
#   The Offices' tracker records: each member's record lane is this branch's Office code (createTrackerLane, planLink,
#   recordTrackerEvent: the recording claude with the tracker MCP server as its only MCP server), run on this Mac by
#   $T/records.mjs with this Mac's claude, the claude test token (QA_CLAUDE_TOKEN_FILE, default
#   ~/.pazmo-probe/claude-token; never printed) and the QA VM's docker; it also sends each Mac's heartbeat. The kit
#   turns and merges are played through the link API (no kit session, no GitHub).
#   --serve: the Hub with the test data and the record lanes, behind a sign-in proxy as the admin, until stopped.
# Needs an agent: none (E1, E3, E4, E5, E7, E8); the recording claude runs on the claude test token (real model calls).
# Test passwords are random, kept in the temp folder and never printed; Mac and link tokens stay in a mode 600 file.
cd "$(git rev-parse --show-toplevel)" || exit 1
ROOT=$(pwd)
T=$(mktemp -d) || exit 1
T=$(cd "$T" && pwd -P) || exit 1
APP_PID=""
PROXY_PID=""
LANES_PID=""
VM_STARTED=""
RUN=""
PROBE_SOCK="$HOME/.colima/pazmo-probe/docker.sock"
dk() { /opt/homebrew/bin/docker --config "$T/docker" --host "unix://$PROBE_SOCK" "$@"; }
cleanup() {
  if [ -n "$LANES_PID" ]; then kill "$LANES_PID" 2>/dev/null; wait "$LANES_PID" 2>/dev/null; fi
  if [ -n "$PROXY_PID" ]; then kill "$PROXY_PID" 2>/dev/null; fi
  if [ -n "$APP_PID" ]; then pkill -P "$APP_PID" 2>/dev/null; kill "$APP_PID" 2>/dev/null; fi
  if [ -n "$RUN" ]; then
    ids=$(dk ps -aq --filter "label=pazmo.tracker.run" --filter "ancestor=${REF:-none}" 2>/dev/null)
    [ -n "$ids" ] && dk rm -f $ids >/dev/null 2>&1
    dk rm -f "$RUN-store" "$RUN-registry" >/dev/null 2>&1
    [ -n "${REF:-}" ] && dk image rm -f "$REF" >/dev/null 2>&1
    dk image rm -f "localhost:$REG_PORT/qa-fake-tracker:$RUN" >/dev/null 2>&1
  fi
  if [ -n "$VM_STARTED" ]; then colima stop pazmo-probe >/dev/null 2>&1; fi
  rm -rf "${T:?}"
}
trap cleanup EXIT
export PATH="$HOME/.nvm/versions/node/v24.19.0/bin:/opt/homebrew/opt/node@24/bin:$PATH"
MODE="${1:-}"
KIT_SOURCE="${QA_KIT_SOURCE:-$HOME/.claude/plugins/marketplaces/pazmo-story-to-dev}"
git -C "$KIT_SOURCE" rev-parse --verify -q HEAD >/dev/null \
  || { echo "Not run: set QA_KIT_SOURCE to a local git copy of the public kit (never the network)"; exit 2; }
CLAUDE_TOKEN_FILE="${QA_CLAUDE_TOKEN_FILE:-$HOME/.pazmo-probe/claude-token}"
[ -s "$CLAUDE_TOKEN_FILE" ] || { echo "Not run: no claude test token file ($CLAUDE_TOKEN_FILE)"; exit 2; }
CLAUDE_BIN=$(command -v claude) || { echo "Not run: no claude on PATH"; exit 2; }
CLAUDE_BIN=$(node -e 'console.log(require("fs").realpathSync(process.argv[1]))' "$CLAUDE_BIN") || exit 2
free_port() { node -e 'const s=require("net").createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})'; }
PORT="${PORT:-$(free_port)}"
BASE_URL="http://127.0.0.1:$PORT"
kgit() { git -C "$1" -c user.name="QA" -c user.email="qa@example.test" -c commit.gpgsign=false "${@:2}"; }
mkdir -p "$T/hub" "$T/state" "$T/state/tokens" "$T/docker" && chmod 700 "$T/hub" "$T/state" "$T/state/tokens" "$T/docker" || exit 2

# ---- The tracker on the QA VM: the fake tracker MCP image (pinned by digest through a throwaway registry) and its store.
if ! colima status pazmo-probe >/dev/null 2>&1; then
  colima start pazmo-probe >"$T/colima.log" 2>&1 || { echo "FAIL setup: the QA VM pazmo-probe did not start"; tail -5 "$T/colima.log"; exit 2; }
  VM_STARTED=1
fi
RUN="qa-trk-$(node -e 'console.log(require("crypto").randomBytes(4).toString("hex"))')"
REG_PORT=$((20000 + RANDOM % 9000))
STORE_PORT=$((30000 + RANDOM % 9000))
REF=""
dk image inspect registry:2.8.3 >/dev/null 2>&1 || { echo "Not run: the QA VM has no registry:2.8.3 image (never pulled here)"; exit 2; }
dk build -q -t "localhost:$REG_PORT/qa-fake-tracker:$RUN" tests/fixtures/fake-tracker-mcp >"$T/build.log" 2>&1 \
  || { echo "FAIL setup: the fake tracker image did not build"; tail -5 "$T/build.log"; exit 2; }
dk run -d --name "$RUN-registry" -p "127.0.0.1:$REG_PORT:5000" --pull never registry:2.8.3 >/dev/null \
  || { echo "FAIL setup: the throwaway registry did not start"; exit 2; }
for _ in $(seq 1 30); do dk push -q "localhost:$REG_PORT/qa-fake-tracker:$RUN" >"$T/push.log" 2>&1 && break; sleep 1; done
REF=$(dk image inspect --format '{{index .RepoDigests 0}}' "localhost:$REG_PORT/qa-fake-tracker:$RUN" 2>/dev/null)
case "$REF" in *@sha256:*) ;; *) echo "FAIL setup: the fake tracker image has no digest"; tail -3 "$T/push.log"; exit 2 ;; esac
GW=$(dk network inspect bridge --format '{{(index .IPAM.Config 0).Gateway}}') || exit 2
USERS=""
for w in pl a a2 c; do
  node -e 'require("fs").writeFileSync(process.argv[1], require("crypto").randomBytes(24).toString("base64url"), { mode: 0o600 })' "$T/state/tokens/$w" || exit 2
  USERS="${USERS:+$USERS,}qa-$w=sha256:$(shasum -a 256 <"$T/state/tokens/$w" | cut -d' ' -f1)"
done
dk run -d --name "$RUN-store" -u 0 -p "$GW:$STORE_PORT:7777" --pull never -e FAKE_TRACKER_HOST=0.0.0.0 -e FAKE_TRACKER_PORT=7777 \
  -e FAKE_TRACKER_USERS="$USERS" -e FAKE_TRACKER_PREFIX=EEVEE -e FAKE_TRACKER_STATE=/tmp/state.json \
  -e FAKE_TRACKER_CALLS=/tmp/calls.jsonl "$REF" serve >/dev/null || { echo "FAIL setup: the tracker store did not start"; exit 2; }
for _ in $(seq 1 20); do dk logs "$RUN-store" 2>/dev/null | grep -q listening && break; sleep 0.5; done
cat >"$T/state/tracker.json" <<EOF
{"ref":"$REF","store":"$RUN-store","storeUrl":"http://$GW:$STORE_PORT","dockerConfig":"$T/docker","dockerSock":"$PROBE_SOCK"}
EOF

# ---- The Hub, with the kit.
if [ "$(git -C "$KIT_SOURCE" rev-parse --is-shallow-repository)" = false ]; then
  git clone -q --no-local -- "$KIT_SOURCE" "$T/kit" || { echo "FAIL setup: clone of QA_KIT_SOURCE"; exit 2; }
else
  git init -q -b main "$T/kit" && git -C "$KIT_SOURCE" archive HEAD | tar -x -C "$T/kit" && kgit "$T/kit" add -A \
    && kgit "$T/kit" commit -q -m "kit (QA base)" || { echo "FAIL setup: copy of QA_KIT_SOURCE"; exit 2; }
fi
(PAZMO_HUB_PUBLIC_URL=https://hub.example.test PAZMO_HUB_LISTEN=127.0.0.1:$PORT PAZMO_HUB_DATA_DIR="$T/hub" PAZMO_HUB_KIT_SOURCE="$T/kit" \
  exec node bin/pazmo-hub.mjs) >"$T/hub.log" 2>&1 &
APP_PID=$!
ready() { curl -s -o /dev/null -H "Host: hub.example.test" "$BASE_URL/"; }
for _ in $(seq 1 600); do ready && break; sleep 1; done
ready || { echo "FAIL setup: app not ready"; tail -20 "$T/hub.log"; exit 2; }

cat >"$T/fixture.mjs" <<'JS'
// The test data, through the Hub's own routes (browser forms, the Mac API, the link API).
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const [root, via, stateDir, hubLog, command] = process.argv.slice(2);
const c = await import(join(root, "scripts/qa-hub-client.mjs"));
const t = c.hubTarget({ hub: "https://hub.example.test", via });
const file = join(stateDir, "state.json");
const csrfOf = (html) => /name="csrf" value="([^"]+)"/.exec(html)?.[1] ?? c.refuse("no csrf on the page");
const sessionOf = (a) => [a.headers["set-cookie"] ?? []].flat().map((l) => /^pazmo_hub=([^;]+)/.exec(l)?.[1]).find(Boolean);
const page = async (session, path) => (await c.hubRequest(t, "GET", path, { cookie: session })).text;
const form = (session, path, fields) => c.hubRequest(t, "POST", path, { cookie: session, body: new URLSearchParams(fields) });
const beat = (m) => c.macCall(t, m, "POST", "/api/mac/heartbeat", { state: "idle", detail: null, until: null });
const accept = async (token, email) => {
  const password = randomBytes(18).toString("base64url");
  const a = await c.hubRequest(t, "POST", `/invite/${token}`, { body: new URLSearchParams({ email, password, password2: password, label: "QA" }) });
  return sessionOf(a) ?? c.refuse(`the invite for ${email} was not accepted (${a.status})`);
};
const REPOS = ["app-be", "rec-a", "rec-b", "rec-c", "rec-e"];
const MEMBERS = [["mem", "QA 팀원", ["app-be"]], ["a", "QA 담당 A", ["rec-a", "rec-e"]], ["a2", "QA 담당 A2", ["rec-a"]], ["b", "QA 담당 B", ["rec-b"]], ["c", "QA 담당 C", ["rec-c"]]];
await c.runFixture(async () => {
  if (command === "kitready") {
    const S = JSON.parse(readFileSync(file, "utf8"));
    if (!(await page(S.admin, `/projects/${S.project}/new-story`)).includes("진행합니다")) c.refuse("the new Story page names no kit version yet");
    return;
  }
  const S = { m: {}, repos: {} };
  const log = readFileSync(hubLog, "utf8").split("\n");
  const invite = log.map((l) => { try { return JSON.parse(l).adminInvite; } catch { return undefined; } }).find(Boolean) ?? c.refuse("no adminInvite in the Hub's output");
  const admin = await accept(/\/invite\/([A-Za-z0-9_-]{43})/.exec(invite)?.[1] ?? c.refuse("no invite link"), "qa-admin@example.test");
  const am = await c.pairMac(t, admin, "QA 관리자 Mac");
  await beat(am.macToken);
  S.m.pl = { session: admin, mac: am.macToken, id: am.memberId, name: am.memberName, links: {}, holder: randomBytes(16).toString("hex") };
  for (const repo of REPOS) await form(admin, "/repos", { csrf: csrfOf(await page(admin, "/repos")), name: repo, remote: `https://example.test/team/${repo}.git` });
  for (const r of (await c.macCall(t, am.macToken, "GET", "/api/mac/repos")).repos) S.repos[r.name] = r.repoId;
  for (const repo of REPOS) S.m.pl.links[repo] = (await c.macCall(t, am.macToken, "POST", "/api/mac/link", { repoId: S.repos[repo] ?? c.refuse(`${repo} was not registered`) })).token;
  await beat(am.macToken);
  for (const [w, name, repos] of MEMBERS) {
    const fields = [["csrf", csrfOf(await page(admin, "/members"))], ["name", name], ["email", `qa-${w}@example.test`], ...repos.map((r) => ["repo", S.repos[r]])];
    const inv = await c.hubRequest(t, "POST", "/invites", { cookie: admin, body: new URLSearchParams(fields) });
    const token = /\/invite\/([A-Za-z0-9_-]{43})/.exec(inv.text)?.[1] ?? c.refuse(`no invite link for ${name} (${inv.status})`);
    const session = await accept(token, `qa-${w}@example.test`);
    const mac = await c.pairMac(t, session, `${name} Mac`);
    await beat(mac.macToken);
    S.m[w] = { session, mac: mac.macToken, id: mac.memberId, name: mac.memberName, links: {}, holder: randomBytes(16).toString("hex") };
    for (const r of repos) S.m[w].links[r] = (await c.macCall(t, mac.macToken, "POST", "/api/mac/link", { repoId: S.repos[r] })).token;
    await beat(mac.macToken);
  }
  S.projectName = "QA 기록 프로젝트";
  S.project = (await c.storyCall(t, S.m.pl.links["app-be"], "POST", "/api/link/story/projects", { name: S.projectName, repos: REPOS.map((r) => ({ repoId: S.repos[r], baseBranch: "main" })) })).projectId;
  // E1's names: the admin and the member who is not an admin.
  S.admin = admin;
  S.member = S.m.mem.session;
  writeFileSync(join(stateDir, "session.admin"), S.admin, { mode: 0o600 });
  writeFileSync(file, JSON.stringify(S), { mode: 0o600 });
});
JS
node "$T/fixture.mjs" "$ROOT" "$BASE_URL" "$T/state" "$T/hub.log" setup >"$T/state/fixture.log" 2>&1
tail -1 "$T/state/fixture.log" | grep -q 'RESULT: OK' || { echo "FAIL setup: fixture:"; grep -m1 -A3 "RESULT: FAILED" "$T/state/fixture.log"; exit 2; }
kit_ok=""; for _ in $(seq 1 40); do node "$T/fixture.mjs" "$ROOT" "$BASE_URL" "$T/state" "$T/hub.log" kitready 2>&1 | tail -1 | grep -q 'RESULT: OK' && { kit_ok=1; break; }; sleep 3; done
[ -n "$kit_ok" ] || { echo "FAIL setup: the Hub never showed its kit version"; tail -5 "$T/hub.log"; exit 2; }

# ---- The Offices' tracker record lanes (this branch's Office code) and their Macs' heartbeats.
cat >"$T/records.mjs" <<'JS'
// Each member's tracker record lane as the Office runs it (src/team/tracker-lane.ts): it asks the Hub through the
// member's link (planLink: kit-record-next, kit-record-result) and runs the recording run (recordTrackerEvent) with this
// Mac's claude on the claude test token and the QA VM's docker. Also each member's Mac heartbeat, as an Office sends it.
import { createHash } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
const [root, via, stateDir, claudeBin, claudeTokenFile] = process.argv.slice(2);
const c = await import(join(root, "scripts/qa-hub-client.mjs"));
const { createTrackerLane, TRACKER_MODEL } = await import(join(root, "src/team/tracker-lane.ts"));
const { recordTrackerEvent } = await import(join(root, "src/team/tracker-record.ts"));
const { planLink } = await import(join(root, "src/team/plan-link.ts"));
const { runCommand } = await import(join(root, "src/runners/command.ts"));
const t = c.hubTarget({ hub: "https://hub.example.test", via });
const S = JSON.parse(readFileSync(join(stateDir, "state.json"), "utf8"));
const X = JSON.parse(readFileSync(join(stateDir, "tracker.json"), "utf8"));
const out = (line) => process.stdout.write(`${new Date().toISOString()} ${line}\n`);
// The Hub call as hubCall answers it (errors with code and status), over the router-mode Hub's plain HTTP.
const call = async (cfg, method, path, body, protocol) => {
  const a = await c.hubRequest(t, method, path, { token: cfg.token, protocol, body });
  if (a.status >= 400) throw Object.assign(new Error(a.json?.message ?? `HUB_${a.status}`), { code: a.json?.error ?? `HUB_${a.status}`, status: a.status });
  if (a.json === null && a.text) throw new Error(`HUB_BAD_RESPONSE_${a.status}`);
  return a.json;
};
const dockerArgs = ["--config", X.dockerConfig, "--host", `unix://${X.dockerSock}`];
const docker = {
  run: (args, timeoutMs = 30000, maxBytes = 256 * 1024, signal) =>
    runCommand("/opt/homebrew/bin/docker", [...dockerArgs, ...args], { timeoutMs, maxBytes, signal, env: { HOME: X.dockerConfig, PATH: "/opt/homebrew/bin:/usr/bin:/bin", LANG: "C.UTF-8" } }),
  client: { command: "/opt/homebrew/bin/docker", args: dockerArgs },
};
const sha256 = createHash("sha256").update(readFileSync(claudeBin)).digest("hex");
const claudeEnv = { CLAUDE_CODE_OAUTH_TOKEN: readFileSync(claudeTokenFile, "utf8").trim() };
const ca = join(process.env.HOME, ".pazmo-probe/corp-ca.pem");
if (existsSync(ca)) claudeEnv.NODE_EXTRA_CA_CERTS = ca;
// Which of the member's links the lane asks through (any of them: the records are the member's).
const LINK = { pl: "app-be", a: "rec-e", a2: "rec-a", b: "rec-b", c: "rec-c" };
const lanes = Object.entries(LINK).map(([w, repo]) => {
  const M = S.m[w];
  const link = planLink({ hub: "https://hub.example.test", caPem: null, fingerprint: null, token: M.links[repo], memberId: M.id, memberName: M.name, repoId: S.repos[repo] }, call, createHash("md5").update(`records ${w}`).digest("hex"));
  return createTrackerLane({
    link: () => link,
    claude: async () => ({ binary: claudeBin, sha256, model: TRACKER_MODEL }),
    canStart: () => true,
    record: (input) => recordTrackerEvent({ ...input, docker }),
    tokenFile: join(stateDir, "tokens", w),
    claudeMode: { mode: "fixture", env: claudeEnv },
    log: (line) => out(`[${w}] ${line}`),
  });
});
const beat = async () => {
  for (const M of Object.values(S.m)) await c.macCall(t, M.mac, "POST", "/api/mac/heartbeat", { state: "idle", detail: null, until: null }).catch((e) => out(`heartbeat: ${e.message}`));
};
let stopping = false;
process.on("SIGTERM", () => { stopping = true; for (const l of lanes) l.stop(); setTimeout(() => process.exit(0), 500); });
out("record lanes started");
let lastBeat = 0;
while (!stopping) {
  if (Date.now() - lastBeat > 50_000) { lastBeat = Date.now(); await beat(); }
  for (const l of lanes) await l.tick().catch((e) => out(`tick: ${e.message}`));
  await new Promise((r) => setTimeout(r, 3000));
}
JS
node "$T/records.mjs" "$ROOT" "$BASE_URL" "$T/state" "$CLAUDE_BIN" "$CLAUDE_TOKEN_FILE" >"$T/state/records.log" 2>&1 &
LANES_PID=$!

if [ "$MODE" = --serve ]; then
  : >"$T/proxy.port"
  node -e '
const http = require("http"), fs = require("fs");
const [port, sess, portFile] = process.argv.slice(1);
const cookie = "pazmo_hub=" + fs.readFileSync(sess, "utf8").trim();
const s = http.createServer((q, r) => {
  const h = { ...q.headers, host: "hub.example.test", cookie };
  if (q.headers.origin) h.origin = "https://hub.example.test";
  const o = http.request({ host: "127.0.0.1", port: Number(port), path: q.url, method: q.method, headers: h }, (u) => {
    const hs = { ...u.headers }; delete hs["set-cookie"]; r.writeHead(u.statusCode, hs); u.pipe(r); });
  o.on("error", () => { r.writeHead(502); r.end(); });
  q.pipe(o);
});
s.listen(0, "127.0.0.1", () => fs.writeFileSync(portFile, String(s.address().port)));
process.on("SIGTERM", () => process.exit(0));' "$PORT" "$T/state/session.admin" "$T/proxy.port" 2>"$T/proxy.log" &
  PROXY_PID=$!
  for _ in $(seq 1 40); do [ -s "$T/proxy.port" ] && break; sleep 0.25; done
  echo "Serving $BASE_URL (router mode, Host hub.example.test)"
  echo "  Admin qa-admin@example.test in a browser (signed in): http://127.0.0.1:$(cat "$T/proxy.port")/tracker"
  echo "  Record lanes' log: $T/state/records.log"
  wait "$APP_PID"; exit 0
fi
BASE_URL="$BASE_URL" QA_STATE="$T/state" bash qa/tracker-records-kit-plans.sh; status=$?
[ -n "${QA_KEEP_LOGS:-}" ] && cp "$T/state/records.log" "$T/hub.log" "$QA_KEEP_LOGS"/ 2>/dev/null
cleanup; APP_PID=""; PROXY_PID=""; LANES_PID=""; trap - EXIT
pid=$(lsof -ti "tcp:$PORT" 2>/dev/null | head -1)
echo "Left running: ${pid:+$pid $PORT}${pid:-none}"
exit $status
