import type { IncomingMessage, ServerResponse } from "node:http";
import { HUB_LEGACY_PROTOCOL, HUB_PROTOCOL } from "./protocol.ts";
import { FORM_LIMIT, LINK_LIMIT, json, readBody, type LinkHandler } from "./server.ts";
import type { PlanResult } from "./plan-protocol.ts";
import { PlanStateError, type PlanBoard } from "./plan-store.ts";
import { HubError, type HubStore, type Link } from "./store.ts";
import { HUB_STORY_PROTOCOL } from "./story-protocol.ts";
import { NOT_YOUR_MAC_MESSAGE, type StoryBoard } from "./story-store.ts";
import type { HubKit } from "./kit.ts";
import { KitStateError, type KitPlanBoard } from "./kit-plan-store.ts";
import type { KitMergeResult, KitPlanReplied, KitPlanSummary, KitProgressStage, KitShareReport, KitSplitResult } from "./kit-plan-protocol.ts";
import { kitCardRepo, kitCardWord } from "./kit-plan-pages.ts";

const invalid = (message: string): never => {
  throw new HubError("INVALID", 400, message);
};
/** Wrong types are refused, never coerced into something the store might accept. */
const str = (body: Record<string, unknown>, key: string): string =>
  typeof body[key] === "string" ? (body[key] as string) : invalid(`${key} 문자열이 필요합니다.`);
const num = (body: Record<string, unknown>, key: string): number =>
  typeof body[key] === "number" ? (body[key] as number) : invalid(`${key} 숫자가 필요합니다.`);
const bool = (body: Record<string, unknown>, key: string): boolean =>
  typeof body[key] === "boolean" ? (body[key] as boolean) : invalid(`${key} true/false가 필요합니다.`);
const arr = (body: Record<string, unknown>, key: string): unknown[] =>
  Array.isArray(body[key]) ? (body[key] as unknown[]) : invalid(`${key} 배열이 필요합니다.`);
const query = (url: URL, key: string): string =>
  url.searchParams.get(key) ?? invalid(`${key} 질의가 필요합니다.`);
type Method = "GET" | "POST";
/** The methods each route accepts; anything else is a 405. */
const ROUTES: Record<string, readonly Method[]> = {
  "/api/link/pair": ["POST"],
  "/api/link/work": ["GET"],
  "/api/link/bind": ["POST"],
  "/api/link/snapshot": ["POST"],
  "/api/link/answer-result": ["POST"],
  "/api/link/ended": ["POST"],
  "/api/link/repos": ["GET"],
  "/api/link/requests": ["POST"],
  "/api/link/outgoing": ["GET"],
  "/api/link/outgoing-answer": ["POST"],
  "/api/link/outgoing-cancel": ["POST"],
  "/api/link/incoming": ["GET"],
  "/api/link/incoming-accept": ["POST"],
  "/api/link/incoming-decline": ["POST"],
  // Team Story board: protocol 3 only.
  "/api/link/story/projects": ["GET", "POST"],
  "/api/link/story/project-repos": ["POST"],
  "/api/link/story/stories": ["GET"],
  "/api/link/story/story": ["GET"],
  "/api/link/story/publish": ["POST"],
  "/api/link/story/open": ["POST"],
  "/api/link/story/add-tasks": ["POST"],
  "/api/link/story/cancel": ["POST"],
  "/api/link/story/claim": ["POST"],
  "/api/link/story/claim-verify": ["POST"],
  "/api/link/story/heartbeat": ["POST"],
  "/api/link/story/task": ["GET"],
  "/api/link/story/merge-lock": ["POST"],
  "/api/link/story/merge-unlock": ["POST"],
  "/api/link/story/merged": ["POST"],
  "/api/link/story/failed": ["POST"],
  "/api/link/story/rerun": ["POST"],
  "/api/link/story/release": ["POST"],
  "/api/link/story/cancel-task": ["POST"],
  "/api/link/story/verified": ["POST"],
  "/api/link/story/complete": ["POST"],
  "/api/link/story/inbox": ["GET"],
  // A Story the PL approved locally, uploaded by the command on the PL's current Mac.
  "/api/link/story/upload": ["POST"],
  "/api/link/story/upload-bases": ["POST"],
  // A Story's result approval and merge (D48): what to approve, the PL's local approval from the current Mac, and the
  // PL Office's merge reports.
  "/api/link/story/finish": ["GET"],
  "/api/link/story/approve": ["POST"],
  "/api/link/story/finish-report": ["POST"],
  "/api/link/story/recheck": ["POST"],
  // D50: a Story's dev PRs, which the PL Office opens, reverts and follows.
  "/api/link/story/dev": ["GET"],
  "/api/link/story/dev-report": ["POST"],
  // A PL's Story plan work, for the PL's Office through any of the PL's links.
  "/api/link/story/plan-next": ["POST"],
  "/api/link/story/plan-heartbeat": ["POST"],
  "/api/link/story/plan-result": ["POST"],
  // hub-story-runs-on-kit: the kit new sessions start on and the latest refusal; an accepted kit's files by commit.
  "/api/link/story/kit": ["GET"],
  "/api/link/story/kit-files": ["GET"],
  // hub-story-runs-on-kit T2: a kit plan's repo split, for the PL's Office through any of the PL's links (D4), and a
  // share's kit session, for its executor's Office through the link for the share's repo. See kit-plan-protocol.ts.
  "/api/link/story/kit-split-next": ["POST"],
  "/api/link/story/kit-split-heartbeat": ["POST"],
  "/api/link/story/kit-split-result": ["POST"],
  "/api/link/story/kit-share-next": ["POST"],
  "/api/link/story/kit-share-heartbeat": ["POST"],
  "/api/link/story/kit-share-report": ["POST"],
  "/api/link/story/kit-share-progress": ["POST"],
  "/api/link/story/kit-share-merged": ["POST"],
  // mac-upload-starts-kit-plan: a kit plan the PL's claude starts from the PL's current Mac (H1 (가)); the PL's plans,
  // and the PL's answers, 계획 승인 and final review calls from there (H3 (가)).
  "/api/link/story/kit-plan-start": ["POST"],
  "/api/link/story/kit-plans": ["GET"],
  "/api/link/story/kit-plan-send": ["POST"],
  "/api/link/story/kit-plan-approve": ["POST"],
  "/api/link/story/kit-plan-review": ["POST"],
  // tracker-records-kit-plans T4: the tracker records a member's Office owes, through any of the member's links.
  "/api/link/story/kit-record-next": ["POST"],
  "/api/link/story/kit-record-result": ["POST"],
};
const STORY_PREFIX = "/api/link/story/";
/** Routes a Hub without a plan board does not have: they answer 404 like a Hub from before them. */
const PLAN_ROUTES = new Set(["/api/link/story/plan-next", "/api/link/story/plan-heartbeat", "/api/link/story/plan-result"]);
/** Routes a Hub without a kit does not have. */
const KIT_ROUTES = new Set(["/api/link/story/kit", "/api/link/story/kit-files"]);
/** Routes a Hub without kit plans does not have. */
const KIT_PLAN_ROUTES = new Set([
  "/api/link/story/kit-split-next", "/api/link/story/kit-split-heartbeat", "/api/link/story/kit-split-result",
  "/api/link/story/kit-share-next", "/api/link/story/kit-share-heartbeat", "/api/link/story/kit-share-report",
  "/api/link/story/kit-share-progress", "/api/link/story/kit-share-merged", "/api/link/story/kit-plan-start",
  "/api/link/story/kit-plans", "/api/link/story/kit-plan-send", "/api/link/story/kit-plan-approve", "/api/link/story/kit-plan-review",
  "/api/link/story/kit-record-next", "/api/link/story/kit-record-result",
]);
/**
 * Routes that answer a link from a released or replaced Mac with NOT_YOUR_MAC instead of the plain 401: the commands a
 * person runs on a Mac (upload, result approval, starting a kit plan, reading and answering the PL's kit plans).
 */
const UPLOAD_ROUTES = new Set([
  "/api/link/story/upload", "/api/link/story/upload-bases", "/api/link/story/approve", "/api/link/story/kit-plan-start",
  "/api/link/story/kit-plans", "/api/link/story/kit-plan-send", "/api/link/story/kit-plan-approve", "/api/link/story/kit-plan-review",
]);
const noRoute = (): never => {
  throw new HubError("NOT_FOUND", 404, "찾을 수 없는 경로입니다.");
};
const replied = (r: { ok: true; planId: string }): KitPlanReplied => ({ ...r, path: `/plans/${r.planId}` });
/** Routes that exist only from protocol 2; phase-1 Offices never call them. */
const V2_ONLY = new Set(["/api/link/repos", "/api/link/requests", "/api/link/outgoing", "/api/link/outgoing-answer", "/api/link/outgoing-cancel", "/api/link/incoming", "/api/link/incoming-accept", "/api/link/incoming-decline"]);
const nullableStr = (body: Record<string, unknown>, key: string): string | null =>
  body[key] === null ? null : str(body, key);
const risk = (body: Record<string, unknown>): "normal" | "high" => {
  const value = str(body, "risk");
  return value === "normal" || value === "high" ? value : invalid("risk는 normal 또는 high입니다.");
};
function parse(raw: string): Record<string, unknown> {
  try {
    const value = JSON.parse(raw);
    if (value && typeof value === "object" && !Array.isArray(value)) return value;
  } catch {
    // fall through to the typed refusal
  }
  return invalid("JSON 객체가 필요합니다.");
}

/**
 * The team Story board routes. The board checks every permission and state rule; this only types the wire:
 * wrong types are refused, while `graph`, `storyVerify` and the repo list go to the board for its own validation,
 * and a plan step's `result` to the plan board for its own.
 */
async function storyRoute(store: HubStore, board: StoryBoard, plans: PlanBoard | undefined, kit: HubKit | undefined, kitPlans: KitPlanBoard | undefined, link: Link, req: IncomingMessage, url: URL): Promise<unknown> {
  const route = `${req.method} ${url.pathname}`;
  switch (route) {
    case "GET /api/link/story/kit": {
      // `current` is what a new kit session starts on; `refusal` the newest version the Hub refused, while it is the newest.
      const current = (kit ?? noRoute()).current();
      const refusal = kit!.latestRefusal();
      return {
        current: current ? { version: current.version, commit: current.commit } : null,
        refusal: refusal ? { version: refusal.version, commit: refusal.commit, reason: refusal.reason } : null,
      };
    }
    case "GET /api/link/story/kit-files": {
      // Any kit the Hub accepted, not only the current one: a session keeps the kit it started on (E7).
      const commit = query(url, "commit");
      if (!/^[0-9a-f]{40}$/.test(commit)) invalid("commit은 40자리 16진수 커밋이어야 합니다.");
      const files = (kit ?? noRoute()).files(commit);
      if (!files) throw new HubError("NOT_FOUND", 404, "허브가 받아들인 kit 커밋이 아닙니다.");
      return files;
    }
    case "GET /api/link/story/projects":
      // On a Hub with kit plans, `canPlan`: the member may start a kit plan in the project (every repo theirs, E3). Its
      // absence tells a command that the Hub cannot start one from a Mac. `trackerIssue` (tracker-records-kit-plans T8,
      // S3): a plan the member starts now may attach to an existing tracker issue (their 작업 기록 on, a tracker server
      // on the Hub); its absence tells `team plan start --issue` that the Hub cannot.
      return {
        projects: kitPlans
          ? board.projects(link).map((p) => ({
              ...p,
              canPlan: board.ownsProject(link.member.id, p.id),
              trackerIssue: kitPlans.tracker.wouldRecord(link.member.id),
            }))
          : board.projects(link),
      };
    case "GET /api/link/story/stories": return { stories: board.stories(link, query(url, "projectId")) };
    case "GET /api/link/story/story": return board.story(link, query(url, "id"));
    case "GET /api/link/story/inbox": return board.inbox(link);
    case "GET /api/link/story/task": return { task: board.taskForClaim(link, query(url, "id"), query(url, "claimId")) };
    case "GET /api/link/story/finish":
      return board.finishView(link, url.searchParams.has("id") ? query(url, "id") : Number(query(url, "number")));
    case "GET /api/link/story/dev": return board.devView(link, query(url, "id"));
    case "GET /api/link/story/kit-plans": {
      // E10: the PL's plans as their board cards say them, each with what waits on the PL's word (H3 (가): current Mac).
      const plans: KitPlanSummary[] = (kitPlans ?? noRoute()).macPlans(link, store.currentMac(link.member.id)).map((p) => ({
        id: p.id, title: p.title, path: `/plans/${p.id}`, project: p.project, direct: p.direct, macName: p.macName,
        state: p.state, word: kitCardWord(p), repo: kitCardRepo(p), updatedAt: p.updatedAt, waiting: p.waiting,
      }));
      return { plans };
    }
  }
  const body = parse(await readBody(req, LINK_LIMIT));
  switch (route) {
    case "POST /api/link/story/projects":
      return board.createProject(link, str(body, "name"), arr(body, "repos") as { repoId: string; baseBranch: string }[]);
    case "POST /api/link/story/project-repos":
      return board.addProjectRepo(link, str(body, "projectId"), str(body, "repoId"), str(body, "baseBranch"));
    case "POST /api/link/story/publish":
      return board.publishStory(link, {
        projectId: str(body, "projectId"), title: str(body, "title"), body: str(body, "body"), risk: risk(body),
        key: str(body, "key"), graph: body.graph, storyVerify: body.storyVerify,
      });
    case "POST /api/link/story/upload":
      return board.uploadStory(link, store.currentMac(link.member.id), {
        projectId: str(body, "projectId"), title: str(body, "title"), body: str(body, "body"), risk: risk(body),
        storyHash: str(body, "storyHash"), graph: body.graph, storyVerify: body.storyVerify,
      });
    case "POST /api/link/story/upload-bases":
      return board.uploadBases(link, store.currentMac(link.member.id), str(body, "storyId"), body.bases);
    case "POST /api/link/story/open": return board.openStory(link, str(body, "storyId"));
    case "POST /api/link/story/add-tasks": return board.addTasks(link, str(body, "storyId"), str(body, "key"), body.graph);
    case "POST /api/link/story/cancel": return board.cancelStory(link, str(body, "storyId"));
    case "POST /api/link/story/claim": {
      const task = board.claimNext(link);
      // No Task: say whether the member's own open Task is the reason, so the Office can tell that from an empty board.
      return task ? { task } : { task: null, open: board.openTaskOf(link) };
    }
    case "POST /api/link/story/claim-verify": return { task: board.claimVerify(link, str(body, "storyId")) };
    case "POST /api/link/story/heartbeat":
      // The board refuses a stage it does not know.
      return board.heartbeat(link, str(body, "taskId"), str(body, "claimId"), str(body, "stage") as Parameters<StoryBoard["heartbeat"]>[3]);
    case "POST /api/link/story/merge-lock": return board.mergeLock(link, str(body, "taskId"), str(body, "claimId"));
    case "POST /api/link/story/merge-unlock": return board.mergeUnlock(link, str(body, "taskId"), str(body, "claimId"));
    case "POST /api/link/story/merged":
      return board.reportMerged(link, str(body, "taskId"), str(body, "claimId"), {
        prUrl: str(body, "prUrl"), mergeCommit: str(body, "mergeCommit"), summary: str(body, "summary"),
        assumptions: arr(body, "assumptions") as string[],
      });
    case "POST /api/link/story/failed": return board.reportFailed(link, str(body, "taskId"), str(body, "claimId"), str(body, "reason"));
    case "POST /api/link/story/rerun": return { task: board.rerun(link, str(body, "taskId"), str(body, "memo")) };
    case "POST /api/link/story/release": return board.releaseTask(link, str(body, "taskId"));
    case "POST /api/link/story/cancel-task": return board.cancelTask(link, str(body, "taskId"));
    case "POST /api/link/story/verified":
      return board.reportVerify(link, str(body, "taskId"), str(body, "claimId"), {
        passed: bool(body, "passed"),
        summary: str(body, "summary"),
        ...(body.commits === undefined ? {} : { commits: body.commits }),
      });
    // Completing needs the local approval and every repo merged (D48).
    case "POST /api/link/story/complete": return board.finishReport(link, str(body, "storyId"), { kind: "done" });
    case "POST /api/link/story/approve":
      return board.approveStory(link, store.currentMac(link.member.id), str(body, "storyId"), {
        fingerprint: body.fingerprint, commits: body.commits, recordHash: body.recordHash,
      });
    case "POST /api/link/story/finish-report": return board.finishReport(link, str(body, "storyId"), body.report);
    case "POST /api/link/story/recheck": return board.recheckStory(link, str(body, "storyId"));
    case "POST /api/link/story/dev-report": return board.devReport(link, str(body, "storyId"), body.report);
    // Each plan route names the Office instance (`holder`); the plan board checks its form and the lease's holder.
    case "POST /api/link/story/plan-next": return { lease: (plans ?? noRoute()).next(link, str(body, "holder")) };
    case "POST /api/link/story/plan-heartbeat":
      return (plans ?? noRoute()).heartbeat(link, str(body, "holder"), str(body, "planId"), str(body, "leaseId"), body.bases);
    case "POST /api/link/story/plan-result":
      return (plans ?? noRoute()).result(link, str(body, "holder"), str(body, "planId"), str(body, "leaseId"), num(body, "revision"), body.result as PlanResult);
    // Kit plans: each route names the Office instance (`holder`); the kit plan board checks the rest.
    case "POST /api/link/story/kit-split-next": return { lease: (kitPlans ?? noRoute()).splitNext(link, str(body, "holder")) };
    case "POST /api/link/story/kit-split-heartbeat":
      return (kitPlans ?? noRoute()).splitHeartbeat(link, str(body, "holder"), str(body, "planId"), str(body, "leaseId"));
    case "POST /api/link/story/kit-split-result":
      return (kitPlans ?? noRoute()).splitResult(link, str(body, "holder"), str(body, "planId"), str(body, "leaseId"), num(body, "revision"), body.result as KitSplitResult);
    // share-pool-distribution D10, D11: `held` and `running` come from an Office that holds several shares of a repo;
    // an Office of the previous version sends neither. The kit plan board checks their form.
    case "POST /api/link/story/kit-share-next": return { lease: (kitPlans ?? noRoute()).shareNext(link, str(body, "holder"), body.held) };
    case "POST /api/link/story/kit-share-heartbeat":
      return (kitPlans ?? noRoute()).shareHeartbeat(link, str(body, "holder"), str(body, "shareId"), str(body, "leaseId"), body.running);
    case "POST /api/link/story/kit-share-report":
      return (kitPlans ?? noRoute()).report(link, str(body, "holder"), str(body, "shareId"), str(body, "leaseId"), num(body, "turn"), body.report as KitShareReport);
    case "POST /api/link/story/kit-share-progress":
      return (kitPlans ?? noRoute()).progress(link, str(body, "holder"), str(body, "shareId"), str(body, "leaseId"), num(body, "turn"), body.stage as KitProgressStage);
    case "POST /api/link/story/kit-share-merged":
      return (kitPlans ?? noRoute()).merged(link, str(body, "holder"), str(body, "shareId"), str(body, "leaseId"), body.result as KitMergeResult);
    // tracker-records-kit-plans T4: the kit plan board checks the holder, the lease and the result's form.
    case "POST /api/link/story/kit-record-next": return { lease: (kitPlans ?? noRoute()).recordNext(link, str(body, "holder")) };
    case "POST /api/link/story/kit-record-result":
      return (kitPlans ?? noRoute()).recordResult(link, str(body, "holder"), body.recordId, body.leaseId, body.result);
    case "POST /api/link/story/kit-plan-start": {
      // The Mac rule comes before any field: the kit plan board checks the fields' types itself, never coerced.
      const started = (kitPlans ?? noRoute()).startFromMac(link, store.currentMac(link.member.id), {
        projectId: body.projectId, title: body.title, intent: body.intent, direct: body.direct, trackerIssue: body.trackerIssue,
      });
      return { ...started, path: `/plans/${started.planId}` };
    }
    // E11–E13: the PL's word from the conversation. As with kit-plan-start, the Mac rule comes before any field, and the
    // kit plan board checks the fields' types itself.
    case "POST /api/link/story/kit-plan-send":
      return replied((kitPlans ?? noRoute()).sendFromMac(link, store.currentMac(link.member.id), { shareId: body.shareId, turn: body.turn, text: body.text }));
    case "POST /api/link/story/kit-plan-approve":
      return replied((kitPlans ?? noRoute()).approveFromMac(link, store.currentMac(link.member.id), { shareId: body.shareId, turn: body.turn, hash: body.hash }));
    case "POST /api/link/story/kit-plan-review":
      return replied((kitPlans ?? noRoute()).reviewFromMac(link, store.currentMac(link.member.id), {
        shareId: body.shareId, turn: body.turn, verdict: body.verdict, note: body.note,
      }));
  }
  return noRoute();
}

/**
 * Bearer-only API for members' Offices; no cookies, no browser forms. Without `plans` the plan routes are 404, without
 * `kit` the kit routes, and without `kitPlans` the kit plan routes.
 */
export function linkApi(store: HubStore, board: StoryBoard, plans?: PlanBoard, kit?: HubKit, kitPlans?: KitPlanBoard) {
  return (): LinkHandler =>
    async (req: IncomingMessage, res: ServerResponse, url: URL) => {
      const protocol = req.headers["x-pazmo-hub-protocol"];
      if (protocol !== HUB_PROTOCOL && protocol !== HUB_LEGACY_PROTOCOL && protocol !== HUB_STORY_PROTOCOL)
        return json(res, 426, {
          error: "PROTOCOL_MISMATCH",
          expected: HUB_PROTOCOL,
          message: `허브 프로토콜 ${HUB_PROTOCOL}이 필요합니다. Office와 허브를 같은 버전으로 맞춰주세요.`,
        });
      const path = url.pathname;
      const methods = Object.hasOwn(ROUTES, path) && (plans || !PLAN_ROUTES.has(path)) && (kit || !KIT_ROUTES.has(path)) && (kitPlans || !KIT_PLAN_ROUTES.has(path)) ? ROUTES[path] : undefined;
      if (!methods) return json(res, 404, { error: "NOT_FOUND" });
      if (path.startsWith(STORY_PREFIX) && protocol !== HUB_STORY_PROTOCOL)
        return json(res, 426, {
          error: "PROTOCOL_MISMATCH",
          expected: HUB_STORY_PROTOCOL,
          message: "팀 Story 보드는 Office를 새 버전으로 업데이트해야 쓸 수 있습니다.",
        });
      if (V2_ONLY.has(path) && protocol === HUB_LEGACY_PROTOCOL)
        return json(res, 426, {
          error: "PROTOCOL_MISMATCH",
          expected: HUB_PROTOCOL,
          message: "이 기능은 Office를 새 버전으로 업데이트해야 쓸 수 있습니다.",
        });
      if (!methods.includes(req.method as Method))
        return json(res, 405, { error: "METHOD", message: `${methods.join("/")} 요청만 받습니다.` });
      if (path === "/api/link/pair") {
        const body = parse(await readBody(req, FORM_LIMIT));
        return json(res, 200, store.pairAny(str(body, "code"), str(body, "remote")));
      }
      const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization ?? "")?.[1];
      const link = token ? store.link(token) : null;
      if (!link) {
        // The command on a Mac the member has since replaced or released: say to run it on the current Mac.
        if (token && UPLOAD_ROUTES.has(path) && store.retiredMacLink(token))
          return json(res, 403, { error: "NOT_YOUR_MAC", message: NOT_YOUR_MAC_MESSAGE });
        return json(res, 401, { error: "UNAUTHORIZED", message: "연결이 해제됐습니다. 허브에서 새 연결 명령을 받아주세요." });
      }
      if (path.startsWith(STORY_PREFIX)) {
        try {
          return json(res, 200, await storyRoute(store, board, plans, kit, kitPlans, link, req, url));
        } catch (error) {
          // A plan heartbeat's STATE names the plan's state: the Office cancels its draft Story only for `cancelled`.
          // A kit lease's STATE names the share's stage (or the plan's state on the split step) the same way.
          if (error instanceof PlanStateError || error instanceof KitStateError)
            return json(res, error.status, { error: error.code, message: error.message, state: error.state });
          throw error;
        }
      }
      if (path === "/api/link/work") return json(res, 200, store.work(link));
      if (path === "/api/link/repos") return json(res, 200, { repos: store.linkRepos(link) });
      if (path === "/api/link/outgoing") return json(res, 200, { items: store.outgoing(link) });
      if (path === "/api/link/incoming") return json(res, 200, { items: store.incoming(link) });
      const body = parse(await readBody(req, LINK_LIMIT));
      if (path === "/api/link/incoming-accept") return json(res, 200, store.acceptIncoming(link, str(body, "requestId")));
      if (path === "/api/link/incoming-decline")
        return json(res, 200, store.declineIncoming(link, str(body, "requestId"), body.reason === undefined || body.reason === null ? undefined : str(body, "reason")));
      if (path === "/api/link/requests")
        return json(res, 200, store.createFromLink(link, {
          repoId: str(body, "repoId"), body: str(body, "body"), risk: risk(body), key: str(body, "key"),
          source: str(body, "source"), parentAssignmentId: nullableStr(body, "parentAssignmentId"),
        }));
      if (path === "/api/link/outgoing-answer")
        return json(res, 200, store.answerOutgoing(link, str(body, "requestId"), str(body, "decisionId"), num(body, "option"), str(body, "note")));
      if (path === "/api/link/outgoing-cancel") return json(res, 200, store.cancelOutgoing(link, str(body, "requestId")));
      if (path === "/api/link/bind") return json(res, 200, store.bind(link, str(body, "assignmentId"), str(body, "officeTaskId")));
      if (path === "/api/link/snapshot")
        return json(res, 200, store.snapshot(link, str(body, "assignmentId"), num(body, "seq"), body.snapshot));
      if (path === "/api/link/answer-result")
        return json(res, 200, store.answerResult(link, str(body, "answerId"), bool(body, "ok"), str(body, "result")));
      return json(res, 200, store.ended(link, str(body, "assignmentId")));
    };
}
