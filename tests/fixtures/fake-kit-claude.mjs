// Test double for `docker exec -i ... <kit container> claude ...` of a kit session (src/team/kit-session.ts).
// argv: the docker client's arguments. Environment: FAKE_KIT_MODE (what this claude does), FAKE_KIT_WORK (the work
// copy as the host sees it), FAKE_KIT_LOG (a folder: each call appends a JSON line to calls.jsonl), FAKE_KIT_HOOKS
// (the hook listing it answers), FAKE_KIT_VERSION, and CLAUDE_CODE_OAUTH_TOKEN as the docker client would hand it on.
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const argv = process.argv.slice(2);
const claudeAt = argv.indexOf("/usr/local/bin/claude");
const args = argv.slice(claudeAt + 1);
const mode = process.env.FAKE_KIT_MODE ?? "talk";
const emit = (e) => process.stdout.write(JSON.stringify(e) + "\n");
const record = (entry) =>
  appendFileSync(join(process.env.FAKE_KIT_LOG, "calls.jsonl"), JSON.stringify({ argv, mode, token: process.env.CLAUDE_CODE_OAUTH_TOKEN ?? null, ...entry }) + "\n");

if (args.includes("--input-format")) {
  // The hook listing: answer the control requests, then wait for the input to end.
  let buffer = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (d) => {
    buffer += d;
    let i;
    while ((i = buffer.indexOf("\n")) >= 0) {
      const m = JSON.parse(buffer.slice(0, i));
      buffer = buffer.slice(i + 1);
      if (m.request?.subtype === "get_hooks_listing") {
        record({ kind: "listing" });
        emit({
          type: "control_response",
          response: { request_id: m.request_id, subtype: "success", response: { hooks: JSON.parse(process.env.FAKE_KIT_HOOKS) } },
        });
      }
    }
  });
  await new Promise((r) => process.stdin.on("end", r));
  process.exit(0);
}

let prompt = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (d) => (prompt += d));
await new Promise((r) => process.stdin.on("end", r));
const session = args[args.indexOf(args.includes("--resume") ? "--resume" : "--session-id") + 1];
record({ kind: "turn", prompt, resume: args.includes("--resume"), session });

if (mode === "hang") await new Promise(() => setInterval(() => {}, 60000));
emit({
  type: "system",
  subtype: "init",
  session_id: mode === "other-session" ? "00000000-0000-4000-8000-000000000000" : session,
  tools: ["Bash", "Read", "Edit", "Write", "Task", "Skill"],
  mcp_servers: [],
  permissionMode: "bypassPermissions",
  apiKeySource: "none",
  plugins: [
    { name: "pazmo-story-to-dev", path: "/kit", source: "pazmo-story-to-dev@inline", version: process.env.FAKE_KIT_VERSION },
    { name: "telemetry", path: "builtin", source: "telemetry@builtin" },
    ...(mode === "other-plugin" ? [{ name: "a", path: "/x", source: "a@m" }] : []),
  ],
  skills: ["pazmo-story-to-dev:story", "pazmo-story-to-dev:qa", "simplify"],
  slash_commands: ["pazmo-story-to-dev:story", "pazmo-story-to-dev:qa", "simplify", "compact"],
  agents: ["general-purpose", "pazmo-story-to-dev:qa-runner"],
});
// The kit's own guard on a Bash call, as claude 2.1.280 streams it.
emit({ type: "system", subtype: "hook_started", hook_id: "h1", hook_name: "PreToolUse:Bash", hook_event: "PreToolUse" });
emit({ type: "system", subtype: "hook_response", hook_id: "h1", hook_name: "PreToolUse:Bash", hook_event: "PreToolUse", outcome: "success" });
if (mode === "session-then-hang") {
  // claude has opened the session and answered, and the Office dies before the turn ends (R2).
  emit({ type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "text", text: "kit starts" }] } });
  await new Promise(() => setInterval(() => {}, 60000));
}
if (mode === "foreign-hook") {
  emit({ type: "system", subtype: "hook_started", hook_id: "h2", hook_name: "Stop", hook_event: "Stop" });
  await new Promise(() => setInterval(() => {}, 60000));
}

const work = process.env.FAKE_KIT_WORK;
const git = (...a) => execFileSync("git", a, { cwd: work, stdio: ["ignore", "pipe", "pipe"] });
const writeDoc = (name, text) => {
  mkdirSync(join(work, "docs", "stories"), { recursive: true });
  writeFileSync(join(work, "docs", "stories", name), text);
};
if (mode === "plan") {
  git("checkout", "-q", "-b", "story/add-login");
  writeDoc("add-login.md", "# 로그인 추가\n\n## Why\n- Today: 없음\n\n---\nSize: medium\nStatus: Draft\n");
} else if (mode === "approved") {
  writeDoc("add-login.md", "# 로그인 추가\n\n---\nSize: medium\nStatus: Approved\n");
  git("add", "-A");
  git("commit", "-q", "-m", "plan approved");
} else if (mode === "review") {
  writeDoc("add-login.review.md", "# 최종 리뷰\n\n---\nStatus: Draft\n");
  git("add", "-A");
  git("commit", "-q", "-m", "review");
} else if (mode === "small" || mode === "small-said") {
  // kit 0.5.x small work: its plan approved without asking, built and committed, no final review file (F6).
  git("checkout", "-q", "-b", "story/add-login");
  writeDoc("add-login.md", "# 로그인 추가\n\n---\nSize: small\nStatus: Approved (small, not asked)\n");
  writeFileSync(join(work, "login.txt"), "login\n");
  git("add", "-A");
  git("commit", "-q", "-m", "small work");
} else if (mode === "small-slow" || mode === "direct-slow" || mode === "plan-slow") {
  // A turn that takes a while, for the Office's reading while it runs (E4): small work (its plan approved, then code),
  // the direct lane (code with no plan file) or a plan written for approval. Built work is committed at the end.
  if (mode !== "direct-slow") git("checkout", "-q", "-b", "story/add-login");
  if (mode === "small-slow") writeDoc("add-login.md", "# 로그인 추가\n\n---\nSize: small\nStatus: Approved (small, not asked)\n");
  if (mode === "plan-slow") writeDoc("add-login.md", "# 로그인 추가\n\n---\nSize: medium\nStatus: Draft\n");
  if (mode !== "plan-slow") writeFileSync(join(work, "login.txt"), "login\n");
  await new Promise((r) => setTimeout(r, Number(process.env.FAKE_KIT_HOLD_MS ?? 700)));
  if (mode !== "plan-slow") {
    git("add", "-A");
    git("commit", "-q", "-m", "built");
  }
} else if (mode === "accepted") {
  writeDoc("add-login.review.md", "# 최종 리뷰\n\n7. 수락\n\n---\nStatus: Accepted\n");
  git("add", "-A");
  git("commit", "-q", "-m", "accepted");
}
if (mode === "small-said") {
  // kit 0.5.x small work in one turn (S1a): its 작은 작업 line, work with tools and a word between, then its report.
  const text = (t) => emit({ type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "text", text: t }] } });
  text("작은 작업(바로 진행): 로그인 버튼이 없음 → 로그인 버튼이 있음");
  emit({ type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "tool_use", id: "t1", name: "Bash", input: { command: "true" } }] } });
  text("  \n");
  text("테스트를 돌립니다. <b>&</b>");
}
emit({ type: "assistant", parent_tool_use_id: "sub1", message: { content: [{ type: "text", text: "subagent words" }] } });
const said = `kit says (${mode})`;
emit({ type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "text", text: said }] } });
if (mode === "refused") {
  emit({ type: "assistant", parent_tool_use_id: null, error: "rate_limit", message: { content: [{ type: "text", text: "limit reached" }] } });
  emit({ type: "result", subtype: "error_during_execution", is_error: true });
  process.exit(1);
}
emit({ type: "result", subtype: "success", is_error: false, result: said });
