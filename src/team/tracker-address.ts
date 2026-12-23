import { createHash, randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { noSymlinks } from "../cli/project.ts";
import { TRACKER_PRESETS } from "../hub/tracker-presets.ts";
import type { KitRecordServer } from "../hub/tracker-protocol.ts";
import { TRACKER_TOKEN_TEMP } from "../runtime/container.ts";

/**
 * easy-tracker-setup T6 (E12, H5): where the member's token may go. The person agreed to one address when they gave the
 * token; it is kept beside the token, and the recording run (src/team/tracker-record.ts `recordTrackerEvent`, the one place
 * that starts a tracker server with the token) starts none whose address is another. Whoever asks the person, tells the
 * Hub or prints the state asks the same two functions: `trackerAddress` and `agreedTo`.
 *
 * - The file is not the token's (an Office from before this version still reads that one) and never holds the token: each
 *   agreement names its token by a salted hash. So a token without one of its own (put in by an older Office, or a cut
 *   between two writes) has no agreed address, and nothing it could be mistaken for.
 * - It is written before the token it is for takes its place, with the agreement of the token still there (`agreeTo`'s
 *   `keep`), so a cut at any point leaves whichever token is there with its own address.
 * - Its name begins with TRACKER_TOKEN_TEMP: `mac disconnect` and `uninstall` take it with the token, an older Office's too.
 */

/**
 * Server settings that never decide where the token goes: which tools the server gives, what it may touch, how it checks
 * the address's certificate, what it logs. Every other one counts, known or not: when in doubt, the person is asked.
 */
const NOT_AN_ADDRESS =
  /^(?:ENABLED_TOOLS|TOOLSETS|READ_ONLY_MODE|JIRA_PROJECTS_FILTER|JIRA_USERNAME|JIRA_SSL_VERIFY|JIRA_TIMEOUT|SSL_CERT_FILE|REQUESTS_CA_BUNDLE|NODE_EXTRA_CA_CERTS|CURL_CA_BUNDLE|MCP_VERBOSE|MCP_VERY_VERBOSE|MCP_LOGGING_STDOUT|LOG_LEVEL|TZ|LANG|LC_ALL)$/;
/** A plain address: nothing in it that two programs read differently. Anything else is compared as it is written. */
const PLAIN_URL = /^https?:\/\/(?:[a-z0-9.-]+|\[[0-9a-f:.]+\])(?::\d{1,5})?(?:\/[a-z0-9._~-]+)*\/*$/i;

/** An address as the presets store it: the host in lower case, no default port, no slash at the end; null for another text. */
function plainAddress(value: string): string | null {
  if (!PLAIN_URL.test(value)) return null;
  try {
    const url = new URL(value);
    return url.origin + url.pathname.replace(/\/+$/, "");
  } catch {
    return null;
  }
}

/**
 * The address a server with these settings sends the token to, to be compared and never shown: the tracker's own where
 * one setting a preset knows says it all (so Jira and 직접 입력 at one address are the same), else everything that may
 * decide it. The image is no part of it (a new pinned one asks nothing), but for a server that names no address at all
 * its repository is the only thing that tells one tracker from another.
 */
export function trackerAddress(server: KitRecordServer): string {
  const counts = server.settings.filter((s) => !NOT_AN_ADDRESS.test(s.name) || /:\/\/|[\u0000-\u001f\u007f]/.test(s.value));
  const only = counts.length === 1 ? plainAddress(counts[0].value) : null;
  if (server.kind === "image" && only !== null && Object.values(TRACKER_PRESETS).some((p) => p.addressIn(counts) !== null)) return only;
  const settings = counts.map((s) => [s.name, plainAddress(s.value) ?? s.value]).sort(([a, x], [b, y]) => (a === b ? (x < y ? -1 : 1) : a < b ? -1 : 1));
  if (server.kind === "url") return JSON.stringify({ server: plainAddress(server.ref) ?? server.ref, settings });
  // With several addresses the token's name can say which of them gets it.
  return JSON.stringify({
    ...(settings.some(([, v]) => v.includes("://")) ? {} : { image: server.ref.replace(/@.*$/, "").replace(/:[^:/]*$/, "") }),
    ...(settings.length > 1 ? { tokenName: server.tokenName } : {}),
    settings,
  });
}
/** Whether the server's address is exactly `address`, as a person read it in the question (E3, E5, E9). */
export const isAt = (server: KitRecordServer, address: string): boolean => trackerAddress(server) === (plainAddress(address) ?? address);

/** One agreement: the token it is of, by a salted hash, and its address (`trackerAddress`). */
type Agreement = { salt: string; mark: string; address: string };
const markOf = (salt: string, token: string): string => createHash("sha256").update(`${salt}\n${token}`).digest("hex");
const isFor = (a: Agreement, token: string): boolean => a.mark === markOf(a.salt, token);
/** A server's settings are at most 40 of 1000 characters. */
const FILE_MAX = 512 * 1024;

/** Where the agreement of the token in `tokenFile` is kept. */
export const agreementPath = (tokenFile: string): string => {
  const own = `.${basename(tokenFile).replace(/^\./, "")}.address`;
  return join(dirname(tokenFile), own.startsWith(TRACKER_TOKEN_TEMP) ? own : `${TRACKER_TOKEN_TEMP}${own}`);
};
/** What is kept there; a file that is not ours alone or not whole holds no agreement (the person is asked). */
function readAgreements(tokenFile: string): Agreement[] {
  try {
    const path = agreementPath(tokenFile);
    const s = lstatSync(path);
    if (!s.isFile() || s.size > FILE_MAX || (s.mode & 0o077) !== 0) return [];
    if (typeof process.getuid === "function" && s.uid !== process.getuid()) return [];
    const v = JSON.parse(readFileSync(path, "utf8")) as { version?: unknown; agreed?: unknown };
    if (v?.version !== 1 || !Array.isArray(v.agreed)) return [];
    return v.agreed.filter((a): a is Agreement => ["salt", "mark", "address"].every((k) => typeof a?.[k] === "string"));
  } catch {
    return [];
  }
}

/** The address the person agreed to for `token`, or null when nothing says which. */
export const agreedAddress = (tokenFile: string, token: string): string | null => readAgreements(tokenFile).find((a) => isFor(a, token))?.address ?? null;
/** E12: whether `token`, kept in `tokenFile`, may go to `server`. */
export const agreedTo = (tokenFile: string, token: string, server: KitRecordServer): boolean => agreedAddress(tokenFile, token) === trackerAddress(server);

/**
 * Keeps that the person agreed to `server`'s address for `token`, beside `tokenFile` (mode 600, a temporary file, then
 * rename), and forgets every other token's agreement but that of `keep`, the token still in its place (`every`: forgets none).
 */
export function agreeTo(tokenFile: string, token: string, server: KitRecordServer, keep: string | null | { every: true } = null): void {
  const path = agreementPath(tokenFile);
  const dir = dirname(path);
  const salt = randomUUID();
  const kept = readAgreements(tokenFile).filter((a) => !isFor(a, token) && (typeof keep === "string" ? isFor(a, keep) : keep !== null));
  const agreed: Agreement[] = [...kept, { salt, mark: markOf(salt, token), address: trackerAddress(server) }];
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  noSymlinks(dir);
  noSymlinks(path);
  const tmp = join(dir, `${TRACKER_TOKEN_TEMP}${randomUUID()}.tmp`);
  try {
    writeFileSync(tmp, JSON.stringify({ version: 1, agreed }) + "\n", { mode: 0o600, flag: "wx" });
    renameSync(tmp, path);
  } finally {
    rmSync(tmp, { force: true });
  }
}
