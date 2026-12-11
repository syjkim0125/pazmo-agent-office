#!/usr/bin/env bash
set -u
# Whole QA run for docs/stories/kit-plans-done-archive.md (E1–E10), no model needed.
# Run: [QA_KIT_SOURCE=<a local git copy of the public kit>] bash qa/kit-plans-done-archive.run.sh [--serve]
#   One local Hub (`pazmo-office hub`, its own CA) on a fresh empty data folder whose kit source is a clone of
#   QA_KIT_SOURCE (default: this Mac's installed pazmo-story-to-dev marketplace copy; never the network). Test data
#   through the Hub's own routes: the first admin "QA PL" (the PL) and an invited member "QA 둘째", each with a paired
#   test Mac and links to app-be, app-fe and app-ops, and the project "QA 완료 프로젝트" of the three repos.
#   kit plans (직접 수행, so the PL's own Office runs every share) are driven through the link API as an Office does
#   (split proposal, 이대로 시작, kit turns with fixed texts, 수락 on the web, the merge report); no kit, no claude:
#     K1 three repos merged (long title)        K2 app-be merged, finished 2 days ago   K3 app-be merged, 8 days ago
#     K4 app-be accepted, merge failed, 8 days  K5 app-be merged, then cancelled       K6 QA 둘째's, app-be merged
#     K7 still running (Unchanged: 기획 중)    K8 app-fe waiting on the PL's final review (E10's accept line)
#   Old-way Stories through the link API as `team upload` and the PL Office do (publish, open, claim, merged, Story
#   check, approval, merge report, complete): S1 done now, S2 done 9 days ago.
#   "Finished N days ago" is test data: that plan's or Story's stored times are moved N days back in this Hub's own
#   SQLite file (the Hub has no clock setting). Nothing else is changed there.
#   Test passwords are random, kept in the temp folder and never printed.
# Needs an agent: quality: keyboard, quality: narrow, quality: states (bash qa/kit-plans-done-archive.run.sh --serve)
cd "$(git rev-parse --show-toplevel)" || exit 1
ROOT=$(pwd)
T=$(mktemp -d) || exit 1
T=$(cd "$T" && pwd -P) || exit 1
APP_PID=""; PROXY_PID=""; BEAT_PID=""
cleanup() {
  if [ -n "$BEAT_PID" ]; then kill "$BEAT_PID" 2>/dev/null; fi
  if [ -n "$PROXY_PID" ]; then kill "$PROXY_PID" 2>/dev/null; fi
  if [ -n "$APP_PID" ]; then pkill -P "$APP_PID" 2>/dev/null; kill "$APP_PID" 2>/dev/null; fi
  rm -rf "${T:?}"
}
trap cleanup EXIT
export PATH="/opt/homebrew/opt/node@24/bin:$PATH"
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
DB="$T/hub/team-hub/hub.sqlite"
ready() { [ -f "$CA" ] && curl -s -o /dev/null --cacert "$CA" "$BASE_URL/"; }
for _ in $(seq 1 600); do ready && break; sleep 1; done
ready || { echo "FAIL setup: app not ready"; tail -20 "$T/hub.log"; exit 2; }

cat >"$T/fixture.mjs" <<'JS'
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
const [root, hub, stateDir, command, ...args] = process.argv.slice(2);
const c = await import(join(root, "scripts/qa-hub-client.mjs"));
const t = c.hubTarget({ hub });
t.ca.push(readFileSync(process.env.HUB_CA, "utf8"));
const file = join(stateDir, "state.json");
const S = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
const DAY = 24 * 60 * 60 * 1000;
const REPOS = ["app-be", "app-fe", "app-ops"];
const csrfOf = (html) => /name="csrf" value="([^"]+)"/.exec(html)?.[1] ?? c.refuse("no csrf on the page");
const sessionOf = (a) => [a.headers["set-cookie"] ?? []].flat().map((l) => /^pazmo_hub=([^;]+)/.exec(l)?.[1]).find(Boolean);
const page = async (session, path) => (await c.hubRequest(t, "GET", path, { cookie: session })).text;
const form = (session, path, fields) => c.hubRequest(t, "POST", path, { cookie: session, body: new URLSearchParams(fields) });
const sha = (what) => createHash("sha1").update(`qa kit-plans-done-archive ${what}`).digest("hex");
const hubLine = () => readFileSync(join(stateDir, "..", "hub.log"), "utf8").split("\n").map((l) => { try { return JSON.parse(l); } catch { return null; } }).find((j) => j && j.url) ?? c.refuse("no start line in the Hub's output");
const who = (w) => S.m[w] ?? c.refuse(`no member ${w}`);
// A running Office: the Mac's heartbeat and each link's kit call (what makes a repo reached).
async function beat(w) {
  const M = who(w);
  await c.macCall(t, M.mac, "POST", "/api/mac/heartbeat", { state: "idle", detail: null, until: null });
  for (const n of REPOS) await c.storyCall(t, M.links[n], "GET", "/api/link/story/kit");
}
async function member(w, session) {
  const mac = await c.pairMac(t, session, `QA ${w} Mac`);
  S.m[w] = { session, mac: mac.macToken, id: mac.memberId, name: mac.memberName, links: {}, holder: randomBytes(16).toString("hex") };
  await c.macCall(t, mac.macToken, "POST", "/api/mac/heartbeat", { state: "idle", detail: null, until: null });
}
async function links(w) {
  const M = who(w);
  const owned = (await c.macCall(t, M.mac, "GET", "/api/mac/repos")).repos;
  for (const n of REPOS) {
    const id = owned.find((r) => r.name === n)?.repoId ?? c.refuse(`${w} does not own ${n}`);
    M.links[n] = (await c.macCall(t, M.mac, "POST", "/api/mac/link", { repoId: id })).token;
  }
}
const ids = () => {
  const lines = [`PROJECT=${S.project ?? ""}`, `PROJECT_NAME='${S.projectName ?? ""}'`];
  for (const [w, M] of Object.entries(S.m ?? {})) lines.push(`NAME_${w}='${M.name}'`);
  for (const [k, v] of Object.entries(S.plans ?? {})) lines.push(`${k}=${v.id}`, `${k}_TITLE='${v.title}'`, `${k}_AT=${v.at ?? ""}`);
  for (const [k, v] of Object.entries(S.stories ?? {})) lines.push(`${k}=${v.id}`, `${k}_N=${v.number}`, `${k}_TITLE='${v.title}'`, `${k}_AT=${v.at ?? ""}`);
  writeFileSync(join(stateDir, "ids"), lines.join("\n") + "\n");
};
// The kit's words: fixed test texts (no kit and no claude run here).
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
async function cancelPlan(M, plan) {
  const html = await page(M.session, `/plans/${plan}`);
  const a = await form(M.session, `/plans/${plan}/cancel`, { csrf: csrfOf(html), revision: /name="revision" value="(\d+)"/.exec(html)?.[1], confirm: "yes" });
  if (a.status !== 303 && a.status !== 302) c.refuse(`POST /plans/<id>/cancel answered ${a.status}`);
}

await c.runFixture(async () => {
  if (command === "setup") {
    S.m = {};
    const invite = hubLine().adminInvite ?? c.refuse("no adminInvite in the Hub's output");
    const token = /\/invite\/([A-Za-z0-9_-]{43})/.exec(invite)?.[1] ?? c.refuse("no invite link");
    const pw = randomBytes(18).toString("base64url");
    const a = await c.hubRequest(t, "POST", `/invite/${token}`, { body: new URLSearchParams({ email: "qa-pl@example.test", password: pw, password2: pw, label: "QA" }) });
    await member("pl", sessionOf(a) ?? c.refuse(`the admin invite was not accepted (${a.status})`));
    const pl = who("pl");
    S.repos = {};
    for (const n of REPOS) await form(pl.session, "/repos", { csrf: csrfOf(await page(pl.session, "/repos")), name: n, remote: `https://example.test/team/${n}.git` });
    for (const r of (await c.macCall(t, pl.mac, "GET", "/api/mac/repos")).repos) S.repos[r.name] = r.repoId;
    await links("pl");
    // QA 둘째: invited by the PL (the admin) with all three repos, so a co-owner who may start a plan in the project.
    const fields = [["csrf", csrfOf(await page(pl.session, "/members"))], ["name", "QA 둘째"], ["email", "qa-second@example.test"], ...REPOS.map((n) => ["repo", S.repos[n]])];
    const inv = await c.hubRequest(t, "POST", "/invites", { cookie: pl.session, body: new URLSearchParams(fields) });
    const t2 = /\/invite\/([A-Za-z0-9_-]{43})/.exec(inv.text)?.[1] ?? c.refuse(`no invite link (${inv.status})`);
    const pw2 = randomBytes(18).toString("base64url");
    const b = await c.hubRequest(t, "POST", `/invite/${t2}`, { body: new URLSearchParams({ email: "qa-second@example.test", password: pw2, password2: pw2, label: "QA" }) });
    await member("m2", sessionOf(b) ?? c.refuse(`QA 둘째's invite was not accepted (${b.status})`));
    await links("m2");
    S.projectName = "QA 완료 프로젝트";
    S.project = (await c.storyCall(t, pl.links["app-be"], "POST", "/api/link/story/projects", { name: S.projectName, repos: REPOS.map((n) => ({ repoId: S.repos[n], baseBranch: "main" })) })).projectId;
    S.plans = {}; S.stories = {};
  } else if (command === "kitready") {
    if (!(await page(who("pl").session, `/projects/${S.project}/new-story`)).includes("진행합니다")) c.refuse("the new Story page names no kit version yet");
  } else if (command === "beat") {
    for (const w of Object.keys(S.m)) await beat(w);
  } else if (command === "story") {
    // story <label> <title>: an old-way Story of app-be, done now, as team upload and the PL Office make one.
    const [label, title] = args;
    const pl = who("pl"), link = pl.links["app-be"], repoId = S.repos["app-be"];
    await beat("pl");
    const pub = await c.storyCall(t, link, "POST", "/api/link/story/publish", {
      projectId: S.project, key: `qa-done-archive-${randomUUID()}`, title, body: "QA 시험 데이터입니다(kit-plans-done-archive). 실제 작업이 아닙니다.", risk: "normal",
      graph: { nodes: [{ id: "qa-task", repoId, title: `${title} Task`, spec: "QA 시험 데이터입니다.", files: ["README.md"], verify: [{ id: "Q1", argv: ["test", "-f", "README.md"], timeoutMs: 60000 }] }], edges: [] },
      storyVerify: [{ repoId, checks: [{ id: "Q1", argv: ["test", "-d", ".git"], timeoutMs: 60000 }] }],
    });
    await c.storyCall(t, link, "POST", "/api/link/story/open", { storyId: pub.storyId });
    const claimed = (await c.storyCall(t, link, "POST", "/api/link/story/claim", {})).task ?? c.refuse("the claim gave no Task");
    const mine = pub.tasks.find((x) => x.nodeId === "qa-task");
    if (claimed.taskId !== mine.taskId) c.refuse(`the claim took another Task (#${claimed.number})`);
    const lock = await c.storyCall(t, link, "POST", "/api/link/story/merge-lock", { taskId: claimed.taskId, claimId: claimed.claimId });
    if (!lock.granted) c.refuse("no merge lock");
    await c.storyCall(t, link, "POST", "/api/link/story/merged", { taskId: claimed.taskId, claimId: claimed.claimId, prUrl: `https://example.test/team/app-be/pull/${100 + pub.number}`, mergeCommit: sha(`task ${pub.storyId}`), summary: "QA 시험 데이터", assumptions: [] });
    const v = (await c.storyCall(t, link, "POST", "/api/link/story/claim-verify", { storyId: pub.storyId })).task ?? c.refuse("no Story check to claim");
    const commits = { [repoId]: sha(`checked ${pub.storyId}`) };
    await c.storyCall(t, link, "POST", "/api/link/story/verified", { taskId: v.taskId, claimId: v.claimId, passed: true, summary: "QA 시험 데이터: Story 검사 통과", commits });
    const fin = await c.storyCall(t, link, "GET", `/api/link/story/finish?id=${encodeURIComponent(pub.storyId)}`);
    await c.storyCall(t, link, "POST", "/api/link/story/approve", { storyId: pub.storyId, fingerprint: fin.fingerprint, commits, recordHash: createHash("sha256").update(pub.storyId).digest("hex") });
    await c.storyCall(t, link, "POST", "/api/link/story/finish-report", { storyId: pub.storyId, report: { kind: "repo", repoId, state: "merged", prNumber: 200 + pub.number, prUrl: `https://example.test/team/app-be/pull/${200 + pub.number}`, mergeCommit: sha(`story ${pub.storyId}`), reason: null } });
    await c.storyCall(t, link, "POST", "/api/link/story/complete", { storyId: pub.storyId });
    S.stories[label] = { id: pub.storyId, number: pub.number, title, at: Date.now() };
  } else if (command === "plan") {
    // plan <label> <pl|m2> <title> <repo,…> <done|mergefail|cancel|running> <first PR number>
    const [label, w, title, repoList, end, prFirst] = args;
    const M = who(w), repos = repoList.split(",");
    await beat(w);
    const made = await form(M.session, `/projects/${S.project}/plans`, { csrf: csrfOf(await page(M.session, `/projects/${S.project}/new-story`)), title, intent: "README 첫 줄 끝에 마침표를 붙이고 싶어요.", direct: "on" });
    const plan = /^\/plans\/([^/?#]+)$/.exec(made.headers.location ?? "")?.[1] ?? c.refuse(`POST /projects/<id>/plans answered ${made.status}`);
    S.plans[label] = { id: plan, title };
    const sl = (await c.storyCall(t, M.links["app-be"], "POST", "/api/link/story/kit-split-next", { holder: M.holder })).lease ?? c.refuse("kit-split-next gave no lease");
    if (sl.plan.id !== plan) c.refuse("kit-split-next leased another plan");
    const text = (n) => `${n}: README 첫 줄 끝에 마침표를 붙인다`;
    await c.storyCall(t, M.links["app-be"], "POST", "/api/link/story/kit-split-result", { holder: M.holder, planId: plan, leaseId: sl.leaseId, revision: sl.revision, result: { kind: "proposal", shares: repos.map((n) => ({ repoId: S.repos[n], text: text(n) })) } });
    const html = await page(M.session, `/plans/${plan}`);
    const fields = [["csrf", csrfOf(html)], ["revision", /name="revision" value="(\d+)"/.exec(html)?.[1]]];
    REPOS.forEach((n, i) => {
      fields.push(["row", S.repos[n]]);
      if (repos.includes(n)) fields.push(["repo", S.repos[n]]);
      fields.push([`text-${S.repos[n]}`, text(n)], [`order-${S.repos[n]}`, String(i + 1)]);
    });
    const conf = await c.hubRequest(t, "POST", `/plans/${plan}/confirm`, { cookie: M.session, body: new URLSearchParams(fields) });
    if (conf.status !== 303 && conf.status !== 302) c.refuse(`POST /plans/<id>/confirm answered ${conf.status}`);
    for (const [i, n] of repos.entries()) {
      await beat(w);
      const link = M.links[n];
      const l = (await c.storyCall(t, link, "POST", "/api/link/story/kit-share-next", { holder: M.holder })).lease ?? c.refuse(`no share of ${n} to lease`);
      if (l.share.planId !== plan) c.refuse(`${n}'s lease is of another plan`);
      const { kitFirstRequest } = await import(join(root, "src/team/kit-session.ts"));
      await kitReport(M, link, l.share.shareId, { stage: "building", message: K.small, request: kitFirstRequest(l.share) });
      if (end === "running" || (end === "cancel" && i === 1)) break;
      await plForm(M, plan, l.share.shareId, "send", { text: "계속해 주세요." });
      await kitReport(M, link, l.share.shareId, { stage: "review", message: K.report, review: { path: "kit의 보고(최종 리뷰 파일 없음)", text: K.report } });
      if (end === "review") break;
      await plForm(M, plan, l.share.shareId, "review", { verdict: "accept" });
      await kitReport(M, link, l.share.shareId, { stage: "accepted", message: "수락을 받았습니다.", commit: sha(`accepted ${l.share.shareId}`) });
      const fresh = (await c.storyCall(t, link, "POST", "/api/link/story/kit-share-next", { holder: M.holder })).lease ?? c.refuse("no lease to merge");
      const result = end === "mergefail" && i === repos.length - 1
        ? { kind: "failed", reason: "PR을 머지하지 못했습니다: QA가 일부러 멈춘 머지입니다." }
        : { kind: "merged", prUrl: `https://example.test/team/${n}/pull/${Number(prFirst) + i}`, mergeCommit: sha(`merge ${l.share.shareId}`) };
      await c.storyCall(t, link, "POST", "/api/link/story/kit-share-merged", { holder: M.holder, shareId: l.share.shareId, leaseId: fresh.leaseId, result });
    }
    if (end === "cancel") await cancelPlan(M, plan);
    S.plans[label].at = Date.now();
  } else if (command === "backdate") {
    // backdate <label> <days>: that plan's or Story's stored times, N days back (this Hub's own test data file).
    const [label, days] = args;
    const ms = Number(days) * DAY;
    const { DatabaseSync } = await import("node:sqlite");
    const db = new DatabaseSync(process.env.HUB_DB);
    db.exec("PRAGMA busy_timeout = 10000");
    if (S.plans[label]) {
      const id = S.plans[label].id;
      db.prepare("UPDATE hub_kit_plans SET created_at=created_at-?,updated_at=updated_at-? WHERE id=?").run(ms, ms, id);
      db.prepare("UPDATE hub_kit_plan_events SET at=at-? WHERE plan_id=?").run(ms, id);
      db.prepare("UPDATE hub_kit_messages SET at=at-? WHERE share_id IN (SELECT id FROM hub_kit_shares WHERE plan_id=?)").run(ms, id);
      db.prepare("UPDATE hub_kit_shares SET merge=json_set(merge,'$.at',json_extract(merge,'$.at')-?) WHERE plan_id=? AND json_extract(merge,'$.at') IS NOT NULL").run(ms, id);
      S.plans[label].at -= ms;
    } else if (S.stories[label]) {
      const id = S.stories[label].id;
      db.prepare("UPDATE hub_stories SET updated_at=updated_at-? WHERE id=?").run(ms, id);
      db.prepare("UPDATE hub_task_events SET at=at-? WHERE story_id=?").run(ms, id);
      S.stories[label].at -= ms;
    } else c.refuse(`no plan or Story ${label}`);
    db.close();
  } else c.refuse(`unknown command ${command}`);
  writeFileSync(file, JSON.stringify(S), { mode: 0o600 });
  writeFileSync(join(stateDir, "session.pl"), who("pl").session, { mode: 0o600 });
  if (S.m.m2) writeFileSync(join(stateDir, "session.m2"), S.m.m2.session, { mode: 0o600 });
  ids();
});
JS
fixture() { local name="$1"; shift
  HUB_CA="$CA" HUB_DB="$DB" node "$T/fixture.mjs" "$ROOT" "$BASE_URL" "$T/state" "$@" >"$T/state/fixture.$name.log" 2>&1
  tail -1 "$T/state/fixture.$name.log" | grep -q 'RESULT: OK' || { echo "FAIL setup: fixture $name:"; grep -m1 -A3 "RESULT: FAILED" "$T/state/fixture.$name.log"; exit 2; }; }
fixture setup setup
kit_ok=""; for _ in $(seq 1 40); do HUB_CA="$CA" node "$T/fixture.mjs" "$ROOT" "$BASE_URL" "$T/state" kitready 2>&1 | tail -1 | grep -q 'RESULT: OK' && { kit_ok=1; break; }; sleep 3; done
[ -n "$kit_ok" ] || { echo "FAIL setup: the Hub never showed its kit version"; tail -5 "$T/hub.log"; exit 2; }

# A local proxy that signs a browser (and the axe scan) in as one member: plain HTTP on 127.0.0.1 to the Hub's HTTPS,
# with the Hub's own CA; Host and Origin are the Hub's. Its port in $T/proxy.port.
proxy_start() { : >"$T/proxy.port"
  node -e '
const http=require("http"),https=require("https"),fs=require("fs");const [port,sess,ca]=process.argv.slice(1);
const cookie="pazmo_hub="+fs.readFileSync(sess,"utf8").trim();const host="127.0.0.1:"+port;const agent=new https.Agent({ca:fs.readFileSync(ca)});
const s=http.createServer((q,r)=>{const h={...q.headers,host,cookie};if(q.headers.origin)h.origin="https://"+host;
const o=https.request({host:"127.0.0.1",port,path:q.url,method:q.method,headers:h,agent},(u)=>{const hs={...u.headers};delete hs["set-cookie"];delete hs["strict-transport-security"];r.writeHead(u.statusCode,hs);u.pipe(r)});
o.on("error",()=>{r.writeHead(502);r.end()});q.pipe(o)});s.listen(Number(process.env.PROXY_PORT||0),"127.0.0.1",()=>console.log(s.address().port));
process.on("SIGTERM",()=>process.exit(0));' "$PORT" "$1" "$CA" >"$T/proxy.port" &
  PROXY_PID=$!; for _ in $(seq 1 20); do [ -s "$T/proxy.port" ] && break; sleep 0.5; done; }
proxy_start "$T/state/session.pl"
PROXY="http://127.0.0.1:$(cat "$T/proxy.port")"
checks() { BASE_URL="$BASE_URL" HUB_CA="$CA" HUB_DB="$DB" QA_STATE="$T/state" A11Y_BASE="$PROXY" bash qa/kit-plans-done-archive.sh "$@"; }

status=0
# Before anything finished: the archive is empty (E3, quality: states, a11y of the empty state).
fixture beat beat
checks empty || status=1

fixture story.S1 story S1 "QA 옛 Story: 이번 주에 끝남"
fixture story.S2 story S2 "QA 옛 Story: 지난달에 끝남"
fixture plan.K3 plan K3 pl "QA 오래 전에 끝난 기획" app-be done 31
fixture plan.K4 plan K4 pl "QA 머지가 실패한 기획" app-be mergefail 41
fixture plan.K2 plan K2 pl "QA 이틀 전에 끝난 기획" app-be done 21
fixture plan.K5 plan K5 pl "QA 취소한 기획" app-be,app-fe cancel 51
fixture plan.K6 plan K6 m2 "QA 둘째가 끝낸 기획" app-be done 61
fixture plan.K1 plan K1 pl "QA 방금 끝난 기획: 쿠폰 만료 알림을 레포 세 곳에 걸쳐 보내는 아주 긴 제목의 기획입니다" app-be,app-fe,app-ops done 11
fixture plan.K7 plan K7 pl "QA 아직 진행 중인 기획" app-be running 71
fixture plan.K8 plan K8 pl "QA 최종 리뷰를 기다리는 기획" app-fe review 81
# E6: the plan and Story pages and the stored rows before anything is moved to the archive.
fixture beat beat
checks before || status=1
fixture back.K3 backdate K3 8
fixture back.K4 backdate K4 8
fixture back.K2 backdate K2 2
fixture back.S2 backdate S2 9

if [ "${1:-}" = "--serve" ]; then
  ( while :; do HUB_CA="$CA" node "$T/fixture.mjs" "$ROOT" "$BASE_URL" "$T/state" beat >/dev/null 2>&1; sleep 60; done ) &
  BEAT_PID=$!
  echo "Serving $PROXY/ (signed in as the PL qa-pl@example.test; QA 둘째 is qa-second@example.test). Hub: $BASE_URL (CA $CA)"
  wait "$APP_PID"; exit 0
fi
fixture beat beat
checks full || status=1
cleanup; APP_PID=""; PROXY_PID=""; trap - EXIT
pid=$(lsof -ti "tcp:$PORT" 2>/dev/null | head -1)
echo "Left running: ${pid:+$pid $PORT}${pid:-none}"
exit $status
