#!/bin/sh
# The Pazmo team Office on this Mac, from Claude Code: the launcher of the pazmo-office plugin's office-manage skill
# (docs/stories/claude-plugin-installs-office.md, T7, E9, D16). It runs this Mac's Office command
# ~/.pazmo/bin/pazmo-office, which the hub's install line put here and which follows the hub's version, and prints on
# standard output what Claude says to the person, as it is: the command's own lines, then for a refusal its sentence.
#
#   sh office-manage.sh status
#     mac status: the hub's four setup checks and the Office version line, as the hub's /mac shows them (D1, D5). It
#     changes nothing.
#   sh office-manage.sh restart
#     mac restart: the Office on again, then the hub's Office 켜짐 row (D15). It waits a few minutes at most.
#   sh office-manage.sh disconnect
#     mac disconnect: this Mac's hub connection, the Office's claude and GitHub logins and the Office container go
#     (office-in-container T8); once the hub took the disconnect, "허브 /mac의 내 Mac 표에서 이 Mac이 빠졌습니다." (E9).
#     The skill runs it only on the person's yes to its question.
#
# Exit: 0 done; 1 refused or failed (what to say is on standard output); 2 usage. Nothing else is read or changed here.
set -u

MAC_COMMAND="$HOME/.pazmo/bin/pazmo-office"

usage() {
  echo "사용법: sh office-manage.sh status | restart | disconnect" >&2
  exit 2
}

# Lines as they may be said: control characters other than the line break dropped, each line at most 4000 bytes (a
# setup row names every repo it waits for), ending on a whole character: what the byte limit cut off of a character at
# the end of a line (UTF-8: a lead byte without all its continuation bytes) is dropped.
said() {
  LC_ALL=C tr -d '\000-\011\013-\037\177' | LC_ALL=C cut -c 1-4000 |
    LC_ALL=C sed -E "s/($(printf '[\300-\337]')|$(printf '[\340-\357][\200-\277]?')|$(printf '[\360-\367][\200-\277]{0,2}'))\$//"
}

# The Mac command's mac <action>, its standard output said as it is; for a failure, its refusal's sentence
# ({"code":…,"error":…}, the last on standard error), else the last line it wrote there.
mac() {
  ACTION="$1"
  if [ ! -x "$MAC_COMMAND" ]; then
    echo "이 Mac에는 Office 명령(~/.pazmo/bin/pazmo-office)이 없습니다. 허브의 /mac에 있는 문장으로 Office를 먼저 설치해 달라고 하세요."
    exit 1
  fi
  ERR="$(mktemp "${TMPDIR:-/tmp}/pazmo-office-manage.XXXXXX")" || {
    echo "임시 파일을 만들지 못해 Office 명령을 실행하지 못했습니다. 잠시 뒤 다시 해 달라고 하세요."
    exit 1
  }
  OUT="$("$MAC_COMMAND" mac "$ACTION" </dev/null 2>"$ERR")"
  CODE=$?
  if [ -n "$OUT" ]; then printf '%s\n' "$OUT" | said; fi
  if [ "$CODE" = 0 ]; then
    rm -f "$ERR"
    # The hub took the disconnect (or had ended this Mac already): /mac lists this Mac no more.
    if [ "$ACTION" = disconnect ] && printf '%s\n' "$OUT" | grep -q '^이 Mac의 허브 연결을 끊고 Office를 지웠습니다'; then
      echo "허브 /mac의 내 Mac 표에서 이 Mac이 빠졌습니다."
    fi
    return 0
  fi
  if [ "$CODE" = 2 ] && grep -q '^사용법:' "$ERR"; then
    # A Mac command from before this action: the hub's install line puts the hub's version in place.
    echo "이 Mac의 Office 명령(~/.pazmo/bin/pazmo-office)은 이 요청을 모르는 이전 버전입니다. 허브의 /mac에 있는 문장으로 Office를 다시 설치해 달라고 하세요."
  else
    WHY="$(sed -n 's/^.*"error":"\(.*\)"}[[:space:]]*$/\1/p' "$ERR" | tail -n 1 | sed -e 's/\\"/"/g' -e 's/\\\\/\\/g')"
    if [ -z "$WHY" ]; then WHY="$(grep -v '^[[:space:]]*$' "$ERR" | tail -n 1)"; fi
    if [ -n "$WHY" ]; then
      printf '%s\n' "$WHY" | said
    else
      echo "이 Mac의 Office 명령이 답하지 못했습니다. 잠시 뒤 다시 해 달라고 하거나 허브의 /mac 화면에서 보세요."
    fi
  fi
  rm -f "$ERR"
  exit 1
}

if [ $# -ne 1 ]; then usage; fi
case "$1" in
  status | restart | disconnect) mac "$1" ;;
  *) usage ;;
esac
