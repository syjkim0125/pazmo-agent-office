#!/usr/bin/env bash
# QA checks for docs/stories/kit-flow-followups.md (E2, E4). Run through qa/kit-flow-followups.run.sh, which starts the
# Hub and makes the test data, or by hand with: BASE_URL=https://127.0.0.1:<port> HUB_CA=<the Hub's ca.pem>
#   QA_STATE=<the run's state folder> E2_OFFICE=<Office data folder> E2_STORY=<kit 0.5 Story> E2_TASKS=<tasks.json>
#   bash qa/kit-flow-followups.sh
set -u
BASE_URL="${BASE_URL:?set BASE_URL}"
HUB_CA="${HUB_CA:?set HUB_CA}"
QA_STATE="${QA_STATE:?set QA_STATE}"
cd "$(git rev-parse --show-toplevel)" || exit 1
failed=0
SESSION=$(cat "$QA_STATE/session.pl")
pass() { echo "PASS $1: $2"; }
fail() { echo "FAIL $1: $2"; failed=1; }
# has <id> <what> <text> <needle>: the needle must appear in the text.
has() { if grep -qF -- "$4" <<<"$3"; then pass "$1" "$2 shows \"$4\""; else fail "$1" "$2 is missing \"$4\""; fi; }
# lacks <id> <what> <text> <needle>: the needle must not appear in the text.
lacks() { if grep -qF -- "$4" <<<"$3"; then fail "$1" "$2 shows \"$4\""; else pass "$1" "$2 has no \"$4\""; fi; }
# page <path>: the PL's view of a Hub page, the status on the last line.
page() { curl -sS --max-time 15 --cacert "$HUB_CA" -H "Cookie: pazmo_hub=$SESSION" -w '\n%{http_code}' "$BASE_URL$1"; }
# text <html>: the page's words without tags, entities decoded (what the PL reads).
text() { perl -0pe 's/<[^>]+>/ /g; s/&quot;/"/g; s/&#39;/\x27/g; s/&lt;/</g; s/&gt;/>/g; s/&amp;/&/g; s/[ \t]+/ /g' <<<"$1"; }

# ---- E2: `team upload` with a kit 0.5 Story, and `team upload --guide`.
out=$(node bin/pazmo-office.mjs team upload --story "${E2_STORY:?}" --tasks "${E2_TASKS:?}" --data-dir "${E2_OFFICE:?}" 2>&1); code=$?
if [ "$code" = 1 ]; then pass E2 "team upload of a kit 0.5 Story exits 1"; else fail E2 "team upload of a kit 0.5 Story exited $code: $out"; fi
has E2 "the refusal" "$out" '"code":"UPLOAD_STORY"'
has E2 "the refusal" "$out" "kit 0.5 Story는 허브 웹의 새 Story에서 시작하세요"
has E2 "the refusal" "$out" "이 명령은 옛 story-qa 형식(Goal·Decisions·MUST·OUT·QA, 맨 아래 Status·Owner)의 Story만 받습니다"
lacks E2 "the refusal" "$out" "/story-qa"
echo "     refusal: $out"
guide=$(node bin/pazmo-office.mjs team upload --guide 2>&1); code=$?
if [ "$code" = 0 ]; then pass E2 "team upload --guide exits 0"; else fail E2 "team upload --guide exited $code"; fi
lacks E2 "team upload --guide" "$guide" "/story-qa"
has E2 "team upload --guide" "$guide" "a kit 0.5 Story starts from the Hub web's 새 Story"

# ---- E4: a Korean request's English line reaches the proposal as written; the PL changes it and starts.
EN=$(cat "$QA_STATE/plan.en")
out=$(page "/plans/$EN"); html=${out%$'\n'*}
[ "${out##*$'\n'}" = 200 ] || fail E4 "GET /plans/<id> answered ${out##*$'\n'}"
words=$(text "$html")
has E4 "the plan page" "$words" "레포 나누기 확인"
has E4 "the plan page's app-be line" "$html" 'value="Add the order history API."'
has E4 "the plan page's app-fe line" "$html" 'value="주문 내역 화면을 만듭니다."'
has E4 "the plan page" "$words" "이대로 시작"
csrf=$(perl -ne 'print "$1\n" while /name="csrf" value="([^"]+)"/g' <<<"$html" | head -1)
revision=$(perl -ne 'print "$1\n" while /name="revision" value="(\d+)"/g' <<<"$html" | head -1)
be=$(perl -0ne 'print "$1" if /<legend>app-be<\/legend><input type="hidden" name="row" value="([^"]+)"/' <<<"$html")
fe=$(perl -0ne 'print "$1" if /<legend>app-fe<\/legend><input type="hidden" name="row" value="([^"]+)"/' <<<"$html")
if [ -n "$csrf" ] && [ -n "$revision" ] && [ -n "$be" ] && [ -n "$fe" ]; then
  # 이대로 시작 with the English line changed, both repos in the AI's order, as the form sends it.
  code=$(curl -sS --max-time 15 --cacert "$HUB_CA" -H "Cookie: pazmo_hub=$SESSION" -H "Origin: $BASE_URL" -o /dev/null -w '%{http_code}' \
    --data-urlencode "csrf=$csrf" --data-urlencode "revision=$revision" \
    --data-urlencode "row=$be" --data-urlencode "repo=$be" --data-urlencode "order-$be=1" --data-urlencode "text-$be=주문 내역 API를 더합니다." \
    --data-urlencode "row=$fe" --data-urlencode "repo=$fe" --data-urlencode "order-$fe=2" --data-urlencode "text-$fe=주문 내역 화면을 만듭니다." \
    "$BASE_URL/plans/$EN/confirm")
  case "$code" in 302|303) pass E4 "이대로 시작 with the changed line answered $code";; *) fail E4 "이대로 시작 answered $code";; esac
  out=$(page "/plans/$EN"); html=${out%$'\n'*}; words=$(text "$html")
  has E4 "the started plan page" "$words" "주문 내역 API를 더합니다."
  has E4 "the started plan page" "$words" "주문 내역 화면을 만듭니다."
  lacks E4 "the started plan page" "$words" "Add the order history API."
  lacks E4 "the started plan page" "$words" "이대로 시작"
  echo "     started: $(grep -oE '진행 중|시작 대기' <<<"$words" | sort -u | tr '\n' ' ')"
else
  fail E4 "the plan page has no 이대로 시작 form to send (csrf ${csrf:+ok}, revision ${revision:-none}, rows ${be:+be} ${fe:+fe})"
fi

# E4: a repo the plan does not have, and an empty line, are refused as before.
for case in "unknown|not a folder of packet.repos" "empty|text: empty"; do
  label=${case%%|*}; detail=${case#*|}
  out=$(page "/plans/$(cat "$QA_STATE/plan.$label")"); html=${out%$'\n'*}; words=$(text "$html")
  has E4 "the plan page of the $label line" "$words" "AI의 답을 읽지 못했습니다. 다시 시도하세요."
  has E4 "the plan page of the $label line" "$words" "$detail"
  lacks E4 "the plan page of the $label line" "$words" "이대로 시작"
done

exit $failed
