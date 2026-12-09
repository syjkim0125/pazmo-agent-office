#!/usr/bin/env node
// Usage: node scripts/qa-office-images.mjs --home <test home> [--name pazmo-qa] [--commit-a <40 hex>] [--commit-b <40 hex>]
//          [--source HEAD] [--ca <pem>|none] [--keep-local]
//
// QA fixture (office-in-container Q1, Q3, Q4, Q7 a; docs/qa.md "Test Office images"): the two test Office images in a
// temporary registry inside the test Office VM, where the install line and the Office pull them with
// PAZMO_QA_IMAGE_REPOSITORY=localhost:5000/pazmo-office (D21).
//   - The VM is the Colima profile --name (default pazmo-qa, the PAZMO_QA_NAME of the install line) under
//     <home>/.colima, the folder the install line uses with HOME=<home>. It is started with the install line's options
//     when it is not on; a test home has its own VM, so each test home needs its own run (or the same <home>/.colima).
//   - The registry is the container <name>-registry (registry 2.8.3, fixed by digest, restarted with the VM) at
//     localhost:5000 inside the VM.
//   - Both images are built inside the VM from `git archive <source>` of this checkout (default HEAD, so uncommitted
//     changes are not in them) with deploy/office/Dockerfile for linux/arm64, one with OFFICE_COMMIT=<commit A>
//     (default: the source commit) and one with <commit B> (default: its parent); they differ only in the commit
//     they name. They are pushed as localhost:5000/pazmo-office:<commit>, the tag the install line and the Office
//     pull for the Hub's PAZMO_OFFICE_COMMIT.
//   - The company certificate (--ca, default ~/.pazmo-probe/corp-ca.pem of this user when it is there) goes to the
//     build only as the build secret extra_ca, which no image layer keeps (D1), and to the VM's docker for pulls from
//     docker.io and ghcr.io, as the install line does.
//   - Afterwards the VM keeps no local copy of the two images (unless --keep-local): the install line and the Office
//     pull them from the registry, as from ghcr.io.
// It refuses the Colima profile pazmo-office (this Mac's own Office VM). The last line is RESULT: OK or FAILED.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { userInfo } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, refuse, report, runFixture } from "./qa-hub-client.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const BREW = "/opt/homebrew";
const REPOSITORY = "localhost:5000/pazmo-office";
export const REGISTRY_IMAGE = "registry:2.8.3@sha256:a3d8aaa63ed8681a604f1dea0aa03f100d5895b6a58ace528858a7b332415373";
/** What the image's build reads (.dockerignore's allowlist), never a certificate or env file. */
const CONTEXT = [".dockerignore", "deploy/office/Dockerfile", "package.json", "package-lock.json", "LICENSE", "LICENSING.md", "THIRD_PARTY_NOTICES.md", "licenses/office-image", "bin", "assets", "skills", "src", "upstream"];
const EXCLUDE = ["**/*.pem", "**/*.crt", "**/*.cer", "**/*.key", "**/.env", "**/.env.*"].map((g) => `:(exclude,glob)${g}`);
const COMMIT = /^[0-9a-f]{40}$/;
/** The install line's Office VM options (src/hub/installer.ts start_vm). */
const VM_OPTIONS = ["--vm-type", "vz", "--cpu", "2", "--memory", "4", "--disk", "20", "--mount", "none", "--activate=false", "--ssh-config=false", "--ssh-agent=false", "--port-forwarder", "none"];

/** A QA profile name (D21), or this Mac's probe VM; never pazmo-office. */
export function profileName(value = "pazmo-qa") {
  if (!/^pazmo-(qa|probe)(-[a-z0-9]{1,12})?$/.test(value)) refuse(`--name ${value} is not a QA Office VM (pazmo-qa or pazmo-qa-<1 to 12 lowercase letters or digits>)`);
  return value;
}

function sh(exe, args, o = {}) {
  const result = spawnSync(exe, args, { maxBuffer: 1024 * 1024 * 1024, ...o });
  if (result.error) refuse(`${exe} ${args[0] ?? ""} did not run: ${result.error.message}`);
  return { status: result.status, raw: result.stdout, stdout: result.stdout?.toString() ?? "", stderr: result.stderr?.toString() ?? "" };
}

function vm(home, name) {
  const colimaHome = join(home, ".colima");
  const dockerConfig = join(home, ".pazmo", "docker");
  mkdirSync(dockerConfig, { recursive: true });
  const env = { HOME: home, COLIMA_HOME: colimaHome, DOCKER_CONFIG: dockerConfig, PATH: `${BREW}/bin:/usr/bin:/bin:/usr/sbin:/sbin`, LANG: "en_US.UTF-8", TMPDIR: process.env.TMPDIR ?? "/tmp" };
  const socket = `unix://${join(colimaHome, name, "docker.sock")}`;
  const docker = (args, o = {}) => sh(`${BREW}/bin/docker`, ["--host", socket, ...args], { env, ...o });
  /** A shell command in the VM, from / (the VM has no folder of this Mac). */
  const inVm = (command, o = {}) => sh(`${BREW}/bin/colima`, ["ssh", "--profile", name, "--", "sh", "-c", command], { env, cwd: "/", ...o });
  return { colimaHome, env, docker, inVm, socket };
}

function must(result, what) {
  if (result.status !== 0) refuse(`${what} failed: ${(result.stderr || result.stdout).trim().split("\n").slice(-3).join(" | ")}`);
  return result.stdout.trim();
}

async function main(o) {
  if (!o.home) refuse("--home <test home> is needed, such as --home /tmp/pq (the HOME the install line runs with)");
  const home = resolve(o.home);
  const name = profileName(o.name);
  const v = vm(home, name);

  const source = must(sh("git", ["-C", ROOT, "rev-parse", "--verify", `${o.source ?? "HEAD"}^{commit}`]), `git rev-parse ${o.source ?? "HEAD"}`);
  const commitA = o["commit-a"] ?? source;
  const commitB = o["commit-b"] ?? must(sh("git", ["-C", ROOT, "rev-parse", "--verify", `${source}^`]), "git rev-parse of the source's parent");
  for (const [flag, c] of [["--commit-a", commitA], ["--commit-b", commitB]]) if (!COMMIT.test(c)) refuse(`${flag} must be 40 lowercase hex characters`);
  if (commitA === commitB) refuse("commit A and commit B must differ");

  let ca = o.ca;
  if (ca === undefined) {
    const probe = join(userInfo().homedir, ".pazmo-probe", "corp-ca.pem");
    ca = existsSync(probe) ? probe : "none";
  }
  if (ca !== "none" && !existsSync(ca)) refuse(`--ca ${ca} does not exist`);

  // The Office VM, as the install line starts it.
  let vmState = "on";
  if (v.docker(["version", "--format", "{{.Server.Version}}"]).status !== 0) {
    console.error(`==> Office VM ${name} (COLIMA_HOME=${v.colimaHome}) 켜기`);
    must(sh(`${BREW}/bin/colima`, ["start", name, ...VM_OPTIONS], { env: v.env, cwd: "/", stdio: ["ignore", 2, "pipe"] }), `colima start ${name}`);
    vmState = "started";
  }

  // The company certificate for the VM's pulls, where the install line puts it (it rewrites the same files).
  if (ca !== "none")
    must(
      v.inVm(`sudo sh -c 'set -e; t=$(mktemp); cat >"$t"; for r in ghcr.io docker.io registry-1.docker.io; do d=/etc/docker/certs.d/$r; mkdir -p "$d"; install -m 0644 "$t" "$d/ca.crt"; done; rm -f "$t"'`, { input: readFileSync(ca) }),
      "putting the company certificate in the VM's docker",
    );

  // The registry, kept across VM restarts.
  const registry = `${name}-registry`;
  const running = v.docker(["container", "inspect", "--format", "{{.State.Running}}", registry]).stdout.trim();
  if (running === "false") must(v.docker(["start", registry]), `docker start ${registry}`);
  if (running === "") {
    console.error(`==> 레지스트리 ${registry} (localhost:5000)`);
    must(v.docker(["run", "-d", "--name", registry, "--restart", "always", "-p", "127.0.0.1:5000:5000", REGISTRY_IMAGE]), `docker run ${registry}`);
  }

  // The build context and the secret go to a folder of their own in the VM, removed afterwards.
  const dir = must(v.inVm("mktemp -d /tmp/pazmo-qa-images.XXXXXX"), "mktemp in the VM");
  if (!/^\/tmp\/pazmo-qa-images\.[A-Za-z0-9]+$/.test(dir)) refuse(`unexpected folder ${dir} in the VM`);
  const images = [];
  try {
    const tar = sh("git", ["-C", ROOT, "archive", "--format=tar", source, "--", ...CONTEXT, ...EXCLUDE]);
    must(tar, "git archive of the build context");
    must(v.inVm(`mkdir ${dir}/ctx && tar -x -C ${dir}/ctx`, { input: tar.raw }), "copying the build context to the VM");
    const secret = ca === "none" ? "" : ` --secret id=extra_ca,src=${dir}/ca.pem`;
    if (ca !== "none") must(v.inVm(`umask 077 && cat >${dir}/ca.pem`, { input: readFileSync(ca) }), "copying the build secret to the VM");
    for (const [label, commit] of [["A", commitA], ["B", commitB]]) {
      const tag = `${REPOSITORY}:${commit}`;
      console.error(`==> 이미지 ${label} 만들기: ${tag}`);
      must(
        v.inVm(`docker buildx build --progress=plain --platform linux/arm64 -f ${dir}/ctx/deploy/office/Dockerfile --build-arg OFFICE_COMMIT=${commit}${secret} -t ${tag} --load ${dir}/ctx`, {
          stdio: ["ignore", 2, 2],
        }),
        `building image ${label}`,
      );
      const built = must(v.docker(["image", "inspect", "--format", '{{index .Config.Labels "org.opencontainers.image.revision"}}', tag]), `docker image inspect ${tag}`);
      if (built !== commit) refuse(`image ${label} names ${built || "no commit"}, not ${commit}`);
      must(v.docker(["push", tag]), `docker push ${tag}`);
      const digest = must(v.docker(["image", "inspect", "--format", "{{range .RepoDigests}}{{println .}}{{end}}", tag]), `the digest of ${tag}`)
        .split("\n")
        .find((d) => d.startsWith(`${REPOSITORY}@`));
      images.push({ label, commit, tag, digest: digest?.slice(REPOSITORY.length + 1) ?? "unknown" });
    }
  } finally {
    v.inVm(`rm -rf ${dir}`);
  }

  // No local copy: what the install line and the Office get comes from the registry. A copy a container runs stays.
  let local = "kept (--keep-local)";
  if (!o["keep-local"]) {
    const kept = [];
    for (const image of images) {
      if (v.docker(["image", "rm", image.tag]).status !== 0) kept.push(image.label);
      else {
        // The registry serves it back, then the copy goes again.
        must(v.docker(["pull", image.tag]), `pulling ${image.tag} back from the registry`);
        v.docker(["image", "rm", image.tag]);
      }
    }
    local = kept.length ? `removed, except ${kept.join(", ")} (a container runs it)` : "removed (pulled back once from the registry to check it, then removed)";
  }
  report([
    ["Office VM", `${name} under ${v.colimaHome} (${vmState}); docker ${v.socket}`],
    ["registry", `${registry} at localhost:5000 inside the VM (${REGISTRY_IMAGE.split("@")[0]})`],
    ["built from", `${source} (git ${o.source ?? "HEAD"} of ${ROOT})`],
    ["company certificate", ca === "none" ? "none" : `${ca} (build secret and the VM's docker only)`],
    ...images.map((i) => [`image ${i.label}`, `${i.tag} (label ${i.commit}, digest ${i.digest})`]),
    ["local copies in the VM", local],
    ["install line", `HOME=${home} PAZMO_QA_NAME=${name} PAZMO_QA_IMAGE_REPOSITORY=${REPOSITORY}, with the Hub's PAZMO_OFFICE_COMMIT=${commitA} (A) or ${commitB} (B)`],
  ]);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await runFixture(async () => {
    const { options, words } = parseArgs(process.argv.slice(2), { values: ["home", "name", "commit-a", "commit-b", "source", "ca"], flags: ["keep-local"] });
    if (words.length) refuse(`unexpected ${words.join(" ")}`);
    await main(options);
  });
}
