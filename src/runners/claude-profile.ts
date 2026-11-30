import { isAbsolute } from "node:path";
import { runnerEnv } from "./runner-discovery.ts";
import { claudeContainerEnv } from "../runtime/container.ts";
import { pluginVerdict } from "./claude-plugins.ts";

/** The only tools a claude role sees: Office's bridge to the VM executor. */
export const OFFICE_TOOLS = [
  "read_file",
  "write_file",
  "list_directory",
  "run_command",
] as const;
const officeTools = OFFICE_TOOLS.map((t) => `mcp__office__${t}`);

/** Unmodified installed claude, subscription login, no user settings sources.
 * `--bare` is excluded: it never reads the subscription login. `--safe-mode`
 * is excluded: it also disables the Office MCP bridge. */
export function claudeProfile(i: {
  home: string;
  mcpConfig: string;
  model: string;
  effort?: string;
  /** In the Office image, whether the member's token goes in the environment: a run against the real API, never one
   * against the local qualification endpoint (fixture). Never an argument (E9). */
  auth?: boolean;
}): { args: string[]; env: NodeJS.ProcessEnv } {
  if (
    !isAbsolute(i.home) ||
    !isAbsolute(i.mcpConfig) ||
    !/^[A-Za-z0-9][A-Za-z0-9._:\[\]-]{0,127}$/.test(i.model) ||
    (i.effort !== undefined && !/^[a-z]{1,16}$/.test(i.effort))
  )
    throw new Error("INVALID_CLAUDE_PROFILE");
  return {
    args: [
      "-p",
      "--output-format",
      "stream-json",
      "--verbose",
      // Without this flag hook lifecycle events never reach the stream, so a
      // managed or stray hook would run undetected by the per-run guard.
      // SessionEnd hooks never reach it even with the flag (CLI 2.1.280);
      // model discovery's hook listing blocks such a claude instead (D29).
      "--include-hook-events",
      "--strict-mcp-config",
      "--mcp-config",
      i.mcpConfig,
      "--tools",
      "",
      "--allowedTools",
      officeTools.join(","),
      "--setting-sources",
      "",
      "--disable-slash-commands",
      "--no-session-persistence",
      "--permission-mode",
      "dontAsk",
      "--permission-prompts",
      "none",
      "--model",
      i.model,
      ...(i.effort ? ["--effort", i.effort] : []),
    ],
    // A self-update mid-run would replace the qualified binary (SHA drift).
    env: { ...runnerEnv(i.home), ...claudeContainerEnv({ auth: i.auth !== false }), DISABLE_AUTOUPDATER: "1" },
  };
}

const same = (a: unknown, b: string[]) =>
  Array.isArray(a) &&
  a.length === b.length &&
  [...a].sort().join("\n") === [...b].sort().join("\n");

/** The non-builtin plugins the person allowed on this Mac (D1), the home whose claude install they are checked in
 * (D3), and the `--data-dir` the allow command names when the Office does not use the default data root. None
 * allowed: every non-builtin plugin is refused, as before the list existed. */
export type ClaudePlugins = { allowed: string[]; home: string; dataDir?: string };

/** Per-run boundary check of what the CLI actually loaded, before any turn: the stop code, and for a refused plugin
 * the reason the person reads (which plugin, why, how to allow it; never file contents). */
export function claudeInitProblem(
  event: unknown,
  mode: "live" | "fixture",
  plugins: ClaudePlugins = { allowed: [], home: "" },
): { code: string; detail?: string } | null {
  const e = event as Record<string, unknown> | null;
  if (!e || e.type !== "system" || e.subtype !== "init")
    return { code: "CLAUDE_INIT_MISSING" };
  if (!same(e.tools, officeTools)) return { code: "CLAUDE_TOOLS_UNEXPECTED" };
  const servers = Array.isArray(e.mcp_servers) ? e.mcp_servers : [];
  if (servers.length !== 1 || servers[0]?.name !== "office")
    return { code: "CLAUDE_MCP_UNEXPECTED" };
  if (servers[0].status !== "connected") return { code: "CLAUDE_BRIDGE_UNAVAILABLE" };
  const verdict = pluginVerdict(e, plugins);
  if (!verdict.ok) return { code: "CLAUDE_PLUGIN_UNEXPECTED", detail: verdict.detail };
  if (
    (Array.isArray(e.skills) && e.skills.length) ||
    (Array.isArray(e.slash_commands) && e.slash_commands.length)
  )
    return { code: "CLAUDE_SKILL_UNEXPECTED" };
  // Only the subscription login is accepted for live runs; never an API key.
  if (mode === "live" && e.apiKeySource !== "none")
    return { code: "CLAUDE_SUBSCRIPTION_REQUIRED" };
  return null;
}

/** claudeInitProblem's stop code alone. */
export function checkClaudeInit(
  event: unknown,
  mode: "live" | "fixture",
  plugins?: ClaudePlugins,
): string | null {
  return claudeInitProblem(event, mode, plugins)?.code ?? null;
}

export function isHookEvent(event: unknown): boolean {
  const e = event as { type?: unknown; subtype?: unknown } | null;
  return (
    e?.type === "system" &&
    typeof e.subtype === "string" &&
    e.subtype.startsWith("hook_")
  );
}

/** Claude commonly fences a JSON-only answer, sometimes after a sentence of its
 * own. When the message's first ``` opens a ```json (or bare ```) line and a
 * fence line ends the message, the text between is the answer; anything else
 * is left as is. The sentence is discarded, so a report reads the same with or
 * without it. A second block cannot parse as JSON. Content validation is unchanged. */
function unfence(text: string): string {
  const open = text.indexOf("```");
  if (open < 0) return text;
  const m = /^[ \t]*```(?:json)?\n([\s\S]*)\n```\s*$/.exec(text.slice(text.lastIndexOf("\n", open) + 1));
  return m ? m[1] : text;
}

/** A successful Office bridge call as inspection evidence. The location comes
 * from the bridge's first result line (what the executor actually used). */
function toolEvidence(use: { name?: string; input?: { command?: unknown } }, text: string) {
  const name = use.name?.replace(/^mcp__office__/, "");
  if (name === "read_file" || name === "list_directory") {
    const path = /^path: (\/\S*)\n?/.exec(text)?.[1];
    return path ? { type: "file_read", path, status: "completed" } : null;
  }
  if (name === "run_command" && typeof use.input?.command === "string") {
    const cwd = /^exit_code: 0\ncwd: (\/\S*)\n/.exec(text)?.[1];
    return cwd
      ? { type: "command_execution", command: `cd ${cwd} && ${use.input.command}`, exit_code: 0, status: "completed" }
      : null;
  }
  return null;
}
const resultText = (content: unknown): string =>
  typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content.map((c) => (typeof c?.text === "string" ? c.text : "")).join("")
      : "";

/** Epoch seconds stay below this until the year 33658; epoch ms are past it. */
const EPOCH_MS_FLOOR = 1e12;

/** Maps a claude stream onto the controller's single-turn event shape so the
 * existing role report readers stay runner-independent. A failed turn keeps
 * the error kind claude put on the reply it made up itself when the API
 * refused the turn (`rate_limit`, `billing_error`, `authentication_failed`,
 * ...), that reply's text, and when a refused limit resets (epoch ms) (D37). */
export function normalizeClaudeStream(stdout: string): string {
  const out: unknown[] = [{ type: "turn.started" }];
  let completed = false;
  let refusal: { kind: string; message: string } | null = null;
  let resetsAt: number | null = null;
  try {
    const events = stdout
      .split("\n")
      .filter((l) => l.trim())
      .map((l) => JSON.parse(l));
    const results = events.filter((e) => e?.type === "result");
    const uses = new Map<string, { name?: string; input?: { command?: unknown } }>();
    for (const e of events) {
      const content = Array.isArray(e?.message?.content) ? e.message.content : [];
      // Only a refusal that is claude's last reply ended the turn; one it went on from did not, nor did the
      // limit it reported before that.
      if (e?.type === "assistant") {
        refusal =
          typeof e.error === "string" && /^[a-z_]{1,40}$/.test(e.error)
            ? { kind: e.error, message: resultText(e.message?.content) }
            : null;
        if (!refusal) resetsAt = null;
      }
      const limit = e?.type === "rate_limit_event" ? e.rate_limit_info : null;
      // The API's reset headers give seconds; a value already past EPOCH_MS_FLOOR is taken as ms.
      if (limit?.status === "rejected" && Number.isFinite(limit.resetsAt) && limit.resetsAt > 0)
        resetsAt = Math.ceil(limit.resetsAt < EPOCH_MS_FLOOR ? limit.resetsAt * 1000 : limit.resetsAt);
      if (e?.type === "assistant")
        for (const block of content) {
          if (block?.type === "tool_use" && typeof block.id === "string") uses.set(block.id, block);
          if (block?.type === "text" && typeof block.text === "string" && block.text.trim())
            out.push({
              type: "item.completed",
              item: { type: "agent_message", text: unfence(block.text) },
            });
        }
      if (e?.type === "user")
        for (const block of content) {
          const use = block?.type === "tool_result" && uses.get(block.tool_use_id);
          const evidence = use && !block.is_error ? toolEvidence(use, resultText(block.content)) : null;
          if (evidence) out.push({ type: "item.completed", item: evidence });
        }
    }
    completed =
      results.length === 1 &&
      events.at(-1) === results[0] &&
      results[0].subtype === "success" &&
      results[0].is_error === false;
  } catch {
    completed = false;
  }
  const failed = refusal ? { type: "turn.failed", error: { ...refusal, resetsAt } } : { type: "turn.failed" };
  out.push(completed ? { type: "turn.completed" } : failed);
  return out.map((e) => JSON.stringify(e)).join("\n") + "\n";
}
