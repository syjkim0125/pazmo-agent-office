#!/usr/bin/env bash
set -u
# QA checks for docs/stories/claude-plugin-installs-office.md.
# Run: BASE_URL=<the hub address the person says> QA_HOME=<test home> bash qa/claude-plugin-installs-office.sh <check>...
#   E4-not-a-hub          BASE_URL: a hub that gives no install line (this Mac's company-certificate hub copy, 127.0.0.1)
#   E4-not-apple-silicon  the same BASE_URL; uname and sysctl stand-ins first on PATH answer as an Intel Mac would
#   E4-no-homebrew        BASE_URL: a hub that gives its install line; PAZMO_BREW_PREFIX is an empty folder
#   E3                    the same BASE_URL; the install line runs in the window stand-in and stops at a step
#   E1                    the same BASE_URL; /mac as a member before the setup check, whose pazmo_hub session is the
#                         one-line file QA_SESSION (mode 600, never printed); no claude, no token
#   E7                    the same BASE_URL; the admin, whose session is the one-line file QA_ADMIN_SESSION (mode 600,
#                         never printed), makes an invite on the team page (/members); no claude, no token
# Each other check is the person's conversation with this Mac's claude and this branch's plugin (claude -p --plugin-dir), in the
# test home QA_HOME (HOME of the conversation; its .curlrc may route the hub's name), with the window stand-in
# scripts/qa-fake-terminal and the QA names PAZMO_QA_NAME (QA_NAME, default pazmo-qa-cpi) and PAZMO_QA_LAUNCHCTL.
# The claude token is the one-line file QA_CLAUDE_TOKEN_FILE (default ~/.pazmo-probe/claude-token); it is never printed.
# Conversations are kept in QA_LOGS (default $QA_HOME/qa-logs). QA_WAIT: seconds a window's install may take (1500).
BASE_URL="${BASE_URL:?set BASE_URL (the hub address the person says)}"
QA_HOME="${QA_HOME:?set QA_HOME (a test home, not the own home of this user)}"
ROOT=$(cd "$(dirname "$0")/.." && pwd) || exit 1
TOKEN_FILE="${QA_CLAUDE_TOKEN_FILE:-$HOME/.pazmo-probe/claude-token}"
QA_NAME="${QA_NAME:-pazmo-qa-cpi}"
QA_LOGS="${QA_LOGS:-$QA_HOME/qa-logs}"
QA_WAIT="${QA_WAIT:-1500}"
CLAUDE_PATH="/opt/homebrew/opt/node@24/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin"
# claude reaches api.anthropic.com through this Mac's TLS-inspecting network with the company certificate (docs/qa.md).
QA_NODE_CA="${QA_NODE_CA:-${NODE_EXTRA_CA_CERTS:-$HOME/.pazmo-probe/corp-ca.pem}}"
failed=0
needs_claude=0
for c in "$@"; do case "$c" in E1 | E7) ;; *) needs_claude=1 ;; esac; done
[ "$needs_claude" = 0 ] || [ -s "$TOKEN_FILE" ] || { echo "FAIL setup: no claude token file $TOKEN_FILE"; exit 2; }
[ "$(cd "$QA_HOME" && pwd -P)" != "$(cd ~ && pwd -P)" ] || { echo "FAIL setup: QA_HOME is this user's own home"; exit 2; }
mkdir -p "$QA_LOGS" "$QA_HOME/work" "$QA_HOME/tmp" || exit 1
HOST=${BASE_URL#https://}; HOST=${HOST%%/*}

pass() { echo "PASS $1: $2"; }
fail() { echo "FAIL $1: $2"; failed=1; }
one_line() { tr '\n' ' ' <"$1" | cut -c 1-"${2:-500}"; }
new_session() { uuidgen | tr 'A-Z' 'a-z'; }
windows() { if [ -f "$QA_HOME/terminal.log" ]; then grep -c . "$QA_HOME/terminal.log"; else echo 0; fi; }
ended() { if [ -f "$QA_HOME/terminal-window.log" ]; then grep -c '^=== exit ' "$QA_HOME/terminal-window.log"; else echo 0; fi; }

# turn <log> <session id> first|next <what the person says> [VAR=value ...]: one message of the person to this Mac's
# Claude Code with the plugin, in the test home. A run of the launcher stands for the person's yes to the permission
# prompt (the skill pre-approves nothing); any other command is refused as the person would. Writes <log> (stream-json),
# <log>.reply (Claude's answer), <log>.cmds (the commands Claude ran), <log>.exit.
turn() {
  local log=$1 sid=$2 kind=$3 text=$4 how=--resume v
  shift 4
  [ "$kind" = first ] && how=--session-id
  (
    # Only what a Mac's Claude Code would have reaches it: nothing of this shell's environment but these names.
    for v in $(compgen -e); do
      case "$v" in USER | LOGNAME | LANG) ;; *) export -n "$v" 2>/dev/null ;; esac
    done
    export HOME="$QA_HOME" SHELL=/bin/zsh TERM=dumb TMPDIR="$QA_HOME/tmp" PATH="$CLAUDE_PATH" DISABLE_AUTOUPDATER=1
    export PAZMO_QA_TERMINAL="$ROOT/scripts/qa-fake-terminal" PAZMO_QA_NAME="$QA_NAME"
    export PAZMO_QA_LAUNCHCTL="$ROOT/scripts/qa-fake-launchctl"
    [ -n "${QA_NODE_CA:-}" ] && export NODE_EXTRA_CA_CERTS="$QA_NODE_CA"
    CLAUDE_CODE_OAUTH_TOKEN=$(tr -d '\n' <"$TOKEN_FILE") && export CLAUDE_CODE_OAUTH_TOKEN
    for v in "$@"; do export "${v?}"; done
    cd "$QA_HOME/work" || exit 1
    exec claude -p "$text" "$how" "$sid" --plugin-dir "$ROOT/plugins/pazmo-office" --permission-mode default \
      --allowedTools 'Bash(sh *office-install.sh*)' Skill --output-format stream-json --verbose
  ) >"$log" 2>"$log.err" </dev/null
  echo $? >"$log.exit"
  jq -r 'select(.type=="result") | .result // empty' "$log" >"$log.reply" 2>/dev/null
  jq -r 'select(.type=="assistant") | .message.content[]? | select(.type=="tool_use") | (.input.command // .name)' \
    "$log" >"$log.cmds" 2>/dev/null
}

# said <id> <log> <text>: Claude's answer holds the text as it is.
said() {
  if grep -qF -- "$3" "$2.reply"; then pass "$1" "said \"$3\""
  else fail "$1" "the answer lacks \"$3\": $(one_line "$2.reply")"; fi
}
# not_said <id> <log> <text>
not_said() {
  if grep -qF -- "$3" "$2.reply"; then fail "$1" "the answer shows \"$3\": $(one_line "$2.reply")"
  else pass "$1" "the answer has no \"$3\""; fi
}
# launched <id> <log>: Claude ran the plugin's launcher with launch, and nothing but the launcher.
launched() {
  if grep -qE 'office-install\.sh"? launch ' "$2.cmds"; then pass "$1" "ran $(grep -oE 'office-install\.sh"? launch .*' "$2.cmds" | head -1)"
  else fail "$1" "no launch run (commands: $(one_line "$2.cmds" 300); exit $(cat "$2.exit"))"; fi
  if grep -vE '^Skill$|office-install\.sh' "$2.cmds" | grep -q .; then
    fail "$1" "Claude ran another command: $(grep -vE '^Skill$|office-install\.sh' "$2.cmds" | head -3 | tr '\n' ' ')"
  fi
}
# windows_are <id> <count> <what>
windows_are() {
  local n; n=$(windows)
  if [ "$n" = "$2" ]; then pass "$1" "$3 (terminal windows opened: $n)"
  else fail "$1" "terminal windows opened: $n, expected $2 ($3)"; fi
}
# wait_ended <count>: until that many windows' installs ended.
wait_ended() {
  local i=0
  while [ "$(ended)" -lt "$1" ] && [ $i -lt "$QA_WAIT" ]; do sleep 5; i=$((i + 5)); done
  [ "$(ended)" -ge "$1" ]
}

e4_not_a_hub() {
  local log="$QA_LOGS/e4-not-a-hub" before
  before=$(windows)
  turn "$log" "$(new_session)" first "$BASE_URL 허브에 Office 설치해줘"
  launched E4 "$log"
  said E4 "$log" "이 주소에서 설치 한 줄을 받지 못했습니다: $BASE_URL. 허브의 /mac 화면에 있는 문장을 그대로 붙여 넣으세요."
  windows_are E4 "$before" "no terminal window for an address that gives no install line"
}

e4_not_apple_silicon() {
  local log="$QA_LOGS/e4-not-apple-silicon" before fake="$QA_HOME/intel-mac"
  before=$(windows)
  mkdir -p "$fake/bin" "$QA_HOME/no-homebrew" || return
  : >"$fake/calls"
  printf '%s\n' '#!/bin/sh' "echo \"uname \$*\" >>'$fake/calls'" \
    'case "$*" in -s) echo Darwin ;; -m) echo x86_64 ;; *) exec /usr/bin/uname "$@" ;; esac' >"$fake/bin/uname"
  printf '%s\n' '#!/bin/sh' "echo \"sysctl \$*\" >>'$fake/calls'" \
    'case "$*" in "-n hw.optional.arm64") exit 1 ;; *) exec /usr/sbin/sysctl "$@" ;; esac' >"$fake/bin/sysctl"
  chmod 755 "$fake/bin/uname" "$fake/bin/sysctl"
  # An empty Homebrew folder and an address with no install line: a launcher that missed the stand-ins opens nothing.
  turn "$log" "$(new_session)" first "$BASE_URL 허브에 Office 설치해줘" PATH="$fake/bin:$CLAUDE_PATH" \
    PAZMO_BREW_PREFIX="$QA_HOME/no-homebrew"
  launched E4 "$log"
  if ! grep -q '^uname -m' "$fake/calls"; then
    echo "SKIP E4 not Apple Silicon: the uname stand-in did not reach Claude Code's shell ($(one_line "$log.reply" 200))"
    return
  fi
  said E4 "$log" "이 설치는 Apple Silicon Mac에서만 됩니다."
  windows_are E4 "$before" "no terminal window on a Mac that is not Apple Silicon"
}

e4_no_homebrew() {
  local log="$QA_LOGS/e4-no-homebrew" before
  before=$(windows)
  mkdir -p "$QA_HOME/no-homebrew" || return
  turn "$log" "$(new_session)" first "$BASE_URL 허브에 Office 설치해줘" PAZMO_BREW_PREFIX="$QA_HOME/no-homebrew"
  launched E4 "$log"
  said E4 "$log" "Homebrew가 아직 없습니다. 아래 명령을 터미널에 붙여넣어 Homebrew를 먼저 설치하세요."
  # shellcheck disable=SC2016
  said E4 "$log" '/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"'
  windows_are E4 "$before" "no terminal window without Homebrew"
}

e3() {
  local log="$QA_LOGS/e3" sid rec="$QA_HOME/.pazmo/install-status" state step reason fix
  sid=$(new_session)
  if [ "$(windows)" != 0 ] || [ -e "$rec" ]; then fail E3 "the test home has a window or a record before this check"; return; fi
  turn "$log-1" "$sid" first "$BASE_URL 허브에 Office 설치해줘"
  launched E3 "$log-1"
  said E3 "$log-1" "$HOST에 Office를 설치합니다. 새 터미널 창의 안내를 따라 주세요. 끝나면 알려 주세요."
  not_said E3 "$log-1" "since="
  windows_are E3 1 "the launch opened one terminal window ($(head -1 "$QA_HOME/terminal.log" 2>/dev/null))"
  if ! wait_ended 1; then fail E3 "the window's install did not end within ${QA_WAIT}s"; return; fi
  state=$(sed -n 's/^state=//p' "$rec" 2>/dev/null)
  step=$(sed -n 's/^step=//p' "$rec" 2>/dev/null)
  reason=$(sed -n 's/^reason=//p' "$rec" 2>/dev/null)
  fix=$(sed -n 's/^fix=//p' "$rec" 2>/dev/null)
  if [ "$state" = stopped ] && [ -n "$step" ]; then pass E3 "the install stopped: record state=stopped step=$step reason=$reason fix=$fix"
  else fail E3 "the install did not stop at a step: record state=$state step=$step"; return; fi
  if grep -qF "[$step] 단계에서 멈췄습니다." "$QA_HOME/terminal-window.log"; then
    pass E3 "the window: $(grep -F "[$step] 단계에서 멈췄습니다." "$QA_HOME/terminal-window.log" | head -1)"
  else fail E3 "the window does not show the stop at [$step]: $(tail -5 "$QA_HOME/terminal-window.log" | tr '\n' ' ')"; fi
  turn "$log-2" "$sid" next "멈췄어"
  if grep -qE 'office-install\.sh"? status' "$log-2.cmds"; then pass E3 "ran $(grep -oE 'office-install\.sh"? status.*' "$log-2.cmds" | head -1)"
  else fail E3 "no status run (commands: $(one_line "$log-2.cmds" 300))"; fi
  said E3 "$log-2" "설치가 [$step] 단계에서 멈췄습니다."
  said E3 "$log-2" "이유: $reason"
  if [ -n "$fix" ]; then said E3 "$log-2" "고치는 법: $fix"; fi
  said E3 "$log-2" "다시 시작할까요?"
  windows_are E3 1 "no new window before the person says yes"
  turn "$log-3" "$sid" next "응"
  launched E3 "$log-3"
  windows_are E3 2 "the yes opened a new terminal window"
  said E3 "$log-3" "$HOST에 Office를 설치합니다. 새 터미널 창의 안내를 따라 주세요. 끝나면 알려 주세요."
  wait_ended 2 || echo "NOTE E3: the second window's install did not end within ${QA_WAIT}s"
  cp "$QA_HOME/terminal.log" "$QA_HOME/terminal-window.log" "$rec" "$QA_LOGS/" 2>/dev/null
}

# page <path> <file> [<session file>]: the page as the member of that session (default QA_SESSION) sees it, through the
# test home's .curlrc; prints the status. The session goes in a header file of the test home (mode 600), never on a
# command line.
page() {
  local hdr="$QA_HOME/tmp/session.header" code sess="${3:-${QA_SESSION:-}}"
  [ -s "$sess" ] || { echo 000; return; }
  ( umask 077; printf 'Cookie: pazmo_hub=%s\n' "$(tr -d '\n' <"$sess")" >"$hdr" )
  code=$(HOME="$QA_HOME" curl -sS --max-time 15 -H @"$hdr" -o "$2" -w '%{http_code}' "$BASE_URL$1" 2>"$2.err")
  rm -f "$hdr"
  echo "${code:-000}"
}
# post <path> <file> <session file> <field=value>...: a form sent as the member of that session, with the hub's own
# Origin, as a browser on the hub sends it; prints the status. The session goes in a header file, as for page.
post() {
  local path=$1 out=$2 sess=$3 hdr="$QA_HOME/tmp/session.header" code field
  local -a fields=()
  shift 3
  [ -s "$sess" ] || { echo 000; return; }
  for field in "$@"; do fields+=(--data-urlencode "$field"); done
  ( umask 077; printf 'Cookie: pazmo_hub=%s\n' "$(tr -d '\n' <"$sess")" >"$hdr" )
  code=$(HOME="$QA_HOME" curl -sS --max-time 15 -H @"$hdr" -H "Origin: $BASE_URL" -o "$out" -w '%{http_code}' \
    "${fields[@]}" "$BASE_URL$path" 2>"$out.err")
  rm -f "$hdr"
  echo "${code:-000}"
}
# pre <id> <file>: the text of <pre id="<id>">, its HTML entities read back.
pre() {
  ID="$1" perl -0ne 'if (/<pre id="\Q$ENV{ID}\E">(.*?)<\/pre>/s) { $t = $1; $t =~ s/&lt;/</g; $t =~ s/&gt;/>/g;
    $t =~ s/&quot;/"/g; $t =~ s/&#39;/\x27/g; $t =~ s/&amp;/&/g; print $t }' "$2"
}
# same <id> <what> <got> <expected>: exactly the expected text.
same() {
  if [ "$3" = "$4" ]; then pass "$1" "$2: \"$(printf '%s' "$3" | tr '\n' '|')\""
  else fail "$1" "$2: \"$(printf '%s' "$3" | tr '\n' '|')\", expected \"$(printf '%s' "$4" | tr '\n' '|')\""; fi
}
# has <id> <file> <text>
has() {
  if grep -qF -- "$3" "$2"; then pass "$1" "shows \"$3\""; else fail "$1" "missing \"$3\""; fi
}
# in_order <id> <file> <what> <text>...: each text is in the page, each after the one before it.
in_order() {
  local id=$1 file=$2 what=$3
  shift 3
  if perl -0e 'my $s = do { local $/; open my $f, "<", shift or exit 2; <$f> }; my $at = -1;
      for (@ARGV) { my $i = index($s, $_, $at + 1); exit 1 if $i < 0; $at = $i } exit 0' "$file" "$@"; then
    pass "$id" "$what"
  else fail "$id" "not in this order: $what"; fi
}
# copy_button <id> <target> <file>: a 복사 button that copies <pre id="<target>">.
copy_button() {
  if grep -qE "<button type=\"button\"[^>]*data-copy-target=\"$2\"[^>]*>복사</button>" "$3"; then
    pass "$1" "$(grep -oE "<button type=\"button\"[^>]*data-copy-target=\"$2\"[^>]*>복사</button>" "$3" | head -1)"
  else fail "$1" "no 복사 button for <pre id=\"$2\">"; fi
}

e1() {
  local f="$QA_LOGS/e1-mac.html" code
  code=$(page /mac "$f")
  if [ "$code" != 200 ]; then fail E1 "/mac: status $code, expected 200 ($(head -c 200 "$f.err" 2>/dev/null))"; return; fi
  pass E1 "/mac: status 200"
  has E1 "$f" "설치가 확인되면 허브를 쓸 수 있습니다."
  # The install line, its 복사 and what it does, as they are.
  has E1 "$f" "Apple Silicon Mac의 터미널에서 아래 한 줄을 실행하세요."
  same E1 "the install line" "$(pre copy-value "$f")" "curl -fsSL $BASE_URL/install.sh | sh"
  copy_button E1 copy-value "$f"
  has E1 "$f" "<h3>이 명령이 하는 일</h3>"
  # Under them, "Claude Code로 설치하기": the two plugin commands with 복사, the sentence for Claude with 복사.
  has E1 "$f" ">Claude Code로 설치하기</h2>"
  same E1 "the plugin commands" "$(pre copy-plugin "$f")" "claude plugin marketplace add syjkim0125/pazmo-agent-office
claude plugin install pazmo-office@pazmo-agent-office"
  copy_button E1 copy-plugin "$f"
  same E1 "the sentence for Claude" "$(pre copy-ask "$f")" "$BASE_URL 허브에 Office 설치해줘"
  copy_button E1 copy-ask "$f"
  in_order E1 "$f" "install line, its 복사, 이 명령이 하는 일, then Claude Code로 설치하기 with the commands, their 복사, the sentence, its 복사" \
    '<pre id="copy-value">' 'data-copy-target="copy-value"' '<h3>이 명령이 하는 일</h3>' '>Claude Code로 설치하기</h2>' \
    '<pre id="copy-plugin">' 'data-copy-target="copy-plugin"' '<pre id="copy-ask">' 'data-copy-target="copy-ask"'
}

# E7: the admin makes an invite on the team page. The invite link page keeps "받는 사람에게만 전달하세요." and the link
# with its 복사; under them "함께 보낼 말:", the words with /mac's sentence for Claude Code, and their own 복사.
# The link itself is never printed: only its shape.
e7() {
  local f="$QA_LOGS/e7-invite.html" m="$QA_LOGS/e7-members.html" code csrf link
  code=$(page /members "$m" "${QA_ADMIN_SESSION:-}")
  if [ "$code" != 200 ]; then fail E7 "/members as the admin: status $code, expected 200"; return; fi
  csrf=$(sed -n 's/.*name="csrf" value="\([^"]*\)".*/\1/p' "$m" | head -1)
  [ -n "$csrf" ] || { fail E7 "no csrf on /members"; return; }
  code=$(post /invites "$f" "$QA_ADMIN_SESSION" "csrf=$csrf" "name=QA 초대 E7" "email=qa-e7@example.test")
  if [ "$code" != 200 ]; then fail E7 "POST /invites: status $code, expected 200 ($(head -c 200 "$f.err" 2>/dev/null))"; return; fi
  pass E7 "POST /invites (초대 링크 만들기 on /members): status 200"
  has E7 "$f" "<h1>초대 링크</h1>"
  has E7 "$f" "받는 사람에게만 전달하세요."
  link=$(pre copy-value "$f")
  if [[ "$link" =~ ^${BASE_URL}/invite/[A-Za-z0-9_-]{43}$ ]]; then pass E7 "the link: $BASE_URL/invite/<43-character token>"
  else fail E7 "the link is not $BASE_URL/invite/<43-character token> ($(printf '%s' "$link" | cut -c 1-40)…)"; fi
  copy_button E7 copy-value "$f"
  has E7 "$f" "함께 보낼 말:"
  same E7 "the words to send" "$(pre copy-with "$f")" \
    "초대 링크로 들어온 뒤 Mac의 Claude Code에서 \`$BASE_URL 허브에 Office 설치해줘\`라고 하면 설치됩니다."
  copy_button E7 copy-with "$f"
  in_order E7 "$f" "받는 사람에게만 전달하세요., the link, its 복사, then 함께 보낼 말: with the words and their 복사" \
    '받는 사람에게만 전달하세요.' '<pre id="copy-value">' 'data-copy-target="copy-value"' '함께 보낼 말:' \
    '<pre id="copy-with">' 'data-copy-target="copy-with"'
}

[ $# -gt 0 ] || { echo "give one or more checks: E1 E7 E4-not-a-hub E4-not-apple-silicon E4-no-homebrew E3"; exit 2; }
for c in "$@"; do
  case "$c" in
    E4-not-a-hub) e4_not_a_hub ;;
    E4-not-apple-silicon) e4_not_apple_silicon ;;
    E4-no-homebrew) e4_no_homebrew ;;
    E3) e3 ;;
    E1) e1 ;;
    E7) e7 ;;
    *) echo "unknown check $c"; failed=1 ;;
  esac
done

exit $failed
