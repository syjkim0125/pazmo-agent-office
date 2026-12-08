#!/usr/bin/env bash
# QA checks for docs/stories/kit-flow-followups.md (E2, E4). Run through qa/kit-flow-followups.run.sh, which starts the
# Hub and makes the test data, or by hand with: BASE_URL=https://127.0.0.1:<port> HUB_CA=<the Hub's ca.pem>
#   QA_STATE=<the run's state folder> E2_OFFICE=<Office data folder> E2_STORY=<kit 0.5 Story> E2_TASKS=<tasks.json>
#   bash qa/kit-flow-followups.sh
# Live part (E1, E3, E5, E6, E7, E8) on the QA Hub with real test Offices (docs/qa.md "QA Hub (office-in-container)"):
#   QA_PART=live BASE_URL=https://<QA Hub> QA_JAR=<the PL's curl cookie jar> LIVE_STEP=<step> LIVE_PLAN=<plan id>
#   [LIVE_OTHER=<plan id> LIVE_TITLE=<its title>] [LIVE_NEW=<new executor name>] [LIVE_DOCKER=<docker command of the
#   PL's test VM> LIVE_KIT=<a running kit container>] bash qa/kit-flow-followups.sh
#   Each step checks the plan page at the moment the run (an agent driving the real kit turns) reaches that state:
#   e5 (waiting behind LIVE_OTHER), e1 (a small turn ended), e3 (a final review), e6-status (executor left, before the
#   new Office's lease), e6 (after it), e7 (no owner), e8 (a running kit turn's container and proxy).
set -u
BASE_URL="${BASE_URL:?set BASE_URL}"
if [ "${QA_PART:-}" = live ]; then
  failed=0
  pass() { echo "PASS $1: $2"; }
  fail() { echo "FAIL $1: $2"; failed=1; }
  has() { if grep -qF -- "$4" <<<"$3"; then pass "$1" "$2 shows \"$4\""; else fail "$1" "$2 is missing \"$4\""; fi; }
  lacks() { if grep -qF -- "$4" <<<"$3"; then fail "$1" "$2 shows \"$4\""; else pass "$1" "$2 has no \"$4\""; fi; }
  text() { perl -0pe 's/<(style|script)\b.*?<\/\1>//gs; s/<[^>]+>/ /g; s/&quot;/"/g; s/&#39;/\x27/g; s/&lt;/</g; s/&gt;/>/g; s/&amp;/&/g; s/\s+/ /g' <<<"$1"; }
  html=$(curl -sS --max-time 15 -b "${QA_JAR:?set QA_JAR}" "$BASE_URL/plans/${LIVE_PLAN:?set LIVE_PLAN}"); words=$(text "$html")
  forms=$(grep -oE 'action="[^"]*/(send|approve|review|retry)"' <<<"$html" | sed 's#.*/##; s#"##' | sort -u | tr '\n' ' ')
  case "${LIVE_STEP:?set LIVE_STEP}" in
    e5)
      has E5 "the waiting box" "$words" "같은 담당자의 다른 기획 「${LIVE_TITLE:?} 」 레포 몫이 끝나면 시작합니다."
      has E5 "the waiting box's link" "$html" "<a href=\"/plans/${LIVE_OTHER:?}\">" ;;
    e1)
      # The turn's kit messages, each its own row, in order: the small-work line first, the report last.
      kit=$(perl -0ne 'while (/<li class="kit"><p class="kitwho">.*?<div class="kittext">(.*?)<\/div>/sg) { my $t=$1; $t =~ s/\s+/ /g; print "$t\n" }' <<<"$html")
      first=$(grep -n '작은 작업' <<<"$kit" | head -1 | cut -d: -f1); report=$(grep -n '변경' <<<"$kit" | tail -1 | cut -d: -f1)
      if [ -n "$first" ] && [ -n "$report" ] && [ "$first" -lt "$report" ]; then pass E1 "$(wc -l <<<"$kit" | tr -d ' ') kit rows; the small-work line (row $first) before the report (row $report): $(sed -n "${first}p" <<<"$kit" | cut -c1-90)"
      else fail E1 "kit rows: small-work line at ${first:-none}, report at ${report:-none}"; fi ;;
    e3)
      has E3 "the final review" "$words" "kit의 최종 리뷰"
      has E3 "the final review's evidence" "$words" "스캐너 ran"
      lacks E3 "the final review" "$words" "ran, partial"
      sixth=$(grep -oE '## 6 확인하지 못한 것 .{0,200}' <<<"$words" | sed 's/ ## 7.*//')
      echo "     $sixth"; lacks E3 "확인하지 못한 것" "$sixth" "시크릿"; lacks E3 "확인하지 못한 것" "$sixth" "gitleaks"; lacks E3 "확인하지 못한 것" "$sixth" "opengrep"; lacks E3 "확인하지 못한 것" "$sixth" "엔진" ;;
    e6-status)
      has E6 "the box" "$words" "실행 Office: PL Office"
      has E6 "the box" "$words" "담당이 바뀌어 ${LIVE_NEW:?} Office에서 처음부터 다시 시작합니다."
      if [ -z "$forms" ]; then pass E6 "no PL form while the share moves"; else fail E6 "PL forms while the share moves: $forms"; fi ;;
    e6)
      has E6 "the conversation" "$words" "허브 · 담당 변경"
      has E6 "the conversation" "$words" "담당이 바뀌어 ${LIVE_NEW:?} Office에서 처음부터 다시 시작합니다."
      # The new Office's session starts with the first request, after the Hub's line.
      after=$(perl -0ne 'print $1 if /담당이 바뀌어 .*? Office에서 처음부터 다시 시작합니다\.(.*)/s' <<<"$words")
      has E6 "the conversation after the Hub's line" "$after" "Office가 kit에 보낸 요청"
      has E6 "the conversation after the Hub's line" "$after" "/pazmo-story-to-dev:story" ;;
    e7)
      has E7 "the box" "$words" "이 레포를 맡은 사람이 없습니다. 관리자가 담당을 정하면 이어집니다."
      if [ -z "$forms" ]; then pass E7 "no PL form while no one owns the repo"; else fail E7 "PL forms: $forms"; fi ;;
    e8)
      allow=$(${LIVE_DOCKER:?} inspect "${LIVE_KIT:?}-proxy" --format '{{json .Config.Cmd}}' | node -e 'let d="";process.stdin.on("data",x=>d+=x).on("end",()=>console.log(JSON.parse(d)[2]))')
      if [ "$allow" = '["api.anthropic.com","registry.npmjs.org","github.com"]' ]; then pass E8 "the kit proxy allows only $allow"; else fail E8 "the kit proxy allows $allow"; fi
      link=$(${LIVE_DOCKER} exec "$LIVE_KIT" sh -c 'readlink "$HOME/.pazmo/bin/linux-arm64"; cat "$HOME/.pazmo/bin/linux-arm64/VERSION" "$HOME/.pazmo/bin/linux-arm64/opengrep.VERSION"' | tr '\n' ' ')
      has E8 "the kit session's engines" "$link" "/usr/local/lib/pazmo-office/scan-engines/linux-arm64 8.30.1 1.31.0" ;;
    *) fail live "unknown LIVE_STEP $LIVE_STEP" ;;
  esac
  exit $failed
fi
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

# ---- Unchanged: `team upload` still takes an approved Story in the older story-qa shape (its Story checks pass; what
# follows is the Hub's part of the upload).
if [ -n "${U_STORY:-}" ]; then
  out=$(node bin/pazmo-office.mjs team upload --story "$U_STORY" --tasks "${U_TASKS:?}" --data-dir "${E2_OFFICE:?}" 2>&1)
  code=$(grep -oE '"code":"[A-Z_]+"' <<<"$out" | head -1)
  case "$code" in
    *UPLOAD_STORY*|*UPLOAD_G1*|*UPLOAD_TASKS*) fail Unchanged "team upload refused the story-qa Story: $out" ;;
    *) pass Unchanged "team upload took the story-qa Story past its Story checks (${code:-no refusal}): $(head -c 200 <<<"$out")" ;;
  esac
fi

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
