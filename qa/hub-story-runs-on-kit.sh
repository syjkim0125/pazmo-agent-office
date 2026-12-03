#!/usr/bin/env bash
# QA checks for docs/stories/hub-story-runs-on-kit.md (T1: the Hub's kit version watcher, E7 and E8). Started by
# qa/hub-story-runs-on-kit.run.sh, which runs a router-mode Hub on a local git copy of the kit and runs one phase at a time:
#   BASE_URL=http://127.0.0.1:<port> QA_SESSIONS=<folder with session.pl and link.pl> PROJECT=<project id>
#   KIT_OLD=<commit> KIT_OLD_VERSION=<x.y.z> KIT_NEW=<commit> bash qa/hub-story-runs-on-kit.sh <phase>…
# Phases:
#   E1          the new Story page shows the kit line (KIT_OLD_VERSION; the plan's 0.5.1 is an example, F2) and the
#               직접 수행 switch, off
#   kit:before  the new Story page says the kit version the Hub started on (KIT_OLD)
#   E7:after    a compatible 0.6.0 (KIT_NEW) was found: the line says 0.6.0, new sessions get it, the old kit stays servable
#   E8:after    an incompatible 0.6.0 (KIT_NEW) was found: refused with its reason, the Hub stays on KIT_OLD
set -u
BASE_URL="${BASE_URL:?set BASE_URL}"
QA_SESSIONS="${QA_SESSIONS:?set QA_SESSIONS}"
failed=0
B=$(mktemp -d) || exit 1
trap 'rm -rf "${B:?}"' EXIT
NEW_VERSION=0.6.0
# The Hub's reason for a kit whose final review template lost its `Status: … Accepted` line (D11), as the run script breaks it.
E8_REASON="최종 리뷰 틀(skills/story/assets/REVIEW.md)에 Accepted를 적는 Status: 줄이 없습니다."
pass() { echo "PASS $1: $2"; }
fail() { echo "FAIL $1: $2"; failed=1; }
# page <path>: the page as the PL sees it, in $B/body; its status in $CODE.
page() { CODE=$(curl -sS --max-time 15 -o "$B/body" -w '%{http_code}' -H "Host: hub.example.test" \
  -H "Cookie: pazmo_hub=$(cat "$QA_SESSIONS/session.pl")" "$BASE_URL$1") || CODE=ERR; }
# api <path>: the link API as the PL's Office calls it, in $B/body; its status in $CODE.
api() { CODE=$(curl -sS --max-time 15 -o "$B/body" -w '%{http_code}' -H "Host: hub.example.test" -H "X-Pazmo-Hub-Protocol: 3" \
  -H "Authorization: Bearer $(cat "$QA_SESSIONS/link.pl")" "$BASE_URL$1") || CODE=ERR; }
# kitlines: the text of each kit line (<p class="kitline …">) of the page in $B/body, one per line.
kitlines() { perl -0ne 'while (/<p class="kitline[^"]*">(.*?)<\/p>/sg) { my $t=$1; $t =~ s/<[^>]+>//g; $t =~ s/&#(\d+);/chr($1)/ge; print "$t\n" }' "$B/body"; }
# json <expression on `a`>: evaluates it on the JSON in $B/body.
json() { node -e 'const a=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const v=('"$1"');console.log(typeof v==="string"?v:JSON.stringify(v))' "$B/body" 2>/dev/null; }
# line_is <id> <exact text of a kit line that must be shown>
line_is() { if kitlines | grep -qxF -- "$2"; then pass "$1" "new Story page kit line \"$2\""
  else fail "$1" "new Story page kit lines are [$(kitlines | paste -sd'|' -)], expected a line \"$2\""; fi; }
# line_not <id> <text no kit line may contain>
line_not() { if kitlines | grep -qF -- "$2"; then fail "$1" "new Story page shows \"$(kitlines | grep -F -- "$2" | head -1)\""
  else pass "$1" "no kit line has \"$2\""; fi; }
# using <version>: the plan's "kit <version>(으)로 진행합니다" line (으로 after 0, 3, 6 read aloud; 로 otherwise).
using() { case "${1: -1}" in 0|3|6) echo "kit $1으로 진행합니다" ;; *) echo "kit $1로 진행합니다" ;; esac; }
# switch_of <label text>: the <label> whose text is that label, as "<input tag>" when it holds a checkbox switch.
switch_of() { perl -e 'my $l=shift; local $/; open my $f, "<", shift or exit; $_=<$f>; while (/<label>(<input[^>]*>)\s*(.*?)<\/label>/sg) { my ($i,$t)=($1,$2); $t =~ s/<[^>]+>//g; $t =~ s/^\s+|\s+$//g; if ($t eq $l && $i =~ /type="checkbox"/ && $i =~ /role="switch"/) { print "$i\n"; last } }' "$1" "$B/body"; }
new_story() { page "/projects/$PROJECT/new-story"; [ "$CODE" = 200 ] || { fail "$1" "/projects/<id>/new-story: status $CODE"; return 1; }; }
# current_is <id> <commit> <version>: GET /api/link/story/kit names the kit new sessions start on.
current_is() { api /api/link/story/kit; local got; got=$(json 'a.current&&a.current.version+" "+a.current.commit')
  if [ "$CODE" = 200 ] && [ "$got" = "$3 $2" ]; then pass "$1" "GET /api/link/story/kit current: $3 ${2:0:7}"
  else fail "$1" "GET /api/link/story/kit: status $CODE, current \"$got\", expected \"$3 $2\""; fi; }
# files_of <id> <commit> <status> [version]: GET /api/link/story/kit-files for that commit.
files_of() { api "/api/link/story/kit-files?commit=$2"; local got
  if [ "$CODE" != "$3" ]; then fail "$1" "kit-files ${2:0:7}: status $CODE, expected $3"; return; fi
  if [ "$3" != 200 ]; then pass "$1" "kit-files ${2:0:7}: $CODE $(json 'a.message||a.error')"; return; fi
  got=$(json '[a.version,a.commit,a.files.some(f=>f.path===".claude-plugin/plugin.json"),a.files.length].join("|")')
  if [ "${got%|*}" = "$4|$2|true" ]; then pass "$1" "kit-files ${2:0:7}: 200, version $4, ${got##*|} files"
  else fail "$1" "kit-files ${2:0:7}: \"$got\", expected version $4 with .claude-plugin/plugin.json"; fi; }

for phase in "$@"; do
  case "$phase" in
    E1)
      new_story E1 && { line_is E1 "$(using "$KIT_OLD_VERSION")"
        sw=$(switch_of "직접 수행")
        if [ -z "$sw" ]; then fail E1 "new Story page has no checkbox switch labelled \"직접 수행\""
        elif grep -q 'checked' <<<"$sw"; then fail E1 "the \"직접 수행\" switch is on by default: $sw"
        else pass E1 "new Story page switch \"직접 수행\", off: $sw"; fi; } ;;
    kit:before)
      new_story kit:before && line_is kit:before "$(using "$KIT_OLD_VERSION")"
      current_is kit:before "$KIT_OLD" "$KIT_OLD_VERSION" ;;
    E7:after)
      new_story E7 && { line_is E7 "kit $NEW_VERSION으로 진행합니다"; line_not E7 "맞지 않습니다"; line_not E7 "kit $KIT_OLD_VERSION"; }
      # The kit the next session starts on, and both accepted kits stay servable: a session keeps the kit it started on.
      current_is E7 "$KIT_NEW" "$NEW_VERSION"
      files_of E7 "$KIT_NEW" 200 "$NEW_VERSION"
      files_of E7 "$KIT_OLD" 200 "$KIT_OLD_VERSION" ;;
    E8:after)
      new_story E8 && { line_is E8 "kit $NEW_VERSION은 이 허브와 맞지 않습니다: $E8_REASON"; line_not E8 "kit $NEW_VERSION으로"
        line_is E8 "$(using "$KIT_OLD_VERSION")"; }
      # The Hub keeps running on the kit it had; the refused kit is never handed to an Office.
      current_is E8 "$KIT_OLD" "$KIT_OLD_VERSION"
      api /api/link/story/kit; local_got=$(json 'a.refusal&&a.refusal.version+" "+a.refusal.commit+" "+a.refusal.reason')
      if [ "$local_got" = "$NEW_VERSION $KIT_NEW $E8_REASON" ]; then pass E8 "GET /api/link/story/kit refusal: $NEW_VERSION ${KIT_NEW:0:7} \"$E8_REASON\""
      else fail E8 "GET /api/link/story/kit refusal: \"$local_got\""; fi
      files_of E8 "$KIT_NEW" 404
      files_of E8 "$KIT_OLD" 200 "$KIT_OLD_VERSION" ;;
    *) fail setup "unknown phase $phase" ;;
  esac
done
exit $failed
