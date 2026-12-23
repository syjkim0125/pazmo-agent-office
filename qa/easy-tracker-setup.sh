#!/usr/bin/env bash
set -u
# QA checks for docs/stories/easy-tracker-setup.md (E1, E2, E6, E7, E11). bash qa/easy-tracker-setup.run.sh starts the Hub, makes
# the test data and runs these. Alone: BASE_URL=http://127.0.0.1:<Hub> QA_STATE=<its state folder>
#   bash qa/easy-tracker-setup.sh [fresh | model-full | model-without]
#   fresh: E1 on a Hub nobody has set. model-*: E6 (and E11 on model-full), while the run script's --model has the two
#   Offices running with the real claude on a fake Jira (jira.json and jira-calls.jsonl are what it holds and was asked).
# QA_STATE holds session.<member>, proxy.<member> (the port that signs a browser in as them), state.json and before.json
# (what the Hub from before said). The page is used in this Mac's Chrome, headless, with a profile of its own, over its
# DevTools port (nothing is installed): real clicks and typing, and only what is really visible counts as shown.
# The checks run in order on one Hub: a rerun needs the run script's new data. QA_SHOTS=<folder> keeps screenshots.
BASE_URL="${BASE_URL:?set BASE_URL}"
QA_STATE="${QA_STATE:?set QA_STATE}"
ROOT=$(cd "$(dirname "$0")/.." && pwd) || exit 1
W=$(mktemp -d) || exit 1
CHROME_PID=""
cleanup() { if [ -n "$CHROME_PID" ]; then kill "$CHROME_PID" 2>/dev/null; wait "$CHROME_PID" 2>/dev/null; sleep 0.5; fi; rm -rf "${W:?}"; }
trap cleanup EXIT
chrome="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"; command -v google-chrome >/dev/null && chrome=google-chrome
"$chrome" --headless=new --remote-debugging-port=0 --user-data-dir="$W/chrome" --no-first-run --no-default-browser-check \
  --disable-background-networking --disable-component-update --disable-sync --window-size=1200,1000 about:blank >"$W/chrome.log" 2>&1 &
CHROME_PID=$!
for _ in $(seq 1 80); do [ -s "$W/chrome/DevToolsActivePort" ] && break; sleep 0.25; done
[ -s "$W/chrome/DevToolsActivePort" ] || { echo "FAIL setup: Chrome did not start"; tail -5 "$W/chrome.log"; exit 2; }

cat >"$W/checks.mjs" <<'JS'
import { readFileSync, writeFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { join } from "node:path";
const [root, via, dir, port, mode] = process.argv.slice(2);
const c = await import(join(root, "scripts/qa-hub-client.mjs"));
const t = c.hubTarget({ hub: "https://hub.example.test", via });
const S = JSON.parse(readFileSync(join(dir, "state.json"), "utf8"));
let failed = 0;
const short = (v) => { const s = typeof v === "string" ? v : JSON.stringify(v); return (s ?? "undefined").replace(/\s+/g, " ").slice(0, 300); };
function check(id, ok, what, got) {
  if (ok) console.log(`PASS ${id}: ${what}`);
  else { console.log(`FAIL ${id}: ${what}${got === undefined ? "" : ` (got ${short(got)})`}`); failed = 1; }
}
const same = (id, got, want, what) => check(id, isDeepStrictEqual(got, want), what, got);

// ---- The browser.
/** Run in the page: finds things by the words a person reads, and takes only what is visible. */
const IN_PAGE = `
const seen = (e) => !!e && e.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && e.getClientRects().length > 0;
const scope = (project) => project === null ? document.querySelector('section[aria-labelledby="team-title"]')
  : [...document.querySelectorAll('[role="group"]')].find((g) => g.querySelector("h3")?.textContent === project);
/** The control under the label that starts with these words (a radio's label is its bold name), visible or not. */
const labelled = (project, label) => [...(scope(project)?.querySelectorAll("label") ?? [])].find((l) => (l.querySelector("b") ?? l).textContent.trim().startsWith(label));
const control = (project, label) => labelled(project, label)?.querySelector("input,textarea");
const button = (project) => [...(scope(project)?.querySelectorAll("button") ?? [])].find((b) => b.textContent.trim() === "저장");
`;
class Page {
  #ws; #n = 0; #waiting = new Map(); #loaded = () => {};
  static async open(who) {
    const p = new Page();
    p.origin = `http://127.0.0.1:${readFileSync(join(dir, `proxy.${who}`), "utf8")}`;
    const target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: "PUT" })).json();
    p.#ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((r, x) => { p.#ws.onopen = r; p.#ws.onerror = () => x(new Error("no DevTools connection")); });
    p.#ws.onmessage = ({ data }) => {
      const m = JSON.parse(data);
      if (m.method === "Page.loadEventFired") p.#loaded();
      const w = p.#waiting.get(m.id);
      if (w) { p.#waiting.delete(m.id); m.error ? w.x(new Error(m.error.message)) : w.r(m.result); }
    };
    await p.send("Page.enable");
    await p.go("/tracker");
    return p;
  }
  send(method, params = {}) {
    return new Promise((r, x) => { const id = ++this.#n; this.#waiting.set(id, { r, x }); this.#ws.send(JSON.stringify({ id, method, params })); });
  }
  /** Does `act` and waits for the page it loads. */
  async load(act) {
    let timer;
    const done = new Promise((r, x) => { this.#loaded = r; timer = setTimeout(() => x(new Error("the page did not load within 15 s")), 15000); });
    await act();
    await done;
    clearTimeout(timer);
  }
  go(path) { return this.load(() => this.send("Page.navigate", { url: this.origin + path })); }
  async js(expression) {
    const a = await this.send("Runtime.evaluate", { expression: `(() => { ${IN_PAGE} return (${expression}); })()`, returnByValue: true });
    if (a.exceptionDetails) throw new Error(a.exceptionDetails.exception?.description ?? "script error");
    return a.result.value;
  }
  async click(element) {
    const at = await this.js(`(() => { const e = ${element}; if (!seen(e)) return null; e.scrollIntoView({ block: "center" }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    if (!at) throw new Error(`nothing visible to click: ${element}`);
    for (const type of ["mousePressed", "mouseReleased"]) await this.send("Input.dispatchMouseEvent", { type, ...at, button: "left", clickCount: 1 });
  }
  async type(project, label, value) {
    const el = `control(${JSON.stringify(project)}, ${JSON.stringify(label)})`;
    await this.click(el);
    await this.js(`${el}.select()`);
    if (value === "") await this.js(`document.execCommand("delete")`);
    else await this.send("Input.insertText", { text: value });
  }
  /** What the project's section says of its saved key, and whether that stands beside the key (or on the line under it). */
  keyCheck(project) {
    return this.js(`(() => { const s = scope(${JSON.stringify(project)}); if (!s) return null;
      const said = [...s.querySelectorAll("p,dd")].filter(seen).filter((e) => /^(확인됨|아직 확인하지|이 Jira에)/.test(e.textContent.trim()));
      const key = control(${JSON.stringify(project)}, "Jira 프로젝트 키") ?? [...s.querySelectorAll("dt")].find((d) => d.textContent === "Jira 프로젝트 키")?.nextElementSibling;
      return said.length === 1 && key ? { says: said[0].textContent.trim(), near: said[0].getBoundingClientRect().bottom > key.getBoundingClientRect().top && said[0].getBoundingClientRect().top - key.getBoundingClientRect().bottom < 12 } : { says: said.map((e) => e.textContent), near: false }; })()`);
  }
  pick(tracker) { return this.click(`labelled(null, ${JSON.stringify(tracker)})`); }
  save(project = null) { return this.load(() => this.click(`button(${JSON.stringify(project)})`)); }
  /** What a person sees of the section or the project: its text, and each field by its label. */
  see(project = null) {
    return this.js(`(() => { const s = scope(${JSON.stringify(project)}); if (!s) return null;
      const fields = {}; for (const l of s.querySelectorAll("label")) { const e = l.querySelector("input:not([type=radio]),textarea"); if (seen(e)) fields[l.firstChild.textContent.trim()] = e.value; }
      return { text: s.innerText, fields, tracker: s.querySelector("input[type=radio]:checked")?.closest("label").querySelector("b").textContent ?? null, save: seen(button(${JSON.stringify(project)})),
        editable: [...s.querySelectorAll("input:not([type=hidden]),textarea,select,button")].filter(seen).length,
        rows: Object.fromEntries([...s.querySelectorAll("dt")].filter(seen).map((d) => [d.textContent, d.nextElementSibling.innerText])),
        saved: [...s.querySelectorAll('[role="status"]')].filter(seen).map((e) => e.textContent), alert: [...s.querySelectorAll('[role="alert"]')].filter(seen).map((e) => e.innerText) }; })()`);
  }
  async shot(name) {
    if (!process.env.QA_SHOTS) return;
    const clip = await this.js("({ x: 0, y: 0, width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight })");
    const { data } = await this.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { ...clip, scale: 1 } });
    writeFileSync(join(process.env.QA_SHOTS, `${name}.png`), Buffer.from(data, "base64"));
  }
}
const DIRECT_FIELDS = ["트래커 MCP 서버", "서버 설정", "토큰을 넘길 이름", "이슈 주소"];
const SAVED = "저장했습니다.";
const ADDRESS = "https://jira.example.com";

/** E1, on the admin's page as it is. */
async function e1(id, admin) {
  await admin.pick("Jira");
  let v = await admin.see();
  same(id, [v.tracker, Object.keys(v.fields)], ["Jira", ["Jira 주소"]], "with Jira picked, Jira 주소 is the only field shown (before [저장])");
  await admin.type(null, "Jira 주소", ADDRESS);
  await admin.save();
  v = await admin.see();
  same(id, v.saved, [SAVED], `[저장] with ${ADDRESS} shows "${SAVED}"`);
  same(id, [v.tracker, v.fields], ["Jira", { "Jira 주소": ADDRESS }], `트래커 is Jira, Jira 주소 is ${ADDRESS}, and no other field is shown`);
  const text = await admin.js("document.body.innerText");
  for (const f of DIRECT_FIELDS) check(id, !text.includes(f), `"${f}" is nowhere on the page`);
  await admin.go("/tracker");
  v = await admin.see();
  same(id, [v.tracker, v.fields], ["Jira", { "Jira 주소": ADDRESS }], "opened again, the page still says so");
  await admin.shot(id.replace(/\W+/g, "-"));
}

if (mode === "fresh") {
  await e1("E1 (new Hub)", await Page.open("admin"));
  process.exit(failed);
}

const NOT_YET = "아직 확인하지 않았습니다.", NONE = (key) => `이 Jira에 ${key} 프로젝트가 없거나 볼 권한이 없습니다.`;
if (mode.startsWith("model-")) {
  await model(mode === "model-full");
  process.exit(failed);
}

const B = JSON.parse(readFileSync(join(dir, "before.json"), "utf8"));
const COUPON = "QA 쿠폰", PAY = "QA 정산"; // made by QA 만든이; made by the admin
const http = (who, method, path, fields) => c.hubRequest(t, method, path, { cookie: S.session[who], ...(fields ? { body: new URLSearchParams(fields) } : {}) });
const csrf = async (who) => /name="csrf" value="([^"]+)"/.exec((await http(who, "GET", "/tracker")).text)?.[1];
const mac = (path) => c.macCall(t, S.mac, "GET", path);
const guideOf = async (project) => (await mac("/api/mac/tracker-records")).projects.find((p) => p.name === project)?.guide ?? null;
const story = (path, body) => c.storyCall(t, S.links.etc, "POST", `/api/link/story/${path}`, body);
await c.macCall(t, S.mac, "POST", "/api/mac/heartbeat", { state: "idle", detail: null, until: null });

const admin = await Page.open("admin");
const typed = { "트래커 MCP 서버": S.typed.server, "서버 설정": S.typed.settings, "토큰을 넘길 이름": S.typed.tokenName, "이슈 주소": S.typed.issueUrl,
  ...Object.fromEntries(Object.entries(S.typed.guides).map(([name, g]) => [`${name} 기록 안내 글`, g])) };

// ---- E7: the Hub from before, opened by this version.
{
  const v = await admin.see();
  same("E7", v.tracker, "직접 입력", "트래커 is 직접 입력");
  for (const [label, value] of Object.entries(typed)) same("E7", v.fields[label], value, `${label} is as it was put in`);
  same("E7", Object.keys(v.fields).sort(), Object.keys(typed).sort(), "no other field is shown");
  check("E7", v.text.includes(B.lastSaved), `"${B.lastSaved}" is as it was`, v.text);
  await admin.shot("E7");
  const other = await (await Page.open("other")).see();
  same("E7", other.rows, { 트래커: "직접 입력", ...typed }, "someone who is not an admin reads the same values");
  same("E7", (await mac("/api/mac/tracker")).server, B.server, "an Office gets the same server, settings and token name");
  const now = await mac("/api/mac/tracker-records");
  same("E7", { projects: now.projects, recordsOn: now.recordsOn }, { projects: B.projects, recordsOn: true }, "an Office gets the same 기록 안내 글, and 작업 기록 is still on");
  check("E7", (await http("admin", "GET", `/plans/${S.plans.recorded}`)).text.includes(B.storyLine) && B.storyLine.includes('href="https://jira.before.example/browse/QA-1"'), "the plan recorded before still links to its issue QA-1", B.storyLine);

  // The records go on: the start that was still to be made, then the taken share of a plan already recorded.
  const lease = (await story("kit-record-next", { holder: S.holder })).lease;
  same("E7", [lease?.event.kind, lease?.event.planId, lease?.server, lease?.guide], ["plan_started", S.plans.pending, B.server, S.typed.guides[PAY]], "the record still to be made goes to the Office with the same server and 기록 안내 글");
  if (lease) await story("kit-record-result", { holder: S.holder, recordId: lease.recordId, leaseId: lease.leaseId, result: { kind: "done", story: "QA-3", tasks: lease.event.shares.map((s) => ({ shareId: s.shareId, key: "QA-4" })), issues: ["QA-3", "QA-4"], skipped: [] } });
  check("E7", (await http("admin", "GET", `/plans/${S.plans.pending}`)).text.includes('트래커: <a href="https://jira.before.example/browse/QA-3"'), "once made, its plan shows QA-3 as a link");
  const share = (await story("kit-share-next", { holder: S.holder })).lease;
  const taken = (await story("kit-record-next", { holder: S.holder })).lease;
  same("E7", [taken?.event.kind, taken?.event.taskKey, taken?.guide], ["share_taken", share?.share.planId === S.plans.recorded ? "QA-2" : "QA-4", S.typed.guides[PAY]], "taking a share afterwards makes its record on the Task that is already there");
  if (taken) await story("kit-record-result", { holder: S.holder, recordId: taken.recordId, leaseId: taken.leaseId, result: { kind: "done", issues: [taken.event.taskKey], skipped: [] } });
  const line = /기록됨: 맡음 · [^<]+/.exec((await http("admin", "GET", `/plans/${share?.share.planId}`)).text)?.[0];
  check("E7", !!line, `the plan then says "${line ?? "기록됨: 맡음 · <시각>"}"`);
}

// ---- E1 on that Hub.
await e1("E1", admin);
{
  const { server } = await mac("/api/mac/tracker");
  same("E1", [server?.kind, server?.tokenName, server?.settings.find((s) => s.name === "JIRA_URL")?.value], ["image", "JIRA_PERSONAL_TOKEN", ADDRESS], "an Office gets a server, its token name and that address from it");
}

// ---- E2.
{
  const stamp = /마지막 저장: ([^\n·]+) · (\d{4})\. (\d+)\. (\d+)\. (오전|오후) (\d+):(\d\d):(\d\d)/;
  /** The seconds since the time of "마지막 저장: <name> · <time>" (Korean time), or null when the line is not there. */
  const savedAgo = (text, name) => {
    const m = stamp.exec(text);
    if (!m || m[1] !== name) return null;
    return Math.round((Date.now() - Date.UTC(+m[2], m[3] - 1, +m[4], (m[6] % 12) + (m[5] === "오후" ? 12 : 0) - 9, +m[7], +m[8])) / 1000);
  };
  const recent = (s) => s !== null && s >= -2 && s < 60;
  const maker = await Page.open("maker");
  let v = await maker.see(COUPON);
  same("E2", v?.fields, { "Jira 프로젝트 키": "", "덧붙일 규칙 (선택)": "" }, "QA 만든이 (made the project, not an admin, owns none of its repos) gets Jira 프로젝트 키 with 덧붙일 규칙 (선택), both empty");
  check("E2", await maker.js(`control("${COUPON}", "Jira 프로젝트 키").getBoundingClientRect().bottom <= control("${COUPON}", "덧붙일 규칙 (선택)").getBoundingClientRect().top`), "덧붙일 규칙 (선택) is beside the key");
  await maker.type(COUPON, "Jira 프로젝트 키", "ABC");
  await maker.save(COUPON);
  v = await maker.see(COUPON);
  same("E2", v?.saved, [SAVED], `[저장] with ABC and no 덧붙일 규칙 shows "${SAVED}" in that project`);
  check("E2", recent(savedAgo(v.text, "QA 만든이")), `"${stamp.exec(v.text)?.[0] ?? "마지막 저장: QA 만든이 · <시각>"}" is there, with the time of now`, v.text);
  same("E2", v.fields["Jira 프로젝트 키"], "ABC", "the key is ABC");
  await maker.shot("E2");
  v = await maker.see(PAY);
  check("E2", v !== null && !v.text.includes(SAVED) && !v.text.includes("마지막 저장"), "the other project says neither", v?.text);
  same("E2", [v?.editable, v?.save, v?.rows["Jira 프로젝트 키"]], [0, false, "비어 있음"], "the project QA 만든이 does not hold is read only, without [저장]");
  check("E2", (await guideOf(COUPON))?.includes("ABC") && (await guideOf(PAY)) === null, "an Office gets a guide naming ABC for that project and none for the other");

  const owner = await Page.open("owner");
  await owner.type(COUPON, "덧붙일 규칙 (선택)", "컴포넌트는 Backend로 넣어 주세요.");
  await owner.save(COUPON);
  v = await owner.see(COUPON);
  check("E2", v.saved[0] === SAVED && recent(savedAgo(v.text, "QA 담당")), `QA 담당 (owns its repo, not an admin) saves it too: "${stamp.exec(v.text)?.[0]}"`, v.text);
  same("E2", v.fields, { "Jira 프로젝트 키": "ABC", "덧붙일 규칙 (선택)": "컴포넌트는 Backend로 넣어 주세요." }, "with 덧붙일 규칙 kept beside the key");

  const other = await Page.open("other");
  for (const name of [COUPON, PAY]) {
    v = await other.see(name);
    same("E2", [v?.editable, v?.save, v?.rows["Jira 프로젝트 키"]], [0, false, name === COUPON ? "ABC" : "비어 있음"], `QA 다른이 (holds neither) reads the key of ${name} and gets no field and no [저장]`);
  }
  await other.shot("E2-read-only");
  const sent = await http("other", "POST", "/tracker/project", { csrf: await csrf("other"), project: S.projects[COUPON], key: "XYZ", rules: "" });
  await admin.go("/tracker");
  v = await admin.see(COUPON);
  same("E2", [sent.status, v.fields["Jira 프로젝트 키"]], [403, "ABC"], "a key sent without the form by QA 다른이 is refused (403) and changes nothing");

  await owner.type(COUPON, "Jira 프로젝트 키", "abc 1");
  await owner.type(COUPON, "덧붙일 규칙 (선택)", "아직 저장하지 않은 규칙");
  await owner.save(COUPON);
  v = await owner.see(COUPON);
  check("E2", v.alert.length === 1 && v.alert[0].includes("키") && v.saved.length === 0, `"abc 1" is refused with the reason: "${short(v.alert[0] ?? "")}"`, v.text);
  same("E2", v.fields, { "Jira 프로젝트 키": "abc 1", "덧붙일 규칙 (선택)": "아직 저장하지 않은 규칙" }, "what was typed stays in both fields");
  await owner.shot("E2-refused");
  await owner.go("/tracker");
  v = await owner.see(COUPON);
  same("E2", v.fields, { "Jira 프로젝트 키": "ABC", "덧붙일 규칙 (선택)": "컴포넌트는 Backend로 넣어 주세요." }, "and nothing of it was saved");

  await admin.type(PAY, "Jira 프로젝트 키", "PAY");
  await admin.save(PAY);
  v = await admin.see(PAY);
  check("E2", v.saved[0] === SAVED && recent(savedAgo(v.text, S.adminName)), "the admin saves a project's key the same way", v.text);
}

// ---- E11, the page: the Office's part is played through the Mac API it uses (--model runs the Office itself).
{
  const says = (id, got, want, what) => same(id, got, { says: want, near: true }, what);
  const asked = async () => (await mac("/api/mac/tracker")).projectChecks ?? [];
  const answer = (body) => c.macCall(t, S.mac, "POST", "/api/mac/tracker-project", body);
  says("E11", await admin.keyCheck(PAY), NOT_YET, `right after [저장] with PAY, "${NOT_YET}" is beside the key`);
  same("E11", await asked(), [], "while the saver's 작업 기록 is not connected (no token yet), no Office is asked");
  await c.macCall(t, S.mac, "POST", "/api/mac/tracker-token", { state: "ok", user: "qa-admin" });
  const first = await asked();
  same("E11", first.map((x) => x.key), ["PAY"], "once it is connected, the saver's Office is asked for PAY only, not for ABC that QA 담당 saved");
  await answer({ id: first[0]?.id, state: "found", name: "정산 개발" });
  await admin.go("/tracker");
  says("E11", await admin.keyCheck(PAY), "확인됨: 정산 개발", 'the project is there: "확인됨: 정산 개발" is beside the key');
  await admin.shot("E11-found");
  const reader = await Page.open("other");
  says("E11", await reader.keyCheck(PAY), "확인됨: 정산 개발", "someone who only reads the key sees it too");
  says("E11", await reader.keyCheck(COUPON), NOT_YET, `ABC, saved by QA 담당 who has no 작업 기록 connected, stays "${NOT_YET}"`);
  same("E11", (await reader.see(COUPON)).rows["Jira 프로젝트 키"], "ABC", "and that save stands: the key is ABC");
  await admin.type(PAY, "Jira 프로젝트 키", "NOPE");
  await admin.save(PAY);
  says("E11", await admin.keyCheck(PAY), NOT_YET, `another key saved: "${NOT_YET}" again`);
  await answer({ id: first[0]?.id, state: "found", name: "정산 개발" });
  await admin.go("/tracker");
  says("E11", await admin.keyCheck(PAY), NOT_YET, "a late answer for the key before does not land on it");
  await answer({ id: (await asked())[0]?.id, state: "missing" });
  await admin.go("/tracker");
  says("E11", await admin.keyCheck(PAY), NONE("NOPE"), `no such project: "${NONE("NOPE")}"`);
  same("E11", (await admin.see(PAY)).fields["Jira 프로젝트 키"], "NOPE", "and the save stands: the key is NOPE");
  await admin.shot("E11-missing");
}

// ---- E7: 직접 입력 is still there after Jira, and takes a tracker that is not Jira.
{
  await admin.go("/tracker");
  await admin.pick("직접 입력");
  same("E7", (await admin.see()).fields, typed, "after Jira was used, picking 직접 입력 shows every value put in before");
  await admin.save();
  const v = await admin.see();
  same("E7", [v.saved, v.tracker, v.fields], [[SAVED], "직접 입력", typed], "saved back to 직접 입력, they are all there");
  same("E7", [(await mac("/api/mac/tracker")).server, (await mac("/api/mac/tracker-records")).projects], [B.server, B.projects], "and an Office gets what it got before");
  const notJira = { "트래커 MCP 서버": "https://mcp.tracker.example/mcp", "서버 설정": "WORKSPACE=team", "토큰을 넘길 이름": "", "이슈 주소": "https://tracker.example/issue/{key}", [`${COUPON} 기록 안내 글`]: "기획은 보드 '쿠폰'의 카드로 만들어 주세요.", [`${PAY} 기록 안내 글`]: typed[`${PAY} 기록 안내 글`] };
  for (const [label, value] of Object.entries(notJira)) await admin.type(null, label, value);
  await admin.save();
  const w = await admin.see();
  same("E7", [w.saved, w.tracker, w.fields], [[SAVED], "직접 입력", notJira], "a tracker that is not Jira is saved in 직접 입력");
  same("E7", [(await mac("/api/mac/tracker")).server, await guideOf(COUPON)], [{ kind: "url", ref: "https://mcp.tracker.example/mcp", settings: [{ name: "WORKSPACE", value: "team" }], tokenName: null }, notJira[`${COUPON} 기록 안내 글`]], "and an Office gets that server and guide");
}
process.exit(failed);

// ---- E6 and E11 with the real claude (the run script's --model).
async function model(full) {
  const { createHash } = await import("node:crypto");
  const { trackerDay } = await import(join(root, "src/hub/kit-tracker-records.ts"));
  const { kitFirstRequest } = await import(join(root, "src/team/kit-session.ts"));
  const at = full ? "(Jira)" : "(Jira without)";
  const E6 = `E6 ${at}`, E11 = `E11 ${at}`, COUPON = "QA 쿠폰", PAY = "QA 정산";
  const note = (what) => console.log(`  .. ${new Date().toISOString().slice(11, 19)} ${at} ${what}`);
  const waitFor = async (what, minutes, fn) => {
    for (const until = Date.now() + minutes * 60_000; Date.now() < until; await new Promise((r) => setTimeout(r, 3000))) {
      const v = await fn();
      if (v) return v;
    }
    note(`gave up waiting after ${minutes} minutes: ${what}`);
    return null;
  };
  const jira = () => { try { return JSON.parse(readFileSync(join(dir, "jira.json"), "utf8")); } catch { return { issues: {}, links: [] }; } };
  const asked = () => { try { return readFileSync(join(dir, "jira-calls.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
  const WRITES = /^jira_(create|update|assign|transition|add)/;
  const N = full ? { story: "Story", task: "Task", link: "Issue split", doing: "In Progress", done: "Done" } : { story: "스토리", task: "작업", link: "Relates", doing: "진행 중", done: "완료" };

  // ---- Only a key for each project, typed on the page.
  const admin = await Page.open("admin");
  const keys = full ? [[COUPON, "ABC"], [PAY, "NOPE"]] : [[COUPON, "ABC"]];
  for (const [project, key] of keys) { await admin.type(project, "Jira 프로젝트 키", key); await admin.save(project); }
  const savedAt = Date.now();
  if (full) {
    for (const [project, key, want] of [[COUPON, "ABC", "확인됨: 쿠폰 개발"], [PAY, "NOPE", NONE("NOPE")]]) {
      const got = await waitFor(`the look-up of ${key}`, 8, async () => { await admin.go("/tracker"); const k = await admin.keyCheck(project); return k.says !== NOT_YET && k; });
      same(E11, got ?? (await admin.keyCheck(project)), { says: want, near: true }, `${key} saved, the saver's Office looks it up with the real claude: "${want}" beside the key (${Math.round((Date.now() - savedAt) / 1000)} s after the save)`);
      same(E11, (await admin.see(project)).fields["Jira 프로젝트 키"], key, `and the key is still ${key}`);
    }
    same(E11, asked().filter((x) => WRITES.test(x.tool)).map((x) => x.tool), [], "looking up only read: nothing was written to Jira");
    await admin.shot("E11-model");
  }

  // ---- A plan of both repos, its shares taken and merged. The kit is played as the Offices and the PL's page do it.
  const decode = (s) => s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  const plain = (html) => decode(html.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, "").replace(/<\/?(p|div|li|ol|ul|h[1-6]|section|br|dl|dt|dd)\b[^>]*>/gi, " | ").replace(/<[^>]+>/g, "")).replace(/\s+/g, " ");
  const get = async (path) => (await c.hubRequest(t, "GET", path, { cookie: S.session.admin })).text;
  const post = async (path, from, fields) => {
    const csrf = /name="csrf" value="([^"]+)"/.exec(await get(from))?.[1];
    const a = await c.hubRequest(t, "POST", path, { cookie: S.session.admin, body: new URLSearchParams([["csrf", csrf], ...fields]) });
    if (a.status !== 303 && a.status !== 302) c.refuse(`POST ${path} answered ${a.status}: ${plain(a.text).slice(0, 200)}`);
    return a;
  };
  const story = (who, repo, path, body) => c.storyCall(t, S.m[who].links[repo], "POST", `/api/link/story/${path}`, { holder: S.m[who].holder, ...body });
  const next = async (who, repo) => (await story(who, repo, "kit-share-next", {})).lease ?? c.refuse(`${who}'s Office got no share of ${repo}`);
  const report = async (who, repo, r) => { const l = await next(who, repo); return story(who, repo, "kit-share-report", { shareId: l.share.shareId, leaseId: l.leaseId, turn: l.share.turn, report: r(l.share) }); };
  const sha = (what) => createHash("sha1").update(`qa easy-tracker ${what}`).digest("hex");
  // The PL's own estimate at 이대로 시작, the kit turn time sent with the merge, and both as Jira keeps them.
  const SHARES = [
    { who: "owner", user: "qa-owner", repo: "app-be", minutes: 210, typed: "3시간 30분", work: 6290, logged: 105 * 60 },
    { who: "admin", user: "qa-admin", repo: "app-etc", minutes: 60, typed: "1시간", work: 1500, logged: 25 * 60 },
  ];
  const TITLE = "QA 쿠폰 안내 문구 고치기", INTENT = "쿠폰 안내 문구 끝에 마침표를 붙이고 싶어요.";
  const TEXT = (repo) => `${repo}: README 첫 줄 끝에 마침표를 붙인다`;
  const plan = /^\/plans\/([^/?#]+)$/.exec((await post(`/projects/${S.projects[COUPON]}/plans`, `/projects/${S.projects[COUPON]}/new-story`, [["title", TITLE], ["intent", INTENT]])).headers.location ?? "")?.[1] ?? c.refuse("the plan was not made");
  const PLAN = `/plans/${plan}`;
  const split = (await story("admin", "app-etc", "kit-split-next", {})).lease ?? c.refuse("kit-split-next gave no lease");
  await story("admin", "app-etc", "kit-split-result", { planId: plan, leaseId: split.leaseId, revision: split.revision, result: { kind: "proposal", shares: SHARES.map((s) => ({ repoId: S.repos[s.repo], text: TEXT(s.repo), estimateMinutes: 30 })) } });
  await post(`${PLAN}/confirm`, PLAN, [["revision", /name="revision" value="(\d+)"/.exec(await get(PLAN))?.[1]],
    ...SHARES.flatMap((s, i) => [["row", S.repos[s.repo]], ["repo", S.repos[s.repo]], [`text-${S.repos[s.repo]}`, TEXT(s.repo)], [`order-${S.repos[s.repo]}`, String(i + 1)], [`estimate-${S.repos[s.repo]}`, s.typed]])]);

  const headOf = (html) => /<section class="head">[\s\S]*?<\/section>/.exec(html)?.[0] ?? "";
  const boxOf = (html, repo) => {
    const id = [...html.matchAll(/<h3 id="share-([^"]+)">\d+\. ([^<]+)<\/h3>/g)].find((m) => decode(m[2]) === repo)?.[1];
    const from = html.indexOf(`id="share-${id}"`), after = html.indexOf('<li class="kitshare', from);
    return id === undefined ? "" : html.slice(html.lastIndexOf('<li class="kitshare', from), after < 0 ? html.indexOf("</ol></section>", from) : after);
  };
  const link = (html) => { const m = /트래커: <a\b[^>]*href="([^"]*)"[^>]*>([^<]+)<\/a>/.exec(html); return m && { href: decode(m[1]), key: decode(m[2]) }; };
  const records = (html) => plain(/<div class="kittracker">[\s\S]*?<\/div>/.exec(html)?.[0] ?? (html.match(/<p\b[^>]*>[^<]*(?:트래커|기록)[\s\S]*?<\/p>/g) ?? []).join("")).replace(/[ |]*\|[ |]*/g, " / ");
  /** The part of the plan page once it says so; a failed try is told as it is seen, and waited out (the Office tries again). */
  let told = "";
  const page = (what, part, re) => waitFor(what, 20, async () => {
    const p = part(await get(PLAN)), text = plain(p), bad = /기록하지 못했습니다: [^|]+/.exec(text)?.[0];
    if (bad && bad !== told) note(`${what}: ${(told = bad)}`);
    return re.test(text) ? p : null;
  });
  const today = trackerDay(Date.now());
  const DATES = full ? { start: "customfield_10301", end: "customfield_10302" } : null;
  const show = (i) => i && { type: i.type, status: i.status, assignee: i.assignee, estimate: i.estimate, custom: i.custom, worklogs: i.worklogs.map((w) => [w.author, w.seconds, w.started]) };

  // The plan starts.
  const head = await page("the start record", headOf, /트래커: [A-Z]+-\d/);
  check(E6, !!head, "a plan started in a project with only a key: its page shows its Jira issue", records(headOf(await get(PLAN))));
  if (!head) return;
  note(records(head));
  const storyKey = link(head)?.key;
  same(E6, link(head), { href: `${ADDRESS}/browse/${storyKey}`, key: storyKey }, `the plan links to ${ADDRESS}/browse/${storyKey}`);
  let html = await get(PLAN);
  for (const s of SHARES) s.key = link(boxOf(html, s.repo))?.key;
  let J = jira();
  const made = Object.values(J.issues).filter((i) => !["ZZZ-1", "ABC-7"].includes(i.key));
  same(E6, made.map((i) => [i.project, i.type, i.key]).sort(), [["ABC", N.story, storyKey], ...SHARES.map((s) => ["ABC", N.task, s.key])].sort(), `in the Jira project ABC there is one ${N.story} for the plan and one ${N.task} per repo share, and nothing else new`);
  same(E6, [J.issues[storyKey]?.summary, J.issues[storyKey]?.description.includes(INTENT)], [TITLE, true], "the Story has the plan's title and intent");
  same(E6, J.links.map((l) => [l.type, l.source, l.target]).sort(), SHARES.map((s) => [N.link, storyKey, s.key]).sort(), full ? `the Story and each Task are joined by one "Issue split" link, the Story split to the Task` : `this Jira has no "Issue split": the Story and each Task are joined by one "Relates" link`);

  // Each share by its own person's Office, one after the other (the next starts once the one before is accepted):
  // taken, accepted, merged. A share's merge is recorded while the next one goes on.
  const plForm = async (repo, action, fields) => {
    const h = await get(PLAN), id = /id="share-([^"]+)"/.exec(boxOf(h, repo))?.[1], from = h.indexOf(`${PLAN}/shares/${id}/${action}"`);
    if (from < 0) c.refuse(`no ${action} form for ${repo}`);
    await post(`${PLAN}/shares/${id}/${action}`, PLAN, [["turn", /name="turn" value="(\d+)"/.exec(h.slice(from))?.[1]], ...fields]);
  };
  const taken = async (s) => {
    await report(s.who, s.repo, (share) => ({ stage: "building", message: "작은 작업(바로 진행): README 첫 줄 끝에 마침표.", request: kitFirstRequest(share) }));
    const box = await page(`the taken record of ${s.repo}`, (h) => boxOf(h, s.repo), /기록됨: 맡음/);
    check(E6, !!box, `${s.repo} taken: its box says 기록됨: 맡음`, records(boxOf(await get(PLAN), s.repo)));
    if (box) note(`${s.repo}: ${records(box)}`);
    const i = jira().issues[s.key];
    same(E6, [i?.assignee, i?.estimate, i?.status], [s.user, s.minutes * 60, N.doing], `${s.key} is assigned to ${s.user}, has the estimate ${s.typed} and is ${N.doing}`);
    if (full) same(E6, [i?.custom[DATES.start], i?.custom[DATES.end] ?? null], [today, null], `${s.key}: Target start is ${today}, Target end is still empty`);
  };
  const merge = async (s) => {
    await plForm(s.repo, "send", [["text", "계속해 주세요."]]);
    await report(s.who, s.repo, () => ({ stage: "review", message: "마침표를 붙였습니다.", review: { path: "kit의 보고(최종 리뷰 파일 없음)", text: "마침표를 붙였습니다." } }));
    await plForm(s.repo, "review", [["verdict", "accept"]]);
    await report(s.who, s.repo, () => ({ stage: "accepted", message: "수락을 받았습니다.", commit: sha(`accepted ${s.repo}`) }));
    const l = await next(s.who, s.repo);
    await story(s.who, s.repo, "kit-share-merged", { shareId: l.share.shareId, leaseId: l.leaseId, result: { kind: "merged", prUrl: `https://example.test/team/${s.repo}/pull/1`, mergeCommit: sha(`merge ${s.repo}`), workSeconds: s.work } });
  };
  const merged = async (s) => {
    const box = await page(`the merged record of ${s.repo}`, (h) => boxOf(h, s.repo), /기록됨: 머지/);
    check(E6, !!box, `${s.repo} merged: its box says 기록됨: 머지`, records(boxOf(await get(PLAN), s.repo)));
    if (box) note(`${s.repo}: ${records(box)}`);
    const i = jira().issues[s.key];
    same(E6, [i?.status, i?.worklogs.map((w) => [w.author, w.seconds, w.started.slice(0, 10)])], [N.done, [[s.user, s.logged, today]]], `${s.key} is ${N.done} with one work log of ${s.logged / 60} minutes by ${s.user}`);
    if (full) same(E6, [i?.custom[DATES.start], i?.custom[DATES.end]], [today, today], `${s.key}: Target start and Target end are ${today}`);
    else {
      same(E6, [Object.values(i?.custom ?? {}).filter((v) => v !== null), i?.duedate], [[], null], `${s.key}: this Jira has no start or end date field, so only those are empty (nothing put in another date field)`);
      same(E6, [i?.assignee, i?.estimate], [s.user, s.minutes * 60], `${s.key} has everything else: ${s.user}, ${s.typed}`);
    }
  };
  const later = [];
  for (const s of SHARES) {
    await taken(s);
    await merge(s);
    later.push(merged(s));
  }
  await Promise.all(later);
  const end = await page("the done record", headOf, /기록됨: 완료/);
  check(E6, !!end, "every share merged: the plan says 기록됨: 완료", records(headOf(await get(PLAN))));
  J = jira();
  same(E6, J.issues[storyKey]?.status, N.done, `the Story ${storyKey} is ${N.done}`);
  same(E6, Object.keys(J.issues).length, 5, "still one Story and two Tasks: nothing was made twice");
  // Through 진행 중: every step a Task took, as Jira was asked.
  const steps = asked().filter((x) => !x.isError && x.tool === "jira_transition_issue");
  for (const s of SHARES) check(E6, steps.filter((x) => x.arguments.issue_key === s.key).length === 2, `${s.key} went to ${N.done} in two steps, through ${N.doing}`, steps.filter((x) => x.arguments.issue_key === s.key).map((x) => x.arguments));
  const outside = asked().filter((x) => WRITES.test(x.tool) && !x.isError && /ZZZ|ABC-7\b/.test(JSON.stringify(x.arguments)));
  same(E6, outside.map((x) => x.tool), [], "nothing was written to an issue that was there before or to the other Jira project");
  note(`Jira holds: ${JSON.stringify(Object.fromEntries([storyKey, ...SHARES.map((s) => s.key)].map((k) => [k, show(J.issues[k])])))}`);
  await admin.go(PLAN);
  await admin.shot(full ? "E6" : "E6-without");
}
JS
node "$W/checks.mjs" "$ROOT" "$BASE_URL" "$QA_STATE" "$(head -1 "$W/chrome/DevToolsActivePort")" "${1:-all}" 2>"$W/err"; status=$?
if [ -s "$W/err" ]; then echo "FAIL setup: the checks stopped: $(grep -m1 -E 'Error|error' "$W/err")"; grep -m3 -E '^ +at ' "$W/err"; status=1; fi
exit $status
