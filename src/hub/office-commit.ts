import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** A full commit id (40 lowercase hex characters). */
const COMMIT = /^[0-9a-f]{40}$/;

/** `version.json` at the root of a hub bundle: `npm run hub:bundle` writes the commit it bundled from. */
export const BUNDLE_VERSION_FILE = fileURLToPath(new URL("../../version.json", import.meta.url));

/**
 * The Office commit this Hub tells the Macs to run (docs/stories/office-in-container.md D2): its install line installs
 * the Office image of this commit. `PAZMO_OFFICE_COMMIT` when set (the operator's override, and how QA plays a deploy or
 * a rollback), else the commit its bundle was made from. Null when neither says one: a Hub run from a checkout tells
 * no commit, and its install line cannot install an Office. Anything that is not a full commit counts
 * as none (an override that is set but malformed is refused by `startHub`).
 */
export function hubOfficeCommit(env: NodeJS.ProcessEnv = process.env, file: string = BUNDLE_VERSION_FILE): string | null {
  const override = env.PAZMO_OFFICE_COMMIT;
  if (override) return COMMIT.test(override) ? override : null;
  try {
    if (!existsSync(file)) return null;
    const value: unknown = JSON.parse(readFileSync(file, "utf8"));
    const commit = typeof value === "object" && value !== null ? (value as { commit?: unknown }).commit : null;
    return typeof commit === "string" && COMMIT.test(commit) ? commit : null;
  } catch {
    return null;
  }
}

/** Refuses an override that is set but is not a full commit: a typo would otherwise silently stop every update. */
export function checkOfficeCommitOverride(env: NodeJS.ProcessEnv = process.env): void {
  const override = env.PAZMO_OFFICE_COMMIT;
  if (override && !COMMIT.test(override))
    throw Object.assign(new Error("PAZMO_OFFICE_COMMIT must be a full 40-character commit id."), { code: "ARGUMENT" });
}
