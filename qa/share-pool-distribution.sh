#!/usr/bin/env bash
# QA checks for docs/stories/share-pool-distribution.md, on a router-mode Hub that qa/share-pool-distribution.run.sh
# started and filled (it never starts one). Run: BASE_URL=http://127.0.0.1:<port> QA_STATE=<the run's state folder>
#   [QA_PROXY=<sign-in proxy>] [QA_HUB_DATA=<the Hub's data folder>] [QA_PAUSE=1] [QA_PHASE=main|rollback]
#   bash qa/share-pool-distribution.sh
# The Offices of the PL and of QA 담당 A–D are played through the link API (no kit, no claude, no GitHub): what each
# check reads is the plan page (`/plans/<id>`) as the PL (or a member) sees it, its text with the markup taken out.
# QA_PAUSE=1: at each state the agent checks by hand (keyboard, narrow, states), writes $QA_STATE/paused.<label> (the
# page) and waits until $QA_STATE/go.<label> exists.
set -u
BASE_URL="${BASE_URL:?set BASE_URL}"
QA_STATE="${QA_STATE:?set QA_STATE}"
cd "$(git rev-parse --show-toplevel)" || exit 1
export PATH="$HOME/.nvm/versions/node/v24.19.0/bin:/opt/homebrew/opt/node@24/bin:$PATH"
W=$(mktemp -d) || exit 1
trap 'rm -rf "${W:?}"' EXIT
cat >"$W/checks.mjs" <<'JS'
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
const [root, via, stateDir, phase] = process.argv.slice(2);
const c = await import(join(root, "scripts/qa-hub-client.mjs"));
const t = c.hubTarget({ hub: "https://hub.example.test", via });
const file = join(stateDir, "state.json");
const S = JSON.parse(readFileSync(file, "utf8"));
const save = () => writeFileSync(file, JSON.stringify(S), { mode: 0o600 });
let failed = 0;
const pass = (id, what) => console.log(`PASS ${id}: ${what}`);
const fail = (id, what) => { console.log(`FAIL ${id}: ${what}`); failed = 1; };
const csrfOf = (html) => /name="csrf" value="([^"]+)"/.exec(html)?.[1] ?? c.refuse("no csrf on the page");
const page = async (session, path) => (await c.hubRequest(t, "GET", path, { cookie: session })).text;
const form = (session, path, fields) => c.hubRequest(t, "POST", path, { cookie: session, body: fields instanceof URLSearchParams ? fields : new URLSearchParams(fields) });
/** The page's text as a reader gets it: block elements apart, inline markup gone, entities read. */
const plain = (html) => html
  .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, "")
  .replace(/<\/?(p|div|li|ol|ul|h[1-6]|fieldset|legend|section|form|label|br|option|select|button|details|summary|pre|table|tr|td|th|header|footer|nav|main)\b[^>]*>/gi, " ")
  .replace(/<[^>]+>/g, "")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")
  .replace(/\s+/g, " ");
const plan = async (id, who = "pl") => (who === "pl" ? page(S.pl, `/plans/${id}`) : page(S.sessions[who], `/plans/${id}`));
const shows = async (id, planId, expected, who = "pl") => {
  const text = plain(await plan(planId, who));
  if (text.includes(expected)) pass(id, `/plans/${planId}: "${expected}"`);
  else fail(id, `/plans/${planId}: missing "${expected}" (page: ${text.slice(text.indexOf("레포"), text.indexOf("레포") + 400)})`);
};
const lacks = async (id, planId, unexpected, who = "pl") => {
  const text = plain(await plan(planId, who));
  if (!text.includes(unexpected)) pass(id, `/plans/${planId}: no "${unexpected}"`);
  else fail(id, `/plans/${planId}: shows "${unexpected}"`);
};
const beat = (who) => c.macCall(t, S.macs[who], "POST", "/api/mac/heartbeat", { state: "idle", detail: null, until: null });
const beats = async (...who) => { for (const w of who) await beat(w); };
const BE = "pazmo-story-test-be", E6 = "app-e6";
const sha = () => randomBytes(20).toString("hex");

// ---- The PL on the web.
const newPlan = async (title, repos, direct = false) => {
  const fields = { csrf: csrfOf(await page(S.pl, `/projects/${S.project}/new-story`)), title, intent: `${title}: QA가 만든 시험 기획입니다.` };
  if (direct) fields.direct = "on";
  const made = await form(S.pl, `/projects/${S.project}/plans`, fields);
  const planId = /^\/plans\/([^/?#]+)$/.exec(made.headers.location ?? "")?.[1] ?? c.refuse(`POST /projects/<id>/plans answered ${made.status}`);
  const holder = randomBytes(16).toString("hex");
  const l = (await c.storyCall(t, S.links.pl[BE], "POST", "/api/link/story/kit-split-next", { holder })).lease ?? c.refuse("kit-split-next gave no lease");
  if (l.plan.id !== planId) c.refuse(`kit-split-next leased another plan (${l.plan.title})`);
  await c.storyCall(t, S.links.pl[BE], "POST", "/api/link/story/kit-split-result", { holder, planId, leaseId: l.leaseId, revision: l.revision,
    result: { kind: "proposal", shares: repos.map((r) => ({ repoId: S.repos[r], text: `${r}에서 할 몫: ${title}` })) } });
  S.titles[planId] = title;
  return planId;
};
const confirm = async (planId, repos) => {
  const html = await plan(planId);
  const revision = /name="revision" value="(\d+)"/.exec(html)?.[1] ?? c.refuse("no revision on the plan page");
  const f = new URLSearchParams({ csrf: csrfOf(html), revision });
  repos.forEach((r, i) => { f.append("row", S.repos[r]); f.append("repo", S.repos[r]); f.append(`order-${S.repos[r]}`, String(i + 1)); f.append(`text-${S.repos[r]}`, `${r}에서 할 몫`); });
  const a = await form(S.pl, `/plans/${planId}/confirm`, f);
  if (a.status !== 302 && a.status !== 303) c.refuse(`이대로 시작 answered ${a.status}: ${plain(a.text).slice(0, 300)}`);
};
const cancelPlan = async (planId) => {
  const html = await plan(planId);
  const revision = /action="\/plans\/[^"]+\/cancel">.*?name="revision" value="(\d+)"/s.exec(html)?.[1] ?? c.refuse("no 취소 form");
  const a = await form(S.pl, `/plans/${planId}/cancel`, { csrf: csrfOf(html), revision, confirm: "yes" });
  if (a.status !== 302 && a.status !== 303) c.refuse(`취소 answered ${a.status}`);
};
const shareIds = (html) => [...html.matchAll(/id="share-([^"]+)"/g)].map((m) => m[1]);
/** The PL's answer on a share: send (with text), review (verdict accept), retry. */
const plAct = async (planId, shareId, action, fields = {}) => {
  const html = await plan(planId);
  const path = `/plans/${planId}/shares/${shareId}/${action}`;
  const turn = new RegExp(`action="${path}">.*?name="turn" value="(\\d+)"`, "s").exec(html)?.[1] ?? c.refuse(`no ${action} form on ${planId}`);
  const a = await form(S.pl, path, { csrf: csrfOf(html), turn, ...fields });
  if (a.status !== 302 && a.status !== 303) c.refuse(`${action} answered ${a.status}: ${plain(a.text).slice(0, 300)}`);
};

// ---- The Offices, through their links (the Office's own calls).
const H = S.holders ?? (S.holders = Object.fromEntries(["pl", "a", "b", "c", "d"].map((w) => [w, randomBytes(16).toString("hex")])));
const L = S.leases ?? (S.leases = {});
const call = (who, repo, path, body) => c.storyCall(t, S.links[who][repo], "POST", `/api/link/story/${path}`, { holder: H[who], ...body });
/** kit-share-next: `held` the share ids this Office holds on the link (this version), or absent (the previous version). */
const next = async (who, repo, held) => {
  const r = await call(who, repo, "kit-share-next", held === undefined ? {} : { held });
  if (r.lease) L[r.lease.share.shareId] = { who, repo, leaseId: r.lease.leaseId, planId: r.lease.share.planId };
  return r.lease;
};
const heldBy = (who, repo) => Object.entries(L).filter(([, l]) => l.who === who && l.repo === repo && !l.gone).map(([id]) => id);
const hb = (sid, running) => { const l = L[sid]; return call(l.who, l.repo, "kit-share-heartbeat", { shareId: sid, leaseId: l.leaseId, ...(running === undefined ? {} : { running }) }); };
const report = async (sid, r) => { const l = L[sid]; const { turn } = await hb(sid); return call(l.who, l.repo, "kit-share-report", { shareId: sid, leaseId: l.leaseId, turn, report: r }); };
const merged = (sid, result) => { const l = L[sid]; return call(l.who, l.repo, "kit-share-merged", { shareId: sid, leaseId: l.leaseId, result }); };
const firstWord = (title) => `kit: 「${title}」의 첫 질문입니다. 어떤 결제 수단을 먼저 지원할까요?`;
const REVIEW = { path: "docs/stories/qa-share.review.md", text: "# 최종 리뷰\n\nStatus: 확인 완료\n" };
/** A share whose kit waits on the PL (talking) goes to its final review, and the PL accepts it: the Office's accepted. */
const toAccepted = async (planId, sid, commit) => {
  await plAct(planId, sid, "send", { text: "카드 결제부터 해주세요." });
  await report(sid, { stage: "review", message: "kit: 만들고 확인했습니다. 최종 리뷰를 읽어 주세요.", review: REVIEW });
  await plAct(planId, sid, "review", { verdict: "accept" });
  await report(sid, { stage: "accepted", message: "kit: 수락을 받았습니다.", commit });
};
/** After a conflict went back to the kit (S3b): the kit's new final review, the PL's 수락, the Office's accepted. */
const fixedAccepted = async (planId, sid, commit) => {
  await report(sid, { stage: "review", message: "kit: main을 합쳐 충돌을 풀고 다시 확인했습니다. 최종 리뷰를 다시 썼습니다.", review: REVIEW });
  await plAct(planId, sid, "review", { verdict: "accept" });
  await report(sid, { stage: "accepted", message: "kit: 수락을 받았습니다.", commit });
};

// ---- [quality: a11y-scan] and the agent's stops.
const chrome = ["google-chrome", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].map((b) => spawnSync(b, ["--version"], { encoding: "utf8" })).find((r) => r.status === 0);
const major = /(\d+)\./.exec(chrome?.stdout ?? "")?.[1];
const checkpoint = async (label, planId) => {
  const path = `/plans/${planId}`;
  const proxy = process.env.QA_PROXY;
  if (!proxy) console.log(`SKIP quality:a11y-scan ${label} ${path}: no sign-in proxy (QA_PROXY)`);
  else if (!major) console.log(`SKIP quality:a11y-scan ${label} ${path}: no Chrome`);
  else {
    const r = spawnSync("bash", ["-c", `npx -y -p chromedriver@${major} -p @axe-core/cli@4.14.0 -c 'axe "${proxy}${path}" --chromedriver-path "$(command -v chromedriver)" --tags wcag2a,wcag2aa,wcag21a,wcag21aa,wcag22aa --exit'`], { encoding: "utf8", timeout: 600_000 });
    const out = `${r.stdout}${r.stderr}`;
    if (r.status === 0 && out.includes("0 violations found")) pass(`quality:a11y-scan ${label}`, `${path}: 0 violations found`);
    else if (/Violation of|violations? found/.test(out))
      fail(`quality:a11y-scan ${label}`, `${path}: ${[...out.matchAll(/Violation of "([^"]+)" with (\d+) occurrences/g)].map((m) => `${m[1]} x${m[2]}`).join(", ") || out.slice(0, 300)}`);
    else console.log(`SKIP quality:a11y-scan ${label} ${path}: the scan did not start: ${(/^.*(error|cannot|unable).*$/im.exec(out)?.[0] ?? out).slice(0, 200)}`);
  }
  if (process.env.QA_PAUSE === "1") {
    writeFileSync(join(stateDir, `paused.${label}`), `${path}\n`);
    console.log(`PAUSE ${label}: ${path} (touch ${join(stateDir, `go.${label}`)})`);
    // While the agent looks, the PL's, A's and B's Macs and Offices stay on and keep their leases (C and D are left as
    // they are: their Macs' being off is what E6 shows).
    let last = 0;
    while (!existsSync(join(stateDir, `go.${label}`))) {
      if (Date.now() - last > 60_000) {
        last = Date.now();
        await beats("pl", "a", "b").catch(() => {});
        for (const [sid, l] of Object.entries(L)) if (!l.gone && ["pl", "a", "b"].includes(l.who)) await hb(sid).catch(() => {});
      }
      spawnSync("sleep", ["2"]);
    }
  }
};

await c.runFixture(async () => {
  S.titles ??= {};
  if (phase === "rollback") {
    // H2: the base commit's Hub on the data this branch's Hub left: a share no one could take yet runs the old way, on
    // the old rule's executor (the first owner by name other than the PL: QA 담당 A).
    await shows("H2", S.p10, "실행 Office: 담당 QA 담당 A");
    const l = await c.storyCall(t, S.links.a[BE], "POST", "/api/link/story/kit-share-next", { holder: randomBytes(16).toString("hex") });
    const ok = l.lease === null || typeof l.lease.share?.shareId === "string";
    ok ? pass("H2", `the base commit's Hub answers A's Office's kit-share-next (${l.lease ? `a lease of ${S.titles[l.lease.share.planId] ?? l.lease.share.planId}` : "none"})`) : fail("H2", "kit-share-next answered no lease shape");
    return;
  }

  // ---- H1: after the upgrade, the share A's Office had taken stays with A; the one no Office had taken is picked again
  // by the new rule (A holds one share of the repo, B none: B).
  await beats("pl", "a", "b", "c");
  await shows("H1", S.h1.x1, "실행 Office: 담당 QA 담당 A");
  await shows("H1", S.h1.x2, "실행 Office: 담당 QA 담당 B");
  await cancelPlan(S.h1.x1);
  await cancelPlan(S.h1.x2);

  // ---- E1, E2: two plans of the same repo; A and B both on, neither holding a share of it.
  const P = {};
  const LONG1 = "QA 결제 API 1 — 주문 결제 승인과 취소 흐름을 카드사 응답 시간 초과까지 포함해 처음부터 다시 정리하는 아주 긴 기획 제목";
  P[1] = await newPlan(LONG1, [BE]);
  await shows("E1", P[1], "실행 Office: 담당자 중 먼저 비는 사람(지금이면 담당 QA 담당 A)");
  await checkpoint("E1", P[1]);
  await confirm(P[1], [BE]);
  await shows("E1", P[1], "실행 Office: 담당 QA 담당 A");
  await lacks("E1", P[1], "담당자 중 먼저 비는 사람");
  P[2] = await newPlan("QA 결제 API 2", [BE]);
  await shows("E2", P[2], "실행 Office: 담당자 중 먼저 비는 사람(지금이면 담당 QA 담당 B)");
  await confirm(P[2], [BE]);
  await shows("E2", P[2], "실행 Office: 담당 QA 담당 B");
  const s1 = (await next("a", BE, []))?.share; const s2 = (await next("b", BE, []))?.share;
  s1?.planId === P[1] ? pass("E2", "A's Office takes the first plan's share") : fail("E2", `A's Office took ${s1?.planId ?? "none"}`);
  s2?.planId === P[2] ? pass("E2", "B's Office takes the second plan's share") : fail("E2", `B's Office took ${s2?.planId ?? "none"}`);
  S.sid = { 1: s1.shareId, 2: s2.shareId };
  await report(S.sid[1], { stage: "talking", message: firstWord(LONG1) });
  await report(S.sid[2], { stage: "talking", message: firstWord("QA 결제 API 2") });
  await shows("E2", P[1], firstWord(LONG1));
  await shows("E2", P[2], firstWord("QA 결제 API 2"));
  for (const k of [1, 2]) await lacks("E2", P[k], "같은 담당자의 다른 기획");

  // ---- E3: A 1, B 1 (a tie: A was given one longer ago) → A; then A 2, B 1 → B; A 2, B 2 (B given one last) → A; A 3 → B.
  await beats("a", "b");
  for (const [k, who] of [[3, "A"], [4, "B"], [5, "A"], [6, "B"]]) {
    P[k] = await newPlan(`QA 결제 API ${k}`, [BE]);
    await shows("E3", P[k], `실행 Office: 담당자 중 먼저 비는 사람(지금이면 담당 QA 담당 ${who})`);
    await confirm(P[k], [BE]);
    await shows("E3", P[k], `실행 Office: 담당 QA 담당 ${who}`);
  }

  // ---- E5: A holds three shares of the repo (P1 with the PL, P3 and P5 with kit work); its Office runs P3's turn.
  const l3 = await next("a", BE, heldBy("a", BE)); const l5 = await next("a", BE, heldBy("a", BE));
  l3?.share.planId === P[3] && l5?.share.planId === P[5] ? pass("E5", "A's Office holds P1, P3 and P5 (oldest plan first)") : fail("E5", `A's Office took ${l3?.share.planId}, ${l5?.share.planId}`);
  S.sid[3] = l3.share.shareId; S.sid[5] = l5.share.shareId;
  const fourth = await next("a", BE, heldBy("a", BE));
  fourth === null ? pass("E9", "A's Office holding 3 shares of the repo gets no fourth (kit-share-next: null)") : fail("E9", `A's Office got a fourth share (${fourth.share.planId})`);
  await hb(S.sid[3], true); await hb(S.sid[5], false);
  await shows("E5", P[5], "담당 QA 담당 A의 Office가 다른 기획 「QA 결제 API 3」의 차례를 마치면 이어서 합니다.");
  await shows("E5", P[3], "kit 세션을 시작하고 있습니다.");
  await lacks("E5", P[3], "차례를 마치면 이어서 합니다");
  await checkpoint("E5", P[5]);
  await report(S.sid[3], { stage: "talking", message: firstWord("QA 결제 API 3") });
  await hb(S.sid[5], true);
  await lacks("E5", P[5], "차례를 마치면 이어서 합니다");
  await shows("E5", P[5], "kit 세션을 시작하고 있습니다.");
  await report(S.sid[5], { stage: "talking", message: firstWord("QA 결제 API 5") });

  // ---- E4: A and B each hold 3 shares of the repo.
  await beats("a", "b");
  const LONG7 = "QA 결제 API 7 — 모든 담당자가 꽉 찼을 때 기다리는 기획으로, 좁은 화면에서도 줄이 잘리지 않는지 보려고 일부러 아주 길게 쓴 제목입니다";
  P[7] = await newPlan(LONG7, [BE]);
  await shows("E4", P[7], "담당자 모두 이 레포 몫을 3개씩 맡고 있습니다. 하나가 끝나면 시작합니다.");
  await confirm(P[7], [BE]);
  await shows("E4", P[7], "담당자 모두 이 레포 몫을 3개씩 맡고 있습니다. 하나가 끝나면 시작합니다.");
  await shows("E4", P[7], "실행 Office: 담당자 중 먼저 비는 사람");
  await checkpoint("E4", P[7]);
  P[8] = await newPlan("QA 결제 API 8", [BE]);
  await confirm(P[8], [BE]);
  await shows("E4", P[8], "담당자 모두 이 레포 몫을 3개씩 맡고 있습니다. 하나가 끝나면 시작합니다.");
  // A cancelled plan frees its executor (B): the oldest waiting share goes to B, and B's Office starts it.
  await cancelPlan(P[4]);
  await shows("E4", P[7], "실행 Office: 담당 QA 담당 B");
  await shows("E4", P[8], "담당자 모두 이 레포 몫을 3개씩 맡고 있습니다. 하나가 끝나면 시작합니다.");
  const l6 = await next("b", BE, heldBy("b", BE)); const l7 = await next("b", BE, heldBy("b", BE));
  S.sid[6] = l6?.share.shareId; S.sid[7] = l7?.share.shareId;
  l7?.share.planId === P[7] ? pass("E4", "B's Office takes P7's share (after P6's)") : fail("E4", `B's Office took ${l6?.share.planId}, ${l7?.share.planId}`);
  await report(S.sid[7], { stage: "talking", message: firstWord(LONG7) });
  await shows("E4", P[7], firstWord(LONG7));
  // A merged share frees its executor (A); an accepted share not merged yet still counts (D6).
  const m1 = sha();
  await toAccepted(P[1], S.sid[1], sha());
  await shows("E4", P[8], "담당자 모두 이 레포 몫을 3개씩 맡고 있습니다. 하나가 끝나면 시작합니다.");
  await merged(S.sid[1], { kind: "merged", prUrl: "https://example.test/team/pazmo-story-test-be/pull/1", mergeCommit: m1 });
  L[S.sid[1]].gone = true;
  await shows("E4", P[8], "실행 Office: 담당 QA 담당 A");
  const l8 = await next("a", BE, heldBy("a", BE));
  S.sid[8] = l8?.share.shareId;
  l8?.share.planId === P[8] ? pass("E4", "A's Office takes P8's share") : fail("E4", `A's Office took ${l8?.share.planId ?? "none"}`);
  await report(S.sid[8], { stage: "talking", message: firstWord("QA 결제 API 8") });
  await shows("E4", P[8], firstWord("QA 결제 API 8"));

  // ---- E7: P2 (B) is accepted after P1 merged; GitHub refuses, a trial merge conflicts with P1's merge commit.
  await toAccepted(P[2], S.sid[2], sha());
  const r7 = await merged(S.sid[2], { kind: "conflict", files: ["src/pay.ts"], commits: [sha(), m1] });
  r7.fixing === true ? pass("E7", "kit-share-merged answers fixing: true (the share goes back to the kit)") : fail("E7", `kit-share-merged answered ${JSON.stringify(r7)}`);
  await shows("E7", P[2], `먼저 머지된 「${LONG1}」과 충돌해 kit가 main을 합치고 다시 확인하고 있습니다.`);
  await checkpoint("E7", P[2]);
  await report(S.sid[2], { stage: "review", message: "kit: main을 합쳐 충돌을 풀고 다시 확인했습니다. 최종 리뷰를 다시 썼습니다.", review: REVIEW });
  await shows("E7", P[2], "kit의 최종 리뷰입니다. 읽고 수락, 고쳐서 수락, 방향이 다름 중에서 답하세요.");
  const html7 = await plan(P[2]);
  for (const v of ["accept", "fix", "redirect"]) new RegExp(`/shares/${S.sid[2]}/review">.*?name="verdict" value="${v}"`, "s").test(html7) ? pass("E7", `the PL can answer the new final review: verdict ${v}`) : fail("E7", `no ${v} answer on the new final review`);
  await checkpoint("E7review", P[2]);
  await plAct(P[2], S.sid[2], "review", { verdict: "accept" });
  await report(S.sid[2], { stage: "accepted", message: "kit: 수락을 받았습니다.", commit: sha() });
  const m2 = sha();
  await merged(S.sid[2], { kind: "merged", prUrl: "https://example.test/team/pazmo-story-test-be/pull/2", mergeCommit: m2 });
  L[S.sid[2]].gone = true;
  await shows("E7", P[2], `머지됨: https://example.test/team/pazmo-story-test-be/pull/2 · 머지 커밋 ${m2.slice(0, 12)}`);

  // ---- E8: P3 (A) conflicts with P2's merge, twice fixed, then conflicts again.
  await toAccepted(P[3], S.sid[3], sha());
  await merged(S.sid[3], { kind: "conflict", files: ["src/pay.ts"], commits: [m2] });
  await shows("E8", P[3], "먼저 머지된 「QA 결제 API 2」와 충돌해 kit가 main을 합치고 다시 확인하고 있습니다.");
  await fixedAccepted(P[3], S.sid[3], sha());
  const r8 = await merged(S.sid[3], { kind: "conflict", files: ["src/pay.ts"], commits: [m2] });
  r8.fixing === true ? pass("E8", "the second conflict goes back to the kit too") : fail("E8", `the second conflict answered ${JSON.stringify(r8)}`);
  await fixedAccepted(P[3], S.sid[3], sha());
  const r8b = await merged(S.sid[3], { kind: "conflict", files: ["src/pay.ts"], commits: [m2] });
  r8b.fixing === false ? pass("E8", "the third conflict does not go back to the kit (fixing: false)") : fail("E8", `the third conflict answered ${JSON.stringify(r8b)}`);
  L[S.sid[3]].gone = true;
  await shows("E8", P[3], "머지하지 못했습니다: 두 번 맞춰도 먼저 머지된 Story와 충돌이 남았습니다(src/pay.ts). 손으로 풀고 다시 하기를 누르세요.");
  new RegExp(`action="/plans/${P[3]}/shares/${S.sid[3]}/retry"`).test(await plan(P[3])) ? pass("E8", "다시 하기 is there") : fail("E8", "no 다시 하기");
  await lacks("E9", P[3], "머지됨:");
  await checkpoint("E8", P[3]);

  // ---- Unchanged: a refusal that is not a conflict fails the merge as before; the PL alone answers.
  await plAct(P[5], S.sid[5], "send", { text: "카드 결제부터 해주세요." });
  await report(S.sid[5], { stage: "review", message: "kit: 만들고 확인했습니다. 최종 리뷰를 읽어 주세요.", review: REVIEW });
  const asA = await plan(P[5], "a");
  !asA.includes(`/shares/${S.sid[5]}/review"`) && (await plan(P[5])).includes(`/shares/${S.sid[5]}/review"`)
    ? pass("Unchanged", "the final review's answers are the PL's: QA 담당 A (the executor) sees no 수락 form, the PL does")
    : fail("Unchanged", "the executor sees the final review's answer form, or the PL does not");
  await plAct(P[5], S.sid[5], "review", { verdict: "accept" });
  await report(S.sid[5], { stage: "accepted", message: "kit: 수락을 받았습니다.", commit: sha() });
  await merged(S.sid[5], { kind: "failed", reason: "GitHub이 머지를 거절했습니다: 보호 규칙의 필수 검사가 통과하지 않았습니다." });
  L[S.sid[5]].gone = true;
  await shows("Unchanged", P[5], "머지하지 못했습니다: GitHub이 머지를 거절했습니다: 보호 규칙의 필수 검사가 통과하지 않았습니다.");
  new RegExp(`action="/plans/${P[5]}/shares/${S.sid[5]}/retry"`).test(await plan(P[5])) ? pass("Unchanged", "다시 하기 after a merge refused for a protection rule") : fail("Unchanged", "no 다시 하기");
  const board = plain(await page(S.pl, "/board"));
  board.includes("머지 실패") ? pass("Unchanged", "/board: \"머지 실패\"") : fail("Unchanged", "/board: missing \"머지 실패\"");

  // ---- H2's starting state: a share no one can take yet (A 3: P3, P5 failed merges and P8; B 3 with P9).
  await beats("a", "b");
  P[9] = await newPlan("QA 결제 API 9", [BE]); await confirm(P[9], [BE]);
  await shows("E3", P[9], "실행 Office: 담당 QA 담당 B");
  S.p10 = P[10] = await newPlan("QA 결제 API 10 (되돌리기 확인)", [BE]); await confirm(P[10], [BE]);
  await shows("E4", P[10], "담당자 모두 이 레포 몫을 3개씩 맡고 있습니다. 하나가 끝나면 시작합니다.");

  // ---- Unchanged, E9: 직접 수행 — every repo box is PL Office; a later repo waits for the earlier one's 수락.
  const PD = await newPlan("QA 직접 수행 기획", [BE, E6], true);
  await shows("Unchanged", PD, "실행 Office: PL Office");
  await lacks("Unchanged", PD, "실행 Office: 담당");
  await confirm(PD, [BE, E6]);
  const pdText = plain(await plan(PD));
  (pdText.match(/실행 Office: PL Office/g) ?? []).length === 2 ? pass("Unchanged", `/plans/${PD}: both repo boxes "실행 Office: PL Office"`) : fail("Unchanged", `/plans/${PD}: ${(pdText.match(/실행 Office: [^ ]+ [^ ]+/g) ?? []).join(" | ")}`);
  await shows("Unchanged", PD, "앞 레포 몫이 수락되면 시작합니다.");
  const pdl = await next("pl", BE, []);
  pdl?.share.planId === PD ? pass("E9", "the 직접 수행 share goes to the PL's Office") : fail("E9", `the PL's Office got ${pdl?.share.planId ?? "none"}`);
  for (const w of ["a", "b"]) {
    const got = await call(w, BE, "kit-share-next", { holder: randomBytes(16).toString("hex") });
    got.lease?.share.planId === PD ? fail("E9", `the 직접 수행 share went to ${w}'s Office`) : pass("E9", `${w.toUpperCase()}'s Office is never given the 직접 수행 share`);
  }

  // ---- E9: no one holds more than 3 unfinished shares of a repo (the Hub's own data).
  const dataDir = process.env.QA_HUB_DATA;
  const find = (d) => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? find(p) : n === "hub.sqlite" ? [p] : []; });
  const dbFile = dataDir ? find(dataDir)[0] : null;
  if (!dbFile) console.log("SKIP E9 count: no QA_HUB_DATA");
  else {
    const db = new DatabaseSync(dbFile, { readOnly: true });
    const rows = db.prepare(`SELECT m.name, s.repo_name repo, COUNT(*) n FROM hub_kit_shares s JOIN hub_kit_plans p ON p.id=s.plan_id JOIN hub_members m ON m.id=s.executor_member_id
      WHERE s.assigned=1 AND p.direct=0 AND ((p.state='running' AND s.stage IN ('starting','talking','plan','building','review','failed'))
        OR (p.state IN ('running','done') AND s.stage='accepted' AND (s.merge IS NULL OR json_extract(s.merge,'$.state')='failed')))
      GROUP BY s.executor_member_id, s.repo_id`).all();
    db.close();
    rows.every((r) => r.n <= 3) ? pass("E9", `unfinished shares held: ${rows.map((r) => `${r.name}/${r.repo} ${r.n}`).join(", ")}`) : fail("E9", `more than 3: ${rows.map((r) => `${r.name}/${r.repo} ${r.n}`).join(", ")}`);
  }

  // ---- E6 on app-e6 (owners C, D and the PL): D's Mac never reported (off), C's is on.
  await beats("c");
  const E = {};
  E.a = await newPlan("QA 알림 기획 1", [E6]);
  await shows("E6", E.a, "실행 Office: 담당자 중 먼저 비는 사람(지금이면 담당 QA 담당 C)");
  await confirm(E.a, [E6]);
  const la = await next("c", E6);
  la?.share.planId === E.a ? pass("E6", "C's Office (the previous version: no held) takes it") : fail("E6", `C's Office took ${la?.share.planId ?? "none"}`);
  await report(la.share.shareId, { stage: "talking", message: firstWord("QA 알림 기획 1") });
  E.b = await newPlan("QA 알림 기획 2", [E6]);
  await shows("E6", E.b, "실행 Office: 담당자 중 먼저 비는 사람(지금이면 담당 QA 담당 C)");
  await confirm(E.b, [E6]);
  await shows("E6", E.b, "실행 Office: 담당 QA 담당 C");
  // C's Mac goes off: no report for over 180 s.
  console.log("... waiting 185 s for C's Mac to count as off");
  for (let i = 0; i < 4; i++) { await beats("pl", "a", "b"); spawnSync("sleep", ["47"]); }
  const LONG6 = "QA 알림 기획 3 — 담당자 Mac이 모두 꺼져 있을 때 기다리는 기획으로, 좁은 화면과 큰 글자에서도 잘리지 않는지 보려고 길게 쓴 제목";
  E.c = await newPlan(LONG6, [E6]);
  await shows("E6", E.c, "담당자 Mac이 모두 꺼져 있습니다. 먼저 켜지는 담당자가 맡습니다.");
  await confirm(E.c, [E6]);
  await shows("E6", E.c, "담당자 Mac이 모두 꺼져 있습니다. 먼저 켜지는 담당자가 맡습니다.");
  await shows("Unchanged", E.b, "담당 QA 담당 C의 Mac이 꺼져 있습니다(마지막 확인 ");
  await shows("Unchanged", E.b, "켜지면 이어서 합니다.");
  await checkpoint("E6", E.c);
  // D's Mac comes on: the waiting share goes to D (its heartbeat), and D's Office starts it.
  await beats("d");
  await shows("E6", E.c, "실행 Office: 담당 QA 담당 D");
  const lc = await next("d", E6);
  lc?.share.planId === E.c ? pass("E6", "D's Office takes it") : fail("E6", `D's Office took ${lc?.share.planId ?? "none"}`);
  await report(lc.share.shareId, { stage: "talking", message: firstWord(LONG6) });
  await shows("E6", E.c, firstWord(LONG6));
  // E9: C's shares stay with C, though D is on and holds fewer.
  await shows("E9", E.b, "실행 Office: 담당 QA 담당 C");
  await shows("E9", E.a, "실행 Office: 담당 QA 담당 C");
  // Unchanged: C leaves app-e6: C's shares start over on D.
  const reposHtml = await page(S.pl, "/repos");
  const rm = await form(S.pl, `/repos/${S.repos[E6]}/owners/${S.members.c}/remove`, { csrf: csrfOf(reposHtml) });
  if (rm.status !== 302 && rm.status !== 303) c.refuse(`removing C from app-e6 answered ${rm.status}`);
  await beats("d");
  await shows("Unchanged", E.a, "담당이 바뀌어 QA 담당 D Office에서 처음부터 다시 시작합니다.");
  await shows("Unchanged", E.a, "실행 Office: 담당 QA 담당 D");
  // Unchanged: no one owns app-e6: the PL leaves it (D is its last owner), then D leaves the team.
  const rp = await form(S.pl, `/repos/${S.repos[E6]}/owners/${S.members.pl}/remove`, { csrf: csrfOf(await page(S.pl, "/repos")) });
  if (rp.status !== 302 && rp.status !== 303) c.refuse(`removing the PL from app-e6 answered ${rp.status}`);
  const rv = await form(S.pl, `/members/${S.members.d}/revoke`, { csrf: csrfOf(await page(S.pl, "/members")) });
  if (rv.status !== 302 && rv.status !== 303) c.refuse(`revoking D answered ${rv.status}`);
  await beats("pl");
  await shows("Unchanged", E.c, "이 레포를 맡은 사람이 없습니다. 관리자가 담당을 정하면 이어집니다.");
  save();
});
process.exitCode = failed || process.exitCode || 0;
JS
node "$W/checks.mjs" "$(pwd)" "$BASE_URL" "$QA_STATE" "${QA_PHASE:-main}"
exit $?
