#!/usr/bin/env bash
set -u
# Whole QA run for docs/stories/hub-story-runs-on-kit.md (E1 the new Story page; T1 the Hub's kit version watcher, E7 and
# E8; T4 the old engine's stop, E10), no model needed.
# Run: QA_KIT_SOURCE=<a local git copy of the public kit> [QA_ONLY=E1|E7|E8|E10] bash qa/hub-story-runs-on-kit.run.sh [--serve]
#   The kit is never fetched from the network: QA_KIT_SOURCE is cloned into a temp folder for each Hub, and new kit
#   versions are commits made there. Each Hub is a router-mode Hub (docs/qa.md) on a fresh empty data folder whose
#   PAZMO_HUB_KIT_SOURCE is that clone; its test data (the first admin as the PL, a paired test Mac, one repo, one project)
#   is made through the Hub's own routes. Test passwords are random, kept in the temp folder and never printed.
#   E1: Hub A as started: the new Story page's kit line and 직접 수행 switch (off). E7: then a compatible 0.6.0 is
#       committed; the Hub's own 10-minute watcher picks it up with no restart (the run waits up to 11 minutes).
#   E8: Hub B starts on the clone's version; an incompatible 0.6.0 (its final review template lost the Status: line) is
#       committed; the Hub is restarted, which runs the same watcher pass at start.
#   E10: plans of the old engine, made on the Hub from before the upgrade (QA_OLD_HUB_COMMIT, default dd74974, the
#       Story's base: a `git worktree` of it in the temp folder, using this checkout's node_modules) on a fresh data
#       folder: one with the Office's questions, one an Office holds (leased), one queued. Then this branch's Hub starts
#       on that same data folder (the upgrade). The worktree is removed when the run ends.
#   --serve: Hub A after its first kit pass, behind a proxy that signs the browser in as the PL, until Ctrl-C.
# Needs an agent: none
cd "$(git rev-parse --show-toplevel)" || exit 1
ROOT=$(pwd)
T=$(mktemp -d) || exit 1
APP_PID=""; PROXY_PID=""
cleanup() {
  if [ -n "$PROXY_PID" ]; then kill "$PROXY_PID" 2>/dev/null; fi
  if [ -n "$APP_PID" ]; then pkill -P "$APP_PID" 2>/dev/null; kill "$APP_PID" 2>/dev/null; fi
  if [ -d "${T:?}/base" ]; then git worktree remove --force "${T:?}/base" 2>/dev/null; git worktree prune 2>/dev/null; fi
  rm -rf "${T:?}"
}
trap cleanup EXIT
export PATH="/opt/homebrew/opt/node@24/bin:$PATH"
KIT_SOURCE="${QA_KIT_SOURCE:-}"
[ -n "$KIT_SOURCE" ] && git -C "$KIT_SOURCE" rev-parse --verify -q HEAD >/dev/null \
  || { echo "Not run: set QA_KIT_SOURCE to a local git copy of the public kit (never the network)"; exit 2; }
free_port() { node -e 'const s=require("net").createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})'; }
PORT="${PORT:-$(free_port)}"
BASE_URL="http://127.0.0.1:$PORT"
kgit() { git -C "$1" -c user.name="QA" -c user.email="qa@example.test" -c commit.gpgsign=false "${@:2}"; }
version_of() { node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).version)' "$1/.claude-plugin/plugin.json"; }
set_version() { node -e 'const f=process.argv[1],v=process.argv[2],fs=require("fs");const j=JSON.parse(fs.readFileSync(f,"utf8"));j.version=v;fs.writeFileSync(f,JSON.stringify(j,null,2)+"\n")' "$1/.claude-plugin/plugin.json" "$2"; }

# set_by <kit clone>: the commit that set the current version (D1), on the default branch's first-parent line.
set_by() { local v c by=""; v=$(version_of "$1")
  for c in $(git -C "$1" log --first-parent --format=%H -- .claude-plugin/plugin.json); do
    [ "$(git -C "$1" show "$c:.claude-plugin/plugin.json" | node -e 'let d="";process.stdin.on("data",x=>d+=x).on("end",()=>{try{console.log(JSON.parse(d).version)}catch{}})')" = "$v" ] || break; by=$c; done
  echo "$by"; }
# start_hub <data folder> <kit clone> [code folder]: a router-mode Hub on $PORT whose kit source is the clone, run from
# this checkout (or from the code folder: the Hub from before the upgrade, which has no kit source).
start_hub() {
  (cd "${3:-$ROOT}" && PAZMO_HUB_PUBLIC_URL=https://hub.example.test PAZMO_HUB_LISTEN=127.0.0.1:$PORT PAZMO_HUB_DATA_DIR="$1" PAZMO_HUB_KIT_SOURCE="$2" \
    exec node bin/pazmo-hub.mjs) >>"$1.log" 2>&1 &
  APP_PID=$!
  for _ in $(seq 1 600); do ready && return 0; sleep 1; done
  echo "FAIL setup: app not ready"; tail -20 "$1.log"; exit 2
}
ready() { curl -s -o /dev/null -H "Host: hub.example.test" "$BASE_URL/"; }
stop_hub() { if [ -n "$APP_PID" ]; then pkill -P "$APP_PID" 2>/dev/null; kill "$APP_PID" 2>/dev/null; wait "$APP_PID" 2>/dev/null; APP_PID=""; fi
  for _ in $(seq 1 30); do lsof -ti "tcp:$PORT" >/dev/null 2>&1 || return 0; sleep 1; done; }

# The test data, through the Hub's own routes (browser forms as the admin, the Mac API, the link API).
cat >"$T/fixture.mjs" <<'JS'
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
const [root, via, stateDir, command] = process.argv.slice(2);
const c = await import(join(root, "scripts/qa-hub-client.mjs"));
const t = c.hubTarget({ hub: "https://hub.example.test", via });
const file = join(stateDir, "state.json");
const S = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
const csrfOf = (html) => /name="csrf" value="([^"]+)"/.exec(html)?.[1] ?? c.refuse("no csrf on the page");
const sessionOf = (a) => [a.headers["set-cookie"] ?? []].flat().map((l) => /^pazmo_hub=([^;]+)/.exec(l)?.[1]).find(Boolean);
const page = async (session, path) => (await c.hubRequest(t, "GET", path, { cookie: session })).text;
const form = (session, path, fields) => c.hubRequest(t, "POST", path, { cookie: session, body: new URLSearchParams(fields) });
const heartbeat = (m) => c.macCall(t, m, "POST", "/api/mac/heartbeat", { state: "idle", detail: null, until: null });
await c.runFixture(async () => {
  if (command === "setup") {
    const log = readFileSync(join(stateDir, "hub.log"), "utf8").split("\n");
    const invite = log.map((l) => { try { return JSON.parse(l).adminInvite; } catch { return undefined; } }).find(Boolean) ?? c.refuse("no adminInvite in the Hub's output");
    const token = /\/invite\/([A-Za-z0-9_-]{43})/.exec(invite)?.[1] ?? c.refuse("no invite link");
    const password = randomBytes(18).toString("base64url");
    const a = await c.hubRequest(t, "POST", `/invite/${token}`, { body: new URLSearchParams({ email: "qa-pl@example.test", password, password2: password, label: "QA" }) });
    S.pl = sessionOf(a) ?? c.refuse(`the admin invite was not accepted (${a.status})`);
    // The PL's Mac first (a router-mode Hub holds a member at /mac until it is on), then the repo the PL registers
    // (and so owns), the Mac's link to it and a project of that repo.
    const mac = await c.pairMac(t, S.pl, "QA PL Mac");
    S.mac = mac.macToken;
    await heartbeat(S.mac);
    await form(S.pl, "/repos", { csrf: csrfOf(await page(S.pl, "/repos")), name: "app-be", remote: "https://example.test/team/app-be.git" });
    const repoId = (await c.macCall(t, S.mac, "GET", "/api/mac/repos")).repos.find((r) => r.name === "app-be")?.repoId ?? c.refuse("app-be was not registered");
    S.link = (await c.macCall(t, S.mac, "POST", "/api/mac/link", { repoId })).token;
    S.project = (await c.storyCall(t, S.link, "POST", "/api/link/story/projects", { name: "QA 시험 프로젝트", repos: [{ repoId, baseBranch: "main" }] })).projectId;
  } else if (command === "oldplans") {
    // E10's starting state, on the Hub from before the upgrade: plans of the old engine the PL started on the web, one
    // the PL's Office asked questions for, one the Office holds now (a live lease), one still queued.
    await heartbeat(S.mac);
    const csrf = csrfOf(await page(S.pl, `/projects/${S.project}/new-story`));
    const plan = async (title, intent) => {
      const a = await form(S.pl, `/projects/${S.project}/plans`, { csrf, title, intent, risk: "normal" });
      return /^\/plans\/([^/?#]+)$/.exec(a.headers.location ?? "")?.[1] ?? c.refuse(`POST /projects/<id>/plans answered ${a.status}`);
    };
    const holder = randomBytes(16).toString("hex");
    const lease = async (id) => {
      const l = (await c.storyCall(t, S.link, "POST", "/api/link/story/plan-next", { holder })).lease;
      return l && l.plan.id === id ? l : c.refuse(`plan-next did not lease the plan just made (${l ? l.plan.id : "none"})`);
    };
    S.planQ = await plan("QA 옛 기획: 질문 받음", "옛 엔진이 질문까지 한 기획입니다. 쿠폰 만료 알림을 보내고 싶어요.");
    const q = await lease(S.planQ);
    await c.storyCall(t, S.link, "POST", "/api/link/story/plan-result", { holder, planId: S.planQ, leaseId: q.leaseId, revision: q.revision,
      result: { kind: "questions", questions: [{ id: "Q1", text: "QA 옛 질문: 알림은 며칠 전에 보낼까요?", reason: "보낼 때를 정하려고", blocking: true }] } });
    S.planLeased = await plan("QA 옛 기획: Office가 쓰는 중", "옛 엔진의 Office가 지금 들고 있는 기획입니다.");
    await lease(S.planLeased);
    S.planQueued = await plan("QA 옛 기획: 대기", "옛 엔진에서 아직 대기 중인 기획입니다.");
  } else if (command === "beat") await heartbeat(S.mac);
  else c.refuse(`unknown command ${command}`);
  writeFileSync(file, JSON.stringify(S), { mode: 0o600 });
  writeFileSync(join(stateDir, "session.pl"), S.pl, { mode: 0o600 });
  writeFileSync(join(stateDir, "link.pl"), S.link, { mode: 0o600 });
  writeFileSync(join(stateDir, "ids"), `PROJECT=${S.project}\n` + (S.planQ ? `PLANS=${S.planQ} ${S.planLeased} ${S.planQueued}\n` : ""));
});
JS
# fixture <state folder> <command>
fixture() { node "$T/fixture.mjs" "$ROOT" "$BASE_URL" "$1" "$2" >"$1/fixture.$2.log" 2>&1
  tail -1 "$1/fixture.$2.log" | grep -q 'RESULT: OK' || { echo "FAIL setup: fixture $2: $(tail -1 "$1/fixture.$2.log")"; exit 2; }; }
# kit_line <state folder>: the new Story page's kit lines as the PL sees them.
kit_line() { fixture "$1" beat; curl -sS --max-time 15 -H "Host: hub.example.test" -H "Cookie: pazmo_hub=$(cat "$1/session.pl")" \
  "$BASE_URL/projects/$(sed -n 's/^PROJECT=//p' "$1/ids")/new-story" | perl -0ne 'while (/<p class="kitline[^"]*">(.*?)<\/p>/sg) { my $t=$1; $t =~ s/<[^>]+>//g; print "$t\n" }'; }
# wait_line <state folder> <text> <seconds>
wait_line() { local t0; t0=$(date +%s); while [ $(( $(date +%s) - t0 )) -lt "$3" ]; do kit_line "$1" | grep -qF -- "$2" && return 0; sleep 15; done; return 1; }
# kit_copy <folder>: the kit for one Hub. A full copy keeps its history; a shallow one (a Hub's fetch refuses a shallow
# source) becomes one commit with the same files, the version the Hub starts on.
kit_copy() {
  if [ "$(git -C "$KIT_SOURCE" rev-parse --is-shallow-repository)" = false ]; then
    git clone -q --no-local -- "$KIT_SOURCE" "$1" || { echo "FAIL setup: clone of QA_KIT_SOURCE"; exit 2; }
  else
    git init -q -b main "$1" && git -C "$KIT_SOURCE" archive HEAD | tar -x -C "$1" && kgit "$1" add -A \
      && kgit "$1" commit -q -m "kit $(version_of "$1") (QA base, files of $(git -C "$KIT_SOURCE" rev-parse --short HEAD))" \
      || { echo "FAIL setup: copy of QA_KIT_SOURCE"; exit 2; }
  fi; }
# hub_scenario <name>: a fresh data folder, a fresh kit clone and the test data; leaves the Hub running.
hub_scenario() { local S="$T/$1"; mkdir -p "$S/state"; chmod 700 "$S/state"
  kit_copy "$S/kit"
  start_hub "$S/hub" "$S/kit"; cp "$S/hub.log" "$S/state/hub.log"; fixture "$S/state" setup
  wait_line "$S/state" "진행합니다" 120 || { echo "FAIL setup: $1: the Hub never showed its first kit version: $(kit_line "$S/state")"; tail -5 "$S/hub.log"; exit 2; }; }
check() { local S="$T/$1"; shift
  BASE_URL="$BASE_URL" QA_SESSIONS="$S/state" PROJECT="$(sed -n 's/^PROJECT=//p' "$S/state/ids")" \
    PLANS="$(sed -n 's/^PLANS=//p' "$S/state/ids")" HUB_DATA="$S/hub" \
    KIT_OLD="${KIT_OLD:-}" KIT_OLD_VERSION="${KIT_OLD_VERSION:-}" KIT_NEW="${KIT_NEW:-}" bash qa/hub-story-runs-on-kit.sh "$@" || status=1; }
status=0
finish() { cleanup; APP_PID=""; PROXY_PID=""; trap - EXIT; pid=$(lsof -ti "tcp:$PORT" 2>/dev/null | head -1)
  echo "Left running: ${pid:+$pid $PORT}${pid:-none}"; exit $status; }

# --- E10: plans of the old engine, made before the upgrade; this branch's Hub then starts on the same data.
e10_scenario() { local S="$T/e10" old="${QA_OLD_HUB_COMMIT:-dd74974}"; mkdir -p "$S/state"; chmod 700 "$S/state"
  git worktree add -q --detach "$T/base" "$old" || { echo "FAIL setup: worktree of $old"; exit 2; }
  ln -s "$ROOT/node_modules" "$T/base/node_modules"
  kit_copy "$S/kit"
  start_hub "$S/hub" "$S/kit" "$T/base"; cp "$S/hub.log" "$S/state/hub.log"; fixture "$S/state" setup
  fixture "$S/state" oldplans
  stop_hub
  # What the old Hub stored for these plans, to compare with after the upgrade (nothing deleted).
  node -e 'const {DatabaseSync}=require("node:sqlite");const db=new DatabaseSync(process.argv[1],{readOnly:true});
    const ids=process.argv[2].split(" ");console.log(JSON.stringify(ids.map((id)=>db.prepare("SELECT id,state,title,intent,risk,rounds,repos,project_id,pl_member_id,created_at FROM hub_plans WHERE id=?").get(id))))' \
    "$(find "$S/hub" -name hub.sqlite | head -1)" "$(sed -n 's/^PLANS=//p' "$S/state/ids")" >"$S/state/before.json" 2>/dev/null \
    || { echo "FAIL setup: reading the old Hub's plans"; exit 2; }
  echo "E10: before the upgrade, plan states: $(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).map((p)=>p.state).join(" "))' "$S/state/before.json")"
  start_hub "$S/hub" "$S/kit"; fixture "$S/state" beat
  check e10 E10:after
  stop_hub
  git worktree remove --force "$T/base" && git worktree prune; }
if [ "${QA_ONLY:-}" = E10 ]; then e10_scenario; finish; fi

# --- E7: a compatible new version, found by the Hub's own watcher while it runs.
hub_scenario e7
KIT_OLD_VERSION=$(version_of "$T/e7/kit")
[ "$KIT_OLD_VERSION" = 0.6.0 ] && { echo "Not run: QA_KIT_SOURCE is already at 0.6.0; give an earlier copy"; exit 2; }
KIT_OLD=$(set_by "$T/e7/kit")
if [ "${1:-}" = "--serve" ]; then
  node -e '
const http=require("http"),fs=require("fs");const [port,sess]=process.argv.slice(1);const cookie="pazmo_hub="+fs.readFileSync(sess,"utf8").trim();
const s=http.createServer((q,r)=>{const h={...q.headers,host:"hub.example.test",cookie};if(q.headers.origin)h.origin="https://hub.example.test";
const o=http.request({host:"127.0.0.1",port,path:q.url,method:q.method,headers:h},(u)=>{const hs={...u.headers};delete hs["set-cookie"];r.writeHead(u.statusCode,hs);u.pipe(r)});
o.on("error",()=>{r.writeHead(502);r.end()});q.pipe(o)});s.listen(Number(process.env.PROXY_PORT||0),"127.0.0.1",()=>console.log(s.address().port));
process.on("SIGTERM",()=>process.exit(0));' "$PORT" "$T/e7/state/session.pl" >"$T/proxy.port" &
  PROXY_PID=$!; for _ in $(seq 1 20); do [ -s "$T/proxy.port" ] && break; sleep 0.5; done
  echo "Serving http://127.0.0.1:$(cat "$T/proxy.port")/projects/$(sed -n 's/^PROJECT=//p' "$T/e7/state/ids")/new-story (signed in as the PL qa-pl@example.test; the kit clone is $T/e7/kit)"
  echo "Keep the Mac on: the proxy is the PL's browser only; the PL's test Mac stops counting as on 180 s after setup."
  wait "$APP_PID"; exit 0
fi
# --- E1: the new Story page of Hub A as it started (the kit line and the 직접 수행 switch, off).
[ "${QA_ONLY:-}" != E8 ] && check e7 E1
if [ "${QA_ONLY:-}" != E8 ] && [ "${QA_ONLY:-}" != E1 ]; then
check e7 kit:before
set_version "$T/e7/kit" 0.6.0
kgit "$T/e7/kit" commit -q -am "release: 0.6.0 (QA test version)"
KIT_NEW=$(git -C "$T/e7/kit" rev-parse HEAD)
t0=$(date +%s)
if wait_line "$T/e7/state" "kit 0.6.0으로 진행합니다" 660; then echo "E7: the Hub showed 0.6.0 $(( $(date +%s) - t0 )) s after the commit, with no restart"
else echo "E7: the Hub did not show 0.6.0 within 660 s of the commit"; fi
check e7 E7:after
fi
stop_hub
case "${QA_ONLY:-}" in E1|E7) false ;; *) true ;; esac || finish

# --- E8: an incompatible new version; the Hub restarts and runs the same watcher pass at start.
hub_scenario e8
KIT_OLD=$(set_by "$T/e8/kit"); KIT_OLD_VERSION=$(version_of "$T/e8/kit"); KIT_NEW=""
check e8 kit:before
set_version "$T/e8/kit" 0.6.0
perl -0pi -e 's/^Status:[^\n]*\n//mg' "$T/e8/kit/skills/story/assets/REVIEW.md"
kgit "$T/e8/kit" commit -q -am "release: 0.6.0 (QA test version, final review template without its Status: line)"
KIT_NEW=$(git -C "$T/e8/kit" rev-parse HEAD)
stop_hub; start_hub "$T/e8/hub" "$T/e8/kit"
wait_line "$T/e8/state" "kit 0.6.0" 120 || echo "E8: the Hub showed no line about 0.6.0 within 120 s of its restart"
check e8 E8:after
stop_hub
[ "${QA_ONLY:-}" = E8 ] || e10_scenario

cleanup; APP_PID=""; PROXY_PID=""; trap - EXIT
pid=$(lsof -ti "tcp:$PORT" 2>/dev/null | head -1)
echo "Left running: ${pid:+$pid $PORT}${pid:-none}"
exit $status
