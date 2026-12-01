#!/usr/bin/env bash
# QA checks for docs/stories/office-in-container.qa.md.
# Run: BASE_URL=https://<QA 허브> QA_SECRETS=<folder> bash qa/office-in-container.sh <scenario>...
#   QA_SECRETS: a folder outside the repository with <role>.pw (one line, mode 600) for the test members below.
#   Scenarios that read a test home take its paths from the environment (see each function). Without arguments it runs
#   the checks that need no test home: Q12 Q13.
# The script checks the QA Hub and the test Offices the runner set up: it never deploys a Hub or runs an install line.
set -u
BASE_URL="${BASE_URL:?set BASE_URL}"
QA_SECRETS="${QA_SECRETS:?set QA_SECRETS}"
failed=0
TMPQ=$(mktemp -d)
trap 'rm -rf "$TMPQ"' EXIT
email_of() { case "$1" in admin) echo qa-admin@example.test ;; pl) echo qa-pl@example.test ;; member2) echo qa-member2@example.test ;; esac; }

fetch() { curl -sS --max-time 15 -w '\n%{http_code}' "$BASE_URL$1"; }
# login <role>: a cookie jar signed in as that test member.
login() { local jar="$TMPQ/$1.jar"; [ -s "$jar.ok" ] && return 0
  curl -sS --max-time 15 -c "$jar" -b "$jar" -o /dev/null -H "Origin: $BASE_URL" --data-urlencode "email=$(email_of "$1")" \
    --data-urlencode "password@-" "$BASE_URL/login" < <(tr -d '\n' <"$QA_SECRETS/$1.pw") && echo ok >"$jar.ok"; }
# fetch_as <role> <path>: body, a newline and the status code.
fetch_as() { login "$1"; curl -sS --max-time 15 -b "$TMPQ/$1.jar" -c "$TMPQ/$1.jar" -w '\n%{http_code}' "$BASE_URL$2"; }
csrf_of() { grep -oE 'name="csrf" value="[^"]+"' | head -1 | sed -E 's/.*value="([^"]+)"/\1/'; }
# text of a page: tags removed, spaces squeezed (what a reader sees, in order).
plain() { perl -0pe 's/<(style|script)\b.*?<\/\1>//gs; s/<[^>]+>/ /g; s/&nbsp;/ /g; s/&amp;/&/g; s/&lt;/</g; s/&gt;/>/g; s/&quot;/"/g; s/&#39;/'"'"'/g; s/\s+/ /g'; }

# expect <id> <path> <status> <text that must appear>
expect() { local out code body; out=$(fetch "$2") || { echo "FAIL $1 $2: request failed"; failed=1; return; }
  code=${out##*$'\n'}; body=${out%$'\n'*}
  if [ "$code" != "$3" ]; then echo "FAIL $1 $2: status $code, expected $3"; failed=1
  elif ! grep -qF -- "$4" <<<"$body"; then echo "FAIL $1 $2: missing \"$4\""; failed=1
  else echo "PASS $1 $2: $(grep -oF -- "$4" <<<"$body" | head -1)"; fi; }
# reject <id> <path> <status> <text that must not appear>
reject() { local out code body; out=$(fetch "$2") || { echo "FAIL $1 $2: request failed"; failed=1; return; }
  code=${out##*$'\n'}; body=${out%$'\n'*}
  if [ "$code" != "$3" ]; then echo "FAIL $1 $2: status $code, expected $3"; failed=1
  elif grep -qF -- "$4" <<<"$body"; then echo "FAIL $1 $2: shows \"$4\""; failed=1
  else echo "PASS $1 $2: no \"$4\""; fi; }
# expect_as <id> <role> <path> <status> <text that must appear in the page text>
expect_as() { local out code body; out=$(fetch_as "$2" "$3") || { echo "FAIL $1 $3: request failed"; failed=1; return; }
  code=${out##*$'\n'}; body=$(printf '%s' "${out%$'\n'*}" | plain)
  if [ "$code" != "$4" ]; then echo "FAIL $1 $3: status $code, expected $4"; failed=1
  elif ! grep -qF -- "$5" <<<"$body"; then echo "FAIL $1 $3: missing \"$5\""; failed=1
  else echo "PASS $1 $3: $(grep -oF -- "$5" <<<"$body" | head -1)"; fi; }
# row_state <role> <check name>: "<pill> | <reason>" of that setup check on /mac.
row_state() { fetch_as "$1" /mac | ROW="$2" perl -0ne 'my $n=quotemeta($ENV{ROW}); if (/<li><p class="row"><b>$n<\/b><span class="pill [^"]*">([^<]*)<\/span><\/p>(.*?)<\/li>/s) { my ($p,$r)=($1,$2); $r=~s/<[^>]+>/ /g; $r=~s/\s+/ /g; $r=~s/^ | $//g; print "$p | $r\n" } else { print "(no row)\n" }'; }
# expect_row <id> <role> <check name> <pill> [text in its reason]
expect_row() { local s; s=$(row_state "$2" "$3")
  if [ "${s%% | *}" != "$4" ]; then echo "FAIL $1 /mac $3: \"$s\", expected $4"; failed=1
  elif [ -n "${5:-}" ] && ! grep -qF -- "$5" <<<"$s"; then echo "FAIL $1 /mac $3: \"$s\", missing \"$5\""; failed=1
  else echo "PASS $1 /mac $3: $s"; fi; }
# reject_row <id> <role> <check name>: that setup check does not pass (any pill but 통과).
reject_row() { local s; s=$(row_state "$2" "$3")
  if [ "${s%% | *}" = 통과 ] || [ "$s" = "(no row)" ]; then echo "FAIL $1 /mac $3: \"$s\", expected not 통과"; failed=1
  else echo "PASS $1 /mac $3: $s"; fi; }
# wait_row <id> <role> <check name> <pill> <seconds> [text]: polls every 10 s.
wait_row() { local end=$((SECONDS + $5)) s
  while :; do s=$(row_state "$2" "$3")
    if [ "${s%% | *}" = "$4" ] && { [ -z "${6:-}" ] || grep -qF -- "$6" <<<"$s"; }; then echo "PASS $1 /mac $3: $s"; return; fi
    [ $SECONDS -ge $end ] && { echo "FAIL $1 /mac $3: \"$s\" after $5 s, expected $4 ${6:-}"; failed=1; return; }
    sleep 10; done; }
# wait_text <id> <role> <path> <text> <seconds>: polls every 15 s until the page text shows it.
wait_text() { local end=$((SECONDS + $5)) out
  while :; do out=$(fetch_as "$2" "$3" | plain)
    if grep -qF -- "$4" <<<"$out"; then echo "PASS $1 $3: $(grep -oF -- "$4" <<<"$out" | head -1)"; return; fi
    [ $SECONDS -ge $end ] && { echo "FAIL $1 $3: no \"$4\" after $5 s"; failed=1; return; }
    sleep 15; done; }

# Mac API (docs/qa.md): every request carries the protocol header.
mac_api() { local path=$1 body=$2 auth=${3:-}
  curl -sS --max-time 15 -H 'X-Pazmo-Hub-Protocol: 4' -H 'Content-Type: application/json' -H "Origin: $BASE_URL" \
    ${auth:+-H "Authorization: Bearer $auth"} ${body:+--data "$body"} "$BASE_URL$path"; }
json() { node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const v=JSON.parse(s)[process.argv[1]];process.stdout.write(v==null?"":String(v))}catch{}})' "$1"; }
# pair_mac <role> <mac name>: pairs a test Mac for that member; sets MAC_TOKEN.
pair_mac() { local start dc uc page csrf tok
  start=$(mac_api /api/mac/start "{\"name\":\"$2\"}"); dc=$(json deviceCode <<<"$start"); uc=$(json userCode <<<"$start")
  [ -n "$dc" ] || { echo "FAIL pair $2: /api/mac/start answered $(head -c 200 <<<"$start")"; failed=1; return 1; }
  page=$(fetch_as "$1" "/mac/approve?code=$uc"); csrf=$(csrf_of <<<"$page")
  curl -sS --max-time 15 -b "$TMPQ/$1.jar" -c "$TMPQ/$1.jar" -o /dev/null -H "Origin: $BASE_URL" \
    --data-urlencode "csrf=$csrf" --data-urlencode "code=$uc" "$BASE_URL/mac/approve"
  tok=$(mac_api /api/mac/token "{\"deviceCode\":\"$dc\"}"); MAC_TOKEN=$(json macToken <<<"$tok")
  [ -n "$MAC_TOKEN" ] || { echo "FAIL pair $2: /api/mac/token answered state $(json state <<<"$tok")"; failed=1; return 1; }; }

q12() { expect_as Q12 member2 /mac 200 "curl -fsSL $BASE_URL/install.sh | sh"
  local out; out=$(fetch_as member2 /mac)
  if grep -qE '<button type="button" data-copy-target="[^"]+">복사</button>' <<<"$out"; then echo "PASS Q12 /mac: 복사 button"
  else echo "FAIL Q12 /mac: no 복사 button"; failed=1; fi; }

# Q13: member2 owns the repo named by QA_Q13_REPO (a Hub repo name) and has no Mac yet.
q13() { local repo="${QA_Q13_REPO:?set QA_Q13_REPO}" n rid
  for n in "Mac 연결됨" "Office 켜짐" "실행기 준비됨" "담당 레포 연결됨"; do expect_as Q13 member2 /mac 200 "$n"; done
  reject_row Q13 member2 "Mac 연결됨"
  pair_mac member2 "qa-q13-mac" || return
  expect_row Q13 member2 "Mac 연결됨" 통과
  reject_row Q13 member2 "담당 레포 연결됨"
  mac_api /api/mac/heartbeat '{"state":"idle","detail":null,"until":null}' "$MAC_TOKEN" >/dev/null
  expect_row Q13 member2 "Office 켜짐" 통과
  rid=$(mac_api /api/mac/repos "" "$MAC_TOKEN" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);const a=Array.isArray(j)?j:(j.repos||[]);const r=a.find(r=>r.name===process.argv[1]);process.stdout.write(r?String(r.id||r.repoId):"")})' "$repo")
  [ -n "$rid" ] || { echo "FAIL Q13 /api/mac/repos: no $repo"; failed=1; return; }
  mac_api /api/mac/link "{\"repoId\":\"$rid\"}" "$MAC_TOKEN" >/dev/null
  expect_row Q13 member2 "담당 레포 연결됨" 통과
  sleep 185
  reject_row Q13 member2 "Office 켜짐"; }

[ $# -eq 0 ] && set -- Q12 Q13
for s in "$@"; do case "$s" in
  Q12) q12 ;; Q13) q13 ;;
  *) echo "FAIL $s: unknown scenario"; failed=1 ;;
esac; done
exit $failed
