/**
 * The kit the Hub runs Stories on (hub-story-runs-on-kit D1, D10–D12): which pazmo-story-to-dev version is current, which
 * newer one was refused and why, and the accepted kits' files for linked Offices.
 *
 * Settings (environment of the Hub process):
 * - `PAZMO_HUB_KIT_SOURCE`: the kit's git repository, an `https://` URL, a `file://` URL or an absolute path (a local
 *   copy for QA). Default: the public kit repository. `off`: the Hub does not look for a kit (tests).
 * - `PAZMO_HUB_KIT_PIN`: a commit of that repository (7–40 hex characters) the Hub uses instead of the newest version,
 *   for a rollback. Unset: the newest version.
 *
 * Every KIT_CHECK_MS (and once at start) the watcher fetches the source's default branch into a bare cache, finds the
 * commit that set the current `.claude-plugin/plugin.json` version on that branch (D1: a new version is the commit where
 * the version changed, followed on first parents so a release merge is the commit), copies that commit's files out and
 * runs `checkKitFiles`. A commit is checked once; its verdict is kept. An accepted kit's files stay at
 * `<root>/<commit>/` for as long as the Hub's data, so a session that started on it can always get it again.
 *
 * For later work: `current()` is the accepted kit new sessions start on; `latestRefusal()` is the newest version the
 * Hub saw and refused, while it is still the newest; `files(commit)` is an accepted kit's files as the link API sends
 * them (`GET /api/link/story/kit`, `GET /api/link/story/kit-files?commit=`).
 */
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { fail } from "../cli/project.ts";

export const KIT_DEFAULT_SOURCE = "https://github.com/syjkim0125/pazmo-story-to-dev.git";
export const KIT_PLUGIN_NAME = "pazmo-story-to-dev";
/** How often the Hub looks for a new kit version. */
export const KIT_CHECK_MS = 10 * 60_000;
const GIT_TIMEOUT_MS = 120_000;
/** A kit larger than this, or with more files, is refused: the link API sends it whole. */
export const KIT_MAX_BYTES = 20 * 1024 * 1024;
export const KIT_MAX_FILES = 2000;
/** How far back the watcher looks for the commit that set the current version. */
const VERSION_WALK = 500;
const PLUGIN_JSON = ".claude-plugin/plugin.json";
const SKILL = "skills/story/SKILL.md";
const STORY = "skills/story/assets/STORY.md";
const REVIEW = "skills/story/assets/REVIEW.md";
const VERSION = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]+)?$/;
const SHA = /^[0-9a-f]{40}$/;

export type KitSettings = { source: string | null; pin: string | null };
/** An accepted kit: new sessions start on `current()`; `dir` holds its files. */
export type KitAccepted = { version: string; commit: string; dir: string; acceptedAt: number };
/** A refused kit commit. `version` is null when its plugin.json gave none. */
export type KitRefusal = { version: string | null; commit: string; reason: string; at: number };
export type KitStatus = { source: string | null; pin: string | null; lastCheckAt: number | null; lastError: string | null };
export type KitFile = { path: string; mode: 0o644 | 0o755; content: string };
/** What `GET /api/link/story/kit-files` answers: each file's path, mode and base64 content. */
export type KitFiles = { version: string; commit: string; files: KitFile[] };
/**
 * What the new Story page shows about the kit. `problem`: why the last check failed, while the Hub has accepted no kit
 * yet (a check that fails later keeps the current kit and says nothing there).
 */
export type KitLine = {
  current: { version: string } | null;
  refusal: { version: string | null; commit: string; reason: string } | null;
  problem: string | null;
};

/** The source and pin from the Hub's environment; a malformed one stops the Hub at start. */
export function kitSettings(env: NodeJS.ProcessEnv = process.env): KitSettings {
  const raw = env.PAZMO_HUB_KIT_SOURCE?.trim();
  const pinRaw = env.PAZMO_HUB_KIT_PIN?.trim();
  const pin = pinRaw ? pinRaw.toLowerCase() : null;
  if (pin !== null && !/^[0-9a-f]{7,40}$/.test(pin))
    fail("ARGUMENT", "PAZMO_HUB_KIT_PIN은 kit 저장소 커밋의 16진수 7–40자여야 합니다.");
  if (raw === "off") return { source: null, pin };
  const source = raw || KIT_DEFAULT_SOURCE;
  if (/[\u0000-\u001f\u007f]/.test(source)) fail("ARGUMENT", "PAZMO_HUB_KIT_SOURCE에 제어 문자가 있습니다.");
  if (isAbsolute(source)) return { source, pin };
  let url: URL;
  try {
    url = new URL(source);
  } catch {
    return fail("ARGUMENT", "PAZMO_HUB_KIT_SOURCE는 https:// 주소, file:// 주소, 절대 경로 또는 off여야 합니다.");
  }
  if ((url.protocol !== "https:" && url.protocol !== "file:") || url.username || url.password || url.search || url.hash)
    fail("ARGUMENT", "PAZMO_HUB_KIT_SOURCE는 사용자 정보·쿼리 없는 https:// 또는 file:// 주소여야 합니다.");
  return { source, pin };
}

/** The version in a plugin.json text, or null. */
export function kitVersionOf(pluginJson: string): string | null {
  try {
    const value = JSON.parse(pluginJson) as { version?: unknown };
    return typeof value?.version === "string" && VERSION.test(value.version) ? value.version : null;
  } catch {
    return null;
  }
}

const read = (dir: string, path: string): string | null => {
  const file = join(dir, path);
  try {
    return lstatSync(file).isFile() ? readFileSync(file, "utf8") : null;
  } catch {
    return null;
  }
};
const statusLine = (text: string, words: string[]) =>
  text.split("\n").some((line) => /^\s*Status:/.test(line) && words.every((w) => new RegExp(`\\b${w}\\b`).test(line)));

/**
 * The static compatibility check (D11): what this Hub and its Offices read from the kit is there. Null when the kit
 * passes, else the reason in the words the new Story page shows after "이 허브와 맞지 않습니다: ".
 */
export function checkKitFiles(dir: string): string | null {
  const plugin = read(dir, PLUGIN_JSON);
  if (plugin === null) return `${PLUGIN_JSON}이 없습니다.`;
  let manifest: { name?: unknown; version?: unknown };
  try {
    manifest = JSON.parse(plugin);
  } catch {
    return `${PLUGIN_JSON}을 JSON으로 읽을 수 없습니다.`;
  }
  if (manifest?.name !== KIT_PLUGIN_NAME) return `${PLUGIN_JSON}의 name이 ${KIT_PLUGIN_NAME}이 아닙니다.`;
  if (kitVersionOf(plugin) === null) return `${PLUGIN_JSON}에 버전(예: 0.6.0)이 없습니다.`;
  const skill = read(dir, SKILL);
  if (skill === null) return `story 스킬(${SKILL})이 없습니다.`;
  const front = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(skill.replace(/\r\n?/g, "\n"));
  if (!front || !/^name:\s*story\s*$/m.test(front[1]))
    return `${SKILL}의 머리말에 name: story가 없습니다.`;
  const story = read(dir, STORY);
  if (story === null) return `계획 틀(${STORY})이 없습니다.`;
  if (!statusLine(story, ["Draft", "Approved"])) return `계획 틀(${STORY})에 Draft와 Approved를 적는 Status: 줄이 없습니다.`;
  const review = read(dir, REVIEW);
  if (review === null) return `최종 리뷰 틀(${REVIEW})이 없습니다.`;
  if (!statusLine(review, ["Accepted"])) return `최종 리뷰 틀(${REVIEW})에 Accepted를 적는 Status: 줄이 없습니다.`;
  return null;
}

/** The particle after a version read aloud in Korean: its last digit decides (0 영, 3 삼, 6 육 end in a consonant; 1 일, 7 칠, 8 팔 in ㄹ). */
function lastDigit(version: string): number | null {
  const m = /(\d)[^0-9]*$/.exec(version);
  return m ? Number(m[1]) : null;
}
/** "kit 0.5.1로 진행합니다" / "kit 0.6.0으로 진행합니다". */
export function kitUsingLine(version: string): string {
  const d = lastDigit(version);
  const ro = d === null ? "(으)로" : [0, 3, 6].includes(d) ? "으로" : "로";
  return `kit ${version}${ro} 진행합니다`;
}
/** "kit 0.6.0은 이 허브와 맞지 않습니다: <이유>"; a commit with no version is named by its short sha. */
export function kitRefusalLine(r: { version: string | null; commit: string; reason: string }): string {
  if (r.version === null) return `kit 저장소의 새 커밋 ${r.commit.slice(0, 7)}은 이 허브와 맞지 않습니다: ${r.reason}`;
  const d = lastDigit(r.version);
  const eun = d === null ? "은(는)" : [2, 4, 5, 9].includes(d) ? "는" : "은";
  return `kit ${r.version}${eun} 이 허브와 맞지 않습니다: ${r.reason}`;
}

/** How much of a failed check's reason the new Story page shows. */
const PROBLEM_MAX = 500;
/** "허브가 kit 저장소를 확인하지 못했습니다: <이유>." and what the Hub's admin can do about it. */
export function kitProblemLine(reason: string): string {
  const why = reason.length > PROBLEM_MAX ? `${reason.slice(0, PROBLEM_MAX)}…` : reason.replace(/[\s.]+$/, "");
  return (
    `허브가 kit 저장소를 확인하지 못했습니다: ${why}. ` +
    "허브 관리자는 kit 출처(PAZMO_HUB_KIT_SOURCE)와 고정(PAZMO_HUB_KIT_PIN)이 맞는지, 허브에서 그 저장소에 닿는지 확인하세요. " +
    `설정을 고쳤으면 허브를 다시 띄우세요. 그 밖에는 허브가 ${KIT_CHECK_MS / 60_000}분마다 다시 확인합니다.`
  );
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS hub_kit_versions(
  commit_sha TEXT PRIMARY KEY,
  version TEXT,
  state TEXT NOT NULL CHECK(state IN ('accepted','refused')),
  reason TEXT,
  checked_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS hub_kit_state(
  id INTEGER PRIMARY KEY CHECK(id=1),
  current_commit TEXT,
  current_since INTEGER,
  target_commit TEXT,
  last_check_at INTEGER,
  last_error TEXT
);
INSERT OR IGNORE INTO hub_kit_state(id) VALUES (1);
`;
type VersionRow = { commit_sha: string; version: string | null; state: "accepted" | "refused"; reason: string | null; checked_at: number };
type StateRow = { current_commit: string | null; current_since: number | null; target_commit: string | null; last_check_at: number | null; last_error: string | null };
type Arg = string | number | null;

class KitGitError extends Error {}
/** Where each pass fetches the source's default branch to. */
const INCOMING = "refs/kit/incoming";
/** What git said, on one line: its last fatal, error and warning lines (else its last lines), not the advice around them. */
const lastLines = (text: string) => {
  const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
  const said = lines.filter((line) => /^(?:fatal|error|warning):/.test(line));
  return (said.length ? said : lines).slice(-3).join(" ");
};

/**
 * The Hub's kit: its records live in the Hub database, its files under `root` (`<data>/team-hub/kit`). `refresh()` is
 * one watcher pass; `start()` runs it now and every `intervalMs`; `stop()` ends the timer and any git it started.
 */
export class HubKit {
  readonly #db: DatabaseSync;
  readonly #root: string;
  readonly #settings: KitSettings;
  readonly #now: () => number;
  #running: Promise<void> | null = null;
  #timer: NodeJS.Timeout | null = null;
  #abort = new AbortController();
  #log: (line: Record<string, unknown>) => void;

  constructor(db: DatabaseSync, root: string, settings: KitSettings, o: { now?: () => number; log?: (line: Record<string, unknown>) => void } = {}) {
    this.#db = db;
    this.#root = root;
    this.#settings = settings;
    this.#now = o.now ?? Date.now;
    this.#log = o.log ?? ((line) => console.error(JSON.stringify(line)));
    db.exec(SCHEMA);
  }
  #get<T>(sql: string, ...args: Arg[]): T | undefined {
    const row = this.#db.prepare(sql).get(...args);
    return row ? ({ ...row } as T) : undefined;
  }
  #run(sql: string, ...args: Arg[]) {
    this.#db.prepare(sql).run(...args);
  }
  #state(): StateRow {
    return this.#get<StateRow>("SELECT current_commit,current_since,target_commit,last_check_at,last_error FROM hub_kit_state WHERE id=1")!;
  }
  #record(commit: string): VersionRow | undefined {
    return this.#get<VersionRow>("SELECT * FROM hub_kit_versions WHERE commit_sha=?", commit);
  }

  /** The accepted kit new sessions start on, or null before the Hub has accepted one. */
  current(): KitAccepted | null {
    const s = this.#state();
    return s.current_commit ? this.accepted(s.current_commit) : null;
  }
  /** The accepted kit at `commit` (a session that started on it keeps it), or null. */
  accepted(commit: string): KitAccepted | null {
    const row = SHA.test(commit) ? this.#record(commit) : undefined;
    if (!row || row.state !== "accepted" || row.version === null) return null;
    return { version: row.version, commit: row.commit_sha, dir: join(this.#root, row.commit_sha), acceptedAt: row.checked_at };
  }
  /** The newest kit version the Hub saw, when it refused it; null once a later pass found an accepted or another one. */
  latestRefusal(): KitRefusal | null {
    const target = this.#state().target_commit;
    const row = target ? this.#record(target) : undefined;
    return row && row.state === "refused" ? { version: row.version, commit: row.commit_sha, reason: row.reason ?? "", at: row.checked_at } : null;
  }
  status(): KitStatus {
    const s = this.#state();
    return { source: this.#settings.source, pin: this.#settings.pin, lastCheckAt: s.last_check_at, lastError: s.last_error };
  }
  /** What the new Story page shows. */
  line(): KitLine {
    const c = this.current();
    const r = this.latestRefusal();
    const error = c ? null : this.#state().last_error;
    return { current: c ? { version: c.version } : null, refusal: r ? { version: r.version, commit: r.commit, reason: r.reason } : null, problem: error || null };
  }
  /** An accepted kit's files, for a linked Office; null for a commit the Hub has not accepted. */
  files(commit: string): KitFiles | null {
    const kit = this.accepted(commit);
    if (!kit || !existsSync(kit.dir)) return null;
    const files: KitFile[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
        const file = join(dir, entry.name);
        if (entry.isDirectory()) walk(file);
        else if (entry.isFile()) {
          const mode = lstatSync(file).mode & 0o111 ? 0o755 : 0o644;
          files.push({ path: relative(kit.dir, file).split(sep).join("/"), mode, content: readFileSync(file).toString("base64") });
        }
      }
    };
    walk(kit.dir);
    return { version: kit.version, commit: kit.commit, files };
  }

  /** Runs one pass now and then every `intervalMs` until `stop()`. Without a source it does nothing. */
  start(intervalMs = KIT_CHECK_MS): void {
    if (!this.#settings.source || this.#timer) return;
    void this.refresh();
    this.#timer = setInterval(() => void this.refresh(), intervalMs);
    this.#timer.unref();
  }
  async stop(): Promise<void> {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
    this.#abort.abort();
    await this.#running;
  }
  /** One watcher pass; a pass already running is joined, not doubled. Never throws: a failure is kept as `lastError`. */
  refresh(): Promise<void> {
    if (!this.#settings.source) return Promise.resolve();
    this.#running ??= this.#pass().finally(() => {
      this.#running = null;
    });
    return this.#running;
  }

  async #pass(): Promise<void> {
    try {
      await this.#check(this.#settings.source!);
      this.#run("UPDATE hub_kit_state SET last_check_at=?, last_error=NULL WHERE id=1", this.#now());
    } catch (error) {
      if (this.#abort.signal.aborted) return;
      const message = error instanceof Error ? error.message : String(error);
      this.#run("UPDATE hub_kit_state SET last_check_at=?, last_error=? WHERE id=1", this.#now(), message.slice(0, 2000));
      this.#log({ event: "kit_check_failed", error: message.slice(0, 500) });
    }
  }

  async #git(args: string[], env: Record<string, string> = {}, workTree?: string): Promise<string> {
    return (await this.#gitOut(args, env, workTree)).stdout;
  }
  /** git on the Hub's cache, with what it printed on stderr when it succeeded (a fetch reports refused refs there and still exits 0). */
  #gitOut(args: string[], env: Record<string, string> = {}, workTree?: string): Promise<{ stdout: string; stderr: string }> {
    return new Promise((resolve, reject) => {
      execFile(
        "git",
        ["-c", "credential.helper=", "-c", "core.hooksPath=/dev/null", "--git-dir", join(this.#root, "cache.git"), ...(workTree ? ["--work-tree", workTree] : []), ...args],
        {
          encoding: "utf8",
          maxBuffer: 64 * 1024 * 1024,
          timeout: GIT_TIMEOUT_MS,
          signal: this.#abort.signal,
          env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "", SSH_ASKPASS: "", LANG: "C", ...env },
        },
        (error, stdout, stderr) =>
          error ? reject(new KitGitError(`git ${args[0]}: ${lastLines(stderr || error.message)}`)) : resolve({ stdout, stderr }),
      );
    });
  }
  async #versionAt(commit: string): Promise<string | null> {
    try {
      return kitVersionOf(await this.#git(["show", `${commit}:${PLUGIN_JSON}`]));
    } catch {
      return null;
    }
  }

  async #check(source: string): Promise<void> {
    mkdirSync(this.#root, { recursive: true, mode: 0o700 });
    if (!existsSync(join(this.#root, "cache.git", "HEAD"))) {
      rmSync(join(this.#root, "cache.git"), { recursive: true, force: true });
      await this.#git(["init", "-q", "--bare"]);
    }
    // A shallow source (a `git clone --depth` copy) is fetched as it is: the cache takes its shallow roots
    // (--update-shallow), and a cache made shallow that way is deepened again once the source has the history
    // (--unshallow). The branch lands on a ref deleted first, so a fetch that exits 0 but refused the ref is seen;
    // refs/kit/head stays as what the next fetch negotiates from.
    const shallow = existsSync(join(this.#root, "cache.git", "shallow"));
    await this.#git(["update-ref", "-d", INCOMING]);
    const fetched = await this.#gitOut(["fetch", "-q", "--no-tags", "--update-shallow", ...(shallow ? ["--unshallow"] : []), "--", source, `+HEAD:${INCOMING}`]);
    let head: string;
    try {
      head = (await this.#git(["rev-parse", "--verify", "-q", `${INCOMING}^{commit}`])).trim();
    } catch {
      const why = lastLines(fetched.stderr);
      throw new KitGitError(`kit 저장소의 기본 브랜치(HEAD)를 받지 못했습니다${why ? `: ${why}` : "."}`);
    }
    await this.#git(["update-ref", "refs/kit/head", head]);
    let target: string;
    let version: string | null;
    if (this.#settings.pin) {
      try {
        target = (await this.#git(["rev-parse", "--verify", "-q", `${this.#settings.pin}^{commit}`])).trim();
      } catch {
        throw new KitGitError(`고정한 커밋 ${this.#settings.pin}을 kit 저장소의 기본 브랜치 기록에서 찾지 못했습니다.`);
      }
      version = await this.#versionAt(target);
    } else {
      version = await this.#versionAt(head);
      target = head;
      if (version !== null) {
        // D1: the commit that set this version, on the default branch's first-parent line.
        const log = (await this.#git(["log", "--first-parent", `-n${VERSION_WALK}`, "--format=%H", head, "--", PLUGIN_JSON])).split("\n").filter(Boolean);
        for (const commit of log) {
          if ((await this.#versionAt(commit)) !== version) break;
          target = commit;
        }
      }
    }
    if (!SHA.test(target)) throw new KitGitError(`kit 커밋을 읽지 못했습니다: ${target}`);
    this.#run("UPDATE hub_kit_state SET target_commit=? WHERE id=1", target);
    const known = this.#record(target);
    if (known) {
      if (known.state !== "accepted") return;
      // Its files can be gone (a Hub data restore without the kit folder, or a stop between the record and the
      // rename): copied and checked again before it is current, so a Story never starts on a kit no Office can fetch.
      if (!existsSync(join(this.#root, target))) {
        const again = await this.#take(target);
        if (again !== null) {
          this.#log({ event: "kit_files_refused", version: known.version, commit: target, reason: again });
          throw new KitGitError(`받아들인 kit ${known.version ?? target.slice(0, 7)}의 파일을 다시 받지 못했습니다: ${again}`);
        }
        this.#log({ event: "kit_files_restored", version: known.version, commit: target });
      }
      this.#makeCurrent(target);
      return;
    }
    const reason = await this.#take(target);
    const at = this.#now();
    this.#run(
      "INSERT INTO hub_kit_versions(commit_sha,version,state,reason,checked_at) VALUES (?,?,?,?,?)",
      target, version, reason === null ? "accepted" : "refused", reason, at,
    );
    if (reason === null) {
      this.#log({ event: "kit_accepted", version, commit: target });
      this.#makeCurrent(target);
    } else this.#log({ event: "kit_refused", version, commit: target, reason });
  }
  #makeCurrent(commit: string) {
    if (this.#state().current_commit === commit) return;
    this.#run("UPDATE hub_kit_state SET current_commit=?, current_since=? WHERE id=1", commit, this.#now());
  }
  /** Copies `commit`'s files to `<root>/<commit>` and checks them; returns the refusal reason, or null when accepted. */
  async #take(commit: string): Promise<string | null> {
    const tree = (await this.#git(["ls-tree", "-r", "-z", "-l", "--full-tree", commit])).split("\0").filter(Boolean);
    let bytes = 0;
    for (const entry of tree) {
      const [meta, path] = [entry.slice(0, entry.indexOf("\t")), entry.slice(entry.indexOf("\t") + 1)];
      const [mode, , , size] = meta.split(/\s+/);
      if (mode !== "100644" && mode !== "100755") return `kit에 링크 파일이나 하위 모듈이 있습니다(${path}).`;
      bytes += Number(size) || 0;
    }
    if (tree.length > KIT_MAX_FILES || bytes > KIT_MAX_BYTES)
      return `kit가 너무 큽니다(파일 ${tree.length}개, ${Math.ceil(bytes / 1024 / 1024)}MB; 한도 ${KIT_MAX_FILES}개, ${KIT_MAX_BYTES / 1024 / 1024}MB).`;
    const tag = randomBytes(6).toString("hex");
    const staging = join(this.#root, `staging-${tag}`);
    const index = join(this.#root, `index-${tag}`);
    try {
      await this.#git(["read-tree", commit], { GIT_INDEX_FILE: index });
      mkdirSync(staging, { mode: 0o700 });
      await this.#git(["checkout-index", "-a", "-f"], { GIT_INDEX_FILE: index }, staging);
      const reason = checkKitFiles(staging);
      if (reason === null) {
        const dir = join(this.#root, commit);
        rmSync(dir, { recursive: true, force: true });
        renameSync(staging, dir);
      }
      return reason;
    } finally {
      rmSync(staging, { recursive: true, force: true });
      rmSync(index, { force: true });
    }
  }
}
