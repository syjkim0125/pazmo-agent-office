import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join } from "node:path";
import type { Readable } from "node:stream";
import { dataRoot, fail } from "./project.ts";
import { assertOfficeContainer } from "./container.ts";
import { readInputBytes } from "./container-setup.ts";
import { RECORD_MAX, finishRecordPath, runFinish } from "../team/finish.ts";
import { runUpload } from "../team/upload.ts";
import { planRequest, readPlanInput, runPlan } from "../team/kit-plan.ts";
import type { PlanAction, PlanOptions } from "../team/kit-plan.ts";

/**
 * The PL's hub upload and result approval from a Mac whose Office runs in its container (docs/stories/office-in-container.md,
 * H5, T9). The Mac has no Office and no node: its `~/.pazmo/bin/pazmo-office team upload|finish` (src/hub/installer.ts)
 * runs these in the running Office container with `docker exec -i`, and they run `team upload` and `team finish` there
 * on the Office's own data, Mac connection, clones and GitHub login. What lives on the Mac comes in on standard input:
 * the Story and Task files, and the PL's approval record, which stays on the Mac where the PL's claude writes it.
 */

/** Bigger than any Story (32 KB) and Task file the Hub takes. */
const UPLOAD_INPUT_MAX = 8 * 1024 * 1024;
/** A record past RECORD_MAX is still read, so that `team finish` sets it aside over an approval as it does any other. */
const FINISH_INPUT_MAX = 1024 * 1024;
const FROM_MAC = "Mac 터미널의 ~/.pazmo/bin/pazmo-office team upload|finish로 실행하세요.";

/** `<Story byte count>\n<Story><Task file>`, as the Mac command sends them, split again byte for byte. */
export function splitUploadInput(bytes: Buffer): { story: Buffer; tasks: Buffer } {
  const end = bytes.indexOf(0x0a);
  const head = end > 0 && end <= 9 ? bytes.subarray(0, end).toString("latin1") : "";
  const size = /^\d{1,9}$/.test(head) ? Number(head) : -1;
  if (size < 0 || end + 1 + size > bytes.length) fail("ARGUMENT", `Mac에서 넘긴 Story와 Task 파일을 읽지 못했습니다. ${FROM_MAC}`);
  return { story: bytes.subarray(end + 1, end + 1 + size), tasks: bytes.subarray(end + 1 + size) };
}

/**
 * `container upload [--project <name or id>]`: the Story and Task files from the Mac go into a folder of this run's
 * own (700) and `team upload` runs on them as it runs on the PL's Mac; the folder goes when it ends. The Story text is
 * kept byte for byte: the Hub keys a Story by its text.
 */
export async function uploadFromMac(
  input: Buffer,
  o: { project?: string; root?: string; tmp?: string; upload?: typeof runUpload } = {},
): Promise<unknown> {
  const { story, tasks } = splitUploadInput(input);
  const dir = mkdtempSync(join(o.tmp ?? tmpdir(), "pazmo-upload-"));
  try {
    const storyPath = join(dir, "story.md");
    const tasksPath = join(dir, "tasks.json");
    writeFileSync(storyPath, story, { mode: 0o600, flag: "wx" });
    writeFileSync(tasksPath, tasks, { mode: 0o600, flag: "wx" });
    return await (o.upload ?? runUpload)({
      root: o.root ?? dataRoot(),
      story: storyPath,
      tasks: tasksPath,
      ...(o.project !== undefined ? { project: o.project } : {}),
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** `record\n<the record>` when the Mac has the PL's record, `none\n` when it has none. */
export function recordFromInput(bytes: Buffer): Buffer | null {
  if (bytes.equals(Buffer.from("none\n"))) return null;
  const head = Buffer.from("record\n");
  if (bytes.length >= head.length && bytes.subarray(0, head.length).equals(head)) return bytes.subarray(head.length);
  return fail("ARGUMENT", `Mac에서 넘긴 승인 기록을 읽지 못했습니다. ${FROM_MAC}`);
}

type FinishResult = Record<string, unknown> & { status?: unknown; record?: { path: string }; approval?: { recordHash?: unknown } };

/**
 * `container finish --story <N> --record <the Mac's record path>`: `team finish` with the PL's record from the Mac.
 * The record the PL's claude writes is the Mac's (`record`, shown as `record.path`); for this run only it is put where
 * `team finish` reads it, and it is gone from there when the run ends, unless `team finish` set it aside as the record
 * of an approval: so a record the PL deleted on the Mac is gone here too. When the record was taken or set aside,
 * `recordSetAside` names what the Mac's copy becomes beside it, as `team finish` names its own, so that a later round
 * needs a new answer from the PL there too.
 */
export async function finishFromMac(o: {
  story: number;
  record: string;
  given: Buffer | null;
  root?: string;
  finish?: (root: string, story: number) => Promise<unknown>;
  now?: () => number;
}): Promise<unknown> {
  if (!Number.isInteger(o.story) || o.story < 1) return fail("ARGUMENT", "container finish needs --story <Story 번호>.");
  // The Mac's own path is only shown: it is never opened here.
  if (!isAbsolute(o.record) || o.record.length > 1024 || /[\x00-\x1f\x7f]/.test(o.record) || basename(o.record) !== `story-${o.story}-g4.json`)
    fail("ARGUMENT", `--record must be the Mac's story-${o.story}-g4.json, as an absolute path.`);
  const root = o.root ?? dataRoot();
  const path = finishRecordPath(root, o.story);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  if (o.given) {
    const temp = join(dirname(path), `.record.${randomUUID()}.tmp`);
    try {
      writeFileSync(temp, o.given, { mode: 0o600, flag: "wx" });
      renameSync(temp, path);
    } finally {
      rmSync(temp, { force: true });
    }
  } else rmSync(path, { force: true });
  let result: FinishResult;
  try {
    result = (await (o.finish ?? ((r: string, story: number) => runFinish({ root: r, story })))(root, o.story)) as FinishResult;
  } finally {
    rmSync(path, { force: true });
  }
  const out: FinishResult = { ...result };
  if (out.record && typeof out.record === "object") out.record = { ...out.record, path: o.record };
  if (o.given && out.status === "approved") {
    const hash = createHash("sha256").update(o.given).digest("hex");
    const big = o.given.length > RECORD_MAX;
    // An approval this run posted is this record's; one the Hub had already is this record's only by its hash.
    const kind = !out.approval || (!big && out.approval.recordHash === hash) ? "approved" : "superseded";
    out.recordSetAside = `story-${o.story}-g4.${big ? `big-${(o.now ?? Date.now)()}` : hash.slice(0, 12)}.${kind}.json`;
  }
  return out;
}

/**
 * `container plan <action>` (mac-upload-starts-kit-plan T3): `team plan` on the Office's data and Mac connection, for the
 * Mac's `~/.pazmo/bin/pazmo-office team plan`. The PL's words (the request, an answer, a note) come on standard input
 * byte for byte, as the Mac's command read them from its `--text`; the start, answer and review read it, the others do
 * not.
 */
export async function planFromMac(
  action: PlanAction,
  options: PlanOptions,
  input: Readable,
  o: { root?: string; plan?: typeof runPlan } = {},
): Promise<unknown> {
  // The options are checked before the PL's words are read.
  const request = planRequest(action, options, null);
  if ("text" in request) request.text = await readPlanInput(input, request.action);
  return (o.plan ?? runPlan)({ root: o.root ?? dataRoot(), request });
}

/** `container upload|finish|plan`, which the Mac's `~/.pazmo/bin/pazmo-office team upload|finish|plan` runs in the Office container. */
export async function containerTeamCommand(
  action: "upload" | "finish" | "plan",
  o: { project?: string; story?: string; record?: string; input?: Readable; plan?: { action: PlanAction; options: PlanOptions } },
): Promise<unknown> {
  assertOfficeContainer();
  const input = o.input ?? process.stdin;
  if (action === "plan") {
    if (!o.plan) return fail("ARGUMENT", "container plan needs an action: start, projects, status, answer, approve or review.");
    return planFromMac(o.plan.action, o.plan.options, input);
  }
  if (action === "upload")
    return uploadFromMac(await readInputBytes(input, UPLOAD_INPUT_MAX, "Story와 Task 파일이 너무 큽니다.", "UPLOAD_TASKS"), {
      ...(o.project !== undefined ? { project: o.project } : {}),
    });
  if (typeof o.story !== "string" || !/^[1-9]\d{0,8}$/.test(o.story))
    return fail("ARGUMENT", "container finish needs --story <Story 번호>.");
  if (typeof o.record !== "string") return fail("ARGUMENT", "container finish needs --record <the Mac's record path>.");
  return finishFromMac({
    story: Number(o.story),
    record: o.record,
    given: recordFromInput(await readFinishInput(input)),
  });
}

/** What the Mac sends `container finish`: its `none` or `record` line and the record, up to FINISH_INPUT_MAX. */
export function readFinishInput(input: Readable): Promise<Buffer> {
  return readInputBytes(input, FINISH_INPUT_MAX + 16, `승인 기록이 ${FINISH_INPUT_MAX / (1024 * 1024)}MB를 넘습니다.`, "FINISH_RECORD");
}
