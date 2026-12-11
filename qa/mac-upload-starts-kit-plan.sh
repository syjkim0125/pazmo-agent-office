#!/usr/bin/env bash
# QA checks for docs/stories/mac-upload-starts-kit-plan.md (E5, E7, E8). Run through qa/mac-upload-starts-kit-plan.run.sh,
# which starts the Hub and makes the test data, or by hand from the repository root with:
#   BASE_URL=https://127.0.0.1:<port> HUB_CA=<the Hub's ca.pem> QA_STATE=<the run's state folder>
#   E5_OFFICE=<the run's Office data folder> bash qa/mac-upload-starts-kit-plan.sh
# E5_OFFICE is this Mac's Office data folder as `mac connect` leaves it (the Mac link of "QA 맥북", app-be registered and
# linked), on which E5 runs `pazmo-office team plan start` as the PL's claude does; E5 changes the board, so it runs last.
# The state folder holds two kit plans of one project (app-be, app-fe), each after the PL Office's split proposal
# (kit-split-next, kit-split-result on the PL's app-be link):
#   plan.mac  started by the PL's claude through the link of the PL's current Mac "QA 맥북" (kit-plan-start)
#   plan.web  started on the web's 새 Story
# and the sessions of the PL (session.pl) and of QA 팀원, a co-owner of app-fe (session.member), and the header file
# of the PL's app-be link (link.app-be.header; never printed).
set -u
BASE_URL="${BASE_URL:?set BASE_URL}"
HUB_CA="${HUB_CA:?set HUB_CA}"
QA_STATE="${QA_STATE:?set QA_STATE}"
E5_OFFICE="${E5_OFFICE:?set E5_OFFICE}"
ROOT=$(git rev-parse --show-toplevel) || exit 1
failed=0
PL=$(cat "$QA_STATE/session.pl")
MEMBER=$(cat "$QA_STATE/session.member")
MAC_PLAN=$(cat "$QA_STATE/plan.mac")
WEB_PLAN=$(cat "$QA_STATE/plan.web")
MAC_NAME="QA 맥북"
pass() { echo "PASS $1: $2"; }
fail() { echo "FAIL $1: $2"; failed=1; }
# has <id> <what> <text> <needle>: the needle must appear in the text.
has() { if grep -qF -- "$4" <<<"$3"; then pass "$1" "$2 shows \"$4\""; else fail "$1" "$2 is missing \"$4\" (it reads: $(cut -c1-300 <<<"$3"))"; fi; }
# lacks <id> <what> <text> <needle>: the needle must not appear in the text.
lacks() { if grep -qF -- "$4" <<<"$3"; then fail "$1" "$2 shows \"$4\" (it reads: $(cut -c1-300 <<<"$3"))"; else pass "$1" "$2 has no \"$4\""; fi; }
# same <id> <what> <actual> <expected>: exact match.
same() { if [ "$3" = "$4" ]; then pass "$1" "$2 is \"$3\""; else fail "$1" "$2 is \"$3\", expected \"$4\""; fi; }
# page <session> <path>: a member's view of a Hub page, the status on the last line.
page() { curl -sS --max-time 15 --cacert "$HUB_CA" -H "Cookie: pazmo_hub=$1" -w '\n%{http_code}' "$BASE_URL$2"; }
get() { local out; out=$(page "$1" "$2"); [ "${out##*$'\n'}" = 200 ] || fail "$3" "GET $2 answered ${out##*$'\n'}"; printf '%s' "${out%$'\n'*}"; }
# text <html>: the words without tags, entities decoded (what the member reads).
text() { perl -0pe 's/<[^>]+>/ /g; s/&quot;/"/g; s/&#39;/\x27/g; s/&lt;/</g; s/&gt;/>/g; s/&amp;/&/g; s/\s+/ /g' <<<"$1"; }
# stepnow <html>: the name of the step bar's current step (aria-current="step").
stepnow() { perl -CSD -Mutf8 -0ne 'print $1 if m{<li class="now" aria-current="step"><span class="sn">([^<]*)</span></li>}' <<<"$1"; }
# headline <html>: the plan page head's line under the title (PL · kit · 직접 수행 · where it started).
headline() { text "$(perl -0ne 'print $1 if m{<section class="head">.*?</h1><p class="muted wrap">(.*?)</p>}s' <<<"$1")"; }
# kind <board html> <plan id>: the kind line of that plan's card on the board.
kind() { perl -0ne 'print $1 if m{<li class="scard draft"><p class="kind">([^<]*)</p><a class="stitle" href="/plans/\Q'"$2"'\E">}' <<<"$1"; }

# ---- E7: the Mac plan is past 나누기 확인 once the PL Office's split arrived; its first share started.
mac=$(get "$PL" "/plans/$MAC_PLAN" E7)
mac_words=$(text "$mac")
same E7 "the Mac plan's current step (step bar)" "$(stepnow "$mac")" "레포별 kit 진행"
has E7 "the Mac plan's head" "$mac_words" "진행 중 1. app-be 레포 몫을 진행하고 있습니다."
lacks E7 "the Mac plan page (PL)" "$mac_words" "이대로 시작"
lacks E7 "the Mac plan page (PL)" "$mac_words" "레포 나누기 확인"
lacks E7 "the Mac plan page (PL)" "$mac" 'action="/plans/'"$MAC_PLAN"'/confirm"'
has E7 "the Mac plan's second share (app-fe)" "$mac_words" "앞 레포 몫이 수락되면 시작합니다."

# ---- E7: a plan started on the web's 새 Story still waits for the PL at 나누기 확인.
web=$(get "$PL" "/plans/$WEB_PLAN" E7)
web_words=$(text "$web")
same E7 "the web plan's current step (step bar)" "$(stepnow "$web")" "레포 나누기"
has E7 "the web plan's head" "$web_words" "나누기 확인 레포 나누기 제안이 나왔습니다."
has E7 "the web plan page (PL)" "$web_words" "레포 나누기 확인"
has E7 "the web plan page (PL)" "$web" "<button>이대로 시작</button>"

# ---- E8: the board's card kinds, for the PL and for another member of the project.
for who in PL MEMBER; do
  board=$(get "${!who}" /board E8)
  same E8 "the Mac plan's card kind on /board ($who)" "$(kind "$board" "$MAC_PLAN")" "Mac 기획"
  same E8 "the web plan's card kind on /board ($who)" "$(kind "$board" "$WEB_PLAN")" "웹 기획"
done

# ---- E8: the plan page head says where the plan started; a web plan's head says nothing of a Mac.
has E8 "the Mac plan's head line (PL)" "$(headline "$mac")" "Mac $MAC_NAME의 claude에서 시작"
has E8 "the Mac plan's head line (QA 팀원)" "$(headline "$(get "$MEMBER" "/plans/$MAC_PLAN" E8)")" "Mac $MAC_NAME의 claude에서 시작"
has E8 "the web plan's head line (PL)" "$(headline "$web")" " · kit "
lacks E8 "the web plan's head line (PL)" "$(headline "$web")" "claude에서 시작"

# ---- E7: share 1 really started: the PL's Office (app-be link, the share's executor) leases it with no 이대로 시작.
# Last, as the lease changes what the page says.
lease=$(curl -sS --max-time 15 --cacert "$HUB_CA" -H @"$QA_STATE/link.app-be.header" -H "X-Pazmo-Hub-Protocol: 3" \
  -H "Content-Type: application/json" --data "{\"holder\":\"$(openssl rand -hex 16)\"}" "$BASE_URL/api/link/story/kit-share-next")
got=$(node -e 'const a=JSON.parse(process.argv[1]);const s=a.lease&&a.lease.share;console.log(s?`${s.planId} ${s.position} ${s.repo.name}`:`no lease: ${JSON.stringify(a).slice(0,200)}`)' "$lease")
same E7 "the share the PL's app-be Office leases (plan, position, repo)" "$got" "$MAC_PLAN 1 app-be"
has E7 "the Mac plan page after the lease" "$(text "$(get "$PL" "/plans/$MAC_PLAN" E7)")" "kit 세션을 시작하고 있습니다."

# ---- E5: the same upload run twice (claude lost the Hub's answer and ran it again) answers the first plan's address and
# makes no second plan; once the first plan is cancelled, the same upload makes a new plan. Run as the PL's claude runs
# "허브에 올려줘": `team plan start` on this Mac's Office data folder (E5_OFFICE), the request from a file.
E5_TITLE="QA 같은 올리기 두 번 (E5)"
E5_TEXT="$QA_STATE/e5-request.md"
printf '%s\n' "## 하고 싶은 일" "고객이 주문을 카드로 결제하는 기능을 만듭니다." "" "## 정한 것" "- 카드 결제만 먼저 합니다." \
  "" "## 뺀 것" "- 계좌 이체" >"$E5_TEXT"
# plan_start: one run of the command; prints "<exit code> <planId> <already> <url>", or the command's output on a failure.
plan_start() { local out rc
  out=$(node "$ROOT/bin/pazmo-office.mjs" team plan start --data-dir "$E5_OFFICE" --title "$E5_TITLE" --text "$E5_TEXT" 2>&1); rc=$?
  node -e 'const [rc,out]=process.argv.slice(1);let j;try{j=JSON.parse(out.trim().split("\n").pop())}catch{}
    console.log(j&&typeof j.planId==="string"?`${rc} ${j.planId} ${j.already} ${j.url}`:`${rc} - - ${out.replace(/\s+/g," ").slice(0,300)}`)' "$rc" "$out"; }
# cards <board html>: the plan ids of the board's cards titled E5_TITLE, one per line.
cards() { E5_TITLE="$E5_TITLE" perl -0ne 'while (m{<a class="stitle" href="/plans/([^"]+)">\Q$ENV{E5_TITLE}\E</a>}g) { print "$1\n" }' <<<"$1"; }
read -r rc1 id1 already1 url1 <<<"$(plan_start)"
same E5 "the first run (exit, already)" "$rc1 $already1" "0 false"
same E5 "the first run's address" "$url1" "$BASE_URL/plans/$id1"
read -r rc2 id2 already2 url2 <<<"$(plan_start)"
same E5 "the same upload run again (exit, already)" "$rc2 $already2" "0 true"
same E5 "the address the second run answers" "$url2" "$url1"
same E5 "the PL's /board cards titled \"$E5_TITLE\" after two runs" "$(cards "$(get "$PL" /board E5)" | tr '\n' ' ')" "$id1 "
has E5 "the first plan's page" "$(text "$(get "$PL" "/plans/$id1" E5)")" "Mac $MAC_NAME의 claude에서 시작"

# The PL cancels the first plan on its page (이 기획 그만두기 → 정말 취소합니다 → 취소).
first=$(get "$PL" "/plans/$id1" E5)
csrf=$(perl -0ne 'print $1 if m{action="/plans/[^"]+/cancel"><input type="hidden" name="csrf" value="([^"]+)">}' <<<"$first")
rev=$(perl -0ne 'print $1 if m{action="/plans/[^"]+/cancel">.*?name="revision" value="(\d+)"}s' <<<"$first")
code=$(curl -sS --max-time 15 --cacert "$HUB_CA" -o /dev/null -w '%{http_code}' -H "Cookie: pazmo_hub=$PL" -H "Origin: $BASE_URL" \
  --data-urlencode "csrf=$csrf" --data-urlencode "revision=$rev" --data-urlencode "confirm=yes" "$BASE_URL/plans/$id1/cancel")
same E5 "the PL's 취소 of the first plan (status)" "$code" "303"
has E5 "the first plan's page after 취소" "$(text "$(get "$PL" "/plans/$id1" E5)")" "취소됐습니다."

read -r rc3 id3 already3 url3 <<<"$(plan_start)"
same E5 "the same upload after the first plan was cancelled (exit, already)" "$rc3 $already3" "0 false"
if [ "$id3" != "-" ] && [ "$id3" != "$id1" ]; then pass E5 "it made a new plan ($id3, not $id1)"; else fail E5 "it answered plan $id3 (the cancelled one is $id1)"; fi
same E5 "the new plan's address" "$url3" "$BASE_URL/plans/$id3"
same E5 "the PL's /board cards titled \"$E5_TITLE\" after the cancel" "$(cards "$(get "$PL" /board E5)" | tr '\n' ' ')" "$id3 "
read -r rc4 id4 already4 url4 <<<"$(plan_start)"
same E5 "the same upload run again after that (exit, already, address)" "$rc4 $already4 $url4" "0 true $url3"

exit $failed
