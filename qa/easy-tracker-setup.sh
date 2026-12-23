#!/usr/bin/env bash
set -u
# QA checks for docs/stories/easy-tracker-setup.md (E1, E2, E7). bash qa/easy-tracker-setup.run.sh starts the Hub, makes
# the test data and runs these. Alone: BASE_URL=http://127.0.0.1:<Hub> QA_STATE=<its state folder>
#   bash qa/easy-tracker-setup.sh [fresh]   (fresh: E1 on a Hub nobody has set)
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
  check("E2", await maker.js(`control("${COUPON}", "Jira 프로젝트 키").getBoundingClientRect().bottom <= control("${COUPON}", "덧붙일 규칙 (선택)").getBoundingClientRect().top`), "덧붙일 규칙 (선택) is under the key");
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
JS
node "$W/checks.mjs" "$ROOT" "$BASE_URL" "$QA_STATE" "$(head -1 "$W/chrome/DevToolsActivePort")" "${1:-all}" 2>"$W/err"; status=$?
if [ -s "$W/err" ]; then echo "FAIL setup: the checks stopped: $(grep -m1 -E 'Error|error' "$W/err")"; grep -m3 -E '^ +at ' "$W/err"; status=1; fi
exit $status
