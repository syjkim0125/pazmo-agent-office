#!/usr/bin/env bash
# Whole QA run for docs/stories/container-office-followups.md (the Hub part: E1, E2, the Unchanged Hub wording and the
# a11y scan), no model needed. Run: bash qa/container-office-followups.run.sh [--serve]
#   It starts a router-mode Hub (docs/qa.md) on a fresh empty data folder in a temp folder, makes its test data the way
#   Offices make it (the first admin is the PL; a test member; one repo; two paired test Macs with their repo links), and
#   runs qa/container-office-followups.sh phase by phase while the E2 Story moves on (approved, PR handed, a merge
#   problem, merged and done). Test passwords are random, kept in the temp folder and never printed.
#   --serve: makes the data up to E1 and E2 (approved), starts a forwarding proxy that signs the browser in as the
#   assignee (PROXY_ROLE=member, default) or the PL (PROXY_ROLE=pl), prints its address, and keeps both until Ctrl-C.
# Needs an agent: quality: keyboard (E1's 내 Mac 화면 link by Tab), quality: narrow (E1 reason, E2 head at 320 px and
#   200 % text) — open them through --serve.
# The container Office part (E3, E4, E5, E6) needs the QA Hub on OpenShift and a test home with its own Colima VM; it is
#   not in this script (see the QA report of this Story).
set -u
cd "$(git rev-parse --show-toplevel)" || exit 1
ROOT=$(pwd)
T=$(mktemp -d) || exit 1
APP_PID=""; PROXY_PID=""
cleanup() {
  if [ -n "$PROXY_PID" ]; then kill "$PROXY_PID" 2>/dev/null; fi
  if [ -n "$APP_PID" ]; then pkill -P "$APP_PID" 2>/dev/null; kill "$APP_PID" 2>/dev/null; fi
  rm -rf "${T:?}"
}
trap cleanup EXIT
export PATH="/opt/homebrew/opt/node@24/bin:$PATH"

# --container: the container Office part (E3, E4, E5, E6, and the Office log outside a container), on the QA Hub
# (docs/qa.md, "QA Hub (office-in-container)") and a test home with its own Colima VM and test images. Needs: `oc login
# --web` done by the person; ~/.pazmo-probe/{qa-hub-url,claude-token,gh-token,corp-ca.pem}; QA_SECRETS=<folder outside
# the repository> with pl.pw (mode 600, the QA Hub's test PL qa-pl@example.test, owner of the test repo); Homebrew
# colima and docker. It deploys this commit as the QA Hub (QA_DEPLOY=0 skips that), announces it as the Office commit,
# makes the test home QA_HOME (default /tmp/pq; refused when it exists) and deletes it with its VM at the end. It makes
# test Stories in the QA Hub project "QA 시험 pazmo-story-test-be" (each pushes its feature/story-<N>/base to the test
# repo, as scripts/qa-hub-data.mjs says) and cancels the Tasks it does not let finish. About 75 minutes; real claude
# calls: one runner check a start, and the Engineer runs of E6 (about 6 and 10 minutes) and E5 (three of 60 s).
container_run() {
  local PROBE="$HOME/.pazmo-probe" HB A QA_HOME="${QA_HOME:-/tmp/pq}" QA_NAME=pazmo-qa SAMPLER="" status=0
  for f in qa-hub-url claude-token gh-token corp-ca.pem; do [ -s "$PROBE/$f" ] || { echo "Not run: $PROBE/$f is missing (docs/qa.md)"; return 2; }; done
  [ -s "${QA_SECRETS:-}/pl.pw" ] || { echo "Not run: QA_SECRETS/pl.pw (the QA Hub's test PL) is missing"; return 2; }
  oc whoami >/dev/null 2>&1 || { echo "Not run: needs a person: oc login --web"; return 2; }
  [ -e "$QA_HOME" ] && { echo "Not run: $QA_HOME exists (a test home of an earlier run); delete it with its VM first"; return 2; }
  export PATH="/opt/homebrew/bin:$PATH"
  HB=$(tr -d '\n' <"$PROBE/qa-hub-url"); A=$(git rev-parse HEAD)
  local F=/home/node/.pazmo-office/claude-oauth-token
  mkdir -p "$T/docker" "$T/c"
  log() { echo "== $(date '+%T') $*"; }
  dk() { DOCKER_CONFIG="$T/docker" docker --host "unix://$QA_HOME/.colima/$QA_NAME/docker.sock" "$@"; }
  vm() { HOME="$QA_HOME" colima ssh -p "$QA_NAME" -- "$@"; }
  ccleanup() { [ -n "$SAMPLER" ] && kill "$SAMPLER" 2>/dev/null
    HOME="$QA_HOME" colima delete -f -p "$QA_NAME" >/dev/null 2>&1
    if HOME="$QA_HOME" colima list 2>/dev/null | grep -q "^$QA_NAME "; then echo "Left running: Colima VM $QA_NAME of $QA_HOME"; fi
    rm -rf -- "${QA_HOME:?}"; rm -rf "${T:?}"; }
  trap ccleanup EXIT
  check() { BASE_URL="$HB" QA_SESSIONS="$T" QA_JAR="$T/pl.jar" bash qa/container-office-followups.sh "$@" | sed "s#$HB#<QA Hub>#g"; [ "${PIPESTATUS[0]}" = 0 ] || status=1; }
  csrf_of() { grep -oE 'name="csrf" value="[^"]+"' | head -1 | sed -E 's/.*value="([^"]+)"/\1/'; }
  runner_passes() { curl -sS -b "$T/pl.jar" "$HB/mac" | perl -0pe 's/<[^>]+>//g' | grep -q '실행기 준비됨통과'; }
  wait_runner() { local i; for i in $(seq 1 60); do runner_passes && return 0; sleep 10; done; return 1; }
  # install_line <log> [VAR=value ...]: the QA Hub's install line in the test home; approves the pairing as the PL.
  install_line() { local L=$1 pid code page cs done=0; shift; : >"$L"
    ( env HOME="$QA_HOME" PAZMO_QA_NAME=$QA_NAME PAZMO_QA_LAUNCHCTL="$ROOT/scripts/qa-fake-launchctl" PAZMO_QA_IMAGE_REPOSITORY=localhost:5000/pazmo-office \
        PAZMO_QA_CLAUDE_TOKEN_FILE="$PROBE/claude-token" PAZMO_QA_GH_TOKEN_FILE="$PROBE/gh-token" "$@" \
        sh -c "curl -fsSL $HB/install.sh | sh" </dev/null >>"$L" 2>&1; echo $? >"$L.exit" ) & pid=$!
    while kill -0 $pid 2>/dev/null; do
      if [ $done = 0 ] && code=$(grep -oE '코드: [A-Z0-9]+-[0-9A-Z]+' "$L" | head -1 | sed 's/코드: //') && [ -n "$code" ]; then
        cs=$(curl -sS -b "$T/pl.jar" -c "$T/pl.jar" "$HB/mac/approve?code=$code" | csrf_of)
        curl -sS -b "$T/pl.jar" -c "$T/pl.jar" -o /dev/null -H "Origin: $HB" --data-urlencode "csrf=$cs" --data-urlencode "code=$code" "$HB/mac/approve"; done=1; fi
      sleep 2; done; wait $pid; [ "$(cat "$L.exit")" = 0 ]; }
  # new_task <spec file> <title>: a test Task of the test repo for the PL's container Office; prints its Story id and Task id.
  new_task() { local out story
    out=$(node scripts/qa-hub-data.mjs task --hub "$HB" --office-container $QA_NAME --home "$QA_HOME" --kind plain --title "$2" --spec-file "$1" 2>&1)
    tail -1 <<<"$out" | grep -q 'RESULT: OK' || { echo "FAIL setup: test Task: $(tail -1 <<<"$out")" >&2; return 1; }
    story=$(grep -oE '^story: #[0-9]+ \([0-9a-f-]{36}\)' <<<"$out" | grep -oE '[0-9a-f-]{36}')
    echo "$story $(curl -sS -b "$T/pl.jar" "$HB/stories/$story" | perl -0ne 'while (/href="\/tasks\/([0-9a-f-]{36})"[^>]*>(?:(?!<\/a>).)*?\Q'"$2"'\E/sg) { print $1; last }')"; }
  task_word() { curl -sS -b "$T/pl.jar" "$HB/tasks/$1" | perl -0ne 'print $1 if /<\/h1>.*?<span class="pill [a-z]+">([^<]*)<\/span>/s'; }
  # wait_word <task id> <word> <seconds>
  wait_word() { local t0; t0=$(date +%s); while [ $(( $(date +%s) - t0 )) -lt "$3" ]; do task_word "$1" | grep -qF -- "$2" && return 0; sleep 15; done; return 1; }
  # cancel_task <task id>: the PL cancels a test Task on its Task page (the Office stops working on it).
  cancel_task() { local cs; cs=$(curl -sS -b "$T/pl.jar" "$HB/tasks/$1" | csrf_of)
    curl -sS -b "$T/pl.jar" -o /dev/null -H "Origin: $HB" --data-urlencode "csrf=$cs" --data-urlencode confirm=yes "$HB/tasks/$1/cancel"; }
  spec() { printf '%s\n' "이 Task는 실행 시간을 확인하는 시험이다. 순서대로 한다." "$@" >"$T/c/spec.md"; echo "$T/c/spec.md"; }
  SLEEP_STEP() { echo "Bash 도구로 \`sleep $1\`을 실행한다. 백그라운드로 돌리지 말고, 도구의 timeout을 600000(ms)으로 주어 끝날 때까지 기다린다. 다른 명령으로 바꾸거나 줄이지 않는다."; }

  if [ "${QA_DEPLOY:-1}" = 1 ]; then
    log "QA Hub: deploy this commit ${A:0:7} and announce it as the Office commit"
    npm run -s hub:bundle >"$T/c/bundle.log" 2>&1 && oc start-build pazmo-hub-qa --from-dir dist/hub-bundle --follow >"$T/c/build.log" 2>&1 \
      || { echo "Not run: QA Hub build: $(tail -1 "$T/c/build.log" 2>/dev/null)"; return 2; }
  fi
  oc set env deploy/pazmo-hub-qa "PAZMO_OFFICE_COMMIT=$A" >/dev/null; oc rollout restart deploy/pazmo-hub-qa >/dev/null 2>&1
  oc rollout status deploy/pazmo-hub-qa --timeout=300s >/dev/null
  until curl -s -o /dev/null -w '%{http_code}' "$HB/" | grep -qE '200|302|401'; do sleep 2; done
  curl -sS -c "$T/pl.jar" -b "$T/pl.jar" -o /dev/null -H "Origin: $HB" --data-urlencode "email=qa-pl@example.test" --data-urlencode "password@-" "$HB/login" < <(tr -d '\n' <"$QA_SECRETS/pl.pw")
  curl -sS -b "$T/pl.jar" -o /dev/null -w '%{http_code}' "$HB/account" | grep -q 200 || { echo "Not run: the QA Hub's PL cannot sign in"; return 2; }

  log "test home $QA_HOME: its VM and the test images"
  mkdir -p "$QA_HOME"
  for k in user.name user.email; do v=$(cd / && git config --get "$k" 2>/dev/null) && [ -n "$v" ] && HOME="$QA_HOME" git config --global -- "$k" "$v"; done
  node scripts/qa-office-images.mjs --home "$QA_HOME" --name $QA_NAME --ca "$PROBE/corp-ca.pem" >"$T/c/images.log" 2>&1
  tail -1 "$T/c/images.log" | grep -q 'RESULT: OK' || { echo "Not run: test images: $(tail -1 "$T/c/images.log")"; return 2; }
  log "install line (the production Engineer limit)"
  install_line "$T/c/install1.log" || { echo "Not run: install line: $(tail -2 "$T/c/install1.log" | tr '\n' ' ')"; return 2; }
  wait_runner || { echo "Not run: the test Office's runner never got ready"; return 2; }
  local IP DATA HUBIP APIIP
  IP=$(dk inspect $QA_NAME --format '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}')
  DATA=$(dk exec $QA_NAME sh -c 'dirname "$(find /home/node/.local/share/pazmo-agent-office -maxdepth 2 -name hub-link.json | head -1)"')
  HUBIP=$(vm getent ahostsv4 "${HB#https://}" | awk '{print $1; exit}'); APIIP=$(vm getent ahostsv4 api.anthropic.com | awk '{print $1; exit}')

  log "E4: the Office starts while the Hub cannot be reached and its repo has no Hub link"
  vm sudo iptables -I DOCKER-USER -s "$IP" -d "$HUBIP" -j REJECT
  dk exec $QA_NAME mv "$DATA/hub-link.json" "$DATA/hub-link.json.qa-bak"
  local since; since=$(date -u +%Y-%m-%dT%H:%M:%SZ); dk restart $QA_NAME >/dev/null
  for _ in $(seq 1 60); do dk logs --since "$since" $QA_NAME 2>&1 | grep -q 'team: Office' && break; sleep 5; done; sleep 10
  dk logs --since "$since" $QA_NAME >"$T/c/e4.log" 2>&1
  QA_LOG="$T/c/e4.log" check E4
  vm sudo iptables -D DOCKER-USER -s "$IP" -d "$HUBIP" -j REJECT
  dk exec $QA_NAME mv "$DATA/hub-link.json.qa-bak" "$DATA/hub-link.json"; dk restart $QA_NAME >/dev/null; wait_runner

  log "Unchanged: an Office outside a container with an unlinked repo"
  local O="$T/c/outside" OP; mkdir -p "$O/home" "$O/repo"; git -C "$O/repo" init -q; git -C "$O/repo" remote add origin https://example.test/team/app-be.git
  HOME="$O/home" node bin/pazmo-office.mjs team add --project "$O/repo" --data-dir "$O/data" >/dev/null 2>&1; OP=$(free_port)
  HOME="$O/home" node bin/pazmo-office.mjs start --team --data-dir "$O/data" --port "$OP" >/dev/null 2>&1; sleep 5
  QA_LOG="$O/data/team/office.log" QA_REPO="$(cd "$O/repo" && pwd -P)" check U:outside
  HOME="$O/home" node bin/pazmo-office.mjs stop --team --data-dir "$O/data" >/dev/null 2>&1

  log "E3: the Claude API blocked for the Office container"
  ( while :; do dk exec $QA_NAME sh -c 'for p in /proc/[0-9]*; do c=$(tr "\0" " " < $p/cmdline 2>/dev/null); case "$c" in *claude*haiku*) echo "${p#/proc/} ${c%% *}";; esac; done' 2>/dev/null | sed "s/^/$(date +%s) /"; sleep 1; done ) >"$T/c/probes.log" & SAMPLER=$!
  vm sudo iptables -I DOCKER-USER -s "$IP" -d "$APIIP" -j REJECT
  local R; R=$(date +%s); dk restart $QA_NAME >/dev/null
  until [ $(( $(date +%s) - R )) -ge 420 ]; do sleep 5; done
  check E3:mac; QA_PROBES="$T/c/probes.log" QA_FROM=$R QA_TO=$((R + 420)) check E3:probes
  # A new token is checked at the next claim tick, not a minute after the last check ended.
  local END CH NEXT
  running() { tail -3 "$T/c/probes.log" | awk -v n="$(date +%s)" '$3 ~ /claude/ && n-$1<=2' | grep -q .; }
  until running; do sleep 1; done; while running; do sleep 1; done; END=$(date +%s)
  dk exec $QA_NAME sh -c "cp -p $F $F.qa-bak && printf '%s\n' sk-ant-oat01-qa-made-up-token-not-real > $F"; CH=$(date +%s)
  until NEXT=$(awk -v c="$CH" '$3 ~ /claude/ && $1>c {print $1; exit}' "$T/c/probes.log") && [ -n "$NEXT" ] || [ $(( $(date +%s) - CH )) -gt 150 ]; do sleep 1; done
  if [ -n "$NEXT" ] && [ $((NEXT - END)) -lt 60 ]; then echo "PASS E3: new token checked $((NEXT - CH)) s after it changed, $((NEXT - END)) s after the last check ended"
  else echo "FAIL E3: after the token changed, the next check started ${NEXT:+$((NEXT - END)) s after the last ended}${NEXT:-not within 150 s}"; status=1; fi
  vm sudo iptables -D DOCKER-USER -s "$IP" -d "$APIIP" -j REJECT
  dk exec $QA_NAME sh -c "cp -p $F.qa-bak $F && rm -f $F.qa-bak"; CH=$(date +%s)
  local i; for i in $(seq 1 30); do runner_passes && break; sleep 5; done
  echo "E3: /mac passed $(( $(date +%s) - CH )) s after the network and the token came back"; check E3:back
  kill "$SAMPLER" 2>/dev/null; SAMPLER=""

  log "E6: an Engineer run of about 6 minutes, at the production limit"
  local ST TK
  read -r ST TK < <(new_task "$(spec "1. $(SLEEP_STEP 330)" "2. 그 다음 README.md 끝에 \`QA 시험 긴 실행\` 한 줄을 더한다. 다른 파일은 바꾸지 않는다.")" "QA 시험 Task: 6분 걸리는 구현 (E6)")
  # Read the moment it shows: a review that asks for a fix sends it back to 구현 soon after.
  if [ -n "${TK:-}" ] && wait_word "$TK" "리뷰" 1500; then echo "PASS E6: Task $TK: \"$(task_word "$TK")\" after its long Engineer run"
  else QA_TASK=${TK:-none} check E6:review; fi
  cancel_task "$TK"; wait_runner
  log "E6: an Engineer run over 10 minutes is cut at 10 minutes"
  since=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  read -r ST TK < <(new_task "$(spec "1. $(SLEEP_STEP 540)" "2. 1이 끝나면 같은 방법으로 \`sleep 540\`을 한 번 더 실행한다." "3. 그 다음 README.md 끝에 \`QA 시험 한도 넘김\` 한 줄을 더한다.")" "QA 시험 Task: 10분 넘는 구현 (E6)")
  for i in $(seq 1 120); do dk logs --since "$since" $QA_NAME 2>&1 | grep -q 'attempt 1 of 3 failed' && break; sleep 10; done
  dk logs --since "$since" $QA_NAME 2>&1 | grep -E 'attempt 1 of 3' | sed -E 's/^/  /' | cut -c1-240
  cut_after "$since"
  cancel_task "$TK"

  log "E5: the install line again with PAZMO_QA_ENGINEER_MS=60000"
  dk rm -f $QA_NAME >/dev/null
  install_line "$T/c/install2.log" PAZMO_QA_ENGINEER_MS=60000 || { echo "Not run: E5: install line: $(tail -2 "$T/c/install2.log" | tr '\n' ' ')"; return 2; }
  wait_runner
  since=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  read -r ST TK < <(new_task "$(spec "1. $(SLEEP_STEP 300)" "2. 그 다음 README.md 끝에 \`QA 시험 한도 넘김\` 한 줄을 더한다.")" "QA 시험 Task: 한도를 넘기는 구현 (E5)")
  wait_word "$TK" "실패" 1500; QA_TASK=$TK check E5:failed
  dk logs --since "$since" $QA_NAME 2>&1 | grep -E 'attempt [0-9] of 3' | sed -E 's/^/  /' | cut -c1-240
  # "그 Mac은 claim을 풀어 PL의 머지와 다음 일을 막지 않는다": the Office keeps no open claim record once it reported the
  # failure (an open record holds the PL's merge and every next Task: office.ts canRunStory).
  sleep 30
  local open; open=$(dk exec $QA_NAME node -e 'const {DatabaseSync}=require("node:sqlite");const db=new DatabaseSync("/home/node/.local/share/pazmo-agent-office/team/team.sqlite",{readOnly:true});const r=db.prepare("SELECT phase FROM team_claims WHERE state=?").all("open");console.log(r.length+" "+r.map(x=>x.phase).join(","))')
  if [ "${open%% *}" = 0 ]; then echo "PASS E5: no open claim record on the Mac after the failed report"
  else echo "FAIL E5: the Mac keeps an open claim record after the failed report (phase ${open#* }); it holds the PL's merge and the next Task until the Task is rerun or cancelled"; status=1; fi
  cancel_task "$TK"
  return $status
}
# cut_after <since>: the first Engineer attempt of the over-10-minute Task ended with DEADLINE_EXCEEDED about 600 s after
# it started building.
cut_after() { local l b f secs
  l=$(dk logs -t --since "$1" $QA_NAME 2>&1)
  b=$(grep -m1 'attempt 1 of 3 is building' <<<"$l"); f=$(grep -m1 'attempt 1 of 3 failed' <<<"$l")
  secs=$(( $(date -j -u -f '%Y-%m-%dT%H:%M:%S' "${f:0:19}" +%s 2>/dev/null || echo 0) - $(date -j -u -f '%Y-%m-%dT%H:%M:%S' "${b:0:19}" +%s 2>/dev/null || echo 0) ))
  if grep -q 'DEADLINE_EXCEEDED' <<<"$f" && [ "$secs" -ge 590 ] && [ "$secs" -le 900 ]; then
    echo "PASS E6: $secs s after building began: $(sed -E 's/.*(attempt 1 of 3 failed.{0,80}).*/\1/' <<<"$f")"
  else echo "FAIL E6: the first attempt did not end on its 600 s limit ($secs s): ${f:-no failure line}"; status=1; fi; }
free_port() { node -e 'const s=require("net").createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})'; }
[ "${1:-}" = "--container" ] && { container_run; exit $?; }
PORT="${PORT:-$(free_port)}"
PUBLIC=https://hub.example.test
mkdir -p "$T/hub" "$T/state"; chmod 700 "$T/state"
PAZMO_HUB_PUBLIC_URL=$PUBLIC PAZMO_HUB_LISTEN=127.0.0.1:$PORT PAZMO_HUB_DATA_DIR="$T/hub" node bin/pazmo-hub.mjs >"$T/app.log" 2>&1 &
APP_PID=$!
BASE_URL="http://127.0.0.1:$PORT"
ready() { curl -s -o /dev/null -H "Host: hub.example.test" "$BASE_URL/"; }
for _ in $(seq 1 600); do ready && break; sleep 1; done
ready || { echo "FAIL setup: app not ready"; tail -20 "$T/app.log"; exit 2; }

# The test data, through the Hub's own routes (browser forms as the admin and the member, the Mac API, the link API).
cat >"$T/fixture.mjs" <<'JS'
import { randomBytes, createHash } from "node:crypto";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
const [root, via, stateDir, command, ...args] = process.argv.slice(2);
const c = await import(join(root, "scripts/qa-hub-client.mjs"));
const t = c.hubTarget({ hub: "https://hub.example.test", via });
const file = join(stateDir, "state.json");
const S = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
const save = () => writeFileSync(file, JSON.stringify(S), { mode: 0o600 });
const csrfOf = (html) => /name="csrf" value="([^"]+)"/.exec(html)?.[1] ?? c.refuse("no csrf on the page");
const sessionOf = (a) => [a.headers["set-cookie"] ?? []].flat().map((l) => /^pazmo_hub=([^;]+)/.exec(l)?.[1]).find(Boolean);
const page = async (session, path) => (await c.hubRequest(t, "GET", path, { cookie: session })).text;
const form = (session, path, fields) => c.hubRequest(t, "POST", path, { cookie: session, body: new URLSearchParams(fields) });
const accept = async (link, email) => {
  const token = /\/invite\/([A-Za-z0-9_-]{43})/.exec(link)?.[1] ?? c.refuse("no invite link");
  const password = randomBytes(18).toString("base64url");
  const a = await c.hubRequest(t, "POST", `/invite/${token}`, { body: new URLSearchParams({ email, password, password2: password, label: "QA" }) });
  return sessionOf(a) ?? c.refuse(`the invite of ${email} was not accepted (${a.status})`);
};
const story = (l) => (m, p, b) => c.storyCall(t, l, m, p, b);
const graph = (repoId, nodes) => ({ nodes: nodes.map((n) => ({ id: n, repoId, title: `QA 시험 Task ${n}`, spec: "QA 시험 데이터입니다.", files: [`qa-${n}.md`], verify: [{ id: "Q1", argv: ["test", "-f", `qa-${n}.md`], timeoutMs: 60000 }] })), edges: [] });
const sha = (w) => createHash("sha1").update(`qa ${w}`).digest("hex");
const heartbeat = (m) => c.macCall(t, m, "POST", "/api/mac/heartbeat", { state: "idle", detail: null, until: null });

async function setup() {
  const invite = JSON.parse(readFileSync(join(stateDir, "first.json"), "utf8")).adminInvite;
  S.pl = await accept(invite, "qa-pl@example.test");
  // The admin's Mac first (a router-mode Hub holds a member at /mac until it is on), then the repo the admin registers
  // (and so owns) and the Mac's link to it.
  const plMac = await c.pairMac(t, S.pl, "QA PL Mac");
  await heartbeat(plMac.macToken);
  await form(S.pl, "/repos", { csrf: csrfOf(await page(S.pl, "/repos")), name: "app-be", remote: "https://example.test/team/app-be.git" });
  const repos = (await c.macCall(t, plMac.macToken, "GET", "/api/mac/repos")).repos;
  S.repoId = repos.find((r) => r.name === "app-be").repoId;
  S.plLink = (await c.macCall(t, plMac.macToken, "POST", "/api/mac/link", { repoId: S.repoId })).token;
  S.plMac = plMac.macToken;
  // The member: invited with the repo, signs up, pairs a Mac and links the repo.
  const made = await form(S.pl, "/invites", { csrf: csrfOf(await page(S.pl, "/members")), name: "QA 팀원", email: "qa-member@example.test", repo: S.repoId });
  S.member = await accept(made.text, "qa-member@example.test");
  const memberMac = await c.pairMac(t, S.member, "QA member Mac");
  S.memberLink = (await c.macCall(t, memberMac.macToken, "POST", "/api/mac/link", { repoId: S.repoId })).token;
  S.memberMac = memberMac.macToken;
  await heartbeat(S.plMac);
  await heartbeat(S.memberMac);
  const pl = story(S.plLink), member = story(S.memberLink);
  S.projectId = (await pl("POST", "/api/link/story/projects", { name: "QA 시험 프로젝트", repos: [{ repoId: S.repoId, baseBranch: "main" }] })).projectId;
  // E2's Story: its one Task merged and its check passed, so it waits for the PL's result approval.
  const verify = [{ repoId: S.repoId, checks: [{ id: "Q1", argv: ["test", "-d", ".git"], timeoutMs: 60000 }] }];
  // In a project of its own, so that project's chip is the 승인 대기 one (E1's project has stopped Tasks).
  S.project2 = (await pl("POST", "/api/link/story/projects", { name: "QA 시험 프로젝트 2", repos: [{ repoId: S.repoId, baseBranch: "main" }] })).projectId;
  const e2 = await pl("POST", "/api/link/story/publish", { projectId: S.project2, key: "qa-e2", title: "QA 시험 Story: 머지 중", body: "QA 시험 데이터입니다.", risk: "normal", graph: graph(S.repoId, ["e2"]), storyVerify: verify });
  await pl("POST", "/api/link/story/open", { storyId: e2.storyId });
  const claim = (await pl("POST", "/api/link/story/claim", {})).task ?? c.refuse("the PL's claim got no Task");
  await pl("POST", "/api/link/story/merge-lock", { taskId: claim.taskId, claimId: claim.claimId });
  await pl("POST", "/api/link/story/merged", { taskId: claim.taskId, claimId: claim.claimId, prUrl: "https://example.test/team/app-be/pull/1", mergeCommit: sha("e2 merge"), summary: "QA 시험 데이터", assumptions: [] });
  const v = (await pl("POST", "/api/link/story/claim-verify", { storyId: e2.storyId })).task;
  await pl("POST", "/api/link/story/verified", { taskId: v.taskId, claimId: v.claimId, passed: true, summary: "QA 시험 데이터", commits: { [S.repoId]: sha("e2 checked") } });
  S.e2 = { id: e2.storyId, number: e2.number };
  // E1's Story: Task A stopped by the member's runner login (RUNNER_LOGIN), Task B by the PL's runner (RUNNER_NOT_READY),
  // with the reasons the executor sends (executor.ts ACCOUNT_CODES).
  const e1 = await pl("POST", "/api/link/story/publish", { projectId: S.projectId, key: "qa-e1", title: "QA 시험 Story: 실행기 멈춤", body: "QA 시험 데이터입니다.", risk: "normal", graph: graph(S.repoId, ["a", "b"]), storyVerify: verify });
  await pl("POST", "/api/link/story/open", { storyId: e1.storyId });
  const a = (await member("POST", "/api/link/story/claim", {})).task ?? c.refuse("the member's claim got no Task");
  await member("POST", "/api/link/story/failed", { taskId: a.taskId, claimId: a.claimId, reason: "RUNNER_LOGIN claude: Not logged in · Please run /login" });
  const b = (await pl("POST", "/api/link/story/claim", {})).task ?? c.refuse("the PL's second claim got no Task");
  await pl("POST", "/api/link/story/failed", { taskId: b.taskId, claimId: b.claimId, reason: "RUNNER_NOT_READY claude: the runner is not ready" });
  S.e1 = { id: e1.storyId, number: e1.number, login: a.taskId, notReady: b.taskId };
}
/** The member's Task A again (its rerun claims it anew) and then stopped with `reason`, or, without one, left working. */
async function again(reason) {
  const member = story(S.memberLink);
  const claimed = (await member("POST", "/api/link/story/rerun", { taskId: S.e1.login, memo: "" })).task;
  if (reason) await member("POST", "/api/link/story/failed", { taskId: S.e1.login, claimId: claimed.claimId, reason });
  else S.e1.claim = claimed.claimId;
}
async function finish(kind) {
  const pl = story(S.plLink);
  if (kind === "approve") {
    const f = await pl("GET", `/api/link/story/finish?id=${S.e2.id}`);
    await pl("POST", "/api/link/story/approve", { storyId: S.e2.id, fingerprint: f.fingerprint, commits: f.verified, recordHash: createHash("sha256").update(`qa approval ${S.e2.id}`).digest("hex") });
  } else if (kind === "handed")
    await pl("POST", "/api/link/story/finish-report", { storyId: S.e2.id, report: { kind: "repo", repoId: S.repoId, state: "handed", prNumber: 7, prUrl: "https://example.test/team/app-be/pull/7", reason: "QA 시험: 사람이 머지할 PR" } });
  else if (kind === "problem")
    await pl("POST", "/api/link/story/finish-report", { storyId: S.e2.id, report: { kind: "problem", reason: "QA 시험: 머지가 잇달아 실패함" } });
  else if (kind === "done") {
    await pl("POST", "/api/link/story/finish-report", { storyId: S.e2.id, report: { kind: "repo", repoId: S.repoId, state: "merged", prNumber: 7, prUrl: "https://example.test/team/app-be/pull/7", mergeCommit: sha("e2 story merge") } });
    await pl("POST", "/api/link/story/finish-report", { storyId: S.e2.id, report: { kind: "done" } });
  } else if (kind === "reason") await again(args.join(" "));
  else if (kind === "rest") {
    // The member's Task working while its Mac rests: the Mac's status report as a resting Office sends it.
    if (!S.e1.claim) await again(null);
    const until = args[0] === "limited" ? Date.now() + 2 * 3600 * 1000 : null;
    await c.macCall(t, S.memberMac, "POST", "/api/mac/heartbeat", { state: args[0], detail: args[1] ?? null, until });
  } else if (kind === "stop-login") {
    await heartbeat(S.memberMac);
    await story(S.memberLink)("POST", "/api/link/story/failed", { taskId: S.e1.login, claimId: S.e1.claim, reason: "RUNNER_LOGIN claude: Not logged in · Please run /login" });
    delete S.e1.claim;
  } else if (kind === "heartbeat") {
    await heartbeat(S.plMac);
    await heartbeat(S.memberMac);
  } else c.refuse(`unknown step ${kind}`);
}
await c.runFixture(async () => {
  if (command === "setup") await setup();
  else await finish(command);
  save();
  // What the checks need: ids, and each role's session in a file of its own (mode 600, in the temp folder).
  writeFileSync(join(stateDir, "ids"), [`E1_STORY=${S.e1.id}`, `E1_LOGIN_TASK=${S.e1.login}`, `E1_NOT_READY_TASK=${S.e1.notReady}`, `E2_STORY=${S.e2.id}`, `E2_NUMBER=${S.e2.number}`, `PROJECT=${S.projectId}`].join("\n") + "\n");
  writeFileSync(join(stateDir, "session.pl"), S.pl, { mode: 0o600 });
  writeFileSync(join(stateDir, "session.member"), S.member, { mode: 0o600 });
});
JS
head -1 "$T/app.log" >"$T/state/first.json"
fixture() { node "$T/fixture.mjs" "$ROOT" "$BASE_URL" "$T/state" "$@" >"$T/fixture.$1.log" 2>&1
  tail -1 "$T/fixture.$1.log" | grep -q 'RESULT: OK' || { echo "FAIL setup: fixture $1: $(tail -1 "$T/fixture.$1.log")"; exit 2; }; }
fixture setup
echo "Logins: the PL is qa-pl@example.test, the assignee qa-member@example.test (random passwords; the proxy signs in)"

# A forwarding proxy for a browser (docs/qa.md "Browser access to a router-mode Hub"), which also sends one role's
# session, so a scan or a browser opens the page as that person without typing a password.
proxy() { local role=$1 pf="$T/proxy.$1.port"; rm -f "$pf"
  node -e '
const http=require("http"),fs=require("fs");const [port,sess,pf]=process.argv.slice(1);const cookie="pazmo_hub="+fs.readFileSync(sess,"utf8").trim();
const s=http.createServer((q,r)=>{const h={...q.headers,host:"hub.example.test",cookie};if(q.headers.origin)h.origin="https://hub.example.test";
const o=http.request({host:"127.0.0.1",port,path:q.url,method:q.method,headers:h},(u)=>{const hs={...u.headers};delete hs["set-cookie"];r.writeHead(u.statusCode,hs);u.pipe(r)});
o.on("error",()=>{r.writeHead(502);r.end()});q.pipe(o)});s.listen(Number(process.env.PROXY_PORT||0),"127.0.0.1",()=>fs.writeFileSync(pf,String(s.address().port)));
process.on("SIGTERM",()=>process.exit(0));' "$PORT" "$T/state/session.$role" "$pf" &
  PROXY_PID=$!
  for _ in $(seq 1 20); do [ -s "$pf" ] && break; sleep 0.5; done
  PROXY_URL="http://127.0.0.1:$(cat "$pf")"; }
stop_proxy() { if [ -n "$PROXY_PID" ]; then kill "$PROXY_PID" 2>/dev/null; wait "$PROXY_PID" 2>/dev/null; PROXY_PID=""; fi; }

if [ "${1:-}" = "--serve" ]; then
  fixture approve
  proxy "${PROXY_ROLE:-member}"
  . "$T/state/ids"
  echo "Serving $BASE_URL (Host: hub.example.test); browser as ${PROXY_ROLE:-member}: $PROXY_URL"
  echo "  E1: $PROXY_URL/tasks/$E1_LOGIN_TASK (RUNNER_LOGIN, the member's) and $PROXY_URL/tasks/$E1_NOT_READY_TASK (the PL's)"
  echo "  E2: $PROXY_URL/stories/$E2_STORY (approved: 머지 중) and $PROXY_URL/tasks"
  # Keeps both Macs on (a heartbeat within 180 s), so the pages stay as they are while someone looks.
  while kill -0 "$APP_PID" 2>/dev/null; do fixture heartbeat; sleep 60; done
  exit 0
fi

status=0
run() { set -a; . "$T/state/ids"; set +a
  BASE_URL="$BASE_URL" QA_SESSIONS="$T/state" bash qa/container-office-followups.sh "$@" || status=1; }
run E1
# Unchanged: the other stop reasons (and E5's on the Hub), each on the member's Task A after a rerun, then the D30
# resting words while it works on a resting Mac; Task A ends stopped by RUNNER_LOGIN again for the scans.
fixture reason "RUNNER_LIMIT claude: usage limit reached"; run U:limit
fixture reason "RUNNER_BILLING claude: billing or credits"; run U:billing
fixture reason "BUILD_TIMEOUT engine task still running after 5400000 ms"; run U:timeout
fixture reason "구현이 멈췄습니다: DEADLINE_EXCEEDED"; run E5:hub
fixture rest limited "claude: login"; run U:rest-runner
fixture rest limited "claude: limit"; run U:rest-limit
fixture stop-login; run E1
run E2:before
fixture approve
run E2:merging
# The a11y scan (quality: a11y-scan) of the pages E1 and E2 reach, as the person who sees them.
proxy member; QA_PROXY="$PROXY_URL" run A11Y:/tasks/__E1_LOGIN_TASK__; stop_proxy
proxy pl; QA_PROXY="$PROXY_URL" run A11Y:/stories/__E2_STORY__ A11Y:/tasks A11Y:/tasks/__E1_LOGIN_TASK__; stop_proxy
fixture handed
run E2:merging
fixture problem
run E2:merging
fixture done
run E2:done
cleanup; APP_PID=""; PROXY_PID=""; trap - EXIT
pid=$(lsof -ti "tcp:$PORT" 2>/dev/null | head -1)
echo "Left running: ${pid:+$pid $PORT}${pid:-none}"
exit $status
