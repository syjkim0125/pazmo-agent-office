#!/usr/bin/env bash
# Whole QA run for docs/stories/mac-upload-starts-kit-plan.md (E5, E7, E8), no model needed.
# Run: [QA_KIT_SOURCE=<a local git copy of the public kit>] bash qa/mac-upload-starts-kit-plan.run.sh [--serve]
#   One local Hub (`pazmo-office hub`, its own CA) on a fresh empty data folder whose kit source is a clone of
#   QA_KIT_SOURCE (never the network). Its test data is made through the Hub's own routes: the first admin as the PL with
#   a paired test Mac named "QA 맥북", the repos app-be and app-fe the PL registers (so owns), the Mac's link to each, a
#   test member QA 팀원 the PL invites for app-fe, and a project of both repos. Then two kit plans, each followed by the
#   PL Office's split proposal (app-be then app-fe) posted on the PL's app-be link through kit-split-next and
#   kit-split-result, as the Office does:
#     mac  started through POST /api/link/story/kit-plan-start on the PL's current Mac's link (what `team plan` sends)
#     web  started on the web's 새 Story (POST /projects/<id>/plans)
#   E5: this Mac's Office data folder as `mac connect` leaves it (mac-link.json of "QA 맥북", app-be registered with
#   `team add`, its link file); the checks run `pazmo-office team plan start` on it, as the PL's claude does.
# Needs an agent: none (this script covers E5, E7 and E8 only)
set -u
# Test passwords are random, kept in the temp folder and never printed; the link token stays in a mode 600 file.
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

# E5: the PL's clone of app-be, with an origin that names host and path as `team add` asks.
mkdir -p "$T/pl" && git init -q -b main "$T/pl/app-be" && kgit "$T/pl/app-be" commit -q --allow-empty -m init \
  && git -C "$T/pl/app-be" remote add origin https://example.test/team/app-be.git || { echo "FAIL setup: PL clone"; exit 2; }

mkdir -p "$T/hub" "$T/state" "$T/office" && chmod 700 "$T/state" "$T/office"
PAZMO_HUB_KIT_SOURCE="$T/kit" node bin/pazmo-office.mjs hub --host 127.0.0.1 --port "$PORT" --data-dir "$T/hub" >"$T/hub.log" 2>&1 &
APP_PID=$!
CA="$T/hub/team-hub/tls/ca.pem"
ready() { [ -f "$CA" ] && curl -s -o /dev/null --cacert "$CA" "$BASE_URL/"; }
for _ in $(seq 1 600); do ready && break; sleep 1; done
ready || { echo "FAIL setup: app not ready"; tail -20 "$T/hub.log"; exit 2; }

cat >"$T/fixture.mjs" <<'JS'
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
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
const beat = (m) => c.macCall(t, m, "POST", "/api/mac/heartbeat", { state: "idle", detail: null, until: null });
const hubLine = () => readFileSync(join(stateDir, "..", "hub.log"), "utf8").split("\n").map((l) => { try { return JSON.parse(l); } catch { return null; } }).find((j) => j && j.adminInvite) ?? c.refuse("no adminInvite in the Hub's output");
const accept = async (token, email) => {
  const password = randomBytes(18).toString("base64url");
  const a = await c.hubRequest(t, "POST", `/invite/${token}`, { body: new URLSearchParams({ email, password, password2: password, label: "QA" }) });
  return sessionOf(a) ?? c.refuse(`the invite for ${email} was not accepted (${a.status})`);
};
const SPLIT = [["app-be", "결제 API를 더한다"], ["app-fe", "결제 화면을 만든다"]];
// The PL's Office proposes the split of plan `planId` on its app-be link, as the Office's split step posts it.
const proposeSplit = async (planId) => {
  const holder = randomBytes(16).toString("hex");
  const l = (await c.storyCall(t, S.links["app-be"], "POST", "/api/link/story/kit-split-next", { holder })).lease ?? c.refuse("kit-split-next gave no lease");
  if (l.plan.id !== planId) c.refuse(`kit-split-next leased another plan (${l.plan.title})`);
  const r = await c.storyCall(t, S.links["app-be"], "POST", "/api/link/story/kit-split-result", { holder, planId, leaseId: l.leaseId, revision: l.revision,
    result: { kind: "proposal", shares: SPLIT.map(([repo, text]) => ({ repoId: S.repos[repo], text })) } });
  c.report([["split revision", r.revision]]);
};
await c.runFixture(async () => {
  if (command === "setup") {
    const token = /\/invite\/([A-Za-z0-9_-]{43})/.exec(hubLine().adminInvite)?.[1] ?? c.refuse("no invite link");
    S.pl = await accept(token, "qa-pl@example.test");
    const mac = await c.pairMac(t, S.pl, "QA 맥북");
    S.mac = mac.macToken; S.macId = mac.macId; S.member = { id: mac.memberId, name: mac.memberName };
    writeFileSync(join(stateDir, "mac-link.json"), JSON.stringify(mac), { mode: 0o600 });
    await beat(S.mac);
    S.repos = {}; S.links = {};
    for (const [repo] of SPLIT) {
      await form(S.pl, "/repos", { csrf: csrfOf(await page(S.pl, "/repos")), name: repo, remote: `https://example.test/team/${repo}.git` });
      S.repos[repo] = (await c.macCall(t, S.mac, "GET", "/api/mac/repos")).repos.find((r) => r.name === repo)?.repoId ?? c.refuse(`${repo} was not registered`);
      S.links[repo] = (await c.macCall(t, S.mac, "POST", "/api/mac/link", { repoId: S.repos[repo] })).token;
    }
    const inv = await form(S.pl, "/invites", { csrf: csrfOf(await page(S.pl, "/members")), name: "QA 팀원", email: "qa-member@example.test", repo: S.repos["app-fe"] });
    const mtoken = /\/invite\/([A-Za-z0-9_-]{43})/.exec(inv.text)?.[1] ?? c.refuse(`no invite link for QA 팀원 (${inv.status})`);
    S.member = await accept(mtoken, "qa-member@example.test");
    S.project = (await c.storyCall(t, S.links["app-be"], "POST", "/api/link/story/projects", { name: "QA Mac 기획 프로젝트", repos: SPLIT.map(([r]) => ({ repoId: S.repos[r], baseBranch: "main" })) })).projectId;
    writeFileSync(join(stateDir, "session.pl"), S.pl, { mode: 0o600 });
    writeFileSync(join(stateDir, "session.member"), S.member, { mode: 0o600 });
    writeFileSync(join(stateDir, "link.app-be.header"), `Authorization: Bearer ${S.links["app-be"]}\n`, { mode: 0o600 });
  } else if (command === "office") {
    // E5: this Mac's Office data folder as `mac connect` leaves it: the Mac link and app-be's link file (app-be was
    // registered with `team add` before this step).
    const [office, clone] = rest;
    const { writeMacLink } = await import(join(root, "src/team/mac.ts"));
    const { writeLinkConfig } = await import(join(root, "src/runtime/hub-link.ts"));
    const { locate } = await import(join(root, "src/cli/project.ts"));
    writeMacLink(office, JSON.parse(readFileSync(join(stateDir, "mac-link.json"), "utf8")));
    const { dataDir } = locate(clone, office);
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    const line = hubLine();
    writeLinkConfig(dataDir, { hub: t.origin, caPem: readFileSync(process.env.HUB_CA, "utf8"), fingerprint: line.fingerprint ?? null,
      token: S.links["app-be"], memberId: S.member.id, memberName: S.member.name, repoId: S.repos["app-be"], repoName: "app-be", macId: S.macId });
  } else if (command === "kitready") {
    if (!(await page(S.pl, `/projects/${S.project}/new-story`)).includes("진행합니다")) c.refuse("the new Story page names no kit version yet");
  } else if (command === "mac") {
    // The PL's claude starts a kit plan through the PL's current Mac's link (what `team plan` sends), then the split.
    await beat(S.mac);
    const started = await c.storyCall(t, S.links["app-be"], "POST", "/api/link/story/kit-plan-start",
      { projectId: S.project, title: "QA 결제 기능 (Mac에서 시작)", intent: "결제 기능을 만들고 싶습니다. 고객이 주문을 카드로 결제합니다.", direct: false });
    if (started.already !== false || started.path !== `/plans/${started.planId}`) c.refuse(`kit-plan-start answered ${JSON.stringify(started)}`);
    c.report([["plan", started.path]]);
    await proposeSplit(started.planId);
    writeFileSync(join(stateDir, "plan.mac"), started.planId);
  } else if (command === "web") {
    // The PL starts a kit plan on the web's 새 Story, then the split.
    await beat(S.mac);
    const made = await form(S.pl, `/projects/${S.project}/plans`, { csrf: csrfOf(await page(S.pl, `/projects/${S.project}/new-story`)), title: "QA 결제 기능 (웹에서 시작)", intent: "결제 기능을 만들고 싶습니다. 고객이 주문을 카드로 결제합니다." });
    const planId = /^\/plans\/([^/?#]+)$/.exec(made.headers.location ?? "")?.[1] ?? c.refuse(`POST /projects/<id>/plans answered ${made.status}`);
    c.report([["plan", `/plans/${planId}`]]);
    await proposeSplit(planId);
    writeFileSync(join(stateDir, "plan.web"), planId);
  } else c.refuse(`unknown command ${command}`);
  writeFileSync(file, JSON.stringify(S), { mode: 0o600 });
});
JS
fixture() { local name="$1"; shift
  HUB_CA="$CA" node "$T/fixture.mjs" "$ROOT" "$BASE_URL" "$T/state" "$@" >"$T/state/fixture.$name.log" 2>&1
  tail -1 "$T/state/fixture.$name.log" | grep -q 'RESULT: OK' || { echo "FAIL setup: fixture $name:"; grep -m1 -A3 "RESULT: FAILED" "$T/state/fixture.$name.log"; exit 2; }; }
fixture setup setup
node bin/pazmo-office.mjs team add --project "$T/pl/app-be" --data-dir "$T/office" >"$T/state/team-add.log" 2>&1 \
  || { echo "FAIL setup: team add: $(tail -1 "$T/state/team-add.log")"; exit 2; }
fixture office office "$T/office" "$T/pl/app-be"
kit_ok=""; for _ in $(seq 1 40); do HUB_CA="$CA" node "$T/fixture.mjs" "$ROOT" "$BASE_URL" "$T/state" kitready 2>&1 | tail -1 | grep -q 'RESULT: OK' && { kit_ok=1; break; }; sleep 3; done
[ -n "$kit_ok" ] || { echo "FAIL setup: the Hub never showed its kit version"; tail -5 "$T/hub.log"; exit 2; }
fixture mac mac
fixture web web

if [ "${1:-}" = "--serve" ]; then
  echo "Serving $BASE_URL (CA $CA); plans /plans/$(cat "$T/state/plan.mac") (Mac) and /plans/$(cat "$T/state/plan.web") (web)"
  echo "  PL qa-pl@example.test: session in $T/state/session.pl; QA 팀원 qa-member@example.test: $T/state/session.member (cookie pazmo_hub)"
  echo "  the PL's Mac Office data folder (team plan --data-dir): $T/office"
  wait "$APP_PID"; exit 0
fi
status=0
BASE_URL="$BASE_URL" HUB_CA="$CA" QA_STATE="$T/state" E5_OFFICE="$T/office" bash qa/mac-upload-starts-kit-plan.sh || status=1
cleanup; APP_PID=""; trap - EXIT
pid=$(lsof -ti "tcp:$PORT" 2>/dev/null | head -1)
echo "Left running: ${pid:+$pid $PORT}${pid:-none}"
exit $status
