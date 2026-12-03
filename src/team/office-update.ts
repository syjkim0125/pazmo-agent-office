import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fail, noSymlinks } from "../cli/project.ts";
import { printable } from "../runtime/hub-link.ts";
import type { CommandResult } from "../runners/command.ts";
import { dockerClient } from "../runners/container-verifier.ts";
import { CONTAINER_DOCKER_SOCKET } from "../runtime/container.ts";
import { selfContainerId } from "../runtime/container-runner.ts";
import { qaUpdateRetryMs } from "../runtime/qa-settings.ts";
import { REVISION_LABEL, officeImage, officeImageRepository, officeMounts, officeNames, officeRunArgs } from "./office-image.ts";
import { COMMIT, shortCommit } from "./office-version.ts";
import type { OfficeVersion, UpdateReport } from "./office-version.ts";
import { teamDir } from "./registry.ts";

/**
 * The team Office follows the Hub's version (docs/stories/office-in-container.md E3, T6). The Hub names its commit in
 * every heartbeat answer; an Office in its image that runs another commit gets that commit's image on the Office VM
 * (while it goes on working), then holds new work until nothing runs, then starts a container apart from itself (the
 * replacer, on the image it runs now) that stops it, starts the Office container again on the new image with the same
 * data volume and socket (D10), and keeps the new one only once it runs that commit; otherwise the old one is started
 * again and the try is recorded for the Office to report and wait out.
 */

export type DockerRun = (args: string[], timeoutMs?: number, maxBytes?: number) => Promise<CommandResult>;

/** How long after a failed pull the image is asked for again: the Hub may be deployed before its image is published. */
export const PULL_RETRY_MS = 600_000;
/** How long a new version that did not start is left alone before it is tried again. */
export const REPLACE_RETRY_MS = 1_800_000;
/** Either wait, or QA's shorter one for both (PAZMO_QA_UPDATE_RETRY_SECONDS, D21). */
const retryAfter = (ms: number, env: NodeJS.ProcessEnv = process.env): number => qaUpdateRetryMs(env) ?? ms;
/** How long new work stays held once the replacer was started: past it this Office was never stopped, so it takes
 * work again and the try counts as failed. */
export const UPDATE_HOLD_MS = 600_000;
/** How long the new Office container has to say it runs the new commit. Inside the Hub's off limit (3 minutes). */
export const START_WAIT_MS = 150_000;
const PULL_MS = 600_000;

const RECORD_FILE = "office-update.json";
const RETIRED_FILE = "office-retired.json";
/** The last change of version that did not take, for the Office to report and wait out. */
export const updateRecordPath = (root: string): string => join(teamDir(root), RECORD_FILE);
/** The image a change of version left behind, for the new Office to remove once nothing uses it. */
export const retiredImagePath = (root: string): string => join(teamDir(root), RETIRED_FILE);

export type UpdateRecord = { target: string; from: string | null; reason: string; at: number; retryAt: number };

/** The team Office's log in its data (lifecycle's `office.log`), whichever process started the Office. */
export const officeLogPath = (root: string): string => join(teamDir(root), "office.log");
/** Where a change of version starts in that log: the Office container started next shows it from there (followOfficeLog). */
export const officeLogFromPath = (root: string): string => join(teamDir(root), "office-log-from");

/** The replacer's line in the Office's log too, marked as where the next Office container's output starts: that
 * container's `docker logs` then begin with the change that started it (E3). A log that cannot be written is left. */
export function noteChangeInLog(root: string, line: string): void {
  try {
    const file = officeLogPath(root);
    noSymlinks(file);
    const size = statSync(file, { throwIfNoEntry: false })?.size ?? 0;
    writeJson(root, officeLogFromPath(root), size);
    appendFileSync(file, `${line}\n`, { mode: 0o600 });
  } catch {
    // the change goes on without it
  }
}

function readJson(file: string): Record<string, unknown> | null {
  try {
    noSymlinks(file);
    if (!existsSync(file)) return null;
    const v: unknown = JSON.parse(readFileSync(file, "utf8"));
    return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Temporary file, then rename, 0600. */
function writeJson(root: string, file: string, value: unknown): void {
  const dir = teamDir(root);
  noSymlinks(dir);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  noSymlinks(file);
  const tmp = `${file}.${randomUUID()}.tmp`;
  try {
    writeFileSync(tmp, JSON.stringify(value) + "\n", { mode: 0o600, flag: "wx" });
    renameSync(tmp, file);
  } catch (error) {
    rmSync(tmp, { force: true });
    throw error;
  }
}

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** The failed change on disk; anything unreadable counts as none (at worst one more try). */
export function readUpdateRecord(root: string): UpdateRecord | null {
  const v = readJson(updateRecordPath(root));
  if (!v) return null;
  const { version, target, from, reason, at, retryAt } = v;
  return version === 1 &&
    typeof target === "string" &&
    COMMIT.test(target) &&
    (from === null || (typeof from === "string" && COMMIT.test(from))) &&
    typeof reason === "string" &&
    finite(at) &&
    finite(retryAt)
    ? { target, from, reason, at, retryAt }
    : null;
}
export function writeUpdateRecord(root: string, record: UpdateRecord): void {
  writeJson(root, updateRecordPath(root), { version: 1, ...record });
}
export function clearUpdateRecord(root: string): void {
  rmSync(updateRecordPath(root), { force: true });
}

/** The commit of an Office image reference, or null when it is not one. */
export function referenceCommit(reference: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const repository = officeImageRepository(env);
  if (!reference.startsWith(`${repository}:`)) return null;
  const tag = reference.slice(repository.length + 1);
  return /^[0-9a-f]{40}$/.test(tag) ? tag : null;
}

export function readRetiredImage(root: string): string | null {
  const v = readJson(retiredImagePath(root));
  return v && v.version === 1 && typeof v.image === "string" && referenceCommit(v.image) ? v.image : null;
}
export function writeRetiredImage(root: string, image: string): void {
  writeJson(root, retiredImagePath(root), { version: 1, image });
}

const good = (r: CommandResult): boolean => r.exitCode === 0 && !r.error && !r.signal && !r.timedOut;
/** The first line that says why a command failed, printable. */
function why(r: CommandResult): string {
  const line = `${r.stderr}\n${r.stdout}`.split("\n").map((l) => l.trim()).find(Boolean);
  const head = r.error ?? (r.timedOut ? "timed out" : r.signal ? `signal ${r.signal}` : `exit ${r.exitCode ?? "none"}`);
  return printable(line ? `${head}: ${line}` : head).slice(0, 160);
}
const reasonOf = (error: unknown): string => printable(error instanceof Error ? error.message : String(error)).slice(0, 200);

/** The revision label of the image `reference`, or the failed inspect. */
async function revisionOf(run: DockerRun, reference: string): Promise<{ ok: true; commit: string } | { ok: false; result: CommandResult }> {
  const r = await run(["image", "inspect", "--format", `{{index .Config.Labels "${REVISION_LABEL}"}}`, reference], 10000);
  return good(r) ? { ok: true, commit: r.stdout.trim() } : { ok: false, result: r };
}

export type Prepared = { ok: true } | { ok: false; reason: string };

/** The image of `target` on the Office VM, pulled when it is not there, and only when it names that commit (D3, D11). */
export async function prepareOfficeImage(run: DockerRun, target: string): Promise<Prepared> {
  const image = officeImage(target);
  const short = shortCommit(target);
  let found = await revisionOf(run, image);
  if (!found.ok) {
    const pulled = await run(["pull", image], PULL_MS, 1024 * 1024);
    if (!good(pulled)) return { ok: false, reason: `Office 이미지 ${short}를 받지 못했습니다(${why(pulled)})` };
    found = await revisionOf(run, image);
  }
  if (!found.ok) return { ok: false, reason: `Office 이미지 ${short}를 확인하지 못했습니다(${why(found.result)})` };
  return found.commit === target ? { ok: true } : { ok: false, reason: `Office 이미지 ${short}가 그 커밋으로 만든 이미지가 아닙니다` };
}

/**
 * Starts the replacer apart from this Office (`container replace`): a container on the very image this one runs (its
 * id, so the code that replaces is the code that decided to), with the data volume (for its record) and the VM's
 * socket. Throws when it could not start; one already running (`OFFICE_REPLACER`) is not started twice.
 */
export async function startOfficeReplacer(run: DockerRun, o: { selfId: string; target: string; gid: number }): Promise<void> {
  const self = await run(["container", "inspect", "--format", "{{.Image}}", o.selfId], 10000);
  const imageId = self.stdout.trim();
  if (!good(self) || !/^sha256:[0-9a-f]{64}$/.test(imageId)) throw new Error(`이 Office 컨테이너를 확인하지 못했습니다(${why(self)})`);
  const started = await run(
    ["run", "-d", "--rm", "--name", officeNames().replacer, ...officeMounts(o.gid), imageId, "pazmo-office", "container", "replace", "--from", o.selfId, "--to", o.target],
    60000,
  );
  if (!good(started)) throw new Error(`Office를 바꾸는 컨테이너를 시작하지 못했습니다(${why(started)})`);
}

/** Removes the image the last change of version left behind, once nothing uses it (docker refuses until then; tried
 * again at the next check). Never the image this Office runs. */
export async function removeRetiredImage(run: DockerRun, root: string, own: string | null): Promise<void> {
  const image = readRetiredImage(root);
  if (!image) return;
  if (own && image === officeImage(own)) return rmSync(retiredImagePath(root), { force: true });
  const r = await run(["image", "rm", image], 60000);
  if (good(r) || /no such image/i.test(r.stderr)) rmSync(retiredImagePath(root), { force: true });
}

/** What the team Office does with images on its VM, with the image's docker on the mounted socket. */
export function containerImageOps(root: string, own: string | null) {
  const withDocker = async <T>(work: (run: DockerRun) => Promise<T>): Promise<T> => {
    const client = dockerClient(CONTAINER_DOCKER_SOCKET);
    try {
      return await work(client.run);
    } finally {
      client.dispose();
    }
  };
  return {
    prepare: (target: string) => withDocker((run) => prepareOfficeImage(run, target)),
    replace: (target: string) =>
      withDocker(async (run) => {
        const selfId = selfContainerId(readFileSync("/proc/self/mountinfo", "utf8"));
        if (!selfId) throw new Error("이 Office 컨테이너가 어느 것인지 알 수 없습니다");
        await startOfficeReplacer(run, { selfId, target, gid: statSync(CONTAINER_DOCKER_SOCKET).gid });
      }),
    retire: () => withDocker((run) => removeRetiredImage(run, root, own)),
  };
}

export type UpdaterDeps = {
  /** The version this Office runs, read once at its start. */
  version: OfficeVersion;
  /** The data root: the failed-change record is `<root>/team/office-update.json`. */
  root: string;
  /** Nothing runs and nothing would be cut (no claim tick, Task, plan step, check, merge or dev work under way). */
  idle: () => boolean;
  /** Gets the image of a commit on the Office VM (`prepareOfficeImage`). */
  prepare: (target: string) => Promise<Prepared>;
  /** Starts the replacer apart from this Office; throws when it could not. */
  replace: (target: string) => Promise<void>;
  log: (line: string) => void;
  now?: () => number;
  /** Where QA's shorter retry comes from (D21); default this process's environment. */
  env?: NodeJS.ProcessEnv;
};

export type OfficeUpdater = {
  /** The Office commit the Hub's latest heartbeat answer named, or null. */
  observe(hubCommit: string | null): void;
  /** Decides, after each claim tick: nothing, get the image, wait for what runs (holding new work), or replace. */
  tick(): Promise<void>;
  /** New work is held: the image is here and the change waits for what runs, or the replacer was started. */
  holding(): boolean;
  /** What the heartbeat tells the Hub about the change (E3). */
  report(): UpdateReport | null;
};

/**
 * The team Office's own change to the Hub's commit, either way (a Hub rolled back is followed back). Only an Office in
 * its image that knows its commit changes (`version.auto`). It gets the image first and keeps working meanwhile; a
 * pull that fails is tried again after PULL_RETRY_MS. With the image there, it holds new work while anything runs
 * (E3: a running Task or plan step is never cut) and starts the replacer once idle, holding work until it is stopped,
 * for at most UPDATE_HOLD_MS. A replacement that did not take is tried again at the record's retry time.
 */
export function createOfficeUpdater(d: UpdaterDeps): OfficeUpdater {
  const now = d.now ?? Date.now;
  const log = (line: string) => {
    try {
      d.log(line);
    } catch {
      // nowhere left to say it
    }
  };
  const own = d.version.auto ? d.version.commit : null;
  let hub: string | null = null;
  /** The commit this Office is changing to (the Hub's, when it is not this Office's), or null. */
  let target: string | null = null;
  /** The target's image is on the VM and names it. */
  let ready = false;
  let preparing = false;
  /** New work is held until what runs ends. */
  let waiting = false;
  /** The replacer this Office started, while it holds work for it. */
  let requested: number | null = null;
  let failed: UpdateRecord | null = null;
  let said: string | null = null;
  const sayOnce = (key: string, line: string) => {
    if (said !== key) log(line);
    said = key;
  };
  const record = (reason: string, retryMs: number) => {
    const at = now();
    failed = { target: target!, from: own, reason, at, retryAt: at + retryAfter(retryMs, d.env) };
    try {
      writeUpdateRecord(d.root, failed);
    } catch (error) {
      log(`team: Office 업데이트 실패 기록을 쓰지 못했습니다(${reasonOf(error)})`);
    }
  };
  const inFlight = (): boolean => requested !== null && now() - requested < UPDATE_HOLD_MS;
  const waitingOut = (): boolean => failed !== null && failed.target === target && now() < failed.retryAt;

  return {
    observe(commit) {
      hub = commit;
    },
    holding() {
      return waiting || inFlight();
    },
    report() {
      // From the Hub's commit as last heard, not from the last tick: a plan step runs inside a claim tick, so while
      // it works no tick has seen the Hub's new commit yet, and the Mac line must still say the change waits (E3).
      const next = own && hub && hub !== own ? hub : null;
      if (!next) return null;
      if (failed && failed.target === next && now() < failed.retryAt) return { state: "failed", target: next, reason: failed.reason };
      return { state: "waiting", target: next, reason: null };
    },
    async tick() {
      if (!own) return;
      const next = hub && hub !== own ? hub : null;
      if (next !== target) {
        if (next) log(`team: 허브가 Office ${shortCommit(next)}을 알립니다(지금 ${shortCommit(own)})`);
        target = next;
        ready = waiting = false;
        requested = null;
        failed = null;
        said = null;
      }
      if (!target) return;
      const short = shortCommit(target);
      const kept = readUpdateRecord(d.root);
      if (kept && kept.target === target) failed = kept;
      if (requested !== null && failed && failed.at >= requested) {
        // The replacer came back: the change did not take (its record says why), and this Office runs on.
        requested = null;
        ready = false;
        log(`team: Office ${short}로 바꾸지 못했습니다(${failed.reason})`);
      }
      if (requested !== null) {
        if (inFlight()) return;
        requested = null;
        ready = false;
        record("Office 컨테이너를 바꾸는 일이 끝나지 않았습니다", REPLACE_RETRY_MS);
        log(`team: Office ${short}로 ${UPDATE_HOLD_MS / 60000}분 안에 바뀌지 않았습니다 — 새 Task를 다시 가져갑니다`);
      }
      if (waitingOut()) {
        waiting = false;
        sayOnce(`failed:${failed!.at}`, `team: Office ${short}로 아직 바꾸지 않습니다(${failed!.reason}) — ${Math.max(1, Math.round((failed!.retryAt - now()) / 60000))}분 뒤에 다시 시도합니다`);
        return;
      }
      if (!ready) {
        if (preparing) return;
        preparing = true;
        sayOnce(`get:${target}`, `team: Office 이미지 ${short}를 받습니다 — 받는 동안 일은 그대로 합니다`);
        const asked = target;
        // Not awaited: a pull may take minutes, and the heartbeats go on meanwhile.
        void d
          .prepare(asked)
          .then(
            (r) => {
              if (target !== asked) return;
              if (r.ok) ready = true;
              else record(r.reason, PULL_RETRY_MS);
            },
            (error) => {
              if (target === asked) record(`Office 이미지 ${shortCommit(asked)}를 받지 못했습니다(${reasonOf(error)})`, PULL_RETRY_MS);
            },
          )
          .finally(() => {
            preparing = false;
          });
        return;
      }
      if (!d.idle()) {
        waiting = true;
        sayOnce(`wait:${target}`, `team: Office ${short}로 바꿀 준비가 됐습니다 — 새 Task와 기획 단계를 가져가지 않고 지금 하는 일이 끝나기를 기다립니다`);
        return;
      }
      waiting = false;
      requested = now();
      log(`team: Office를 ${shortCommit(own)}에서 ${short}로 바꿉니다 — 이 컨테이너를 멈추고 새 이미지로 다시 켭니다`);
      try {
        await d.replace(target);
      } catch (error) {
        requested = null;
        record(reasonOf(error), PULL_RETRY_MS);
        log(`team: Office ${short}로 바꾸지 못했습니다(${failed!.reason})`);
      }
    },
  };
}

export type ReplaceRun = {
  run: DockerRun;
  /** The Office container that asked (its 64-hex id): another one under the name is left alone. */
  from: string;
  /** The commit to run. */
  to: string;
  /** The data root of the team Office in the volume (the record). */
  root: string;
  /** The VM docker socket's group (D10). */
  gid: number;
  /** Asks the Office container which commit its team Office runs: `status --team` in it. Default through `run`. */
  status?: () => Promise<{ status: string; commit: string | null } | null>;
  say?: (line: string) => void;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  waitMs?: number;
  pollMs?: number;
  /** The names and QA settings (D21); default this process's environment. */
  env?: NodeJS.ProcessEnv;
};

/** `status --team` in the Office container, read: whether it runs and the commit it says it runs. */
async function containerStatus(run: DockerRun, container: string): Promise<{ status: string; commit: string | null } | null> {
  const r = await run(["exec", container, "pazmo-office", "status", "--team"], 30000);
  if (!good(r)) return null;
  try {
    const line = r.stdout.trim().split("\n").pop() ?? "";
    const v = JSON.parse(line) as { status?: unknown; office?: { commit?: unknown } };
    const commit = v.office?.commit;
    return { status: typeof v.status === "string" ? v.status : "unknown", commit: typeof commit === "string" ? commit : null };
  } catch {
    return null;
  }
}

/**
 * `container replace --from <id> --to <commit>`, in the replacer: the Office container `from` is stopped (its own
 * `stop --team --hold` first, which refuses while a Task runs, as the install line's change does), kept as OFFICE_PREVIOUS,
 * and the Office container is started on the image of `to` with the D10 options. Once its team Office says it runs `to`,
 * the old container is removed and its image left for the new Office to remove; otherwise the new one is removed and
 * the old one started again. Every outcome but success is recorded for the Office to report and wait out.
 */
export async function replaceOfficeContainer(o: ReplaceRun): Promise<{ replaced: boolean; from: string | null; to: string; reason?: string }> {
  if (!/^[0-9a-f]{64}$/.test(o.from)) fail("ARGUMENT", "--from needs the Office container's 64-character id.");
  if (!COMMIT.test(o.to)) fail("ARGUMENT", "--to needs a full 40-character commit id.");
  const run = o.run;
  const say = o.say ?? ((line: string) => console.error(line));
  const now = o.now ?? Date.now;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const env = o.env ?? process.env;
  const { container: OFFICE_CONTAINER, previous: OFFICE_PREVIOUS } = officeNames(env);
  const status = o.status ?? (() => containerStatus(run, OFFICE_CONTAINER));
  const image = officeImage(o.to, env);
  const short = shortCommit(o.to);

  const current = await run(["container", "inspect", "--format", "{{.Id}} {{.Config.Image}}", OFFICE_CONTAINER], 10000);
  const [id, oldImage = ""] = current.stdout.trim().split(" ");
  if (!good(current) || id !== o.from) {
    // The install line (or another replacer) changed it meanwhile: not this one's to touch, and nothing to record.
    const reason = "Office 컨테이너가 이미 바뀌어 그대로 둡니다";
    say(reason);
    return { replaced: false, from: null, to: o.to, reason };
  }
  const from = referenceCommit(oldImage, env);
  const failed = (reason: string, retryMs: number) => {
    // No container starts from this change: a later start of the Office container shows its log from the end, not
    // again from where this change began.
    try {
      rmSync(officeLogFromPath(o.root), { force: true });
    } catch {
      // a mark that cannot be removed only repeats lines in that container's output
    }
    try {
      writeUpdateRecord(o.root, { target: o.to, from, reason, at: now(), retryAt: now() + (retryMs && retryAfter(retryMs, env)) });
    } catch (error) {
      say(`업데이트 실패 기록을 쓰지 못했습니다(${reasonOf(error)})`);
    }
    say(`Office ${short}로 바꾸지 못했습니다: ${reason}`);
    return { replaced: false, from, to: o.to, reason };
  };

  const label = await revisionOf(run, image);
  if (!label.ok || label.commit !== o.to) return failed(`Office 이미지 ${short}가 VM에 없거나 그 커밋으로 만든 이미지가 아닙니다`, PULL_RETRY_MS);
  // One an earlier replacer left (it stopped half way): its successor is the container that asked now.
  const stale = await run(["rm", OFFICE_PREVIOUS], 30000);
  if (!good(stale) && !/no such container/i.test(`${stale.stderr}${stale.stdout}`))
    return failed(`지난번에 바꾸다 남은 컨테이너를 지우지 못했습니다(${why(stale)})`, REPLACE_RETRY_MS);

  const changing = `Office를 ${from ? shortCommit(from) : "알 수 없는 버전"}에서 ${short}로 바꿉니다`;
  say(changing);
  // Held: the container's main process does not start the Office again before `docker stop` (stopTeam).
  const stopped = await run(["exec", OFFICE_CONTAINER, "pazmo-office", "stop", "--team", "--hold"], 120000);
  if (!good(stopped)) {
    // A Task that started meanwhile refuses the stop: the Office runs on, and changes once it is idle again.
    if (/TASK_ACTIVE/.test(`${stopped.stderr}${stopped.stdout}`)) return failed("Office가 일하는 중이라 바꾸지 않았습니다", 0);
    return failed(`Office를 멈추지 못했습니다(${why(stopped)})`, REPLACE_RETRY_MS);
  }
  // In the Office's log once it stopped for the change, not at each try a Task refuses (D28).
  noteChangeInLog(o.root, `team: ${changing}`);
  const down = await run(["stop", OFFICE_CONTAINER], 90000);
  if (!good(down)) return failed(`Office 컨테이너를 멈추지 못했습니다(${why(down)})`, REPLACE_RETRY_MS);
  const kept = await run(["rename", OFFICE_CONTAINER, OFFICE_PREVIOUS], 30000);
  if (!good(kept)) {
    await run(["start", OFFICE_CONTAINER], 60000);
    return failed(`Office 컨테이너를 바꿀 수 없었습니다(${why(kept)})`, REPLACE_RETRY_MS);
  }

  let reason: string;
  const started = await run(officeRunArgs(image, o.gid, env), 60000);
  if (good(started)) {
    const deadline = now() + (o.waitMs ?? START_WAIT_MS);
    let seen: { status: string; commit: string | null } | null = null;
    for (;;) {
      seen = await status().catch(() => null);
      if (seen?.status === "running" && seen.commit === o.to) {
        await run(["rm", OFFICE_PREVIOUS], 30000);
        if (oldImage !== image && referenceCommit(oldImage, env)) {
          try {
            writeRetiredImage(o.root, oldImage);
          } catch (error) {
            say(`지난 Office 이미지를 기록하지 못했습니다(${reasonOf(error)})`);
          }
        }
        clearUpdateRecord(o.root);
        say(`Office를 ${short}로 바꿨습니다`);
        try {
          appendFileSync(officeLogPath(o.root), `team: Office를 ${short}로 바꿨습니다\n`, { mode: 0o600 });
        } catch {
          // the change took all the same
        }
        return { replaced: true, from, to: o.to };
      }
      if (now() >= deadline) break;
      await sleep(o.pollMs ?? 3000);
    }
    reason = !seen
      ? `${Math.round((o.waitMs ?? START_WAIT_MS) / 1000)}초 안에 켜지지 않았습니다`
      : seen.status !== "running"
        ? `팀 Office가 ${seen.status}입니다`
        : `켜진 Office가 ${seen.commit ? shortCommit(seen.commit) : "버전을 알리지 않는 Office"}입니다`;
  } else reason = why(started);
  // Undone: the new container goes, the old one comes back as it was.
  await run(["rm", "-f", OFFICE_CONTAINER], 60000);
  const renamed = await run(["rename", OFFICE_PREVIOUS, OFFICE_CONTAINER], 30000);
  const back = good(renamed) && good(await run(["start", OFFICE_CONTAINER], 60000));
  return failed(
    `새 버전이 켜지지 않았습니다(${reason}). ${back ? "이전 버전으로 다시 켰습니다" : "이전 버전을 다시 켜지 못했습니다. Mac 터미널에서 설치 명령을 다시 실행하세요"}`,
    REPLACE_RETRY_MS,
  );
}
