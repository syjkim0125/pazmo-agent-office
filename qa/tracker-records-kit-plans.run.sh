#!/usr/bin/env bash
# Whole QA run for docs/stories/tracker-records-kit-plans.md, no model needed. Run: bash qa/tracker-records-kit-plans.run.sh [--serve]
#   The Hub is a router-mode Hub (docs/qa.md) on a fresh empty data folder, kit off (E1 needs no kit, never the network).
#   Test data through the Hub's own routes: the first admin "QA 관리자" (qa-admin@example.test) and a member who is not
#   an admin, "QA 팀원" (qa-member@example.test), each with a paired test Mac, a heartbeat and the link of the repo
#   app-be they own, so both pass the Mac setup check; one project "QA 기록 프로젝트" of app-be.
#   --serve: the Hub with the test data, behind a sign-in proxy as the admin, until stopped.
# Needs an agent: none for E1
# Test passwords are random, kept in the temp folder and never printed; Mac and link tokens stay in a mode 600 file.
set -u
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
free_port() { node -e 'const s=require("net").createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})'; }
PORT="${PORT:-$(free_port)}"
BASE_URL="http://127.0.0.1:$PORT"
mkdir -p "$T/hub" "$T/state" && chmod 700 "$T/hub" "$T/state" || exit 2
(PAZMO_HUB_PUBLIC_URL=https://hub.example.test PAZMO_HUB_LISTEN=127.0.0.1:$PORT PAZMO_HUB_DATA_DIR="$T/hub" PAZMO_HUB_KIT_SOURCE=off \
  exec node bin/pazmo-hub.mjs) >"$T/hub.log" 2>&1 &
APP_PID=$!
ready() { curl -s -o /dev/null -H "Host: hub.example.test" "$BASE_URL/"; }
for _ in $(seq 1 600); do ready && break; sleep 1; done
ready || { echo "FAIL setup: app not ready"; tail -20 "$T/hub.log"; exit 2; }

cat >"$T/fixture.mjs" <<'JS'
// The test data, through the Hub's own routes (browser forms, the Mac API, the link API).
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const [root, via, stateDir, hubLog] = process.argv.slice(2);
const c = await import(join(root, "scripts/qa-hub-client.mjs"));
const t = c.hubTarget({ hub: "https://hub.example.test", via });
const S = {};
const csrfOf = (html) => /name="csrf" value="([^"]+)"/.exec(html)?.[1] ?? c.refuse("no csrf on the page");
const sessionOf = (a) => [a.headers["set-cookie"] ?? []].flat().map((l) => /^pazmo_hub=([^;]+)/.exec(l)?.[1]).find(Boolean);
const page = async (session, path) => (await c.hubRequest(t, "GET", path, { cookie: session })).text;
const form = (session, path, fields) => c.hubRequest(t, "POST", path, { cookie: session, body: new URLSearchParams(fields) });
const beat = (m) => c.macCall(t, m, "POST", "/api/mac/heartbeat", { state: "idle", detail: null, until: null });
const accept = async (token, email) => {
  const password = randomBytes(18).toString("base64url");
  const a = await c.hubRequest(t, "POST", `/invite/${token}`, { body: new URLSearchParams({ email, password, password2: password, label: "QA" }) });
  return sessionOf(a) ?? c.refuse(`the invite for ${email} was not accepted (${a.status})`);
};
const REPO = "app-be";
await c.runFixture(async () => {
  const log = readFileSync(hubLog, "utf8").split("\n");
  const invite = log.map((l) => { try { return JSON.parse(l).adminInvite; } catch { return undefined; } }).find(Boolean) ?? c.refuse("no adminInvite in the Hub's output");
  S.admin = await accept(/\/invite\/([A-Za-z0-9_-]{43})/.exec(invite)?.[1] ?? c.refuse("no invite link"), "qa-admin@example.test");
  const am = await c.pairMac(t, S.admin, "QA 관리자 Mac");
  await beat(am.macToken);
  await form(S.admin, "/repos", { csrf: csrfOf(await page(S.admin, "/repos")), name: REPO, remote: `https://example.test/team/${REPO}.git` });
  const repoId = (await c.macCall(t, am.macToken, "GET", "/api/mac/repos")).repos.find((r) => r.name === REPO)?.repoId ?? c.refuse(`${REPO} was not registered`);
  const adminLink = (await c.macCall(t, am.macToken, "POST", "/api/mac/link", { repoId })).token;
  await beat(am.macToken);
  const inv = await form(S.admin, "/invites", { csrf: csrfOf(await page(S.admin, "/members")), name: "QA 팀원", email: "qa-member@example.test", repo: repoId });
  const token = /\/invite\/([A-Za-z0-9_-]{43})/.exec(inv.text)?.[1] ?? c.refuse(`no invite link for QA 팀원 (${inv.status})`);
  S.member = await accept(token, "qa-member@example.test");
  const mm = await c.pairMac(t, S.member, "QA 팀원 Mac");
  await beat(mm.macToken);
  await c.macCall(t, mm.macToken, "POST", "/api/mac/link", { repoId });
  await beat(mm.macToken);
  S.project = (await c.storyCall(t, adminLink, "POST", "/api/link/story/projects", { name: "QA 기록 프로젝트", repos: [{ repoId, baseBranch: "main" }] })).projectId;
  S.projectName = "QA 기록 프로젝트";
  writeFileSync(join(stateDir, "session.admin"), S.admin, { mode: 0o600 });
  writeFileSync(join(stateDir, "state.json"), JSON.stringify(S), { mode: 0o600 });
});
JS
node "$T/fixture.mjs" "$ROOT" "$BASE_URL" "$T/state" "$T/hub.log" >"$T/state/fixture.log" 2>&1
tail -1 "$T/state/fixture.log" | grep -q 'RESULT: OK' || { echo "FAIL setup: fixture:"; grep -m1 -A3 "RESULT: FAILED" "$T/state/fixture.log"; exit 2; }

if [ "$MODE" = --serve ]; then
  : >"$T/proxy.port"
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
process.on("SIGTERM", () => process.exit(0));' "$PORT" "$T/state/session.admin" "$T/proxy.port" 2>"$T/proxy.log" &
  PROXY_PID=$!
  for _ in $(seq 1 40); do [ -s "$T/proxy.port" ] && break; sleep 0.25; done
  echo "Serving $BASE_URL (router mode, Host hub.example.test)"
  echo "  Admin qa-admin@example.test in a browser (signed in): http://127.0.0.1:$(cat "$T/proxy.port")/tracker"
  wait "$APP_PID"; exit 0
fi
BASE_URL="$BASE_URL" QA_STATE="$T/state" bash qa/tracker-records-kit-plans.sh; status=$?
cleanup; APP_PID=""; PROXY_PID=""; trap - EXIT
pid=$(lsof -ti "tcp:$PORT" 2>/dev/null | head -1)
echo "Left running: ${pid:+$pid $PORT}${pid:-none}"
exit $status
