#!/usr/bin/env bash
# QA checks for docs/stories/executor-mac-state.md (E1, E2). Run through qa/executor-mac-state.run.sh, which starts the
# Hub and makes the test data, or by hand with:
#   BASE_URL=https://127.0.0.1:<port> HUB_CA=<the Hub's ca.pem> QA_STATE=<the run's state folder> QA_PHASE=early|late
#   bash qa/executor-mac-state.sh
# early: QA 둘's and the PL's Macs are on. late: both are off (no heartbeat for more than MAC_OFFLINE_MS); QA 셋 (idle)
# and QA 넷 (working) are on in both; QA 하나 has no Mac.
set -u
BASE_URL="${BASE_URL:?set BASE_URL}"
HUB_CA="${HUB_CA:?set HUB_CA}"
QA_STATE="${QA_STATE:?set QA_STATE}"
PHASE="${QA_PHASE:?set QA_PHASE to early or late}"
failed=0
PL=$(cat "$QA_STATE/session.pl")
MEMBER=$(cat "$QA_STATE/session.member")
TEAM=$(cat "$QA_STATE/plan.team")
DIRECT=$(cat "$QA_STATE/plan.direct")
pass() { echo "PASS $1: $2"; }
fail() { echo "FAIL $1: $2"; failed=1; }
# has <id> <what> <text> <needle>: the needle must appear in the text.
has() { if grep -qF -- "$4" <<<"$3"; then pass "$1" "$2 shows \"$4\""; else fail "$1" "$2 is missing \"$4\" (it reads: $(cut -c1-300 <<<"$3"))"; fi; }
# lacks <id> <what> <text> <needle>: the needle must not appear in the text.
lacks() { if grep -qF -- "$4" <<<"$3"; then fail "$1" "$2 shows \"$4\" (it reads: $(cut -c1-300 <<<"$3"))"; else pass "$1" "$2 has no \"$4\""; fi; }
# matches <id> <what> <text> <perl regex>: the regex must match the text; prints what matched.
matches() { local m; m=$(perl -CSD -Mutf8 -ne "print \"\$&\n\" if /$4/" <<<"$3" | head -1)
  if [ -n "$m" ]; then pass "$1" "$2 shows \"$m\""; else fail "$1" "$2 has no match for /$4/ (it reads: $(cut -c1-300 <<<"$3"))"; fi; }
# page <session> <path>: a member's view of a Hub page, the status on the last line.
page() { curl -sS --max-time 15 --cacert "$HUB_CA" -H "Cookie: pazmo_hub=$1" -w '\n%{http_code}' "$BASE_URL$2"; }
# text <html>: the words without tags, entities decoded (what the member reads).
text() { perl -0pe 's/<[^>]+>/ /g; s/&quot;/"/g; s/&#39;/\x27/g; s/&lt;/</g; s/&gt;/>/g; s/&amp;/&/g; s/\s+/ /g' <<<"$1"; }
# row <html> <repo>: the words of that repo's box in the 레포 나누기 section (the PL's form row, or a member's list item).
row() { text "$(perl -0ne 'print $1 if m{(<fieldset class="splitrow"><legend>\Q'"$2"'\E</legend>.*?</fieldset>|<li><p><b>\Q'"$2"'\E</b>.*?</li>)}s' <<<"$1")"; }
get() { local out; out=$(page "$1" "$2"); [ "${out##*$'\n'}" = 200 ] || echo "FAIL $3 GET $2 answered ${out##*$'\n'}" >&2; printf '%s' "${out%$'\n'*}"; }

NONE="담당 QA 하나의 Mac이 허브에 연결돼 있지 않습니다. 시작하면 연결될 때까지 이 레포 몫은 기다립니다."
OFF='담당 QA 둘의 Mac이 꺼져 있습니다\(마지막 확인 [0-9]+분 전\)\. 시작하면 켜질 때까지 이 레포 몫은 기다립니다\.'
PL_OFF='PL의 Mac이 꺼져 있습니다\(마지막 확인 [0-9]+분 전\)\. 시작하면 켜질 때까지 이 레포 몫은 기다립니다\.'

# ---- The PL's 레포 나누기 확인 form of the plan with 직접 수행 off: each repo runs on its member's Office.
html=$(get "$PL" "/plans/$TEAM" E1)
has E1 "the PL's plan page" "$(text "$html")" "레포 나누기 확인"
has E1 "app-none's row (QA 하나: no Mac)" "$(row "$html" app-none)" "$NONE"
if [ "$PHASE" = late ]; then
  matches E1 "app-off's row (QA 둘: Mac off)" "$(row "$html" app-off)" "$OFF"
else
  lacks E2 "app-off's row (QA 둘: Mac on, idle)" "$(row "$html" app-off)" "Mac이"
fi
lacks E2 "app-idle's row (QA 셋: Mac on, idle)" "$(row "$html" app-idle)" "Mac이"
lacks E2 "app-work's row (QA 넷: Mac on, working)" "$(row "$html" app-work)" "Mac이"

# ---- A member who is not the PL: the read-only proposal list shows the same lines.
mhtml=$(get "$MEMBER" "/plans/$TEAM" E1)
lacks E1 "QA 셋's view of the plan (read-only)" "$mhtml" "이대로 시작"
has E1 "app-none in QA 셋's read-only list" "$(row "$mhtml" app-none)" "$NONE"
if [ "$PHASE" = late ]; then
  matches E1 "app-off in QA 셋's read-only list" "$(row "$mhtml" app-off)" "$OFF"
else
  lacks E2 "app-off in QA 셋's read-only list (Mac on)" "$(row "$mhtml" app-off)" "Mac이"
fi
lacks E2 "app-idle in QA 셋's read-only list" "$(row "$mhtml" app-idle)" "Mac이"
lacks E2 "app-work in QA 셋's read-only list" "$(row "$mhtml" app-work)" "Mac이"

# ---- The plan with 직접 수행 on: every repo runs on the PL's Office, so the line says "PL의".
dhtml=$(get "$PL" "/plans/$DIRECT" E1)
for repo in app-none app-off app-idle app-work; do
  r=$(row "$dhtml" "$repo")
  has E1 "$repo's row of the 직접 수행 plan" "$r" "실행 Office: PL Office"
  if [ "$PHASE" = late ]; then
    matches E1 "$repo's row of the 직접 수행 plan (PL's Mac off)" "$r" "$PL_OFF"
    lacks E1 "$repo's row of the 직접 수행 plan" "$r" "담당 QA"
  else
    lacks E2 "$repo's row of the 직접 수행 plan (PL's Mac on)" "$r" "Mac이"
  fi
done

# ---- E2: 이대로 시작 is sent as before, whatever the Macs' state (late: QA 하나 has none, QA 둘 is off).
if [ "$PHASE" = late ]; then
  csrf=$(perl -ne 'print "$1\n" while /name="csrf" value="([^"]+)"/g' <<<"$html" | head -1)
  revision=$(perl -ne 'print "$1\n" while /name="revision" value="(\d+)"/g' <<<"$html" | head -1)
  args=(--data-urlencode "csrf=$csrf" --data-urlencode "revision=$revision")
  n=0
  for repo in app-none app-off app-idle app-work; do
    n=$((n + 1))
    id=$(perl -0ne 'print "$1" if /<legend>\Q'"$repo"'\E<\/legend><input type="hidden" name="row" value="([^"]+)"/' <<<"$html")
    val=$(perl -0ne 'print "$1" if /name="text-\Q'"$id"'\E" maxlength="\d+" value="([^"]*)"/' <<<"$html")
    args+=(--data-urlencode "row=$id" --data-urlencode "repo=$id" --data-urlencode "order-$id=$n" --data-urlencode "text-$id=$val")
  done
  code=$(curl -sS --max-time 15 --cacert "$HUB_CA" -H "Cookie: pazmo_hub=$PL" -H "Origin: $BASE_URL" -o /dev/null -w '%{http_code}' "${args[@]}" "$BASE_URL/plans/$TEAM/confirm")
  case "$code" in 302|303) pass E2 "이대로 시작 with QA 하나 (no Mac) and QA 둘 (Mac off) answered $code";; *) fail E2 "이대로 시작 answered $code";; esac
  words=$(text "$(get "$PL" "/plans/$TEAM" E2)")
  lacks E2 "the started plan page" "$words" "이대로 시작"
  has E2 "the started plan page" "$words" "주문 API를 더한다"
  echo "     started: $(grep -oE '진행 중|시작 대기|기다립니다[^.]*\.' <<<"$words" | sort -u | head -5 | tr '\n' ' ')"
fi

exit $failed
