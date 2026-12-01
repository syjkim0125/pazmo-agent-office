import { officeName, qaContainerEnv, qaImageRepository } from "../runtime/qa-settings.ts";

/**
 * Where the team Office image is published (D2): `.github/workflows/office-image.yml` pushes one arm64 image per main
 * commit, tagged with the full 40-character commit, and never pushes a tag twice.
 */
export const OFFICE_IMAGE_REPOSITORY = "ghcr.io/syjkim0125/pazmo-office";

/** The repository the Office takes its images from: the published one, or QA's (PAZMO_QA_IMAGE_REPOSITORY, D21). */
export const officeImageRepository = (env: NodeJS.ProcessEnv = process.env): string =>
  qaImageRepository(env) ?? OFFICE_IMAGE_REPOSITORY;

/** The image reference for `commit` (40 lowercase hex characters); anything else is refused. */
export function officeImage(commit: string, env: NodeJS.ProcessEnv = process.env): string {
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error("OFFICE_IMAGE_COMMIT");
  return `${officeImageRepository(env)}:${commit}`;
}

/** The label that names the commit an Office image was built from (D3). */
export const REVISION_LABEL = "org.opencontainers.image.revision";

/**
 * What the install line makes on the Office VM (D10), and what the Office's own image change makes again (T6): the
 * container, its data volume, and the VM's docker socket (D5). src/hub/installer.ts writes the same `docker run`.
 */
export const OFFICE_CONTAINER = "pazmo-office";
export const OFFICE_VOLUME = "pazmo-office-data";
export const VM_DOCKER_SOCKET = "/var/run/docker.sock";
/** The container that replaces the Office's container with another image, apart from it (T6). */
export const OFFICE_REPLACER = "pazmo-office-update";
/** The name the replaced container keeps until its successor runs, so a successor that does not start is undone. */
export const OFFICE_PREVIOUS = "pazmo-office-previous";

/** Those names, or under QA's name (PAZMO_QA_NAME, D21) the same with it in place of `pazmo-office`. */
export function officeNames(env: NodeJS.ProcessEnv = process.env): {
  container: string;
  volume: string;
  replacer: string;
  previous: string;
} {
  const name = officeName(env);
  return { container: name, volume: `${name}-data`, replacer: `${name}-update`, previous: `${name}-previous` };
}

/** The `docker run` options of a container beside the Office on its data volume and the VM's socket (the replacer):
 * an init that reaps orphans, and its user in the socket's group `gid` (D10). */
export function officeMounts(gid: number, env: NodeJS.ProcessEnv = process.env): string[] {
  return ["--init", ...volumeAndSocket(gid, env)];
}
function volumeAndSocket(gid: number, env: NodeJS.ProcessEnv): string[] {
  if (!Number.isSafeInteger(gid) || gid < 0) throw new Error("OFFICE_SOCKET_GID");
  return [
    "-v",
    `${officeNames(env).volume}:/home/node`,
    "-v",
    `${VM_DOCKER_SOCKET}:/run/docker.sock`,
    "--group-add",
    String(gid),
    // QA only (D21): the settings this Office runs with, empty in production.
    ...qaContainerEnv(env),
  ];
}

/** `docker run` of the Office container on `image` (D10), word for word as the install line runs it. */
export function officeRunArgs(image: string, gid: number, env: NodeJS.ProcessEnv = process.env): string[] {
  return [
    "run",
    "-d",
    "--name",
    officeNames(env).container,
    "--init",
    "--stop-timeout",
    "30",
    "--log-opt",
    "max-size=10m",
    "--log-opt",
    "max-file=3",
    ...volumeAndSocket(gid, env),
    image,
  ];
}
