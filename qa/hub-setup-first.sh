#!/usr/bin/env bash
# QA checks for docs/stories/hub-setup-first.qa.md (the script scenarios: Q1–Q3, Q5–Q9, Q13, Q14, Q16–Q22).
# Run from the repository root, Node 24 first on PATH, against a router-mode Hub serving a FRESH VACUUM INTO copy of the
# check Hub data (docs/qa.md):
#   PAZMO_HUB_PUBLIC_URL=https://hub.example.test PAZMO_HUB_LISTEN=127.0.0.1:<port> PAZMO_HUB_DATA_DIR=<copy> node bin/pazmo-hub.mjs
#   BASE_URL=http://127.0.0.1:<port> DATA_DIR=<copy> bash qa/hub-setup-first.sh
# The script changes the copy (fixed test mails such as qa-Q1@example.test), so each run needs a fresh copy.
# It waits 190 s once (Q13, Q16). Prints PASS/FAIL/SKIP per scenario id; exits 1 when any check fails.
set -u
BASE_URL="${BASE_URL:?set BASE_URL, e.g. BASE_URL=http://127.0.0.1:18911}"
DATA_DIR="${DATA_DIR:?set DATA_DIR to the PAZMO_HUB_DATA_DIR of the copy}"
PUBLIC_URL="https://hub.example.test"
HOSTH="hub.example.test"
PROTO="${PAZMO_HUB_PROTOCOL:-4}"   # the X-Pazmo-Hub-Protocol an Office of this version sends on /api/mac/*
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
failed=0
CODE=""; LOC=""

# req <session|-> <METHOD> <path> [curl args]: body in $T/body, headers in $T/hdr, status in $CODE, Location in $LOC.
# The copy's session cookie is Secure and the copy speaks plain HTTP, so curl's own jar drops it: each session's
# pazmo_hub value is kept in $T/ck.<session> (the script's cookie store) and sent back on every request.
req() {
  local s=$1 m=$2 p=$3; shift 3
  local a=(-sS --max-time 20 -o "$T/body" -D "$T/hdr" -w '%{http_code}' -X "$m" -H "Host: $HOSTH")
  [ "$m" != GET ] && a+=(-H "Origin: $PUBLIC_URL")
  [ "$s" != "-" ] && [ -s "$T/ck.$s" ] && a+=(-H "Cookie: pazmo_hub=$(cat "$T/ck.$s")")
  CODE=$(curl "${a[@]}" "$@" "$BASE_URL$p") || CODE=ERR
  LOC=$(grep -i '^location:' "$T/hdr" | head -1 | sed 's/^[Ll]ocation: *//' | tr -d '\r')
  local c; c=$(grep -i '^set-cookie: pazmo_hub=' "$T/hdr" | head -1 | sed 's/^[^=]*=\([^;]*\).*/\1/' | tr -d '\r')
  if [ "$s" != "-" ] && [ -n "$c" ]; then printf '%s' "$c" > "$T/ck.$s"; fi
  return 0
}
# follow <session>: follow the last redirect (relative Location) up to 5 hops; $PATHS lists the hops.
follow() {
  local n=0; PATHS=""
  while { [ "$CODE" = 301 ] || [ "$CODE" = 302 ] || [ "$CODE" = 303 ] || [ "$CODE" = 307 ]; } && [ $n -lt 5 ]; do
    PATHS="$PATHS $LOC"; req "$1" GET "$LOC"; n=$((n+1))
  done
}
# api <METHOD> <path> <bearer|-> [json] [session]: a call as the Mac's Office makes it.
api() {
  local m=$1 p=$2 tok=$3 js=${4-} s=${5-}
  local a=(-sS --max-time 20 -o "$T/body" -D "$T/hdr" -w '%{http_code}' -X "$m" -H "Host: $HOSTH" -H "X-Pazmo-Hub-Protocol: $PROTO")
  [ "$m" != GET ] && a+=(-H "Origin: $PUBLIC_URL")
  [ "$tok" != "-" ] && a+=(-H "Authorization: Bearer $tok")
  [ -n "$s" ] && [ -s "$T/ck.$s" ] && a+=(-H "Cookie: pazmo_hub=$(cat "$T/ck.$s")")
  [ -n "$js" ] && a+=(-H 'Content-Type: application/json' --data "$js")
  CODE=$(curl "${a[@]}" "$BASE_URL$p") || CODE=ERR
  LOC=$(grep -i '^location:' "$T/hdr" | head -1 | sed 's/^[Ll]ocation: *//' | tr -d '\r')
}
csrf() { grep -o 'name="csrf" value="[^"]*"' "$T/body" | head -1 | sed 's/.*value="//;s/"$//'; }
jf() { python3 -c 'import json,sys
v=json.load(open(sys.argv[1]))
for k in sys.argv[2].split("."): v=v[k]
print(v)' "$T/body" "$1" 2>/dev/null; }
pass() { echo "PASS $1: $2"; }
fail() { echo "FAIL $1: $2"; failed=1; }
# status <id> <what> <code> [text that must appear in the last body]
status() {
  if [ "$CODE" != "$3" ]; then fail "$1" "$2: status $CODE, expected $3${LOC:+ (Location: $LOC)}"; return; fi
  if [ $# -ge 4 ] && ! grep -qF -- "$4" "$T/body"; then fail "$1" "$2: missing \"$4\""; return; fi
  pass "$1" "$2 [$CODE]${4:+ \"$4\"}"
}
seen() { if grep -qF -- "$3" "$T/body"; then pass "$1" "$2: \"$3\""; else fail "$1" "$2: missing \"$3\""; fi; }
lacks() { if grep -qF -- "$3" "$T/body"; then fail "$1" "$2: shows \"$3\""; else pass "$1" "$2: no \"$3\""; fi; }
# to_mac <id> <what>: the last answer is a redirect to exactly /mac.
to_mac() {
  case "$CODE" in 301|302|303|307) if [ "$LOC" = /mac ]; then pass "$1" "$2 [$CODE] Location: /mac"; return; fi;; esac
  fail "$1" "$2: status $CODE, Location \"$LOC\", expected a redirect to /mac"
}
# not_mac <id> <what>: the last answer does not send to /mac.
not_mac() {
  case "$LOC" in /mac|/mac\?*|"$PUBLIC_URL/mac"*) fail "$1" "$2: status $CODE, Location: $LOC";; *) pass "$1" "$2 [$CODE]${LOC:+ Location: $LOC} (not /mac)";; esac
}
# board <id> <what>: the last answer is the Story board itself.
board() { if [ "$CODE" = 200 ] && grep -qF "<h1>Story 보드" "$T/body"; then pass "$1" "$2 [200] \"Story 보드\""; else fail "$1" "$2: status $CODE${LOC:+ Location: $LOC}, not the Story board"; fi; }
# signed_out <id> <what>: the last answer is the signed-out answer (401 or the login form), not /mac.
signed_out() {
  if { [ "$CODE" = 401 ] || grep -qF 'action="/login"' "$T/body"; } && [ "$LOC" != /mac ]; then pass "$1" "$2: signed out [$CODE]"
  else fail "$1" "$2: status $CODE${LOC:+ Location: $LOC}, expected the signed-out answer"; fi
}
# cell <label>: "<pill class>\t<cell text>" of the 설치 확인 row whose title is <label>.
cell() {
  python3 - "$T/body" "$1" <<'PY'
import re, sys, html as H
doc = open(sys.argv[1]).read(); label = sys.argv[2]
m = re.search(r'<section aria-labelledby="setup-title">(.*?)</section>', doc, re.S)
sec = m.group(1) if m else ""
for li in re.findall(r'<li>(.*?)</li>', sec, re.S):
    if f"<b>{label}</b>" in li:
        p = re.search(r'class="pill ([a-z]+)"', li)
        text = H.unescape(re.sub(r'\s+', ' ', re.sub(r'<[^>]+>', ' ', li))).strip()
        print((p.group(1) if p else "none") + "\t" + text); break
else:
    print("missing\t")
PY
}
# celldone <id> <label> [text in the row] / cellnot <id> <label> [text in the row]
celldone() {
  local r st tx; r=$(cell "$2"); st=${r%%$'\t'*}; tx=${r#*$'\t'}
  if [ "$st" != done ]; then fail "$1" "\"$2\" row is $st, expected 통과: $tx"; return; fi
  if [ $# -ge 3 ] && ! grep -qF -- "$3" <<<"$tx"; then fail "$1" "\"$2\" row passes but lacks \"$3\": $tx"; return; fi
  pass "$1" "\"$2\" row 통과: $tx"
}
cellnot() {
  local r st tx; r=$(cell "$2"); st=${r%%$'\t'*}; tx=${r#*$'\t'}
  if [ "$st" = done ] || [ "$st" = missing ]; then fail "$1" "\"$2\" row is $st, expected not passed: $tx"; return; fi
  if [ $# -ge 3 ] && ! grep -qF -- "$3" <<<"$tx"; then fail "$1" "\"$2\" row lacks \"$3\": $tx"; return; fi
  pass "$1" "\"$2\" row not passed ($st): $tx"
}
# header_lacks <id> <href>: the page header has no link to <href>.
header_lacks() {
  if python3 -c 'import re,sys
d=open(sys.argv[1]).read(); m=re.search(r"<header>(.*?)</header>", d, re.S)
sys.exit(0 if m and ("href=\"%s\"" % sys.argv[2]) in m.group(1) else 1)' "$T/body" "$2"; then fail "$1" "header links to $2"
  else pass "$1" "header has no link to $2"; fi
}
# id_near <text> <route regex with one group>: the first id in the <li> that shows <text> (any case: the Hub keeps mails
# in lower case).
id_near() {
  python3 -c 'import re,sys
d=open(sys.argv[1]).read()
for p in d.split("<li"):
    if sys.argv[2].lower() in p.lower():
        m=re.search(sys.argv[3], p)
        if m: print(m.group(1)); break' "$T/body" "$1" "$2"
}
# snap <file>: the state of a plan or Story page (pills, answers, revision), without per-request values.
snap() {
  python3 -c 'import re,sys
d=open(sys.argv[1]).read(); d=re.sub(r"<style.*?</style>","",d,flags=re.S)
out=re.findall(r"class=\"pill[^\"]*\">([^<]*)",d)+re.findall(r"class=\"answer\">([^<]*)",d)+re.findall(r"name=\"revision\" value=\"([^\"]*)\"",d)
print("|".join(out))' "$T/body"
}
ID='([0-9a-f-]{36})'

# --- Common setup (docs/stories/hub-setup-first.qa.md) ---------------------------------------------------------------
# 사본 관리자: recover-admin link, then GET/POST /invite/<token>.
admin_link=$(PAZMO_HUB_DATA_DIR="$DATA_DIR" PAZMO_HUB_PUBLIC_URL="$PUBLIC_URL" node bin/pazmo-hub.mjs recover-admin 2>&1 | python3 -c 'import json,sys
for l in sys.stdin:
    try: print(json.loads(l)["adminReset"]); break
    except Exception: pass')
if [ -z "$admin_link" ]; then echo "FAIL setup: recover-admin printed no link"; exit 1; fi
req - GET "${admin_link#"$PUBLIC_URL"}"
req admin POST "${admin_link#"$PUBLIC_URL"}" --data-urlencode email=qa-admin@example.test --data-urlencode password=QaAdminPass-123 \
  --data-urlencode password2=QaAdminPass-123 --data-urlencode again=QaAdminPass-123 --data-urlencode label=qa-admin
[ "$CODE" = 303 ] || { echo "FAIL setup: admin reset answered $CODE"; exit 1; }
req admin GET /mac; C=$(csrf)
req admin POST /mac/exempt --data-urlencode csrf="$C" --data-urlencode on=1
req admin GET /board
[ "$CODE" = 200 ] || { echo "FAIL setup: exempted admin cannot open /board ($CODE $LOC)"; exit 1; }

# app-be: the copy has none, so the admin registers it (a full git URL: the bare example.test/team/app-be is refused).
req admin GET /repos
APPBE=$(id_near "<b>app-be</b>" "/repos/$ID/owners")
if [ -z "$APPBE" ]; then
  C=$(csrf); req admin POST /repos --data-urlencode csrf="$C" --data-urlencode name=app-be --data-urlencode remote=https://example.test/team/app-be.git
  req admin GET /repos; APPBE=$(id_near "<b>app-be</b>" "/repos/$ID/owners")
fi
[ -n "$APPBE" ] || { echo "FAIL setup: app-be not registered"; exit 1; }
PROJECT=$(sqlite3 -readonly "file:$DATA_DIR/team-hub/hub.sqlite?mode=ro" "select id from hub_projects order by created_at limit 1" 2>/dev/null)
PLAN=$(sqlite3 -readonly "file:$DATA_DIR/team-hub/hub.sqlite?mode=ro" "select id from hub_plans where state='questions' limit 1" 2>/dev/null)
STORY=$(sqlite3 -readonly "file:$DATA_DIR/team-hub/hub.sqlite?mode=ro" "select id from hub_stories where number=1" 2>/dev/null)

# new_member <session> <name> <mail> [repo ids...]: 시험 팀원. Sets MID (member id), FIRST (first redirect), FINAL (last page).
new_member() {
  local s=$1 name=$2 mail=$3; shift 3
  local extra=() r
  for r in "$@"; do extra+=(--data-urlencode "repo=$r"); done
  req admin GET /members; local c; c=$(csrf)
  req admin POST /invites --data-urlencode csrf="$c" --data-urlencode "name=$name" --data-urlencode "email=$mail" ${extra[@]+"${extra[@]}"}
  local inv; inv=$(grep -o '/invite/[A-Za-z0-9_-]\{43\}' "$T/body" | head -1)
  req - GET "$inv"
  req "$s" POST "$inv" --data-urlencode "password=QaPass-$s-12345" --data-urlencode "password2=QaPass-$s-12345" \
    --data-urlencode "again=QaPass-$s-12345" --data-urlencode "label=qa-$s"
  FIRST="$CODE $LOC"; follow "$s"; FINAL=$(cat "$T/body")
  cp "$T/body" "$T/final.$s"
  req admin GET /members; MID=$(id_near "$mail" "/members/$ID/")
  echo "$MID" > "$T/mid.$s"
}
# pair <session> <mac name>: 시험용 Mac 짝짓기. Sets TOK and MACID.
pair() {
  local w=0
  api POST /api/mac/start - "{\"name\":\"$2\"}"
  # The copy limits how many pairings may start in a while (429 RATE_LIMITED); wait for it like a person rerunning.
  while [ "$CODE" = 429 ] && [ $w -lt 1800 ]; do
    [ $w = 0 ] && echo "INFO pairing $2: 429 RATE_LIMITED, waiting"
    sleep 20; w=$((w+20)); api POST /api/mac/start - "{\"name\":\"$2\"}"
  done
  [ $w -gt 0 ] && echo "INFO pairing $2 started after ${w} s"
  local dc uc c; dc=$(jf deviceCode); uc=$(jf userCode)
  req "$1" GET "/mac/approve?code=$uc"; c=$(csrf)
  req "$1" POST /mac/approve --data-urlencode code="$uc" --data-urlencode csrf="$c"
  api POST /api/mac/token - "{\"deviceCode\":\"$dc\"}"
  TOK=$(jf macToken); MACID=$(jf macId)
}
hb() { api POST /api/mac/heartbeat "$1" "{\"state\":\"$2\",\"detail\":$3,\"until\":null}"; }
link() { api POST /api/mac/link "$1" "{\"repoId\":\"$2\"}"; }
add_owner() { req admin GET /repos; local c; c=$(csrf); req admin POST "/repos/$1/owners" --data-urlencode csrf="$c" --data-urlencode "member=$2"; }
# verified <session> <scenario>: a 시험 팀원 who owns app-be and passed the four rows like Q3. Sets TOK, MACID, MID.
verified() {
  new_member "$1" "QA $2" "qa-$2@example.test"; local mid=$MID
  add_owner "$APPBE" "$mid"
  pair "$1" "qa-mac-$2"; hb "$TOK" idle null; link "$TOK" "$APPBE"
  req "$1" GET /mac; MID=$mid
}

# --- Q1 [E1] ---------------------------------------------------------------------------------------------------------
new_member q1 "QA Q1" qa-Q1@example.test
Q1MID=$MID
if [ "$FIRST" = "303 /mac" ]; then pass Q1 "POST /invite answers 303 Location: /mac"; else fail Q1 "POST /invite answered \"$FIRST\""; fi
cp "$T/final.q1" "$T/body"
status Q1 "last screen" 200 "이 Mac 연결"
seen Q1 "last screen" "설치가 확인되면 허브를 쓸 수 있습니다"
for h in /board /tasks /members /repos; do header_lacks Q1 "$h"; done

# --- Q2 [E2] ---------------------------------------------------------------------------------------------------------
for p in / /board /tasks /repos /stories/1 "/plans/$PLAN" /plans/qa-no-such-plan; do
  req q1 GET "$p"; to_mac Q2 "GET $p"
  for t in "Story 보드" "인사말 도구" "테스트 스토리" "be에 add(a,b)" "팀 레포" "story-test-be"; do
    if grep -qF -- "$t" "$T/body"; then fail Q2 "GET $p body shows \"$t\""; fi
  done
  follow q1; if [ "$CODE" = 200 ] && grep -qF "이 Mac 연결" "$T/body"; then pass Q2 "GET $p followed: \"이 Mac 연결\""; else fail Q2 "GET $p followed: $CODE, no \"이 Mac 연결\""; fi
done

# --- Q7 [E6] ---------------------------------------------------------------------------------------------------------
req admin GET "/plans/$PLAN"; PLAN_BEFORE=$(snap)
req admin GET "/stories/$STORY"; STORY_BEFORE=$(snap)
req q1 GET /mac; C=$(csrf)
req q1 POST /projects --data-urlencode csrf="$C" --data-urlencode "name=QA-hub-setup-first 거절 프로젝트" --data-urlencode "repo=$APPBE" --data-urlencode "base-$APPBE=main" --data-urlencode base=main
to_mac Q7 "POST /projects"
req q1 POST "/projects/$PROJECT/plans" --data-urlencode csrf="$C" --data-urlencode "title=QA-hub-setup-first 거절 확인" --data-urlencode "intent=QA 거절 확인용 기획입니다." --data-urlencode risk=normal
to_mac Q7 "POST /projects/<id>/plans"
req q1 POST "/plans/$PLAN/answer" --data-urlencode csrf="$C" --data-urlencode "answer=QA 거절 답" --data-urlencode "a1=QA 거절 답" --data-urlencode revision=2
to_mac Q7 "POST /plans/<id>/answer"
req q1 POST "/plans/$PLAN/approve" --data-urlencode csrf="$C" --data-urlencode revision=2
to_mac Q7 "POST /plans/<id>/approve"
req q1 POST "/stories/$STORY/approve" --data-urlencode csrf="$C"
to_mac Q7 "POST /stories/<id>/approve"
req q1 POST /me/auto-work --data-urlencode csrf="$C" --data-urlencode on=1 --data-urlencode back=/board
to_mac Q7 "POST /me/auto-work"
req q1 POST /invites --data-urlencode csrf="$C" --data-urlencode "name=QA reject" --data-urlencode email=qa-reject@example.test
to_mac Q7 "POST /invites"
req q1 POST "/members/$Q1MID/setup-exempt" --data-urlencode csrf="$C" --data-urlencode on=1
to_mac Q7 "POST /members/<own id>/setup-exempt"
req admin GET /board
lacks Q7 "admin board" "QA-hub-setup-first 거절 프로젝트"
lacks Q7 "admin board" "QA-hub-setup-first 거절 확인"
req admin GET "/plans/$PLAN"
if [ "$(snap)" = "$PLAN_BEFORE" ]; then pass Q7 "plan answers/state unchanged: $PLAN_BEFORE"; else fail Q7 "plan changed: \"$PLAN_BEFORE\" -> \"$(snap)\""; fi
req admin GET "/stories/$STORY"
if [ "$(snap)" = "$STORY_BEFORE" ]; then pass Q7 "Story approval state unchanged: ${STORY_BEFORE%%|*}"; else fail Q7 "Story changed: \"$STORY_BEFORE\" -> \"$(snap)\""; fi
req admin GET /members
lacks Q7 "team page" "qa-reject@example.test"
ROW=$(python3 -c 'import sys
for p in open(sys.argv[1]).read().split("<li"):
    if "qa-q1@example.test" in p.lower(): print(p)' "$T/body")
[ -n "$ROW" ] || fail Q7 "team page has no row for qa-Q1@example.test"
if grep -qF "설치 확인 면제" <<<"$ROW"; then fail Q7 "test member row shows \"설치 확인 면제\""; else pass Q7 "test member row: no \"설치 확인 면제\""; fi
req q1 GET /board; to_mac Q7 "member GET /board after the POSTs"

# --- Q21 [Unchanged] -------------------------------------------------------------------------------------------------
req q1 GET /mac
status Q21 "GET /mac" 200 "curl -fsSL https://hub.example.test/install.sh | sh"
seen Q21 "GET /mac" 'data-copy-target="copy-value">복사</button>'
seen Q21 "GET /mac" "이 명령이 하는 일"

# --- Q8 [E6] ---------------------------------------------------------------------------------------------------------
for s in q8a q8b q8c; do req "$s" POST /login --data-urlencode email=qa-Q1@example.test --data-urlencode password=QaPass-q1-12345; done
req q8a GET /account; not_mac Q8 "GET /account"; status Q8 "GET /account" 200 "내 로그인"
C=$(csrf)
req q8a POST /account/logout-others --data-urlencode csrf="$C"; not_mac Q8 "POST /account/logout-others"
req q8d POST /login --data-urlencode email=qa-Q1@example.test --data-urlencode password=QaPass-q1-12345
req q8a GET /account; C=$(csrf)
DEV=$(grep -o 'action="/account/devices/[0-9a-f-]\{36\}/logout"' "$T/body" | tail -1 | sed 's|.*/devices/||;s|/logout"||')
if [ -z "$DEV" ]; then fail Q8 "/account shows no device of session D"; fi
req q8a POST "/account/devices/$DEV/logout" --data-urlencode csrf="$C"; not_mac Q8 "POST /account/devices/<id>/logout"
for s in q8b q8c q8d; do req "$s" GET /account; signed_out Q8 "session ${s#q8} GET /account"; done
req q8a POST /logout --data-urlencode csrf="$C"; not_mac Q8 "POST /logout"
req q8a GET /account; signed_out Q8 "session a GET /account after /logout"

# --- Q3 [E3] ---------------------------------------------------------------------------------------------------------
new_member q3 "QA Q3" qa-Q3@example.test; Q3MID=$MID
add_owner "$APPBE" "$Q3MID"
pair q3 qa-mac-Q3
req q3 GET /mac
celldone Q3 "Mac 연결됨" "qa-mac-Q3"
hb "$TOK" idle null
req q3 GET /mac
celldone Q3 "Office 켜짐"; celldone Q3 "실행기 준비됨"
cellnot Q3 "담당 레포 연결됨"
link "$TOK" "$APPBE"
req q3 GET /mac
celldone Q3 "담당 레포 연결됨" "담당 레포 연결됨(app-be)"
seen Q3 "/mac" "설치 확인 완료"; seen Q3 "/mac" ">허브로 가기</a>"
req q3 GET /board; board Q3 "GET /board"
Q3TOK=$TOK

# --- Q5 [E4] ---------------------------------------------------------------------------------------------------------
new_member q5 "QA Q5" qa-Q5@example.test
pair q5 qa-mac-Q5; Q5TOK=$TOK
for d in '"claude: not_ready"' '"claude: login"'; do
  hb "$TOK" limited "$d"
  req q5 GET /mac
  celldone Q5 "Office 켜짐"
  cellnot Q5 "실행기 준비됨" "아직: claude 로그인이 필요합니다"
  lacks Q5 "/mac after $d" "설치 확인 완료"; lacks Q5 "/mac after $d" "허브로 가기"
  req q5 GET /board; to_mac Q5 "GET /board after $d"
  req q5 GET /tasks; to_mac Q5 "GET /tasks after $d"
done

# --- Q6 [E5] ---------------------------------------------------------------------------------------------------------
new_member q6 "QA Q6" qa-Q6@example.test
pair q6 qa-mac-Q6
api GET /api/mac/repos "$TOK"
if [ "$(jf repos)" = "[]" ]; then pass Q6 "GET /api/mac/repos: {\"repos\":[]}"; else fail Q6 "GET /api/mac/repos: $(cat "$T/body")"; fi
hb "$TOK" idle null
req q6 GET /mac
celldone Q6 "담당 레포 연결됨" "담당 레포 없음"
seen Q6 "/mac" "설치 확인 완료"
req q6 GET /board; board Q6 "GET /board"

# --- Q9 [E7] ---------------------------------------------------------------------------------------------------------
# Q5's member is the same kind (no repo, a paired test Mac): reused, so the run stays under the copy's pairing limit.
cp "$T/ck.q5" "$T/ck.q9"; TOK=$Q5TOK
hb "$TOK" limited '"claude: plugin-unlisted team-plugin@org-market"'
req q9 GET /mac
cellnot Q9 "실행기 준비됨" "아직: 회사 플러그인 team-plugin이 허용되지 않았습니다"
CMD=$(python3 -c 'import re,sys
d=open(sys.argv[1]).read(); m=re.search(r"<b>실행기 준비됨</b>(.*?)</li>", d, re.S)
c=re.search(r"<pre[^>]*>([^<]*)</pre>", m.group(1)) if m else None
print(c.group(1) if c else "")' "$T/body")
if [ -n "$CMD" ]; then pass Q9 "runner row shows the allow command: $CMD"; else fail Q9 "runner row shows no command"; fi
req q9 GET /board; to_mac Q9 "GET /board after plugin-unlisted"
hb "$TOK" limited '"claude: plugin-refused team-plugin@org-market"'
req q9 GET /mac; cellnot Q9 "실행기 준비됨"
req q9 GET /board; to_mac Q9 "GET /board after plugin-refused"
hb "$TOK" idle null
req q9 GET /mac; celldone Q9 "실행기 준비됨"; seen Q9 "/mac after idle" "설치 확인 완료"
req q9 GET /board; board Q9 "GET /board after idle"

# --- Q14 [E11] -------------------------------------------------------------------------------------------------------
new_member q14 "QA 담당 레포 팀원" qa-e11@example.test "$APPBE"
pair q14 qa-mac-e11
hb "$TOK" idle null
link "$TOK" "$APPBE"
api GET /api/mac/repos "$TOK"
if grep -qF "\"repoId\":\"$APPBE\",\"name\":\"app-be\"" "$T/body"; then pass Q14 "GET /api/mac/repos lists app-be ($APPBE)"; else fail Q14 "GET /api/mac/repos: $(cat "$T/body")"; fi
req q14 GET /mac
celldone Q14 "담당 레포 연결됨" "담당 레포 연결됨(app-be)"
seen Q14 "/mac" "설치 확인 완료"
req admin GET /repos
OWN=$(python3 -c 'import re,sys
for p in open(sys.argv[1]).read().split("<li"):
    if "<b>app-be</b>" in p:
        m=re.search(r"<p>담당자: ([^<]*)</p>", p); print(m.group(1) if m else ""); break' "$T/body")
if grep -qF "QA 담당 레포 팀원" <<<"$OWN"; then pass Q14 "app-be 담당자: $OWN"; else fail Q14 "app-be 담당자: \"$OWN\""; fi

# --- Q17 [E12] -------------------------------------------------------------------------------------------------------
verified q17 Q17; Q17MAC=$MACID; Q17TOK=$TOK
req q17 GET /board; board Q17 "verified member GET /board before revoke"
req q17 GET /mac; C=$(csrf)
req q17 POST "/macs/$Q17MAC/revoke" --data-urlencode csrf="$C"
# The 해제 form sits on /mac, so its answer returns there; it is accepted when the Mac is gone afterwards.
REVOKE="$CODE ${LOC:-}"
req q17 GET /mac
if python3 -c 'import re,sys
d=open(sys.argv[1]).read(); m=re.search(r"<h2>내 Mac</h2>(.*?)</section>", d, re.S)
sys.exit(0 if m and "qa-mac-Q17<" not in m.group(1) else 1)' "$T/body"; then pass Q17 "POST /macs/<own Mac>/revoke accepted [$REVOKE]: qa-mac-Q17 no longer under 내 Mac"
else fail Q17 "POST /macs/<own Mac>/revoke [$REVOKE]: qa-mac-Q17 still under 내 Mac"; fi
hb "$Q17TOK" idle null
if [ "$CODE" != 200 ]; then pass Q17 "the revoked Mac's report is refused [$CODE]"; else fail Q17 "the revoked Mac's report is still accepted"; fi
req q17 GET /board; to_mac Q17 "GET /board after revoke"
pair q17 qa-mac-Q17b; hb "$TOK" idle null
req q17 GET /board; to_mac Q17 "GET /board with the new Mac before linking app-be"
link "$TOK" "$APPBE"
req q17 GET /mac; seen Q17 "/mac after linking" "설치 확인 완료"; seen Q17 "/mac after linking" ">허브로 가기</a>"
req q17 GET /board; board Q17 "GET /board after linking"

# --- Q18 [E12] -------------------------------------------------------------------------------------------------------
# Q17's member, verified again with its new Mac, is a verified member who has not revoked since (fewer pairings).
cp "$T/ck.q17" "$T/ck.q18"
req q18 GET /board; board Q18 "verified member GET /board"
pair q18 qa-mac-Q18b
req q18 GET /board; to_mac Q18 "GET /board right after pairing a new Mac"
hb "$TOK" idle null; link "$TOK" "$APPBE"
req q18 GET /mac; seen Q18 "/mac after the new Mac passes" "설치 확인 완료"
req q18 GET /board; board Q18 "GET /board after the new Mac passes"

# --- Q19 [Unchanged] -------------------------------------------------------------------------------------------------
new_member q19 "QA Q19" qa-Q19@example.test; add_owner "$APPBE" "$MID"
req q19 GET /install.sh; not_mac Q19 "GET /install.sh"; status Q19 "GET /install.sh" 200 "#!/bin/sh"
api POST /api/mac/start - '{"name":"qa-mac-Q19"}' q19; not_mac Q19 "POST /api/mac/start"
DC=$(jf deviceCode); UC=$(jf userCode); AU=$(jf approveUrl)
if [ "$CODE" = 200 ] && [ -n "$DC" ] && [ -n "$UC" ] && [ -n "$AU" ]; then pass Q19 "POST /api/mac/start [200] deviceCode, userCode, approveUrl=$AU"; else fail Q19 "POST /api/mac/start: $CODE $(cat "$T/body")"; fi
req q19 GET "/mac/approve?code=$UC"; C=$(csrf); req q19 POST /mac/approve --data-urlencode code="$UC" --data-urlencode csrf="$C"
api POST /api/mac/token - "{\"deviceCode\":\"$DC\"}" q19; not_mac Q19 "POST /api/mac/token"
TOK=$(jf macToken)
if [ "$CODE" = 200 ] && [ "$(jf state)" = approved ] && [ -n "$TOK" ] && [ -n "$(jf macId)" ]; then pass Q19 "POST /api/mac/token [200] state approved, macToken, macId"; else fail Q19 "POST /api/mac/token: $CODE $(cat "$T/body")"; fi
hb "$TOK" limited '"claude: login"'; not_mac Q19 "POST /api/mac/heartbeat"; status Q19 "POST /api/mac/heartbeat" 200 '"ok":true'
link "$TOK" "$APPBE"; not_mac Q19 "POST /api/mac/link"; status Q19 "POST /api/mac/link" 200 "\"repoName\":\"app-be\""
api GET /api/mac/repos "$TOK" "" q19; not_mac Q19 "GET /api/mac/repos"; status Q19 "GET /api/mac/repos" 200 "\"repoId\":\"$APPBE\",\"name\":\"app-be\""
req q19 GET /api/link/qa-check; not_mac Q19 "GET /api/link/qa-check"
if grep -q '^content-type: application/json' "$T/hdr"; then pass Q19 "GET /api/link/qa-check answers itself [$CODE] $(head -c 80 "$T/body")"; else fail Q19 "GET /api/link/qa-check: $CODE $(head -c 80 "$T/body")"; fi
req q19 GET /board; to_mac Q19 "member still unconfirmed: GET /board"

# --- Q20 [Unchanged] -------------------------------------------------------------------------------------------------
req - GET /login; not_mac Q20 "GET /login"; seen Q20 "login screen" 'name="email"'; seen Q20 "login screen" 'name="password"'
req admin GET /members; C=$(csrf)
req admin POST /invites --data-urlencode csrf="$C" --data-urlencode "name=QA Q20" --data-urlencode email=qa-Q20@example.test
INV=$(grep -o '/invite/[A-Za-z0-9_-]\{43\}' "$T/body" | head -1)
req admin GET /members; C=$(csrf)
req admin POST "/members/$Q1MID/password-reset" --data-urlencode csrf="$C"
RST=$(grep -o '/invite/[A-Za-z0-9_-]\{43\}' "$T/body" | head -1)
for p in "$INV" "$RST"; do
  req - GET "$p"; not_mac Q20 "GET /invite/<token>"
  for f in password password2 label; do seen Q20 "GET ${p:0:16}…" "name=\"$f\""; done
  seen Q20 "GET ${p:0:16}… password2 label" "비밀번호 확인"
  if grep -qF '<label>메일' "$T/body"; then seen Q20 "GET ${p:0:16}… asks the mail" 'name="email"'; else echo "INFO Q20 GET ${p:0:16}…: does not ask the mail"; fi
done
echo "SKIP Q20 /account/setup: needs a member of the copy who has a session but no password; no such session can be made from outside the app"

# --- Q22 [quality: a11y-scan] ----------------------------------------------------------------------------------------
echo "SKIP Q22: the pinned axe CLI opens a URL without the member's session, so it scans the sign-in page, not the /mac states; the repository has no browser test runner"

# --- Q13 [E10], Q16 [E12]: one 190 s wait for both -------------------------------------------------------------------
# Q16: Q3's verified member (q3) stops reporting.
# Q13: two members of the copy from before this change (A, PL), passwords set through the admin's reset links.
OLD_A=$(sqlite3 -readonly "file:$DATA_DIR/team-hub/hub.sqlite?mode=ro" "select id from hub_members where name='A'" 2>/dev/null)
OLD_B=$(sqlite3 -readonly "file:$DATA_DIR/team-hub/hub.sqlite?mode=ro" "select id from hub_members where name='PL'" 2>/dev/null)
reset_old() { # reset_old <session> <member id> <mail>
  req admin GET /members; local c; c=$(csrf)
  req admin POST "/members/$2/password-reset" --data-urlencode csrf="$c"
  local l; l=$(grep -o '/invite/[A-Za-z0-9_-]\{43\}' "$T/body" | head -1)
  req - GET "$l"
  req "$1" POST "$l" --data-urlencode "email=$3" --data-urlencode "password=QaPass-$1-12345" --data-urlencode "password2=QaPass-$1-12345" \
    --data-urlencode "again=QaPass-$1-12345" --data-urlencode "label=qa-$1"
}
reset_old q13a "$OLD_A" qa-Q13a@example.test
reset_old q13b "$OLD_B" qa-Q13b@example.test
pair q13a qa-mac-Q13a; hb "$TOK" idle null
api GET /api/mac/repos "$TOK"
for r in $(python3 -c 'import json,sys; [print(x["repoId"]) for x in json.load(open(sys.argv[1]))["repos"]]' "$T/body"); do link "$TOK" "$r"; done
req q13a GET /account; C=$(csrf); req q13a POST /logout --data-urlencode csrf="$C"
req q13a POST /login --data-urlencode email=qa-Q13a@example.test --data-urlencode password=QaPass-q13a-12345
not_mac Q13 "A POST /login"; follow q13a; board Q13 "A after login (hops:$PATHS)"
req q13b POST /login --data-urlencode email=qa-Q13b@example.test --data-urlencode password=QaPass-q13b-12345
req q13b GET /; to_mac Q13 "B GET /"
req q13b GET /board; to_mac Q13 "B GET /board"
echo "INFO waiting 190 s with no status report (Q13 A, Q16)"
sleep 190
req q13a GET /board; board Q13 "A GET /board 190 s after the last report"
req q3 GET /board; not_mac Q16 "GET /board 190 s after the last report"; board Q16 "GET /board 190 s after the last report"
req q3 GET /tasks; not_mac Q16 "GET /tasks 190 s after the last report"; status Q16 "GET /tasks 190 s after the last report" 200
req q3 GET /mac; echo "INFO Q16 precondition, \"Office 켜짐\" row now: $(cell "Office 켜짐" | tr '\t' ' ')"

exit $failed
