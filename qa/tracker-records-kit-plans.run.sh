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
#   QA_VM=0: without the QA VM, its docker and any claude: E1, the Unchanged list, quality: a11y-scan and states only (no
#   tracker, no record lanes, no D37; the test Macs' heartbeats still come).
#   --serve: the Hub with the test data and the record lanes, behind a sign-in proxy as the admin, until stopped.
#   E2, E6 (the Mac): test homes with the install line's Mac command and guide, the Office container a stand-in running
#   this branch's Office code (see "test Macs" below); E2's Mac claude is this Mac's claude in the test home on the claude
#   test token (`claude -p`, as docs/qa.md's PL upload does). E9 restarts the record lanes (kill -9 of the process and its
#   children; the loop below starts it again with a new lease holder, as an Office start has).
#   D37 (H10, the company CA bundle in the tracker MCP container; QA_D37=0 skips it): a stand-in Office container on the QA
#   VM's real daemon ($RUN-office: the fake tracker's image as a node 24 base, this branch's src/, the docker CLI of the
#   VM's docker:29.5.2-cli image, a real data volume pazmo-qa-trk<hex>-data at /home/node with the company certificate
#   ~/.pazmo-probe/corp-ca.pem as its ca-bundle.pem, the VM's socket at /run/docker.sock), where the recording run
#   (recordTrackerEvent, a token check) starts the tracker MCP container with the fake claude of the tests (no model
#   call). Not the Office's daemon-name check: the QA VM is colima-pazmo-probe, not colima-pazmo-qa-<name>.
# Needs an agent: quality: keyboard, narrow (E1–E9, the Unchanged list and quality: a11y-scan, states, events need none); the
#   recording claude and E2's Mac claude run on the claude test token (real model calls).
# Not here: E9's kit session container bullets (no kit session runs: the kit turns are played through the link API).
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
  if [ -n "$LANES_PID" ]; then
    : >"$T/state/lanes.stop"
    lp=$(cat "$T/state/lanes.pid" 2>/dev/null); [ -n "$lp" ] && kill "$lp" 2>/dev/null
    kill "$LANES_PID" 2>/dev/null; wait "$LANES_PID" 2>/dev/null
    [ -n "$lp" ] && kill "$lp" 2>/dev/null
  fi
  if [ -n "$PROXY_PID" ]; then kill "$PROXY_PID" 2>/dev/null; fi
  if [ -n "$APP_PID" ]; then pkill -P "$APP_PID" 2>/dev/null; kill "$APP_PID" 2>/dev/null; fi
  if [ -n "$RUN" ]; then
    ids=$(dk ps -aq --filter "label=pazmo.tracker.run" --filter "ancestor=${REF:-none}" 2>/dev/null)
    [ -n "$ids" ] && dk rm -f $ids >/dev/null 2>&1
    dk rm -f "$RUN-store" "$RUN-registry" "$RUN-office" "$RUN-cli" >/dev/null 2>&1
    dk volume rm -f "$QNAME-data" >/dev/null 2>&1
    [ -n "${REF:-}" ] && dk image rm -f "$REF" >/dev/null 2>&1
    dk image rm -f "localhost:$REG_PORT/qa-fake-tracker:$RUN" >/dev/null 2>&1
  fi
  if [ -n "$VM_STARTED" ]; then colima stop pazmo-probe >/dev/null 2>&1; fi
  rm -rf "${T:?}"
}
trap cleanup EXIT
export PATH="$HOME/.nvm/versions/node/v24.19.0/bin:/opt/homebrew/opt/node@24/bin:$PATH"
MODE="${1:-}"
VM="${QA_VM:-1}"
if [ "$VM" = 0 ]; then QA_D37=0; export QA_EXAMPLES=E1; fi
KIT_SOURCE="${QA_KIT_SOURCE:-$HOME/.claude/plugins/marketplaces/pazmo-story-to-dev}"
git -C "$KIT_SOURCE" rev-parse --verify -q HEAD >/dev/null \
  || { echo "Not run: set QA_KIT_SOURCE to a local git copy of the public kit (never the network)"; exit 2; }
CLAUDE_TOKEN_FILE="${QA_CLAUDE_TOKEN_FILE:-$HOME/.pazmo-probe/claude-token}"
[ "$VM" = 0 ] || [ -s "$CLAUDE_TOKEN_FILE" ] || { echo "Not run: no claude test token file ($CLAUDE_TOKEN_FILE)"; exit 2; }
CLAUDE_BIN=$(command -v claude) || { echo "Not run: no claude on PATH"; exit 2; }
CLAUDE_BIN=$(node -e 'console.log(require("fs").realpathSync(process.argv[1]))' "$CLAUDE_BIN") || exit 2
free_port() { node -e 'const s=require("net").createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})'; }
PORT="${PORT:-$(free_port)}"
BASE_URL="http://127.0.0.1:$PORT"
kgit() { git -C "$1" -c user.name="QA" -c user.email="qa@example.test" -c commit.gpgsign=false "${@:2}"; }
mkdir -p "$T/hub" "$T/state" "$T/state/tokens" "$T/docker" && chmod 700 "$T/hub" "$T/state" "$T/state/tokens" "$T/docker" || exit 2

# ---- The tracker on the QA VM: the fake tracker MCP image (pinned by digest through a throwaway registry) and its store.
if [ "$VM" != 0 ]; then
if ! colima status pazmo-probe >/dev/null 2>&1; then
  colima start pazmo-probe >"$T/colima.log" 2>&1 || { echo "FAIL setup: the QA VM pazmo-probe did not start"; tail -5 "$T/colima.log"; exit 2; }
  VM_STARTED=1
fi
fi
RUN="qa-trk-$(node -e 'console.log(require("crypto").randomBytes(4).toString("hex"))')"
QNAME="pazmo-qa-trk${RUN#qa-trk-}"
REG_PORT=$((20000 + RANDOM % 9000))
STORE_PORT=$((30000 + RANDOM % 9000))
REF=""
if [ "$VM" != 0 ]; then
dk image inspect registry:2.8.3 >/dev/null 2>&1 || { echo "Not run: the QA VM has no registry:2.8.3 image (never pulled here)"; exit 2; }
dk build -q -t "localhost:$REG_PORT/qa-fake-tracker:$RUN" tests/fixtures/fake-tracker-mcp >"$T/build.log" 2>&1 \
  || { echo "FAIL setup: the fake tracker image did not build"; tail -5 "$T/build.log"; exit 2; }
dk run -d --name "$RUN-registry" -p "127.0.0.1:$REG_PORT:5000" --pull never registry:2.8.3 >/dev/null \
  || { echo "FAIL setup: the throwaway registry did not start"; exit 2; }
for _ in $(seq 1 30); do dk push -q "localhost:$REG_PORT/qa-fake-tracker:$RUN" >"$T/push.log" 2>&1 && break; sleep 1; done
REF=$(dk image inspect --format '{{index .RepoDigests 0}}' "localhost:$REG_PORT/qa-fake-tracker:$RUN" 2>/dev/null)
case "$REF" in *@sha256:*) ;; *) echo "FAIL setup: the fake tracker image has no digest"; tail -3 "$T/push.log"; exit 2 ;; esac
GW=$(dk network inspect bridge --format '{{(index .IPAM.Config 0).Gateway}}') || exit 2
fi
USERS=""
for w in pl a a2 c d wrong; do
  node -e 'require("fs").writeFileSync(process.argv[1], require("crypto").randomBytes(24).toString("base64url"), { mode: 0o600 })' "$T/state/tokens/$w" || exit 2
  # "wrong" (E2's token the tracker does not take) is not one of the tracker's users.
  [ "$w" = wrong ] || USERS="${USERS:+$USERS,}qa-$w=sha256:$(shasum -a 256 <"$T/state/tokens/$w" | cut -d' ' -f1)"
done
if [ "$VM" != 0 ]; then
dk run -d --name "$RUN-store" -u 0 -p "$GW:$STORE_PORT:7777" --pull never -e FAKE_TRACKER_HOST=0.0.0.0 -e FAKE_TRACKER_PORT=7777 \
  -e FAKE_TRACKER_USERS="$USERS" -e FAKE_TRACKER_PREFIX=EEVEE -e FAKE_TRACKER_SEED=EEVEE-77 -e FAKE_TRACKER_STATE=/tmp/state.json \
  -e FAKE_TRACKER_CALLS=/tmp/calls.jsonl "$REF" serve >/dev/null || { echo "FAIL setup: the tracker store did not start"; exit 2; }
for _ in $(seq 1 20); do dk logs "$RUN-store" 2>/dev/null | grep -q listening && break; sleep 0.5; done
cat >"$T/state/tracker.json" <<EOF
{"ref":"$REF","store":"$RUN-store","storeUrl":"http://$GW:$STORE_PORT","dockerConfig":"$T/docker","dockerSock":"$PROBE_SOCK"}
EOF
else
  # A server the Hub can keep and nobody can start; RUN empty: nothing on the VM to remove.
  RUN=""
  printf '{"ref":"ghcr.io/qa-team/tracker-mcp@sha256:%064d","store":"","storeUrl":"http://tracker.example.com","dockerConfig":"%s","dockerSock":null}\n' 0 "$T/docker" >"$T/state/tracker.json"
fi

# ---- D37: the stand-in Office container on the QA VM (see the top). Its secrets folder gets the company certificate as
# the Office's ca-bundle.pem (what prepareContainerCa leaves there); the tracker token is made in it by the check.
d37_setup() {
  local corp="$HOME/.pazmo-probe/corp-ca.pem"
  [ -s "$corp" ] || { echo "no company certificate ($corp)"; return 1; }
  dk image inspect docker:29.5.2-cli >/dev/null 2>&1 || { echo "the QA VM has no docker:29.5.2-cli image (never pulled here)"; return 1; }
  dk volume create "$QNAME-data" >/dev/null || { echo "docker volume create $QNAME-data failed"; return 1; }
  dk create --name "$RUN-cli" --pull never docker:29.5.2-cli >/dev/null && dk cp -q "$RUN-cli:/usr/local/bin/docker" "$T/d37-docker" \
    || { echo "the docker CLI could not be copied out of docker:29.5.2-cli"; return 1; }
  dk rm -f "$RUN-cli" >/dev/null
  dk run -d --name "$RUN-office" -u 0 --pull never --entrypoint sleep -v "$QNAME-data:/home/node" -v /var/run/docker.sock:/run/docker.sock \
    -e PAZMO_OFFICE_CONTAINER=1 -e PAZMO_QA_NAME="$QNAME" "$REF" infinity >/dev/null || { echo "the stand-in Office container did not start"; return 1; }
  mkdir -p "$T/d37" && cp -R src package.json tests/fixtures/fake-tracker-claude.mjs "$T/d37/" || return 1
  dk exec "$RUN-office" mkdir -p /qa /home/node/.pazmo-office && dk exec "$RUN-office" chmod 700 /home/node/.pazmo-office \
    && dk cp -q "$T/d37/." "$RUN-office:/qa" && dk cp -q "$T/d37-docker" "$RUN-office:/usr/local/bin/docker" \
    && dk cp -q "$corp" "$RUN-office:/home/node/.pazmo-office/ca-bundle.pem" || { echo "copying into the stand-in Office failed"; return 1; }
  dk exec "$RUN-office" /usr/local/bin/docker --host unix:///run/docker.sock version --format '{{.Server.Version}}' >/dev/null \
    || { echo "the stand-in Office cannot reach the VM's docker"; return 1; }
  printf '{"office":"%s","volume":"%s","adminCert":"/etc/ssl/certs/qa-admin-ca.pem"}\n' "$RUN-office" "$QNAME-data" >"$T/state/d37.json"
}
if [ "${QA_D37:-1}" = 1 ]; then
  why=$(d37_setup) || { echo "  .. D37 not run: $why"; rm -f "$T/state/d37.json"; }
fi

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
const MEMBERS = [["mem", "QA 팀원", ["app-be"]], ["a", "QA 담당 A", ["rec-a", "rec-e"]], ["a2", "QA 담당 A2", ["rec-a"]], ["b", "QA 담당 B", ["rec-b"]], ["c", "QA 담당 C", ["rec-c"]], ["d", "QA 담당 D", []]];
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
  S.m.pl = { session: admin, mac: am.macToken, macId: am.macId, id: am.memberId, name: am.memberName, links: {}, holder: randomBytes(16).toString("hex") };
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
    S.m[w] = { session, mac: mac.macToken, macId: mac.macId, id: mac.memberId, name: mac.memberName, links: {}, holder: randomBytes(16).toString("hex") };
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

# ---- E2, E6: test Macs. Each test home ($T/homes/<member>) has the Mac command the install line writes (its own text,
# from src/hub/installer.ts, with this run's names) and the guide it puts in ~/.claude/skills (what the Office's `team
# upload --guide` prints). The Office VM's docker is a stand-in ($T/brew/bin/docker): the Office container is on, and its
# `pazmo-office container tracker-login | tracker <action> | plan <action>` is $T/office.mjs, this branch's Office code
# (trackerLogin, trackerSwitch, runPlan) on the member's Mac connection (or the PL's app-be link for plans), over the
# router-mode Hub's plain HTTP instead of the Office's TLS (the only part not this branch's code). Its tracker check runs
# the recording run with this Mac's claude on the claude test token and the QA VM's docker, as the record lanes do.
# Each home's Office data is $T/offices/<member> (the token file `tracker-token` there, mode 600), its log office.log.
cat >"$T/office.mjs" <<'JS'
// QA stand-in for `pazmo-office` in a test Mac's Office container (see the run script). Config: $HOME/.qa-office.json.
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
const cfg = JSON.parse(readFileSync(join(process.env.HOME, ".qa-office.json"), "utf8"));
const args = process.argv.slice(2);
const log = (line) => appendFileSync(join(cfg.office, "office.log"), `${new Date().toISOString()} ${line}\n`, { mode: 0o600 });
const root = cfg.root;
const c = await import(join(root, "scripts/qa-hub-client.mjs"));
const { OfficeError } = await import(join(root, "src/cli/project.ts"));
const { HUB_MAC_PROTOCOL } = await import(join(root, "src/hub/protocol.ts"));
const { macClient } = await import(join(root, "src/team/mac.ts"));
const t = c.hubTarget({ hub: "https://hub.example.test", via: cfg.via });
const S = JSON.parse(readFileSync(join(cfg.state, "state.json"), "utf8"));
const X = JSON.parse(readFileSync(join(cfg.state, "tracker.json"), "utf8"));
const M = S.m[cfg.member];
const file = { version: 1, hub: "https://hub.example.test", macId: M.macId, macToken: M.mac, memberId: M.id, memberName: M.name, name: `${M.name} Mac` };
// The Hub call as hubCall answers it (a body that is not JSON by its status; errors with code and status).
const hub = (protocol) => async (target, method, path, body) => {
  const a = await c.hubRequest(t, method, path, { token: target.token, protocol, body });
  let value = null;
  try { value = a.text ? JSON.parse(a.text) : null; } catch { throw new Error(`HUB_BAD_RESPONSE_${a.status}`); }
  if (a.status >= 400) throw Object.assign(new Error(value?.message ?? `HUB_${a.status}`), { code: value?.error ?? `HUB_${a.status}`, status: a.status });
  return value;
};
const readStdin = async () => { const chunks = []; for await (const ch of process.stdin) chunks.push(ch); return Buffer.concat(chunks); };
const out = (line) => process.stdout.write(`${line}\n`);
const refuse = (error) => {
  const code = error instanceof OfficeError ? error.code : "FAILED";
  process.stderr.write(`${JSON.stringify({ code, error: error instanceof Error ? error.message : String(error) })}\n`);
  log(`refused: ${code}`);
  process.exit(1);
};
log(`run: ${args.slice(0, 2).join(" ")}${args[1] === "tracker" ? ` ${args[2] ?? ""}` : args[1] === "plan" ? ` ${args[2] ?? ""}` : ""}`);
try {
  if (args[0] !== "container") throw new OfficeError("ARGUMENT", "QA stand-in: only container actions");
  if (args[1] === "tracker-login") {
    if (args.length !== 2) throw new OfficeError("ARGUMENT", "container tracker-login takes no option.");
    const { trackerLogin } = await import(join(root, "src/team/tracker-token.ts"));
    const { TRACKER_MODEL } = await import(join(root, "src/team/tracker-lane.ts"));
    const { recordTrackerEvent } = await import(join(root, "src/team/tracker-record.ts"));
    const { runCommand } = await import(join(root, "src/runners/command.ts"));
    const dockerArgs = ["--config", X.dockerConfig, "--host", `unix://${X.dockerSock}`];
    const docker = {
      run: (a, timeoutMs = 30000, maxBytes = 256 * 1024, signal) =>
        runCommand("/opt/homebrew/bin/docker", [...dockerArgs, ...a], { timeoutMs, maxBytes, signal, env: { HOME: X.dockerConfig, PATH: "/opt/homebrew/bin:/usr/bin:/bin", LANG: "C.UTF-8" } }),
      client: { command: "/opt/homebrew/bin/docker", args: dockerArgs },
    };
    const claudeEnv = { CLAUDE_CODE_OAUTH_TOKEN: readFileSync(cfg.claudeTokenFile, "utf8").trim() };
    const ca = join(cfg.realHome, ".pazmo-probe/corp-ca.pem");
    if (existsSync(ca)) claudeEnv.NODE_EXTRA_CA_CERTS = ca;
    const sha256 = createHash("sha256").update(readFileSync(cfg.claudeBin)).digest("hex");
    const login = await trackerLogin(await readStdin(), {
      root: cfg.office,
      tokenFile: join(cfg.office, "tracker-token"),
      link: () => file,
      client: (f) => macClient(f, hub(HUB_MAC_PROTOCOL)),
      claude: async () => ({ binary: cfg.claudeBin, sha256, model: TRACKER_MODEL }),
      record: (input) => recordTrackerEvent({ ...input, docker, log }),
      claudeMode: { mode: "fixture", env: claudeEnv },
      say: (line) => { process.stderr.write(`${line}\n`); log(`say: ${line}`); },
    });
    for (const l of login.lines) { out(l); log(`printed: ${l}`); }
    process.exit(login.ok ? 0 : 1);
  }
  if (args[1] === "tracker") {
    const { trackerSwitch, TRACKER_SWITCH_ACTIONS } = await import(join(root, "src/team/tracker-switch.ts"));
    const action = args[2];
    if (!TRACKER_SWITCH_ACTIONS.includes(action ?? "")) throw new OfficeError("ARGUMENT", "container tracker needs an action: on, off, status, guide or setup.");
    const rest = args.slice(3);
    if (!(rest.length === 0 || (rest.length === 2 && rest[0] === "--project" && action === "guide")))
      throw new OfficeError("ARGUMENT", "container tracker takes only --project, and only with guide.");
    // As the Office's own `container tracker` gives them (src/cli/container-setup.ts): `setup` is what tracker on --check asks.
    const { readTrackerToken } = await import(join(root, "src/team/tracker-record.ts"));
    const { tokenAgreed } = await import(join(root, "src/team/tracker-token.ts"));
    const tokenFile = join(cfg.office, "tracker-token");
    const client = (f) => macClient(f, hub(HUB_MAC_PROTOCOL));
    const lines = await trackerSwitch(action, rest.length ? { project: rest[1] } : {}, {
      link: () => file, client, tokenInPlace: () => readTrackerToken(tokenFile) !== null,
      tokenAgreed: (f) => tokenAgreed({ root: cfg.office, tokenFile, file: f, client: client(f) }),
    });
    for (const l of lines) { out(l); log(`printed: ${l}`); }
    process.exit(0);
  }
  if (args[1] === "plan") {
    const { runPlan, planRequest, planLink, PLAN_OPTIONS } = await import(join(root, "src/team/kit-plan.ts"));
    const { HUB_STORY_PROTOCOL } = await import(join(root, "src/hub/story-protocol.ts"));
    const action = args[2];
    const own = PLAN_OPTIONS[action];
    if (!own) throw new OfficeError("ARGUMENT", "team plan needs an action.");
    const o = {};
    for (let i = 3; i < args.length; i++) {
      const flag = args[i];
      if (own.switches.includes(flag)) { o[flag.slice(2)] = true; continue; }
      if (!own.values.includes(flag) || i + 1 >= args.length) throw new OfficeError("ARGUMENT", `container plan ${action}: ${flag}?`);
      o[flag.slice(2)] = args[++i];
    }
    const repo = "app-be";
    const cfgLink = { hub: "https://hub.example.test", caPem: null, fingerprint: null, token: M.links[repo], memberId: M.id, memberName: M.name, repoId: S.repos[repo] };
    const call = (target, method, path, body, protocol) => hub(protocol ?? HUB_STORY_PROTOCOL)(target, method, path, body);
    const answer = await runPlan({ root: "/nonexistent", request: planRequest(action, o, own.text ? await readStdin() : null), link: planLink(cfgLink, call) });
    out(JSON.stringify(answer));
    log(`answered: ${JSON.stringify(answer)}`);
    process.exit(0);
  }
  throw new OfficeError("ARGUMENT", `QA stand-in: no container ${args[1]}`);
} catch (error) {
  refuse(error);
}
JS
mkdir -p "$T/brew/bin" "$T/homes" "$T/offices" && chmod 700 "$T/homes" "$T/offices" || exit 2
NODE_BIN=$(command -v node)
cat >"$T/brew/bin/docker" <<SH
#!/bin/sh
# QA stand-in for a test Mac's Office VM docker: the Office container is on; its pazmo-office is $T/office.mjs
# (container actions) or this repository's Office CLI (the guides).
[ "\${1:-}" = --host ] && shift 2
case "\${1:-}" in
  container) [ "\${2:-}" = inspect ] && echo true; exit 0 ;;
  exec)
    shift
    [ "\${1:-}" = -i ] && shift
    shift
    [ "\${1:-}" = pazmo-office ] || exit 125
    shift
    case "\$*" in
      "team upload --guide" | "team finish --guide" | "team plan --guide") exec "$NODE_BIN" "$ROOT/bin/pazmo-office.mjs" "\$@" ;;
    esac
    exec "$NODE_BIN" "$T/office.mjs" "\$@" ;;
esac
exit 125
SH
chmod 755 "$T/brew/bin/docker" || exit 2
for w in pl d; do
  H="$T/homes/$w"
  mkdir -p "$H/.pazmo/bin" "$H/.claude/skills/pazmo-hub-upload" "$H/work" "$T/offices/$w" && chmod 700 "$H" "$T/offices/$w" || exit 2
  node --input-type=module -e '
    const { installScript } = await import(process.argv[1] + "/src/hub/installer.ts");
    const m = /<<\x27COMMAND_EOF\x27\n([\s\S]*?)\nCOMMAND_EOF\n/.exec(installScript({ hub: "https://hub.example.test", officeCommit: null }));
    if (!m) { console.error("no Mac command in the install script"); process.exit(1); }
    process.stdout.write(m[1].replaceAll("__NAME__", "pazmo-office").replaceAll("__AGENT_LABEL__", "com.pazmo.office").replaceAll("__LAUNCHCTL__", "/usr/bin/false") + "\n");
  ' "$ROOT" >"$H/.pazmo/bin/pazmo-office" && chmod 755 "$H/.pazmo/bin/pazmo-office" || { echo "FAIL setup: the Mac command"; exit 2; }
  node -e 'require("fs").writeFileSync(process.argv[1], JSON.stringify({ root: process.argv[2], via: process.argv[3], state: process.argv[4], member: process.argv[5],
    office: process.argv[6], claudeBin: process.argv[7], claudeTokenFile: process.argv[8], realHome: process.argv[9] }), { mode: 0o600 })' \
    "$H/.qa-office.json" "$ROOT" "$BASE_URL/" "$T/state" "$w" "$T/offices/$w" "$CLAUDE_BIN" "$CLAUDE_TOKEN_FILE" "$HOME" || exit 2
  HOME="$H" PAZMO_BREW_PREFIX="$T/brew" "$H/.pazmo/bin/pazmo-office" team upload --guide >"$H/.claude/skills/pazmo-hub-upload/SKILL.md" \
    || { echo "FAIL setup: the guide in the test home"; exit 2; }
done

# ---- The Offices' tracker record lanes (this branch's Office code) and their Macs' heartbeats.
cat >"$T/records.mjs" <<'JS'
// Each member's tracker record lane as the Office runs it (src/team/tracker-lane.ts): it asks the Hub through the
// member's link (planLink: kit-record-next, kit-record-result) and runs the recording run (recordTrackerEvent) with this
// Mac's claude on the claude test token and the QA VM's docker. Also each member's Mac heartbeat, as an Office sends it.
import { createHash, randomBytes } from "node:crypto";
import { readFileSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const [root, via, stateDir, claudeBin, claudeTokenFile] = process.argv.slice(2);
const c = await import(join(root, "scripts/qa-hub-client.mjs"));
const { createTrackerLane, TRACKER_MODEL } = await import(join(root, "src/team/tracker-lane.ts"));
const { recordTrackerEvent } = await import(join(root, "src/team/tracker-record.ts"));
const { agreeTo, agreedAddress } = await import(join(root, "src/team/tracker-address.ts"));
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
const claudeEnv = { CLAUDE_CODE_OAUTH_TOKEN: X.dockerSock ? readFileSync(claudeTokenFile, "utf8").trim() : "" };
const ca = join(process.env.HOME, ".pazmo-probe/corp-ca.pem");
if (existsSync(ca)) claudeEnv.NODE_EXTRA_CA_CERTS = ca;
// Which of the member's links the lane asks through (any of them: the records are the member's).
// The lease holder is new at each start of this process, as each Office start's is (src/team/office.ts newPlanHolder):
// E9 restarts it (kill -9 of it and its children; the loop in the run script starts it again).
const HOLDERS = Object.fromEntries(Object.keys(S.m).map((w) => [w, randomBytes(16).toString("hex")]));
writeFileSync(join(stateDir, "lanes.pid"), String(process.pid));
// The member's token was given for the Hub's tracker, as tracker login keeps it beside the token (easy-tracker-setup E12):
// for the first server the Hub hands out, and for no later one.
const given = (tokenFile, server) => {
  if (!existsSync(tokenFile)) return;
  const token = readFileSync(tokenFile, "utf8").trim();
  if (agreedAddress(tokenFile, token) === null) agreeTo(tokenFile, token, server);
};
const LINK = { pl: "app-be", a: "rec-e", a2: "rec-a", b: "rec-b", c: "rec-c" };
// Without the QA VM (QA_VM=0) nothing can record: only the heartbeats.
const lanes = Object.entries(X.dockerSock ? LINK : {}).map(([w, repo]) => {
  const M = S.m[w];
  const link = planLink({ hub: "https://hub.example.test", caPem: null, fingerprint: null, token: M.links[repo], memberId: M.id, memberName: M.name, repoId: S.repos[repo] }, call, HOLDERS[w]);
  return createTrackerLane({
    link: () => link,
    claude: async () => ({ binary: claudeBin, sha256, model: TRACKER_MODEL }),
    canStart: () => true,
    record: (input) => { given(input.tokenFile, input.server); return recordTrackerEvent({ ...input, docker }); },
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
# Started again whenever it ends (E9 restarts it, as an Office restart), until lanes.stop exists.
(while [ ! -e "$T/state/lanes.stop" ]; do
  node "$T/records.mjs" "$ROOT" "$BASE_URL" "$T/state" "$CLAUDE_BIN" "$CLAUDE_TOKEN_FILE" >>"$T/state/records.log" 2>&1
  sleep 1
done) &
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
  echo "  Test Macs (HOME for the Mac command or claude, with PAZMO_BREW_PREFIX=$T/brew): $T/homes/pl (QA 관리자, the PL), $T/homes/d (QA 담당 D)"
  wait "$APP_PID"; exit 0
fi
BASE_URL="$BASE_URL" QA_STATE="$T/state" QA_HOMES="$T/homes" QA_OFFICES="$T/offices" QA_BREW="$T/brew" QA_HUB_DIR="$T/hub" \
  QA_LOGS="$T/hub.log $T/state/records.log $T/state/fixture.log" QA_CLAUDE_BIN="$CLAUDE_BIN" QA_CLAUDE_TOKEN_FILE="$CLAUDE_TOKEN_FILE" \
  bash qa/tracker-records-kit-plans.sh; status=$?
[ -n "${QA_KEEP_LOGS:-}" ] && cp "$T/state/records.log" "$T/hub.log" "$QA_KEEP_LOGS"/ 2>/dev/null
cleanup; APP_PID=""; PROXY_PID=""; LANES_PID=""; trap - EXIT
pid=$(lsof -ti "tcp:$PORT" 2>/dev/null | head -1)
echo "Left running: ${pid:+$pid $PORT}${pid:-none}"
exit $status
