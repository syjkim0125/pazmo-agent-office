#!/usr/bin/env bash
# QA checks for docs/stories/mac-upload-starts-kit-plan.md (E7, E8). Run through qa/mac-upload-starts-kit-plan.run.sh,
# which starts the Hub and makes the test data, or by hand with:
#   BASE_URL=https://127.0.0.1:<port> HUB_CA=<the Hub's ca.pem> QA_STATE=<the run's state folder>
#   bash qa/mac-upload-starts-kit-plan.sh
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

exit $failed
