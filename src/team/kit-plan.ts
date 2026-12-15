import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import type { Readable } from "node:stream";
import { OfficeError, fail } from "../cli/project.ts";
import { KIT_PLAN_CHANGED, KIT_PLAN_LIMITS } from "../hub/kit-plan-protocol.ts";
import type { KitPlanSummary, KitVerdict } from "../hub/kit-plan-protocol.ts";
import { HUB_STORY_PROTOCOL, isObject } from "../hub/story-protocol.ts";
import { EXISTING_ISSUE_INVALID, EXISTING_ISSUE_OFF, existingIssueOf } from "../hub/tracker-protocol.ts";
import { hubCall } from "../runtime/hub-link.ts";
import type { HubLinkConfig } from "../runtime/hub-link.ts";
import { hubFailure, macLinkOf, retiredMac } from "./upload.ts";

/**
 * `team plan` (docs/stories/mac-upload-starts-kit-plan.md, T3): the PL's claude starts a kit plan on the team Hub from
 * the conversation (E1–E5), reads the PL's plans and what waits on the PL (E10), and sends the PL's answer, 계획 승인
 * or final review call (E11–E13), all through the link of this Mac (`macLinkOf`), on the routes of D4 and D5. The Hub
 * checks the rest (H1 (가), H3 (가)); this says its refusals in E4's and E13's sentences, with how to go on.
 */

export const PLAN_ACTIONS: readonly string[] = ["start", "projects", "status", "answer", "approve", "review"];
export type PlanAction = "start" | "projects" | "status" | "answer" | "approve" | "review";
/**
 * The options of each action: those that take a value, and switches. `text`: the action takes the PL's words (the
 * request, an answer, a note) from `--text <file>` or, with `--text -`, standard input; `container plan` always reads
 * them on standard input, where the Mac's command puts them.
 */
export const PLAN_OPTIONS: Record<PlanAction, { values: string[]; switches: string[]; text: boolean }> = {
  start: { values: ["--title", "--project", "--issue"], switches: ["--direct"], text: true },
  projects: { values: [], switches: [], text: false },
  status: { values: [], switches: [], text: false },
  answer: { values: ["--share", "--turn"], switches: [], text: true },
  approve: { values: ["--share", "--turn", "--hash"], switches: [], text: false },
  review: { values: ["--share", "--turn", "--verdict"], switches: [], text: true },
};
/** Every option `team plan` has, for the CLI's own option checks. */
export const PLAN_FLAGS: readonly string[] = ["--title", "--direct", "--issue", "--share", "--turn", "--hash", "--verdict", "--text"];
/**
 * The options of `team plan` and `container plan` whose value may start with "--": the title claude gives the plan (its
 * summary of the conversation, such as "--dry-run 옵션 추가") and a project's name on the Hub. They take the next
 * argument whatever it is, as the Mac's `team plan` passes it on; the other options' values are never words of the PL's.
 */
export const PLAN_FREE_VALUES: readonly string[] = ["--title", "--project"];

/**
 * What a `team plan` run asks, checked. `text` is the PL's words as given, byte for byte. `issue`: the existing tracker
 * issue the plan attaches to (tracker-records-kit-plans T8, S3: "EEVEE-77에 붙여서 허브에 올려줘").
 */
export type PlanRequest =
  | { action: "start"; title: string; project?: string; direct: boolean; issue?: string; text: Buffer }
  | { action: "projects" }
  | { action: "status" }
  | { action: "answer"; share: string; turn: number; text: Buffer }
  | { action: "approve"; share: string; turn: number; hash: string }
  | { action: "review"; share: string; turn: number; verdict: KitVerdict; text: Buffer };
export type PlanOptions = { title?: string; project?: string; direct?: boolean; issue?: string; share?: string; turn?: string; hash?: string; verdict?: string };

/** The Hub's own sentences (src/hub/kit-plan-store.ts), which E4 names. */
const CREATE_FORBIDDEN = "프로젝트의 모든 레포 담당자만 새 Story를 만들 수 있습니다.";
const FORBIDDEN_FIX = "허브 관리자에게 이 프로젝트의 레포를 모두 맡겨 달라고 하거나, 레포를 모두 맡은 팀원에게 올려 달라고 하세요.";
const NO_KIT_FIX = "몇 분 뒤 다시 실행하고, 계속 이러면 허브 관리자에게 kit 저장소를 확인해 달라고 하세요.";
/** E4: a Hub without `kit-plan-start` (404) or whose project list does not say `canPlan` (D4). */
export const START_OLD_HUB =
  "허브가 아직 Mac에서 기획 시작하기를 모릅니다. 허브 관리자에게 업데이트를 요청하거나, 허브 웹의 새 Story에 붙여 넣으세요.";
/** tracker-records-kit-plans T8: a Hub whose project list does not say `trackerIssue` cannot attach a plan to an issue. */
export const ISSUE_OLD_HUB =
  "허브가 아직 기존 트래커 이슈에 붙이기를 모릅니다. 허브 관리자에게 업데이트를 요청하거나, 기존 트래커 이슈 없이 시작하세요.";
/** A Hub without the routes of D5: the PL reads and answers on the plan page. */
export const REPLY_OLD_HUB =
  "허브가 아직 Mac에서 기획을 읽고 답하기를 모릅니다. 허브 관리자에게 업데이트를 요청하거나, 허브 웹의 기획 화면에서 보고 답하세요.";
/** E13: the Hub's STALE and STATE on these routes, and where the plan is now. */
const CHANGED_FIX = "team plan status로 지금 상태를 다시 확인하세요.";
const TEXT_HINT = "--text <파일>이나 --text -(표준 입력)로 주세요.";
const TEXT_SENTENCES = {
  start: { empty: `하고 싶은 일을 적어 주세요. ${TEXT_HINT}`, big: "하고 싶은 일은 64KB(한글 약 2만 자)까지 적을 수 있습니다. 글을 줄인 뒤 다시 실행하세요." },
  answer: { empty: `답은 1~${KIT_PLAN_LIMITS.plTextMax}자로 적어 주세요. ${TEXT_HINT}`, big: `답은 1~${KIT_PLAN_LIMITS.plTextMax}자로 적어 주세요.` },
  review: {
    empty: `고칠 점이나 다른 방향을 1~${KIT_PLAN_LIMITS.plTextMax}자로 적어 주세요. ${TEXT_HINT}`,
    big: `고칠 점이나 다른 방향을 1~${KIT_PLAN_LIMITS.plTextMax}자로 적어 주세요.`,
  },
} as const;
/** More than any text the Hub takes (64KB of request, 4000 characters of answer), read before anything is checked. */
export const PLAN_INPUT_MAX = 1024 * 1024;

/** The PL's words from `--text`: a file, `-` for standard input, or nothing (none given). */
export async function readPlanText(action: "start" | "answer" | "review", text: string | undefined, stdin: Readable = process.stdin): Promise<Buffer> {
  if (text === undefined) return Buffer.alloc(0);
  if (text === "-") return readPlanInput(stdin, action);
  let size: number;
  try {
    size = statSync(resolve(text)).size;
  } catch {
    return fail("PLAN_TEXT", `글 파일(${text})을 읽을 수 없습니다. 경로를 확인한 뒤 다시 실행하세요.`);
  }
  if (size > PLAN_INPUT_MAX) fail("PLAN_TEXT", TEXT_SENTENCES[action].big);
  try {
    return readFileSync(resolve(text));
  } catch {
    return fail("PLAN_TEXT", `글 파일(${text})을 읽을 수 없습니다. 경로를 확인한 뒤 다시 실행하세요.`);
  }
}
/** The PL's words on standard input, as the Mac's command hands them to `container plan`. */
export async function readPlanInput(input: Readable, action: "start" | "answer" | "review"): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of input) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    size += buffer.length;
    if (size > PLAN_INPUT_MAX) fail("PLAN_TEXT", TEXT_SENTENCES[action].big);
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

/** The options of one action, checked, with the PL's words. Nothing goes to the Hub before this passes. */
export function planRequest(action: string, o: PlanOptions, text: Buffer | null): PlanRequest {
  const turnOf = (): number =>
    typeof o.turn === "string" && /^\d{1,9}$/.test(o.turn)
      ? Number(o.turn)
      : fail("ARGUMENT", `team plan ${action} needs --share <shareId> and --turn <turn> as team plan status shows them (see team plan --guide).`);
  const shareOf = (): string =>
    typeof o.share === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(o.share)
      ? o.share
      : fail("ARGUMENT", `team plan ${action} needs --share <shareId> and --turn <turn> as team plan status shows them (see team plan --guide).`);
  switch (action) {
    case "start": {
      if (typeof o.title !== "string" || !o.title.trim()) return fail("ARGUMENT", "team plan start needs --title <제목> (see team plan --guide).");
      // T8: the key is checked as the Hub checks it, before anything goes to the Hub; an empty one is none.
      const issue = existingIssueOf(o.issue);
      if (issue === undefined) fail("PLAN_ISSUE", EXISTING_ISSUE_INVALID);
      return {
        action,
        title: o.title,
        ...(o.project !== undefined ? { project: o.project } : {}),
        direct: o.direct === true,
        ...(issue ? { issue } : {}),
        text: text ?? Buffer.alloc(0),
      };
    }
    case "projects":
    case "status":
      return { action };
    case "answer":
      return { action, share: shareOf(), turn: turnOf(), text: text ?? Buffer.alloc(0) };
    case "approve":
      if (typeof o.hash !== "string" || !/^[0-9a-f]{64}$/.test(o.hash))
        return fail("ARGUMENT", "team plan approve needs --hash <the plan's hash> as team plan status shows it (see team plan --guide).");
      return { action, share: shareOf(), turn: turnOf(), hash: o.hash };
    case "review":
      if (o.verdict !== "accept" && o.verdict !== "fix" && o.verdict !== "redirect")
        return fail("ARGUMENT", "team plan review needs --verdict accept, fix or redirect (see team plan --guide).");
      return { action, share: shareOf(), turn: turnOf(), verdict: o.verdict, text: text ?? Buffer.alloc(0) };
  }
  return fail("ARGUMENT", "team plan needs an action: start, projects, status, answer, approve or review (see team plan --guide).");
}

/** The PL's words as text: UTF-8 only, kept exactly (the Hub trims and keys a request by what it keeps, E5). */
function words(bytes: Buffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return fail("PLAN_TEXT", "글이 UTF-8이 아닙니다. UTF-8로 저장한 뒤 다시 실행하세요.");
  }
}
/** What the Hub checks the PL's words by: line ends as LF, trimmed. */
const kept = (text: string) => text.replace(/\r\n?/g, "\n").trim();

/**
 * A project as the link's project list says it: `canPlan` is undefined on a Hub that cannot start a plan from a Mac;
 * `trackerIssue` (T8) whether a plan started now may attach to an existing tracker issue, undefined on a Hub that cannot.
 */
export type PlanProject = {
  id: string;
  name: string;
  repos: { name: string; baseBranch: string }[];
  canPlan: boolean | undefined;
  trackerIssue?: boolean | undefined;
};
export type PlanStarted = { planId: string; title: string; already: boolean; path: string };
export type PlanReplied = { planId: string; path: string };
/** The Hub routes `team plan` uses, through this Mac's link (protocol 3). */
export type PlanLink = {
  /** The plan page `path` names, on the Hub this link reaches. */
  address(path: string): string;
  /** Why the Hub ended this Mac's link, after a 401 (`retiredMac`). */
  retired(error: unknown): Promise<OfficeError | null>;
  projects(): Promise<PlanProject[]>;
  start(input: { projectId: string; title: string; intent: string; direct: boolean; trackerIssue?: string }): Promise<PlanStarted>;
  plans(): Promise<KitPlanSummary[]>;
  send(input: { shareId: string; turn: number; text: string }): Promise<PlanReplied>;
  approve(input: { shareId: string; turn: number; hash: string }): Promise<PlanReplied>;
  review(input: { shareId: string; turn: number; verdict: KitVerdict; note?: string }): Promise<PlanReplied>;
};

const badResponse = (): never => fail("HUB_BAD_RESPONSE", "Hub의 답을 읽지 못했습니다. Hub와 Office 버전을 확인한 뒤 같은 명령을 다시 실행하세요.");
/** A plan page on the Hub, never another address. */
const PLAN_PATH = /^\/plans\/[A-Za-z0-9_-]{1,100}$/;
const pathOf = (value: unknown): string => (typeof value === "string" && PLAN_PATH.test(value) ? value : badResponse());
const replied = (reply: unknown): PlanReplied =>
  isObject(reply) && reply.ok === true && typeof reply.planId === "string" ? { planId: reply.planId, path: pathOf(reply.path) } : badResponse();
/** Each call opens its own connection, as the upload's do (U42). */
const linkCall: typeof hubCall = (cfg, method, path, body, protocol, options) => hubCall(cfg, method, path, body, protocol, { ...options, keepAlive: false });

export function planLink(cfg: HubLinkConfig, call: typeof hubCall = linkCall): PlanLink {
  const send = (method: "GET" | "POST", path: string, body?: unknown): Promise<unknown> =>
    call(cfg, method, `/api/link/story/${path}`, body, HUB_STORY_PROTOCOL);
  return {
    address: (path) => new URL(path, cfg.hub).href,
    retired: (error) => retiredMac(cfg, error, call),
    async projects() {
      const reply = await send("GET", "projects");
      const projects = isObject(reply) && Array.isArray(reply.projects) ? reply.projects : badResponse();
      return projects.map((p: unknown) =>
        isObject(p) && typeof p.id === "string" && typeof p.name === "string" && Array.isArray(p.repos) && (p.canPlan === undefined || typeof p.canPlan === "boolean") &&
        (p.trackerIssue === undefined || typeof p.trackerIssue === "boolean")
          ? {
              id: p.id,
              name: p.name,
              repos: p.repos.map((r: unknown) => (isObject(r) && typeof r.name === "string" && typeof r.baseBranch === "string" ? { name: r.name, baseBranch: r.baseBranch } : badResponse())),
              canPlan: p.canPlan as boolean | undefined,
              trackerIssue: p.trackerIssue as boolean | undefined,
            }
          : badResponse(),
      );
    },
    async start(input) {
      const reply = await send("POST", "kit-plan-start", input);
      return isObject(reply) && typeof reply.planId === "string" && typeof reply.title === "string" && typeof reply.already === "boolean"
        ? { planId: reply.planId, title: reply.title, already: reply.already, path: pathOf(reply.path) }
        : badResponse();
    },
    async plans() {
      const reply = await send("GET", "kit-plans");
      const plans = isObject(reply) && Array.isArray(reply.plans) ? reply.plans : badResponse();
      return plans.map((p: unknown) =>
        isObject(p) && typeof p.id === "string" && typeof p.title === "string" && Array.isArray(p.waiting) && (pathOf(p.path), true)
          ? (p as KitPlanSummary)
          : badResponse(),
      );
    },
    send: async (input) => replied(await send("POST", "kit-plan-send", input)),
    approve: async (input) => replied(await send("POST", "kit-plan-approve", input)),
    review: async (input) => replied(await send("POST", "kit-plan-review", input)),
  };
}

/**
 * A failed Hub call of `team plan`: a Hub without the route (its bare 404) is `old`'s sentence (E4); STALE and STATE say
 * E13's sentence; the Hub's E4 refusals keep their sentence with how to go on; anything else as the upload says it.
 */
function planFailure(error: unknown, old: string): OfficeError {
  if (error instanceof OfficeError) return error;
  const { status, code } = (isObject(error) ? error : {}) as Record<string, unknown>;
  const message = error instanceof Error ? error.message : "";
  // The Hub's route table answers a route it does not have with `{"error":"NOT_FOUND"}` and no sentence.
  if (status === 404 && code === "NOT_FOUND" && message === "HUB_404") return new OfficeError("PLAN_HUB_OLD", old);
  if (code === "STALE" || code === "STATE") return new OfficeError(code, `${KIT_PLAN_CHANGED} ${CHANGED_FIX}`);
  if (code === "FORBIDDEN" && message === CREATE_FORBIDDEN) return new OfficeError(code, `${CREATE_FORBIDDEN} ${FORBIDDEN_FIX}`);
  if (code === "NO_KIT" && typeof status === "number") return new OfficeError(code, `${message} ${NO_KIT_FIX}`);
  return hubFailure(error);
}
async function onPlanHub<T>(step: () => Promise<T>, old: string): Promise<T> {
  try {
    return await step();
  } catch (error) {
    throw planFailure(error, old);
  }
}

/**
 * The projects as this link's list says them, on a Hub that can start a plan from a Mac: a list without `canPlan` is a
 * Hub that cannot (D4), and so is one with no project whose kit plan routes are not there. After a 401, the Hub is
 * asked whether this Mac's link was ended by a newer Mac of the member (NOT_YOUR_MAC, E4).
 */
async function plannable(link: PlanLink): Promise<PlanProject[]> {
  let projects: PlanProject[];
  try {
    projects = await link.projects();
  } catch (error) {
    throw (await link.retired(error)) ?? planFailure(error, START_OLD_HUB);
  }
  if (projects.some((p) => p.canPlan === undefined)) fail("PLAN_HUB_OLD", START_OLD_HUB);
  if (!projects.length) await onPlanHub(() => link.plans(), START_OLD_HUB);
  return projects;
}

/** The project to start in (E3): the one named (by id, then by its one exact name), or the only one the PL may plan in. */
function projectOf(projects: PlanProject[], wanted: string | undefined): PlanProject {
  const open = projects.filter((p) => p.canPlan);
  const names = open.map((p) => p.name).join(", ");
  const forbidden = () =>
    fail("FORBIDDEN", `${CREATE_FORBIDDEN} ${FORBIDDEN_FIX}${open.length ? ` 지금 기획을 시작할 수 있는 프로젝트: ${names}.` : ""}`);
  if (wanted === undefined) {
    if (open.length === 1) return open[0];
    if (open.length > 1)
      fail("PLAN_PROJECT", `기획을 시작할 수 있는 프로젝트가 여럿입니다(${names}). --project에 그중 하나의 이름이나 id를 준 뒤 다시 실행하세요.`);
    if (!projects.length) fail("PLAN_PROJECT", "Hub에 프로젝트가 없습니다. 허브 웹에서 프로젝트를 만든 뒤 다시 실행하세요.");
    return forbidden();
  }
  const byName = projects.filter((p) => p.name === wanted);
  const project = projects.find((p) => p.id === wanted) ?? (byName.length === 1 ? byName[0] : null);
  if (!project)
    return fail(
      "PLAN_PROJECT",
      byName.length > 1
        ? `Hub에 이름이 ${wanted}인 프로젝트가 여럿입니다. --project에 프로젝트 id를 준 뒤 다시 실행하세요.`
        : `Hub에 프로젝트 ${wanted}가 없습니다(기획을 시작할 수 있는 프로젝트: ${names || "없음"}). --project를 고친 뒤 다시 실행하세요.`,
    );
  return project.canPlan ? project : forbidden();
}

/** The PL's answer or note, checked as the Hub checks it (1 to 4000 characters once trimmed). */
function plWords(text: Buffer, sentences: { empty: string; big: string }): string {
  const value = words(text);
  const length = kept(value).length;
  if (length < 1) fail("PLAN_TEXT", sentences.empty);
  if (length > KIT_PLAN_LIMITS.plTextMax) fail("PLAN_TEXT", sentences.big);
  return value;
}

/**
 * Runs one `team plan` action on this Mac's link (or `link`). Answers:
 * - start: `{ planId, title, url, already, project: { id, name }, direct }`, with `trackerIssue` when the plan is
 *   attached to an existing issue (T8): the plan's full address on the Hub; a resend of the same request answers the
 *   first plan with `already: true` (E5).
 * - projects: `{ projects: [{ id, name, repos }] }`, the projects the PL may start a plan in (every repo theirs, E3).
 * - status: `{ plans }`, the Hub's `KitPlanSummary` list (E10), each with its `url`.
 * - answer, approve, review: `{ ok: true, planId, url }` (E11, E12).
 */
export async function runPlan(o: { root: string; request: PlanRequest; link?: PlanLink }): Promise<unknown> {
  const r = o.request;
  // The PL's words are checked before anything goes to the Hub.
  const intent = r.action === "start" ? words(r.text) : "";
  if (r.action === "start") {
    if (!kept(intent)) fail("PLAN_TEXT", TEXT_SENTENCES.start.empty);
    if (Buffer.byteLength(kept(intent), "utf8") > KIT_PLAN_LIMITS.intentBytes) fail("PLAN_TEXT", TEXT_SENTENCES.start.big);
  }
  const answer = r.action === "answer" ? plWords(r.text, TEXT_SENTENCES.answer) : "";
  let note: string | undefined;
  if (r.action === "review") {
    if (r.verdict !== "accept") note = plWords(r.text, TEXT_SENTENCES.review);
    else if (kept(words(r.text)))
      fail("ARGUMENT", "수락(--verdict accept)에는 글을 붙이지 않습니다. 고칠 점이 있으면 --verdict fix로 그 글과 함께 보내세요.");
  }

  const link = o.link ?? planLink(macLinkOf(o.root));
  const done = (reply: PlanReplied) => ({ ok: true as const, planId: reply.planId, url: link.address(reply.path) });
  switch (r.action) {
    case "projects": {
      const projects = await plannable(link);
      return { projects: projects.filter((p) => p.canPlan).map((p) => ({ id: p.id, name: p.name, repos: p.repos.map((x) => x.name) })) };
    }
    case "start": {
      const project = projectOf(await plannable(link), r.project);
      // T8: an existing issue only on a Hub that takes it for this PL now; a request without one is sent as before.
      if (r.issue !== undefined) {
        if (project.trackerIssue === undefined) fail("PLAN_HUB_OLD", ISSUE_OLD_HUB);
        if (!project.trackerIssue) fail("TRACKER_OFF", EXISTING_ISSUE_OFF);
      }
      const started = await onPlanHub(
        () => link.start({ projectId: project.id, title: r.title, intent, direct: r.direct, ...(r.issue !== undefined ? { trackerIssue: r.issue } : {}) }),
        START_OLD_HUB,
      );
      return {
        planId: started.planId,
        title: started.title,
        url: link.address(started.path),
        already: started.already,
        project: { id: project.id, name: project.name },
        direct: r.direct,
        ...(r.issue !== undefined ? { trackerIssue: r.issue } : {}),
      };
    }
    case "status": {
      const plans = await onPlanHub(() => link.plans(), REPLY_OLD_HUB);
      return { plans: plans.map((p) => ({ ...p, url: link.address(p.path) })) };
    }
    case "answer":
      return done(await onPlanHub(() => link.send({ shareId: r.share, turn: r.turn, text: answer }), REPLY_OLD_HUB));
    case "approve":
      return done(await onPlanHub(() => link.approve({ shareId: r.share, turn: r.turn, hash: r.hash }), REPLY_OLD_HUB));
    case "review":
      return done(
        await onPlanHub(() => link.review({ shareId: r.share, turn: r.turn, verdict: r.verdict, ...(note !== undefined ? { note } : {}) }), REPLY_OLD_HUB),
      );
  }
}
