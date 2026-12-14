#!/usr/bin/env bash
set -u
# Whole QA run for docs/stories/share-pool-distribution.md, no model needed.
# Run: [QA_KIT_SOURCE=<a local git copy of the public kit>] [QA_PAUSE=1] bash qa/share-pool-distribution.run.sh [--serve]
#   The Hub is a router-mode Hub (docs/qa.md) on a fresh empty data folder whose kit source is a clone of QA_KIT_SOURCE
#   (default: this Mac's pazmo-story-to-dev marketplace copy; never the network). Test data through the Hub's own routes:
#   the first admin as the PL "QA PL", members QA 담당 A, QA 담당 B (owners of pazmo-story-test-be with the PL), QA 담당 C,
#   QA 담당 D (owners of app-e6 with the PL), each with a paired test Mac and the links of the repos they own, and one
#   project of both repos. The Offices are played through the link API (kit-share-next with and without `held`,
#   heartbeats with `running`, turn reports, merge reports with a `conflict`): no kit, no claude, no GitHub.
#   H1: the test data and two plans are made on the Hub of the base commit 6382c15 (`git archive`, using this checkout's
#   node_modules); A's Office takes the first plan's share; then this branch's Hub starts on that same data folder.
#   H2: at the end, the base commit's Hub starts again on the data this branch's Hub left (a rollback).
#   QA_PAUSE=1: the checks stop at each state the agent checks (keyboard, narrow, states) until $T/state/go.<label>
#   exists; $T/state/paused.<label> names the page; QA_PROXY (printed) signs a browser in as the PL.
#   --serve: the Hub with the test data made (on this branch's Hub after H1), behind the sign-in proxy, until stopped.
# Needs an agent: quality: keyboard, quality: narrow, quality: states (QA_PAUSE=1, through the printed proxy address)
# Test passwords are random, kept in the temp folder and never printed; Mac and link tokens stay in a mode 600 file.
cd "$(git rev-parse --show-toplevel)" || exit 1
ROOT=$(pwd)
T=$(mktemp -d) || exit 1
T=$(cd "$T" && pwd -P) || exit 1
APP_PID=""
PROXY_PID=""
cleanup() {
  if [ -n "$PROXY_PID" ]; then kill "$PROXY_PID" 2>/dev/null; fi
  if [ -n "$APP_PID" ]; then pkill -P "$APP_PID" 2>/dev/null; kill "$APP_PID" 2>/dev/null; fi
  rm -rf "${T:?}"
}
trap cleanup EXIT
export PATH="$HOME/.nvm/versions/node/v24.19.0/bin:/opt/homebrew/opt/node@24/bin:$PATH"
MODE="${1:-}"
BASE_COMMIT=6382c15ba8f57b97f06906527f3382f00b714497
KIT_SOURCE="${QA_KIT_SOURCE:-$HOME/.claude/plugins/marketplaces/pazmo-story-to-dev}"
git -C "$KIT_SOURCE" rev-parse --verify -q HEAD >/dev/null \
  || { echo "Not run: set QA_KIT_SOURCE to a local git copy of the public kit (never the network)"; exit 2; }
free_port() { node -e 'const s=require("net").createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})'; }
PORT="${PORT:-$(free_port)}"
BASE_URL="http://127.0.0.1:$PORT"
kgit() { git -C "$1" -c user.name="QA" -c user.email="qa@example.test" -c commit.gpgsign=false "${@:2}"; }
ready() { curl -s -o /dev/null -H "Host: hub.example.test" "$BASE_URL/"; }
# start_hub <code folder> <log>: a router-mode Hub on $PORT and the data folder $T/hub, its kit the clone $T/kit.
start_hub() {
  (cd "$1" && PAZMO_HUB_PUBLIC_URL=https://hub.example.test PAZMO_HUB_LISTEN=127.0.0.1:$PORT PAZMO_HUB_DATA_DIR="$T/hub" PAZMO_HUB_KIT_SOURCE="$T/kit" \
    exec node bin/pazmo-hub.mjs) >>"$2" 2>&1 &
  APP_PID=$!
  local _
  for _ in $(seq 1 600); do ready && return 0; sleep 1; done
  echo "FAIL setup: app not ready"; tail -20 "$2"; exit 2
}
stop_hub() {
  if [ -n "$APP_PID" ]; then pkill -P "$APP_PID" 2>/dev/null; kill "$APP_PID" 2>/dev/null; wait "$APP_PID" 2>/dev/null; APP_PID=""; fi
  local _; for _ in $(seq 1 30); do lsof -ti "tcp:$PORT" >/dev/null 2>&1 || return 0; sleep 1; done
  echo "FAIL setup: the Hub on port $PORT did not stop"; exit 2
}

# The kit for the Hub: a full copy keeps its history; a shallow one becomes one commit with the same files.
if [ "$(git -C "$KIT_SOURCE" rev-parse --is-shallow-repository)" = false ]; then
  git clone -q --no-local -- "$KIT_SOURCE" "$T/kit" || { echo "FAIL setup: clone of QA_KIT_SOURCE"; exit 2; }
else
  git init -q -b main "$T/kit" && git -C "$KIT_SOURCE" archive HEAD | tar -x -C "$T/kit" && kgit "$T/kit" add -A \
    && kgit "$T/kit" commit -q -m "kit (QA base)" || { echo "FAIL setup: copy of QA_KIT_SOURCE"; exit 2; }
fi
# The base commit's Hub (H1, H2).
mkdir -p "$T/base" "$T/hub" "$T/state" && chmod 700 "$T/hub" "$T/state" || exit 2
git archive "$BASE_COMMIT" | tar -x -C "$T/base" && ln -s "$ROOT/node_modules" "$T/base/node_modules" \
  || { echo "FAIL setup: the base commit's Hub"; exit 2; }

cat >"$T/fixture.mjs" <<'JS'
// The test data, through the Hub's own routes (browser forms as the admin, the Mac API, the link API).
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
const form = (session, path, fields) => c.hubRequest(t, "POST", path, { cookie: session, body: fields instanceof URLSearchParams ? fields : new URLSearchParams(fields) });
const beat = (m) => c.macCall(t, m, "POST", "/api/mac/heartbeat", { state: "idle", detail: null, until: null });
const accept = async (token, email) => {
  const password = randomBytes(18).toString("base64url");
  const a = await c.hubRequest(t, "POST", `/invite/${token}`, { body: new URLSearchParams({ email, password, password2: password, label: "QA" }) });
  return sessionOf(a) ?? c.refuse(`the invite for ${email} was not accepted (${a.status})`);
};
const BE = "pazmo-story-test-be", E6 = "app-e6";
// A kit plan on the web's 새 Story, then the PL's Office proposes its split (one line per repo) on the PL's link.
const newPlan = async (title, repos, direct = false) => {
  const fields = { csrf: csrfOf(await page(S.pl, `/projects/${S.project}/new-story`)), title, intent: `${title}: QA가 만든 시험 기획입니다.` };
  if (direct) fields.direct = "on";
  const made = await form(S.pl, `/projects/${S.project}/plans`, fields);
  const planId = /^\/plans\/([^/?#]+)$/.exec(made.headers.location ?? "")?.[1] ?? c.refuse(`POST /projects/<id>/plans answered ${made.status}`);
  const holder = randomBytes(16).toString("hex");
  const l = (await c.storyCall(t, S.links.pl[BE], "POST", "/api/link/story/kit-split-next", { holder })).lease ?? c.refuse("kit-split-next gave no lease");
  if (l.plan.id !== planId) c.refuse(`kit-split-next leased another plan (${l.plan.title})`);
  await c.storyCall(t, S.links.pl[BE], "POST", "/api/link/story/kit-split-result", { holder, planId, leaseId: l.leaseId, revision: l.revision,
    result: { kind: "proposal", shares: repos.map((r) => ({ repoId: S.repos[r], text: `${r}에서 할 몫: ${title}` })) } });
  return planId;
};
const confirm = async (planId, repos) => {
  const html = await page(S.pl, `/plans/${planId}`);
  const revision = /name="revision" value="(\d+)"/.exec(html)?.[1] ?? c.refuse("no revision on the plan page");
  const f = new URLSearchParams({ csrf: csrfOf(html), revision });
  repos.forEach((r, i) => { f.append("row", S.repos[r]); f.append("repo", S.repos[r]); f.append(`order-${S.repos[r]}`, String(i + 1)); f.append(`text-${S.repos[r]}`, `${r}에서 할 몫`); });
  const a = await form(S.pl, `/plans/${planId}/confirm`, f);
  if (a.status !== 302 && a.status !== 303) c.refuse(`이대로 시작 answered ${a.status}`);
};
await c.runFixture(async () => {
  if (command === "setup") {
    const log = readFileSync(join(stateDir, "..", "hub.log"), "utf8").split("\n");
    const invite = log.map((l) => { try { return JSON.parse(l).adminInvite; } catch { return undefined; } }).find(Boolean) ?? c.refuse("no adminInvite in the Hub's output");
    S.pl = await accept(/\/invite\/([A-Za-z0-9_-]{43})/.exec(invite)?.[1] ?? c.refuse("no invite link"), "qa-pl@example.test");
    S.macs = {}; S.links = { pl: {} }; S.repos = {}; S.sessions = {}; S.members = {};
    const pl = await c.pairMac(t, S.pl, "QA PL Mac");
    S.macs.pl = pl.macToken; S.members.pl = pl.memberId;
    await beat(S.macs.pl);
    for (const repo of [BE, E6]) {
      await form(S.pl, "/repos", { csrf: csrfOf(await page(S.pl, "/repos")), name: repo, remote: `https://example.test/team/${repo}.git` });
      S.repos[repo] = (await c.macCall(t, S.macs.pl, "GET", "/api/mac/repos")).repos.find((r) => r.name === repo)?.repoId ?? c.refuse(`${repo} was not registered`);
      S.links.pl[repo] = (await c.macCall(t, S.macs.pl, "POST", "/api/mac/link", { repoId: S.repos[repo] })).token;
    }
    // A, B own pazmo-story-test-be; C, D own app-e6 (each with the PL). D's Mac is paired and never reports (off).
    for (const [who, name, repo] of [["a", "QA 담당 A", BE], ["b", "QA 담당 B", BE], ["c", "QA 담당 C", E6], ["d", "QA 담당 D", E6]]) {
      const inv = await form(S.pl, "/invites", { csrf: csrfOf(await page(S.pl, "/members")), name, email: `qa-${who}@example.test`, repo: S.repos[repo] });
      const token = /\/invite\/([A-Za-z0-9_-]{43})/.exec(inv.text)?.[1] ?? c.refuse(`no invite link for ${name} (${inv.status})`);
      S.sessions[who] = await accept(token, `qa-${who}@example.test`);
      const mac = await c.pairMac(t, S.sessions[who], `QA ${who.toUpperCase()} Mac`);
      S.macs[who] = mac.macToken; S.members[who] = mac.memberId;
      if (who !== "d") await beat(mac.macToken);
      S.links[who] = { [repo]: (await c.macCall(t, mac.macToken, "POST", "/api/mac/link", { repoId: S.repos[repo] })).token };
    }
    S.project = (await c.storyCall(t, S.links.pl[BE], "POST", "/api/link/story/projects", { name: "QA 몫 나누기 프로젝트",
      repos: [BE, E6].map((r) => ({ repoId: S.repos[r], baseBranch: "main" })) })).projectId;
    writeFileSync(join(stateDir, "session.pl"), S.pl, { mode: 0o600 });
  } else if (command === "h1") {
    // H1's starting state on the base commit's Hub: two plans of pazmo-story-test-be confirmed, both given to the first
    // owner by name (QA 담당 A, the old rule); A's Office (the previous version: no `held`) takes the first one's share.
    for (const m of ["pl", "a", "b", "c"]) await beat(S.macs[m]);
    S.h1 = {};
    for (const [k, title] of [["x1", "QA 업그레이드 전 기획 1"], ["x2", "QA 업그레이드 전 기획 2"]]) {
      S.h1[k] = await newPlan(title, [BE]);
      await confirm(S.h1[k], [BE]);
    }
    const l = (await c.storyCall(t, S.links.a[BE], "POST", "/api/link/story/kit-share-next", { holder: randomBytes(16).toString("hex") })).lease;
    if (!l || l.share.planId !== S.h1.x1) c.refuse(`A's Office did not take the first plan's share (${l ? l.share.planId : "none"})`);
    for (const m of ["pl", "a", "b", "c"]) await beat(S.macs[m]);
  } else c.refuse(`unknown command ${command}`);
  writeFileSync(file, JSON.stringify(S), { mode: 0o600 });
});
JS
fixture() { node "$T/fixture.mjs" "$ROOT" "$BASE_URL" "$T/state" "$1" >"$T/state/fixture.$1.log" 2>&1
  tail -1 "$T/state/fixture.$1.log" | grep -q 'RESULT: OK' || { echo "FAIL setup: fixture $1:"; grep -m1 -A3 "RESULT: FAILED" "$T/state/fixture.$1.log"; exit 2; }; }
# proxy_start <session file>: a local HTTP proxy that signs a browser (or the pinned axe CLI) in as that session on the
# router-mode Hub: every request goes to the Hub with its Host, a POST's Origin set to its public URL; the Hub's cookies
# are not passed back.
proxy_start() { : >"$T/proxy.port"
  node -e '
const http = require("http"), fs = require("fs");
const [port, sess, portFile] = process.argv.slice(1);
const cookie = "pazmo_hub=" + fs.readFileSync(sess, "utf8").trim();
const s = http.createServer((q, r) => {
  const h = { ...q.headers, host: "hub.example.test", cookie };
  if (q.headers.origin) h.origin = "https://hub.example.test";
  const o = http.request({ host: "127.0.0.1", port: Number(port), path: q.url, method: q.method, headers: h }, (u) => {
    const hs = { ...u.headers }; delete hs["set-cookie"]; r.writeHead(u.statusCode, hs); u.pipe(r); });
  o.on("error", () => { r.writeHead(502); r.end(); });
  q.pipe(o);
});
s.listen(0, "127.0.0.1", () => fs.writeFileSync(portFile, String(s.address().port)));
process.on("SIGTERM", () => process.exit(0));' "$PORT" "$1" "$T/proxy.port" 2>"$T/proxy.log" &
  PROXY_PID=$!
  local _; for _ in $(seq 1 40); do [ -s "$T/proxy.port" ] && break; sleep 0.25; done
  [ -s "$T/proxy.port" ] || { echo "FAIL setup: the sign-in proxy did not start: $(head -c 300 "$T/proxy.log")"; exit 2; }
  QA_PROXY="http://127.0.0.1:$(cat "$T/proxy.port")"; }

# H1: the test data and the plans from before the upgrade, on the base commit's Hub.
start_hub "$T/base" "$T/hub.log"
fixture setup
fixture h1
stop_hub
# This branch's Hub on the same data (the upgrade).
start_hub "$ROOT" "$T/hub.log"
proxy_start "$T/state/session.pl"
if [ "$MODE" = --serve ]; then
  echo "Serving $BASE_URL (router mode, Host hub.example.test)"
  echo "  PL qa-pl@example.test in a browser (signed in): $QA_PROXY/board; state (sessions, tokens; mode 600): $T/state"
  wait "$APP_PID"; exit 0
fi
[ "${QA_PAUSE:-}" = 1 ] && echo "Sign-in proxy for the agent's checks: $QA_PROXY (pauses: $T/state/paused.<label>, go with $T/state/go.<label>)"
BASE_URL="$BASE_URL" QA_STATE="$T/state" QA_PROXY="$QA_PROXY" QA_HUB_DATA="$T/hub" bash qa/share-pool-distribution.sh; status=$?
# H2: a rollback to the base commit's Hub on the data this branch's Hub left.
stop_hub
start_hub "$T/base" "$T/hub.log"
BASE_URL="$BASE_URL" QA_STATE="$T/state" QA_PROXY="" QA_PHASE=rollback bash qa/share-pool-distribution.sh || status=1
cleanup; APP_PID=""; PROXY_PID=""; trap - EXIT
pid=$(lsof -ti "tcp:$PORT" 2>/dev/null | head -1)
echo "Left running: ${pid:+$pid $PORT}${pid:-none}"
exit $status
