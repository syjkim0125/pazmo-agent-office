/**
 * tracker-records-kit-plans T4: the shapes the Hub's record queue and the Offices share. Pure code that imports nothing
 * outside src/hub (types only), so the hub bundle and the Office can both follow it.
 *
 * A kit plan whose PL had 작업 기록 on, on a Hub with a tracker MCP server, at 이대로 시작 has records (E3, E7): one
 * `plan_started` (the Story and one Task per share, or the Tasks under an existing issue, S3), per share one
 * `share_taken` (when an Office takes the share: assignee, start date, estimate, 진행 중, E4) and one `share_merged` (end
 * date, work time, 완료, E5), and one `plan_done` once every share is merged (the Story 완료, E5). A plan without them
 * shows no tracker line. Who records which: the PL's Office the plan's two, the share's executor's Office the share's
 * (tracker-records-kit-plans D11); each through any of that member's links (`kit-record-next`, `kit-record-result`).
 *
 * A record is `pending` until an Office reports it `done` (with the keys), `failed` (with the reason the plan page
 * shows; retried after KIT_RECORD_LIMITS.retryMs while the plan's work goes on, H5) or `skipped` (H4: the member's
 * 작업 기록 is off, or the Hub knows they have no working token, or there is no Story to record under). A share's
 * records wait for the plan's `plan_started` to be done: they change the Task it made.
 */
import type { TrackerSetting, TrackerServerKind } from "./tracker-store.ts";

export type KitRecordKind = "plan_started" | "share_taken" | "share_merged" | "plan_done";
export type KitRecordState = "pending" | "done" | "failed" | "skipped";
/**
 * Why a record was skipped. `records_off` and `no_token` are H4 (the E7 sentence); `no_story`: the plan's own record was
 * skipped, so there is no Task to change.
 */
export type KitRecordSkip = "records_off" | "no_token" | "no_story";

/** A share as the plan's start record names it; `estimateMinutes` is T6's (null until then). */
export type TrackerShareInput = { shareId: string; repo: string; estimateMinutes?: number | null };
/** The events an Office records (T3's `TrackerEvent` without the token check). Dates are the team's days (H3). */
export type TrackerRecordEvent =
  | {
      kind: "plan_started";
      planId: string;
      title: string;
      intent: string;
      shares: TrackerShareInput[];
      /** S3, E6 (T8): the Tasks go under this issue and no Story is made. */
      existingIssue?: string | null;
      /** Keys an earlier run already made for this plan: they are reused, never made again (E9). */
      known?: { story?: string | null; tasks?: Record<string, string> };
    }
  | {
      kind: "share_taken";
      planId: string;
      shareId: string;
      repo: string;
      taskKey: string;
      /** The tracker user to assign; null or absent: the token's own user (whoami). */
      assignee?: string | null;
      startDate: string;
      estimateMinutes?: number | null;
    }
  | {
      kind: "share_merged";
      planId: string;
      shareId: string;
      repo: string;
      taskKey: string;
      endDate: string;
      /** H1 (T7): the run time of the share's kit turns; null until the Office reports it (no work log then). */
      workSeconds: number | null;
    }
  | { kind: "plan_done"; planId: string; storyKey: string };

/** The Hub's tracker MCP server as an Office starts it (TrackerOfficeSettings.server). */
export type KitRecordServer = { kind: TrackerServerKind; ref: string; settings: TrackerSetting[]; tokenName: string | null };
/**
 * One record leased to an Office instance (`holder`): the event, the Hub's server and the plan's project's 기록 안내 글
 * (null when the project has none: the record fails with D9's reason). The lease ends with the result or after
 * KIT_RECORD_LIMITS.leaseMs.
 */
export type KitRecordLease = {
  leaseId: string;
  recordId: string;
  projectId: string;
  event: TrackerRecordEvent;
  server: KitRecordServer;
  guide: string | null;
};
/** What the Office reports: T3's result (`TrackerRecordResult` without whoami's user). */
export type KitRecordResult =
  | { kind: "done"; issues: string[]; story?: string; tasks?: { shareId: string; key: string }[]; skipped?: string[] }
  | { kind: "failed"; code: string; reason: string };

export const KIT_RECORD_LIMITS = {
  /** A record runs at most TRACKER_RECORD_MS (5 min) after pulling the image (up to 10 min): a lease outlives both. */
  leaseMs: 20 * 60_000,
  /** H5: the waits before each retry of a failed record, the last one repeating. */
  retryMs: [2 * 60_000, 4 * 60_000, 8 * 60_000, 15 * 60_000, 30 * 60_000],
  /** H5: how long after its first failure a record is still retried (then the line says it is not tried again). */
  retryForMs: 3 * 24 * 60 * 60_000,
  reasonMax: 300,
  codeMax: 64,
  keyMax: 200,
  issuesMax: 60,
  /** T3 takes a plan's intent up to this many characters. */
  intentMax: 20000,
} as const;

/** How long a failed record waits before its `attempts`-th retry (attempts from 1). */
export const kitRecordRetryAfter = (attempts: number): number =>
  KIT_RECORD_LIMITS.retryMs[Math.min(Math.max(attempts, 1), KIT_RECORD_LIMITS.retryMs.length) - 1];

/** An issue key or id as trackers give them (T3's KEY): Jira `ABC-12`, Linear `ENG-3`, a Notion page id. */
export const TRACKER_KEY = /^[^\s\u0000-\u001f\u007f]{1,200}$/;

/**
 * S3, E6 (T8): the existing issue a new plan attaches to, as the PL types it on the web's 새 Story or gives `team plan
 * start --issue`. Tracker-neutral: letters, digits, `-` and `_` (Jira `EEVEE-77`, Linear `ENG-3`, a bare number, a
 * Notion page id), starting with a letter or digit; never a space, a URL or markup. Within TRACKER_KEY, which the
 * records check it by.
 */
export const EXISTING_ISSUE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/;
export const EXISTING_ISSUE_INVALID = "기존 트래커 이슈는 EEVEE-77처럼 영문자, 숫자, -, _로 100자까지 적거나 비워 두세요.";
/** S3: a plan attaches to an existing issue only when it would have records (its PL has 작업 기록 on, the Hub a server). */
export const EXISTING_ISSUE_OFF =
  "작업 기록이 꺼져 있거나 허브에 트래커 MCP 서버가 없어 기존 트래커 이슈에 붙일 수 없습니다. 작업 기록 연동 페이지에서 작업 기록을 켠 뒤 다시 시작하거나, 기존 트래커 이슈 없이 시작하세요.";
/** The existing issue as given, trimmed: null for none (absent, null or empty), undefined when it is not one. */
export function existingIssueOf(v: unknown): string | null | undefined {
  if (v === undefined || v === null) return null;
  if (typeof v !== "string") return undefined;
  const t = v.trim();
  if (!t) return null;
  return EXISTING_ISSUE.test(t) ? t : undefined;
}

/** easy-tracker-setup E3, E4: the tracker the Hub picked by name, as a member's Mac asks about it. No token is here. */
export type TrackerConnection = { label: string; address: string; tokenPage: string };

/**
 * easy-tracker-setup T3 (E11): one saved project key for the saver's Office to look up in the tracker, read only. `id`
 * names the save (project, key, saver, when, the tracker's address): an answer lands only while that is the save shown.
 * `settings` replace the server's for this run; `guide` says how to look in that tracker.
 */
export type TrackerProjectCheck = { id: string; key: string; settings: TrackerSetting[]; guide: string };
/** What the Office found: the tracker's own name of the project, or that it has none this token can see. */
export type TrackerProjectReport = { id: string; state: "found"; name: string } | { id: string; state: "missing" };
/** A project key an Office takes for a look-up. */
export const TRACKER_PROJECT_KEY = /^[A-Za-z][A-Za-z0-9_]{1,49}$/;
export const TRACKER_PROJECT_NAME_MAX = 150;
/**
 * A project's name as the tracker gave it, which anyone may have typed there: one line, without control, direction or
 * invisible characters, not too long. "" when nothing is left. The page still escapes it.
 */
export function trackerProjectName(raw: string): string {
  const name = [...raw.replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]+/gu, " ").replace(/\s+/g, " ").trim()];
  return name.length > TRACKER_PROJECT_NAME_MAX ? `${name.slice(0, TRACKER_PROJECT_NAME_MAX - 1).join("").trimEnd()}…` : name.join("");
}

/** "은" or "는" after `text`, by how its last letter is read (a final Hangul consonant, a digit), else "는". */
export function kitEun(text: string): string {
  const last = text.trim().at(-1) ?? "";
  const code = last.charCodeAt(0);
  if (code >= 0xac00 && code <= 0xd7a3) return (code - 0xac00) % 28 === 0 ? "는" : "은";
  if (/[0-9]/.test(last)) return "013678".includes(last) ? "은" : "는";
  return "는";
}
/** E7 (H4): a share's record its executor did not make. */
export const kitRecordOffText = (name: string) =>
  `담당 ${name}${kitEun(name)} 작업 기록이 꺼져 있거나 토큰이 없어 담당·날짜·시간을 남기지 않았습니다.`;
/** H4 for the plan's own records: the PL turned 작업 기록 off (or has no working token) before they were made. */
export const kitPlanRecordOffText = (name: string) =>
  `PL ${name}${kitEun(name)} 작업 기록이 꺼져 있거나 토큰이 없어 트래커에 기록하지 않았습니다.`;
export const KIT_RECORD_NO_STORY = "트래커에 이 기획의 Story를 만들지 않아 기록하지 않았습니다.";
/**
 * E8 (H5): a failed record while it is retried, or after KIT_RECORD_LIMITS.retryForMs. The reason a recording run gave
 * may already say the Office tries again: that is said once.
 */
export function kitRecordFailedText(reason: string, retrying: boolean): string {
  const r = reason.trim().replace(/\s*Office가 다시 시도합니다\.?$/, "").replace(/[.。]+$/, "");
  return `기록하지 못했습니다: ${r || "이유를 알 수 없습니다"}. ${retrying ? "Office가 다시 시도합니다." : "더 시도하지 않습니다."}`;
}
/** E5: a work time as the plan page writes it: "1시간 5분", "2시간", "45분" (minutes rounded up). */
export function kitWorkTime(seconds: number): string {
  const total = Math.max(1, Math.ceil(seconds / 60));
  const h = Math.floor(total / 60);
  const m = total % 60;
  return h === 0 ? `${m}분` : m === 0 ? `${h}시간` : `${h}시간 ${m}분`;
}
