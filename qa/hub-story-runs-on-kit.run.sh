#!/usr/bin/env bash
set -u
# Whole QA run for docs/stories/hub-story-runs-on-kit.md (E1 the new Story page; T1 the Hub's kit version watcher, E7 and
# E8; T4 the old engine's stop, E10), no model needed.
# Run: QA_KIT_SOURCE=<a local git copy of the public kit> [QA_ONLY=E1|E7|E8|E10|E11|FLOW] [QA_E11_HOME=<test Office VM home>]
#      bash qa/hub-story-runs-on-kit.run.sh [--serve]   (E11 runs only with QA_ONLY=E11; see the E11 section.
#      QA_E11_REAL=1 makes E11's kit turn a real one with ~/.pazmo-probe/claude-token: one real claude session.)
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
#   FLOW: E2–E6 and E9 on the Hub's side, the Offices played through the link API (no kit, no claude); see its section.
#      QA_PAUSE=1 stops at each page it scans until $T/go.<label> exists, for the agent's keyboard and narrow checks.
#   --serve: Hub A after its first kit pass, behind a proxy that signs the browser in as the PL, until Ctrl-C.
# Needs an agent: quality: keyboard, quality: narrow (QA_ONLY=FLOW QA_PAUSE=1, through the printed proxy address)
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
  } else if (command === "e11") {
    // E11's kit share, through the Hub's own routes: the GitHub test repo (registered, so owned, by the PL; linked from
    // the PL's Mac), a project of it, a kit plan the PL starts with 직접 수행, the split the PL's Office proposes, the
    // PL's 이대로 시작, and the share the executor's Office (the PL's, 직접 수행) leases. The kit's files by commit too.
    await heartbeat(S.mac);
    const remote = process.env.E11_REMOTE;
    await form(S.pl, "/repos", { csrf: csrfOf(await page(S.pl, "/repos")), name: "story-test-be", remote });
    const repoId = (await c.macCall(t, S.mac, "GET", "/api/mac/repos")).repos.find((r) => r.name === "story-test-be")?.repoId ?? c.refuse("story-test-be was not registered");
    S.e11link = (await c.macCall(t, S.mac, "POST", "/api/mac/link", { repoId })).token;
    const project = (await c.storyCall(t, S.e11link, "POST", "/api/link/story/projects", { name: "QA E11 프로젝트", repos: [{ repoId, baseBranch: "main" }] })).projectId;
    const a = await form(S.pl, `/projects/${project}/plans`, { csrf: csrfOf(await page(S.pl, `/projects/${project}/new-story`)), title: "QA E11 README 마침표", intent: "README 첫 줄 끝에 마침표를 붙이고 싶어요.", direct: "on" });
    const planId = /^\/plans\/([^/?#]+)$/.exec(a.headers.location ?? "")?.[1] ?? c.refuse(`POST /projects/<id>/plans answered ${a.status}`);
    const holder = randomBytes(16).toString("hex");
    const split = (await c.storyCall(t, S.e11link, "POST", "/api/link/story/kit-split-next", { holder })).lease ?? c.refuse("kit-split-next gave no lease");
    const text = "README 첫 줄 끝에 마침표를 붙인다";
    await c.storyCall(t, S.e11link, "POST", "/api/link/story/kit-split-result", { holder, planId, leaseId: split.leaseId, revision: split.revision, result: { kind: "proposal", shares: [{ repoId, text }] } });
    const html = await page(S.pl, `/plans/${planId}`);
    const revision = /name="revision" value="(\d+)"/.exec(html)?.[1] ?? c.refuse("no revision on the plan page");
    const confirm = await c.hubRequest(t, "POST", `/plans/${planId}/confirm`, { cookie: S.pl, body: new URLSearchParams([["csrf", csrfOf(html)], ["revision", revision], ["row", repoId], ["repo", repoId], [`text-${repoId}`, text], [`order-${repoId}`, "1"]]) });
    if (confirm.status !== 303 && confirm.status !== 302) c.refuse(`POST /plans/<id>/confirm answered ${confirm.status}`);
    await heartbeat(S.mac);
    const lease = (await c.storyCall(t, S.e11link, "POST", "/api/link/story/kit-share-next", { holder })).lease ?? c.refuse("kit-share-next gave no lease");
    const files = await c.storyCall(t, S.e11link, "GET", `/api/link/story/kit-files?commit=${lease.share.kit.commit}`);
    writeFileSync(join(stateDir, "share.json"), JSON.stringify(lease), { mode: 0o600 });
    writeFileSync(join(stateDir, "kit-files.json"), JSON.stringify(files), { mode: 0o600 });
    S.e11 = { planId, holder, leaseId: lease.leaseId, shareId: lease.share.shareId, turn: lease.share.turn };
    writeFileSync(join(stateDir, "e11"), `E11_PLAN=${planId}\nE11_SHARE=${lease.share.shareId}\nE11_PROJECT=${project}\n`);
  } else if (command === "e11report") {
    // The turn's outcome as the executor's Office reports it (T7 sends it; here the run does, with the runner's result).
    const r = JSON.parse(readFileSync(join(stateDir, "result.json"), "utf8"));
    const report = r.ended ? { stage: r.stage, message: r.message, ...(r.request ? { request: r.request } : {}), ...(r.plan ? { plan: r.plan } : {}), ...(r.review ? { review: r.review } : {}) } : { stage: "failed", reason: r.reason, ...(r.request ? { request: r.request } : {}) };
    await c.storyCall(t, S.e11link, "POST", "/api/link/story/kit-share-report", { holder: S.e11.holder, shareId: S.e11.shareId, leaseId: S.e11.leaseId, turn: S.e11.turn, report });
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

# --- E11: what must never happen. The install line and the allow-list proxy need nothing else. The kit turn's
# containers need a test Office VM home with the Office image of HEAD (QA_E11_HOME: `node scripts/qa-office-images.mjs
# --home <home> --name pazmo-qa --keep-local`, docs/qa.md); the runner (src/team/kit-session.ts) then prepares a share
# the Hub leased and runs one turn on that VM's docker, with a made-up claude token (no real claude login, so the turn
# stops at claude; the containers are checked while they run). The turn's outcome is reported to the Hub as the
# executor's Office would, and the Hub's pages and data are searched for tokens.
cat >"$T/e11-turn.mjs" <<'JS'
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const [root, dataRoot, stateDir, image] = process.argv.slice(2);
const { createKitSessions } = await import(join(root, "src/team/kit-session.ts"));
const DOCKER = "/opt/homebrew/bin/docker";
const lease = JSON.parse(readFileSync(join(stateDir, "share.json"), "utf8"));
const kitFiles = JSON.parse(readFileSync(join(stateDir, "kit-files.json"), "utf8"));
const remote = process.env.E11_REMOTE;
// E11_REAL=1: one real kit turn with the test claude token (docs/qa.md: PAZMO_QA_CLAUDE_TOKEN_FILE; never printed), and
// no live probe (it commits in the work copy); else the made-up token, which stops the turn at claude.
const real = process.env.E11_REAL === "1";
const canary = readFileSync(real ? process.env.E11_TOKEN_FILE : join(stateDir, "canary"), "utf8").trim();
const corp = process.env.E11_CA ? readFileSync(process.env.E11_CA, "utf8") : null;
// An earlier accepted share, so that /prev is mounted (the Hub's E5 path needs an accepted share from a live Office).
const share = { ...lease.share, position: 2, earlier: [{ position: 1, repo: { id: "qa-e11-earlier", name: "app-fe", baseBranch: "main" }, text: "(QA) 앞 레포 몫", commit: "c".repeat(40), plan: null, review: null }] };
const git = (cwd, ...a) => { const r = spawnSync("git", ["-c", "user.name=QA", "-c", "user.email=qa@example.test", "-c", "commit.gpgsign=false", ...a], { cwd, encoding: "utf8" }); if (r.status) throw new Error(r.stderr); return r.stdout.trim(); };
const docker = {
  run: (args, timeoutMs = 30000) => new Promise((resolve) => {
    if (args[0] === "network" && args[1] === "create") {
      // The share's folders into the Office data volume, at the paths the runner mounts (the Office's data is that volume).
      const tar = spawnSync("tar", ["-C", dataRoot, "-cf", "-", "team"], { env: { ...process.env, COPYFILE_DISABLE: "1" }, maxBuffer: 1 << 30 });
      const put = spawnSync(DOCKER, ["run", "--rm", "-i", "--user", "0", "-v", "pazmo-qa-data:/v", "--entrypoint", "sh", image, "-c", "tar -x -C /v && chown -R 1000:1000 /v"], { input: tar.stdout });
      if (put.status) console.log(`setup: copying the share's folders into the volume failed: ${put.stderr}`);
    }
    if (real && args[0] === "exec" && args.includes("status")) {
      // The turn has ended: the share's work copy back from the Office data volume into the folder the runner reads
      // (in a real Office both are the same volume; here the folder on this Mac stands in for it).
      const got = spawnSync(DOCKER, ["run", "--rm", "--user", "0", "-v", "pazmo-qa-data:/v", "--entrypoint", "tar", image, "-C", "/v", "-cf", "-", `team/kit-sessions/${share.shareId}/work`], { maxBuffer: 1 << 30 });
      if (got.status) console.log(`setup: copying the work copy back failed: ${got.stderr}`);
      else spawnSync("tar", ["-C", dataRoot, "-xf", "-"], { input: got.stdout });
    }
    const c = spawn(DOCKER, args);
    let out = "", err = "", timedOut = false;
    const timer = setTimeout(() => { timedOut = true; c.kill("SIGKILL"); }, timeoutMs);
    c.stdout.on("data", (d) => (out += d));
    c.stderr.on("data", (d) => (err += d));
    c.on("close", (exitCode, signal) => {
      clearTimeout(timer);
      if (args[0] === "create") (made[args[args.indexOf("--name") + 1]] = out.trim());
      if (!real && args[0] === "start" && exitCode === 0 && args[1] === made[kitName()]) live();
      resolve({ exitCode, signal, stdout: out, stderr: err, timedOut, error: null });
    });
  }),
  spawn: (args, extra = {}) => spawn(DOCKER, args, { env: { ...process.env, ...extra }, detached: true }),
};
const made = {};
const kitName = () => Object.keys(made).find((n) => /-kit-[0-9a-f]{16}$/.test(n));
function live() {
  const name = kitName();
  const state = JSON.parse(readFileSync(join(dataRoot, "team", "kit-sessions", share.shareId, "state.json"), "utf8"));
  const r = spawnSync("bash", [join(root, "qa/hub-story-runs-on-kit.sh"), "E11:live"], { cwd: root, stdio: "inherit",
    env: { ...process.env, BASE_URL: "http://127.0.0.1:1", QA_SESSIONS: stateDir, KIT_CONTAINER: made[name], KIT_NET: name, KIT_PROXY: `${name}-proxy`, E11_PREV: state.earlier[0].folder } });
  writeFileSync(join(stateDir, "live.status"), String(r.status));
}
const sessions = createKitSessions({
  root: dataRoot, volumeRoot: dataRoot, docker,
  kitFiles: async () => kitFiles,
  git: {
    // The Office fetches the repo's base branch with the person's own git login (D25), outside the kit container; here a
    // repo of its own on that branch with the same origin stands in (no GitHub login is used by QA).
    workCopy: async (repo, target) => { mkdirSync(target, { recursive: true }); git(target, "init", "-q", "-b", repo.baseBranch);
      writeFileSync(join(target, "README.md"), "# pazmo-story-test-be\n"); git(target, "add", "-A"); git(target, "commit", "-q", "-m", "QA base");
      git(target, "remote", "add", "origin", remote); return git(target, "rev-parse", "HEAD"); },
    earlierTree: async (_e, target) => { mkdirSync(target, { recursive: true }); writeFileSync(join(target, "README.md"), "# app-fe (QA)\n"); },
  },
  gitHosts: () => [new URL(remote).host],
  author: async () => ({ name: "QA", email: "qa@example.test" }),
  token: () => canary,
  ca: () => ({ companyCa: corp, bundle: corp ? corp + readFileSync("/etc/ssl/cert.pem", "utf8") : null }),
  timeoutMs: (real ? 30 : 5) * 60_000,
  env: { PAZMO_QA_NAME: "pazmo-qa", PATH: process.env.PATH, HOME: process.env.HOME },
  log: (l) => console.log(`runner: ${l}`),
});
await sessions.prepare(share);
const result = await sessions.runTurn(share, null);
writeFileSync(join(stateDir, "result.json"), JSON.stringify(result), { mode: 0o600 });
console.log(`runner: turn ended=${result.ended} stage=${result.stage} code=${result.code} reason=${result.reason} branch=${result.branch} commit=${result.commit} plan=${result.plan?.path ?? null} review=${result.review?.path ?? null}`);
if (real) {
  console.log(`runner: kit message (first 12 lines):\n${result.message.split("\n").slice(0, 12).join("\n")}`);
  // The work copy after the turn, read on the host: the kit's commits beyond the base, and no push (origin unchanged).
  const work = join(dataRoot, "team", "kit-sessions", share.shareId, "work");
  const r = spawnSync("bash", ["-c", 'cd "$1" && echo "HEAD: $(cat .git/HEAD)" && git branch -a && git worktree list && git log --all --oneline -6 && git status --short | head -5 && git remote -v | head -1 && find "$2" -name .git -maxdepth 6 2>/dev/null | grep -v "^$1/.git$" | head -5', "_", work, join(dataRoot, "team", "kit-sessions", share.shareId)], { encoding: "utf8" });
  console.log(`runner: work copy:\n${r.stdout}${r.stderr}`);
}
JS
e11_scenario() { local S="$T/e11" home="${QA_E11_HOME:-}" img="" tok="" tokfile=""; mkdir -p "$S/state" "$S/data" "$S/machome"; chmod 700 "$S/state"
  export E11_REMOTE="${QA_E11_REMOTE:-https://github.com/syjkim0125/pazmo-story-test-be.git}"
  echo "sk-ant-oat01-QAE11-$(openssl rand -hex 24)" >"$S/state/canary"; chmod 600 "$S/state/canary"
  for f in "$S/state/canary" "$HOME/.pazmo-probe/claude-token" "$HOME/.pazmo-probe/gh-token"; do [ -s "$f" ] && tok="$tok $f"; done
  export E11_TOKENS="$tok"
  kit_copy "$S/kit"
  start_hub "$S/hub" "$S/kit"; cp "$S/hub.log" "$S/state/hub.log"; fixture "$S/state" setup
  wait_line "$S/state" "진행합니다" 120 || { echo "FAIL setup: e11: the Hub never showed its first kit version"; exit 2; }
  check e11 E11:install E11:proxy
  if [ -z "$home" ]; then echo "Not run E11 kit turn (containers, push, Hub after the report): set QA_E11_HOME to a test Office VM home"; stop_hub; return; fi
  export DOCKER_HOST="unix://$home/.colima/pazmo-qa/docker.sock" DOCKER_CONFIG="$home/.pazmo/docker"
  img="localhost:5000/pazmo-office:$(git rev-parse HEAD)"
  docker image inspect "$img" >/dev/null 2>&1 || { echo "Not run E11 kit turn: no image $img in $home's VM (qa-office-images.mjs --keep-local)"; stop_hub; return; }
  # The Office's container and data volume, by their QA names: the runner takes the image the Office runs and mounts the
  # Office's data volume. The stand-in container is never started.
  docker rm -f pazmo-qa >/dev/null 2>&1; docker volume rm -f pazmo-qa-data >/dev/null 2>&1
  docker volume create pazmo-qa-data >/dev/null && docker create --name pazmo-qa --entrypoint node "$img" -e 0 >/dev/null \
    || { echo "FAIL setup: the Office stand-in container"; exit 2; }
  E11_REMOTE="$E11_REMOTE" fixture "$S/state" e11
  E11_CA="$HOME/.pazmo-probe/corp-ca.pem"; [ -s "$E11_CA" ] || E11_CA=""
  tokfile="$HOME/.pazmo-probe/claude-token"
  HOME="$S/machome" E11_CA="$E11_CA" E11_REAL="${QA_E11_REAL:-}" E11_TOKEN_FILE="$tokfile" node "$T/e11-turn.mjs" "$ROOT" "$S/data" "$S/state" "$img" 2>&1 | sed 's/sk-ant-[A-Za-z0-9_-]*/<token>/g'
  [ -s "$S/state/result.json" ] || { echo "FAIL E11: the runner gave no turn result"; status=1; }
  [ "${QA_E11_REAL:-}" = 1 ] || [ "$(cat "$S/state/live.status" 2>/dev/null)" = 0 ] || status=1
  E11_SHARE=$(sed -n 's/^E11_SHARE=//p' "$S/state/e11")
  KIT_RESULT="$S/state/result.json" E11_SHARE="$E11_SHARE" E11_MAC_HOME="$S/machome" check e11 E11:after
  fixture "$S/state" e11report
  E11_PLAN=$(sed -n 's/^E11_PLAN=//p' "$S/state/e11") E11_REASON="$(node -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1]));console.log(r.reason||r.message.split("\n").find((l)=>l.trim())||"")' "$S/state/result.json")" \
    check e11 E11:hub
  docker rm -f pazmo-qa >/dev/null 2>&1; docker volume rm -f pazmo-qa-data >/dev/null 2>&1
  stop_hub; }
if [ "${QA_ONLY:-}" = E11 ]; then e11_scenario; finish; fi

# --- FLOW: E2–E6 and E9 on the Hub's side, with the Offices' part played through the link API exactly as the protocol
# (src/hub/kit-plan-protocol.ts) says: the PL's Office proposes the split, the executor's Office leases a share and
# reports the kit's words and stage; the PL answers on the web as a browser does. The first request of a later share is
# made with the Office's own kitFirstRequest (src/team/kit-session.ts) from the share record the Hub hands out (E5). No
# kit runs and no claude is called here: the kit's words are fixed test texts. A member "QA 담당" (invited by the PL,
# who is the admin) co-owns app-be, so app-be runs on 담당 QA 담당's Office and app-fe (the PL's only) on the PL's.
cat >"$T/flow.mjs" <<'JS'
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const [root, via, stateDir, command, ...args] = process.argv.slice(2);
const c = await import(join(root, "scripts/qa-hub-client.mjs"));
const t = c.hubTarget({ hub: "https://hub.example.test", via });
const file = join(stateDir, "state.json");
const S = JSON.parse(readFileSync(file, "utf8"));
const F = (S.flow ??= { plans: {}, leases: {} });
const csrfOf = (html) => /name="csrf" value="([^"]+)"/.exec(html)?.[1] ?? c.refuse("no csrf on the page");
const sessionOf = (a) => [a.headers["set-cookie"] ?? []].flat().map((l) => /^pazmo_hub=([^;]+)/.exec(l)?.[1]).find(Boolean);
const page = async (session, path) => (await c.hubRequest(t, "GET", path, { cookie: session })).text;
const form = (session, path, fields) => c.hubRequest(t, "POST", path, { cookie: session, body: new URLSearchParams(fields) });
const beat = (m) => c.macCall(t, m, "POST", "/api/mac/heartbeat", { state: "idle", detail: null, until: null });
// The kit's words, fixed test texts with characters a page must not read as markup (verbatim, E3).
const K = {
  talk: "크기: 중간 — 화면 하나와 API 하나가 바뀌고, 정할 것이 하나 있어 계획을 씁니다.\n\n질문 1. 쿠폰이 만료되기 <며칠 전>에 알림을 보낼까요? (예: 3일 & 1일 전)\n  - 기본값 \"3일 전\"으로 두려면 그렇게 답해 주세요.",
  plan: "# 쿠폰 만료 알림 (app-be)\n\nStatus: Draft\n\n## What the person will see\n- E1. 만료 3일 전 <알림> 한 번.\n\n" + "## 이유\n" + "아주 긴 계획 줄입니다. ".repeat(60) + "\n\n```\nconst x = a < b && c > d;\n```\n",
  building: "계획 승인을 받았습니다. 만들고 확인합니다.",
  small: "작은 작업(바로 진행): 지금 README 첫 줄 끝에 마침표 없음 → 바뀐 뒤 README 첫 줄 끝에 마침표.",
  review: "# 최종 리뷰: 쿠폰 만료 알림 (app-be)\n\nStatus: Draft\n\n## 1. 의도\n쿠폰 만료 3일 전에 알림.\n## 2. 해 보기\n`npm test`\n## 3. 결정\n- D1. 3일 전.\n## 4. 근거\n| 예시 | 결과 |\n|---|---|\n| E1 | PASS |\n## 5. 사람이 정할 것\n없음\n## 6. 확인하지 못한 것\n실제 메일 발송.\n## 7. 판단\n수락 / 고쳐서 수락 / 방향이 다름\n",
  reviewMsg: "최종 리뷰를 썼습니다: docs/stories/coupon-expiry.review.md. 수락, 고쳐서 수락, 방향이 다름 중에서 답해 주세요.",
  feReport: "## 보고\nREADME 첫 줄에 마침표를 붙였습니다. 테스트: `npm test` 통과.\n남은 것: 없음.",
};
const TEXT = { "app-be": "쿠폰 만료 알림을 보내는 API와 스케줄을 만든다", "app-fe": "쿠폰 화면에 만료 알림 배너를 보여 준다" };
const repoId = (name) => F.repos[name] ?? c.refuse(`no repo ${name}`);
const linkOf = (who) => ({ "pl-be": S.link, "pl-fe": F.plFe, "owner-be": F.ownerBe })[who] ?? c.refuse(`no link ${who}`);
const holderOf = (who) => (who.startsWith("pl") ? F.hPl : F.hOwner);
const ids = () => writeFileSync(join(stateDir, "flow.ids"), Object.entries(F.plans).map(([k, v]) => `PLAN_${k}=${v}\n`).join("") + Object.entries(F.shares ?? {}).map(([k, v]) => `SHARE_${k}=${v}\n`).join("") + `FLOW_PROJECT=${F.project ?? ""}\n`);
// The share form of the PL's page for that share and action: its csrf, turn and plan hash.
async function shareFormOf(plan, shareId, action, session = S.pl) {
  const html = await page(session, `/plans/${plan}`);
  const at = html.indexOf(`/plans/${plan}/shares/${shareId}/${action}"`);
  if (at < 0) c.refuse(`no ${action} form for the share on /plans/<id>`);
  const f = html.slice(at, html.indexOf("</form>", at));
  return { csrf: csrfOf(html), turn: /name="turn" value="(\d+)"/.exec(f)?.[1], hash: /name="hash" value="([^"]+)"/.exec(f)?.[1] };
}
const shareOf = (who) => F.leases[who] ?? c.refuse(`no lease for ${who}`);
async function report(who, stage, extra = {}) {
  const l = shareOf(who);
  const fresh = (await c.storyCall(t, linkOf(who), "POST", "/api/link/story/kit-share-next", { holder: holderOf(who) })).lease;
  if (!fresh || fresh.share.shareId !== l.shareId) c.refuse(`kit-share-next for ${who} did not give the share back`);
  await c.storyCall(t, linkOf(who), "POST", "/api/link/story/kit-share-report", { holder: holderOf(who), shareId: l.shareId, leaseId: fresh.leaseId, turn: fresh.share.turn, report: { stage, ...extra } });
}
await c.runFixture(async () => {
  if (command === "setup") {
    await beat(S.mac);
    await form(S.pl, "/repos", { csrf: csrfOf(await page(S.pl, "/repos")), name: "app-fe", remote: "https://example.test/team/app-fe.git" });
    const repos = (await c.macCall(t, S.mac, "GET", "/api/mac/repos")).repos;
    F.repos = Object.fromEntries(repos.map((r) => [r.name, r.repoId]));
    F.plFe = (await c.macCall(t, S.mac, "POST", "/api/mac/link", { repoId: repoId("app-fe") })).token;
    // The PL (the admin) invites QA 담당 with app-be; the invite makes them its owner.
    const inv = await form(S.pl, "/invites", { csrf: csrfOf(await page(S.pl, "/members")), name: "QA 담당", email: "qa-owner@example.test", repo: repoId("app-be") });
    const token = /\/invite\/([A-Za-z0-9_-]{43})/.exec(inv.text)?.[1] ?? c.refuse(`no invite link (${inv.status})`);
    const password = randomBytes(18).toString("base64url");
    const a = await c.hubRequest(t, "POST", `/invite/${token}`, { body: new URLSearchParams({ email: "qa-owner@example.test", password, password2: password, label: "QA" }) });
    S.owner = sessionOf(a) ?? c.refuse(`the owner's invite was not accepted (${a.status})`);
    const mac = await c.pairMac(t, S.owner, "QA 담당 Mac");
    F.ownerMac = mac.macToken; F.ownerId = mac.memberId;
    await beat(F.ownerMac);
    const owned = (await c.macCall(t, F.ownerMac, "GET", "/api/mac/repos")).repos.map((r) => r.name);
    if (!owned.includes("app-be")) c.refuse(`QA 담당 does not own app-be (owns ${owned})`);
    F.ownerBe = (await c.macCall(t, F.ownerMac, "POST", "/api/mac/link", { repoId: repoId("app-be") })).token;
    F.project = (await c.storyCall(t, S.link, "POST", "/api/link/story/projects", { name: "QA kit 흐름", repos: [{ repoId: repoId("app-be"), baseBranch: "main" }, { repoId: repoId("app-fe"), baseBranch: "main" }] })).projectId;
    F.hPl = randomBytes(16).toString("hex"); F.hOwner = randomBytes(16).toString("hex");
    writeFileSync(join(stateDir, "session.owner"), S.owner, { mode: 0o600 });
  } else if (command === "beat") {
    // A running Office's Mac heartbeat, and its links' calls each claim tick (what makes a repo "reached", store.ts).
    for (const who of args) {
      await beat(who === "owner" ? F.ownerMac : S.mac);
      for (const l of who === "owner" ? [F.ownerBe] : [S.link, F.plFe]) await c.storyCall(t, l, "GET", "/api/link/story/kit");
    }
  }
  else if (command === "start") {
    // start <name> <0|1 직접 수행>
    const [name, direct] = args;
    const fields = { csrf: csrfOf(await page(S.pl, `/projects/${F.project}/new-story`)), title: `QA ${name} 쿠폰 만료 알림`, intent: "쿠폰이 만료되기 전에 알림을 보내고 싶어요. 백엔드는 알림을 보내고 화면은 배너를 보여 줍니다." };
    if (direct === "1") fields.direct = "on";
    const a = await form(S.pl, `/projects/${F.project}/plans`, fields);
    F.plans[name] = /^\/plans\/([^/?#]+)$/.exec(a.headers.location ?? "")?.[1] ?? c.refuse(`POST /projects/<id>/plans answered ${a.status}`);
  } else if (command === "split-lease") {
    const l = (await c.storyCall(t, S.link, "POST", "/api/link/story/kit-split-next", { holder: F.hPl })).lease ?? c.refuse("kit-split-next gave no lease");
    if (l.plan.id !== F.plans[args[0]]) c.refuse(`kit-split-next leased another plan (${l.plan.title})`);
    F.split = { leaseId: l.leaseId, revision: l.revision, planId: l.plan.id, direct: l.plan.direct, repos: l.plan.repos.map((r) => r.name) };
  } else if (command === "split-result") {
    // split-result <name> <repo,repo…> | failed
    const l = (await c.storyCall(t, S.link, "POST", "/api/link/story/kit-split-next", { holder: F.hPl })).lease ?? c.refuse("kit-split-next gave no lease");
    const result = args[1] === "failed" ? { kind: "failed", reason: "레포 나누기 제안을 만들지 못했습니다: QA가 일부러 멈춘 차례입니다.\nclaude가 답하지 않았습니다(QA)." }
      : { kind: "proposal", shares: args[1].split(",").map((n) => ({ repoId: repoId(n), text: TEXT[n] })) };
    await c.storyCall(t, S.link, "POST", "/api/link/story/kit-split-result", { holder: F.hPl, planId: l.plan.id, leaseId: l.leaseId, revision: l.revision, result });
  } else if (command === "split-retry" || command === "cancel") {
    const plan = F.plans[args[0]];
    const html = await page(S.pl, `/plans/${plan}`);
    const fields = { csrf: csrfOf(html), revision: /name="revision" value="(\d+)"/.exec(html)?.[1] };
    if (command === "cancel") fields.confirm = "yes";
    const a = await form(S.pl, `/plans/${plan}/${command === "cancel" ? "cancel" : "retry"}`, fields);
    if (a.status !== 303 && a.status !== 302) c.refuse(`POST /plans/<id>/${command} answered ${a.status}`);
  } else if (command === "confirm") {
    // confirm <name> <repo:order[:text],…> (a repo left out is unticked)
    const plan = F.plans[args[0]];
    const html = await page(S.pl, `/plans/${plan}`);
    const want = new Map(args[1].split(",").map((s) => { const [n, o, ...txt] = s.split(":"); return [repoId(n), { order: o, text: txt.join(":") }]; }));
    const fields = [["csrf", csrfOf(html)], ["revision", /name="revision" value="(\d+)"/.exec(html)?.[1]]];
    for (const [name, id] of Object.entries(F.repos).filter(([n]) => n === "app-be" || n === "app-fe")) {
      fields.push(["row", id]);
      const w = want.get(id);
      if (w) fields.push(["repo", id]);
      fields.push([`text-${id}`, w?.text || TEXT[name]], [`order-${id}`, w?.order ?? "2"]);
    }
    const a = await c.hubRequest(t, "POST", `/plans/${plan}/confirm`, { cookie: S.pl, body: new URLSearchParams(fields) });
    if (a.status !== 303 && a.status !== 302) c.refuse(`POST /plans/<id>/confirm answered ${a.status}`);
  } else if (command === "lease") {
    // lease <who> <name>: the executor's Office takes its next share (none: prints it and leaves no lease)
    const [who, name] = args;
    const l = (await c.storyCall(t, linkOf(who), "POST", "/api/link/story/kit-share-next", { holder: holderOf(who) })).lease;
    if (!l) { delete F.leases[who]; writeFileSync(join(stateDir, `lease.${who}`), "none\n"); return; }
    if (l.share.planId !== F.plans[name]) c.refuse(`${who} leased a share of another plan`);
    F.leases[who] = { leaseId: l.leaseId, shareId: l.share.shareId, repo: l.share.repo.name };
    writeFileSync(join(stateDir, `lease.${who}`), `${l.share.repo.name} ${l.share.shareId}\n`);
    writeFileSync(join(stateDir, `share.${who}.json`), JSON.stringify(l.share), { mode: 0o600 });
    (F.shares ??= {})[`${name}_${l.share.repo.name.replace("-", "_")}`] = l.share.shareId;
  } else if (command === "report") {
    // report <who> <talk|plan|building|small|review|fe-review|accepted|failed>
    const [who, what] = args;
    const sh = JSON.parse(readFileSync(join(stateDir, `share.${who}.json`), "utf8"));
    const { kitFirstRequest } = await import(join(root, "src/team/kit-session.ts"));
    const first = sh.messages.length === 0 ? { request: kitFirstRequest(sh) } : {};
    if (first.request) writeFileSync(join(stateDir, `request.${who}.txt`), first.request);
    const r = {
      talk: { stage: "talking", message: K.talk, ...first },
      plan: { stage: "plan", message: "계획을 썼습니다: docs/stories/coupon-expiry.md. 읽고 승인해 주세요.", plan: { path: "docs/stories/coupon-expiry.md", text: K.plan } },
      building: { stage: "building", message: K.building, plan: { path: "docs/stories/coupon-expiry.md", text: K.plan.replace("Status: Draft", "Status: Approved") } },
      small: { stage: "building", message: K.small, ...first },
      review: { stage: "review", message: K.reviewMsg, review: { path: "docs/stories/coupon-expiry.review.md", text: K.review } },
      "fe-review": { stage: "review", message: K.feReport, review: { path: "kit의 보고(최종 리뷰 파일 없음)", text: K.feReport } },
      accepted: { stage: "accepted", message: "수락을 받았습니다.", commit: (who === "owner-be" ? "b" : "f").repeat(40).replace(/^./, "a") },
      failed: { stage: "failed", reason: "kit 차례가 끝나지 못했습니다: QA가 일부러 멈춘 차례입니다.\nclaude: 차례가 10분 안에 끝나지 않았습니다(QA)." },
    }[what] ?? c.refuse(`unknown report ${what}`);
    await report(who, r.stage, Object.fromEntries(Object.entries(r).filter(([k]) => k !== "stage")));
    writeFileSync(join(stateDir, `said.${who}.${what}.json`), JSON.stringify(r));
  } else if (command === "progress") {
    // progress <who>: while the turn runs, the Office tells the Hub the kit's files show it building (D38, E4)
    const [who] = args;
    const l = shareOf(who);
    const fresh = (await c.storyCall(t, linkOf(who), "POST", "/api/link/story/kit-share-next", { holder: holderOf(who) })).lease;
    if (!fresh || fresh.share.shareId !== l.shareId) c.refuse(`kit-share-next for ${who} did not give the share back`);
    await c.storyCall(t, linkOf(who), "POST", "/api/link/story/kit-share-progress", { holder: holderOf(who), shareId: l.shareId, leaseId: fresh.leaseId, turn: fresh.share.turn, stage: "building" });
  } else if (command === "merged") {
    const [who, kind] = args;
    const l = shareOf(who);
    const fresh = (await c.storyCall(t, linkOf(who), "POST", "/api/link/story/kit-share-next", { holder: holderOf(who) })).lease ?? c.refuse("no lease to merge");
    const result = kind === "failed" ? { kind: "failed", reason: "PR을 머지하지 못했습니다: QA가 일부러 멈춘 머지입니다." } : { kind: "merged", prUrl: "https://example.test/team/app-be/pull/7", mergeCommit: "c".repeat(40) };
    await c.storyCall(t, linkOf(who), "POST", "/api/link/story/kit-share-merged", { holder: holderOf(who), shareId: l.shareId, leaseId: fresh.leaseId, result });
  } else if (command === "pl") {
    // pl <name> <who> <send|approve|accept|fix|redirect|retry|stale-send> [text]: the PL's button on /plans/<id>; as <owner>: pl-as-owner
    const [name, who, action, ...words] = args;
    const plan = F.plans[name], shareId = shareOf(who).shareId;
    const path = { send: "send", "stale-send": "send", approve: "approve", accept: "review", fix: "review", redirect: "review", retry: "retry" }[action];
    const f = await shareFormOf(plan, shareId, path);
    const fields = { csrf: f.csrf, turn: action === "stale-send" ? String(Number(f.turn) - 1) : f.turn };
    if (path === "send") fields.text = words.join(" ");
    if (action === "approve") fields.hash = f.hash;
    if (path === "review") { fields.verdict = action; if (action !== "accept") fields.note = words.join(" "); }
    const a = await c.hubRequest(t, "POST", `/plans/${plan}/shares/${shareId}/${path}`, { cookie: S.pl, body: new URLSearchParams(fields) });
    writeFileSync(join(stateDir, "pl.answer"), `${a.status}\n`);
    writeFileSync(join(stateDir, "pl.body.html"), a.text ?? "");
  } else if (command === "owner-try") {
    // The owner (not the PL) sends the share's PL forms with the PL's turn: each must be refused.
    const [name, who] = args;
    const plan = F.plans[name], shareId = shareOf(who).shareId;
    const own = await page(S.owner, `/plans/${plan}`);
    const turn = /name="turn" value="(\d+)"/.exec(await page(S.pl, `/plans/${plan}`))?.[1] ?? "1";
    const out = [];
    for (const [p, extra] of [["send", { text: "담당자의 답" }], ["approve", { hash: "0".repeat(64) }], ["review", { verdict: "accept" }]]) {
      const a = await c.hubRequest(t, "POST", `/plans/${plan}/shares/${shareId}/${p}`, { cookie: S.owner, body: new URLSearchParams({ csrf: csrfOf(own), turn, ...extra }) });
      out.push(`${p} ${a.status}`);
    }
    writeFileSync(join(stateDir, "owner.try"), out.join("\n") + "\n");
    writeFileSync(join(stateDir, "owner.page.html"), own);
  } else c.refuse(`unknown command ${command}`);
  writeFileSync(file, JSON.stringify(S), { mode: 0o600 });
  ids();
});
JS
# flow <command> [args…]: one step of the flow, on the e7 Hub's state.
flow() { local st="$T/flow/state"; node "$T/flow.mjs" "$ROOT" "$BASE_URL" "$st" "$@" >"$st/flow.$1.log" 2>&1
  tail -1 "$st/flow.$1.log" | grep -q 'RESULT: OK' || { echo "FAIL setup: flow $*: $(tail -1 "$st/flow.$1.log")"; status=1; return 1; }; }
fcheck() { local st="$T/flow/state"
  BASE_URL="$BASE_URL" QA_SESSIONS="$st" FLOW_STATE="$st" bash qa/hub-story-runs-on-kit.sh "$@" || status=1; }
# proxy_start <session file>: a local proxy that signs a browser in as that session (docs/qa.md: router-mode Hub in a
# browser); its port in $T/proxy.port. a11y <label> <path…>: the axe scan of those pages through it.
proxy_start() { [ -n "$PROXY_PID" ] && return 0; : >"$T/proxy.port"
  node -e '
const http=require("http"),fs=require("fs");const [port,sess]=process.argv.slice(1);const cookie="pazmo_hub="+fs.readFileSync(sess,"utf8").trim();
const s=http.createServer((q,r)=>{const h={...q.headers,host:"hub.example.test",cookie};if(q.headers.origin)h.origin="https://hub.example.test";
const o=http.request({host:"127.0.0.1",port,path:q.url,method:q.method,headers:h},(u)=>{const hs={...u.headers};delete hs["set-cookie"];r.writeHead(u.statusCode,hs);u.pipe(r)});
o.on("error",()=>{r.writeHead(502);r.end()});q.pipe(o)});s.listen(Number(process.env.PROXY_PORT||0),"127.0.0.1",()=>console.log(s.address().port));
process.on("SIGTERM",()=>process.exit(0));' "$PORT" "$1" >"$T/proxy.port" &
  PROXY_PID=$!; for _ in $(seq 1 20); do [ -s "$T/proxy.port" ] && break; sleep 0.5; done; }
a11y() { local label=$1; shift; proxy_start "$T/flow/state/session.pl"
  A11Y_BASE="http://127.0.0.1:$(cat "$T/proxy.port")" A11Y_PATHS="$*" fcheck "a11y:$label"
  # QA_PAUSE=1: waits here for the agent's browser checks (keyboard, narrow) of the same pages.
  if [ "${QA_PAUSE:-}" = 1 ]; then echo "PAUSED $label: http://127.0.0.1:$(cat "$T/proxy.port")$1 (PL signed in); touch $T/go.$label to go on"
    until [ -e "$T/go.$label" ]; do flow beat pl owner >/dev/null 2>&1; sleep 5; done; fi; }
flow_scenario() { hub_scenario flow
  flow setup || return
  # E2 and the split's states: nothing yet, the PL's Office writing, stopped with its reason and 다시 시도.
  flow start p1 0; fcheck split:empty:p1
  flow split-lease p1; fcheck split:writing:p1
  flow split-result p1 failed; fcheck split:stopped:p1
  flow split-retry p1; flow split-lease p1
  # The AI proposes app-fe first; the PL puts app-be first and rewrites app-fe's line (E2).
  flow split-result p1 app-fe,app-be; fcheck E2:proposal:p1
  . "$T/flow/state/flow.ids"; a11y split "/projects/$FLOW_PROJECT/new-story" "/plans/$PLAN_p1"
  flow beat owner pl; flow confirm p1 "app-be:1,app-fe:2:쿠폰 화면에 만료 3일 전 알림 배너를 보여 준다 (PL이 고침)"; fcheck E3:shares:p1
  # E9: QA 담당's Mac stops reporting. Meanwhile E6, a plan of its own with 직접 수행: the AI proposes app-be only;
  # the PL takes app-be out and adds app-fe. Then it is cancelled so that it holds no share of the PL's Office.
  off_since=$(date +%s)
  flow start p6 1; flow split-lease p6; flow split-result p6 app-be; fcheck E6:proposal:p6
  flow confirm p6 "app-fe:1"; fcheck E6:shares:p6
  flow lease pl-fe p6; fcheck E6:lease:p6
  flow cancel p6
  while [ $(( $(date +%s) - off_since )) -lt 190 ]; do flow beat pl; sleep 20; done
  fcheck E9:off:p1
  flow beat owner pl; fcheck E9:back:p1
  flow lease owner-be p1; fcheck E9:taken:p1
  # E3, E4: the kit's first words, the PL's answer, the plan and 계획 승인; PL only (Unchanged); a stale 보내기 keeps the text.
  flow report owner-be talk; fcheck E3:talk:p1; a11y talk "/plans/$PLAN_p1"
  flow owner-try p1 owner-be; fcheck PL-only:p1
  flow pl p1 owner-be stale-send "그사이 화면이 바뀌어도 남아야 할 답"; fcheck states:kept:p1
  flow pl p1 owner-be send "3일 전으로 해 주세요."; fcheck E4:sent:p1
  flow report owner-be plan; fcheck E4:plan:p1; a11y plan "/plans/$PLAN_p1"
  # D38: 계획 승인 alone makes the box 만들고 확인, before the turn's report.
  flow pl p1 owner-be approve; fcheck E4:approved:p1; flow report owner-be building; fcheck E4:building:p1
  # The PL writes while the kit builds; that turn stops: its reason, 다시 하기, and the answers stay.
  flow pl p1 owner-be send "진행 상황을 알려 주세요."; flow report owner-be failed; fcheck states:share-stopped:p1
  flow pl p1 owner-be retry; flow lease owner-be p1
  # E5: the final review, 고쳐서 수락, then 수락; app-be merges and app-fe starts with app-be's accepted result.
  flow report owner-be review; fcheck E5:review:p1; a11y review "/plans/$PLAN_p1"
  flow pl p1 owner-be fix "배너 문구를 고쳐 주세요"; flow report owner-be review; fcheck E5:fix:p1
  flow pl p1 owner-be accept; flow report owner-be accepted; fcheck E5:accepted:p1
  flow merged owner-be merged; fcheck E5:merged:p1
  # D38: while small work's first turn still runs, the Office's progress makes the box 만들고 확인.
  flow lease pl-fe p1; flow progress pl-fe; fcheck E4:progress:p1; flow report pl-fe small; fcheck E5:next:p1 E4:small:p1
  flow pl p1 pl-fe send "계속해 주세요."; flow report pl-fe fe-review; flow pl p1 pl-fe accept; flow report pl-fe accepted; fcheck E5:done:p1
  flow merged pl-fe failed; fcheck F7:merge-failed:p1; a11y done "/plans/$PLAN_p1"
  if [ "${1:-}" = --serve ]; then echo "Serving http://127.0.0.1:$(cat "$T/proxy.port")/plans/$PLAN_p1 (signed in as the PL qa-pl@example.test)"; wait "$APP_PID"; exit 0; fi
  if [ -n "$PROXY_PID" ]; then kill "$PROXY_PID" 2>/dev/null; PROXY_PID=""; fi
  stop_hub; }
if [ "${QA_ONLY:-}" = FLOW ]; then flow_scenario "${1:-}"; finish; fi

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
[ "${QA_ONLY:-}" = E8 ] || { e10_scenario; flow_scenario; }

cleanup; APP_PID=""; PROXY_PID=""; trap - EXIT
pid=$(lsof -ti "tcp:$PORT" 2>/dev/null | head -1)
echo "Left running: ${pid:+$pid $PORT}${pid:-none}"
exit $status
