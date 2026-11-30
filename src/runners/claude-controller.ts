import { spawn } from "node:child_process";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { verifyControllerBinary } from "./codex-profile.ts";
import {
  claudeInitProblem,
  claudeProfile,
  isHookEvent,
  normalizeClaudeStream,
} from "./claude-profile.ts";
import type { ClaudePlugins } from "./claude-profile.ts";
import { openExecRelay } from "./exec-relay.ts";
import { signalGroup, type CommandResult } from "./command.ts";
import type { RemoteJob } from "./remote-job.ts";

export type ClaudeSelection = {
  binary: string;
  sha256: string;
  model: string;
  effort?: string;
};
const bridge = fileURLToPath(new URL("./claude-tool-bridge.mjs", import.meta.url));
const rawLimit = 4 * 1024 * 1024;

const failed = (error: string, extra: Partial<CommandResult> = {}): CommandResult => ({
  exitCode: null,
  signal: null,
  stdout: "",
  stderr: "",
  timedOut: false,
  error,
  ...extra,
});

/** Runs one claude turn; the first init event is checked before anything else. */
function runClaude(
  binary: string,
  args: string[],
  o: {
    cwd: string;
    env: NodeJS.ProcessEnv;
    prompt: string;
    timeoutMs: number;
    signal: AbortSignal;
    mode: "live" | "fixture";
    plugins: ClaudePlugins;
  },
): Promise<{ exited: boolean; result: CommandResult }> {
  return new Promise((resolve) => {
    const child = spawn(binary, args, {
      cwd: o.cwd,
      env: o.env,
      detached: true,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let raw = "",
      stderr = "",
      pending = "",
      error: string | null = null,
      detail: string | undefined,
      sawInit = false,
      timedOut = false,
      stopping: NodeJS.Timeout | undefined;
    const kill = (signal: NodeJS.Signals) => {
      try {
        if (child.pid) signalGroup(child.pid, signal);
      } catch {}
    };
    // A login refresh the CLI started holds ~/.claude/.oauth_refresh.lock until
    // it ends; the CLI's exit handler releases it on SIGTERM, SIGKILL does not,
    // and every claude after that fails to sign in until the lock is a minute
    // old. SIGKILL is left for a CLI still running after SIGTERM, and for
    // whatever it started that is still running once it has gone. On SIGTERM
    // CLI 2.1.280 waits up to 2 s for a refresh in flight, then exits; on a
    // busy Mac that took up to 9.1 s and 6 s stranded the lock, hence 12 s;
    // superviseRemote's grace covers it.
    // Only a cancel or a timeout gets SIGTERM: the CLI's shutdown also runs
    // SessionEnd hooks, so a stop for something Office refuses (a hook, a wrong
    // init) kills at once, as does any stop once the CLI has already exited.
    const stop = (reason: string) => {
      error ??= reason;
      if (
        (reason !== "CANCELLED" && reason !== "TIMEOUT") ||
        child.exitCode !== null ||
        child.signalCode !== null
      )
        return kill("SIGKILL");
      if (stopping) return;
      kill("SIGTERM");
      stopping = setTimeout(() => kill("SIGKILL"), 12000);
    };
    child.once("exit", () => {
      if (stopping) kill("SIGKILL");
    });
    const timer = setTimeout(() => {
      timedOut = true;
      stop("TIMEOUT");
    }, o.timeoutMs);
    const abort = () => stop("CANCELLED");
    o.signal.addEventListener("abort", abort, { once: true });
    // Decode across chunk boundaries; a split multi-byte character must not corrupt reports.
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      raw += chunk;
      pending += chunk;
      if (raw.length > rawLimit) return stop("OUTPUT_LIMIT");
      let end;
      while ((end = pending.indexOf("\n")) >= 0) {
        const line = pending.slice(0, end);
        pending = pending.slice(end + 1);
        let event;
        try {
          event = JSON.parse(line);
        } catch {
          continue;
        }
        if (isHookEvent(event)) return stop("CLAUDE_HOOK_UNEXPECTED");
        // A CLI shutting down after a cancel may print anything on its way out;
        // only a hook it starts then cuts that shutdown short.
        if (error) continue;
        if (!sawInit && event?.type === "system" && event.subtype === "init") {
          sawInit = true;
          const problem = claudeInitProblem(event, o.mode, o.plugins);
          if (problem) {
            // Office's own words (plugin names, items, the allow command): the person reads them (M2, M4).
            detail = problem.detail;
            if (detail) console.error(`claude stopped at init: ${problem.code}: ${detail}`);
            return stop(problem.code);
          }
        } else if (!sawInit && event?.type !== "system")
          return stop("CLAUDE_INIT_MISSING");
      }
    });
    child.stderr.on("data", (chunk: string) => {
      if (stderr.length < 64 * 1024) stderr += chunk;
    });
    child.stdin.on("error", () => {});
    child.on("error", () => stop("CLAUDE_SPAWN_FAILED"));
    child.on("close", (exitCode, signal) => {
      clearTimeout(timer);
      clearTimeout(stopping);
      o.signal.removeEventListener("abort", abort);
      const stdout = error ? normalizeClaudeStream("") : normalizeClaudeStream(raw);
      if (!error && exitCode === 0 && !stdout.includes('"turn.completed"'))
        error = "MISSING_TURN_COMPLETION";
      resolve({
        exited: true,
        result: { exitCode, signal, stdout, stderr, timedOut, error, ...(error && detail ? { detail } : {}) },
      });
    });
    child.stdin.end(o.prompt);
  });
}

/** Internal, opt-in claude role caller with the same lease/VM ownership as
 * codexJob. Tools exist only as the Office bridge to this job's executor. */
export function claudeJob(
  options: {
    selection: ClaudeSelection;
    binary: string;
    home: string;
    timeoutMs: number;
    openExecutor: (handle: string) => ChildProcessWithoutNullStreams;
    mode?: "live" | "fixture";
    /** Fixture-only additions (fake API endpoint); refused for live runs. */
    env?: NodeJS.ProcessEnv;
    /** The non-builtin plugins the person allowed on this Mac, read for this run; checked in `home`'s claude. */
    allowedPlugins?: string[];
    /** The Office's data root when it is not the default: the refusal's allow command names it. */
    pluginDataDir?: string;
  },
  prompt: string,
): RemoteJob {
  const mode = options.mode ?? "live";
  if (
    !prompt.trim() ||
    Buffer.byteLength(prompt) > 128 * 1024 ||
    !Number.isSafeInteger(options.timeoutMs) ||
    options.timeoutMs < 1 ||
    (mode === "live" && options.env) ||
    (options.allowedPlugins !== undefined &&
      (!Array.isArray(options.allowedPlugins) || !options.allowedPlugins.every((p) => typeof p === "string"))) ||
    (options.pluginDataDir !== undefined &&
      (typeof options.pluginDataDir !== "string" || !isAbsolute(options.pluginDataDir) || /[\u0000-\u001f\u007f]/.test(options.pluginDataDir)))
  )
    throw new Error("INVALID_CLAUDE_JOB");
  return {
    binary: options.binary,
    timeoutMs: options.timeoutMs,
    async supervise(handle, timeoutMs, signal) {
      if (signal.aborted) return { closed: true, result: failed("CANCELLED") };
      const { selection } = options;
      verifyControllerBinary(selection.binary, selection.sha256);
      const root = realpathSync(mkdtempSync(join(tmpdir(), "pazmo-claude-controller-")));
      const failure = new AbortController();
      let relay: Awaited<ReturnType<typeof openExecRelay>> | undefined;
      let run: Awaited<ReturnType<typeof runClaude>> | undefined;
      let closed = false;
      try {
        relay = await openExecRelay(
          () => options.openExecutor(handle),
          () => failure.abort(),
        );
        const mcpConfig = join(root, "mcp.json");
        writeFileSync(
          mcpConfig,
          JSON.stringify({
            mcpServers: { office: { command: process.execPath, args: [bridge, relay.url] } },
          }),
          { mode: 0o600, flag: "wx" },
        );
        const profile = claudeProfile({
          home: options.home,
          mcpConfig,
          model: selection.model,
          ...(selection.effort ? { effort: selection.effort } : {}),
          auth: mode === "live",
        });
        run = await runClaude(selection.binary, profile.args, {
          cwd: root,
          env: { ...profile.env, ...(mode === "fixture" ? options.env : {}) },
          prompt,
          timeoutMs,
          signal: AbortSignal.any([signal, failure.signal]),
          mode,
          plugins: {
            allowed: options.allowedPlugins ?? [],
            home: options.home,
            ...(options.pluginDataDir ? { dataDir: options.pluginDataDir } : {}),
          },
        });
      } finally {
        closed = (await relay?.close()) ?? true;
        closed = closed && run?.exited !== false;
        if (closed) rmSync(root, { recursive: true, force: true });
      }
      if (!run) throw new Error("CONTROLLER_RESULT_MISSING");
      let result = run.result;
      // A transport failure is the cause of any abort it triggered.
      const transport = relay?.failure();
      // An init refusal's reason explains that refusal only.
      if (transport) {
        const { detail: _refusal, ...rest } = result;
        result = { ...rest, error: transport, stdout: normalizeClaudeStream("") };
      }
      return { closed, result };
    },
  };
}
