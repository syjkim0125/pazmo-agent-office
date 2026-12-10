#!/usr/bin/env bash
# Whole QA run for docs/stories/repo-add-while-office-runs.md, no model needed. Run: bash qa/repo-add-while-office-runs.run.sh [--serve]
set -u
#   On the QA Hub (docs/qa.md "QA Hub (office-in-container)") and a test home with its own Colima VM and test images:
#   the test member (qa-member2@example.test) loses the test repo QA_REPO (default pazmo-story-test-fe, a repo no QA
#   project uses, so the member's Office takes no Task), runs the install line (an Office with no repo), and once that
#   Office runs and its runner is ready, the admin makes the member an owner of QA_REPO again. The Office's own repo check
#   (every 5 minutes) restarts it with `mac restart`, which clones and registers the repo while the container's keeper
#   looks every 5 s whether the Office is off; then qa/repo-add-while-office-runs.sh checks E1 and E2.
#   Needs: `oc login --web` done by the person; ~/.pazmo-probe/{qa-hub-url,claude-token,gh-token,corp-ca.pem};
#   QA_SECRETS (default ~/.pazmo-probe/qa-secrets) with admin.pw and m2.pw (or member2.pw), mode 600; Homebrew colima
#   and docker; Node 24. It announces this commit as the Office commit on the QA Hub (and puts the earlier value back at
#   the end), makes the test home QA_HOME (default /tmp/pq; refused when it exists) and deletes it with its VM at the
#   end, and leaves the member an owner of QA_REPO when it was one before. About 30 to 40 minutes; real claude calls:
#   the runner check of each start.
#   --serve: stops after the checks and keeps the test Office until Ctrl-C (logins: qa-admin@example.test and
#   qa-member2@example.test, passwords in $QA_SECRETS).
# Needs an agent: none
cd "$(git rev-parse --show-toplevel)" || exit 1
ROOT=$(pwd)
T=$(mktemp -d) || exit 1
export PATH="/opt/homebrew/opt/node@24/bin:/opt/homebrew/bin:$PATH"
PROBE="$HOME/.pazmo-probe"
QA_SECRETS="${QA_SECRETS:-$PROBE/qa-secrets}"
QA_HOME="${QA_HOME:-/tmp/pq}"; QA_NAME=pazmo-qa; QA_REPO="${QA_REPO:-pazmo-story-test-fe}"
MEMBER_EMAIL=qa-member2@example.test; MEMBER_LABEL="QA 팀원"
M_PW="$QA_SECRETS/m2.pw"; [ -s "$M_PW" ] || M_PW="$QA_SECRETS/member2.pw"
HB=""; ORIG_COMMIT=""; REPO_ID=""; MEMBER_ID=""; WAS_OWNER=0; MADE_HOME=0; status=0
log() { echo "== $(date '+%T') $*"; }
dk() { DOCKER_CONFIG="$T/docker" docker --host "unix://$QA_HOME/.colima/$QA_NAME/docker.sock" "$@"; }
csrf_of() { grep -oE 'name="csrf" value="[^"]+"' | head -1 | sed -E 's/.*value="([^"]+)"/\1/'; }
plain() { perl -0pe 's/<(style|script)\b.*?<\/\1>//gs; s/<[^>]+>//g'; }
post() { local jar=$1 path=$2 cs; shift 2; cs=$(curl -sS -b "$T/$jar.jar" "$HB/repos" | csrf_of)
  curl -sS -b "$T/$jar.jar" -c "$T/$jar.jar" -o /dev/null -w '%{http_code}' -H "Origin: $HB" --data-urlencode "csrf=$cs" "$@" "$HB$path"; }
owner_now() { curl -sS -b "$T/admin.jar" "$HB/repos" | grep -qF "action=\"/repos/$REPO_ID/owners/$MEMBER_ID/remove\""; }
add_owner() { post admin "/repos/$REPO_ID/owners" --data-urlencode "member=$MEMBER_ID" >/dev/null; }
hub_commit() { oc set env deploy/pazmo-hub-qa "PAZMO_OFFICE_COMMIT=$1" >/dev/null && oc rollout status deploy/pazmo-hub-qa --timeout=300s >/dev/null
  until curl -s -o /dev/null -w '%{http_code}' "$HB/" | grep -qE '200|302|401'; do sleep 2; done; }
cleanup() {
  if [ "$MADE_HOME" = 1 ]; then
    HOME="$QA_HOME" colima delete -f -p "$QA_NAME" >/dev/null 2>&1
    if HOME="$QA_HOME" colima list 2>/dev/null | grep -q "^$QA_NAME "; then echo "Left running: Colima VM $QA_NAME of $QA_HOME"; fi
    rm -rf -- "${QA_HOME:?}"; MADE_HOME=0
  fi
  if [ "$WAS_OWNER" = 1 ] && [ -n "$MEMBER_ID" ] && ! owner_now; then add_owner; owner_now || echo "Left: $MEMBER_EMAIL is no longer an owner of $QA_REPO on the QA Hub"; fi
  if [ -n "$ORIG_COMMIT" ]; then hub_commit "$ORIG_COMMIT" || echo "Left: the QA Hub announces $(git rev-parse --short HEAD), not ${ORIG_COMMIT:0:7}"; ORIG_COMMIT=""; fi
  rm -rf "${T:?}"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

for f in qa-hub-url claude-token gh-token corp-ca.pem; do [ -s "$PROBE/$f" ] || { echo "Not run: $PROBE/$f is missing (docs/qa.md)"; exit 2; }; done
[ -s "$QA_SECRETS/admin.pw" ] && [ -s "$M_PW" ] || { echo "Not run: $QA_SECRETS needs admin.pw and m2.pw (docs/qa.md: recover-admin when they are gone)"; exit 2; }
oc whoami >/dev/null 2>&1 || { echo "Not run: needs a person: oc login --web"; exit 2; }
[ -e "$QA_HOME" ] && { echo "Not run: $QA_HOME exists (a test home of an earlier run); delete it with its VM first"; exit 2; }
HB=$(tr -d '\n' <"$PROBE/qa-hub-url"); A=$(git rev-parse HEAD)
mkdir -p "$T/docker"
login() { curl -sS -c "$T/$1.jar" -b "$T/$1.jar" -o /dev/null -H "Origin: $HB" --data-urlencode "email=$2" --data-urlencode "password@-" "$HB/login" <"$3"
  curl -sS -b "$T/$1.jar" -o /dev/null -w '%{http_code}' "$HB/account" | grep -q 200; }
login admin qa-admin@example.test <(tr -d '\n' <"$QA_SECRETS/admin.pw") || { echo "Not run: the QA Hub's admin cannot sign in (docs/qa.md: recover-admin)"; exit 2; }
login member "$MEMBER_EMAIL" <(tr -d '\n' <"$M_PW") || { echo "Not run: $MEMBER_EMAIL cannot sign in (the admin mints a password-reset link, docs/qa.md)"; exit 2; }

# The repo and the member, from the admin's /repos page: the repo's own block (its name up to the next repo's), and the
# member's id from that block's remove button or add list.
curl -sS -b "$T/admin.jar" "$HB/repos" >"$T/repos.html"
REPO_ID=$(perl -0ne 'print $1 if /\Q'"$QA_REPO"'\E<.*?action="\/repos\/([0-9a-f-]{36})\/owners"/s' "$T/repos.html")
[ -n "$REPO_ID" ] || { echo "Not run: no repo $QA_REPO on the QA Hub"; exit 2; }
MEMBER_ID=$(perl -0ne 'print "$1\n" while /owners\/([0-9a-f-]{36})\/remove">(?:(?!<\/form>).)*?빼기: \Q'"$MEMBER_LABEL"'\E</sg; print "$1\n" while /<option value="([0-9a-f-]{36})">\Q'"$MEMBER_LABEL"'\E</g' "$T/repos.html" | head -1)
[ -n "$MEMBER_ID" ] || { echo "Not run: no member $MEMBER_LABEL on the QA Hub's /repos"; exit 2; }
if owner_now; then WAS_OWNER=1; log "$MEMBER_LABEL is an owner of $QA_REPO: removed for the run (put back by the run)"
  post admin "/repos/$REPO_ID/owners/$MEMBER_ID/remove" >/dev/null; owner_now && { echo "Not run: could not remove $MEMBER_LABEL from $QA_REPO"; exit 2; }; fi

log "QA Hub announces this commit ${A:0:7}"
ORIG_COMMIT=$(oc get deploy pazmo-hub-qa -o jsonpath='{.spec.template.spec.containers[0].env[?(@.name=="PAZMO_OFFICE_COMMIT")].value}')
[ "$ORIG_COMMIT" = "$A" ] && ORIG_COMMIT="" || hub_commit "$A"

log "test home $QA_HOME: its VM and the test images"
mkdir -p "$QA_HOME"; MADE_HOME=1
for k in user.name user.email; do v=$(cd / && git config --get "$k" 2>/dev/null) && [ -n "$v" ] && HOME="$QA_HOME" git config --global -- "$k" "$v"; done
node scripts/qa-office-images.mjs --home "$QA_HOME" --name $QA_NAME --ca "$PROBE/corp-ca.pem" >"$T/images.log" 2>&1
tail -1 "$T/images.log" | grep -q 'RESULT: OK' || { echo "Not run: test images: $(tail -1 "$T/images.log")"; exit 2; }

log "install line as $MEMBER_LABEL (no repo)"
L="$T/install.log"; : >"$L"
( env HOME="$QA_HOME" PAZMO_QA_NAME=$QA_NAME PAZMO_QA_LAUNCHCTL="$ROOT/scripts/qa-fake-launchctl" PAZMO_QA_IMAGE_REPOSITORY=localhost:5000/pazmo-office \
    PAZMO_QA_CLAUDE_TOKEN_FILE="$PROBE/claude-token" PAZMO_QA_GH_TOKEN_FILE="$PROBE/gh-token" \
    sh -c "curl -fsSL $HB/install.sh | sh" </dev/null >>"$L" 2>&1; echo $? >"$L.exit" ) & pid=$!
approved=0
while kill -0 $pid 2>/dev/null; do
  if [ $approved = 0 ] && code=$(grep -oE '코드: [A-Z0-9]+-[0-9A-Z]+' "$L" | head -1 | sed 's/코드: //') && [ -n "$code" ]; then
    cs=$(curl -sS -b "$T/member.jar" -c "$T/member.jar" "$HB/mac/approve?code=$code" | csrf_of)
    curl -sS -b "$T/member.jar" -c "$T/member.jar" -o /dev/null -H "Origin: $HB" --data-urlencode "csrf=$cs" --data-urlencode "code=$code" "$HB/mac/approve"; approved=1; fi
  sleep 2; done; wait $pid
[ "$(cat "$L.exit")" = 0 ] || { echo "Not run: install line: $(tail -3 "$L" | tr '\n' ' ')"; exit 2; }
mac_row() { curl -sS -b "$T/member.jar" "$HB/mac" | plain | grep -qF "$1통과"; }
for _ in $(seq 1 60); do mac_row "Office 켜짐" && mac_row "실행기 준비됨" && break; sleep 10; done
mac_row "Office 켜짐" && mac_row "실행기 준비됨" || { echo "Not run: the test Office is not on with a ready runner"; exit 2; }
R=/home/node/.local/share/pazmo-agent-office
dk exec $QA_NAME test -f "$R/team/office.log" || { echo "Not run: no team data folder $R in the container"; exit 2; }
echo "  repos before: $(dk exec $QA_NAME sh -c "ls $R/repos 2>/dev/null" | tr '\n' ' ')"
# The Mac of the plan (moved from the earlier way, or with a repo on the same host) has gh logged in to the repo's host;
# an install with no repo logs gh in to no host (its sync then says "gh 로그인이 필요합니다"), so the test logs it in
# here, with the test gh token on standard input.
dk exec -i $QA_NAME gh auth login --hostname github.com --with-token <"$PROBE/gh-token" \
  && dk exec $QA_NAME gh auth status --hostname github.com >/dev/null 2>&1 || { echo "Not run: gh login in the container failed"; exit 2; }

# A slow network for the Office container (QA_SLOW_MS each way on the VM's link to it, default 500; 0: none) makes the
# clone of the restart's sync take longer than the keeper's 5 s look, the window of the incident.
SLOW="${QA_SLOW_MS:-500}"; SLOWED=""
vm() { HOME="$QA_HOME" colima ssh -p "$QA_NAME" -- "$@"; }
if [ "$SLOW" != 0 ]; then
  IP=$(dk inspect $QA_NAME --format '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}')
  DEV=$(vm ip route get "$IP" 2>/dev/null | grep -oE 'dev [^ ]+' | head -1 | cut -d' ' -f2)
  if [ -n "$DEV" ] && vm sudo tc qdisc add dev "$DEV" root netem delay "${SLOW}ms" 2>"$T/tc.err"; then SLOWED=$DEV; echo "  network to the Office container slowed by ${SLOW} ms ($DEV)"
  else echo "  note: could not slow the network ($(head -1 "$T/tc.err" 2>/dev/null)); the race window is as it comes"; fi
fi

log "the admin makes $MEMBER_LABEL an owner of $QA_REPO"
SINCE=$(date -u +%Y-%m-%dT%H:%M:%SZ)
OFF=$(dk exec $QA_NAME sh -c "if [ -f $R/team/launchd.log ]; then wc -c < $R/team/launchd.log; else echo 0; fi" | tr -d ' \r')
add_owner; owner_now || { echo "Not run: could not add $MEMBER_LABEL to $QA_REPO"; exit 2; }
snap() { dk logs --since "$SINCE" $QA_NAME >"$T/docker.log" 2>&1; dk exec $QA_NAME sh -c "tail -c +$((OFF + 1)) $R/team/launchd.log 2>/dev/null" >"$T/launchd.log"; }
# Until the sync registered the repo or failed (TEAM_RUNNING, or the 60-minute hold), at most 15 minutes.
for _ in $(seq 1 90); do snap
  cat "$T/docker.log" "$T/launchd.log" | grep -qE "$QA_REPO: (팀 Office에 등록했습니다|팀 Office에 등록하지 못했습니다)|맞추지 못했습니다" && break; sleep 10; done
[ -n "$SLOWED" ] && vm sudo tc qdisc del dev "$SLOWED" root
# The Mac's link of the repo reaches /mac with the next heartbeat (60 s).
for _ in $(seq 1 24); do mac_row "담당 레포 연결됨" && break; sleep 10; done
sleep 30; snap
echo "  docker logs since the add:"; grep -E "team:|맞추기|clone|등록|Office를|켜지 못|TEAM_RUNNING|로그인" "$T/docker.log" | cut -c1-220 | sed 's/^/    /'
# Whether the keeper's start met the restart's sync under way (the wait this Story adds), or took the lock first.
grep -q "담당 repo 맞추기가 이미 진행 중이라" "$T/docker.log" && echo "  the keeper's start found the restart's sync under way and waited for it" \
  || echo "  the keeper's start did not meet a sync under way"
echo "  launchd.log since the add:"; cut -c1-220 "$T/launchd.log" | sed 's/^/    /'
echo "  repos after: $(dk exec $QA_NAME sh -c "ls $R/repos 2>/dev/null" | tr '\n' ' ')"
BASE_URL="$HB" QA_JAR="$T/member.jar" QA_LOG="$T/docker.log" QA_LAUNCHD="$T/launchd.log" QA_REPO="$QA_REPO" bash qa/repo-add-while-office-runs.sh E1 E2 | sed "s#$HB#<QA Hub>#g"
[ "${PIPESTATUS[0]}" = 0 ] || status=1
if [ "${1:-}" = "--serve" ]; then echo "Serving <QA Hub> with the test Office of $QA_HOME. Logins: qa-admin@example.test, $MEMBER_EMAIL (passwords in \$QA_SECRETS). Ctrl-C ends it."
  while :; do sleep 3600; done; fi
cleanup; trap - EXIT
echo "Left running: none"
exit $status
