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
    *) fail setup "unknown phase $phase" ;;
  esac
done
exit $failed
