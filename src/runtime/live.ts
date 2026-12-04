import { existsSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative, isAbsolute } from "node:path";
import { OfficeError, fail, noSymlinks } from "../cli/project.ts";
import {
  digest,
  freezeCandidate,
  protectedPath,
  readStable,
  verifyCandidate,
} from "../core/candidates.ts";
import type { Candidate } from "../core/candidates.ts";
import type { IntakeLedger } from "../core/intake.ts";
import type { OfficeStore } from "../core/store.ts";
import type { ExecutionLedger } from "../core/budgets.ts";
import type { HandoffLedger } from "../core/handoffs.ts";
import { classifyObservation } from "../core/verification.ts";
import type { Observation, VerificationLedger } from "../core/verification.ts";
import type { CompletionLedger } from "../core/completion.ts";
import { UnderstandingRunner } from "../runners/understanding.ts";
import { PlanningCoordinator } from "../runners/planning-coordinator.ts";
import { OfficeCoordinator } from "../runners/coordinator.ts";
import { codexJob } from "../runners/codex-controller.ts";
import {
  verifyControllerBinary,
  CONTROLLER_MODEL,
} from "../runners/codex-profile.ts";
import { rolePrompt } from "../runners/role-context.ts";
import {
  QualificationStore,
  qualificationCandidate,
  qualify,
} from "../runners/runner-qualification.ts";
import type { Qualification } from "../runners/runner-qualification.ts";
import type { RunnerInstall } from "../runners/runner-discovery.ts";
import type { ExecutingRole } from "../runners/role-profiles.ts";
import { roleJobFactory } from "./runner-jobs.ts";
import { planningPrompt } from "../runners/planning.ts";
import type { PlanningPacket } from "../runners/planning.ts";
import { repoSplitPrompt } from "../runners/repo-split.ts";
import type { RepoSplitPacket } from "../runners/repo-split.ts";
import type { CommandResult } from "../runners/command.ts";
import { pinnedCodexProblem, usable } from "./runner-settings.ts";
import type { RunnerChoice, RunnerSettings } from "./runner-settings.ts";
import type { RunnerEvidence } from "../core/runner-evidence.ts";
import { runCommand } from "../runners/command.ts";
import { officeVmDaemon, qaEngineerMs } from "./qa-settings.ts";
import { readAllowedPlugins } from "../runners/claude-plugins.ts";
import {
  ContainerPlanner,
  ContainerWorkspace,
  ContainerReviewer,
  ContainerVerifier,
  dockerClient,
  EXEC_SERVER_SHA256,
  IMAGE,
} from "../runners/container-verifier.ts";

export type LiveConfig = {
  /** The pinned codex controller (a macOS binary); empty in the Office image, which runs no codex (O1). */
  controller: string;
  binary: string;
  authHome: string;
  socket: string;
  /** "pinned" keeps every codex role on the qualified 0.155.1 controller. */
  codexRuntime?: "installed" | "pinned";
  /** The user's real home and PATH from trusted startup; the service's own
   * HOME is isolated. Used to find CLIs and their own logins. */
  userHome?: string;
  searchPath?: string;
  /** The Office data root (`--data-dir`): the person's allowed claude plugins are read from there for every run. */
  dataRoot?: string;
  /** Whether `dataRoot` is not the default one (the startup saw it; the service's own HOME is isolated): then a
   * plugin refusal's allow command names it with `--data-dir`. */
  dataRootNamed?: boolean;
  /** The team Office runs in its image (docs/stories/office-in-container.md): claude alone, no pinned codex
   * controller, and it starts while claude is not ready yet (it then waits, limited, as for a lapsed login). */
  container?: true;
};
/** The allowed claude plugins of `config`'s data root, read now; none without a data root. An unreadable list
 * allows nothing: such a plugin is refused with the command that allows it. */
export function allowedPlugins(config: Pick<LiveConfig, "dataRoot">): string[] {
  if (!config.dataRoot) return [];
  try {
    return readAllowedPlugins(config.dataRoot);
  } catch (error) {
    console.error("Allowed claude plugins unreadable:", error instanceof Error ? error.message : String(error));
    return [];
  }
}
/** Per-role user CLI selection (native Claw mode). Absent: pinned codex only.
 * `choose` picks the runner by role and task instead of by role alone; when it
 * is given it replaces settings.choice for jobs, and per-role prequalification
 * and status roles are skipped. */
export type LiveRunners = {
  settings: Pick<RunnerSettings, "choice" | "refresh" | "catalog">;
  choose?: (role: ExecutingRole, taskId: string) => RunnerChoice;
  evidence: Pick<RunnerEvidence, "record">;
};
const roleNames = ["pm", "lead", "engineer", "reviewer"] as const;
/** How the runner source shapes the runtime: jobs take `choose(role, taskId)`
 * when given, else the per-role settings choice (taskId ignored). Only the
 * per-role choice has fixed runners to qualify ahead of time and to report in
 * status, so `prequalify` and `roles` are false under `choose`. `factory` is
 * the role job factory's part that reads the runners: they are checked against
 * the settings' catalog, which is discovered again before a refusal and before every claude job (D39, D40). */
export function liveRunnerWiring(runners: LiveRunners) {
  return {
    factory: {
      choice: (role: ExecutingRole, taskId: string): RunnerChoice =>
        runners.choose ? runners.choose(role, taskId) : runners.settings.choice(role),
      installs: () => runners.settings.catalog!.installs,
      rediscover: async () => (await runners.settings.refresh()).installs,
    },
    prequalify: !runners.choose,
    roles: !runners.choose,
  };
}
type Ledgers = {
  store: OfficeStore;
  intake: IntakeLedger;
  execution: ExecutionLedger;
  handoffs: HandoffLedger;
  verification: VerificationLedger;
  completion: CompletionLedger;
};
type Operation =
  | { kind: "planning" | "implementation"; taskId: string }
  | {
      kind: "understanding";
      taskId: string;
      requestId: string;
      answerDigest: string;
    };
type Active = Operation & { abort: AbortController; done: Promise<void> };
type Runners = {
  planning: (id: string, signal: AbortSignal) => Promise<unknown>;
  implementation: (id: string, signal: AbortSignal) => Promise<unknown>;
  understanding: (
    id: string,
    requestId: string,
    answerDigest: string,
    signal: AbortSignal,
  ) => Promise<unknown>;
  /** One registered check on a frozen candidate in the verifier VM. */
  verify: (
    candidate: Candidate,
    check: { argv: string[]; timeoutMs: number },
    signal: AbortSignal,
  ) => Promise<Observation>;
  /** One team plan model turn (PM, Lead or a kit plan's repo split) on a frozen planning tree in the readonly VM. */
  planTurn: (
    packet: PlanningPacket | RepoSplitPacket,
    candidate: Candidate,
    signal: AbortSignal,
  ) => Promise<{ closed: boolean; result: CommandResult }>;
  dispose: () => void;
};
/** The verifier's own cap (characters) on a check's captured output. */
const OUTPUT_LIMIT = 256 * 1024;
/**
 * The time limit of one team plan turn (PM or Lead), beside the 240 s of a role's other turns. A Lead's Task split
 * reads the repo through the Office tools and writes the whole split in one turn: on a small repo it took 212 s in the
 * Office image and 233 s with claude on the Mac (2026-12-02, the same account and model), so 240 s cut it on either.
 * The Hub's lease follows the step's heartbeats, not this limit.
 */
export const PLAN_TURN_MS = 600_000;
/**
 * The time limit of one Engineer run of a Task (its first implementation or a fix), beside the 240 s of a Reviewer's
 * turn. On this repository's own changes a whole implementation by claude took 6 to 15 minutes in the kit's
 * measurements (2026-12), so 240 s cut any but a small one; 600 s is the most one reservation may hold
 * (`ExecutionLedger`), and three Engineer runs of 600 s still leave the Task's 60-minute budget room for its reviews
 * (container-office-followups E6). QA may set it lower (`PAZMO_QA_ENGINEER_MS`).
 */
export const ENGINEER_RUN_MS = 600_000;
/** A Task role's own time limit: the Engineer's (`ENGINEER_RUN_MS`, or QA's), none for another role (the factory's). */
export const taskRunMs = (role: string, env: NodeJS.ProcessEnv = process.env): number | undefined =>
  role === "engineer" ? (qaEngineerMs(env) ?? ENGINEER_RUN_MS) : undefined;

/** Process ownership only. The existing ledgers remain the work-state owners. */
export class LiveRuntime {
  onSettled?: () => Promise<void>;
  #ledgers: Ledgers;
  #runners: Runners;
  #active = new Map<string, Active>();
  #verifying: { abort: AbortController; done: Promise<unknown> } | null = null;
  #closing = false;
  #error: { taskId: string; code: string } | null = null;
  #roles?: () => Record<string, RunnerChoice>;
  /** Qualifies the current role choices in the background, outside any lease. */
  prequalify?: () => void;
  constructor(
    ledgers: Ledgers,
    runners: Runners,
    options: {
      roles?: () => Record<string, RunnerChoice>;
      prequalify?: () => void;
    } = {},
  ) {
    this.#ledgers = ledgers;
    this.#runners = runners;
    this.#roles = options.roles;
    this.prequalify = options.prequalify;
  }
  status() {
    return {
      execution: this.#closing ? "stopping" : "ready",
      model: CONTROLLER_MODEL,
      ...(this.#roles ? { roles: this.#roles() } : {}),
      active: [...this.#active.values()].map(({ kind, taskId }) => ({
        kind,
        taskId,
      })),
      /** A verify is running: like an active run, no other run starts beside it. */
      verifying: this.#verifying !== null,
      lastError: this.#error,
    };
  }
  /** Runs registered checks again on a frozen candidate, one after another in
   * the verifier VM: no model, no lease and no round (a Story Task's candidate
   * after its base moved). It is a run of its own: refused while another is
   * active and none starts beside it. A cancellation (the signal, or close)
   * rejects CANCELLED once the check in flight has stopped, and starts no
   * other. When it ends the engine is told, as after a run, but the result
   * never waits for that continuation. */
  async verify(
    candidate: Candidate,
    checks: { id: string; argv: string[]; timeoutMs: number }[],
    signal?: AbortSignal,
  ): Promise<{ id: string; verdict: "pass" | "fail" | "unknown"; output: string }[]> {
    this.#refuseBeside("verify");
    if (!Array.isArray(checks) || !checks.length || checks.length > 32)
      fail("INVALID_REQUEST", "Verify between one and 32 checks.");
    const ids = checks.map((check) => check?.id);
    if (ids.some((id) => typeof id !== "string" || !id.trim()) || new Set(ids).size !== ids.length)
      fail("INVALID_REQUEST", "Every check needs its own non-empty id.");
    const cancelled = () => fail("CANCELLED", "The verify was cancelled.");
    return this.#alone(signal, cancelled, "Verify", async (aborted) => {
      const results = [];
      for (const check of checks) {
        if (aborted.aborted) cancelled();
        const observation = await this.#runners.verify(
          candidate,
          { argv: check.argv, timeoutMs: check.timeoutMs },
          aborted,
        );
        if (aborted.aborted) cancelled();
        results.push({
          id: check.id,
          verdict: classifyObservation(observation),
          output: observation.output.slice(0, OUTPUT_LIMIT),
        });
      }
      return results;
    });
  }
  /** One team plan model turn (PM or Lead) on its frozen planning tree: a
   * run of its own on the same single slot as a verify, so it is refused
   * while another run or verify is active and none starts beside it
   * (`status().verifying` is true while it lasts). A cancellation (the
   * signal, or close) rejects CANCELLED once the turn has stopped. When it
   * ends the engine is told, as after a run, without the result waiting. */
  async planTurn(
    packet: PlanningPacket | RepoSplitPacket,
    candidate: Candidate,
    signal?: AbortSignal,
  ): Promise<{ closed: boolean; result: CommandResult }> {
    this.#refuseBeside("plan");
    const cancelled = () => fail("CANCELLED", "The planning turn was cancelled.");
    return this.#alone(signal, cancelled, "Planning turn", async (aborted) => {
      const { closed, result } = await this.#runners.planTurn(packet, candidate, aborted);
      if (aborted.aborted) cancelled();
      return { closed, result };
    });
  }
  /** The checks before a run of its own (a verify or a planning turn): a stopping controller, then another run. */
  #refuseBeside(what: string) {
    if (this.#closing) fail("EXECUTION_LOCKED", "The controller is stopping.");
    if (this.#active.size || this.#verifying)
      fail("BUSY", `Another run is active; ${what} after it settles.`);
  }
  /** Runs `work` on the single slot a verify and a planning turn share: registered before it starts, as #start
   * registers a run, and cleared when it ends, after which the engine's continuation runs, not awaited. */
  async #alone<T>(
    signal: AbortSignal | undefined,
    cancelled: () => never,
    what: string,
    work: (aborted: AbortSignal) => Promise<T>,
  ): Promise<T> {
    if (signal?.aborted) cancelled();
    const abort = new AbortController(),
      stop = () => abort.abort();
    signal?.addEventListener("abort", stop, { once: true });
    const slot = { abort, done: Promise.resolve() as Promise<unknown> };
    this.#verifying = slot;
    const done = work(abort.signal);
    slot.done = done;
    try {
      return await done;
    } finally {
      signal?.removeEventListener("abort", stop);
      this.#verifying = null;
      // Not awaited: the continuation pumps the engine (and lets the host's
      // other engines go on), which may run other work for a long time.
      void Promise.resolve()
        .then(() => this.onSettled?.())
        .catch((error) =>
          console.error(`${what} continuation stopped:`, error instanceof Error ? error.message : String(error)),
        );
    }
  }
  startPlanning(id: string, revision: number, inputDigest: string) {
    this.#ledgers.intake.packet(id, revision, inputDigest);
    if (
      this.#ledgers.execution
        .listPlanning(id)
        .some((l) => l.state !== "released")
    )
      fail("TASK_ACTIVE", "A planning process is active or requires recovery.");
    return this.#start({ kind: "planning", taskId: id });
  }
  startImplementation(id: string, contractDigest: string) {
    const item = this.#ledgers.store.get(id);
    if (item.contract.digest !== contractDigest)
      fail("CONTRACT_CHANGED", "Inspect the current execution contract.");
    if (!item.ready || ["cancelled", "done"].includes(item.status))
      fail(
        "CONTRACT_NOT_READY",
        "Approve the current execution contract before starting.",
      );
    if (this.#ledgers.execution.list(id).some((l) => l.state !== "released"))
      fail(
        "TASK_ACTIVE",
        "An implementation process is active or requires recovery.",
      );
    return this.#start({ kind: "implementation", taskId: id });
  }
  startUnderstanding(
    token: string,
    id: string,
    requestId: string,
    answerDigest: string,
  ) {
    this.#ledgers.completion.assessmentInput(
      token,
      id,
      requestId,
      answerDigest,
    );
    if (this.#ledgers.execution.list(id).some((l) => l.state !== "released"))
      fail(
        "TASK_ACTIVE",
        "An assessment process is active or requires recovery.",
      );
    return this.#start({
      kind: "understanding",
      taskId: id,
      requestId,
      answerDigest,
    });
  }
  #start(operation: Operation) {
    if (this.#closing) fail("EXECUTION_LOCKED", "The controller is stopping.");
    if (this.#verifying)
      fail("BUSY", "A verify is running; start after it settles.");
    if (this.#active.has(operation.taskId))
      fail("TASK_ACTIVE", "This task already has an owned operation.");
    const abort = new AbortController();
    const active = { ...operation, abort, done: Promise.resolve() };
    this.#active.set(operation.taskId, active);
    if (this.#error?.taskId === operation.taskId) this.#error = null;
    active.done = Promise.resolve()
      .then(async () => {
        if (abort.signal.aborted) return;
        if (operation.kind === "understanding")
          await this.#runners.understanding(
            operation.taskId,
            operation.requestId,
            operation.answerDigest,
            abort.signal,
          );
        else
          await this.#runners[operation.kind](operation.taskId, abort.signal);
      })
      .catch((error) => {
        const code =
          error instanceof OfficeError ? error.code : "LIVE_EXECUTION_FAILED";
        this.#error = { taskId: operation.taskId, code };
        if (operation.kind === "planning") {
          const current = this.#ledgers.intake.get(operation.taskId);
          this.#ledgers.intake.interrupt(
            operation.taskId,
            current.revision,
            current.inputDigest,
            code,
          );
        }
      })
      .finally(async () => {
        this.#active.delete(operation.taskId);
        await this.onSettled?.();
      });
    return { state: "accepted", ...operation };
  }
  abort(id: string) {
    this.#active.get(id)?.abort.abort();
  }
  cancelImplementation(id: string, contractDigest: string) {
    if (this.#ledgers.store.get(id).contract.digest !== contractDigest)
      fail("CONTRACT_CHANGED", "Inspect the current execution contract.");
    this.#ledgers.store.cancelExecution(id);
    const round = this.#ledgers.verification.latest(id);
    if (round) this.#ledgers.verification.cancel(round.id);
    this.abort(id);
    return { state: "cancelled", taskId: id };
  }
  assertIdle() {
    if (this.#active.size || this.#verifying)
      fail(
        "TASK_ACTIVE",
        "Cancel active tasks and wait for process cleanup before stopping Office.",
      );
  }
  async close() {
    this.#closing = true;
    for (const active of this.#active.values()) active.abort.abort();
    this.#verifying?.abort.abort();
    await Promise.allSettled([
      ...[...this.#active.values()].map((a) => a.done),
      ...(this.#verifying ? [this.#verifying.done] : []),
    ]);
    this.#runners.dispose();
  }
}

async function git(project: string, args: string[]) {
  const result = await runCommand(
    "/usr/bin/git",
    [
      "--no-optional-locks",
      "-c",
      "core.fsmonitor=false",
      "-c",
      "core.untrackedCache=false",
      "-C",
      project,
      ...args,
    ],
    {
      env: {
        PATH: "/usr/bin:/bin",
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_CONFIG_GLOBAL: "/dev/null",
      },
      timeoutMs: 10000,
      maxBytes: 2 * 1024 * 1024,
    },
  );
  if (result.exitCode !== 0 || result.error)
    fail("GIT_PROJECT_REQUIRED", "Select an existing local Git project.");
  return result.stdout;
}

/** Immutable artifact reference, not a second workflow state. Reuse across G1/questions. */
export async function planningSnapshot(
  project: string,
  dataDir: string,
  taskId: string,
): Promise<Candidate> {
  const root = join(dataDir, "planning");
  noSymlinks(root);
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const reference = join(root, digest(taskId) + ".json");
  noSymlinks(reference);
  if (existsSync(reference)) {
    const candidate = JSON.parse(
      readStable(reference, 4096).toString(),
    ) as Candidate;
    const path =
      typeof candidate.directory === "string"
        ? relative(root, candidate.directory)
        : "..";
    if (
      !path ||
      path.startsWith("..") ||
      isAbsolute(path) ||
      !verifyCandidate(candidate)
    )
      fail(
        "CANDIDATE_CHANGED",
        "Saved planning context is invalid; preserve it for inspection.",
      );
    return candidate;
  }
  const [listed, indexed] = await Promise.all([
    git(project, [
      "ls-files",
      "-z",
      "--cached",
      "--others",
      "--exclude-standard",
    ]),
    git(project, ["ls-files", "-z", "--stage"]),
  ]);
  // Gitlinks are repository references, not files in this project's snapshot.
  // Never initialize, recurse into, or execute submodule configuration here.
  const gitlinks = new Set(
    indexed
      .split("\0")
      .filter((p) => p.startsWith("160000 "))
      .map((p) => p.slice(p.indexOf("\t") + 1)),
  );
  // An untracked nested repository (e.g. a tool's git worktree) is listed as
  // one "dir/" entry: like a gitlink it is a repository reference, not a file.
  const files = listed
    .split("\0")
    .filter(
      (p) =>
        p &&
        !p.endsWith("/") &&
        !gitlinks.has(p) &&
        !protectedPath(p) &&
        existsSync(join(project, p)),
    );
  if (!files.length)
    fail(
      "CONTEXT_REQUIRED",
      "The selected project has no files available for planning.",
    );
  const candidate = freezeCandidate(project, [...new Set(files)], root);
  writeFileSync(reference, JSON.stringify(candidate), {
    flag: "wx",
    mode: 0o600,
  });
  return candidate;
}

/** One in-flight qualification per (runner, SHA, model); results are cached on disk. */
function qualifier(
  config: LiveConfig,
  dataDir: string,
  client: ReturnType<typeof dockerClient>,
) {
  const dir = join(dataDir, "runner-qualification");
  const store = new QualificationStore(dir);
  const running = new Map<string, Promise<Qualification>>();
  return (install: RunnerInstall, model: string, signal?: AbortSignal) => {
    const key = `${install.runner}\n${install.sha256}\n${model}`;
    let pending = running.get(key);
    if (!pending) {
      pending = (async () => {
        const { candidate, marker } = qualificationCandidate(dir);
        const allowed = allowedPlugins(config);
        return qualify({
          install,
          model,
          store,
          executorSha256: EXEC_SERVER_SHA256,
          fixture: {
            executor: config.binary,
            openExecutor: client.openExecutor,
            runInContainer: (job) =>
              new ContainerPlanner(client.run).run(candidate, job, () => {}, signal),
            candidateMarker: marker,
            // The same list as a live run, read for this qualification.
            ...(allowed.length ? { allowedPlugins: allowed } : {}),
          },
        });
      })().finally(() => running.delete(key));
      running.set(key, pending);
    }
    return pending;
  };
}

/** Trusted startup only: a browser cannot choose executables, credentials or a daemon. */
export async function createLiveRuntime(
  config: LiveConfig,
  project: string,
  dataDir: string,
  ledgers: Ledgers,
  operatorToken: string,
  runners?: LiveRunners,
) {
  for (const key of ["controller", "binary", "authHome", "socket", "userHome", "dataRoot"] as const) {
    if ((key === "userHome" || key === "dataRoot") && config[key] === undefined) continue;
    if (key === "controller" && config.container) continue;
    const path = config[key];
    if (typeof path !== "string" || !isAbsolute(path))
      fail("LIVE_CONFIG", "Runtime paths must be absolute.");
    noSymlinks(path);
  }
  if (config.codexRuntime && !["installed", "pinned"].includes(config.codexRuntime))
    fail("LIVE_CONFIG", "Unknown codex runtime.");
  if (runners) {
    const { installs } = runners.settings.catalog ?? (await runners.settings.refresh());
    if (config.codexRuntime === "pinned") {
      // Its own codex login folder alone decides, as at `./office` step 1 (D32).
      const problem = pinnedCodexProblem(config.authHome);
      if (problem) fail(problem.code, `${problem.message} 그런 뒤 다시 시작하세요.`);
    } else if (!config.container && !Object.values(installs).some(usable)) {
      // Blocked but logged in: the block is all that is in the way.
      const blocked = Object.values(installs).some((i) => i.blocked && i.loggedIn);
      fail(
        blocked ? "RUNNER_BLOCKED" : "LOGIN_REQUIRED",
        `${blocked ? "Office 역할을 실행할 수 있는 codex·claude가 없습니다. 아래 CLI별 안내대로 고친 뒤" : "codex 또는 claude 중 하나를 설치·로그인한 뒤"} 다시 시작하세요. codex: ${installs.codex.hint} claude: ${installs.claude.hint}`,
      );
    }
  }
  if (!config.container) verifyControllerBinary(config.controller);
  if (
    digest(readStable(config.binary, 256 * 1024 * 1024)) !== EXEC_SERVER_SHA256
  )
    fail("UNVERIFIED_EXEC_SERVER", "Use the qualified Linux Codex executor.");
  const auth = join(config.authHome, "auth.json");
  noSymlinks(auth);
  if (!runners && !existsSync(auth))
    fail(
      "LOGIN_REQUIRED",
      "Log in to Codex on the Mac before starting live Office.",
    );
  if (
    realpathSync(
      (await git(project, ["rev-parse", "--show-toplevel"])).trim(),
    ) !== project
  )
    fail("GIT_PROJECT_REQUIRED", "Select the Git repository root.");
  const client = dockerClient(config.socket);
  try {
    const vm = await client.run(["info", "--format", "{{.Name}}"], 5000);
    if (
      vm.exitCode !== 0 ||
      vm.error ||
      vm.stdout.trim() !== officeVmDaemon()
    )
      fail("VM_NOT_READY", "Start the dedicated pazmo-office VM.");
    const image = await client.run(
      ["image", "inspect", IMAGE, "--format", "{{.Id}}"],
      5000,
    );
    if (
      image.exitCode !== 0 ||
      image.error ||
      !/^sha256:[a-f0-9]{64}$/.test(image.stdout.trim())
    )
      fail(
        "VM_IMAGE_REQUIRED",
        "The qualified Node image is missing from the dedicated VM.",
      );
    const job = (prompt: string, timeoutMs = 240000) =>
      codexJob(
        { ...config, timeoutMs, openExecutor: client.openExecutor },
        prompt,
      );
    const qualifyRunner = qualifier(config, dataDir, client);
    const wiring = runners && liveRunnerWiring(runners);
    const prequalify = () => {
      if (!runners || !wiring?.prequalify) return;
      const installs = runners.settings.catalog?.installs;
      for (const role of roleNames) {
        const { runner, model } = runners.settings.choice(role);
        const install = installs?.[runner];
        if (install?.status === "ready" && install.loggedIn && !install.blocked && config.codexRuntime !== "pinned")
          void qualifyRunner(install, model).catch((error) =>
            console.error("Runner qualification failed:", String(error)),
          );
      }
    };
    const roleJob = runners
      ? roleJobFactory({
          ...wiring!.factory,
          qualify: qualifyRunner,
          evidence: runners.evidence,
          executor: config.binary,
          authHome: config.authHome,
          home: config.userHome ?? homedir(),
          pinnedController: config.controller,
          codexRuntime: config.codexRuntime,
          openExecutor: client.openExecutor,
          timeoutMs: 240000,
          allowedPlugins: () => allowedPlugins(config),
          ...(config.dataRoot && config.dataRootNamed ? { pluginDataDir: config.dataRoot } : {}),
        })
      : undefined;
    const planning = new PlanningCoordinator({
      dataDir,
      intake: ledgers.intake,
      execution: ledgers.execution,
      planner: new ContainerPlanner(client.run),
      jobFor: (packet, _context, prompt) =>
        roleJob ? roleJob(packet.role, packet.requestId, prompt) : job(prompt),
    });
    // The round's checks and a verify outside a round run on the same verifier.
    const verifier = new ContainerVerifier(client.run);
    const implementation = new OfficeCoordinator({
      ...ledgers,
      workspace: new ContainerWorkspace(client.run),
      reviewer: new ContainerReviewer(client.run),
      verifier,
      jobFor: (packet) => {
        const ms = taskRunMs(packet.role);
        return roleJob
          ? roleJob(packet.role, packet.taskId, rolePrompt(packet), ms)
          : job(rolePrompt(packet), ms);
      },
    });
    // The G4 assessment follows the Reviewer's runner choice.
    const understandingFor = (taskId: string) =>
      new UnderstandingRunner({
        completion: ledgers.completion,
        execution: ledgers.execution,
        token: operatorToken,
        planner: new ContainerPlanner(client.run),
        jobFor: roleJob ? (prompt) => roleJob("reviewer", taskId, prompt) : job,
      });
    return new LiveRuntime(ledgers, {
      planning: async (id, signal) =>
        planning.run(id, await planningSnapshot(project, dataDir, id), signal),
      implementation: async (id, signal) => {
        const result = await implementation.run(id, signal);
        if (result.state === "awaiting_g4")
          await ledgers.completion.prepare(id);
        return result;
      },
      understanding: (id, requestId, answerDigest, signal) =>
        understandingFor(id).run(id, requestId, answerDigest, signal),
      verify: async (candidate, check, signal) =>
        (await verifier.run(candidate, check, () => {}, signal)).observation,
      planTurn: async (packet, candidate, signal) => {
        const prompt = packet.role === "split" ? repoSplitPrompt(packet, candidate) : planningPrompt(packet, candidate);
        // A kit plan's repo split is a planning turn on the PM's runner choice: it has no runner setting of its own.
        const role = packet.role === "split" ? "pm" : packet.role;
        const { closed, result } = await new ContainerPlanner(client.run).run(
          candidate,
          roleJob ? roleJob(role, packet.requestId, prompt, PLAN_TURN_MS) : job(prompt, PLAN_TURN_MS),
          () => {},
          signal,
        );
        return { closed, result };
      },
      dispose: client.dispose,
    }, runners
      ? {
          ...(wiring!.roles
            ? { roles: () => Object.fromEntries(roleNames.map((r) => [r, runners.settings.choice(r)])) }
            : {}),
          prequalify,
        }
      : {});
  } catch (error) {
    client.dispose();
    throw error;
  }
}
