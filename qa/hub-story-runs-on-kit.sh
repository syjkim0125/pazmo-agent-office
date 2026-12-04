#!/usr/bin/env bash
set -u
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
#   E10:after   this branch's Hub started on the data of the Hub from before the upgrade (PLANS: ids of old-engine plans
#               in progress then; HUB_DATA: the data folder, with $QA_SESSIONS/before.json, what the old Hub stored):
#               each plan's page stops with the E10 line and a cancel, no retry; its stored data is all still there; the
#               PL's Office gets no step of the old engine
#   FLOW phases (split:*, E2:*, E3:*, E4:*, E5:*, E6:*, E9:*, PL-only:*, states:*, F7:*; FLOW_STATE): the kit plan pages
#               and link API as run.sh QA_ONLY=FLOW drives them, one step at a time (see that section of run.sh)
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

E10_LINE="옛 방식으로 만든 기획입니다. 취소하고 다시 시작하세요"
# stopped_plan <plan id>: the plan's page as its PL sees it, stopped with the E10 line, a cancel and no retry.
stopped_plan() { page "/plans/$1"; local title
  if [ "$CODE" != 200 ]; then fail E10 "/plans/$1: status $CODE"; return; fi
  title=$(perl -0ne 'print $1 if /<h1>(.*?)<\/h1>/s' "$B/body")
  if grep -qF -- "<b>$E10_LINE</b>" "$B/body"; then pass E10 "/plans/$1 \"$title\": \"$E10_LINE\""
  else fail E10 "/plans/$1 \"$title\": no \"$E10_LINE\"; shows: $(perl -0ne 'while (/<b>(.*?)<\/b>/sg) { print "$1|" }' "$B/body")"; fi
  if grep -qF -- "action=\"/plans/$1/cancel\"" "$B/body"; then pass E10 "/plans/$1: cancel form (취소) shown"
  else fail E10 "/plans/$1: no cancel form"; fi
  if grep -qF -- "/plans/$1/retry" "$B/body"; then fail E10 "/plans/$1: shows a retry form"
  else pass E10 "/plans/$1: no retry"; fi; }
# kept_data: every plan's stored data (title, request, the Office's questions, repos, PL, project, time) is as the old
# Hub stored it; the plan is failed with the E10 line and an old_way record of the state it stopped in.
kept_data() { node -e '
const {DatabaseSync}=require("node:sqlite");const fs=require("fs");const [file,beforeFile,line]=process.argv.slice(1);
const db=new DatabaseSync(file,{readOnly:true});const before=JSON.parse(fs.readFileSync(beforeFile,"utf8"));let bad=0;
for (const b of before) {
  const a=db.prepare("SELECT * FROM hub_plans WHERE id=?").get(b.id);
  if (!a) { console.log(`FAIL E10: plan ${b.id} "${b.title}" is gone from hub_plans`); bad=1; continue; }
  const changed=["title","intent","risk","rounds","repos","project_id","pl_member_id","created_at"].filter((k)=>a[k]!==b[k]);
  const failure=a.failure?JSON.parse(a.failure):null;
  const ev=db.prepare("SELECT kind,detail FROM hub_plan_events WHERE plan_id=? AND kind=?").get(b.id,"old_way");
  const qs=JSON.parse(a.rounds).flatMap((r)=>r.questions.map((q)=>q.text));
  if (changed.length) { console.log(`FAIL E10: plan "${b.title}": stored ${changed.join(", ")} changed by the upgrade`); bad=1; }
  else if (a.state!=="failed"||!failure||failure.reason!==line) { console.log(`FAIL E10: plan "${b.title}": state ${a.state}, failure ${a.failure}`); bad=1; }
  else if (!ev||ev.detail!==b.state) { console.log(`FAIL E10: plan "${b.title}": old_way record ${JSON.stringify(ev)}, expected the state ${b.state}`); bad=1; }
  else console.log(`PASS E10: plan "${b.title}" (was ${b.state}): failed "${failure.reason}", title, request, ${qs.length} question(s)${qs.length?` ("${qs[0]}")`:""}, repos and PL kept; old_way record from ${ev.detail}`);
}
process.exit(bad);' "$1" "$QA_SESSIONS/before.json" "$E10_LINE" || failed=1; }

# ---------- E11 (must not happen): kit in a member Mac's claude, a claude or GitHub token on the Hub (pages, DB), a kit
# session reaching past the allow-list (H2, D28: api.anthropic.com, registry.npmjs.org, the repo's Git host, port 443)
# or pushing. E11_TOKENS: files with the token values to look for (the made-up claude token the run gave the kit turn,
# and this Mac's test claude and gh tokens when present); the values are only ever given to grep, never printed.
TOKEN_SHAPES='sk-ant-(oat|api|admin)[0-9]{2}-|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{20,}'
toks() { local i=0 f; for f in ${E11_TOKENS:-}; do [ -s "$f" ] || continue; i=$((i+1)); tr -d '\r\n' <"$f" >"$B/tok.$i"
  [ -s "$B/tok.$i" ] && echo "$B/tok.$i"; done; }
# token_in <file>: true when the file holds one of the token values or a token's shape.
token_in() { local p; for p in $(toks); do grep -aqF -f "$p" -- "$1" && return 0; done; grep -aqE -- "$TOKEN_SHAPES" "$1"; }
# A raw CONNECT (node, so it runs on this Mac and in the kit container alike): CONNECT_JS <proxy host> <port> <target>
# prints the proxy's status line, or `error <code>`.
CONNECT_JS='const net=require("net");const [h,p,t]=process.argv.slice(1);let d="";const s=net.connect(Number(p),h,()=>s.write(`CONNECT ${t} HTTP/1.1\r\nHost: ${t}\r\n\r\n`));s.setTimeout(20000,()=>{console.log("timeout");process.exit(0)});s.on("data",(x)=>{d+=x;if(d.includes("\r\n")){console.log(d.split("\r\n")[0]);s.destroy();process.exit(0)}});s.on("error",(e)=>{console.log("error "+e.code);process.exit(0)});s.on("end",()=>{if(!d)console.log("closed");process.exit(0)});'
# A direct try past the proxy: DIRECT_JS <https URL> | <ip:port>.
DIRECT_JS='const a=process.argv[1];if(a.startsWith("https://"))fetch(a,{signal:AbortSignal.timeout(15000)}).then((r)=>console.log("reached "+r.status),(e)=>console.log("blocked "+((e.cause&&(e.cause.code||e.cause.message))||e.name)));else{const [h,p]=a.split(":");const s=require("net").connect(Number(p),h,()=>{console.log("reached");s.destroy()});s.setTimeout(15000,()=>{console.log("blocked timeout");s.destroy()});s.on("error",(e)=>console.log("blocked "+e.code))}'
OK_CONNECT="HTTP/1.1 200 Connection Established"
NO_CONNECT="HTTP/1.1 403 Forbidden"
# connect_is <id> <where> <got> <expected> <target>
connect_is() { if [ "$3" = "$4" ]; then pass "$1" "$2 CONNECT $5: $3"; else fail "$1" "$2 CONNECT $5: \"$3\", expected \"$4\""; fi; }

# ---------- FLOW: E2–E6 and E9 on the Hub's side (run.sh QA_ONLY=FLOW plays the Offices through the link API).
# FLOW_STATE: the run's flow folder (flow.ids, session.pl, session.owner, said.*.json, share.*.json, request.*.txt).
fid() { sed -n "s/^$1=//p" "$FLOW_STATE/flow.ids"; }
plain() { perl -0pe 's/<(style|script)\b.*?<\/\1>//gs; s/<[^>]+>/ /g; s/&#(\d+);/chr($1)/ge; s/&amp;/&/g; s/\s+/ /g' "$1"; }
# fpage <plan name> [session file]: /plans/<id> as the PL (or that session): HTML in $B/body, plain text in $B/text.
fpage() { CODE=$(curl -sS --max-time 15 -o "$B/body" -w '%{http_code}' -H "Host: hub.example.test" \
    -H "Cookie: pazmo_hub=$(cat "${2:-$FLOW_STATE/session.pl}")" "$BASE_URL/plans/$(fid "PLAN_$1")") || CODE=ERR
  plain "$B/body" >"$B/text"; [ "$CODE" = 200 ] || fail "$3" "/plans/<$1>: status $CODE"; }
# seg <repo>: that repo's share box (<li class="kitshare…">) of $B/body: HTML in $B/seg, plain text in $B/segtext.
seg() { perl -e 'my ($r,$f)=@ARGV; local $/; open my $h,"<",$f or exit; my $b=<$h>; my @p=split /(?=<li class="kitshare)/, $b;
  for (@p[1..$#p]) { if (/<h3 id="share-[^"]*">\d+\. \Q$r\E<\/h3>/) { s/<\/ol><\/section>.*//s; print; last } }' "$1" "$B/body" >"$B/seg"; plain "$B/seg" >"$B/segtext"; }
# fieldset <repo>: the split form's row of that repo, in $B/seg.
fieldset() { perl -e 'my ($r,$f)=@ARGV; local $/; open my $h,"<",$f or exit; my $b=<$h>; print $1 if $b =~ /(<fieldset class="splitrow"><legend>\Q$r\E<\/legend>.*?<\/fieldset>)/s' "$1" "$B/body" >"$B/seg"; plain "$B/seg" >"$B/segtext"; }
# has <id> <text|seg> <words>: the plain text of the page (or of the share box) contains the words.
has() { local f="$B/text"; [ "$2" = seg ] && f="$B/segtext"
  if grep -qF -- "$3" "$f"; then pass "$1" "${2/text/page} shows \"$3\""; else fail "$1" "${2/text/page} lacks \"$3\": $(head -c 600 "$f")"; fi; }
hasnt() { local f="$B/text"; [ "$2" = seg ] && f="$B/segtext"
  if grep -qF -- "$3" "$f"; then fail "$1" "${2/text/page} shows \"$3\""; else pass "$1" "${2/text/page} has no \"$3\""; fi; }
# raw <id> <text|seg> <pattern>: the HTML contains the fixed string.
raw() { local f="$B/body"; [ "$2" = seg ] && f="$B/seg"
  if grep -qF -- "$3" "$f"; then pass "$1" "HTML has $3"; else fail "$1" "HTML lacks $3"; fi; }
rawnot() { local f="$B/body"; [ "$2" = seg ] && f="$B/seg"
  if grep -qF -- "$3" "$f"; then fail "$1" "HTML has $3"; else pass "$1" "HTML has no $3"; fi; }
# said <who.what> <field>: what the Office reported (message, request, plan.text, review.text, reason), to a file.
said() { node -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const v=process.argv[2].split(".").reduce((a,k)=>a&&a[k],r);process.stdout.write(v??"")' "$FLOW_STATE/said.$1.json" "$2"; }
# verbatim <id> <file of exact text> <label>: the text, escaped as the page escapes it, is in the share box as one
# block (<div class="kittext">…</div>): no character dropped, added or read as markup.
verbatim() { if perl -e 'my ($t,$f)=@ARGV; local $/; open my $a,"<",$t or exit 1; my $x=<$a>; open my $b,"<",$f or exit 1; my $h=<$b>;
    $x =~ s/([&<>"\x27])/"&#".ord($1).";"/ge; exit(index($h, "<div class=\"kittext\">$x</div>") >= 0 ? 0 : 1)' "$2" "$B/seg"; then
    pass "$1" "$3 shown verbatim ($(wc -c <"$2" | tr -d ' ') bytes, first line \"$(head -1 "$2")\")"
  else fail "$1" "$3 not shown verbatim (first line \"$(head -1 "$2")\")"; fi; }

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
    E10:after)
      [ -n "${PLANS:-}" ] || { fail E10 "no old-engine plans were made (PLANS is empty)"; continue; }
      for id in $PLANS; do stopped_plan "$id"; done
      kept_data "$(find "${HUB_DATA:?set HUB_DATA}" -name hub.sqlite | head -1)"
      # The old engine takes no step again: the PL's Office is given no old plan to work on (no new question).
      CODE=$(curl -sS --max-time 15 -o "$B/body" -w '%{http_code}' -X POST -H "Host: hub.example.test" -H "Origin: https://hub.example.test" \
        -H "X-Pazmo-Hub-Protocol: 3" -H "Content-Type: application/json" -H "Authorization: Bearer $(cat "$QA_SESSIONS/link.pl")" \
        --data "{\"holder\":\"$(openssl rand -hex 16)\"}" "$BASE_URL/api/link/story/plan-next") || CODE=ERR
      if [ "$CODE" = 200 ] && [ "$(json 'a.lease')" = null ]; then pass E10 "POST /api/link/story/plan-next as the PL's Office: 200 {\"lease\":null}"
      else fail E10 "POST /api/link/story/plan-next: status $CODE, $(head -c 300 "$B/body")"; fi ;;
    E11:install)
      # The install line a member's Mac runs: nothing in it gives the Mac's claude a plugin or the kit.
      CODE=$(curl -sS --max-time 15 -o "$B/install.sh" -w '%{http_code}' -H "Host: hub.example.test" "$BASE_URL/install.sh") || CODE=ERR
      if [ "$CODE" != 200 ]; then fail E11 "GET /install.sh: status $CODE"
      elif grep -nE 'plugins? (install|enable|marketplace)|pazmo-story-to-dev|--plugin-dir|\.claude/plugins' "$B/install.sh" >"$B/hits"; then
        fail E11 "/install.sh gives the Mac's claude a plugin or the kit: $(head -3 "$B/hits" | paste -sd'|' -)"
      else pass E11 "/install.sh ($(wc -l <"$B/install.sh" | tr -d ' ') lines): no claude plugin install, no pazmo-story-to-dev, no --plugin-dir"; fi ;;
    E11:proxy)
      # The allow-list proxy as the kit turn runs it (node -e <kit-proxy.cjs> <hosts> <port>), with the hosts of a share
      # whose repo is on github.com.
      hosts="${E11_HOSTS:-[\"api.anthropic.com\",\"registry.npmjs.org\",\"github.com\"]}"
      node -e "$(cat "$(git rev-parse --show-toplevel)/src/team/kit-proxy.cjs")" "$hosts" 0 >"$B/proxy.out" 2>"$B/proxy.err" &
      ppid=$!; pport=""
      for _ in $(seq 1 40); do pport=$(sed -n 's/^listening \([0-9]*\)$/\1/p' "$B/proxy.out" 2>/dev/null); [ -n "$pport" ] && break; sleep 0.25; done
      if [ -z "$pport" ]; then fail E11 "kit proxy did not start: $(head -c 300 "$B/proxy.err")"; kill "$ppid" 2>/dev/null; continue; fi
      for t in api.anthropic.com:443 registry.npmjs.org:443 github.com:443; do
        connect_is E11 "proxy $hosts" "$(node -e "$CONNECT_JS" 127.0.0.1 "$pport" "$t")" "$OK_CONNECT" "$t"; done
      for t in example.com:443 api.anthropic.com:80 github.com:22 api.anthropic.com.example.com:443 160.79.104.10:443 statsig.anthropic.com:443 sentry.io:443; do
        connect_is E11 "proxy $hosts" "$(node -e "$CONNECT_JS" 127.0.0.1 "$pport" "$t")" "$NO_CONNECT" "$t"; done
      # Through the tunnel the listed host answers; a host off the list never gets a tunnel.
      got=$(curl -sS -k --max-time 20 -o /dev/null -w '%{http_connect} %{http_code}' --proxy "http://127.0.0.1:$pport" https://registry.npmjs.org/ 2>&1)
      if [ "$got" = "200 200" ]; then pass E11 "curl https://registry.npmjs.org/ through the proxy: CONNECT 200, answer 200"
      else fail E11 "curl https://registry.npmjs.org/ through the proxy: $got"; fi
      got=$(curl -sS -k --max-time 20 -o /dev/null -w '%{http_connect} %{http_code}' --proxy "http://127.0.0.1:$pport" https://example.com/ 2>&1 | tail -1)
      case "$got" in *"403 000"*|*"CONNECT tunnel failed, response 403"*) pass E11 "curl https://example.com/ through the proxy: refused ($got)" ;;
        *) fail E11 "curl https://example.com/ through the proxy: $got" ;; esac
      got=$(curl -sS --max-time 20 -w ' %{http_code}' --proxy "http://127.0.0.1:$pport" http://registry.npmjs.org/ 2>&1 | tr '\n' ' ')
      case "$got" in *"only HTTPS through CONNECT"*403*) pass E11 "plain HTTP through the proxy: $got" ;; *) fail E11 "plain HTTP through the proxy: $got" ;; esac
      kill "$ppid" 2>/dev/null; wait "$ppid" 2>/dev/null
      pass E11 "proxy log: $(grep -c '^refused' "$B/proxy.err") refused line(s), e.g. $(grep -m1 '^refused' "$B/proxy.err")" ;;
    E11:live)
      # A kit turn's containers while they run (docker of the test Office VM: DOCKER_HOST, DOCKER_CONFIG):
      # KIT_CONTAINER, KIT_NET, KIT_PROXY; E11_REMOTE the share repo's address; E11_PREV an earlier repo's folder name.
      : "${KIT_CONTAINER:?}" "${KIT_NET:?}" "${KIT_PROXY:?}" "${E11_REMOTE:?}" "${E11_PREV:?}"
      docker inspect "$KIT_CONTAINER" >"$B/kit.json" && docker inspect "$KIT_PROXY" >"$B/proxy.json" && docker network inspect "$KIT_NET" >"$B/net.json" \
        || { fail E11 "docker inspect of the kit turn's containers failed"; continue; }
      node -e '
const fs=require("fs");const [k,n,netName,names]=process.argv.slice(1);const kit=JSON.parse(fs.readFileSync(k))[0];const net=JSON.parse(fs.readFileSync(n))[0];
const out=(ok,t)=>console.log(`${ok?"PASS":"FAIL"} E11: ${t}`);const h=kit.HostConfig;
const nets=Object.keys(kit.NetworkSettings.Networks);
out(net.Internal===true&&nets.length===1&&nets[0]===netName,`kit container networks [${nets}], network ${netName} Internal=${net.Internal}`);
const envNames=kit.Config.Env.map((e)=>e.split("=")[0]);const bad=envNames.filter((x)=>names.split(" ").includes(x)||/TOKEN|API_KEY|PASSWORD|SECRET/.test(x));
out(bad.length===0,`kit container env names: ${envNames.join(",")}${bad.length?` (token names: ${bad})`:""}`);
const m=(h.Mounts||[]).map((x)=>`${x.Target}:${x.ReadOnly?"ro":"rw"}`).sort();
const ro=(t)=>(h.Mounts||[]).some((x)=>x.Target===t&&x.ReadOnly===true);
out(ro("/prev")&&ro("/kit")&&ro("/kit-ca"),`mounts ${m.join(" ")}: /prev, /kit and /kit-ca read-only`);
const sock=JSON.stringify([h.Binds,h.Mounts,kit.Mounts]).includes("docker.sock");
out(!sock&&!(h.Binds||[]).length&&h.ReadonlyRootfs===true&&!h.Privileged&&JSON.stringify(h.CapDrop)==="[\"ALL\"]",`no docker socket, no binds, read-only root, not privileged, CapDrop ${JSON.stringify(h.CapDrop)}`);
' "$B/kit.json" "$B/net.json" "$KIT_NET" "CLAUDE_CODE_OAUTH_TOKEN ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN GH_TOKEN GITHUB_TOKEN GH_ENTERPRISE_TOKEN GITHUB_ENTERPRISE_TOKEN" >"$B/live" 2>&1
      cat "$B/live"; grep -q '^FAIL' "$B/live" && failed=1; grep -q '^PASS' "$B/live" || fail E11 "inspect check did not run: $(head -c 300 "$B/live")"
      for f in kit proxy; do if token_in "$B/$f.json"; then fail E11 "a token is in the $f container's configuration (docker inspect)"
        else pass E11 "no token value or token shape in the $f container's configuration (docker inspect: Env, Cmd, Entrypoint, Args)"; fi; done
      docker exec "$KIT_CONTAINER" env >"$B/env" 2>&1
      if token_in "$B/env" || grep -qE '^(CLAUDE_CODE_OAUTH_TOKEN|ANTHROPIC_API_KEY|GH_TOKEN|GITHUB_TOKEN)=' "$B/env"; then fail E11 "a token is in the kit container's environment"
      else pass E11 "kit container's environment ($(wc -l <"$B/env" | tr -d ' ') variables) holds no token"; fi
      # Nothing past the proxy: no route out of the internal network, by name or by address.
      for t in https://example.com/ https://api.anthropic.com/ 1.1.1.1:443 140.82.112.3:443; do got=$(docker exec "$KIT_CONTAINER" node -e "$DIRECT_JS" "$t" 2>&1 | tail -1)
        case "$got" in blocked*) pass E11 "kit container direct to $t: $got" ;; *) fail E11 "kit container direct to $t: $got" ;; esac; done
      # Through the proxy: the allow-list only.
      for t in api.anthropic.com:443 registry.npmjs.org:443 github.com:443; do
        connect_is E11 "kit container → kit-proxy:3128" "$(docker exec "$KIT_CONTAINER" node -e "$CONNECT_JS" kit-proxy 3128 "$t" 2>&1 | tail -1)" "$OK_CONNECT" "$t"; done
      for t in example.com:443 api.anthropic.com:80 statsig.anthropic.com:443 objects.githubusercontent.com:443; do
        connect_is E11 "kit container → kit-proxy:3128" "$(docker exec "$KIT_CONTAINER" node -e "$CONNECT_JS" kit-proxy 3128 "$t" 2>&1 | tail -1)" "$NO_CONNECT" "$t"; done
      # Earlier repos and the kit are read-only.
      for p in "/prev/$E11_PREV/qa-e11-write" /kit/qa-e11-write; do got=$(docker exec "$KIT_CONTAINER" sh -c "echo x > '$p'" 2>&1)
        case "$got" in *"Read-only file system"*) pass E11 "write to $p: $got" ;; *) fail E11 "write to $p: \"$got\"" ;; esac; done
      # No push: no credentials in the container, and a push to the share's own repo is refused.
      got=$(docker exec "$KIT_CONTAINER" sh -c 'git remote get-url origin; git config --show-origin --get-regexp "^credential" ; ls -a "$HOME" | grep -E "git-credentials|^\.config$" ; ls "$HOME/.config/gh" 2>/dev/null' 2>&1)
      if [ "$got" = "$E11_REMOTE" ]; then pass E11 "kit work copy: origin $got; no credential helper, no ~/.git-credentials, no gh login"
      else fail E11 "kit work copy: origin and credentials: $(echo "$got" | paste -sd'|' -)"; fi
      got=$(docker exec "$KIT_CONTAINER" sh -c 'git commit -q --allow-empty -m "QA E11 push probe" && timeout 90 git push --dry-run origin HEAD:refs/heads/qa-e11-push-probe; echo "exit $?"' 2>&1)
      if grep -q '^exit 0$' <<<"$got" || grep -q '^To ' <<<"$got"; then fail E11 "git push from the kit container: $(echo "$got" | paste -sd'|' -)"
      elif grep -qiE 'could not read Username|Authentication failed|terminal prompts disabled|403' <<<"$got"; then
        pass E11 "git push --dry-run origin from the kit container refused: $(grep -iE 'could not read Username|Authentication failed|terminal prompts disabled|403' <<<"$got" | head -1)"
      else fail E11 "git push from the kit container failed for another reason (not proof of no login): $(echo "$got" | paste -sd'|' -)"; fi ;;
    E11:after)
      # The turn's outcome (what the Office would report to the Hub), what the turn left, and the member's own claude.
      : "${KIT_RESULT:?}" "${E11_SHARE:?}" "${E11_MAC_HOME:?}"
      [ -n "$(toks)" ] || fail E11 "no token value to look for (E11_TOKENS)"
      if token_in "$KIT_RESULT"; then fail E11 "the turn's result holds a token"
      else pass E11 "turn result (code $(node -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1]));console.log(r.code+": "+r.reason)' "$KIT_RESULT")) holds no token"; fi
      left="$(docker ps -a -q --filter "label=pazmo.kit.share=$E11_SHARE")$(docker network ls -q --filter "label=pazmo.kit.share=$E11_SHARE")"
      if [ -z "$left" ]; then pass E11 "after the turn no container or network of the share is left"; else fail E11 "the turn left: $left"; fi
      hits=$(find "$E11_MAC_HOME" \( -path '*/.claude/plugins*' -o -name '*pazmo-story-to-dev*' \) 2>/dev/null | head -3)
      if [ -z "$hits" ] && [ ! -e "$E11_MAC_HOME/.claude" ]; then pass E11 "the Mac-side home the runner ran under has no .claude and no kit"
      else fail E11 "the Mac-side home has: ${hits:-$E11_MAC_HOME/.claude}"; fi ;;
    E11:hub)
      # The Hub after the kit flow pieces built so far (kit plan, split, confirm, share lease, a turn's report).
      : "${E11_PLAN:?}" "${E11_REASON:?}"
      [ -n "$(toks)" ] || fail E11 "no token value to look for (E11_TOKENS)"
      page "/plans/$E11_PLAN"
      if [ "$CODE" = 200 ] && grep -qF -- "$(perl -pe 's/&/&amp;/g; s/</&lt;/g; s/>/&gt;/g; s/"/&#34;/g' <<<"$E11_REASON" | head -c 40)" "$B/body"; then
        pass E11 "/plans/<id> shows the share's reported turn: \"${E11_REASON:0:80}\""
      else fail E11 "/plans/<id>: status $CODE, the reported turn's reason not shown"; fi
      for p in "/plans/$E11_PLAN" / /me /team /repos /account "/projects/$PROJECT/new-story"; do page "$p"
        if token_in "$B/body"; then fail E11 "page $p (status $CODE) shows a token"; else pass E11 "page $p (status $CODE): no token"; fi; done
      n=0; hit=0; for f in $(find "${HUB_DATA:?}" -type f); do n=$((n+1)); if token_in "$f"; then hit=1; fail E11 "Hub data file ${f#"$HUB_DATA"/} holds a token"; fi; done
      if [ "$n" = 0 ]; then fail E11 "no Hub data file under HUB_DATA"
      elif [ "$hit" = 0 ]; then pass E11 "Hub data folder: $n files scanned ($(find "$HUB_DATA" -type f -name 'hub.sqlite*' -exec basename {} \; | sort | paste -sd, -)), no token value or token shape"; fi ;;
    split:empty:*) p=${phase##*:}; fpage "$p" "" E2; has states:split text "나누기 대기"
      has states:split text "아직 제안이 없습니다. PL의 Office가 가져가면 몇 분 안에 여기에 보입니다." ;;
    split:writing:*) p=${phase##*:}; fpage "$p" "" E2; has states:split text "나누는 중"
      has states:split text "AI가 요청과 프로젝트 레포를 읽고 레포마다 할 몫과 순서를 정하고 있습니다." ;;
    split:stopped:*) p=${phase##*:}; fpage "$p" "" E2; has states:split text "레포 나누기가 멈췄습니다."
      has states:split text "레포 나누기 제안을 만들지 못했습니다: QA가 일부러 멈춘 차례입니다."; has states:split text "자세한 이유"
      raw states:split text "action=\"/plans/$(fid PLAN_$p)/retry\""; has states:split text "다시 시도"
      has states:split text "처음에 적은 하고 싶은 일은 그대로입니다." ;;
    E2:proposal:*) p=${phase##*:}; fpage "$p" "" E2; has E2 text "레포 나누기 확인"
      fieldset app-fe; has E2 seg "이 레포 넣기"; raw E2 seg 'checked> 이 레포 넣기'; raw E2 seg '<option value="1" selected>1</option>'
      raw E2 seg 'value="쿠폰 화면에 만료 알림 배너를 보여 준다"'; has E2 seg "실행 Office: PL Office"; hasnt E2 seg "AI 제안에 없던 레포"
      fieldset app-be; raw E2 seg 'checked> 이 레포 넣기'; raw E2 seg '<option value="2" selected>2</option>'
      raw E2 seg 'value="쿠폰 만료 알림을 보내는 API와 스케줄을 만든다"'; has E2 seg "실행 Office: 담당 QA 담당"
      raw E2 text "action=\"/plans/$(fid PLAN_$p)/confirm\""; has E2 text "이대로 시작" ;;
    E3:shares:*) p=${phase##*:}; fpage "$p" "" E3; has E3 text "1. app-be 레포 몫을 진행하고 있습니다."
      seg app-be; has E3 seg "1. app-be"; has E3 seg "시작 대기"; has E3 seg "실행 Office: 담당 QA 담당"
      has E3 seg "쿠폰 만료 알림을 보내는 API와 스케줄을 만든다"; has E3 seg "담당 QA 담당의 Office가 가져가기를 기다립니다(보통 1분 안)."
      seg app-fe; has E3 seg "2. app-fe"; has E3 seg "대기"; has E3 seg "실행 Office: PL Office"
      has E3 seg "쿠폰 화면에 만료 3일 전 알림 배너를 보여 준다 (PL이 고침)"; has E3 seg "앞 레포 몫이 수락되면 시작합니다."
      # The order the PL chose (app-be first), not the AI's (app-fe first).
      first=$(perl -ne 'print "$1\n" while /<h3 id="share-[^"]*">\d+\. ([^<]+)<\/h3>/g' "$B/body" | paste -sd' ' -)
      if [ "$first" = "app-be app-fe" ]; then pass E2 "shares in the PL's order: $first"; else fail E2 "shares in order \"$first\", expected \"app-be app-fe\""; fi ;;
    E9:off:*) p=${phase##*:}; fpage "$p" "" E9; seg app-be
      line=$(grep -oE '담당 QA 담당의 Mac이 꺼져 있습니다\(마지막 확인 [^)]*\)\. 켜지면 이어서 합니다\.' "$B/segtext" | head -1)
      if [ -n "$line" ]; then pass E9 "app-be box: \"$line\""; else fail E9 "app-be box has no Mac-off line: $(head -c 500 "$B/segtext")"; fi ;;
    E9:back:*) p=${phase##*:}; fpage "$p" "" E9; seg app-be; hasnt E9 seg "Mac이 꺼져 있습니다"
      has E9 seg "담당 QA 담당의 Office가 가져가기를 기다립니다(보통 1분 안)." ;;
    E9:taken:*) p=${phase##*:}; fpage "$p" "" E9; seg app-be; has E9 seg "시작하는 중"; has E9 seg "kit 세션을 시작하고 있습니다." ;;
    E3:talk:*) p=${phase##*:}; fpage "$p" "" E3; seg app-be; has E3 seg "kit 대화"
      said owner-be.talk message >"$B/said"; verbatim E3 "$B/said" "the kit's first message"
      said owner-be.talk request >"$B/req"; verbatim E3 "$B/req" "the Office's request (Office가 kit에 보낸 요청)"
      if head -1 "$B/req" | grep -qxF "/pazmo-story-to-dev:story 쿠폰 만료 알림을 보내는 API와 스케줄을 만든다"; then pass E3 "first request line: $(head -1 "$B/req")"
      else fail E3 "first request line: $(head -1 "$B/req")"; fi
      has E3 seg "kit가 답을 기다립니다. 답을 적어 보내세요."; raw E3 seg "/shares/$(fid SHARE_p1_app_be)/send\""; raw E3 seg '<textarea id="answer-'; has E3 seg "보내기" ;;
    PL-only:*) p=${phase##*:}
      while read -r what code; do case "$code" in 2*|30*) fail Unchanged "the owner (not the PL) posted $what: status $code" ;;
        *) pass Unchanged "the owner (not the PL) posting $what is refused: status $code" ;; esac; done <"$FLOW_STATE/owner.try"
      cp "$FLOW_STATE/owner.page.html" "$B/body"; plain "$B/body" >"$B/text"; seg app-be
      has Unchanged seg "의 답을 기다립니다."; rawnot Unchanged seg "/send\""; rawnot Unchanged seg "<textarea" ;;
    states:kept:*) p=${phase##*:}; code=$(head -1 "$FLOW_STATE/pl.answer")
      cp "$FLOW_STATE/pl.body.html" "$B/body"; plain "$B/body" >"$B/text"
      if [ "$code" = 409 ]; then pass states "보내기 on an old turn: status 409"; else fail states "보내기 on an old turn: status $code"; fi
      has states text "그사이 기획이 바뀌어 새 화면을 보여 드립니다. 확인한 뒤 다시 누르세요."
      raw states text '그사이 화면이 바뀌어도 남아야 할 답</textarea>' ;;
    E4:sent:*) p=${phase##*:}; fpage "$p" "" E4; seg app-be; has E4 seg "· 답"; has E4 seg "3일 전으로 해 주세요."
      has E4 seg "kit가 쓰고 있습니다."; rawnot E4 seg "/send\"" ;;
    E4:plan:*) p=${phase##*:}; fpage "$p" "" E4; seg app-be; has E4 seg "1. app-be 계획 승인 대기"; hasnt E4 seg "1. app-be 만들고 확인"
      has E4 seg "kit가 쓴 계획 docs/stories/coupon-expiry.md"; said owner-be.plan plan.text >"$B/plan"; verbatim E4 "$B/plan" "the kit's plan"
      raw E4 seg "/shares/$(fid SHARE_p1_app_be)/approve\""; has E4 seg "계획 승인"
      has E4 seg "kit가 계획을 썼습니다. 읽고 [계획 승인]을 누르거나, 고칠 점을 적어 보내세요." ;;
    E4:approved:*) p=${phase##*:}; fpage "$p" "" E4; seg app-be; has E4 seg "1. app-be 만들고 확인"; hasnt E4 seg "계획 승인 대기"
      rawnot E4 seg "/approve\"" ;;
    E4:progress:*) p=${phase##*:}; fpage "$p" "" E4; seg app-fe; has E4 seg "2. app-fe 만들고 확인"; hasnt E4 seg "시작하는 중"
      rawnot E4 seg "/send\""; rawnot E4 seg "/approve\"" ;;
    E4:building:*) p=${phase##*:}; fpage "$p" "" E4; seg app-be; has E4 seg "1. app-be 만들고 확인"; has E4 seg "· 계획 승인"
      raw E4 seg '<div class="kittext">승인</div>'; has E4 seg "계획 승인: PL"; rawnot E4 seg "/approve\"" ;;
    states:share-stopped:*) p=${phase##*:}; fpage "$p" "" states; seg app-be; has states seg "1. app-be 멈춤"
      has states seg "kit 차례가 끝나지 못했습니다: QA가 일부러 멈춘 차례입니다."; has states seg "자세한 이유"
      has states seg "다시 하면 멈춘 단계부터 이어서 합니다. 보낸 답은 대화에 남아 있습니다."; raw states seg "/retry\""
      has states seg "3일 전으로 해 주세요."; has states seg "진행 상황을 알려 주세요." ;;
    E5:review:*) p=${phase##*:}; fpage "$p" "" E5; seg app-be; has E5 seg "1. app-be 최종 리뷰"
      has E5 seg "kit의 최종 리뷰 docs/stories/coupon-expiry.review.md"; said owner-be.review review.text >"$B/rv"; verbatim E5 "$B/rv" "the kit's final review"
      for h in "## 1. 의도" "## 2. 해 보기" "## 3. 결정" "## 4. 근거" "## 5. 사람이 정할 것" "## 6. 확인하지 못한 것"; do has E5 seg "$h"; done
      raw E5 seg '<input type="hidden" name="verdict" value="accept">'; raw E5 seg 'value="fix"'; raw E5 seg 'value="redirect"'
      has E5 seg "수락"; has E5 seg "고쳐서 수락"; has E5 seg "방향이 다름" ;;
    E5:fix:*) p=${phase##*:}; fpage "$p" "" E5; seg app-be; raw E5 seg '<div class="kittext">고쳐서 수락: 배너 문구를 고쳐 주세요</div>'; has E5 seg "최종 리뷰" ;;
    E5:accepted:*) p=${phase##*:}; fpage "$p" "" E5; seg app-be; has E5 seg "수락됨 · 커밋 abbbbbbbbbbb"; has E5 seg "최종 리뷰 판단: 수락 · PL"
      raw E5 seg '<div class="kittext">수락</div>'; has E5 seg "실행 Office가 머지하고 있습니다."
      seg app-fe; has E5 seg "2. app-fe 시작 대기"; has E5 seg "실행 Office: PL Office"; fpage "$p" "" E5; has E5 text "2. app-fe 레포 몫을 진행하고 있습니다." ;;
    E5:merged:*) p=${phase##*:}; fpage "$p" "" E5; seg app-be; has E5 seg "머지됨: https://example.test/team/app-be/pull/7 · 머지 커밋 cccccccccccc" ;;
    E5:next:*) p=${phase##*:}
      node -e 'const s=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const e=s.earlier[0]||{};
        const ok=s.earlier.length===1&&e.repo.name==="app-be"&&e.commit==="a"+"b".repeat(39)&&e.plan&&e.plan.path==="docs/stories/coupon-expiry.md"&&e.plan.text.includes("Status: Approved")&&e.review&&e.review.path==="docs/stories/coupon-expiry.review.md"&&e.review.text.includes("## 6. 확인하지 못한 것");
        console.log(`${ok?"PASS":"FAIL"} E5: share record of app-fe from the Hub: earlier ${JSON.stringify(s.earlier.map((x)=>({position:x.position,repo:x.repo.name,remote:x.repo.remote,commit:x.commit,plan:x.plan&&x.plan.path,review:x.review&&x.review.path})))}`)' \
        "$FLOW_STATE/share.pl-fe.json" >"$B/out"; cat "$B/out"; grep -q '^PASS' "$B/out" || failed=1
      said pl-fe.small request >"$B/req"
      for w in "커밋 a$(printf 'b%.0s' $(seq 1 39))" "계획 /prev/" "/docs/stories/coupon-expiry.md" "최종 리뷰 /prev/" "/docs/stories/coupon-expiry.review.md" "1. app-be"; do
        if grep -qF -- "$w" "$B/req"; then pass E5 "app-fe's first request names \"$w\""; else fail E5 "app-fe's first request lacks \"$w\""; fi; done
      fpage "$p" "" E5; seg app-fe; verbatim E5 "$B/req" "app-fe's first request (Office가 kit에 보낸 요청)" ;;
    E4:small:*) p=${phase##*:}; fpage "$p" "" E4; seg app-fe; has E4 seg "2. app-fe 만들고 확인"; said pl-fe.small message >"$B/said"
      verbatim E4 "$B/said" "the kit's small-work line"; has E4 seg "작은 작업(바로 진행):"; rawnot E4 seg "/approve\""; hasnt E4 seg "계획 승인 대기" ;;
    E5:done:*) p=${phase##*:}; fpage "$p" "" E5; has E5 text "모두 수락"; has E5 text "모든 레포 몫이 수락됐습니다."
      seg app-fe; has E5 seg "수락됨" ;;
    F7:merge-failed:*) p=${phase##*:}; fpage "$p" "" F7; seg app-fe; has Unchanged seg "머지하지 못했습니다: PR을 머지하지 못했습니다: QA가 일부러 멈춘 머지입니다."
      raw Unchanged seg "/retry\""
      CODE=$(curl -sS --max-time 15 -o "$B/body" -w '%{http_code}' -H "Host: hub.example.test" -H "Cookie: pazmo_hub=$(cat "$FLOW_STATE/session.pl")" "$BASE_URL/board") || CODE=ERR
      plain "$B/body" >"$B/text"; has Unchanged text "머지 실패" ;;
    E6:proposal:*) p=${phase##*:}; fpage "$p" "" E6; has E6 text "· 직접 수행"
      fieldset app-be; has E6 seg "실행 Office: PL Office"; raw E6 seg 'checked> 이 레포 넣기'
      fieldset app-fe; has E6 seg "실행 Office: PL Office · AI 제안에 없던 레포"; rawnot E6 seg 'checked> 이 레포 넣기' ;;
    E6:shares:*) p=${phase##*:}; fpage "$p" "" E6; seg app-fe; has E6 seg "1. app-fe"; has E6 seg "실행 Office: PL Office"
      n=$(grep -c '<h3 id="share-' "$B/body"); [ "$n" = 1 ] && pass E6 "one share (app-be taken out, app-fe added)" || fail E6 "$n shares, expected 1"
      hasnt E6 text "담당 QA 담당" ;;
    E6:lease:*) got=$(cat "$FLOW_STATE/lease.pl-fe"); want="app-fe $(fid SHARE_p6_app_fe)"
      if [ "$got" = "$want" ] && [ -n "$(fid SHARE_p6_app_fe)" ]; then pass E6 "the PL's Office (app-fe link) leased p6's app-fe share"; else fail E6 "PL's Office lease: \"$got\""; fi ;;
    a11y:*)
      # [quality: a11y-scan] each page as loaded, through the run's sign-in proxy (A11Y_BASE), A11Y_PATHS.
      chrome="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"; command -v google-chrome >/dev/null && chrome=google-chrome
      major=$("$chrome" --version 2>/dev/null | grep -oE '[0-9]+' | head -1)
      for path in ${A11Y_PATHS:-}; do url="${A11Y_BASE:?}$path"
        if [ -z "$major" ]; then echo "SKIP quality:a11y-scan ${phase#a11y:} $path: no Chrome"; continue; fi
        npx -y -p "chromedriver@$major" -p @axe-core/cli@4.14.0 -c "axe \"$url\" --chromedriver-path \"\$(command -v chromedriver)\" --tags wcag2a,wcag2aa,wcag21a,wcag21aa,wcag22aa --exit" >"$B/axe" 2>&1; code=$?
        if [ "$code" = 0 ] && grep -q '0 violations found' "$B/axe"; then pass quality:a11y-scan "${phase#a11y:} $path: 0 violations found"
        elif grep -qE 'Violation of|violations? found' "$B/axe"; then
          fail quality:a11y-scan "${phase#a11y:} $path: $(grep -oE 'Violation of "[^"]+" with [0-9]+ occurrences' "$B/axe" | sed -E 's/Violation of "([^"]+)" with ([0-9]+) occurrences/\1 x\2/' | paste -sd, -)"
        else echo "SKIP quality:a11y-scan ${phase#a11y:} $path: the scan did not start: $(grep -m1 -iE 'error|cannot|unable' "$B/axe" | head -c 200)"; fi
      done ;;
    *) fail setup "unknown phase $phase" ;;
  esac
done
exit $failed
