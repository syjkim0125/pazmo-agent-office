import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { codexJob } from "../runners/codex-controller.ts";
import { verifyControllerBinary } from "../runners/codex-profile.ts";
import { claudeJob } from "../runners/claude-controller.ts";
import type { RunnerInstall, RunnerName } from "../runners/runner-discovery.ts";
import type { Qualification } from "../runners/runner-qualification.ts";
import type { RemoteJob } from "../runners/remote-job.ts";
import type { ExecutingRole } from "../runners/role-profiles.ts";
import type { RunnerRun } from "../core/runner-evidence.ts";
import type { RunnerChoice } from "./runner-settings.ts";
import { qaFailingClaude } from "./qa-settings.ts";

export type RoleJobDependencies = {
  /** The runner for this role's job on this task (see LiveRunners.choose). */
  choice: (role: ExecutingRole, taskId: string) => RunnerChoice;
  installs: () => Record<RunnerName, RunnerInstall>;
  /** Re-runs discovery, e.g. after the CLI updated itself. */
  rediscover?: () => Promise<Record<RunnerName, RunnerInstall>>;
  qualify: (
    install: RunnerInstall,
    model: string,
    signal?: AbortSignal,
  ) => Promise<Pick<Qualification, "passed" | "checks" | "catalog">>;
  evidence: { record: (r: RunnerRun) => void };
  executor: string;
  authHome: string;
  home: string;
  pinnedController: string;
  codexRuntime?: "installed" | "pinned";
  openExecutor: (handle: string) => ChildProcessWithoutNullStreams;
  timeoutMs: number;
  /** The non-builtin claude plugins the person allowed on this Mac, read again for every claude run so a running
   * Office follows `runner allow-plugin` from its next run. Absent: none. */
  allowedPlugins?: () => string[];
  /** The Office's data root when it is not the default: a plugin refusal's allow command names it. */
  pluginDataDir?: string;
  jobs?: { codex: typeof codexJob; claude: typeof claudeJob };
  /** QA only (D21): every claude run is a stand-in that fails at once; default PAZMO_QA_FAILING_CLAUDE. */
  failingClaude?: () => boolean;
};

const refused = (error: string) => ({
  closed: true,
  result: { exitCode: null, signal: null, stdout: "", stderr: "", timedOut: false, error },
});

/** Role and task → runner choice → qualified user CLI job. Refusals happen before
 * the role's runner process starts and never fall back to another runner or an
 * API key. A discovery before a refusal, and before every claude job, starts the CLIs briefly (D39, D40). */
export function roleJobFactory(d: RoleJobDependencies) {
  const jobs = d.jobs ?? { codex: codexJob, claude: claudeJob };
  /** `timeoutMs`: this job's own limit instead of the factory's (a team plan turn's, PLAN_TURN_MS). */
  return (role: ExecutingRole, taskId: string, prompt: string, timeoutMs: number = d.timeoutMs): RemoteJob => {
    const choice = d.choice(role, taskId);
    const base = { binary: d.executor, timeoutMs, openExecutor: d.openExecutor };
    if (choice.runner === "codex" && d.codexRuntime === "pinned")
      return jobs.codex({ ...base, controller: d.pinnedController, authHome: d.authHome }, prompt);
    return {
      binary: d.executor,
      timeoutMs,
      async supervise(handle, timeoutMs, signal) {
        const ready = (i: RunnerInstall) =>
          i.status === "ready" && i.loggedIn && !i.blocked && !!i.path && !!i.sha256 && !!i.version;
        const unchanged = (i: RunnerInstall) => {
          try {
            verifyControllerBinary(i.path!, i.sha256);
            return true;
          } catch {
            return false;
          }
        };
        let install = d.installs()[choice.runner];
        // The last discovery may be stale: a CLI logged in since then is not refused (D39), an updated CLI is a
        // new binary, qualified afresh, and a claude found ready may have a hook since (D29), so claude is
        // discovered again before every job (D40).
        // A discovery that fails leaves the last one: the run is refused cleanly below, before the role's runner
        // process starts, or goes on from a last one that was ready.
        if (d.rediscover && (choice.runner === "claude" || !ready(install) || !unchanged(install))) {
          install =
            (
              await d.rediscover().catch((error) => {
                console.error("Runner discovery failed:", error instanceof Error ? error.message : String(error));
                return null;
              })
            )?.[choice.runner] ?? install;
          // The discovery does not stop for a cancel; a job cancelled meanwhile is cancelled, not refused.
          if (signal.aborted) return refused("CANCELLED");
        }
        // The runner first: the team Office waits on this refusal and names the runner (runner-account.ts).
        if (!ready(install)) return refused(`RUNNER_NOT_READY ${choice.runner}: ${install.hint}`);
        if (!unchanged(install)) return refused("UNVERIFIED_CONTROLLER_BINARY");
        let q: Awaited<ReturnType<RoleJobDependencies["qualify"]>>;
        try {
          q = await d.qualify(install, choice.model, signal);
        } catch (error) {
          if (signal.aborted) return refused("CANCELLED");
          return refused(
            "RUNNER_QUALIFICATION_FAILED: " + (error instanceof Error ? error.message : String(error)),
          );
        }
        if (signal.aborted) return refused("CANCELLED");
        if (!q.passed)
          return refused(
            "RUNNER_QUALIFICATION_FAILED: " + q.checks.filter((c) => !c.passed).map((c) => c.name).join(","),
          );
        // QA only (D21): PAZMO_QA_FAILING_CLAUDE stands in for claude with a run that fails on purpose, so that a plan
        // step or a Task stops (E7) without a call to the API. The checks above ran as for a real run.
        if (choice.runner === "claude" && (d.failingClaude ?? qaFailingClaude)())
          return { closed: true, result: { exitCode: 1, signal: null, stdout: "", stderr: "", timedOut: false, error: "QA_FAILING_CLAUDE" } };
        const selection = { binary: install.path!, sha256: install.sha256!, model: choice.model };
        // An unreadable list allows nothing: such a plugin is refused with the command that allows it.
        let allowedPlugins: string[] = [];
        if (choice.runner === "claude")
          try {
            allowedPlugins = d.allowedPlugins?.() ?? [];
          } catch (error) {
            console.error("Allowed claude plugins unreadable:", error instanceof Error ? error.message : String(error));
          }
        const plugins = allowedPlugins.length ? { allowedPlugins } : {};
        const inner =
          choice.runner === "codex"
            ? jobs.codex(
                {
                  ...base,
                  authHome: d.authHome,
                  selection: {
                    ...selection,
                    catalog: q.catalog!,
                    ...(choice.reasoning ? { reasoning: choice.reasoning } : {}),
                  },
                },
                prompt,
              )
            : jobs.claude(
                {
                  ...base,
                  home: d.home,
                  selection: { ...selection, ...(choice.reasoning ? { effort: choice.reasoning } : {}) },
                  ...plugins,
                  ...(d.pluginDataDir ? { pluginDataDir: d.pluginDataDir } : {}),
                },
                prompt,
              );
        d.evidence.record({
          taskId,
          role,
          runner: choice.runner,
          version: install.version!,
          sha256: install.sha256!,
          model: choice.model,
          reasoning: choice.reasoning,
          ...plugins,
        });
        return inner.supervise(handle, timeoutMs, signal);
      },
    };
  };
}
