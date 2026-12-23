#!/usr/bin/env node
// Test double for the docker client the recording run uses (src/team/tracker-record.ts, tracker-records-kit-plans T3).
// `run -i --rm ... <image>` starts the fake tracker MCP server (tests/fixtures/fake-tracker-mcp/server.mjs) over stdio
// the way docker would start its container: with only the variables `-e NAME` forwards from this client's environment,
// `-e NAME=value` and the `--env-file` lines (and PATH). Settings of the double itself (from its environment):
//   FAKE_DOCKER_DIR   a folder: `argv.jsonl` gets every invocation's arguments, `containers/` the running containers,
//                     `images` the images present (one per line), `pulled` the images pulled,
//                     `image.env` the variables built into the image (its ENV; `NAME=value` lines)
//   FAKE_DOCKER_PULL_FAIL=1   `pull` fails
//   FAKE_DOCKER_DAEMON        what `info` names (default colima-pazmo-office)
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const server = fileURLToPath(new URL("./fake-tracker-mcp/server.mjs", import.meta.url));
const dir = process.env.FAKE_DOCKER_DIR;
if (!dir) {
  process.stderr.write("FAKE_DOCKER_DIR is not set\n");
  process.exit(2);
}
mkdirSync(join(dir, "containers"), { recursive: true });
let args = process.argv.slice(2);
appendFileSync(join(dir, "argv.jsonl"), JSON.stringify(args) + "\n");
while (args[0] === "--config" || args[0] === "--host") args = args.slice(2);
const [command, ...rest] = args;
const images = () => (existsSync(join(dir, "images")) ? readFileSync(join(dir, "images"), "utf8").split("\n").filter(Boolean) : []);

if (command === "info") {
  process.stdout.write((process.env.FAKE_DOCKER_DAEMON ?? "colima-pazmo-office") + "\n");
} else if (command === "image" && rest[0] === "inspect") {
  const image = rest.at(-1);
  if (!images().includes(image)) {
    process.stderr.write(`Error: No such image: ${image}\n`);
    process.exit(1);
  }
  process.stdout.write("sha256:" + "0".repeat(64) + "\n");
} else if (command === "pull") {
  const image = rest.at(-1);
  if (process.env.FAKE_DOCKER_PULL_FAIL === "1") {
    process.stderr.write(`Error response from daemon: pull access denied for ${image.split("@")[0]}\n`);
    process.exit(1);
  }
  appendFileSync(join(dir, "pulled"), image + "\n");
  appendFileSync(join(dir, "images"), image + "\n");
} else if (command === "ps") {
  const filter = rest[rest.indexOf("--filter") + 1] ?? "";
  const [, label] = filter.split("label=");
  for (const id of readdirSync(join(dir, "containers"))) {
    const labels = JSON.parse(readFileSync(join(dir, "containers", id), "utf8")).labels;
    if (labels.some((l) => l === label || l.startsWith(label + "="))) process.stdout.write(id + "\n");
  }
} else if (command === "rm") {
  rmSync(join(dir, "containers", rest.at(-1)), { force: true });
  appendFileSync(join(dir, "removed"), rest.at(-1) + "\n");
} else if (command === "run") {
  const env = { PATH: process.env.PATH ?? "/usr/bin:/bin" };
  const envFile = (path) => {
    for (const line of readFileSync(path, "utf8").split("\n").filter(Boolean)) env[line.slice(0, line.indexOf("="))] = line.slice(line.indexOf("=") + 1);
  };
  if (existsSync(join(dir, "image.env"))) envFile(join(dir, "image.env"));
  const labels = [];
  let name = `c${process.pid}`;
  let i = 0;
  for (; i < rest.length; i++) {
    const a = rest[i];
    if (!a.startsWith("-")) break;
    const v = rest[i + 1];
    if (a === "-i" || a === "--rm") continue;
    i++;
    if (a === "-e") {
      const at = v.indexOf("=");
      if (at >= 0) env[v.slice(0, at)] = v.slice(at + 1);
      else if (process.env[v] !== undefined) env[v] = process.env[v];
    } else if (a === "--env-file") envFile(v);
    else if (a === "--label") labels.push(v);
    else if (a === "--name") name = v;
  }
  const image = rest[i];
  if (!images().includes(image)) {
    process.stderr.write(`Unable to find image '${image}' locally\n`);
    process.exit(125);
  }
  writeFileSync(join(dir, "containers", name), JSON.stringify({ labels, env: Object.keys(env) }));
  // A container that does not go away by itself is what a stopped Office leaves: FAKE_DOCKER_KEEP keeps it listed.
  const child = spawn(process.execPath, [server], { env, stdio: "inherit" });
  child.on("exit", (code) => {
    if (process.env.FAKE_DOCKER_KEEP !== "1") rmSync(join(dir, "containers", name), { force: true });
    process.exit(code ?? 1);
  });
} else {
  process.stderr.write(`fake docker: unknown command ${command}\n`);
  process.exit(2);
}
