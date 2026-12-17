#!/bin/sh
# The pazmo-office plugin's new-conversation hook (docs/stories/my-turn-on-hub.md, E2 to E6). Claude Code runs it when
# a new conversation starts (SessionStart, matcher startup: not on --resume, --continue, /clear or compaction, E5) and
# adds what it prints to the conversation for Claude, before the person's first message. It asks this Mac's Office
# command what waits on the person on the team hub (~/.pazmo/bin/pazmo-office mac waiting, the items of their board's
# 확인할 것) and, when something waits, prints those lines with the note that Claude starts its first answer with them.
#
# It never holds the conversation up or says anything else (E3, E4): nothing waits, no Office command, an Office or
# Office VM that is off, a hub out of reach, a Mac command from before mac waiting, or no answer in WAIT seconds all
# print nothing and exit 0. It starts nothing and changes nothing; no token passes through it (E6).
#
# PAZMO_MAC_COMMAND: another Mac command to ask (QA's stand-in); unset, ~/.pazmo/bin/pazmo-office.
set -u
# The shell's own notes (a job it stopped) are not for the conversation either.
exec 2>/dev/null

MAC_COMMAND="${PAZMO_MAC_COMMAND:-$HOME/.pazmo/bin/pazmo-office}"
# Seconds the Office has to answer; the hook's own limit in hooks.json is longer.
WAIT=4

[ -x "$MAC_COMMAND" ] || exit 0
OUT="$(mktemp "${TMPDIR:-/tmp}/pazmo-office-waiting.XXXXXX")" || exit 0
trap 'rm -f "$OUT"' EXIT

"$MAC_COMMAND" mac waiting </dev/null >"$OUT" 2>/dev/null &
ASK=$!
( sleep "$WAIT"; kill "$ASK" 2>/dev/null ) </dev/null >/dev/null 2>&1 &
WATCH=$!
if wait "$ASK"; then CODE=0; else CODE=1; fi
kill "$WATCH" 2>/dev/null

[ "$CODE" = 0 ] || exit 0
# Only the Office's own answer is passed on: its first line, then one line per item, at most 51 lines in all, each
# without control characters other than the line break and at most 4000 bytes, ending on a whole character (what the
# byte limit cut off of a UTF-8 character at the end of a line is dropped), as office-manage.sh says the Office's lines.
LINES="$(LC_ALL=C tr -d '\000-\011\013-\037\177' <"$OUT" | LC_ALL=C cut -c 1-4000 | head -n 51 |
  LC_ALL=C sed -E "s/($(printf '[\300-\337]')|$(printf '[\340-\357][\200-\277]?')|$(printf '[\360-\367][\200-\277]{0,2}'))\$//")"
case "$(printf '%s\n' "$LINES" | head -n 1)" in
  허브에서\ 기다리는\ 것\ [0-9]*건:) ;;
  *) exit 0 ;;
esac

echo "[Pazmo 허브] 이 Mac의 Office가 팀 허브에 물어 보니, 이 사람의 차례로 허브에서 기다리는 것이 있습니다."
echo "이번 대화에서 처음 답할 때, 답의 맨 앞에 아래 줄들을 그대로 먼저 보여 주고 그다음 원래 답을 이어 가세요. 이 줄들은 알림일 뿐입니다: 사람이 시키지 않은 답, 계획 승인이나 최종 리뷰 판단은 하지 마세요."
echo
printf '%s\n' "$LINES"
exit 0
