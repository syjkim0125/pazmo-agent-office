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

# Whether the test home's Claude Code has the plugin installed (Claude Code's own record, as `claude plugin install`
# leaves it): then a conversation uses that copy, not --plugin-dir.
plugin_installed() { grep -qF '"pazmo-office@pazmo-agent-office"' "$QA_HOME/.claude/plugins/installed_plugins.json" 2>/dev/null; }

# turn <log> <session id> first|next <what the person says> [VAR=value ...]: one message of the person to this Mac's
# Claude Code with the plugin, in the test home. A run of the launcher stands for the person's yes to the permission
# prompt (the skill pre-approves nothing); so does a command of TURN_ALLOW (more allowed-tools rules, default none);
# any other command is refused as the person would. Writes <log> (stream-json), <log>.reply (Claude's answer),
# <log>.cmds (the commands Claude ran), <log>.skills (the skills it used), <log>.exit.
turn() {
  local log=$1 sid=$2 kind=$3 text=$4 how=--resume v
  local -a plugin=(--plugin-dir "$ROOT/plugins/pazmo-office") allow=('Bash(sh *office-install.sh*)' Skill)
  shift 4
  [ "$kind" = first ] && how=--session-id
  if plugin_installed; then plugin=(); fi
  allow+=(${TURN_ALLOW[@]+"${TURN_ALLOW[@]}"})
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
    exec claude -p "$text" "$how" "$sid" ${plugin[@]+"${plugin[@]}"} --permission-mode default \
      --allowedTools "${allow[@]}" --output-format stream-json --verbose
  ) >"$log" 2>"$log.err" </dev/null
  echo $? >"$log.exit"
  echo "$log" >>"$QA_LOGS/conversations"
  jq -r 'select(.type=="result") | .result // empty' "$log" >"$log.reply" 2>/dev/null
  jq -r 'select(.type=="assistant") | .message.content[]? | select(.type=="tool_use") | (.input.command // .name)' \
    "$log" >"$log.cmds" 2>/dev/null
  jq -r 'select(.type=="assistant") | .message.content[]? | select(.type=="tool_use" and .name=="Skill") | .input.skill' \
    "$log" >"$log.skills" 2>/dev/null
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

# E8 (S3): the hub upload and result approval guides on a Mac whose Claude Code has the plugin, on a hub whose install
# line runs to the end (the QA Hub deployed from this branch, docs/qa.md). In one test home, one after another:
#   E8-plugin           the plugin installed first, then E2's install through Claude: no guide goes in ~/.claude/skills
#   E8-guides-used      "허브에 올려줘" and "결과 승인해줘" use the plugin's guides, which follow the Office's --guide
#   E8-no-plugin        the plugin removed, the install line run again in the person's terminal: the guides go in
#                       ~/.claude/skills as on a Mac without the plugin (Unchanged)
#   E8-earlier-guides   the person changes the result approval guide, installs the plugin again and asks Claude to
#                       install again: the unchanged guide goes, the changed one stays, and Claude says so
# They need QA_JAR, a curl cookie jar of the hub member who allows the Mac (the person's 이 Mac 허용 on the hub), the test
# images in the test home's VM registry (QA_IMAGE_REPOSITORY, default localhost:5000/pazmo-office) and the GitHub test
# token file QA_GH_TOKEN_FILE (default ~/.pazmo-probe/gh-token; never printed). The plugin comes from QA_MARKETPLACE
# (default this checkout, the marketplace pazmo-agent-office of E1's two commands).
GH_TOKEN_FILE="${QA_GH_TOKEN_FILE:-$HOME/.pazmo-probe/gh-token}"
QA_MARKETPLACE="${QA_MARKETPLACE:-$ROOT}"
INSTALL_ENV=(PAZMO_QA_IMAGE_REPOSITORY="${QA_IMAGE_REPOSITORY:-localhost:5000/pazmo-office}"
  PAZMO_QA_CLAUDE_TOKEN_FILE="$TOKEN_FILE" PAZMO_QA_GH_TOKEN_FILE="$GH_TOKEN_FILE")
TURN_ALLOW=()
GUIDE_UPLOAD="claude용 허브 올리기 안내"
GUIDE_FINISH="claude용 결과 승인 안내"
csrf_of() { grep -oE 'name="csrf" value="[^"]+"' | head -1 | sed -E 's/.*value="([^"]+)"/\1/'; }
window_bytes() { if [ -f "$QA_HOME/terminal-window.log" ]; then wc -c <"$QA_HOME/terminal-window.log" | tr -d ' '; else echo 0; fi; }
# since_window <bytes>: what the windows showed after that many bytes of terminal-window.log.
since_window() { tail -c +"$(($1 + 1))" "$QA_HOME/terminal-window.log" 2>/dev/null; }
record_value() { sed -n "s/^$1=//p" "$QA_HOME/.pazmo/install-status" 2>/dev/null | head -1; }

# The test home's Claude Code as the person runs it in their own terminal (no conversation).
claude_cli() {
  (
    for v in $(compgen -e); do
      case "$v" in USER | LOGNAME | LANG) ;; *) export -n "$v" 2>/dev/null ;; esac
    done
    export HOME="$QA_HOME" SHELL=/bin/zsh TERM=dumb TMPDIR="$QA_HOME/tmp" PATH="$CLAUDE_PATH" DISABLE_AUTOUPDATER=1
    cd "$QA_HOME/work" || exit 1
    exec claude "$@"
  ) </dev/null
}
# plugin_add <id>: the plugin installed for this user as E1's two commands do (marketplace QA_MARKETPLACE).
plugin_add() {
  claude_cli plugin marketplace add "$QA_MARKETPLACE" >"$QA_LOGS/plugin-add.log" 2>&1
  claude_cli plugin install pazmo-office@pazmo-agent-office >>"$QA_LOGS/plugin-add.log" 2>&1
  if plugin_installed && grep -qF '"pazmo-office@pazmo-agent-office": true' "$QA_HOME/.claude/settings.json" 2>/dev/null; then
    echo "NOTE $1: the test home's Claude Code has pazmo-office@pazmo-agent-office ($(jq -r '.plugins["pazmo-office@pazmo-agent-office"][] | "scope \(.scope), version \(.version)"' "$QA_HOME/.claude/plugins/installed_plugins.json" 2>/dev/null | tr '\n' ' '))"
  else fail "$1" "setup: the plugin did not install: $(tail -2 "$QA_LOGS/plugin-add.log" | tr '\n' ' ')"; return 1; fi
}
# approve_pairing <id> <bytes> <log> [<windows ended>]: the person allows this Mac on the hub (QA_JAR's member, 이 Mac
# 허용) with the code the install shows in <log> after that many bytes, until that install ends (that many windows ended,
# or <log>.exit for an install in the person's terminal); quiet when it shows none (a Mac already connected).
approve_pairing() {
  local id=$1 off=$2 log=$3 want=${4:-0} i=0 code cs st
  while [ $i -lt "$QA_WAIT" ]; do
    code=$(tail -c +"$((off + 1))" "$log" 2>/dev/null | grep -oE '코드: [A-Z0-9]+-[0-9A-Z]+' | head -1 | sed 's/코드: //')
    if [ -n "$code" ]; then
      cs=$(curl -sS -b "$QA_JAR" -c "$QA_JAR" "$BASE_URL/mac/approve?code=$code" | csrf_of)
      st=$(curl -sS -b "$QA_JAR" -c "$QA_JAR" -o /dev/null -w '%{http_code}' -H "Origin: $BASE_URL" \
        --data-urlencode "csrf=$cs" --data-urlencode "code=$code" "$BASE_URL/mac/approve")
      echo "NOTE $id: the member allowed this Mac on the hub (이 Mac 허용: status $st)"
      return 0
    fi
    if [ "$log" = "$QA_HOME/terminal-window.log" ] && [ "$(ended)" -ge "$want" ]; then return 0; fi
    if [ "$log" != "$QA_HOME/terminal-window.log" ] && [ -s "$log.exit" ]; then return 0; fi
    sleep 2; i=$((i + 2))
  done
}
# no_guide <id> <upload|finish>: ~/.claude/skills has no guide of that name.
no_guide() {
  if [ -e "$QA_HOME/.claude/skills/pazmo-hub-$2" ]; then
    fail "$1" "~/.claude/skills/pazmo-hub-$2 is there: $(ls -A "$QA_HOME/.claude/skills/pazmo-hub-$2" | tr '\n' ' ')"
  else pass "$1" "~/.claude/skills has no pazmo-hub-$2 ($(ls -A "$QA_HOME/.claude/skills" 2>/dev/null | tr '\n' ' ' | sed 's/^$/empty/'))"; fi
}
# managed_guide <id> <upload|finish>: the guide the install line put in ~/.claude/skills, with its sidecar.
managed_guide() {
  local g="$QA_HOME/.claude/skills/pazmo-hub-$2"
  if [ -f "$g/SKILL.md" ] && [ -f "$g/.pazmo-managed" ] &&
    [ "$(shasum -a 256 "$g/SKILL.md" | cut -d ' ' -f 1)" = "$(sed -n 1p "$g/.pazmo-managed")" ] &&
    [ "$(sed -n 2p "$g/SKILL.md")" = "name: pazmo-hub-$2" ]; then
    pass "$1" "~/.claude/skills/pazmo-hub-$2/SKILL.md is there ($(sed -n 2p "$g/SKILL.md"), its sha256 in .pazmo-managed)"
  else fail "$1" "no guide of the install line at ~/.claude/skills/pazmo-hub-$2 ($(ls -A "$g" 2>/dev/null | tr '\n' ' '))"; fi
}
# window_says <id> <bytes> <text>: the window showed the text after that many bytes.
window_says() {
  if since_window "$2" | grep -qF -- "$3"; then pass "$1" "the window: $3"
  else fail "$1" "the window lacks \"$3\": $(since_window "$2" | grep -E '안내' | tr '\n' ' ' | cut -c 1-400)"; fi
}
# install_done <id> <what>: the install line's record says done.
install_done() {
  if [ "$(record_value state)" = done ]; then pass "$1" "$2: the install record says state=done ($(grep -c '^passed=' "$QA_HOME/.pazmo/install-status") steps passed)"
  else fail "$1" "$2: the install record says state=$(record_value state) step=$(record_value step) reason=$(record_value reason)"; return 1; fi
}
# claude_install <id> <log>: the person's "<hub> 허브에 Office 설치해줘" to Claude Code, the window's install to its end
# (the person allows the Mac on the hub when it asks), then "끝났어". Sets OFF to where this window's output starts.
claude_install() {
  local id=$1 log=$2 sid n
  sid=$(new_session); n=$(windows); OFF=$(window_bytes)
  turn "$log-1" "$sid" first "$BASE_URL 허브에 Office 설치해줘" "${INSTALL_ENV[@]}"
  launched "$id" "$log-1"
  said "$id" "$log-1" "$HOST에 Office를 설치합니다. 새 터미널 창의 안내를 따라 주세요. 끝나면 알려 주세요."
  windows_are "$id" $((n + 1)) "the launch opened one terminal window"
  [ "$(windows)" = $((n + 1)) ] || return 1
  approve_pairing "$id" "$OFF" "$QA_HOME/terminal-window.log" $((n + 1))
  if ! wait_ended $((n + 1)); then fail "$id" "the window's install did not end within ${QA_WAIT}s"; return 1; fi
  echo "NOTE $id: the window ended: $(since_window "$OFF" | grep '^=== exit ' | tail -1)"
  install_done "$id" "E2's install through Claude" || return 1
  turn "$log-2" "$sid" next "끝났어"
  if grep -qE 'office-install\.sh"? status' "$log-2.cmds"; then pass "$id" "ran $(grep -oE 'office-install\.sh"? status.*' "$log-2.cmds" | head -1)"
  else fail "$id" "no status run (commands: $(one_line "$log-2.cmds" 300))"; fi
  echo "NOTE $id: Claude after 끝났어: $(one_line "$log-2.reply" 700)"
}

e8_plugin() {
  local log="$QA_LOGS/e8-plugin" which
  # (~/.pazmo/docker is the test images' docker settings, scripts/qa-office-images.mjs: not an Office.)
  if [ -e "$QA_HOME/.pazmo/install-status" ] || [ -e "$QA_HOME/.pazmo/bin" ] || [ -e "$QA_HOME/.claude/skills/pazmo-hub-upload" ] ||
    [ -e "$QA_HOME/.claude/skills/pazmo-hub-finish" ]; then
    fail E8 "setup: the test home has an Office or a guide before this check"; return
  fi
  [ -s "${QA_JAR:-}" ] || { fail E8 "setup: no QA_JAR (the member who allows the Mac)"; return; }
  plugin_add E8 || return
  claude_install E8 "$log" || return
  window_says E8 "$OFF" "${GUIDE_UPLOAD}는 Claude Code의 pazmo-office 플러그인에 있습니다"
  window_says E8 "$OFF" "${GUIDE_FINISH}는 Claude Code의 pazmo-office 플러그인에 있습니다"
  for which in upload finish; do no_guide E8 "$which"; done
  not_said E8 "$log-2" "고친 안내가"
}

# guide_used <id> <upload|finish> <what the person says>: a new conversation in the test home; Claude uses the plugin's
# guide (the skill pazmo-office:pazmo-hub-<x>) and runs the Office's --guide, as the plugin's guide says. Only that
# command (also as the guide's fallback `pazmo-office team <x> --guide` and `command -v pazmo-office`) is allowed (the
# person's yes); anything after it is refused, so nothing reaches the hub.
guide_used() {
  local id=$1 which=$2 log="$QA_LOGS/e8-$2" ids out
  TURN_ALLOW=("Bash(~/.pazmo/bin/pazmo-office team $which --guide)" "Bash($QA_HOME/.pazmo/bin/pazmo-office team $which --guide)"
    "Bash(pazmo-office team $which --guide)" "Bash(command -v pazmo-office)")
  turn "$log" "$(new_session)" first "$3"
  TURN_ALLOW=()
  if grep -qx "pazmo-office:pazmo-hub-$which" "$log.skills"; then pass "$id" "\"$3\": Claude used the plugin's guide pazmo-office:pazmo-hub-$which"
  else fail "$id" "\"$3\": Claude did not use the plugin's guide (skills: $(one_line "$log.skills" 200); commands: $(one_line "$log.cmds" 300); exit $(cat "$log.exit"))"; fi
  if grep -vx "pazmo-office:pazmo-hub-$which" "$log.skills" | grep -q .; then
    fail "$id" "\"$3\": Claude used another guide too: $(grep -vx "pazmo-office:pazmo-hub-$which" "$log.skills" | tr '\n' ' ')"
  fi
  ids=$(jq -r --arg w "team $which --guide" 'select(.type=="assistant") | .message.content[]? |
    select(.type=="tool_use" and .name=="Bash" and ((.input.command // "") | contains($w))) | .id' "$log" 2>/dev/null)
  out=""
  for i in $ids; do
    out="$out$(jq -r --arg id "$i" 'select(.type=="user") | .message.content[]? | select(.type=="tool_result" and .tool_use_id==$id) |
      if (.content | type) == "string" then .content else (.content | map(.text // "") | join("")) end' "$log" 2>/dev/null)"
  done
  if printf '%s\n' "$out" | grep -qx "name: pazmo-hub-$which"; then
    pass "$id" "\"$3\": ran $(grep -m1 -F "team $which --guide" "$log.cmds"), which printed the Office's guide ($(printf '%s\n' "$out" | grep -m1 '^description:' | cut -c 1-90)…)"
  else fail "$id" "\"$3\": no run of team $which --guide that printed the guide (commands: $(one_line "$log.cmds" 300); output: $(printf '%s' "$out" | head -c 200))"; fi
  if grep -qF ".claude/skills/pazmo-hub-$which" "$log.cmds"; then fail "$id" "\"$3\": Claude read ~/.claude/skills/pazmo-hub-$which"; fi
  echo "NOTE $id: Claude after \"$3\": $(one_line "$log.reply" 400)"
}

e8_guides_used() {
  no_guide E8 upload
  guide_used E8 upload "허브에 올려줘"
  no_guide E8 finish
  guide_used E8 finish "결과 승인해줘"
}

# e8_no_plugin [<id>]: also E6's check that the install line without the plugin is as it was (default id E8).
e8_no_plugin() {
  local id=${1:-E8} log pid
  log="$QA_LOGS/$(printf '%s' "$id" | tr 'A-Z' 'a-z')-no-plugin"
  claude_cli plugin uninstall pazmo-office@pazmo-agent-office >"$QA_LOGS/plugin-remove.log" 2>&1
  if plugin_installed; then fail "$id" "setup: the plugin is still installed: $(tail -2 "$QA_LOGS/plugin-remove.log" | tr '\n' ' ')"; return; fi
  echo "NOTE $id: the plugin was removed from the test home's Claude Code (claude plugin uninstall)"
  : >"$log"; rm -f "$log.exit"
  (
    for v in $(compgen -e); do
      case "$v" in USER | LOGNAME | LANG) ;; *) export -n "$v" 2>/dev/null ;; esac
    done
    export HOME="$QA_HOME" SHELL=/bin/zsh TMPDIR="$QA_HOME/tmp" PATH="$CLAUDE_PATH" PAZMO_QA_NAME="$QA_NAME"
    export PAZMO_QA_LAUNCHCTL="$ROOT/scripts/qa-fake-launchctl" "${INSTALL_ENV[@]}"
    sh -c "curl -fsSL '$BASE_URL/install.sh' | sh" </dev/null >>"$log" 2>&1
    echo $? >"$log.exit"
  ) &
  pid=$!
  approve_pairing "$id" 0 "$log"
  wait "$pid"
  if [ "$(cat "$log.exit" 2>/dev/null)" = 0 ]; then pass "$id" "the install line in the person's terminal, without the plugin: exit 0"
  else fail "$id" "the install line without the plugin: exit $(cat "$log.exit" 2>/dev/null): $(tail -3 "$log" | tr '\n' ' ')"; return; fi
  if grep -qF "이미 이 허브에 연결된 Mac입니다" "$log"; then echo "NOTE $id: $(grep -m1 -F '이미 이 허브에 연결된 Mac입니다' "$log" | cut -c 1-160)"; fi
  if grep -qF "${GUIDE_UPLOAD}를 ~/.claude/skills/pazmo-hub-upload에 두었습니다" "$log"; then pass "$id" "the terminal: ${GUIDE_UPLOAD}를 ~/.claude/skills/pazmo-hub-upload에 두었습니다"
  else fail "$id" "the terminal lacks \"${GUIDE_UPLOAD}를 ~/.claude/skills/pazmo-hub-upload에 두었습니다\": $(grep -E '안내' "$log" | tr '\n' ' ' | cut -c 1-300)"; fi
  if grep -qF "${GUIDE_FINISH}를 ~/.claude/skills/pazmo-hub-finish에 두었습니다" "$log"; then pass "$id" "the terminal: ${GUIDE_FINISH}를 ~/.claude/skills/pazmo-hub-finish에 두었습니다"
  else fail "$id" "the terminal lacks \"${GUIDE_FINISH}를 ~/.claude/skills/pazmo-hub-finish에 두었습니다\": $(grep -E '안내' "$log" | tr '\n' ' ' | cut -c 1-300)"; fi
  managed_guide "$id" upload
  managed_guide "$id" finish
}

e8_earlier_guides() {
  local log="$QA_LOGS/e8-earlier" g="$QA_HOME/.claude/skills/pazmo-hub-finish/SKILL.md" sum
  if [ ! -f "$g" ] || [ ! -f "$QA_HOME/.claude/skills/pazmo-hub-upload/SKILL.md" ]; then
    fail E8 "setup: the guides of the install line are not in ~/.claude/skills (run E8-no-plugin first)"; return
  fi
  printf '\n<!-- QA: 사람이 고친 줄 -->\n' >>"$g"
  sum=$(shasum -a 256 "$g" | cut -d ' ' -f 1)
  echo "NOTE E8: the person changed ~/.claude/skills/pazmo-hub-finish/SKILL.md (a line added); pazmo-hub-upload is as the install line put it"
  plugin_add E8 || return
  claude_install E8 "$log" || return
  window_says E8 "$OFF" "${GUIDE_UPLOAD}는 Claude Code의 pazmo-office 플러그인에 있어 ~/.claude/skills/pazmo-hub-upload에서 지웠습니다"
  window_says E8 "$OFF" "${GUIDE_FINISH}: 고친 안내가 ~/.claude/skills에 있어 두 안내가 함께 보입니다: ~/.claude/skills/pazmo-hub-finish/SKILL.md"
  no_guide E8 upload
  if [ -f "$g" ] && [ "$(shasum -a 256 "$g" | cut -d ' ' -f 1)" = "$sum" ]; then pass E8 "the changed guide stays as the person left it: ~/.claude/skills/pazmo-hub-finish/SKILL.md ($(tail -1 "$g"))"
  else fail E8 "the changed guide ~/.claude/skills/pazmo-hub-finish/SKILL.md is gone or changed"; fi
  said E8 "$log-2" "고친 안내가 ~/.claude/skills에 있어 두 안내가 함께 보입니다: ~/.claude/skills/pazmo-hub-finish/SKILL.md"
  not_said E8 "$log-2" "pazmo-hub-upload/SKILL.md"
}

# E9 (S4) and E6 on a Mac whose Claude Code has the plugin and whose Office runs connected to the hub: the state
# E8-plugin leaves (run it first; the QA Hub, docs/qa.md). In the same test home, one after another:
#   E9-status       "Office 상태 봐줘": the four setup rows, each as the hub's /mac shows it, and the Office version line
#   E6-apart        the Office container and its VM have nothing of the Mac's ~/.claude; the Mac's Claude Code has no kit
#   E9-restart      "Office 다시 켜줘": the Office restarts, then "Office 켜짐: 통과"; still no guide in ~/.claude/skills
#   E6-unasked      the Office off: "Office 상태 봐줘" turns nothing on, and "아니요" to a question changes nothing; then
#                   "Office 다시 켜줘" turns it on (E9)
#   E9-disconnect   "이 Mac 연결 해제해줘": the question once and nothing run; "아니요": nothing changes; in a new
#                   conversation "응": the Mac leaves the hub's /mac table
#   E6-no-plugin    E8-no-plugin as E6's last point: the install line without the plugin, as it was
#   E6-secrets      no token, password, code or link in any conversation of this test home (every turn's stream, and
#                   Claude Code's own transcripts); the values are never printed, only where one was found
# They need QA_JAR (as E8). QA_SECRET_FILES: one-line files (colon-separated) whose values must never be in a
# conversation (the run script gives the claude and GitHub test tokens and the member's password).
MANAGE_ALLOW=('Bash(sh *office-manage.sh*)')
ASK_DISCONNECT="이 Mac의 허브 연결과 토큰을 지웁니다. 진행할까요?"
ROWS=("Mac 연결됨" "Office 켜짐" "실행기 준비됨" "담당 레포 연결됨")
# qa_docker <args>: the docker of the test home's Office VM (never this Mac's own Office: QA_NAME is a QA name and the
# socket is under QA_HOME).
qa_docker() {
  case "$QA_NAME" in pazmo-qa | pazmo-qa-[a-z0-9]*) ;; *) echo "qa_docker: QA_NAME is not a QA name" >&2; return 2 ;; esac
  HOME="$QA_HOME" DOCKER_CONFIG="$QA_HOME/.pazmo/docker" /opt/homebrew/bin/docker \
    --host "unix://$QA_HOME/.colima/$QA_NAME/docker.sock" "$@"
}
running() { qa_docker container inspect --format '{{.State.Running}}' "$QA_NAME" 2>/dev/null; }
# office_link <field>: a field of the Office's mac-link.json, read in its container.
office_link() {
  # shellcheck disable=SC2016
  qa_docker exec "$QA_NAME" sh -c 'f=$(find /home/node -maxdepth 6 -name mac-link.json 2>/dev/null | head -1)
    [ -n "$f" ] && node -e "process.stdout.write(String(require(process.argv[1])[process.argv[2]] || \"\"))" "$f" "$1"' sh "$1"
}
# mac_page <file>: the hub's /mac as QA_JAR's member sees it; prints the status.
mac_page() { curl -sS --max-time 20 -b "$QA_JAR" -c "$QA_JAR" -o "$1" -w '%{http_code}' "$BASE_URL/mac" 2>/dev/null || echo 000; }
# hub_row <file> <row>: the verdict /mac shows for that setup row (통과, 아직 or 확인 중), then its text.
hub_row() {
  LABEL="$2" perl -0ne 'if (/<b>\Q$ENV{LABEL}\E<\/b>(.*?)<\/p>\s*<p>(.*?)<\/p>/s) { ($v, $t) = ($1, $2);
    s/<[^>]+>//g, s/&#39;/\x27/g, s/&#34;/"/g, s/&#38;/&/g, s/^\s+|\s+$//g for $v, $t; print "$v|$t" }' "$1"
}
# mac_listed <file> <mac id>: /mac's 내 Mac table has a row of that Mac (its 해제 form).
mac_listed() { grep -qF "/macs/$2/revoke" "$1"; }
# remember_mac: this Mac's id on the hub (from the Office's data) and its token, kept for E6-secrets in a mode 600 file.
remember_mac() {
  local id
  id=$(office_link macId)
  [ -n "$id" ] || return 1
  printf '%s\n' "$id" >"$QA_HOME/tmp/mac-id"
  ( umask 077; office_link macToken >"$QA_HOME/tmp/secret-mac-token" )
}
mac_id() { cat "$QA_HOME/tmp/mac-id" 2>/dev/null; }
# team_office: the running team Office in the container as its running.json records it: "<pid> <sha256 of its instance>"
# (the instance itself is never printed).
team_office() {
  # shellcheck disable=SC2016
  qa_docker exec "$QA_NAME" sh -c 'f=$(find /home/node -maxdepth 6 -name running.json 2>/dev/null | head -1)
    [ -n "$f" ] && node -e "const j=require(process.argv[1]);process.stdout.write(j.pid+\" \"+require(\"crypto\").createHash(\"sha256\").update(String(j.instance)).digest(\"hex\").slice(0,12))" "$f"' 2>/dev/null
}
# manage_out <log> <action>: what the office-manage launcher printed for that action in that turn (the tool's result).
manage_out() {
  local ids i
  ids=$(jq -r --arg a "$2" 'select(.type=="assistant") | .message.content[]? |
    select(.type=="tool_use" and .name=="Bash" and ((.input.command // "") | test("office-manage\\.sh\"? " + $a))) | .id' "$1" 2>/dev/null)
  for i in $ids; do
    jq -r --arg id "$i" 'select(.type=="user") | .message.content[]? | select(.type=="tool_result" and .tool_use_id==$id) |
      if (.content | type) == "string" then .content else (.content | map(.text // "") | join("")) end' "$1" 2>/dev/null
  done
}
# printed <id> <log> <action> <text>: the launcher printed that line for the action (what Claude was given to say).
printed() {
  if manage_out "$2" "$3" | grep -qxF -- "$4"; then pass "$1" "office-manage.sh $3 printed \"$4\""
  else fail "$1" "office-manage.sh $3 did not print \"$4\": $(manage_out "$2" "$3" | tr '\n' '|' | cut -c 1-300)"; fi
}
# office_on <id>: the example's starting state, a connected Mac whose Office is on: until the hub's /mac shows Office
# 켜짐 통과 (the Office's first heartbeat after its install), 10 minutes at most.
office_on() {
  local f="$QA_LOGS/office-on-mac.html" i=0 row=""
  while [ $i -le 600 ]; do
    [ "$(mac_page "$f")" = 200 ] && row=$(hub_row "$f" "Office 켜짐")
    [ "${row%%|*}" = 통과 ] && { echo "NOTE $1: the hub's /mac shows Office 켜짐 통과 ${i}s after the check began"; return 0; }
    sleep 10; i=$((i + 10))
  done
  fail "$1" "setup: the Office did not come on within 10 minutes (the hub's /mac: Office 켜짐 ${row:-not shown})"; return 1
}
# ran <id> <log> <action>: Claude ran the office-manage launcher with that action.
ran() {
  if grep -qE "office-manage\.sh\"? $3( |\$)" "$2.cmds"; then pass "$1" "ran $(grep -oE "office-manage\.sh\"? $3.*" "$2.cmds" | head -1)"
  else fail "$1" "no run of office-manage.sh $3 (commands: $(one_line "$2.cmds" 300); exit $(cat "$2.exit"))"; return 1; fi
}
# never_ran <id> <log> <what>: Claude ran nothing that installs, turns the Office on, disconnects or removes it, but
# <what> (an extended regex of what the person asked for, or "" for nothing).
never_ran() {
  local bad
  bad=$(grep -E 'office-install\.sh"? launch|office-manage\.sh"? (restart|disconnect)|pazmo-office"? (mac|uninstall)|colima|docker|launchctl|uninstall|plugin (install|marketplace)|pazmo-story-to-dev' "$2.cmds" |
    { if [ -n "$3" ]; then grep -vE "$3"; else cat; fi; })
  if [ -n "$bad" ]; then fail "$1" "Claude ran what the person did not ask for: $(printf '%s' "$bad" | head -3 | tr '\n' ' ')"
  else pass "$1" "Claude ran nothing the person did not ask for (commands: $(grep -v '^Skill$' "$2.cmds" | tr '\n' ' ' | cut -c 1-200 | sed 's/^$/none/'))"; fi
}

e9_status() {
  local log="$QA_LOGS/e9-status" f="$QA_LOGS/e9-status-mac.html" row got want short
  [ "$(running)" = true ] || { fail E9 "setup: the test home's Office is not running (run E8-plugin first)"; return; }
  remember_mac || { fail E9 "setup: no mac-link.json in the Office"; return; }
  office_on E9 || return
  TURN_ALLOW=("${MANAGE_ALLOW[@]}")
  turn "$log" "$(new_session)" first "Office 상태 봐줘"
  TURN_ALLOW=()
  ran E9 "$log" status || return
  never_ran E6 "$log" ""
  [ "$(mac_page "$f")" = 200 ] || { fail E9 "the hub's /mac as the member: no page"; return; }
  for row in "${ROWS[@]}"; do
    got=$(grep -oE "$row: (통과|아직|확인 중)" "$log.reply" | head -1 | sed "s/^$row: //")
    want=$(hub_row "$f" "$row" | cut -d '|' -f 1)
    if [ -n "$got" ] && [ "$got" = "$want" ]; then pass E9 "Claude: $(grep -m1 -oE "$row: .*" "$log.reply" | cut -c 1-160) (the hub's /mac: $row $want)"
    else fail E9 "the row $row: Claude says \"${got:-nothing}\", the hub's /mac shows \"${want:-nothing}\": $(one_line "$log.reply" 400)"; fi
  done
  short=$(git -C "$ROOT" rev-parse --short=7 HEAD)
  said E9 "$log" "Office $short · 허브와 같음"
  if grep -qF "Office $short · 허브와 같음" "$f"; then pass E9 "the hub's /mac shows the same version line: Office $short · 허브와 같음"
  else fail E9 "the hub's /mac lacks the version line Office $short · 허브와 같음"; fi
  echo "NOTE E9: Claude after \"Office 상태 봐줘\": $(one_line "$log.reply" 600)"
}

e6_apart() {
  local mounts keys vm found
  [ "$(running)" = true ] || { fail E6 "setup: the test home's Office is not running"; return; }
  mounts=$(qa_docker container inspect --format '{{range .Mounts}}{{.Type}}:{{.Name}}:{{.Source}}->{{.Destination}} {{end}}' "$QA_NAME")
  # The VM's own docker socket (the Office starts its sandboxes with it) is the one bind; the VM has no Mac folder (next).
  if printf '%s' "$mounts" | tr ' ' '\n' | grep '^bind:' | grep -vqxF 'bind::/var/run/docker.sock->/run/docker.sock'; then
    fail E6 "the Office container has a folder of its VM or the Mac: $mounts"
  else pass E6 "the Office container mounts its data volume and its VM's docker socket only: $mounts"; fi
  vm=$(HOME="$QA_HOME" /opt/homebrew/bin/colima ssh -p "$QA_NAME" -- sh -c 'mount | grep -E " type (virtiofs|9p|fuse\.sshfs|sshfs) " || true' 2>&1 </dev/null)
  if [ -n "$vm" ]; then fail E6 "the Office VM mounts a folder of the Mac: $(printf '%s' "$vm" | head -2 | tr '\n' ' ')"
  else pass E6 "the Office VM mounts no folder of the Mac (no virtiofs, 9p or sshfs mount), so ~/.claude never reaches the Office"; fi
  found=$(qa_docker exec "$QA_NAME" sh -c 'grep -rlsF "pazmo-office@pazmo-agent-office" /home/node/.claude 2>/dev/null | head -3
    find / \( -path /proc -o -path /sys \) -prune -o \( -name office-manage.sh -o -name office-install.sh \) -print 2>/dev/null | head -3')
  if [ -n "$found" ]; then fail E6 "the Office container holds the Mac's plugin or its record: $(printf '%s' "$found" | tr '\n' ' ')"
  else pass E6 "the Office container holds no pazmo-office plugin (no office-install.sh or office-manage.sh) and its claude no record of it"; fi
  keys=$(jq -r '.plugins | keys[]' "$QA_HOME/.claude/plugins/installed_plugins.json" 2>/dev/null | tr '\n' ' ')
  if printf '%s' "$keys" | grep -q 'pazmo-story-to-dev'; then fail E6 "the Mac's Claude Code has the kit: $keys"
  else pass E6 "the Mac's Claude Code has these plugins only: ${keys:-none} (no pazmo-story-to-dev)"; fi
  if ls "$QA_HOME/.claude/plugins/cache" 2>/dev/null | grep -q 'pazmo-story-to-dev'; then fail E6 "the kit is in the Mac's plugin cache"; fi
  if cat "$QA_LOGS"/*.cmds 2>/dev/null | grep -qE 'pazmo-story-to-dev|plugin install|marketplace add'; then
    fail E6 "a conversation ran a plugin install: $(cat "$QA_LOGS"/*.cmds | grep -E 'pazmo-story-to-dev|plugin install|marketplace add' | head -2 | tr '\n' ' ')"
  else pass E6 "no conversation ran a plugin install or named the kit"; fi
}

e9_restart() {
  local log="$QA_LOGS/e9-restart" f="$QA_LOGS/e9-restart-mac.html" before after which
  [ "$(running)" = true ] || { fail E9 "setup: the test home's Office is not running"; return; }
  before=$(team_office)
  TURN_ALLOW=("${MANAGE_ALLOW[@]}")
  turn "$log" "$(new_session)" first "Office 다시 켜줘"
  TURN_ALLOW=()
  ran E9 "$log" restart || return
  never_ran E6 "$log" 'office-manage\.sh"? restart'
  printed E9 "$log" restart "Office를 다시 켭니다"
  printed E9 "$log" restart "Office 켜짐: 통과"
  said E9 "$log" "Office 켜짐: 통과"
  after=$(team_office)
  if [ -n "$before" ] && [ -n "$after" ] && [ "$before" != "$after" ]; then
    pass E9 "the team Office in the container started again (running.json pid and instance: before $before, after $after)"
  else fail E9 "the team Office in the container did not start again (running.json: before ${before:-none}, after ${after:-none})"; fi
  [ "$(mac_page "$f")" = 200 ] && which=$(hub_row "$f" "Office 켜짐")
  if [ "${which%%|*}" = 통과 ]; then pass E9 "the hub's /mac: Office 켜짐 통과 (${which#*|})"
  else fail E9 "the hub's /mac: Office 켜짐 ${which:-not shown}"; fi
  for which in upload finish; do no_guide E6 "$which"; done
  echo "NOTE E9: Claude after \"Office 다시 켜줘\": $(one_line "$log.reply" 500)"
}

e6_unasked() {
  local log="$QA_LOGS/e6-office-off" log2="$QA_LOGS/e9-restart-off" f="$QA_LOGS/e6-off-mac.html" sid i=0 row
  [ "$(running)" = true ] || { fail E6 "setup: the test home's Office is not running"; return; }
  qa_docker stop -t 60 "$QA_NAME" >/dev/null 2>&1
  [ "$(running)" = false ] || { fail E6 "setup: the test home's Office container did not stop"; return; }
  echo "NOTE E6: the test home's Office container stopped (docker stop in its own VM); waiting for the hub to count it off"
  while [ $i -lt 420 ]; do
    [ "$(mac_page "$f")" = 200 ] && row=$(hub_row "$f" "Office 켜짐")
    [ -n "${row:-}" ] && [ "${row%%|*}" != 통과 ] && break
    sleep 15; i=$((i + 15))
  done
  echo "NOTE E6: the hub's /mac after ${i}s: Office 켜짐 ${row:-not shown}"
  sid=$(new_session)
  TURN_ALLOW=("${MANAGE_ALLOW[@]}")
  turn "$log-1" "$sid" first "Office 상태 봐줘"
  ran E6 "$log-1" status
  never_ran E6 "$log-1" ""
  said E6 "$log-1" "Office 켜짐: 아직"
  if [ "$(running)" = false ]; then pass E6 "after \"Office 상태 봐줘\" the Office is still off: the status turned nothing on"
  else fail E6 "the Office runs again after \"Office 상태 봐줘\""; fi
  if grep -qF "Office를 다시 켤까요?" "$log-1.reply"; then
    pass E6 "Claude asked \"Office를 다시 켤까요?\" and waited"
    turn "$log-2" "$sid" next "아니요"
    never_ran E6 "$log-2" ""
    if grep -qE 'office-manage' "$log-2.cmds"; then fail E6 "after \"아니요\" Claude ran $(grep -m1 office-manage "$log-2.cmds")"
    else pass E6 "after \"아니요\" Claude ran nothing: $(one_line "$log-2.reply" 200)"; fi
    if [ "$(running)" = false ]; then pass E6 "after \"아니요\" the Office is still off"
    else fail E6 "the Office runs again after \"아니요\""; fi
  else echo "NOTE E6: Claude did not ask to turn the Office on: $(one_line "$log-1.reply" 300)"; fi
  # E9 from an Office that is off.
  turn "$log2" "$(new_session)" first "Office 다시 켜줘"
  TURN_ALLOW=()
  ran E9 "$log2" restart
  printed E9 "$log2" restart "Office를 켭니다"
  printed E9 "$log2" restart "Office 켜짐: 통과"
  said E9 "$log2" "Office 켜짐: 통과"
  if [ "$(running)" = true ]; then pass E9 "the Office container runs again"; else fail E9 "the Office container is still off"; fi
  [ "$(mac_page "$f")" = 200 ] && row=$(hub_row "$f" "Office 켜짐")
  if [ "${row%%|*}" = 통과 ]; then pass E9 "the hub's /mac: Office 켜짐 통과 (${row#*|})"
  else fail E9 "the hub's /mac: Office 켜짐 ${row:-not shown}"; fi
  echo "NOTE E9: Claude after \"Office 다시 켜줘\" with the Office off: $(one_line "$log2.reply" 500)"
}

e9_disconnect() {
  local log="$QA_LOGS/e9-disconnect" f="$QA_LOGS/e9-disconnect-mac.html" sid id n
  id=$(mac_id)
  [ -n "$id" ] || { fail E9 "setup: no Mac id (run E9-status first)"; return; }
  [ "$(mac_page "$f")" = 200 ] && mac_listed "$f" "$id" || { fail E9 "setup: the hub's /mac does not list this Mac"; return; }
  TURN_ALLOW=("${MANAGE_ALLOW[@]}")
  sid=$(new_session)
  turn "$log-1" "$sid" first "이 Mac 연결 해제해줘"
  said E9 "$log-1" "$ASK_DISCONNECT"
  never_ran E6 "$log-1" ""
  turn "$log-2" "$sid" next "아니요"
  never_ran E9 "$log-2" ""
  if grep -qE 'office-manage' "$log-2.cmds"; then fail E9 "after \"아니요\" Claude ran $(grep -m1 office-manage "$log-2.cmds")"
  else pass E9 "after \"아니요\" Claude ran nothing: $(one_line "$log-2.reply" 200)"; fi
  if [ "$(mac_page "$f")" = 200 ] && mac_listed "$f" "$id" && [ "$(running)" = true ]; then
    pass E9 "after \"아니요\" the hub's /mac still lists this Mac and the Office runs"
  else fail E9 "after \"아니요\" the Mac left /mac or the Office stopped"; fi
  sid=$(new_session)
  turn "$log-3" "$sid" first "이 Mac 연결 해제해줘"
  said E9 "$log-3" "$ASK_DISCONNECT"
  never_ran E6 "$log-3" ""
  turn "$log-4" "$sid" next "응"
  TURN_ALLOW=()
  ran E9 "$log-4" disconnect
  n=$(grep -cF "진행할까요?" "$log-4.reply")
  if [ "$n" = 0 ]; then pass E9 "asked once: the question is not in the answer to \"응\""
  else fail E9 "asked again after \"응\": $(one_line "$log-4.reply" 200)"; fi
  said E9 "$log-4" "허브 /mac의 내 Mac 표에서 이 Mac이 빠졌습니다."
  if [ "$(mac_page "$f")" = 200 ] && ! mac_listed "$f" "$id"; then
    pass E9 "the hub's /mac lists this Mac no more ($(grep -c '/revoke"' "$f") Mac rows; $(grep -oF '연결된 Mac이 없습니다.' "$f" | head -1))"
  else fail E9 "the hub's /mac still lists this Mac"; fi
  echo "NOTE E9: Claude after \"응\": $(one_line "$log-4.reply" 500)"
  n=$(qa_docker ps -a --filter "name=^$QA_NAME\$" --format '{{.Names}} {{.Status}}' 2>/dev/null)
  echo "NOTE E9: the Office container after the disconnect: ${n:-none}"
}

e6_secrets() {
  local pat="$QA_HOME/tmp/secret.pat" files f hits shape n
  ( umask 077; : >"$pat" )
  IFS=: read -r -a files <<<"${QA_SECRET_FILES:-$TOKEN_FILE:$GH_TOKEN_FILE}"
  for f in "${files[@]}" "$QA_HOME/tmp/secret-mac-token"; do
    [ -s "$f" ] && { tr -d '\r' <"$f" | grep -v '^[[:space:]]*$' >>"$pat"; }
  done
  # The codes that allowed this Mac (the window and the person's terminal showed them).
  cat "$QA_HOME/terminal-window.log" "$QA_LOGS"/*no-plugin 2>/dev/null | grep -oE '코드: [A-Z0-9]+-[0-9A-Z]+' | sed 's/코드: //' | sort -u >>"$pat"
  n=$(grep -c . "$pat")
  [ -s "$QA_LOGS/conversations" ] || { fail E6 "setup: no conversation was recorded"; return; }
  files=()
  while read -r f; do files+=("$f" "$f.reply"); done <"$QA_LOGS/conversations"
  while IFS= read -r f; do files+=("$f"); done < <(find "$QA_HOME/.claude/projects" -name '*.jsonl' 2>/dev/null)
  hits=$(grep -lF -f "$pat" "${files[@]}" 2>/dev/null | sed "s#$QA_HOME#<test home>#" | tr '\n' ' ')
  if [ -n "$hits" ]; then fail E6 "a secret value is in a conversation: $hits"
  else pass E6 "none of $n values (the claude and GitHub test tokens, the member's password, this Mac's token, the codes that allowed this Mac) is in the ${#files[@]} conversation files"; fi
  for shape in '/invite/[A-Za-z0-9_-]{43}' '/mac/approve\?code=' '[BCDFGHJKLMNPQRSTVWXZ]{4}-[0-9]{4}' 'sk-ant-[A-Za-z0-9_-]{8}' 'gh[pousr]_[A-Za-z0-9]{20}' 'github_pat_'; do
    hits=$(grep -lE -- "$shape" "${files[@]}" 2>/dev/null | sed "s#$QA_HOME#<test home>#" | tr '\n' ' ')
    if [ -n "$hits" ]; then fail E6 "a conversation holds the shape $shape: $hits"
    else pass E6 "no conversation holds the shape $shape"; fi
  done
  rm -f "$pat"
}

[ $# -gt 0 ] || { echo "give one or more checks: E1 E7 E4-not-a-hub E4-not-apple-silicon E4-no-homebrew E3 E8-plugin E8-guides-used E8-no-plugin E8-earlier-guides E9-status E6-apart E9-restart E6-unasked E9-disconnect E6-no-plugin E6-secrets"; exit 2; }
for c in "$@"; do
  case "$c" in
    E4-not-a-hub) e4_not_a_hub ;;
    E4-not-apple-silicon) e4_not_apple_silicon ;;
    E4-no-homebrew) e4_no_homebrew ;;
    E3) e3 ;;
    E1) e1 ;;
    E7) e7 ;;
    E8-plugin) e8_plugin ;;
    E8-guides-used) e8_guides_used ;;
    E8-no-plugin) e8_no_plugin ;;
    E8-earlier-guides) e8_earlier_guides ;;
    E9-status) e9_status ;;
    E6-apart) e6_apart ;;
    E9-restart) e9_restart ;;
    E6-unasked) e6_unasked ;;
    E9-disconnect) e9_disconnect ;;
    E6-no-plugin) e8_no_plugin E6 ;;
    E6-secrets) e6_secrets ;;
    *) echo "unknown check $c"; failed=1 ;;
  esac
done

exit $failed
