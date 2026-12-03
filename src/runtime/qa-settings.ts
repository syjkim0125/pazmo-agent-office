import { fail } from "../cli/project.ts";

/**
 * QA only (docs/stories/office-in-container.decisions.md D21). The QA of the install line runs it against a QA hub on
 * a Mac that has its own Office, and must never reach that Office. These `PAZMO_QA_` environment variables are how;
 * a person never sets one, and none has a default but the production one. The install line (src/hub/installer.ts)
 * checks the ones a person gives it and hands the ones below to the Office container (`docker run -e`); the Office
 * hands them on to the containers it starts on its VM (`qaContainerEnv`). Each refuses a value it cannot use
 * (QA_SETTING), and so does a `PAZMO_QA_` name that is none of them (a misspelt one would otherwise do nothing).
 */
export const QA_SETTINGS = [
  // The Office VM (Colima profile `colima-<name>`), container, data volume and the containers of a change of version
  // under a QA name: `pazmo-qa` or `pazmo-qa-<1 to 12 lowercase letters or digits>`, never `pazmo-office`.
  "PAZMO_QA_NAME",
  // The repository the Office images come from instead of ghcr.io (`<registry>/<path>`, no tag): a throwaway QA
  // registry with images built from a branch, labelled with their commits.
  "PAZMO_QA_IMAGE_REPOSITORY",
  // The waits before a change to the Hub's version is tried again (a pull that failed, a change that did not take),
  // 10 to 3600 seconds instead of 10 and 30 minutes. The Hub's version itself is read at every heartbeat (60 s).
  "PAZMO_QA_UPDATE_RETRY_SECONDS",
  // `1`: every claude run of a role (plan steps, Tasks) is a stand-in that fails at once, so that a step or a Task
  // stops (E7) without a call to the API.
  "PAZMO_QA_FAILING_CLAUDE",
  // `1`, on the install line's own `docker exec` only: `container claude-login` and `container gh-login` take the
  // token on standard input instead of the browser (the install line's PAZMO_QA_CLAUDE_TOKEN_FILE and
  // PAZMO_QA_GH_TOKEN_FILE).
  "PAZMO_QA_TOKEN_STDIN",
  // The time limit of one Engineer run of a Task, 10000 to 600000 ms instead of `ENGINEER_RUN_MS`, so that a run over
  // its limit (container-office-followups E5) shows without waiting three times ten minutes.
  "PAZMO_QA_ENGINEER_MS",
] as const;

/** The production name of the Office VM's profile, the Office container, and the stem of its volume. */
export const OFFICE_NAME = "pazmo-office";

const NAME = /^pazmo-qa(-[a-z0-9]{1,12})?$/;
const REPOSITORY =
  /^((localhost|[a-z0-9-]+(\.[a-z0-9-]+)+)(:[0-9]{1,5})?|[a-z0-9-]+:[0-9]{1,5})(\/[a-z0-9]+([._-][a-z0-9]+)*)+$/;
const SECONDS = /^[1-9][0-9]{1,3}$/;

/** A setting's value, or null when it is not set (or set to nothing). */
function setting(env: NodeJS.ProcessEnv, name: (typeof QA_SETTINGS)[number]): string | null {
  const value = env[name];
  return value === undefined || value === "" ? null : value;
}
const refuse = (name: string, what: string): never => fail("QA_SETTING", `${name} cannot be used: ${what}.`);
const flag = (env: NodeJS.ProcessEnv, name: (typeof QA_SETTINGS)[number]): boolean => {
  const value = setting(env, name);
  if (value === null) return false;
  return value === "1" ? true : refuse(name, "it is 1 or not set");
};

/** PAZMO_QA_NAME, or the production name `pazmo-office`. */
export function officeName(env: NodeJS.ProcessEnv = process.env): string {
  const value = setting(env, "PAZMO_QA_NAME");
  if (value === null) return OFFICE_NAME;
  return NAME.test(value) ? value : refuse("PAZMO_QA_NAME", "it is pazmo-qa or pazmo-qa-<1 to 12 lowercase letters or digits>");
}

/** The Office VM's docker daemon as `docker info` names it: Colima names its VM `colima-<profile>`. */
export const officeVmDaemon = (env: NodeJS.ProcessEnv = process.env): string => `colima-${officeName(env)}`;

/** PAZMO_QA_IMAGE_REPOSITORY, or null for the published one. */
export function qaImageRepository(env: NodeJS.ProcessEnv = process.env): string | null {
  const value = setting(env, "PAZMO_QA_IMAGE_REPOSITORY");
  if (value === null || REPOSITORY.test(value)) return value;
  return refuse("PAZMO_QA_IMAGE_REPOSITORY", "it is <registry host[:port]>/<path> in lowercase, without a tag, such as localhost:5000/pazmo-office");
}

/** PAZMO_QA_UPDATE_RETRY_SECONDS in milliseconds, or null for the production waits. */
export function qaUpdateRetryMs(env: NodeJS.ProcessEnv = process.env): number | null {
  const value = setting(env, "PAZMO_QA_UPDATE_RETRY_SECONDS");
  if (value === null) return null;
  if (!SECONDS.test(value) || Number(value) < 10 || Number(value) > 3600)
    return refuse("PAZMO_QA_UPDATE_RETRY_SECONDS", "it is a whole number of seconds from 10 to 3600");
  return Number(value) * 1000;
}

/** PAZMO_QA_ENGINEER_MS, or null for the production limit. */
export function qaEngineerMs(env: NodeJS.ProcessEnv = process.env): number | null {
  const value = setting(env, "PAZMO_QA_ENGINEER_MS");
  if (value === null) return null;
  if (!/^[1-9][0-9]{4,5}$/.test(value) || Number(value) > 600000)
    return refuse("PAZMO_QA_ENGINEER_MS", "it is a whole number of milliseconds from 10000 to 600000");
  return Number(value);
}

/** PAZMO_QA_FAILING_CLAUDE. */
export const qaFailingClaude = (env: NodeJS.ProcessEnv = process.env): boolean => flag(env, "PAZMO_QA_FAILING_CLAUDE");

/** PAZMO_QA_TOKEN_STDIN. */
export const qaTokenStdin = (env: NodeJS.ProcessEnv = process.env): boolean => flag(env, "PAZMO_QA_TOKEN_STDIN");

/** Every `PAZMO_QA_` variable of `env`, checked: a name that is no setting, or a value one cannot use, is refused. */
export function checkQaSettings(env: NodeJS.ProcessEnv = process.env): void {
  for (const name of Object.keys(env))
    if (name.startsWith("PAZMO_QA_") && !(QA_SETTINGS as readonly string[]).includes(name))
      refuse(name, `it is no setting; the settings are ${QA_SETTINGS.join(", ")}`);
  officeName(env);
  qaImageRepository(env);
  qaUpdateRetryMs(env);
  qaFailingClaude(env);
  qaTokenStdin(env);
  qaEngineerMs(env);
}

/** The settings the Office hands on (the token setting stays with its one command), checked: none in production. */
const FORWARDED = [
  "PAZMO_QA_NAME",
  "PAZMO_QA_IMAGE_REPOSITORY",
  "PAZMO_QA_UPDATE_RETRY_SECONDS",
  "PAZMO_QA_FAILING_CLAUDE",
  "PAZMO_QA_ENGINEER_MS",
] as const;

/** The QA settings this Office has, as environment variables for a process it starts in its own container (the team
 * service, a `mac restart`): those processes get a short environment of their own, and must still run under QA's
 * names, registry and waits. Empty in production. */
export function qaServiceEnv(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  checkQaSettings(env);
  const out: Record<string, string> = {};
  for (const name of FORWARDED) {
    const value = setting(env, name);
    if (value !== null) out[name] = value;
  }
  return out;
}

/** The `docker run` options that give a container the Office starts on its VM (the Office container again, the
 * replacer) the settings this Office has: empty in production. */
export function qaContainerEnv(env: NodeJS.ProcessEnv = process.env): string[] {
  return Object.entries(qaServiceEnv(env)).flatMap(([name, value]) => ["-e", `${name}=${value}`]);
}
