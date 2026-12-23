import { existsSync, mkdirSync } from "node:fs";
import { isIP } from "node:net";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { dataRoot, fail, noSymlinks } from "../cli/project.ts";
import { ensureHubTls, type HubTls } from "./tls.ts";
import { HubStore } from "./store.ts";
import { StoryBoard } from "./story-store.ts";
import { PlanBoard } from "./plan-store.ts";
import { startHubServer } from "./server.ts";
import { linkApi } from "./link-api.ts";
import { checkOfficeCommitOverride, hubOfficeCommit } from "./office-commit.ts";
import { HubKit, kitSettings } from "./kit.ts";
import { KitPlanBoard } from "./kit-plan-store.ts";
import { trackerPresetImages } from "./tracker-presets.ts";

export type RunHubInput =
  | { mode: "lan"; host: string; name?: string; port: number; dataDir?: string }
  | { mode: "proxy"; publicUrl: string; listenHost: string; listenPort: number; dataDir?: string };

const BUSY_TIMEOUT_MS = 5000;

/** The public address must be a bare https origin: no path, port, query or userinfo. */
export function parsePublicUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return fail("ARGUMENT", "--public-url은 https://<호스트> 형식이어야 합니다.");
  }
  if (
    url.protocol !== "https:" ||
    url.pathname !== "/" ||
    url.port !== "" ||
    url.search !== "" ||
    url.hash !== "" ||
    url.username !== "" ||
    url.password !== "" ||
    /[?#@]/.test(raw) ||
    /^https:\/\/[^/]*:/i.test(raw)
  )
    fail("ARGUMENT", "--public-url은 경로·포트·쿼리·사용자 정보가 없는 https://<호스트> 형식이어야 합니다.");
  return url;
}

/** "<IP>:<port>", port 0-65535. */
export function parseListen(raw: string): { host: string; port: number } {
  const cut = raw.lastIndexOf(":");
  const host = cut < 0 ? "" : raw.slice(0, cut);
  const port = cut < 0 ? "" : raw.slice(cut + 1);
  if (!isIP(host.replace(/^\[(.*)\]$/, "$1")) || !/^\d+$/.test(port) || Number(port) > 65535)
    fail("ARGUMENT", "--listen은 <IP>:<포트> 형식이어야 합니다(포트 0–65535).");
  return { host: host.replace(/^\[(.*)\]$/, "$1"), port: Number(port) };
}

const NO_ADMIN = "이 허브에는 아직 팀원이 없습니다. 첫 관리자 링크는 허브 시작 출력(adminInvite)에 있습니다.";
/**
 * M5: a one-time password reset link for the hub's admin, written into the hub's own database (a running hub sees it at
 * once). `url` is the hub's address for a full link; without it the link is the path only.
 */
export function recoverAdmin(o: { dataDir?: string; url?: string }): { adminReset: string } {
  const file = join(dataRoot(o.dataDir), "team-hub", "hub.sqlite");
  if (!existsSync(file)) return fail("NO_ADMIN", NO_ADMIN);
  const db = new DatabaseSync(file);
  try {
    db.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
    const raw = new HubStore(db).recoverAdmin() ?? fail("NO_ADMIN", NO_ADMIN);
    return { adminReset: `${(o.url ?? "").replace(/\/+$/, "")}/invite/${raw}` };
  } finally {
    db.close();
  }
}

/** Opens the store and starts listening; the caller decides when to stop. */
export async function startHub(input: RunHubInput, env: NodeJS.ProcessEnv = process.env) {
  const publicUrl = input.mode === "proxy" ? parsePublicUrl(input.publicUrl) : null;
  // Only the router's public certificate lets a Mac run `curl | sh`, so only this mode serves the installer. Checked before anything is created.
  // Its install line installs the Office image of the commit this hub runs (office-in-container D2): the bundle's, or
  // PAZMO_OFFICE_COMMIT; a malformed override is refused here.
  try {
    checkOfficeCommitOverride(env);
  } catch (error) {
    fail("ARGUMENT", error instanceof Error ? error.message : String(error));
  }
  const officeCommit = hubOfficeCommit(env);
  // The kit source and pin (hub-story-runs-on-kit D10); a malformed one is refused here, before anything is created.
  const kitConfig = kitSettings(env);
  const trackerImages = trackerPresetImages(env);
  const installer = input.mode === "proxy" ? { officeCommit } : undefined;
  const dir = join(dataRoot(input.dataDir), "team-hub");
  noSymlinks(dir);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  let tls: HubTls | null = null;
  if (input.mode === "lan") {
    try {
      tls = ensureHubTls(join(dir, "tls"), { ip: input.host, dns: input.name });
    } catch (error) {
      fail("ARGUMENT", error instanceof Error ? error.message : String(error));
    }
  }
  const db = new DatabaseSync(join(dir, "hub.sqlite"));
  let hub: Awaited<ReturnType<typeof startHubServer>> | undefined;
  let kit: HubKit | undefined;
  let admin: string | null;
  try {
    db.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
    const store = new HubStore(db);
    // After HubStore: the board's tables reference the hub's own.
    const board = new StoryBoard(db, Date.now, { trackerImages });
    // After the board: a plan's Story is one of the board's.
    const plans = new PlanBoard(db, board);
    kit = new HubKit(db, join(dir, "kit"), kitConfig);
    // New Stories are kit plans on the kit the Hub runs when each starts (hub-story-runs-on-kit T2).
    const kitPlans = new KitPlanBoard(db, board, kit);
    // The old engine stops on a Hub that runs kit plans (D8): its unfinished plans fail, then the Stories open the
    // first time hand out no new Task. Plans first: one whose Story already opened ends open, and that Story stops.
    plans.stopOldWay();
    board.stopOldWay();
    hub = await startHubServer(
      input.mode === "lan"
        ? { store, board, plans, kit, kitPlans, officeCommit, listen: { kind: "tls", tls: tls!, host: input.host, port: input.port, names: [input.name, input.host].filter((n): n is string => !!n) } }
        : { store, board, plans, kit, kitPlans, officeCommit, listen: { kind: "proxy", publicUrl: publicUrl!.origin, host: input.listenHost, port: input.listenPort }, installer },
      linkApi(store, board, plans, kit, kitPlans),
    );
    admin = store.bootstrapAdmin();
    // The first look for a kit runs beside the start; the new Story page says when there is none yet.
    kit.start();
  } catch (error) {
    await kit?.stop();
    await hub?.close();
    db.close();
    throw error;
  }
  const live = hub!;
  const adminInvite = admin ? { adminInvite: `${live.url}/invite/${admin}` } : {};
  const result: Record<string, unknown> =
    input.mode === "lan"
      ? { url: live.url, fingerprint: tls!.fingerprint, trust: `${live.url}/trust`, ...adminInvite }
      : { url: live.url, ...adminInvite };
  const host = input.mode === "lan" ? input.host : input.listenHost;
  let stopped = false;
  return {
    result,
    async stop() {
      if (stopped) return;
      stopped = true;
      await kit!.stop();
      await live.close();
      db.close();
    },
    busyTimeout: () => Number((db.prepare("PRAGMA busy_timeout").get() as { timeout: number }).timeout),
    address: () => `${host.includes(":") ? `[${host}]` : host}:${live.port}`,
  };
}

/** Runs in the foreground until SIGINT/SIGTERM; the first stdout line is the result. */
export async function runHub(input: RunHubInput) {
  const hub = await startHub(input);
  // Install before printing: a supervisor may signal as soon as it reads the first line.
  const stopped = new Promise<void>((resolve) => {
    process.once("SIGINT", resolve);
    process.once("SIGTERM", resolve);
  });
  console.log(JSON.stringify(hub.result));
  await stopped;
  await hub.stop();
  return { stopped: true as const };
}
