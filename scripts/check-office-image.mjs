#!/usr/bin/env node
// Checks a built Office image (deploy/office/Dockerfile) before it is published, and is safe to run on any copy of it:
// - it holds only the public root certificates (D1): no certificate-redirecting variable in its environment, nothing in
//   the local certificate folder, the Debian ca-certificates files unmodified, the bundle made of exactly those
//   certificates, and no other PEM certificate anywhere in its filesystem;
// - its programs are the versions the Dockerfile names, the sandbox executor is the qualified one, the kit scanner's
//   engines are where and as that scanner looks for them, and Office starts;
// - it says which commit it was built from (version.json and the revision label), matching --commit when given.
//
//   node scripts/check-office-image.mjs <image> [--commit <40 hex>]
//
// Uses the `docker` on PATH (DOCKER_HOST / DOCKER_CONTEXT apply). Containers run without network and are removed.
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** Variables that would make a program trust certificates beyond the image's public roots. */
export const CA_VARIABLES = [
  "NODE_EXTRA_CA_CERTS",
  "NODE_TLS_REJECT_UNAUTHORIZED",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
  "GIT_SSL_CAINFO",
  "GIT_SSL_CAPATH",
  "GIT_SSL_NO_VERIFY",
  "CURL_CA_BUNDLE",
  "REQUESTS_CA_BUNDLE",
  "NPM_CONFIG_CAFILE",
];

/** The versions deploy/office/Dockerfile pins, read from the file so the check never drifts from it. */
export function pinnedVersions(dockerfile = readFileSync(join(ROOT, "deploy/office/Dockerfile"), "utf8")) {
  const arg = (name) => dockerfile.match(new RegExp(`^ARG ${name}=(\\S+)$`, "m"))?.[1] ?? null;
  return {
    node: dockerfile.match(/^FROM node:(\d+\.\d+\.\d+)-bookworm-slim@sha256:[0-9a-f]{64}$/m)?.[1] ?? null,
    docker: dockerfile.match(/^FROM docker:(\d+\.\d+\.\d+)-cli@sha256:[0-9a-f]{64} AS docker-cli$/m)?.[1] ?? null,
    gh: arg("GH_VERSION"),
    claude: arg("CLAUDE_CODE_VERSION"),
    gitleaks: arg("GITLEAKS_VERSION"),
    opengrep: arg("OPENGREP_VERSION"),
  };
}

// Run inside the image as root, without network: every file up to 4 MiB (bigger ones are program binaries, whose
// built-in roots are their own) that holds a PEM certificate, outside the two folders the other checks verify.
const SWEEP = `
const { readdirSync, lstatSync, readFileSync } = require("node:fs");
const { join } = require("node:path");
const skip = new Set(["/proc", "/sys", "/dev", "/usr/share/ca-certificates", "/etc/ssl/certs"]);
const pem = /-----BEGIN (TRUSTED )?CERTIFICATE-----\\r?\\n[A-Za-z0-9+/]/;
const found = [];
const walk = (dir) => {
  let names;
  try { names = readdirSync(dir); } catch { return; }
  for (const name of names) {
    const path = join(dir, name);
    if (skip.has(path)) continue;
    let s;
    try { s = lstatSync(path); } catch { continue; }
    if (s.isDirectory()) walk(path);
    else if (s.isFile() && s.size <= 4 * 1024 * 1024) {
      try { if (pem.test(readFileSync(path, "latin1"))) found.push(path); } catch {}
    }
  }
};
walk("/");
process.stdout.write(JSON.stringify(found));
`;

// The bundle programs read (/etc/ssl/certs/ca-certificates.crt) holds exactly the Mozilla roots ca-certificates ships,
// and every hashed link in /etc/ssl/certs points into them.
const BUNDLE = `
const { readdirSync, readFileSync, readlinkSync, lstatSync, realpathSync } = require("node:fs");
const { join } = require("node:path");
const blocks = (text) => (text.match(/-----BEGIN CERTIFICATE-----[\\s\\S]*?-----END CERTIFICATE-----/g) ?? []).map((b) => b.replace(/\\s+/g, ""));
const mozilla = "/usr/share/ca-certificates/mozilla";
const shipped = new Set(readdirSync(mozilla).filter((n) => n.endsWith(".crt")).flatMap((n) => blocks(readFileSync(join(mozilla, n), "utf8"))));
const bundle = blocks(readFileSync("/etc/ssl/certs/ca-certificates.crt", "utf8"));
const extra = bundle.filter((b) => !shipped.has(b)).length;
const strays = [];
for (const name of readdirSync("/etc/ssl/certs")) {
  const path = join("/etc/ssl/certs", name);
  if (name === "ca-certificates.crt") continue;
  if (!lstatSync(path).isSymbolicLink()) { strays.push(path); continue; }
  let target;
  try { target = realpathSync(path); } catch { strays.push(path); continue; }
  if (!target.startsWith(mozilla + "/")) strays.push(path);
}
process.stdout.write(JSON.stringify({ shipped: shipped.size, bundle: bundle.length, extra, strays }));
`;

function docker(args, { allowFail = false } = {}) {
  const r = spawnSync("docker", args, { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  if (r.error) throw r.error;
  if (r.status !== 0 && !allowFail) throw new Error(`docker ${args[0]} failed (${r.status}): ${r.stderr.trim()}`);
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

function inImage(image, command, { root = false } = {}) {
  return docker([
    "run", "--rm", "--network", "none", "--pull", "never",
    ...(root ? ["--user", "0"] : []),
    "--entrypoint", command[0], image, ...command.slice(1),
  ], { allowFail: true });
}

export function checkImage(image, { commit = null, versions = pinnedVersions() } = {}) {
  const checks = [];
  const check = (name, ok, detail = null) => checks.push({ name, ok: Boolean(ok), ...(detail === null ? {} : { detail }) });

  const [info] = JSON.parse(docker(["image", "inspect", image]).stdout);
  check("arm64 linux image", info.Architecture === "arm64" && info.Os === "linux", `${info.Os}/${info.Architecture}`);
  const env = info.Config?.Env ?? [];
  const caEnv = env.filter((e) => CA_VARIABLES.includes(e.split("=")[0].toUpperCase()));
  check("no certificate variable in the image environment", caEnv.length === 0, caEnv.map((e) => e.split("=")[0]));
  check("runs as the unprivileged node user", info.Config?.User === "node", info.Config?.User ?? "");
  const label = info.Config?.Labels?.["org.opencontainers.image.revision"] ?? "";
  check("revision label names the commit", label === (commit ?? label), label);

  const local = inImage(image, ["ls", "-A", "/usr/local/share/ca-certificates"], { root: true });
  check("no local certificate added", local.status === 0 && local.stdout.trim() === "", local.stdout.trim() || local.stderr.trim());
  // The slim base leaves documentation out of every package (its dpkg path-exclude), so only those may be missing.
  const verify = inImage(image, ["dpkg", "--verify", "ca-certificates"], { root: true });
  const changed = verify.stdout.split("\n").filter((l) => l.trim() && !/^missing\s+\/usr\/share\/(doc|man)\//.test(l));
  check("ca-certificates files unmodified", (verify.status === 0 || verify.status === 1) && changed.length === 0 && !verify.stderr.trim(), changed.join("\n") || verify.stderr.trim());
  const shares = inImage(image, ["ls", "-A", "/usr/share/ca-certificates"], { root: true });
  check("only the Mozilla roots are shipped", shares.status === 0 && shares.stdout.trim() === "mozilla", shares.stdout.trim());
  const conf = inImage(image, ["grep", "-Ev", "^(#|mozilla/|!mozilla/|$)", "/etc/ca-certificates.conf"], { root: true });
  check("ca-certificates.conf names Mozilla roots only", conf.status === 1 && conf.stdout.trim() === "", conf.stdout.trim());
  const bundleRun = inImage(image, ["node", "-e", BUNDLE], { root: true });
  let bundle = null;
  try { bundle = JSON.parse(bundleRun.stdout); } catch {}
  check(
    "certificate bundle is exactly the shipped roots",
    bundle && bundle.shipped > 0 && bundle.bundle === bundle.shipped && bundle.extra === 0 && bundle.strays.length === 0,
    bundle ?? bundleRun.stderr.trim(),
  );
  const sweepRun = inImage(image, ["node", "-e", SWEEP], { root: true });
  let strays = null;
  try { strays = JSON.parse(sweepRun.stdout); } catch {}
  check("no other certificate in the filesystem", Array.isArray(strays) && strays.length === 0, strays ?? sweepRun.stderr.trim());

  const version = (command, pattern) => {
    const r = inImage(image, command);
    return { ok: r.status === 0 && pattern.test(r.stdout), out: (r.stdout || r.stderr).trim().split("\n")[0] };
  };
  const escape = (v) => String(v).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  for (const [name, command, pattern] of [
    ["node", ["node", "--version"], new RegExp(`^v${escape(versions.node)}\\s*$`)],
    ["claude", ["claude", "--version"], new RegExp(`^${escape(versions.claude)} \\(Claude Code\\)`)],
    ["gh", ["gh", "--version"], new RegExp(`^gh version ${escape(versions.gh)} `)],
    ["docker client", ["docker", "--version"], new RegExp(`^Docker version ${escape(versions.docker)},`)],
    ["git", ["git", "--version"], /^git version \d+\.\d+/],
  ]) {
    const r = version(command, pattern);
    check(`${name} version`, versions[name.split(" ")[0]] !== null && r.ok, r.out);
  }
  // The sandbox's command server is the qualified one (D7): its sha256 as the Dockerfile pins it.
  const executorSha = readFileSync(join(ROOT, "deploy/office/Dockerfile"), "utf8").match(/^ARG CODEX_EXECUTOR_SHA256=([0-9a-f]{64})$/m)?.[1] ?? null;
  const executor = inImage(image, ["node", "-e", 'process.stdout.write(require("node:crypto").createHash("sha256").update(require("node:fs").readFileSync("/usr/local/lib/pazmo-office/codex-exec-server")).digest("hex"))']);
  check("sandbox executor is the qualified one", executorSha !== null && executor.status === 0 && executor.stdout === executorSha, executor.stdout || executor.stderr.trim());
  // The kit scanner's engines (kit-flow-followups D3): where and as that scanner looks for them, at the pinned versions.
  const engines = "/usr/local/lib/pazmo-office/scan-engines/linux-arm64";
  for (const [name, stamp] of [["gitleaks", "VERSION"], ["opengrep", "opengrep.VERSION"]]) {
    const r = inImage(image, ["cat", `${engines}/${stamp}`]);
    check(`${name} engine stamp`, versions[name] !== null && r.status === 0 && r.stdout.trim() === versions[name], (r.stdout || r.stderr).trim());
  }
  const gitleaks = version([`${engines}/gitleaks`, "version"], new RegExp(`^v?${escape(versions.gitleaks)}\\s*$`));
  check("gitleaks engine version", versions.gitleaks !== null && gitleaks.ok, gitleaks.out);
  const opengrepSha = readFileSync(join(ROOT, "deploy/office/Dockerfile"), "utf8").match(/^ARG OPENGREP_SHA256_ARM64=([0-9a-f]{64})$/m)?.[1] ?? null;
  const opengrep = inImage(image, ["node", "-e", `process.stdout.write(require("node:crypto").createHash("sha256").update(require("node:fs").readFileSync("${engines}/opengrep")).digest("hex"))`]);
  check("opengrep engine is the pinned one", opengrepSha !== null && opengrep.status === 0 && opengrep.stdout === opengrepSha, opengrep.stdout || opengrep.stderr.trim());
  const help = inImage(image, ["pazmo-office", "--help"]);
  check("Office starts", help.status === 0 && /^pazmo-office </.test(help.stdout), (help.stdout || help.stderr).trim().split("\n")[0]);
  const versionFile = inImage(image, ["cat", "/opt/pazmo-office/version.json"]);
  let recorded;
  try { recorded = JSON.parse(versionFile.stdout).commit; } catch { recorded = undefined; }
  check(
    "version.json names the commit",
    recorded !== undefined && (commit === null ? recorded === null || /^[0-9a-f]{40}$/.test(recorded) : recorded === commit) && (recorded ?? "") === label,
    recorded,
  );
  return { image, ok: checks.every((c) => c.ok), checks };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  let image = null;
  let commit = null;
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === "--commit" && args[i + 1]) commit = args[(i += 1)];
    else if (!image && !args[i].startsWith("-")) image = args[i];
    else {
      console.error(JSON.stringify({ code: "ARGUMENT", error: `unknown argument: ${args[i]}` }));
      process.exit(2);
    }
  }
  if (!image || (commit !== null && !/^[0-9a-f]{40}$/.test(commit))) {
    console.error(JSON.stringify({ code: "ARGUMENT", error: "usage: check-office-image.mjs <image> [--commit <40 hex>]" }));
    process.exit(2);
  }
  execFileSync("docker", ["image", "inspect", "--format", "{{.Id}}", image], { stdio: "ignore" });
  const result = checkImage(image, { commit });
  console.log(JSON.stringify(result, null, 2));
  process.exitCode = result.ok ? 0 : 1;
}
