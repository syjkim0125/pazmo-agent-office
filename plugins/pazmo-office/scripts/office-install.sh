#!/bin/sh
# The Pazmo team Office's install from Claude Code: the launcher of the pazmo-office plugin's office-install skill
# (docs/stories/claude-plugin-installs-office.md, T3). What it prints on standard output is what Claude says to the
# person, as it is, except the last line of launch (since=<UTC time>), which Claude keeps for status.
#
#   sh office-install.sh launch <hub address>
#     Checks that this is an Apple Silicon Mac, that the address gives a hub's install line and that Homebrew is there,
#     in the install line's own order, then opens a new Terminal window that runs that line as the hub's /mac gives it:
#     curl -fsSL '<hub>/install.sh' | sh (D3). Its dialogs (Claude 로그인, GitHub 로그인, the address that allows this
#     Mac) happen in that window only: nothing it prints comes back here (E6, H1). The hub is the one its install line
#     names; the address may be any https address of it (a path is dropped) or its bare host.
#     Exit 0: the window opened. 3: not started, and why (E4). 1: the window did not open. 2: usage.
#   sh office-install.sh status [--since <UTC time>]
#     What the install line's record ~/.pazmo/install-status says (D4, D7): the step it is on, or the step it stopped at
#     with its reason and fix and "다시 시작할까요?" (E3); once done, the hub's four setup checks as
#     ~/.pazmo/bin/pazmo-office mac status gives them (D1, D5), and "허브의 /mac에서 [허브로 가기]를 누르세요." when all
#     four pass (E2, E5), then, for a hub upload or result approval guide of the person's left in ~/.claude/skills
#     beside this plugin's of the same name, "고친 안내가 ~/.claude/skills에 있어 두 안내가 함께 보입니다: <경로>"
#     (E8, T6). It changes nothing. --since (launch's since=): a record from before that launch is not read.
#
# QA only: PAZMO_QA_TERMINAL=<absolute path of an executable> stands in for `open -a Terminal`, called with the
# window's .command file as its one argument (scripts/qa-fake-terminal). It is not handed on to the window, whose
# install line refuses a PAZMO_QA_ name it does not know. Homebrew is looked for under PAZMO_BREW_PREFIX, as the
# install line does.
set -u

BREW="${PAZMO_BREW_PREFIX:-/opt/homebrew}"
RECORD="$HOME/.pazmo/install-status"
MAC_COMMAND="$HOME/.pazmo/bin/pazmo-office"
NL='
'

usage() {
  echo "사용법: sh office-install.sh launch <허브 주소>" >&2
  echo "        sh office-install.sh status [--since <UTC 시각>]" >&2
  exit 2
}

# What a byte limit cut off of a character at the end of a line (UTF-8: a lead byte without all its continuation bytes)
# is dropped, so what is said is never a broken character.
whole() {
  LC_ALL=C sed -E "s/($(printf '[\300-\337]')|$(printf '[\340-\357][\200-\277]?')|$(printf '[\360-\367][\200-\277]{0,2}'))\$//"
}

# A value as it may be said: control characters dropped, at most 400 bytes, ending on a whole character.
said() {
  printf '%s' "$1" | LC_ALL=C tr -d '\000-\037\177' | LC_ALL=C cut -c 1-400 | whole
}

# The address the person gave as it may be shown back: <scheme>://<host>[:<port>], or what comes before the first /, ?
# or # of a bare one; never a path, a query or a user part (an invite link's token stays out of the conversation).
shown() {
  said "$1" | sed -E -e 's/^[[:space:]]+//' -e 's|^(([A-Za-z][A-Za-z0-9+.-]*://)?[^/?#]*).*|\1|' \
    -e 's|^([A-Za-z][A-Za-z0-9+.-]*://)?[^@]*@|\1|' -e 's/[[:space:]]+$//' | LC_ALL=C cut -c 1-200 | whole
}

# The https origin to ask for the install line: https://<host>[:<port>] in lower case without :443, from an https
# address (its path dropped) or a bare host. Nothing for anything else (another scheme, a user part, a line break).
origin_of() {
  case "$1" in *"$NL"*) return 1 ;; esac
  A="$(printf '%s' "$1" | sed -E -e 's/^[[:space:]]+//' -e 's/[[:space:]]+$//')"
  case "$A" in
    *://*) ;;
    *) A="https://$A" ;;
  esac
  O="$(printf '%s\n' "$A" | LC_ALL=C sed -n -E 's|^[Hh][Tt][Tt][Pp][Ss]://([A-Za-z0-9.-]+(:[0-9]{1,5})?)([/?#].*)?$|\1|p' | LC_ALL=C tr 'A-Z' 'a-z')"
  O="${O%:443}"
  if [ -z "$O" ]; then return 1; fi
  printf 'https://%s\n' "$O"
}

# Apple Silicon, as the install line takes it: a terminal under Rosetta says x86_64 on an Apple Silicon Mac, whose
# hardware still answers 1 (ROSETTA is then set: Homebrew is installed as arm64).
ROSETTA=""
apple_silicon() {
  if [ "$(uname -s 2>/dev/null)" != Darwin ]; then return 1; fi
  case "$(uname -m 2>/dev/null)" in
    arm64) return 0 ;;
    x86_64)
      if [ "$(sysctl -n hw.optional.arm64 2>/dev/null)" = 1 ]; then
        ROSETTA=1
        return 0
      fi ;;
  esac
  return 1
}

not_started() {
  printf '%s\n' "$@"
  exit 3
}

launch() {
  if [ $# -ne 1 ]; then usage; fi
  GIVEN="$1"
  if ! apple_silicon; then
    not_started "이 설치는 Apple Silicon Mac에서만 됩니다."
  fi

  NOT_A_HUB="이 주소에서 설치 한 줄을 받지 못했습니다: $(shown "$GIVEN"). 허브의 /mac 화면에 있는 문장을 그대로 붙여 넣으세요."
  ORIGIN="$(origin_of "$GIVEN")" || not_started "$NOT_A_HUB"
  # A folder of this user only: the install line is read into it here, and the window's file is written in it.
  DIR="$(mktemp -d "${TMPDIR:-/tmp}/pazmo-office-install.XXXXXX")" || {
    echo "임시 폴더를 만들지 못해 설치를 시작하지 못했습니다. 잠시 뒤 다시 설치해 달라고 하세요."
    exit 1
  }
  chmod 700 "$DIR"
  # The hub's install line, asked as the window asks it (curl with this Mac's trust), over https only. It is read, never
  # run here: a hub's is a sh script that names the hub it installs for (HUB='https://…'), and that hub is the one used.
  HUB=""
  if curl -fsSL --proto =https --proto-redir =https --max-time 30 --max-filesize 4194304 -o "$DIR/install.sh" \
    "$ORIGIN/install.sh" </dev/null >/dev/null 2>&1 && [ "$(sed -n 1p "$DIR/install.sh")" = "#!/bin/sh" ]; then
    HUB="$(LC_ALL=C sed -n -E "s#^[[:space:]]*HUB='(https://[A-Za-z0-9.-]+(:[0-9]{1,5})?)'[[:space:]]*\$#\\1#p" "$DIR/install.sh" | head -n 1)"
  fi
  rm -f "$DIR/install.sh"
  if [ -z "$HUB" ]; then
    rmdir "$DIR" 2>/dev/null
    not_started "$NOT_A_HUB"
  fi

  if [ ! -x "$BREW/bin/brew" ]; then
    rmdir "$DIR" 2>/dev/null
    BREW_INSTALL='/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"'
    if [ -n "$ROSETTA" ]; then BREW_INSTALL="arch -arm64 $BREW_INSTALL"; fi
    not_started "Homebrew가 아직 없습니다. 아래 명령을 터미널에 붙여넣어 Homebrew를 먼저 설치하세요." "  $BREW_INSTALL" \
      "Homebrew를 설치한 뒤 다시 설치해 달라고 하세요."
  fi

  LINE="curl -fsSL '$HUB/install.sh' | sh"
  # The window's file (D3): it removes itself and its folder as it starts, then runs the line as /mac gives it, so the
  # window shows what that line shows when a person pastes it.
  FILE="$DIR/pazmo-office-install.command"
  if ! (
    umask 077
    {
      echo "#!/bin/sh"
      echo "# Pazmo Office: the install line of $HUB, opened in this Terminal window by Claude Code's pazmo-office plugin."
      echo 'case "$0" in */pazmo-office-install.command) rm -f "$0" 2>/dev/null; rmdir "${0%/*}" 2>/dev/null ;; esac'
      echo "$LINE"
    } >"$FILE"
  ) || ! chmod 700 "$FILE"; then
    rm -rf "$DIR"
    echo "설치 창에 넘길 파일을 만들지 못해 설치를 시작하지 못했습니다. 잠시 뒤 다시 설치해 달라고 하세요."
    exit 1
  fi

  # Records the window writes from here on are this run's.
  SINCE="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  if [ -n "${PAZMO_QA_TERMINAL:-}" ]; then
    case "$PAZMO_QA_TERMINAL" in
      /*) ;;
      *) rm -rf "$DIR"; echo "PAZMO_QA_TERMINAL cannot be used: it is not an absolute path" >&2; exit 1 ;;
    esac
    if [ ! -f "$PAZMO_QA_TERMINAL" ] || [ ! -x "$PAZMO_QA_TERMINAL" ]; then
      rm -rf "$DIR"
      echo "PAZMO_QA_TERMINAL cannot be used: it is not an executable file" >&2
      exit 1
    fi
    TERMINAL_STANDIN="$PAZMO_QA_TERMINAL"
    unset PAZMO_QA_TERMINAL
    "$TERMINAL_STANDIN" "$FILE" </dev/null >/dev/null 2>&1
  else
    open -a Terminal "$FILE" </dev/null >/dev/null 2>&1
  fi
  if [ $? -ne 0 ]; then
    rm -rf "$DIR"
    echo "새 터미널 창을 열지 못했습니다. Mac의 터미널을 열고 아래 한 줄을 붙여 넣으세요."
    echo "  $LINE"
    exit 1
  fi
  echo "${HUB#https://}에 Office를 설치합니다. 새 터미널 창의 안내를 따라 주세요. 끝나면 알려 주세요."
  echo "since=$SINCE"
}

# One value of the record (its first line with that key), as it may be said.
value() {
  said "$(sed -n "s/^$1=//p" "$RECORD" 2>/dev/null | head -n 1)"
}

# A UTC time of the record's form as a number to compare (YYYYMMDDhhmmss), or nothing.
time_number() {
  case "$1" in
    [0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9]Z) printf '%s\n' "$1" | tr -d -- '-:TZ' ;;
  esac
}

# The four setup checks once the install line is done: mac status's lines as they are (the hub's own words, D5).
setup_checks() {
  if [ ! -x "$MAC_COMMAND" ]; then
    echo "설치는 끝났지만 이 Mac에 Office 명령(~/.pazmo/bin/pazmo-office)이 없어 설치 확인을 보지 못했습니다. 허브의 /mac 화면에서 설치 확인을 보세요."
    return 0
  fi
  ERR="$(mktemp "${TMPDIR:-/tmp}/pazmo-office-status.XXXXXX")" || ERR=/dev/null
  if OUT="$("$MAC_COMMAND" mac status </dev/null 2>"$ERR")"; then
    [ "$ERR" = /dev/null ] || rm -f "$ERR"
    printf '%s\n' "$OUT"
    PASSED="$(printf '%s\n' "$OUT" | grep -c -E '^(Mac 연결됨|Office 켜짐|실행기 준비됨|담당 레포 연결됨): 통과$')"
    if [ "$PASSED" = 4 ]; then echo "허브의 /mac에서 [허브로 가기]를 누르세요."; fi
    return 0
  fi
  # A refusal of the Mac command or the Office ({"code":…,"error":…} on standard error): its own words.
  WHY="$(sed -n 's/^.*"error":"\(.*\)"}[[:space:]]*$/\1/p' "$ERR" 2>/dev/null | tail -n 1 | sed -e 's/\\"/"/g' -e 's/\\\\/\\/g')"
  [ "$ERR" = /dev/null ] || rm -f "$ERR"
  if [ -n "$WHY" ]; then
    echo "설치는 끝났지만 설치 확인을 받지 못했습니다: $(said "$WHY")"
  else
    echo "설치는 끝났지만 설치 확인을 받지 못했습니다. 잠시 뒤 다시 확인해 달라고 하거나 허브의 /mac 화면에서 보세요."
  fi
}

# The hub upload and result approval guides of ~/.claude/skills that are the person's (E8): this plugin carries guides of
# the same names, so Claude Code shows both. The install line removes the ones it wrote (the sidecar .pazmo-managed holds
# their sha256) and keeps a guide that was changed, has no sidecar or is reached through a link: those are named here,
# under ~ (the conversation never gets this Mac's user name).
edited_guides() {
  for WHICH in upload finish; do
    G="$HOME/.claude/skills/pazmo-hub-$WHICH"
    if [ ! -e "$G/SKILL.md" ]; then continue; fi
    LINKED=""
    for P in "$HOME/.claude" "$HOME/.claude/skills" "$G" "$G/SKILL.md" "$G/.pazmo-managed"; do
      if [ -L "$P" ]; then LINKED=1; fi
    done
    if [ -z "$LINKED" ] && [ -f "$G/SKILL.md" ] && [ -f "$G/.pazmo-managed" ] &&
      [ "$(shasum -a 256 "$G/SKILL.md" </dev/null | cut -d ' ' -f 1)" = "$(sed -n 1p "$G/.pazmo-managed")" ]; then
      continue
    fi
    echo "고친 안내가 ~/.claude/skills에 있어 두 안내가 함께 보입니다: ~/.claude/skills/pazmo-hub-$WHICH/SKILL.md"
  done
}

status() {
  SINCE=""
  while [ $# -gt 0 ]; do
    case "$1" in
      --since)
        if [ $# -lt 2 ] || [ -n "$SINCE" ] || [ -z "$(time_number "$2")" ]; then usage; fi
        SINCE="$2"
        shift 2 ;;
      *) usage ;;
    esac
  done
  if [ ! -f "$RECORD" ]; then
    echo "이 Mac에는 설치 기록(~/.pazmo/install-status)이 없습니다. 터미널 창에 남은 메시지를 확인하세요."
    return 0
  fi
  if [ -n "$SINCE" ]; then
    AT="$(time_number "$(value time)")"
    if [ -z "$AT" ] || [ "$AT" -lt "$(time_number "$SINCE")" ]; then
      echo "새 터미널 창의 설치가 아직 기록을 남기지 않았습니다. 터미널 창에 남은 메시지를 확인하세요."
      return 0
    fi
  fi
  STEP="$(value step)"
  case "$(value state)" in
    running)
      if [ -n "$STEP" ]; then
        echo "설치가 아직 [$STEP] 단계에 있습니다. 터미널 창에서 이 단계의 안내를 마친 뒤 알려 주세요."
      else
        echo "설치가 아직 시작하는 중입니다. 터미널 창의 안내를 따라 주세요."
      fi ;;
    done)
      setup_checks
      edited_guides ;;
    stopped)
      if [ -n "$STEP" ]; then
        echo "설치가 [$STEP] 단계에서 멈췄습니다."
      else
        echo "설치가 첫 단계 전에 멈췄습니다."
      fi
      REASON="$(value reason)"
      FIX="$(value fix)"
      if [ -n "$REASON" ]; then echo "이유: $REASON"; fi
      if [ -n "$FIX" ]; then echo "고치는 법: $FIX"; fi
      echo "다시 시작할까요?" ;;
    *)
      echo "설치 기록(~/.pazmo/install-status)을 읽지 못했습니다. 터미널 창에 남은 메시지를 확인하세요." ;;
  esac
}

case "${1:-}" in
  launch) shift; launch "$@" ;;
  status) shift; status "$@" ;;
  *) usage ;;
esac
