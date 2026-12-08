#!/usr/bin/env bash
# Whole QA run for docs/stories/kit-flow-followups.md (E2, E4), no model needed.
# Run: [QA_KIT_SOURCE=<a local git copy of the public kit>] bash qa/kit-flow-followups.run.sh [--serve]
#   One local Hub (`pazmo-office hub`, its own CA) on a fresh empty data folder whose kit source is a clone of
#   QA_KIT_SOURCE (never the network). Its test data is made through the Hub's own routes: the first admin as the PL, a
#   paired test Mac, the repos app-be and app-fe the PL registers (so owns), the Mac's link to each, a project of both.
#   E2: this Mac's Office data folder as `mac connect` leaves it (mac-link.json, app-be registered with `team add`, its
#       link file), then `pazmo-office team upload` with a kit 0.5 Story (this Story's own file) and `team upload --guide`.
#   E4: three kit plans with Korean requests; for each, the PL Office's split step (createKitSplitter, real plan link,
#       real git over local origins) runs once on a fixed AI output instead of a model: one English line beside a
#       Korean one; a repo not in the plan; an empty line. qa/kit-flow-followups.sh then reads the plan pages as the PL
#       and sends 이대로 시작 with the English line changed.
#   Test passwords are random, kept in the temp folder and never printed.
# Needs an agent: E1, E3, E5, E6, E7, E8 (live kit turns: QA_PART=live in qa/kit-flow-followups.sh), quality: a11y-scan, keyboard, narrow
set -u
cd "$(git rev-parse --show-toplevel)" || exit 1
ROOT=$(pwd)
T=$(mktemp -d) || exit 1
T=$(cd "$T" && pwd -P) || exit 1   # /var is a link on macOS; the Office refuses links in its paths
APP_PID=""
cleanup() { if [ -n "$APP_PID" ]; then pkill -P "$APP_PID" 2>/dev/null; kill "$APP_PID" 2>/dev/null; fi; rm -rf "${T:?}"; }
trap cleanup EXIT
export PATH="/opt/homebrew/opt/node@24/bin:$PATH"
KIT_SOURCE="${QA_KIT_SOURCE:-/private/tmp/claude-502/-Users-jongkkim-Documents-pazmo-agent-office/dd1e81d6-0d79-4ae7-aeed-12cf4d227340/scratchpad/kit}"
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

# Local origins for the split's repo snapshots (E4), each with a main commit.
for r in app-be app-fe; do
  git init -q --bare -b main "$T/origins/$r.git" && git init -q -b main "$T/seed-$r" \
    && printf '# %s\n' "$r" >"$T/seed-$r/README.md" && kgit "$T/seed-$r" add -A && kgit "$T/seed-$r" commit -q -m init \
    && kgit "$T/seed-$r" push -q "$T/origins/$r.git" main && git clone -q "$T/origins/$r.git" "$T/split/$r" \
    || { echo "FAIL setup: origin $r"; exit 2; }
done
# The PL's clone of app-be for E2, with an origin that names host and path as `team add` asks.
mkdir -p "$T/pl" && git init -q -b main "$T/pl/app-be" && kgit "$T/pl/app-be" commit -q --allow-empty -m init \
  && git -C "$T/pl/app-be" remote add origin https://example.test/team/app-be.git || { echo "FAIL setup: PL clone"; exit 2; }

mkdir -p "$T/hub" "$T/office" "$T/state" && chmod 700 "$T/state" "$T/office"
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
const heartbeat = (m) => c.macCall(t, m, "POST", "/api/mac/heartbeat", { state: "idle", detail: null, until: null });
const hubLine = () => readFileSync(join(stateDir, "..", "hub.log"), "utf8").split("\n").map((l) => { try { return JSON.parse(l); } catch { return null; } }).find((j) => j && j.url) ?? c.refuse("no start line in the Hub's output");
const cfgOf = (name) => ({ hub: t.origin, caPem: readFileSync(process.env.HUB_CA, "utf8"), fingerprint: hubLine().fingerprint, token: S.links[name], memberId: S.member.id, memberName: S.member.name, repoId: S.repos[name], repoName: name, macId: S.macId });
await c.runFixture(async () => {
  if (command === "setup") {
    const invite = hubLine().adminInvite ?? c.refuse("no adminInvite in the Hub's output");
    const token = /\/invite\/([A-Za-z0-9_-]{43})/.exec(invite)?.[1] ?? c.refuse("no invite link");
    const password = randomBytes(18).toString("base64url");
    const a = await c.hubRequest(t, "POST", `/invite/${token}`, { body: new URLSearchParams({ email: "qa-pl@example.test", password, password2: password, label: "QA" }) });
    S.pl = sessionOf(a) ?? c.refuse(`the admin invite was not accepted (${a.status})`);
    const mac = await c.pairMac(t, S.pl, "QA PL Mac");
    S.mac = mac.macToken; S.macId = mac.macId; S.member = { id: mac.memberId, name: mac.memberName };
    await heartbeat(S.mac);
    S.repos = {}; S.links = {};
    for (const name of ["app-be", "app-fe"]) {
      await form(S.pl, "/repos", { csrf: csrfOf(await page(S.pl, "/repos")), name, remote: `https://example.test/team/${name}.git` });
      S.repos[name] = (await c.macCall(t, S.mac, "GET", "/api/mac/repos")).repos.find((r) => r.name === name)?.repoId ?? c.refuse(`${name} was not registered`);
      S.links[name] = (await c.macCall(t, S.mac, "POST", "/api/mac/link", { repoId: S.repos[name] })).token;
    }
    S.project = (await c.storyCall(t, S.links["app-be"], "POST", "/api/link/story/projects", { name: "QA 시험 프로젝트", repos: ["app-be", "app-fe"].map((n) => ({ repoId: S.repos[n], baseBranch: "main" })) })).projectId;
    writeFileSync(join(stateDir, "mac-link.json"), JSON.stringify(mac), { mode: 0o600 });
  } else if (command === "office") {
    // This Mac's Office data folder as `mac connect` leaves it: the Mac link and app-be's link file (app-be was
    // registered with `team add` before this step).
    const [office, clone] = rest;
    const { writeMacLink } = await import(join(root, "src/team/mac.ts"));
    const { writeLinkConfig } = await import(join(root, "src/runtime/hub-link.ts"));
    const { locate } = await import(join(root, "src/cli/project.ts"));
    writeMacLink(office, JSON.parse(readFileSync(join(stateDir, "mac-link.json"), "utf8")));
    const { dataDir } = locate(clone, office);
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    writeLinkConfig(dataDir, cfgOf("app-be"));
  } else if (command === "kitready") {
    const html = await page(S.pl, `/projects/${S.project}/new-story`);
    if (!html.includes("진행합니다")) c.refuse("the new Story page names no kit version yet");
  } else if (command === "split") {
    // E4: one kit plan the PL starts on the web, then the PL Office's split step once, on a fixed AI output.
    const [label, title, intent, answer] = rest;
    await heartbeat(S.mac);
    const made = await form(S.pl, `/projects/${S.project}/plans`, { csrf: csrfOf(await page(S.pl, `/projects/${S.project}/new-story`)), title, intent });
    const planId = /^\/plans\/([^/?#]+)$/.exec(made.headers.location ?? "")?.[1] ?? c.refuse(`POST /projects/<id>/plans answered ${made.status}`);
    const { createKitSplitter } = await import(join(root, "src/team/kit-splitter.ts"));
    const { planLink } = await import(join(root, "src/team/plan-link.ts"));
    const { planGitOps } = await import(join(root, "src/team/planner.ts"));
    const link = planLink(cfgOf("app-be"), undefined, randomBytes(16).toString("hex"), "e".repeat(40));
    const body = JSON.parse(answer);
    // The runner's output as the planning container gives it: the AI's one message is the split's JSON.
    const planTurn = async (packet) => ({ closed: true, result: { exitCode: 0, signal: null, timedOut: false, error: null, stderr: "",
      stdout: [{ type: "turn.started" }, { type: "item.completed", item: { type: "agent_message", text: JSON.stringify({ version: 1, inputDigest: packet.inputDigest, ...body }) } }, { type: "turn.completed" }].map((e) => JSON.stringify(e)).join("\n") } });
    const logs = [];
    const splitter = createKitSplitter({
      root: join(stateDir, "..", "office"),
      lanes: () => ["app-be", "app-fe"].map((n) => ({ project: join(stateDir, "..", "split", n), checkout: join(stateDir, "..", "split", n), repoId: S.repos[n], link })),
      engineOf: () => ({ planTurn }),
      canStart: () => true,
      git: planGitOps({ home: process.env.HOME ?? "", pathEnv: process.env.PATH ?? "" }),
      log: (l) => logs.push(l),
    });
    try {
      const tick = await splitter.tick();
      writeFileSync(join(stateDir, `split.${label}.log`), logs.join("\n") + "\n");
      if (!tick.ran || tick.planId !== planId) c.refuse(`the split did not run on plan ${planId}: ${JSON.stringify(tick)}`);
      c.report([["posted", tick.posted]]);
    } finally {
      splitter.stop();
    }
    writeFileSync(join(stateDir, `plan.${label}`), planId);
  } else if (command === "beat") await heartbeat(S.mac);
  else c.refuse(`unknown command ${command}`);
  writeFileSync(file, JSON.stringify(S), { mode: 0o600 });
  writeFileSync(join(stateDir, "session.pl"), S.pl, { mode: 0o600 });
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
fixture split.en split en "QA 주문 내역 화면" "주문 내역 화면을 만들고 싶습니다. 고객은 지난 주문을 봅니다." \
  '{"shares":[{"repo":"app-be","text":"Add the order history API."},{"repo":"app-fe","text":"주문 내역 화면을 만듭니다."}]}'
fixture split.unknown split unknown "QA 없는 레포" "주문 API를 더하고 싶습니다." '{"shares":[{"repo":"app-xx","text":"주문 API를 더합니다."}]}'
fixture split.empty split empty "QA 빈 줄" "주문 API를 더하고 싶습니다." '{"shares":[{"repo":"app-be","text":"   "}]}'

# The task file names the project; the kit 0.5 Story is this Story's own file (Status: Approved, no ## QA).
printf '{"project":"QA 시험 프로젝트","risk":"normal","repos":[{"name":"app-be","baseBranch":"main"}],"tasks":[{"id":"be","repo":"app-be","title":"t","spec":"s","files":["src/a.ts"],"covers":["E1"],"after":[],"checks":[]}],"storyChecks":[]}\n' >"$T/tasks.json"
# Unchanged: an approved Story in the older story-qa shape, with its Task file (M1 and Q1 covered and checked).
printf '%s\n' "# Story: QA 옛 형식 Story" "" "## Goal" "1. As-is: 없다." "2. To-be: 있다." "3. Unchanged: 그대로." "" \
  "## Decisions" "- D1. 방식" "  - Options: 가 / 나" "  - Pick: 가, because src/a.ts:1" "" "## MUST" "- M1. API가 답한다." "" \
  "## OUT" "- O1. 없음: 요청 밖" "" "## QA" "Environment: local (docs/qa.md)" "- Q1 [M1] (script). API 시험 → 통과한다." "" \
  "---" "Status: Approved" "Owner: QA" >"$T/old-story.md"
printf '{"project":"QA 시험 프로젝트","risk":"normal","repos":[{"name":"app-be","baseBranch":"main"}],"tasks":[{"id":"be","repo":"app-be","title":"t","spec":"s","files":["src/a.ts"],"covers":["M1","Q1"],"after":[],"checks":[{"id":"Q1","argv":["npm","test"],"timeoutMs":120000}]}],"storyChecks":[{"repo":"app-be","checks":[{"id":"Q1","argv":["npm","test"],"timeoutMs":300000}]}]}\n' >"$T/old-tasks.json"

if [ "${1:-}" = "--serve" ]; then echo "Serving $BASE_URL (CA $CA); sign in as qa-pl@example.test with the session in $T/state/session.pl"; wait "$APP_PID"; exit 0; fi
status=0
BASE_URL="$BASE_URL" HUB_CA="$CA" QA_STATE="$T/state" E2_OFFICE="$T/office" E2_TASKS="$T/tasks.json" \
  E2_STORY="$ROOT/docs/stories/kit-flow-followups.md" U_STORY="$T/old-story.md" U_TASKS="$T/old-tasks.json" \
  bash qa/kit-flow-followups.sh || status=1
cleanup; APP_PID=""; trap - EXIT
pid=$(lsof -ti "tcp:$PORT" 2>/dev/null | head -1)
echo "Left running: ${pid:+$pid $PORT}${pid:-none}"
exit $status
