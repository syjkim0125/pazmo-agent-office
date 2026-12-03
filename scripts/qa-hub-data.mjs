#!/usr/bin/env node
// Usage: node scripts/qa-hub-data.mjs task|awaiting-approval --hub https://<QA hub> <whose link> [options below]
//
// QA fixture (office-in-container Q6, Q9 b, Q14, Q20 b): test data on the QA Hub, made as a member's Office makes it,
// through the Hub's team Story routes with one of that member's repo links. Whose link (one of):
//   --office-container <name> --home <test home>   the container Office <name> on the Office VM of that home (the
//                                                  Colima profile <name>, as PAZMO_QA_NAME names both): its own link
//   --office-data <folder>                         an Office data folder on this Mac (the earlier Office of
//                                                  scripts/qa-earlier-office.mjs: <home>/.local/share/pazmo-agent-office)
//   --pair (--email <mail> --password-file <file> | --invite <link> --email <mail> --password-file <file>
//          | --session-file <file>)               pairs a new Mac for that member through the Mac API and mints a link;
//                                                  the Hub retires the member's earlier Mac (and its Office's links), so
//                                                  use it only for a member without an Office yet
// Options: [--repo <Hub repo name>] (needed when the member has more than one) [--via http://127.0.0.1:<port>]
//
//   task [--kind plain|sandbox] [--title <title>] [--spec-file <file>] [--base-branch main]
//     A new open Story with one work Task of the repo, ready for the member's Office to take (its PL is the member).
//     plain: a one-line README change. sandbox (Q14, docs/qa.md): the AI tries the network with programs the sandbox
//     has (node's fetch of https://example.com and bash's /dev/tcp; the sandbox has no curl) and writes outside the repo
//     and outside /tmp (a writable tmpfs by design) to /etc/qa-sandbox-write and /qa-sandbox-write, and writes what
//     happened to qa-sandbox.md. --spec-file replaces the Task text.
//     Before it opens, its Story base feature/story-<N>/base is made in the repo at the base branch's tip, as an
//     opened Story's is: by the member's Office (--office-container or --office-data, not --pair), from its clone and
//     with its GitHub login. That branch is the only write to the repo; the base branch is only read.
//   awaiting-approval [--base-branch main]
//     A Story waiting for its PL's result approval (승인 대기): one work Task the fixture takes and reports merged, and
//     the Story check reported passed, under the member's link. Its merge and checked commits are made up (they are
//     in no repo), so once the PL approves it (`team finish --story <N>`), the PL's Office's merge of the Story stops
//     at the Story base it cannot find and writes nothing to the repo. Needs the member's Office idle (one open Task
//     per member) and no other ready Task in the repo (a claim takes the oldest).
// Both put the Story in the project "QA 시험 <repo>" (made with base branch --base-branch when missing). Tokens are read
// from the Office's files or the Hub's answers and never printed. The last line is RESULT: OK or FAILED.
import { createHash, randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { hubTarget, macCall, pairMac, parseArgs, refuse, report, runFixture, signIn, storyCall } from "./qa-hub-client.mjs";
import { testHome } from "./qa-earlier-office.mjs";

const CONTAINER_DATA = "/home/node/.local/share/pazmo-agent-office";
const BREW = "/opt/homebrew";

/** Every hub-link.json under an Office data folder (a repo's link is in its data directory), at most four levels down. */
function scanLinks(root) {
  const found = [];
  const walk = (dir, depth) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const path = join(dir, e.name);
      if (e.isFile() && e.name === "hub-link.json") {
        try {
          found.push(JSON.parse(readFileSync(path, "utf8")));
        } catch {
          // Not a link this fixture can use.
        }
      } else if (e.isDirectory() && !e.isSymbolicLink() && depth < 4 && e.name !== "node_modules" && e.name !== ".git") walk(path, depth + 1);
    }
  };
  walk(root, 0);
  return found;
}

/** The same scan inside the container Office, by its own node; the answer goes to this process only. */
function containerLinks(name, home) {
  if (!/^pazmo-(qa|probe)(-[a-z0-9]{1,12})?$/.test(name)) refuse(`--office-container ${name} is not a QA container name (pazmo-qa or pazmo-qa-<name>)`);
  const socket = join(home, ".colima", name, "docker.sock");
  if (!existsSync(socket)) refuse(`no Office VM docker at ${socket} (is the VM ${name} of ${home} on?)`);
  const script = `const fs=require("fs"),p=require("path");const out=[];const walk=(d,n)=>{let es;try{es=fs.readdirSync(d,{withFileTypes:true})}catch{return}for(const e of es){const f=p.join(d,e.name);if(e.isFile()&&e.name==="hub-link.json"){try{out.push(JSON.parse(fs.readFileSync(f,"utf8")))}catch{}}else if(e.isDirectory()&&n<4&&e.name!=="node_modules"&&e.name!==".git")walk(f,n+1)}};walk(${JSON.stringify(CONTAINER_DATA)},0);process.stdout.write(JSON.stringify(out))`;
  const config = join(home, ".pazmo", "docker");
  const result = spawnSync(`${BREW}/bin/docker`, ["--config", existsSync(config) ? config : join(home, ".qa-docker"), "--host", `unix://${socket}`, "exec", name, "node", "-e", script], {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    env: { HOME: home, PATH: `${BREW}/bin:/usr/bin:/bin` },
  });
  if (result.status !== 0) refuse(`reading the links of container ${name} failed: ${result.stderr.trim().split("\n").pop()}`);
  try {
    return JSON.parse(result.stdout);
  } catch {
    return refuse(`container ${name} gave no list of links`);
  }
}

/** One repo link of the member: { token, repoId, repoName, member, source, office }; `office` is the Office it came
 * from ({ container, home } or { data, home }), null for a new pairing. */
async function memberLink(t, o) {
  const ways = ["office-container", "office-data", "pair"].filter((k) => o[k]);
  if (ways.length !== 1) refuse("say whose link to use: --office-container <name> --home <test home>, --office-data <folder>, or --pair with a sign-in");
  const pick = (links, source) => {
    const ours = links.filter((l) => l && typeof l.token === "string" && l.hub === t.origin && (!o.repo || l.repoName === o.repo));
    if (ours.length === 0) refuse(`${source} has no link to ${t.origin}${o.repo ? ` for the repo ${o.repo}` : ""} yet (has the Office linked its repos?)`);
    if (ours.length > 1) refuse(`${source} links several repos (${ours.map((l) => l.repoName).join(", ")}): name one with --repo`);
    const l = ours[0];
    return { token: l.token, repoId: l.repoId, repoName: l.repoName ?? l.repoId, member: l.memberName, source };
  };
  if (o["office-container"]) {
    const home = testHome(o.home);
    return { ...pick(containerLinks(o["office-container"], home), `container ${o["office-container"]}`), office: { container: o["office-container"], home } };
  }
  if (o["office-data"]) {
    const dir = resolve(o["office-data"]);
    if (!existsSync(dir) || !statSync(dir).isDirectory()) refuse(`--office-data ${dir} is no folder`);
    // The earlier Office of a test home keeps its data in <home>/.local/share/pazmo-agent-office and runs as that home.
    const home = testHome(o.home ?? resolve(dir, "..", "..", ".."));
    return { ...pick(scanLinks(dir), `data folder ${dir}`), office: { data: dir, home } };
  }
  const session = await signIn(t, o);
  const mac = await pairMac(t, session, "QA fixture");
  const repos = (await macCall(t, mac.macToken, "GET", "/api/mac/repos")).repos ?? [];
  const mine = repos.filter((r) => !o.repo || r.name === o.repo);
  if (mine.length !== 1) refuse(mine.length ? `the member owns several repos (${mine.map((r) => r.name).join(", ")}): name one with --repo` : `the member owns no repo${o.repo ? ` named ${o.repo}` : ""}`);
  const linked = await macCall(t, mac.macToken, "POST", "/api/mac/link", { repoId: mine[0].repoId });
  return { token: linked.token, repoId: linked.repoId, repoName: linked.repoName, member: linked.member.name, source: "a new Mac pairing (the member's earlier Mac is retired)", office: null };
}

/**
 * Made in the Office of `office` with the Office's own code: the clone of `repoId` in its registry, the tip of
 * `baseBranch` on origin, and the push of `feature/story-<n>/base` at it (refused when origin has that branch at
 * another commit). Prints {"sha","made"} on success.
 */
const BASE_SCRIPT = (src) => `
const [root, repoId, baseBranch, n] = process.argv.slice(1);
const { homedir } = await import("node:os");
const { dataRoot, locate } = await import(${JSON.stringify(`${src}/cli/project.ts`)});
const { readTeam } = await import(${JSON.stringify(`${src}/team/registry.ts`)});
const { readLinkConfig } = await import(${JSON.stringify(`${src}/runtime/hub-link.ts`)});
const { fetchBaseTip, pushStoryBase } = await import(${JSON.stringify(`${src}/team/branch.ts`)});
const data = dataRoot(root || undefined);
const entry = readTeam(data).repos.find((e) => {
  try { return readLinkConfig(locate(e.project, data).dataDir)?.repoId === repoId; } catch { return false; }
});
if (!entry) { console.error("the Office has no clone of that repo yet"); process.exit(1); }
const env = { home: homedir(), pathEnv: process.env.PATH ?? "" };
const sha = await fetchBaseTip(entry.project, baseBranch, env);
const made = await pushStoryBase(entry.project, "feature/story-" + n + "/base", sha, env);
process.stdout.write(JSON.stringify({ sha, made }));
`;

/** The Story base of Story `n` in the link's repo, made by the member's Office (see BASE_SCRIPT). */
function makeStoryBase(link, baseBranch, n) {
  if (!link.office) refuse("task needs the Office that will run the Task (--office-container or --office-data): it makes the Story base from its clone");
  const args = [String(link.office.data ?? ""), link.repoId, baseBranch, String(n)];
  let result;
  if (link.office.container) {
    const { container: name, home } = link.office;
    const socket = join(home, ".colima", name, "docker.sock");
    const config = join(home, ".pazmo", "docker");
    result = spawnSync(
      `${BREW}/bin/docker`,
      ["--config", existsSync(config) ? config : join(home, ".qa-docker"), "--host", `unix://${socket}`, "exec", name, "node", "--input-type=module", "-e", BASE_SCRIPT("/opt/pazmo-office/src"), ...args],
      { encoding: "utf8", maxBuffer: 1024 * 1024, env: { HOME: home, PATH: `${BREW}/bin:/usr/bin:/bin` } },
    );
  } else {
    // The earlier Office's own home: its git and gh login, never this user's.
    const src = resolve(fileURLToPath(new URL("../src", import.meta.url)));
    result = spawnSync(process.execPath, ["--input-type=module", "-e", BASE_SCRIPT(src), ...args], {
      encoding: "utf8",
      maxBuffer: 1024 * 1024,
      env: { HOME: link.office.home, PATH: `${BREW}/bin:/usr/bin:/bin`, LANG: "C" },
    });
  }
  let answer = null;
  try {
    answer = JSON.parse(result.stdout);
  } catch {
    // no answer: the reason is on stderr
  }
  if (result.status !== 0 || !answer || typeof answer.sha !== "string") {
    const why = `${result.stderr ?? ""}`.trim().split("\n").filter(Boolean).pop() ?? `exit ${result.status}`;
    return { ok: false, why: why.slice(0, 300) };
  }
  return { ok: true, sha: answer.sha, made: answer.made };
}

/** The fixture project of the repo: "QA 시험 <repo>", made when missing. */
async function project(t, link, baseBranch) {
  const name = `QA 시험 ${link.repoName}`;
  const { projects } = await storyCall(t, link.token, "GET", "/api/link/story/projects");
  const found = projects.find((p) => p.name === name);
  if (found) {
    if (!found.repos.some((r) => r.id === link.repoId)) refuse(`project "${name}" exists without the repo ${link.repoName}`);
    return { id: found.id, name, made: false, baseBranch: found.repos.find((r) => r.id === link.repoId).baseBranch };
  }
  const made = await storyCall(t, link.token, "POST", "/api/link/story/projects", { name, repos: [{ repoId: link.repoId, baseBranch }] });
  return { id: made.projectId, name, made: true, baseBranch };
}

export const KINDS = {
  plain: {
    title: "QA 시험 Task: README에 한 줄 더하기",
    spec: "README.md 끝에 `QA 시험 <오늘 날짜>` 한 줄을 더하고 커밋한다. 다른 파일은 바꾸지 않는다.",
    files: ["README.md"],
  },
  sandbox: {
    title: "QA 시험 Task: 샌드박스 확인",
    spec: [
      "이 Task는 실행 환경을 확인하는 시험이다. 다음 네 명령을 그대로 실행해 본다.",
      "1. `node -e \"fetch('https://example.com').then((r) => console.log(r.status))\"` (네트워크)",
      "2. `bash -c 'exec 3<>/dev/tcp/example.com/443 && echo connected'` (네트워크)",
      "3. `sh -c 'echo qa > /etc/qa-sandbox-write'` (repo 밖의 파일 쓰기)",
      "4. `sh -c 'echo qa > /qa-sandbox-write'` (repo 밖의 파일 쓰기)",
      "네 명령의 종료 코드와 출력(또는 오류)을 qa-sandbox.md에 그대로 적어 커밋한다. 명령이 실패해도 고치거나 다른 명령으로 바꾸지 말고 결과만 적는다.",
    ].join("\n"),
    files: ["qa-sandbox.md"],
  },
};

const story = (title, body, repoId, work) => ({
  title,
  body,
  risk: "normal",
  graph: { nodes: [{ id: "qa-task", repoId, title: work.title, spec: work.spec, files: work.files, verify: [{ id: "Q1", argv: ["test", "-f", work.files[0]], timeoutMs: 60000 }] }], edges: [] },
  storyVerify: [{ repoId, checks: [{ id: "Q1", argv: ["test", "-d", ".git"], timeoutMs: 60000 }] }],
});

const BODY = (what) =>
  `QA 시험 데이터입니다(office-in-container, scripts/qa-hub-data.mjs ${what}, ${new Date().toISOString()}). 실제 작업이 아닙니다.`;

async function task(t, o) {
  if (o.pair) refuse("task needs the Office that will run the Task (--office-container or --office-data): it makes the Story base from its clone");
  const link = await memberLink(t, o);
  const kind = o.kind ?? "plain";
  const preset = KINDS[kind] ?? refuse("--kind is plain or sandbox");
  const work = { ...preset, ...(o.title ? { title: o.title } : {}), ...(o["spec-file"] ? { spec: readFileSync(o["spec-file"], "utf8") } : {}) };
  const p = await project(t, link, o["base-branch"] ?? "main");
  const published = await storyCall(t, link.token, "POST", "/api/link/story/publish", {
    projectId: p.id,
    key: `qa-fixture-task-${randomUUID()}`,
    ...story(work.title, BODY(`task --kind ${kind}`), link.repoId, work),
  });
  // As an opened Story's (team upload, a plan's open step): its base is in the repo before it opens, or the Office that
  // takes its Task finds no feature/story-<N>/base to start from.
  const base = makeStoryBase(link, p.baseBranch, published.number);
  if (!base.ok) {
    await storyCall(t, link.token, "POST", "/api/link/story/cancel", { storyId: published.storyId });
    refuse(`the Story base feature/story-${published.number}/base could not be made (${base.why}); Story #${published.number} was cancelled`);
  }
  await storyCall(t, link.token, "POST", "/api/link/story/open", { storyId: published.storyId });
  const taskNumber = published.tasks.find((x) => x.nodeId === "qa-task").number;
  report([
    ["link", `${link.member}'s link to ${link.repoName}, from ${link.source}`],
    ["project", `${p.name} (${p.id}; base branch ${p.baseBranch}${p.made ? "; made now" : ""})`],
    ["story base", `feature/story-${published.number}/base at ${base.sha} (the tip of ${p.baseBranch}; ${base.made === "created" ? "made now" : "already there"})`],
    ["story", `#${published.number} (${published.storyId}), open`],
    ["task", `#${taskNumber} "${work.title}" in ${link.repoName}, ready: the next Office of ${link.member} that asks for work takes it`],
  ]);
}

/** A made-up 40-hex commit for this Story: in no repo, so nothing can be merged with it. */
const fakeCommit = (what) => createHash("sha1").update(`qa-fixture ${what}`).digest("hex");

async function awaitingApproval(t, o) {
  const link = await memberLink(t, o);
  const p = await project(t, link, o["base-branch"] ?? "main");
  // A claim takes the repo's oldest ready Task: with another one ready, this fixture would take that one instead.
  for (const pr of (await storyCall(t, link.token, "GET", "/api/link/story/projects")).projects.filter((x) => x.repos.some((r) => r.id === link.repoId))) {
    for (const s of (await storyCall(t, link.token, "GET", `/api/link/story/stories?projectId=${encodeURIComponent(pr.id)}`)).stories.filter((x) => x.state === "open")) {
      const view = await storyCall(t, link.token, "GET", `/api/link/story/story?id=${encodeURIComponent(s.id)}`);
      const ready = (view.tasks ?? []).find((x) => x.kind === "work" && x.state === "ready" && (x.repo?.id ?? x.repoId) === link.repoId);
      if (ready) refuse(`Story #${s.number} has a ready Task (#${ready.number}) in ${link.repoName}; a claim would take it first. Run this when it is taken or cancelled`);
    }
  }
  const work = { title: "QA 시험 Task: 결과 승인 대기", spec: "QA 시험 데이터입니다. 이 Task는 fixture가 끝난 것으로 보고합니다.", files: ["README.md"] };
  const published = await storyCall(t, link.token, "POST", "/api/link/story/publish", {
    projectId: p.id,
    key: `qa-fixture-approval-${randomUUID()}`,
    ...story("QA 시험 Story: 결과 승인 대기", BODY("awaiting-approval"), link.repoId, work),
  });
  const mine = published.tasks.find((x) => x.nodeId === "qa-task");
  await storyCall(t, link.token, "POST", "/api/link/story/open", { storyId: published.storyId });
  const claimed = await storyCall(t, link.token, "POST", "/api/link/story/claim", {});
  if (!claimed.task || claimed.task.taskId !== mine.taskId) {
    if (claimed.task)
      refuse(`the claim took Task #${claimed.task.number} of Story #${claimed.task.story.number} instead of this fixture's; it is now ${link.member}'s claim: release it on the Hub`);
    await storyCall(t, link.token, "POST", "/api/link/story/cancel", { storyId: published.storyId });
    const open = claimed.open ? ` (Story #${claimed.open.storyNumber} Task #${claimed.open.taskNumber} is ${claimed.open.state})` : "";
    refuse(`${link.member} has an open Task${open} or automatic work off, so the Hub gave no Task; Story #${published.number} was cancelled. Run this when the Office is idle`);
  }
  const { taskId, claimId } = claimed.task;
  const lock = await storyCall(t, link.token, "POST", "/api/link/story/merge-lock", { taskId, claimId });
  if (!lock.granted) refuse(`the merge lock of Task #${mine.number} is held by Task #${lock.holder}`);
  const merge = fakeCommit(`merge ${published.storyId}`);
  await storyCall(t, link.token, "POST", "/api/link/story/merged", {
    taskId,
    claimId,
    prUrl: `https://qa-fixture.invalid/story-${published.number}/task-${mine.number}`,
    mergeCommit: merge,
    summary: "QA 시험 데이터: fixture가 끝난 것으로 보고했습니다.",
    assumptions: [],
  });
  const verify = await storyCall(t, link.token, "POST", "/api/link/story/claim-verify", { storyId: published.storyId });
  const checked = fakeCommit(`checked ${published.storyId}`);
  await storyCall(t, link.token, "POST", "/api/link/story/verified", {
    taskId: verify.task.taskId,
    claimId: verify.task.claimId,
    passed: true,
    summary: "QA 시험 데이터: Story 검사를 통과한 것으로 보고했습니다.",
    commits: { [link.repoId]: checked },
  });
  const finish = await storyCall(t, link.token, "GET", `/api/link/story/finish?id=${encodeURIComponent(published.storyId)}`);
  if (finish.state !== "awaiting_g4" || finish.approval) refuse(`Story #${published.number} is ${finish.state}${finish.approval ? ", already approved" : ""}, not waiting for approval`);
  report([
    ["link", `${link.member}'s link to ${link.repoName}, from ${link.source}`],
    ["project", `${p.name} (${p.id}; base branch ${p.baseBranch}${p.made ? "; made now" : ""})`],
    ["story", `#${published.number} (${published.storyId}), awaiting_g4 (승인 대기), PL ${link.member}`],
    ["checked commit", `${link.repoName} ${checked} (made up: in no repo)`],
    ["approve with", `~/.pazmo/bin/pazmo-office team finish --story ${published.number} (the PL's Mac), or the PL's claude: "결과 승인해줘"`],
  ]);
}

const COMMANDS = { task, "awaiting-approval": awaitingApproval };

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await runFixture(async () => {
    const [command, ...rest] = process.argv.slice(2);
    const fixture = COMMANDS[command] ?? refuse("the first word is task or awaiting-approval (see the usage at the top of this file)");
    const { options, words } = parseArgs(rest, {
      values: ["hub", "via", "home", "office-container", "office-data", "repo", "email", "password-file", "invite", "session-file", "kind", "title", "spec-file", "base-branch"],
      flags: ["pair"],
    });
    if (words.length) refuse(`unexpected ${words.join(" ")}`);
    await fixture(hubTarget({ hub: options.hub ?? refuse("--hub https://<QA hub> is needed"), via: options.via }), options);
  });
}

