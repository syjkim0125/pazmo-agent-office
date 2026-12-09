import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OFFICE_IMAGE_REPOSITORY, officeImage } from "../src/team/office-image.ts";
import { CA_VARIABLES, pinnedVersions } from "../scripts/check-office-image.mjs";

const ROOT = new URL("..", import.meta.url).pathname;
const DOCKERFILE = readFileSync(join(ROOT, "deploy/office/Dockerfile"), "utf8");
const WORKFLOW = readFileSync(join(ROOT, ".github/workflows/office-image.yml"), "utf8");
const IGNORE = readFileSync(join(ROOT, ".dockerignore"), "utf8");

/** Dockerfile instructions, with continuation lines joined and heredoc bodies attached to their RUN. */
function instructions(text) {
  const out = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    let line = lines[i];
    if (!line.trim() || line.trimStart().startsWith("#")) continue;
    while (line.endsWith("\\") && i + 1 < lines.length) line = line.slice(0, -1) + " " + lines[(i += 1)].trim();
    const heredoc = line.match(/<<'?(\w+)'?\s*$/);
    if (heredoc) {
      const body = [];
      while (i + 1 < lines.length && lines[i + 1] !== heredoc[1]) body.push(lines[(i += 1)]);
      i += 1;
      line += "\n" + body.join("\n");
    }
    out.push(line);
  }
  return out;
}
const STEPS = instructions(DOCKERFILE);
const FINAL = STEPS.slice(STEPS.findLastIndex((s) => s.startsWith("FROM ")));
/** The paths the final stage copies from the build context. */
const COPIED = FINAL.filter((s) => s.startsWith("COPY ") && !s.includes("--from="))
  .flatMap((s) => s.split(/\s+/).slice(1, -1));

test("every base image is fixed by digest and every program by an exact version (D2)", () => {
  const froms = STEPS.filter((s) => s.startsWith("FROM "));
  assert.equal(froms.length, 5);
  for (const from of froms) assert.match(from, /^FROM \S+:\S+@sha256:[0-9a-f]{64}( AS [\w-]+)?$/, from);
  const versions = pinnedVersions(DOCKERFILE);
  for (const [name, value] of Object.entries(versions)) assert.match(String(value), /^\d+\.\d+\.\d+$/, name);
  assert.equal(versions.node, "24.19.0", "the Office runs on the Node it is developed with (.node-version)");
  assert.equal(versions.node, readFileSync(join(ROOT, ".node-version"), "utf8").trim());
  assert.match(DOCKERFILE, /^ARG GH_SHA256_ARM64=[0-9a-f]{64}$/m, "the gh download is checked against its sha256");
  assert.match(DOCKERFILE, /sha256sum -c -/);
  assert.match(DOCKERFILE, /npm install -g [^\n]*"@anthropic-ai\/claude-code@\$\{CLAUDE_CODE_VERSION\}"/);
  assert.ok(STEPS.some((s) => /^ENV .*\bDISABLE_AUTOUPDATER=1\b/.test(s)), "claude follows the image, not its own updater");
  assert.match(DOCKERFILE, /npm ci --omit=dev --ignore-scripts/);
  assert.ok(!STEPS.some((s) => s.startsWith("ADD ")), "no ADD: nothing is fetched without a checksum");
});

test("the image carries no company certificate: none copied, none trusted, the build secret never kept (D1)", () => {
  for (const source of COPIED) assert.doesNotMatch(source, /\.(pem|crt|cer|key)$|cert|ca-?cert/i, source);
  for (const env of STEPS.filter((s) => s.startsWith("ENV ")))
    for (const name of CA_VARIABLES) assert.ok(!env.toUpperCase().includes(name), `${name} in ${env}`);
  assert.doesNotMatch(DOCKERFILE, /update-ca-certificates|\/usr\/local\/share\/ca-certificates/);
  // The only secret is the optional build-time proxy certificate, used inside a single RUN and never written to a
  // path a later layer keeps.
  const secretSteps = STEPS.filter((s) => s.includes("--mount=type=secret"));
  assert.ok(secretSteps.length >= 1);
  for (const step of secretSteps) {
    assert.match(step, /^RUN --mount=type=secret,id=extra_ca,required=false /);
    for (const line of step.split("\n").filter((l) => l.includes("/run/secrets/extra_ca"))) {
      assert.doesNotMatch(line, /(cp|install|mv|tee)\s|>\s*\/(etc|usr|opt|home|root)/, line);
    }
    if (step.includes("/tmp/build-ca.pem")) assert.match(step, /rm -f \/tmp\/build-ca\.pem/);
  }
  for (const pattern of ["**/*.pem", "**/*.crt", "**/*.cer", "**/*.key", "**/.env"])
    assert.ok(IGNORE.split("\n").includes(pattern), `${pattern} stays out of the build context`);
});

test("the build context holds what the image copies and Office starts from those files alone", (t) => {
  const allowed = IGNORE.split("\n").filter((l) => l.startsWith("!")).map((l) => l.slice(1).replace(/\/$/, ""));
  assert.equal(IGNORE.split("\n").find((l) => l && !l.startsWith("#")), "*", "the context is an allowlist");
  for (const source of [...COPIED, "package.json", "package-lock.json"]) {
    const path = source.replace(/^\.\//, "").replace(/\/$/, "");
    assert.ok(allowed.some((a) => path === a || path.startsWith(`${a}/`)), `${source} is in the build context`);
  }
  for (const path of allowed) assert.ok(COPIED.includes(path) || COPIED.includes(`${path}/`) || ["package.json", "package-lock.json"].includes(path), `${path} is copied`);

  const office = mkdtempSync(join(tmpdir(), "office-image-tree-"));
  t.after(() => rmSync(office, { recursive: true, force: true }));
  for (const path of allowed) cpSync(join(ROOT, path), join(office, path), { recursive: true });
  cpSync(join(ROOT, "node_modules/ws"), join(office, "node_modules/ws"), { recursive: true });
  const help = execFileSync(process.execPath, [join(office, "bin/pazmo-office.mjs"), "--help"], { encoding: "utf8" });
  assert.match(help, /^pazmo-office </);
  assert.equal(existsSync(join(office, "tests")), false);
});

test("image-third-party-notices E1, E2, E3: every program the image carries is in THIRD_PARTY_NOTICES.md at its version, with its license text copied into the image", () => {
  const notices = readFileSync(join(ROOT, "THIRD_PARTY_NOTICES.md"), "utf8");
  const section = notices.slice(notices.indexOf("## Programs in the Office image"), notices.indexOf("## Optional skills"));
  assert.ok(section.length > 0, "the notices have a section for the image's programs");
  const arg = (name) => DOCKERFILE.match(new RegExp(`^ARG ${name}=(\\S+)$`, "m"))?.[1];
  const from = (stage) => DOCKERFILE.match(new RegExp(`^FROM \\S+?:(\\d[\\w.]*)[-@][^\\n]*AS ${stage}$`, "m"))?.[1];
  // The Yarn the pinned node base image installs (docker-node's bookworm-slim Dockerfile, YARN_VERSION). The base image
  // is pinned by digest above, so this only moves when that pin does: check `yarn --version` in the new base then.
  const BASE_YARN = "1.22.22";
  const programs = [
    { name: "Node.js", version: DOCKERFILE.match(/^FROM node:(\d+\.\d+\.\d+)-/m)?.[1], files: ["nodejs-%v-LICENSE"] },
    { name: "Yarn", version: BASE_YARN, files: ["yarn-%v-LICENSE"] },
    { name: "Docker CLI", version: from("docker-cli"), files: ["docker-cli-%v-LICENSE", "docker-cli-%v-NOTICE"] },
    { name: "GitHub CLI", version: arg("GH_VERSION"), files: ["gh-%v-LICENSE"] },
    { name: "codex-exec-server", version: arg("CODEX_EXECUTOR_VERSION"), files: ["codex-%v-LICENSE", "codex-%v-NOTICE"] },
    { name: "Claude Code", version: arg("CLAUDE_CODE_VERSION"), files: ["claude-code-%v-LICENSE.md"] },
    { name: "gitleaks", version: arg("GITLEAKS_VERSION"), files: ["gitleaks-%v-LICENSE"] },
    { name: "opengrep", version: arg("OPENGREP_VERSION"), files: ["opengrep-%v-LICENSE", "opengrep-%v-SOURCE.txt"] },
  ];
  // Every stage the final image copies a program from, and every global npm package, is one of these (E3).
  const stages = [...DOCKERFILE.matchAll(/^COPY --from=(\S+)/gm)].map((m) => m[1]);
  assert.deepEqual([...new Set(stages)].sort(), ["docker-cli", "executor", "gh", "scan-engines"]);
  // Every package of every `npm install -g` line, quoted or not, scoped or not, flags dropped and the version cut off.
  const globalInstalls = DOCKERFILE.split("\n").filter((l) => /\bnpm (install|i) (-g|--global)\b/.test(l));
  const globalPackages = globalInstalls.flatMap((l) =>
    l.replace(/^.*?\bnpm (install|i) /, "").split(/\s+/).filter((a) => a && !a.startsWith("-") && a !== "\\")
      .map((a) => a.replace(/^["']|["']$/g, "").replace(/(.)@[^@/]*$/, "$1")));
  assert.equal(globalInstalls.length, 1, "one global npm install in the image");
  assert.deepEqual(globalPackages, ["@anthropic-ai/claude-code"]);
  for (const p of programs) {
    assert.match(p.version ?? "", /^\d+\.\d+\.\d+$/, `${p.name}: the Dockerfile pins a version`);
    const row = section.split("\n").find((l) => l.startsWith("| ") && l.includes(p.name));
    assert.ok(row, `${p.name} has a row in the notices`);
    assert.ok(row.includes(`| ${p.version} |`), `${p.name}'s row names ${p.version}`);
    for (const f of p.files.map((t) => t.replace("%v", p.version))) {
      assert.ok(existsSync(join(ROOT, "licenses/office-image", f)), `licenses/office-image/${f} is there`);
      assert.ok(row.includes(`\`${f}\``), `${p.name}'s row names ${f}`);
    }
  }
  assert.match(readFileSync(join(ROOT, "licenses/office-image", `opengrep-${arg("OPENGREP_VERSION")}-LICENSE`), "utf8"), /GNU LESSER GENERAL PUBLIC LICENSE\s+Version 2\.1/);
  assert.ok(COPIED.includes("licenses/office-image/"), "the image copies the license texts");
  assert.ok(FINAL.some((s) => s === "COPY licenses/office-image/ /usr/local/share/licenses/pazmo-office/"), "into /usr/local/share/licenses/pazmo-office/");
  assert.doesNotMatch(notices, /The CLI binary is not redistributed\./);
});

test("the sandbox executor in the image is the qualified one, checked by the archive's integrity and its own sha256 (T2)", async () => {
  const { EXEC_SERVER_SHA256 } = await import("../src/runners/container-verifier.ts");
  const { CONTAINER_EXECUTOR } = await import("../src/runtime/container.ts");
  assert.equal(DOCKERFILE.match(/^ARG CODEX_EXECUTOR_SHA256=([0-9a-f]{64})$/m)?.[1], EXEC_SERVER_SHA256);
  // The npm registry's integrity of @openai/codex 0.154.0-linux-arm64 (src/cli/runtime-setup.ts), as hex.
  const integrity = "KmTCB6ST484zeYlPpKP/K5P/gRaYmt6TihVD+zotoe6O9q0JSBP+FYvCz4A/zZXR7xDOHURTSjHp0sD8wWS0YQ==";
  assert.equal(DOCKERFILE.match(/^ARG CODEX_EXECUTOR_SHA512=([0-9a-f]{128})$/m)?.[1], Buffer.from(integrity, "base64").toString("hex"));
  const step = STEPS.find((s) => s.includes("codex.tgz"));
  assert.match(step, /sha512sum -c -/);
  assert.match(step, /\$\{CODEX_EXECUTOR_SHA256\}[^\n]*sha256sum -c -/);
  assert.ok(FINAL.includes(`COPY --from=executor /out/codex-exec-server ${CONTAINER_EXECUTOR}`));
});

test("S3b, S7, E3: the kit scanner's engines are in the image as @pazmo/cli 0.1.3 pins and looks for them (D3)", async () => {
  const { CONTAINER_SCAN_ENGINES } = await import("../src/runtime/container.ts");
  // What @pazmo/cli 0.1.3 pins (dist: gitleaks-manifest, opengrep-manifest), for linux-arm64, the only platform the
  // image is built for (D2). A later scanner with other pins needs these changed with it (D5).
  const arg = (name) => DOCKERFILE.match(new RegExp(`^ARG ${name}=(\\S+)$`, "m"))?.[1];
  assert.equal(arg("GITLEAKS_VERSION"), "8.30.1");
  assert.equal(arg("GITLEAKS_SHA256_ARM64"), "e4a487ee7ccd7d3a7f7ec08657610aa3606637dab924210b3aee62570fb4b080");
  assert.equal(arg("OPENGREP_VERSION"), "1.31.0");
  assert.equal(arg("OPENGREP_SHA256_ARM64"), "2b713a29a00237f85408b83002fc111db5b94c7fa8d263f0a93184a960655d9d");
  const step = STEPS.find((s) => s.includes("gitleaks.tar.gz"));
  assert.ok(step);
  assert.ok(step.includes("https://github.com/gitleaks/gitleaks/releases/download/v${GITLEAKS_VERSION}/gitleaks_${GITLEAKS_VERSION}_linux_arm64.tar.gz"));
  assert.ok(step.includes("https://github.com/opengrep/opengrep/releases/download/v${OPENGREP_VERSION}/opengrep_manylinux_aarch64"));
  // Both downloads are checked before anything is installed.
  const firstInstall = step.indexOf("install ");
  for (const check of ['echo "${GITLEAKS_SHA256_ARM64}  /tmp/gitleaks.tar.gz" | sha256sum -c -', 'echo "${OPENGREP_SHA256_ARM64}  /tmp/opengrep" | sha256sum -c -']) {
    assert.ok(step.includes(check), check);
    assert.ok(step.indexOf(check) < firstInstall, `${check} before the install`);
  }
  assert.match(step, /\$\{TARGETARCH:-\}" != "arm64"/, "arm64 only, as the image");
  // The layout the scanner reads under ~/.pazmo/bin: the binaries and the version stamps it compares.
  for (const line of [
    "install -D -m 0555 /tmp/gitleaks/gitleaks /out/linux-arm64/gitleaks",
    "install -D -m 0555 /tmp/opengrep /out/linux-arm64/opengrep",
    `printf '%s\\n' "$GITLEAKS_VERSION" > /out/linux-arm64/VERSION`,
    `printf '%s\\n' "$OPENGREP_VERSION" > /out/linux-arm64/opengrep.VERSION`,
  ])
    assert.ok(step.includes(line), line);
  assert.ok(FINAL.includes(`COPY --from=scan-engines /out/ ${CONTAINER_SCAN_ENGINES}/`));
  const versions = pinnedVersions(DOCKERFILE);
  assert.equal(versions.gitleaks, "8.30.1");
  assert.equal(versions.opengrep, "1.31.0");
});

test("the image is marked as the Office image and runs the team Office as its main process (T2)", () => {
  assert.ok(FINAL.some((s) => /^ENV .*\bPAZMO_OFFICE_CONTAINER=1\b/.test(s)));
  assert.equal(FINAL.at(-1), 'CMD ["pazmo-office", "container", "run"]');
});

test("the version file names the commit the image was built from, or none for a local build", () => {
  const step = FINAL.find((s) => s.includes("version.json"));
  assert.ok(step);
  assert.match(step, /'\[0-9a-f\]\{40\}'/, "only a full lowercase commit is accepted");
  assert.match(step, /\{"commit":null\}/);
  assert.match(DOCKERFILE, /org\.opencontainers\.image\.revision="\$\{OFFICE_COMMIT\}"/);
  assert.match(DOCKERFILE, /^USER node$/m, "Office runs unprivileged");
});

test("main commits publish one arm64 image each, checked before it is pushed and never pushed twice (D2)", () => {
  assert.match(WORKFLOW, /^on:\n  push:\n    branches: \[main\]\n/m);
  assert.match(WORKFLOW, /if: github\.ref == 'refs\/heads\/main'/);
  assert.match(WORKFLOW, /runs-on: ubuntu-24\.04-arm/);
  assert.equal(WORKFLOW.match(/^  IMAGE: (\S+)$/m)?.[1], OFFICE_IMAGE_REPOSITORY);
  assert.match(WORKFLOW, /--platform linux\/arm64/);
  assert.match(WORKFLOW, /--file deploy\/office\/Dockerfile/);
  assert.match(WORKFLOW, /--build-arg OFFICE_COMMIT="\$GITHUB_SHA"/);
  assert.match(WORKFLOW, /--tag "\$IMAGE:\$GITHUB_SHA"/);
  const check = WORKFLOW.indexOf('node scripts/check-office-image.mjs "$IMAGE:$GITHUB_SHA" --commit "$GITHUB_SHA"');
  const push = WORKFLOW.indexOf('docker push "$IMAGE:$GITHUB_SHA"');
  const skip = WORKFLOW.indexOf("docker buildx imagetools inspect");
  assert.ok(skip > 0 && check > skip && push > check, "look for the tag, build, check, then push");
  for (const step of ["Build", "Check the image", "Push"])
    assert.match(WORKFLOW, new RegExp(`- name: ${step}\\n        if: steps\\.published\\.outputs\\.exists == 'false'`));
  for (const uses of WORKFLOW.match(/uses: \S+/g)) assert.match(uses, /@[0-9a-f]{40}$/, `${uses} is pinned to a commit`);
  assert.deepEqual([...new Set(WORKFLOW.match(/secrets\.\w+/g))], ["secrets.GITHUB_TOKEN"]);
  assert.doesNotMatch(WORKFLOW, /\$\{\{\s*github\.event\./, "no event text reaches a shell");
});

test("an image reference is the repository and a full commit", () => {
  const commit = "0123456789abcdef0123456789abcdef01234567";
  assert.equal(officeImage(commit), `ghcr.io/syjkim0125/pazmo-office:${commit}`);
  for (const bad of ["0123456", commit.toUpperCase(), `${commit}0`, "latest", `${commit}\n`])
    assert.throws(() => officeImage(bad), /OFFICE_IMAGE_COMMIT/);
});
