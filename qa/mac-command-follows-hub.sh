#!/usr/bin/env bash
# QA checks for docs/stories/mac-command-follows-hub.md. Run through qa/mac-command-follows-hub.run.sh, which makes the
# fixture this needs (QA_LOGIN: stand-ins, the old Office tree, the Hub behind its TLS front) and exports QA_LOGIN,
# QA_ROOT, QA_HUB, QA_LAUNCHCTL, OLD_COMMIT and HEAD_COMMIT. Each check logs in to a test home of its own: the login
# script this branch writes, run as launchd does (/bin/sh ~/.pazmo/office-start.sh), on the test clock (60 and 600 s
# waits); see the run script's header. QA_SERVE=1 only makes the test home of --serve.
# Test clock: the looks of the first half hour are at t=0, 60, …, 1740; the ones after it at t=2340, 2940, 3540, …
set -u
: "${QA_LOGIN:?run qa/mac-command-follows-hub.run.sh}"
L="$QA_LOGIN"
NEW_IMG="localhost:5000/pazmo-office:$HEAD_COMMIT"
OLD_IMG="localhost:5000/pazmo-office:$OLD_COMMIT"
failed=0
pass() { echo "PASS $1: $2"; }
fail() { echo "FAIL $1: $2"; failed=1; }
# check <id> <what> <command…>: PASS when the command succeeds.
check() { local id="$1" what="$2"; shift 2; if "$@"; then pass "$id" "$what"; else fail "$id" "$what"; fi; }
has_line() { grep -qxF -- "$2" "$1" 2>/dev/null; }
count_line() { grep -cxF -- "$2" "$1" 2>/dev/null || true; }
sha() { shasum -a 256 "$1" | cut -d ' ' -f 1; }

# new_home <name> <Office image old|new> <Mac command old|new>: a test Mac as the install line leaves it (the start script
# of this branch, the Mac command and guides of that version, the guides' sidecars), the Office VM on and the Office
# container running that image, the hub reachable.
new_home() {
  local H="$L/home.$1" img="$OLD_IMG"
  [ "$2" = new ] && img="$NEW_IMG"
  mkdir -p "$H/.pazmo/bin" "$H/.colima/pazmo-qa" "$H/.qa-office/trees" "$H/qa/at" "$H/Library/LaunchAgents" && chmod 700 "$H" || return 1
  echo on >"$H/.qa-office/vm"; echo true >"$H/.qa-office/running"; echo "$img" >"$H/.qa-office/image"
  echo "$L/old" >"$H/.qa-office/trees/$OLD_COMMIT"; echo "$QA_ROOT" >"$H/.qa-office/trees/$HEAD_COMMIT"
  install -m 0755 "$L/files/start" "$H/.pazmo/office-start.sh" || return 1
  install -m 0755 "$L/files/mac-$3" "$H/.pazmo/bin/pazmo-office" || return 1
  local g
  for g in upload finish; do
    mkdir -p "$H/.claude/skills/pazmo-hub-$g" && cp "$L/files/guide-$g" "$H/.claude/skills/pazmo-hub-$g/SKILL.md" \
      && sha "$H/.claude/skills/pazmo-hub-$g/SKILL.md" >"$H/.claude/skills/pazmo-hub-$g/.pazmo-managed" || return 1
  done
  cp "$L/curlrc.next" "$H/.curlrc" && echo 0 >"$H/qa/clock" || return 1
  echo "$H"
}
# at <home> <seconds> <shell text>: what happens when the test clock passes that second.
at() { printf '%s\n' "$3" >"$1/qa/at/$(printf '%06d' "$2").sh"; }
logout_at() { at "$1" "$2" 'kill -TERM "$SCRIPT_PID"'; }
# login <home>: the start script run as launchd runs it, in the foreground; its exit status.
login() {
  # In a subshell of its own, so that the logout's SIGTERM is not reported here.
  ( env -i HOME="$1" PATH=/usr/bin:/bin:/usr/sbin:/sbin PAZMO_BREW_PREFIX="$L/brew" QA_SHORT="${QA_SHORT:-0}" QA_LONG="${QA_LONG:-0}" \
    /bin/sh "$1/.pazmo/office-start.sh"; s=$?; exit "$s" ) 2>/dev/null
}
login_bg() {
  env -i HOME="$1" PATH=/usr/bin:/bin:/usr/sbin:/sbin PAZMO_BREW_PREFIX="$L/brew" QA_SHORT="$2" QA_LONG="$3" \
    /bin/sh "$1/.pazmo/office-start.sh" &
}
# Lines of a "t=<n> …" log at or after test second $2.
from() { awk -v s="$2" '{ t = substr($1, 3) + 0; if (t >= s) print }' "$1" 2>/dev/null; }
# The Mac command run in a test home, as a person's terminal would.
mac_cmd() { env -i HOME="$1" PATH=/usr/bin:/bin:/usr/sbin:/sbin PAZMO_BREW_PREFIX="$L/brew" "$1/.pazmo/bin/pazmo-office" "${@:2}"; }
HUB_SUMS=$(curl -fsS -K "$L/curlrc.next" "$QA_HUB/mac-files.sha256?name=pazmo-qa&launchctl=$QA_LAUNCHCTL") || { echo "FAIL setup: the Hub's sums"; exit 2; }
hub_sum() { printf '%s\n' "$HUB_SUMS" | awk -v k="$1" '$2 == k { print $1 }'; }

if [ -n "${QA_SERVE:-}" ]; then new_home serve old old >/dev/null || exit 2; exit 0; fi

# ---- E1: logged in for more than half an hour, the hub redeployed and the Office changed to its version.
H=$(new_home e1 old old) || { echo "FAIL setup: home e1"; exit 2; }
# The person changed the result approval guide (D16: it stays).
printf '\nPL이 고친 줄: 결과 승인 전에 QA 표를 한 번 더 봅니다.\n' >>"$H/.claude/skills/pazmo-hub-finish/SKILL.md"
EDITED=$(sha "$H/.claude/skills/pazmo-hub-finish/SKILL.md")
mac_cmd "$H" mac waiting >"$L/e1.waiting.before" 2>&1; WAIT_BEFORE=$?
at "$H" 2941 "echo $NEW_IMG >\"\$HOME/.qa-office/image\""
logout_at "$H" 5941
login "$H"
LOG="$H/.pazmo/office-start.log"
check E1 "office-start.log: \"Office($NEW_IMG)가 이 Mac에 둘 것을 확인합니다\"" has_line "$LOG" "Office($NEW_IMG)가 이 Mac에 둘 것을 확인합니다"
NEXT=$(grep -A1 -xF "Office($NEW_IMG)가 이 Mac에 둘 것을 확인합니다" "$LOG" | sed -n 2p)
if [ "$NEXT" = "Mac 명령 ~/.pazmo/bin/pazmo-office를 Office의 버전으로 바꿨습니다" ]; then pass E1 "the next line: $NEXT"
else fail E1 "the next line is \"$NEXT\""; fi
SEEN=$(grep -m1 -F " $NEW_IMG" "$H/qa/images.log" | sed 's/^t=\([0-9]*\) .*/\1/')
if [ -n "$SEEN" ] && [ $((SEEN - 2941)) -le 600 ]; then pass E1 "the Office changed at t=2941 (49 min after the login); its image seen at t=$SEEN, $((SEEN - 2941)) s later (<= 600)"
else fail E1 "the new image seen at t=${SEEN:-never}"; fi
check E1 "~/.pazmo/bin/pazmo-office is the new version's Mac command byte for byte" cmp -s "$H/.pazmo/bin/pazmo-office" "$L/files/mac-new"
mac_cmd "$H" mac waiting >"$L/e1.waiting.after" 2>&1; WAIT_AFTER=$?
if [ "$WAIT_BEFORE" = 2 ] && grep -q '^사용법: ' "$L/e1.waiting.before"; then pass E1 "before: mac waiting printed the usage line (exit 2): $(head -1 "$L/e1.waiting.before")"
else fail E1 "before: mac waiting exit $WAIT_BEFORE: $(head -1 "$L/e1.waiting.before")"; fi
if [ "$WAIT_AFTER" != 2 ] && ! grep -q '사용법: ' "$L/e1.waiting.after" && tail -1 "$H/qa/docker.log" | grep -qF "exec pazmo-qa pazmo-office container mac-waiting"; then
  pass E1 "after: mac waiting ran in the Office (docker exec pazmo-qa pazmo-office container mac-waiting; the stand-in's answer: $(head -1 "$L/e1.waiting.after"))"
else fail E1 "after: mac waiting exit $WAIT_AFTER: $(head -1 "$L/e1.waiting.after")"; fi
# Unchanged: a file goes in only with the hub's sha256; the person's guide stays.
W=$(grep -F " ~/.pazmo/bin/pazmo-office 허브가 알려 준 sha256과 같아 씁니다 " "$H/.pazmo/mac-files.log")
if [ "$(printf '%s\n' "$W" | grep -c .)" = 1 ] && printf '%s' "$W" | grep -qF "sha256=$(hub_sum mac-command) hub=$(hub_sum mac-command) office=$NEW_IMG"; then
  pass U2 "the new Mac command went in with the hub's sha256: ${W#* }"
else fail U2 "mac-files.log: $(tr '\n' '|' <"$H/.pazmo/mac-files.log")"; fi
D=$(grep -F " ~/.pazmo/office-start.sh 허브가 알려 준 sha256과 달라 그대로 둡니다 " "$H/.pazmo/mac-files.log" | grep -F "office=$OLD_IMG")
if [ -n "$D" ] && cmp -s "$H/.pazmo/office-start.sh" "$L/files/start"; then pass U2 "the old image's start script, not what the hub says, stayed out: ${D#* }"
else fail U2 "the old image's start script: $(tr '\n' '|' <"$H/.pazmo/mac-files.log")"; fi
if [ "$(sha "$H/.claude/skills/pazmo-hub-finish/SKILL.md")" = "$EDITED" ] && has_line "$LOG" "claude용 결과 승인 안내: 고친 안내가 있어 그대로 둡니다"; then
  pass U2 "the guide the person changed stayed: claude용 결과 승인 안내: 고친 안내가 있어 그대로 둡니다"
else fail U2 "the person's finish guide changed"; fi

# ---- E2 (and U1, U3): the same Office for five hours past the first half hour.
H=$(new_home e2 old old) || { echo "FAIL setup: home e2"; exit 2; }
at "$H" 1741 'wc -l <"$HOME/.pazmo/office-start.log" >"$HOME/qa/start-lines"; wc -l <"$HOME/.pazmo/mac-files.log" >"$HOME/qa/files-lines" 2>/dev/null || echo 0 >"$HOME/qa/files-lines"'
logout_at "$H" 20341
login "$H"
LOG="$H/.pazmo/office-start.log"
SLEEPS=$(sed 's/^t=[0-9]* pid=[0-9]* //' "$H/qa/sleep.log" | uniq -c | awk '{ printf "%s×%s ", $1, $3 }')
if [ "$SLEEPS" = "29×60 32×600 " ]; then pass U1 "waits: 29 × sleep 60 (the first 30 looks a minute apart, t=0–1740), then sleep 600 until the logout (32, the last cut by it)"
else fail U1 "waits: $SLEEPS"; fi
LATE=$(from "$H/qa/docker.log" 2340 | sed 's/^t=[0-9]* //' | sort | uniq -c | awk '{ $1 = $1 "×"; print }' | tr '\n' '|')
if [ "$LATE" = "31× container inspect --format {{.Config.Image}} pazmo-qa|31× container inspect --format {{.State.Running}} pazmo-qa|" ]; then
  pass E2 "31 looks from t=2340 to t=20340 (5 h), 600 s apart: only docker container inspect (state and image) of the Office container"
else fail E2 "docker after the first half hour: $LATE"; fi
if [ -z "$(from "$H/qa/curl.log" 1800)" ]; then pass E2 "no ask of the hub after the first half hour (curl: $(grep -c ' --proto ' "$H/qa/curl.log" 2>/dev/null || echo 0) call(s), all at the login look)"
else fail E2 "curl after the first half hour: $(from "$H/qa/curl.log" 1800 | head -1)"; fi
SL=$(wc -l <"$LOG" | tr -d ' '); FL=$( (wc -l <"$H/.pazmo/mac-files.log" 2>/dev/null || echo 0) | tr -d ' ')
if [ "$SL" = "$(tr -d ' ' <"$H/qa/start-lines")" ] && [ "$FL" = "$(tr -d ' ' <"$H/qa/files-lines")" ]; then
  pass E2 "office-start.log stays at $SL lines and mac-files.log at $FL from t=1741 to the logout"
else fail E2 "lines: office-start.log $(cat "$H/qa/start-lines") -> $SL, mac-files.log $(cat "$H/qa/files-lines") -> $FL"; fi
check U3 "office-start.log: \"Mac 명령 ~/.pazmo/bin/pazmo-office는 이미 최신입니다\"" has_line "$LOG" "Mac 명령 ~/.pazmo/bin/pazmo-office는 이미 최신입니다"

# ---- E3: past the first half hour the Office is the new version but the hub is out of reach, then back.
H=$(new_home e3a old old) || { echo "FAIL setup: home e3a"; exit 2; }
at "$H" 2941 "echo $NEW_IMG >\"\$HOME/.qa-office/image\"; cp $L/curlrc.none \"\$HOME/.curlrc\""
at "$H" 4741 "shasum -a 256 \"\$HOME/.pazmo/bin/pazmo-office\" | cut -d ' ' -f 1 >\"\$HOME/qa/cmd-away\"; cp $L/curlrc.next \"\$HOME/.curlrc\""
logout_at "$H" 6541
login "$H"
ASKS=$(from "$H/qa/curl.log" 1800 | awk '$2 == "exit" { print $1 "=" $3 }' | tr '\n' ' ')
if echo "$ASKS" | grep -Eq '^t=3540=[1-9][0-9]* t=4140=[1-9][0-9]* t=4740=[1-9][0-9]* t=5340=0 $'; then
  pass E3 "the hub asked every 10 min (time=curl exit): $ASKS"
else fail E3 "the hub asked: $ASKS"; fi
check E3 "the Mac command stayed while the hub could not say (sha256 at t=4741 = the old one)" test "$(cat "$H/qa/cmd-away")" = "$(sha "$L/files/mac-old")"
check E3 "then put in place: ~/.pazmo/bin/pazmo-office is the new version's" cmp -s "$H/.pazmo/bin/pazmo-office" "$L/files/mac-new"
UN=$(grep -cF " ~/.pazmo/bin/pazmo-office 허브가 sha256을 알려 주지 않아 그대로 둡니다 " "$H/.pazmo/mac-files.log")
if [ "$UN" = 1 ]; then pass E3 "\"허브가 sha256을 알려 주지 않아 그대로 둡니다\" once for the image over three looks out of reach: $(grep -F '알려 주지 않아' "$H/.pazmo/mac-files.log" | cut -d ' ' -f 2-)"
else fail E3 "\"알려 주지 않아\" lines: $UN"; fi
check E3 "\"Mac 명령 ~/.pazmo/bin/pazmo-office를 Office의 버전으로 바꿨습니다\" after the hub came back" has_line "$H/.pazmo/office-start.log" "Mac 명령 ~/.pazmo/bin/pazmo-office를 Office의 버전으로 바꿨습니다"
# The Office could not give the file for three looks, then it could.
H=$(new_home e3b old old) || { echo "FAIL setup: home e3b"; exit 2; }
at "$H" 2941 "echo $NEW_IMG >\"\$HOME/.qa-office/image\"; echo 'container mac-command' >\"\$HOME/.qa-office/withhold\""
at "$H" 4741 'rm -f "$HOME/.qa-office/withhold"'
logout_at "$H" 6541
login "$H"
TRIES=$(from "$H/qa/docker.log" 1800 | grep -F "exec pazmo-qa pazmo-office container mac-command" | cut -d ' ' -f 1 | tr '\n' ' ')
if [ "$TRIES" = "t=3540 t=4140 t=4740 t=5340 " ]; then pass E3 "the Office asked for the Mac command every 10 min until it gave it: $TRIES"
else fail E3 "asks: $TRIES"; fi
NOTGOT=$(count_line "$H/.pazmo/office-start.log" "Mac 명령 ~/.pazmo/bin/pazmo-office를 Office에서 받지 못해 그대로 둡니다")
if [ "$NOTGOT" = 3 ] && has_line "$H/.pazmo/office-start.log" "Mac 명령 ~/.pazmo/bin/pazmo-office를 Office의 버전으로 바꿨습니다" && cmp -s "$H/.pazmo/bin/pazmo-office" "$L/files/mac-new"; then
  pass E3 "3 × \"…Office에서 받지 못해 그대로 둡니다\", then \"…Office의 버전으로 바꿨습니다\""
else fail E3 "not received $NOTGOT times; $(tail -3 "$H/.pazmo/office-start.log" | tr '\n' '|')"; fi
check E3 "mac-files.log: no line for the looks the Office could not give it, one \"같아 씁니다\"" test "$(grep -cF "office=$NEW_IMG" "$H/.pazmo/mac-files.log")" = 1

# ---- E4: past the first half hour the Office VM is off, then the VM on with the Office container stopped.
H=$(new_home e4 new new) || { echo "FAIL setup: home e4"; exit 2; }
at "$H" 2341 'echo off >"$HOME/.qa-office/vm"; echo false >"$HOME/.qa-office/running"'
at "$H" 4141 'cat "$HOME/.qa-office/vm" >"$HOME/qa/vm-at-4141"; echo on >"$HOME/.qa-office/vm"'
logout_at "$H" 6541
login "$H"
STARTS=$(grep -E '^t=[0-9]+ (start|run|rename|restart) ' "$H/qa/docker.log"; cat "$H/qa/colima.log" 2>/dev/null)
if [ -z "$STARTS" ] && [ "$(cat "$H/qa/vm-at-4141")" = off ] && [ "$(cat "$H/.qa-office/running")" = false ]; then
  pass E4 "VM off t=2341–4141 (looks at 2940, 3540, 4140) and container stopped t=4141–6541 (looks at 4740–6540): no colima start, no docker start/run/rename; VM stayed off, container stayed stopped"
else fail E4 "started: $STARTS; vm at 4141: $(cat "$H/qa/vm-at-4141"); running: $(cat "$H/.qa-office/running")"; fi
LOOKS=$(from "$H/qa/docker.log" 2341 | sed 's/^t=[0-9]* //' | sort -u | tr '\n' '|')
check E4 "while off, each look is only the Office container's state: $LOOKS" test "$LOOKS" = "container inspect --format {{.State.Running}} pazmo-qa|"

# ---- E5: two runs in one test home, really at once (real waits: 0.05 s and 1.5 s).
H=$(new_home e5 new new) || { echo "FAIL setup: home e5"; exit 2; }
# The runs of the start script in this home: its processes whose parent is not one of them (a $(…) of a run is a fork
# with the same command line).
runs() { ps -axo pid=,ppid=,command= | awk -v c="/bin/sh $H/.pazmo/office-start.sh" '
  { pid = $1; ppid = $2; $1 = ""; $2 = ""; sub(/^ +/, ""); if ($0 == c) m[pid] = ppid }
  END { for (p in m) if (!(m[p] in m)) print p }' | sort -n | tr '\n' ' '; }
login_bg "$H" 0.05 1.5; A=$!
for _ in $(seq 1 600); do grep -q "pid=$A sleep 600" "$H/qa/sleep.log" 2>/dev/null && break; sleep 0.1; done
grep -q "pid=$A sleep 600" "$H/qa/sleep.log" || fail E5 "run A never reached its ten-minute looks"
login_bg "$H" 0.05 1.5; B=$!   # the next login, or the install line run again, starts the script again
TWO="$(runs)"
wait "$A"; A_EXIT=$?
ONE=""; ok=1
for _ in 1 2 3 4 5 6 7 8; do sleep 0.5; r="$(runs)"; ONE="$ONE[$r]"; [ "$r" = "$B " ] || ok=""; done
if [ "$A_EXIT" = 0 ] && [ -n "$ok" ] && [ "$(cat "$H/.pazmo/office-start.pid")" = "$B" ]; then
  pass E5 "while A (pid $A) looked every ten minutes, B (pid $B) started: runs [$TWO]; A ended by itself (exit 0) after its wait; then only B for 4 s: $ONE"
else fail E5 "A exit $A_EXIT; runs: [$TWO] then $ONE; pid file $(cat "$H/.pazmo/office-start.pid")"; fi
# A third start while B is still in its first half hour: B ends at its next minute look.
sleep 0.3
login_bg "$H" 0.05 1.5; C=$!
wait "$B"; B_EXIT=$?
sleep 1
if [ "$B_EXIT" = 0 ] && [ "$(runs)" = "$C " ]; then pass E5 "a third start (pid $C): B ended (exit 0); runs now: $(runs)"
else fail E5 "B exit $B_EXIT; runs: $(runs)"; fi
kill -TERM "$C" 2>/dev/null; wait "$C" 2>/dev/null
check E5 "after the logout of C no run is left" test -z "$(runs)"

# ---- U3: "Office를 켜지 못했습니다. 설치 명령을 다시 실행하세요." when the VM does not start at login.
H=$(new_home u3 new new) || { echo "FAIL setup: home u3"; exit 2; }
echo off >"$H/.qa-office/vm"; : >"$H/.qa-office/colima-fails"
login "$H"; U3_EXIT=$?
if [ "$U3_EXIT" = 1 ] && has_line "$H/.pazmo/office-start.log" "Office를 켜지 못했습니다. 설치 명령을 다시 실행하세요." && [ "$(grep -c 'sleep 60$' "$H/qa/sleep.log")" = 4 ]; then
  pass U3 "VM that does not start: five tries a minute apart, then \"Office를 켜지 못했습니다. 설치 명령을 다시 실행하세요.\" (exit 1)"
else fail U3 "exit $U3_EXIT; $(tr '\n' '|' <"$H/.pazmo/office-start.log")"; fi

# ---- U4: the LaunchAgent com.pazmo.office.container's plist: the template in the install line is the base's, byte for byte.
plist_of() { git -C "$QA_ROOT" show "$1:src/hub/installer.ts" | awk '/^<\?xml version/ { p = 1 } p { print } p && /^<\/plist>/ { exit }'; }
P_BASE=$(plist_of b46e618f89fac00ec50875c700a6c30c90df26b8); P_HEAD=$(plist_of HEAD)
if [ -n "$P_HEAD" ] && [ "$P_HEAD" = "$P_BASE" ] && printf '%s' "$P_HEAD" | grep -q '<string>/bin/sh</string>'; then
  pass U4 "the LaunchAgent plist template is the base's ($(printf '%s\n' "$P_HEAD" | wc -l | tr -d ' ') lines, ProgramArguments /bin/sh ~/.pazmo/office-start.sh)"
else fail U4 "the plist template changed or was not found"; fi
INSTALL=$(cd "$QA_ROOT" && node --input-type=module -e 'const { installScript } = await import(process.argv[1] + "/src/hub/installer.ts"); process.stdout.write(installScript({ hub: "https://hub.example.test", officeCommit: null }));' "$QA_ROOT")
if printf '%s\n' "$INSTALL" | grep -qx '  AGENT_LABEL=com.pazmo.office.container' && ! printf '%s' "$INSTALL" | grep -q 'StartInterval'; then
  pass U4 "the install line still writes the agent com.pazmo.office.container, with no StartInterval"
else fail U4 "the install line's agent"; fi

exit $failed
