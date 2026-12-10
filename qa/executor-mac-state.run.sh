#!/usr/bin/env bash
set -u
# Whole QA run for docs/stories/executor-mac-state.md (E1, E2), no model needed.
# Run: [QA_KIT_SOURCE=<a local git copy of the public kit>] bash qa/executor-mac-state.run.sh [--serve]
#   One local Hub (`pazmo-office hub`, its own CA) on a fresh empty data folder whose kit source is a clone of
#   QA_KIT_SOURCE (never the network). Its test data is made through the Hub's own routes: the first admin as the PL with
#   a paired test Mac, four repos the PL registers, and four test members the PL invites, one per repo (so each is that
#   repo's executor when 직접 수행 is off, D14):
#     app-none  QA 하나: no Mac (never reached the Hub)
#     app-off   QA 둘:   a paired test Mac that sends heartbeats, then stops (off once MAC_OFFLINE_MS has passed)
#     app-idle  QA 셋:   a paired test Mac, heartbeat idle throughout
#     app-work  QA 넷:   a paired test Mac, heartbeat working throughout
#   Two kit plans of a project of the four repos, each with a split proposal the PL's Office link posts through
#   kit-split-next and kit-split-result: plan "team" (직접 수행 off) and plan "direct" (직접 수행 on, the PL runs all).
#   QA_PHASE=early checks run at once (QA 둘's and the PL's Macs still on); then the run waits past MAC_OFFLINE_MS while
#   QA 셋 and QA 넷 keep sending heartbeats, and QA_PHASE=late checks run (QA 둘's and the PL's Macs off).
#   Test passwords are random, kept in the temp folder and never printed.
# Needs an agent: none
cd "$(git rev-parse --show-toplevel)" || exit 1
ROOT=$(pwd)
T=$(mktemp -d) || exit 1
T=$(cd "$T" && pwd -P) || exit 1
APP_PID=""
cleanup() { if [ -n "$APP_PID" ]; then pkill -P "$APP_PID" 2>/dev/null; kill "$APP_PID" 2>/dev/null; fi; rm -rf "${T:?}"; }
trap cleanup EXIT
export PATH="$HOME/.nvm/versions/node/v24.19.0/bin:/opt/homebrew/opt/node@24/bin:$PATH"
KIT_SOURCE="${QA_KIT_SOURCE:-$HOME/.claude/plugins/marketplaces/pazmo-story-to-dev}"
git -C "$KIT_SOURCE" rev-parse --verify -q HEAD >/dev/null \
  || { echo "Not run: set QA_KIT_SOURCE to a local git copy of the public kit (never the network)"; exit 2; }
free_port() { node -e 'const s=require("net").createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})'; }
PORT="${PORT:-$(free_port)}"
BASE_URL="https://127.0.0.1:$PORT"
kgit() { git -C "$1" -c user.name="QA" -c user.email="qa@example.test" -c commit.gpgsign=false "${@:2}"; }

# The kit for the Hub: a full copy keeps its history; a shallow one becomes one commit with the same files.
if [ "$(git -C "$KIT_SOURCE" rev-parse --is-shallow-repository)" = false ]; then
  git clone -q --no-local -- "$KIT_SOURCE" "$T/kit" || { echo "FAIL setup: clone of QA_KIT_SOURCE"; exit 2; }
else
  git init -q -b main "$T/kit" && git -C "$KIT_SOURCE" archive HEAD | tar -x -C "$T/kit" && kgit "$T/kit" add -A \
    && kgit "$T/kit" commit -q -m "kit (QA base)" || { echo "FAIL setup: copy of QA_KIT_SOURCE"; exit 2; }
fi

mkdir -p "$T/hub" "$T/state" && chmod 700 "$T/state"
PAZMO_HUB_KIT_SOURCE="$T/kit" node bin/pazmo-office.mjs hub --host 127.0.0.1 --port "$PORT" --data-dir "$T/hub" >"$T/hub.log" 2>&1 &
APP_PID=$!
CA="$T/hub/team-hub/tls/ca.pem"
ready() { [ -f "$CA" ] && curl -s -o /dev/null --cacert "$CA" "$BASE_URL/"; }
for _ in $(seq 1 600); do ready && break; sleep 1; done
ready || { echo "FAIL setup: app not ready"; tail -20 "$T/hub.log"; exit 2; }

cat >"$T/fixture.mjs" <<'JS'
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
const [root, hub, stateDir, command, ...rest] = process.argv.slice(2);
const c = await import(join(root, "scripts/qa-hub-client.mjs"));
const t = c.hubTarget({ hub });
t.ca.push(readFileSync(process.env.HUB_CA, "utf8"));
const file = join(stateDir, "state.json");
const S = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
const csrfOf = (html) => /name="csrf" value="([^"]+)"/.exec(html)?.[1] ?? c.refuse("no csrf on the page");
const sessionOf = (a) => [a.headers["set-cookie"] ?? []].flat().map((l) => /^pazmo_hub=([^;]+)/.exec(l)?.[1]).find(Boolean);
const page = async (session, path) => (await c.hubRequest(t, "GET", path, { cookie: session })).text;
const form = (session, path, fields) => c.hubRequest(t, "POST", path, { cookie: session, body: new URLSearchParams(fields) });
const beat = (m, state = "idle") => c.macCall(t, m, "POST", "/api/mac/heartbeat", { state, detail: null, until: null });
const hubLine = () => readFileSync(join(stateDir, "..", "hub.log"), "utf8").split("\n").map((l) => { try { return JSON.parse(l); } catch { return null; } }).find((j) => j && j.adminInvite) ?? c.refuse("no adminInvite in the Hub's output");
const accept = async (token, email) => {
  const password = randomBytes(18).toString("base64url");
  const a = await c.hubRequest(t, "POST", `/invite/${token}`, { body: new URLSearchParams({ email, password, password2: password, label: "QA" }) });
  return sessionOf(a) ?? c.refuse(`the invite for ${email} was not accepted (${a.status})`);
};
// One member per repo: [repo, member name, email, Mac (none | a heartbeat state)].
const TEAM = [["app-none", "QA 하나", "qa-none@example.test", "none"], ["app-off", "QA 둘", "qa-off@example.test", "idle"],
  ["app-idle", "QA 셋", "qa-idle@example.test", "idle"], ["app-work", "QA 넷", "qa-work@example.test", "working"]];
const TEXT = { "app-none": "주문 API를 더한다", "app-off": "주문 화면을 만든다", "app-idle": "주문 알림을 보낸다", "app-work": "주문 통계를 낸다" };
await c.runFixture(async () => {
  if (command === "setup") {
    const token = /\/invite\/([A-Za-z0-9_-]{43})/.exec(hubLine().adminInvite)?.[1] ?? c.refuse("no invite link");
    S.pl = await accept(token, "qa-pl@example.test");
    const mac = await c.pairMac(t, S.pl, "QA PL Mac");
    S.plMac = mac.macToken;
    await beat(S.plMac);
    S.repos = {};
    for (const [repo] of TEAM) {
      await form(S.pl, "/repos", { csrf: csrfOf(await page(S.pl, "/repos")), name: repo, remote: `https://example.test/team/${repo}.git` });
      S.repos[repo] = (await c.macCall(t, S.plMac, "GET", "/api/mac/repos")).repos.find((r) => r.name === repo)?.repoId ?? c.refuse(`${repo} was not registered`);
    }
    S.link = (await c.macCall(t, S.plMac, "POST", "/api/mac/link", { repoId: S.repos["app-idle"] })).token;
    S.macs = {}; S.sessions = {};
    for (const [repo, name, email, state] of TEAM) {
      const inv = await form(S.pl, "/invites", { csrf: csrfOf(await page(S.pl, "/members")), name, email, repo: S.repos[repo] });
      const token = /\/invite\/([A-Za-z0-9_-]{43})/.exec(inv.text)?.[1] ?? c.refuse(`no invite link for ${name} (${inv.status})`);
      S.sessions[repo] = await accept(token, email);
      if (state === "none") continue;
      const m = await c.pairMac(t, S.sessions[repo], `${name} Mac`);
      if (m.memberName !== name) c.refuse(`the Mac was paired for ${m.memberName}, not ${name}`);
      S.macs[repo] = m.macToken;
      await beat(m.macToken, state);
    }
    S.project = (await c.storyCall(t, S.link, "POST", "/api/link/story/projects", { name: "QA Mac 상태 프로젝트", repos: TEAM.map(([r]) => ({ repoId: S.repos[r], baseBranch: "main" })) })).projectId;
    writeFileSync(join(stateDir, "session.pl"), S.pl, { mode: 0o600 });
    writeFileSync(join(stateDir, "session.member"), S.sessions["app-idle"], { mode: 0o600 });
  } else if (command === "kitready") {
    if (!(await page(S.pl, `/projects/${S.project}/new-story`)).includes("진행합니다")) c.refuse("the new Story page names no kit version yet");
  } else if (command === "plan") {
    // plan <label> <0|1 직접 수행>: the PL starts a kit plan on the web; the PL's Office posts the split proposal of all four repos.
    const [label, direct] = rest;
    await beat(S.plMac);
    const fields = { csrf: csrfOf(await page(S.pl, `/projects/${S.project}/new-story`)), title: `QA Mac 상태 ${label}`, intent: "주문 기능을 레포 넷에 나눠 만들고 싶습니다." };
    if (direct === "1") fields.direct = "on";
    const made = await form(S.pl, `/projects/${S.project}/plans`, fields);
    const planId = /^\/plans\/([^/?#]+)$/.exec(made.headers.location ?? "")?.[1] ?? c.refuse(`POST /projects/<id>/plans answered ${made.status}`);
    const holder = randomBytes(16).toString("hex");
    const l = (await c.storyCall(t, S.link, "POST", "/api/link/story/kit-split-next", { holder })).lease ?? c.refuse("kit-split-next gave no lease");
    if (l.plan.id !== planId) c.refuse(`kit-split-next leased another plan (${l.plan.title})`);
    await c.storyCall(t, S.link, "POST", "/api/link/story/kit-split-result", { holder, planId, leaseId: l.leaseId, revision: l.revision,
      result: { kind: "proposal", shares: TEAM.map(([r]) => ({ repoId: S.repos[r], text: TEXT[r] })) } });
    writeFileSync(join(stateDir, `plan.${label}`), planId);
  } else if (command === "beat") {
    // beat <repo…>: those members' Macs send a heartbeat in their own state.
    for (const repo of rest) await beat(S.macs[repo], TEAM.find(([r]) => r === repo)[3]);
  } else c.refuse(`unknown command ${command}`);
  writeFileSync(file, JSON.stringify(S), { mode: 0o600 });
});
JS
fixture() { local name="$1"; shift
  HUB_CA="$CA" node "$T/fixture.mjs" "$ROOT" "$BASE_URL" "$T/state" "$@" >"$T/state/fixture.$name.log" 2>&1
  tail -1 "$T/state/fixture.$name.log" | grep -q 'RESULT: OK' || { echo "FAIL setup: fixture $name:"; grep -m1 -A3 "RESULT: FAILED" "$T/state/fixture.$name.log"; exit 2; }; }
fixture setup setup
kit_ok=""; for _ in $(seq 1 40); do HUB_CA="$CA" node "$T/fixture.mjs" "$ROOT" "$BASE_URL" "$T/state" kitready 2>&1 | tail -1 | grep -q 'RESULT: OK' && { kit_ok=1; break; }; sleep 3; done
[ -n "$kit_ok" ] || { echo "FAIL setup: the Hub never showed its kit version"; tail -5 "$T/hub.log"; exit 2; }
fixture plan.team plan team 0
fixture plan.direct plan direct 1

status=0
if [ "${1:-}" != "--serve" ]; then
  BASE_URL="$BASE_URL" HUB_CA="$CA" QA_STATE="$T/state" QA_PHASE=early bash qa/executor-mac-state.sh || status=1
fi
# QA 둘's and the PL's Macs send nothing more; QA 셋 and QA 넷 keep theirs on. MAC_OFFLINE_MS is 180 s.
echo "     waiting 200 s for the Macs that stopped sending heartbeats to count as off"
for _ in 1 2 3 4; do fixture beat beat app-idle app-work; sleep 50; done
fixture beat beat app-idle app-work
if [ "${1:-}" = "--serve" ]; then
  echo "Serving $BASE_URL (CA $CA); plans $(cat "$T/state/plan.team") (team) and $(cat "$T/state/plan.direct") (직접 수행)"
  echo "  PL session in $T/state/session.pl, member QA 셋's in $T/state/session.member (cookie pazmo_hub)"
  wait "$APP_PID"; exit 0
fi
BASE_URL="$BASE_URL" HUB_CA="$CA" QA_STATE="$T/state" QA_PHASE=late bash qa/executor-mac-state.sh || status=1
cleanup; APP_PID=""; trap - EXIT
pid=$(lsof -ti "tcp:$PORT" 2>/dev/null | head -1)
echo "Left running: ${pid:+$pid $PORT}${pid:-none}"
exit $status
