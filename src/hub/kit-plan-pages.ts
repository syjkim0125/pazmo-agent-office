/**
 * The kit plan pages of the Hub web (hub-story-runs-on-kit T3): the new Story page of a Hub whose Stories run on the kit,
 * and one kit plan from the repo split to the last share's final review. No script; every value goes through `esc`, and
 * the kit's words, the Office's requests and the PL's answers are shown exactly as stored (`white-space: pre-wrap`),
 * never read as markup. Each form is drawn only when `KitPlanView.actions` or the share's `actions` say the viewer may
 * (only the plan's PL answers, H5), and carries the revision or the share's turn it was drawn at, so a second click or
 * an older tab changes nothing.
 */
import { ago, csrfField, esc, info, layout, lns, say, teamShortDay, teamTime, tonePill, type Chrome, type Tone } from "./pages.ts";
import { KIT_NO_OWNER, KIT_PLAN_LIMITS as L, isKitEstimate, kitEstimateText, kitHandoverText, kitWa, type KitMessageKind, type KitPlanState, type KitShareStage } from "./kit-plan-protocol.ts";
import type { KitChoice, KitExecutor, KitPlanCard, KitPlanView, KitPool, KitPoolWait, KitShareView, KitShownMessage } from "./kit-plan-store.ts";
import type { MacBadge, Member } from "./store.ts";
import type { ProjectView } from "./story-store.ts";
import { PLAN_LIMITS } from "./plan-protocol.ts";
import { kitLines, stepsList } from "./plan-pages.ts";
import type { KitLine } from "./kit.ts";
import type { KitRecordView } from "./kit-tracker-records.ts";
import { trackerIssueHref } from "./tracker-store.ts";
import { KIT_RECORD_NO_STORY, kitPlanRecordOffText, kitRecordFailedText, kitRecordOffText, kitWorkTime } from "./tracker-protocol.ts";

/** The steps of a kit plan: the PL's words, the repo split, the shares one by one, every share accepted. */
const KIT_STEPS = ["하고 싶은 일", "레포 나누기", "레포별 kit 진행", "모두 수락"] as const;
const WAITING = "PL의 Mac이 가져가기를 기다립니다(보통 1분 안).";
export const KIT_CHANGED = "그사이 기획이 바뀌어 새 화면을 보여 드립니다. 확인한 뒤 다시 누르세요.";
const CANCEL = "취소하면 수락하지 않은 레포 몫을 모두 멈춥니다. 수락한 레포 몫 중 아직 머지하지 않은 것은 머지하지 않습니다.";
const DIRECT_HINT = "켜면 모든 레포 몫을 내 Office(PL Office)가 실행합니다. 끄면 레포마다 그 레포 담당자의 Office가 실행합니다.";

const PLAN_LABEL: Record<KitPlanState, string> = {
  splitting: "나누기 대기",
  proposed: "나누기 확인",
  running: "진행 중",
  done: "모두 수락",
  failed: "멈춤",
  cancelled: "취소됨",
};
const STAGE_LABEL: Record<KitShareStage, string> = {
  waiting: "대기",
  starting: "시작 대기",
  talking: "kit 대화",
  plan: "계획 승인 대기",
  building: "만들고 확인",
  review: "최종 리뷰",
  accepted: "수락됨",
  failed: "멈춤",
  cancelled: "취소됨",
};
/** What each kind of message is, after who said it. The Office's own request is folded (it can be long, E5). */
const KIND_LABEL: Record<KitMessageKind, string> = {
  kit: "kit",
  request: "Office가 kit에 보낸 요청",
  answer: "답",
  approve: "계획 승인",
  accept: "수락",
  fix: "고쳐서 수락",
  redirect: "방향이 다름",
  handover: "담당 변경",
};
const ACTIVE: readonly KitShareStage[] = ["starting", "talking", "plan", "building", "review"];

export const kitPlanStateLabel = (state: KitPlanState, leased: boolean) => (state === "splitting" && leased ? "나누는 중" : PLAN_LABEL[state]);
const planTone = (v: Pick<KitPlanView, "state" | "isPl">): Tone =>
  v.state === "failed" ? "stop" : v.state === "done" || v.state === "cancelled" ? "done" : v.state === "proposed" && v.isPl ? "need" : "run";
/** A share's state word; `leased` turns 시작 대기 into 시작하는 중 while the Office is at it. */
const stageLabel = (s: KitShareView) => (s.stage === "starting" && s.leased ? "시작하는 중" : STAGE_LABEL[s.stage]);
const stagePill = (s: KitShareView, isPl: boolean) => {
  if (s.stage === "waiting") return `<span class="pill">${esc(stageLabel(s))}</span>`;
  const t: Tone =
    s.stage === "failed" ? "stop" : s.stage === "accepted" || s.stage === "cancelled" ? "done" : s.waitingOn === "pl" && isPl ? "need" : "run";
  return tonePill(t, stageLabel(s));
};
/** A failed merge of an accepted share (F7), on the board, /me and in 확인할 것. */
export const KIT_MERGE_FAILED = "머지 실패";
/** The running share's stage word (시작하는 중 while the Office is on it), else the plan's state. */
function stageWord(c: KitPlanCard): string {
  const s = c.state === "running" ? c.current : null;
  if (s) return s.stage === "starting" && s.leased ? "시작하는 중" : STAGE_LABEL[s.stage];
  return kitPlanStateLabel(c.state, c.leased);
}
/**
 * A kit plan on the board and on /me (F4), where old plans showed: its word is 머지 실패 while an accepted share's merge
 * failed (F7: it waits for the PL whatever runs next), else the running share's stage, else the plan's state.
 */
export function kitCardWord(c: KitPlanCard): string {
  return c.mergeFailed ? KIT_MERGE_FAILED : stageWord(c);
}
/** The repo a kit plan card names: the one whose merge failed (F7), else the running share's. */
export function kitCardRepo(c: KitPlanCard): string | null {
  return c.mergeFailed?.repoName ?? (c.state === "running" && c.current ? c.current.repoName : null);
}
/** What waits on a kit plan's PL, said on another page than the plan's: the board's 확인할 것. */
const KIT_ASKS = {
  split: "레포 나누기 제안이 나왔습니다. 기획 화면에서 확인하고 [이대로 시작]을 누르세요.",
  answer: "kit가 답을 기다립니다. 기획 화면에서 답을 적어 보내세요.",
  plan: "kit가 계획을 썼습니다. 기획 화면에서 읽고 [계획 승인]을 누르세요.",
  review: "kit의 최종 리뷰가 나왔습니다. 기획 화면에서 읽고 수락, 고쳐서 수락, 방향이 다름 중에서 답하세요.",
  splitStopped: "기획이 멈췄습니다. 기획 화면에서 다시 시도하세요.",
  shareStopped: "레포 몫이 멈췄습니다. 기획 화면에서 다시 하기를 누르세요.",
  mergeStopped: "수락한 레포 몫의 머지가 실패했습니다. 기획 화면에서 이유를 읽고 다시 하기를 누르세요.",
} as const;
/** One thing a kit plan's PL must do, with its word, the repo it is in and since when it waits (my-turn-on-hub E1). */
export type KitAsk = { tone: "need" | "stop"; why: string; word: string; repo: string | null; since: number };
/** What the split or the running share asks of the PL, or that it stopped; null when nothing waits on the PL. */
function stepAsk(c: KitPlanCard): Pick<KitAsk, "tone" | "why"> | null {
  if (c.state === "failed") return { tone: "stop", why: KIT_ASKS.splitStopped };
  if (c.state === "proposed") return { tone: "need", why: KIT_ASKS.split };
  const s = c.state === "running" ? c.current : null;
  if (!s) return null;
  if (s.stage === "failed") return { tone: "stop", why: KIT_ASKS.shareStopped };
  if (s.waitingOn !== "pl") return null;
  if (s.stage === "plan") return { tone: "need", why: KIT_ASKS.plan };
  if (s.stage === "review") return { tone: "need", why: KIT_ASKS.review };
  return s.stage === "talking" || s.stage === "building" ? { tone: "need", why: KIT_ASKS.answer } : null;
}
/**
 * Everything a kit plan's PL must do now, for 확인할 것: a failed merge to do again (F7) first, then what the split or the
 * running share asks (the split waits for 이대로 시작; the share waits for their answer, 계획 승인 or final review) or
 * that it stopped (`stop`, with the step that goes on). Empty when nothing waits on the PL.
 */
export function kitCardAsks(c: KitPlanCard): KitAsk[] {
  const asks: KitAsk[] = [];
  if (c.mergeFailed)
    asks.push({ tone: "stop", why: KIT_ASKS.mergeStopped, word: KIT_MERGE_FAILED, repo: c.mergeFailed.repoName, since: c.mergeFailed.updatedAt });
  const step = stepAsk(c);
  // The split's ask (이대로 시작, or it stopped) waits since the plan changed; a share's since that share's stage did.
  const share = c.state === "running" ? c.current : null;
  if (step) asks.push({ ...step, word: stageWord(c), repo: share ? share.repoName : null, since: share ? share.updatedAt : c.updatedAt });
  return asks;
}
/** The first thing a kit plan's PL must do (the card's tone), or null. */
export function kitCardAsk(c: KitPlanCard): KitAsk | null {
  return kitCardAsks(c)[0] ?? null;
}
/** A kit plan card's tone for the viewer: its PL is asked (need); anyone else only watches it, as with old plans. */
export function kitCardTone(me: Member, c: KitPlanCard): Tone {
  const ask = kitCardAsk(c);
  if (ask) return ask.tone === "need" && c.pl.id !== me.id ? "run" : ask.tone;
  return c.state === "done" || c.state === "cancelled" ? "done" : "run";
}
/** E2, E6: who runs a share's kit session, as the split and the repo boxes say it. */
export const executorLabel = (e: KitExecutor) => (e.pl ? "PL Office" : `담당 ${e.name}`);
/**
 * share-pool-distribution E1: who runs a share not given to anyone yet (`pool`), before 이대로 시작 and in a box whose share
 * has not started: the repo's first owner free, and who that is now; with no one free now, only the first part (D15).
 * 직접 수행 stays PL Office (Unchanged); a share given out names its executor.
 */
const executorText = (e: KitExecutor, pool: KitPool | null, direct: boolean) =>
  pool && !direct ? (pool.next ? `담당자 중 먼저 비는 사람(지금이면 ${executorLabel(pool.next)})` : "담당자 중 먼저 비는 사람") : executorLabel(e);
/** share-pool-distribution D9, D15: a 직접 수행 share of a repo the PL no longer owns: only the PL may run it. */
const DIRECT_NO_OWNER = "직접 수행 기획은 PL Office만 실행하는데 PL이 이 레포 담당이 아닙니다. 관리자가 PL을 이 레포 담당으로 정하면 이어집니다.";
/**
 * share-pool-distribution E4, E6, Unchanged, D9: why no one can take a share now, on its box and before 이대로 시작. A
 * 직접 수행 share waits for the PL alone (D15): with the PL's Mac off its Mac lines say so as before, so `off` says nothing.
 */
const poolWaitLine = (wait: KitPoolWait, direct: boolean): string => {
  if (wait === "full")
    return direct
      ? `PL이 이 레포 몫을 ${L.ownerSharesMax}개 맡고 있습니다. 하나가 끝나면 시작합니다.`
      : `담당자 모두 이 레포 몫을 ${L.ownerSharesMax}개씩 맡고 있습니다. 하나가 끝나면 시작합니다.`;
  if (wait === "no_owner")
    return direct ? DIRECT_NO_OWNER : KIT_NO_OWNER;
  return direct ? "" : "담당자 Mac이 모두 꺼져 있습니다. 먼저 켜지는 담당자가 맡습니다.";
};
/** E9: the executor's Mac when it is off, on its repo box. */
export const executorMacOff = (e: { name: string }, mac: MacBadge) =>
  `담당 ${e.name}의 Mac이 꺼져 있습니다(마지막 확인 ${ago(mac.lastSeen)}). 켜지면 이어서 합니다.`;
/**
 * S5a, E5: the share waits while the same executor's Office runs another plan's share of the repo. The title is that
 * plan's as its PL typed it, escaped, and links to its page; a share already started goes on (이어서) rather than starts.
 */
const behindLine = (b: NonNullable<KitShareView["behind"]>, starting: boolean) =>
  `<p class="wrap">${lns(`같은 담당자의 다른 기획 「<a href="/plans/${esc(b.planId)}">${esc(b.title)}</a>」 레포 몫이 끝나면 ${starting ? "시작합니다" : "이어서 합니다"}.`)}</p>`;
/**
 * share-pool-distribution E5 (D12): the share is taken by its executor's Office, which runs another plan's turn or merge
 * now (one at a time, S1a). The title is that plan's as its PL typed it, escaped, and links to its page.
 */
const turnLine = (e: KitExecutor, b: NonNullable<KitShareView["behind"]>) =>
  `<p class="wrap">${lns(`${e.pl ? "PL의" : `담당 ${esc(e.name)}의`} Office가 다른 기획 「<a href="/plans/${esc(b.planId)}">${esc(b.title)}</a>」의 차례를 마치면 이어서 합니다.`)}</p>`;
/**
 * share-pool-distribution E7 (S3b): the accepted share's merge conflicted and the kit is merging its base branch in to
 * fix it. The other plan's title is as its PL typed it, escaped, and links to its page; a conflict with no kit plan's
 * merge says 변경. The base branch reads with 을 or 를 as it is said (main을, master를).
 */
const conflictLine = (s: KitShareView) => {
  const c = s.conflict!;
  const base = s.repo.baseBranch;
  const other = c.with ? `「<a href="/plans/${esc(c.with.planId)}">${esc(c.with.title)}</a>」${kitWa(c.with.title)}` : "변경과";
  return `<p class="wrap">${lns(`먼저 머지된 ${other} 충돌해 kit가 ${esc(base)}${/[aeiouwyr]$/i.test(base) ? "를" : "을"} 합치고 다시 확인하고 있습니다.`)}</p>`;
};
const executorMacNone = (e: { name: string }) => `담당 ${e.name}의 Mac이 허브에 연결돼 있지 않습니다. 연결되면 이어서 합니다.`;
/**
 * executor-mac-state E1: before 이대로 시작, a repo's executor whose Mac is off or never reached the Hub, so the PL sees
 * it before the share waits on it. A Mac that is on says nothing (E2). Since share-pool-distribution only for 직접 수행
 * (the PL's Mac): another repo shows who would take it, or why no one can (D16).
 */
const splitMacLine = (e: KitExecutor, mac: MacBadge): string => {
  const who = e.pl ? "PL의" : `담당 ${e.name}의`;
  if (mac.state === "none") return `${who} Mac이 허브에 연결돼 있지 않습니다. 시작하면 연결될 때까지 이 레포 몫은 기다립니다.`;
  if (mac.state === "off") return `${who} Mac이 꺼져 있습니다(마지막 확인 ${ago(mac.lastSeen)}). 시작하면 켜질 때까지 이 레포 몫은 기다립니다.`;
  return "";
};
const plMacOff = (mac: MacBadge) => `PL의 Mac이 꺼져 있습니다(마지막 확인 ${ago(mac.lastSeen)}). 켜지면 이어서 합니다.`;
/** mac-upload-starts-kit-plan E12: after the PL's word sent from the PL's claude, the Mac it came from (to escape). */
const fromMac = (mac: string | null) => (mac ? ` · Mac ${mac}에서` : "");
/** Text exactly as written: kept line breaks and spaces, long words wrapped, no markup. */
const verbatim = (text: string) => `<div class="kittext">${esc(text)}</div>`;
const alertLine = (error?: string) => (error ? `<p class="alert" role="alert">${say(error)}</p>` : "");

/**
 * tracker-records-kit-plans T4: a tracker record's line on the plan page (E4, E5, E7, E8): 기록 전, 기록됨 with what and
 * when, 기록하지 못했습니다 with the reason, or why it was not made. `what` names the event (맡음, 머지, 완료); `plan`: the
 * plan's own record, whose H4 line names the PL.
 */
export function kitRecordLine(r: KitRecordView, what: string, plan = false): string {
  switch (r.state) {
    case "pending":
      return `기록 전: ${what}`;
    case "failed":
      return kitRecordFailedText(r.reason ?? "", r.retrying);
    case "skipped":
      return r.code === "no_story" ? KIT_RECORD_NO_STORY : plan ? kitPlanRecordOffText(r.member.name) : kitRecordOffText(r.member.name);
    case "done":
      return r.kind === "share_merged" && r.workSeconds !== null
        ? `기록됨: ${what} · 작업 시간 ${kitWorkTime(r.workSeconds)}`
        : `기록됨: ${what} · ${teamTime(r.at)}`;
  }
}

/**
 * tracker-records-kit-plans T8 (S3, E6): the optional 기존 트래커 이슈 field of 새 Story, after the existing fields.
 * Shown while a plan started now would have records (`asksIssue`: the PL's 작업 기록 on, a tracker server on the Hub),
 * and after a refused send that carried a value, so what was typed is never lost.
 */
const trackerIssueField = (value: string) =>
  `<label for="tracker-issue">기존 트래커 이슈 <span class="muted">(선택)</span></label><p class="muted hint" id="tracker-issue-hint">${esc("적으면 트래커에 새 Story를 만들지 않고, 이 이슈 아래에 레포 몫마다 Task를 붙입니다. 비워 두면 새 Story를 만듭니다.")}</p><input id="tracker-issue" name="tracker_issue" maxlength="100" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="예: EEVEE-77" aria-describedby="tracker-issue-hint" value="${esc(value)}">`;

/**
 * The new Story page of a Hub with kit plans (E1, D6): the kit line, the title, what the PL wants and the 직접 수행
 * switch, off unless the PL turned it on before a refused send. No risk choice: the kit sizes the work. `asksIssue`:
 * the 기존 트래커 이슈 field (tracker-records-kit-plans T8).
 */
export function newKitStoryPage(
  me: Member,
  csrf: string,
  project: ProjectView,
  chrome: Chrome,
  o: { error?: string; values?: { title: string; intent: string; direct: boolean; trackerIssue?: string }; kit?: KitLine; asksIssue?: boolean } = {},
): string {
  const v = o.values ?? { title: "", intent: "", direct: false };
  const issue = v.trackerIssue ?? "";
  const issueField = o.asksIssue || issue.trim() ? trackerIssueField(issue) : "";
  const repos = project.repos.map((r) => `${esc(r.name)} (${esc(r.baseBranch)})`).join(", ");
  // The newline after <textarea> is dropped by the parser, so a typed text that starts with one keeps it.
  const form = `<form method="post" action="/projects/${esc(project.id)}/plans">${csrfField(csrf)}<label>제목 <span class="muted">(${PLAN_LIMITS.titleMax}자까지)</span><input name="title" required maxlength="${PLAN_LIMITS.titleMax}" value="${esc(v.title)}"></label><label for="intent">하고 싶은 일</label><p class="muted hint"><span id="intent-hint">평소 말로 적으세요.</span>${info("info-plan", "하고 싶은 일 설명", "기획 문서를 붙여 넣어도 됩니다. 64KB, 한글 약 2만 자까지 적을 수 있습니다.")}</p><textarea id="intent" name="intent" rows="14" required aria-describedby="intent-hint" placeholder="예: 쿠폰이 만료되기 전에 회원에게 알림을 보내고 싶어요.">\n${esc(v.intent)}</textarea><div class="switchrow"><label><input type="checkbox" role="switch" name="direct" value="on" aria-describedby="direct-hint"${v.direct ? " checked" : ""}> 직접 수행</label><p class="muted hint" id="direct-hint">${esc(DIRECT_HINT)}</p></div>${issueField}<p>${lns("<b>다음에 일어나는 일</b> 내 Office의 AI가 레포를 읽고 레포 나누기를 제안합니다.", "확인하고 [이대로 시작]을 누르면 레포마다 kit 세션이 차례로 돕니다.", "그동안 이 화면을 닫아도 됩니다.")}</p><div class="row"><button>기획 시작</button></div></form>`;
  return layout("새 Story", me, `<section><p class="muted"><a href="/board">${esc(project.name)}</a> · 레포: ${repos}</p><h1>새 Story</h1>${stepsList(KIT_STEPS, 0)}${o.kit ? kitLines(o.kit) : ""}${alertLine(o.error)}${form}</section>`, chrome);
}

/**
 * A row of the split form: a repo of the project, whether it is in, its one line, its place and its 예상 시간 as typed
 * (T6; shown only when the plan asks for it).
 */
export type KitSplitRow = { repoId: string; on: boolean; text: string; order: number; estimate: string };
/** What the PL typed, put back after a refused send: an answer or a final review note of a share, or the split. */
export type KitKept = { shareId?: string; answer?: string; note?: string; split?: KitSplitRow[] };

/**
 * `macs`: each share executor's and the PL's Mac, read by the caller; `unreached`: the shares whose executor's Office
 * has not reached that repo lately; `changed`: a click found the plan moved on and came back here; `error`: what the
 * Hub refused in what was typed; `kept`: what was typed, put back where it was, or said under the notice when its box
 * is gone.
 */
export function kitPlanPage(
  me: Member,
  csrf: string,
  v: KitPlanView,
  o: { macs: Map<string, MacBadge>; unreached: Set<string>; changed: boolean; error?: string; kept?: KitKept; issueUrl?: string },
  chrome: Chrome,
): string {
  const base = `/plans/${v.id}`;
  const macOf = (id: string): MacBadge => o.macs.get(id) ?? { state: "none", lastSeen: null };
  /** Before 이대로 시작: why no one can take the repo's share now, else the PL's Mac for 직접 수행 (share-pool-distribution E4, E6). */
  const splitMac = (c: KitChoice): string => {
    const line = (c.pool.wait && poolWaitLine(c.pool.wait, v.direct)) || (v.direct ? splitMacLine(c.executor, macOf(c.executor.id)) : "");
    return line ? `<p>${say(line)}</p>` : "";
  };
  const planForm = (action: string, inner: string) =>
    `<form method="post" action="${esc(`${base}/${action}`)}">${csrfField(csrf)}<input type="hidden" name="revision" value="${v.revision}">${inner}</form>`;
  const kept = o.kept ?? {};
  let placed = false;

  // ---- The head: what the plan is and what it waits for.
  const step =
    v.state === "running" ? 2 : v.state === "done" ? 3 : v.state === "cancelled" && v.shares.length ? 2 : 1;
  const plMac = macOf(v.pl.id);
  let stateText: string;
  let macLine = "";
  switch (v.state) {
    case "splitting":
      stateText = v.leased ? "PL의 Office가 레포 나누기를 제안하고 있습니다." : WAITING;
      if (plMac.state === "off") macLine = plMacOff(plMac);
      else if (!v.leased && plMac.state === "none") macLine = "PL의 Mac이 허브에 연결돼 있지 않습니다. 연결되면 이어서 합니다.";
      break;
    case "proposed":
      stateText = v.isPl ? "레포 나누기 제안이 나왔습니다. 레포를 빼거나 더하고 순서를 정한 뒤 [이대로 시작]을 누르세요." : "PL의 확인을 기다립니다.";
      break;
    case "running": {
      const now = v.shares.find((s) => s.stage !== "accepted" && s.stage !== "waiting" && s.stage !== "cancelled");
      stateText = !now
        ? "레포 몫을 차례로 진행하고 있습니다."
        : now.stage === "failed"
          ? `${now.position}. ${now.repo.name} 레포 몫이 멈췄습니다.`
          : `${now.position}. ${now.repo.name} 레포 몫을 진행하고 있습니다.`;
      break;
    }
    case "done":
      stateText = "모든 레포 몫이 수락됐습니다.";
      break;
    case "failed":
      stateText = "레포 나누기가 멈췄습니다.";
      break;
    case "cancelled":
      stateText = "취소됐습니다.";
      break;
  }
  // S1, E3, E6: the Story's key, or how its record stands; none for a plan without records (E7). A key links to its
  // issue through the admin's 이슈 주소 (H9), the key URL-encoded; with none it is bold text (D12).
  // T8 (S3, E6): a plan attached to an existing issue names it from the start, its start record's line beside it until
  // the Tasks are under it; before 이대로 시작, while the plan would have records, what 이대로 시작 will do with it.
  const t = v.tracker;
  const issue = v.trackerIssue;
  const keyOf = (key: string): string => {
    const href = trackerIssueHref(o.issueUrl ?? "", key);
    return href ? `<a href="${esc(href)}" rel="noopener noreferrer">${esc(key)}</a>` : `<b>${esc(key)}</b>`;
  };
  const storyLine = (key: string, more: string) => `<p class="wrap">트래커: ${keyOf(key)}${more ? ` · ${esc(more)}` : ""}</p>`;
  const planTracker = t
    ? [
        t.story !== null
          ? storyLine(t.story, "")
          : issue !== null
            ? storyLine(issue, kitRecordLine(t.started, "기획 시작", true))
            : `<p class="wrap">트래커: ${esc(kitRecordLine(t.started, "기획 시작", true))}</p>`,
        t.done && t.done.state !== "pending" ? `<p class="wrap">${esc(kitRecordLine(t.done, "완료", true))}</p>` : "",
      ].join("")
    : issue !== null && v.asksEstimate && (v.state === "splitting" || v.state === "proposed")
      ? storyLine(issue, "이대로 시작하면 새 Story 없이 이 이슈 아래에 레포 몫마다 Task를 붙입니다.")
      : "";
  const head = `<section class="head"><p class="muted"><a href="/board">${esc(v.project.name)}</a> · 새 Story</p><h1>${esc(v.title)}</h1><p class="muted wrap">PL ${esc(v.pl.name)} · kit ${esc(v.kit.version)}${v.direct ? " · 직접 수행" : ""}${v.macName === null ? "" : ` · Mac ${esc(v.macName)}의 claude에서 시작`}</p>${stepsList(KIT_STEPS, step)}<p>${tonePill(planTone(v), kitPlanStateLabel(v.state, v.leased))} ${say(stateText)}</p>${macLine ? `<p>${say(macLine)}</p>` : ""}${planTracker}${alertLine(o.error)}<p class="muted"><a class="refresh" href="${esc(base)}">새로 고침</a><span class="live-note">저절로 업데이트</span></p></section>`;

  // ---- The repo split: Office work, its failure, the proposal to confirm.
  const choiceOf = new Map(v.choices.map((c) => [c.repo.id, c]));
  let split = "";
  if (v.state === "splitting") {
    split = `<section aria-labelledby="split"><h2 id="split">레포 나누기</h2><p>${say(v.leased ? "AI가 요청과 프로젝트 레포를 읽고 레포마다 할 몫과 순서를 정하고 있습니다." : "아직 제안이 없습니다. PL의 Office가 가져가면 몇 분 안에 여기에 보입니다.")}</p></section>`;
  } else if (v.state === "failed" && v.failure) {
    const [first, ...rest] = v.failure.reason.split("\n");
    const more = rest.join("\n").trim();
    const retry = v.actions.retry
      ? planForm("retry", `<p>${say("다시 시도하면 PL의 Office가 레포 나누기를 처음부터 다시 제안합니다. 처음에 적은 하고 싶은 일은 그대로입니다.")}</p><div class="row"><button>다시 시도</button></div>`)
      : `<p class="muted">${say("PL이 다시 시도하면 이어집니다.")}</p>`;
    split = `<section${v.actions.retry ? ' class="decide"' : ""} aria-labelledby="split"><h2 id="split">레포 나누기</h2><div class="callout"><p><b>${esc(first)}</b></p>${more ? `<details><summary>자세한 이유</summary>${verbatim(more)}</details>` : ""}</div>${retry}</section>`;
  } else if (v.state === "proposed") {
    const proposal = (v.proposal ?? []).filter((p) => choiceOf.has(p.repoId));
    if (v.actions.confirm) {
      const inProposal = new Set(proposal.map((p) => p.repoId));
      const rows: KitSplitRow[] =
        kept.split ??
        [
          ...proposal.map((p, i) => ({
            repoId: p.repoId,
            on: true,
            text: p.text,
            order: i + 1,
            estimate: isKitEstimate(p.estimateMinutes) ? kitEstimateText(p.estimateMinutes) : "",
          })),
          ...v.choices
            .filter((c) => !inProposal.has(c.repo.id))
            .map((c, i) => ({ repoId: c.repo.id, on: false, text: "", order: proposal.length + i + 1, estimate: "" })),
        ];
      placed ||= !!kept.split;
      const n = rows.length;
      // T6, E3: the share's 예상 시간 for the tracker's Task, only for a plan that will have records.
      const estimate = (c: KitChoice, r: KitSplitRow) =>
        v.asksEstimate
          ? `<label>예상 시간 <span class="muted">(예: 4시간, 90분, 1시간 30분)</span><input name="estimate-${esc(c.repo.id)}" maxlength="20" value="${esc(r.estimate)}"></label>`
          : "";
      const row = (r: KitSplitRow) => {
        const c = choiceOf.get(r.repoId);
        if (!c) return "";
        const options = Array.from({ length: n }, (_, i) => `<option value="${i + 1}"${r.order === i + 1 ? " selected" : ""}>${i + 1}</option>`).join("");
        return `<fieldset class="splitrow"><legend>${esc(c.repo.name)}</legend><input type="hidden" name="row" value="${esc(c.repo.id)}"><div class="row"><label><input type="checkbox" name="repo" value="${esc(c.repo.id)}"${r.on ? " checked" : ""}> 이 레포 넣기</label><label class="order">순서 <select name="order-${esc(c.repo.id)}">${options}</select></label></div><label>이 레포에서 할 몫 <span class="muted">(${L.shareTextMax}자까지 한 줄)</span><input name="text-${esc(c.repo.id)}" maxlength="${L.shareTextMax}" value="${esc(r.text)}"></label>${estimate(c, r)}<p class="muted wrap">실행 Office: ${esc(executorText(c.executor, c.pool, v.direct))}${inProposal.has(c.repo.id) ? "" : " · AI 제안에 없던 레포"}</p>${splitMac(c)}</fieldset>`;
      };
      split = `<section class="decide" aria-labelledby="split"><h2 id="split">레포 나누기</h2><p class="do">레포 나누기 확인</p><p>${say("AI가 제안한 레포와 순서입니다. 넣을 레포를 고르고, 레포마다 할 몫을 한 줄로 적고, 순서를 정하세요. 순서대로 한 레포씩 kit 세션이 돌고, 다음 레포는 앞 레포의 수락된 결과를 봅니다.")}</p>${v.asksEstimate ? `<p>${say("예상 시간은 AI가 제안한 값입니다. 고친 값이 트래커의 Task에 남습니다.")}</p>` : ""}${planForm("confirm", `${rows.map(row).join("")}<div class="row"><button>이대로 시작</button></div>`)}</section>`;
    } else {
      const items = proposal.map((p) => {
        const c = choiceOf.get(p.repoId)!;
        return `<li><p><b>${esc(c.repo.name)}</b> · 실행 Office: ${esc(executorText(c.executor, c.pool, v.direct))}</p>${verbatim(p.text)}${splitMac(c)}</li>`;
      });
      split = `<section aria-labelledby="split"><h2 id="split">레포 나누기</h2><p>${say("AI가 제안한 레포와 순서입니다. PL이 확인하고 시작합니다.")}</p><ol class="kitsplit">${items.join("")}</ol></section>`;
    }
  }

  // ---- The shares: one box per repo, in order.
  const shareForm = (s: KitShareView, action: string, inner: string) =>
    `<form method="post" action="${esc(`${base}/shares/${s.id}/${action}`)}">${csrfField(csrf)}<input type="hidden" name="turn" value="${s.turn}">${inner}</form>`;
  const message = (m: KitShownMessage) => {
    const when = `<span class="muted"> · ${esc(ago(m.at))}</span>`;
    if (m.kind === "request")
      return `<li class="office"><details><summary>${esc(KIND_LABEL.request)}${when}</summary>${verbatim(m.text)}</details></li>`;
    // The Hub's own line where the share started over (S6c) is stored as the Office's word but is the Hub's.
    const who = m.author === "kit" ? "kit" : m.author === "pl" ? `PL ${v.pl.name} · ${KIND_LABEL[m.kind]}${fromMac(m.mac)}` : `${m.kind === "handover" ? "허브" : "Office"} · ${KIND_LABEL[m.kind]}`;
    return `<li class="${m.author}"><p class="kitwho">${esc(who)}${when}</p>${verbatim(m.text)}</li>`;
  };
  const doc = (title: string, d: { path: string; text: string }) =>
    `<div class="kitdoc"><h4>${esc(title)} <code class="wrap">${esc(d.path)}</code></h4>${verbatim(d.text)}</div>`;
  const failureBox = (reason: string) => {
    const [first, ...rest] = reason.split("\n");
    const more = rest.join("\n").trim();
    return `<div class="callout"><p><b>${esc(first)}</b></p>${more ? `<details><summary>자세한 이유</summary>${verbatim(more)}</details>` : ""}</div>`;
  };
  /** What the share waits for now, in a sentence, and the executor's Mac when it is why (E9). */
  const shareNow = (s: KitShareView): string => {
    const mac = macOf(s.executor.id);
    const officeWork = ACTIVE.includes(s.stage) || (s.stage === "accepted" && s.merge === null && v.state !== "cancelled");
    // share-pool-distribution E4, E6: a share that has come to start and that no one can take yet says why.
    const pooled = s.stage === "starting" && s.pool?.wait ? poolWaitLine(s.pool.wait, v.direct) : "";
    // With no one owning the repo (E7), the Mac of the member who left is not why it waits; nor, while no one can take the
    // share, the Mac of the member the page names for it.
    const off = officeWork && !(s.handover && !s.handover.to) && !pooled && mac.state === "off" ? `<p>${say(executorMacOff(s.executor, mac))}</p>` : "";
    const lines: string[] = [];
    let behind = "";
    // E7: the kit is fixing the share's merge conflict; said first, whatever else holds the turn.
    const fixing = ACTIVE.includes(s.stage) && s.waitingOn === "office" && s.conflict?.fixing && !s.handover ? conflictLine(s) : "";
    if (s.stage === "waiting") lines.push("앞 레포 몫이 수락되면 시작합니다.");
    else if (s.stage === "cancelled") lines.push("기획을 취소해 멈췄습니다.");
    else if (s.handover) {
      // S6c, E6, E7: the executor left the repo; the repo's owner now takes the share at its next lease.
      // 직접 수행: the PL left the repo, and no one else may take it (share-pool-distribution D9).
      if (!s.handover.to) lines.push(v.direct ? DIRECT_NO_OWNER : KIT_NO_OWNER);
      else {
        lines.push(kitHandoverText(s.handover.to.name));
        if (mac.state === "none") lines.push(executorMacNone(s.executor));
        else if (mac.state !== "off" && o.unreached.has(s.id))
          lines.push(`담당 ${s.executor.name}의 Office에 ${s.repo.name}가 연결되지 않았습니다. 그 Mac의 Office에 이 레포를 연결해야 이어집니다.`);
      }
    } else if (ACTIVE.includes(s.stage) && s.waitingOn === "office") {
      if (pooled) lines.push(pooled);
      else if (s.leased && s.behind) behind = turnLine(s.executor, s.behind);
      else if (s.leased) {
        if (!fixing) lines.push(s.stage === "starting" ? "kit 세션을 시작하고 있습니다." : "kit가 쓰고 있습니다.");
      }
      // An Office of the previous version holds one share of the repo at a time (share-pool-distribution D10, D12).
      else if (s.behind) behind = behindLine(s.behind, s.stage === "starting");
      else if (mac.state === "none") lines.push(executorMacNone(s.executor));
      else if (mac.state !== "off")
        lines.push(
          o.unreached.has(s.id)
            ? `담당 ${s.executor.name}의 Office에 ${s.repo.name}가 연결되지 않았습니다. 그 Mac의 Office에 이 레포를 연결해야 이어집니다.`
            : `담당 ${s.executor.name}의 Office가 가져가기를 기다립니다(보통 1분 안).`,
        );
    } else if (ACTIVE.includes(s.stage) && s.waitingOn === "pl") {
      if (!v.isPl) lines.push(`PL ${v.pl.name}의 답을 기다립니다.`);
      else if (s.stage === "plan") lines.push("kit가 계획을 썼습니다. 읽고 [계획 승인]을 누르거나, 고칠 점을 적어 보내세요.");
      else if (s.stage === "review") lines.push("kit의 최종 리뷰입니다. 읽고 수락, 고쳐서 수락, 방향이 다름 중에서 답하세요.");
      else lines.push("kit가 답을 기다립니다. 답을 적어 보내세요.");
    }
    return `${fixing}${lines.map((l) => `<p>${say(l)}</p>`).join("")}${behind}${off}`;
  };
  /** S1, E4, E5, E7, E8: the share's Task key and its records' lines; the same line once (E7's for both records). */
  const shareTracker = (s: KitShareView): string => {
    const r = v.tracker?.shares[s.id];
    if (!r) return "";
    const lines = [
      r.task !== null ? `트래커: ${keyOf(r.task)}` : "",
      ...[...new Set([r.taken ? kitRecordLine(r.taken, "맡음") : "", r.merged ? kitRecordLine(r.merged, "머지") : ""].filter(Boolean))].map(esc),
    ].filter(Boolean);
    return lines.length ? `<div class="kittracker">${lines.map((l) => `<p class="wrap">${l}</p>`).join("")}</div>` : "";
  };
  const shareBox = (s: KitShareView): string => {
    const head = `<div class="kithead"><h3 id="share-${esc(s.id)}">${s.position}. ${esc(s.repo.name)}</h3><p>${stagePill(s, v.isPl)}</p><p class="muted wrap">실행 Office: ${esc(executorText(s.executor, s.pool, v.direct))}</p></div>${verbatim(s.text)}`;
    const asks = s.actions.send || s.actions.approve || s.actions.review;
    const msgs = s.messages.length
      ? `<ol class="kitmsgs" aria-label="${esc(`${s.repo.name} kit 대화`)}">${s.messages.map(message).join("")}</ol>`
      : s.stage === "waiting" || s.stage === "cancelled"
        ? ""
        : `<p class="muted">${say("아직 kit의 말이 없습니다.")}</p>`;
    // The plan while it waits for 계획 승인, the final review while it waits for the PL's call: in full. Otherwise folded.
    const planDoc = s.plan ? (s.stage === "plan" ? doc("kit가 쓴 계획", s.plan) : `<details><summary>kit가 쓴 계획 보기</summary>${doc("kit가 쓴 계획", s.plan)}</details>`) : "";
    const reviewDoc = s.review ? (s.stage === "review" ? doc("kit의 최종 리뷰", s.review) : `<details><summary>kit의 최종 리뷰 보기</summary>${doc("kit의 최종 리뷰", s.review)}</details>`) : "";
    const mine = kept.shareId === s.id;
    const forms: string[] = [];
    if (s.actions.approve && s.plan)
      forms.push(shareForm(s, "approve", `<input type="hidden" name="hash" value="${esc(s.plan.hash)}"><p>${say("승인하면 kit가 이 계획대로 만들고 확인합니다.")}</p><div class="row"><button>계획 승인</button></div>`));
    if (s.actions.review) {
      const note = mine && kept.note !== undefined ? kept.note : "";
      placed ||= mine && kept.note !== undefined;
      forms.push(shareForm(s, "review", `<input type="hidden" name="verdict" value="accept"><p>${say(`수락하면 ${s.repo.name}의 ${s.repo.baseBranch}에 바로 머지됩니다.`)}</p><div class="row"><button>수락</button></div>`));
      forms.push(
        shareForm(
          s,
          "review",
          `<label for="note-${esc(s.id)}"><span class="vh">${esc(s.repo.name)} 최종 리뷰에 </span><span>고쳐서 수락이나 방향이 다름에 붙일 말 <span class="muted">(${L.plTextMax}자까지)</span></span></label><p class="muted hint" id="note-hint-${esc(s.id)}">${say("고쳐서 수락: 고칠 점을 적으세요. 방향이 다름: 맞지 않는 예시나 범위를 적으세요.")}</p><textarea id="note-${esc(s.id)}" name="note" rows="4" maxlength="${L.plTextMax}" required aria-describedby="note-hint-${esc(s.id)}">\n${esc(note)}</textarea><div class="row"><button class="secondary" name="verdict" value="fix">고쳐서 수락</button><button class="secondary" name="verdict" value="redirect">방향이 다름</button></div>`,
        ),
      );
    }
    if (s.actions.send) {
      const answer = mine && kept.answer !== undefined ? kept.answer : "";
      placed ||= mine && kept.answer !== undefined;
      forms.push(
        shareForm(
          s,
          "send",
          `<label for="answer-${esc(s.id)}"><span class="vh">${esc(s.repo.name)} kit에 보낼 </span><span>답 <span class="muted">(${L.plTextMax}자까지)</span></span></label><textarea id="answer-${esc(s.id)}" name="text" rows="5" maxlength="${L.plTextMax}" required>\n${esc(answer)}</textarea><div class="row"><button>보내기</button></div>`,
        ),
      );
    }
    let end = "";
    if (s.stage === "failed" && s.failure) {
      const retry = s.actions.retry
        ? shareForm(s, "retry", `<p>${say("다시 하면 멈춘 단계부터 이어서 합니다. 보낸 답은 대화에 남아 있습니다.")}</p><div class="row"><button>다시 하기</button></div>`)
        : `<p class="muted">${say("PL이 다시 하면 이어집니다.")}</p>`;
      end = `${failureBox(s.failure.reason)}${retry}`;
    } else if (s.stage === "accepted") {
      const commit = s.commit ? ` · 커밋 <code>${esc(s.commit.slice(0, 12))}</code>` : "";
      const merge =
        s.merge === null
          ? v.state !== "cancelled" && s.leased && s.behind
            ? turnLine(s.executor, s.behind)
            : `<p>${say(v.state === "cancelled" ? "기획을 취소해 머지하지 않습니다." : "실행 Office가 머지하고 있습니다.")}</p>`
          : s.merge.state === "merged"
            ? `<p class="wrap">머지됨: ${s.merge.prUrl.startsWith("https://") ? `<a href="${esc(s.merge.prUrl)}" rel="noreferrer">${esc(s.merge.prUrl)}</a>` : esc(s.merge.prUrl)} · 머지 커밋 <code>${esc(s.merge.mergeCommit.slice(0, 12))}</code></p>`
            : `${failureBox(`머지하지 못했습니다: ${s.merge.reason}`)}${s.actions.retry ? shareForm(s, "retry", `<div class="row"><button>다시 하기</button></div>`) : `<p class="muted">${say("PL이 다시 하면 이어집니다.")}</p>`}`;
      end = `<p>수락됨${commit}</p>${merge}`;
    }
    const record = [
      s.approval ? `<li>계획 승인: PL ${esc(v.pl.name)}${esc(fromMac(s.approval.mac))} · ${esc(teamTime(s.approval.at))}</li>` : "",
      s.verdict ? `<li>최종 리뷰 판단: ${esc(KIND_LABEL[s.verdict.verdict])} · PL ${esc(v.pl.name)}${esc(fromMac(s.verdict.mac))} · ${esc(teamTime(s.verdict.at))}</li>` : "",
    ].join("");
    // A finished share folds its conversation; the box keeps its head and result.
    const body = `${msgs}${planDoc}${reviewDoc}`;
    const shown = s.stage === "accepted" || s.stage === "cancelled" ? (s.messages.length || s.plan || s.review ? `<details><summary>kit 대화 보기</summary>${body}</details>` : "") : body;
    return `<li class="kitshare${asks ? " asks" : ""}">${head}${shareTracker(s)}${shown}${shareNow(s)}${forms.join("")}${end}${record ? `<ul class="muted">${record}</ul>` : ""}</li>`;
  };
  const shares = v.shares.length
    ? `<section aria-labelledby="shares"><h2 id="shares">레포별 진행</h2><ol class="kitshares">${v.shares.map(shareBox).join("")}</ol></section>`
    : "";

  // What was typed and could not go back in its box (the box is gone now): said under the notice, to copy.
  const unsent = [kept.answer, kept.note].find((t) => t !== undefined && t.trim() !== "");
  const notice = o.changed
    ? `<section role="status"><p>${say(KIT_CHANGED, true)}</p>${!placed && unsent ? `<p>보내지 못한 글</p>${verbatim(unsent)}` : ""}</section>`
    : "";
  const cancel = v.actions.cancel
    ? `<details class="other"><summary>이 기획 그만두기</summary>${planForm("cancel", `<p>${say(CANCEL)}</p><label><input type="checkbox" name="confirm" value="yes" required> 정말 취소합니다</label><div class="row"><button class="danger">취소</button></div>`)}</details>`
    : "";
  return layout(v.title, me, [
    notice,
    head,
    split,
    shares,
    `<section><h2>처음에 적은 하고 싶은 일</h2><details><summary>펼쳐 보기</summary>${verbatim(v.intent)}</details></section>`,
    `<section class="end">${cancel}<p class="muted">PL ${esc(v.pl.name)} · kit ${esc(v.kit.version)} · ${esc(teamShortDay(v.createdAt))} 시작</p></section>`,
  ].join(""), chrome);
}
