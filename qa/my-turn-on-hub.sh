#!/usr/bin/env bash
# QA checks for docs/stories/my-turn-on-hub.md. Run through qa/my-turn-on-hub.run.sh, which makes the Hub, the test data,
# the test Macs and the signed-in proxy, and calls:
#   BASE_URL=http://127.0.0.1:<port> QA_T=<its temp folder> QA_DB=<hub.sqlite> A11Y_BASE=<proxy> bash qa/my-turn-on-hub.sh
# QA_CLAUDE=0 skips the checks that run this Mac's claude (they print SKIP).
set -u
BASE_URL="${BASE_URL:?set BASE_URL}"
QA_T="${QA_T:?set QA_T}"
QA_DB="${QA_DB:?set QA_DB}"
ROOT=$(git rev-parse --show-toplevel) || exit 1
HOOK="$ROOT/plugins/pazmo-office/scripts/office-waiting.sh"
HUB=https://hub.example.test
failed=0
# shellcheck disable=SC1091
. "$QA_T/state/ids"
AS=pl
fetch() { curl -sS --max-time 15 -H "Host: hub.example.test" -H "Cookie: pazmo_hub=$(cat "$QA_T/state/session.$AS")" -w '\n%{http_code}' "$BASE_URL$1"; }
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
# needs: the viewer's 확인할 것 on /, one line per link: <row word>\t<href>\t<the link's text as read>; nothing when the
# box is not there. needs_html: the box's HTML.
needs_html() { local out; out=$(fetch "/") || return 1
  node -e 'let h=require("fs").readFileSync(0,"utf8");h=h.slice(0,h.lastIndexOf("\n"));const a=h.indexOf("<section class=\"needs\"");process.stdout.write(a<0?"":h.slice(a,h.indexOf("</section>",a)+10))' <<<"$out"; }
needs() { needs_html | node -e '
const h=require("fs").readFileSync(0,"utf8");const text=(s)=>s.replace(/<[^>]+>/g,"").replace(/&#(\d+);/g,(_,n)=>String.fromCharCode(n)).replace(/&amp;/g,"&").replace(/\s+/g," ").trim();
for (const li of h.split("<li>").slice(1)) { const word=text((/<span class="pill [a-z]+">([^<]*)<\/span>/.exec(li)||[])[1]||"");
  for (const m of li.matchAll(/<a href="([^"]+)">([\s\S]*?)<\/a>/g)) console.log(`${word}\t${m[1]}\t${text(m[2])}`); }'; }
# has <id> <what> <haystack> <text>, hasnt <id> <what> <haystack> <text>, same <id> <what> <got> <expected>
has() { if grep -qF -- "$4" <<<"$3"; then echo "PASS $1 $2: $4"; else echo "FAIL $1 $2: missing \"$4\""; failed=1; fi; }
hasnt() { if grep -qF -- "$4" <<<"$3"; then echo "FAIL $1 $2: shows \"$4\""; failed=1; else echo "PASS $1 $2: no \"$4\""; fi; }
same() { if [ "$3" = "$4" ]; then echo "PASS $1 $2: $(head -c 300 <<<"$3" | tr '\n' '|')"; else
  echo "FAIL $1 $2: got \"$(head -c 600 <<<"$3" | tr '\n' '|')\", expected \"$(head -c 600 <<<"$4" | tr '\n' '|')\""; failed=1; fi; }
# hook <wrapper or ""> [HOME]: the plugin's new-conversation hook as Claude Code runs it; prints "<exit> <ms>" on the
# first line, then what it printed.
hook() { local s e out rc
  s=$(node -p 'Date.now()')
  if [ -n "$1" ]; then out=$(PAZMO_MAC_COMMAND="$1" sh "$HOOK" </dev/null 2>&1); rc=$?
  else out=$(env -u PAZMO_MAC_COMMAND HOME="$2" sh "$HOOK" </dev/null 2>&1); rc=$?; fi
  e=$(node -p 'Date.now()'); printf '%s %s\n%s' "$rc" "$((e - s))" "$out"; }
# silent <id> <what> <wrapper or ""> [HOME]: the hook says nothing, exits 0 and is done in under 5 seconds (E4).
silent() { local r head body rc ms; r=$(hook "$3" "${4:-}"); head=${r%%$'\n'*}; body=${r#*$'\n'}; [ "$head" = "$r" ] && body=""
  rc=${head%% *}; ms=${head#* }
  if [ "$rc" = 0 ] && [ -z "$body" ] && [ "$ms" -lt 5000 ]; then echo "PASS $1 $2: no output, exit 0, ${ms} ms"
  else echo "FAIL $1 $2: exit $rc, ${ms} ms, output \"$(head -c 300 <<<"$body" | tr '\n' '|')\""; failed=1; fi; }
mac() { local w="$1"; shift; "$QA_T/bin/mac-$w" "$@" 2>"$QA_T/mac-$w.err"; }

# ---- E1: 확인할 것 says how long each item waited.
PL_NEEDS=$(needs)
has E1 "/ 확인할 것 (QA PL), kit 최종 리뷰 2일째" "$PL_NEEDS" "QA 차단 API app-be · 2일째"
has E1 "/ 확인할 것 (QA PL), failed Task 3시간째" "$PL_NEEDS" "QA 실패한 작업 Story Task Story #$S1_N · 3시간째"
has E1 "/ 확인할 것 (QA PL), Story 1일째" "$PL_NEEDS" "QA 승인 기다리는 Story · 1일째"
has E1 "/ 확인할 것 (QA PL), split 방금" "$PL_NEEDS" "QA 나누기 기획 · 방금"
has E1 "/ 확인할 것 (QA PL), second review 방금" "$PL_NEEDS" "QA 두 번째 리뷰 기획 app-fe · 방금"
same E1 "/ 확인할 것 (QA PL), every link ends with how long it waited" "$(grep -cvE ' · (방금|[0-9]+시간째|[0-9]+일째)$' <<<"$PL_NEEDS")" "0"

# ---- U1, U4: the box's title, words and reasons as they were; the waited words change nothing.
BOX=$(needs_html)
# The box as read: tags dropped (a reason's sentences are spans of their own).
BOX_TEXT=$(node -e 'process.stdout.write(require("fs").readFileSync(0,"utf8").replace(/<[^>]+>/g,"").replace(/&#(\d+);/g,(_,n)=>String.fromCharCode(n)).replace(/&amp;/g,"&").replace(/\s+/g," "))' <<<"$BOX")
has U1 "/ 확인할 것 title" "$BOX" '<h2 id="needs">확인할 것 <span class="count">5</span></h2>'
has U1 "/ 확인할 것 final review reason" "$BOX_TEXT" "kit의 최종 리뷰가 나왔습니다. 기획 화면에서 읽고 수락, 고쳐서 수락, 방향이 다름 중에서 답하세요."
has U1 "/ 확인할 것 approval reason" "$BOX_TEXT" "모든 Task가 끝났습니다. Story 화면에서 결과를 확인하고 승인하세요."
has U1 "/ 확인할 것 split reason" "$BOX_TEXT" "레포 나누기 제안이 나왔습니다. 기획 화면에서 확인하고 [이대로 시작]을 누르세요."
has U1 "/ 확인할 것 failed Task reason" "$BOX_TEXT" "AI 사용 한도가"
for w in "멈춤(실패)" "최종 리뷰" "승인 대기"; do has U1 "/ 확인할 것 row word" "$BOX" ">$w</span>"; done
for x in "<form" "<button" "<input"; do hasnt U4 "/ 확인할 것 has no control" "$BOX" "$x"; done
snap() { node -e '
const { DatabaseSync } = require("node:sqlite"); const db = new DatabaseSync(process.argv[1], { readOnly: true });
const h = require("crypto").createHash("sha256");
for (const t of ["hub_kit_plans","hub_kit_shares","hub_stories","hub_story_tasks","hub_kit_messages"]) h.update(JSON.stringify(db.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all()));
console.log(h.digest("hex"));' "$QA_DB"; }
BEFORE=$(snap)

# ---- E2: the Mac's `mac waiting` (the hub's /api/mac/waiting through this branch's Office code), its order the board's.
PL_WAIT=$(mac pl mac waiting); rc=$?
same E2 "mac waiting (QA PL) exit" "$rc" "0"
same E2 "mac waiting (QA PL) header" "$(head -1 <<<"$PL_WAIT")" "허브에서 기다리는 것 5건:"
has E2 "mac waiting (QA PL) kit final review line" "$PL_WAIT" "· 최종 리뷰 — QA 차단 API (app-be), 2일째 — $HUB/plans/$K1"
has E2 "mac waiting (QA PL) second review line" "$PL_WAIT" "· 최종 리뷰 — QA 두 번째 리뷰 기획 (app-fe), 방금 — $HUB/plans/$K4"
has E2 "mac waiting (QA PL) old-way Story line (no repo, no brackets)" "$PL_WAIT" "· 승인 대기 — QA 승인 기다리는 Story, 1일째 — $HUB/stories/$S2"
has E2 "mac waiting (QA PL) failed Task line" "$PL_WAIT" "QA 실패한 작업 Story Task (Story #$S1_N), 3시간째 — $HUB/tasks/$S1_TASK"
case "$(sed -n 2p <<<"$PL_WAIT")" in "· 멈춤(실패) — "*) echo "PASS E2 mac waiting (QA PL) stopped first: $(sed -n 2p <<<"$PL_WAIT")" ;; *) echo "FAIL E2 mac waiting (QA PL) stopped first: $(sed -n 2p <<<"$PL_WAIT")"; failed=1 ;; esac
# The items and their order as the board shows them: each link's page and its row word.
BOARD_ORDER=$(awk -F'\t' '{print $1 " " $2}' <<<"$PL_NEEDS")
MAC_ORDER=$(tail -n +2 <<<"$PL_WAIT" | sed -E "s|^· (.*) — .* — $HUB(/.*)$|\1 \2|")
same E2 "mac waiting (QA PL) items and order = the board's 확인할 것 (word, page)" "$MAC_ORDER" "$BOARD_ORDER"

# ---- E6: nobody else's turn; QA 둘째 sees their own plan only; nothing waits on QA 셋째.
hasnt E6 "/ 확인할 것 (QA PL)" "$PL_NEEDS" "QA 둘째의 기획"
hasnt E6 "mac waiting (QA PL)" "$PL_WAIT" "QA 둘째의 기획"
AS=m2; M2_NEEDS=$(needs); AS=pl
same E6 "/ 확인할 것 (QA 둘째)" "$M2_NEEDS" "$(printf '최종 리뷰\t/plans/%s\tQA 둘째의 기획 app-fe · 방금' "$K3")"
M2_WAIT=$(mac m2 mac waiting)
same E6 "mac waiting (QA 둘째)" "$M2_WAIT" "$(printf '허브에서 기다리는 것 1건:\n· 최종 리뷰 — QA 둘째의 기획 (app-fe), 방금 — %s/plans/%s' "$HUB" "$K3")"
AS=m3; M3_BOX=$(needs_html); AS=pl
same E6 "/ (QA 셋째) has no 확인할 것" "$M3_BOX" ""
M3_WAIT=$(mac m3 mac waiting); rc=$?
same E3 "mac waiting (QA 셋째, nothing waits) prints nothing, exit 0" "$rc:$M3_WAIT" "0:"
code=$(curl -s -o /dev/null -w '%{http_code}' -H "Host: hub.example.test" -H "X-Pazmo-Hub-Protocol: 4" "$BASE_URL/api/mac/waiting")
same E6 "GET /api/mac/waiting without a Mac token" "$code" "401"
code=$(curl -s -o /dev/null -w '%{http_code}' -H "Host: hub.example.test" -H "X-Pazmo-Hub-Protocol: 4" -H "Cookie: pazmo_hub=$(cat "$QA_T/state/session.pl")" "$BASE_URL/api/mac/waiting")
same E6 "GET /api/mac/waiting with only a browser session" "$code" "401"

# ---- E2, E3: the plugin's hook (as Claude Code runs it) and its place in the plugin.
same E2 "hooks/hooks.json: one SessionStart hook, matcher startup, a command" "$(node -e '
const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const ev=Object.keys(j.hooks);const s=j.hooks.SessionStart;
console.log(JSON.stringify([ev,s.map(x=>x.matcher),s.flatMap(x=>x.hooks.map(h=>h.type))]))' "$ROOT/plugins/pazmo-office/hooks/hooks.json")" '[["SessionStart"],["startup"],["command"]]'
r=$(hook "$QA_T/bin/mac-pl"); head=${r%%$'\n'*}; HOOK_PL=${r#*$'\n'}
same E2 "hook (QA PL) exit" "${head%% *}" "0"
same E2 "hook (QA PL) note, then the Office's lines as they are" "$(sed -n '4,$p' <<<"$HOOK_PL")" "$PL_WAIT"
has E2 "hook (QA PL) asks Claude to start its first answer with them" "$HOOK_PL" "이번 대화에서 처음 답할 때, 답의 맨 앞에 아래 줄들을 그대로 먼저 보여 주고"
hasnt E2 "hook (QA PL) plain text, no systemMessage" "$HOOK_PL" "systemMessage"
silent E3 "hook (QA 셋째, nothing waits)" "$QA_T/bin/mac-m3"

# ---- E4: an Office VM that is off, no Office, a hub out of reach, an older Mac command, an Office that never answers.
silent E4 "hook, Office VM off" "$QA_T/bin/mac-vmoff"
same E4 "Office VM off: the Mac command only asked docker if it answers" "$(cat "$QA_T/homes/vmoff/docker.log")" "--host unix://$QA_T/homes/vmoff/.colima/pazmo-office/docker.sock version --format {{.Server.Version}}"
same E4 "Office VM off: colima never called (the VM stays off)" "$(cat "$QA_T/homes/vmoff/colima.log" 2>/dev/null)" ""
silent E4 "hook, Office container stopped" "$QA_T/bin/mac-officeoff"
hasnt E4 "Office container stopped: nothing started (no docker run/start/exec)" "$(cut -d' ' -f3 "$QA_T/homes/officeoff/docker.log" | sort -u | tr '\n' ' ')" "run"
hasnt E4 "Office container stopped: nothing started (no docker start)" "$(cut -d' ' -f3 "$QA_T/homes/officeoff/docker.log" | sort -u | tr '\n' ' ')" "start"
hasnt E4 "Office container stopped: nothing started (no docker exec)" "$(cut -d' ' -f3 "$QA_T/homes/officeoff/docker.log" | sort -u | tr '\n' ' ')" "exec"
same E4 "Office container stopped: colima never called" "$(cat "$QA_T/homes/officeoff/colima.log" 2>/dev/null)" ""
silent E4 "hook, no Office command (PAZMO_MAC_COMMAND names nothing)" "$QA_T/bin/mac-none"
mkdir -p "$QA_T/homes/empty"
silent E4 "hook, no Office (HOME without ~/.pazmo/bin/pazmo-office, no PAZMO_MAC_COMMAND)" "" "$QA_T/homes/empty"
silent E4 "hook, hub out of reach" "$QA_T/bin/mac-nohub"
mac nohub mac waiting >/dev/null; same E4 "hub out of reach: mac waiting fails (exit)" "$?" "1"
silent E4 "hook, Mac command from before mac waiting (base a8b205f)" "$QA_T/bin/mac-old"
mac old mac waiting >/dev/null; rc=$?
same E4 "the older Mac command does not know mac waiting (exit, usage on stderr)" "$rc $(grep -c '^사용법: ~/.pazmo/bin/pazmo-office' "$QA_T/mac-old.err")" "2 1"
silent E4 "hook, Office that never answers (4 s limit)" "$QA_T/bin/mac-hangs"

# ---- U4: asking and showing changed nothing on the Hub.
same U4 "plans, shares, Stories, Tasks unchanged by GET / and /api/mac/waiting" "$(snap)" "$BEFORE"
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST -H "Host: hub.example.test" -H "Origin: $HUB" -H "X-Pazmo-Hub-Protocol: 4" -H "Content-Type: application/json" --data '{}' "$BASE_URL/api/mac/waiting")
same U4 "POST /api/mac/waiting is not a route (read only)" "$code" "405"

# ---- U2, U3: the plugin's other parts, mac status and team plan status, as before.
git -C "$ROOT" diff --quiet a8b205f29ddede881f2dd0a162c05c74e73018a1 HEAD -- plugins/pazmo-office/skills plugins/pazmo-office/scripts/office-manage.sh plugins/pazmo-office/scripts/office-install.sh
same U2 "skills office-install, office-manage, pazmo-hub-upload, pazmo-hub-finish and office-manage.sh unchanged since the base" "$?" "0"
MS=$(HOME="$QA_T/homes/pl" PAZMO_BREW_PREFIX="$QA_T/brew" sh "$ROOT/plugins/pazmo-office/scripts/office-manage.sh" status); rc=$?
same U2 "sh office-manage.sh status (exit)" "$rc" "0"
has U2 "sh office-manage.sh status" "$MS" "Mac 연결됨: 통과"
MS2=$(mac pl mac status); rc=$?
same U3 "mac status (exit)" "$rc" "0"
same U3 "mac status = what office-manage.sh said" "$MS2" "$MS"
# The Mac command's text: the base's lines all stay but its usage line (which now names waiting); mac status's and the
# team commands' functions are the same text.
same U3 "Mac command: the only base line changed is the usage line" "$(diff "$QA_T/old-mac-command" "$QA_T/homes/pl/.pazmo/bin/pazmo-office" | grep -E '^<')" '<   echo "        ~/.pazmo/bin/pazmo-office mac status | restart" >&2'
fn() { awk -v f="$2() {" '$0==f{on=1} on{print} on&&$0=="}"{exit}' "$1"; }
for f in mac_status team_plan; do
  a=$(fn "$QA_T/old-mac-command" "$f"); b=$(fn "$QA_T/homes/pl/.pazmo/bin/pazmo-office" "$f")
  if [ -n "$a" ] && [ "$a" = "$b" ]; then echo "PASS U3 Mac command: $f() the same as the base ($(wc -l <<<"$a" | tr -d ' ') lines)"; else echo "FAIL U3 Mac command: $f() differs from the base or is missing"; failed=1; fi
done
PS=$(mac pl team plan status); rc=$?
same U3 "team plan status (exit)" "$rc" "0"
same U3 "team plan status lists the PL's kit plans (titles)" "$(node -e 'const j=JSON.parse(require("fs").readFileSync(0,"utf8"));console.log((j.plans??[]).map(p=>p.title).sort().join("|"))' <<<"$PS")" "QA 나누기 기획|QA 두 번째 리뷰 기획|QA 차단 API"

# ---- E2, E3, E4, E5 in Claude Code: this checkout's plugin, a new conversation, then continued, resumed, compacted.
CLAUDE_HOME="$QA_T/homes/claude"
TOKEN_FILE="${QA_CLAUDE_TOKEN_FILE:-$HOME/.pazmo-probe/claude-token}"
REAL_HOME="$HOME"
# An observer plugin (test scaffolding): its SessionStart hook, on every source, logs which source started the session.
OBS="$QA_T/observer"
mkdir -p "$OBS/.claude-plugin" "$OBS/hooks" "$CLAUDE_HOME"
printf '{"name":"qa-observer","version":"0.0.0","description":"QA: logs SessionStart sources"}\n' >"$OBS/.claude-plugin/plugin.json"
cat >"$OBS/hooks/hooks.json" <<'JSON'
{"hooks":{"SessionStart":[{"hooks":[{"type":"command","command":"sh \"${CLAUDE_PLUGIN_ROOT}/obs.sh\""}]}]}}
JSON
cat >"$OBS/obs.sh" <<'SH'
#!/bin/sh
# The SessionStart source Claude Code gives the hook ("source":"startup|resume|clear|compact"), one per line.
grep -o '"source" *: *"[a-z]*"' | sed -E 's/.*"([a-z]*)"$/\1/' >>"$QA_OBS_LOG"
SH
# cl <wrapper> <workdir> <out> <claude args…>: claude -p in the test home, stream-json saved in <out>.
cl() { local w="$1" wd="$2" out="$3"; shift 3; mkdir -p "$wd"
  ( cd "$wd" && HOME="$CLAUDE_HOME" CLAUDE_CODE_OAUTH_TOKEN="$(cat "$TOKEN_FILE")" NODE_EXTRA_CA_CERTS="$REAL_HOME/.pazmo-probe/corp-ca.pem" \
    QA_OBS_LOG="$QA_T/observer.log" PAZMO_MAC_COMMAND="$w" claude -p "$@" --plugin-dir "$ROOT/plugins/pazmo-office" --plugin-dir "$OBS" \
    --output-format stream-json --verbose </dev/null >"$out" 2>"$out.err" ); }
result() { node -e 'const l=require("fs").readFileSync(process.argv[1],"utf8").split("\n").filter(Boolean).map(x=>JSON.parse(x));const r=l.filter(x=>x.type==="result").pop();process.stdout.write(r?String(r.result):"")' "$1"; }
hookout() { node -e 'const l=require("fs").readFileSync(process.argv[1],"utf8").split("\n").filter(Boolean).map(x=>JSON.parse(x));for(const x of l) if(x.subtype==="hook_response"&&x.hook_name==="SessionStart:startup"&&x.stdout&&!x.stdout.includes("QA_OBS")) process.stdout.write(x.stdout)' "$1"; }
hookms() { node -e 'const l=require("fs").readFileSync(process.argv[1],"utf8").split("\n").filter(Boolean).map(x=>JSON.parse(x));const s=l.find(x=>x.subtype==="hook_started"),e=l.filter(x=>x.subtype==="hook_response").pop();console.log(s&&e?Date.parse(e.written_at)-Date.parse(s.written_at):-1)' "$1"; }
calls() { cat "$QA_T/calls/$1.log" 2>/dev/null | grep -c 'mac waiting'; }
if [ "${QA_CLAUDE:-1}" = 0 ] || [ ! -s "$TOKEN_FILE" ] || ! command -v claude >/dev/null; then
  echo "SKIP E2 E3 E4 E5 claude: QA_CLAUDE=0, no claude, or no claude test token"
else
  : >"$QA_T/observer.log"
  # E2: a new conversation; the first answer starts with the lines.
  n0=$(calls pl)
  cl "$QA_T/bin/mac-pl" "$QA_T/work-e2" "$QA_T/e2.jsonl" "안녕하세요. 오늘 할 일을 같이 정리해 볼까요?"
  E2_ANSWER=$(result "$QA_T/e2.jsonl")
  same E2 "claude: the hook asked once at the new conversation" "$(( $(calls pl) - n0 ))" "1"
  same E2 "claude: the first answer starts with the lines" "$(head -n 6 <<<"$E2_ANSWER")" "$PL_WAIT"
  has E2 "claude: the hook's output reached the conversation as plain text" "$(hookout "$QA_T/e2.jsonl")" "허브에서 기다리는 것 5건:"
  # E5: continued, resumed, compacted: the hook is not asked and the lines are not said again.
  SID=$(node -e 'const l=require("fs").readFileSync(process.argv[1],"utf8").split("\n").filter(Boolean).map(x=>JSON.parse(x));console.log(l.find(x=>x.session_id).session_id)' "$QA_T/e2.jsonl")
  n0=$(calls pl)
  cl "$QA_T/bin/mac-pl" "$QA_T/work-e2" "$QA_T/e5c.jsonl" --continue "고마워요. 한 줄로만 답해 주세요: 2 더하기 2는?"
  cl "$QA_T/bin/mac-pl" "$QA_T/work-e2" "$QA_T/e5r.jsonl" --resume "$SID" "한 줄로만 답해 주세요: 3 더하기 3은?"
  cl "$QA_T/bin/mac-pl" "$QA_T/work-e2" "$QA_T/e5k.jsonl" --continue "/compact"
  cl "$QA_T/bin/mac-pl" "$QA_T/work-e2" "$QA_T/e5x.jsonl" --continue "/clear"
  # A --continue session starts as resume, then its /compact or /clear starts the session again as compact or clear.
  same E5 "claude: sources seen by the observer (new; continue; resume; continue + compact; continue + clear)" "$(tr '\n' ' ' <"$QA_T/observer.log")" "startup resume resume resume compact resume clear "
  same E5 "claude: the hook was not asked after the new conversation" "$(( $(calls pl) - n0 ))" "0"
  hasnt E5 "claude: --continue answer" "$(result "$QA_T/e5c.jsonl")" "허브에서 기다리는 것"
  hasnt E5 "claude: --resume answer" "$(result "$QA_T/e5r.jsonl")" "허브에서 기다리는 것"
  # E3: nothing waits: no hub talk.
  cl "$QA_T/bin/mac-m3" "$QA_T/work-e3" "$QA_T/e3.jsonl" "안녕하세요. 한 줄로만 인사해 주세요."
  same E3 "claude: the hook's output (nothing waits)" "$(hookout "$QA_T/e3.jsonl")" ""
  hasnt E3 "claude: the first answer" "$(result "$QA_T/e3.jsonl")" "허브"
  # E4: an Office that never answers: the conversation starts as usual, the hook is done in under 5 s.
  cl "$QA_T/bin/mac-hangs" "$QA_T/work-e4" "$QA_T/e4.jsonl" "안녕하세요. 한 줄로만 인사해 주세요."
  ms=$(hookms "$QA_T/e4.jsonl")
  if [ "$ms" -ge 0 ] && [ "$ms" -lt 5000 ]; then echo "PASS E4 claude: hooks done in ${ms} ms with an Office that never answers"; else echo "FAIL E4 claude: hooks took ${ms} ms"; failed=1; fi
  same E4 "claude: the hook's output (Office never answers)" "$(hookout "$QA_T/e4.jsonl")" ""
  E4_ANSWER=$(result "$QA_T/e4.jsonl")
  hasnt E4 "claude: the first answer (no hub talk)" "$E4_ANSWER" "허브"
  [ -n "$E4_ANSWER" ] && echo "PASS E4 claude: the conversation started as usual: $(head -1 <<<"$E4_ANSWER" | cut -c1-80)" || { echo "FAIL E4 claude: no answer"; failed=1; }
fi

# ---- E6: no Mac or link token in anything shown or said.
SECRETS=$(node -e 'const S=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));for(const m of Object.values(S.m)){console.log(m.mac);for(const v of Object.values(m.links))console.log(v);console.log(m.session)}' "$QA_T/state/state.json")
SHOWN="$PL_NEEDS$BOX$PL_WAIT$M2_WAIT$HOOK_PL$(cat "$QA_T"/e*.jsonl 2>/dev/null)$(cat "$QA_T"/mac-*.err 2>/dev/null)"
leak=0; while IFS= read -r s; do [ -n "$s" ] && grep -qF -- "$s" <<<"$SHOWN" && leak=$((leak + 1)); done <<<"$SECRETS"
same E6 "no Mac, link or session token in the board, mac waiting, the hook or the conversations ($(wc -l <<<"$SECRETS" | tr -d ' ') tokens)" "$leak" "0"

# ---- Quality: the accessibility rule scan of / (with 확인할 것), as the PL sees it.
a11y() { local major out
  major=$({ google-chrome --version 2>/dev/null || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --version 2>/dev/null; } | grep -oE '[0-9]+' | head -1)
  if [ -z "$major" ]; then echo "SKIP $1: no Chrome"; return; fi
  out=$(npx -y -p "chromedriver@$major" -p @axe-core/cli@4.14.0 -c "axe \"${A11Y_BASE:?}$2\" --chromedriver-path \"\$(command -v chromedriver)\" --tags wcag2a,wcag2aa,wcag21a,wcag21aa,wcag22aa --exit" 2>&1); local rc=$?
  if [ $rc -eq 0 ] && grep -q "0 violations found" <<<"$out"; then echo "PASS $1 $2: 0 violations found"
  elif grep -qiE "violations? found|Violation of" <<<"$out" && ! grep -q "0 violations found" <<<"$out"; then
    echo "FAIL $1 $2: $(grep -oE 'Violation of "[a-z0-9-]+" with [0-9]+ occurrences' <<<"$out" | tr '\n' ' ')"; failed=1
  else echo "SKIP $1 $2: the scan could not run: $(tail -2 <<<"$out" | tr '\n' ' ')"; fi; }
if [ -n "${A11Y_BASE:-}" ]; then a11y "quality: a11y-scan" "/"; else echo "SKIP quality: a11y-scan: no A11Y_BASE"; fi

# QA_KEEP=<folder>: keep the conversations' stream-json there (evidence for a report).
[ -n "${QA_KEEP:-}" ] && cp "$QA_T"/e*.jsonl "$QA_KEEP"/ 2>/dev/null
exit $failed
