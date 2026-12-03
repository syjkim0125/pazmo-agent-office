#!/usr/bin/env bash
# QA checks for docs/stories/container-office-followups.md (the Hub part). Started by qa/container-office-followups.run.sh,
# which makes the test data on a router-mode Hub and runs one phase at a time:
#   BASE_URL=http://127.0.0.1:<port> QA_SESSIONS=<folder with session.pl, session.member> E1_STORY=… E1_LOGIN_TASK=…
#   E1_NOT_READY_TASK=… E2_STORY=… [QA_PROXY=http://127.0.0.1:<proxy port>] bash qa/container-office-followups.sh <phase>…
# Phases: E1, U:limit, U:billing, U:timeout, E5:hub, U:rest-runner, U:rest-limit, E2:before, E2:merging, E2:done,
#   A11Y:<path> (paths may name __E1_LOGIN_TASK__ or __E2_STORY__; scanned through QA_PROXY, as the role it signs in).
set -u
BASE_URL="${BASE_URL:?set BASE_URL}"
QA_SESSIONS="${QA_SESSIONS:?set QA_SESSIONS}"
failed=0
B=$(mktemp -d) || exit 1
trap 'rm -rf "${B:?}"' EXIT
# get <role> <path>: the page as that person sees it, in $B/body; its status in $CODE.
get() { CODE=$(curl -sS --max-time 15 -o "$B/body" -w '%{http_code}' -H "Host: hub.example.test" \
  -H "Cookie: pazmo_hub=$(cat "$QA_SESSIONS/session.$1")" "$BASE_URL$2") || CODE=ERR; }
plain() { perl -0pe 's/<(style|script)\b.*?<\/\1>//gs; s/<[^>]+>//g; s/&#(\d+);/chr($1)/ge; s/[ \t\r\n]+/ /g; s/^ | $//g' | perl -CS -pe ''; }
# The stopped Task's callout (its first <p>) on a Task page, as markup and as text.
callout() { perl -0ne 'print $1 if /<div class="callout"><p>(.*?)<\/p>/s' "$B/body"; }
pass() { echo "PASS $1: $2"; }
# On a FAIL the page is kept in QA_DUMP (a folder outside the repository) when it is set.
fail() { echo "FAIL $1: $2"; failed=1
  if [ -n "${QA_DUMP:-}" ] && [ -s "$B/body" ]; then cp "$B/body" "$QA_DUMP/fail-$(date +%s%N)-${1//[^A-Za-z0-9]/_}.html"; fi; }
# reason <id> <role> <path> <exact reason text> <link|nolink>
reason() { local id=$1 role=$2 path=$3 want=$4 link=$5 html text
  get "$role" "$path"; [ "$CODE" = 200 ] || { fail "$id" "$role $path: status $CODE"; return; }
  html=$(callout); text=$(plain <<<"$html")
  if [ "$text" != "$want" ]; then fail "$id" "$role $path: reason \"$text\", expected \"$want\""; return; fi
  if [ "$link" = link ]; then
    if grep -qF '<a href="/mac">내 Mac 화면</a>' <<<"$html"; then pass "$id" "$role $path: \"$text\" with 내 Mac 화면 → /mac"
    else fail "$id" "$role $path: 내 Mac 화면 is not a /mac link: $html"; fi
  elif grep -qF 'href="/mac"' <<<"$html"; then fail "$id" "$role $path: has a /mac link: $html"
  else pass "$id" "$role $path: \"$text\" (no /mac link)"; fi; }
# has <id> <role> <path> <text that must appear in the page's text>
has() { local text; get "$2" "$3"; text=$(plain <"$B/body")
  if [ "$CODE" != 200 ]; then fail "$1" "$2 $3: status $CODE"
  elif grep -qF -- "$4" <<<"$text"; then pass "$1" "$2 $3: \"$4\""
  else fail "$1" "$2 $3: missing \"$4\""; fi; }
# head_pill <id> <role> <want label> <want tone>: the pill in the Story page's head.
head_pill() { local got; get "$2" "/stories/$E2_STORY"
  got=$(perl -0ne 'print "$2|$1" if /<section class="head">.*?<\/h1><p><span class="pill ([a-z]+)">([^<]*)<\/span><\/p>/s' "$B/body")
  if [ "$got" = "$3|$4" ]; then pass "$1" "Story page head ($2): \"$3\" (pill $4)"; else fail "$1" "Story page head ($2): \"$got\", expected \"$3|$4\""; fi; }
# step <id> <role> <want>: the Story page's current step.
step() { local got; got=$(perl -0ne 'print $1 if /aria-current="step">([^<]*)</s' "$B/body")
  if [ "$got" = "$3" ]; then pass "$1" "Story page step ($2): \"$3\""; else fail "$1" "Story page step ($2): \"$got\", expected \"$3\""; fi; }
# lane_pill <id> <role> <want label> <want tone>: the Story's row on /tasks.
lane_pill() { local got; get "$2" /tasks
  got=$(perl -0ne 'print "$2|$1" if /<article class="lane" data-story="'"$E2_NUMBER"'"><div class="story">.*?<\/a><span class="pill ([a-z]+)">([^<]*)<\/span>/s' "$B/body")
  if [ "$got" = "$3|$4" ]; then pass "$1" "/tasks Story #$E2_NUMBER row ($2): \"$3\" (pill $4)"; else fail "$1" "/tasks Story #$E2_NUMBER row ($2): \"$got\", expected \"$3|$4\""; fi; }
# card <id> <role> <want word> <want column>: the Story's card on the Story board, its word and its column (Unchanged, D33).
card() { local got; get "$2" /
  got=$(perl -0ne 'while (/<div class="stage" data-stage="([a-z_0-9]+)">(.*?)<\/ul>/sg) { my ($k,$b)=($1,$2); print "$1|$k" if $b =~ /href="\/stories\/'"$E2_STORY"'">[^<]*<\/a><p><span class="pill [a-z]+">([^<]*)<\/span>/s }' "$B/body")
  if [ "$got" = "$3|$4" ]; then pass "$1" "Story board card ($2): \"$3\" in column $4"; else fail "$1" "Story board card ($2): \"$got\", expected \"$3|$4\""; fi; }
# to_check <id> <yes|no>: the PL's 확인할 것 on the Story board names E2's approval, and E2's project carries the 승인 대기
# chip (E1's project has stopped Tasks, so its chip is the stop one; the need chip can only be E2's).
to_check() { local item chip; get pl /
  item=$(plain <"$B/body" | grep -oF "모든 Task가 끝났습니다. Story 화면에서 결과를 확인하고 승인하세요." | wc -l | tr -d ' ')
  chip=$(grep -cF 'aria-label="승인 대기 있음"' "$B/body")
  if { [ "$2" = yes ] && [ "$item" -gt 0 ] && [ "$chip" -gt 0 ]; } || { [ "$2" = no ] && [ "$item" = 0 ] && [ "$chip" = 0 ]; }; then
    pass "$1" "PL's 확인할 것 and project chip: approval listed=$item, need chip=$chip (expected $2)"
  else fail "$1" "PL's 확인할 것 and project chip: approval listed=$item, need chip=$chip (expected $2)"; fi; }

LOGIN_MINE="Mac의 AI 로그인이 풀렸습니다. 내 Mac 화면에서 설치 명령을 복사해 Mac 터미널에서 다시 실행한 뒤 다시 시도하세요."
READY_MINE="Mac의 AI 실행기가 준비되지 않았습니다. 내 Mac 화면에서 설치 명령을 복사해 Mac 터미널에서 다시 실행한 뒤 다시 시도하세요."
# For anyone else: the first sentence, then who can retry (the PL may release it; another member is told the PL can).
others() { echo "$1 맡은 사람이 다시 시도할 수 있습니다. 오래 멈춰 있으면 $2풀 수 있습니다."; }

a11y() { local id=$1 path=$2 major out rc
  path=${path//__E1_LOGIN_TASK__/$E1_LOGIN_TASK}; path=${path//__E2_STORY__/$E2_STORY}
  [ -n "${QA_PROXY:-}" ] || { echo "SKIP $id $path: no QA_PROXY"; return; }
  major=$("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --version 2>/dev/null | grep -oE '[0-9]+' | head -1)
  [ -n "$major" ] || { echo "SKIP $id $path: no Chrome"; return; }
  out=$(npx -y -p "chromedriver@$major" -p @axe-core/cli@4.14.0 -c "axe \"$QA_PROXY$path\" --chromedriver-path \"\$(command -v chromedriver)\" --tags wcag2a,wcag2aa,wcag21a,wcag21aa,wcag22aa --exit" 2>&1); rc=$?
  if [ $rc = 0 ] && grep -qF "0 violations found" <<<"$out"; then echo "PASS $id $path: 0 violations found"
  elif grep -qiE 'violation' <<<"$out"; then echo "FAIL $id $path: $(grep -oE 'Violation of "[^"]+" with [0-9]+ occurrences' <<<"$out" | tr '\n' ' ')"; failed=1
  else echo "SKIP $id $path: scan did not run: $(tail -2 <<<"$out" | tr '\n' ' ' | cut -c1-300)"; fi; }

# The container Office part (run.sh --container) reads the QA Hub as the PL (QA_JAR, a curl cookie jar) and files the
# runner saved: QA_LOG (an Office log), QA_PROBES (<epoch> <pid> <command> of claude processes, one line a second).
qa_page() { CODE=$(curl -sS --max-time 20 -o "$B/body" -w '%{http_code}' -b "${QA_JAR:?}" "$BASE_URL$1") || CODE=ERR; }
NO_LINK_IN_CONTAINER="not claiming yet: no Hub link yet; 허브의 내 Mac 화면(/mac)에서 설치 명령을 복사해 Mac 터미널에서 다시 실행하세요."
# log_line <id> <file> <exact text after "team: <repo>: "> <text that must not appear>
log_line() { local hit
  hit=$(grep -E '^team: [^ ]+: not claiming yet: no Hub link yet' "$2" | head -1)
  if [ -z "$hit" ]; then fail "$1" "no \"no Hub link yet\" line in the Office log"
  elif [ "${hit#team: *: }" != "$3" ]; then fail "$1" "log line \"$hit\""
  elif [ -n "$4" ] && grep -qF -- "$4" "$2"; then fail "$1" "the log also says \"$4\""
  else pass "$1" "$hit"; fi; }
# probes <id> <from epoch> <to epoch>: claude probe starts in that window, at most one a minute.
probes() { local starts n gaps bad
  starts=$(awk '$3 ~ /claude/ { k=$2; if (!(k in l) || $1 - l[k] > 3) print $1; l[k]=$1 }' "${QA_PROBES:?}" | awk -v a="$2" -v b="$3" '$1>=a && $1<=b')
  n=$(grep -c . <<<"$starts"); gaps=$(awk 'NR>1 { printf "%ds ", $1-p } { p=$1 }' <<<"$starts")
  bad=$(awk 'NR>1 && $1-p < 60 { c++ } { p=$1 } END { print c+0 }' <<<"$starts")
  if [ "$bad" = 0 ] && [ "$n" -le $(( ($3 - $2) / 60 + 1 )) ]; then pass "$1" "$n probe starts in $(( $3 - $2 )) s, gaps ${gaps:-none}"
  else fail "$1" "$n probe starts in $(( $3 - $2 )) s, gaps $gaps"; fi; }
# runner_row <id> <text that must appear in /mac's 실행기 준비됨 row>
runner_row() { local row; qa_page /mac
  row=$(plain <"$B/body" | perl -CSD -Mutf8 -ne 'print "$1\n" if /(실행기 준비됨 ?(?:통과|아직|확인 중).*?)담당 레포/' | head -1)
  if grep -qF -- "$2" <<<"$row"; then pass "$1" "/mac: \"$row\""; else fail "$1" "/mac: \"$row\", expected \"$2\""; fi; }
# task_state <id> <task id> <state word> [<exact stopped reason>]: the Task page on the QA Hub, as its assignee (the PL).
task_state() { local got html text; qa_page "/tasks/$2"
  got=$(perl -0ne 'print $1 if /<\/h1>.*?<span class="pill [a-z]+">([^<]*)<\/span>/s' "$B/body")
  if [ "$got" != "$3" ]; then fail "$1" "Task $2: \"$got\", expected \"$3\""; return; fi
  if [ $# -lt 4 ]; then pass "$1" "Task $2: \"$got\""; return; fi
  html=$(callout); text=$(plain <<<"$html")
  if [ "$text" = "$4" ]; then pass "$1" "Task $2: \"$got\", \"$text\""; else fail "$1" "Task $2: reason \"$text\", expected \"$4\""; fi; }

for phase in "$@"; do
  case "$phase" in
    E1)
      reason E1 member "/tasks/$E1_LOGIN_TASK" "$LOGIN_MINE" link
      reason E1 pl "/tasks/$E1_LOGIN_TASK" "$(others "Mac의 AI 로그인이 풀렸습니다." "")" nolink
      reason E1 pl "/tasks/$E1_NOT_READY_TASK" "$READY_MINE" link
      reason E1 member "/tasks/$E1_NOT_READY_TASK" "$(others "Mac의 AI 실행기가 준비되지 않았습니다." "PL이 ")" nolink ;;
    U:limit) reason U:reasons member "/tasks/$E1_LOGIN_TASK" "AI 사용 한도가 6시간 안에 풀리지 않았습니다. 한도가 풀린 뒤 다시 시도하세요." nolink ;;
    U:billing) reason U:reasons member "/tasks/$E1_LOGIN_TASK" "AI 결제·크레딧 문제입니다. 결제를 확인한 뒤 다시 시도하세요." nolink ;;
    U:timeout) reason U:reasons member "/tasks/$E1_LOGIN_TASK" "90분 안에 끝나지 않았습니다. 메모로 범위를 좁혀 다시 시도하세요." nolink ;;
    E5:hub)
      reason E5 member "/tasks/$E1_LOGIN_TASK" "AI 구현이 한 번에 쓸 수 있는 시간(10분)을 넘겨 멈췄습니다. 메모로 범위를 좁혀 다시 시도하세요." nolink ;;
    U:rest-runner)
      has U:resting member "/tasks/$E1_LOGIN_TASK" "Mac의 실행기가 준비되지 않아 쉬는 중입니다."
      has U:resting member /me "Mac의 실행기가 준비되지 않아 쉬는 중입니다." ;;
    U:rest-limit)
      has U:resting member "/tasks/$E1_LOGIN_TASK" "AI 사용 한도라 쉬는 중입니다."
      has U:resting member /me "AI 사용 한도라 쉬는 중입니다." ;;
    E2:before)
      head_pill U:awaiting pl "승인 대기" need; lane_pill U:awaiting pl "승인 대기" need; card U:awaiting pl "승인 대기" awaiting_g4
      to_check U:awaiting yes ;;
    E2:merging)
      for r in pl member; do head_pill E2 "$r" "머지 중" run; step E2 "$r" "승인 대기"; lane_pill E2 "$r" "머지 중" run; card U:card "$r" "머지 중" awaiting_g4; done
      to_check U:card no ;;
    E2:done)
      for r in pl member; do head_pill E2 "$r" "완료" done; lane_pill E2 "$r" "완료" done; card U:card "$r" "완료" done; done ;;
    A11Y:*) a11y quality:a11y-scan "${phase#A11Y:}" ;;
    E4) log_line E4 "${QA_LOG:?}" "$NO_LINK_IN_CONTAINER" "hub-link --project" ;;
    U:outside) log_line U:outside "${QA_LOG:?}" "not claiming yet: no Hub link yet; connect it with pazmo-office hub-link --project ${QA_REPO:?}" "" ;;
    E3:probes) probes E3 "${QA_FROM:?}" "${QA_TO:?}" ;;
    E3:mac) runner_row E3 "아직: Claude에 연결하지 못합니다." ;;
    E3:back) runner_row E3 "통과" ;;
    E6:review) task_state E6 "${QA_TASK:?}" "진행 중(리뷰)" ;;
    E6:build) task_state E6 "${QA_TASK:?}" "진행 중(구현)" ;;
    E5:failed) task_state E5 "${QA_TASK:?}" "멈춤(실패)" "AI 구현이 한 번에 쓸 수 있는 시간(10분)을 넘겨 멈췄습니다. 메모로 범위를 좁혀 다시 시도하세요." ;;
    *) echo "unknown phase $phase"; failed=1 ;;
  esac
done
exit $failed
