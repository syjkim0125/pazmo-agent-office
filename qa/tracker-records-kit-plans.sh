#!/usr/bin/env bash
# QA checks for docs/stories/tracker-records-kit-plans.md, on a router-mode Hub that qa/tracker-records-kit-plans.run.sh
# started and filled (it never starts one). Run: BASE_URL=http://127.0.0.1:<port> QA_STATE=<the run's state folder>
#   bash qa/tracker-records-kit-plans.sh
# QA_STATE/state.json holds the members' sessions, Mac and link tokens, the repos and the project (the run script writes it,
# mode 600); QA_STATE/tracker.json names the fake tracker's image, its store container and the QA VM's docker.
# QA_EXAMPLES (default "E1 E2 E3 E4 E5 E6 E7 E8 E9"): the examples to check. E2, E6 and E9 also take, from the run script:
#   QA_HOMES (the test Macs' homes), QA_OFFICES (their Office data), QA_BREW (their docker stand-in), QA_HUB_DIR (the
#   Hub's data folder), QA_LOGS (the Hub's and the record lanes' logs), QA_CLAUDE_BIN and QA_CLAUDE_TOKEN_FILE (E2's Mac
#   claude). E9 runs after the others it is checked with (its token checks cover what they left).
# Always: the plan's Unchanged list (before anything saves a tracker server, and again at the end), quality: states (저장
# 실패 on 작업 기록 연동) and quality: events (the Hub's own records, read only). QA_A11Y=0 skips quality: a11y-scan (axe through
# npx, the chromedriver of the installed Chrome; a scan that cannot start prints SKIP and fails nothing).
set -u
BASE_URL="${BASE_URL:?set BASE_URL}"
QA_STATE="${QA_STATE:?set QA_STATE}"
cd "$(git rev-parse --show-toplevel)" || exit 1
export PATH="$HOME/.nvm/versions/node/v24.19.0/bin:/opt/homebrew/opt/node@24/bin:$PATH"
W=$(mktemp -d) || exit 1
trap 'rm -rf "${W:?}"' EXIT
cat >"$W/checks.mjs" <<'JS'
import { readFileSync } from "node:fs";
import { join } from "node:path";
const [root, via, stateDir] = process.argv.slice(2);
const c = await import(join(root, "scripts/qa-hub-client.mjs"));
const t = c.hubTarget({ hub: "https://hub.example.test", via });
const S = JSON.parse(readFileSync(join(stateDir, "state.json"), "utf8"));
let failed = 0;
const pass = (id, what) => console.log(`PASS ${id}: ${what}`);
const fail = (id, what) => { console.log(`FAIL ${id}: ${what}`); failed = 1; };
const check = (id, ok, what, why = "") => (ok ? pass(id, what) : fail(id, `${what}${why ? ` — ${why}` : ""}`));
const decode = (s) => s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const plain = (html) => decode(html
  .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, "")
  .replace(/<\/?(p|div|li|ol|ul|h[1-6]|fieldset|legend|section|form|label|br|button|dl|dt|dd|header|footer|nav|main)\b[^>]*>/gi, " ")
  .replace(/<[^>]+>/g, "")).replace(/\s+/g, " ");
const get = (session, path) => c.hubRequest(t, "GET", path, { cookie: session });
const csrfOf = (html) => /name="csrf" value="([^"]+)"/.exec(html)?.[1] ?? c.refuse("no csrf on the page");
/** The <textarea name=…> of a page: its attributes and its text. */
const box = (html, name) => {
  const m = new RegExp(`<textarea([^>]*\\bname="${name}"[^>]*)>([\\s\\S]*?)</textarea>`).exec(html);
  return m ? { attrs: m[1], text: decode(m[2]), placeholder: decode(/placeholder="([^"]*)"/.exec(m[1])?.[1] ?? "") } : null;
};
/** The text of the <label> that holds the textarea named `name` (its accessible name), without the textarea's own text. */
const labelOf = (html, name) => {
  const m = new RegExp(`<label>((?:(?!</label>)[\\s\\S])*?)<textarea[^>]*\\bname="${name}"`).exec(html);
  return m ? plain(m[1]).trim() : null;
};
const P = {
  server: "예: ghcr.io/어느-팀/tracker-mcp@sha256:… 또는 https://mcp.도구.com/…",
  settings: "예: JIRA_URL=https://jira.example.com",
  tokenName: "예: JIRA_PERSONAL_TOKEN (주소로 붙는 서버는 비워 두면 Authorization 헤더로 넘깁니다)",
  issueUrl: "예: https://jira.example.com/browse/{key}",
  guide: "예) 기획은 프로젝트 ABC의 Story, 레포 몫은 그 Story의 Task로 만들어 주세요. 시작일은 Target start, 끝난 날은 Target end 칸에 적고, 작업 시간은 log work로 남겨 주세요. 상태 이름: 할 일 → 진행 중 → 완료",
};
const guideName = `guide-${S.project}`;
const switchText = (html) => /<form[^>]*action="\/me\/tracker-records"[\s\S]*?<\/form>/.exec(html)?.[0] ?? "";
const pressed = (html) => /aria-pressed="(true|false)"/.exec(switchText(html))?.[1] ?? null;
const SAVE_BUTTON = /<form class="trackerform" method="post" action="\/tracker">(?:(?!<\/form>)[\s\S])*?<button>저장<\/button><\/form>/;

// ---- E1, admin: the page reached from the team page, with its fields empty and their grey examples.
const team = await get(S.admin, "/team");
check("E1", team.status === 200 && team.text.includes('<a href="/tracker">작업 기록 연동</a>'), "admin /team links to 작업 기록 연동 (/tracker)", `status ${team.status}`);
const first = await get(S.admin, "/tracker");
check("E1", first.status === 200 && /<h1>작업 기록 연동<\/h1>/.test(first.text), "admin GET /tracker 200, heading 작업 기록 연동", `status ${first.status}`);
for (const [name, label, example] of [
  ["server", "트래커 MCP 서버", P.server],
  ["settings", "서버 설정 (비밀이 아닌 값, 한 줄에 하나)", P.settings],
  ["tokenName", "토큰을 넘길 이름", P.tokenName],
  ["issueUrl", "이슈 주소", P.issueUrl],
  [guideName, `${S.projectName} 기록 안내 글`, P.guide],
]) {
  const b = box(first.text, name);
  const l = labelOf(first.text, name);
  check("E1", b !== null && l === label, `field "${label}"`, `label ${JSON.stringify(l)}`);
  check("E1", b !== null && b.text === "" && b.placeholder === example, `empty "${label}" shows example "${example}"`, b ? `text ${JSON.stringify(b.text)}, placeholder ${JSON.stringify(b.placeholder)}` : "no field");
}
check("E1", SAVE_BUTTON.test(first.text), "admin sees [저장] in the team settings form");
const firstPlain = plain(first.text);
check("E1", /내 설정/.test(firstPlain) && switchText(first.text).includes("작업 기록 꺼짐") && pressed(first.text) === "false", "내 설정 shows the switch 작업 기록 꺼짐 (off by default)", `pressed ${pressed(first.text)}`);

// ---- E1, admin saves: "저장했습니다." and the values typed. The MCP server and its fields belong to 직접 입력
// (easy-tracker-setup E1: a new Hub has Jira picked), so every [저장] here sends that choice, as its radio button does.
const typed = {
  server: `ghcr.io/qa-team/tracker-mcp@sha256:${"a1".repeat(32)}`,
  settings: "JIRA_URL=https://jira.example.com\nJIRA_PROJECT_HINT=EEVEE",
  tokenName: "JIRA_PERSONAL_TOKEN",
  issueUrl: "https://jira.example.com/browse/{key}",
  guide: "기획은 프로젝트 EEVEE의 Story, 레포 몫은 그 Story의 Task로 만들어 주세요. 상태 이름: 할 일 → 진행 중 → 완료",
};
const saved = await c.hubRequest(t, "POST", "/tracker", { cookie: S.admin, body: new URLSearchParams({ csrf: csrfOf(first.text), preset: "direct", server: typed.server, settings: typed.settings, tokenName: typed.tokenName, issueUrl: typed.issueUrl, [guideName]: typed.guide }) });
check("E1", (saved.status === 302 || saved.status === 303) && saved.headers.location === "/tracker?saved=1", "admin [저장] → back to /tracker?saved=1", `status ${saved.status}, location ${saved.headers.location}, ${plain(saved.text).slice(0, 200)}`);
const after = await get(S.admin, saved.headers.location ?? "/tracker?saved=1");
const afterPlain = plain(after.text);
check("E1", after.status === 200 && afterPlain.includes("저장했습니다."), 'after [저장] the page says "저장했습니다."', `status ${after.status}`);
for (const [name, value] of [["server", typed.server], ["settings", typed.settings], ["tokenName", typed.tokenName], ["issueUrl", typed.issueUrl], [guideName, typed.guide]]) {
  const b = box(after.text, name);
  check("E1", b !== null && b.text === value, `after [저장] field ${name === guideName ? "guide" : name} shows ${JSON.stringify(value)}`, b ? `shows ${JSON.stringify(b.text)}` : "no field");
}
const again = await get(S.admin, "/tracker");
check("E1", box(again.text, "server")?.text === typed.server && !plain(again.text).includes("저장했습니다."), "the saved values stay on a fresh /tracker (no 저장했습니다. there)");

// ---- E1 (H12): `${` in the MCP server or the server settings field: [저장] refused, the reason shown, the input kept.
const alertOf = (html) => plain(/<p class="alert" role="alert">([\s\S]*?)<\/p>/.exec(html)?.[1] ?? "").trim();
for (const [field, label, bad] of [
  ["server", "트래커 MCP 서버", { ...typed, server: "https://mcp.example.com/${JIRA_PERSONAL_TOKEN}" }],
  ["settings", "서버 설정", { ...typed, settings: "JIRA_URL=https://jira.example.com/${JIRA_PERSONAL_TOKEN}\nJIRA_PROJECT_HINT=EEVEE" }],
]) {
  const fresh = await get(S.admin, "/tracker");
  const r = await c.hubRequest(t, "POST", "/tracker", { cookie: S.admin, body: new URLSearchParams({ csrf: csrfOf(fresh.text), preset: "direct", server: bad.server, settings: bad.settings, tokenName: bad.tokenName, issueUrl: bad.issueUrl, [guideName]: bad.guide }) });
  const why = alertOf(r.text);
  check("E1", r.status !== 302 && r.status !== 303 && !r.headers.location, `\${ in ${label}: [저장] is refused (no redirect)`, `status ${r.status}, location ${r.headers.location}`);
  check("E1", why.includes(label) && why.includes("${") && /넣을 수 없습니다/.test(why), `\${ in ${label}: the reason is shown: "${why}"`, `alert ${JSON.stringify(why)}`);
  for (const [name, value] of [["server", bad.server], ["settings", bad.settings], ["tokenName", bad.tokenName], ["issueUrl", bad.issueUrl], [guideName, bad.guide]]) {
    const b = box(r.text, name);
    check("E1", b !== null && b.text === value, `\${ in ${label}: the input is kept, field ${name === guideName ? "guide" : name} = ${JSON.stringify(value)}`, b ? `shows ${JSON.stringify(b.text)}` : "no field");
  }
  const stored = await get(S.admin, "/tracker");
  check("E1", box(stored.text, field)?.text === typed[field], `\${ in ${label}: nothing saved, a fresh /tracker still has ${JSON.stringify(typed[field])}`, `shows ${JSON.stringify(box(stored.text, field)?.text)}`);
}

// ---- E1, 내 설정: the switch turns on and off.
const on = await c.hubRequest(t, "POST", "/me/tracker-records", { cookie: S.admin, body: new URLSearchParams({ csrf: csrfOf(again.text), on: "1" }) });
const onPage = await get(S.admin, on.headers.location ?? "/tracker");
check("E1", on.headers.location === "/tracker" && switchText(onPage.text).includes("작업 기록 켜짐") && pressed(onPage.text) === "true", "switch pressed → 작업 기록 켜짐", `status ${on.status}, pressed ${pressed(onPage.text)}`);
const off = await c.hubRequest(t, "POST", "/me/tracker-records", { cookie: S.admin, body: new URLSearchParams({ csrf: csrfOf(onPage.text), on: "0" }) });
const offPage = await get(S.admin, off.headers.location ?? "/tracker");
check("E1", switchText(offPage.text).includes("작업 기록 꺼짐") && pressed(offPage.text) === "false", "switch pressed again → 작업 기록 꺼짐", `pressed ${pressed(offPage.text)}`);

// ---- E1, a member who is not an admin: the team settings read only, no [저장]; their own switch.
const mteam = await get(S.member, "/team");
check("E1", mteam.status === 200 && mteam.text.includes('<a href="/tracker">작업 기록 연동</a>'), "member /team links to 작업 기록 연동", `status ${mteam.status}`);
const m = await get(S.member, "/tracker");
const mp = plain(m.text);
check("E1", m.status === 200 && /<h1>작업 기록 연동<\/h1>/.test(m.text), "member GET /tracker 200", `status ${m.status}`);
check("E1", !SAVE_BUTTON.test(m.text) && !/<form[^>]*action="\/tracker"/.test(m.text) && !/<textarea/.test(m.text) && !/>저장</.test(m.text), "member sees no team settings form, no field, no [저장]");
for (const [label, value] of [["트래커 MCP 서버", typed.server], ["서버 설정", typed.settings.replace("\n", " ")], ["토큰을 넘길 이름", typed.tokenName], ["이슈 주소", typed.issueUrl], [`${S.projectName} 기록 안내 글`, typed.guide]])
  check("E1", mp.includes(`${label} ${value}`), `member reads "${label}": ${value}`, mp.slice(mp.indexOf("팀 설정"), mp.indexOf("팀 설정") + 400));
check("E1", mp.includes("팀 설정은 허브 관리자만 바꿀 수 있습니다."), 'member page says "팀 설정은 허브 관리자만 바꿀 수 있습니다."');
check("E1", switchText(m.text).includes("작업 기록 꺼짐") && pressed(m.text) === "false", "member 내 설정 has the switch 작업 기록 꺼짐");
const mon = await c.hubRequest(t, "POST", "/me/tracker-records", { cookie: S.member, body: new URLSearchParams({ csrf: csrfOf(m.text), on: "1" }) });
const monPage = await get(S.member, mon.headers.location ?? "/tracker");
check("E1", switchText(monPage.text).includes("작업 기록 켜짐") && pressed(monPage.text) === "true", "member's switch pressed → 작업 기록 켜짐", `status ${mon.status}`);
const adminStill = await get(S.admin, "/tracker");
check("E1", pressed(adminStill.text) === "false", "the member's switch leaves the admin's 작업 기록 꺼짐");
process.exit(failed);
JS
cat >"$W/records.mjs" <<'JS'
// E4, E5, E7, E8: kit plans of a PL who records, the kit played through the link API as the Offices do, the records made by
// the members' record lanes the run script started (this branch's Office code with the recording claude), the tracker
// read from the fake tracker's store.
import { createHash, randomBytes } from "node:crypto";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const [root, via, stateDir, examples] = process.argv.slice(2);
const c = await import(join(root, "scripts/qa-hub-client.mjs"));
const { trackerDay } = await import(join(root, "src/hub/kit-tracker-records.ts"));
const { kitFirstRequest } = await import(join(root, "src/team/kit-session.ts"));
const t = c.hubTarget({ hub: "https://hub.example.test", via });
const S = JSON.parse(readFileSync(join(stateDir, "state.json"), "utf8"));
const X = JSON.parse(readFileSync(join(stateDir, "tracker.json"), "utf8"));
const want = new Set(examples.split(/\s+/).filter(Boolean));
let failed = 0;
const pass = (id, what) => console.log(`PASS ${id}: ${what}`);
const fail = (id, what) => { console.log(`FAIL ${id}: ${what}`); failed = 1; };
const check = (id, ok, what, why = "") => (ok ? pass(id, what) : fail(id, `${what}${why ? ` — ${why}` : ""}`));
const note = (what) => console.log(`  .. ${new Date().toISOString().slice(11, 19)} ${what}`);
const decode = (s) => s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const plain = (html) => decode(html.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, "").replace(/<\/?(p|div|li|ol|ul|h[1-6]|section|br|dl|dt|dd)\b[^>]*>/gi, " | ").replace(/<[^>]+>/g, "")).replace(/\s+/g, " ");
const csrfOf = (html) => /name="csrf" value="([^"]+)"/.exec(html)?.[1] ?? c.refuse("no csrf on the page");
const page = async (session, path) => (await c.hubRequest(t, "GET", path, { cookie: session })).text;
const form = (session, path, fields) => c.hubRequest(t, "POST", path, { cookie: session, body: fields instanceof URLSearchParams ? fields : new URLSearchParams(fields) });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (what) => createHash("sha1").update(`qa tracker-records ${what}`).digest("hex");
const M = (w) => S.m[w];
const PL = M("pl");
const today = trackerDay(Date.now());

// ---- The tracker (the fake tracker's store on the QA VM).
const dk = (...args) => execFileSync("/opt/homebrew/bin/docker", ["--config", X.dockerConfig, "--host", `unix://${X.dockerSock}`, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const tracker = () => { try { return JSON.parse(dk("exec", X.store, "cat", "/tmp/state.json")); } catch { return { issues: {} }; } };
const calls = () => { try { return dk("exec", X.store, "cat", "/tmp/calls.jsonl").split("\n").filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
const fields = (i) => i ? JSON.stringify({ assignee: i.assignee, startDate: i.startDate, endDate: i.endDate, status: i.status, estimate: i.estimate?.text ?? null, worklogs: i.worklogs.length }) : "none";

// ---- The plan page.
const planHtml = (id) => page(PL.session, `/plans/${id}`);
const headOf = (html) => /<section class="head">[\s\S]*?<\/section>/.exec(html)?.[0] ?? "";
const boxOf = (html, sid) => {
  const at = html.indexOf(`id="share-${sid}"`);
  if (at < 0) return "";
  const start = html.lastIndexOf('<li class="kitshare', at);
  const next = html.indexOf('<li class="kitshare', at);
  // The share list ends with </ol></section>; a share's folded conversation may hold lists of its own.
  const end = next < 0 ? html.indexOf("</ol></section>", at) : next;
  return html.slice(start, end);
};
// A tracker key on the plan page: a link to its issue through the admin's 이슈 주소 (H9), or bold text without one (D12).
const keyIn = (html) => { const m = /트래커: (?:<b>([^<]+)<\/b>|<a\b[^>]*>([^<]+)<\/a>)/.exec(html); return m ? decode(m[1] ?? m[2]) : null; };
// The 이슈 주소 the admin saves below (H9): a key links to it with the key URL-encoded in place of {key}.
const ISSUE_URL = "https://jira.example.test/browse/{key}";
const issueHref = (key) => ISSUE_URL.replace("{key}", () => encodeURIComponent(key));
/** The link of `트래커: <key>` in `html`: its href and text, or null when the key is not a link. */
const keyLink = (html) => { const m = /트래커: <a\b([^>]*)>([^<]+)<\/a>/.exec(html); return m ? { href: decode(/\bhref="([^"]*)"/.exec(m[1])?.[1] ?? ""), text: decode(m[2]) } : null; };
const linked = (html, key) => { const l = keyLink(html); return !!l && l.text === key && l.href === issueHref(key); };
const linkWhy = (html) => JSON.stringify(/트래커: [^\n]{0,120}/.exec(html)?.[0] ?? "");
const shareIds = (html) => [...html.matchAll(/<h3 id="share-([^"]+)">(\d+)\. ([^<]+)<\/h3>/g)].map((m) => ({ id: m[1], repo: decode(m[3]) }));
async function waitFor(what, fn, ms) {
  const until = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > until) { note(`gave up waiting: ${what}`); return null; }
    await sleep(5000);
  }
}

// ---- The kit, played through the link API as the Offices and the PL's web forms do (no kit, no claude, no GitHub).
const K = {
  small: "작은 작업(바로 진행): 지금 README 첫 줄 끝에 마침표 없음 → 바뀐 뒤 README 첫 줄 끝에 마침표.",
  report: "## 보고\nREADME 첫 줄에 마침표를 붙였습니다. 테스트: `npm test` 통과.\n남은 것: 없음.",
};
const REPOS = ["app-be", "rec-a", "rec-b", "rec-c", "rec-e"];
/** `est` (T6): per repo, [the AI's estimate in minutes, what the PL types in its 예상 시간 before 이대로 시작]. */
async function newPlan(title, repos, est = {}, extra = {}) {
  const made = await form(PL.session, `/projects/${S.project}/plans`, { csrf: csrfOf(await page(PL.session, `/projects/${S.project}/new-story`)), title, intent: `${title}: README 첫 줄 끝에 마침표를 붙이고 싶어요. (QA 시험 기획)`, ...extra });
  const plan = /^\/plans\/([^/?#]+)$/.exec(made.headers.location ?? "")?.[1] ?? c.refuse(`POST /projects/<id>/plans answered ${made.status}`);
  const sl = (await c.storyCall(t, PL.links["app-be"], "POST", "/api/link/story/kit-split-next", { holder: PL.holder })).lease ?? c.refuse("kit-split-next gave no lease");
  if (sl.plan.id !== plan) c.refuse("kit-split-next leased another plan");
  const text = (n) => `${n}: README 첫 줄 끝에 마침표를 붙인다`;
  await c.storyCall(t, PL.links["app-be"], "POST", "/api/link/story/kit-split-result", { holder: PL.holder, planId: plan, leaseId: sl.leaseId, revision: sl.revision, result: { kind: "proposal", shares: repos.map((n) => ({ repoId: S.repos[n], text: text(n), ...(est[n] ? { estimateMinutes: est[n][0] } : {}) })) } });
  const html = await planHtml(plan);
  const f = [["csrf", csrfOf(html)], ["revision", /name="revision" value="(\d+)"/.exec(html)?.[1]]];
  REPOS.forEach((n, i) => {
    f.push(["row", S.repos[n]]);
    if (repos.includes(n)) f.push(["repo", S.repos[n]]);
    f.push([`text-${S.repos[n]}`, text(n)], [`order-${S.repos[n]}`, String(i + 1)]);
    if (est[n]) f.push([`estimate-${S.repos[n]}`, est[n][1]]);
  });
  const conf = await form(PL.session, `/plans/${plan}/confirm`, new URLSearchParams(f));
  if (conf.status !== 303 && conf.status !== 302) c.refuse(`이대로 시작 answered ${conf.status}: ${plain(conf.text).slice(0, 200)}`);
  return plan;
}
const next = async (w, repo) => (await c.storyCall(t, M(w).links[repo], "POST", "/api/link/story/kit-share-next", { holder: M(w).holder })).lease;
async function take(w, repo, plan) {
  const l = (await next(w, repo)) ?? c.refuse(`${M(w).name}'s Office got no share of ${repo}`);
  if (l.share.planId !== plan) c.refuse(`${M(w).name}'s Office took a share of another plan`);
  await report(w, repo, l.share.shareId, { stage: "building", message: K.small, request: kitFirstRequest(l.share) });
  return l.share.shareId;
}
async function report(w, repo, sid, r) {
  const fresh = (await next(w, repo)) ?? c.refuse("kit-share-next did not give the share back");
  if (fresh.share.shareId !== sid) c.refuse("kit-share-next gave another share");
  return c.storyCall(t, M(w).links[repo], "POST", "/api/link/story/kit-share-report", { holder: M(w).holder, shareId: sid, leaseId: fresh.leaseId, turn: fresh.share.turn, report: r });
}
async function plForm(plan, sid, action, extra) {
  const html = await planHtml(plan);
  const at = html.indexOf(`/plans/${plan}/shares/${sid}/${action}"`);
  if (at < 0) c.refuse(`no ${action} form for the share on /plans/<id>`);
  const f = html.slice(at, html.indexOf("</form>", at));
  const a = await form(PL.session, `/plans/${plan}/shares/${sid}/${action}`, { csrf: csrfOf(html), turn: /name="turn" value="(\d+)"/.exec(f)?.[1], ...extra });
  if (a.status !== 303 && a.status !== 302) c.refuse(`POST /plans/<id>/shares/<id>/${action} answered ${a.status}`);
}
/**
 * The share from its first turn to merged: the kit's report, the PL's 수락, the executor's merge. Answers the merge reply.
 * `work` (T7): the share's kit turn time the executor Office sends with the merge (`workSeconds`), when given.
 */
async function toMerged(w, repo, plan, sid, n, work) {
  await plForm(plan, sid, "send", { text: "계속해 주세요." });
  await report(w, repo, sid, { stage: "review", message: K.report, review: { path: "kit의 보고(최종 리뷰 파일 없음)", text: K.report } });
  await plForm(plan, sid, "review", { verdict: "accept" });
  await report(w, repo, sid, { stage: "accepted", message: "수락을 받았습니다.", commit: sha(`accepted ${sid}`) });
  const fresh = (await next(w, repo)) ?? c.refuse("no lease to merge");
  return c.storyCall(t, M(w).links[repo], "POST", "/api/link/story/kit-share-merged", { holder: M(w).holder, shareId: sid, leaseId: fresh.leaseId,
    result: { kind: "merged", prUrl: `https://example.test/team/${repo}/pull/${n}`, mergeCommit: sha(`merge ${sid}`), ...(work === undefined ? {} : { workSeconds: work }) } });
}
const setRecords = async (w, on) => {
  const html = await page(M(w).session, "/tracker");
  const a = await form(M(w).session, "/me/tracker-records", { csrf: csrfOf(html), on: on ? "1" : "0" });
  if (a.status !== 302 && a.status !== 303) c.refuse(`${M(w).name}'s 작업 기록 switch answered ${a.status}`);
};

const GUIDE = "기획은 프로젝트 EEVEE의 Story, 레포 몫은 그 Story의 Task로 만들어 주세요. 시작일은 startDate, 끝난 날은 endDate 칸에 적고, 작업 시간은 add_worklog로 남겨 주세요. 상태 이름: 할 일 → 진행 중 → 완료";
const switchOf = (html) => /<form[^>]*action="\/me\/tracker-records"[\s\S]*?<\/form>/.exec(html)?.[0] ?? "";
const pressed = (html) => /aria-pressed="(true|false)"/.exec(switchOf(html))?.[1] ?? null;
const OFF_TEXT = (name) => `담당 ${name}는 작업 기록이 꺼져 있거나 토큰이 없어 담당·날짜·시간을 남기지 않았습니다.`;
const TAKEN_DONE = /기록됨: 맡음 · (\d{4}\. \d{1,2}\. \d{1,2}\. [^|<]+?\d{1,2}:\d{2}:\d{2})/;
const MERGED_DONE = /기록됨: 머지 · [^|<]*\d/;
const FAILED_LINE = /기록하지 못했습니다: ([^|<]+?)\. Office가 다시 시도합니다\./;

await c.runFixture(async () => {
  // The team settings the admin puts on the Hub (E1): the fake tracker's image by digest, its settings, the token name,
  // and the project's 기록 안내 글 in the fake tracker's own field names.
  const tp = await page(PL.session, "/tracker");
  const guide = GUIDE;
  const saved = await form(PL.session, "/tracker", { csrf: csrfOf(tp), preset: "direct", server: X.ref, tokenName: "JIRA_PERSONAL_TOKEN", issueUrl: ISSUE_URL, [`guide-${S.project}`]: guide,
    settings: `FAKE_TRACKER_AUTH_VAR=JIRA_PERSONAL_TOKEN\nFAKE_TRACKER_STORE=${X.storeUrl}\nFAKE_TRACKER_PREFIX=EEVEE` });
  if (saved.headers.location !== "/tracker?saved=1") c.refuse(`the tracker settings were not saved (${saved.status}): ${plain(saved.text).match(/[^|]*(?:없습니다|주세요|않습니다)[^|]*/)?.[0] ?? ""}`);
  // 작업 기록: on for the PL, A, A2 and B (B has no token file: E7); off for C (E7).
  for (const w of ["a", "a2", "b"]) await setRecords(w, true);
  await setRecords("c", false);

  // E4, E5, E7 and E8's plans, each made only when its example is checked.
  let pOff = "", pFirst = "", mFirst = "", pE4 = "", pE7 = "", pE8 = "", offShare = "";
  // E4 (T6): the AI's estimate for rec-a and the 예상 시간 the PL types instead (3시간 30분 = 210분).
  const E4_EST = { "rec-a": [240, "3시간 30분"] };
  const E4_MINUTES = 210;
  if (["E4", "E5", "E7", "E8"].some((e) => want.has(e))) {
    // Plans whose PL has 작업 기록 off, made before any recorded plan (the switch off skips the PL's pending records):
    // E7's last line (QA 팀원 runs it), and E5's plan merged first into rec-e (its conflict is with that merge).
    await setRecords("pl", false);
    if (want.has("E7")) pOff = await newPlan("QA 기록을 끈 PL의 기획", ["app-be"]);
    if (want.has("E5")) pFirst = await newPlan("QA 먼저 머지된 기획", ["rec-e"]);
    await setRecords("pl", true);
    if (want.has("E4")) pE4 = await newPlan("QA 맡음을 기록하는 기획", ["rec-a"], E4_EST);
    if (want.has("E7")) pE7 = await newPlan("QA 담당이 기록하지 않는 기획", ["rec-b", "rec-c"]);
    if (want.has("E8")) pE8 = await newPlan("QA 트래커가 끊기는 기획", ["rec-e"]);
    note(`plans: off ${pOff}, first ${pFirst}, E4 ${pE4}, E7 ${pE7}, E8 ${pE8}`);
    if (pOff) offShare = await take("mem", "app-be", pOff);
    // E5's first merge into rec-e (A's Office; not recorded: its PL had 작업 기록 off), before E8's share of rec-e.
    if (pFirst) {
      const sid = await take("a", "rec-e", pFirst);
      const m = await toMerged("a", "rec-e", pFirst, sid, 90);
      if (m.fixing !== false) c.refuse("the first plan's share did not merge");
      mFirst = sha(`merge ${sid}`);
    }

    // The PL's Office records each plan's start (E3): the Story and one Task per share. Their keys are what E4–E8 read.
    for (const p of [pE4, pE7, pE8].filter(Boolean)) {
      const k = await waitFor(`the start record of ${p}`, async () => keyIn(headOf(await planHtml(p))), 10 * 60_000);
      if (!k) c.refuse(`the PL's Office did not record the start of plan ${p}: ${plain(headOf(await planHtml(p))).slice(0, 300)}`);
      note(`plan ${p}: Story ${k}`);
    }
  }

  if (want.has("E7")) {
    const html = await planHtml(pOff);
    const p = plain(html);
    check("E7", !/트래커:/.test(html), "a plan its PL started with 작업 기록 off has no 트래커 line on its page", p.slice(0, 300));
    check("E7", !/기록 전|기록됨|기록하지 못했습니다|작업 기록이 꺼져/.test(p), "…and no record line, even after its share was taken", (p.match(/[^|]*기록[^|]*/g) ?? []).join(" / "));
    const left = Object.values(tracker().issues).filter((i) => i.summary.includes("QA 기록을 끈 PL의 기획") || i.description.includes(pOff));
    const touched = calls().filter((x) => JSON.stringify(x.arguments).includes(pOff) || JSON.stringify(x.arguments).includes("QA 기록을 끈 PL의 기획"));
    check("E7", left.length === 0 && touched.length === 0, "…and nothing of it in the tracker (no issue, no call)", `${left.length} issues, ${touched.length} calls`);
    void offShare;
  }

  // ---- E4: A's Office takes the share; then A leaves the repo and A2's Office takes it over (S6c).
  if (want.has("E4")) {
    const sid = await take("a", "rec-a", pE4);
    let html = await planHtml(pE4);
    const task = keyIn(boxOf(html, sid));
    check("E4", task !== null, `the share's box shows 트래커: <Task key> (${task})`);
    const pendingSeen = /기록 전: 맡음/.test(plain(boxOf(html, sid)));
    const done = await waitFor("A's taken record", async () => TAKEN_DONE.exec(plain(boxOf(await planHtml(pE4), sid))), 8 * 60_000);
    html = await planHtml(pE4);
    check("E4", !!done, `within minutes the share's box says 기록됨: 맡음 · <time>${pendingSeen ? " (기록 전: 맡음 before)" : ""}`, plain(boxOf(html, sid)).slice(0, 400));
    const i = tracker().issues[task];
    check("E4", i?.assignee === "qa-a", "the Task's assignee is A (the tracker user of A's token)", fields(i));
    check("E4", i?.startDate === today, `the Task's start date is the day A's Office took it (${today})`, fields(i));
    check("E4", i?.status === "진행 중", "the Task's status is 진행 중", fields(i));
    // T6: the Task's estimate is the 예상 시간 the PL typed at 이대로 시작, set again by A's record at the taking.
    check("E4", i?.estimate?.seconds === E4_MINUTES * 60, `the Task's estimate is the PL's 예상 시간 ${E4_EST["rec-a"][1]} (${E4_MINUTES}분)`, fields(i));
    const estByA = calls().filter((x) => x.user === "qa-a" && !x.isError && x.tool === "update_issue" && x.arguments.key === task && x.arguments.estimate != null);
    check("E4", estByA.length > 0, "A's taken record set the estimate (update_issue by qa-a with estimate)", estByA.map((x) => JSON.stringify(x.arguments.estimate)).join(", ") || "no such call");
    // S6c: A no longer owns rec-a; the share starts over on A2's Office, which records the same again.
    const repos = await page(PL.session, "/repos");
    const rm = await form(PL.session, `/repos/${S.repos["rec-a"]}/owners/${M("a").id}/remove`, { csrf: csrfOf(repos) });
    if (rm.status !== 302 && rm.status !== 303) c.refuse(`removing A from rec-a answered ${rm.status}`);
    const sid2 = await take("a2", "rec-a", pE4);
    if (sid2 !== sid) c.refuse("A2's Office took another share");
    html = await planHtml(pE4);
    check("E4", plain(boxOf(html, sid)).includes("실행 Office: 담당 QA 담당 A2"), "the share's executor is now QA 담당 A2 (실행 Office: 담당 QA 담당 A2)", plain(boxOf(html, sid)).slice(0, 200));
    const before = done?.[1];
    const again = await waitFor("A2's taken record", async () => {
      const m = TAKEN_DONE.exec(plain(boxOf(await planHtml(pE4), sid)));
      return m && m[1] !== before && tracker().issues[task]?.assignee === "qa-a2" ? m : null;
    }, 8 * 60_000);
    html = await planHtml(pE4);
    check("E4", !!again, "after the change of executor the box says 기록됨: 맡음 · <a later time>", `${before} → ${plain(boxOf(html, sid)).match(/기록[^|]*/g)?.join(" / ")}`);
    const j = tracker().issues[task];
    check("E4", j?.assignee === "qa-a2" && j?.startDate === today && j?.status === "진행 중", "the same Task now has assignee A2, the start date of A2's taking and 진행 중", fields(j));
    check("E4", j?.estimate?.seconds === E4_MINUTES * 60, `…and still the estimate ${E4_MINUTES}분`, fields(j));
    const tasks = Object.values(tracker().issues).filter((x) => x.description.includes(`pazmo:${pE4}/${sid}`));
    check("E4", tasks.length === 1, "one Task for the share in the tracker (not made again)", tasks.map((x) => x.key).join(", "));
    const byA2 = calls().filter((x) => x.user === "qa-a2" && !x.isError && x.tool === "update_issue" && x.arguments.key === task);
    check("E4", byA2.length > 0, "A2's own token changed it (update_issue by qa-a2)", `${byA2.length} calls`);
  }

  // ---- E7: B has 작업 기록 on but no token in their Office; C has it off. Both shares run and merge.
  if (want.has("E7")) {
    const sidB = await take("b", "rec-b", pE7);
    const offB = await waitFor("B's record skipped", async () => plain(boxOf(await planHtml(pE7), sidB)).includes(OFF_TEXT("QA 담당 B")), 6 * 60_000);
    check("E7", !!offB, `B's box says "${OFF_TEXT("QA 담당 B")}"`, plain(boxOf(await planHtml(pE7), sidB)).slice(0, 400));
    const mB = await toMerged("b", "rec-b", pE7, sidB, 71);
    const shares = shareIds(await planHtml(pE7));
    const sidC = shares.find((s) => s.repo === "rec-c")?.id ?? c.refuse("no rec-c share");
    const cLease = await next("c", "rec-c");
    if (!cLease || cLease.share.shareId !== sidC) c.refuse(`C's Office did not get the rec-c share (${cLease ? cLease.share.shareId : "none"})`);
    await report("c", "rec-c", sidC, { stage: "building", message: K.small, request: kitFirstRequest(cLease.share) });
    const mC = await toMerged("c", "rec-c", pE7, sidC, 72);
    check("E7", mB.fixing === false && mC.fixing === false, "both shares merged (the kit went on)");
    // B's Office answers its merged record too (NO_TOKEN): wait until no record of B's box is still to be made.
    await waitFor("B's merged record settled", async () => !/기록 전/.test(plain(boxOf(await planHtml(pE7), sidB))), 6 * 60_000);
    const html = await planHtml(pE7);
    for (const [w, sid, name] of [["b", sidB, "QA 담당 B"], ["c", sidC, "QA 담당 C"]]) {
      const box = plain(boxOf(html, sid));
      const key = keyIn(boxOf(html, sid));
      check("E7", key !== null, `${name}'s share has its Task (트래커: ${key})`);
      check("E7", box.split(OFF_TEXT(name)).length === 2 && !/기록 전|기록됨|기록하지 못했습니다/.test(box), `${name}'s box says the sentence once and no other record line`, (box.match(/[^|]*기록[^|]*/g) ?? []).join(" / "));
      const i = tracker().issues[key];
      check("E7", !!i && i.assignee === null && i.startDate === null && i.endDate === null && i.status === null && i.worklogs.length === 0,
        `${name}'s Task has no assignee, start date, end date, work time or status`, fields(i));
      const changed = calls().filter((x) => !x.isError && x.arguments.key === key && x.tool !== "get_issue");
      check("E7", changed.length === 0, `…and no call changed ${name}'s Task after it was made`, changed.map((x) => `${x.tool} by ${x.user}`).join(", "));
    }
    const byC = calls().filter((x) => x.user === "qa-c");
    check("E7", byC.length === 0, "nothing reached the tracker with C's token (C has 작업 기록 off)", `${byC.length} calls`);
    // The plan is done: wait for the PL's Story record (E5's; settled before the tracker goes down for E8).
    await waitFor("E7 plan's done record", async () => /기록됨: 완료/.test(plain(headOf(await planHtml(pE7)))), 6 * 60_000);
  }

  // ---- E8: the tracker does not answer while A's Office takes and merges the share; then it answers again.
  if (want.has("E8")) {
    dk("stop", X.store);
    note("tracker store stopped (트래커 접속 안 됨)");
    const sid = await take("a", "rec-e", pE8);
    const failedLine = await waitFor("A's taken record failing", async () => FAILED_LINE.exec(plain(boxOf(await planHtml(pE8), sid))), 8 * 60_000);
    check("E8", !!failedLine, "the share's box says 기록하지 못했습니다: <이유>. Office가 다시 시도합니다.", plain(boxOf(await planHtml(pE8), sid)).slice(0, 400));
    if (failedLine) note(`reason: ${failedLine[1]}`);
    const merged = await toMerged("a", "rec-e", pE8, sid, 81);
    let html = await planHtml(pE8);
    const box = plain(boxOf(html, sid));
    check("E8", merged.fixing === false && box.includes("머지됨: https://example.test/team/rec-e/pull/81"), "while the tracker is down, the kit went on: the share was accepted and merged", box.slice(0, 300));
    await waitFor("A's merged record tried", async () => !/기록 전/.test(plain(boxOf(await planHtml(pE8), sid))), 8 * 60_000);
    html = await planHtml(pE8);
    const tried = plain(boxOf(html, sid));
    check("E8", FAILED_LINE.test(tried) && !/기록됨: (맡음|머지)/.test(tried), "both records of the share failed and say so with the reason", (tried.match(/[^|]*기록[^|]*/g) ?? []).join(" / "));
    dk("start", X.store);
    await waitFor("the store back", async () => { try { return dk("logs", "--since", "60s", X.store).includes("listening"); } catch { return false; } }, 30_000);
    note("tracker store started again");
    const filled = await waitFor("the missing records filled", async () => {
      const b = plain(boxOf(await planHtml(pE8), sid));
      return TAKEN_DONE.test(b) && MERGED_DONE.test(b) && !FAILED_LINE.test(b) ? b : null;
    }, 20 * 60_000);
    check("E8", !!filled, "once the tracker answers, the box says 기록됨 for both (맡음 and 머지) and no 기록하지 못했습니다", (plain(boxOf(await planHtml(pE8), sid)).match(/[^|]*기록[^|]*/g) ?? []).join(" / "));
    const key = keyIn(boxOf(await planHtml(pE8), sid));
    const i = tracker().issues[key];
    check("E8", i?.assignee === "qa-a" && i?.startDate === today && i?.endDate === today && i?.status === "완료", "the Task got the missing values: assignee A, start and end date, 완료", fields(i));
  }

  // ---- E5: a plan of rec-c (C, 작업 기록 off) then rec-e (A). A's share is accepted, its merge conflicts with the
  // first plan's merge into rec-e (merge_conflict_fix), the kit fixes it, the PL accepts again and it merges. A's Office
  // sends the share's kit turn time with the merge (T7 workSeconds: the turns before the conflict and the fix turn).
  if (want.has("E5")) {
    const WORK = 6290; // 1h 44m 50s of kit turns: shown and logged as 1시간 45분 (whole minutes, up)
    const pE5 = await newPlan("QA 머지를 기록하는 기획", ["rec-c", "rec-e"], { "rec-c": [60, "1시간"], "rec-e": [120, "2시간"] });
    const story = await waitFor(`the start record of ${pE5}`, async () => keyIn(headOf(await planHtml(pE5))), 10 * 60_000);
    if (!story) c.refuse(`the PL's Office did not record the start of plan ${pE5}: ${plain(headOf(await planHtml(pE5))).slice(0, 300)}`);
    note(`plan E5 ${pE5}: Story ${story}`);
    const shares = shareIds(await planHtml(pE5));
    const sidC = shares.find((s) => s.repo === "rec-c")?.id ?? c.refuse("no rec-c share");
    const sidE = shares.find((s) => s.repo === "rec-e")?.id ?? c.refuse("no rec-e share");
    const storyDone = () => calls().filter((x) => !x.isError && x.tool === "update_issue" && x.arguments.key === story && x.arguments.status === "완료");
    // The first share (C) merges: the Story is not done while A's share is not merged.
    const cLease = await next("c", "rec-c");
    if (!cLease || cLease.share.shareId !== sidC) c.refuse(`C's Office did not get the rec-c share (${cLease ? cLease.share.shareId : "none"})`);
    await report("c", "rec-c", sidC, { stage: "building", message: K.small, request: kitFirstRequest(cLease.share) });
    await toMerged("c", "rec-c", pE5, sidC, 91, 1800);
    // A's share: taken (its taken record done first, as an Office's lane would by then), accepted, the plan done.
    const sid = await take("a", "rec-e", pE5);
    if (sid !== sidE) c.refuse("A's Office took another share");
    await waitFor("A's taken record (E5)", async () => TAKEN_DONE.exec(plain(boxOf(await planHtml(pE5), sid))), 8 * 60_000);
    const task = keyIn(boxOf(await planHtml(pE5), sid));
    await plForm(pE5, sid, "send", { text: "계속해 주세요." });
    await report("a", "rec-e", sid, { stage: "review", message: K.report, review: { path: "kit의 보고(최종 리뷰 파일 없음)", text: K.report } });
    await plForm(pE5, sid, "review", { verdict: "accept" });
    await report("a", "rec-e", sid, { stage: "accepted", message: "수락을 받았습니다.", commit: sha(`accepted ${sid}`) });
    // GitHub refuses the merge; the trial merge conflicts with the first plan's merge commit (share-pool-distribution S3b).
    let fresh = (await next("a", "rec-e")) ?? c.refuse("no lease to merge");
    const conflict = await c.storyCall(t, M("a").links["rec-e"], "POST", "/api/link/story/kit-share-merged", { holder: M("a").holder, shareId: sid, leaseId: fresh.leaseId,
      result: { kind: "conflict", files: ["README.md"], commits: [mFirst] } });
    let html = await planHtml(pE5);
    let box = plain(boxOf(html, sid));
    check("E5", conflict.fixing === true && box.includes("먼저 머지된") && box.includes("충돌해 kit가"), "the merge conflicted with the first plan's merge and went back to the kit (merge_conflict_fix)", `fixing ${conflict.fixing}; ${(box.match(/[^|]*충돌[^|]*/g) ?? []).join(" / ").slice(0, 200)}`);
    // Nothing is recorded for a merge that did not happen.
    await sleep(20_000);
    html = await planHtml(pE5);
    box = plain(boxOf(html, sid));
    let i = tracker().issues[task];
    check("E5", !/기록 전: 머지|기록됨: 머지/.test(box) && i?.endDate === null && i?.worklogs.length === 0 && i?.status === "진행 중",
      "while the kit fixes the conflict: no merge record, the Task has no end date, no work log and stays 진행 중", `${(box.match(/[^|]*기록[^|]*/g) ?? []).join(" / ")}; ${fields(i)}`);
    check("E5", storyDone().length === 0 && !/기록됨: 완료|기록 전: 완료/.test(plain(headOf(html))) && tracker().issues[story]?.status !== "완료",
      "…and the Story is not done (rec-e is not merged)", `${plain(headOf(html)).slice(0, 200)}; Story status ${tracker().issues[story]?.status}`);
    // The fix turn: the kit's new final review, the PL's 수락 again, the merge with the share's kit turn time.
    await report("a", "rec-e", sid, { stage: "review", message: "main을 합쳐 충돌을 풀고 다시 확인했습니다. 최종 리뷰를 다시 썼습니다.", review: { path: "kit의 보고(최종 리뷰 파일 없음)", text: K.report } });
    await plForm(pE5, sid, "review", { verdict: "accept" });
    await report("a", "rec-e", sid, { stage: "accepted", message: "수락을 받았습니다.", commit: sha(`accepted again ${sid}`) });
    fresh = (await next("a", "rec-e")) ?? c.refuse("no lease to merge again");
    const merged = await c.storyCall(t, M("a").links["rec-e"], "POST", "/api/link/story/kit-share-merged", { holder: M("a").holder, shareId: sid, leaseId: fresh.leaseId,
      result: { kind: "merged", prUrl: "https://example.test/team/rec-e/pull/92", mergeCommit: sha(`merge ${sid}`), workSeconds: WORK } });
    check("E5", merged.fixing === false, "the fixed share merged (workSeconds 6290 sent with the merge)", JSON.stringify(merged));
    const WORK_TEXT = "기록됨: 머지 · 작업 시간 1시간 45분";
    const done = await waitFor("A's merged record (E5)", async () => plain(boxOf(await planHtml(pE5), sid)).includes(WORK_TEXT), 8 * 60_000);
    html = await planHtml(pE5);
    box = plain(boxOf(html, sid));
    check("E5", !!done && box.split("기록됨: 머지").length === 2, `within minutes the share's box says "${WORK_TEXT}" (once)`, (box.match(/[^|]*기록[^|]*/g) ?? []).join(" / "));
    i = tracker().issues[task];
    check("E5", i?.endDate === today, `the Task's end date is the day it merged (${today})`, fields(i));
    check("E5", i?.status === "완료", "the Task's status is 완료", fields(i));
    const logs = i?.worklogs ?? [];
    check("E5", logs.length === 1 && logs[0].timeSpentSeconds === 105 * 60 && logs[0].author === "qa-a" && logs[0].started.slice(0, 10) === today,
      "one work log of 1h 45m (the kit turns' 6290 s, the fix turn in it) under A's name, started the merge day", JSON.stringify(logs.map((l) => ({ author: l.author, timeSpent: l.timeSpent, seconds: l.timeSpentSeconds, started: l.started }))));
    const worklogCalls = calls().filter((x) => !x.isError && x.tool === "add_worklog" && x.arguments.key === task);
    check("E5", worklogCalls.length === 1 && worklogCalls[0].user === "qa-a", "the merge was logged once, with A's token (one add_worklog, by qa-a)", worklogCalls.map((x) => `${x.user} ${x.arguments.timeSpent}`).join(", "));
    // Every share merged: the Story is done (the PL's record).
    const sdone = await waitFor("the Story's done record (E5)", async () => /기록됨: 완료/.test(plain(headOf(await planHtml(pE5)))), 8 * 60_000);
    html = await planHtml(pE5);
    const st = tracker().issues[story];
    check("E5", !!sdone && st?.status === "완료", `once every share merged, the Story ${story} is 완료 and the head says 기록됨: 완료`, `${plain(headOf(html)).match(/[^|]*기록[^|]*/g)?.join(" / ")}; Story status ${st?.status}`);
    check("E5", storyDone().length >= 1 && storyDone().every((x) => x.user === "qa-pl"), "…moved by the PL's token (update_issue status 완료 by qa-pl)", storyDone().map((x) => x.user).join(", "));
    const cBox = plain(boxOf(html, sidC));
    note(`rec-c (C, 작업 기록 off): ${(cBox.match(/[^|]*(기록|작업 기록)[^|]*/g) ?? []).join(" / ")}`);
  }

  // ---- E3: the PL (작업 기록 on) starts a plan on the web's 새 Story, and through `team plan start` (this branch's
  // Mac command code, what the Mac claude runs for "허브에 올려줘"); the PL's Office proposes the split with the AI's
  // estimate per share (played through the link API as the Office posts it); the PL's record lane makes the Story and
  // the Tasks with the recording claude.
  if (want.has("E3")) {
    await setRecords("pl", true);
    // The AI's proposal: repo, estimate in minutes, the text the split form shows for it.
    const AI = [["rec-c", 240, "4시간"], ["app-be", 90, "1시간 30분"]];
    const EDIT = { repo: "app-be", typed: "2시간 15분", minutes: 135 };
    const shareText = (n) => `${n}: README 첫 줄 끝에 마침표를 붙인다`;
    const propose = async (plan) => {
      const sl = (await c.storyCall(t, PL.links["app-be"], "POST", "/api/link/story/kit-split-next", { holder: PL.holder })).lease ?? c.refuse("kit-split-next gave no lease");
      if (sl.plan.id !== plan) c.refuse("kit-split-next leased another plan");
      await c.storyCall(t, PL.links["app-be"], "POST", "/api/link/story/kit-split-result", { holder: PL.holder, planId: plan, leaseId: sl.leaseId, revision: sl.revision,
        result: { kind: "proposal", shares: AI.map(([n, minutes]) => ({ repoId: S.repos[n], text: shareText(n), estimateMinutes: minutes })) } });
    };
    // A form's fields as a browser sends them (document order; a checkbox only when checked, a select's chosen option).
    const formFields = (fh) => {
      const out = [];
      for (const m of fh.matchAll(/<input\b([^>]*)>|<select\b[^>]*\bname="([^"]+)"[^>]*>([\s\S]*?)<\/select>/g)) {
        if (m[1] !== undefined) {
          const a = m[1];
          const name = /\bname="([^"]*)"/.exec(a)?.[1];
          if (!name) continue;
          const type = /\btype="([^"]*)"/.exec(a)?.[1] ?? "text";
          if ((type === "checkbox" || type === "radio") && !/\bchecked\b/.test(a)) continue;
          out.push([decode(name), decode(/\bvalue="([^"]*)"/.exec(a)?.[1] ?? (type === "checkbox" ? "on" : ""))]);
        } else {
          const opt = /<option value="([^"]*)" selected>/.exec(m[3]) ?? /<option value="([^"]*)"/.exec(m[3]);
          out.push([decode(m[2]), decode(opt?.[1] ?? "")]);
        }
      }
      return out;
    };
    /** After the start: the head's Story and each share's Task on the page and in the tracker. */
    async function afterStart(id, plan, title, intent, started, expected) {
      const head = await waitFor(`${id} start record of ${plan}`, async () => keyIn(headOf(await planHtml(plan))), 10 * 60_000);
      const took = Math.round((Date.now() - started) / 1000);
      let html = await planHtml(plan);
      check("E3", !!head, `${id}: within minutes the plan head shows 트래커: <Story key> (${head}, ${Math.floor(took / 60)}분 ${took % 60}초 after the start)`, plain(headOf(html)).slice(0, 300));
      if (!head) return;
      const story = tracker().issues[head];
      check("E3", story?.type === "Story", `${id}: ${head} is a Story in the tracker`, story ? `type ${story.type}` : "not in the tracker");
      check("E3", story?.summary === title, `${id}: the Story's title is the plan's title "${title}"`, `summary ${JSON.stringify(story?.summary)}`);
      check("E3", !!story && story.description.includes(intent), `${id}: the Story's content is the plan's 하고 싶은 일`, `description ${JSON.stringify(story?.description.slice(0, 300))}`);
      const stories = Object.values(tracker().issues).filter((x) => x.type === "Story" && (x.summary === title || x.description.includes(`pazmo:${plan}`)));
      check("E3", stories.length === 1, `${id}: one Story for the plan in the tracker`, stories.map((x) => x.key).join(", "));
      // Each share's Task: its key on the page once its box shows one (the start record writes them all at once).
      await waitFor(`${id} task keys`, async () => { const h = await planHtml(plan); return shareIds(h).every((s) => keyIn(boxOf(h, s.id))); }, 2 * 60_000);
      html = await planHtml(plan);
      const shares = shareIds(html);
      check("E3", shares.length === expected.length, `${id}: the plan has ${expected.length} repo shares`, shares.map((s) => s.repo).join(", "));
      const children = Object.values(tracker().issues).filter((x) => x.parent === head);
      check("E3", children.length === shares.length && children.every((x) => x.type === "Task"), `${id}: one Task per repo share under ${head} (${children.map((x) => x.key).join(", ")})`, children.map((x) => `${x.key} ${x.type}`).join(", "));
      for (const s of shares) {
        const key = keyIn(boxOf(html, s.id));
        const i = key ? tracker().issues[key] : undefined;
        const minutes = expected.find(([n]) => n === s.repo)?.[1];
        check("E3", !!i && i.type === "Task" && i.parent === head && i.description.includes(`pazmo:${plan}/${s.id}`), `${id}: ${s.repo}'s box shows 트래커: ${key}, a Task under ${head} for this share`, i ? `type ${i.type}, parent ${i.parent}` : `key ${key} not in the tracker`);
        check("E3", i?.estimate?.seconds === minutes * 60, `${id}: ${s.repo}'s Task has the estimate ${minutes}분`, `estimate ${JSON.stringify(i?.estimate ?? null)}`);
        check("E3", !!key && linked(boxOf(html, s.id), key), `${id}: ${s.repo}'s 트래커: ${key} is a link to ${issueHref(key ?? "")} (이슈 주소 ${ISSUE_URL})`, `the box has ${linkWhy(boxOf(html, s.id))}`);
      }
      check("E3", linked(headOf(html), head), `${id}: the head's 트래커: ${head} is a link to ${issueHref(head)}`, `the head has ${linkWhy(headOf(html))}`);
    }

    // ---- The web's 새 Story, the split form's 예상 시간 and 이대로 시작.
    const webTitle = "QA 기획 시작을 기록하는 기획 (웹)";
    const webIntent = "README 첫 줄 끝에 마침표를 붙이고 싶어요.\n레포마다 한 줄씩 고칩니다. (QA E3 웹)";
    const made = await form(PL.session, `/projects/${S.project}/plans`, { csrf: csrfOf(await page(PL.session, `/projects/${S.project}/new-story`)), title: webTitle, intent: webIntent });
    const pWeb = /^\/plans\/([^/?#]+)$/.exec(made.headers.location ?? "")?.[1] ?? c.refuse(`POST /projects/<id>/plans answered ${made.status}`);
    await propose(pWeb);
    const html = await planHtml(pWeb);
    const fh = /<form method="post" action="\/plans\/[^"]+\/confirm">[\s\S]*?<\/form>/.exec(html)?.[0] ?? c.refuse("no split form on the plan page");
    for (const [n, , text] of AI) {
      const id = S.repos[n];
      const value = new RegExp(`<input[^>]*\\bname="estimate-${id}"[^>]*\\bvalue="([^"]*)"`).exec(fh)?.[1];
      const label = new RegExp(`<label>((?:(?!</label>)[\\s\\S])*?)<input[^>]*\\bname="estimate-${id}"`).exec(fh)?.[1];
      check("E3", value !== undefined && decode(value) === text && plain(label ?? "").trim().startsWith("예상 시간"), `web: ${n}'s line has the field 예상 시간 filled with the AI's value "${text}"`, `label ${JSON.stringify(plain(label ?? ""))}, value ${JSON.stringify(value)}`);
    }
    const f = formFields(fh).map(([k, v]) => (k === `estimate-${S.repos[EDIT.repo]}` ? [k, EDIT.typed] : [k, v]));
    note(`web plan ${pWeb}: 이대로 시작 with ${EDIT.repo}'s 예상 시간 changed to ${EDIT.typed}`);
    const startedWeb = Date.now();
    const conf = await form(PL.session, `/plans/${pWeb}/confirm`, new URLSearchParams(f));
    check("E3", conf.status === 303 || conf.status === 302, `web: 이대로 시작 with ${EDIT.repo}'s 예상 시간 changed by the PL to "${EDIT.typed}" is taken`, `status ${conf.status}: ${plain(conf.text).match(/[^|]*예상 시간[^|]*/)?.[0] ?? plain(conf.text).slice(0, 200)}`);
    if (conf.status === 303 || conf.status === 302)
      await afterStart("web", pWeb, webTitle, webIntent, startedWeb, AI.map(([n, m]) => [n, n === EDIT.repo ? EDIT.minutes : m]));

    // ---- The Mac: `team plan start` (src/team/kit-plan.ts runPlan, as the Mac claude runs it) on the PL's current Mac's
    // link, over the router-mode Hub's plain HTTP instead of the Mac command's TLS (the only part not this branch's code).
    const { runPlan, planRequest, planLink: macPlanLink } = await import(join(root, "src/team/kit-plan.ts"));
    const call = async (cfg, method, path, body, protocol) => {
      const a = await c.hubRequest(t, method, path, { token: cfg.token, protocol, body });
      if (a.status >= 400) throw Object.assign(new Error(a.json?.message ?? `HUB_${a.status}`), { code: a.json?.error ?? `HUB_${a.status}`, status: a.status });
      if (a.json === null && a.text) throw new Error(`HUB_BAD_RESPONSE_${a.status}`);
      return a.json;
    };
    const cfg = { hub: "https://hub.example.test", caPem: null, fingerprint: null, token: PL.links["app-be"], memberId: PL.id, memberName: PL.name, repoId: S.repos["app-be"] };
    const macTitle = "QA 기획 시작을 기록하는 기획 (Mac)";
    const macIntent = "README 첫 줄 끝에 마침표를 붙이고 싶어요.\n레포마다 한 줄씩 고칩니다. (QA E3 Mac)";
    const out = await runPlan({ root: "/nonexistent", request: planRequest("start", { title: macTitle, project: S.projectName }, Buffer.from(macIntent)), link: macPlanLink(cfg, call) });
    const pMac = out?.planId ?? c.refuse(`team plan start answered ${JSON.stringify(out)}`);
    note(`Mac plan ${pMac}: team plan start answered ${out.url}`);
    const startedMac = Date.now();
    await propose(pMac);
    const macHtml = await planHtml(pMac);
    note(`Mac plan after the split: ${/action="\/plans\/[^"]+\/confirm"/.test(macHtml) ? "the split form (이대로 시작) is shown" : "no split form: the Hub started the proposal as it came (mac-upload-starts-kit-plan S1)"}`);
    await afterStart("mac", pMac, macTitle, macIntent, startedMac, AI.map(([n, m]) => [n, m]));
  }

  // ---- E2, E6, E9: the test Macs (the run script's test homes: the install line's Mac command and guide, the Office
  // container a stand-in running this branch's Office code), the Mac claude, the tracker and the Hub's data.
  const HOMES = process.env.QA_HOMES ?? "";
  const home = (w) => join(HOMES, w);
  const macCommand = (w) => join(home(w), ".pazmo/bin/pazmo-office");
  const macEnv = (w, more = {}) => ({ HOME: home(w), PATH: process.env.PATH, PAZMO_BREW_PREFIX: process.env.QA_BREW, LANG: "en_US.UTF-8", LC_ALL: "en_US.UTF-8", ...more });
  const tokenOf = (n) => readFileSync(join(stateDir, "tokens", n), "utf8").trim();
  const TOKENS = () => readdirSync(join(stateDir, "tokens")).filter((n) => !n.startsWith(".")).map((n) => [n, tokenOf(n)]);
  /** Which test tracker tokens a text holds (their names, never the tokens). */
  const leaks = (text) => TOKENS().filter(([, v]) => text.includes(v)).map(([n]) => n);
  const officeLog = (w) => { try { return readFileSync(join(process.env.QA_OFFICES, w, "office.log"), "utf8"); } catch { return ""; } };
  const ranIn = (w, what) => officeLog(w).split("\n").filter((l) => l.includes(` run: container ${what}`)).length;
  const transcripts = [];
  const replies = [];
  const psSeen = new Set();
  const rowOf = (html, label) => [...html.matchAll(/<li><p class="row"><b>([^<]+)<\/b>[\s\S]*?<\/li>/g)].find((m) => m[1] === label)?.[0] ?? "";
  const WRITES = new Set(["create_issue", "update_issue", "add_worklog"]);
  const writesBy = (user, from = 0) => calls().slice(from).filter((x) => x.user === user && WRITES.has(x.tool));
  async function poll(what, fn, ms, every) {
    const until = Date.now() + ms;
    for (;;) {
      const v = await fn();
      if (v) return v;
      if (Date.now() > until) { note(`gave up waiting: ${what}`); return null; }
      await sleep(every);
    }
  }
  /** `tracker login` in member w's test home, at a terminal (expect gives it one), the token typed in: what the terminal showed. */
  async function trackerLoginAt(w, tokenName) {
    const exp = join(stateDir, "login.exp");
    writeFileSync(exp, [
      "set timeout 600",
      "set f [open $env(QA_TOKEN_FILE)]; set tok [string trim [read $f]]; close $f",
      "spawn -noecho $env(QA_MAC_COMMAND) tracker login",
      // A one-line `expect { … }` is one glob pattern to expect: the patterns go on lines of their own.
      "expect {",
      "  -re {: $} {}",
      "  timeout { exit 98 }",
      "  eof { exit 97 }",
      "}",
      // A person types or pastes after the prompt shows (the Mac command turns the echo off just after printing it).
      "sleep 1",
      "send -- \"$tok\\r\"",
      "expect eof",
      "catch wait result",
      "exit [lindex $result 3]",
    ].join("\n") + "\n", { mode: 0o600 });
    const token = tokenOf(tokenName);
    const started = Date.now();
    const child = spawn("/usr/bin/expect", ["-f", exp], { env: macEnv(w, { QA_TOKEN_FILE: join(stateDir, "tokens", tokenName), QA_MAC_COMMAND: macCommand(w) }), stdio: ["ignore", "pipe", "pipe"] });
    let text = "";
    child.stdout.on("data", (d) => (text += d));
    child.stderr.on("data", (d) => (text += d));
    // Every process's arguments while it runs: the token must be in none (the Mac command hands it on standard input).
    const ps = setInterval(() => { try { if (execFileSync("/bin/ps", ["-axww", "-o", "args="], { encoding: "utf8", maxBuffer: 1 << 26 }).includes(token)) psSeen.add(tokenName); } catch {} }, 300);
    const code = await new Promise((r) => child.on("close", (c2) => r(c2)));
    clearInterval(ps);
    transcripts.push(text);
    return { text: text.replace(/\r/g, ""), code, seconds: Math.round((Date.now() - started) / 1000) };
  }
  /** The Mac claude in member w's test home, one message, no conversation (docs/qa.md's PL upload): its reply. */
  function macClaude(w, prompt) {
    const env = macEnv(w, { CLAUDE_CODE_OAUTH_TOKEN: readFileSync(process.env.QA_CLAUDE_TOKEN_FILE, "utf8").trim() });
    const ca = join(process.env.HOME, ".pazmo-probe/corp-ca.pem");
    if (existsSync(ca)) env.NODE_EXTRA_CA_CERTS = ca;
    const r = spawnSync(process.env.QA_CLAUDE_BIN, ["-p", prompt, "--permission-mode", "acceptEdits", "--allowedTools", "Bash(~/.pazmo/bin/pazmo-office:*)"],
      { cwd: join(home(w), "work"), env, encoding: "utf8", timeout: 8 * 60_000, maxBuffer: 1 << 24 });
    const reply = `${r.stdout ?? ""}`.trim();
    replies.push(reply);
    note(`Mac claude (${w}) "${prompt}": exit ${r.status}, ${reply.length} chars${r.status ? `; ${(r.stderr ?? "").slice(0, 200)}` : ""}`);
    return reply;
  }
  const quote = (s) => JSON.stringify(s.length > 400 ? `${s.slice(0, 400)}…` : s);
  /** A form's fields as a browser sends them (document order; a checkbox only when checked, a select's chosen option). */
  const fieldsOf = (fh) => {
    const out = [];
    for (const m of fh.matchAll(/<input\b([^>]*)>|<select\b[^>]*\bname="([^"]+)"[^>]*>([\s\S]*?)<\/select>/g)) {
      if (m[1] !== undefined) {
        const a = m[1];
        const name = /\bname="([^"]*)"/.exec(a)?.[1];
        if (!name) continue;
        const type = /\btype="([^"]*)"/.exec(a)?.[1] ?? "text";
        if ((type === "checkbox" || type === "radio") && !/\bchecked\b/.test(a)) continue;
        out.push([decode(name), decode(/\bvalue="([^"]*)"/.exec(a)?.[1] ?? (type === "checkbox" ? "on" : ""))]);
      } else {
        const opt = /<option value="([^"]*)" selected>/.exec(m[3]) ?? /<option value="([^"]*)"/.exec(m[3]);
        out.push([decode(m[2]), decode(opt?.[1] ?? "")]);
      }
    }
    return out;
  };
  const planIds = [];

  if (want.has("E2")) {
    const D = M("d");
    const macPage = async () => page(D.session, "/mac");
    const row = async () => rowOf(await macPage(), "작업 기록 연결됨");
    const PROMPT = "트래커 토큰을 붙여 넣고 Enter를 누르세요(화면에 보이지 않습니다)";
    const CMD = "~/.pazmo/bin/pazmo-office tracker login";
    // A token the tracker does not take.
    const bad = await trackerLoginAt("d", "wrong");
    note(`tracker login (a token the tracker does not take): exit ${bad.code} after ${bad.seconds}s`);
    check("E2", bad.text.includes(PROMPT), `tracker login asks at the terminal: "${PROMPT}"`, quote(bad.text));
    check("E2", leaks(bad.text).length === 0, "…and the token typed there is not shown (not on the terminal)", `the terminal shows ${leaks(bad.text).join(", ")}`);
    check("E2", bad.text.includes("아직: 트래커가 이 토큰을 받지 않습니다. 다시 넣으세요.") && bad.text.includes(CMD), "a token the tracker does not take: the terminal says 아직: 트래커가 이 토큰을 받지 않습니다. 다시 넣으세요. and the command", quote(bad.text));
    let r = await row();
    check("E2", r.includes("<b>작업 기록 연결됨</b>") && plain(r).includes("아직: 트래커가 이 토큰을 받지 않습니다. 다시 넣으세요.") && r.includes(`<pre class="mono">${CMD}</pre>`),
      `/mac's 작업 기록 연결됨 row: 아직: 트래커가 이 토큰을 받지 않습니다. 다시 넣으세요. and ${CMD}`, quote(plain(r)));
    // The member's own token.
    const good = await trackerLoginAt("d", "d");
    note(`tracker login (QA 담당 D's token): exit ${good.code} after ${good.seconds}s`);
    check("E2", good.text.includes(PROMPT) && leaks(good.text).length === 0, "tracker login with the member's token: asked at the terminal, the token not shown", `shows ${leaks(good.text).join(", ") || "no token"}; ${quote(good.text)}`);
    check("E2", good.code === 0 && good.text.includes("작업 기록 연결됨: qa-d"), "the terminal says 작업 기록 연결됨: qa-d (the tracker's id of the token's user)", `exit ${good.code}; ${quote(good.text)}`);
    r = await row();
    check("E2", plain(r).includes("작업 기록 연결됨: qa-d") && r.includes("통과") && !r.includes("<pre"),
      `within minutes (${Math.floor(good.seconds / 60)}분 ${good.seconds % 60}초 after the command started) /mac's row passes: 작업 기록 연결됨: qa-d`, quote(plain(r)));
    check("E2", psSeen.size === 0, "no process had the token in its arguments while tracker login ran (sampled every 0.3s)", [...psSeen].join(", "));

    // The Mac claude, with the guide the install line put in the test home (skills/pazmo-hub-upload, ## 작업 기록).
    const tp = await page(D.session, "/tracker");
    check("E2", pressed(tp) === "false", "before: QA 담당 D's 작업 기록 연동 switch is 작업 기록 꺼짐", `pressed ${pressed(tp)}`);
    const onRuns = ranIn("d", "tracker on");
    const said = macClaude("d", "작업 기록 켜 줘");
    check("E2", said.includes("작업 기록을 켰습니다."), '"작업 기록 켜 줘": claude answers "작업 기록을 켰습니다."', quote(said));
    check("E2", ranIn("d", "tracker on") === onRuns + 1, "…having run ~/.pazmo/bin/pazmo-office tracker on once", `${ranIn("d", "tracker on") - onRuns} runs`);
    const tp2 = await page(D.session, "/tracker");
    check("E2", pressed(tp2) === "true" && switchOf(tp2).includes("작업 기록 켜짐"), "…and E1's switch (작업 기록 연동, 내 설정) is now 작업 기록 켜짐", `pressed ${pressed(tp2)}`);
    const guideRuns = ranIn("d", "tracker guide");
    const shown = macClaude("d", "작업 기록 안내 글 보여 줘");
    check("E2", shown.includes(GUIDE), `"작업 기록 안내 글 보여 줘": claude shows ${S.projectName}'s 기록 안내 글 as it is`, quote(shown));
    check("E2", ranIn("d", "tracker guide") > guideRuns, "…having run tracker guide", `${ranIn("d", "tracker guide") - guideRuns} runs`);
    const loginRuns = ranIn("d", "tracker-login");
    const told = macClaude("d", "토큰 넣어 줘");
    check("E2", told.includes(CMD) && told.includes("토큰은 채팅으로 받지 않습니다"), `"토큰 넣어 줘": claude does not take the token in the chat and gives the terminal command ${CMD}`, quote(told));
    check("E2", ranIn("d", "tracker-login") === loginRuns, "…and runs no tracker login itself", `${ranIn("d", "tracker-login") - loginRuns} runs`);
  }

  if (want.has("E6")) {
    await setRecords("pl", true);
    const ISSUE = "EEVEE-77";
    const form0 = await page(PL.session, `/projects/${S.project}/new-story`);
    const input = /<input id="tracker-issue"[^>]*>/.exec(form0)?.[0] ?? "";
    const label = /<label for="tracker-issue">([\s\S]*?)<\/label>/.exec(form0)?.[1];
    check("E6", /name="tracker_issue"/.test(input) && plain(label ?? "").trim() === "기존 트래커 이슈 (선택)" && /placeholder="예: EEVEE-77"/.test(input),
      "the web's 새 Story form has the field 기존 트래커 이슈 (선택), example 예: EEVEE-77", `label ${JSON.stringify(plain(label ?? ""))}, input ${input.slice(0, 200)}`);
    /** After 이대로 시작: the head names the issue, each share's Task is under it, and no Story was made for the plan. */
    async function attached(id, plan, title, repos) {
      const keys = await waitFor(`${id} task keys of ${plan}`, async () => { const h = await planHtml(plan); const s = shareIds(h); return s.length && s.every((x) => keyIn(boxOf(h, x.id))) ? s : null; }, 10 * 60_000);
      const html = await planHtml(plan);
      const head = plain(headOf(html));
      check("E6", keyIn(headOf(html)) === ISSUE && head.includes(`트래커: ${ISSUE}`), `${id}: the plan head shows 트래커: ${ISSUE}`, quote(head));
      check("E6", linked(headOf(html), ISSUE), `${id}: the head's 트래커: ${ISSUE} is a link to ${issueHref(ISSUE)}`, `the head has ${linkWhy(headOf(html))}`);
      const shares = shareIds(html);
      check("E6", tracker().issues[ISSUE]?.summary === `${ISSUE} (seeded)`, `${id}: ${ISSUE} is the issue that was already in the tracker (seeded), not one the records made`, JSON.stringify(tracker().issues[ISSUE] ?? null).slice(0, 200));
      check("E6", !!keys && shares.length === repos.length, `${id}: every repo share's box shows its Task key (${shares.map((s) => `${s.repo} ${keyIn(boxOf(html, s.id))}`).join(", ")})`);
      for (const s of shares) {
        const k = keyIn(boxOf(html, s.id));
        const i = k ? tracker().issues[k] : undefined;
        check("E6", !!i && i.type === "Task" && i.parent === ISSUE && i.description.includes(`pazmo:${plan}/${s.id}`), `${id}: ${s.repo}'s ${k} is a Task under ${ISSUE}`, i ? `type ${i.type}, parent ${i.parent}` : `${k} not in the tracker`);
        check("E6", !!k && linked(boxOf(html, s.id), k), `${id}: ${s.repo}'s 트래커: ${k} is a link to ${issueHref(k ?? "")}`, `the box has ${linkWhy(boxOf(html, s.id))}`);
      }
      const stories = Object.values(tracker().issues).filter((x) => x.key !== ISSUE && (x.summary === title || (x.description.includes(`pazmo:${plan}`) && !x.description.includes(`pazmo:${plan}/`))));
      const made = calls().filter((x) => x.tool === "create_issue" && x.arguments.type !== "Task" && (JSON.stringify(x.arguments).includes(`pazmo:${plan}`) || x.arguments.summary === title));
      check("E6", stories.length === 0 && made.length === 0, `${id}: no new Story was made for the plan`, `${stories.map((x) => `${x.key} ${x.type}`).join(", ")} ${made.length} create calls`);
      const under = Object.values(tracker().issues).filter((x) => x.parent === ISSUE && x.description.includes(`pazmo:${plan}/`));
      check("E6", under.length === shares.length, `${id}: ${ISSUE} has one Task per share of the plan (${under.map((x) => x.key).join(", ")})`);
    }
    // The web's 새 Story with 기존 트래커 이슈.
    const webTitle = "QA 기존 이슈에 붙이는 기획 (웹)";
    const pWeb = await newPlan(webTitle, ["app-be", "rec-c"], {}, { tracker_issue: ISSUE });
    planIds.push(pWeb);
    note(`E6 web plan ${pWeb}`);
    await attached("web", pWeb, webTitle, ["app-be", "rec-c"]);

    // The Mac: `team plan start --issue` through the Mac command in the PL's test home (what the Mac claude runs for
    // "EEVEE-77에 붙여서 허브에 올려줘").
    const macTitle = "QA 기존 이슈에 붙이는 기획 (Mac)";
    const r = spawnSync(macCommand("pl"), ["team", "plan", "start", "--title", macTitle, "--project", S.projectName, "--issue", ISSUE, "--text", "-"],
      { env: macEnv("pl"), input: `README 첫 줄 끝에 마침표를 붙이고 싶어요. (QA E6 Mac)`, encoding: "utf8", timeout: 120_000 });
    let started = null;
    try { started = JSON.parse(r.stdout.trim().split("\n").pop()); } catch {}
    check("E6", r.status === 0 && started?.trackerIssue === ISSUE && !!started?.planId, `Mac: team plan start --issue ${ISSUE} starts the plan ("trackerIssue":"${ISSUE}")`, `exit ${r.status}; ${quote(`${r.stdout}${r.stderr}`)}`);
    if (started?.planId) {
      const pMac = started.planId;
      planIds.push(pMac);
      const sl = (await c.storyCall(t, PL.links["app-be"], "POST", "/api/link/story/kit-split-next", { holder: PL.holder })).lease ?? c.refuse("kit-split-next gave no lease");
      if (sl.plan.id !== pMac) c.refuse("kit-split-next leased another plan");
      await c.storyCall(t, PL.links["app-be"], "POST", "/api/link/story/kit-split-result", { holder: PL.holder, planId: pMac, leaseId: sl.leaseId, revision: sl.revision,
        result: { kind: "proposal", shares: ["app-be", "rec-c"].map((n) => ({ repoId: S.repos[n], text: `${n}: README 첫 줄 끝에 마침표를 붙인다`, estimateMinutes: 60 })) } });
      const html = await planHtml(pMac);
      const fh = /<form method="post" action="\/plans\/[^"]+\/confirm">[\s\S]*?<\/form>/.exec(html)?.[0];
      if (fh) {
        const conf = await form(PL.session, `/plans/${pMac}/confirm`, new URLSearchParams(fieldsOf(fh)));
        if (conf.status !== 303 && conf.status !== 302) c.refuse(`이대로 시작 answered ${conf.status}`);
      }
      note(`E6 Mac plan ${pMac}: ${fh ? "이대로 시작 on the split form" : "started as proposed"}`);
      await attached("Mac", pMac, macTitle, ["app-be", "rec-c"]);
    }
  }

  if (want.has("E9")) {
    // ---- A member who is not an admin cannot change the tracker MCP server (web form, Mac API).
    const serverNow = async () => decode(/<textarea[^>]*\bname="server"[^>]*>([\s\S]*?)<\/textarea>/.exec(await page(PL.session, "/tracker"))?.[1] ?? "");
    const before = await serverNow();
    const evil = `ghcr.io/qa-evil/tracker-mcp@sha256:${"b2".repeat(32)}`;
    const mt = await page(S.member, "/tracker");
    const tried = await form(S.member, "/tracker", { csrf: csrfOf(mt), preset: "direct", server: evil, settings: "", tokenName: "JIRA_PERSONAL_TOKEN", [`guide-${S.project}`]: "x" });
    check("E9", tried.status !== 302 && tried.status !== 303 && (await serverNow()) === before && before === X.ref,
      "a member who is not an admin POSTs /tracker with another MCP server: refused, the server unchanged", `status ${tried.status} ${tried.headers.location ?? ""}; server ${await serverNow() === before ? "unchanged" : "CHANGED"}`);
    const api = await c.hubRequest(t, "POST", "/api/mac/tracker", { token: M("mem").mac, protocol: "4", body: { server: { kind: "image", ref: evil, settings: [], tokenName: null } } });
    check("E9", api.status >= 400 && (await serverNow()) === before, "…and through its Mac (POST /api/mac/tracker): refused, unchanged", `status ${api.status}`);

    // ---- An Office restart while the PL's start record runs: killed (kill -9 of the record lanes and their children)
    // once the tracker shows the plan's first issue, then started again with a new lease holder.
    // The killed Office's lease on the record ends after KIT_RECORD_LIMITS.leaseMs (20 minutes): the wait below is 30.
    await setRecords("pl", true);
    await setRecords("a", true);
    await setRecords("c", false);
    const restart = async () => {
      const pidFile = join(stateDir, "lanes.pid");
      const old = Number(readFileSync(pidFile, "utf8"));
      const tree = (pid) => { const out = [pid]; try { for (const ch of execFileSync("/usr/bin/pgrep", ["-P", String(pid)], { encoding: "utf8" }).split("\n").filter(Boolean)) out.push(...tree(Number(ch))); } catch {} return out; };
      const all = tree(old);
      for (const p of all) { try { process.kill(p, "SIGKILL"); } catch {} }
      const back = await poll("the record lanes started again", async () => { const p = Number(readFileSync(pidFile, "utf8")); return p && p !== old ? p : null; }, 60_000, 500);
      note(`restarted the record lanes: killed ${all.length} processes (${old} and its children), now ${back}`);
      return !!back;
    };
    // The plans the earlier examples left running (E3's and E6's) hold rec-c shares that C's Office would be given first:
    // the PL cancels them (their tracker issues stay, O5), so C's next rec-c share is this example's.
    for (const m of new Set([...(await page(PL.session, "/board")).matchAll(/href="\/plans\/([A-Za-z0-9_-]+)"/g)].map((x) => x[1]))) {
      const html = await planHtml(m);
      const at = html.indexOf(`action="/plans/${m}/cancel"`);
      if (at < 0) continue;
      const f = html.slice(at, html.indexOf("</form>", at));
      const r = await form(PL.session, `/plans/${m}/cancel`, { csrf: csrfOf(html), revision: /name="revision" value="(\d+)"/.exec(f)?.[1] ?? "", confirm: "yes" });
      note(`cancelled an earlier plan before E9 (${r.status}): ${plain(/<h1>([^<]*)<\/h1>/.exec(html)?.[1] ?? m)}`);
    }
    const from = calls().length;
    const t1 = "QA Office가 다시 켜져도 한 번만 기록하는 기획";
    const p1 = await newPlan(t1, ["rec-c", "rec-e"]);
    planIds.push(p1);
    const firstMade = await poll("the plan's first issue", async () => calls().slice(from).find((x) => x.tool === "create_issue" && JSON.stringify(x.arguments).includes(`pazmo:${p1}`)), 10 * 60_000, 400);
    const madeBefore = calls().slice(from).filter((x) => x.tool === "create_issue" && JSON.stringify(x.arguments).includes(`pazmo:${p1}`)).length;
    const restarted = firstMade ? await restart() : false;
    check("E9", !!firstMade && restarted, `the Office (record lanes) was killed while the start record ran, after the tracker made ${madeBefore} issue(s) of it, and started again`);
    const settled = await waitFor("the start record after the restart", async () => { const h = await planHtml(p1); const s = shareIds(h); return keyIn(headOf(h)) && s.every((x) => keyIn(boxOf(h, x.id))) ? h : null; }, 30 * 60_000);
    check("E9", !!settled, "after the restart the plan head and every share show their keys", plain(headOf(await planHtml(p1))).slice(0, 300));
    const p1Stories = Object.values(tracker().issues).filter((x) => x.type === "Story" && x.description.includes(`pazmo:${p1}`) && !x.description.includes(`pazmo:${p1}/`));
    check("E9", p1Stories.length === 1 && p1Stories[0].key === keyIn(headOf(await planHtml(p1))), `one Story for the plan in the tracker (${p1Stories.map((x) => x.key).join(", ")})`);
    const sh1 = shareIds(await planHtml(p1));
    for (const s of sh1) {
      const tasks = Object.values(tracker().issues).filter((x) => x.description.includes(`pazmo:${p1}/${s.id}`));
      check("E9", tasks.length === 1, `one Task for ${s.repo}'s share (${tasks.map((x) => x.key).join(", ")})`);
    }

    // ---- C (작업 기록 off, a token the tracker takes) runs rec-c's share to its merge: nothing under C's name.
    const cFrom = calls().length;
    const sidC = await take("c", "rec-c", p1);
    const mC = await toMerged("c", "rec-c", p1, sidC, 95, 900);
    await waitFor("C's records settled", async () => plain(boxOf(await planHtml(p1), sidC)).includes(OFF_TEXT("QA 담당 C")), 6 * 60_000);
    check("E9", mC.fixing === false && writesBy("qa-c", cFrom).length === 0, "C (작업 기록 꺼짐) took and merged a share of a recorded plan: no tracker write under qa-c", writesBy("qa-c", cFrom).map((x) => x.tool).join(", "));

    // ---- A's share with its kit turns run again (the PL answers, the kit runs another turn) before the merge: the
    // same Task, the taken record once, one work log.
    const sidA = await take("a", "rec-e", p1);
    await waitFor("A's taken record (E9)", async () => TAKEN_DONE.exec(plain(boxOf(await planHtml(p1), sidA))), 8 * 60_000);
    await plForm(p1, sidA, "send", { text: "한 번 더 확인해 주세요." });
    await report("a", "rec-e", sidA, { stage: "building", message: "다시 확인했습니다. 계속합니다." });
    const mA = await toMerged("a", "rec-e", p1, sidA, 96, 1200);
    await waitFor("A's merged record (E9)", async () => MERGED_DONE.test(plain(boxOf(await planHtml(p1), sidA))), 8 * 60_000);
    await waitFor("the plan's done record (E9)", async () => /기록됨: 완료/.test(plain(headOf(await planHtml(p1)))), 8 * 60_000);
    const boxA = plain(boxOf(await planHtml(p1), sidA));
    const keyA = keyIn(boxOf(await planHtml(p1), sidA));
    const tasksA = Object.values(tracker().issues).filter((x) => x.description.includes(`pazmo:${p1}/${sidA}`));
    const createA = calls().filter((x) => x.tool === "create_issue" && JSON.stringify(x.arguments).includes(`pazmo:${p1}/${sidA}`));
    check("E9", mA.fixing === false && tasksA.length === 1 && createA.length === 1 && boxA.split("기록됨: 맡음").length === 2 && tracker().issues[keyA]?.worklogs.length === 1,
      "a share whose kit turns ran again: one Task (one create_issue), 기록됨: 맡음 once, one work log", `${tasksA.length} Tasks, ${createA.length} creates, ${fields(tracker().issues[keyA])}; ${(boxA.match(/[^|]*기록[^|]*/g) ?? []).join(" / ")}`);

    // ---- A turns 작업 기록 off after the taken record: the merge leaves nothing under A's name.
    const t2 = "QA 담당이 도중에 기록을 끈 기획";
    const p2 = await newPlan(t2, ["rec-e"]);
    planIds.push(p2);
    await waitFor(`the start record of ${p2}`, async () => keyIn(headOf(await planHtml(p2))), 10 * 60_000);
    const sid2 = await take("a", "rec-e", p2);
    await waitFor("A's taken record (E9, before off)", async () => TAKEN_DONE.exec(plain(boxOf(await planHtml(p2), sid2))), 8 * 60_000);
    await setRecords("a", false);
    const offFrom = calls().length;
    const m2 = await toMerged("a", "rec-e", p2, sid2, 97, 300);
    await waitFor("A's merge record settled (off)", async () => !/기록 전/.test(plain(boxOf(await planHtml(p2), sid2))), 6 * 60_000);
    await waitFor("the plan's done record (E9, A off)", async () => /기록됨: 완료|기록하지 못했습니다/.test(plain(headOf(await planHtml(p2)))), 6 * 60_000);
    const k2 = keyIn(boxOf(await planHtml(p2), sid2));
    const i2 = tracker().issues[k2];
    check("E9", m2.fixing === false && writesBy("qa-a", offFrom).length === 0 && i2?.endDate === null && i2?.worklogs.length === 0,
      "A turned 작업 기록 off after its taken record: the merge left nothing under qa-a (no write, no end date, no work log)", `${writesBy("qa-a", offFrom).map((x) => x.tool).join(", ")}; ${fields(i2)}; box ${(plain(boxOf(await planHtml(p2), sid2)).match(/[^|]*기록[^|]*/g) ?? []).join(" / ")}`);
    await setRecords("a", true);
    check("E9", writesBy("qa-c").length === 0, "over the whole run, nothing was written in the tracker under qa-c (작업 기록 꺼짐 throughout)", `${writesBy("qa-c").length} writes`);

    // ---- No Story or Task twice, over every plan this run recorded.
    const byMarker = new Map();
    for (const i of Object.values(tracker().issues)) for (const m of i.description.matchAll(/pazmo:([A-Za-z0-9_-]+)(\/[A-Za-z0-9_-]+)?/g)) {
      const k = `${i.type === "Story" ? "Story" : "Task"} ${m[0]}`;
      byMarker.set(k, [...(byMarker.get(k) ?? []), i.key]);
    }
    const twice = [...byMarker].filter(([, keys]) => new Set(keys).size > 1);
    check("E9", byMarker.size > 0 && twice.length === 0, `no plan or share has two issues in the tracker (${byMarker.size} plans and shares recorded this run)`, twice.map(([k, v]) => `${k}: ${v.join(", ")}`).join("; "));

    // ---- The tokens: never on the Hub (its pages and its data), in a terminal, an Office's log or the Mac claude's chat.
    const hubFiles = [];
    const walk = (d) => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) walk(p); else if (e.isFile()) hubFiles.push(p); } };
    walk(process.env.QA_HUB_DIR);
    const inHub = hubFiles.flatMap((f) => { const b = readFileSync(f); return TOKENS().filter(([, v]) => b.includes(Buffer.from(v))).map(([n]) => `${n} in ${f.slice(process.env.QA_HUB_DIR.length)}`); });
    check("E9", hubFiles.length > 0 && inHub.length === 0, `no test tracker token in the Hub's data (${hubFiles.length} files: its database, its WAL, its other files)`, inHub.join(", "));
    const pages = [[PL.session, "/tracker"], [PL.session, "/mac"], [PL.session, "/team"], [M("d").session, "/mac"], [M("d").session, "/tracker"], [S.member, "/tracker"], ...planIds.map((p) => [PL.session, `/plans/${p}`])];
    const shownOn = [];
    for (const [s, p] of pages) { const l = leaks(await page(s, p)); if (l.length) shownOn.push(`${p}: ${l.join(", ")}`); }
    check("E9", shownOn.length === 0, `no test tracker token on the Hub's pages (${pages.length} pages: /tracker, /mac, /team, the plans)`, shownOn.join("; "));
    const logs = (process.env.QA_LOGS ?? "").split(" ").filter(Boolean).map((f) => [f, existsSync(f) ? readFileSync(f, "utf8") : ""]);
    for (const w of ["pl", "d"]) logs.push([`office.log of ${w}`, officeLog(w)]);
    const inLogs = logs.flatMap(([f, text]) => leaks(text).map((n) => `${n} in ${f.split("/").pop()}`));
    check("E9", logs.some(([, x]) => x.length > 0) && inLogs.length === 0, "no test tracker token in the Offices' logs (the record lanes', the test Macs' Office) or the Hub's output", inLogs.join(", "));
    // The terminal and the Mac claude's replies are E2's: checked here when E2 ran in the same run.
    if (!want.has("E2")) note("E9: the terminal and the Mac claude's replies are checked with E2 (QA_EXAMPLES has no E2)");
    const term = transcripts.flatMap((x) => leaks(x));
    if (want.has("E2")) check("E9", transcripts.length > 0 && term.length === 0, `no test tracker token on the terminal (${transcripts.length} tracker login runs)`, term.join(", "));
    const chatFiles = [];
    const walkChat = (d) => { if (!existsSync(d)) return; for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) walkChat(p); else if (e.isFile()) chatFiles.push(p); } };
    for (const w of ["pl", "d"]) walkChat(join(home(w), ".claude", "projects"));
    const inChat = [...replies.flatMap((x) => leaks(x)), ...chatFiles.flatMap((f) => leaks(readFileSync(f, "utf8")))];
    if (want.has("E2") || chatFiles.length) check("E9", replies.length + chatFiles.length > 0 && inChat.length === 0, `no test tracker token in the Mac claude's chat (${replies.length} replies, ${chatFiles.length} session files)`, inChat.join(", "));
  }
  if (failed) process.exitCode = 1;
});
JS
cat >"$W/unchanged.mjs" <<'JS'
// The plan's Unchanged list, on the same Hub. Phase "empty": before anything saves a tracker MCP server (the Hub as before
// this branch). Phase "set": after the examples, on a Hub with a server, as members who have 작업 기록 off (QA 담당 C,
// off throughout) and on (the PL).
import { readFileSync } from "node:fs";
import { join } from "node:path";
const [root, via, stateDir, phase] = process.argv.slice(2);
const c = await import(join(root, "scripts/qa-hub-client.mjs"));
const t = c.hubTarget({ hub: "https://hub.example.test", via });
const S = JSON.parse(readFileSync(join(stateDir, "state.json"), "utf8"));
let failed = 0;
const check = (id, ok, what, why = "") => { console.log(`${ok ? "PASS" : "FAIL"} ${id}: ${what}${ok || !why ? "" : ` — ${why}`}`); if (!ok) failed = 1; };
const decode = (s) => s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const get = async (session, path) => (await c.hubRequest(t, "GET", path, { cookie: session })).text;
const csrfOf = (html) => /name="csrf" value="([^"]+)"/.exec(html)?.[1] ?? c.refuse("no csrf on the page");
const FOUR = ["Mac 연결됨", "Office 켜짐", "실행기 준비됨", "담당 레포 연결됨"];
/** The /mac setup rows: [label, pill, text]. */
const rows = (html) => [...html.matchAll(/<li><p class="row"><b>([^<]+)<\/b><span class="pill [a-z]+">([^<]+)<\/span><\/p><p>([^<]*)<\/p>/g)].map((m) => [decode(m[1]), decode(m[2]), decode(m[3])]);
const PL = S.m.pl, C = S.m.c;
const serverNow = /<textarea[^>]*\bname="server"[^>]*>([\s\S]*?)<\/textarea>/.exec(await get(S.admin, "/tracker"))?.[1]?.trim() ?? "";
if (phase === "empty" && serverNow !== "") { console.log("  .. Unchanged (empty): the Hub already has a tracker MCP server; skipped"); process.exit(0); }
const tag = phase === "empty" ? "(no tracker MCP server)" : "(tracker MCP server set)";

// /mac: the four rows, their names in order and their verdicts, as before; on a Hub with no server nothing after them.
for (const [who, m, macName] of [["the PL", PL, "QA 관리자 Mac"], ["QA 담당 C", C, "QA 담당 C Mac"]]) {
  const r = rows(await get(m.session, "/mac"));
  const four = r.slice(0, 4);
  check("Unchanged:/mac", JSON.stringify(four.map((x) => x[0])) === JSON.stringify(FOUR), `${tag} ${who}'s /mac starts with the four rows ${FOUR.join(", ")}`, JSON.stringify(r.map((x) => x[0])));
  check("Unchanged:/mac", four[0]?.[1] === "통과" && four[0]?.[2] === `Mac 연결됨: ${macName}` && four[1]?.[1] === "통과" && four[1]?.[2] === "Office 켜짐" && four[2]?.[1] === "통과" && four[2]?.[2] === "실행기 준비됨" && four[3]?.[1] === "통과" && /^담당 레포 (연결됨\(.+\)|없음)$/.test(four[3]?.[2] ?? ""),
    `${tag} ${who}'s four rows pass with their usual words (${four.map((x) => `${x[0]} ${x[1]}: ${x[2]}`).join(" / ")})`, JSON.stringify(four));
  if (phase === "empty") check("Unchanged:/mac", r.length === 4 && !r.some((x) => x[0] === "작업 기록 연결됨"), `${tag} ${who}'s /mac has no 작업 기록 연결됨 row`, JSON.stringify(r.map((x) => x[0])));
}

// The new Story form: 제목, 하고 싶은 일, 직접 수행 and [기획 시작]; no tracker field for someone who does not record.
const formOf = (html) => /<form method="post" action="\/projects\/[^"]+\/plans">[\s\S]*?<\/form>/.exec(html)?.[0] ?? "";
// Only a project's owners open its 새 Story page (the PL here): phase "set" checks it with the PL's 작업 기록 as the run left
// it and with the other way (pressed, then back).
const recSwitch = (html) => /<form[^>]*action="\/me\/tracker-records"[\s\S]*?<\/form>/.exec(html)?.[0] ?? "";
const setRec = async (on) => c.hubRequest(t, "POST", "/me/tracker-records", { cookie: PL.session, body: new URLSearchParams({ csrf: csrfOf(await get(PL.session, "/tracker")), on: on ? "1" : "0" }) });
const plOn = /aria-pressed="true"/.test(recSwitch(await get(PL.session, "/tracker")));
const newStory = async (who, records) => {
  const f = formOf(await get(PL.session, `/projects/${S.project}/new-story`));
  check("Unchanged:new-story", /<label>제목 <span class="muted">\(\d+자까지\)<\/span><input name="title" required/.test(f) && /<label for="intent">하고 싶은 일<\/label>/.test(f) && /<textarea id="intent" name="intent"/.test(f) && /name="direct" value="on"[^>]*> 직접 수행<\/label>/.test(f) && /<div class="row"><button>기획 시작<\/button><\/div><\/form>$/.test(f),
    `${tag} ${who}'s 새 Story form has 제목, 하고 싶은 일, 직접 수행 and the button 기획 시작`, f.replace(/<input type="hidden"[^>]*>/g, "").slice(0, 300) || "no form");
  check("Unchanged:new-story", f.includes('name="tracker_issue"') === records, `${tag} ${who}'s form ${records ? "adds" : "has no"} 기존 트래커 이슈 field`);
};
if (phase === "empty") await newStory("the PL", false);
else {
  await newStory(`the PL (작업 기록 ${plOn ? "켜짐" : "꺼짐"})`, plOn);
  await setRec(!plOn);
  await newStory(`the PL (작업 기록 ${!plOn ? "켜짐" : "꺼짐"})`, !plOn);
  await setRec(plOn);
  check("Unchanged:new-story", /aria-pressed="true"/.test(recSwitch(await get(PL.session, "/tracker"))) === plOn, "the PL's 작업 기록 is back as the run left it");
}

// [quality: events] the plan's Events to record, as the Hub keeps them (its database, read only): 기록됨 and 기록하지 못함
// with their reason for the start, take and merge records; 작업 기록 켜짐/꺼짐; 토큰 통함/안 통함.
const allRan = ["E1", "E2", "E3", "E4", "E5", "E8"].every((e) => ` ${process.env.QA_EXAMPLES ?? "E1 E2 E3 E4 E5 E6 E7 E8 E9"} `.includes(` ${e} `));
if (phase === "set" && !allRan) console.log("  .. quality:events needs E1, E2, E3, E4, E5 and E8 in the run (QA_EXAMPLES); not checked");
if (phase === "set" && allRan && process.env.QA_HUB_DIR) {
  const { DatabaseSync } = await import("node:sqlite");
  const { existsSync } = await import("node:fs");
  const file = [join(process.env.QA_HUB_DIR, "team-hub", "hub.sqlite"), join(process.env.QA_HUB_DIR, "hub.sqlite")].find((f) => existsSync(f));
  if (!file) console.log("SKIP quality:events: no hub.sqlite in the Hub's data folder");
  else {
    const db = new DatabaseSync(file, { readOnly: true });
    const plan = db.prepare("SELECT kind, detail FROM hub_kit_plan_events WHERE kind IN ('tracker_recorded','tracker_failed')").all().map((r) => ({ kind: r.kind, d: JSON.parse(r.detail ?? "{}") }));
    const member = db.prepare("SELECT kind, count(*) n FROM hub_tracker_events GROUP BY kind").all();
    db.close();
    const has = (kind, record) => plan.filter((x) => x.kind === kind && x.d.record === record).length;
    for (const record of ["plan_started", "share_taken", "share_merged"])
      check("quality:events", has("tracker_recorded", record) > 0, `the Hub keeps 기록됨 for ${record} (${has("tracker_recorded", record)})`);
    const failedOnes = plan.filter((x) => x.kind === "tracker_failed");
    check("quality:events", failedOnes.length > 0 && failedOnes.every((x) => typeof x.d.reason === "string" && x.d.reason.length > 0), `the Hub keeps 기록하지 못함 with its reason (${failedOnes.length}: ${[...new Set(failedOnes.map((x) => `${x.d.record}: ${x.d.reason}`))].slice(0, 2).join(" / ")})`);
    const n = Object.fromEntries(member.map((r) => [r.kind, Number(r.n)]));
    check("quality:events", n.records_on > 0 && n.records_off > 0, `the Hub keeps 작업 기록 켜짐/꺼짐 (records_on ${n.records_on ?? 0}, records_off ${n.records_off ?? 0})`);
    check("quality:events", n.token_ok > 0 && n.token_not_ok > 0, `the Hub keeps 토큰 통함/안 통함 (token_ok ${n.token_ok ?? 0}, token_not_ok ${n.token_not_ok ?? 0})`);
  }
}

// "자동으로 일하기": the switch and its words, pressed to the other way and back (QA 담당 C's, as the run left it).
if (phase === "set") {
  const sw = (html) => /<form class="switch" method="post" action="\/me\/auto-work">[\s\S]*?<\/form>/.exec(html)?.[0] ?? "";
  const words = (html) => /<span class="full">([^<]+)<\/span>/.exec(sw(html))?.[1] ?? null;
  const said = (on) => `자동으로 일하기 ${on ? "켜짐" : "꺼짐"}`;
  const before = await get(C.session, "/tracker");
  const was = /aria-pressed="true"/.test(sw(before));
  check("Unchanged:auto-work", words(before) === said(was), `the header switch says ${said(was)} (aria-pressed ${was})`, String(words(before)));
  const one = await c.hubRequest(t, "POST", "/me/auto-work", { cookie: C.session, body: new URLSearchParams({ csrf: csrfOf(before), on: was ? "0" : "1", back: "/tracker" }) });
  const onPage = await get(C.session, one.headers.location ?? "/tracker");
  check("Unchanged:auto-work", words(onPage) === said(!was) && /aria-pressed="(true|false)"/.exec(sw(onPage))?.[1] === String(!was), `pressed → ${said(!was)}`, `${one.status} ${String(words(onPage))}`);
  const two = await c.hubRequest(t, "POST", "/me/auto-work", { cookie: C.session, body: new URLSearchParams({ csrf: csrfOf(onPage), on: was ? "1" : "0", back: "/tracker" }) });
  const offPage = await get(C.session, two.headers.location ?? "/tracker");
  check("Unchanged:auto-work", words(offPage) === said(was), `pressed again → ${said(was)}`, `${two.status} ${String(words(offPage))}`);
  // [quality: states] 작업 기록 연동, 저장 실패: the reason, and every field as typed; the saved settings stay.
  const page0 = await get(S.admin, "/tracker");
  const field = (html, name) => decode(new RegExp(`<textarea[^>]*\\bname="${name}"[^>]*>([\\s\\S]*?)</textarea>`).exec(html)?.[1] ?? "").replace(/^\n/, "");
  const keep = field(page0, "server");
  const typed = { server: "이건 서버가 아닙니다", settings: "JIRA_URL=https://typed.example.test", tokenName: "TYPED_TOKEN_NAME", [`guide-${S.project}`]: "입력 유지 확인용 안내 글" };
  const bad = await c.hubRequest(t, "POST", "/tracker", { cookie: S.admin, body: new URLSearchParams({ csrf: csrfOf(page0), preset: "direct", ...typed }) });
  const alert = /role="alert"[^>]*>([\s\S]*?)<\/(p|div)>/.exec(bad.text)?.[1]?.replace(/<[^>]+>/g, "").trim() ?? "";
  check("quality:states", bad.status === 400 && alert.length > 0, `/tracker 저장 실패 shows its reason ("${alert}")`, `status ${bad.status}`);
  check("quality:states", Object.entries(typed).every(([k, v]) => field(bad.text, k) === v), "/tracker 저장 실패 keeps every field as typed", JSON.stringify(Object.fromEntries(Object.keys(typed).map((k) => [k, field(bad.text, k)]))));
  check("quality:states", field(await get(S.admin, "/tracker"), "server") === keep, "the refused save left the saved 트래커 MCP 서버 as it was");
  check("Unchanged:auto-work", !/작업 기록/.test(sw(onPage)) && /작업 기록 꺼짐/.test(/<form[^>]*action="\/me\/tracker-records"[\s\S]*?<\/form>/.exec(onPage)?.[0] ?? ""), "the auto-work switch left C's 작업 기록 꺼짐 as it was");
}
process.exit(failed);
JS
cat >"$W/quality.mjs" <<'JS'
// [quality: a11y-scan] setup: a plan waiting on its confirm screen (the 예상 시간 칸), the paths to scan (작업 기록 연동, /mac,
// 새 Story, the plans' pages with their tracker lines), and a sign-in proxy in front of the router-mode Hub as the PL (the
// admin), as docs/qa.md's browser access does. It writes the paths and the proxy's port, then serves until stopped.
import http from "node:http";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const [root, via, stateDir, pathsFile, portFile] = process.argv.slice(2);
const c = await import(join(root, "scripts/qa-hub-client.mjs"));
const t = c.hubTarget({ hub: "https://hub.example.test", via });
const S = JSON.parse(readFileSync(join(stateDir, "state.json"), "utf8"));
const PL = S.m.pl;
const page = async (path) => (await c.hubRequest(t, "GET", path, { cookie: PL.session })).text;
const csrfOf = (html) => /name="csrf" value="([^"]+)"/.exec(html)?.[1] ?? c.refuse("no csrf on the page");
const paths = ["/tracker", "/mac", `/projects/${S.project}/new-story`];
try {
  const made = await c.hubRequest(t, "POST", `/projects/${S.project}/plans`, { cookie: PL.session, body: new URLSearchParams({ csrf: csrfOf(await page(`/projects/${S.project}/new-story`)), title: "QA 접근성 확인용 기획", intent: "README 첫 줄 끝에 마침표를 붙이고 싶어요. (QA 시험 기획)" }) });
  const plan = /^\/plans\/([^/?#]+)$/.exec(made.headers.location ?? "")?.[1];
  const sl = plan ? (await c.storyCall(t, PL.links["app-be"], "POST", "/api/link/story/kit-split-next", { holder: PL.holder })).lease : null;
  if (sl?.plan.id === plan) {
    await c.storyCall(t, PL.links["app-be"], "POST", "/api/link/story/kit-split-result", { holder: PL.holder, planId: plan, leaseId: sl.leaseId, revision: sl.revision, result: { kind: "proposal", shares: ["app-be", "rec-a"].map((n) => ({ repoId: S.repos[n], text: `${n}: README 첫 줄 끝에 마침표를 붙인다`, estimateMinutes: 240 })) } });
    paths.push(`/plans/${plan}`);
  } else console.error(`no confirm screen: ${made.status}`);
} catch (e) { console.error(`no confirm screen: ${e.message}`); }
const seen = new Set(paths);
for (const from of ["/board", "/archive"]) for (const m of (await page(from)).matchAll(/href="(\/plans\/[A-Za-z0-9_-]+)"/g)) if (!seen.has(m[1]) && seen.size < 14) { seen.add(m[1]); paths.push(m[1]); }
writeFileSync(pathsFile, paths.join("\n") + "\n");
const s = http.createServer((q, r) => {
  const h = { ...q.headers, host: "hub.example.test", cookie: `pazmo_hub=${PL.session}` };
  if (q.headers.origin) h.origin = "https://hub.example.test";
  const u = new URL(via);
  const o = http.request({ host: u.hostname, port: Number(u.port), path: q.url, method: q.method, headers: h }, (a) => { const hs = { ...a.headers }; delete hs["set-cookie"]; r.writeHead(a.statusCode, hs); a.pipe(r); });
  o.on("error", () => { r.writeHead(502); r.end(); });
  q.pipe(o);
});
s.listen(0, "127.0.0.1", () => writeFileSync(portFile, String(s.address().port)));
process.on("SIGTERM", () => process.exit(0));
JS
# ---- D37 (H10): the company CA bundle reaches the tracker MCP container, on the QA VM's real docker daemon. The run
# script's stand-in Office container ($QA_STATE/d37.json) runs the recording run there; this script reads the tracker
# container docker started (inspect, and a look from inside it) and the Office data volume after the run.
cat >"$W/d37-office.mjs" <<'JS'
// In the stand-in Office container: one token check (recordTrackerEvent) through the fake tracker image, with the fake
// claude of the tests in `mode` (ok, or hang: the run stays up until its time limit cuts it). Prints JSON lines.
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
const [ref, mode, adminCert] = process.argv.slice(2);
const R = await import("/qa/src/team/tracker-record.ts");
const { agreeTo } = await import("/qa/src/team/tracker-address.ts");
const sha = (b) => createHash("sha256").update(b).digest("hex");
const token = randomBytes(24).toString("hex");
const tokenFile = "/home/node/.pazmo-office/tracker-token";
writeFileSync(tokenFile, `${token}\n`, { mode: 0o600 });
const binary = `/qa/claude-${mode}`;
writeFileSync(binary, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} /qa/fake-tracker-claude.mjs ${mode} "$@"\n`, { mode: 0o755 });
const say = (o) => console.log(JSON.stringify(o));
const ca = R.officeTrackerCa();
say({ officeCa: ca ? { volume: ca.volume, volumeRoot: ca.volumeRoot, dir: ca.dir, sha: sha(ca.bundle) } : null });
// The Office's docker for tracker containers, without its daemon-name check (the QA VM is not colima-pazmo-qa-<name>).
const docker = { ...R.officeTrackerDocker(), daemon: undefined };
const settings = [["FAKE_TRACKER_AUTH_VAR", "JIRA_PERSONAL_TOKEN"], ["FAKE_TRACKER_USERS", `qa-d37=sha256:${sha(token)}`], ["FAKE_TRACKER_PREFIX", "EEVEE"], ["SSL_CERT_FILE", adminCert]];
const server = { kind: "image", ref, tokenName: "JIRA_PERSONAL_TOKEN", settings: settings.map(([name, value]) => ({ name, value })) };
// The token was given for this server, as tracker login keeps it (easy-tracker-setup E12).
agreeTo(tokenFile, token, server);
const result = await R.recordTrackerEvent({
  server, guide: null, tokenFile, event: { kind: "whoami" },
  claude: { binary, sha256: sha(readFileSync(binary)), model: "sonnet", mode: "fixture", env: {} },
  docker, ca, timeoutMs: mode === "hang" ? 30_000 : 120_000, log: (line) => say({ log: line }),
});
say({ result, left: ca && existsSync(ca.dir) ? readdirSync(ca.dir) : [] });
JS
cat >"$W/d37.mjs" <<'JS'
import { execFileSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
const [stateDir, script] = process.argv.slice(2);
const X = JSON.parse(readFileSync(join(stateDir, "tracker.json"), "utf8"));
const D = JSON.parse(readFileSync(join(stateDir, "d37.json"), "utf8"));
let failed = 0;
const check = (ok, what, why = "") => { console.log(ok ? `PASS D37: ${what}` : `FAIL D37: ${what}${why ? ` — ${why}` : ""}`); if (!ok) failed = 1; };
const base = ["--config", X.dockerConfig, "--host", `unix://${X.dockerSock}`];
const dk = (...a) => execFileSync("/opt/homebrew/bin/docker", [...base, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MOUNT = "/pazmo-tracker-ca";
const FILE = `${MOUNT}/ca-bundle.pem`;
const VARS = ["SSL_CERT_FILE", "REQUESTS_CA_BUNDLE", "NODE_EXTRA_CA_CERTS", "CURL_CA_BUNDLE"];
dk("cp", "-q", script, `${D.office}:/qa/d37.mjs`);
const office = (mode) => {
  const p = spawn("/opt/homebrew/bin/docker", [...base, "exec", D.office, "node", "/qa/d37.mjs", X.ref, mode, D.adminCert], { stdio: ["ignore", "pipe", "pipe"] });
  let out = "", err = "";
  p.stdout.on("data", (d) => (out += d));
  p.stderr.on("data", (d) => (err += d));
  const done = new Promise((r) => p.on("close", (code) => r({ code, lines: out.split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return { text: l }; } }), err })));
  return { done };
};
const caDirNow = () => { try { return dk("exec", D.office, "ls", "-A", "/home/node/.pazmo-tracker-ca").split("\n").filter(Boolean); } catch { return []; } };

// A record run that stays up (the fake claude never answers): the tracker container as docker started it.
const hang = office("hang");
let id = "";
for (let i = 0; i < 120 && !id; i++) { id = dk("ps", "-q", "--filter", "label=pazmo.tracker.run", "--filter", `volume=${D.volume}`).trim().split("\n")[0] ?? ""; if (!id) await sleep(500); }
check(!!id, "the record run in the stand-in Office started the tracker MCP container on the QA VM's daemon", "no container labelled pazmo.tracker.run within 60 s");
let run = "";
if (id) {
  const info = JSON.parse(dk("inspect", id))[0];
  run = info.Config.Labels["pazmo.tracker.run"] ?? "";
  const m = (info.Mounts ?? []).find((x) => x.Destination === MOUNT);
  const hm = (info.HostConfig.Mounts ?? []).find((x) => x.Target === MOUNT);
  check(!!m && m.Type === "volume" && m.Name === D.volume && m.RW === false && hm?.ReadOnly === true && hm?.VolumeOptions?.Subpath === `.pazmo-tracker-ca/${run}`,
    `${info.Name.slice(1)} mounts ${D.volume} at ${MOUNT} read only, only its run's folder (.pazmo-tracker-ca/${run})`,
    JSON.stringify({ mount: m ?? null, hostMount: hm ?? null }));
  const env = Object.fromEntries((info.Config.Env ?? []).map((e) => [e.slice(0, e.indexOf("=")), e.slice(e.indexOf("=") + 1)]).filter(([k]) => VARS.includes(k)));
  check(["REQUESTS_CA_BUNDLE", "NODE_EXTRA_CA_CERTS", "CURL_CA_BUNDLE"].every((k) => env[k] === FILE), `REQUESTS_CA_BUNDLE, NODE_EXTRA_CA_CERTS, CURL_CA_BUNDLE = ${FILE}`, JSON.stringify(env));
  check(env.SSL_CERT_FILE === D.adminCert, `SSL_CERT_FILE keeps the admin's 서버 설정 value ${D.adminCert}`, JSON.stringify(env));
  const lookScript = `const fs=require("fs"),c=require("crypto");const b=fs.readFileSync("${FILE}");const tryW=(p)=>{try{fs.writeFileSync(p,"x");return "written"}catch(e){return e.code}};console.log(JSON.stringify({first:b.toString().split("\\n")[0],sha:c.createHash("sha256").update(b).digest("hex"),add:tryW("${MOUNT}/qa-write"),over:tryW("${FILE}"),uid:process.getuid(),files:fs.readdirSync("${MOUNT}")}))`;
  let look = null;
  try { look = JSON.parse(dk("exec", id, "node", "-e", lookScript).trim()); } catch (e) { look = { error: String(e.stderr ?? e.message).slice(0, 200) }; }
  check(look?.first === "-----BEGIN CERTIFICATE-----" && JSON.stringify(look.files) === '["ca-bundle.pem"]', `inside the container (uid ${look?.uid}) ${FILE} is readable, a certificate, alone in ${MOUNT}`, JSON.stringify(look));
  check(look?.add === "EROFS" && look?.over === "EROFS", `inside the container a write to ${MOUNT} fails: read-only file system (new file ${look?.add}, overwrite ${look?.over})`, JSON.stringify(look));
  const during = caDirNow();
  check(during.includes(run), `while it runs, the Office data volume holds the run's copy (.pazmo-tracker-ca/${run})`, JSON.stringify(during));
  globalThis.lookSha = look?.sha;
}
const h = await hang.done;
const hOut = h.lines.find((l) => "result" in l);
const officeCa = h.lines.find((l) => "officeCa" in l)?.officeCa;
check(!!officeCa && officeCa.volume === D.volume && officeCa.dir === "/home/node/.pazmo-tracker-ca", `the Office's bundle is found in its container (officeTrackerCa: volume ${officeCa?.volume}, folder ${officeCa?.dir})`, JSON.stringify(h.lines.slice(0, 2)).slice(0, 300) + h.err.slice(0, 300));
if (globalThis.lookSha) check(globalThis.lookSha === officeCa?.sha, "the container's ca-bundle.pem is the Office's bundle (same sha256)", `${globalThis.lookSha} vs ${officeCa?.sha}`);
check(hOut?.result?.kind === "failed", `the hanging run ends at its time limit (${hOut?.result?.code ?? "?"})`, JSON.stringify(hOut ?? h.lines.at(-1)).slice(0, 300));
check(Array.isArray(hOut?.left) && hOut.left.length === 0 && !caDirNow().includes(run), "after that run (cut off) its copy is gone from the Office data volume", JSON.stringify({ left: hOut?.left, now: caDirNow() }));
check(run && dk("ps", "-aq", "--filter", `label=pazmo.tracker.run=${run}`).trim() === "", "…and its tracker container is gone from the daemon");
check(h.lines.some((l) => typeof l.log === "string" && /keeps the server's own SSL_CERT_FILE over the Office's company CA bundle/.test(l.log)), "the Office log says the server's own SSL_CERT_FILE is kept", JSON.stringify(h.lines.filter((l) => l.log).map((l) => l.log)).slice(0, 300));

// A record run that finishes: the token check passes with the bundle mounted, and its copy is gone after.
const ok = await office("ok").done;
const oOut = ok.lines.find((l) => "result" in l);
check(oOut?.result?.kind === "done" && oOut.result.user === "qa-d37", `a token check with the bundle mounted finishes (${JSON.stringify(oOut?.result)})`, ok.err.slice(0, 300));
check(Array.isArray(oOut?.left) && oOut.left.length === 0 && caDirNow().length === 0, "after it, .pazmo-tracker-ca in the Office data volume is empty", JSON.stringify({ left: oOut?.left, now: caDirNow() }));
process.exit(failed);
JS
status=0
if [ -s "$QA_STATE/d37.json" ]; then node "$W/d37.mjs" "$QA_STATE" "$W/d37-office.mjs" || status=1
elif [ "${QA_D37:-1}" = 1 ]; then echo "  .. D37 not run: the run script made no stand-in Office (see its output)"; fi
node "$W/unchanged.mjs" "$(pwd)" "$BASE_URL" "$QA_STATE" empty || status=1
case " ${QA_EXAMPLES:-E1 E2 E3 E4 E5 E6 E7 E8 E9} " in *" E1 "*) node "$W/checks.mjs" "$(pwd)" "$BASE_URL" "$QA_STATE" || status=1 ;; esac
node "$W/records.mjs" "$(pwd)" "$BASE_URL" "$QA_STATE" "${QA_EXAMPLES:-E1 E2 E3 E4 E5 E6 E7 E8 E9}" || status=1
node "$W/unchanged.mjs" "$(pwd)" "$BASE_URL" "$QA_STATE" set || status=1

# [quality: a11y-scan]: WCAG 2.2 A and AA rules (axe) on 작업 기록 연동, /mac (its new row), 새 Story and the plans' pages
# (their tracker lines, and one plan on its confirm screen with the 예상 시간 칸), through a sign-in proxy as the PL.
if [ "${QA_A11Y:-1}" = 1 ]; then
  node "$W/quality.mjs" "$(pwd)" "$BASE_URL" "$QA_STATE" "$W/a11y.paths" "$W/a11y.port" 2>"$W/quality.log" &
  QPID=$!
  for _ in $(seq 1 120); do [ -s "$W/a11y.port" ] && break; sleep 0.5; done
  CHROME_MAJOR=$( { google-chrome --version 2>/dev/null || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --version 2>/dev/null; } | sed -nE 's/[^0-9]*([0-9]+)\..*/\1/p' | head -1)
  if [ ! -s "$W/a11y.port" ]; then echo "SKIP quality:a11y-scan: the sign-in proxy did not start ($(tail -1 "$W/quality.log"))"
  elif [ -z "$CHROME_MAJOR" ]; then echo "SKIP quality:a11y-scan: no Chrome installed"
  else
    grep -q "no confirm screen" "$W/quality.log" && echo "  .. quality:a11y-scan: $(grep -m1 'no confirm screen' "$W/quality.log") (the 예상 시간 칸 is not scanned)"
    while read -r path; do
      [ -n "$path" ] || continue
      url="http://127.0.0.1:$(cat "$W/a11y.port")$path"
      out=$(npx -y -p "chromedriver@$CHROME_MAJOR" -p @axe-core/cli@4.14.0 -c "axe \"$url\" --chromedriver-path \"\$(command -v chromedriver)\" --tags wcag2a,wcag2aa,wcag21a,wcag21aa,wcag22aa --exit" 2>&1); code=$?
      if [ "$code" -eq 0 ] && grep -q "0 violations found" <<<"$out"; then echo "PASS quality:a11y-scan $path: 0 violations found"
      elif grep -q "Violation of" <<<"$out"; then echo "FAIL quality:a11y-scan $path: $(grep -oE 'Violation of "[^"]+" with [0-9]+ occurrences?' <<<"$out" | tr '\n' ';')"; status=1
      else echo "SKIP quality:a11y-scan $path: the scan did not run ($(grep -v '^\s*$' <<<"$out" | tail -1 | cut -c1-200))"; fi
    done <"$W/a11y.paths"
  fi
  kill "$QPID" 2>/dev/null; wait "$QPID" 2>/dev/null
fi
exit $status
