#!/usr/bin/env bash
set -u
# Whole QA run for docs/stories/my-turn-on-hub.md, no QA agent needed. Run: bash qa/my-turn-on-hub.run.sh [--serve]
#   The Hub is a router-mode Hub (docs/qa.md) on a fresh empty data folder whose kit source is a clone of QA_KIT_SOURCE
#   (default: this Mac's pazmo-story-to-dev marketplace copy; never the network). Test data through the Hub's own routes
#   (browser forms, the Mac API, the link API as an Office calls it; no kit, no GitHub):
#     the first admin "QA PL" (qa-pl@example.test), "QA 둘째" (qa-second@example.test, owns app-be and app-fe too) and
#     "QA 셋째" (qa-third@example.test, no repo, nothing waits on them), each with a paired test Mac; the project
#     "QA 차례 프로젝트" of app-be and app-fe. What waits on the PL, in the order the plans were made:
#       S2  old-way Story "QA 승인 기다리는 Story", all Tasks done, waiting for the result approval (26 hours ago)
#       S1  old-way Story "QA 실패한 작업 Story" whose Task failed (3 hours ago)
#       K1  kit plan "QA 차단 API", app-be at the PL's final review (its share's stage moved 2 days back)
#       K2  kit plan "QA 나누기 기획", its split waiting for 이대로 시작 (now)
#       K4  kit plan "QA 두 번째 리뷰 기획", app-fe at the PL's final review (now)
#     and on QA 둘째: K3 "QA 둘째의 기획", app-fe at their final review. "N hours/days ago" is test data: those stored
#     times are moved back in this Hub's own SQLite file (the Hub has no clock setting).
#   Test Macs (E2-E6): each test home ($T/homes/<member>) has the Mac command the install line writes (this branch's text
#   from src/hub/installer.ts). The Office VM's docker is a stand-in ($T/brew/bin/docker, every call logged in the home's
#   docker.log; flags in the home turn the VM or the Office container off or make the Office hang): its Office container's
#   `pazmo-office container mac-waiting | mac-status | plan status` is $T/office.mjs, this branch's Office code
#   (macWaitingLines, macSetupStatus, runPlan) on the member's mac-link.json, over the router-mode Hub's plain HTTP
#   instead of the Office's TLS (the only part not this branch's code). PAZMO_MAC_COMMAND points the plugin's hook at a
#   wrapper that runs that home's Mac command and logs each call. "A Mac command from before mac waiting" is the Mac
#   command of the base commit a8b205f (its src/hub/installer.ts, read with git archive into the temp folder).
#   Claude (E2, E3, E5): this Mac's claude in a test home on the claude test token (~/.pazmo-probe/claude-token, never
#   printed), with this checkout's plugin (`claude --plugin-dir plugins/pazmo-office`) in an empty working folder; about
#   seven real model calls. QA_CLAUDE=0 skips them (those checks print SKIP).
#   --serve: the Hub with the test data behind a forwarding proxy signed in as the PL, until stopped.
# Needs an agent: quality: narrow (bash qa/my-turn-on-hub.run.sh --serve, then the browser pane at 320 px and at 200 %).
# Needs a person: quality: screen reader (at the final review).
# Test passwords are random, kept in the temp folder and never printed; Mac and link tokens stay in mode 600 files.
cd "$(git rev-parse --show-toplevel)" || exit 1
ROOT=$(pwd)
T=$(mktemp -d) || exit 1
T=$(cd "$T" && pwd -P) || exit 1
APP_PID=""; PROXY_PID=""; BEAT_PID=""
cleanup() {
  if [ -n "$BEAT_PID" ]; then kill "$BEAT_PID" 2>/dev/null; fi
  if [ -n "$PROXY_PID" ]; then kill "$PROXY_PID" 2>/dev/null; fi
  if [ -n "$APP_PID" ]; then pkill -P "$APP_PID" 2>/dev/null; kill "$APP_PID" 2>/dev/null; fi
  pkill -f "$T/" 2>/dev/null
  rm -rf "${T:?}"
}
trap cleanup EXIT
export PATH="$HOME/.nvm/versions/node/v24.19.0/bin:/opt/homebrew/opt/node@24/bin:$PATH"
[ "$(node -p 'process.versions.node.split(".")[0]')" = 24 ] || { echo "FAIL setup: Node 24 is not first on PATH"; exit 2; }
KIT_SOURCE="${QA_KIT_SOURCE:-$HOME/.claude/plugins/marketplaces/pazmo-story-to-dev}"
git -C "$KIT_SOURCE" rev-parse --verify -q HEAD >/dev/null \
  || { echo "Not run: set QA_KIT_SOURCE to a local git copy of the public kit (never the network)"; exit 2; }
[ -d node_modules ] || npm ci >"$T/npm.log" 2>&1 || { echo "FAIL setup: npm ci"; tail -5 "$T/npm.log"; exit 2; }
free_port() { node -e 'const s=require("net").createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})'; }
PORT="${PORT:-$(free_port)}"
BASE_URL="http://127.0.0.1:$PORT"
kgit() { git -C "$1" -c user.name="QA" -c user.email="qa@example.test" -c commit.gpgsign=false "${@:2}"; }
mkdir -p "$T/hub" "$T/state" && chmod 700 "$T/hub" "$T/state" || exit 2

# ---- The Hub, with the kit.
if [ "$(git -C "$KIT_SOURCE" rev-parse --is-shallow-repository)" = false ]; then
  git clone -q --no-local -- "$KIT_SOURCE" "$T/kit" || { echo "FAIL setup: clone of QA_KIT_SOURCE"; exit 2; }
else
  git init -q -b main "$T/kit" && git -C "$KIT_SOURCE" archive HEAD | tar -x -C "$T/kit" && kgit "$T/kit" add -A \
    && kgit "$T/kit" commit -q -m "kit (QA base)" || { echo "FAIL setup: copy of QA_KIT_SOURCE"; exit 2; }
fi
(PAZMO_HUB_PUBLIC_URL=https://hub.example.test PAZMO_HUB_LISTEN=127.0.0.1:$PORT PAZMO_HUB_DATA_DIR="$T/hub" PAZMO_HUB_KIT_SOURCE="$T/kit" \
  exec node bin/pazmo-hub.mjs) >"$T/hub.log" 2>&1 &
APP_PID=$!
DB=$(find "$T/hub" -name 'hub.sqlite' 2>/dev/null | head -1)
ready() { curl -s -o /dev/null -H "Host: hub.example.test" "$BASE_URL/"; }
for _ in $(seq 1 600); do ready && break; sleep 1; done
ready || { echo "FAIL setup: app not ready"; tail -20 "$T/hub.log"; exit 2; }
DB=$(find "$T/hub" -name 'hub.sqlite' | head -1)
[ -n "$DB" ] || { echo "FAIL setup: no hub.sqlite in the Hub's data folder"; exit 2; }

cat >"$T/fixture.mjs" <<'JS'
// The test data, through the Hub's own routes (browser forms, the Mac API, the link API as an Office calls it).
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
const [root, via, stateDir, hubLog, command, ...args] = process.argv.slice(2);
const c = await import(join(root, "scripts/qa-hub-client.mjs"));
const t = c.hubTarget({ hub: "https://hub.example.test", via });
const file = join(stateDir, "state.json");
const S = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
const HOUR = 60 * 60 * 1000;
const REPOS = ["app-be", "app-fe"];
const csrfOf = (html) => /name="csrf" value="([^"]+)"/.exec(html)?.[1] ?? c.refuse("no csrf on the page");
const sessionOf = (a) => [a.headers["set-cookie"] ?? []].flat().map((l) => /^pazmo_hub=([^;]+)/.exec(l)?.[1]).find(Boolean);
const page = async (session, path) => {
  const a = await c.hubRequest(t, "GET", path, { cookie: session });
  if (a.status !== 200) c.refuse(`GET ${path} answered ${a.status}${a.headers.location ? ` (to ${a.headers.location})` : ""}`);
  return a.text;
};
const form = (session, path, fields) => c.hubRequest(t, "POST", path, { cookie: session, body: new URLSearchParams(fields) });
const sha = (what) => createHash("sha1").update(`qa my-turn-on-hub ${what}`).digest("hex");
const who = (w) => S.m[w] ?? c.refuse(`no member ${w}`);
const accept = async (token, email) => {
  const pw = randomBytes(18).toString("base64url");
  const a = await c.hubRequest(t, "POST", `/invite/${token}`, { body: new URLSearchParams({ email, password: pw, password2: pw, label: "QA" }) });
  return sessionOf(a) ?? c.refuse(`the invite for ${email} was not accepted (${a.status})`);
};
// A running Office: the Mac's heartbeat and each link's kit call.
async function beat(w) {
  const M = who(w);
  await c.macCall(t, M.mac, "POST", "/api/mac/heartbeat", { state: "idle", detail: null, until: null });
  for (const n of Object.keys(M.links)) await c.storyCall(t, M.links[n], "GET", "/api/link/story/kit");
}
async function member(w, session, repos) {
  const mac = await c.pairMac(t, session, `QA ${w} Mac`);
  S.m[w] = { session, mac: mac.macToken, macId: mac.macId, id: mac.memberId, name: mac.memberName, links: {}, holder: randomBytes(16).toString("hex") };
  await c.macCall(t, mac.macToken, "POST", "/api/mac/heartbeat", { state: "idle", detail: null, until: null });
  await links(w, repos);
}
async function links(w, repos) {
  const mac = { macToken: who(w).mac };
  const owned = (await c.macCall(t, mac.macToken, "GET", "/api/mac/repos")).repos;
  for (const n of repos) {
    const id = owned.find((r) => r.name === n)?.repoId ?? c.refuse(`${w} does not own ${n}`);
    S.m[w].links[n] = (await c.macCall(t, mac.macToken, "POST", "/api/mac/link", { repoId: id })).token;
  }
}
async function invite(admin, w, name, email, repos) {
  const fields = [["csrf", csrfOf(await page(admin, "/members"))], ["name", name], ["email", email], ...repos.map((n) => ["repo", S.repos[n]])];
  const inv = await c.hubRequest(t, "POST", "/invites", { cookie: admin, body: new URLSearchParams(fields) });
  const token = /\/invite\/([A-Za-z0-9_-]{43})/.exec(inv.text)?.[1] ?? c.refuse(`no invite link for ${name} (${inv.status})`);
  await member(w, await accept(token, email), repos);
}
const K = {
  small: "작은 작업(바로 진행): 지금 README 첫 줄 끝에 마침표 없음 → 바뀐 뒤 README 첫 줄 끝에 마침표.",
  report: "## 보고\nREADME 첫 줄에 마침표를 붙였습니다. 테스트: `npm test` 통과.\n남은 것: 없음.",
};
async function kitReport(M, link, shareId, report) {
  const fresh = (await c.storyCall(t, link, "POST", "/api/link/story/kit-share-next", { holder: M.holder })).lease;
  if (!fresh || fresh.share.shareId !== shareId) c.refuse("kit-share-next did not give the share back");
  await c.storyCall(t, link, "POST", "/api/link/story/kit-share-report", { holder: M.holder, shareId, leaseId: fresh.leaseId, turn: fresh.share.turn, report });
}
async function plForm(M, plan, shareId, action, extra) {
  const html = await page(M.session, `/plans/${plan}`);
  const at = html.indexOf(`/plans/${plan}/shares/${shareId}/${action}"`);
  if (at < 0) c.refuse(`no ${action} form for the share on /plans/<id>`);
  const f = html.slice(at, html.indexOf("</form>", at));
  const a = await form(M.session, `/plans/${plan}/shares/${shareId}/${action}`, { csrf: csrfOf(html), turn: /name="turn" value="(\d+)"/.exec(f)?.[1], ...extra });
  if (a.status !== 303 && a.status !== 302) c.refuse(`POST /plans/<id>/shares/<id>/${action} answered ${a.status}`);
}
async function publish(title) {
  const pl = who("pl"), link = pl.links["app-be"], repoId = S.repos["app-be"];
  await beat("pl");
  const pub = await c.storyCall(t, link, "POST", "/api/link/story/publish", {
    projectId: S.project, key: `qa-my-turn-${randomUUID()}`, title, body: "QA 시험 데이터입니다(my-turn-on-hub). 실제 작업이 아닙니다.", risk: "normal",
    graph: { nodes: [{ id: "qa-task", repoId, title: `${title} Task`, spec: "QA 시험 데이터입니다.", files: ["README.md"], verify: [{ id: "Q1", argv: ["test", "-f", "README.md"], timeoutMs: 60000 }] }], edges: [] },
    storyVerify: [{ repoId, checks: [{ id: "Q1", argv: ["test", "-d", ".git"], timeoutMs: 60000 }] }],
  });
  await c.storyCall(t, link, "POST", "/api/link/story/open", { storyId: pub.storyId });
  const claimed = (await c.storyCall(t, link, "POST", "/api/link/story/claim", {})).task ?? c.refuse("the claim gave no Task");
  const mine = pub.tasks.find((x) => x.nodeId === "qa-task");
  if (claimed.taskId !== mine.taskId) c.refuse(`the claim took another Task (#${claimed.number})`);
  return { pub, claimed, link, repoId };
}

await c.runFixture(async () => {
  if (command === "setup") {
    S.m = {}; S.repos = {}; S.plans = {}; S.stories = {};
    const log = readFileSync(hubLog, "utf8").split("\n");
    const inv = log.map((l) => { try { return JSON.parse(l).adminInvite; } catch { return undefined; } }).find(Boolean) ?? c.refuse("no adminInvite in the Hub's output");
    const admin = await accept(/\/invite\/([A-Za-z0-9_-]{43})/.exec(inv)?.[1] ?? c.refuse("no invite link"), "qa-pl@example.test");
    await member("pl", admin, []);
    for (const n of REPOS) await form(admin, "/repos", { csrf: csrfOf(await page(admin, "/repos")), name: n, remote: `https://example.test/team/${n}.git` });
    await links("pl", REPOS);
    for (const r of (await c.macCall(t, who("pl").mac, "GET", "/api/mac/repos")).repos) S.repos[r.name] = r.repoId;
    await invite(admin, "m2", "QA 둘째", "qa-second@example.test", REPOS);
    await invite(admin, "m3", "QA 셋째", "qa-third@example.test", []);
    S.projectName = "QA 차례 프로젝트";
    S.project = (await c.storyCall(t, who("pl").links["app-be"], "POST", "/api/link/story/projects", { name: S.projectName, repos: REPOS.map((n) => ({ repoId: S.repos[n], baseBranch: "main" })) })).projectId;
  } else if (command === "kitready") {
    if (!(await page(who("pl").session, `/projects/${S.project}/new-story`)).includes("진행합니다")) c.refuse("the new Story page names no kit version yet");
  } else if (command === "beat") {
    for (const w of Object.keys(S.m)) await beat(w);
  } else if (command === "story-approval") {
    // story-approval <label> <title>: an old-way Story whose one Task merged and whose Story check passed: 승인 대기.
    const [label, title] = args;
    const { pub, claimed, link, repoId } = await publish(title);
    const lock = await c.storyCall(t, link, "POST", "/api/link/story/merge-lock", { taskId: claimed.taskId, claimId: claimed.claimId });
    if (!lock.granted) c.refuse("no merge lock");
    await c.storyCall(t, link, "POST", "/api/link/story/merged", { taskId: claimed.taskId, claimId: claimed.claimId, prUrl: `https://example.test/team/app-be/pull/${100 + pub.number}`, mergeCommit: sha(`task ${pub.storyId}`), summary: "QA 시험 데이터", assumptions: [] });
    const v = (await c.storyCall(t, link, "POST", "/api/link/story/claim-verify", { storyId: pub.storyId })).task ?? c.refuse("no Story check to claim");
    await c.storyCall(t, link, "POST", "/api/link/story/verified", { taskId: v.taskId, claimId: v.claimId, passed: true, summary: "QA 시험 데이터: Story 검사 통과", commits: { [repoId]: sha(`checked ${pub.storyId}`) } });
    S.stories[label] = { id: pub.storyId, number: pub.number, title };
  } else if (command === "story-failed") {
    // story-failed <label> <title>: an old-way Story whose one Task failed: 멈춤(실패).
    const [label, title] = args;
    const { pub, claimed, link } = await publish(title);
    await c.storyCall(t, link, "POST", "/api/link/story/failed", { taskId: claimed.taskId, claimId: claimed.claimId, reason: "RUNNER_LIMIT claude: usage limit" });
    S.stories[label] = { id: pub.storyId, number: pub.number, title, taskId: claimed.taskId };
  } else if (command === "plan") {
    // plan <label> <pl|m2> <title> <repo> <review|split>: a 직접 수행 kit plan of one repo, at the PL's final review or
    // with its split waiting for 이대로 시작.
    const [label, w, title, repo, end] = args;
    const M = who(w);
    await beat(w);
    const made = await form(M.session, `/projects/${S.project}/plans`, { csrf: csrfOf(await page(M.session, `/projects/${S.project}/new-story`)), title, intent: "README 첫 줄 끝에 마침표를 붙이고 싶어요.", direct: "on" });
    const plan = /^\/plans\/([^/?#]+)$/.exec(made.headers.location ?? "")?.[1] ?? c.refuse(`POST /projects/<id>/plans answered ${made.status}`);
    S.plans[label] = { id: plan, title };
    const sl = (await c.storyCall(t, M.links["app-be"], "POST", "/api/link/story/kit-split-next", { holder: M.holder })).lease ?? c.refuse("kit-split-next gave no lease");
    if (sl.plan.id !== plan) c.refuse("kit-split-next leased another plan");
    const text = `${repo}: README 첫 줄 끝에 마침표를 붙인다`;
    await c.storyCall(t, M.links["app-be"], "POST", "/api/link/story/kit-split-result", { holder: M.holder, planId: plan, leaseId: sl.leaseId, revision: sl.revision, result: { kind: "proposal", shares: [{ repoId: S.repos[repo], text }] } });
    if (end === "split") return;
    const html = await page(M.session, `/plans/${plan}`);
    const fields = [["csrf", csrfOf(html)], ["revision", /name="revision" value="(\d+)"/.exec(html)?.[1]]];
    REPOS.forEach((n, i) => {
      fields.push(["row", S.repos[n]]);
      if (n === repo) fields.push(["repo", S.repos[n]]);
      fields.push([`text-${S.repos[n]}`, `${n}: README 첫 줄 끝에 마침표를 붙인다`], [`order-${S.repos[n]}`, String(i + 1)]);
    });
    const conf = await c.hubRequest(t, "POST", `/plans/${plan}/confirm`, { cookie: M.session, body: new URLSearchParams(fields) });
    if (conf.status !== 303 && conf.status !== 302) c.refuse(`POST /plans/<id>/confirm answered ${conf.status}`);
    await beat(w);
    const link = M.links[repo];
    const l = (await c.storyCall(t, link, "POST", "/api/link/story/kit-share-next", { holder: M.holder })).lease ?? c.refuse(`no share of ${repo} to lease`);
    if (l.share.planId !== plan) c.refuse(`${repo}'s lease is of another plan`);
    const { kitFirstRequest } = await import(join(root, "src/team/kit-session.ts"));
    await kitReport(M, link, l.share.shareId, { stage: "building", message: K.small, request: kitFirstRequest(l.share) });
    await plForm(M, plan, l.share.shareId, "send", { text: "계속해 주세요." });
    await kitReport(M, link, l.share.shareId, { stage: "review", message: K.report, review: { path: "kit의 보고(최종 리뷰 파일 없음)", text: K.report } });
    S.plans[label].share = l.share.shareId;
  } else if (command === "backdate") {
    // backdate <label> <hours>: since when that item waits, N hours back (this Hub's own test data file): a kit plan's
    // running share's stage change, a Story's last change, or a failed Task's state change.
    const [label, hours] = args;
    const ms = Number(hours) * HOUR;
    const { DatabaseSync } = await import("node:sqlite");
    const db = new DatabaseSync(process.env.HUB_DB);
    db.exec("PRAGMA busy_timeout = 10000");
    const p = S.plans[label], s = S.stories[label];
    let n = 0;
    if (p?.share) n = db.prepare("UPDATE hub_kit_shares SET updated_at=updated_at-? WHERE id=?").run(ms, p.share).changes;
    else if (p) n = db.prepare("UPDATE hub_kit_plans SET updated_at=updated_at-? WHERE id=?").run(ms, p.id).changes;
    else if (s?.taskId) n = db.prepare("UPDATE hub_story_tasks SET updated_at=updated_at-? WHERE id=?").run(ms, s.taskId).changes;
    else if (s) n = db.prepare("UPDATE hub_stories SET updated_at=updated_at-? WHERE id=?").run(ms, s.id).changes;
    else c.refuse(`no plan or Story ${label}`);
    if (n !== 1) c.refuse(`backdate ${label} changed ${n} rows`);
    db.close();
  } else c.refuse(`unknown command ${command}`);
  writeFileSync(file, JSON.stringify(S), { mode: 0o600 });
  for (const w of Object.keys(S.m)) writeFileSync(join(stateDir, `session.${w}`), S.m[w].session, { mode: 0o600 });
  const ids = [`PROJECT=${S.project ?? ""}`];
  for (const [k, v] of Object.entries(S.plans)) ids.push(`${k}=${v.id}`, `${k}_TITLE='${v.title}'`);
  for (const [k, v] of Object.entries(S.stories)) ids.push(`${k}=${v.id}`, `${k}_N=${v.number}`, `${k}_TITLE='${v.title}'`, `${k}_TASK=${v.taskId ?? ""}`);
  writeFileSync(join(stateDir, "ids"), ids.join("\n") + "\n");
});
JS
fixture() { local name="$1"; shift
  HUB_DB="$DB" node "$T/fixture.mjs" "$ROOT" "$BASE_URL/" "$T/state" "$T/hub.log" "$@" >"$T/state/fixture.$name.log" 2>&1
  tail -1 "$T/state/fixture.$name.log" | grep -q 'RESULT: OK' || { echo "FAIL setup: fixture $name:"; grep -m1 -A3 "RESULT: FAILED" "$T/state/fixture.$name.log"; exit 2; }; }
fixture setup setup
kit_ok=""; for _ in $(seq 1 40); do node "$T/fixture.mjs" "$ROOT" "$BASE_URL/" "$T/state" "$T/hub.log" kitready 2>&1 | tail -1 | grep -q 'RESULT: OK' && { kit_ok=1; break; }; sleep 3; done
[ -n "$kit_ok" ] || { echo "FAIL setup: the Hub never showed its kit version"; tail -5 "$T/hub.log"; exit 2; }
fixture S2 story-approval S2 "QA 승인 기다리는 Story"
fixture S1 story-failed S1 "QA 실패한 작업 Story"
fixture K1 plan K1 pl "QA 차단 API" app-be review
fixture K2 plan K2 pl "QA 나누기 기획" app-be split
fixture K4 plan K4 pl "QA 두 번째 리뷰 기획" app-fe review
fixture K3 plan K3 m2 "QA 둘째의 기획" app-fe review
fixture back.K1 backdate K1 48
fixture back.S1 backdate S1 3
fixture back.S2 backdate S2 26
# Offices keep beating (heartbeats, kit calls): what waits must not move with them (D5).
fixture beat beat

# ---- Test Macs: the Mac command, the stand-in Office VM docker and the Office code it runs (see the top).
cat >"$T/office.mjs" <<'JS'
// QA stand-in for `pazmo-office` in a test Mac's Office container. Config: $HOME/.qa-office.json.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
const cfg = JSON.parse(readFileSync(join(process.env.HOME, ".qa-office.json"), "utf8"));
const root = cfg.root;
const c = await import(join(root, "scripts/qa-hub-client.mjs"));
const { OfficeError } = await import(join(root, "src/cli/project.ts"));
const { HUB_MAC_PROTOCOL } = await import(join(root, "src/hub/protocol.ts"));
const { writeMacLink } = await import(join(root, "src/team/mac.ts"));
const { macWaitingLines, macSetupStatus } = await import(join(root, "src/cli/mac.ts"));
const t = c.hubTarget({ hub: "https://hub.example.test", via: cfg.via });
const S = JSON.parse(readFileSync(join(cfg.state, "state.json"), "utf8"));
const M = S.m[cfg.member];
// The Office's data: its mac-link.json as the install line leaves it.
mkdirSync(cfg.office, { recursive: true, mode: 0o700 });
writeMacLink(cfg.office, { version: 1, hub: "https://hub.example.test", macId: M.macId, macToken: M.mac, memberId: M.id, memberName: M.name, name: `${M.name} Mac` });
// The Hub call as hubCall answers it (errors with code and status), over the router-mode Hub's plain HTTP.
const hub = (protocol) => async (target, method, path, body) => {
  const a = await c.hubRequest(t, method, path, { token: target.token, protocol, body, timeoutMs: 10000 });
  let value = null;
  try { value = a.text ? JSON.parse(a.text) : null; } catch { throw new Error(`HUB_BAD_RESPONSE_${a.status}`); }
  if (a.status >= 400) throw Object.assign(new Error(value?.message ?? `HUB_${a.status}`), { code: value?.error ?? `HUB_${a.status}`, status: a.status });
  return value;
};
const args = process.argv.slice(2);
try {
  if (args[0] === "container" && args[1] === "mac-waiting" && args.length === 2) {
    process.stdout.write(await macWaitingLines({ dataDir: cfg.office }, { call: hub(HUB_MAC_PROTOCOL) }));
  } else if (args[0] === "container" && args[1] === "mac-status" && args.length === 2) {
    process.stdout.write(await macSetupStatus({ dataDir: cfg.office }, { call: hub(HUB_MAC_PROTOCOL) }));
  } else if (args[0] === "container" && args[1] === "plan" && args[2] === "status" && args.length === 3) {
    const { runPlan, planRequest, planLink } = await import(join(root, "src/team/kit-plan.ts"));
    const { HUB_STORY_PROTOCOL } = await import(join(root, "src/hub/story-protocol.ts"));
    const repo = "app-be";
    const cfgLink = { hub: "https://hub.example.test", caPem: null, fingerprint: null, token: M.links[repo], memberId: M.id, memberName: M.name, repoId: S.repos[repo] };
    const call = (target, method, path, body, protocol) => hub(protocol ?? HUB_STORY_PROTOCOL)(target, method, path, body);
    process.stdout.write(`${JSON.stringify(await runPlan({ root: "/nonexistent", request: planRequest("status", {}, null), link: planLink(cfgLink, call) }))}\n`);
  } else throw new OfficeError("ARGUMENT", `QA stand-in: no ${args.join(" ")}`);
} catch (error) {
  process.stderr.write(`${JSON.stringify({ code: error instanceof OfficeError ? error.code : (error.code ?? "FAILED"), error: error instanceof Error ? error.message : String(error) })}\n`);
  process.exit(1);
}
JS
mkdir -p "$T/brew/bin" "$T/homes" "$T/offices" "$T/bin" "$T/calls" && chmod 700 "$T/homes" "$T/offices" || exit 2
NODE_BIN=$(command -v node)
cat >"$T/brew/bin/docker" <<SH
#!/bin/sh
# QA stand-in for a test Mac's Office VM docker. Flags in \$HOME: .qa-vm-off (the VM is off), .qa-office-off (the Office
# container is stopped), .qa-office-hangs (the Office does not answer). Every call is logged in \$HOME/docker.log.
echo "\$*" >>"\$HOME/docker.log"
[ "\${1:-}" = --host ] && shift 2
[ -e "\$HOME/.qa-vm-off" ] && { echo "Cannot connect to the Docker daemon" >&2; exit 1; }
case "\${1:-}" in
  version) echo 29.0.0; exit 0 ;;
  container)
    [ "\${2:-}" = inspect ] || exit 125
    for a; do last="\$a"; done
    case "\$last" in pazmo-office) [ -e "\$HOME/.qa-office-off" ] && echo false || echo true; exit 0 ;; esac
    echo "Error: No such container: \$last" >&2; exit 1 ;;
  exec)
    shift
    [ "\${1:-}" = -i ] && shift
    shift
    [ "\${1:-}" = pazmo-office ] || exit 125
    shift
    [ -e "\$HOME/.qa-office-hangs" ] && exec sleep 30
    exec "$NODE_BIN" "$T/office.mjs" "\$@" ;;
esac
exit 125
SH
cat >"$T/brew/bin/colima" <<'SH'
#!/bin/sh
# QA stand-in: nothing here may start the Office VM; every call is logged.
echo "$*" >>"$HOME/colima.log"
exit 1
SH
chmod 755 "$T/brew/bin/docker" "$T/brew/bin/colima" || exit 2
mac_command() { # <installer.ts> : the Mac command the install line writes, from that installer's own text
  node --input-type=module -e '
    const { installScript } = await import(process.argv[1]);
    const m = /<<\x27COMMAND_EOF\x27\n([\s\S]*?)\nCOMMAND_EOF\n/.exec(installScript({ hub: "https://hub.example.test", officeCommit: null }));
    if (!m) { console.error("no Mac command in the install script"); process.exit(1); }
    process.stdout.write(m[1].replaceAll("__NAME__", "pazmo-office").replaceAll("__AGENT_LABEL__", "com.pazmo.office").replaceAll("__LAUNCHCTL__", "/usr/bin/false") + "\n");
  ' "$1"; }
# The base commit's Mac command (before mac waiting).
mkdir -p "$T/base" && git archive a8b205f29ddede881f2dd0a162c05c74e73018a1 src package.json | tar -x -C "$T/base" || { echo "FAIL setup: the base commit's src"; exit 2; }
mac_command "$T/base/src/hub/installer.ts" >"$T/old-mac-command" && chmod 755 "$T/old-mac-command" || { echo "FAIL setup: the base Mac command"; exit 2; }
grep -q 'mac waiting' "$T/old-mac-command" && { echo "FAIL setup: the base Mac command already knows mac waiting"; exit 2; }
# home <name> <member> <via>: a test home with this branch's Mac command and its wrapper $T/bin/mac-<name>.
home() {
  local H="$T/homes/$1"
  mkdir -p "$H/.pazmo/bin" && chmod 700 "$H" || return 1
  mac_command "$ROOT/src/hub/installer.ts" >"$H/.pazmo/bin/pazmo-office" && chmod 755 "$H/.pazmo/bin/pazmo-office" || return 1
  node -e 'require("fs").writeFileSync(process.argv[1], JSON.stringify({ root: process.argv[2], via: process.argv[3], state: process.argv[4], member: process.argv[5], office: process.argv[6] }), { mode: 0o600 })' \
    "$H/.qa-office.json" "$ROOT" "$3" "$T/state" "$2" "$T/offices/$1" || return 1
  printf '#!/bin/sh\necho "$*" >>"%s"\nHOME="%s" PAZMO_BREW_PREFIX="%s" exec "%s" "$@"\n' "$T/calls/$1.log" "$H" "$T/brew" "$H/.pazmo/bin/pazmo-office" >"$T/bin/mac-$1"
  chmod 755 "$T/bin/mac-$1"
}
DEAD_PORT=$(free_port)
home pl pl "$BASE_URL/" && home m2 m2 "$BASE_URL/" && home m3 m3 "$BASE_URL/" && home vmoff pl "$BASE_URL/" && home officeoff pl "$BASE_URL/" \
  && home hangs pl "$BASE_URL/" && home nohub pl "http://127.0.0.1:$DEAD_PORT/" && home old pl "$BASE_URL/" || { echo "FAIL setup: the test homes"; exit 2; }
: >"$T/homes/vmoff/.qa-vm-off"; : >"$T/homes/officeoff/.qa-office-off"; : >"$T/homes/hangs/.qa-office-hangs"
cp "$T/old-mac-command" "$T/homes/old/.pazmo/bin/pazmo-office" || exit 2
mkdir -p "$T/homes/none" && printf '#!/bin/sh\necho "$*" >>"%s"\nexec "%s" "$@"\n' "$T/calls/none.log" "$T/homes/none/.pazmo/bin/pazmo-office" >"$T/bin/mac-none" && chmod 755 "$T/bin/mac-none"

# A local proxy that signs a browser (and the axe scan) in as one member, in front of the router-mode Hub (docs/qa.md).
proxy_start() { : >"$T/proxy.port"
  node -e '
const http=require("http"),fs=require("fs");const [port,sess]=process.argv.slice(1);
const cookie="pazmo_hub="+fs.readFileSync(sess,"utf8").trim();
const s=http.createServer((q,r)=>{const h={...q.headers,host:"hub.example.test",cookie};if(q.headers.origin)h.origin="https://hub.example.test";
const o=http.request({host:"127.0.0.1",port,path:q.url,method:q.method,headers:h},(u)=>{const hs={...u.headers};delete hs["set-cookie"];delete hs["strict-transport-security"];r.writeHead(u.statusCode,hs);u.pipe(r)});
o.on("error",()=>{r.writeHead(502);r.end()});q.pipe(o)});s.listen(Number(process.env.PROXY_PORT||0),"127.0.0.1",()=>console.log(s.address().port));
process.on("SIGTERM",()=>process.exit(0));' "$PORT" "$1" >"$T/proxy.port" &
  PROXY_PID=$!; for _ in $(seq 1 20); do [ -s "$T/proxy.port" ] && break; sleep 0.5; done; }
proxy_start "$T/state/session.pl"
PROXY="http://127.0.0.1:$(cat "$T/proxy.port")"

if [ "${1:-}" = "--serve" ]; then
  ( while :; do HUB_DB="$DB" node "$T/fixture.mjs" "$ROOT" "$BASE_URL/" "$T/state" "$T/hub.log" beat >/dev/null 2>&1; sleep 60; done ) &
  BEAT_PID=$!
  echo "Serving $PROXY/ (signed in as the PL qa-pl@example.test). Hub: $BASE_URL (Host: hub.example.test)"
  wait "$APP_PID"; exit 0
fi

BASE_URL="$BASE_URL" QA_T="$T" QA_DB="$DB" A11Y_BASE="$PROXY" bash qa/my-turn-on-hub.sh; status=$?
cleanup; APP_PID=""; PROXY_PID=""; trap - EXIT
pid=$(lsof -ti "tcp:$PORT" 2>/dev/null | head -1)
echo "Left running: ${pid:+$pid $PORT}${pid:-none}"
exit $status
