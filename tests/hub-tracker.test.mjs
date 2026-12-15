// tracker-records-kit-plans T1 (E1, E9, Unchanged): the Hub's 작업 기록 settings and the 작업 기록 연동 page.
import test from "node:test";
import assert from "node:assert/strict";
import { setup } from "./hub-story-fixture.mjs";
import { startTestHub } from "./hub-fixture.mjs";
import { TRACKER_PLACEHOLDERS as P, TRACKER_SAVED } from "../src/hub/tracker-pages.ts";
import { TRACKER_LOGIN } from "../src/hub/tracker-store.ts";
import { safePath } from "../src/hub/paths.ts";

const DIGEST = "a".repeat(64);
const IMAGE = `ghcr.io/team/tracker-mcp@sha256:${DIGEST}`;
const GUIDE = "기획은 프로젝트 ABC의 Story, 레포 몫은 그 Story의 Task로 만들어 주세요.";
const unline = (html) => html.replace(/<(?:span|b) class="ln">([^<]*)<\/(?:span|b)>/g, "$1");

function withProject() {
  const ctx = setup();
  const { projectId } = ctx.board.createProject(ctx.linkOf(ctx.pl, ctx.be), "쿠폰 개편", [{ repoId: ctx.be, baseBranch: "main" }]);
  return { ...ctx, projectId, t: ctx.board.tracker };
}

test("T1: every member's 작업 기록 is off until they turn it on; the Hub has no tracker server until an admin sets one", () => {
  const { t, pl, b } = withProject();
  assert.equal(t.recordsOn(pl.id), false);
  assert.deepEqual(t.officeSettings(pl.id), { recordsOn: false, server: null, guides: [] });
  assert.deepEqual(t.setRecords(pl, true), { recordsOn: true });
  assert.equal(t.recordsOn(pl.id), true);
  assert.equal(t.recordsOn(b.id), false, "one member's switch is theirs only");
  t.setRecords(pl, true); // the same state again records no event
  t.setRecords(pl, false);
  t.setRecords(b, false); // already off: nothing
  assert.deepEqual(t.events(pl.id).map((e) => e.kind), ["records_off", "records_on"]);
  assert.deepEqual(t.events(b.id), []);
  assert.throws(() => t.setRecords(pl, "1"), { code: "INVALID" });
});

test("T1 H7, E9: only an admin saves the team settings; a member's save changes nothing", () => {
  const { t, admin, pl, projectId } = withProject();
  assert.throws(() => t.save(pl, { server: IMAGE, settings: "", tokenName: "JIRA_PERSONAL_TOKEN", guides: {} }), { code: "FORBIDDEN", status: 403 });
  assert.equal(t.team().server, "");
  const { team } = t.save(admin, { server: ` ${IMAGE} `, settings: "JIRA_URL=https://jira.example.com\n\n  READ_ONLY = false ", tokenName: "JIRA_PERSONAL_TOKEN", guides: { [projectId]: `  ${GUIDE}\r\n` } });
  assert.equal(team.server, IMAGE);
  assert.equal(team.kind, "image");
  assert.deepEqual(team.settings, [{ name: "JIRA_URL", value: "https://jira.example.com" }, { name: "READ_ONLY", value: "false" }]);
  assert.equal(team.updatedBy.id, admin.id);
  assert.equal(t.guide(projectId), GUIDE);
  t.setRecords(pl, true);
  assert.deepEqual(t.officeSettings(pl.id), {
    recordsOn: true,
    server: { kind: "image", ref: IMAGE, settings: team.settings, tokenName: "JIRA_PERSONAL_TOKEN" },
    guides: [{ projectId, guide: GUIDE }],
  });
  assert.equal(t.events(admin.id)[0].kind, "settings_saved");
  // An empty guide removes it; an empty server stops every record (the plan's roll back) and keeps the rest.
  t.save(admin, { server: "", settings: "JIRA_URL=https://jira.example.com", tokenName: "JIRA_PERSONAL_TOKEN", guides: { [projectId]: "" } });
  assert.equal(t.guide(projectId), null);
  assert.equal(t.officeSettings(pl.id).server, null);
  assert.equal(t.team().tokenName, "JIRA_PERSONAL_TOKEN");
});

test("T1: a URL server takes the token in Authorization unless a header name is given", () => {
  const { t, admin, pl } = withProject();
  t.save(admin, { server: "https://mcp.도구.com/mcp", settings: "", tokenName: "", guides: {} });
  assert.deepEqual(t.officeSettings(pl.id).server, { kind: "url", ref: "https://mcp.도구.com/mcp", settings: [], tokenName: null });
  t.save(admin, { server: "https://mcp.example.com/mcp", settings: "", tokenName: "X-Api-Token", guides: {} });
  assert.equal(t.officeSettings(pl.id).server.tokenName, "X-Api-Token");
});

test("T1 E9: what the fields refuse — unpinned images, plain http, secrets in the address or the settings", () => {
  const { t, admin, projectId } = withProject();
  const save = (o) => t.save(admin, { server: IMAGE, settings: "", tokenName: "JIRA_PERSONAL_TOKEN", guides: {}, ...o });
  const refused = (o, re) => assert.throws(() => save(o), (e) => e.code === "INVALID" && re.test(e.message), JSON.stringify(o));
  refused({ server: "ghcr.io/team/tracker-mcp:latest" }, /다이제스트/);
  refused({ server: "http://mcp.example.com/mcp" }, /https/);
  refused({ server: "https://user:pw@mcp.example.com/mcp" }, /사용자 정보/);
  refused({ server: "https://mcp.example.com/mcp?token=abc" }, /사용자 정보/);
  refused({ server: `${IMAGE} other` }, /띄어쓰기/);
  refused({ tokenName: "" }, /토큰을 넘길 이름/);
  refused({ tokenName: "JIRA-TOKEN" }, /토큰을 넘길 이름/);
  refused({ settings: "JIRA_URL" }, /이름=값/);
  refused({ settings: "JIRA_PERSONAL_TOKEN=abc" }, /비밀 값/);
  refused({ settings: "JIRA_PASSWORD=abc" }, /비밀 값/);
  refused({ settings: "A=1\nA=2" }, /두 번/);
  refused({ guides: { [projectId]: "가".repeat(4001) } }, /4000자/);
  refused({ guides: { "00000000-0000-0000-0000-000000000000": "x" } }, /없는 프로젝트/);
  assert.equal(t.team().server, "", "a refused save writes nothing");
});

/** A hub with a project, the admin and a member signed in. */
async function hub(t) {
  const h = await startTestHub(t);
  const { store, board, call, enter } = h;
  const signIn = async (raw) => {
    const w = await enter(raw);
    return { ...w, member: store.session(w.cookie.split("=")[1]).member };
  };
  const admin = await signIn(store.bootstrapAdmin());
  const pl = await signIn(store.createInvite(admin.member, "PL"));
  const be = store.addRepo(admin.member, "app-be", "git@github.example.com:team/app-be.git");
  store.addOwner(admin.member, be, pl.member.id);
  const link = store.link(store.pair(store.createLinkCode(pl.member, be), "https://github.example.com/team/app-be").token);
  const { projectId } = board.createProject(link, "쿠폰 개편", [{ repoId: be, baseBranch: "main" }]);
  const get = (path, who) => call("GET", path, { cookie: who.cookie });
  const post = (path, who, fields) =>
    call("POST", path, { cookie: who.cookie, body: new URLSearchParams({ csrf: who.csrf, ...fields }).toString(), headers: { origin: h.hub.url } });
  return { ...h, admin, pl, projectId, get, post };
}

test("T1 E1: an admin sees the empty fields with their examples, saves, and sees 저장했습니다. with the values", async (t) => {
  const { admin, pl, projectId, get, post, board } = await hub(t);
  const first = await get("/tracker", admin);
  assert.equal(first.status, 200);
  const page = unline(first.text);
  assert.match(page, /<h1>작업 기록 연동<\/h1>/);
  for (const example of Object.values(P)) assert.ok(page.includes(`placeholder="${example.replace(/"/g, "&#34;")}"`), example);
  assert.match(page, /트래커 MCP 서버가 비어 있어 지금은 아무도 기록하지 않습니다\./);
  assert.match(page, /<button>저장<\/button>/);
  assert.ok(page.includes("쿠폰 개편 기록 안내 글"));
  assert.ok(page.includes(TRACKER_LOGIN), "the page names the Mac command for the token");
  assert.doesNotMatch(page, /type="password"|name="token"/, "the page never asks for a token (E9)");

  const saved = await post("/tracker", admin, { server: IMAGE, settings: "JIRA_URL=https://jira.example.com", tokenName: "JIRA_PERSONAL_TOKEN", [`guide-${projectId}`]: GUIDE });
  assert.equal(saved.status, 303);
  assert.equal(saved.headers.location, "/tracker?saved=1");
  const after = unline((await get("/tracker?saved=1", admin)).text);
  assert.match(after, new RegExp(`role="status"><b>${TRACKER_SAVED}</b>`));
  assert.ok(after.includes(`>${IMAGE}</textarea>`));
  assert.ok(after.includes(">JIRA_URL=https://jira.example.com</textarea>"));
  assert.ok(after.includes(">JIRA_PERSONAL_TOKEN</textarea>"));
  assert.ok(after.includes(`>${GUIDE}</textarea>`));
  assert.doesNotMatch(after, /아무도 기록하지 않습니다/);
  assert.equal(board.tracker.guide(projectId), GUIDE);

  // The member reads the same values, with no form and no [저장].
  const read = unline((await get("/tracker", pl)).text);
  assert.match(read, /팀 설정은 허브 관리자만 바꿀 수 있습니다\./);
  assert.doesNotMatch(read, /<button>저장<\/button>|action="\/tracker"/);
  assert.ok(read.includes(IMAGE) && read.includes(GUIDE) && read.includes("JIRA_PERSONAL_TOKEN"));
  // E9: a member's post is refused and changes nothing.
  const forged = await post("/tracker", pl, { server: "", settings: "", tokenName: "" });
  assert.equal(forged.status, 403);
  assert.equal(board.tracker.team().server, IMAGE);
});

test("T1 E1: a refused save says why and keeps what was typed", async (t) => {
  const { admin, projectId, post, board } = await hub(t);
  const res = await post("/tracker", admin, { server: "ghcr.io/team/tracker-mcp:latest", settings: "JIRA_URL=https://jira.example.com", tokenName: "JIRA_PERSONAL_TOKEN", [`guide-${projectId}`]: "<b>안내</b>" });
  assert.equal(res.status, 400);
  const page = unline(res.text);
  assert.match(page, /class="alert" role="alert">.*다이제스트/);
  assert.ok(page.includes(">ghcr.io/team/tracker-mcp:latest</textarea>"));
  assert.ok(page.includes(">JIRA_URL=https://jira.example.com</textarea>"));
  assert.ok(page.includes(">&#60;b&#62;안내&#60;/b&#62;</textarea>"), "typed text comes back escaped");
  assert.doesNotMatch(page, new RegExp(TRACKER_SAVED));
  assert.equal(board.tracker.team().server, "");
});

test("T1 E1: the 내 설정 switch turns 작업 기록 on and off for the member only; the team page links the page", async (t) => {
  const { admin, pl, get, post, board } = await hub(t);
  const off = unline((await get("/tracker", pl)).text);
  assert.match(off, /<button class="switch" aria-pressed="false"[^>]*>.*작업 기록 꺼짐/);
  const res = await post("/me/tracker-records", pl, { on: "1" });
  assert.equal(res.status, 303);
  assert.equal(res.headers.location, "/tracker");
  const on = unline((await get("/tracker", pl)).text);
  assert.match(on, /<button class="switch" aria-pressed="true"[^>]*>.*작업 기록 켜짐/);
  assert.match(on, /마지막으로 바꾼 때: /);
  assert.equal(board.tracker.recordsOn(pl.member.id), true);
  assert.equal(board.tracker.recordsOn(admin.member.id), false);
  assert.equal((await post("/me/tracker-records", pl, { on: "yes" })).status, 400);
  // Unchanged: the automatic-work switch keeps its words.
  assert.match(on, /자동으로 일하기 (켜짐|꺼짐)/);
  assert.match((await get("/team", pl)).text, /<a href="\/tracker">작업 기록 연동<\/a>/);
  assert.equal(safePath("/tracker"), "/tracker");
});

// ---- T5: the member's token as the Hub hears of it (E2, H4, the plan's Events to record) ----

test("T5: what a member's Office found of the token is kept with the tracker user only while it works; a change is a 토큰 통함 / 안 통함 event, the same again none", () => {
  const { t, pl, b } = withProject();
  assert.deepEqual(t.token(pl.id), { state: "unknown", user: null, checkedAt: null });
  t.setTokenState(pl.id, "missing", null);
  t.setTokenState(pl.id, "missing", null);
  t.setTokenState(pl.id, "ok", "alice");
  assert.deepEqual([t.token(pl.id).state, t.token(pl.id).user], ["ok", "alice"]);
  assert.equal(t.tokenState(pl.id), "ok");
  t.setTokenState(pl.id, "ok", "alice");
  t.setTokenState(pl.id, "ok", "alice2");
  t.setTokenState(pl.id, "refused", "ignored");
  assert.deepEqual(t.token(pl.id).user, null, "a user is kept only for a working token");
  assert.deepEqual(
    t.events(pl.id, 10).map((e) => [e.kind, e.detail]),
    [
      ["token_not_ok", '{"state":"refused"}'],
      ["token_ok", '{"user":"alice2"}'],
      ["token_ok", '{"user":"alice"}'],
      ["token_not_ok", '{"state":"missing"}'],
    ],
  );
  assert.deepEqual(t.events(b.id), [], "one member's token is theirs only");
  t.forgetToken(pl.id);
  assert.equal(t.tokenState(pl.id), "unknown");
  assert.throws(() => t.setTokenState(pl.id, "unknown", null), { code: "INVALID" });
});

test("S6, E2: trackerRow passes with the tracker user, says what to run for a refused or missing token, and waits on the Mac and the Office until one has said", async () => {
  const { trackerRow } = await import("../src/hub/setup.ts");
  const rows = (mac, office) => [
    { key: "mac", label: "Mac 연결됨", state: mac, text: "" },
    { key: "office", label: "Office 켜짐", state: office, text: "" },
  ];
  const on = rows("pass", "pass");
  assert.deepEqual(trackerRow({ state: "ok", user: "alice" }, on), { key: "tracker", label: "작업 기록 연결됨", state: "pass", text: "작업 기록 연결됨: alice" });
  assert.deepEqual(trackerRow({ state: "refused", user: null }, on), {
    key: "tracker",
    label: "작업 기록 연결됨",
    state: "wait",
    text: "트래커가 이 토큰을 받지 않습니다. 다시 넣으세요.",
    command: TRACKER_LOGIN,
  });
  assert.deepEqual(trackerRow({ state: "missing", user: null }, on), {
    key: "tracker",
    label: "작업 기록 연결됨",
    state: "wait",
    text: "이 Mac의 Office에 트래커 토큰이 없습니다. 넣으세요.",
    command: TRACKER_LOGIN,
  });
  assert.deepEqual(trackerRow({ state: "unknown", user: null }, on).state, "checking");
  assert.equal(trackerRow({ state: "unknown", user: null }, rows("wait", "wait")).text, "Mac을 연결하면 확인합니다.");
  assert.equal(trackerRow({ state: "unknown", user: null }, rows("pass", "wait")).text, "Office가 켜지면 확인합니다.");
  // What the Office last found stands while it is off: the token stays in its data.
  assert.equal(trackerRow({ state: "ok", user: "alice" }, rows("pass", "wait")).state, "pass");
});

// ---- T10: the final review's changes (H9 이슈 주소, H12 `${` refused on [저장]) ----

test("tracker-records-kit-plans T10, H12, E1: a ${ in the MCP server or a server setting is refused on [저장] with the reason, nothing written", () => {
  const { t, admin } = withProject();
  const save = (o) => t.save(admin, { server: IMAGE, settings: "", tokenName: "JIRA_PERSONAL_TOKEN", guides: {}, ...o });
  const refused = (o, re) => assert.throws(() => save(o), (e) => e.code === "INVALID" && re.test(e.message), JSON.stringify(o));
  refused({ server: "https://mcp.example.com/${HOME}", tokenName: "" }, /트래커 MCP 서버에는 \$\{ 를 넣을 수 없습니다/);
  refused({ settings: "JIRA_URL=https://jira.example.com\nSITE=${CLAUDE_CODE_OAUTH_TOKEN}" }, /서버 설정 2번째 줄\(SITE\)의 값에는 \$\{ 를 넣을 수 없습니다/);
  refused({ server: "https://mcp.example.com/mcp", tokenName: "", settings: "X_Site=a${b}" }, /\$\{ 를 넣을 수 없습니다/);
  assert.equal(t.team().server, "", "a refused save writes nothing");
  // A lone $ or { is not an expansion: kept as typed.
  save({ settings: "PRICE=$5\nJSON={a}" });
  assert.deepEqual(t.team().settings, [{ name: "PRICE", value: "$5" }, { name: "JSON", value: "{a}" }]);
});

test("tracker-records-kit-plans T10, H9, E1: the 이슈 주소 takes an https address with {key} once after its host; anything else is refused", async () => {
  const { t, admin, pl } = withProject();
  const { issueUrlOf, trackerIssueHref } = await import("../src/hub/tracker-store.ts");
  const save = (issueUrl) => t.save(admin, { server: IMAGE, settings: "", tokenName: "JIRA_PERSONAL_TOKEN", issueUrl, guides: {} });
  assert.equal(t.team().issueUrl, "", "none until an admin sets one");
  save(" https://jira.example.com/browse/{key} ");
  assert.equal(t.team().issueUrl, "https://jira.example.com/browse/{key}");
  assert.equal("issueUrl" in t.officeSettings(pl.id).server, false, "the Office needs no address");
  for (const ok of ["https://linear.app/team/issue/{key}", "https://tracker.example.com/issues?id={key}", "https://www.notion.so/{key}"]) assert.equal(issueUrlOf(ok), ok);
  const refused = (value, re) => assert.throws(() => save(value), (e) => e.code === "INVALID" && re.test(e.message), value);
  refused("http://jira.example.com/browse/{key}", /https:\/\/로 시작/);
  refused("jira.example.com/browse/{key}", /https:\/\/로 시작/);
  refused("https://jira.example.com/browse/", /\{key\}가 한 번/);
  refused("https://jira.example.com/{key}/{key}", /\{key\}가 한 번/);
  refused("https://jira.example.com/browse/${key}", /\$\{ 를 넣을 수 없습니다/);
  refused("https://user:pw@jira.example.com/browse/{key}", /사용자 정보/);
  refused("https://{key}.example.com/", /호스트 뒤/);
  refused("https://jira.example.com{key}", /호스트 뒤/);
  refused("https://jira.example.com/browse/ {key}", /띄어쓰기/);
  refused(`https://jira.example.com/${"a".repeat(500)}/{key}`, /500자/);
  assert.equal(t.team().issueUrl, "https://jira.example.com/browse/{key}", "a refused save keeps the stored address");
  // Emptied: keys show as text again (D12).
  save("");
  assert.equal(t.team().issueUrl, "");
  // The link: the key URL-encoded in place of {key}; none without an address or for a key the records do not take.
  assert.equal(trackerIssueHref("https://jira.example.com/browse/{key}", "EEVEE-1"), "https://jira.example.com/browse/EEVEE-1");
  assert.equal(trackerIssueHref("https://t.example.com/i?id={key}", "a/b?c#d&e$&"), "https://t.example.com/i?id=a%2Fb%3Fc%23d%26e%24%26");
  assert.equal(trackerIssueHref("", "EEVEE-1"), null);
  assert.equal(trackerIssueHref("https://jira.example.com/browse/{key}", "EEVEE 1"), null);
});

test("tracker-records-kit-plans T10, H9, E1: the page has the 이슈 주소 field with its example; a member reads it; a refused save keeps it as typed", async (t) => {
  const { admin, pl, projectId, get, post, board } = await hub(t);
  const page = unline((await get("/tracker", admin)).text);
  assert.ok(page.includes(`name="issueUrl" rows="2" maxlength="500" placeholder="예: https://jira.example.com/browse/{key}"`));
  assert.ok(page.indexOf('name="tokenName"') < page.indexOf('name="issueUrl"') && page.indexOf('name="issueUrl"') < page.indexOf(`name="guide-${projectId}"`), "after 토큰을 넘길 이름, before the guides");
  const fields = { server: IMAGE, settings: "JIRA_URL=https://jira.example.com", tokenName: "JIRA_PERSONAL_TOKEN", [`guide-${projectId}`]: GUIDE };
  assert.equal((await post("/tracker", admin, { ...fields, issueUrl: "https://jira.example.com/browse/{key}" })).status, 303);
  assert.ok(unline((await get("/tracker?saved=1", admin)).text).includes(">https://jira.example.com/browse/{key}</textarea>"));
  const read = unline((await get("/tracker", pl)).text);
  assert.ok(read.includes('<dt>이슈 주소</dt><dd><div class="kittext">https://jira.example.com/browse/{key}</div></dd>'));
  assert.doesNotMatch(read, /name="issueUrl"/);
  // Refused (H12 too): the reason, and every field as typed.
  const res = await post("/tracker", admin, { ...fields, settings: "JIRA_URL=${HOME}", issueUrl: "https://jira.example.com/browse/<{key}>" });
  assert.equal(res.status, 400);
  const back = unline(res.text);
  assert.match(back, /class="alert" role="alert">.*\$\{ 를 넣을 수 없습니다/);
  assert.ok(back.includes(">JIRA_URL=${HOME}</textarea>"));
  assert.ok(back.includes(">https://jira.example.com/browse/&#60;{key}&#62;</textarea>"));
  assert.equal(board.tracker.team().settings[0].value, "https://jira.example.com", "nothing written");
  // A member's post of the address is refused like the rest (H7).
  assert.equal((await post("/tracker", pl, { ...fields, issueUrl: "" })).status, 403);
  assert.equal(board.tracker.team().issueUrl, "https://jira.example.com/browse/{key}");
});

test("tracker-records-kit-plans T10, H9: a Hub whose tracker settings came before the 이슈 주소 gets it empty, its settings kept", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const { TrackerSettings } = await import("../src/hub/tracker-store.ts");
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE hub_members(id TEXT PRIMARY KEY,name TEXT NOT NULL)");
  db.exec("INSERT INTO hub_members VALUES ('m1','관리자')");
  db.exec("CREATE TABLE hub_tracker_team(id INTEGER PRIMARY KEY CHECK(id=1),server TEXT NOT NULL,settings TEXT NOT NULL,token_name TEXT NOT NULL,updated_by TEXT NOT NULL REFERENCES hub_members(id),updated_at INTEGER NOT NULL)");
  db.prepare("INSERT INTO hub_tracker_team VALUES (1,?,?,?,?,?)").run(IMAGE, "JIRA_URL=https://jira.example.com", "JIRA_PERSONAL_TOKEN", "m1", 1);
  const team = new TrackerSettings(db).team();
  assert.equal(team.server, IMAGE);
  assert.equal(team.issueUrl, "");
  new TrackerSettings(db); // a second start adds nothing
});
