#!/usr/bin/env bash
set -u
# QA checks for docs/stories/mac-upload-starts-kit-plan.md. Run through qa/mac-upload-starts-kit-plan.run.sh, which starts
# the Hubs and makes the test data, or by hand from the repository root with:
#   BASE_URL=https://127.0.0.1:<port> HUB_CA=<the Hub's ca.pem> QA_STATE=<the run's state folder>
#   E5_OFFICE=<the run's Office data folder> QA_HOME=<the test home> QA_BREW=<the test Homebrew prefix>
#   [QA_PHASE=oldhub|nokit|main] [QA_OFFICE2=<a second Office data folder> QA_CLONE=<the PL's app-be clone>
#   QA_FIXTURE=<the run's fixture command>] bash qa/mac-upload-starts-kit-plan.sh
# or, for E9: QA_PHASE=login QA_LOGIN=<the run's login folder> [E9_HUB=https://hub.example.test] bash qa/mac-upload-starts-kit-plan.sh
# QA_PHASE (default main) says which Hub this is:
#   oldhub  the base commit's Hub (no kit plan routes for a Mac): E4's 옛 허브
#   nokit   this branch's Hub before it got a kit: E4's kit 없음
#   main    this branch's Hub with its kit: E7, E8, E5, then E1, E2, E10–E13, E3, E4 and E6, the Unchanged items (새 Story
#           and a web plan's 이대로 시작, team upload's kit 0.5 refusal, team finish's guide) and [quality: a11y-scan] of
#           /board and the plan pages, through QA_PROXY=<a local proxy that signs in as the PL> (SKIP without it)
#   login   E9 (and E6's bullet on files from the Office image): logins on five test Macs that ran this version's
#           install line, with the next version's Hub, the base commit's Hub or none (see the phase below), and the
#           Unchanged item on what the Mac's claude gets
# E5_OFFICE is this Mac's Office data folder as `mac connect` leaves it (the Mac link of "QA 맥북", app-be registered and
# linked). The PL's claude runs the Mac's `~/.pazmo/bin/pazmo-office team plan …`: these checks run the same command, in
# the test home QA_HOME whose Office VM docker (QA_BREW/bin/docker) hands `container plan` to this repository's Office
# CLI on the Office data folder in QA_OFFICE.
# The state folder holds two kit plans of one project (app-be, app-fe), each after the PL Office's split proposal
# (kit-split-next, kit-split-result on the PL's app-be link):
#   plan.mac  started by the PL's claude through the link of the PL's current Mac "QA 맥북" (kit-plan-start)
#   plan.web  started on the web's 새 Story
# and the sessions of the PL (session.pl) and of QA 팀원, a co-owner of app-fe (session.member), the repo ids
# (repos.json) and the header file of the PL's app-be link (link.app-be.header; never printed).
QA_PHASE="${QA_PHASE:-main}"
ROOT=$(git rev-parse --show-toplevel) || exit 1
failed=0
pass() { echo "PASS $1: $2"; }
fail() { echo "FAIL $1: $2"; failed=1; }
# has <id> <what> <text> <needle>: the needle must appear in the text.
has() { if grep -qF -- "$4" <<<"$3"; then pass "$1" "$2 shows \"$4\""; else fail "$1" "$2 is missing \"$4\" (it reads: $(cut -c1-300 <<<"$3"))"; fi; }
# lacks <id> <what> <text> <needle>: the needle must not appear in the text.
lacks() { if grep -qF -- "$4" <<<"$3"; then fail "$1" "$2 shows \"$4\" (it reads: $(cut -c1-300 <<<"$3"))"; else pass "$1" "$2 has no \"$4\""; fi; }
# same <id> <what> <actual> <expected>: exact match.
same() { if [ "$3" = "$4" ]; then pass "$1" "$2 is \"$3\""; else fail "$1" "$2 is \"$3\", expected \"$4\""; fi; }

# ===================================================================================================================
if [ "$QA_PHASE" = login ]; then
  # ---- E9: a Mac that ran this version's install line once; the Hub moved to the next version, whose claude guides,
  # Mac command and login script differ; then a login. QA_LOGIN (made by the run script) holds:
  #   next/          the next version's Office (this commit's tree with changed guides, Mac command and login script)
  #   other/         an Office image that gives what the next version's Hub does not say: next/ with one more line in
  #                  the Mac command and in the upload guide (its login script and finish guide are next/'s)
  #   brew/bin/      the test Office VM's docker and colima (stand-ins; `docker exec <Office> pazmo-office …` runs the
  #                  Office of the image the Office container runs: localhost:5000/pazmo-office:<commit>, this
  #                  repository for this commit, next/ or other/)
  #   curlrc.next, curlrc.old, curlrc.none
  #                  the ~/.curlrc a test Mac has to reach E9_HUB (https://hub.example.test) as the next version's Hub,
  #                  as the base commit's Hub, or nowhere (a port nothing listens on); both Hubs run in router mode
  #                  behind the run's TLS front, whose CA the file names (the test Mac's DNS and trust)
  #   home.a … home.e five test Macs as this version's install line left them (~/.pazmo/bin/pazmo-office,
  #                  ~/.pazmo/office-start.sh with HUB=E9_HUB, and the two claude guides, written by the install line's
  #                  own text), with the Office VM off and the Office container stopped:
  #     home.a  the Office container already runs the next version (it followed the Hub while the Mac was on); the PL
  #             changed no guide
  #     home.b  the Mac was off while the Hub moved: the Office container is still on this version and follows the Hub
  #             after the login; the PL changed the hub upload guide (pazmo-hub-upload) before
  #     home.c  the Office container runs other/ (E6: an image that gives other files than the Hub says)
  #     home.d  the Office container runs the next version; three logins: the Hub out of reach, the base commit's Hub,
  #             then the next version's; then `mac disconnect`
  #     home.e  the Office container runs the next version; one login whose network to the Hub comes up after the
  #             Office: looks 1 and 2 the Hub out of reach, look 3 it answers (the image withholds the finish guide),
  #             look 4 (T7)
  # The login is what launchd does at login: /bin/sh ~/.pazmo/office-start.sh with launchd's environment (the test
  # Homebrew prefix in PAZMO_BREW_PREFIX, so the script reaches the stand-ins).
  QA_LOGIN="${QA_LOGIN:?set QA_LOGIN}"
  E9_HUB="${E9_HUB:-https://hub.example.test}"
  NEXT="$QA_LOGIN/next"
  BREW="$QA_LOGIN/brew"
  QA_LAUNCHCTL="$ROOT/scripts/qa-fake-launchctl"
  NEXT_IMAGE=$(cat "$QA_LOGIN/image.next")
  OTHER_IMAGE=$(cat "$QA_LOGIN/image.other")
  LOGIN_PIDS=""
  # Each login runs in its own process group (the script, its sleep, the docker stand-in and the Office it runs): ending
  # it ends the whole group, and waits until nothing of it is left.
  stop_logins() { local p _; for p in $LOGIN_PIDS; do
      { kill -TERM -- "-$p"; wait "$p"; } 2>/dev/null
      for _ in $(seq 1 50); do kill -0 -- "-$p" 2>/dev/null || break; sleep 0.1; done
    done; LOGIN_PIDS=""; }
  trap stop_logins EXIT
  # login <home>: the login's start script, in the background (its looks go on for half an hour; stop_logins ends it).
  login() { set -m
    env -i HOME="$1" USER="${USER:-qa}" LOGNAME="${USER:-qa}" PATH=/usr/bin:/bin:/usr/sbin:/sbin SHELL=/bin/sh \
      PAZMO_BREW_PREFIX="$BREW" /bin/sh "$1/.pazmo/office-start.sh" &
    LOGIN_PIDS="$LOGIN_PIDS $!"
    set +m; }
  # waitlog <home> <seconds> <perl pattern>: until the login's log matches (the whole log, as one text).
  # (An empty or missing log never matches.)
  waitlog() { local _; for _ in $(seq 1 $(( $2 * 5 ))); do
      [ -s "$1/.pazmo/office-start.log" ] && perl -0777 -e '$_ = <STDIN> // ""; exit(m{'"$3"'}s ? 0 : 1)' <"$1/.pazmo/office-start.log" && return 0
      sleep 0.2; done; return 1; }
  # office_says <tree> <args…>: what the Office of that tree prints (the files the image gives this Mac).
  office_says() { local tree="$1"; shift; node "$tree/bin/pazmo-office.mjs" "$@"; }
  sha() { shasum -a 256 "$1" | cut -d ' ' -f 1; }
  # same_file <id> <what> <file> <expected file>: byte for byte.
  same_file() { if cmp -s "$3" "$4"; then pass "$1" "$2 is byte for byte $5"; else fail "$1" "$2 is not $5 ($(diff "$4" "$3" | head -3 | tr '\n' ' '))"; fi; }
  # The files each version gives this Mac (the QA names the install line used: pazmo-qa, the QA launchctl, the hub).
  X="$QA_LOGIN/expected"; mkdir -p "$X/this" "$X/next" "$X/other" || exit 1
  for v in this next other; do
    tree="$ROOT"; [ "$v" = next ] && tree="$NEXT"; [ "$v" = other ] && tree="$QA_LOGIN/other"
    office_says "$tree" container mac-command --name pazmo-qa --launchctl "$QA_LAUNCHCTL" >"$X/$v/mac-command" || exit 1
    office_says "$tree" container start-script --name pazmo-qa --launchctl "$QA_LAUNCHCTL" --hub "$E9_HUB" >"$X/$v/start-script" || exit 1
    office_says "$tree" team upload --guide >"$X/$v/upload" || exit 1
    office_says "$tree" team finish --guide >"$X/$v/finish" || exit 1
  done
  for f in mac-command start-script upload finish; do
    cmp -s "$X/this/$f" "$X/next/$f" && { fail E9 "setup: the next version's $f is the same as this version's"; exit $failed; }
  done
  for f in mac-command upload; do
    cmp -s "$X/other/$f" "$X/next/$f" && { fail E9 "setup: the other image's $f is the same as the next version's"; exit $failed; }
  done
  for f in start-script finish; do
    cmp -s "$X/other/$f" "$X/next/$f" || { fail E9 "setup: the other image's $f is not the next version's"; exit $failed; }
  done
  # The record's file names, in the order the start script looks at them.
  SHOWN_mac_command="~/.pazmo/bin/pazmo-office"; SHOWN_start_script="~/.pazmo/office-start.sh"
  SHOWN_upload="~/.claude/skills/pazmo-hub-upload/SKILL.md"; SHOWN_finish="~/.claude/skills/pazmo-hub-finish/SKILL.md"
  shown() { local v="SHOWN_${1//-/_}"; printf '%s' "${!v}"; }
  WROTE="허브가 알려 준 sha256과 같아 씁니다"; DIFFERS="허브가 알려 준 sha256과 달라 그대로 둡니다"; NO_SUMS="허브가 sha256을 알려 주지 않아 그대로 둡니다"
  # rec <file key> <what was done> <sha256 of what the image gave> <the hub's, or -> <image>: one line of the record as
  # the plan says it, without its time.
  rec() { printf '%s %s sha256=%s hub=%s office=%s\n' "$(shown "$1")" "$2" "$3" "$4" "$5"; }
  # records <home>: the lines of ~/.pazmo/mac-files.log without their UTC time; untimed <home>: lines without one.
  records() { sed -E 's/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z //' "$1/.pazmo/mac-files.log" 2>/dev/null; }
  untimed() { grep -cvE '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z ' "$1/.pazmo/mac-files.log" 2>/dev/null; }
  # The next version's Hub vouches for the next version's four files, and the base commit's Hub says none.
  HUB_SUMS=$(curl -fsS -K "$QA_LOGIN/curlrc.next" "$E9_HUB/mac-files.sha256?name=pazmo-qa&launchctl=$QA_LAUNCHCTL" 2>&1)
  same E9 "the next version's Hub's /mac-files.sha256 for this Mac's names (over HTTPS, as https://hub.example.test)" "$HUB_SUMS" \
    "$(printf '%s  mac-command\n%s  start-script\n%s  guide-upload\n%s  guide-finish' "$(sha "$X/next/mac-command")" "$(sha "$X/next/start-script")" "$(sha "$X/next/upload")" "$(sha "$X/next/finish")")"
  OLD_SUMS=$(curl -sS -K "$QA_LOGIN/curlrc.old" -o "$QA_LOGIN/old-sums.body" -w '%{http_code}' "$E9_HUB/mac-files.sha256?name=pazmo-qa&launchctl=$QA_LAUNCHCTL" 2>&1)
  same E9 "the base commit's Hub's /mac-files.sha256 (it answers $OLD_SUMS): lines with a sha256" "$(grep -cE '^[0-9a-f]{64}  ' "$QA_LOGIN/old-sums.body")" 0
  # What this version's install line left on each test Mac is this version's files.
  for H in "$QA_LOGIN/home.a" "$QA_LOGIN/home.b" "$QA_LOGIN/home.c" "$QA_LOGIN/home.d" "$QA_LOGIN/home.e"; do
    same_file E9 "before the login, $(basename "$H")'s ~/.pazmo/bin/pazmo-office" "$H/.pazmo/bin/pazmo-office" "$X/this/mac-command" "this version's"
    same_file E9 "before the login, $(basename "$H")'s ~/.pazmo/office-start.sh" "$H/.pazmo/office-start.sh" "$X/this/start-script" "this version's"
    same_file E9 "before the login, $(basename "$H")'s pazmo-hub-finish guide" "$H/.claude/skills/pazmo-hub-finish/SKILL.md" "$X/this/finish" "this version's"
  done
  same_file E9 "before the login, home.a's pazmo-hub-upload guide" "$QA_LOGIN/home.a/.claude/skills/pazmo-hub-upload/SKILL.md" "$X/this/upload" "this version's"
  PL_GUIDE="$QA_LOGIN/pl-upload-guide"
  cp "$QA_LOGIN/home.b/.claude/skills/pazmo-hub-upload/SKILL.md" "$PL_GUIDE" || exit 1
  B_MANAGED=$(cat "$QA_LOGIN/home.b/.claude/skills/pazmo-hub-upload/.pazmo-managed")
  has E9 "before the login, home.b's pazmo-hub-upload guide (the PL changed it)" "$(cat "$PL_GUIDE")" "PL이 고친 줄"

  # -- home.a: the Hub moved to the next version and the Office followed it while the Mac was on; then a login.
  H="$QA_LOGIN/home.a"
  cp "$QA_LOGIN/curlrc.next" "$H/.curlrc" || exit 1
  login "$H"
  if waitlog "$H" 120 'Office\(\Q'"$NEXT_IMAGE"'\E\)가 이 Mac에 둘 것을 확인합니다.*결과 승인 안내[^\n]*\n'; then
    pass E9 "home.a's login log: $(grep -c . "$H/.pazmo/office-start.log") lines, the last: $(tail -1 "$H/.pazmo/office-start.log")"
  else
    fail E9 "home.a's login never put the next version's files in place in 120 s (log: $(tr '\n' '|' <"$H/.pazmo/office-start.log" 2>/dev/null))"
  fi
  LOG=$(cat "$H/.pazmo/office-start.log")
  has E9 "home.a's login log" "$LOG" "Office를 켰습니다."
  has E9 "home.a's login log" "$LOG" "Mac 명령 ~/.pazmo/bin/pazmo-office를 Office의 버전으로 바꿨습니다"
  has E9 "home.a's login log" "$LOG" "로그인 스크립트 ~/.pazmo/office-start.sh를 Office의 버전으로 바꿨습니다. 다음 로그인부터 씁니다"
  has E9 "home.a's login log" "$LOG" "claude용 허브 올리기 안내를 ~/.claude/skills/pazmo-hub-upload에 두었습니다"
  has E9 "home.a's login log" "$LOG" "claude용 결과 승인 안내를 ~/.claude/skills/pazmo-hub-finish에 두었습니다"
  same_file E9 "after the login, home.a's ~/.claude/skills/pazmo-hub-upload/SKILL.md" "$H/.claude/skills/pazmo-hub-upload/SKILL.md" "$X/next/upload" "the next version's"
  same_file E9 "after the login, home.a's ~/.claude/skills/pazmo-hub-finish/SKILL.md" "$H/.claude/skills/pazmo-hub-finish/SKILL.md" "$X/next/finish" "the next version's"
  same_file E9 "after the login, home.a's ~/.pazmo/bin/pazmo-office" "$H/.pazmo/bin/pazmo-office" "$X/next/mac-command" "the next version's"
  same_file E9 "after the login, home.a's ~/.pazmo/office-start.sh" "$H/.pazmo/office-start.sh" "$X/next/start-script" "the next version's"
  same E9 "after the login, home.a's Mac command and login script modes" "$(stat -f %Lp "$H/.pazmo/bin/pazmo-office") $(stat -f %Lp "$H/.pazmo/office-start.sh")" "755 755"
  same E9 "after the login, home.a's guides' .pazmo-managed (the sha256 of what was written, so the next version can replace them again)" \
    "$(sed -n 1p "$H/.claude/skills/pazmo-hub-upload/.pazmo-managed") $(sed -n 1p "$H/.claude/skills/pazmo-hub-finish/.pazmo-managed")" "$(sha "$X/next/upload") $(sha "$X/next/finish")"
  # The new Mac command works: the PL's claude runs it for the guide.
  HOME="$H" PAZMO_BREW_PREFIX="$BREW" "$H/.pazmo/bin/pazmo-office" team upload --guide >"$QA_LOGIN/a-guide.out" 2>&1
  same_file E9 "home.a's new ~/.pazmo/bin/pazmo-office team upload --guide output" "$QA_LOGIN/a-guide.out" "$X/next/upload" "the next version's guide"
  # The script replaced itself while it ran: it runs on (its looks go on) with nothing broken in its log.
  sleep 2
  if kill -0 "${LOGIN_PIDS##* }" 2>/dev/null; then pass E9 "home.a's login script still runs after it replaced itself"; else fail E9 "home.a's login script stopped after it replaced itself"; fi
  lacks E9 "home.a's login log" "$(cat "$H/.pazmo/office-start.log")" "rror"
  # Each file written is a line of the record, with what the image gave and what the Hub said (the same).
  same E9 "home.a's ~/.pazmo/mac-files.log after the login (each line without its UTC time)" "$(records "$H")" \
    "$(for f in mac-command start-script upload finish; do rec "$f" "$WROTE" "$(sha "$X/next/$f")" "$(sha "$X/next/$f")" "$NEXT_IMAGE"; done)"
  same E9 "home.a's ~/.pazmo/mac-files.log lines that do not start with a UTC time" "$(untimed "$H")" 0
  stop_logins
  # Unchanged: the Mac's claude gets nothing installed; what this work adds is the pazmo-hub-upload guide's text and one
  # command of ~/.pazmo/bin/pazmo-office (team plan).
  same Unchanged "home.a's files under ~/.claude after the install line and the login" \
    "$(cd "$H/.claude" && find . \( -type f -o -type l \) | LC_ALL=C sort | tr '\n' ' ')" \
    "./skills/pazmo-hub-finish/.pazmo-managed ./skills/pazmo-hub-finish/SKILL.md ./skills/pazmo-hub-upload/.pazmo-managed ./skills/pazmo-hub-upload/SKILL.md "
  same Unchanged "the team commands of this version's ~/.pazmo/bin/pazmo-office" \
    "$(awk '/^  team\)$/ { t = 1; next } t && /^    esac$/ { exit } t' "$X/this/mac-command" | grep -oE '^      [a-z]+\)' | tr -d ' )' | tr '\n' ' ')" "upload finish plan "

  # -- home.b: the Mac was off while the Hub moved; the PL changed the upload guide. At the login the Office comes on
  # this version, then follows the Hub to the next one (the Office's own update, which the stand-in plays by switching
  # the Office container's image).
  H="$QA_LOGIN/home.b"
  cp "$QA_LOGIN/curlrc.next" "$H/.curlrc" || exit 1
  login "$H"
  waitlog "$H" 120 'Office\([^)]*\)가 이 Mac에 둘 것을 확인합니다.*결과 승인 안내[^\n]*\n' \
    || fail E9 "home.b's login never looked at the Office in 120 s (log: $(tr '\n' '|' <"$H/.pazmo/office-start.log" 2>/dev/null))"
  LOG=$(cat "$H/.pazmo/office-start.log")
  has E9 "home.b's login log" "$LOG" "Office를 켰습니다."
  has E9 "home.b's login log, the Office still on this version" "$LOG" "Mac 명령 ~/.pazmo/bin/pazmo-office는 이미 최신입니다"
  has E9 "home.b's login log, the Office still on this version" "$LOG" "claude용 허브 올리기 안내: 고친 안내가 있어 그대로 둡니다"
  same E9 "home.b's ~/.pazmo/mac-files.log while nothing differs (lines)" "$(records "$H" | grep -c .)" 0
  # The Office follows the Hub: its container now runs the next version's image.
  printf '%s\n' "$NEXT_IMAGE" >"$H/.qa-office/image"
  if waitlog "$H" 150 'Office\(\Q'"$NEXT_IMAGE"'\E\)가 이 Mac에 둘 것을 확인합니다.*결과 승인 안내[^\n]*\n'; then
    pass E9 "home.b's login looked again once the Office followed the Hub"
  else
    fail E9 "home.b's login never put the next version's files in place in 150 s after the Office followed the Hub (log: $(tr '\n' '|' <"$H/.pazmo/office-start.log"))"
  fi
  # The log from the look at the next version's Office on.
  AFTER=$(awk -v img="$NEXT_IMAGE" 'index($0, img) { p = 1 } p' "$H/.pazmo/office-start.log")
  has E9 "home.b's login log, after the Office followed the Hub" "$AFTER" "Mac 명령 ~/.pazmo/bin/pazmo-office를 Office의 버전으로 바꿨습니다"
  has E9 "home.b's login log, after the Office followed the Hub" "$AFTER" "로그인 스크립트 ~/.pazmo/office-start.sh를 Office의 버전으로 바꿨습니다. 다음 로그인부터 씁니다"
  has E9 "home.b's login log, after the Office followed the Hub" "$AFTER" "claude용 허브 올리기 안내: 고친 안내가 있어 그대로 둡니다"
  has E9 "home.b's login log, after the Office followed the Hub" "$AFTER" "claude용 결과 승인 안내를 ~/.claude/skills/pazmo-hub-finish에 두었습니다"
  same_file E9 "after the login, home.b's ~/.pazmo/bin/pazmo-office" "$H/.pazmo/bin/pazmo-office" "$X/next/mac-command" "the next version's"
  same_file E9 "after the login, home.b's ~/.pazmo/office-start.sh" "$H/.pazmo/office-start.sh" "$X/next/start-script" "the next version's"
  same_file E9 "after the login, home.b's ~/.claude/skills/pazmo-hub-finish/SKILL.md" "$H/.claude/skills/pazmo-hub-finish/SKILL.md" "$X/next/finish" "the next version's"
  same_file E9 "after the login, home.b's ~/.claude/skills/pazmo-hub-upload/SKILL.md (the PL changed it)" "$H/.claude/skills/pazmo-hub-upload/SKILL.md" "$PL_GUIDE" "the PL's own"
  same E9 "after the login, home.b's pazmo-hub-upload/.pazmo-managed" "$(cat "$H/.claude/skills/pazmo-hub-upload/.pazmo-managed")" "$B_MANAGED"
  lacks E9 "home.b's login log" "$(cat "$H/.pazmo/office-start.log")" "rror"
  # A line for each file written; none for the guide the PL changed.
  same E9 "home.b's ~/.pazmo/mac-files.log after the Office followed the Hub (each line without its UTC time)" "$(records "$H")" \
    "$(for f in mac-command start-script finish; do rec "$f" "$WROTE" "$(sha "$X/next/$f")" "$(sha "$X/next/$f")" "$NEXT_IMAGE"; done)"
  stop_logins

  # -- home.c (E9, E6): the Office container runs an image whose Mac command and upload guide are not what the Hub
  # says. Those two stay as they are and are recorded as refused; the login script and the finish guide, which the Hub
  # vouches for, go in.
  H="$QA_LOGIN/home.c"
  cp "$QA_LOGIN/curlrc.next" "$H/.curlrc" || exit 1
  login "$H"
  waitlog "$H" 120 'Office\(\Q'"$OTHER_IMAGE"'\E\)가 이 Mac에 둘 것을 확인합니다.*결과 승인 안내[^\n]*\n' \
    || fail E9 "home.c's login never looked at the Office in 120 s (log: $(tr '\n' '|' <"$H/.pazmo/office-start.log" 2>/dev/null))"
  LOG=$(cat "$H/.pazmo/office-start.log")
  has E6 "home.c's login log" "$LOG" "Mac 명령 ~/.pazmo/bin/pazmo-office: Office가 준 것이 허브가 알려 준 sha256과 달라 그대로 둡니다"
  has E6 "home.c's login log" "$LOG" "claude용 허브 올리기 안내: Office가 준 것이 허브가 알려 준 sha256과 달라 그대로 둡니다"
  has E9 "home.c's login log" "$LOG" "로그인 스크립트 ~/.pazmo/office-start.sh를 Office의 버전으로 바꿨습니다. 다음 로그인부터 씁니다"
  has E9 "home.c's login log" "$LOG" "claude용 결과 승인 안내를 ~/.claude/skills/pazmo-hub-finish에 두었습니다"
  same_file E6 "after the login, home.c's ~/.pazmo/bin/pazmo-office (the image's differs from the Hub's)" "$H/.pazmo/bin/pazmo-office" "$X/this/mac-command" "this version's, as it was"
  same_file E6 "after the login, home.c's ~/.claude/skills/pazmo-hub-upload/SKILL.md (the image's differs from the Hub's)" "$H/.claude/skills/pazmo-hub-upload/SKILL.md" "$X/this/upload" "this version's, as it was"
  same_file E9 "after the login, home.c's ~/.pazmo/office-start.sh" "$H/.pazmo/office-start.sh" "$X/next/start-script" "the next version's"
  same_file E9 "after the login, home.c's ~/.claude/skills/pazmo-hub-finish/SKILL.md" "$H/.claude/skills/pazmo-hub-finish/SKILL.md" "$X/next/finish" "the next version's"
  lacks E6 "home.c's ~/.pazmo/bin/pazmo-office" "$(cat "$H/.pazmo/bin/pazmo-office")" "QA: not what the hub says"
  lacks E6 "home.c's ~/.claude/skills/pazmo-hub-upload/SKILL.md" "$(cat "$H/.claude/skills/pazmo-hub-upload/SKILL.md")" "QA: 허브가 알려 주지 않은 줄입니다."
  same E9 "home.c's ~/.pazmo/mac-files.log after the login (each line without its UTC time)" "$(records "$H")" \
    "$(rec mac-command "$DIFFERS" "$(sha "$X/other/mac-command")" "$(sha "$X/next/mac-command")" "$OTHER_IMAGE"
       rec start-script "$WROTE" "$(sha "$X/next/start-script")" "$(sha "$X/next/start-script")" "$OTHER_IMAGE"
       rec upload "$DIFFERS" "$(sha "$X/other/upload")" "$(sha "$X/next/upload")" "$OTHER_IMAGE"
       rec finish "$WROTE" "$(sha "$X/next/finish")" "$(sha "$X/next/finish")" "$OTHER_IMAGE")"
  lacks E9 "home.c's login log" "$LOG" "rror"
  stop_logins

  # -- home.d (E9): the Office runs the next version. Login 1: the Hub is out of reach. Login 2: the Hub is the base
  # commit's, which has no /mac-files.sha256. Each time the four files stay and each is a line of the record. Login 3:
  # the next version's Hub; the files go in, and the record keeps every earlier line as it was.
  H="$QA_LOGIN/home.d"
  KEPT="허브에서 sha256을 받지 못해 그대로 둡니다"
  for n in 1 2 3; do
    case $n in 1) rc=none ;; 2) rc=old ;; 3) rc=next ;; esac
    cp "$QA_LOGIN/curlrc.$rc" "$H/.curlrc" || exit 1
    [ -f "$H/.pazmo/mac-files.log" ] && cp "$H/.pazmo/mac-files.log" "$QA_LOGIN/d-record.before.$n"
    login "$H"
    waitlog "$H" 120 'Office\(\Q'"$NEXT_IMAGE"'\E\)가 이 Mac에 둘 것을 확인합니다.*결과 승인 안내[^\n]*\n' \
      || fail E9 "home.d's login $n never looked at the Office in 120 s (log: $(tr '\n' '|' <"$H/.pazmo/office-start.log" 2>/dev/null))"
    stop_logins
    LOG=$(cat "$H/.pazmo/office-start.log")
    if [ "$n" != 3 ]; then
      what="the Hub out of reach"; [ "$n" = 2 ] && what="the base commit's Hub"
      has E9 "home.d's login $n log ($what)" "$LOG" "Mac 명령 ~/.pazmo/bin/pazmo-office: $KEPT"
      has E9 "home.d's login $n log ($what)" "$LOG" "로그인 스크립트 ~/.pazmo/office-start.sh: $KEPT"
      has E9 "home.d's login $n log ($what)" "$LOG" "claude용 허브 올리기 안내: $KEPT"
      has E9 "home.d's login $n log ($what)" "$LOG" "claude용 결과 승인 안내: $KEPT"
      for f in mac-command start-script upload finish; do
        case $f in mac-command) p="$H/.pazmo/bin/pazmo-office" ;; start-script) p="$H/.pazmo/office-start.sh" ;; *) p="$H/.claude/skills/pazmo-hub-$f/SKILL.md" ;; esac
        same_file E9 "after login $n ($what), home.d's $(shown "$f")" "$p" "$X/this/$f" "this version's, as it was"
      done
    else
      has E9 "home.d's login 3 log (the next version's Hub)" "$LOG" "Mac 명령 ~/.pazmo/bin/pazmo-office를 Office의 버전으로 바꿨습니다"
      has E9 "home.d's login 3 log (the next version's Hub)" "$LOG" "claude용 허브 올리기 안내를 ~/.claude/skills/pazmo-hub-upload에 두었습니다"
      same_file E9 "after login 3, home.d's ~/.pazmo/bin/pazmo-office" "$H/.pazmo/bin/pazmo-office" "$X/next/mac-command" "the next version's"
      same_file E9 "after login 3, home.d's ~/.pazmo/office-start.sh" "$H/.pazmo/office-start.sh" "$X/next/start-script" "the next version's"
      same_file E9 "after login 3, home.d's ~/.claude/skills/pazmo-hub-upload/SKILL.md" "$H/.claude/skills/pazmo-hub-upload/SKILL.md" "$X/next/upload" "the next version's"
      same_file E9 "after login 3, home.d's ~/.claude/skills/pazmo-hub-finish/SKILL.md" "$H/.claude/skills/pazmo-hub-finish/SKILL.md" "$X/next/finish" "the next version's"
    fi
    if [ -f "$QA_LOGIN/d-record.before.$n" ]; then
      if head -c "$(wc -c <"$QA_LOGIN/d-record.before.$n" | tr -d ' ')" "$H/.pazmo/mac-files.log" | cmp -s - "$QA_LOGIN/d-record.before.$n"; then
        pass E9 "home.d's ~/.pazmo/mac-files.log after login $n begins with every byte it had before ($(wc -c <"$QA_LOGIN/d-record.before.$n" | tr -d ' ') bytes, $(grep -c . "$QA_LOGIN/d-record.before.$n") lines)"
      else
        fail E9 "home.d's ~/.pazmo/mac-files.log after login $n does not begin with what it had before"
      fi
    fi
  done
  same E9 "home.d's ~/.pazmo/mac-files.log after the three logins (each line without its UTC time)" "$(records "$H")" \
    "$(for f in mac-command start-script upload finish; do rec "$f" "$NO_SUMS" "$(sha "$X/next/$f")" - "$NEXT_IMAGE"; done
       for f in mac-command start-script upload finish; do rec "$f" "$NO_SUMS" "$(sha "$X/next/$f")" - "$NEXT_IMAGE"; done
       for f in mac-command start-script upload finish; do rec "$f" "$WROTE" "$(sha "$X/next/$f")" "$(sha "$X/next/$f")" "$NEXT_IMAGE"; done)"
  same E9 "home.d's ~/.pazmo/mac-files.log lines that do not start with a UTC time" "$(untimed "$H")" 0
  # mac disconnect (here the path with no Office VM left, which removes the login script, its log and the agent): the
  # record stays as it was.
  cp "$H/.pazmo/mac-files.log" "$QA_LOGIN/d-record.before-disconnect"
  echo off >"$H/.qa-office/vm"; mv "$H/.colima/pazmo-qa" "$H/colima-profile-moved" || exit 1
  OUT=$(env -i HOME="$H" USER="${USER:-qa}" PATH=/usr/bin:/bin:/usr/sbin:/sbin PAZMO_BREW_PREFIX="$BREW" "$H/.pazmo/bin/pazmo-office" mac disconnect 2>&1); rc=$?
  same E9 "home.d's mac disconnect (exit)" "$rc" 0
  has E9 "home.d's mac disconnect" "$OUT" "로그인할 때 Office 자동 실행은 지웠습니다"
  same E9 "after mac disconnect, home.d's ~/.pazmo/office-start.sh and office-start.log are gone" "$([ -e "$H/.pazmo/office-start.sh" ] || [ -e "$H/.pazmo/office-start.log" ] && echo there || echo gone)" gone
  same_file E9 "after mac disconnect, home.d's ~/.pazmo/mac-files.log" "$H/.pazmo/mac-files.log" "$QA_LOGIN/d-record.before-disconnect" "what it was before"
  # The install line the next version's Hub serves only appends to the record: the one line that writes it is ">>".
  INSTALL=$(curl -fsS -K "$QA_LOGIN/curlrc.next" "$E9_HUB/install.sh" 2>&1)
  same E9 "the next version's Hub's /install.sh: what its lines that name ~/.pazmo/mac-files.log do (not comments or the kept message)" \
    "$(awk '/mac-files\.log|MAC_FILES_LOG/ && !/^[[:space:]]*#/ {
        if ($0 ~ /^[[:space:]]*MAC_FILES_LOG="\$HOME\/\.pazmo\/mac-files\.log"$/) print "names it";
        else if ($0 ~ />>"\$MAC_FILES_LOG"$/) print "appends a line";
        else if ($0 ~ /echo "기록 파일 ~\/\.pazmo\/mac-files\.log에 쓰지 못해 그대로 둡니다"/) next;
        else print "other: " $0 }' <<<"$INSTALL")" \
    "$(printf 'names it\nappends a line')"

  # -- home.e (E9, T7): one login whose network to the Hub comes up after the Office (a VPN), the Office on the next
  # version. The login's looks are a minute apart. Looks 1 and 2: the Hub out of reach; the four files stay, and the
  # record says so once a file in the login. Look 3: the Hub answers, but the Office image does not give the finish guide
  # (the stand-in withholds `team finish --guide`): the other three go in. Look 4: only the finish guide is looked at
  # again, and it goes in. Then the image is done: no fifth look at it.
  # looks <home> <image>: how many looks at that image the login's log shows.
  looks() { [ -s "$1/.pazmo/office-start.log" ] || { echo 0; return; }
    IMG="$2" perl -0777 -ne 'my $c = () = m{Office\(\Q$ENV{IMG}\E\)가 이 Mac에 둘 것을 확인합니다\n}g; print $c' "$1/.pazmo/office-start.log"; }
  # look_text <home> <image> <n>: the log of the login's nth look at that image (up to the next look, or the end).
  look_text() { IMG="$2" N="$3" perl -0777 -ne 'my @b = grep { /^Office\(\Q$ENV{IMG}\E\)/ } split m{(?=Office\(\Q$ENV{IMG}\E\)가 이 Mac에 둘 것을 확인합니다\n)};
      print $b[$ENV{N} - 1] // ""' "$1/.pazmo/office-start.log" 2>/dev/null; }
  # waitlook <home> <image> <n> <seconds>: until the nth look has come to the finish guide (the last file it looks at).
  waitlook() { local _; for _ in $(seq 1 $(( $4 * 5 ))); do
      [ "$(looks "$1" "$2")" -ge "$3" ] && grep -q '결과 승인 안내' <<<"$(look_text "$1" "$2" "$3")" && return 0
      sleep 0.2; done; return 1; }
  # execs <home> <from line>: the Office runs (docker exec) the stand-in saw after that line of its log.
  execs() { tail -n +"$(( $2 + 1 ))" "$1/docker.log" | sed -E 's/^--host [^ ]+ //' | grep '^exec ' | sed -E 's/ --launchctl [^ ]+/ --launchctl …/'; }
  H="$QA_LOGIN/home.e"
  same_file E9 "before the login, home.e's ~/.claude/skills/pazmo-hub-upload/SKILL.md" "$H/.claude/skills/pazmo-hub-upload/SKILL.md" "$X/this/upload" "this version's"
  same E9 "before the login, home.e's ~/.pazmo/mac-files.log (lines)" "$(records "$H" | grep -c .)" 0
  cp "$QA_LOGIN/curlrc.none" "$H/.curlrc" || exit 1
  KEPT_E() { printf 'Office(%s)가 이 Mac에 둘 것을 확인합니다\nMac 명령 ~/.pazmo/bin/pazmo-office: %s\n로그인 스크립트 ~/.pazmo/office-start.sh: %s\nclaude용 허브 올리기 안내: %s\nclaude용 결과 승인 안내: %s' \
    "$NEXT_IMAGE" "$KEPT" "$KEPT" "$KEPT" "$KEPT"; }
  login "$H"
  T0=$(date +%s)
  if waitlook "$H" "$NEXT_IMAGE" 1 120; then pass E9 "home.e's login: look 1 done $(( $(date +%s) - T0 )) s after the login"; else fail E9 "home.e's look 1 never came in 120 s (log: $(tr '\n' '|' <"$H/.pazmo/office-start.log" 2>/dev/null))"; fi
  same E9 "home.e's look 1 (the Hub out of reach), its log" "$(look_text "$H" "$NEXT_IMAGE" 1)" "$(KEPT_E)"
  same E9 "home.e's ~/.pazmo/mac-files.log after look 1 (each line without its UTC time)" "$(records "$H")" \
    "$(for f in mac-command start-script upload finish; do rec "$f" "$NO_SUMS" "$(sha "$X/next/$f")" - "$NEXT_IMAGE"; done)"
  if waitlook "$H" "$NEXT_IMAGE" 2 150; then pass E9 "home.e's login: look 2 done $(( $(date +%s) - T0 )) s after the login"; else fail E9 "home.e's look 2 never came in 150 s (log: $(tr '\n' '|' <"$H/.pazmo/office-start.log" 2>/dev/null))"; fi
  same E9 "home.e's look 2 (the Hub still out of reach), its log" "$(look_text "$H" "$NEXT_IMAGE" 2)" "$(KEPT_E)"
  same E9 "home.e's ~/.pazmo/mac-files.log after look 2: no line more (once a file in the login)" "$(records "$H")" \
    "$(for f in mac-command start-script upload finish; do rec "$f" "$NO_SUMS" "$(sha "$X/next/$f")" - "$NEXT_IMAGE"; done)"
  for f in mac-command start-script upload finish; do
    case $f in mac-command) p="$H/.pazmo/bin/pazmo-office" ;; start-script) p="$H/.pazmo/office-start.sh" ;; *) p="$H/.claude/skills/pazmo-hub-$f/SKILL.md" ;; esac
    same_file E9 "after look 2 (the Hub out of reach), home.e's $(shown "$f")" "$p" "$X/this/$f" "this version's, as it was"
  done
  # The network to the Hub comes up; the Office image's run of the finish guide fails at the next look.
  cp "$QA_LOGIN/curlrc.next" "$H/.curlrc" || exit 1
  echo "team finish --guide" >"$H/.qa-office/withhold"
  if waitlook "$H" "$NEXT_IMAGE" 3 150; then pass E9 "home.e's login: look 3 done $(( $(date +%s) - T0 )) s after the login"; else fail E9 "home.e's look 3 never came in 150 s (log: $(tr '\n' '|' <"$H/.pazmo/office-start.log" 2>/dev/null))"; fi
  rm -f "$H/.qa-office/withhold"
  D3=$(wc -l <"$H/docker.log" | tr -d ' ')
  same E9 "home.e's look 3 (the Hub answers; the image does not give the finish guide), its log" "$(look_text "$H" "$NEXT_IMAGE" 3)" \
    "$(printf 'Office(%s)가 이 Mac에 둘 것을 확인합니다\nMac 명령 ~/.pazmo/bin/pazmo-office를 Office의 버전으로 바꿨습니다\n로그인 스크립트 ~/.pazmo/office-start.sh를 Office의 버전으로 바꿨습니다. 다음 로그인부터 씁니다\nclaude용 허브 올리기 안내를 ~/.claude/skills/pazmo-hub-upload에 두었습니다\nclaude용 결과 승인 안내를 두지 못했습니다. ~/.pazmo/bin/pazmo-office team finish --guide로 볼 수 있습니다' "$NEXT_IMAGE")"
  same_file E9 "after look 3, home.e's ~/.pazmo/bin/pazmo-office" "$H/.pazmo/bin/pazmo-office" "$X/next/mac-command" "the next version's"
  same_file E9 "after look 3, home.e's ~/.pazmo/office-start.sh" "$H/.pazmo/office-start.sh" "$X/next/start-script" "the next version's"
  same_file E9 "after look 3, home.e's ~/.claude/skills/pazmo-hub-upload/SKILL.md" "$H/.claude/skills/pazmo-hub-upload/SKILL.md" "$X/next/upload" "the next version's"
  same_file E9 "after look 3 (the image did not give it), home.e's ~/.claude/skills/pazmo-hub-finish/SKILL.md" "$H/.claude/skills/pazmo-hub-finish/SKILL.md" "$X/this/finish" "this version's, as it was"
  if waitlook "$H" "$NEXT_IMAGE" 4 150; then pass E9 "home.e's login: look 4 done $(( $(date +%s) - T0 )) s after the login"; else fail E9 "home.e's look 4 never came in 150 s (log: $(tr '\n' '|' <"$H/.pazmo/office-start.log" 2>/dev/null))"; fi
  D4=$(wc -l <"$H/docker.log" | tr -d ' ')
  same E9 "home.e's look 4: only the finish guide is looked at again, its log" "$(look_text "$H" "$NEXT_IMAGE" 4)" \
    "$(printf 'Office(%s)가 이 Mac에 둘 것을 확인합니다\nclaude용 결과 승인 안내를 ~/.claude/skills/pazmo-hub-finish에 두었습니다' "$NEXT_IMAGE")"
  same E9 "home.e's look 4: what it ran in the Office (docker exec)" "$(execs "$H" "$D3")" "exec pazmo-qa pazmo-office team finish --guide"
  same_file E9 "after look 4, home.e's ~/.claude/skills/pazmo-hub-finish/SKILL.md" "$H/.claude/skills/pazmo-hub-finish/SKILL.md" "$X/next/finish" "the next version's"
  same E9 "home.e's ~/.pazmo/mac-files.log after look 4 (each line without its UTC time): one line a file that the Hub could not say, then the lines of what was written" "$(records "$H")" \
    "$(for f in mac-command start-script upload finish; do rec "$f" "$NO_SUMS" "$(sha "$X/next/$f")" - "$NEXT_IMAGE"; done
       for f in mac-command start-script upload finish; do rec "$f" "$WROTE" "$(sha "$X/next/$f")" "$(sha "$X/next/$f")" "$NEXT_IMAGE"; done)"
  same E9 "home.e's ~/.pazmo/mac-files.log lines that do not start with a UTC time" "$(untimed "$H")" 0
  # A minute and more later the image is done: no fifth look, nothing more run in the Office, nothing more recorded.
  R4=$(records "$H")
  sleep 75
  same E9 "home.e's looks at the next version's Office 75 s after look 4" "$(looks "$H" "$NEXT_IMAGE")" 4
  same E9 "home.e's Office runs (docker exec) in the 75 s after look 4" "$(execs "$H" "$D4" | grep -c .)" 0
  same E9 "home.e's ~/.pazmo/mac-files.log 75 s after look 4 (as it was after look 4)" "$(records "$H")" "$R4"
  if kill -0 "${LOGIN_PIDS##* }" 2>/dev/null; then pass E9 "home.e's login script still runs (its looks go on for half an hour)"; else fail E9 "home.e's login script stopped"; fi
  lacks E9 "home.e's login log" "$(cat "$H/.pazmo/office-start.log")" "rror"
  stop_logins
  exit $failed
fi

BASE_URL="${BASE_URL:?set BASE_URL}"
HUB_CA="${HUB_CA:?set HUB_CA}"
QA_STATE="${QA_STATE:?set QA_STATE}"
E5_OFFICE="${E5_OFFICE:?set E5_OFFICE}"
QA_HOME="${QA_HOME:?set QA_HOME}"
QA_BREW="${QA_BREW:?set QA_BREW}"
PL=$(cat "$QA_STATE/session.pl")
MAC_NAME="QA 맥북"
PROJECT="QA Mac 기획 프로젝트"
OTHER_PROJECT="QA 남의 레포 프로젝트"
CHANGED="그사이 기획이 바뀌었습니다. team plan status로 지금 상태를 다시 확인하세요."
# page <session> <path>: a member's view of a Hub page, the status on the last line.
page() { curl -sS --max-time 15 --cacert "$HUB_CA" -H "Cookie: pazmo_hub=$1" -w '\n%{http_code}' "$BASE_URL$2"; }
get() { local out; out=$(page "$1" "$2"); [ "${out##*$'\n'}" = 200 ] || fail "$3" "GET $2 answered ${out##*$'\n'}"; printf '%s' "${out%$'\n'*}"; }
# text <html>: the words without tags, entities decoded (what the member reads).
text() { perl -0pe 's/<[^>]+>/ /g; s/&#(\d+);/chr($1)/ge; s/&quot;/"/g; s/&#39;/\x27/g; s/&lt;/</g; s/&gt;/>/g; s/&amp;/&/g; s/\s+/ /g' <<<"$1"; }
# stepnow <html>: the name of the step bar's current step (aria-current="step").
stepnow() { perl -CSD -Mutf8 -0ne 'print $1 if m{<li class="now" aria-current="step"><span class="sn">([^<]*)</span></li>}' <<<"$1"; }
# steps <html>: the step bar's steps in order, joined with " → ".
steps() { perl -CSD -Mutf8 -0ne 'if (m{<ol class="steps plansteps" aria-label="기획 단계">(.*?)</ol>}s) { my $o = $1; my @s = $o =~ m{<span class="sn">([^<]*)</span>}g; print join(" → ", @s) }' <<<"$1"; }
# headline <html>: the plan page head's line under the title (PL · kit · 직접 수행 · where it started).
headline() { text "$(perl -0ne 'print $1 if m{<section class="head">.*?</h1><p class="muted wrap">(.*?)</p>}s' <<<"$1")"; }
# kind <board html> <plan id>: the kind line of that plan's card on the board.
kind() { perl -0ne 'print $1 if m{<li class="scard draft"><p class="kind">([^<]*)</p><a class="stitle" href="/plans/\Q'"$2"'\E">}' <<<"$1"; }
# planning <board html> <plan id>: "yes" when that plan's card is in a 기획 중 column.
planning() { ID_="$2" perl -0ne 'while (m{<div class="stage" data-stage="planning">(.*?)</ul></div>}gs) { my $c = $1; if ($c =~ m{href="/plans/\Q$ENV{ID_}\E"}) { print "yes"; last } }' <<<"$1"; }
# titled <board html> <title>: the plan ids of the board's cards with that title, space-separated.
titled() { T_="$2" perl -0ne 'my @i; while (m{<a class="stitle" href="/plans/([^"]+)">\Q$ENV{T_}\E</a>}g) { push @i, $1 } print join(" ", @i)' <<<"$1"; }
# raw <text>: entities decoded, nothing else (text shown verbatim).
raw() { perl -0pe 's/&#(\d+);/chr($1)/ge; s/&quot;/"/g; s/&#39;/\x27/g; s/&lt;/</g; s/&gt;/>/g; s/&amp;/&/g' <<<"$1"; }
# intent <plan html>: the plan page's "처음에 적은 하고 싶은 일", as shown.
intent() { raw "$(perl -0ne 'print $1 if m{<h2>처음에 적은 하고 싶은 일</h2><details><summary>펼쳐 보기</summary><div class="kittext">(.*?)</div>}s' <<<"$1")"; }
# box <plan html> <share id>: that repo share's box on the plan page.
box() { ID_="$2" perl -0ne 'print $1 if m{(<h3 id="share-\Q$ENV{ID_}\E">.*?)(?=<h3 id="share-|\z)}s' <<<"$1"; }
# plsaid <share box html>: the PL's words in that box, one per line as "<who line> | <words>".
plsaid() { perl -0ne 'while (m{<li class="pl"><p class="kitwho">(.*?)<span class="muted">.*?</p><div class="kittext">(.*?)</div></li>}gs) { my ($w, $t) = ($1, $2); for ($w, $t) { s/&#(\d+);/chr($1)/ge; s/&quot;/"/g; s/&#39;/\x27/g; s/&lt;/</g; s/&gt;/>/g; s/&amp;/&/g } $t =~ s/\n/\\n/g; print "$w | $t\n" }' <<<"$1"; }
# mc <Office data folder> <args…>: the Mac's ~/.pazmo/bin/pazmo-office as the PL's claude runs it, on that Office's
# data; standard input passes through. Prints what it printed (stdout and stderr), then its exit code on the last line.
mc() { local office="$1" out rc; shift
  out=$(HOME="$QA_HOME" PAZMO_BREW_PREFIX="$QA_BREW" QA_ROOT="$ROOT" QA_OFFICE="$office" "$QA_HOME/.pazmo/bin/pazmo-office" "$@" 2>&1); rc=$?
  printf '%s\n%s' "$out" "$rc"; }
rcof() { printf '%s' "${1##*$'\n'}"; }
outof() { printf '%s' "${1%$'\n'*}"; }
# jv <command output> <JavaScript expression on j>: the value from the output's last JSON line.
jv() { node -e 'const [out, expr] = process.argv.slice(1); let j = null;
  for (const line of out.trim().split("\n").reverse()) { try { j = JSON.parse(line); break; } catch {} }
  let v; try { v = j === null ? "(no JSON)" : new Function("j", `return (${expr});`)(j); } catch (e) { v = `(error: ${e.message})`; }
  console.log(v === undefined ? "(undefined)" : typeof v === "string" ? v : JSON.stringify(v));' "$1" "$2"; }

# ---- The PL's Office, on its app-be link (what the Office sends the Hub between the PL's words).
repo_id() { node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))[process.argv[2]])' "$QA_STATE/repos.json" "$1"; }
link() { curl -sS --max-time 15 --cacert "$HUB_CA" -H @"${3:-$QA_STATE/link.app-be.header}" -H "X-Pazmo-Hub-Protocol: 3" \
  -H "Content-Type: application/json" --data "$2" "$BASE_URL/api/link/story/$1"; }
# office_split <plan id>: the PL's Office takes that plan's split lease and proposes app-be then app-fe.
office_split() { local _ h out ok lease rev body
  for _ in $(seq 1 12); do h=$(openssl rand -hex 16)
    out=$(link kit-split-next "{\"holder\":\"$h\"}")
    read -r ok lease rev <<<"$(node -e 'let a; try { a = JSON.parse(process.argv[1]) } catch { a = {} } const l = a.lease;
      console.log(l && l.plan.id === process.argv[2] ? `yes ${l.leaseId} ${l.revision}` : l ? "other - -" : "none - -")' "$out" "$1")"
    [ "$ok" = none ] && return 1
    [ "$ok" = yes ] || continue
    body=$(node -e 'const [h, p, l, r, be, fe] = process.argv.slice(1); console.log(JSON.stringify({ holder: h, planId: p, leaseId: l, revision: Number(r),
      result: { kind: "proposal", shares: [{ repoId: be, text: "결제 API를 더한다" }, { repoId: fe, text: "결제 화면을 만든다" }] } }))' \
      "$h" "$1" "$lease" "$rev" "$(repo_id app-be)" "$(repo_id app-fe)")
    link kit-split-result "$body" | grep -q '"revision"'; return
  done; return 1; }
# office_lease <plan id> <position>: the PL's app-be Office takes that share's lease; sets LH (holder), LL (lease), LS
# (share) and LT (turn).
office_lease() { local _ h out r
  for _ in $(seq 1 12); do h=$(openssl rand -hex 16)
    out=$(link kit-share-next "{\"holder\":\"$h\"}")
    r=$(node -e 'let a; try { a = JSON.parse(process.argv[1]) } catch { a = {} } const l = a.lease, s = l && l.share;
      console.log(!l ? "none" : s.planId === process.argv[2] && s.position === Number(process.argv[3]) ? `${l.leaseId} ${s.shareId} ${s.turn}` : "other")' "$out" "$1" "$2")
    [ "$r" = none ] && return 1
    [ "$r" = other ] && continue
    LH=$h; read -r LL LS LT <<<"$r"; return 0
  done; return 1; }
# lease_json <holder> <lease> <share> [extra JSON fields]: a lease call's body.
lease_json() { node -e 'const [h, l, s, x] = process.argv.slice(1); console.log(JSON.stringify({ holder: h, leaseId: l, shareId: s, ...JSON.parse(x || "{}") }))' "$@"; }
# office_report <turn> <stage> <kit message> [plan or review text]: one turn's outcome of the lease LH/LL/LS.
office_report() { link kit-share-report "$(lease_json "$LH" "$LL" "$LS" "$(node -e 'const [t, stage, message, doc] = process.argv.slice(1);
  const report = { stage, message, ...(stage === "plan" ? { plan: { path: "docs/stories/qa-pay.md", text: doc } } : {}),
    ...(stage === "review" ? { review: { path: "docs/stories/qa-pay.review.md", text: doc } } : {}) };
  console.log(JSON.stringify({ turn: Number(t), report }))' "$@")")"; }
# office_next: what the Office's next lease call gives back for its held lease (the share record), as JSON.
office_next() { link kit-share-next "{\"holder\":\"$LH\"}"; }
# web_send <plan id> <share id> <turn> <words>: the PL's 보내기 on the plan page; prints the status.
web_send() { local html csrf
  html=$(get "$PL" "/plans/$1" "$5")
  csrf=$(perl -0ne 'print $1 if m{name="csrf" value="([^"]+)"}' <<<"$html")
  curl -sS --max-time 15 --cacert "$HUB_CA" -o /dev/null -w '%{http_code}' -H "Cookie: pazmo_hub=$PL" -H "Origin: $BASE_URL" \
    --data-urlencode "csrf=$csrf" --data-urlencode "turn=$3" --data-urlencode "text=$4" "$BASE_URL/plans/$1/shares/$2/send"; }

# ===================================================================================================================
if [ "$QA_PHASE" = oldhub ]; then
  # ---- E4: a Hub that does not know a kit plan from a Mac yet (the base commit's). Nothing is made on it.
  OLD_TITLE="QA 옛 허브에 올리기 (E4)"
  r=$(mc "$E5_OFFICE" team plan start --title "$OLD_TITLE" --text - <<<"결제 기능을 만들고 싶습니다.")
  same E4 "team plan start on the old Hub (exit, code)" "$(rcof "$r") $(jv "$(outof "$r")" j.code)" "1 PLAN_HUB_OLD"
  same E4 "its sentence" "$(jv "$(outof "$r")" j.error)" "허브가 아직 Mac에서 기획 시작하기를 모릅니다. 허브 관리자에게 업데이트를 요청하거나, 허브 웹의 새 Story에 붙여 넣으세요."
  r=$(mc "$E5_OFFICE" team plan status)
  same E4 "team plan status on the old Hub (exit, code)" "$(rcof "$r") $(jv "$(outof "$r")" j.code)" "1 PLAN_HUB_OLD"
  same E4 "its sentence" "$(jv "$(outof "$r")" j.error)" "허브가 아직 Mac에서 기획을 읽고 답하기를 모릅니다. 허브 관리자에게 업데이트를 요청하거나, 허브 웹의 기획 화면에서 보고 답하세요."
  board=$(get "$PL" /board E4)
  lacks E4 "the old Hub's /board (PL)" "$board" "$OLD_TITLE"
  exit $failed
fi

if [ "$QA_PHASE" = nokit ]; then
  # ---- E4: this Hub has not got its kit yet. Nothing is made.
  NOKIT_TITLE="QA kit 없는 허브에 올리기 (E4)"
  r=$(mc "$E5_OFFICE" team plan start --title "$NOKIT_TITLE" --text - <<<"결제 기능을 만들고 싶습니다.")
  same E4 "team plan start before the Hub has a kit (exit, code)" "$(rcof "$r") $(jv "$(outof "$r")" j.code)" "1 NO_KIT"
  same E4 "its sentence" "$(jv "$(outof "$r")" j.error)" "아직 kit를 받지 못했습니다. 허브가 kit 저장소를 확인하면 새 Story를 시작할 수 있습니다. 몇 분 뒤 다시 실행하고, 계속 이러면 허브 관리자에게 kit 저장소를 확인해 달라고 하세요."
  lacks E4 "/board (PL)" "$(get "$PL" /board E4)" "$NOKIT_TITLE"
  exit $failed
fi

# ===================================================================================================================
# QA_PHASE=main
MEMBER=$(cat "$QA_STATE/session.member")
MAC_PLAN=$(cat "$QA_STATE/plan.mac")
WEB_PLAN=$(cat "$QA_STATE/plan.web")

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

# ---- E1: "허브에 올려줘" with one project whose repos are all the PL's: `team plan start` with no --project (claude asks
# nothing), the request on standard input as the guide writes it. It answers the plan's title, address and project.
E1_TITLE="QA 결제 기능 (E1)"
E1_TEXT=$(printf '%s\n' "## 무엇을 왜 만드는지" "고객이 주문을 카드로 결제하는 기능을 만듭니다. 지금은 결제 없이 주문만 받습니다." "" \
  "## 정한 것" "- 카드 결제만 먼저 합니다." "- 결제 실패 문구는 \"다시 시도해 주세요\"로 둡니다." "" "## 뺀 것" "- 계좌 이체" "" \
  "## 남은 질문" "- 환불은 누가 승인하나요?" "" "대화에 있던 비밀번호와 토큰은 이 글에서 뺐습니다.")
r=$(mc "$E5_OFFICE" team plan start --title "$E1_TITLE" --text - <<<"$E1_TEXT")
E1_PLAN=$(jv "$(outof "$r")" j.planId)
same E1 "team plan start with one project the PL may plan in (exit, already, direct)" "$(rcof "$r") $(jv "$(outof "$r")" j.already) $(jv "$(outof "$r")" j.direct)" "0 false false"
same E1 "the title it answers" "$(jv "$(outof "$r")" j.title)" "$E1_TITLE"
same E1 "the plan address it answers" "$(jv "$(outof "$r")" j.url)" "$BASE_URL/plans/$E1_PLAN"
same E1 "the project it answers (the only one whose repos are all the PL's)" "$(jv "$(outof "$r")" j.project.name)" "$PROJECT"
e1=$(get "$PL" "/plans/$E1_PLAN" E1)
same E1 "the plan page's step bar" "$(steps "$e1")" "하고 싶은 일 → 레포 나누기 → 레포별 kit 진행 → 모두 수락"
same E1 "a web plan's step bar, for comparison" "$(steps "$web")" "하고 싶은 일 → 레포 나누기 → 레포별 kit 진행 → 모두 수락"
same E1 "the plan page's \"처음에 적은 하고 싶은 일\" (the request as sent)" "$(intent "$e1")" "$E1_TEXT"
has E1 "the plan page's head line" "$(headline "$e1")" "Mac $MAC_NAME의 claude에서 시작"
board=$(get "$PL" /board E1)
same E1 "the plan's card in the board's 기획 중 column" "$(planning "$board" "$E1_PLAN")" "yes"
same E1 "the plan's card kind" "$(kind "$board" "$E1_PLAN")" "Mac 기획"
# The PL's Office proposes the split: the plan goes on to 레포별 kit 진행 with no 이대로 시작 (E7, F1).
office_split "$E1_PLAN" && pass E1 "the PL's Office proposed the split (app-be, app-fe)" || fail E1 "the PL's Office could not propose the split"
e1=$(get "$PL" "/plans/$E1_PLAN" E1)
same E1 "the plan page's current step after the split" "$(stepnow "$e1")" "레포별 kit 진행"
lacks E1 "the plan page after the split" "$(text "$e1")" "이대로 시작"
has E1 "the app-fe share's executor (not 직접 수행)" "$(text "$e1")" "실행 Office: 담당 QA 팀원"

# ---- E2: "직접 수행으로 허브에 올려줘": --direct; the head line says 직접 수행 and every share runs on the PL's Office.
E2_TITLE="QA 결제 기능 직접 수행 (E2)"
r=$(mc "$E5_OFFICE" team plan start --title "$E2_TITLE" --direct --text - <<<"$E1_TEXT")
E2_PLAN=$(jv "$(outof "$r")" j.planId)
same E2 "team plan start --direct (exit, already, direct)" "$(rcof "$r") $(jv "$(outof "$r")" j.already) $(jv "$(outof "$r")" j.direct)" "0 false true"
same E2 "the plan address it answers" "$(jv "$(outof "$r")" j.url)" "$BASE_URL/plans/$E2_PLAN"
if [ "$E2_PLAN" != "$E1_PLAN" ]; then pass E2 "it is a new plan ($E2_PLAN)"; else fail E2 "it answered the E1 plan"; fi
has E2 "the plan page's head line" "$(headline "$(get "$PL" "/plans/$E2_PLAN" E2)")" " · 직접 수행"
office_split "$E2_PLAN" && pass E2 "the PL's Office proposed the split (app-be, app-fe)" || fail E2 "the PL's Office could not propose the split"
e2=$(get "$PL" "/plans/$E2_PLAN" E2)
for repo in app-be app-fe; do
  has E2 "the $repo share's box" "$(text "$(perl -0ne 'print $1 if m{(<h3 id="share-[^"]+">\d+\. '"$repo"'</h3>.*?)(?=<h3 id="share-|\z)}s' <<<"$e2")")" "실행 Office: PL Office"
done
has E2 "the plan page's head line after the split" "$(headline "$e2")" "PL "
has E2 "the plan page's head line after the split" "$(headline "$e2")" " · 직접 수행 · Mac $MAC_NAME의 claude에서 시작"

# ---- E10: "허브 기획 어떻게 됐어?" while nothing waits on the PL's word: every plan's `waiting` is empty.
r=$(mc "$E5_OFFICE" team plan status)
same E10 "team plan status (exit)" "$(rcof "$r")" "0"
same E10 "the E1 plan in it (title, address, word, repo)" \
  "$(jv "$(outof "$r")" 'j.plans.filter(p => p.id === "'"$E1_PLAN"'").map(p => `${p.title} | ${p.url} | ${p.word} | ${p.repo}`).join()')" \
  "$E1_TITLE | $BASE_URL/plans/$E1_PLAN | 시작 대기 | app-be"
same E10 "the web plan in it (word, Mac)" "$(jv "$(outof "$r")" 'j.plans.filter(p => p.id === "'"$WEB_PLAN"'").map(p => `${p.word} | ${p.macName}`).join()')" "나누기 확인 | null"
same E10 "the entries waiting on the PL's word, over every plan" "$(jv "$(outof "$r")" 'j.plans.reduce((n, p) => n + p.waiting.length, 0)')" "0"
# What claude reads to tell the plan at 나누기 확인 (D18): its state, its title and full address, and no waiting entry.
same E10 "the web plan in it (state, title, address, waiting entries)" \
  "$(jv "$(outof "$r")" 'j.plans.filter(p => p.id === "'"$WEB_PLAN"'").map(p => `${p.state} | ${p.title} | ${p.url} | ${p.waiting.length}`).join()')" \
  "proposed | QA 결제 기능 (웹에서 시작) | $BASE_URL/plans/$WEB_PLAN | 0"
same E10 "the plans at 나누기 확인 (state proposed) in it" "$(jv "$(outof "$r")" 'j.plans.filter(p => p.state === "proposed").map(p => p.id).join()')" "$WEB_PLAN"

# The PL's app-be Office runs the first turn of each plan's app-be share: the kit asks.
office_lease "$E1_PLAN" 1 && pass E11 "the PL's Office leased the E1 plan's app-be share" || fail E11 "the PL's Office could not lease the E1 plan's app-be share"
E1_H=$LH E1_L=$LL E1_S=$LS
E1_Q="결제 수단은 카드만 할까요, 계좌 이체도 넣을까요?"
office_report 1 talking "$E1_Q" | grep -q '"ok":true' || fail E10 "the Office's report of the kit's question was refused"
office_lease "$E2_PLAN" 1 && pass E13 "the PL's Office leased the E2 plan's app-be share" || fail E13 "the PL's Office could not lease the E2 plan's app-be share"
E2_H=$LH E2_L=$LL E2_S=$LS
E2_Q="간편결제 중 무엇을 넣을까요?"
office_report 1 talking "$E2_Q" | grep -q '"ok":true' || fail E13 "the Office's report of the kit's question was refused"

# ---- E10: the kit's question waits on the PL: status shows it with the repo, exactly.
r=$(mc "$E5_OFFICE" team plan status)
same E10 "the E1 plan's waiting entry (repo, turn, stage, actions)" \
  "$(jv "$(outof "$r")" 'j.plans.find(p => p.id === "'"$E1_PLAN"'").waiting.map(w => `${w.shareId} ${w.repo} ${w.turn} ${w.stage} ${w.actions.send}/${w.actions.approve}/${w.actions.review}`).join()')" \
  "$E1_S app-be 1 talking true/false/false"
same E10 "the kit's words in it" "$(jv "$(outof "$r")" 'j.plans.find(p => p.id === "'"$E1_PLAN"'").waiting[0].messages.join("|")')" "$E1_Q"
same E10 "the E1 plan's word now" "$(jv "$(outof "$r")" 'j.plans.find(p => p.id === "'"$E1_PLAN"'").word')" "kit 대화"

# ---- E11: the PL's answer from the conversation, exactly as said.
E1_A="카드만 합니다. 간편결제는 다음에 합니다."
r=$(mc "$E5_OFFICE" team plan answer --share "$E1_S" --turn 1 --text - <<<"$E1_A")
same E11 "team plan answer (exit, ok, address)" "$(rcof "$r") $(jv "$(outof "$r")" j.ok) $(jv "$(outof "$r")" j.url)" "0 true $BASE_URL/plans/$E1_PLAN"
e1=$(get "$PL" "/plans/$E1_PLAN" E11)
PL_NAME=$(perl -0ne 'print $1 if m{<section class="head">.*?</h1><p class="muted wrap">PL (.*?) · kit }s' <<<"$e1")
same E11 "the PL's words in the app-be share's box on the plan page" "$(plsaid "$(box "$e1" "$E1_S")")" "PL $PL_NAME · 답 · Mac $MAC_NAME에서 | $E1_A"
same E11 "the kit session goes on: the Office's lease (work, turn)" \
  "$(jv "$(link kit-share-heartbeat "$(lease_json "$E1_H" "$E1_L" "$E1_S")")" '`${j.work} ${j.turn}`')" "turn 2"
same E11 "the kit session goes on: the PL's answer the Office runs the kit with" "$(LH=$E1_H; jv "$(office_next)" '`${j.lease.share.cause} | ${j.lease.share.input.kind} | ${j.lease.share.input.text}`')" "pl | answer | $E1_A"

# ---- E13: the PL answered on the web first; the conversation's answer to the same turn is refused and not recorded.
same E13 "the PL's 보내기 on the plan page for the E2 plan's question (status)" "$(web_send "$E2_PLAN" "$E2_S" 1 "웹에서 먼저 답합니다." E13)" "303"
LATE="대화에서 늦게 보낸 답입니다."
r=$(mc "$E5_OFFICE" team plan answer --share "$E2_S" --turn 1 --text - <<<"$LATE")
same E13 "team plan answer to the turn answered on the web (exit, code)" "$(rcof "$r") $(jv "$(outof "$r")" j.code)" "1 STALE"
same E13 "its sentence" "$(jv "$(outof "$r")" j.error)" "$CHANGED"
r=$(mc "$E5_OFFICE" team plan answer --share "$E2_S" --turn 2 --text - <<<"$LATE")
same E13 "team plan answer to the next turn while the Office has it (exit, code)" "$(rcof "$r") $(jv "$(outof "$r")" j.code)" "1 STATE"
same E13 "its sentence" "$(jv "$(outof "$r")" j.error)" "$CHANGED"
same E13 "the PL's words in the E2 plan's app-be box (the web's answer once, nothing from the conversation)" \
  "$(plsaid "$(box "$(get "$PL" "/plans/$E2_PLAN" E13)" "$E2_S")")" "PL $PL_NAME · 답 | 웹에서 먼저 답합니다."

# ---- E12: 계획 승인 from the conversation, for the plan text status showed.
LH=$E1_H LL=$E1_L LS=$E1_S
PLAN_TEXT=$(printf '%s\n' "# 결제 계획" "" "- E1. 카드로 결제하면 주문이 결제 완료가 됩니다." "- 결제 실패 문구: 다시 시도해 주세요")
office_report 2 plan "계획을 썼습니다. 승인해 주세요." "$PLAN_TEXT" | grep -q '"ok":true' || fail E12 "the Office's report of the plan was refused"
r=$(mc "$E5_OFFICE" team plan status)
w='j.plans.find(p => p.id === "'"$E1_PLAN"'").waiting[0]'
same E10 "the plan waiting for 계획 승인 (repo, turn, stage, actions)" "$(jv "$(outof "$r")" "\`\${$w.repo} \${$w.turn} \${$w.stage} \${$w.actions.send}/\${$w.actions.approve}/\${$w.actions.review}\`")" "app-be 2 plan true/true/false"
same E10 "the plan text in it" "$(jv "$(outof "$r")" "$w.plan.text")" "$PLAN_TEXT"
HASH=$(jv "$(outof "$r")" "$w.plan.hash")
same E10 "the plan's hash (sha256 of its text)" "$HASH" "$(printf '%s' "$PLAN_TEXT" | shasum -a 256 | cut -d' ' -f1)"
# E13: a plan text that moved on (another hash) is refused and nothing is recorded.
r=$(mc "$E5_OFFICE" team plan approve --share "$E1_S" --turn 2 --hash "$(printf '0%.0s' $(seq 1 64))")
same E13 "team plan approve with another plan text's hash (exit, code, sentence)" "$(rcof "$r") $(jv "$(outof "$r")" j.code) $(jv "$(outof "$r")" j.error)" "1 STALE $CHANGED"
r=$(mc "$E5_OFFICE" team plan approve --share "$E1_S" --turn 2 --hash "$HASH")
same E12 "team plan approve (exit, ok)" "$(rcof "$r") $(jv "$(outof "$r")" j.ok)" "0 true"
e1=$(get "$PL" "/plans/$E1_PLAN" E12)
b=$(text "$(box "$e1" "$E1_S")")
has E12 "the app-be share's box" "$b" "계획 승인: PL $PL_NAME · Mac $MAC_NAME에서"
has E12 "the app-be share's stage" "$b" "만들고 확인"
same E12 "the PL's words in the box (answer, then 계획 승인 once)" "$(plsaid "$(box "$e1" "$E1_S")" | cut -d'|' -f1 | tr '\n' ';')" "PL $PL_NAME · 답 · Mac $MAC_NAME에서 ;PL $PL_NAME · 계획 승인 · Mac $MAC_NAME에서 ;"
same E12 "the kit gets 승인 (the Office's next turn)" "$(jv "$(office_next)" '`${j.lease.share.input.kind} | ${j.lease.share.input.text} | ${j.lease.share.stage}`')" "approve | 승인 | building"

# ---- E12: the final review calls from the conversation: 방향이 다름, 고쳐서 수락, then 수락; PR and merge follow.
REVIEW_TEXT=$(printf '%s\n' "# 최종 리뷰" "" "- E1: 통과" "- 결제 실패 문구를 영어로 썼습니다.")
office_report 3 review "만들고 확인했습니다. 최종 리뷰를 봐 주세요." "$REVIEW_TEXT" | grep -q '"ok":true' || fail E12 "the Office's report of the final review was refused"
r=$(mc "$E5_OFFICE" team plan status)
same E10 "the final review waiting (stage, actions, text)" "$(jv "$(outof "$r")" "\`\${$w.stage} \${$w.actions.send}/\${$w.actions.approve}/\${$w.actions.review} | \${$w.review.text}\`")" "review false/false/true | $REVIEW_TEXT"
REDIRECT="간편결제부터 해 주세요."
r=$(mc "$E5_OFFICE" team plan review --share "$E1_S" --turn 3 --verdict redirect --text - <<<"$REDIRECT")
same E12 "team plan review --verdict redirect (exit, ok)" "$(rcof "$r") $(jv "$(outof "$r")" j.ok)" "0 true"
has E12 "the app-be share's box" "$(text "$(box "$(get "$PL" "/plans/$E1_PLAN" E12)" "$E1_S")")" "최종 리뷰 판단: 방향이 다름 · PL $PL_NAME · Mac $MAC_NAME에서"
same E12 "the kit gets the call in its words" "$(jv "$(office_next)" '`${j.lease.share.input.kind} | ${j.lease.share.input.text}`')" "redirect | 방향이 다름: $REDIRECT"
office_report 4 review "다시 만들었습니다." "$REVIEW_TEXT" | grep -q '"ok":true' || fail E12 "the Office's second final review was refused"
FIX="결제 실패 문구를 한국어로 바꿔 주세요."
r=$(mc "$E5_OFFICE" team plan review --share "$E1_S" --turn 4 --verdict fix --text - <<<"$FIX")
same E12 "team plan review --verdict fix (exit, ok)" "$(rcof "$r") $(jv "$(outof "$r")" j.ok)" "0 true"
has E12 "the app-be share's box" "$(text "$(box "$(get "$PL" "/plans/$E1_PLAN" E12)" "$E1_S")")" "최종 리뷰 판단: 고쳐서 수락 · PL $PL_NAME · Mac $MAC_NAME에서"
same E12 "the kit gets the call in its words" "$(jv "$(office_next)" '`${j.lease.share.input.kind} | ${j.lease.share.input.text}`')" "fix | 고쳐서 수락: $FIX"
office_report 5 review "고쳤습니다." "$REVIEW_TEXT" | grep -q '"ok":true' || fail E12 "the Office's third final review was refused"
r=$(mc "$E5_OFFICE" team plan review --share "$E1_S" --turn 5 --verdict accept)
same E12 "team plan review --verdict accept (exit, ok)" "$(rcof "$r") $(jv "$(outof "$r")" j.ok)" "0 true"
e1=$(get "$PL" "/plans/$E1_PLAN" E12)
has E12 "the app-be share's box" "$(text "$(box "$e1" "$E1_S")")" "최종 리뷰 판단: 수락 · PL $PL_NAME · Mac $MAC_NAME에서"
same E12 "the PL's words in the box (each with its Mac)" "$(plsaid "$(box "$e1" "$E1_S")" | cut -d'|' -f1 | grep -c "· Mac $MAC_NAME에서 $")" "5"
same E12 "the kit gets 수락" "$(jv "$(office_next)" '`${j.lease.share.input.kind} | ${j.lease.share.input.text}`')" "accept | 수락"
# 수락: as from the web, the Office reports the kit branch head, then merges the PR; the next share starts.
COMMIT=$(printf 'a%.0s' $(seq 1 40))
ACCEPTED='{"turn":6,"report":{"stage":"accepted","message":"수락을 반영했습니다.","commit":"'"$COMMIT"'"}}'
link kit-share-report "$(lease_json "$LH" "$LL" "$LS" "$ACCEPTED")" | grep -q '"ok":true' \
  && pass E12 "the Office's accepted (kit branch head) after 수락 is taken" || fail E12 "the Office's accepted after 수락 was refused"
same E12 "the Office's lease after accepted (work)" "$(jv "$(link kit-share-heartbeat "$(lease_json "$LH" "$LL" "$LS")")" j.work)" "merge"
PR="https://example.test/team/app-be/pull/7"
MERGED='{"result":{"kind":"merged","prUrl":"'"$PR"'","mergeCommit":"'"$(printf 'b%.0s' $(seq 1 40))"'"}}'
link kit-share-merged "$(lease_json "$LH" "$LL" "$LS" "$MERGED")" | grep -q '"ok":true' \
  && pass E12 "the Office's merge is taken" || fail E12 "the Office's merge was refused"
e1=$(get "$PL" "/plans/$E1_PLAN" E12)
has E12 "the app-be share's box after the merge" "$(text "$(box "$e1" "$E1_S")")" "머지됨: $PR"
has E12 "the plan page after the merge (the next share started)" "$(text "$e1")" "진행 중 2. app-fe 레포 몫을 진행하고 있습니다."

# ---- E6: the immediate start after the split was the Hub's (no member), never 이대로 시작 for the PL; the command has
# no such step.
EV=$(sqlite3 -readonly "file:${HUB_DB:-$(dirname "$HUB_CA")/../hub.sqlite}?mode=ro" "SELECT kind || ':' || COALESCE(member_id, 'none') FROM hub_kit_plan_events WHERE plan_id='$E1_PLAN' AND kind IN ('split_started','split_confirmed') ORDER BY rowid" 2>&1 | tr '\n' ' ')
same E6 "the E1 plan's split start record (kind:member)" "$EV" "split_started:none "
r=$(mc "$E5_OFFICE" team plan confirm --share "$E1_S")
same E6 "the Mac command has no 이대로 시작 (team plan confirm: exit)" "$(rcof "$r")" "2"

# ---- E3: two projects whose repos are all the PL's: start with no --project names them and makes nothing; status lists
# both; with --project it starts there.
P2="QA 두 번째 프로젝트"
link projects "$(node -e 'console.log(JSON.stringify({ name: process.argv[1], repos: [{ repoId: process.argv[2], baseBranch: "main" }] }))' "$P2" "$(repo_id app-be)")" \
  | grep -q '"projectId"' || fail E3 "the second project could not be made"
r=$(mc "$E5_OFFICE" team plan projects)
same E3 "team plan projects (the projects whose repos are all the PL's)" "$(jv "$(outof "$r")" 'j.projects.map(p => p.name).sort().join(" | ")')" "$(node -e 'console.log(process.argv.slice(1).sort().join(" | "))' "$PROJECT" "$P2")"
E3_TITLE="QA 프로젝트 고르기 (E3)"
r=$(mc "$E5_OFFICE" team plan start --title "$E3_TITLE" --text - <<<"쿠폰을 한 번에 여러 장 발급하는 기능을 만듭니다.")
same E3 "team plan start with two such projects and no --project (exit, code)" "$(rcof "$r") $(jv "$(outof "$r")" j.code)" "1 PLAN_PROJECT"
has E3 "its sentence" "$(jv "$(outof "$r")" j.error)" "$PROJECT"
has E3 "its sentence" "$(jv "$(outof "$r")" j.error)" "$P2"
lacks E3 "/board (PL) after it" "$(get "$PL" /board E3)" "$E3_TITLE"
r=$(mc "$E5_OFFICE" team plan start --title "$E3_TITLE" --project "$P2" --text - <<<"쿠폰을 한 번에 여러 장 발급하는 기능을 만듭니다.")
same E3 "team plan start --project with the PL's answer (exit, project)" "$(rcof "$r") $(jv "$(outof "$r")" j.project.name)" "0 $P2"
E3_PLAN=$(jv "$(outof "$r")" j.planId)
has E3 "the plan page's head" "$(text "$(get "$PL" "/plans/$E3_PLAN" E3)")" "$P2 · 새 Story"

# ---- E4: a project in which the PL does not own every repo. Nothing is made.
E4_TITLE="QA 남의 레포 프로젝트에 올리기 (E4)"
r=$(mc "$E5_OFFICE" team plan start --title "$E4_TITLE" --project "$OTHER_PROJECT" --text - <<<"운영 도구를 만듭니다.")
same E4 "team plan start in a project the PL does not own every repo of (exit, code)" "$(rcof "$r") $(jv "$(outof "$r")" j.code)" "1 FORBIDDEN"
has E4 "its sentence" "$(jv "$(outof "$r")" j.error)" "프로젝트의 모든 레포 담당자만 새 Story를 만들 수 있습니다. 허브 관리자에게 이 프로젝트의 레포를 모두 맡겨 달라고 하거나, 레포를 모두 맡은 팀원에게 올려 달라고 하세요."
lacks E4 "/board (PL) after it" "$(get "$PL" /board E4)" "$E4_TITLE"

# ---- E4, E6: the PL connects a newer Mac. "QA 맥북" is no longer the PL's current Mac: nothing it sends is recorded.
# The E2 plan's app-be share first waits on the PL again (the Office's turn after the web's answer).
LH=$E2_H LL=$E2_L LS=$E2_S
office_report 2 talking "토스페이는 넣을까요?" | grep -q '"ok":true' || fail E6 "the Office's report of the kit's question was refused"
QA_OFFICE2="${QA_OFFICE2:?set QA_OFFICE2}"
bash "${QA_FIXTURE:?set QA_FIXTURE}" mac2 "$QA_OFFICE2" "${QA_CLONE:?set QA_CLONE}" | tail -1 | grep -q 'RESULT: OK' \
  || { fail E6 "the PL's newer Mac could not be connected"; exit $failed; }
NOT_MINE="이 Mac은 지금 연결된 내 Mac이 아닙니다. 지금 연결된 Mac에서 다시 실행하세요."
E4M_TITLE="QA 물러난 Mac에서 올리기 (E4)"
r=$(mc "$E5_OFFICE" team plan start --title "$E4M_TITLE" --text - <<<"결제 기능을 만들고 싶습니다.")
same E4 "team plan start on the Mac that is no longer the PL's current one (exit, code)" "$(rcof "$r") $(jv "$(outof "$r")" j.code)" "1 NOT_YOUR_MAC"
has E4 "its sentence" "$(jv "$(outof "$r")" j.error)" "$NOT_MINE"
lacks E4 "/board (PL) after it" "$(get "$PL" /board E4)" "$E4M_TITLE"
r=$(mc "$E5_OFFICE" team plan status)
same E6 "team plan status on that Mac (exit, code)" "$(rcof "$r") $(jv "$(outof "$r")" j.code)" "1 NOT_YOUR_MAC"
OLD_MAC_WORDS="물러난 Mac에서 보낸 답입니다."
r=$(mc "$E5_OFFICE" team plan answer --share "$E2_S" --turn 2 --text - <<<"$OLD_MAC_WORDS")
same E6 "team plan answer on that Mac (exit, code)" "$(rcof "$r") $(jv "$(outof "$r")" j.code)" "1 NOT_YOUR_MAC"
lacks E6 "the E2 plan's page after it" "$(text "$(get "$PL" "/plans/$E2_PLAN" E6)")" "$OLD_MAC_WORDS"
r=$(mc "$E5_OFFICE" team plan review --share "$E1_S" --turn 5 --verdict accept)
same E6 "team plan review on that Mac (exit, code)" "$(rcof "$r") $(jv "$(outof "$r")" j.code)" "1 NOT_YOUR_MAC"
# On the PL's current Mac the same answer goes, recorded with that Mac.
NEW_MAC_WORDS="토스페이는 빼 주세요."
r=$(mc "$QA_OFFICE2" team plan status)
same E6 "team plan status on the PL's current Mac: the E2 plan's waiting entry (share, turn)" \
  "$(jv "$(outof "$r")" 'j.plans.find(p => p.id === "'"$E2_PLAN"'").waiting.map(w => `${w.shareId} ${w.turn}`).join()')" "$E2_S 2"
r=$(mc "$QA_OFFICE2" team plan answer --share "$E2_S" --turn 2 --text - <<<"$NEW_MAC_WORDS")
same E6 "team plan answer on the PL's current Mac (exit, ok)" "$(rcof "$r") $(jv "$(outof "$r")" j.ok)" "0 true"
same E6 "the PL's words in the E2 plan's app-be box" "$(plsaid "$(box "$(get "$PL" "/plans/$E2_PLAN" E6)" "$E2_S")" | tr '\n' ';')" \
  "PL $PL_NAME · 답 | 웹에서 먼저 답합니다.;PL $PL_NAME · 답 · Mac QA 맥북 2에서 | $NEW_MAC_WORDS;"

# ---- Unchanged: the Hub web's 새 Story page and its button "기획 시작".
PROJECT_ID=$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).project)' "$QA_STATE/state.json")
ns=$(get "$PL" "/projects/$PROJECT_ID/new-story" Unchanged)
has Unchanged "the Hub web's 새 Story page (PL)" "$ns" "<button>기획 시작</button>"
has Unchanged "the Hub web's 새 Story form" "$ns" "<form method=\"post\" action=\"/projects/$PROJECT_ID/plans\">"
# Unchanged: a plan started on the web goes on as before: the PL's 이대로 시작 (the form as the page has it) starts share 1.
# form_body <html> <action>: what a browser sends for the form with that action (checked boxes only).
form_body() { node -e '
  const html = require("fs").readFileSync(0, "utf8"), action = process.argv[1];
  const dec = (s) => s.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n)).replace(/&quot;/g, "\"").replace(/&#39;/g, "\x27").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  const at = html.indexOf(`<form method="post" action="${action}">`);
  if (at < 0) process.exit(1);
  const form = html.slice(at, html.indexOf("</form>", at));
  const p = new URLSearchParams();
  for (const m of form.matchAll(/<input\b([^>]*)>|<textarea\b([^>]*)>([\s\S]*?)<\/textarea>/g)) {
    const attrs = m[1] ?? m[2];
    const a = (n) => { const r = new RegExp(`\\s${n}="([^"]*)"`).exec(attrs); return r ? dec(r[1]) : null; };
    const name = a("name");
    if (!name) continue;
    if (m[1] === undefined) { p.append(name, dec(m[3]).replace(/^\n/, "")); continue; }
    const type = a("type") ?? "text";
    if ((type === "checkbox" || type === "radio") && !/\schecked\b/.test(attrs)) continue;
    p.append(name, a("value") ?? (type === "checkbox" ? "on" : ""));
  }
  console.log(p.toString());' "$2" <<<"$1"; }
web=$(get "$PL" "/plans/$WEB_PLAN" Unchanged)
if body=$(form_body "$web" "/plans/$WEB_PLAN/confirm"); then
  code=$(curl -sS --max-time 15 --cacert "$HUB_CA" -o /dev/null -w '%{http_code}' -H "Cookie: pazmo_hub=$PL" -H "Origin: $BASE_URL" \
    --data "$body" "$BASE_URL/plans/$WEB_PLAN/confirm")
  same Unchanged "the PL's 이대로 시작 on the web plan (status)" "$code" "303"
else fail Unchanged "the web plan page has no 이대로 시작 form"; fi
web=$(get "$PL" "/plans/$WEB_PLAN" Unchanged)
same Unchanged "the web plan's current step after 이대로 시작" "$(stepnow "$web")" "레포별 kit 진행"
has Unchanged "the web plan's head after 이대로 시작" "$(text "$web")" "진행 중 1. app-be 레포 몫을 진행하고 있습니다."
same Unchanged "the web plan's split start record (the PL's 이대로 시작)" \
  "$(sqlite3 -readonly "file:$(dirname "$HUB_CA")/../hub.sqlite?mode=ro" "SELECT kind FROM hub_kit_plan_events WHERE plan_id='$WEB_PLAN' AND kind IN ('split_started','split_confirmed') ORDER BY rowid" 2>&1 | tr '\n' ' ')" "split_confirmed "

# ---- Unchanged: team upload's behaviour and its refusal of a kit 0.5 Story, run by hand on the PL's current Mac.
KIT_STORY_FILE="$QA_STATE/kit-story.md"
printf '%s\n' "# Epic: QA kit 0.5 Story (Unchanged)" "" "## What the person will see" "- E1. 카드로 결제합니다." "" "---" "Status: Approved" >"$KIT_STORY_FILE"
printf '{"project":"%s","risk":"normal","repos":[],"tasks":[]}\n' "$PROJECT" >"$QA_STATE/kit-story.tasks.json"
out=$(node "$ROOT/bin/pazmo-office.mjs" team upload --data-dir "$QA_OFFICE2" --story "$KIT_STORY_FILE" --tasks "$QA_STATE/kit-story.tasks.json" 2>&1); rc=$?
same Unchanged "team upload of a kit 0.5 Story (exit, code)" "$rc $(jv "$out" j.code)" "1 UPLOAD_STORY"
has Unchanged "its sentence" "$(jv "$out" j.error)" "kit 0.5 Story는 허브 웹의 새 Story에서 시작하세요."
lacks Unchanged "/board (PL) after it" "$(get "$PL" /board Unchanged)" "QA kit 0.5 Story"
r=$(mc "$QA_OFFICE2" team upload --guide)
has Unchanged "~/.pazmo/bin/pazmo-office team upload --guide (its Task file format)" "$(outof "$r")" "### Task file"
# Unchanged: team finish and its guide pazmo-hub-finish, as the base commit has them.
r=$(mc "$QA_OFFICE2" team finish --guide)
if [ "$(rcof "$r")" = 0 ] && [ "$(outof "$r")" = "$(git -C "$ROOT" show e8c50f799e2bab63be6f57f83411306271fa3ebe:skills/pazmo-hub-finish/SKILL.md)" ]; then
  pass Unchanged "~/.pazmo/bin/pazmo-office team finish --guide is the base commit's pazmo-hub-finish guide, byte for byte"
else fail Unchanged "~/.pazmo/bin/pazmo-office team finish --guide differs from the base commit's guide (exit $(rcof "$r"))"; fi

# ---- [quality: a11y-scan] /board and the plan pages E8 and E12 reach, as the PL sees them, through the run's sign-in
# proxy (QA_PROXY: the pinned axe CLI opens a URL with no session and does not know the Hub's own CA).
chrome="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"; command -v google-chrome >/dev/null && chrome=google-chrome
major=$("$chrome" --version 2>/dev/null | grep -oE '[0-9]+' | head -1)
AXE_OUT=$(mktemp) || exit 1
for path in /board "/plans/$E1_PLAN" "/plans/$E2_PLAN"; do
  if [ -z "${QA_PROXY:-}" ]; then echo "SKIP quality:a11y-scan $path: no sign-in proxy (QA_PROXY)"; continue; fi
  if [ -z "$major" ]; then echo "SKIP quality:a11y-scan $path: no Chrome"; continue; fi
  npx -y -p "chromedriver@$major" -p @axe-core/cli@4.14.0 -c "axe \"$QA_PROXY$path\" --chromedriver-path \"\$(command -v chromedriver)\" --tags wcag2a,wcag2aa,wcag21a,wcag21aa,wcag22aa --exit" >"$AXE_OUT" 2>&1; code=$?
  if [ "$code" = 0 ] && grep -q '0 violations found' "$AXE_OUT"; then pass quality:a11y-scan "$path: 0 violations found"
  elif grep -qE 'Violation of|violations? found' "$AXE_OUT"; then
    fail quality:a11y-scan "$path: $(grep -oE 'Violation of "[^"]+" with [0-9]+ occurrences' "$AXE_OUT" | sed -E 's/Violation of "([^"]+)" with ([0-9]+) occurrences/\1 x\2/' | paste -sd, -)"
  else echo "SKIP quality:a11y-scan $path: the scan did not start: $(grep -m1 -iE 'error|cannot|unable' "$AXE_OUT" | head -c 200)"; fi
done
rm -f "$AXE_OUT"

exit $failed
