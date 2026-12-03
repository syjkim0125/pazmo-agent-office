#!/usr/bin/env bash
# Whole QA run of docs/stories/office-in-container.qa.md without a model: bash qa/office-in-container.run.sh [--serve]
#   Needs: `oc login --web` done by the person (the QA Hub `pazmo-hub-qa` is deployed from this branch), Node 24 at
#   /opt/homebrew/opt/node@24, Homebrew colima and docker, Chrome (Q17), and the files docs/qa.md names:
#   ~/.pazmo-probe/qa-hub-url, ~/.pazmo-probe/claude-token, ~/.pazmo-probe/gh-token, ~/.pazmo-probe/corp-ca.pem, and
#   QA_SECRETS=<folder outside the repo> with admin.pw, pl.pw, member2.pw (mode 600) of the QA Hub's test members.
#   It makes a fresh test home (QA_HOME, default /tmp/pq, refused when it exists) with its own Colima VM and the two
#   test images, runs the install line there (approving the pairing as the PL), then the script checks in order:
#   Q1, Q3, Q2+Q4+Q16 (one plan; the Hub switches to the other commit once the Office works on it), Q11, Q17, Q7 a..d.
#   On exit it deletes the test home's VM and folder and points the Hub back at commit A.
#   --serve: stops after the install line and the four setup checks, prints the Hub address and the test logins, and
#   keeps the test Office until Ctrl-C.
# Needs an agent: Q14 (sandbox Task record; the Task text per docs/qa.md H10 via qa-hub-data --spec-file), Q15, Q18
# (narrow), Q19 (states), Q20 (this Mac's claude in a working folder of the test repo with an approved test Story; it asks
# the PL before approving) with E10 (start `qa/office-in-container.sh E10` before the approval), E5h9 (remove the token
# file right after a runner check, start a plan and a Task at once), H6 (/me while the token is missing), E9h8:disconnect
# and E9h8:uninstall (after ~/.pazmo/bin/pazmo-office mac disconnect | uninstall in the test home, last); after
# disconnect: the install line again, then E9h8:reconnect, a plain test Task (qa-hub-data task --kind plain) with E9h8:task,
# then gh's hosts.yml removed in the volume and the container restarted for E9h8:gh-reason, the install line again and
# E9h8:reconnect once more (D35); Q11 over those outputs with QA_TASK_PATH.
# Needs a person: Q5, Q6, Q8, Q21.
set -u
ROOT=$(cd "$(dirname "$0")/.." && pwd)
SERVE=0
for a in "$@"; do case "$a" in --serve) SERVE=1 ;; *) echo "unknown option $a"; exit 2 ;; esac; done
PROBE="$HOME/.pazmo-probe"
QA_SECRETS="${QA_SECRETS:?set QA_SECRETS (folder with admin.pw, pl.pw, member2.pw)}"
for f in qa-hub-url claude-token gh-token corp-ca.pem; do [ -s "$PROBE/$f" ] || { echo "Not run: $PROBE/$f is missing (docs/qa.md)"; exit 2; }; done
oc whoami >/dev/null 2>&1 || { echo "Not run: needs a person: oc login --web"; exit 2; }
export PATH="/opt/homebrew/opt/node@24/bin:/opt/homebrew/bin:$PATH"
B=$(tr -d '\n' <"$PROBE/qa-hub-url"); export BASE_URL="$B" QA_SECRETS
export QA_HOME="${QA_HOME:-/tmp/pq}" QA_NAME=pazmo-qa QA_WAIT="${QA_WAIT:-900}"
[ -e "$QA_HOME" ] && { echo "Not run: $QA_HOME exists (a test home of an earlier run); delete it with its VM first"; exit 2; }
A=$(git -C "$ROOT" rev-parse HEAD); BC=$(git -C "$ROOT" rev-parse HEAD^); export QA_COMMIT_A=$A QA_COMMIT_B=$BC
RUN=$(mktemp -d "${TMPDIR:-/tmp}/oic-run.XXXXXX"); echo "run folder: $RUN"
failed=0; SAMPLER=""; SERVING=0
log() { echo "== $(date '+%T') $*"; }
check() { (cd "$ROOT" && bash qa/office-in-container.sh "$@") | tee -a "$RUN/checks.out"; [ "${PIPESTATUS[0]}" = 0 ] || failed=1; }
hub_commit() { oc set env deploy/pazmo-hub-qa "PAZMO_OFFICE_COMMIT=$1" >/dev/null && oc rollout status deploy/pazmo-hub-qa --timeout=300s >/dev/null
  until curl -s -o /dev/null -w '%{http_code}' "$B/" | grep -qE '200|302|401'; do sleep 2; done; log "Hub announces ${1:0:7}"; }
dk() { DOCKER_CONFIG="$RUN/docker" docker --host "unix://$QA_HOME/.colima/$QA_NAME/docker.sock" "$@"; }
cleanup() { [ -n "$SAMPLER" ] && kill "$SAMPLER" 2>/dev/null
  # --serve keeps the test Office only once it serves: a setup step that fails before that leaves nothing behind.
  if [ $SERVE = 0 ] || [ $SERVING = 0 ] || [ "${1:-}" = int ]; then
    HOME="$QA_HOME" colima delete -f -p "$QA_NAME" >/dev/null 2>&1
    if HOME="$QA_HOME" colima list 2>/dev/null | grep -q "^$QA_NAME "; then echo "Left running: Colima VM $QA_NAME of $QA_HOME"; fi
    rm -rf -- "$QA_HOME"; fi
  oc set env deploy/pazmo-hub-qa "PAZMO_OFFICE_COMMIT=$A" >/dev/null 2>&1; }
trap 'cleanup' EXIT; trap 'cleanup int; exit 130' INT TERM
mkdir -p "$RUN/docker" "$RUN/ps"
login() { curl -sS -c "$RUN/$1.jar" -b "$RUN/$1.jar" -o /dev/null -H "Origin: $B" --data-urlencode "email=$2" --data-urlencode "password@-" "$B/login" < <(tr -d '\n' <"$QA_SECRETS/$1.pw"); }
login pl qa-pl@example.test; login admin qa-admin@example.test
plain() { perl -0pe 's/<(style|script)\b.*?<\/\1>//gs; s/<[^>]+>/ /g; s/\s+/ /g'; }
# install <log> [VAR=value ...]: the install line in the test shell; approves the pairing code as the PL.
install_line() { local L=$1; shift; : >"$L"
  ( env HOME="$QA_HOME" PAZMO_QA_NAME=$QA_NAME PAZMO_QA_LAUNCHCTL="$ROOT/scripts/qa-fake-launchctl" PAZMO_QA_IMAGE_REPOSITORY=localhost:5000/pazmo-office \
      PAZMO_QA_CLAUDE_TOKEN_FILE="$PROBE/claude-token" PAZMO_QA_GH_TOKEN_FILE="$PROBE/gh-token" PAZMO_QA_UPDATE_RETRY_SECONDS=60 "$@" \
      sh -c "curl -fsSL $B/install.sh | sh" </dev/null >>"$L" 2>&1; echo $? >"$L.exit" ) & local pid=$! done=0 code page csrf
  while kill -0 $pid 2>/dev/null; do
    if [ $done = 0 ] && code=$(grep -oE '코드: [A-Z0-9]+-[0-9A-Z]+' "$L" | head -1 | sed 's/코드: //') && [ -n "$code" ]; then
      page=$(curl -sS -b "$RUN/pl.jar" -c "$RUN/pl.jar" "$B/mac/approve?code=$code"); csrf=$(grep -oE 'name="csrf" value="[^"]+"' <<<"$page" | head -1 | sed -E 's/.*value="([^"]+)"/\1/')
      curl -sS -b "$RUN/pl.jar" -c "$RUN/pl.jar" -o /dev/null -H "Origin: $B" --data-urlencode "csrf=$csrf" --data-urlencode "code=$code" "$B/mac/approve"; done=1; fi
    sleep 2; done; wait $pid; }
# start_plan <title> <intent>: a plan in the project "QA office-in-container" as the PL; prints its id.
start_plan() { local P page csrf
  P=$(curl -sS -b "$RUN/pl.jar" "$B/" | grep -oE 'href="/projects/[^"]+/new-story"' | head -1 | sed -E 's/href="\/projects\/([^/]+)\/new-story"/\1/')
  page=$(curl -sS -b "$RUN/pl.jar" -c "$RUN/pl.jar" "$B/projects/$P/new-story"); csrf=$(grep -oE 'name="csrf" value="[^"]+"' <<<"$page" | head -1 | sed -E 's/.*value="([^"]+)"/\1/')
  curl -sS -b "$RUN/pl.jar" -c "$RUN/pl.jar" -D - -o /dev/null -H "Origin: $B" --data-urlencode "csrf=$csrf" --data-urlencode "title=$1" \
    --data-urlencode "intent=$2" --data-urlencode risk=normal "$B/projects/$P/plans" | grep -i '^location' | tr -d '\r' | sed 's/.*\/plans\///'; }
runner_reason() { curl -sS -b "$RUN/pl.jar" "$B/mac" | plain | grep -q "$1"; }

log "Hub on commit A, test home $QA_HOME, images"
hub_commit "$A"
mkdir -p "$QA_HOME"; brew list --formula >"$RUN/formula.before"; brew list --cask >"$RUN/cask.before"
# The test home stands in for the Mac: its git gets this Mac's git author (D29), copied without printing the values.
for k in user.name user.email; do v=$(cd / && git config --get "$k" 2>/dev/null) && [ -n "$v" ] && HOME="$QA_HOME" git config --global -- "$k" "$v"; done
(cd "$ROOT" && node scripts/qa-office-images.mjs --home "$QA_HOME" --name $QA_NAME --ca "$PROBE/corp-ca.pem") >"$RUN/images.log" 2>&1
tail -1 "$RUN/images.log" | grep -q 'RESULT: OK' || { echo "Not run: test images: $(tail -1 "$RUN/images.log")"; exit 1; }
# Q11: command lines of the Mac and the test VM every second (a sampler slows the 2-CPU VM; it runs only for Q1 and Q2).
( while :; do ps -axo command >>"$RUN/ps/mac"; HOME="$QA_HOME" colima ssh -p $QA_NAME -- ps -eo args >>"$RUN/ps/vm" 2>/dev/null; sleep 1; done ) & SAMPLER=$!
log "Q1 install line"; install_line "$RUN/q1-install.log"
kill $SAMPLER 2>/dev/null; SAMPLER=""
QA_Q1_LOG="$RUN/q1-install.log" QA_Q1_EXIT=$(cat "$RUN/q1-install.log.exit") QA_BREW_BEFORE="$RUN" check Q1
if [ $SERVE = 1 ]; then SERVING=1; echo "Serving: $B (test Office of $QA_HOME). Logins: qa-pl@example.test, qa-admin@example.test (passwords in \$QA_SECRETS). Ctrl-C ends it."
  while :; do sleep 3600; done; fi
check Q17
log "Q3"; hub_commit "$BC"; check Q3
log "Q2, Q4, Q16"
( while :; do ps -axo command >>"$RUN/ps/mac2"; HOME="$QA_HOME" colima ssh -p $QA_NAME -- ps -eo args >>"$RUN/ps/vm2" 2>/dev/null; sleep 1; done ) & SAMPLER=$!
( end=$((SECONDS+600)); while [ $SECONDS -lt $end ]; do
    curl -sS -b "$RUN/admin.jar" "$B/team" | plain | grep -q 'QA 피엘 일하는 중' && { hub_commit "$A"; exit 0; }; sleep 2; done ) & SWITCH=$!
PLAN=$(start_plan "QA Q2 결제 안내 (run.sh)" "결제 쪽 안내를 좀 더 친절하게 하고 싶다. 어떤 안내가 좋을지는 아직 정하지 않았다.")
wait $SWITCH
# Q4 with this run's direction: the Office works on B, the Hub switched to A.
QA_PLAN_ID=$PLAN check Q4
QA_PLAN_ID=$PLAN check Q2 Q16
kill $SAMPLER 2>/dev/null; SAMPLER=""
QA_PLAN_ID=$PLAN QA_TOKEN_FILES="$PROBE/claude-token $PROBE/gh-token" \
  QA_LEAK_FILES="$RUN/q1-install.log $QA_HOME/launchctl.log $RUN/ps/mac $RUN/ps/vm $RUN/ps/mac2 $RUN/ps/vm2" check Q11
log "Q7 a..d"
q7() { local c=$1 plan
  until runner_reason "$2"; do sleep 10; done
  plan=$(start_plan "QA Q7$c (run.sh)" "README에 테스트 실행 방법 한 줄을 더하고 싶다. 어떤 문장이 좋을지는 아직 정하지 않았다.")
  QA_PLAN_ID=$plan check "Q7$c:broken"; shift 2; "$@"; QA_PLAN_ID=$plan check "Q7$c:taken"; }
dk rmi -f "localhost:5000/pazmo-office:$A" >/dev/null
q7 a "Office 이미지가 없습니다" install_line "$RUN/q7a-fix.log"
dk exec $QA_NAME rm /home/node/.pazmo-office/claude-oauth-token
q7 b "claude 토큰이 없거나" install_line "$RUN/q7b-fix.log"
dk exec $QA_NAME sh -c 'printf "sk-ant-oat01-qa-made-up-token\n" > /home/node/.pazmo-office/claude-oauth-token'
q7 c "claude 토큰이 없거나" install_line "$RUN/q7c-fix.log"
dk rm -f $QA_NAME >/dev/null; install_line "$RUN/q7d-break.log" PAZMO_QA_NO_COMPANY_CA=1
fix_d() { dk rm -f $QA_NAME >/dev/null; install_line "$RUN/q7d-fix.log"; }
q7 d "회사 인증서가 없어" fix_d
log "done"; exit $failed
