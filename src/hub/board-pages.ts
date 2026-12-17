/**
 * The Hub's two boards (D43). The first page (`/`, `/board`) is the Story board: per project, Story cards in the five
 * Story stages (기획 중, 진행 중, Story 검증, 승인 대기, 완료), web plans (kit plans too) and unopened Stories drawn as drafts in 기획 중.
 * `/tasks` is the Task board (D42's board): per Story a lane whose head names the Story over five columns of Task
 * cards (with "취소한 것도 보기" on, its cancelled cards in a muted 취소됨 strip under them). A Story page carries the
 * Task board of that Story alone (`storyTaskBoard`). Above the projects, 확인할 것 lists what waits on the viewer,
 * one row per kind (D44). With two or more projects, both boards have a chip row that shows one project
 * (`?project=<id>`) and, on 전체, fold projects with no Story into one line. A card's color class follows its state word
 * (need, run, stop, done); the words are always written. No script of its own; every value goes through `esc`.
 * kit-plans-done-archive: the Story board's 완료 column also holds the kit plans done in the last 7 days, and leaves out
 * the Stories done 7 or more days ago; those, older done kit plans and cancelled ones are on `/archive` (`archivePage`).
 */
import { avatar, esc, inColumn, info, layout, macLine, say, teamShortDay, tone, tonePill, type Chrome, type Tone } from "./pages.ts";
import { planStateLabel, planStateText } from "./plan-pages.ts";
import type { PlanCard } from "./plan-store.ts";
import { kitCardAsks, kitCardRepo, kitCardTone, kitCardWord } from "./kit-plan-pages.ts";
import type { FinishedKitPlan, KitPlanCard } from "./kit-plan-store.ts";
import type { MacBadge, Member } from "./store.ts";
import type { ArchivedStory, BoardCard, BoardProject, BoardStory } from "./story-store.ts";
import type { BoardColumn } from "./board.ts";
import type { StoryState } from "./story-protocol.ts";
import { AWAITING_G4_BOARD, stoppedReason, storyStateLabel, storyWord, taskStateLabel } from "./story-pages.ts";

const COLUMNS: { key: Exclude<BoardColumn, "hidden">; label: string }[] = [
  { key: "backlog", label: "백로그" },
  { key: "todo", label: "할 일" },
  { key: "doing", label: "진행 중" },
  { key: "review", label: "리뷰" },
  { key: "done", label: "완료" },
];
/** The Story board's columns: the stages a Story goes through (D43); 기획 중 also holds web plans. */
const STAGES: { key: "planning" | Exclude<StoryState, "draft" | "cancelled">; label: string }[] = [
  { key: "planning", label: "기획 중" },
  { key: "open", label: "진행 중" },
  { key: "verifying", label: "Story 검증" },
  { key: "awaiting_g4", label: "승인 대기" },
  { key: "done", label: "완료" },
];
/**
 * The 완료 column shows this many of the Stories and kit plans that finished last (in the last 7 days); the rest of
 * those fold under "이전 완료 보기".
 */
const DONE_SHOWN = 5;
const NO_MAC: MacBadge = { state: "none", lastSeen: null };
const pill = (label: string, t?: Tone) => (t ? tonePill(t, label) : `<span class="pill">${esc(label)}</span>`);
/** A card whose Task is taken (or stopped) names who has it, how their Mac is and how long it has stood there. */
const TAKEN = new Set(["claimed", "held", "failed"]);
const STOPPED = new Set(["held", "failed"]);
/** Under a chosen project chip, 확인할 것 says it still covers every project (it sits right under the chips). */
const ALL_PROJECTS = "모든 프로젝트의 일입니다.";
/** A stopped plan of the viewer's, said with the next step (the plan page shows why and has 다시 시도). */
const STOPPED_PLAN = "기획이 멈췄습니다. 기획 화면에서 다시 시도하세요.";

export type BoardView = {
  projects: BoardProject[];
  plans: PlanCard[];
  /** The kit plans (hub-story-runs-on-kit F4): shown where web plans are, the same way. */
  kitPlans?: KitPlanCard[];
  /** kit-plans-done-archive E1: the done kit plans that finished in the last 7 days, every project's; the Story board's 완료 column. */
  recentKitPlans?: FinishedKitPlan[];
  /** my-turn-on-hub E1: the board's clock, which 확인할 것 says how long each item waited by (absent: Date.now). */
  now?: number;
  /** kit-plans-done-archive E2: how many things each project has on /archive, by project id; the Story board's "보관함 보기(<n>)". */
  archived?: Map<string, number>;
  badges: Map<string, MacBadge>;
  mine: boolean;
  cancelled: boolean;
  /** The chosen project chip's id as asked (D44); an id that is not a project here means 전체. */
  project: string | null;
  canCreateProject: boolean;
  canPlan: Set<string>;
};
type Base = "/" | "/tasks";
type Filters = { mine: boolean; cancelled: boolean; project: string | null };

/** The page's filters, with an unknown project id read as 전체. */
const filtersOf = (v: BoardView): Filters => ({
  mine: v.mine,
  cancelled: v.cancelled,
  project: v.projects.some((p) => p.project.id === v.project) ? v.project : null,
});
/**
 * A board's address with its filters; the two boards keep each other's filters and project through their tabs. The
 * project id is one of the hub's own (`filtersOf`) and URL-encoded, so the address needs no other escaping.
 */
const boardHref = (base: Base, f: Filters) => {
  const q = [f.mine ? "mine=1" : "", f.cancelled ? "cancelled=1" : "", f.project ? `project=${encodeURIComponent(f.project)}` : ""].filter(Boolean).join("&");
  return q ? `${base}?${q}` : base;
};

/** A Story that still waits for its PL's result approval (one being merged no longer does, E10). */
const awaitsApproval = (s: BoardStory) => s.state === "awaiting_g4" && !s.merging;

/** A taken card takes its state's color; a merged one is quiet (done); a card nobody holds has no color. */
const cardTone = (c: BoardCard): Tone | null => (TAKEN.has(c.state) ? tone("task", c.state) : c.state === "merged" || c.state === "passed" ? "done" : null);

/**
 * A stopped Task's reason on a board, said to its reader (U49): its assignee is told to retry on the Task page, anyone
 * else reads what stopped it and who can retry; a failed Story check reads as its lead's when `lead`.
 */
const boardWhy = (c: BoardCard, me: Member, lead: boolean) => stoppedReason(c, me, lead);

function taskCard(c: BoardCard, badges: Map<string, MacBadge>, me: Member, lead: boolean): string {
  const who = TAKEN.has(c.state) ? c.assignee : null;
  const timed = who !== null && (c.column === "doing" || c.column === "review");
  const t = cardTone(c);
  const state = TAKEN.has(c.state) ? `<p>${pill(taskStateLabel(c.state, c.stage), tone("task", c.state))}</p>` : "";
  const person = who
    ? `<p class="who">${avatar(who)}<span>${esc(who.name)}</span>${macLine(badges.get(who.id) ?? NO_MAC)}${timed ? `<span class="time">${esc(inColumn(c.columnAt))}</span>` : ""}</p>`
    : "";
  const why = c.state === "failed" ? `<p class="why">${say(boardWhy(c, me, lead))}</p>` : "";
  const meta = `<p class="meta"><span class="num">#${c.number}</span>${c.repo ? ` ${esc(c.repo.name)}` : ""}</p>`;
  return `<li class="card${t ? ` ${t}` : ""}"><a class="title" href="/tasks/${esc(c.taskId)}">${esc(c.title)}</a>${state}${person}${why}${meta}</li>`;
}

/** A Story's cancelled cards (column "hidden") in a muted strip under its five columns. */
function cancelledStrip(s: BoardStory): string {
  const cards = s.cards.filter((c) => c.column === "hidden");
  if (!cards.length) return "";
  const items = cards
    .map((c) => `<li class="card"><a href="/tasks/${esc(c.taskId)}">#${c.number} ${esc(c.title)}</a>${c.repo ? ` <span class="muted">${esc(c.repo.name)}</span>` : ""}</li>`)
    .join("");
  return `<div class="cancelled"><h3><span>취소됨</span><span>${cards.length}</span></h3><ul class="cards">${items}</ul></div>`;
}

/** The five Task columns of one Story; on the Task board the 완료 column links to the Story page for older cards. */
function taskColumns(s: BoardStory, badges: Map<string, MacBadge>, me: Member): string {
  const columns = COLUMNS.map(({ key, label }) => {
    const cards = s.cards.filter((c) => c.column === key);
    const more = key === "done" && s.doneMore > 0 ? `<li class="muted"><a href="/stories/${esc(s.id)}">${s.doneMore}개 더</a></li>` : "";
    return `<div class="col" data-col="${key}"><h3><span>${label}</span><span>${cards.length}</span></h3><ul class="cards">${cards.map((c) => taskCard(c, badges, me, s.pl.id === me.id)).join("")}${more}</ul></div>`;
  }).join("");
  return `<div class="cols">${columns}</div>`;
}

/**
 * A Story page's own Task board (every card it has, its cancelled ones in the strip: the store leaves none out) and its
 * progress line.
 */
export function storyTaskBoard(s: BoardStory, badges: Map<string, MacBadge>, me: Member): { progress: string; columns: string } {
  return { progress: progressOf(s), columns: taskColumns(s, badges, me) + cancelledStrip(s) };
}

/** Done and total Tasks of a Story (the Story check counts; cancelled cards do not), and how many are stopped. */
function counts(s: BoardStory) {
  const live = s.cards.filter((c) => c.column !== "hidden");
  return {
    total: live.length + s.doneMore,
    done: live.filter((c) => c.column === "done").length + s.doneMore,
    stopped: live.filter((c) => STOPPED.has(c.state)).length,
  };
}
const progressLine = (total: number, done: number) =>
  `<progress value="${done}" max="${total}" aria-hidden="true"></progress>Task ${total}개 중 ${done}개 끝`;

/** The PL's name tag, then who holds a Task of the Story now (a stopped Task's holder too). */
function people(s: BoardStory): string {
  const workers = new Map<string, { id: string; name: string }>();
  for (const c of s.cards) if (TAKEN.has(c.state) && c.assignee) workers.set(c.assignee.id, c.assignee);
  const now = workers.size
    ? `<span class="now">지금 일하는 사람 ${[...workers.values()].map((w) => `<span class="person">${avatar(w)}${esc(w.name)}</span>`).join("")}</span>`
    : "";
  return `<span class="lead">${avatar(s.pl)}PL ${esc(s.pl.name)}</span>${now}`;
}

/** The Story's word as a pill: 머지 중 once approved (E10, D33). */
const storyPill = (s: BoardStory) => {
  const w = storyWord(s.state, s.merging);
  return pill(w.label, w.tone);
};

function storyLane(s: BoardStory, badges: Map<string, MacBadge>, cancelled: boolean, me: Member): string {
  const prog = `<span class="progress">${progressOf(s)}</span>`;
  const title = `<a class="story-title" href="/stories/${esc(s.id)}"><span class="num">#${s.number}</span> ${esc(s.title)}</a>`;
  return `<article class="lane" data-story="${s.number}"><div class="story">${title}${storyPill(s)}<span class="people">${people(s)}</span>${prog}</div>${taskColumns(s, badges, me)}${cancelled ? cancelledStrip(s) : ""}</article>`;
}

/** What a cancelled Story had: its cancelled Tasks, and the ones that had finished before it was cancelled. */
function goneLine(cancelled: number, done: number): string {
  if (cancelled && done) return `Task ${cancelled}개 취소됨 · ${done}개 끝남`;
  if (cancelled) return `Task ${cancelled}개 취소됨`;
  return done ? `Task ${done}개 끝남` : "아직 Task 없음";
}
/**
 * How far a Story's Tasks got, the same on its card and its page (and its /tasks lane, where drafts have none): before it
 * opens, how many Tasks are ready; while it lives, a bar and "Task N개 중 M개 끝"; once cancelled, no bar, only what it had.
 */
function progressOf(s: BoardStory): string {
  const { total, done } = counts(s);
  if (s.state === "draft") return `Task ${total}개 준비됨`;
  if (s.state === "cancelled") return goneLine(s.cards.filter((c) => c.column === "hidden").length, done);
  return total ? progressLine(total, done) : "아직 Task 없음";
}
/**
 * A Story on the Story board: its stopped Tasks first when it has any (with the card's stop border, seen from across the
 * board), then its number, title, stage word, how many Tasks are done, its PL and who works on it now.
 */
function storyCard(s: BoardStory): string {
  const { stopped } = counts(s);
  const gone = s.state === "cancelled";
  const w = storyWord(s.state, s.merging);
  const cls = gone ? "gone" : stopped ? "stop" : w.tone;
  const stop = stopped ? `<p class="sflag"><span class="pill stop">멈춘 Task ${stopped}</span></p>` : "";
  // A cancelled Story is quiet: a plain word, and what it had instead of a progress bar.
  const word = gone ? pill(w.label) : pill(w.label, w.tone);
  return `<li class="scard ${cls}" data-story="${s.number}">${stop}<p class="kind">Story #${s.number}</p><a class="stitle" href="/stories/${esc(s.id)}">${esc(s.title)}</a><p>${word}</p><p class="sprog">${progressOf(s)}</p><p class="speople">${people(s)}</p></li>`;
}
/** A Story published but not opened yet: a draft in 기획 중 with its Tasks ready to open. */
const draftCard = (s: BoardStory) =>
  `<li class="scard draft" data-story="${s.number}"><p class="kind">Story #${s.number} · 열리기 전</p><a class="stitle" href="/stories/${esc(s.id)}">${esc(s.title)}</a><p>${pill("기획 중", "run")}</p><p class="sprog">${progressOf(s)}</p><p class="speople"><span class="lead">${avatar(s.pl)}PL ${esc(s.pl.name)}</span></p></li>`;
/** A plan's tone for the viewer: its PL is asked (need); anyone else only watches it, so it reads as in progress. */
const planTone = (me: Member, x: PlanCard): Tone => {
  const t = tone("plan", x.state);
  return t === "need" && x.pl.id !== me.id ? "run" : t;
};
/** A web plan still being written: a draft in 기획 중 (it has no Tasks yet, so no progress line). */
const planCard = (me: Member) => (x: PlanCard) =>
  `<li class="scard draft"><p class="kind">웹 기획</p><a class="stitle" href="/plans/${esc(x.id)}">${esc(x.title)}</a><p>${pill(planStateLabel(x.state, x.leased), planTone(me, x))}</p><p class="speople"><span class="lead">${avatar(x.pl)}PL ${esc(x.pl.name)}</span></p></li>`;

/** The repo after a kit plan's title: the running share's, or the one whose merge failed (F7). */
const kitRepo = kitCardRepo;
/**
 * A kit plan (F4): a draft in 기획 중 like a web plan, its word the running share's stage (or 머지 실패, F7), with that
 * share's repo. Its kind says where it started: 웹 기획, or Mac 기획 for one the PL's claude started (S3, E8).
 */
const kitPlanCard = (me: Member) => (x: KitPlanCard) => {
  const repo = kitRepo(x);
  return `<li class="scard draft"><p class="kind">${x.macName === null ? "웹 기획" : "Mac 기획"}</p><a class="stitle" href="/plans/${esc(x.id)}">${esc(x.title)}</a><p>${pill(kitCardWord(x), kitCardTone(me, x))}</p>${repo ? `<p class="sprog">${esc(repo)} 레포 몫</p>` : ""}<p class="speople"><span class="lead">${avatar(x.pl)}PL ${esc(x.pl.name)}</span></p></li>`;
};

/** A stored PR address as a link target: only an https address, as written; anything else is no link. */
function prHref(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}
/**
 * A finished kit plan's merged PRs, one link per repo in the plan's order ("app-be PR #8"). A repo without a merged https
 * PR (not accepted before a cancel, or a merge still to report, D3) has no link.
 */
function prLinks(x: FinishedKitPlan): string {
  const links = x.repos.flatMap((r) => {
    const href = prHref(r.prUrl);
    if (!href) return [];
    const n = /\/pull\/(\d+)\/?$/.exec(href)?.[1];
    return [`<li><a href="${esc(href)}">${esc(`${r.name} PR${n ? ` #${n}` : ""}`)}</a></li>`];
  });
  return links.length ? `<ul class="prs">${links.join("")}</ul>` : "";
}
/** A done kit plan in 완료 (E1): its title to the plan page, 완료, each repo's merged PR and its PL. */
const kitDoneCard = (x: FinishedKitPlan) =>
  `<li class="scard done" data-plan="${esc(x.id)}"><p class="kind">웹 기획</p><a class="stitle" href="/plans/${esc(x.id)}">${esc(x.title)}</a><p>${pill("완료", "done")}</p>${prLinks(x)}<p class="speople"><span class="lead">${avatar(x.pl)}PL ${esc(x.pl.name)}</span></p></li>`;

/**
 * One thing that waits on the viewer (my-turn-on-hub): its kind (rank, tone, word), why it waits, what it is (its title,
 * the repo of a kit plan's ask, the Story number of a Task), the page where the person acts and since when it waits.
 * The board's 확인할 것 and the Mac's `mac waiting` (`GET /api/mac/waiting`) say the same items in the same order.
 */
export type WaitItem = {
  rank: number;
  tone: Tone;
  word: string;
  why: string;
  title: string;
  repo: string | null;
  story: number | null;
  path: string;
  since: number;
};
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/**
 * How long something has waited (my-turn-on-hub E1): under an hour 방금, under a day N시간째, after that N일째 (whole
 * hours and days, rounded down). A time ahead of the clock counts as 방금.
 */
export function waitedFor(since: number, now: number): string {
  const ms = Math.max(0, now - since);
  if (ms < HOUR_MS) return "방금";
  if (ms < DAY_MS) return `${Math.floor(ms / HOUR_MS)}시간째`;
  return `${Math.floor(ms / DAY_MS)}일째`;
}

/**
 * What waits on the viewer, from what the board already shows, in every project whatever chip is chosen: a Story of
 * theirs waiting for its result approval (not one already approved and being merged, E10), a stopped Task they hold or
 * that belongs to a Story they lead, a plan of theirs waiting for their answer or stopped, and what a kit plan of
 * theirs asks (F4, F7). Stopped ones first, then plans waiting for an answer, then approvals; a stable sort keeps the
 * board's order inside a rank. Read-only. Since when each waits: a Story's last change, the stopped Task's
 * Mac's last heartbeat (held) or its failure, a web plan's last change, and a kit plan's ask as `kitCardAsks` gives it.
 */
export function waitingItems(me: Member, v: Pick<BoardView, "projects" | "plans" | "kitPlans">): WaitItem[] {
  const items: WaitItem[] = [];
  for (const p of v.projects)
    for (const s of p.stories) {
      const lead = s.pl.id === me.id;
      if (lead && awaitsApproval(s))
        items.push({ rank: 2, tone: "need", word: storyStateLabel(s.state), why: AWAITING_G4_BOARD, title: s.title, repo: null, story: null, path: `/stories/${s.id}`, since: s.updatedAt });
      for (const c of s.cards)
        if (STOPPED.has(c.state) && (lead || c.assignee?.id === me.id))
          items.push({
            rank: 0,
            tone: "stop",
            word: taskStateLabel(c.state, c.stage),
            why: stoppedReason(c, me, lead),
            title: c.title,
            repo: null,
            story: s.number,
            path: `/tasks/${c.taskId}`,
            // A held Task waits since its Mac went quiet; a failed one since it failed.
            since: c.state === "held" ? (c.heartbeatAt ?? c.stateAt) : c.stateAt,
          });
    }
  for (const x of v.plans) {
    const t = tone("plan", x.state);
    const why = t === "stop" ? STOPPED_PLAN : planStateText({ state: x.state, leased: x.leased, isPl: true, story: null });
    if (x.pl.id === me.id && (t === "need" || t === "stop"))
      items.push({ rank: t === "stop" ? 0 : 1, tone: t, word: planStateLabel(x.state, x.leased), why, title: x.title, repo: null, story: null, path: `/plans/${x.id}`, since: x.updatedAt });
  }
  // A kit plan of theirs whose split waits for 이대로 시작, whose share waits for their answer, 계획 승인 or final review, or that stopped (F4),
  // and one with a failed merge of an accepted share (F7), done or not, beside what its running share asks.
  for (const x of v.kitPlans ?? []) {
    if (x.pl.id !== me.id) continue;
    for (const ask of kitCardAsks(x))
      items.push({ rank: ask.tone === "stop" ? 0 : 1, tone: ask.tone, word: ask.word, why: ask.why, title: x.title, repo: ask.repo, story: null, path: `/plans/${x.id}`, since: ask.since });
  }
  // The order the board shows them in (E2: the Mac lists them the same): by rank, then one row per kind (tone and word)
  // standing where its first item falls, its items in the board's order.
  const kinds = new Map<string, WaitItem[]>();
  for (const w of items.sort((a, b) => a.rank - b.rank)) {
    const key = `${w.tone} ${w.word}`;
    kinds.set(key, [...(kinds.get(key) ?? []), w]);
  }
  return [...kinds.values()].flat();
}

/** A title in a row of 확인할 것: with its repo (a kit plan's ask) or Story (a Task), then how long it has waited. */
const waitLink = (w: WaitItem, now: number) =>
  `<a href="${esc(w.path)}"><b>${esc(w.title)}</b>${w.repo === null ? "" : ` <span class="muted">${esc(w.repo)}</span>`}${w.story === null ? "" : ` <span class="muted">Story #${w.story}</span>`} <span class="muted waited">· ${waitedFor(w.since, now)}</span></a>`;

/**
 * 확인할 것 (D44): `waitingItems`, nothing cut. Things with the same state word share one row (the word, how many, and
 * why once when they all wait for the same reason) with their titles as links, each with how long it has waited
 * (my-turn-on-hub E1). Each link only leads to the page where the person acts.
 */
function waitingOnMe(me: Member, v: BoardView, f: Filters): string {
  const now = v.now ?? Date.now();
  const items = waitingItems(me, v);
  if (!items.length) return "";
  // A kind's row stands where its first item falls.
  const kinds = new Map<string, WaitItem[]>();
  for (const w of items) {
    const key = `${w.tone} ${w.word}`;
    kinds.set(key, [...(kinds.get(key) ?? []), w]);
  }
  const rows = [...kinds.values()].map((k) => {
    const why = k.every((w) => w.why === k[0].why) ? `<span class="gwhy">${say(k[0].why)}</span>` : "";
    return `<li><p class="ghead">${tonePill(k[0].tone, k[0].word)}<span class="count">${k.length}</span>${why}</p><p class="glinks">${k.map((w) => waitLink(w, now)).join("")}</p></li>`;
  });
  return `<section class="needs" aria-labelledby="needs"><h2 id="needs">확인할 것 <span class="count">${items.length}</span></h2>${f.project ? `<p class="muted">${ALL_PROJECTS}</p>` : ""}<ul>${rows.join("")}</ul></section>`;
}

/** The web plans a project shows: all of them, or under 내 Story만 the viewer's own. */
const plansOf = (me: Member, v: BoardView, p: BoardProject) => v.plans.filter((x) => x.project.id === p.project.id && (!v.mine || x.pl.id === me.id));
/** The kit plans a project shows, by the same rule. */
const kitPlansOf = (me: Member, v: BoardView, p: BoardProject) => (v.kitPlans ?? []).filter((x) => x.project.id === p.project.id && (!v.mine || x.pl.id === me.id));
/** The done kit plans of the last 7 days a project's 완료 column shows, by the same rule (E5: 내 Story만 keeps the viewer's). */
const recentKitOf = (me: Member, v: BoardView, p: BoardProject) => (v.recentKitPlans ?? []).filter((x) => x.project.id === p.project.id && (!v.mine || x.pl.id === me.id));
/** A chip's mark: a square for a stopped Task, a round dot for an approval, named for screen readers and on hover. */
const STOP_FLAG = '<span class="flag stop" role="img" aria-label="멈춘 Task 있음" title="멈춘 Task 있음"></span>';
const NEED_FLAG = '<span class="flag need" role="img" aria-label="승인 대기 있음" title="승인 대기 있음"></span>';

/**
 * The project chips (D44), only with two or more projects: 전체, then each project with how many Stories (web plans
 * too) it shows under the filters, and a mark: a square when a Task of it stopped, else a round dot when a Story of it
 * waits for its result approval (not once approved, E10). A chip keeps the filters; it wraps onto more lines on a phone instead of sliding sideways.
 */
function chips(me: Member, base: Base, v: BoardView, f: Filters): string {
  if (v.projects.length < 2) return "";
  const chip = (project: string | null, label: string, n: number, flag: string) =>
    `<a href="${boardHref(base, { ...f, project })}"${project === f.project ? ' aria-current="true"' : ""}>${flag}${esc(label)} <span class="count">${n}</span></a>`;
  let all = 0;
  const each = v.projects.map((p) => {
    // The Story board counts what it shows: not the Stories in the archive, but the kit plans done in the last 7 days.
    const stories = base === "/" ? p.stories.filter((s) => !s.archived).length + recentKitOf(me, v, p).length : p.stories.length;
    const n = stories + plansOf(me, v, p).length + kitPlansOf(me, v, p).length;
    all += n;
    const flag = p.stories.some((s) => counts(s).stopped) ? STOP_FLAG : p.stories.some(awaitsApproval) ? NEED_FLAG : "";
    return chip(p.project.id, p.project.name, n, flag);
  });
  // The visible 프로젝트 label repeats the nav's name, so screen readers hear it once (from aria-label).
  return `<div class="chiprow"><span class="flabel" aria-hidden="true">프로젝트</span><nav class="chips" aria-label="프로젝트">${chip(null, "전체", all, "")}${each.join("")}</nav></div>`;
}

/**
 * The top of both boards, in two levels: the page line (the hidden heading, the tabs between the boards, which name
 * the page, and 새 프로젝트 as the primary action) over the filter line (the project chips and the two toggles).
 */
function titlebar(me: Member, base: Base, v: BoardView, f: Filters): string {
  const toggle = (on: boolean, label: string, to: string) =>
    `<a class="filter"${on ? ' aria-current="true"' : ""} href="${to}">${label}${on ? " · 켜짐" : ""}</a>`;
  const tab = (at: Base, label: string) => `<a href="${boardHref(at, f)}"${at === base ? ' aria-current="page"' : ""}>${label}</a>`;
  const filters = `${toggle(f.mine, "내 Story만", boardHref(base, { ...f, mine: !f.mine }))}${toggle(f.cancelled, "취소한 것도 보기", boardHref(base, { ...f, cancelled: !f.cancelled }))}`;
  const create = v.canCreateProject ? '<a class="btn add" href="/projects/new">새 프로젝트</a>' : "";
  const page = `<div class="viewbar"><h1>${base === "/" ? "Story 보드" : "모든 Task"}</h1><nav class="tabs" aria-label="보드 보기">${tab("/", "Story 보드")}${tab("/tasks", "모든 Task")}</nav>${create}</div>`;
  return `<section class="titlebar">${page}<div class="toggles">${chips(me, base, v, f)}<div class="fopts">${filters}</div></div></section>`;
}

/**
 * Each shown project (the chosen chip's, or all) with its 프로젝트 label, heading, 새 Story, repos and `body`. A project with nothing
 * under 내 Story만 is left out; on 전체 with chips, a project with no Story is only a name on one line that leads to its
 * chip view, where it says what comes next (D44).
 */
function projectsOf(me: Member, base: Base, v: BoardView, f: Filters, body: (p: BoardProject, plans: PlanCard[], kit: KitPlanCard[]) => string): string {
  // The Story board also draws a project whose only card is a kit plan done in the last 7 days (E1, E5), and, outside
  // 내 Story만, one with only kit plans in the archive, so its 완료 column leads there (E2).
  const recent = (p: BoardProject) => (base === "/" ? recentKitOf(me, v, p).length + (v.mine ? 0 : (v.archived?.get(p.project.id) ?? 0)) : 0);
  const fold = !f.project && v.projects.length >= 2;
  const quiet: BoardProject[] = [];
  const html = v.projects
    .filter((p) => !f.project || p.project.id === f.project)
    .map((p) => {
      const plans = plansOf(me, v, p);
      const kit = kitPlansOf(me, v, p);
      if (!p.stories.length && !plans.length && !kit.length && !recent(p)) {
        if (v.mine) return "";
        if (fold) {
          quiet.push(p);
          return "";
        }
      }
      const canPlan = v.canPlan.has(p.project.id);
      const start = canPlan ? `<a class="btn add" href="/projects/${esc(p.project.id)}/new-story">새 Story</a>` : "";
      const repos = p.project.repos.map((r) => `${esc(r.name)} (${esc(r.baseBranch)})`).join(", ");
      const empty = canPlan ? "아직 Story가 없습니다. [새 Story]로 시작하세요." : "아직 Story가 없습니다.";
      // U53: who posts a Story, behind an i for a member who cannot.
      const who = canPlan ? "" : info(`info-empty-${p.project.id}`, "Story를 올리는 사람", "이 프로젝트의 레포를 모두 맡은 사람이 Story를 올립니다.");
      const inner = p.stories.length || plans.length || kit.length || recent(p) ? body(p, plans, kit) : `<p class="empty">${say(empty)}${who}</p>`;
      return `<section class="project"><div class="phead"><p class="kind">프로젝트</p><div class="row"><h2>${esc(p.project.name)}</h2>${start}</div></div><p class="muted">레포: ${repos}</p>${inner}</section>`;
    })
    .filter(Boolean);
  const line = quiet.length
    ? `<p class="quiet"><span>보이는 Story가 없는 프로젝트</span>${quiet.map((p) => `<a href="${boardHref(base, { ...f, project: p.project.id })}">${esc(p.project.name)}</a>`).join("")}</p>`
    : "";
  const empty = v.mine
    ? "내 Story가 없습니다."
    : v.canCreateProject
      ? "아직 프로젝트가 없습니다. [새 프로젝트]로 레포를 묶은 뒤 [새 Story]로 시작하세요."
      : "아직 프로젝트가 없습니다. PL이 Office에서 Story를 올리면 여기에 보입니다.";
  return `<div class="projects">${html.length || line ? html.join("") + line : `<section><p class="empty">${say(empty)}</p></section>`}</div>`;
}

/**
 * The first page (D43): per project the Story stages. 기획 중 shows on a hub with web plans, or on every project once any
 * project has a draft. 완료 lists the Stories and done kit plans of the last 7 days, the one that finished last first
 * (E1, E7); the fold's summary is fixed text, so live.js keeps it open across a refresh. Under it "보관함 보기(<n>)" leads
 * to the project on /archive (E2).
 */
export function storyBoardPage(me: Member, csrf: string, v: BoardView, chrome: Chrome): string {
  void csrf;
  // Decided once for the page, so every project shows the same stages at the same places (U48: equal shares, no rails).
  const planningShown = v.canCreateProject || !!v.kitPlans?.length || v.projects.some((p) => p.stories.some((s) => s.state === "draft"));
  const stages = (p: BoardProject, plans: PlanCard[], kit: KitPlanCard[]) => {
    const drafts = p.stories.filter((s) => s.state === "draft");
    // 완료: the Stories done less than 7 days ago and the kit plans done in that time, the one that finished last first
    // (a stable sort keeps the Stories' own order on a tie).
    const done = p.stories
      .filter((s) => s.state === "done" && !s.archived)
      .sort((a, b) => b.updatedAt - a.updatedAt || b.number - a.number)
      .map((s) => ({ at: s.finishedAt ?? s.updatedAt, card: storyCard(s) }))
      .concat(recentKitOf(me, v, p).map((x) => ({ at: x.finishedAt, card: kitDoneCard(x) })))
      .sort((a, b) => b.at - a.at)
      .map((d) => d.card);
    const column = ({ key, label }: (typeof STAGES)[number]) => {
      if (key === "planning") {
        if (!planningShown) return "";
        const cards = plans.map(planCard(me)).concat(kit.map(kitPlanCard(me)), drafts.map(draftCard));
        return `<div class="stage" data-stage="planning"><h3><span>${label}</span><span>${cards.length}</span></h3><ul class="scards">${cards.join("")}</ul></div>`;
      }
      if (key === "done") {
        const rest = done.slice(DONE_SHOWN);
        const more = rest.length ? `<details class="more"><summary>이전 완료 보기</summary><ul class="scards">${rest.join("")}</ul></details>` : "";
        return `<div class="stage" data-stage="done"><h3><span>${label}</span><span>${done.length}</span></h3><ul class="scards">${done.slice(0, DONE_SHOWN).join("")}</ul>${more}${archiveLink(v, p)}</div>`;
      }
      const list = p.stories.filter((s) => s.state === key);
      return `<div class="stage" data-stage="${key}"><h3><span>${label}</span><span>${list.length}</span></h3><ul class="scards">${list.map(storyCard).join("")}</ul></div>`;
    };
    const gone = p.stories.filter((s) => s.state === "cancelled");
    const strip = gone.length ? `<div class="cancelled"><h3><span>취소됨</span><span>${gone.length}</span></h3><ul class="scards">${gone.map(storyCard).join("")}</ul></div>` : "";
    return `<div class="stages">${STAGES.map(column).join("")}</div>${strip}`;
  };
  const f = filtersOf(v);
  return layout("Story 보드", me, `${titlebar(me, "/", v, f)}${waitingOnMe(me, v, f)}${projectsOf(me, "/", v, f, stages)}`, chrome);
}

/** E2: "보관함 보기(<n>)" under a project's 완료 column, to that project on /archive (to the page's top when it has none). */
function archiveLink(v: BoardView, p: BoardProject): string {
  if (!v.archived) return "";
  const n = v.archived.get(p.project.id) ?? 0;
  return `<p class="tostore"><a href="/archive${n ? `#archive-${esc(p.project.id)}` : ""}">보관함 보기(${n})</a></p>`;
}

/** `/tasks` (D43): the Task board of every Story, D42's board, with the same filters, box and tabs. */
export function taskBoardPage(me: Member, csrf: string, v: BoardView, chrome: Chrome): string {
  void csrf;
  const lanes = (p: BoardProject, plans: PlanCard[], kit: KitPlanCard[]) => {
    const drafts = p.stories.filter((s) => s.state === "draft");
    const kitCard = (x: KitPlanCard) => {
      const t = kitCardTone(me, x);
      const repo = kitRepo(x);
      return `<li class="card ${t}"><a class="title" href="/plans/${esc(x.id)}">${esc(x.title)}</a><p>${pill(kitCardWord(x), t)}</p><p class="who">${avatar(x.pl)}<span>PL ${esc(x.pl.name)}</span></p>${repo ? `<p class="meta">${esc(repo)}</p>` : ""}</li>`;
    };
    const planning =
      plans.length || kit.length || drafts.length
        ? `<article class="lane"><h3>기획 중</h3><ul class="cards">${plans
            .map((x) => `<li class="card ${planTone(me, x)}"><a class="title" href="/plans/${esc(x.id)}">${esc(x.title)}</a><p>${pill(planStateLabel(x.state, x.leased), planTone(me, x))}</p><p class="who">${avatar(x.pl)}<span>PL ${esc(x.pl.name)}</span></p></li>`)
            .concat(kit.map(kitCard))
            .concat(drafts.map((s) => `<li class="card run"><a class="title" href="/stories/${esc(s.id)}">${esc(s.title)}</a><p>${pill("기획 중", "run")}</p><p class="who">${avatar(s.pl)}<span>PL ${esc(s.pl.name)}</span></p><p class="meta"><span class="num">#${s.number}</span></p></li>`))
            .join("")}</ul></article>`
        : "";
    return planning + p.stories.filter((s) => s.state !== "draft").map((s) => storyLane(s, v.badges, v.cancelled, me)).join("");
  };
  const f = filtersOf(v);
  return layout("모든 Task", me, `${titlebar(me, "/tasks", v, f)}${waitingOnMe(me, v, f)}${projectsOf(me, "/tasks", v, f, lanes)}`, chrome);
}

export type ArchiveView = {
  /** Every project the boards show, in their order. */
  projects: { id: string; name: string }[];
  /** The archive's kit plans (`KitPlanBoard.archivedPlans`): done 7 or more days ago, or cancelled. */
  plans: FinishedKitPlan[];
  /** The archive's old-way Stories (`StoryBoard.archivedStories`): done 7 or more days ago. */
  stories: ArchivedStory[];
};
/** A finished thing's day in the team's zone, with its time for machines. */
const finishedDay = (at: number) => `<time datetime="${new Date(at).toISOString()}">${esc(teamShortDay(at))}</time>`;
const archivePerson = (pl: { id: string; name: string }) => `<span class="lead">${avatar(pl)}PL ${esc(pl.name)}</span>`;
/** E3, E8: a kit plan in the archive: its title to the plan page, 완료 or 취소 with that day, its PL and its merged PRs. */
const archivedPlanItem = (x: FinishedKitPlan) =>
  `<li data-plan="${esc(x.id)}"><p class="kind">웹 기획</p><p class="atitle"><a href="/plans/${esc(x.id)}">${esc(x.title)}</a></p><p class="ameta">${x.state === "done" ? pill("완료", "done") : pill("취소")}${finishedDay(x.finishedAt)}${archivePerson(x.pl)}</p>${prLinks(x)}</li>`;
/** E7: an old-way Story in the archive: its number, its title to the Story page, the day it finished and its PL. */
const archivedStoryItem = (s: ArchivedStory) =>
  `<li data-story="${s.number}"><p class="kind">Story #${s.number}</p><p class="atitle"><a href="/stories/${esc(s.id)}">${esc(s.title)}</a></p><p class="ameta">${pill("완료", "done")}${finishedDay(s.finishedAt)}${archivePerson(s.pl)}</p></li>`;

/**
 * `/archive` (kit-plans-done-archive E3, E7, E8): per project that has any, the kit plans and old-way Stories that left
 * the 완료 column and the cancelled kit plans, the one that finished last first; "보관된 기획이 없습니다." when there is
 * none. Read only: every link leads to the plan or Story page as it is (E6).
 */
export function archivePage(me: Member, v: ArchiveView, chrome: Chrome): string {
  const sections = v.projects
    .map((p) => {
      const items = v.plans
        .filter((x) => x.project.id === p.id)
        .map((x) => ({ at: x.finishedAt, html: archivedPlanItem(x) }))
        .concat(v.stories.filter((s) => s.project.id === p.id).map((s) => ({ at: s.finishedAt, html: archivedStoryItem(s) })))
        .sort((a, b) => b.at - a.at);
      if (!items.length) return "";
      const id = `archive-${p.id}`;
      return `<section class="project" id="${esc(id)}" aria-labelledby="${esc(`${id}-h`)}"><div class="phead"><p class="kind">프로젝트</p><div class="row"><h2 id="${esc(`${id}-h`)}">${esc(p.name)}</h2></div></div><ul class="alist">${items.map((i) => i.html).join("")}</ul></section>`;
    })
    .filter(Boolean);
  const head = `<section class="ahead"><h1>보관함</h1><p class="muted">${say("완료 칸에서 7일이 지난 기획과 Story, 취소된 기획을 프로젝트마다 둡니다.")}</p></section>`;
  const body = sections.length ? `<div class="projects">${sections.join("")}</div>` : `<section><p class="empty">${say("보관된 기획이 없습니다.")}</p></section>`;
  return layout("보관함", me, head + body, chrome);
}
