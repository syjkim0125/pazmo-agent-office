#!/usr/bin/env bash
# QA checks for docs/stories/repo-add-while-office-runs.md, after a repo was added to the test member of a running
# container Office (qa/repo-add-while-office-runs.run.sh makes that state and calls this).
# Run: BASE_URL=<QA Hub> QA_JAR=<member's cookie jar> QA_LOG=<docker logs since the add> \
#        QA_LAUNCHD=<the data volume's team/launchd.log since the add> QA_REPO=<repo name> bash qa/repo-add-while-office-runs.sh
set -u
BASE_URL="${BASE_URL:?set BASE_URL}"
: "${QA_JAR:?set QA_JAR}" "${QA_LOG:?set QA_LOG}" "${QA_LAUNCHD:?set QA_LAUNCHD}" "${QA_REPO:?set QA_REPO}"
failed=0
pass() { echo "PASS $1: $2"; }
fail() { echo "FAIL $1: $2"; failed=1; }
# has_line <id> <file> <text that must appear> <where>
has_line() { local l; l=$(grep -F -m1 -- "$3" "$2" 2>/dev/null)
  if [ -n "$l" ]; then pass "$1" "$4: $(cut -c1-200 <<<"$l")"; else fail "$1" "$4: no \"$3\""; fi; }
# no_line <id> <file> <text that must not appear> <where>
no_line() { local l; l=$(grep -F -m1 -- "$3" "$2" 2>/dev/null)
  if [ -n "$l" ]; then fail "$1" "$4 shows: $(cut -c1-200 <<<"$l")"; else pass "$1" "$4: no \"$3\""; fi; }
# row <id> <row name> <word>: the member's /mac shows that row with that word (통과 or 아직), tags removed.
row() { local page; page=$(curl -sS --max-time 15 -b "$QA_JAR" "$BASE_URL/mac" | perl -0pe 's/<(style|script)\b.*?<\/\1>//gs; s/<[^>]+>//g')
  if grep -qF -- "$2$3" <<<"$page"; then pass "$1" "/mac: $2 $3"
  else fail "$1" "/mac: $2 is not $3 ($(grep -oE -- "$2[^ ]{0,8}" <<<"$page" | head -1))"; fi; }

for phase in "${@:-E1 E2}"; do for p in $phase; do case "$p" in
  E1)
    has_line E1 "$QA_LOG" "$QA_REPO: clone했습니다" "docker logs"
    no_line E1 "$QA_LOG" "팀 Office에 등록하지 못했습니다(TEAM_RUNNING)" "docker logs"
    row E1 "담당 레포 연결됨" 통과 ;;
  E2)
    # The registration of the clone, wherever the full sync that made it wrote (the keeper's start: docker logs; the
    # Office's own `mac restart`: launchd.log), and no TEAM_RUNNING in either.
    cat "$QA_LOG" "$QA_LAUNCHD" >"$QA_LOG.both" 2>/dev/null
    has_line E2 "$QA_LOG.both" "$QA_REPO: 팀 Office에 등록했습니다" "docker logs + launchd.log"
    no_line E2 "$QA_LOG.both" "TEAM_RUNNING" "docker logs + launchd.log"
    no_line E2 "$QA_LOG.both" "담당 repo 변경을 맞추지 못했습니다" "docker logs + launchd.log" ;;
  *) fail "$p" "unknown check" ;;
esac; done; done
exit $failed
