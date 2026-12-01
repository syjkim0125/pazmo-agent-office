import { spawn } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { claudeProfile } from "./claude-profile.ts";
import { signalGroup } from "./command.ts";
import { CLAUDE_STOP_MS } from "./runner-models.ts";

/** How long a read of claude's init event waits for it. */
export const INIT_TIMEOUT_MS = 30000;

/**
 * The init event of `binary` started the way Office starts claude (same arguments and environment, in an empty
 * folder, with an MCP server that does nothing), read up to that event; then the claude is stopped with its process
 * group before this returns. Null when there is none within `timeoutMs`.
 *
 * The stop is SIGTERM first: a login refresh the CLI started holds `~/.claude/.oauth_refresh.lock` until its exit
 * handler runs, and SIGKILL skips that handler, so the next claude (the team Office the install line starts next)
 * could not sign in for a minute (see `runner-models.ts`). SIGKILL is left for a CLI that ignores SIGTERM. A Ctrl-C,
 * SIGTERM or SIGHUP to this process meanwhile stops the claude too (it is in its own process group, so the terminal's
 * signal does not reach it) before this process ends. `trapSignals: false` leaves the process's signals alone: a team
 * Office reads the init in a running service whose SIGTERM is its own graceful stop. `abort` ends the read early the
 * way the timeout does: the claude's process group is stopped and the folder removed before this returns null.
 */
export async function readClaudeInit(
  binary: string,
  home: string,
  timeoutMs = INIT_TIMEOUT_MS,
  stopMs: { term: number; kill: number } = CLAUDE_STOP_MS,
  trapSignals = true,
  abort?: AbortSignal,
): Promise<unknown | null> {
  return readClaudeUntil(binary, home, (event) => (isInit(event) ? event : undefined), {
    timeoutMs,
    stopMs,
    trapSignals,
    abort,
    model: "default",
  });
}

const isInit = (event: unknown) => {
  const e = event as { type?: unknown; subtype?: unknown } | null;
  return e?.type === "system" && e.subtype === "init";
};

/**
 * `readClaudeInit`'s claude, read event by event until `pick` gives a value (not undefined), which this returns once
 * the claude is stopped; null when the claude ends, the time is up or `abort` fires first. `model` is the one the
 * claude is started with.
 */
export async function readClaudeUntil<T>(
  binary: string,
  home: string,
  pick: (event: unknown) => T | undefined,
  o: { timeoutMs: number; stopMs?: { term: number; kill: number }; trapSignals?: boolean; abort?: AbortSignal; model: string },
): Promise<T | null> {
  const { timeoutMs, abort } = o;
  const stopMs = o.stopMs ?? CLAUDE_STOP_MS;
  const trapSignals = o.trapSignals ?? true;
  if (abort?.aborted) return null;
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "pazmo-plugin-review-")));
  const mcpConfig = join(dir, "mcp.json");
  writeFileSync(mcpConfig, JSON.stringify({ mcpServers: { office: { command: process.execPath, args: ["-e", "0"] } } }), {
    mode: 0o600,
    flag: "wx",
  });
  const profile = claudeProfile({ home, mcpConfig, model: o.model });
  const child = spawn(binary, profile.args, { cwd: dir, env: profile.env, detached: true, stdio: ["pipe", "pipe", "ignore"] });
  const exited = new Promise<void>((resolve) => {
    child.once("exit", () => resolve());
    child.once("error", () => resolve());
  });
  const exitWithin = (ms: number) => {
    let timer: NodeJS.Timeout | undefined;
    return Promise.race([
      exited.then(() => true),
      new Promise<boolean>((resolve) => (timer = setTimeout(() => resolve(false), ms))),
    ]).finally(() => clearTimeout(timer));
  };
  const signal = (name: NodeJS.Signals) => {
    try {
      if (child.pid) signalGroup(child.pid, name);
    } catch {
      // Already gone.
    }
  };
  const running = () => !!child.pid && child.exitCode === null && child.signalCode === null;
  const stop = async () => {
    if (!running()) return;
    signal("SIGTERM");
    if (await exitWithin(stopMs.term)) return;
    signal("SIGKILL");
    await exitWithin(stopMs.kill);
  };
  // Interrupted: stop the claude, remove the folder, end like an interrupted command.
  const interrupted = (name: NodeJS.Signals) => {
    signal("SIGTERM");
    rmSync(dir, { recursive: true, force: true });
    process.exit(name === "SIGINT" ? 130 : name === "SIGHUP" ? 129 : 143);
  };
  const signals = trapSignals ? (["SIGINT", "SIGTERM", "SIGHUP"] as const) : [];
  for (const s of signals) process.once(s, interrupted);
  try {
    const event = await new Promise<T | null>((resolve) => {
      let buffer = "";
      const timer = setTimeout(() => resolve(null), timeoutMs);
      const aborted = () => settle(null);
      const settle = (value: T | null) => {
        clearTimeout(timer);
        abort?.removeEventListener("abort", aborted);
        resolve(value);
      };
      abort?.addEventListener("abort", aborted, { once: true });
      /** One line of its output: the value it gives, or undefined. */
      const read = (line: string): T | undefined => {
        let parsed: unknown;
        try {
          parsed = JSON.parse(line);
        } catch {
          return undefined; // Not a JSON line.
        }
        return pick(parsed);
      };
      // Its last lines may still be on their way when it exits: the read ends once its output has closed too, and its
      // last line counts even without a newline after it.
      const closed = new Promise<void>((done) => child.stdout.once("close", () => done()));
      Promise.all([exited, closed]).then(() => {
        const last = buffer.trim() ? read(buffer) : undefined;
        buffer = "";
        settle(last === undefined ? null : last);
      });
      child.once("error", () => settle(null));
      child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
        buffer += chunk;
        let i;
        while ((i = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, i);
          buffer = buffer.slice(i + 1);
          const value = read(line);
          if (value !== undefined) return settle(value);
        }
      });
      child.stdin.on("error", () => {});
      child.stdin.end("Reply with the single word ok.");
    });
    await stop();
    return event;
  } finally {
    await stop();
    for (const s of signals) process.off(s, interrupted);
    rmSync(dir, { recursive: true, force: true });
  }
}
