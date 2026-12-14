#!/usr/bin/env bash
# QA checks for docs/stories/tracker-records-kit-plans.md, on a router-mode Hub that qa/tracker-records-kit-plans.run.sh
# started and filled (it never starts one). Run: BASE_URL=http://127.0.0.1:<port> QA_STATE=<the run's state folder>
#   bash qa/tracker-records-kit-plans.sh
# QA_STATE/state.json holds the admin's and the member's session and the project (the run script writes it, mode 600).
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
  guide: "예) 기획은 프로젝트 ABC의 Story, 레포 몫은 그 Story의 Task로 만들어 주세요. 시작일은 Target start, 끝난 날은 Target end 칸에 적고, 작업 시간은 log work로 남겨 주세요. 상태 이름: 할 일 → 진행 중 → 완료",
};
const guideName = `guide-${S.project}`;
const switchText = (html) => /<form[^>]*action="\/me\/tracker-records"[\s\S]*?<\/form>/.exec(html)?.[0] ?? "";
const pressed = (html) => /aria-pressed="(true|false)"/.exec(switchText(html))?.[1] ?? null;
const SAVE_BUTTON = /<form method="post" action="\/tracker">[\s\S]*?<button>저장<\/button><\/form>/;

// ---- E1, admin: the page reached from the team page, with its fields empty and their grey examples.
const team = await get(S.admin, "/team");
check("E1", team.status === 200 && team.text.includes('<a href="/tracker">작업 기록 연동</a>'), "admin /team links to 작업 기록 연동 (/tracker)", `status ${team.status}`);
const first = await get(S.admin, "/tracker");
check("E1", first.status === 200 && /<h1>작업 기록 연동<\/h1>/.test(first.text), "admin GET /tracker 200, heading 작업 기록 연동", `status ${first.status}`);
for (const [name, label, example] of [
  ["server", "트래커 MCP 서버", P.server],
  ["settings", "서버 설정 (비밀이 아닌 값, 한 줄에 하나)", P.settings],
  ["tokenName", "토큰을 넘길 이름", P.tokenName],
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

// ---- E1, admin saves: "저장했습니다." and the values typed.
const typed = {
  server: `ghcr.io/qa-team/tracker-mcp@sha256:${"a1".repeat(32)}`,
  settings: "JIRA_URL=https://jira.example.com\nJIRA_PROJECT_HINT=EEVEE",
  tokenName: "JIRA_PERSONAL_TOKEN",
  guide: "기획은 프로젝트 EEVEE의 Story, 레포 몫은 그 Story의 Task로 만들어 주세요. 상태 이름: 할 일 → 진행 중 → 완료",
};
const saved = await c.hubRequest(t, "POST", "/tracker", { cookie: S.admin, body: new URLSearchParams({ csrf: csrfOf(first.text), server: typed.server, settings: typed.settings, tokenName: typed.tokenName, [guideName]: typed.guide }) });
check("E1", (saved.status === 302 || saved.status === 303) && saved.headers.location === "/tracker?saved=1", "admin [저장] → back to /tracker?saved=1", `status ${saved.status}, location ${saved.headers.location}, ${plain(saved.text).slice(0, 200)}`);
const after = await get(S.admin, saved.headers.location ?? "/tracker?saved=1");
const afterPlain = plain(after.text);
check("E1", after.status === 200 && afterPlain.includes("저장했습니다."), 'after [저장] the page says "저장했습니다."', `status ${after.status}`);
for (const [name, value] of [["server", typed.server], ["settings", typed.settings], ["tokenName", typed.tokenName], [guideName, typed.guide]]) {
  const b = box(after.text, name);
  check("E1", b !== null && b.text === value, `after [저장] field ${name === guideName ? "guide" : name} shows ${JSON.stringify(value)}`, b ? `shows ${JSON.stringify(b.text)}` : "no field");
}
const again = await get(S.admin, "/tracker");
check("E1", box(again.text, "server")?.text === typed.server && !plain(again.text).includes("저장했습니다."), "the saved values stay on a fresh /tracker (no 저장했습니다. there)");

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
for (const [label, value] of [["트래커 MCP 서버", typed.server], ["서버 설정", typed.settings.replace("\n", " ")], ["토큰을 넘길 이름", typed.tokenName], [`${S.projectName} 기록 안내 글`, typed.guide]])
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
node "$W/checks.mjs" "$(pwd)" "$BASE_URL" "$QA_STATE"
