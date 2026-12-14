// docs/stories/mac-upload-starts-kit-plan.md, T3: `team plan`, which the PL's claude runs on the PL's Mac. A real TLS Hub
// with kit plans, the PL's Mac as `mac connect` leaves it (the Mac link and the repo link that Mac minted) and
// `runPlan` over real link calls: starting a kit plan (E1–E5), the PL's plans and what waits on the PL (E10), and the
// PL's answer, 계획 승인 and final review (E11–E13). T4: the guide claude follows there, run by its own command lines.
import test from "node:test";
import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { locate } from "../src/cli/project.ts";
import { planFromMac } from "../src/cli/container-team.ts";
import { KitPlanBoard } from "../src/hub/kit-plan-store.ts";
import { KIT_PLAN_CHANGED } from "../src/hub/kit-plan-protocol.ts";
import { kitCardAsks } from "../src/hub/kit-plan-pages.ts";
import { writeLinkConfig } from "../src/runtime/hub-link.ts";
import { writeMacLink } from "../src/team/mac.ts";
import { addTeamRepo } from "../src/team/registry.ts";
import { ISSUE_OLD_HUB, REPLY_OLD_HUB, START_OLD_HUB, planRequest, runPlan } from "../src/team/kit-plan.ts";
import { EXISTING_ISSUE_INVALID, EXISTING_ISSUE_OFF } from "../src/hub/tracker-protocol.ts";
import { startTestHub } from "./hub-fixture.mjs";

// The hubs these tests start never look for the kit on the network (hub-story-runs-on-kit D10).
process.env.PAZMO_HUB_KIT_SOURCE = "off";

const cli = new URL("../bin/pazmo-office.mjs", import.meta.url).pathname;
const guide = new URL("../skills/pazmo-hub-upload/SKILL.md", import.meta.url);
const K1 = { version: "0.5.2", commit: "a".repeat(40) };
const H = "c".repeat(32);
const MAC_NAME = "지수 MacBook";
const NOT_YOUR_MAC = "이 Mac은 지금 연결된 내 Mac이 아닙니다. 지금 연결된 Mac에서 다시 실행하세요.";
const CREATE_FORBIDDEN = "프로젝트의 모든 레포 담당자만 새 Story를 만들 수 있습니다.";
const NO_KIT = "아직 kit를 받지 못했습니다. 허브가 kit 저장소를 확인하면 새 Story를 시작할 수 있습니다.";
const PLAN_DOC = { path: "docs/stories/coupon.md", text: "# Story: 쿠폰\n\nStatus: Draft\n" };
const REVIEW_DOC = { path: "docs/stories/coupon.review.md", text: "# 최종 리뷰: 쿠폰\n" };
const INTENT = "쿠폰을 한 번에 발급하고 싶어요.\r\n\n- 정한 것: 한 번만 씁니다.\n- 남은 질문: 만료일\n";
const sha256 = (text) => createHash("sha256").update(text, "utf8").digest("hex");
const git = (cwd, ...args) => {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
};

/** Pairs a Mac for `member` the way `mac connect` does; `token(repo)` is the link that Mac mints for a repo. */
function pairMac(store, member, name) {
  const { deviceCode, userCode } = store.startMac(name);
  store.approveMac(member, userCode);
  const poll = store.pollMac(deviceCode);
  assert.equal(poll.state, "approved");
  const auth = store.mac(poll.macToken);
  return { id: poll.macId, macToken: poll.macToken, token: (repo) => store.macLink(auth, repo).token };
}

/**
 * The world of one test: a TLS Hub (with kit plans unless `kitPlans: false`, like a Hub from before them) where the PL
 * and C own app-be and app-fe, the PL's project 쿠폰 개편 over both and C's project 결제 over C's own app-pay; the PL's
 * Mac with app-be registered and its link from that Mac.
 */
async function world(t, { kitPlans: withKitPlans = true } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "pazmo-team-kit-plan-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const kit = { now: K1, current: () => kit.now };
  let kitPlans;
  const h = await startTestHub(t, withKitPlans ? { kitPlans: (db, board, clock) => (kitPlans = new KitPlanBoard(db, board, kit, clock)) } : {});
  const { store, board } = h;
  const admin = store.acceptInvite(store.bootstrapAdmin(), "mac").member;
  const member = (name) => store.acceptInvite(store.createInvite(admin, name), name).member;
  const pl = member("PL"), c = member("C");
  const repos = {};
  for (const name of ["app-be", "app-fe", "app-pay"]) repos[name] = store.addRepo(admin, name, `git@github.example.com:team/${name}.git`);
  for (const [name, m] of [["app-be", pl], ["app-fe", pl], ["app-be", c], ["app-fe", c], ["app-pay", c]]) store.addOwner(admin, repos[name], m.id);
  const { projectId } = board.createProject({ member: pl }, "쿠폰 개편", [{ repoId: repos["app-be"], baseBranch: "main" }, { repoId: repos["app-fe"], baseBranch: "develop" }]);
  const { projectId: payId } = board.createProject({ member: c }, "결제", [{ repoId: repos["app-pay"], baseBranch: "main" }]);

  // The PL's Mac, as `mac connect` leaves it.
  const mac = pairMac(store, pl, MAC_NAME);
  const data = join(root, "pl-data");
  const dir = join(root, "pl", "app-be");
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q");
  git(dir, "remote", "add", "origin", "https://github.example.com/team/app-be.git");
  const { project } = await addTeamRepo(data, dir);
  const { dataDir } = locate(project, data);
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const token = mac.token(repos["app-be"]);
  writeLinkConfig(dataDir, {
    hub: h.hub.url, caPem: h.tls.caPem, fingerprint: h.tls.fingerprint, token,
    memberId: pl.id, memberName: pl.name, repoId: repos["app-be"], repoName: "app-be", macId: mac.id,
  });
  writeMacLink(data, { version: 1, hub: h.hub.url, macId: mac.id, macToken: mac.macToken, memberId: pl.id, memberName: pl.name, name: MAC_NAME });

  // C's Office, which runs the PL's app-be share.
  const cLink = withKitPlans ? store.link(store.pair(store.createLinkCode(c, repos["app-be"]), "https://github.example.com/team/app-be").token) : null;
  return {
    root, h, store, board, kit, kitPlans, admin, pl, c, repos, projectId, payId, data, token, cLink,
    /** `team plan <action>` as the PL's claude runs it, with the PL's words as `text`. */
    plan: (action, options = {}, text = "") => runPlan({ root: data, request: planRequest(action, options, Buffer.from(text)) }),
    view: (id) => kitPlans.plan({ member: pl }, id),
    plans: () => kitPlans.myPlans(pl.id),
  };
}

/** The Mac plan's split from the PL's Office: app-be alone, which starts at once (E7); C's Office leases the share. */
function running(w, planId) {
  const plLink = w.store.link(w.token);
  const split = w.kitPlans.splitNext(plLink, H);
  w.kitPlans.splitResult(plLink, H, planId, split.leaseId, split.revision, { kind: "proposal", shares: [{ repoId: w.repos["app-be"], text: "발급 API" }] });
  const lease = w.kitPlans.shareNext(w.cLink, H);
  return { shareId: lease.share.shareId, report: (turn, r) => w.kitPlans.report(w.cLink, H, lease.share.shareId, lease.leaseId, turn, r) };
}

const refused = (code, pattern) => (error) => {
  assert.equal(error.code, code, error.message);
  if (pattern) assert.ok(typeof pattern === "string" ? error.message.includes(pattern) : pattern.test(error.message), error.message);
  return true;
};

test("E1, E2, E3, E5: team plan start begins a kit plan from the PL's current Mac in the one project whose repos are all the PL's, and answers its address; the same request again answers the first plan", async (t) => {
  const w = await world(t);
  // E3: the projects the PL may start one in; C's 결제 is not one.
  assert.deepEqual(await w.plan("projects"), { projects: [{ id: w.projectId, name: "쿠폰 개편", repos: ["app-be", "app-fe"] }] });

  const first = await w.plan("start", { title: "쿠폰 발급" }, INTENT);
  assert.deepEqual(first, {
    planId: first.planId, title: "쿠폰 발급", url: `${w.h.hub.url}/plans/${first.planId}`, already: false,
    project: { id: w.projectId, name: "쿠폰 개편" }, direct: false,
  });
  const v = w.view(first.planId);
  assert.deepEqual([v.kind, v.state, v.title, v.intent, v.direct, v.macName], ["kit", "splitting", "쿠폰 발급", INTENT.replace(/\r\n?/g, "\n").trim(), false, MAC_NAME]);
  // E5: the same request sent again (claude lost the answer): the first plan, and no second one.
  assert.deepEqual(await w.plan("start", { title: "쿠폰 발급", project: "쿠폰 개편" }, INTENT), { ...first, already: true });
  assert.equal(w.plans().length, 1);
  // E2: 직접 수행.
  const direct = await w.plan("start", { title: "쿠폰 발급", direct: true }, INTENT);
  assert.equal(direct.already, false);
  assert.equal(w.view(direct.planId).direct, true);

  // E3: two projects the PL may start in, and no --project: nothing is sent; the names come back to ask the PL.
  const { projectId: other } = w.board.createProject({ member: w.pl }, "쿠폰 화면", [{ repoId: w.repos["app-fe"], baseBranch: "develop" }]);
  await assert.rejects(w.plan("start", { title: "다른 일" }, "화면을 바꿉니다."), refused("PLAN_PROJECT", "기획을 시작할 수 있는 프로젝트가 여럿입니다(쿠폰 개편, 쿠폰 화면)"));
  assert.equal(w.plans().length, 2);
  const named = await w.plan("start", { title: "다른 일", project: other }, "화면을 바꿉니다.");
  assert.deepEqual([named.project.name, w.view(named.planId).project.name], ["쿠폰 화면", "쿠폰 화면"]);
  await assert.rejects(w.plan("start", { title: "다른 일", project: "없는 프로젝트" }, "x"), refused("PLAN_PROJECT", "Hub에 프로젝트 없는 프로젝트가 없습니다"));
});

test("E4: the Hub's refusals in E4's sentences with how to go on, and no plan on the Hub", async (t) => {
  const w = await world(t);
  // Not the owner of every repo of the project (C's 결제): said before anything is sent, as the Hub says it.
  await assert.rejects(w.plan("start", { title: "결제", project: "결제" }, "결제를 바꿉니다."), (e) => {
    assert.equal(e.code, "FORBIDDEN");
    assert.ok(e.message.startsWith(`${CREATE_FORBIDDEN} 허브 관리자에게`), e.message);
    assert.match(e.message, /지금 기획을 시작할 수 있는 프로젝트: 쿠폰 개편\.$/);
    return true;
  });
  // No kit on the Hub yet.
  w.kit.now = null;
  await assert.rejects(w.plan("start", { title: "쿠폰 발급" }, INTENT), (e) => e.code === "NO_KIT" && e.message.startsWith(`${NO_KIT} 몇 분 뒤 다시 실행하고`));
  w.kit.now = K1;
  assert.deepEqual(w.plans(), []);

  // The PL's words are checked before anything goes to the Hub.
  await assert.rejects(w.plan("start", { title: "쿠폰 발급" }, " \r\n "), refused("PLAN_TEXT", "하고 싶은 일을 적어 주세요."));
  await assert.rejects(
    runPlan({ root: w.data, request: planRequest("start", { title: "x" }, Buffer.from([0xff, 0xfe, 0x41])) }),
    refused("PLAN_TEXT", "UTF-8이 아닙니다"),
  );
  await assert.rejects(w.plan("start", { title: "x" }, "가".repeat(22_000)), refused("PLAN_TEXT", "하고 싶은 일은 64KB(한글 약 2만 자)까지 적을 수 있습니다."));
  assert.ok(Buffer.byteLength("가".repeat(21_845)) <= 65536);
  assert.equal((await w.plan("start", { title: "긴 글" }, `${"가".repeat(21_845)}\r\n`)).already, false, "64KB once kept as the Hub keeps it");

  // Not the PL's current Mac: a newer Mac of the PL ended this one's links (E4, E6); nothing is read or made.
  pairMac(w.store, w.pl, "새 Mac");
  for (const [action, options, text] of [["start", { title: "쿠폰 발급" }, INTENT], ["projects", {}, ""], ["status", {}, ""], ["answer", { share: "s", turn: "1" }, "답"]])
    await assert.rejects(w.plan(action, options, text), refused("NOT_YOUR_MAC", NOT_YOUR_MAC), action);
  assert.equal(w.plans().length, 1);

  // No Mac link on this Mac at all.
  rmSync(join(w.data, "team", "mac-link.json"));
  await assert.rejects(w.plan("status"), refused("UPLOAD_LINK", "mac connect"));
});

test("E4: a Hub without the routes says so: starting is E4's 옛 허브 sentence, reading and answering send the PL to the plan page", async (t) => {
  const w = await world(t, { kitPlans: false });
  for (const action of ["projects", "start"])
    await assert.rejects(w.plan(action, { title: "쿠폰 발급" }, INTENT), (e) => e.code === "PLAN_HUB_OLD" && e.message === START_OLD_HUB, action);
  assert.equal(START_OLD_HUB, "허브가 아직 Mac에서 기획 시작하기를 모릅니다. 허브 관리자에게 업데이트를 요청하거나, 허브 웹의 새 Story에 붙여 넣으세요.");
  for (const [action, options] of [["status", {}], ["answer", { share: "s", turn: "1" }], ["approve", { share: "s", turn: "1", hash: "0".repeat(64) }], ["review", { share: "s", turn: "1", verdict: "accept" }]])
    await assert.rejects(w.plan(action, options, action === "answer" ? "답" : ""), (e) => e.code === "PLAN_HUB_OLD" && e.message === REPLY_OLD_HUB, action);
});

test("E10–E13: team plan status shows the PL's plans and what waits on the PL; answer, approve and review send the PL's words for the turn shown; a turn that moved on is E13's sentence and records nothing", async (t) => {
  const w = await world(t);
  assert.deepEqual(await w.plan("status"), { plans: [] });
  const { planId } = await w.plan("start", { title: "쿠폰 발급" }, INTENT);
  const { shareId, report } = running(w, planId);
  report(1, { stage: "talking", message: "Q1. 쿠폰은 몇 번 쓰나요?" });

  // E10: each plan with its address, the board card's word and what waits on the PL.
  const [p] = (await w.plan("status")).plans;
  assert.deepEqual([p.id, p.title, p.url, p.path, p.word, p.repo, p.macName], [planId, "쿠폰 발급", `${w.h.hub.url}/plans/${planId}`, `/plans/${planId}`, "kit 대화", "app-be", MAC_NAME]);
  assert.deepEqual(p.waiting.map((x) => [x.shareId, x.repo, x.turn, x.messages, x.actions.send]), [[shareId, "app-be", 1, ["Q1. 쿠폰은 몇 번 쓰나요?"], true]]);

  // E11: the PL's answer, as the PL said it.
  const sent = await w.plan("answer", { share: shareId, turn: "1" }, "한 번만 씁니다.\n");
  assert.deepEqual(sent, { ok: true, planId, url: `${w.h.hub.url}/plans/${planId}` });
  const said = () => w.view(planId).shares[0].messages.filter((m) => m.author === "pl").map((m) => [m.kind, m.text, m.mac]);
  assert.deepEqual(said(), [["answer", "한 번만 씁니다.", MAC_NAME]]);
  // E13: the same turn again is refused in the conversation's words, and recorded once.
  await assert.rejects(w.plan("answer", { share: shareId, turn: "1" }, "한 번만 씁니다."), (e) => {
    assert.equal(e.code, "STALE");
    assert.equal(e.message, `${KIT_PLAN_CHANGED} team plan status로 지금 상태를 다시 확인하세요.`);
    return true;
  });
  assert.equal(said().length, 1);
  assert.deepEqual((await w.plan("status")).plans[0].waiting, [], "the Office has the turn");

  // E12: 계획 승인 for the plan text status showed; a hash of another text moved on.
  report(2, { stage: "plan", message: "계획을 썼습니다.", plan: PLAN_DOC });
  const toApprove = (await w.plan("status")).plans[0].waiting[0];
  assert.deepEqual([toApprove.turn, toApprove.plan.hash], [2, sha256(PLAN_DOC.text)]);
  await assert.rejects(w.plan("approve", { share: shareId, turn: "2", hash: sha256("다른 계획") }), refused("STALE", KIT_PLAN_CHANGED));
  assert.deepEqual(await w.plan("approve", { share: shareId, turn: "2", hash: toApprove.plan.hash }), sent);
  // E12: the final review; 수락 takes no words, 고쳐서 수락 takes the PL's.
  report(3, { stage: "review", message: "최종 리뷰입니다.", review: REVIEW_DOC });
  await assert.rejects(w.plan("review", { share: shareId, turn: "3", verdict: "accept" }, "좋아요"), refused("ARGUMENT", "--verdict fix"));
  await assert.rejects(w.plan("review", { share: shareId, turn: "3", verdict: "fix" }, ""), refused("PLAN_TEXT", "고칠 점이나 다른 방향을 1~4000자로 적어 주세요."));
  await assert.rejects(w.plan("review", { share: shareId, turn: "2", verdict: "fix" }, "버튼 글자"), refused("STALE", KIT_PLAN_CHANGED));
  assert.deepEqual(await w.plan("review", { share: shareId, turn: "3", verdict: "fix" }, "버튼 글자를 키워 주세요."), sent);
  const s = w.view(planId).shares[0];
  assert.deepEqual([s.approval.mac, s.verdict.verdict, s.verdict.note, s.verdict.mac], [MAC_NAME, "fix", "버튼 글자를 키워 주세요.", MAC_NAME]);
  // A word to a share that waits on nobody now: STATE, in the same words.
  await assert.rejects(w.plan("review", { share: shareId, turn: "4", verdict: "accept" }), refused("STATE", KIT_PLAN_CHANGED));
});

test("the command line: team plan reads the PL's words from --text, or with --text - from standard input byte for byte, and prints JSON; its options are checked before anything is read or sent", async (t) => {
  const w = await world(t);
  const run = (args, input) =>
    new Promise((resolve) => {
      const child = execFile(process.execPath, [cli, "team", "plan", ...args, "--data-dir", w.data], { encoding: "utf8" }, (error, stdout, stderr) =>
        resolve({ code: error ? error.code : 0, stdout, stderr }),
      );
      child.stdin.end(input ?? "");
    });
  const piped = await run(["start", "--title", "쿠폰 발급", "--text", "-"], INTENT);
  assert.equal(piped.code, 0, piped.stderr);
  const out = JSON.parse(piped.stdout);
  assert.equal(out.url, `${w.h.hub.url}/plans/${out.planId}`);
  assert.equal(w.view(out.planId).intent, INTENT.replace(/\r\n?/g, "\n").trim());
  const file = join(w.root, "요청 글.md");
  writeFileSync(file, INTENT);
  const fromFile = await run(["start", "--title", "쿠폰 발급", "--text", file]);
  assert.deepEqual(JSON.parse(fromFile.stdout), { ...out, already: true }, "the same request from a file");
  const status = await run(["status"]);
  assert.equal(JSON.parse(status.stdout).plans[0].id, out.planId);

  // E1: whatever title claude gives the plan, also one that starts with "--", and a project whose name does.
  const dash = await run(["start", "--title", "--dry-run 옵션 추가", "--text", "-"], "미리 보기만 하는 옵션을 더합니다.\n");
  assert.equal(dash.code, 0, dash.stderr);
  const dashed = JSON.parse(dash.stdout);
  assert.deepEqual([dashed.title, w.view(dashed.planId).title, dashed.already], ["--dry-run 옵션 추가", "--dry-run 옵션 추가", false]);
  const { projectId: flagLike } = w.board.createProject({ member: w.pl }, "--실험", [{ repoId: w.repos["app-fe"], baseBranch: "develop" }]);
  const inProject = await run(["start", "--title", "--direct 없이", "--project", "--실험", "--text", "-"], "화면을 바꿉니다.\n");
  assert.equal(inProject.code, 0, inProject.stderr);
  assert.deepEqual(JSON.parse(inProject.stdout).project, { id: flagLike, name: "--실험" });
  // The same words in the container form, as the Mac's team plan passes them on: taken as values (outside the Office
  // image it stops at PLATFORM, after the options were read).
  const contained = spawnSync(process.execPath, [cli, "container", "plan", "start", "--title", "--dry-run 옵션 추가", "--project", "--실험"], { encoding: "utf8", input: "" });
  assert.equal(JSON.parse(contained.stderr).code, "PLATFORM", contained.stderr);

  // The guide is the upload's: "허브에 올려줘" and the PL's plans are one guide.
  const shown = spawnSync(process.execPath, [cli, "team", "plan", "--guide"], { encoding: "utf8" });
  assert.equal(shown.status, 0, shown.stderr);
  assert.equal(shown.stdout, readFileSync(guide, "utf8"));
  for (const args of [
    ["team", "plan"],
    ["team", "plan", "later"],
    ["team", "plan", "start", "--text", "-"],
    ["team", "plan", "projects", "--title", "x"],
    ["team", "plan", "status", "--project", "x"],
    ["team", "plan", "approve", "--share", "s", "--turn", "1", "--hash", "abc"],
    ["team", "plan", "approve", "--share", "s", "--turn", "1", "--hash", "0".repeat(64), "--text", "-"],
    ["team", "plan", "answer", "--share", "s", "--turn", "x", "--text", "-"],
    ["team", "plan", "review", "--share", "s", "--turn", "1", "--verdict", "maybe"],
    ["team", "plan", "start", "--guide"],
    ["team", "list", "--title", "x"],
    ["team", "upload", "--direct"],
    ["container", "plan", "status", "--data-dir", "/x"],
    ["container", "plan", "start", "--title", "x", "--text", "-"],
    // Only a plan's title and project take a value that starts with "--"; a missing one is still refused.
    ["team", "plan", "start", "--text", "-", "--title"],
    ["team", "plan", "start", "--title", "", "--text", "-"],
    ["team", "plan", "start", "--title", "--text", "-"],
    ["team", "plan", "answer", "--share", "--turn", "1", "--text", "-"],
    ["team", "plan", "review", "--share", "s", "--turn", "1", "--verdict", "--accept"],
    ["container", "plan", "approve", "--share", "s", "--turn", "1", "--hash", "--x"],
    ["team", "add", "--project", "--x", "--data-dir", w.data],
    ["team", "upload", "--story", "s.md", "--tasks", "t.json", "--project", "--x", "--data-dir", w.data],
    ["container", "upload", "--project", "--x"],
  ]) {
    const r = spawnSync(process.execPath, [cli, ...args], { encoding: "utf8", input: "" });
    assert.equal(r.status, 1, args.join(" "));
    assert.equal(JSON.parse(r.stderr).code, "ARGUMENT", `${args.join(" ")}: ${r.stderr}`);
  }
  const noFile = spawnSync(process.execPath, [cli, "team", "plan", "answer", "--share", "s", "--turn", "1", "--text", join(w.root, "없음.md"), "--data-dir", w.data], { encoding: "utf8" });
  assert.equal(JSON.parse(noFile.stderr).code, "PLAN_TEXT");
  // Outside the Office image, container plan does nothing.
  const outside = spawnSync(process.execPath, [cli, "container", "plan", "status"], { encoding: "utf8", input: "" });
  assert.equal(JSON.parse(outside.stderr).code, "PLATFORM");
});

test("container plan: the PL's words come on standard input byte for byte, only for the actions that take them, after the options are checked", async () => {
  const seen = [];
  const plan = async (o) => (seen.push(o), { ok: true });
  const words = Buffer.from("결제\r\n하고 싶은 일\n", "utf8");
  await planFromMac("start", { title: "쿠폰", project: "쿠폰 개편", direct: true }, Readable.from([words.subarray(0, 4), words.subarray(4)]), { root: "/data", plan });
  assert.equal(seen[0].root, "/data");
  assert.deepEqual({ ...seen[0].request, text: seen[0].request.text.toString("hex") }, { action: "start", title: "쿠폰", project: "쿠폰 개편", direct: true, text: words.toString("hex") });
  const untouched = new Readable({ read() { assert.fail("status reads no standard input"); } });
  await planFromMac("status", {}, untouched, { root: "/data", plan });
  assert.deepEqual(seen[1].request, { action: "status" });
  await assert.rejects(planFromMac("answer", { share: "s" }, new Readable({ read() { assert.fail("not read"); } }), { root: "/data", plan }), refused("ARGUMENT"));
  await assert.rejects(planFromMac("answer", { share: "s", turn: "1" }, Readable.from([Buffer.alloc(1024 * 1024 + 1, 0x61)]), { root: "/data", plan }), refused("PLAN_TEXT", "답은 1~4000자"));
  assert.equal(seen.length, 2);
});

// T4: the guide claude reads on the PL's Mac (skills/pazmo-hub-upload/SKILL.md, what `team plan --guide` prints).

/** The guide's `team plan` command lines (after its front matter): those in its sh blocks and in its inline code, as argument lists. */
function guideCommands(guideText) {
  const text = guideText.slice(guideText.indexOf("\n---\n", 4) + 5);
  const lines = [
    ...text.split("\n").map((l) => l.trim()),
    ...[...text.matchAll(/`(~\/\.pazmo\/bin\/pazmo-office team plan [^`]*)`/g)].map((m) => m[1]),
  ].filter((l) => l.startsWith("~/.pazmo/bin/pazmo-office team plan ") && !l.includes("<action>") && !l.endsWith(" --guide"));
  return lines.map((line) => {
    const heredoc = line.endsWith(" <<'PAZMO_TEXT_END'");
    const body = line.slice("~/.pazmo/bin/pazmo-office team plan ".length).replace(/ <<'PAZMO_TEXT_END'$/, "");
    const args = [...body.matchAll(/'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2]);
    // The PL's words go on standard input through the here-document, never in an option.
    assert.equal(args.includes("--text"), heredoc, line);
    if (heredoc) assert.equal(args[args.indexOf("--text") + 1], "-", line);
    return { line, args };
  });
}

test("T4, E1–E3, E10–E13: the guide's own command lines start a kit plan, show what waits and send the PL's answer, 계획 승인 and each final review call", async (t) => {
  const w = await world(t);
  const run = (args, input) =>
    new Promise((resolve) => {
      const child = execFile(process.execPath, [cli, "team", "plan", ...args, "--data-dir", w.data], { encoding: "utf8" }, (error, stdout, stderr) =>
        resolve({ code: error ? error.code : 0, stdout, stderr }),
      );
      child.stdin.end(input ?? "");
    });
  const commands = guideCommands(readFileSync(guide, "utf8"));
  const keyOf = (args) => (args[0] === "review" ? `review ${args[args.indexOf("--verdict") + 1]}` : args[0]);
  const byKey = new Map();
  for (const { line, args } of commands) {
    // A command the guide writes twice is written the same way.
    if (byKey.has(keyOf(args))) assert.deepEqual(args, byKey.get(keyOf(args)), line);
    byKey.set(keyOf(args), args);
  }
  assert.deepEqual([...byKey.keys()].sort(), ["answer", "approve", "projects", "review accept", "review fix", "review redirect", "start", "status"]);
  /** The guide's line for `key` with its placeholders filled, run as claude runs it; its JSON answer. */
  const guided = async (key, values = {}, input = "") => {
    const args = byKey.get(key).map((a) => (a in values ? values[a] : a));
    assert.deepEqual(args.filter((a) => /^<.*>$/.test(a)), [], `${key}: every placeholder filled`);
    const r = await run(args, input);
    assert.equal(r.code, 0, `${key}: ${r.stderr}`);
    return JSON.parse(r.stdout);
  };

  // E3: the projects; E1: the start, with the project's id as the guide writes it.
  assert.deepEqual((await guided("projects")).projects.map((p) => p.id), [w.projectId]);
  const started = await guided("start", { "<title>": "쿠폰 발급", "<project id>": w.projectId }, INTENT);
  assert.deepEqual([started.title, started.url, started.already, started.project.name, started.direct], ["쿠폰 발급", `${w.h.hub.url}/plans/${started.planId}`, false, "쿠폰 개편", false]);
  assert.equal(w.view(started.planId).intent, INTENT.replace(/\r\n?/g, "\n").trim());
  // E5: the same line again (claude lost the answer) is the first plan.
  assert.deepEqual(await guided("start", { "<title>": "쿠폰 발급", "<project id>": w.projectId }, INTENT), { ...started, already: true });

  // E10, E11: what waits, then the PL's answer as the PL said it.
  const { shareId, report } = running(w, started.planId);
  report(1, { stage: "talking", message: "Q1. 쿠폰은 몇 번 쓰나요?" });
  const asked = (await guided("status")).plans[0].waiting[0];
  assert.deepEqual([asked.shareId, asked.turn, asked.messages], [shareId, 1, ["Q1. 쿠폰은 몇 번 쓰나요?"]]);
  const at = (turn, more = {}) => ({ "<shareId>": shareId, "<turn>": String(turn), ...more });
  const sent = await guided("answer", at(asked.turn), "한 번만 씁니다.\n");
  assert.deepEqual(sent, { ok: true, planId: started.planId, url: started.url });
  // E13: the same turn again changes nothing and says the guide's sentence.
  const again = await run(byKey.get("answer").map((a) => at(1)[a] ?? a), "한 번만 씁니다.");
  assert.equal(JSON.parse(again.stderr).code, "STALE");
  assert.ok(JSON.parse(again.stderr).error.startsWith(KIT_PLAN_CHANGED));
  assert.deepEqual((await guided("status")).plans[0].waiting, [], "nothing waits on the PL: the guide's 지금 PL의 답을 기다리는 것이 없습니다.");

  // E12: 계획 승인 with the hash status showed, then each final review call.
  report(2, { stage: "plan", message: "계획을 썼습니다.", plan: PLAN_DOC });
  const plan = (await guided("status")).plans[0].waiting[0];
  assert.deepEqual(await guided("approve", at(plan.turn, { "<plan.hash>": plan.plan.hash })), sent);
  report(3, { stage: "review", message: "최종 리뷰입니다.", review: REVIEW_DOC });
  assert.deepEqual(await guided("review fix", at(3), "버튼 글자를 키워 주세요."), sent);
  report(4, { stage: "review", message: "고쳤습니다.", review: REVIEW_DOC });
  assert.deepEqual(await guided("review redirect", at(4), "결제 화면부터 바꿉니다."), sent);
  report(5, { stage: "review", message: "다시 썼습니다.", review: REVIEW_DOC });
  assert.deepEqual(await guided("review accept", at(5)), sent);
  const said = w.view(started.planId).shares[0].messages.filter((m) => m.author === "pl").map((m) => [m.kind, m.text, m.mac]);
  assert.deepEqual(said, [
    ["answer", "한 번만 씁니다.", MAC_NAME],
    ["approve", "승인", MAC_NAME],
    ["fix", "고쳐서 수락: 버튼 글자를 키워 주세요.", MAC_NAME],
    ["redirect", "방향이 다름: 결제 화면부터 바꿉니다.", MAC_NAME],
    ["accept", "수락", MAC_NAME],
  ]);
});

test("T4, S4b, E1–E4, E6, E10–E13, H2: the guide makes \"허브에 올려줘\" start a kit plan at once and says what claude tells the PL, sends and never does", () => {
  const text = readFileSync(guide, "utf8");
  const [, front, body] = text.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  // The install line checks these two lines; the description is what makes claude pick the guide.
  assert.match(front, /^name: pazmo-hub-upload\ndescription: \S[^\n]*$/);
  const description = front.split("\n")[1].slice("description: ".length);
  for (const part of ['"허브에 올려줘"', '"직접 수행으로 허브에 올려줘"', '"허브 기획 어떻게 됐어?"', '"승인"', '"수락"', "team plan start", "team plan status", "team plan answer"])
    assert.ok(description.includes(part), `the description names ${part}`);
  assert.ok(!description.includes("team upload"), "S4b: the description never sends claude to team upload");
  assert.doesNotMatch(description, /: | #/, "a plain YAML scalar");
  assert.ok([...description].length <= 1024);

  // Compared with runs of white space as one space: the guide's lines are wrapped for reading.
  const flat = (s) => s.replace(/\s+/g, " ");
  const said = (part) => assert.ok(flat(body).includes(flat(part)), `the guide says ${part}`);
  // S4b: always a kit plan; team upload only by hand.
  said('"허브에 올려줘" never runs\n  `team upload` and never writes its Task file');
  said('- Run `team upload` for "허브에 올려줘", also when the Hub cannot start a kit plan.');
  // O1, E1: at once, then the line, title, address and the request as sent.
  said("Do it at once: do not show the request first and do not ask whether to send it.");
  said("허브에 기획을 시작했습니다.\n   제목: <title>\n   주소: <url>");
  said("<the request, exactly as sent>");
  // H2 (가): the request's parts, and what is left out of it.
  for (const part of ["무엇을 왜 만드는지", "정한 것", "뺀 것", "남은 질문", "A kit plan file written in this conversation", "`대화에 있던 <뺀 것의 종류>는 이 글에서 뺐습니다.`"]) said(part);
  // D12: only what the conversation said; a part it has nothing for is not there at all, and nothing is added.
  said("It holds only what the conversation said, in these parts, each only when the conversation has something for it");
  said("남은 질문: the questions raised in the conversation and left open.");
  said("A part the conversation has nothing for is left out, heading and all: never fill it, and never write that there is nothing for it");
  said("Add nothing of your own: no requirement, decision, question, risk or suggestion that nobody in the conversation raised.");
  said("Leave out every token, password, API key, secret,\n   connection detail");
  // E2, E3: 직접 수행; the project asked once, only when several are left.
  said("Add `--direct` only when the PL asked for 직접 수행");
  said("ask the PL once, `어느 프로젝트에 올릴까요?`, with the names of the projects in the list");
  said("- One project in the list: use it.");
  // E4: the Hub's sentence passed on, for each refusal of E4.
  said("Pass on the `error` sentence as it is");
  for (const code of ["FORBIDDEN", "NO_KIT", "PLAN_HUB_OLD", "NOT_YOUR_MAC", "PLAN_PROJECT", "PLAN_TEXT", "STALE", "STATE", "OFFICE_OFF", "HUB_UNREACHABLE"]) said(`| \`${code}`);
  for (const sentence of [CREATE_FORBIDDEN, NO_KIT.split(". ")[0], START_OLD_HUB.split(". ")[0], NOT_YOUR_MAC.split(". ")[0]]) said(sentence);
  assert.ok(REPLY_OLD_HUB.includes("기획을 읽고 답하기를 모릅니다."));
  said("기획을 읽고 답하기를 모릅니다.");
  said("For a start, also show the request you wrote, for the PL to paste into the Hub web's **새 Story**.");
  // E10–E13: what is shown, the PL's words unchanged, 보냈습니다, and E13's sentence.
  said("in full and unchanged (no summary, no shortening, no translation)");
  said("`지금 PL의 답을 기다리는 것이 없습니다.`");
  said("`지금 PL의 답을 기다리는 것이 없습니다.` first and in these words, as its own line");
  said("tell the PL `보냈습니다.`");
  said(`Tell the PL \`${KIT_PLAN_CHANGED}\`, run \`team plan status\``);
  said("Do not run `status` again between the PL's word and sending it");
  // D13: E13's sentence also when claude can tell before sending that the turn moved on, and in these words.
  said("Only to a `waiting` entry you showed in this conversation and have not sent a word to yet");
  said("- You already sent a word to the entry you showed (you told the PL `보냈습니다.` for it): it no longer waits.");
  said("- The PL's word is for a kit question, plan text or final review you have not shown, in a plan you showed");
  said("In each case send nothing further.");
  said("Say that sentence first and in these words, not an account of your own");
  // E6.
  for (const never of [
    "- Send an answer, 계획 승인 or final review call the PL did not say, or change the PL's words.",
    "- Press [이대로 시작], 다시 하기, 다시 시도 or [취소] for the PL",
    "- Put a token, password, key, connection detail or personal data in the request.",
    "- Install the kit or run its `/story` on this Mac for a Hub plan.",
  ])
    said(never);
});

test("T8, E4, E5, E6, E10: the guide's changes from the final review: E10's line for a plan at 나누기 확인, told by what status says of it; E5's first line for the same plan; claude's own words in the PL's language; 정한 것 and 뺀 것 only from the PL", async (t) => {
  const w = await world(t);
  const text = readFileSync(guide, "utf8");
  const flat = (s) => s.replace(/\s+/g, " ");
  const said = (part) => assert.ok(flat(text).includes(flat(part)), `the guide says ${part}`);

  // E10: a plan at 나누기 확인 (here one from the web's 새 Story) waits on no word: status has no `waiting` entry for it,
  // and says it by its state and board word, with its address.
  const web = w.kitPlans.createPlan(w.pl, { projectId: w.projectId, title: "웹 기획", intent: "쿠폰 화면을 바꿉니다.", direct: false }).planId;
  const plLink = w.store.link(w.token);
  const split = w.kitPlans.splitNext(plLink, H);
  w.kitPlans.splitResult(plLink, H, web, split.leaseId, split.revision, { kind: "proposal", shares: [{ repoId: w.repos["app-fe"], text: "쿠폰 화면" }] });
  const { plans } = await w.plan("status");
  assert.deepEqual(plans.map((p) => [p.id, p.title, p.state, p.word, p.url, p.waiting]), [[web, "웹 기획", "proposed", "나누기 확인", `${w.h.hub.url}/plans/${web}`, []]]);
  said("`state` (`proposed` while it waits at 나누기 확인 for the PL's [이대로 시작]");
  // The guide's line for it is the board's own 확인할 것 sentence for that plan, between its title and address.
  const [ask] = kitCardAsks(w.plans().find((p) => p.id === web));
  assert.equal(ask.word, "나누기 확인");
  said(`<title>: ${ask.why} <url>`);
  // That line in place of E10's sentence when nothing else waits; the sentence when nothing waits at all.
  said("- and a plan is at 나누기 확인: those lines come first, in place of `지금 PL의 답을 기다리는 것이 없습니다.`, which you do not say then;");
  said("- else say `지금 PL의 답을 기다리는 것이 없습니다.` first and in these words, as its own line");
  said("A plan at 멈춤 or 머지 실패 needs the PL on its plan page (다시 시도, 다시 하기): say so with its address.");

  // E5: the same request again is the first plan (`already`), and claude's first line says so, also after a lost answer.
  const first = await w.plan("start", { title: "쿠폰 발급" }, INTENT);
  assert.deepEqual(await w.plan("start", { title: "쿠폰 발급" }, INTENT), { ...first, already: true });
  said("When it printed `\"already\":true` (the Hub already has a plan from this same request, also when that plan is finished), the first line is `허브에 이미 같은 기획이 있습니다.` in place of `허브에 기획을 시작했습니다.`, and the rest as above.");
  said("tell the PL the plan as in step 4 (with `허브에 이미 같은 기획이 있습니다.` when the first run had started it)");

  // E4: the Hub's sentences and the guide's own lines word for word; claude's own words around them in the PL's language.
  said("## Talking to the PL\n\nTalk to the PL in the language the PL uses in this conversation.");
  said("what the command prints for the PL (the Hub's `error` sentence of a refusal;");
  for (const line of ["허브에 기획을 시작했습니다.", "지금 PL의 답을 기다리는 것이 없습니다.", "보냈습니다.", KIT_PLAN_CHANGED]) said(`\`${line}\``);
  said("Your own words around them (what happened, how to go on, a question) are in the PL's language");
  said("Pass on the `error` sentence as it is: it says what is wrong and how to go on. Your own words around it are in the PL's language (see Talking to the PL).");

  // E6: 정한 것 is what the PL decided, 뺀 것 only what the PL said to leave out; a suggestion of claude's the PL did not
  // plainly say yes to is in neither.
  said("- 정한 것: what the PL decided in the conversation, in the PL's own words or by plainly saying yes to a suggestion.");
  said("- 뺀 것: only what the PL said to leave out of the work (not what you leave out of this text).");
  said("A suggestion of yours (to decide something, or to leave something out) goes into neither 정한 것 nor 뺀 것 unless the PL plainly said yes to it.");
  said("- Put a suggestion of yours that the PL did not plainly say yes to under 정한 것 or 뺀 것.");
  assert.doesNotMatch(flat(text), /정한 것: what the conversation decided|뺀 것: what the conversation decided/);
});

test("tracker-records-kit-plans T8, S3, E6: team plan start --issue attaches the plan to an existing tracker issue; a key that is not one, a PL whose plans would not record or a Hub that cannot is refused before anything is made", async (t) => {
  const w = await world(t);
  // The key is checked as the Hub checks it, before anything is read or sent; an empty one is none.
  for (const issue of ["EEVEE 77", "https://jira.example.com/browse/EEVEE-77", "가-1"])
    assert.throws(() => planRequest("start", { title: "x", issue }, Buffer.from("y")), refused("PLAN_ISSUE", EXISTING_ISSUE_INVALID), issue);
  assert.equal("issue" in planRequest("start", { title: "x", issue: " " }, Buffer.from("y")), false);
  assert.equal(planRequest("start", { title: "x", issue: " EEVEE-77 " }, Buffer.from("y")).issue, "EEVEE-77");

  // 작업 기록 off (no server, then the PL's switch off): said before anything is made.
  await assert.rejects(w.plan("start", { title: "쿠폰 발급", issue: "EEVEE-77" }, INTENT), refused("TRACKER_OFF", EXISTING_ISSUE_OFF));
  w.board.tracker.save(w.admin, { server: `ghcr.io/team/tracker-mcp@sha256:${"a".repeat(64)}`, settings: "", tokenName: "JIRA_PERSONAL_TOKEN", guides: {} });
  await assert.rejects(w.plan("start", { title: "쿠폰 발급", issue: "EEVEE-77" }, INTENT), refused("TRACKER_OFF", EXISTING_ISSUE_OFF));
  assert.deepEqual(w.plans(), []);

  // "EEVEE-77에 붙여서 허브에 올려줘": the plan keeps the issue, and the answer says it; a resend answers the same plan.
  w.board.tracker.setRecords(w.pl, true);
  const first = await w.plan("start", { title: "쿠폰 발급", issue: "EEVEE-77" }, INTENT);
  assert.deepEqual(first, {
    planId: first.planId, title: "쿠폰 발급", url: `${w.h.hub.url}/plans/${first.planId}`, already: false,
    project: { id: w.projectId, name: "쿠폰 개편" }, direct: false, trackerIssue: "EEVEE-77",
  });
  assert.equal(w.view(first.planId).trackerIssue, "EEVEE-77");
  assert.deepEqual(await w.plan("start", { title: "쿠폰 발급", issue: "EEVEE-77" }, INTENT), { ...first, already: true });
  // Without --issue: the answer as before, and another plan.
  const plain = await w.plan("start", { title: "쿠폰 발급" }, INTENT);
  assert.equal("trackerIssue" in plain, false);
  assert.notEqual(plain.planId, first.planId);
  assert.equal(w.view(plain.planId).trackerIssue, null);

  // A Hub from before T8 does not say trackerIssue in its project list: refused, and nothing sent to start.
  const started = [];
  const old = {
    address: (path) => `https://hub.example.com${path}`,
    retired: async () => null,
    projects: async () => [{ id: "p-1", name: "쿠폰 개편", repos: [], canPlan: true }],
    start: async (input) => (started.push(input), { planId: "x", title: "x", already: false, path: "/plans/x" }),
    plans: async () => [],
  };
  const request = planRequest("start", { title: "쿠폰 발급", issue: "EEVEE-77" }, Buffer.from(INTENT));
  await assert.rejects(runPlan({ root: w.data, request, link: old }), refused("PLAN_HUB_OLD", ISSUE_OLD_HUB));
  assert.deepEqual(started, []);
  // Without --issue that Hub starts the plan as before, with no trackerIssue in what is sent.
  await runPlan({ root: w.data, request: planRequest("start", { title: "쿠폰 발급" }, Buffer.from(INTENT)), link: old });
  assert.deepEqual(Object.keys(started[0]).sort(), ["direct", "intent", "projectId", "title"]);

  // The command line: --issue is start's alone, and its key is checked before anything is read or sent.
  // (Run beside the Hub in this process, never blocking it.)
  const cliRun = (args) =>
    new Promise((resolve) => {
      const child = execFile(process.execPath, [cli, "team", "plan", ...args, "--data-dir", w.data], { encoding: "utf8" }, (error, stdout, stderr) =>
        resolve({ code: error ? error.code : 0, stdout, stderr }),
      );
      child.stdin.end(INTENT);
    });
  const bad = await cliRun(["start", "--title", "x", "--issue", "EEVEE 77", "--text", "-"]);
  assert.equal(JSON.parse(bad.stderr).code, "PLAN_ISSUE", bad.stderr);
  const elsewhere = await cliRun(["status", "--issue", "EEVEE-77"]);
  assert.equal(JSON.parse(elsewhere.stderr).code, "ARGUMENT", elsewhere.stderr);
  const good = await cliRun(["start", "--title", "CLI에서", "--issue", "EEVEE-77", "--text", "-"]);
  assert.equal(good.code, 0, good.stderr);
  assert.equal(w.view(JSON.parse(good.stdout).planId).trackerIssue, "EEVEE-77");
});
