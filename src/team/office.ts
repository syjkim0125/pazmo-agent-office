import { homedir } from "node:os";
import { basename, join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { OfficeError, fail, locate } from "../cli/project.ts";
import { createLeanOffice } from "../lean/office.ts";
import type { LeanConfig, LeanOffice } from "../lean/office.ts";
import { openLeanDb } from "../lean/schema.ts";
import { printable, readLinkConfig } from "../runtime/hub-link.ts";
import type { LiveConfig } from "../runtime/live.ts";
import { keptClaudeBlock, loadRunnerCatalog } from "../runtime/runner-settings.ts";
import { CONTAINER_DOCKER_SOCKET, CONTAINER_HOME, CONTAINER_PATH, inOfficeContainer, readClaudeToken } from "../runtime/container.ts";
import { createContainerRunnerCheck } from "../runtime/container-runner.ts";
import type { ContainerRunnerDeps, ContainerRunnerKind } from "../runtime/container-runner.ts";
import type { RunnerCatalog } from "../runtime/runner-settings.ts";
import {
  STORY_CHECKOUT,
  bundleKitBase,
  checkoutStoryBase,
  commitsTouching,
  extractTree,
  fetchInto,
  fetchKitBaseInto,
  fetchKitBundle,
  isAncestor,
  markedFiles,
  mergeConflicts,
  prepareStoryMerge,
  pushDevBranch,
  pushKitBranch,
  readGitAuthor,
  revertDevMerge,
  startLocalBranch,
  storyBaseTip,
} from "./branch.ts";
import { dockerClient } from "../runners/container-verifier.ts";
import { createKitLane, createKitPublish, kitRepoUrl } from "./kit-lane.ts";
import type { KitLane, KitLaneRepo, KitPublish } from "./kit-lane.ts";
import { createKitSessions, kitGit } from "./kit-session.ts";
import type { KitDocker, KitSessions } from "./kit-session.ts";
import { branchOps, createExecutor, prOps } from "./executor.ts";
import type { BranchOps, Executor, PrOps } from "./executor.ts";
import { GH_RERUN_INSTALL, ghStatus, remoteHost } from "./gh.ts";
import type { GhResult } from "./gh.ts";
import { macClient, readMacLink } from "./mac.ts";
import type { MacClient, MacLinkFile } from "./mac.ts";
import { syncMacRepos } from "./mac-sync.ts";
import { createMacWatch, spawnMacRestart } from "./mac-watch.ts";
import { containerImageOps, createOfficeUpdater } from "./office-update.ts";
import type { Prepared } from "./office-update.ts";
import { officeVersion, shortCommit } from "./office-version.ts";
import type { OfficeVersion } from "./office-version.ts";
import type { Presence } from "./mac-watch.ts";
import { newPlanHolder, planLink } from "./plan-link.ts";
import type { PlanLink } from "./plan-link.ts";
import { createKitSplitter } from "./kit-splitter.ts";
import { TRACKER_MODEL, createTrackerLane } from "./tracker-lane.ts";
import { createTrackerTokenWatch, type TrackerTokenWatch } from "./tracker-token.ts";
import type { TrackerLane } from "./tracker-lane.ts";
import type { TrackerRecordInput, TrackerRecordResult } from "./tracker-record.ts";
import { createPlanner, planGitOps } from "./planner.ts";
import type { PlanGit, PlanLane } from "./planner.ts";
import { assertReposPresent, readTeam, teamDir } from "./registry.ts";
import { createClaimScheduler } from "./scheduler.ts";
import type { RepoLane } from "./scheduler.ts";
import { createStoryChecker } from "./story-check.ts";
import type { StoryCheckGit, StoryChecker } from "./story-check.ts";
import { createStoryFinisher } from "./story-finish.ts";
import type { FinishGit, FinishLane, FinishPr, StoryFinisher } from "./story-finish.ts";
import { closeDevPr, closeStoryPr, ensureDevPr, ensureKitPr, ensureStoryPr, mergeKitPr, mergeStoryPr, viewDevPr, viewStoryPr } from "./pr.ts";
import { createStoryDev } from "./story-dev.ts";
import type { DevGit, DevPrApi, StoryDev } from "./story-dev.ts";
import { openTeamStore, waitingOf } from "./store.ts";
import type { ClaimPhase, RunnerWaiting, TeamStore } from "./store.ts";
import { storyLink } from "./story-link.ts";
import type { OpenTaskRef, StoryLink } from "./story-link.ts";

/** How often the Office tries to claim a Task. */
const CLAIM_MS = 30000;
/** How often the open claim's heartbeat goes out: well inside the Hub's 600000 ms hold. */
const BEAT_MS = 60000;
/** How often a repo that is not ready (no link, gh, a link the Hub refused) is checked again. */
const RECHECK_MS = 300000;
/** How often the open record is taken one phase further, besides each settle of a repo engine. */
const DRIVE_MS = 10000;
/** Where a repo's Story engine works, in the repo's data directory: the Office's own checkout of the repo
 * (a linked worktree) and the engine's data. The repo's `lean/` data is never opened. */
const CHECKOUT_DIR = STORY_CHECKOUT;
const STORY_DIR = "story";
/** How long one runner discovery serves every repo engine, as one engine reuses its own. */
const DISCOVERY_TTL_MS = 5000;
/** The Office log's words for why its claude cannot run in the image (the Hub's 실행기 준비됨 row says it in Korean). */
const CONTAINER_RUNNER_NOTES: Record<ContainerRunnerKind, string> = {
  image: "the Office image this container runs from is no longer on the Office VM; run the install line again",
  login: "the claude token is missing, expired or revoked; run the install line again to log in to Claude",
  ca: "claude could not reach its API: no company certificate trusts this network; run the install line again",
  network: "claude could not reach its API; check the network",
  limit: "the claude account hit its usage limit",
  billing: "the claude account needs its billing checked",
  not_ready: "the image's claude or the Office VM's docker is not ready; run the install line again",
};

export type TeamStatus = {
  repos: { project: string; remote: string; state: RepoLane["state"]; gh: GhResult | null }[];
  /** `live` once started with `--live` (or `up --team`): only then are Tasks claimed and run. */
  execution: "live" | "locked";
  paused: boolean;
  dailyCap: number | null;
  today: number;
  claim: {
    storyNumber: number;
    taskNumber: number;
    title: string;
    project: string;
    phase: ClaimPhase;
    attempts: number;
    /** The runner account problem the attempt waits out (D37), or null. */
    waiting: RunnerWaiting | null;
  } | null;
  /** The open Task of this person's that the latest claim reply named as keeping the Hub from giving another. */
  blockedBy: OpenTaskRef | null;
  busy: boolean;
  /** The code this Office runs (its image's commit, D3) and whether it follows the Hub's version (in its image). */
  office: OfficeVersion;
  /** Nothing runs that a stop would cut (no claim tick, Task, plan step, check, merge or dev work): the Mac's own
   * idle, as its heartbeat says it. */
  idle: boolean;
};

/** The status in the lifecycle's own words for execution (`status --team`): a live team Office is `ready`, as
 * `up --team` (its reuse check) and a later `start --team --live` (its EXECUTION_LOCKED check) compare it. */
export function lifecycleView(status: TeamStatus): Omit<TeamStatus, "execution"> & { execution: "ready" | "locked" } {
  return { ...status, execution: status.execution === "live" ? "ready" : "locked" };
}

export type TeamOffice = {
  status(): TeamStatus;
  /** Throws (TASK_ACTIVE) while any repo engine has a run. */
  assertIdle(): void;
  /** A stop was accepted: no claim, heartbeat or check starts from here on. */
  beginStop(): void;
  /** Closes every repo engine, its database and the team store. Idempotent. */
  close(): Promise<void>;
};

export type TeamConfig = {
  /** The canonical data root (`dataRoot`): the registry and `<root>/team` live there. */
  root: string;
  token: string;
  /** What `start --team --live` and `up --team` run with. Every repo's Story engine gets it, and only then
   * does the Office claim and run Tasks. Without it every engine opens locked, no git runs on the repos and
   * nothing is claimed. */
  live?: LiveConfig;
  /** Tests only: the engines' runtime in place of the live one (the shared gate and the Story engine are
   * exercised with a fake). It does not unlock execution: that is `live`. */
  createRuntime?: LeanConfig["createRuntime"];
  runnerCatalog?: LeanConfig["runnerCatalog"];
  now?: () => number;
  /** The Story link of a repo from its data directory; default: its hub-link.json. */
  linkOf?: (dataDir: string) => StoryLink | null;
  /** The plan link of a repo from its data directory (the same link, for the PL's plan work) carrying `holder`, this
   * Office start's lease holder id; default: its hub-link.json. */
  planLinkOf?: (dataDir: string, holder: string) => PlanLink | null;
  /** Tests only: the host git of a plan's planning tree; default `planGitOps(host)`. */
  planGit?: PlanGit;
  /** Tests only: the host git of a Story check (D47); default `checkoutStoryBase` with `host`. */
  checkGit?: StoryCheckGit;
  /** Tests only: the host git and gh of an approved Story's merge (D48); default `prepareStoryMerge` and the Story
   * merge PR steps of `pr.ts` with `host`. */
  finishGit?: FinishGit;
  finishPr?: FinishPr;
  /** Tests only: the host git and gh of a Story's dev PRs (D50); default `pushDevBranch`, `revertDevMerge` and the dev
   * PR steps of `pr.ts` with `host`. */
  devGit?: DevGit;
  devPr?: DevPrApi;
  /** Tests only: a kit share's session runner and its push and merge (hub-story-runs-on-kit T7); default
   * `createKitSessions` on the Office VM's docker and `createKitPublish` with `host`'s git and gh. */
  kitSessions?: Pick<KitSessions, "prepare" | "runTurn" | "drop">;
  kitPublish?: KitPublish;
  /** Tests only: the tracker records' recording run (tracker-records-kit-plans T4); default `recordTrackerEvent` with
   * the image's claude and the token file in the Office data volume. */
  trackerRecord?: (input: TrackerRecordInput) => Promise<TrackerRecordResult>;
  /** Tests only: the member's tracker token file (tracker-records-kit-plans T5). Given, the token check runs as in the
   * Office image, where it always runs (default CONTAINER_TRACKER_TOKEN). */
  trackerTokenFile?: string;
  /** The gh login for a Git host; default: `gh auth status --hostname` with `host`'s PATH and HOME. */
  ghOf?: (host: string) => Promise<GhResult>;
  /** The person's own HOME and PATH (and ssh agent) for the host git and gh of a Story Task; default: this
   * process's. */
  host?: { home: string; pathEnv: string; sshAuthSock?: string };
  /** Tests only: the host git and gh steps; default: `branchOps(host)` and `prOps(host)`. */
  git?: BranchOps;
  pr?: PrOps;
  /** The Mac link; default `readMacLink(root)`, with a file that cannot be used said once and taken as none. */
  macLinkOf?: () => MacLinkFile | null;
  /** The Hub client of the Mac link; default `macClient(file)`. */
  macClientFor?: (file: MacLinkFile) => MacClient;
  /** The repo check of a connected Mac: what only a full sync can do (registry changes). Default: the `pending` of a
   * links-only `syncMacRepos` (repo links are fixed in place), each of its lines said once while it repeats. */
  macSync?: (file: MacLinkFile, client: Pick<MacClient, "repos" | "link">) => Promise<{ add: string[]; remove: string[] }>;
  /** In the Office image, what keeps its claude from running Office roles besides the repos' runner check (E5); default
   * `createContainerRunnerCheck` there and none elsewhere. Tests give their own. */
  containerRunner?: () => Promise<ContainerRunnerKind | null>;
  /** Tests only: what makes the image's check from the deps the Office gives it, in place of
   * `createContainerRunnerCheck`; given, the Office makes that check as in the image. */
  createContainerRunner?: (d: ContainerRunnerDeps) => () => Promise<ContainerRunnerKind | null>;
  /** In the Office image, whether the member's claude token file can be used (D6: there, 600, no link, one line),
   * read again right before a plan step or a Task is taken (H9); default `readClaudeToken` there and none elsewhere.
   * Only the answer is kept, never the token. Tests give their own. */
  containerToken?: () => boolean;
  /** Restarts this Office apart from it; default `spawnMacRestart(root, host)`. */
  restartSelf?: () => void;
  /** Tests only: the version this Office reports; default `officeVersion()`, read once at the start. */
  version?: OfficeVersion;
  /** The image work of following the Hub's version (T6); default `containerImageOps` on the Office VM's docker. */
  officeImages?: { prepare: (target: string) => Promise<Prepared>; replace: (target: string) => Promise<void>; retire: () => Promise<void> };
  claimMs?: number;
  /** How often the open claim's heartbeat and this Mac's presence go out. */
  beatMs?: number;
  /** How often the repos that are not ready, the runners (while ready) and a connected Mac's repo set are checked. */
  recheckMs?: number;
  driveMs?: number;
  /** Where the Office's lines go; default: stderr (the Office log). */
  log?: (line: string) => void;
};

/** Code and message of a failure, for one log line. Hub failures never get
 * here: the scheduler logs those itself. */
function describe(error: unknown): string {
  if (typeof error !== "object" || error === null) return String(error).slice(0, 160);
  const { code, message } = error as Record<string, unknown>;
  const text = typeof message === "string" ? message.slice(0, 160) : "";
  return typeof code === "string" ? (text ? `${code}: ${text}` : code) : text || "unknown error";
}

type Peer = Pick<LeanOffice, "busy" | "refresh">;
export type GateMember = {
  /** Some other open engine has a run (what the engine's `othersActive` asks). Never throws. */
  othersActive(): boolean;
  /** Lets the other engines continue, one after another, from the one after
   * this engine (what its `onSettled` does). Never rejects. */
  onSettled(): Promise<void>;
  /** The engine, once it exists: its callbacks are made before it is. */
  attach(peer: Peer): void;
  /** The engine closed: it is neither asked nor refreshed again. */
  leave(): void;
};

/**
 * Ties the repo engines of one team Office to a single run at a time. An
 * engine whose `busy()` throws counts as running: a run is never started beside
 * one that cannot be ruled out. When an engine settles, the others are
 * refreshed in registration order starting after it, so each repo gets its turn
 * in round robin; each refresh waits for the one before, which may have started
 * the next run.
 */
export function sharedGate(log: (line: string) => void) {
  type Slot = { name: string; peer: Peer | null; open: boolean };
  const slots: Slot[] = [];
  let stopped = false;
  function running(slot: Slot): boolean {
    if (!slot.open || !slot.peer) return false;
    try {
      return slot.peer.busy();
    } catch (error) {
      log(`team: ${slot.name}: could not tell whether it runs (${describe(error)}); counted as running`);
      return true;
    }
  }
  return {
    join(name: string): GateMember {
      const slot: Slot = { name, peer: null, open: true };
      slots.push(slot);
      return {
        othersActive: () => slots.some((other) => other !== slot && running(other)),
        async onSettled() {
          const at = slots.indexOf(slot);
          for (const other of [...slots.slice(at + 1), ...slots.slice(0, at)]) {
            if (stopped) return;
            if (!other.open || !other.peer) continue;
            try {
              await other.peer.refresh();
            } catch (error) {
              log(`team: ${other.name}: its continuation after another repo's run failed (${describe(error)})`);
            }
          }
        },
        attach(peer) {
          slot.peer = peer;
        },
        leave() {
          slot.open = false;
        },
      };
    },
    /** Any open engine has a run. */
    busy: () => slots.some(running),
    /** The Office is stopping: no engine is refreshed from here on. */
    stop() {
      stopped = true;
    },
  };
}

/** One runner discovery at a time for every repo engine, reused for DISCOVERY_TTL_MS: they all ask about the
 * same CLIs on this Mac, and a live start would otherwise run one per repo (seconds each) before it is ready.
 * While `hold(true)` (the start), a kept discovery is reused however old, so one serves the whole start. A
 * failed discovery is neither kept nor reused. Every repo's discovery passes here, so a hook block that any
 * of them found survives a failed claude listing for all of them (D29/D39), not only for the repo that saw it. */
function sharedDiscovery(
  discover: (home?: string, pathEnv?: string) => Promise<RunnerCatalog>,
  now: () => number,
) {
  let kept: { at: number; catalog: RunnerCatalog } | undefined;
  let flight: Promise<RunnerCatalog> | undefined;
  let held = false;
  return {
    load(home?: string, pathEnv?: string): Promise<RunnerCatalog> {
      if (flight) return flight;
      if (kept && (held || now() - kept.at < DISCOVERY_TTL_MS)) return Promise.resolve(kept.catalog);
      const started = discover(home, pathEnv).then((found) => {
        const catalog = keptClaudeBlock(kept?.catalog, found);
        kept = { at: now(), catalog };
        return catalog;
      });
      flight = started;
      const settled = () => {
        if (flight === started) flight = undefined;
      };
      started.then(settled, settled);
      return started;
    },
    hold(on: boolean): void {
      held = on;
    },
  };
}

function defaultLinkOf(dataDir: string, office: string | null): StoryLink | null {
  const config = readLinkConfig(dataDir);
  return config ? storyLink(config, undefined, office) : null;
}
function defaultPlanLinkOf(dataDir: string, holder: string, office: string | null): PlanLink | null {
  const config = readLinkConfig(dataDir);
  return config ? planLink(config, undefined, holder, office) : null;
}

const stateOf = (lane: RepoLane): RepoLane["state"] => (!lane.link ? "no-link" : lane.gh?.ok ? "ready" : "gh");

/**
 * The team Office: one Story engine per registered repo, on the Office's own
 * checkout of that repo (`<repo dataDir>/story-checkout`, data in
 * `<repo dataDir>/story`), tied to one run at a time; the claim scheduler over
 * one lane per repo; and the executor that runs the claimed Task. Claims every
 * `claimMs` (only when live, with every engine's runners ready and no open
 * record), sends the open claim's heartbeat every `beatMs`, checks the repos
 * that are not ready again every `recheckMs`, and drives the open record when an
 * engine settles and every `driveMs`. A live start drives the open record at
 * once; until that first drive settles, a heartbeat answered NOT_YOURS does not
 * drop a verified or merging record. Without `live` the engines open locked and the
 * open record, if any, waits: only its heartbeat goes on (a failed one is read
 * instead), and a verified or merging one gets neither heartbeat nor drop.
 */
export async function createTeamOffice(c: TeamConfig): Promise<TeamOffice> {
  const sink = c.log ?? ((line: string) => console.error(line));
  // A log line never takes anything down with it.
  const log = (line: string) => {
    try {
      sink(line);
    } catch {
      // nowhere left to say it
    }
  };
  const { repos } = readTeam(c.root);
  // A connected Mac (mac-link.json) runs the team Office with no repo yet, so that the Mac counts as on for its member.
  if (repos.length === 0 && !(c.macLinkOf ?? (() => readMacLink(c.root)))())
    fail("NO_REPOS", "No repo is registered in the team Office. Add one with `team add --project PATH` first.");
  // Before anything opens: `locate` would fail on a missing folder with a bare ENOENT.
  assertReposPresent(repos);
  // Read once: the code in memory does not change while this Office runs. A stop reason ends with its commit (E7).
  const version = c.version ?? officeVersion();
  const linkOf = c.linkOf ?? ((dataDir: string) => defaultLinkOf(dataDir, version.commit));
  const hostEnv = c.host ?? { home: homedir(), pathEnv: process.env.PATH ?? "" };
  const ghOf = c.ghOf ?? ((gitHost: string) => ghStatus(gitHost, hostEnv));
  const git = c.git ?? branchOps(hostEnv);
  const pr = c.pr ?? prOps(hostEnv);
  const live = c.live !== undefined;
  const clock = c.now ?? Date.now;
  const recheckMs = c.recheckMs ?? RECHECK_MS;
  const discovery = sharedDiscovery(c.runnerCatalog ?? loadRunnerCatalog, clock);
  // Released once the start has checked the runners.
  discovery.hold(true);

  const gate = sharedGate(log);
  type Engine = {
    /** The registered repo. */
    project: string;
    remote: string;
    checkout: string;
    member: GateMember;
    db: DatabaseSync;
    office?: LeanOffice;
    /** The engine's default agent, which runs its Story Tasks (live only). */
    agentId?: string;
  };
  const engines: Engine[] = [];
  const lanes: RepoLane[] = [];
  /** Where each lane's link file is, and its Git host (null when gh cannot be asked about it). */
  const where = new Map<RepoLane, { dataDir: string; host: string | null }>();
  /** Each lane's plan link, read with its Story link (at the start and by `recheck`). */
  const planLinks = new Map<RepoLane, PlanLink | null>();
  /** The PL's plan work, made once the engines are open (live only). */
  let planner: ReturnType<typeof createPlanner> | undefined;
  /** The PL's repo split of a kit plan (hub-story-runs-on-kit D4), made with the planner (live only). */
  let kitSplitter: ReturnType<typeof createKitSplitter> | undefined;
  /** The PL's Story check (D47), made with the planner (live only). */
  let checker: StoryChecker | undefined;
  /** The PL Office's merge of a locally approved Story (D48), made with the planner (live only). */
  let finisher: StoryFinisher | undefined;
  let devWork: StoryDev | undefined;
  /** The executor's kit shares (hub-story-runs-on-kit T7), made with the planner (live only). */
  let kitLane: KitLane | undefined;
  /** The tracker records this member owes (tracker-records-kit-plans T4), live only. */
  let trackerLane: TrackerLane | undefined;
  /** The member's tracker token check (tracker-records-kit-plans T5), in the Office image. */
  let tokenWatch: TrackerTokenWatch | undefined;
  const timers: ReturnType<typeof setInterval>[] = [];
  let stopped = false;
  let store: TeamStore | undefined;
  let closing: Promise<void> | undefined;
  /** Made once the engines are open: their settle drives it. */
  let executor: Executor | undefined;
  /** Whether the first drive after a live start has settled (a locked Office drives nothing). */
  let firstDriven = !live;

  /** Ends a runner check's claude that is still under way when the Office stops. */
  const checksStop = new AbortController();
  function stopTimers() {
    stopped = true;
    checksStop.abort();
    for (const timer of timers) clearInterval(timer);
    timers.length = 0;
  }
  /** Closes what is open: every engine at once (each stops starting runs as
   * its close begins), then the databases, then the store. */
  function closeAll(): Promise<void> {
    closing ??= (async () => {
      stopTimers();
      planner?.stop();
      kitSplitter?.stop();
      kitLane?.stop();
      trackerLane?.stop();
      tokenWatch?.stop();
      gate.stop();
      let failure: unknown;
      for (const result of await Promise.allSettled(engines.map(async (engine) => engine.office?.close())))
        if (result.status === "rejected") failure ??= result.reason;
      for (const engine of engines) {
        engine.member.leave();
        try {
          engine.db.close();
        } catch (error) {
          failure ??= error;
        }
      }
      try {
        store?.close();
      } catch (error) {
        failure ??= error;
      }
      if (failure !== undefined) throw failure;
    })();
    return closing;
  }

  function linkFor(project: string, dataDir: string): StoryLink | null {
    try {
      return linkOf(dataDir);
    } catch (error) {
      log(`team: ${project}: the Hub link cannot be read (${describe(error)}); connect it again with pazmo-office hub-link --project ${project}`);
      return null;
    }
  }
  const planLinkOf = c.planLinkOf ?? ((dataDir: string, holder: string) => defaultPlanLinkOf(dataDir, holder, version.commit));
  /** This Office start's lease holder id, on every plan link: a plan step leased here is this Office's alone, not
   * another Office's of the same person (a Mac and a connection-string Office). */
  const holder = newPlanHolder();
  /** The same link file as the Story link: a file that cannot be read was said by `linkFor`. */
  function planLinkFor(dataDir: string): PlanLink | null {
    try {
      return planLinkOf(dataDir, holder);
    } catch {
      return null;
    }
  }
  function checkGh(host: string): Promise<GhResult | null> {
    return Promise.resolve()
      .then(() => ghOf(host))
      .catch((error) => {
        log(`team: the gh login for ${host} could not be checked (${describe(error)})`);
        return null;
      });
  }
  function why(lane: RepoLane): string {
    // In the Office image the person has no pazmo-office to run: the install line links the member's repos (D35's words).
    if (lane.state === "no-link")
      return inOfficeContainer()
        ? `no Hub link yet; ${GH_RERUN_INSTALL}`
        : `no Hub link yet; connect it with pazmo-office hub-link --project ${lane.project}`;
    if (lane.state === "gh") return lane.gh && !lane.gh.ok ? lane.gh.hint : "the gh login could not be checked";
    return lane.state;
  }

  try {
    store = openTeamStore(teamDir(c.root), c.now);
    const located = repos.map((repo) => {
      const p = locate(repo.project, c.root);
      let host: string | null = null;
      try {
        host = remoteHost(repo.remote);
      } catch {
        log(`team: ${p.project}: its origin ${repo.remote} names no Git host gh can check`);
      }
      return { remote: repo.remote, p, host };
    });
    // One gh check per host, while the engines open.
    const checks = new Map<string, Promise<GhResult | null>>();
    for (const { host } of located) if (host && !checks.has(host)) checks.set(host, checkGh(host));

    for (const { p, remote } of located) {
      const checkout = join(p.dataDir, CHECKOUT_DIR);
      const data = join(p.dataDir, STORY_DIR);
      // A live engine's runtime checks that its project is a git top level, so the checkout comes first. A
      // locked Office runs no git on the repos: its engines only read their data.
      // One repo whose checkout cannot be made (no commit yet, git not on the person's PATH) fails the start.
      if (live)
        await git.ensureCheckout(p.project, checkout).catch((error: unknown) =>
          fail(
            error instanceof OfficeError ? error.code : "GIT_FAILED",
            `The Story checkout of ${p.project} could not be made: ${error instanceof Error ? error.message : String(error)}`,
          ),
        );
      const member = gate.join(p.project);
      const engine: Engine = { project: p.project, remote, checkout, member, db: openLeanDb(data, checkout) };
      engines.push(engine);
      engine.office = await createLeanOffice({
        db: engine.db,
        project: checkout,
        dataDir: data,
        token: c.token,
        live: c.live,
        createRuntime: c.createRuntime,
        runnerCatalog: (home, pathEnv) => discovery.load(home, pathEnv),
        now: c.now,
        othersActive: member.othersActive,
        // The other engines' turn and the drive start together; the gate's othersActive keeps one run at a time.
        onSettled: () => {
          void member.onSettled();
          if (live && !stopped) void executor?.drive();
        },
      });
      member.attach(engine.office);
      // A Story Task needs an agent; the engine's runners are checked against it before each claim.
      if (live) engine.agentId = (await engine.office.agents.ensureDefault()).id;
    }

    const gh = new Map<string, GhResult | null>();
    for (const [host, check] of checks) gh.set(host, await check);
    for (const { remote, p, host } of located) {
      const lane: RepoLane = {
        project: p.project,
        remote,
        link: linkFor(p.project, p.dataDir),
        gh: host ? (gh.get(host) ?? null) : null,
        state: "no-link",
      };
      lane.state = stateOf(lane);
      if (lane.state !== "ready") log(`team: ${lane.project}: not claiming yet: ${why(lane)}`);
      lanes.push(lane);
      where.set(lane, { dataDir: p.dataDir, host });
      planLinks.set(lane, planLinkFor(p.dataDir));
    }
  } catch (error) {
    await closeAll().catch((closeError) => log(`team: closing after a failed start failed (${describe(closeError)})`));
    throw error;
  }
  const teamStore = store;

  function engineOf(project: string): Engine {
    return (
      engines.find((engine) => engine.project === project) ??
      fail("NOT_FOUND", "The open Story Task's repo is not registered in the team Office.")
    );
  }
  const ex = createExecutor({
    store: teamStore,
    engineOf: (project) => engineOf(project).office!,
    linkOf: (project) => lanes.find((lane) => lane.project === project)?.link ?? null,
    git,
    pr,
    checkoutOf: (project) => engineOf(project).checkout,
    remoteOf: (project) => engineOf(project).remote,
    agentOf: (project) =>
      engineOf(project).agentId ?? fail("EXECUTION_LOCKED", "Start the team Office with --live to run Story Tasks."),
    log,
    now: c.now,
  });
  executor = ex;

  /** Whether every repo engine's agent has its runners logged in and installed, as of the last check, and when
   * that was. */
  let runnersReady = false;
  let runnersCheckedAt: number | null = null;
  let runnersNote: string | null = null;
  /** The runners of the engines that were not ready at the last check, each once: what `limited` names. */
  let runnersWaiting: string[] = [];
  /** In the Office image, why its claude could not run at the last check (`limited` names it), or null. */
  let runnersKind: ContainerRunnerKind | null = null;
  // The image user's home and the image's PATH, where the install line probes too and every repo engine discovers:
  // never this service's own HOME (its data folder) and short PATH. The discovery is shared, so a catalog made for
  // those would be the one the engines reuse.
  const imageHome = c.live?.userHome ?? CONTAINER_HOME;
  const imagePath = c.live?.searchPath ?? CONTAINER_PATH;
  const makeContainerRunner = c.createContainerRunner ?? (inOfficeContainer() ? createContainerRunnerCheck : undefined);
  const containerRunner =
    c.containerRunner ??
    (live && makeContainerRunner
      ? makeContainerRunner({
          catalog: () => discovery.load(imageHome, imagePath),
          now: clock,
          home: imageHome,
          abort: checksStop.signal,
        })
      : undefined);
  /** H9: in the Office image, the token file is looked at again before anything is taken (the cheap file check, no
   * claude), so a token removed since the last runner check holds new work at once. */
  const containerToken =
    c.containerToken ?? (live && inOfficeContainer() ? () => readClaudeToken() !== null : undefined);
  /** The runner check under way: a second ask waits for it rather than start its CLIs again. */
  let checking: Promise<void> | null = null;
  function checkRunners(): Promise<void> {
    checking ??= runnersCheck().finally(() => {
      checking = null;
    });
    return checking;
  }
  /** Asks every engine whether its agent's runners pass today's discovery (one discovery serves them all), and in the
   * Office image whether its claude can run (`containerRunner`). One line each time the answer changes, naming the
   * runners that are not ready, or why its claude cannot run. */
  async function runnersCheck(): Promise<void> {
    const waiting: string[] = [];
    const names: string[] = [];
    for (const engine of engines) {
      let ready = false;
      try {
        ready = engine.agentId !== undefined && (await engine.office!.agents.runnersReady(engine.agentId));
      } catch (error) {
        log(`team: ${engine.project}: its runners could not be checked (${describe(error)})`);
      }
      if (ready) continue;
      // The agent is the engine's default one, fixed when it was made: name its runners, to log in to.
      const agent = engine.office!.agents.list().find((a) => a.id === engine.agentId);
      waiting.push(agent ? `${engine.project} (work ${agent.work.runner}, review ${agent.review.runner})` : engine.project);
      for (const runner of agent ? [agent.work.runner, agent.review.runner] : []) if (!names.includes(runner)) names.push(runner);
    }
    let kind: ContainerRunnerKind | null = null;
    if (containerRunner)
      try {
        kind = await containerRunner();
      } catch (error) {
        log(`team: claude in this Office could not be checked (${describe(error)})`);
        kind = "not_ready";
      }
    runnersReady = waiting.length === 0 && kind === null;
    runnersWaiting = names;
    runnersKind = kind;
    runnersCheckedAt = clock();
    noteRunners(waiting);
  }
  /** The line of the runners' state, said each time it changes. */
  function noteRunners(waiting: string[]): void {
    const kind = runnersKind;
    const note = runnersReady
      ? "team: every repo's runners are ready; claiming again"
      : kind
        ? `team: not claiming: claude: ${kind}: ${CONTAINER_RUNNER_NOTES[kind]}`
        : `team: not claiming: the runners of ${waiting.join(", ")} are not ready; log in to those CLIs on this Mac`;
    // The first ready answer says nothing: claiming is what a live Office does.
    if (note !== runnersNote && !(runnersNote === null && runnersReady)) log(note);
    runnersNote = note;
  }
  /** Whether the runners are ready, as a plan step or a Task is about to be taken: in the Office image the token file
   * is read again first (H9), and with none the runners are not ready from here, as `claude: login` (this Mac's next
   * heartbeat says so), until a runner check finds them ready again. */
  function runnersUsable(): boolean {
    if (runnersReady && containerToken && !containerToken()) {
      runnersReady = false;
      runnersKind = "login";
      runnersWaiting = [];
      runnersCheckedAt = clock();
      noteRunners([]);
    }
    return runnersReady;
  }
  /** What this Mac's heartbeat says, the first that holds: locked (not live); limited while the open record waits on
   * its runner's account, or while a live Office's runners are not ready (which runner, and why); working while an
   * engine runs or the open record moves on; idle otherwise. */
  function presenceOf(): Presence {
    if (!live) return { state: "locked", detail: null, until: null };
    const open = teamStore.openClaim();
    const waiting = open ? waitingOf(open) : null;
    if (waiting) return { state: "limited", detail: `${waiting.runner}: ${waiting.kind}`, until: open?.runnerWait?.retryAt ?? null };
    if (!runnersReady)
      return {
        state: "limited",
        detail: runnersKind ? `claude: ${runnersKind}` : runnersWaiting.length ? `${runnersWaiting.join(", ")}: not_ready` : "not_ready",
        until: null,
      };
    if (gate.busy() || planner?.active() || kitSplitter?.active() || kitLane?.active() || checker?.active() || finisher?.active() || devWork?.active() || (open !== null && open.phase !== "failed"))
      return { state: "working", detail: null, until: null };
    return { state: "idle", detail: null, until: null };
  }

  /** A link file that cannot be used is said once, until it is fixed or its problem changes. */
  let macLinkNote: string | null = null;
  function readMacLinkOnce(): MacLinkFile | null {
    try {
      const file = readMacLink(c.root);
      macLinkNote = null;
      return file;
    } catch (error) {
      const note = `team: Mac 연결 파일을 쓸 수 없어 허브에 이 Mac의 상태를 보내지 않습니다 — ${printable(error instanceof Error ? error.message : String(error))}`;
      if (note !== macLinkNote) log(note);
      macLinkNote = note;
      return null;
    }
  }
  /** The links-only sync's lines of the last check that went through: a line said then is not said again. */
  let syncSaid = new Set<string>();
  async function linksOnlySync(file: MacLinkFile, client: Pick<MacClient, "repos" | "link">) {
    const said = new Set<string>();
    const { pending, minted } = await syncMacRepos(
      {
        root: c.root,
        hub: file.hub,
        macId: file.macId,
        member: { id: file.memberId, name: file.memberName },
        client,
        git: hostEnv,
        ghLogin: null,
        say: (line) => {
          said.add(line);
          if (!syncSaid.has(line)) log(`team: ${line}`);
        },
      },
      "links-only",
    );
    syncSaid = said;
    // A link minted now reaches its lane at once: a lane cut off by a re-pair waits no extra repo check (the Hub
    // shows an open Task held after 10 minutes without a heartbeat).
    if (minted.length) await recheckLanes();
    return pending;
  }
  const macClientFor = c.macClientFor ?? ((file: MacLinkFile) => macClient(file));
  /** A claim tick is under way: a Task the Hub gives in it is not recorded yet. */
  let claimTicking = false;
  // A stopping Office is not restarted (the stop is the person's), nor one whose claim is under way.
  const restartIdle = (): boolean =>
    !stopped &&
    !claimTicking &&
    !planner?.active() &&
    !kitSplitter?.active() &&
    !kitLane?.active() &&
    !trackerLane?.active() &&
    !tokenWatch?.active() &&
    !checker?.active() &&
    !finisher?.active() &&
    !devWork?.active() &&
    teamStore.openClaim() === null &&
    !gate.busy();
  /** E3's "일하지 않는": what the Mac's heartbeat calls idle, with no claim tick under way and the drive at rest. A failed
   * Task's open record waits for its PL and runs nothing, so it does not keep the Office on its old version. */
  const updateIdle = (): boolean => {
    if (stopped || claimTicking || ex.busy() || gate.busy()) return false;
    if (planner?.active() || kitSplitter?.active() || kitLane?.active() || trackerLane?.active() || tokenWatch?.active() || checker?.active() || finisher?.active() || devWork?.active()) return false;
    const open = teamStore.openClaim();
    return open === null || open.phase === "failed";
  };
  // The Hub's version, followed only by an Office in its image that knows its own commit (D3, T6).
  const images = version.auto ? (c.officeImages ?? containerImageOps(c.root, version.commit)) : undefined;
  const updater = images
    ? createOfficeUpdater({
        version,
        root: c.root,
        idle: updateIdle,
        prepare: images.prepare,
        replace: images.replace,
        log,
        now: clock,
      })
    : undefined;
  const watch = createMacWatch({
    linkOf: c.macLinkOf ?? readMacLinkOnce,
    clientFor: macClientFor,
    presence: presenceOf,
    idle: restartIdle,
    report: () => ({ office: version, update: updater?.report() ?? null }),
    onHubCommit: (commit) => updater?.observe(commit),
    // Nor a live one whose runners are not ready (asked afresh, a restart is rare): its `up` would refuse and leave
    // it off, where in place it waits, limited, until the person logs in. A locked Office never checks its runners.
    startable: async () => {
      if (!live) return true;
      await checkRunners();
      return runnersReady;
    },
    sync: c.macSync ?? linksOnlySync,
    restart: c.restartSelf ?? (() => spawnMacRestart(c.root, hostEnv)),
    log,
    now: clock,
    root: c.root,
  });

  /** New work is held: a restart for the repo set, or a change to the Hub's version (T6), waits for what runs or was
   * started. */
  const held = (): boolean => watch.holding() || (updater?.holding() ?? false);

  /** Whether the scheduler would ask the Hub for a claim now, the runners aside: the same order of checks. */
  function claimCouldFollow(): boolean {
    if (held()) return false;
    if (teamStore.openClaim() !== null) return false;
    const { paused, dailyCap } = teamStore.settings();
    if (paused || (dailyCap !== null && teamStore.claimedToday() >= dailyCap)) return false;
    if (gate.busy()) return false;
    return lanes.some((lane) => lane.state === "ready" && lane.link !== null);
  }
  /** The ready lanes with a plan link, in registration order: what the planner asks for plan work through. */
  function planLanes(): PlanLane[] {
    return lanes.flatMap((lane) => {
      const link = planLinks.get(lane) ?? null;
      if (lane.state !== "ready" || lane.link === null || link === null) return [];
      return [{ project: lane.project, checkout: engineOf(lane.project).checkout, repoId: link.repoId, link }];
    });
  }
  /** Whether the planner would ask the Hub for plan work now, the runners aside: a pause and the daily cap do not
   * hold plan work. */
  function planCouldFollow(): boolean {
    return planner !== undefined && !held() && teamStore.openClaim() === null && !gate.busy() && planLanes().length > 0;
  }
  /** Before a claim tick: the runners are checked only when a claim or plan work could follow (in the Office image,
   * always: its Mac's 실행기 준비됨 row follows them, E5), and then at once while they were last found not ready, else
   * once every `recheckMs` (a discovery starts the codex and claude CLIs). */
  async function runnersBeforeTick(): Promise<void> {
    if (!live || !(containerRunner || claimCouldFollow() || planCouldFollow())) return;
    if (runnersReady && runnersCheckedAt !== null && clock() - runnersCheckedAt < recheckMs) return;
    await checkRunners();
  }

  // A Task is claimed only when it can run here: live, every engine's runners ready, no record open, and no restart
  // of this Office held.
  const scheduler = createClaimScheduler({
    lanes,
    store: teamStore,
    busy: () => gate.busy(),
    canExecute: () => live && teamStore.openClaim() === null && !held() && runnersUsable(),
    stageOf: (open) => ex.stageOf(open),
    onDropped: (open, reason) => ex.onDropped(open, reason),
    // Until the start's first drive has settled, a verified or merging record may hold a merged PR whose claim the
    // PL released: that drive's late report needs the record, so a heartbeat NOT_YOURS leaves it in place.
    keepOnNotYours: (open) => !firstDriven && (open.phase === "verified" || open.phase === "merging"),
    log,
  });

  /** The lanes that are not ready, worked out again in place (the scheduler
   * holds these same objects): the link file is read again, gh is asked again
   * for a host that failed, and the state follows from the two. A lane the Hub
   * refused (relink, hub-too-old) is tried again this way: if the Hub still
   * refuses it, the next claim takes it out of use again. */
  async function recheck(): Promise<void> {
    const pending = lanes.filter((lane) => lane.state !== "ready");
    if (pending.length === 0) return;
    const asked = new Map<string, Promise<GhResult | null>>();
    for (const lane of pending) {
      const { host } = where.get(lane)!;
      if (host && !lane.gh?.ok && !asked.has(host)) asked.set(host, checkGh(host));
    }
    const answers = new Map<string, GhResult | null>();
    for (const [host, answer] of asked) answers.set(host, await answer);
    if (stopped) return;
    for (const lane of pending) {
      const { dataDir, host } = where.get(lane)!;
      const before = lane.state;
      lane.link = linkFor(lane.project, dataDir);
      planLinks.set(lane, planLinkFor(dataDir));
      if (host && answers.has(host)) lane.gh = answers.get(host)!;
      lane.state = stateOf(lane);
      if (lane.state === "ready") log(`team: ${lane.project}: ready again (was ${before})`);
      else if (lane.state !== before) log(`team: ${lane.project}: not claiming yet: ${why(lane)}`);
    }
  }
  /** `recheck`, one at a time: the repo check and a Mac sync that minted a link never work the same lanes at once. */
  let rechecking: Promise<void> = Promise.resolve();
  function recheckLanes(): Promise<void> {
    const next = rechecking.then(recheck, recheck);
    rechecking = next.catch(() => {});
    return next;
  }

  /** A timer whose run never overlaps itself and whose failure is logged, never thrown. */
  function every(ms: number, what: string, run: () => Promise<unknown>) {
    let running = false;
    const timer = setInterval(() => {
      if (stopped || running) return;
      running = true;
      Promise.resolve()
        .then(run)
        .catch((error) => log(`team: the ${what} failed (${describe(error)}); trying again next cycle`))
        .finally(() => {
          running = false;
        });
    }, ms);
    timer.unref();
    timers.push(timer);
  }
  // The start's own runner check, on the start's one discovery; later checks run their own. In the Office image its
  // claude check (a turn against the API, E5) may outlast the start's time limit: it goes on after the start, nothing
  // is claimed until it has answered, and this Mac's presence waits for its answer.
  let firstCheck: Promise<void> | null = null;
  if (live && containerRunner) firstCheck = checkRunners().finally(() => discovery.hold(false));
  else {
    if (live) await checkRunners();
    discovery.hold(false);
  }

  /** A locked Office leaves a record that may hold a merged PR (verified, merging) for a live start: a heartbeat
   * answered NOT_YOURS would drop it with nothing pending, and the merge would never be reported. A live
   * start drives it at once and keeps it through a NOT_YOURS until that drive settles. One line per claim. */
  const leftForLive = new Set<string>();
  function holdsForLive(): boolean {
    if (live) return false;
    const open = teamStore.openClaim();
    if (!open || (open.phase !== "verified" && open.phase !== "merging")) return false;
    if (!leftForLive.has(open.claimId)) {
      leftForLive.add(open.claimId);
      log(
        `team: ${open.project}: story-${open.task.story?.number} task-${open.task.number} is ${open.phase}; no heartbeat and no drop until a start with --live finishes it`,
      );
    }
    return true;
  }

  // At once, the open record left by the last run (if any) is taken one phase further. Heartbeats do not wait for
  // it (a re-verify can take the checks' whole time limits, and a Task without heartbeats shows held): until it
  // settles, `keepOnNotYours` keeps a record left verified or merging whose claim the PL released, so it still
  // reaches its late merged report; a cancel is honoured by the merge step's own second lock ask.
  if (live)
    void ex.drive().then(() => {
      firstDriven = true;
    });
  // The PL's plan work, only when live: a step runs only where a Task could (live, runners ready, no record open, no
  // run, no restart held) and once the executor's drive is idle: a drive whose record a heartbeat dropped may still
  // run git on a checkout the planner fetches into. A pause and the daily cap are for Tasks.
  if (live) {
    const planWork = {
      root: c.root,
      lanes: planLanes,
      engineOf: (project: string) => engineOf(project).office!,
      canStart: () =>
        live && teamStore.openClaim() === null && !gate.busy() && !ex.busy() && !held() && !stopped && runnersUsable(),
      git: c.planGit ?? planGitOps(hostEnv),
      beatMs: c.beatMs ?? BEAT_MS,
      recheckMs,
      log,
      now: c.now,
    };
    planner = createPlanner(planWork);
    // A kit plan's repo split runs where a plan step could, on the same lanes, engines and planning tree git.
    kitSplitter = createKitSplitter(planWork);
  }
  /** Every registered repo whose Hub repo id is known, with its checkout and engine, whatever its state: a Story
   * check needs neither gh nor that repo's link. `ready` lanes are the ones the Hub is asked through. */
  function checkLanes(): FinishLane[] {
    return lanes.flatMap((lane) => {
      const plan = planLinks.get(lane) ?? null;
      if (plan === null) return [];
      const engine = engineOf(lane.project);
      let repoName = basename(lane.project);
      try {
        repoName = readLinkConfig(where.get(lane)!.dataDir)?.repoName ?? repoName;
      } catch {
        // a link file that cannot be read was said by `linkFor`; the folder name will do
      }
      return [{
        project: lane.project, repoId: plan.repoId, repoName, checkout: engine.checkout, remote: engine.remote,
        link: lane.link, ready: lane.state === "ready" && lane.link !== null, engine: engine.office!,
      }];
    });
  }
  /** Where a Task could run: live, runners ready, no record open, no run, no restart held, the drive idle, not stopping. */
  const canRunStory = () =>
    live && teamStore.openClaim() === null && !gate.busy() && !ex.busy() && !held() && !stopped && runnersUsable();
  // The PL Office's merge of a locally approved Story (D48), only when live: after the PL's own approval, so neither a
  // pause nor 자동으로 일하기 holds it; it runs where a Task could.
  finisher = live
    ? createStoryFinisher({
        lanes: checkLanes,
        canRun: canRunStory,
        git: c.finishGit ?? {
          prepare: (checkout, task) => prepareStoryMerge(checkout, task, hostEnv),
          tip: (checkout, storyBase) => storyBaseTip(checkout, storyBase, hostEnv),
        },
        pr: c.finishPr ?? {
          ensure: (remote, p) => ensureStoryPr(remote, p, hostEnv),
          view: (remote, number) => viewStoryPr(remote, number, hostEnv),
          merge: (remote, p) => mergeStoryPr(remote, p, hostEnv),
          close: (remote, p) => closeStoryPr(remote, p, hostEnv),
        },
        log,
      })
    : undefined;
  // The PL's dev PRs (D50), only when live and where a Task could run: the revert uses the Office checkout.
  devWork = live
    ? createStoryDev({
        lanes: checkLanes,
        canRun: canRunStory,
        git: c.devGit ?? {
          push: (checkout, p) => pushDevBranch(checkout, p, hostEnv),
          revert: (checkout, p) => revertDevMerge(checkout, p, hostEnv),
        },
        pr: c.devPr ?? {
          ensure: (remote, p) => ensureDevPr(remote, p, hostEnv),
          view: (remote, number) => viewDevPr(remote, number, hostEnv),
          close: (remote, p) => closeDevPr(remote, p, hostEnv),
        },
        log,
      })
    : undefined;
  // The executor's kit shares (hub-story-runs-on-kit T7), only when live: a turn runs in the background, beside the other
  // lanes (it may take two hours, D28), and starts where a plan step could, apart from Task runs.
  if (live) {
    /** The ready repos with a plan link: a share comes through the link of its own repo. */
    const kitLanes = (): KitLaneRepo[] =>
      planLanes().map((l) => ({ project: l.project, repoId: l.repoId, remote: engineOf(l.project).remote, link: l.link }));
    const sessions = c.kitSessions ?? defaultKitSessions(kitLanes);
    kitLane = createKitLane({
      lanes: kitLanes,
      sessions,
      publish:
        c.kitPublish ??
        createKitPublish({
          sessions: sessions as KitSessions,
          git: {
            fetchKitBundle: (target, bundle) => fetchKitBundle(target, bundle, hostEnv),
            isAncestor: (dir, a, b) => isAncestor(dir, a, b, hostEnv),
            pushKitBranch: (dir, url, sha, branch) => pushKitBranch(dir, url, sha, branch, hostEnv),
            fetchKitBaseInto: (dir, url, branch) => fetchKitBaseInto(dir, url, branch, hostEnv),
            mergeConflicts: (dir, ours, theirs) => mergeConflicts(dir, ours, theirs, hostEnv),
            markedFiles: (dir, sha, files) => markedFiles(dir, sha, files, hostEnv),
            commitsTouching: (dir, ours, base, files) => commitsTouching(dir, ours, base, files, hostEnv),
            bundleKitBase: (dir, ours, file) => bundleKitBase(dir, ours, file, hostEnv),
          },
          pr: {
            ensure: (remote, p) => ensureKitPr(remote, p, hostEnv),
            merge: (remote, p) => mergeKitPr(remote, p, hostEnv),
          },
        }),
      canStart: () => live && !held() && !stopped && runnersUsable(),
      recheckMs,
      log,
      now: c.now,
    });
  }
  // The tracker records this member owes (tracker-records-kit-plans T4), only when live: one at a time in the background,
  // through any of the member's links; work never waits for them.
  if (live)
    trackerLane = createTrackerLane({
      link: () => planLanes()[0]?.link ?? null,
      claude: async () => {
        const install = (await discovery.load(imageHome, imagePath)).installs.claude;
        return install.status === "ready" && !install.blocked && install.path && install.sha256
          ? { binary: install.path, sha256: install.sha256, model: TRACKER_MODEL }
          : null;
      },
      canStart: () => live && !held() && !stopped && runnersUsable() && (tokenWatch?.settled() ?? true),
      ...(c.trackerRecord ? { record: c.trackerRecord } : {}),
      log,
    });
  // The member's tracker token (tracker-records-kit-plans T5): checked when the Hub's tracker server or the token changed
  // and every few hours, through the Mac link, so that /mac shows 작업 기록 연결됨 and the Hub knows who has none (H4).
  // A token that is not there is told without claude; a check needs a live Office with its runners ready.
  if (inOfficeContainer() || c.trackerTokenFile !== undefined) {
    const imageClaude = async () => {
      const install = (await discovery.load(imageHome, imagePath)).installs.claude;
      return install.status === "ready" && !install.blocked && install.path && install.sha256
        ? { binary: install.path, sha256: install.sha256, model: TRACKER_MODEL }
        : null;
    };
    tokenWatch = createTrackerTokenWatch({
      root: c.root,
      link: c.macLinkOf ?? readMacLinkOnce,
      client: macClientFor,
      claude: imageClaude,
      canCheck: () => live && !held() && !stopped && runnersUsable(),
      ...(c.trackerTokenFile !== undefined ? { tokenFile: c.trackerTokenFile } : {}),
      ...(c.trackerRecord ? { record: c.trackerRecord } : {}),
      log,
      now: clock,
    });
  }
  /** The kit session runner on the Office VM's docker (only in the Office image: elsewhere a turn says so). */
  function defaultKitSessions(kitLanes: () => KitLaneRepo[]): KitSessions {
    let client: ReturnType<typeof dockerClient> | null = null;
    const docker = (): ReturnType<typeof dockerClient> => {
      if (!inOfficeContainer())
        fail("KIT_NEEDS_CONTAINER", "kit 세션은 컨테이너로 도는 Office에서만 실행됩니다. Office를 컨테이너로 다시 설치하세요.");
      return (client ??= dockerClient(CONTAINER_DOCKER_SOCKET));
    };
    const kitDocker: KitDocker = {
      run: (args, timeoutMs, maxBytes, signal) => docker().run(args, timeoutMs, maxBytes, signal),
      spawn: (args, extra) => docker().spawn(args, extra),
    };
    const remoteOf = (repoId: string) => kitLanes().find((l) => l.repoId === repoId)?.remote ?? null;
    return createKitSessions({
      root: c.root,
      docker: kitDocker,
      kitFiles: (commit) => {
        const via = planLanes()[0]?.link;
        return via ? via.kitFiles(commit) : Promise.reject(Object.assign(new Error("HUB_NO_LINK"), { code: "HUB_NO_LINK" }));
      },
      git: kitGit({
        // The share's own repo is this Office's registered one; an earlier repo is fetched from the Hub's address of it (F5).
        urlOf: (repoId, remote) => {
          const own = remoteOf(repoId);
          return own ? kitRepoUrl(own) : remote ? kitRepoUrl(remote) : null;
        },
        fetchInto: (target, url, ref) => fetchInto(target, url, ref, hostEnv),
        startLocalBranch: (dir, branch, sha, url) => startLocalBranch(dir, branch, sha, url, hostEnv),
        extractTree: (checkout, sha, target) => extractTree(checkout, sha, target, hostEnv),
      }),
      gitHosts: (share) => {
        const own = remoteOf(share.repo.id);
        if (!own) return [];
        try {
          return [remoteHost(own)];
        } catch {
          return [];
        }
      },
      author: (share) => {
        const own = remoteOf(share.repo.id);
        return readGitAuthor(own ? kitRepoUrl(own) : null, hostEnv);
      },
      log,
    });
  }
  // The PL's Story check (D47), only when live and where a Task could run (runners ready, no record open, no run, no
  // restart held, the executor's drive idle): whatever the PL's 자동으로 일하기 says. A paused Office takes no new
  // check but goes on with one it holds, so that claim does not sit held without a heartbeat.
  checker = live
    ? createStoryChecker({
        lanes: checkLanes,
        canRun: canRunStory,
        canTake: () => !teamStore.settings().paused,
        git: c.checkGit ?? { checkoutStoryBase: (checkout, task) => checkoutStoryBase(checkout, task, hostEnv) },
        beatMs: c.beatMs ?? BEAT_MS,
        now: c.now,
        log,
      })
    : undefined;
  async function claimTick(): Promise<unknown> {
    await runnersBeforeTick();
    if (stopped) return;
    claimTicking = true;
    try {
      // Plan work first (the PL waits for it on the web); a tick that did a plan step claims nothing.
      if (planner && (await planner.tick()).ran) return;
      if (stopped) return;
      // Then a kit plan's repo split, which the PL also waits for on the web; a tick that ran one claims nothing.
      if (kitSplitter && (await kitSplitter.tick()).ran) return;
      if (stopped) return;
      // Then the PL's Story check; a tick that ran one claims nothing.
      if (checker && (await checker.tick()).ran) return;
      if (stopped) return;
      // Then the merge of a Story its PL approved (D48); a tick that ran one claims nothing.
      if (finisher && (await finisher.tick()).ran) return;
      if (stopped) return;
      // Then a dev PR the PL asked for, or one to follow (D50); a tick that pushed or opened one claims nothing.
      if (devWork && (await devWork.tick()).ran) return;
      if (stopped) return;
      // Then a kit share this Office executes: its turn or merge only starts here and runs in the background, so the
      // claim goes on in the same tick.
      if (kitLane) await kitLane.tick();
      // Then a tracker record this member owes, the same way (tracker-records-kit-plans T4).
      if (trackerLane) await trackerLane.tick();
      if (stopped) return;
      return await scheduler.tick();
    } finally {
      claimTicking = false;
    }
  }
  /** One look of the change to the Hub's version at a time. */
  let updateTicking = false;
  async function updateTick(): Promise<void> {
    if (!updater || stopped || updateTicking) return;
    updateTicking = true;
    try {
      await updater.tick();
    } finally {
      updateTicking = false;
    }
  }
  every(c.claimMs ?? CLAIM_MS, "claim tick", async () => {
    try {
      return await claimTick();
    } finally {
      // The change to the Hub's version (T6) is decided right after a claim tick: a Task the Hub gives in a tick is
      // open by its end, and an idle Office's ticks would otherwise always overlap its beats.
      await updateTick();
    }
  });
  // And while a claim tick runs long (a plan step runs inside one): the image is got meanwhile, and new work held
  // once it is here (E3). The change itself waits: no claim tick may be under way (updateIdle).
  if (updater)
    every(c.beatMs ?? BEAT_MS, "office version", async () => {
      if (claimTicking) await updateTick();
    });
  every(c.beatMs ?? BEAT_MS, "heartbeat", async () => {
    if (stopped || holdsForLive()) return;
    return scheduler.beat();
  });
  every(recheckMs, "repo check", recheckLanes);
  // The kit shares' leases, while a turn runs or the PL has the turn.
  if (kitLane) every(c.beatMs ?? BEAT_MS, "kit share heartbeat", () => kitLane!.beat());
  if (live) every(c.driveMs ?? DRIVE_MS, "drive", () => ex.drive());
  // A connected Mac: its presence at once and every beat (nothing without a Mac link), its repo set every recheck.
  let firstChecked = firstCheck === null;
  every(c.beatMs ?? BEAT_MS, "presence", async () => {
    if (firstChecked) await watch.beat();
  });
  every(recheckMs, "mac repo check", () => watch.check());
  if (tokenWatch) every(recheckMs, "tracker token check", () => tokenWatch!.tick());
  // The image the last change left behind, once its replacer has gone.
  if (images) every(recheckMs, "old Office image removal", () => images.retire());
  void (firstCheck ?? Promise.resolve())
    .catch((error) => log(`team: the start's runner check failed (${describe(error)}); trying again next cycle`))
    .then(() => {
      firstChecked = true;
      // The token check right after the start's runner check (nothing to do while the last one stands).
      if (!stopped && tokenWatch) void tokenWatch.tick().catch((error) => log(`team: the tracker token check failed (${describe(error)}); trying again next cycle`));
      if (!stopped) return watch.beat();
    })
    .catch((error) => log(`team: the presence failed (${describe(error)}); trying again next cycle`));
  // The Office record says which version came on (Events to record; in the image also the container's output, E3).
  log(`team: Office ${version.commit ? `${shortCommit(version.commit)} ` : ""}켜짐`);

  return {
    status() {
      const { paused, dailyCap } = teamStore.settings();
      const open = teamStore.openClaim();
      return {
        repos: lanes.map(({ project, remote, state, gh }) => ({ project, remote, state, gh })),
        execution: live ? "live" : "locked",
        paused,
        dailyCap,
        today: teamStore.claimedToday(),
        claim: open && {
          storyNumber: open.task.story?.number,
          taskNumber: open.task.number,
          title: open.task.title,
          project: open.project,
          phase: open.phase,
          attempts: open.attempts,
          waiting: waitingOf(open),
        },
        blockedBy: scheduler.blockedBy(),
        busy: gate.busy(),
        office: version,
        idle: updateIdle(),
      };
    },
    assertIdle() {
      for (const engine of engines) engine.office!.assertIdle();
    },
    beginStop() {
      stopTimers();
      planner?.stop();
      kitSplitter?.stop();
      kitLane?.stop();
      trackerLane?.stop();
      tokenWatch?.stop();
      checker?.stop();
      finisher?.stop();
      devWork?.stop();
      gate.stop();
      for (const engine of engines) engine.office!.beginStop();
    },
    close: closeAll,
  };
}
