import { existsSync, mkdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dataRoot, fail, liveDataRoot } from "./project.ts";
import { OfficeError } from "./project.ts";
import type { LiveConfig } from "../runtime/live.ts";
import {
  CONTAINER_DOCKER_SOCKET,
  CONTAINER_EXECUTOR,
  CONTAINER_HOME,
  CONTAINER_PATH,
  CONTAINER_SECRETS,
  inOfficeContainer,
  prepareContainerCa,
} from "../runtime/container.ts";
import { checkQaSettings, officeVmDaemon } from "../runtime/qa-settings.ts";
import { IMAGE, dockerClient } from "../runners/container-verifier.ts";
import { replaceOfficeContainer } from "../team/office-update.ts";

/** How long a sandbox image pull may take on a slow network. */
const PULL_MS = 600000;

/** Refuses anything but the Office image, as its own user in its own home (the data volume), and QA settings it
 * cannot use (D21): a container given one never runs on it. */
export function assertOfficeContainer(env: NodeJS.ProcessEnv = process.env, home: string = homedir()): void {
  if (!inOfficeContainer(env) || process.platform !== "linux")
    fail("PLATFORM", "이 명령은 Office 이미지 안에서만 실행됩니다.");
  if (home !== CONTAINER_HOME) fail("CONTAINER_HOME", `Office 이미지의 홈은 ${CONTAINER_HOME}이어야 합니다.`);
  checkQaSettings(env);
}

type DockerRun = ReturnType<typeof dockerClient>["run"];

/**
 * Steps 1–3 of `up --team` in the Office image (in place of the Mac's prerequisites, pinned codex, VM start and VM
 * probe): the company certificate for git, gh and this process; the Office VM's daemon on the mounted socket, the
 * sandbox image on it (pulled through that daemon when it is missing); the image's sandbox executor. Returns the live
 * configuration: claude alone (O1), the image's programs, the data volume's home. A claude that is not ready does
 * not stop the start: the Office then waits, limited.
 */
export async function prepareContainerMachine(
  options: { dataDir?: string },
  d: { docker?: DockerRun; say?: (line: string) => void } = {},
): Promise<LiveConfig> {
  assertOfficeContainer();
  const say = d.say ?? ((line: string) => console.error(line));
  mkdirSync(CONTAINER_SECRETS, { recursive: true, mode: 0o700 });
  const certificates = prepareContainerCa();
  say(`[1/3] 회사 인증서 ${certificates ? `${certificates}개를 씁니다` : "없음: 공개 루트 인증서만 씁니다"}`);
  say("[2/3] Office VM의 docker와 샌드박스 이미지 확인");
  const client = d.docker ? { run: d.docker, dispose: () => {} } : dockerClient(CONTAINER_DOCKER_SOCKET);
  try {
    const info = await client.run(["info", "--format", "{{.Name}}"], 10000);
    if (info.exitCode !== 0 || info.error || info.stdout.trim() !== officeVmDaemon())
      fail(
        "VM_NOT_READY",
        `Office VM의 docker에 닿지 않습니다(${CONTAINER_DOCKER_SOCKET}). Office 컨테이너는 Office 전용 VM에서 그 docker 소켓을 받아 실행해야 합니다.`,
      );
    const inspect = () => client.run(["image", "inspect", IMAGE, "--format", "{{.Id}}"], 10000);
    let image = await inspect();
    if (image.exitCode !== 0) {
      say("샌드박스 이미지를 받습니다");
      const pulled = await client.run(["pull", IMAGE], PULL_MS, 1024 * 1024);
      if (pulled.exitCode !== 0 || pulled.error)
        fail("VM_IMAGE_REQUIRED", `샌드박스 이미지를 받지 못했습니다: ${(pulled.error ?? pulled.stderr).trim().slice(-300)}`);
      image = await inspect();
    }
    if (image.exitCode !== 0 || !/^sha256:[a-f0-9]{64}$/.test(image.stdout.trim()))
      fail("VM_IMAGE_REQUIRED", "The qualified Node image is missing from the Office VM.");
  } finally {
    client.dispose();
  }
  if (!existsSync(CONTAINER_EXECUTOR)) fail("RUNTIME_INSTALL_INVALID", "The Office image has no sandbox executor.");
  say("[3/3] Office 실행");
  return {
    controller: "",
    binary: CONTAINER_EXECUTOR,
    authHome: `${CONTAINER_HOME}/.codex`,
    socket: CONTAINER_DOCKER_SOCKET,
    userHome: CONTAINER_HOME,
    searchPath: CONTAINER_PATH,
    ...liveDataRoot(options.dataDir),
    container: true,
  };
}

export type ContainerRunDeps = {
  /** `up --team --no-open` of this data root. */
  up: () => Promise<unknown>;
  /** `status --team`. */
  status: () => Promise<{ status: string }>;
  /** Stops the team Office now, a Task under way or not: the container is stopping. */
  stop: () => Promise<void>;
  /** Whether a stop for replacing or removing this container holds the team Office off (`stop --team --hold`). */
  held?: () => boolean;
  say?: (line: string) => void;
  sleep?: (ms: number) => Promise<void>;
  /** How often a running Office is looked at, and how long after a start that could not happen one is tried again. */
  watchMs?: number;
  retryMs?: number;
};

/**
 * The Office image's main process (`container run`): keeps the team Office on for as long as the container runs.
 * It starts it as `up --team` does; while it runs, it looks every `watchMs` whether it still does, and starts it again
 * when it stopped (a `mac restart` that stops it starts it itself; whichever start comes second finds it running). A
 * start that cannot happen yet (no Hub connection, a VM not ready) is said once per reason and tried again after
 * `retryMs`. While a stop for replacing or removing this container holds the Office off (`held`), it is not started
 * again: the container is about to stop. `stopping` ends it: the Office is stopped and this resolves.
 */
export async function runContainerOffice(d: ContainerRunDeps, stopping: AbortSignal): Promise<void> {
  const say = d.say ?? ((line: string) => console.error(line));
  const sleep =
    d.sleep ??
    ((ms: number) =>
      new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, ms);
        stopping.addEventListener("abort", () => (clearTimeout(timer), resolve()), { once: true });
      }));
  const watchMs = d.watchMs ?? 5000;
  const retryMs = d.retryMs ?? 30000;
  let said: string | null = null;
  while (!stopping.aborted) {
    let running = false;
    try {
      running = (await d.status()).status === "running";
    } catch {
      running = false;
    }
    const held = !running && (d.held?.() ?? false);
    if (!running && !held && !stopping.aborted) {
      try {
        await d.up();
        said = null;
        running = true;
      } catch (error) {
        // A hold that came while the start waited for its lock: the same as one seen before.
        if (error instanceof OfficeError && error.code === "OFFICE_HELD") {
          await sleep(watchMs);
          continue;
        }
        const line =
          error instanceof OfficeError ? `${error.code}: ${error.message}` : error instanceof Error ? error.message : String(error);
        if (line !== said) say(`팀 Office를 켜지 못했습니다 — ${line} (${Math.round(retryMs / 1000)}초 뒤 다시 시도합니다)`);
        said = line;
      }
    }
    await sleep(running || held ? watchMs : retryMs);
  }
  await d.stop().catch((error) => say(`팀 Office를 멈추지 못했습니다 — ${error instanceof Error ? error.message : String(error)}`));
}

/**
 * `container replace --from <id> --to <commit>` (docs/stories/office-in-container.md T6): the replacer the team Office
 * starts beside itself on its VM, on the data volume and the VM's socket, to run the Hub's version
 * (`replaceOfficeContainer`).
 */
export async function replaceContainerCommand(from: string, to: string, options: { dataDir?: string } = {}) {
  assertOfficeContainer();
  const client = dockerClient(CONTAINER_DOCKER_SOCKET);
  try {
    return await replaceOfficeContainer({
      run: client.run,
      from,
      to,
      root: dataRoot(options.dataDir),
      gid: statSync(CONTAINER_DOCKER_SOCKET).gid,
    });
  } finally {
    client.dispose();
  }
}
