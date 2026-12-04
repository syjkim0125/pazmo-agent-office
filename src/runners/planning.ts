import { OfficeError, fail } from "../cli/project.ts";
import { digest, verifyCandidate } from "../core/candidates.ts";
import type { Candidate } from "../core/candidates.ts";
import { workspaceScope } from "../core/workspace.ts";
import { STOP_DETAIL_MAX } from "../core/verification.ts";
import type { ContractInput } from "../core/contracts.ts";
import { PLAN_LIMITS } from "../hub/plan-protocol.ts";
import { LIMITS as STORY_LIMITS, isBaseBranchName } from "../hub/story-protocol.ts";
import type { CommandResult } from "./command.ts";
import { assertRoleProfile, loadRoleProfile } from "./role-profiles.ts";
import { terminalReport } from "./terminal-report.ts";

/** A rejection names the failing field path and rule only. Model-authored
 * text never enters `detail`; the controller may show it and store it. */
const RUNNER_DETAIL_MAX = STOP_DETAIL_MAX;
export class PlanningInvalid extends OfficeError {
  detail: string;
  /** "runner": the role's runner failed before any plan output (auth,
   * transport); "output": the closed response itself was rejected. */
  origin: "runner" | "output";
  constructor(detail: string, origin: "runner" | "output" = "output") {
    super(
      "PLANNING_INVALID",
      "Planning evidence is incomplete, stale or invalid; no work was approved.",
    );
    // A runner failure's words are Office's own (a runner label, the exit, a stop code and its reason, such as the
    // allow commands of refused plugins): room for them. Anything read from a response stays short.
    this.detail = detail.slice(0, origin === "runner" ? RUNNER_DETAIL_MAX : 200);
    this.origin = origin;
  }
}
/** One source for the validators and the prompt, so stated limits cannot drift. */
const LIMITS = {
  title: 120,
  text: 2048,
  items: 16,
  /** One scenario per MUST plus Unchanged and not-shown ones (story-qa). */
  qa: 20,
  questions: 3,
  question: 1000,
  plan: 8192,
  tasks: 8,
  checks: 32,
  argv: 64,
  arg: 8192,
  timeoutMs: 600000,
};
function invalid(detail: string): never {
  throw new PlanningInvalid(detail);
}
/** Runner diagnostics recognized only as a failed turn's sole message. The
 * shown label is Office-authored, so turn text never reaches `detail`. */
const RUNNER_MESSAGES: [RegExp, string][] = [
  [
    /^Failed to refresh OAuth token\b/,
    "OAuth token refresh failed (another CLI process was refreshing; usually transient)",
  ],
  [
    /^(Invalid API key|OAuth token has expired|Please run \/login)\b/,
    "authentication failed (sign the runner in again)",
  ],
  [/^API Error: (429|5\d\d)\b/, "API unavailable or rate limited"],
];
/** A turn that failed before returning anything plan-shaped is a runner
 * failure, not a format rejection: no model response was there to validate. */
function runnerFailure(stdout: unknown): string | null {
  if (typeof stdout !== "string" || Buffer.byteLength(stdout) > 256 * 1024)
    return null;
  let events: { type?: unknown; item?: { type?: unknown; text?: unknown } }[];
  try {
    events = stdout
      .split("\n")
      .filter((line) => line.trim())
      .map((line) => JSON.parse(line));
  } catch {
    return null;
  }
  if (
    !events.some((e) => ["turn.failed", "error"].includes(e?.type as string)) ||
    events.some((e) => e?.type === "turn.completed")
  )
    return null;
  const messages = events
    .filter((e) => e?.type === "item.completed" && e.item?.type === "agent_message")
    .map((e) => e.item!.text);
  const planShaped = (text: unknown) => {
    try {
      const value = JSON.parse(text as string);
      return !!value && typeof value === "object";
    } catch {
      return false;
    }
  };
  if (messages.some(planShaped)) return null;
  const only = messages.length === 1 ? messages[0] : undefined;
  return (
    RUNNER_MESSAGES.find(([pattern]) => typeof only === "string" && pattern.test(only))?.[1] ??
    "turn failed before any plan output"
  );
}
/** Office's own reason for a stop (CommandResult.detail) as one bounded line; the rest of the runner detail
 * ("runner: error=<code>; ") fits beside it. */
const stopReason = (value: unknown) =>
  typeof value === "string" ? value.replace(/[\s\x00-\x1f\x7f]+/g, " ").trim().slice(0, RUNNER_DETAIL_MAX - 60) : "";
const token = (value: unknown) =>
  typeof value === "string" && /^[A-Za-z0-9_.-]{1,40}$/.test(value)
    ? value
    : "reported";
function object(value: unknown, keys: string[], at: string) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    invalid(`${at}: not an object`);
  const actual = Object.keys(value);
  const missing = keys.filter((k) => !actual.includes(k)),
    extra = actual.filter((k) => !keys.includes(k));
  if (missing.length || extra.length) {
    // Unexpected key names are model-authored; show only schema-like names.
    const named = extra.filter((k) => /^[A-Za-z0-9_]{1,32}$/.test(k)),
      other = extra.length - named.length;
    invalid(
      `${at}: ` +
        [
          missing.length ? `missing ${missing.join(",")}` : "",
          extra.length
            ? `unexpected ${[...named, ...(other ? [`${other} other`] : [])].join(",")}`
            : "",
        ]
          .filter(Boolean)
          .join("; "),
    );
  }
  return value as Record<string, unknown>;
}
function text(value: unknown, at: string, max = LIMITS.text): string {
  if (typeof value !== "string") invalid(`${at}: not a string`);
  if (!value.trim()) invalid(`${at}: empty`);
  if (/[\n\r\u2028\u2029]/u.test(value)) invalid(`${at}: line break`);
  if (/[\x00-\x1f\x7f]/u.test(value)) invalid(`${at}: control character`);
  if (value.length > max) invalid(`${at}: too long (${value.length}>${max})`);
  return value;
}
function list<T>(
  value: unknown,
  at: string,
  convert: (item: unknown, at: string) => T,
  max = LIMITS.items,
  min = 1,
): T[] {
  if (!Array.isArray(value)) invalid(`${at}: not a list`);
  if (value.length < min || value.length > max)
    invalid(`${at}: ${value.length} items (allowed ${min}-${max})`);
  return value.map((item, i) => convert(item, `${at}[${i}]`));
}
function refs(value: unknown, count: number, at: string, min = 1, max = LIMITS.items) {
  const result = list(
    value,
    at,
    (n, path) => {
      if (typeof n !== "number" || !Number.isInteger(n))
        invalid(`${path}: not an integer`);
      if (n < 1 || n > count) invalid(`${path}: out of range 1-${count}`);
      return n;
    },
    max,
    min,
  );
  if (new Set(result).size !== result.length)
    invalid(`${at}: duplicate reference`);
  return result;
}
/** The shape validators, for readers of other planning outputs (a team PM or Lead) that must judge alike. */
export const validate = { object, text, list, refs };
export { LIMITS as PLANNING_LIMITS };

/** What a QA scenario checks: MUST numbers, or the Story's Unchanged part, or a place the change must not show. */
export const QA_TARGETS = ["Unchanged", "not shown"] as const;
/** How a QA scenario runs (story-qa): a script, an agent at the running app, or a person. */
export const QA_HOW = ["script", "agent", "person"] as const;

/**
 * A Story as the PM returns it, in the story-qa Story shape (Goal as-is/to-be/unchanged, Decisions, MUST, OUT, QA);
 * `extraKeys` are further keys the object must carry (a team PM's `openBlocking`), read by the caller and left out of
 * the result. Every MUST has a QA scenario, and the QA list has an Unchanged and a not-shown scenario (story-qa).
 */
export function parseStory(value: unknown, extraKeys: readonly string[] = []) {
  const s = object(
    value,
    ["title", "asIs", "toBe", "unchanged", "decisions", "copies", "must", "out", "qa", ...extraKeys],
    "story",
  );
  const title = text(s.title, "story.title", LIMITS.title),
    asIs = text(s.asIs, "story.asIs"),
    toBe = text(s.toBe, "story.toBe"),
    unchanged = text(s.unchanged, "story.unchanged"),
    decisions = list(
      s.decisions,
      "story.decisions",
      (v, at) => {
        const d = object(v, ["fork", "options", "pick", "because"], at);
        return {
          fork: text(d.fork, `${at}.fork`),
          options: list(d.options, `${at}.options`, (o, oAt) => text(o, oAt), 4, 2),
          pick: text(d.pick, `${at}.pick`),
          because: text(d.because, `${at}.because`),
        };
      },
      LIMITS.items,
      0,
    ),
    copies = s.copies === "" ? "" : text(s.copies, "story.copies"),
    must = list(s.must, "story.must", (v, at) => text(v, at)),
    out = list(s.out, "story.out", (v, at) => text(v, at), LIMITS.items, 0),
    qa = list(
      s.qa,
      "story.qa",
      (v, at) => {
        const q = object(v, ["refs", "how", "scenario"], at);
        const targets = list(q.refs, `${at}.refs`, (r, rAt) => text(r, rAt, 16), LIMITS.items);
        if (new Set(targets).size !== targets.length) invalid(`${at}.refs: duplicate reference`);
        const special = targets.filter((r) => (QA_TARGETS as readonly string[]).includes(r));
        if (special.length && targets.length > 1) invalid(`${at}.refs: ${special[0]} stands alone`);
        const refs = special.length ? targets : targets.map((r, i) => {
          const m = /^M([1-9]\d{0,2})$/.exec(r);
          if (!m) invalid(`${at}.refs[${i}]: expected M<n>, Unchanged or not shown`);
          if (Number(m[1]) > must.length) invalid(`${at}.refs[${i}]: out of range M1-M${must.length}`);
          return r;
        });
        if (typeof q.how !== "string" || !(QA_HOW as readonly string[]).includes(q.how))
          invalid(`${at}.how: expected script, agent or person`);
        return {
          refs,
          how: q.how as (typeof QA_HOW)[number],
          scenario: text(q.scenario, `${at}.scenario`),
        };
      },
      LIMITS.qa,
    );
  must.forEach((_, i) => {
    if (!qa.some((q) => qaMust(q).includes(i + 1)))
      invalid(`story.must[${i}]: not covered by qa (M${i + 1})`);
  });
  for (const target of QA_TARGETS)
    if (!qa.some((q) => q.refs[0] === target)) invalid(`story.qa: no ${target} scenario`);
  return { title, asIs, toBe, unchanged, decisions, copies, must, out, qa };
}
type Story = ReturnType<typeof parseStory>;
/** The MUST numbers a QA scenario checks: from its `refs` (none for Unchanged or not shown), or its own `must` where a
 * caller built the scenario from numbers (`team/upload.ts`). The parsed Story keeps only `refs`, so it parses again. */
export function qaMust(q: { refs?: readonly string[]; must?: readonly number[] }): readonly number[] {
  return q.must ?? (q.refs ?? []).flatMap((r) => (/^M\d+$/.test(r) ? [Number(r.slice(1))] : []));
}
export type PlanningStory = Story;
type Question = { id: string; text: string; reason: string };
type Dialogue = {
  questions: Question[];
  answers: { id: string; answer: string }[];
};
export type PlanningDialogue = Dialogue;
/** A team plan's repos (one snapshot folder each) and the PL's rewrite note or the reason the last split was refused. */
type Team = {
  version: 1;
  repos: { folder: string; baseBranch: string }[];
  rewrite: { previous: string; note: string } | null;
  retry: string | null;
};
type Input = {
  requestId: string;
  request: string;
  risk: "normal" | "high";
  role: "pm" | "lead";
  dialogue: Dialogue[];
  story: Story | null;
  team?: Team;
};
function seal(input: Input) {
  const data = {
    version: 1 as const,
    ...structuredClone(input),
    profile: loadRoleProfile(input.role),
  };
  return { ...data, inputDigest: digest(JSON.stringify(data)) };
}
export type PlanningPacket = ReturnType<typeof seal>;
function current(packet: PlanningPacket) {
  const { inputDigest, ...data } = packet;
  if (
    digest(JSON.stringify(data)) !== inputDigest ||
    !["pm", "lead"].includes(packet.role)
  )
    invalid("packet: digest or role changed");
  assertRoleProfile(packet.role, packet.profile);
}
export function beginPlanning(
  requestId: string,
  request: string,
  risk: "normal" | "high",
): PlanningPacket {
  if (!/^[a-f0-9-]{36}$/.test(requestId) || !["normal", "high"].includes(risk))
    invalid("request: invalid id or risk");
  if (
    typeof request !== "string" ||
    !request.trim() ||
    Buffer.byteLength(request) > 16384 ||
    request.includes("\0")
  )
    invalid("request: empty, too large or contains NUL");
  return seal({
    requestId,
    request,
    risk,
    role: "pm",
    dialogue: [],
    story: null,
  });
}
/** A repo's folder in a team plan's snapshot: a plain name that is also safe as one path part. */
export const TEAM_FOLDER = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
/** The most repos one team plan reads. */
export const TEAM_REPOS_MAX = 20;
const PLAN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Whitespace and control characters folded to single spaces, trimmed: a PL's free text (answers, notes) as the one
 * line a model field allows. The Hub keeps the original. */
export function oneLine(value: string): string {
  return value.replace(/[\s\x00-\x1f\x7f]+/gu, " ").trim();
}

/** The packet of a team plan's PM or Lead turn, sealed like a single-Office packet: the plan id stands for the
 * request id and the PL's text for the request, and `team` adds the repos and the rewrite note or retry reason. */
export function teamPlanningPacket(input: {
  planId: string;
  intent: string;
  risk: "normal" | "high";
  role: "pm" | "lead";
  repos: { folder: string; baseBranch: string }[];
  dialogue: PlanningDialogue[];
  story: PlanningStory | null;
  rewrite: { previous: string; note: string } | null;
  retry: string | null;
}): PlanningPacket {
  const { planId, intent, risk, role } = input;
  if (typeof planId !== "string" || !PLAN_ID.test(planId)) invalid("plan: invalid id");
  if (!["normal", "high"].includes(risk) || !["pm", "lead"].includes(role))
    invalid("plan: invalid risk or role");
  if (
    typeof intent !== "string" ||
    !intent.trim() ||
    Buffer.byteLength(intent) > PLAN_LIMITS.intentBytes ||
    intent.includes("\0")
  )
    invalid("plan.intent: empty, too large or contains NUL");
  const folders = new Set<string>();
  const repos = list(
    input.repos,
    "plan.repos",
    (value, at) => {
      const r = object(value, ["folder", "baseBranch"], at);
      if (typeof r.folder !== "string" || !TEAM_FOLDER.test(r.folder) || folders.has(r.folder.toLowerCase()))
        invalid(`${at}.folder: not a plain unique folder name`);
      folders.add(r.folder.toLowerCase());
      if (typeof r.baseBranch !== "string" || !isBaseBranchName(r.baseBranch))
        invalid(`${at}.baseBranch: not a base branch name`);
      return { folder: r.folder, baseBranch: r.baseBranch };
    },
    TEAM_REPOS_MAX,
  );
  const line = (value: unknown, at: string, max: number) =>
    text(typeof value === "string" ? oneLine(value) : value, at, max);
  const dialogue = list(
    input.dialogue,
    "plan.dialogue",
    (value, at) => {
      const round = object(value, ["questions", "answers"], at);
      return {
        questions: list(
          round.questions,
          `${at}.questions`,
          (q, path) => {
            const v = object(q, ["id", "text", "reason"], path);
            return {
              id: text(v.id, `${path}.id`, 16),
              text: text(v.text, `${path}.text`, LIMITS.question),
              reason: text(v.reason, `${path}.reason`, LIMITS.question),
            };
          },
          PLAN_LIMITS.questionsPerRound,
        ),
        answers: list(
          round.answers,
          `${at}.answers`,
          (a, path) => {
            const v = object(a, ["id", "answer"], path);
            return { id: text(v.id, `${path}.id`, 16), answer: line(v.answer, `${path}.answer`, PLAN_LIMITS.answerMax) };
          },
          PLAN_LIMITS.questionsPerRound,
        ),
      };
    },
    PLAN_LIMITS.roundsMax,
    0,
  );
  let rewrite: Team["rewrite"] = null;
  if (input.rewrite != null) {
    const r = object(input.rewrite, ["previous", "note"], "plan.rewrite");
    if (typeof r.previous !== "string" || !r.previous.trim() || Buffer.byteLength(r.previous) > PLAN_LIMITS.draftBytes)
      invalid("plan.rewrite.previous: empty or too large");
    rewrite = { previous: r.previous, note: line(r.note, "plan.rewrite.note", PLAN_LIMITS.noteMax) };
  }
  const retry = input.retry == null ? null : line(input.retry, "plan.retry", PLAN_LIMITS.failureMax);
  const story = input.story == null ? null : parseStory(input.story);
  if (role === "lead" && !story) invalid("packet: story missing");
  return seal({
    requestId: planId,
    request: intent,
    risk,
    role,
    dialogue,
    story,
    team: { version: 1, repos, rewrite, retry },
  });
}

const environment = {
  workspace: "/candidate/tree",
  access: "read-only",
  gitMetadata: false,
  availableCommands: ["node", "/bin/sh"],
  network: "none",
  dependencies:
    "Only selected snapshot files; no installation or implicit global packages.",
  workspaceSelection: {
    rule: "include selects the complete allowed tree. Every exclude must be strictly inside an included directory; paths outside include are already unavailable. For a single file, use an empty exclude list. Do not list unrelated source, docs or package files as exclusions.",
    singleFileExample: { include: ["README_ko.md"], exclude: [] },
  },
  evidenceBoundary:
    "Office checks the selected file manifest and supplies the baseline diff to Reviewer. Candidate checks have no .git or baseline checkout. Use available commands only: no git, rg, bash assumption, installs, or negated pipelines hiding failures. Deterministic checks cannot prove semantic correctness; Reviewer must assess wording and requirement contradictions. Do not ban required links or keywords appearing in negative warnings. Check JavaScript and regex escaping before proposing node -e commands.",
};
/** A team Task has no workspace selection: its checks run at the root of its own repo. */
function teamEnvironment(base: typeof environment) {
  const { workspaceSelection: _, ...rest } = base;
  return { ...rest, workspace: "/candidate/tree/<folder>: the root of the task's own repository" };
}

/** What a team plan's PM or Lead must know beyond its role profile: the repo folders and their base branches, and
 * the team output (PM `openBlocking`; Lead `repo`, `files`, `after`, `storyVerify`). */
function teamBlock(team: Team, role: "pm" | "lead"): string {
  const lines = [
    "Team planning: this plan belongs to a team project with several repositories. Where this block and the role profile differ, follow this block.",
    "The readonly snapshot has one folder per project repository, each at the tip of that repository's base branch:",
    ...team.repos.map((r) => `- /candidate/tree/${r.folder}: repository folder ${r.folder}, base branch ${r.baseBranch}`),
    "Each folder is a separate repository. A task changes exactly one of them, and its checks run later at the root of that repository, which is /candidate/tree/<folder> in this snapshot.",
  ];
  if (role === "pm")
    lines.push(
      `Office allows at most ${PLAN_LIMITS.roundsMax} question rounds per plan (not three); after that the plan fails, so ask only what changes the Story.`,
      'When ready, return {version:1,inputDigest,status:"ready",story:{title,asIs,toBe,unchanged,decisions,copies,must,out,qa,openBlocking:[{text,reason}]}}: the PM story schema plus openBlocking.',
      `openBlocking lists 0-${PLAN_LIMITS.questionsPerRound} decisions the PL must make before approving the Story (G1) because the Story cannot be right without them: text is the decision needed, reason why it blocks. Use [] when nothing blocks. Office asks the PL these as questions; never write OPEN BLOCKING lines yourself.`,
      "Write each question and each openBlocking item for the PL to read on a web page: text states the decision in one or two short sentences and ends with the question itself; background, what you found and what depends on the answer go in reason, not in text; when the PL chooses among options, write them in text as (a) …, (b) …; do not repeat earlier questions or answers at length.",
      "packet.team.rewrite, when not null, is the PL's request to rewrite the draft: previous is the draft the PL saw and note is what to change. Change what the note asks and keep the rest.",
    );
  else
    lines.push(
      'Return {version:1,inputDigest,plan,tasks:[{title,outcome,scope,constraints,must:[1],verify:[1],checks:[{id:"Q1",argv:["node","--test"],timeoutMs:30000}],"repo":"<folder>","files":["src/a.ts"],"after":[]}],"storyVerify":[{"repo":"<folder>","checks":[{id:"Q1",argv:["node","--test"],timeoutMs:30000}]}]}. There is no workspace key.',
      '"repo" is one folder name of packet.team.repos: the only repository the task changes.',
      '"files" lists the files the task creates or changes, relative to that repository\'s root: no folder prefix, no leading /, no "..". A path ending in / names a folder.',
      '"after" lists the one-based numbers (in tasks order) of the tasks that must be merged before this one, [] when none. A task never names itself and the order has no cycle.',
      "Two tasks in the same repository that change the same file must be ordered: one reaches the other through after.",
      '"storyVerify" gives, for each repository the Story\'s QA scenarios run in, the checks that run at that repository\'s root once every task is merged: at least one entry, at most one per repository.',
      "Before returning tasks, run readonly commands in /candidate/tree/<folder> to confirm the paths, existing tests and baseline behavior your files and checks rely on.",
      ...(team.retry
        ? [`The previous split was refused for this reason: ${team.retry}`, "Return a whole new split that fixes it."]
        : []),
    );
  return lines.join("\n");
}

export function planningPrompt(
  packet: PlanningPacket,
  context?: Candidate,
): string {
  current(packet);
  if (context && !verifyCandidate(context))
    fail("CANDIDATE_CHANGED", "Planning context changed.");
  const data = {
    ...packet,
    context: context
      ? {
          digest: context.digest,
          workspace: "/candidate/tree",
          access: "read",
          purpose: "proposal",
        }
      : null,
    verificationEnvironment: packet.team ? teamEnvironment(environment) : environment,
    procedure: {
      mode: "direct",
      skillStatus: "not-qualified",
      reason:
        "Office has not installed and qualified CE/Superpowers in this worker. Use the supplied bounded proposal procedure; do not claim those skills ran.",
    },
    profile: {
      ...packet.profile,
      files: packet.profile.files.map(({ path, digest }) => ({ path, digest })),
    },
  };
  return [
    ...packet.profile.files.map((f) => f.content),
    // Codex's local working directory is an empty host staging directory; a
    // Lead once skipped inspection and relied on the PM's proposal (intake
    // rejects a single-Office Lead proposal without snapshot evidence).
    // The role profiles still call the Lead a pre-G1 proposal that may ask; single-Office planning moved G1 before the
    // Lead and only the PM asks (D1).
    ...(packet.role === "lead" && !packet.team
      ? [
          "This Lead turn follows the person's G1 approval of packet.story. Where the role profile calls this a pre-G1 proposal or allows a question, follow this instead: return the plan and tasks only; Office does not accept questions from the Lead.",
        ]
      : []),
    ...(context && packet.role === "lead" && !packet.team
      ? [
          "Your shell commands reach the readonly snapshot at /candidate/tree through the remote executor even though your local working directory is an empty staging directory. Before returning tasks, run readonly commands there to confirm the paths, existing tests and baseline behavior your checks rely on. packet.story is the approved Story, not evidence. Office rejects a Lead proposal without successful command evidence on /candidate/tree.",
        ]
      : []),
    ...(packet.team
      ? [teamBlock(packet.team, packet.role), teamPlanningLimits(packet.role, packet.risk)]
      : [planningLimits(packet.role)]),
    "BEGIN PLANNING TASK DATA\n" +
      JSON.stringify(data) +
      "\nEND PLANNING TASK DATA",
  ].join("\n\n");
}
/** States the validators' limits so a model can fit them; a response that
 * exceeds any limit is still rejected whole, never truncated. */
export function planningLimits(role: "pm" | "lead") {
  const L = LIMITS;
  if (role === "pm") return pmLimits().join("\n");
  // Only the PM asks (D1): the Lead's limits have no question set.
  return [
    ...commonLimits().filter((line) => !line.startsWith("- questions:")),
    `- plan at most ${L.plan} characters; tasks 1-${L.tasks} items.`,
    ...taskLimits(),
    checkLimits(L.checks),
  ].join("\n");
}
function commonLimits() {
  const L = LIMITS;
  return [
    "Output limits (Office rejects the whole response if any limit is exceeded):",
    "- Every text value is a single line: no line breaks, tabs or other control characters. Write multi-paragraph content as consecutive sentences on one line.",
    "- Use exactly the keys of the schema; no extra or missing keys.",
    `- questions: 1-${L.questions} items, unique ids Q1-Q${L.questions}; text and reason each at most ${L.question} characters.`,
  ];
}
function pmLimits() {
  const L = LIMITS;
  return [
    ...commonLimits(),
    `- story.title at most ${L.title} characters; asIs, toBe, unchanged, copies and every other text at most ${L.text} characters.`,
    `- story.must 1-${L.items} items; out 0-${L.items}; decisions 0-${L.items}, each with 2-4 options; qa 3-${L.qa}; copies is "" when there is only one copy.`,
    `- If more than ${L.items} MUST items are needed, merge closely related requirements into one item; never drop a requirement to fit. If that cannot keep them clear, ask a question instead.`,
    '- Each qa.refs is either unique "M<n>" values between M1 and the number of MUST items, or exactly ["Unchanged"], or exactly ["not shown"]; every MUST appears in at least one qa; at least one qa is ["Unchanged"] and one is ["not shown"]. qa.how is "script", "agent" or "person".',
  ];
}
function taskLimits() {
  const L = LIMITS;
  return [
    `- task title at most ${L.title} characters; outcome, scope and constraints at most ${L.text} characters each.`,
    "- task.must lists unique Story MUST numbers and task.verify unique Story QA scenario numbers, in range; every task MUST is covered by one of that task's QA scenarios; across tasks every Story MUST and QA scenario is covered.",
  ];
}
function checkLimits(max: number) {
  const L = LIMITS;
  return `- checks 1-${max} per task; each id is Q<n> from that task's verify (QA numbers) and every task verify has a check; argv 1-${L.argv} strings of at most ${L.arg} characters with a non-empty argv[0]; timeoutMs an integer 1-${L.timeoutMs}.`;
}
/** The limits of a team plan's PM or Lead output: the single-Office rules plus `openBlocking` for the PM, and for
 * the Lead the Hub's caps (20 work tasks, 8 checks, 50 files) with `repo`, `after` and `storyVerify`. A high-risk
 * Lead is also told the byte limit of the design its split becomes for the PL's G3. */
export function teamPlanningLimits(role: "pm" | "lead", risk: "normal" | "high" = "normal"): string {
  const S = STORY_LIMITS;
  if (role === "pm")
    return [
      ...pmLimits(),
      `- story.openBlocking 0-${PLAN_LIMITS.questionsPerRound} items of {text, reason}; text and reason each at most ${PLAN_LIMITS.questionTextMax} characters.`,
    ].join("\n");
  return [
    ...commonLimits(),
    `- plan at most ${LIMITS.plan} characters; tasks 1-${PLAN_LIMITS.workTasksMax} items.`,
    ...taskLimits(),
    checkLimits(S.checksPerList),
    `- repo is one folder of packet.team.repos; files 1-${S.filesPerTask} unique paths of at most ${S.filePathMax} characters each; after lists unique task numbers between 1 and the number of tasks, never the task's own.`,
    `- Office writes each task's outcome, scope and constraints (with the M/V numbers it covers) into one Hub spec of at most ${S.taskSpecBytes} UTF-8 bytes; a Korean character takes 3 bytes, so keep the three short.`,
    `- storyVerify 1 entry per repository at most, at least 1 entry; checks 1-${S.checksPerList} per entry with the argv and timeoutMs rules above, each id Q<n> of a Story QA scenario it checks.`,
    ...(risk === "high"
      ? [
          `- risk is high: before anything is published, Office shows the PL a design for approval (G3): your plan, then one line per task with its number, repository folder, title and the tasks it comes after. The whole design must fit in ${PLAN_LIMITS.designBytes} UTF-8 bytes; a Korean character takes 3 bytes, so keep plan to about 2500 Korean characters and task titles short.`,
        ]
      : []),
  ].join("\n");
}
type Questions = {
  kind: "questions";
  inputDigest: string;
  questions: Question[];
};
type Proposal = {
  kind: "proposal";
  inputDigest: string;
  files: Record<string, string>;
  contracts: ContractInput[];
};
type PlanningResult =
  | Questions
  | { kind: "lead"; packet: PlanningPacket }
  | Proposal;

export function answerPlanning(
  packet: PlanningPacket,
  questions: Questions,
  raw: unknown,
): PlanningPacket {
  current(packet);
  if (
    packet.role !== "pm" ||
    questions.kind !== "questions" ||
    questions.inputDigest !== packet.inputDigest ||
    packet.dialogue.length >= 3
  )
    invalid("answers: no current question set");
  const answers = list(
    raw,
    "answers",
    (v, at) => {
      const a = object(v, ["id", "answer"], at);
      return { id: text(a.id, `${at}.id`, 16), answer: text(a.answer, `${at}.answer`, 4096) };
    },
    3,
  );
  if (
    answers.length !== questions.questions.length ||
    new Set(answers.map((a) => a.id)).size !== answers.length ||
    questions.questions.some((q) => !answers.some((a) => a.id === q.id))
  )
    invalid("answers: do not match questions");
  return seal({
    requestId: packet.requestId,
    request: packet.request,
    risk: packet.risk,
    role: packet.role,
    story: null,
    dialogue: [...packet.dialogue, { questions: questions.questions, answers }],
  });
}

/** Runs `check` so that it fails only with PlanningInvalid, or with an error `pass` lets through. Other validators'
 * messages are not vetted for display; only their code is kept. */
export function guardPlanning<T>(check: () => T, pass: (error: unknown) => boolean = () => false): T {
  try {
    return check();
  } catch (error) {
    if (error instanceof PlanningInvalid || pass(error)) throw error;
    return invalid(
      `unexpected ${error instanceof OfficeError ? token(error.code) : "validation error"}`,
    );
  }
}

/** The closed turn's one terminal report for this exact packet: closed, in time, the runner did not fail, exit 0,
 * version 1 and the packet's input digest. What the report says is the caller's to read. */
export function reportOf(
  packet: PlanningPacket,
  observation: { closed: boolean; result: CommandResult },
  markers: string[],
): Record<string, unknown> {
  return guardPlanning(() => {
    current(packet);
    return closedReport(observation, packet.inputDigest, markers);
  });
}

/** `reportOf` for any sealed packet the caller has checked itself (a repo split's): the closed turn's one terminal
 * report with version 1 and `inputDigest`, or PlanningInvalid. The caller runs it inside `guardPlanning`. */
export function closedReport(
  observation: { closed: boolean; result: CommandResult },
  inputDigest: string,
  markers: string[],
): Record<string, unknown> {
  const r = observation.result;
  if (!observation.closed) invalid("process not closed");
  if (r.timedOut) invalid("timed out");
  const exit =
    `exitCode=${typeof r.exitCode === "number" ? r.exitCode : "null"}` +
    (r.signal ? `; signal=${token(r.signal)}` : "");
  const runner = runnerFailure(r.stdout);
  // A turn the controller stopped itself (a refused init, a hook) has an emptied output and its reason in `error`,
  // an Office-authored code: name it, or the person sees only "turn failed".
  // With Office's own reason for the stop (a refused plugin: which, why, how to allow it), that reason is what
  // the person needs, so it comes right after the code and the exit is left out to keep it within the limit.
  if (runner && r.error && stopReason(r.detail))
    throw new PlanningInvalid(`runner: error=${token(r.error)}; ${stopReason(r.detail)}`, "runner");
  if (runner) throw new PlanningInvalid(`runner: ${runner}; ${exit}${r.error ? `; error=${token(r.error)}` : ""}`, "runner");
  // A run refused before any turn output (a spawn failure, a pinned binary, codex personal instructions) has no
  // runner events: keep its code (the words after it may hold the person's paths) and Office's reason, if any.
  const code = r.error ? `; error=${token(r.error.split(":")[0])}` : "";
  const why = r.error && stopReason(r.detail) ? `; ${stopReason(r.detail)}` : "";
  if (r.exitCode !== 0 || r.signal) invalid(`${exit}${code}${why}`);
  if (r.error) invalid(`error=${token(r.error.split(":")[0])}${why}`);
  const raw = terminalReport(r.stdout, markers);
  if (!raw)
    invalid(
      `terminal report missing (stdout ${Buffer.byteLength(r.stdout ?? "")} bytes)`,
    );
  if (typeof raw !== "object" || Array.isArray(raw))
    invalid("report: not an object");
  const value = raw as Record<string, unknown>;
  if (value.version !== 1) invalid("report.version: expected 1");
  if (value.inputDigest !== inputDigest)
    invalid("report.inputDigest: mismatch");
  return value;
}

/** A report's `questions`: 1-3 of {id, text, reason} with unique ids Q1-Q3. */
export function questionsOf(value: unknown): Question[] {
  const questions = list(
    value,
    "report.questions",
    (v, at) => {
      const q = object(v, ["id", "text", "reason"], at);
      if (typeof q.id !== "string" || !/^Q[1-3]$/.test(q.id))
        invalid(`${at}.id: expected Q1-Q3`);
      return {
        id: q.id,
        text: text(q.text, `${at}.text`, LIMITS.question),
        reason: text(q.reason, `${at}.reason`, LIMITS.question),
      };
    },
    LIMITS.questions,
  );
  if (new Set(questions.map((q) => q.id)).size !== questions.length)
    invalid("report.questions: duplicate id");
  return questions;
}

/** One verification check whose id is Q<n> for one of `verify` (Story QA scenario numbers): what a `task`'s or the
 * `Story`'s own check list may hold. */
export function checkOf(value: unknown, verify: number[], at: string, owner: "task" | "Story" = "task") {
  const c = object(value, ["id", "argv", "timeoutMs"], at);
  const id = text(c.id, `${at}.id`, 16);
  if (!verify.some((v) => id === `Q${v}`))
    invalid(`${at}.id: not a ${owner} QA id`);
  const argv = list(
    c.argv,
    `${at}.argv`,
    (arg, argAt) => {
      if (
        typeof arg !== "string" ||
        arg.length > LIMITS.arg ||
        arg.includes("\0")
      )
        invalid(`${argAt}: invalid argument`);
      return arg;
    },
    LIMITS.argv,
  );
  if (!argv[0]) invalid(`${at}.argv: empty command`);
  if (
    typeof c.timeoutMs !== "number" ||
    !Number.isInteger(c.timeoutMs) ||
    c.timeoutMs < 1 ||
    c.timeoutMs > LIMITS.timeoutMs
  )
    invalid(`${at}.timeoutMs: expected integer 1-${LIMITS.timeoutMs}`);
  return { id, argv, timeoutMs: c.timeoutMs };
}

/** A task's checks: 1-`max` checks of the task's own QA numbers, and every one of those numbers has a check. */
export function checksOf(value: unknown, verify: number[], at: string, max: number) {
  const checks = list(value, at, (v, path) => checkOf(v, verify, path), max);
  for (const v of verify)
    if (!checks.some((c) => c.id === `Q${v}`)) invalid(`${at}: Q${v} has no check`);
  return checks;
}

/** P5: each task's MUST numbers are covered by that task's own QA scenarios (`verify`, Story QA numbers), and across
 * the tasks every Story MUST and every QA scenario is covered. `at` names the task list. */
export function coverageOf(
  story: Pick<Story, "must" | "qa">,
  tasks: { must: number[]; verify: number[] }[],
  at: string,
): void {
  tasks.forEach((t, i) => {
    for (const m of t.must)
      if (!t.verify.some((v) => qaMust(story.qa[v - 1]).includes(m)))
        invalid(`${at}[${i}].must: M${m} not covered by task qa`);
  });
  story.must.forEach((_, i) => {
    if (!tasks.some((t) => t.must.includes(i + 1)))
      invalid(`${at}: M${i + 1} not covered`);
  });
  story.qa.forEach((_, i) => {
    if (!tasks.some((t) => t.verify.includes(i + 1)))
      invalid(`${at}: Q${i + 1} not covered`);
  });
}

/** Whether a Lead turn grounded its proposal in the readonly snapshot: a completed, successful shell command or Office
 * bridge file read on /candidate/tree in this turn (2026-10-06 user decision), never a model's or the PM's claim. */
export function inspectedSnapshot(stdout: string): boolean {
  return stdout.split("\n").some((line) => {
    try {
      const { type, item } = JSON.parse(line);
      return (
        type === "item.completed" &&
        ((item?.type === "command_execution" &&
          item.exit_code === 0 &&
          typeof item.command === "string" &&
          item.command.includes("/candidate/tree")) ||
          (item?.type === "file_read" &&
            item.status === "completed" &&
            typeof item.path === "string" &&
            (item.path === "/candidate/tree" || item.path.startsWith("/candidate/tree/"))))
      );
    } catch {
      return false;
    }
  });
}

/** Controller-internal: a closed model turn proposes documents, never approves or executes them. */
export function acceptPlanning(
  packet: PlanningPacket,
  observation: { closed: boolean; result: CommandResult },
): PlanningResult {
  return guardPlanning(() => {
    const value = reportOf(packet, observation, ["inputDigest", "status", "tasks"]);
    if (value.status === "questions" && packet.role === "pm") {
      object(value, ["version", "inputDigest", "status", "questions"], "report");
      if (packet.dialogue.length >= 3)
        invalid("report: question rounds exhausted");
      return {
        kind: "questions",
        inputDigest: packet.inputDigest,
        questions: questionsOf(value.questions),
      };
    }
    if (packet.role === "pm") {
      object(value, ["version", "inputDigest", "status", "story"], "report");
      if (value.status !== "ready") invalid("report.status: expected ready");
      const story = parseStory(value.story);
      return {
        kind: "lead",
        packet: seal({
          requestId: packet.requestId,
          request: packet.request,
          risk: packet.risk,
          dialogue: packet.dialogue,
          role: "lead",
          story,
        }),
      };
    }
    object(value, ["version", "inputDigest", "plan", "tasks"], "report");
    if (!packet.story) invalid("packet: story missing");
    return proposal(
      packet,
      packet.story,
      text(value.plan, "report.plan", LIMITS.plan),
      value.tasks,
    );
  });
}

/** One QA line of a Story: `- Q1 [M1, M2] (script). <scenario>`. */
export const qaLine = (q: Story["qa"][number], i: number) => `- Q${i + 1} [${q.refs.join(", ")}] (${q.how}). ${q.scenario}`;

/**
 * The Story draft in the story-qa Story shape (`skills/story-qa/assets/STORY.md` of pazmo-story-to-dev): Goal,
 * Decisions, Human decides (only when `humanDecides` has lines: a team plan's `<question> → <answer>` lines, which
 * Office writes), MUST, OUT, QA, then the progress lines `Status:` and `Owner:` under a rule. The Story hash
 * (`hashStory`) leaves out `Status:` lines, so the approval written there does not change it.
 */
export function renderPlanningStory(story: Story, humanDecides: string[] = []): string {
  const numbered = (values: string[], prefix: string) =>
    values.length ? values.map((v, i) => `- ${prefix}${i + 1}. ${v}`).join("\n") : "- None.";
  const decisions = [
    ...story.decisions.map(
      (d, i) =>
        `- D${i + 1}. ${d.fork}\n  - Options: ${d.options.join(" / ")}\n  - Pick: ${d.pick}, because ${d.because}`,
    ),
    ...(story.copies ? [`- Copies: ${story.copies}`] : []),
  ];
  return [
    `# Story: ${story.title}`,
    "",
    "## Goal",
    `1. As-is: ${story.asIs}`,
    `2. To-be: ${story.toBe}`,
    `3. Unchanged: ${story.unchanged}`,
    "",
    "## Decisions",
    decisions.length ? decisions.join("\n") : "- None.",
    "",
    ...(humanDecides.length ? ["## Human decides", ...humanDecides.map((l) => `- ${l}`), ""] : []),
    "## MUST",
    numbered(story.must, "M"),
    "",
    "## OUT",
    numbered(story.out, "O"),
    "",
    "## QA",
    ...story.qa.map(qaLine),
    "",
    "---",
    "Status: Draft",
    "Owner: Human",
    "",
  ].join("\n");
}

/** QA ids for different MUST sets that share one exact argv cannot tell
 * those requirements apart. Office warns; the human decides at review/G4. */
function overlappingChecks(
  story: Story,
  tasks: { checks: { id: string; argv: string[] }[] }[],
) {
  const groups = new Map<string, Set<string>>();
  for (const t of tasks)
    for (const c of t.checks) {
      const key = JSON.stringify(c.argv);
      groups.set(key, (groups.get(key) ?? new Set()).add(c.id));
    }
  return [...groups].flatMap(([key, set]) => {
    // Check IDs were validated as Q<n> for an existing QA scenario.
    const ids = [...set].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1))),
      musts = ids.map((id) =>
        story.qa[Number(id.slice(1)) - 1].refs.join(","),
      );
    if (new Set(musts).size < 2) return [];
    // JSON keeps model-authored arguments on one line; bound the rendered length.
    const command = key.length > 160 ? key.slice(0, 157) + "..." : key;
    return [{ ids, musts, command }];
  });
}

function proposal(
  packet: PlanningPacket,
  story: Story,
  plan: string,
  raw: unknown,
): Proposal {
  const tasks = list(
    raw,
    "report.tasks",
    (v, at) => {
      const t = object(
        v,
        ["title", "outcome", "scope", "constraints", "must", "verify", "checks", "workspace"],
        at,
      );
      const must = refs(t.must, story.must.length, `${at}.must`),
        verify = refs(t.verify, story.qa.length, `${at}.verify`);
      const checks = checksOf(t.checks, verify, `${at}.checks`, LIMITS.checks);
      let workspace: ReturnType<typeof workspaceScope>;
      try {
        workspace = workspaceScope(t.workspace);
      } catch (error) {
        invalid(
          `${at}.workspace: ${error instanceof OfficeError ? token(error.code) : "invalid"}`,
        );
      }
      return {
        title: text(t.title, `${at}.title`, LIMITS.title),
        outcome: text(t.outcome, `${at}.outcome`),
        scope: text(t.scope, `${at}.scope`),
        constraints: text(t.constraints, `${at}.constraints`),
        must,
        verify,
        checks,
        workspace,
      };
    },
    LIMITS.tasks,
  );
  coverageOf(story, tasks, "report.tasks");
  const overlaps = overlappingChecks(story, tasks);
  const decisions = overlaps.length
    ? `\n\n## Decisions\n${overlaps
        .map(
          (o, i) =>
            `- D${i + 1}. WARNING: ${o.ids.join(", ")} run the same command ${o.command} but verify different MUST sets (${o.musts.join("; ")}); this check cannot distinguish them. Reviewer and G4 must confirm each MUST separately.`,
        )
        .join("\n")}`
    : "";
  // story.md stays the exact G1-approved text; warnings belong to the Lead plan.
  const files: Record<string, string> = {
    "story.md": renderPlanningStory(story),
    "plan.md": `# Proposed implementation plan\n\nRequest: ${packet.requestId}\nInput digest: ${packet.inputDigest}\n\n${plan}${decisions}\n\nThis is a model proposal. No repository inspection or approval is established by this document.\n`,
  };
  if (packet.risk === "high")
    files["decision.md"] = `# 설계\n\n${plan}\n\nNo execution is authorized by this proposal before the person's G3.\n`;
  const contracts = tasks.map((t, i) => {
    const task = `task-${i + 1}.md`,
      verification = `verify-${i + 1}.json`;
    const warnings = [...new Set(t.checks.map((c) => c.id))].flatMap((id) => {
      const o = overlaps.find((o) => o.ids.includes(id));
      return o
        ? [
            `- WARNING: ${id} shares its command with ${o.ids.filter((x) => x !== id).join(", ")}; see plan.md Decisions.\n`,
          ]
        : [];
    });
    files[task] =
      `# Task: ${t.title}\nReadiness: Implementation-ready\nStory: story.md\nPlan source: plan.md\n\n## Outcome\n${t.outcome}\n\n## Covers — Story M/Q IDs\n- ${t.must.map((m) => "M" + m).join(", ")} / ${t.verify.map((v) => "Q" + v).join(", ")}\n\n## Scope\n- IN: ${t.scope}\n\n## Constraints\n- ${t.constraints}\n\n## Checks\n- Registered checks: ${t.checks.map((c) => c.id).join(", ")}; see ${verification}.\n${warnings.join("")}`;
    files[verification] =
      JSON.stringify(
        { version: 1, checks: t.checks, workspace: t.workspace },
        null,
        2,
      ) + "\n";
    return {
      story: "story.md",
      task,
      verification,
      plan: "plan.md",
      risk: packet.risk,
      decision: packet.risk === "high" ? "decision.md" : null,
    };
  });
  return {
    kind: "proposal",
    inputDigest: packet.inputDigest,
    files,
    contracts,
  };
}
