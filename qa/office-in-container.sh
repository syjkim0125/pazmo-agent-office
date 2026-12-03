#!/usr/bin/env bash
# QA checks for docs/stories/office-in-container.qa.md.
# Run: BASE_URL=https://<QA 허브> QA_SECRETS=<folder> bash qa/office-in-container.sh <scenario>...
#   QA_SECRETS: a folder outside the repository with <role>.pw (one line, mode 600) for the test members below.
#   Scenarios that read a test home take its paths from the environment (see each function). Without arguments it runs
#   the checks that need no test home: Q12 Q13. Others: Q1 Q2 Q3 Q4 Q5 Q6 Q9 Q10 Q11 Q16 Q17 Q20a Q20b, and Q7a..Q7d as
#   Q7<case>:broken (after the runner broke the Office and started a plan) then Q7<case>:fixed (after the shown fix).
#   Q17 scans through qa/office-in-container-proxy.mjs, which sends the member's session to the pinned axe CLI.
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
  # A Mac an earlier run left paired would make the first row pass before this pairing.
  revoke_macs member2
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
  reject_row Q13 member2 "Office 켜짐"
  revoke_macs member2; }
# revoke_macs <role>: removes that member's Macs on /mac (해제), so the next run starts from "no Mac" again.
revoke_macs() { local page csrf path
  page=$(fetch_as "$1" /mac); csrf=$(csrf_of <<<"$page")
  for path in $(grep -oE 'action="/macs/[^"]+/revoke"' <<<"$page" | sed -E 's/action="([^"]+)"/\1/'); do
    curl -sS --max-time 15 -b "$TMPQ/$1.jar" -c "$TMPQ/$1.jar" -o /dev/null -H "Origin: $BASE_URL" --data-urlencode "csrf=$csrf" "$BASE_URL$path"; done; }


# ---- Scenarios that read a test home --------------------------------------------------------------------------------
# Common environment: QA_HOME (test home, default /tmp/pq), QA_NAME (default pazmo-qa), QA_COMMIT_A, QA_COMMIT_B (40
# characters), QA_WAIT (seconds for "within minutes", default 900).
QA_HOME="${QA_HOME:-/tmp/pq}"; QA_NAME="${QA_NAME:-pazmo-qa}"; QA_WAIT="${QA_WAIT:-900}"
ROWS=("Mac 연결됨" "Office 켜짐" "실행기 준비됨" "담당 레포 연결됨")
# dk ...: docker of that test home's VM (never this Mac's own Office VM), with an empty client config.
dk() { mkdir -p "$TMPQ/docker"; DOCKER_CONFIG="$TMPQ/docker" docker --host "unix://$QA_HOME/.colima/$QA_NAME/docker.sock" "$@"; }
short() { printf '%s' "${1:0:7}"; }
# wait_absent <id> <role> <path> <text> <seconds>: the page text does not show it at any 15 s poll for that long.
hold_absent() { local end=$((SECONDS + $5)) out
  while :; do out=$(fetch_as "$2" "$3" | plain)
    if grep -qF -- "$4" <<<"$out"; then echo "FAIL $1 $3: shows \"$4\" within $5 s"; failed=1; return; fi
    [ $SECONDS -ge $end ] && { echo "PASS $1 $3: no \"$4\" for $5 s"; return; }
    sleep 15; done; }
# wait_row_not <id> <role> <check name> <seconds> <text>: polls until the check is not 통과 and its reason shows text.
wait_row_not() { local end=$((SECONDS + $4)) s
  while :; do s=$(row_state "$2" "$3")
    if [ "${s%% | *}" != 통과 ] && grep -qF -- "$5" <<<"$s"; then echo "PASS $1 /mac $3: $s"; return; fi
    [ $SECONDS -ge $end ] && { echo "FAIL $1 /mac $3: \"$s\" after $4 s, expected not 통과 with \"$5\""; failed=1; return; }
    sleep 10; done; }
four_rows_pass() { local n; for n in "${ROWS[@]}"; do wait_row "$1" pl "$n" 통과 "$QA_WAIT"; done; }
# ai_question <id> <plan id> <seconds>: the plan page shows its AI 질문 stage with the questions posted ("2/5단계 · AI
# 질문 질문 …"). The stage list always names every stage, and "2/5단계 · AI 질문 기획 대기" is a plan no Office has taken.
AIQ_MARK="단계 · AI 질문 질문"
ai_question() { local end=$((SECONDS + $3)) out
  while :; do out=$(fetch_as pl "/plans/$2" | plain)
    if grep -qF "$AIQ_MARK" <<<"$out"; then echo "PASS $1 /plans/$2: $(grep -oE "[0-9]+/[0-9]+$AIQ_MARK" <<<"$out" | head -1)"; return; fi
    [ $SECONDS -ge $end ] && { echo "FAIL $1 /plans/$2: not at AI 질문 after $3 s ($(grep -oE '[0-9]+/[0-9]+단계 · [^ ]+( [^ ]+)?' <<<"$out" | head -1))"; failed=1; return; }
    sleep 15; done; }

# Q1: QA_Q1_LOG (the install line's whole terminal output), QA_Q1_EXIT (its exit code), QA_BREW_BEFORE (folder with
# formula.before and cask.before: `brew list --formula` / `--cask` before the install line).
q1() { local log="${QA_Q1_LOG:?}" prev=0 n line added
  for n in "필요한 프로그램 설치" "Office 준비" "Claude 로그인" "GitHub 로그인" "내 Mac 연결"; do
    line=$(grep -nF -- "$n" "$log" | head -1 | cut -d: -f1)
    if [ -z "$line" ]; then echo "FAIL Q1 install: no step \"$n\""; failed=1
    elif [ "$line" -le "$prev" ]; then echo "FAIL Q1 install: step \"$n\" (line $line) out of order"; failed=1
    else echo "PASS Q1 install: step \"$n\" at line $line"; prev=$line; fi; done
  if [ "${QA_Q1_EXIT:?}" = 0 ]; then echo "PASS Q1 install: exit 0"; else echo "FAIL Q1 install: exit $QA_Q1_EXIT"; failed=1; fi
  added=$( { comm -13 "${QA_BREW_BEFORE:?}/formula.before" <(brew list --formula); comm -13 "$QA_BREW_BEFORE/cask.before" <(brew list --cask); } | grep -vxE 'colima|docker' | tr '\n' ' ')
  if [ -z "$added" ]; then echo "PASS Q1 brew: nothing new besides colima, docker"; else echo "FAIL Q1 brew: new $added"; failed=1; fi
  # D29: 내 Mac 연결 copies the test home's (the Mac's) git author into the Office's git; the values are never printed.
  line=$(grep -nF -- "Office의 커밋 작성자로 이 Mac의 git 이름과 이메일을 넣었습니다" "$log" | head -1 | cut -d: -f1)
  if [ -n "$line" ] && [ "$line" -gt "$prev" ]; then echo "PASS Q1 install: author copied in 내 Mac 연결 (line $line)"
  else echo "FAIL Q1 install: no \"Office의 커밋 작성자로 이 Mac의 git 이름과 이메일을 넣었습니다\" after 내 Mac 연결"; failed=1; fi
  local k mac office
  for k in user.name user.email; do mac=$(cd / && HOME="$QA_HOME" git config --get "$k" 2>/dev/null); office=$(dk exec "$QA_NAME" git config --global --get "$k" 2>/dev/null)
    if [ -z "$mac" ]; then echo "FAIL Q1 author: the test home has no git $k"; failed=1
    elif [ "$mac" != "$office" ]; then echo "FAIL Q1 author: the Office's git $k is not the Mac's"; failed=1
    elif grep -qF -- "$mac" "$log"; then echo "FAIL Q1 install: the terminal shows the Mac's git $k"; failed=1
    else echo "PASS Q1 author: the Office's git $k matches the Mac's and is not in the terminal"; fi; done
  four_rows_pass Q1; }

# Q2, Q16: QA_PLAN_ID (the plan started with POST /projects/<id>/plans).
q2() { ai_question Q2 "${QA_PLAN_ID:?}" "$QA_WAIT"; }
q16() { ai_question Q16 "${QA_PLAN_ID:?}" "$QA_WAIT"
  if dk logs "$QA_NAME" 2>&1 | grep -qiE 'apiKeySource'; then echo "FAIL Q16 docker logs: $(dk logs "$QA_NAME" 2>&1 | grep -iE 'apiKeySource' | head -1)"; failed=1
  else echo "PASS Q16 docker logs: no apiKeySource block"; fi; }

# Q3: the Hub announces QA_COMMIT_B; the Office was on A and idle.
q3() { local b; b=$(short "${QA_COMMIT_B:?}")
  wait_text Q3 pl /mac "Office $b · 허브와 같음" "${QA_Q3_WAIT:-3600}"
  expect_as Q3 admin /team 200 "Office $b · 허브와 같음"
  expect_row Q3 pl "Office 켜짐" 통과
  if dk inspect -f '{{.Config.Image}}' "$QA_NAME" 2>/dev/null | grep -qF "localhost:5000/pazmo-office:$QA_COMMIT_B"; then
    echo "PASS Q3 container image: localhost:5000/pazmo-office:$QA_COMMIT_B"
  else echo "FAIL Q3 container image: $(dk inspect -f '{{.Config.Image}}' "$QA_NAME" 2>&1)"; failed=1; fi
  if dk logs "$QA_NAME" 2>&1 | grep -F "Office $b" | grep -qF 켜짐; then echo "PASS Q3 docker logs: $(dk logs "$QA_NAME" 2>&1 | grep -F "Office $b" | grep -F 켜짐 | tail -1)"
  else echo "FAIL Q3 docker logs: no \"Office $b … 켜짐\" line"; failed=1; fi; }

# Q4: Q3 done (Office on B); the runner switched the Hub to QA_COMMIT_A while the Office works on QA_PLAN_ID.
q4() { local a b; a=$(short "${QA_COMMIT_A:?}"); b=$(short "${QA_COMMIT_B:?}")
  wait_text Q4 pl /mac "Office $b · 일이 끝나면 새 버전으로 바뀜" 300
  expect_as Q4 admin /team 200 "Office $b · 일이 끝나면 새 버전으로 바뀜"
  ai_question Q4 "${QA_PLAN_ID:?}" "$QA_WAIT"
  wait_text Q4 pl /mac "Office $a · 허브와 같음" "${QA_Q4_WAIT:-3600}"
  expect_as Q4 admin /team 200 "Office $a · 허브와 같음"; }

# Q7 broken/fixed per case a b c d: QA_PLAN_ID is the plan started after the Office was broken.
q7_text() { case "$1" in a) echo "Office 이미지가 없습니다." ;; b|c) echo "아직: claude 토큰이 없거나 만료됐습니다" ;; d) echo "아직: 회사 인증서가 없어 Claude에 연결하지 못합니다" ;; esac; }
q7_broken() { local id="Q7$1" cmd
  wait_row_not "$id" pl "실행기 준비됨" "$QA_WAIT" "$(q7_text "$1")"
  if [ "$1" = a ]; then expect_row "$id" pl "실행기 준비됨" "$(row_state pl "실행기 준비됨" | sed 's/ | .*//')" "curl -fsSL $BASE_URL/install.sh | sh"; fi
  cmd=$(fetch_as pl /mac | perl -0ne 'if (/<b>실행기 준비됨<\/b>.*?<\/li>/s) { my $r=$&; print "$2\n" while $r=~/<(code|pre)[^>]*>([^<]+)<\/\1>/g }' | head -1)
  if [ -n "$cmd" ]; then echo "PASS $id /mac 실행기 준비됨: command \"$cmd\""; else echo "FAIL $id /mac 실행기 준비됨: no command shown"; failed=1; fi
  hold_absent "$id" pl "/plans/${QA_PLAN_ID:?}" "$AIQ_MARK" "${QA_HOLD:-300}"; }
q7_fixed() { wait_row "Q7$1" pl "실행기 준비됨" 통과 "$QA_WAIT"; ai_question "Q7$1" "${QA_PLAN_ID:?}" "$QA_WAIT"; }
# plan_taken <id> <plan id> <seconds>: an Office took the plan and posted its step: the AI 질문 stage with the questions,
# or, when the AI had no question to ask, the 초안 확인 stage with the draft (both show only after an Office ran it).
plan_taken() { local end=$((SECONDS + $3)) out
  while :; do out=$(fetch_as pl "/plans/$2" | plain)
    if grep -qE "$AIQ_MARK|[0-9]+/[0-9]+단계 · 초안 확인 초안" <<<"$out"; then echo "PASS $1 /plans/$2: $(grep -oE "[0-9]+/[0-9]+단계 · (AI 질문 질문|초안 확인 초안)" <<<"$out" | head -1)"; return; fi
    [ $SECONDS -ge $end ] && { echo "FAIL $1 /plans/$2: not taken after $3 s ($(grep -oE '[0-9]+/[0-9]+단계 · [^ ]+( [^ ]+)?' <<<"$out" | head -1))"; failed=1; return; }
    sleep 15; done; }
# Q7<case>:taken: Q7<case>:fixed for a plan the AI may draft without asking first.
q7_taken() { wait_row "Q7$1" pl "실행기 준비됨" 통과 "$QA_WAIT"; plan_taken "Q7$1" "${QA_PLAN_ID:?}" "$QA_WAIT"; }

# Q9: the "자세한 이유" of a stopped plan (QA_PLAN_ID) or Task page (QA_TASK_PATH, e.g. /tasks/<id>): its last line is
# "Office <short commit>", the same commit as the Mac line on /mac.
q9() { local path stopped last mac end=$((SECONDS + QA_WAIT))
  if [ -n "${QA_TASK_PATH:-}" ]; then path=$QA_TASK_PATH; else path="/plans/${QA_PLAN_ID:?}"; fi
  while :; do last=$(fetch_as pl "$path" | perl -0ne 'if (/<summary>자세한 이유<\/summary>\s*<pre[^>]*>(.*?)<\/pre>/s) { my @l=grep { /\S/ } split /\n/, $1; print $l[-1] }')
    [ -n "$last" ] && break
    [ $SECONDS -ge $end ] && { echo "FAIL Q9 $path: no 자세한 이유 after $QA_WAIT s"; failed=1; return; }
    sleep 15; done
  mac=$(fetch_as pl /mac | plain | grep -oE 'Office [0-9a-f]{7} ·' | head -1 | sed 's/ ·$//')
  if [[ "$last" =~ ^Office\ [0-9a-f]{7}$ ]] && [ "$last" = "$mac" ]; then echo "PASS Q9 $path: 자세한 이유 last line \"$last\", /mac \"$mac\""
  else echo "FAIL Q9 $path: 자세한 이유 last line \"$last\", /mac \"$mac\""; failed=1; fi; }

# Q10: QA_HOME=/tmp/pq10 set up with the host hook, plugins, Docker config and tool shims; QA_PLAN_ID started after.
q10() { local f; four_rows_pass Q10; ai_question Q10 "${QA_PLAN_ID:?}" "$QA_WAIT"
  for f in host-hook-ran host-tool-ran; do
    if [ -e "$QA_HOME/$f" ]; then echo "FAIL Q10 $QA_HOME/$f: exists ($(tr '\n' ' ' <"$QA_HOME/$f"))"; failed=1
    else echo "PASS Q10 $QA_HOME/$f: absent"; fi; done; }

# Q5, Q6: QA_HOME=/tmp/pq5; QA_INSTALL_LOG (that install line's output); QA_MAC_NAME (the earlier Office's Mac name).
earlier_status() { node scripts/qa-earlier-office.mjs status --home "$QA_HOME" 2>&1; }
q6() { local log="${QA_INSTALL_LOG:?}" st
  if grep -qF "옛 Office가 일하는 중이라 옮기지 않았습니다. 일이 끝난 뒤 설치 한 줄을 다시 실행하세요" "$log"; then
    echo "PASS Q6 install: 옛 Office가 일하는 중이라 옮기지 않았습니다. 일이 끝난 뒤 설치 한 줄을 다시 실행하세요"
  else echo "FAIL Q6 install: no \"옛 Office가 일하는 중이라 옮기지 않았습니다…\""; failed=1; fi
  st=$(earlier_status); echo "INFO Q6 earlier status: $(tr '\n' ' ' <<<"$st" | cut -c1-400)"
  if grep -qE "${QA_EARLIER_RUNNING:-running|working|일하는 중}" <<<"$st"; then echo "PASS Q6 earlier Office: still running"
  else echo "FAIL Q6 earlier Office: not running"; failed=1; fi
  if grep -F bootout "$QA_HOME/launchctl.log" 2>/dev/null | grep -qF com.pazmo.office; then echo "FAIL Q6 launchctl.log: bootout of com.pazmo.office"; failed=1
  else echo "PASS Q6 launchctl.log: no bootout of com.pazmo.office"; fi
  if dk ps --format '{{.Names}}' 2>/dev/null | grep -qx "$QA_NAME"; then echo "FAIL Q6 test VM: $QA_NAME container running"; failed=1
  else echo "PASS Q6 test VM: no $QA_NAME container running"; fi; }
q5() { local log="${QA_INSTALL_LOG:?}" t st n
  for t in "이미 이 허브에 연결된 Mac입니다" "다시 짝짓지 않습니다"; do
    if grep -qF "$t" "$log"; then echo "PASS Q5 install: $t"; else echo "FAIL Q5 install: no \"$t\""; failed=1; fi; done
  st=$(earlier_status); echo "INFO Q5 earlier status: $(tr '\n' ' ' <<<"$st" | cut -c1-400)"
  if grep -qE "${QA_EARLIER_RUNNING:-running|working|일하는 중}" <<<"$st"; then echo "FAIL Q5 earlier Office: still running"; failed=1
  else echo "PASS Q5 earlier Office: no process"; fi
  if grep -F bootout "$QA_HOME/launchctl.log" 2>/dev/null | grep -qF com.pazmo.office; then echo "PASS Q5 launchctl.log: $(grep -F bootout "$QA_HOME/launchctl.log" | grep -F com.pazmo.office | head -1)"
  else echo "FAIL Q5 launchctl.log: no bootout of com.pazmo.office"; failed=1; fi
  n=$(fetch_as admin /team | plain | grep -oF -- "${QA_MAC_NAME:?}" | wc -l | tr -d ' ')
  if [ "$n" = 1 ]; then echo "PASS Q5 /team: one Mac $QA_MAC_NAME"; else echo "FAIL Q5 /team: $QA_MAC_NAME shown $n times"; failed=1; fi
  expect_row Q5 pl "Mac 연결됨" 통과 "$QA_MAC_NAME"
  four_rows_pass Q5; }

# Q11: QA_TOKEN_FILES (claude and gh token files), QA_LEAK_FILES (files to search: install output, docker logs, the
# auto-start log, launchctl.log, ps captures, the Hub data search result), QA_PLAN_ID and/or QA_TASK_PATH (pages read as the PL). Prints where a token shows,
# never the token.
q11() { local pats="$TMPQ/pats" f hit p
  : >"$pats"; for f in ${QA_TOKEN_FILES:?}; do t=$(tr -d '\n' <"$f"); printf '%s\n%s\n' "$t" "${t:0:12}" >>"$pats"; done
  [ -n "${QA_PLAN_ID:-}${QA_TASK_PATH:-}" ] || { echo "FAIL Q11: set QA_PLAN_ID or QA_TASK_PATH"; failed=1; return; }
  for p in /mac /team ${QA_PLAN_ID:+"/plans/$QA_PLAN_ID"} ${QA_TASK_PATH:+"$QA_TASK_PATH"}; do fetch_as pl "$p" >"$TMPQ/page$(tr / _ <<<"$p")"; done
  fetch_as admin /team >"$TMPQ/page_team_admin"
  dk logs "$QA_NAME" >"$TMPQ/docker.log" 2>&1
  for f in ${QA_LEAK_FILES:?} "$TMPQ/docker.log" "$TMPQ"/page_*; do
    [ -e "$f" ] || { echo "FAIL Q11 $f: missing"; failed=1; continue; }
    hit=$(grep -a -c -F -f "$pats" "$f")
    if [ "$hit" = 0 ]; then echo "PASS Q11 $(basename "$f"): no token"; else echo "FAIL Q11 $(basename "$f"): $hit lines with a token or its first 12 characters"; failed=1; fi
  done; }

# Q17: the pinned axe CLI on <path> as <role>, through qa/office-in-container-proxy.mjs (the member's session).
a11y() { local id=$1 role=$2 path=$3 major pf port pid out
  major=$("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --version 2>/dev/null | grep -oE '[0-9]+' | head -1)
  [ -n "$major" ] || { echo "SKIP $id $path: no Chrome"; return; }
  login "$role"; pf="$TMPQ/proxy.port"; rm -f "$pf"
  node --use-system-ca qa/office-in-container-proxy.mjs "$BASE_URL" "$TMPQ/$role.jar" "$pf" & pid=$!
  for _ in 1 2 3 4 5 6 7 8 9 10; do [ -s "$pf" ] && break; sleep 0.5; done
  port=$(cat "$pf" 2>/dev/null) || { echo "SKIP $id $path: proxy did not start"; kill $pid 2>/dev/null; return; }
  out=$(npx -y -p "chromedriver@$major" -p @axe-core/cli@4.14.0 -c "axe \"http://127.0.0.1:$port$path\" --chromedriver-path \"\$(command -v chromedriver)\" --tags wcag2a,wcag2aa,wcag21a,wcag21aa,wcag22aa --exit" 2>&1); local rc=$?
  kill $pid 2>/dev/null; wait $pid 2>/dev/null
  if [ $rc = 0 ] && grep -qF "0 violations found" <<<"$out"; then echo "PASS $id $path (${QA_STATE:-}): 0 violations found"
  elif grep -qiE 'violation' <<<"$out"; then echo "FAIL $id $path (${QA_STATE:-}): $(grep -oE 'Violation of "[^"]+" with [0-9]+ occurrences' <<<"$out" | tr '\n' ' ')"; failed=1
  else echo "SKIP $id $path: scan did not run: $(tail -2 <<<"$out" | tr '\n' ' ' | cut -c1-300)"; fi; }
q17() { a11y Q17 pl /mac; a11y Q17 admin /team; }

# Q20: the PL's Mac claude (`claude -p`) in a working folder of the test repo. QA_Q20A_LOG / QA_Q20B_LOG (its whole
# output), QA_Q20A_EXIT / QA_Q20B_EXIT (its exit code), QA_Q20A_TITLE (the uploaded Story's title), QA_Q20B_TITLE (the
# waiting Story's title), QA_Q20B_TEXT (the approved wording read on the Story board at that time).
# story_card <title> [<Story number>]: "<board stage> | <pill> | <story path>" of that Story's card on the Story board (the
# number tells apart Stories with the same title, such as the waiting Stories of earlier runs: QA_Q20A_NUMBER, QA_Q20B_NUMBER).
story_card() { fetch_as pl / | TITLE="$1" NUM="${2:-}" perl -0ne 'my $t=quotemeta($ENV{TITLE}); my $n=$ENV{NUM} ne "" ? $ENV{NUM} : "\\d+"; my $stage=""; my $found="";
  for my $part (split /(?=<div class="stage" data-stage=")/) { ($stage)=$part=~/^<div class="stage" data-stage="([^"]+)"/ or next;
    if ($part=~/<li class="scard[^"]*" data-story="$n">.*?<a class="stitle" href="([^"]+)">$t<\/a><p><span class="pill [^"]*">([^<]*)<\/span>/s) { $found="$stage | $2 | $1"; last } }
  print $found ne "" ? "$found\n" : "(no card)\n"'; }
q20_reply() { local id=$1 log=$2 code=$3 done_re=$4
  if [ "$code" = 0 ]; then echo "PASS $id claude: exit 0"; else echo "FAIL $id claude: exit $code"; failed=1; fi
  if grep -qE -- "$done_re" "$log"; then echo "PASS $id claude: $(grep -oE -- ".{0,30}($done_re).{0,20}" "$log" | head -1)"
  else echo "FAIL $id claude: no reply that it finished ($(tail -c 300 "$log" | tr '\n' ' '))"; failed=1; fi
  if grep -qE -- 'Office가 없|오류|Error:|실패했' "$log"; then echo "FAIL $id claude: $(grep -oE -- '.{0,40}(Office가 없|오류|Error:|실패했).{0,40}' "$log" | head -1)"; failed=1
  else echo "PASS $id claude: no error, no \"Office가 없다\""; fi; }
q20a() { local card path
  q20_reply Q20a "${QA_Q20A_LOG:?}" "${QA_Q20A_EXIT:?}" '올렸|올리기를 마쳤|업로드했|업로드(를|가)? ?(완료|마쳤)|올라갔'
  card=$(story_card "${QA_Q20A_TITLE:?}" "${QA_Q20A_NUMBER:-}")
  if [ "$card" = "(no card)" ]; then echo "FAIL Q20a Story board: no card \"$QA_Q20A_TITLE\""; failed=1; return; fi
  echo "PASS Q20a Story board: \"$QA_Q20A_TITLE\" ($card)"; path=${card##* | }
  expect_as Q20a pl "$path" 200 "$QA_Q20A_TITLE"; }
q20b() { local card path
  q20_reply Q20b "${QA_Q20B_LOG:?}" "${QA_Q20B_EXIT:?}" '승인했|승인을 마쳤|승인(이|을)? ?완료|승인되었|승인됐'
  card=$(story_card "${QA_Q20B_TITLE:?}" "${QA_Q20B_NUMBER:-}")
  if [ "$card" = "(no card)" ]; then echo "FAIL Q20b Story board: no card \"$QA_Q20B_TITLE\""; failed=1; return; fi
  if grep -qF -- "${QA_Q20B_TEXT:?}" <<<"$card"; then echo "PASS Q20b Story board: \"$QA_Q20B_TITLE\" ($card)"
  else echo "FAIL Q20b Story board: \"$QA_Q20B_TITLE\" ($card), expected \"$QA_Q20B_TEXT\""; failed=1; fi
  path=${card##* | }
  expect_as Q20b pl "$path" 200 "$QA_Q20B_TEXT"; }

# ---- Final-review corrections (H6, H8, H9, E10) ---------------------------------------------------------------------
# E5h9: the token file was removed at QA_REMOVED_AT (epoch seconds), and the plan QA_PLAN_ID (and the Task page
# QA_TASK_PATH, when set) started right after, before /mac said anything. QA_NEXT_CHECK (epoch seconds, optional): when
# the next scheduled runner check was due. /mac moves to the token text on a heartbeat (within 150 s) and neither is
# taken for QA_HOLD seconds (default 300).
e5_h9() { local s took
  wait_row_not E5h9 pl "실행기 준비됨" 150 "아직: claude 토큰이 없거나 만료됐습니다"
  took=$(( $(date +%s) - ${QA_REMOVED_AT:?} ))
  if [ -n "${QA_NEXT_CHECK:-}" ]; then
    if [ "$(date +%s)" -lt "$QA_NEXT_CHECK" ]; then echo "PASS E5h9 /mac: token text ${took} s after the removal, before the next runner check ($(( QA_NEXT_CHECK - $(date +%s) )) s left)"
    else echo "INFO E5h9 /mac: token text ${took} s after the removal, after the next runner check was due"; fi; fi
  if [ -n "${QA_TASK_PATH:-}" ]; then
    s=$(fetch_as pl "$QA_TASK_PATH" | grep -oE '<span class="pill[^"]*">[^<]*</span>' | head -1 | sed -E 's/<[^>]+>//g')
    if [ "$s" = "할 일" ]; then echo "PASS E5h9 $QA_TASK_PATH: not taken (할 일)"
    else echo "FAIL E5h9 $QA_TASK_PATH: \"$s\", expected 할 일 (not taken)"; failed=1; fi; fi
  hold_absent E5h9 pl "/plans/${QA_PLAN_ID:?}" "$AIQ_MARK" "${QA_HOLD:-300}"; }

# H6: while the PL's Mac rests because claude has no token, 내 일 (/me) says it in /mac's words and links 내 Mac 화면
# (QA_H6_PATH: another page that shows it, such as the page of a Task the PL's Office holds).
H6_HTML=('>Mac의 실행기가 준비되지 않아 쉬는 중입니다.<' '>claude 토큰이 없거나 만료됐습니다.<' '<a href="/mac">내 Mac 화면</a>에서 설치 명령을 복사해 Mac 터미널에서 다시 실행하세요.')
h6() { local page path="${QA_H6_PATH:-/me}" part ok=1; page=$(fetch_as pl "$path")
  for part in "${H6_HTML[@]}"; do grep -qF -- "$part" <<<"$page" || { ok=0; echo "FAIL H6 $path: missing \"$part\""; failed=1; }; done
  [ $ok = 1 ] && echo "PASS H6 $path: $(printf '%s ' "${H6_HTML[@]}" | plain | sed 's/^ *>//; s/< *>/ /g; s/<//')"
  if plain <<<"$page" | grep -qF "Mac 터미널에서 claude를 실행해"; then echo "FAIL H6 $path: still says to run claude in the Mac terminal"; failed=1
  else echo "PASS H6 $path: no \"Mac 터미널에서 claude를 실행해\""; fi; }

# E10: watches the Story board card QA_E10_NUMBER (title QA_E10_TITLE) until 완료 or QA_E10_WAIT seconds: after the
# approval it reads 머지 중 (never 승인 대기 again) and ends 완료. Start it before the approval; it prints each change.
e10() { local end=$((SECONDS + ${QA_E10_WAIT:-1800})) card last="" seen_merge=0 bad=0
  while :; do card=$(story_card "${QA_E10_TITLE:?}" "${QA_E10_NUMBER:?}"); card=${card% | *}
    if [ "$card" != "$last" ]; then echo "INFO E10 $(date +%T) card: $card"; last=$card; fi
    case "$card" in *" | 머지 중") seen_merge=1 ;; *" | 승인 대기") [ $seen_merge = 1 ] && bad=1 ;; esac
    if [[ "$card" == done* ]] || [[ "$card" == *" | 완료" ]]; then break; fi
    [ $SECONDS -ge $end ] && break; sleep 3; done
  if [ $seen_merge = 1 ] && [ $bad = 0 ]; then echo "PASS E10 Story board: #$QA_E10_NUMBER read 머지 중 after the approval"
  else echo "FAIL E10 Story board: #$QA_E10_NUMBER 머지 중 seen=$seen_merge, back to 승인 대기=$bad"; failed=1; fi
  if [[ "$card" == done* ]] || [[ "$card" == *" | 완료" ]]; then echo "PASS E10 Story board: #$QA_E10_NUMBER ended $card"
  else echo "FAIL E10 Story board: #$QA_E10_NUMBER is \"$card\" after ${QA_E10_WAIT:-1800} s"; failed=1; fi; }

# E9h8: the data volume after `~/.pazmo/bin/pazmo-office mac disconnect|uninstall` (QA_H8_LOG its output, QA_H8_EXIT its
# exit code, QA_H8_IMAGE an Office image on the test VM): no claude token, no gh login, no commit author; gh's
# credential helper stays. Never prints a value.
volume_state() { dk run --rm --entrypoint sh -v "$QA_NAME-data:/home/node" "${QA_H8_IMAGE:?}" -c '
  y() { if "$@" >/dev/null 2>&1; then printf yes; else printf no; fi; }
  printf "token=%s gh=%s name=%s email=%s helper=%s\n" "$(y test -e /home/node/.pazmo-office/claude-oauth-token)" "$(y test -e /home/node/.config/gh/hosts.yml)" \
    "$(y git config --file /home/node/.gitconfig --get user.name)" "$(y git config --file /home/node/.gitconfig --get user.email)" \
    "$(y git config --file /home/node/.gitconfig --get-regexp "^credential\\.")"' 2>&1; }
e9_h8() { local what=$1 st
  if [ "${QA_H8_EXIT:?}" = 0 ]; then echo "PASS E9h8 $what: exit 0"; else echo "FAIL E9h8 $what: exit $QA_H8_EXIT ($(tail -2 "${QA_H8_LOG:?}" | tr '\n' ' '))"; failed=1; fi
  if grep -qF "Office 데이터에서 claude와 GitHub 로그인, 커밋 작성자를 지웠습니다" "${QA_H8_LOG:?}"; then echo "PASS E9h8 $what: Office 데이터에서 claude와 GitHub 로그인, 커밋 작성자를 지웠습니다"
  else echo "FAIL E9h8 $what: no \"Office 데이터에서 claude와 GitHub 로그인, 커밋 작성자를 지웠습니다\""; failed=1; fi
  st=$(volume_state)
  if [ "$st" = "token=no gh=no name=no email=no helper=yes" ]; then echo "PASS E9h8 $what volume: $st"
  else echo "FAIL E9h8 $what volume: $st, expected token=no gh=no name=no email=no helper=yes"; failed=1; fi
  if [ "$what" = disconnect ]; then reject_row E9h8 pl "Mac 연결됨"; else expect_row E9h8 pl "Mac 연결됨" 통과; fi; }

# E9h8:reconnect (D35): the install line run again after `mac disconnect` (QA_H8_LOG its output, QA_H8_EXIT its exit
# code, QA_H8_SINCE when it started, epoch seconds, QA_H8_IMAGE, QA_H8_REPO the Office's registered project name as its
# log says it, e.g. pazmo-story-test-be). The team Office runs again before 내 Mac 연결, so the login to the member's
# repo host is what 내 Mac 연결 does next to it: the volume has a gh login, the claude token and the Mac's author again,
# four checks pass, the Office's last word on its repo since then is ready (a gh "not claiming yet" before
# that is shown as INFO), and nothing tells the person to run `gh auth login`. Never prints a value.
e9_reconnect() { local st k mac office logf="$TMPQ/office-since.log" end
  if [ "${QA_H8_EXIT:?}" = 0 ]; then echo "PASS E9h8 reconnect: exit 0"; else echo "FAIL E9h8 reconnect: exit $QA_H8_EXIT ($(tail -2 "${QA_H8_LOG:?}" | tr '\n' ' '))"; failed=1; fi
  for k in "GitHub(github.com) 로그인을 마쳤습니다" '"problems":[]' "Office의 커밋 작성자로 이 Mac의 git 이름과 이메일을 넣었습니다"; do
    if grep -qF -- "$k" "${QA_H8_LOG:?}"; then echo "PASS E9h8 reconnect: $k"; else echo "FAIL E9h8 reconnect: no \"$k\""; failed=1; fi; done
  for k in "gh auth login" "로그인이 되어 있지 않아"; do
    if grep -qF -- "$k" "$QA_H8_LOG"; then echo "FAIL E9h8 reconnect: the terminal says \"$k\""; failed=1; else echo "PASS E9h8 reconnect: no \"$k\" in the terminal"; fi; done
  st=$(volume_state)
  if [ "$st" = "token=yes gh=yes name=yes email=yes helper=yes" ]; then echo "PASS E9h8 reconnect volume: $st"
  else echo "FAIL E9h8 reconnect volume: $st, expected token=yes gh=yes name=yes email=yes helper=yes"; failed=1; fi
  if dk exec "$QA_NAME" gh auth status --hostname github.com >/dev/null 2>&1; then echo "PASS E9h8 reconnect: gh in the Office is logged in to github.com"
  else echo "FAIL E9h8 reconnect: gh in the Office is not logged in to github.com"; failed=1; fi
  for k in user.name user.email; do mac=$(cd / && HOME="$QA_HOME" git config --get "$k" 2>/dev/null); office=$(dk exec "$QA_NAME" git config --global --get "$k" 2>/dev/null)
    if [ -z "$mac" ] || [ "$mac" != "$office" ]; then echo "FAIL E9h8 reconnect author: the Office's git $k is not the Mac's"; failed=1
    else echo "PASS E9h8 reconnect author: the Office's git $k matches the Mac's"; fi; done
  four_rows_pass E9h8
  # The Office comes back at Office 준비, before 내 Mac 연결 logs gh in: it may say "not claiming yet" for its repo
  # first. What counts is its last word on the repo since QA_H8_SINCE: none (ready when it started) or "ready again".
  end=$((SECONDS + QA_WAIT))
  while :; do dk logs --since "${QA_H8_SINCE:?}" "$QA_NAME" >"$logf" 2>&1
    k=$(grep -F "team: ${QA_H8_REPO:?}: " "$logf" | tail -1)
    grep -q "team: Office [0-9a-f]* 켜짐" "$logf" && { [ -z "$k" ] || grep -qF ": ready" <<<"$k"; } && break
    [ $SECONDS -ge $end ] && break; sleep 15; done
  if ! grep -q "team: Office [0-9a-f]* 켜짐" "$logf"; then echo "FAIL E9h8 reconnect Office log: no \"team: Office <commit> 켜짐\" within $QA_WAIT s"; failed=1
  elif [ -z "$k" ]; then echo "PASS E9h8 reconnect Office log: the Office started with its repo ready (no \"not claiming yet\")"
  elif grep -qF ": ready" <<<"$k"; then echo "PASS E9h8 reconnect Office log: ${k#*team: }"
  else echo "FAIL E9h8 reconnect Office log: last word on the repo after $QA_WAIT s: ${k#*team: }"; failed=1; fi
  grep -F "not claiming yet: gh" "$logf" | while IFS= read -r k; do echo "INFO E9h8 reconnect Office log (before ready): ${k#*team: }" | cut -c1-260; done
  if grep -qF "gh auth login" "$logf"; then echo "FAIL E9h8 reconnect Office log: says \"gh auth login\""; failed=1; else echo "PASS E9h8 reconnect Office log: no \"gh auth login\""; fi
  if fetch_as pl /mac | plain | grep -qF "gh auth login"; then echo "FAIL E9h8 reconnect /mac: says \"gh auth login\""; failed=1; else echo "PASS E9h8 reconnect /mac: no \"gh auth login\""; fi; }

# E9h8:task: after E9h8:reconnect, the plain test Task QA_TASK_PATH (/tasks/<id>) of Story QA_TASK_STORY (number) and
# Task QA_TASK_NUMBER: the Office takes it and hands over its change (the Task reads 완료 within QA_TASK_WAIT, default
# 1800 s), and the Task's commit on feature/story-<N>/task-<M> of QA_TASK_REPO (owner/name) carries the Mac's git author.
# Reads GitHub with this Mac's gh; never prints the author.
e9_task() { local end=$((SECONDS + ${QA_TASK_WAIT:-1800})) s last="" br commits n e mn me
  while :; do s=$(fetch_as pl "${QA_TASK_PATH:?}" | grep -oE '<span class="pill[^"]*">[^<]*</span>' | head -1 | sed -E 's/<[^>]+>//g')
    [ "$s" != "$last" ] && { echo "INFO E9h8 $(date +%T) $QA_TASK_PATH: $s"; last=$s; }
    case "$s" in 완료|"멈춤(실패)"|취소됨) break ;; esac
    [ $SECONDS -ge $end ] && break; sleep 20; done
  if [ "$s" = 완료 ]; then echo "PASS E9h8 task $QA_TASK_PATH: 완료"; else echo "FAIL E9h8 task $QA_TASK_PATH: \"$s\", expected 완료"; failed=1; fi
  br="feature/story-${QA_TASK_STORY:?}/task-${QA_TASK_NUMBER:?}"
  commits=$(gh api "repos/${QA_TASK_REPO:?}/commits?sha=$br&per_page=5" --jq '.[] | [.commit.message, .commit.author.name, .commit.author.email] | @tsv' 2>/dev/null \
    | grep -F "Story #$QA_TASK_STORY Task #$QA_TASK_NUMBER" | head -1)
  mn=$(cd / && HOME="$QA_HOME" git config --get user.name); me=$(cd / && HOME="$QA_HOME" git config --get user.email)
  n=$(cut -f2 <<<"$commits"); e=$(cut -f3 <<<"$commits")
  if [ -z "$commits" ]; then echo "FAIL E9h8 task $br: no commit \"Story #$QA_TASK_STORY Task #$QA_TASK_NUMBER\""; failed=1
  elif [ "$n" = "$mn" ] && [ "$e" = "$me" ]; then echo "PASS E9h8 task $br: the Task's commit author matches the Mac's git author"
  else echo "FAIL E9h8 task $br: the Task's commit author does not match the Mac's git author"; failed=1; fi; }

# E9h8:gh-reason: the Office restarted at QA_H8_SINCE (epoch seconds) after its gh login was removed from the volume:
# the Office's log says its repo QA_H8_REPO is not claimed for gh and points to the install line from /mac, never to
# `gh auth login`.
GH_RERUN="허브의 내 Mac 화면(/mac)에서 설치 명령을 복사해 Mac 터미널에서 다시 실행하세요."
e9_gh_reason() { local logf="$TMPQ/office-gh.log" end=$((SECONDS + 300)) line
  while :; do dk logs --since "${QA_H8_SINCE:?}" "$QA_NAME" >"$logf" 2>&1
    grep -qF "team: ${QA_H8_REPO:?}: not claiming yet: gh" "$logf" && break
    [ $SECONDS -ge $end ] && break; sleep 10; done
  line=$(grep -F "team: $QA_H8_REPO: not claiming yet: gh" "$logf" | head -1)
  if [ -z "$line" ]; then echo "FAIL E9h8 gh-reason Office log: no \"team: $QA_H8_REPO: not claiming yet: gh\" within 300 s"; failed=1
  elif grep -qF -- "gh가 github.com에 로그인되어 있지 않습니다. $GH_RERUN" <<<"$line"; then echo "PASS E9h8 gh-reason Office log: ${line#*team: }"
  else echo "FAIL E9h8 gh-reason Office log: \"${line#*team: }\", expected \"gh가 github.com에 로그인되어 있지 않습니다. $GH_RERUN\""; failed=1; fi
  if grep -qF "gh auth login" "$logf"; then echo "FAIL E9h8 gh-reason Office log: says \"gh auth login\""; failed=1; else echo "PASS E9h8 gh-reason Office log: no \"gh auth login\""; fi
  if fetch_as pl /mac | plain | grep -qF "gh auth login"; then echo "FAIL E9h8 gh-reason /mac: says \"gh auth login\""; failed=1; else echo "PASS E9h8 gh-reason /mac: no \"gh auth login\""; fi; }

[ $# -eq 0 ] && set -- Q12 Q13
for s in "$@"; do case "$s" in
  Q1) q1 ;; Q2) q2 ;; Q3) q3 ;; Q4) q4 ;; Q5) q5 ;; Q6) q6 ;; Q10) q10 ;; Q11) q11 ;; Q12) q12 ;; Q13) q13 ;;
  Q9) q9 ;; Q16) q16 ;; Q17) q17 ;; Q20a) q20a ;; Q20b) q20b ;;
  Q7[abcd]:broken) q7_broken "${s:2:1}" ;; Q7[abcd]:fixed) q7_fixed "${s:2:1}" ;;
  A11Y:*:*) r=${s#A11Y:}; a11y "Q17" "${r%%:*}" "${r#*:}" ;;
  Q7[abcd]:taken) q7_taken "${s:2:1}" ;; E5h9) e5_h9 ;; H6) h6 ;; E10) e10 ;; E9h8:disconnect) e9_h8 disconnect ;; E9h8:uninstall) e9_h8 uninstall ;;
  E9h8:reconnect) e9_reconnect ;; E9h8:task) e9_task ;; E9h8:gh-reason) e9_gh_reason ;;
  *) echo "FAIL $s: unknown scenario"; failed=1 ;;
esac; done
exit $failed
