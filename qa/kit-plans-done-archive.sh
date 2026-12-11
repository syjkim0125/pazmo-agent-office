#!/usr/bin/env bash
# QA checks for docs/stories/kit-plans-done-archive.md. Run through qa/kit-plans-done-archive.run.sh, which makes the
# test data and calls: BASE_URL=https://127.0.0.1:<port> HUB_CA=<ca.pem> HUB_DB=<hub.sqlite> QA_STATE=<state folder>
#   A11Y_BASE=<signed-in proxy> bash qa/kit-plans-done-archive.sh empty|before|full
# empty: before anything finished. before: every plan and Story finished, nothing moved back yet (E6's snapshot).
# full: K2 finished 2 days ago, K3 and K4 8 days ago, S2 9 days ago (see the run script).
set -u
BASE_URL="${BASE_URL:?set BASE_URL}"
QA_STATE="${QA_STATE:?set QA_STATE}"
PHASE="${1:?empty, before or full}"
failed=0
# shellcheck disable=SC1091
. "$QA_STATE/ids"
AS=pl
fetch() { curl -sS --max-time 15 --cacert "$HUB_CA" -H "Cookie: pazmo_hub=$(cat "$QA_STATE/session.$AS")" -w '\n%{http_code}' "$BASE_URL$1"; }
# expect <id> <path> <status> <text that must appear>
expect() { local out code body; out=$(fetch "$2") || { echo "FAIL $1 $2: request failed"; failed=1; return; }
  code=${out##*$'\n'}; body=${out%$'\n'*}
  if [ "$code" != "$3" ]; then echo "FAIL $1 $2: status $code, expected $3"; failed=1
  elif ! grep -qF -- "$4" <<<"$body"; then echo "FAIL $1 $2: missing \"$4\""; failed=1
  else echo "PASS $1 $2: $(grep -oF -- "$4" <<<"$body" | head -1)"; fi; }
# reject <id> <path> <status> <text that must not appear>
reject() { local out code body; out=$(fetch "$2") || { echo "FAIL $1 $2: request failed"; failed=1; return; }
  code=${out##*$'\n'}; body=${out%$'\n'*}
  if [ "$code" != "$3" ]; then echo "FAIL $1 $2: status $code, expected $3"; failed=1
  elif grep -qF -- "$4" <<<"$body"; then echo "FAIL $1 $2: shows \"$4\""; failed=1
  else echo "PASS $1 $2: no \"$4\""; fi; }
# part <path> <what>: one part of a page, printed. what: stage:<project name>:<stage> (one Story stage of a project on
# a board), card:<plan id> (a kit card on a board), archive:<project id> (a project's section on /archive),
# item:<plan id>|story:<number> (one entry of /archive), me:<plan id> (that plan's entry under "내가 쓰는 Story" on
# /me), me:section (that whole section).
part() { local out; out=$(fetch "$1") || return 1
  node -e '
const [what] = process.argv.slice(1); let html = require("fs").readFileSync(0, "utf8"); html = html.slice(0, html.lastIndexOf("\n"));
const esc = (v) => String(v).replace(/[&<>"\x27]/g, (c) => `&#${c.charCodeAt(0)};`);
const [kind, a, b] = what.split(":");
const cut = (from, ends) => { if (from < 0) return ""; const e = ends.map((x) => html.indexOf(x, from + 1)).filter((i) => i > 0); return html.slice(from, e.length ? Math.min(...e) : html.length); };
let out = "";
if (kind === "stage") {
  const sec = html.split("<section class=\"project\">").find((s) => s.includes(`<h2>${esc(a)}</h2>`)) ?? "";
  html = sec; out = cut(sec.indexOf(`data-stage="${b}"`), ["<div class=\"stage\"", "<div class=\"cancelled\""]);
} else if (kind === "card") out = cut(html.indexOf(`<li class="scard done" data-plan="${a}"`), ["<li class=\"scard", "</p></li>"]);
else if (kind === "archive") out = cut(html.indexOf(`id="archive-${a}"`), ["</section>"]);
else if (kind === "item") out = cut(html.indexOf(`<li data-plan="${a}"`), ["<li data-", "</section>"]);
else if (kind === "story") out = cut(html.indexOf(`<li data-story="${a}"`), ["<li data-", "</section>"]);
else if (kind === "me") {
  const at = html.indexOf("<h2>내가 쓰는 Story</h2>"); const sec = at < 0 ? "" : html.slice(at, html.indexOf("</section>", at));
  if (a === "section") out = sec;
  else { const li = sec.lastIndexOf("<li>", sec.indexOf(`href="/plans/${a}"`)); out = sec.indexOf(`href="/plans/${a}"`) < 0 ? "" : sec.slice(li, sec.indexOf("</li>", li) + 5); }
}
process.stdout.write(out);' "$2" <<<"$out"; }
# within <id> <path> <what> <text>: the part holds the text. without: it does not. before <id> <path> <what> <a> <b>: a comes before b in it.
within() { local p; p=$(part "$2" "$3") || { echo "FAIL $1 $2: request failed"; failed=1; return; }
  if [ -z "$p" ]; then echo "FAIL $1 $2: no $3"; failed=1
  elif grep -qF -- "$4" <<<"$p"; then echo "PASS $1 $2 ($3): $4"; else echo "FAIL $1 $2 ($3): missing \"$4\""; failed=1; fi; }
without() { local p; p=$(part "$2" "$3") || { echo "FAIL $1 $2: request failed"; failed=1; return; }
  if [ -z "$p" ]; then echo "FAIL $1 $2: no $3"; failed=1
  elif grep -qF -- "$4" <<<"$p"; then echo "FAIL $1 $2 ($3): shows \"$4\""; failed=1; else echo "PASS $1 $2 ($3): no \"$4\""; fi; }
before() { local p; p=$(part "$2" "$3") || { echo "FAIL $1 $2: request failed"; failed=1; return; }
  local x y; x=$(node -e 'const [s,a]=process.argv.slice(1);console.log(s.indexOf(a))' "$p" "$4"); y=$(node -e 'const [s,a]=process.argv.slice(1);console.log(s.indexOf(a))' "$p" "$5")
  if [ "$x" -ge 0 ] && [ "$y" -ge 0 ] && [ "$x" -lt "$y" ]; then echo "PASS $1 $2 ($3): \"$4\" above \"$5\""
  else echo "FAIL $1 $2 ($3): \"$4\" at $x, \"$5\" at $y"; failed=1; fi; }
# day <ms>: the day as the Hub writes it in the team's zone ("12월 3일").
day() { node -e 'const d=new Intl.DateTimeFormat("en-US",{timeZone:"Asia/Seoul",year:"numeric",month:"numeric",day:"numeric"});const p=Object.fromEntries(d.formatToParts(Number(process.argv[1])).map(x=>[x.type,x.value]));const n=Object.fromEntries(d.formatToParts(Date.now()).map(x=>[x.type,x.value]));console.log(p.year===n.year?`${p.month}월 ${p.day}일`:`${p.year}년 ${p.month}월 ${p.day}일`)' "$1"; }
# a11y <id> <path>: the axe scan (WCAG 2.2 A and AA) of the page as the PL sees it, through the signed-in proxy.
a11y() { local major out
  major=$({ google-chrome --version 2>/dev/null || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --version 2>/dev/null; } | grep -oE '[0-9]+' | head -1)
  if [ -z "$major" ]; then echo "SKIP $1: no Chrome"; return; fi
  out=$(npx -y -p "chromedriver@$major" -p @axe-core/cli@4.14.0 -c "axe \"${A11Y_BASE:?}$2\" --chromedriver-path \"\$(command -v chromedriver)\" --tags wcag2a,wcag2aa,wcag21a,wcag21aa,wcag22aa --exit" 2>&1); local rc=$?
  if [ $rc -eq 0 ] && grep -q "0 violations found" <<<"$out"; then echo "PASS $1 $2: 0 violations found"
  elif grep -qiE "violations? found|Violation of" <<<"$out" && ! grep -q "0 violations found" <<<"$out"; then
    echo "FAIL $1 $2: $(grep -oE 'Violation of "[a-z0-9-]+" with [0-9]+ occurrences' <<<"$out" | tr '\n' ' ')"; failed=1
  else echo "SKIP $1 $2: the scan could not run: $(tail -2 <<<"$out" | tr '\n' ' ')"; fi; }
# counts: the stored plans, kit turns, final reviews, merges and Stories (E6), read from the Hub's own file.
counts() { node -e '
const { DatabaseSync } = require("node:sqlite"); const db = new DatabaseSync(process.argv[1], { readOnly: true });
const q = (s, ...a) => db.prepare(s).get(...a).n;
console.log(["hub_kit_plans","hub_kit_shares","hub_kit_messages","hub_kit_plan_events","hub_stories","hub_story_tasks","hub_task_events"].map((t) => `${t}=${q(`SELECT COUNT(*) n FROM ${t}`)}`).join(" "),
  `reviews=${q("SELECT COUNT(*) n FROM hub_kit_shares WHERE review_doc IS NOT NULL")}`, `merged=${q("SELECT COUNT(*) n FROM hub_kit_shares WHERE json_extract(merge,?)=?", "$.state", "merged")}`);' "${HUB_DB:?}"; }
# normal <path>: the page without what changes by itself (form tokens, times, how long ago).
normal() { fetch "$1" | sed -e 's/name="csrf" value="[^"]*"/csrf/g' -e 's/<meta name="etag"[^>]*>//' -e 's/></>\
</g' -e 's/<time[^>]*>[^<]*<\/time>/T/g' \
  -E -e 's/(방금|[0-9]+분 전|[0-9]+시간 전|[0-9]+일 전|([0-9]+년 )?[0-9]+월 [0-9]+일)//g' -e 's/[0-9]{4}\. ?[0-9]{1,2}\. ?[0-9]{1,2}\.[^<"]*//g'; }

P="$PROJECT_NAME"
if [ "$PHASE" = empty ]; then
  expect E3 /archive 200 '<p class="empty"><span class="ln">보관된 기획이 없습니다.</span></p>'
  reject E3 /archive 200 '<li data-'
  expect states:empty /archive 200 '<h1>보관함</h1>'
  a11y a11y:archive-empty /archive
  exit $failed
fi

if [ "$PHASE" = before ]; then
  counts >"$QA_STATE/counts.before"
  normal "/plans/$K3" >"$QA_STATE/plan.K3.before"; normal "/stories/$S2" >"$QA_STATE/story.S2.before"
  expect E6 "/plans/$K3" 200 '머지됨: <a href="https://example.test/team/app-be/pull/31"'
  exit $failed
fi

# E1: the done kit plan in its project's 완료 column: title to the plan page, 완료, each repo's merged PR, its PL.
within E1 / "card:$K1" "<a class=\"stitle\" href=\"/plans/$K1\">$K1_TITLE</a>"
within E1 / "card:$K1" '<span class="pill done">완료</span>'
within E1 / "card:$K1" '<ul class="prs"><li><a href="https://example.test/team/app-be/pull/11">app-be PR #11</a></li><li><a href="https://example.test/team/app-fe/pull/12">app-fe PR #12</a></li><li><a href="https://example.test/team/app-ops/pull/13">app-ops PR #13</a></li></ul>'
within E1 / "card:$K1" "PL $NAME_pl</span>"
within E1 / "stage:$P:done" "data-plan=\"$K1\""
before E1 / "stage:$P:done" "data-plan=\"$K1\"" "data-plan=\"$K2\""
before E1 / "stage:$P:done" "/stories/$S1\"" "data-plan=\"$K2\""
within E1 /board "stage:$P:done" "data-plan=\"$K1\""
# E2: the plan done 8 days ago is not on the board; 보관함 보기(<n>) leads to the project on /archive (K3, K5, S2).
reject E2 / 200 "/plans/$K3"
within E2 / "stage:$P:done" "<p class=\"tostore\"><a href=\"/archive#archive-$PROJECT\">보관함 보기(3)</a></p>"
expect E2 /archive 200 "<section class=\"project\" id=\"archive-$PROJECT\""
# E3: the archive per project, newest finish first: title to the plan page, its day, its PL, each repo's merged PR.
within E3 /archive "archive:$PROJECT" "<h2 id=\"archive-$PROJECT-h\">$P</h2>"
within E3 /archive "item:$K3" "<p class=\"atitle\"><a href=\"/plans/$K3\">$K3_TITLE</a></p>"
within E3 /archive "item:$K3" '<span class="pill done">완료</span>'
within E3 /archive "item:$K3" ">$(day "$K3_AT")</time>"
within E3 /archive "item:$K3" "PL $NAME_pl</span>"
within E3 /archive "item:$K3" '<ul class="prs"><li><a href="https://example.test/team/app-be/pull/31">app-be PR #31</a></li></ul>'
before E3 /archive "archive:$PROJECT" "data-plan=\"$K5\"" "data-plan=\"$K3\""
before E3 /archive "archive:$PROJECT" "data-plan=\"$K3\"" "data-story=\"$S2_N\""
reject E3 /archive 200 '보관된 기획이 없습니다.'
# E4: a plan whose accepted share's merge failed stays in 기획 중 as 머지 실패, 8 days on, and is not in the archive.
within E4 / "stage:$P:planning" "href=\"/plans/$K4\""
within E4 / "stage:$P:planning" '머지 실패'
reject E4 /archive 200 "/plans/$K4"
# E5: 내 Story만 keeps only the viewer's own done kit plans in 완료.
within E5 / "stage:$P:done" "data-plan=\"$K6\""
within E5 "/?mine=1" "stage:$P:done" "data-plan=\"$K1\""
without E5 "/?mine=1" "stage:$P:done" "data-plan=\"$K6\""
AS=m2
within E5 "/?mine=1" "stage:$P:done" "data-plan=\"$K6\""
without E5 "/?mine=1" "stage:$P:done" "data-plan=\"$K1\""
AS=pl
# E6: nothing stored is gone; the plan and Story pages opened from the archive are as they were before.
counts >"$QA_STATE/counts.after"
if cmp -s "$QA_STATE/counts.before" "$QA_STATE/counts.after"; then echo "PASS E6 stored rows: $(cat "$QA_STATE/counts.after")"
else echo "FAIL E6 stored rows: before $(cat "$QA_STATE/counts.before") / after $(cat "$QA_STATE/counts.after")"; failed=1; fi
for x in "plan.K3 /plans/$K3" "story.S2 /stories/$S2"; do set -- $x
  normal "$2" >"$QA_STATE/$1.after"
  if cmp -s "$QA_STATE/$1.before" "$QA_STATE/$1.after"; then echo "PASS E6 $2: the same page as before it was archived ($(wc -c <"$QA_STATE/$1.after" | tr -d ' ') bytes)"
  else echo "FAIL E6 $2: the page changed: $(diff "$QA_STATE/$1.before" "$QA_STATE/$1.after" | grep '^[<>]' | head -6 | cut -c1-200 | tr '\n' ' ')"; failed=1; fi
done
expect E6 "/plans/$K3" 200 '머지됨: <a href="https://example.test/team/app-be/pull/31"'
expect E6 "/plans/$K3" 200 'README 첫 줄에 마침표를 붙였습니다.'
expect E6 "/plans/$K3" 200 '계속해 주세요.'
expect E6 "/stories/$S2" 200 "$S2_TITLE"
# E7: an old-way Story done 9 days ago is not in 완료 but in the archive; one done this week is still in 완료.
within E7 / "stage:$P:done" "href=\"/stories/$S1\""
without E7 / "stage:$P:done" "/stories/$S2\""
within E7 /archive "story:$S2_N" "<p class=\"kind\">Story #$S2_N</p><p class=\"atitle\"><a href=\"/stories/$S2\">$S2_TITLE</a></p>"
within E7 /archive "story:$S2_N" ">$(day "$S2_AT")</time>"
within E7 /archive "story:$S2_N" "PL $NAME_pl</span>"
reject E7 /archive 200 "/stories/$S1\""
# E8: a cancelled kit plan: 취소 and its day, title to the plan page, its PL (and the PR merged before the cancel);
# never on the board.
within E8 /archive "item:$K5" '<span class="pill">취소</span>'
within E8 /archive "item:$K5" ">$(day "$K5_AT")</time>"
within E8 /archive "item:$K5" "<a href=\"/plans/$K5\">$K5_TITLE</a>"
within E8 /archive "item:$K5" "PL $NAME_pl</span>"
within E8 /archive "item:$K5" '<a href="https://example.test/team/app-be/pull/51">app-be PR #51</a>'
reject E8 / 200 "/plans/$K5"
reject E8 "/?cancelled=1" 200 "/plans/$K5"
# Unchanged: a running kit plan stays in 기획 중; a failed merge keeps 다시 하기; the plan page keeps its address.
within U1 / "stage:$P:planning" "href=\"/plans/$K7\""
expect U1 "/plans/$K4" 200 '<button>다시 하기</button>'
expect U2 "/plans/$K1" 200 "$K1_TITLE"
# E9: /me, 내가 쓰는 Story: my kit plans done in the last 7 days as 완료 (K1 now, K2 2 days ago); one done 8 days ago
# (K3) is gone; another member's done plan (K6) is only on theirs.
within E9 /me "me:$K1" "<a href=\"/plans/$K1\">$K1_TITLE</a> <span class=\"pill done\">완료</span>"
within E9 /me "me:$K2" "<a href=\"/plans/$K2\">$K2_TITLE</a> <span class=\"pill done\">완료</span>"
before E9 /me "me:section" "href=\"/plans/$K1\"" "href=\"/plans/$K2\""
without E9 /me "me:section" "href=\"/plans/$K3\""
without E9 /me "me:section" "href=\"/plans/$K6\""
AS=m2
within E9 /me "me:$K6" "<a href=\"/plans/$K6\">$K6_TITLE</a> <span class=\"pill done\">완료</span>"
without E9 /me "me:section" "href=\"/plans/$K1\""
AS=pl
# E10: the line above 수락 in a share's final review names the repo and its base branch; no "다음 레포 몫을 시작합니다".
expect E10 "/plans/$K8" 200 '수락하면 app-fe의 main에 바로 머지됩니다.'
expect E10 "/plans/$K8" 200 '<button>수락</button>'
reject E10 "/plans/$K8" 200 '다음 레포 몫을 시작합니다'
# Quality: states (the archive with entries), a11y scans of the board with a done kit card and of the archive list.
expect states:list /archive 200 '<ul class="alist">'
a11y a11y:board /
a11y a11y:archive /archive

exit $failed
