import { fail } from "../cli/project.ts";
import { digest, verifyCandidate } from "../core/candidates.ts";
import type { Candidate } from "../core/candidates.ts";
import { KIT_PLAN_LIMITS, isKitEstimate } from "../hub/kit-plan-protocol.ts";
import type { KitSplitShare } from "../hub/kit-plan-protocol.ts";
import { isBaseBranchName } from "../hub/story-protocol.ts";
import type { CommandResult } from "./command.ts";
import { PlanningInvalid, TEAM_FOLDER, TEAM_REPOS_MAX, closedReport, guardPlanning, validate } from "./planning.ts";
import { assertRoleProfile, loadRoleProfile } from "./role-profiles.ts";
import type { TeamRepoFolder } from "./team-planning.ts";

/**
 * The repo split of a team kit plan (hub-story-runs-on-kit D4): one Office turn, outside the kit, in the read-only
 * planning container over the project's repo snapshots, that names the repos the request needs, in the order their
 * kit sessions run, with one short line each and an estimate of each repo's work in whole minutes
 * (tracker-records-kit-plans T6, H2). The PL confirms or changes it on the Hub.
 */

/** One repo's line: short enough to read at a glance in the split form (the Hub keeps up to 500). */
export const SPLIT_LINE_MAX = 200;
const PLAN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HANGUL = /[ᄀ-ᇿ㄰-㆏가-힣]/u;
const { object, text, list } = validate;

function invalid(detail: string): never {
  throw new PlanningInvalid(detail);
}

type Repo = { folder: string; name: string; baseBranch: string };
type Input = { requestId: string; title: string; request: string; repos: Repo[] };
function seal(input: Input) {
  const data = { version: 1 as const, kind: "repo-split" as const, role: "split" as const, ...structuredClone(input), profile: loadRoleProfile("split") };
  return { ...data, inputDigest: digest(JSON.stringify(data)) };
}
export type RepoSplitPacket = ReturnType<typeof seal>;

function current(packet: RepoSplitPacket): void {
  const { inputDigest, ...data } = packet;
  if (digest(JSON.stringify(data)) !== inputDigest || packet.role !== "split" || packet.kind !== "repo-split")
    invalid("packet: digest or role changed");
  assertRoleProfile("split", packet.profile);
}

/** The packet of a kit plan's repo split, from the leased plan: the plan id stands for the request id. */
export function repoSplitPacket(input: { planId: string; title: string; intent: string; repos: TeamRepoFolder[] }): RepoSplitPacket {
  const { planId, title, intent } = input;
  if (typeof planId !== "string" || !PLAN_ID.test(planId)) invalid("plan: invalid id");
  if (typeof title !== "string" || !title.trim() || title.length > KIT_PLAN_LIMITS.titleMax || /[\x00-\x1f\x7f]/.test(title))
    invalid("plan.title: empty, too long or has control characters");
  if (typeof intent !== "string" || !intent.trim() || Buffer.byteLength(intent) > KIT_PLAN_LIMITS.intentBytes || intent.includes("\0"))
    invalid("plan.intent: empty, too large or contains NUL");
  const folders = new Set<string>();
  const repos = list(
    input.repos,
    "plan.repos",
    (value, at) => {
      const r = value as Partial<TeamRepoFolder>;
      if (typeof r?.folder !== "string" || !TEAM_FOLDER.test(r.folder) || folders.has(r.folder.toLowerCase()))
        invalid(`${at}.folder: not a plain unique folder name`);
      folders.add(r.folder.toLowerCase());
      if (typeof r.baseBranch !== "string" || !isBaseBranchName(r.baseBranch)) invalid(`${at}.baseBranch: not a base branch name`);
      return { folder: r.folder, name: text(r.name, `${at}.name`, 200), baseBranch: r.baseBranch };
    },
    Math.min(TEAM_REPOS_MAX, KIT_PLAN_LIMITS.sharesMax),
  );
  return seal({ requestId: planId, title, request: intent, repos });
}

/** Whether the request is written in Korean: the language the prompt asks the lines to be in follows it. */
const korean = (request: string) => HANGUL.test(request);

export function repoSplitPrompt(packet: RepoSplitPacket, context?: Candidate): string {
  current(packet);
  if (context && !verifyCandidate(context)) fail("CANDIDATE_CHANGED", "Planning context changed.");
  const data = {
    ...packet,
    context: context ? { digest: context.digest, workspace: "/candidate/tree", access: "read", purpose: "repo split" } : null,
    profile: { ...packet.profile, files: packet.profile.files.map(({ path, digest }) => ({ path, digest })) },
  };
  const n = packet.repos.length;
  return [
    ...packet.profile.files.map((f) => f.content),
    [
      "The project's repositories, one readonly snapshot folder each at the tip of its base branch:",
      ...packet.repos.map((r) => `- /candidate/tree/${r.folder}: repository ${r.name} (folder ${r.folder}), base branch ${r.baseBranch}`),
      'Return {version:1,inputDigest,shares:[{repo:"<folder>",text:"<one line>",estimateMinutes:<whole minutes>}]}.',
      "Output limits (Office rejects the whole response if any limit is exceeded):",
      `- shares: 1-${n} items in the order the repositories run; repo is a folder of packet.repos, each at most once.`,
      `- text: one line of at most ${SPLIT_LINE_MAX} characters, no line breaks, tabs or other control characters.`,
      `- estimateMinutes: a whole number from 1 to ${KIT_PLAN_LIMITS.estimateMinutesMax}, your estimate of the working time that repository's share takes, in minutes (240 for 4 hours).`,
      "- Use exactly the keys of the schema; no extra or missing keys.",
      `Each text is written in ${korean(packet.request) ? "Korean, the language of the request" : "the language of the request"}.`,
    ].join("\n"),
    "BEGIN REPO SPLIT TASK DATA\n" + JSON.stringify(data) + "\nEND REPO SPLIT TASK DATA",
  ].join("\n\n");
}

/**
 * A repo split's closed turn: 1..n shares, each a folder of the packet's repos at most once, in the order given (the
 * order the sessions run), with one line of at most SPLIT_LINE_MAX characters and its estimate in whole minutes
 * (absent or null: none). The line's language is asked for, not checked (kit-flow-followups D6): a line in another
 * language than the request reaches the PL as written, who may change it. The folders become the Hub's repo ids. Anything else is PlanningInvalid; a runner that failed before any
 * output is PlanningInvalid of origin `runner`.
 */
export function acceptRepoSplit(
  packet: RepoSplitPacket,
  observation: { closed: boolean; result: CommandResult },
  folders: TeamRepoFolder[],
): KitSplitShare[] {
  return guardPlanning(() => {
    current(packet);
    const value = closedReport(observation, packet.inputDigest, ["inputDigest", "shares"]);
    object(value, ["version", "inputDigest", "shares"], "report");
    const byFolder = new Map(folders.filter((f) => packet.repos.some((r) => r.folder === f.folder)).map((f) => [f.folder, f]));
    const seen = new Set<string>();
    return list(
      value.shares,
      "report.shares",
      (v, at) => {
        // T6: the estimate is asked for; a line without it (or null) is taken without one, never with a guess.
        const keyed = !!v && typeof v === "object" && Object.hasOwn(v, "estimateMinutes");
        const s = object(v, keyed ? ["repo", "text", "estimateMinutes"] : ["repo", "text"], at);
        if (typeof s.repo !== "string" || !byFolder.has(s.repo)) invalid(`${at}.repo: not a folder of packet.repos`);
        if (seen.has(s.repo)) invalid(`${at}.repo: named twice`);
        seen.add(s.repo);
        const share: KitSplitShare = { repoId: byFolder.get(s.repo)!.repoId, text: text(s.text, `${at}.text`, SPLIT_LINE_MAX) };
        if (s.estimateMinutes === undefined || s.estimateMinutes === null) return share;
        if (!isKitEstimate(s.estimateMinutes))
          invalid(`${at}.estimateMinutes: not a whole number of minutes 1-${KIT_PLAN_LIMITS.estimateMinutesMax}`);
        return { ...share, estimateMinutes: s.estimateMinutes };
      },
      packet.repos.length,
    );
  });
}
