import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { packageRoot } from "../cli/project.ts";
import { inOfficeContainer } from "../runtime/container.ts";

/**
 * Which code an Office runs (docs/stories/office-in-container.md D3): the commit its image was built from, read from
 * `<package>/version.json` (`/opt/pazmo-office/version.json` in the image; null when the file is missing or names none,
 * as in a local build or a developer's checkout), and whether it follows the Hub's version (`auto`): only the team
 * Office in its image with a known commit replaces its own container (T6).
 */
export type OfficeVersion = { commit: string | null; auto: boolean };

/** A full commit id. */
export const COMMIT = /^[0-9a-f]{40}$/;
/** The short form people see: the first 7 characters. */
export const shortCommit = (commit: string): string => commit.slice(0, 7);

/** The commit `version.json` names, or null (missing, unreadable, or not a full commit). */
export function versionFileCommit(file: string = join(packageRoot, "version.json")): string | null {
  try {
    if (!existsSync(file)) return null;
    const value: unknown = JSON.parse(readFileSync(file, "utf8"));
    const commit = typeof value === "object" && value !== null ? (value as { commit?: unknown }).commit : null;
    return typeof commit === "string" && COMMIT.test(commit) ? commit : null;
  } catch {
    return null;
  }
}

/** This Office's version, read once at its start: the code in memory never changes while it runs. */
export function officeVersion(o: { env?: NodeJS.ProcessEnv; file?: string } = {}): OfficeVersion {
  const commit = versionFileCommit(o.file);
  return { commit, auto: commit !== null && inOfficeContainer(o.env) };
}

/** Where a change to the Hub's commit stands, as the heartbeat tells the Hub (E3): `waiting` from the moment this
 * Office knows the Hub's commit until it runs it (it gets the image, then holds new work until what runs ends),
 * `failed` with the reason while a try that did not take is waited out. */
export type UpdateReport = { state: "waiting" | "failed"; target: string; reason: string | null };

/** What a heartbeat adds for the Hub's Mac row: the version this Office runs and its update, if any. */
export type HeartbeatReport = { office: OfficeVersion; update: UpdateReport | null };

/**
 * E7: a stop reason with this Office's version as its last line, `Office <short commit>`, within `max` characters
 * (the Hub's limit): the reason is cut to make room, never the version line, and a cut never splits a surrogate pair.
 * Without a commit the reason is unchanged.
 */
export function withOfficeLine(reason: string, commit: string | null, max: number): string {
  if (!commit) return reason;
  const line = `\nOffice ${shortCommit(commit)}`;
  if (reason.length + line.length <= max) return reason + line;
  let cut = reason.slice(0, Math.max(0, max - line.length));
  if (/[\ud800-\udbff]$/.test(cut)) cut = cut.slice(0, -1);
  return cut + line;
}
