import { spawn } from "node:child_process";
import { X509Certificate, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import type { Readable, Writable } from "node:stream";
import { dataRoot, fail, OfficeError } from "./project.ts";
import { assertOfficeContainer } from "./container.ts";
import { forgetEarlierContainer } from "./lifecycle.ts";
import { hubFailure, macCommand } from "./mac.ts";
import { probeClaudeLogin } from "../runners/claude-login-probe.ts";
import type { ClaudeReach } from "../runners/claude-login-probe.ts";
import { discoverRunner, runnerEnv } from "../runners/runner-discovery.ts";
import { findOnPath, ghStatus } from "../team/gh.ts";
import { runCommand } from "../runners/command.ts";
import { qaTokenStdin } from "../runtime/qa-settings.ts";
import { hubOrigin, macClient, readMacLink, writeMacLink } from "../team/mac.ts";
import type { MacCall, MacLinkFile } from "../team/mac.ts";
import {
  CONTAINER_FILES,
  CONTAINER_GH_HOSTS,
  CONTAINER_HOME,
  CONTAINER_PATH,
  CONTAINER_SECRETS,
  CONTAINER_TRACKER_TOKEN,
  claudeContainerEnv,
  forgetContainerLogins,
  LOGINS_REMOVED,
  prepareContainerCa,
  readClaudeToken,
  toolContainerEnv,
} from "../runtime/container.ts";
import type { ContainerFiles } from "../runtime/container.ts";
import { GIT_ADDRESS, parseGitAuthors, writeGitAuthors } from "../runtime/git-authors.ts";
import { TRACKER_MODEL } from "../team/tracker-lane.ts";
import { tokenAgreed, trackerConnect, trackerLogin, type TrackerConnectDeps, type TrackerConnectResult, type TrackerLoginResult } from "../team/tracker-token.ts";
import { readTrackerToken } from "../team/tracker-record.ts";
import { trackerKeys, trackerSwitch, type TrackerKeyAction, type TrackerSwitchAction } from "../team/tracker-switch.ts";

/**
 * What the install line (src/hub/installer.ts) runs in the Office container (docs/stories/office-in-container.md, T4):
 * the Mac's company certificates into the data volume (`container ca`), the member's claude token (`container
 * claude-login`), the GitHub login (`container gh-login`) and, on a Mac the earlier install line set up, that Office's
 * Mac connection (`container mac-link`, T5). The tokens stay in the volume: none of these says one.
 */

const PEM = /-----BEGIN CERTIFICATE-----\r?\n[A-Za-z0-9+/=\r\n]+?-----END CERTIFICATE-----/g;
/** Bigger than any keychain's certificates; a stream past it is not one. */
const CA_INPUT_MAX = 1024 * 1024;

/** The certificates of `pem` that parse, each once, as PEM blocks. */
export function certificatesOf(pem: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const block of pem.match(PEM) ?? []) {
    let fingerprint: string;
    try {
      fingerprint = new X509Certificate(block).fingerprint256;
    } catch {
      continue;
    }
    if (seen.has(fingerprint)) continue;
    seen.add(fingerprint);
    out.push(block.replace(/\r\n/g, "\n"));
  }
  return out;
}

/**
 * `container ca`: the certificates the install line read from the Mac's System keychain (D1) become the Office's
 * company certificate, replacing the one before; none removes it. The bundle git and gh use is made again. Returns how
 * many there are.
 */
export function writeCompanyCa(
  pem: string,
  o: { files?: ContainerFiles; env?: NodeJS.ProcessEnv; systemBundle?: string } = {},
): number {
  const files = o.files ?? CONTAINER_FILES;
  const certificates = certificatesOf(pem);
  if (!certificates.length) rmSync(files.companyCa, { force: true });
  else {
    const dir = join(files.companyCa, "..");
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const temp = join(dir, `.company-ca.${randomUUID()}.tmp`);
    try {
      writeFileSync(temp, `${certificates.join("\n")}\n`, { mode: 0o644, flag: "wx" });
      renameSync(temp, files.companyCa);
    } finally {
      rmSync(temp, { force: true });
    }
  }
  prepareContainerCa({ files, trust: false, ...(o.env ? { env: o.env } : {}), ...(o.systemBundle ? { systemBundle: o.systemBundle } : {}) });
  return certificates.length;
}

/** Standard input as text, refused past `max` bytes with `tooBig`. */
export async function readInput(
  input: Readable = process.stdin,
  max = CA_INPUT_MAX,
  tooBig = "회사 인증서 입력이 너무 큽니다.",
): Promise<string> {
  return (await readInputBytes(input, max, tooBig)).toString("utf8");
}

/** Standard input as it is, byte for byte, refused past `max` bytes with `code` and `tooBig`. */
export async function readInputBytes(input: Readable, max: number, tooBig: string, code = "CA_INPUT"): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of input) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    size += buffer.length;
    if (size > max) fail(code, tooBig);
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

// ---- claude login ----

/** The `claude setup-token` the login drives: its terminal output and input, and a way to end it. */
export type SetupTokenProcess = {
  stdout: Readable;
  stdin: Writable;
  stop: () => void;
  exited: Promise<void>;
};

/** A long-lived claude token as `claude setup-token` shows it. */
const TOKEN = /sk-ant-[A-Za-z0-9_-]{30,}/;
/** Anything that could be a token or a piece of one, hidden from what is shown. */
const TOKENS = /sk-ant-[A-Za-z0-9_-]*/g;
/** The authorize address the setup page shows, in its link or its text. */
const AUTHORIZE_URL = /https:\/\/[A-Za-z0-9.-]+\/[^\s\x07\x1b"'<>]*oauth\/authorize\?[^\s\x07\x1b"'<>]+/;
const OUTPUT_MAX = 1024 * 1024;

/** A terminal screen as plain text: links, colours and cursor moves dropped (a move right is a space). */
export function plainText(screen: string): string {
  return screen
    .replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, "")
    .replace(/\x1b\[([0-9]*)C/g, (_, n: string) => " ".repeat(Math.min(Number(n) || 1, 1000)))
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/\x1b[@-Z\\-_]/g, "")
    .replace(/\r/g, "");
}

/** How long after typing the code its Enter follows. claude 2.1.280 in the Office image left a code sent with its Enter
 * in one write on the screen, unsent; sent 500 ms apart it went to the sign-in server (2026-12-09, on a member's Mac). */
const ENTER_AFTER_MS = 500;

/** Text of claude's screen that can be shown: any token in it hidden. */
const hideTokens = (text: string) => text.replace(TOKENS, "[토큰 가림]");

/**
 * Drives `claude setup-token` for a person at the terminal without its screen: shows the authorize address, asks for
 * the code the browser gives, types it into claude and takes the token claude then shows. The token never reaches the
 * terminal. Null when claude ended or the time ran out without one; what claude said then is shown, tokens hidden.
 */
export async function runSetupToken(
  child: SetupTokenProcess,
  d: {
    ask: (question: string) => Promise<string | null>;
    say: (line: string) => void;
    urlMs?: number;
    tokenMs?: number;
    /** The pause between the code and its Enter (default `ENTER_AFTER_MS`). */
    enterMs?: number;
  },
): Promise<string | null> {
  let raw = "";
  let ended = false;
  const changed: Array<() => void> = [];
  const wake = () => changed.splice(0).forEach((f) => f());
  child.stdout.setEncoding?.("utf8");
  child.stdout.on("data", (chunk: string | Buffer) => {
    if (raw.length < OUTPUT_MAX) raw += String(chunk);
    wake();
  });
  child.stdin.on?.("error", () => {});
  void child.exited.then(() => {
    ended = true;
    wake();
  });
  /** Waits until `found` gives a value, claude ends or `ms` passes. */
  const until = async <T>(found: () => T | null, ms: number): Promise<T | null> => {
    const deadline = Date.now() + ms;
    for (;;) {
      const value = found();
      if (value !== null || ended) return value;
      const left = deadline - Date.now();
      if (left <= 0) return null;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, left);
        changed.push(() => (clearTimeout(timer), resolve()));
      });
    }
  };
  const tell = (from: number) => {
    const said = hideTokens(plainText(raw.slice(from)))
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .slice(-8)
      .join("\n");
    if (said) d.say(`claude가 남긴 말:\n${said}`);
  };
  try {
    const url = await until(() => AUTHORIZE_URL.exec(raw)?.[0] ?? null, d.urlMs ?? 60000);
    if (!url) {
      d.say("claude 로그인 화면을 받지 못했습니다.");
      tell(0);
      return null;
    }
    d.say("브라우저에서 아래 주소를 열고 Claude 계정으로 승인하세요(이 Office가 쓸 구독 계정입니다).");
    d.say(url);
    d.say("승인하면 브라우저에 코드가 나옵니다. 그 코드를 아래에 붙여넣고 Enter를 누르세요.");
    const code = (await d.ask("코드: "))?.trim();
    if (!code) {
      d.say("코드를 받지 못해 Claude 로그인을 멈춥니다.");
      return null;
    }
    const mark = raw.length;
    // claude takes text that arrives in one piece as a paste, an Enter inside it too: the code alone, then its Enter.
    child.stdin.write(code);
    await new Promise((resolve) => setTimeout(resolve, d.enterMs ?? ENTER_AFTER_MS));
    child.stdin.write("\r");
    // The token is whole once something follows it on claude's screen, or claude ended.
    const token = await until(() => {
      const text = plainText(raw.slice(mark));
      const match = TOKEN.exec(text);
      return match && (ended || match.index + match[0].length < text.length) ? match[0] : null;
    }, d.tokenMs ?? 120000);
    if (!token) {
      d.say("claude가 토큰을 주지 않았습니다. 코드가 맞는지 확인하세요.");
      tell(mark);
    }
    return token;
  } finally {
    child.stop();
  }
}

/**
 * The shell line `script` runs for `claude setup-token`: the image's claude by its discovered path, which is the npm
 * package's (`/usr/local/lib/node_modules/@anthropic-ai/claude-code/…`, so an `@` is allowed), single-quoted. A path
 * with any other character is refused.
 */
export function setupTokenCommand(binary: string): string {
  if (!/^\/[A-Za-z0-9._@/-]+$/.test(binary)) fail("CLAUDE_NOT_READY", "Office 이미지의 claude 경로를 쓸 수 없습니다.");
  return `stty cols 1000 rows 50 2>/dev/null; exec '${binary}' setup-token`;
}

/** `claude setup-token` in a terminal of its own (util-linux `script`), wide enough that the token is on one line. */
export function spawnSetupToken(binary: string, home: string): SetupTokenProcess {
  const child = spawn("/usr/bin/script", ["-q", "-e", "-c", setupTokenCommand(binary), "/dev/null"], {
    cwd: home,
    detached: true,
    stdio: ["pipe", "pipe", "ignore"],
    // Never the member's token: setup-token makes a new one. The company certificate reaches its code exchange.
    env: { ...runnerEnv(home), TERM: "xterm-256color", DISABLE_AUTOUPDATER: "1", ...claudeContainerEnv({ auth: false }) },
  });
  const exited = new Promise<void>((resolve) => {
    child.once("exit", () => resolve());
    child.once("error", () => resolve());
  });
  return {
    stdout: child.stdout!,
    stdin: child.stdin!,
    exited,
    stop: () => {
      if (child.exitCode !== null || child.signalCode !== null || !child.pid) return;
      try {
        process.kill(-child.pid, "SIGTERM");
      } catch {
        // already gone
      }
    },
  };
}

/** Writes the member's token where the Office reads it (D5): mode 600, through a temp file. */
export function writeClaudeToken(token: string, files: Pick<ContainerFiles, "claudeToken"> = CONTAINER_FILES): void {
  const dir = join(files.claudeToken, "..");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const temp = join(dir, `.claude-oauth-token.${randomUUID()}.tmp`);
  try {
    writeFileSync(temp, `${token}\n`, { mode: 0o600, flag: "wx" });
    renameSync(temp, files.claudeToken);
  } finally {
    rmSync(temp, { force: true });
  }
}

export type ClaudeLoginDeps = {
  files?: ContainerFiles;
  home?: string;
  /** The image's claude; null when it has none. */
  claude?: () => Promise<string | null>;
  probe?: (binary: string, home: string) => Promise<ClaudeReach>;
  setupToken?: (binary: string, home: string) => SetupTokenProcess;
  /** A person at the terminal: asks one line. Null without a terminal. */
  ask?: ((question: string) => Promise<string | null>) | null;
  /** QA only (D21): the token, given on standard input in place of `claude setup-token` in the browser. */
  tokenInput?: (() => Promise<string>) | null;
  say?: (line: string) => void;
};

/** Why a turn did not reach the API, for a person who can do something about it. */
const UNREACHED: Partial<Record<ClaudeReach, [string, string]>> = {
  ca: ["CLAUDE_CA", "회사 인증서가 없어 Claude에 연결하지 못합니다. 이 Mac의 시스템 키체인에 회사 인증서가 있는지 확인한 뒤 설치 명령을 다시 실행하세요."],
  network: ["CLAUDE_NETWORK", "Claude에 닿지 않습니다. 네트워크와 VPN을 확인한 뒤 설치 명령을 다시 실행하세요."],
  not_ready: ["CLAUDE_NOT_READY", "Office 이미지의 claude가 답하지 않습니다. 설치 명령을 다시 실행하세요."],
};

/**
 * `container claude-login`: makes sure the Office's claude runs on the member's own token (H1). A token that is there
 * is tried with one short turn (D9) and kept when the API answers it; a missing one, or one the API refused (expired or
 * revoked), is replaced through `claude setup-token` at the terminal, and the new one is tried the same way. A file is
 * never taken as a login on its own (D8).
 */
export async function claudeLogin(d: ClaudeLoginDeps = {}): Promise<{ claude: "kept" | "logged-in"; note?: string }> {
  const files = d.files ?? CONTAINER_FILES;
  const home = d.home ?? homedir();
  const say = d.say ?? ((line: string) => console.error(line));
  const probe = d.probe ?? ((binary: string, at: string) => probeClaudeLogin(binary, at));
  const binary = await (d.claude ?? imageClaude)(home);
  if (!binary) fail("CLAUDE_NOT_READY", "Office 이미지에서 claude를 찾지 못했습니다. 설치 명령을 다시 실행하세요.");
  const verdict = (reach: ClaudeReach): { claude: "kept" | "logged-in"; note?: string } | "login" => {
    if (reach === "ok") return { claude: "kept" };
    if (reach === "limit" || reach === "billing") {
      const note = `claude 로그인은 되어 있습니다. 다만 이 계정은 지금 ${reach === "limit" ? "사용 한도에 걸려" : "결제 문제로"} Claude를 쓸 수 없습니다.`;
      say(note);
      return { claude: "kept", note };
    }
    if (reach === "login") return "login";
    const [code, message] = UNREACHED[reach] ?? UNREACHED.not_ready!;
    return fail(code, message);
  };
  if (readClaudeToken(files) !== null) {
    say("claude 토큰을 확인합니다(가장 작은 모델로 짧게 한 번 묻습니다)");
    const first = verdict(await probe(binary, home));
    if (first !== "login") {
      if (!first.note) say("Claude 로그인이 이미 되어 있습니다");
      return first;
    }
    say("claude 토큰이 만료되었거나 해지되었습니다 — 새로 로그인합니다");
  }
  let token: string | null;
  if (d.tokenInput) {
    // QA only (D21): the install line's PAZMO_QA_CLAUDE_TOKEN_FILE, in place of the browser.
    say("시험용 claude 토큰을 받습니다(PAZMO_QA_CLAUDE_TOKEN_FILE)");
    token = await d.tokenInput();
  } else {
    const ask = d.ask === undefined ? terminalAsk() : d.ask;
    if (!ask) fail("CLAUDE_LOGIN_TTY", "Claude 로그인은 터미널에서 해야 합니다. Mac 터미널에서 설치 명령을 다시 실행하세요.");
    token = await runSetupToken((d.setupToken ?? spawnSetupToken)(binary, home), { ask, say });
  }
  if (!token) fail("CLAUDE_LOGIN_FAILED", "Claude 로그인을 마치지 못했습니다. 설치 명령을 다시 실행하세요.");
  writeClaudeToken(token, files);
  say("토큰은 화면에 보이지 않게 Office 데이터에만 두었습니다. 받은 토큰을 확인합니다");
  const after = verdict(await probe(binary, home));
  if (after === "login") fail("CLAUDE_LOGIN_FAILED", "새로 받은 claude 토큰을 Claude가 받아들이지 않았습니다. 설치 명령을 다시 실행하세요.");
  if (!after.note) say("Claude 로그인을 마쳤습니다");
  return { ...after, claude: "logged-in" };
}

/** The image's own claude (only it counts in the image, E8), logged in or not. */
async function imageClaude(home: string): Promise<string | null> {
  const install = await discoverRunner("claude", { pathEnv: CONTAINER_PATH, home });
  return install.path ?? null;
}

/** One line from the terminal, or null without one (or once it is closed). */
function terminalAsk(): ((question: string) => Promise<string | null>) | null {
  if (!process.stdin.isTTY) return null;
  return async (question) => {
    const terminal = createInterface({ input: process.stdin, output: process.stderr });
    try {
      return await terminal.question(question);
    } catch {
      return null;
    } finally {
      terminal.close();
    }
  };
}

// ---- GitHub login ----

/** A Git host as gh takes it: a lower-case DNS name. */
export const GIT_HOST = /^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/;

export type GhLoginDeps = {
  status?: (host: string) => Promise<boolean>;
  /** gh's own browser-code login at the terminal; null without a terminal. */
  login?: ((host: string) => Promise<void>) | null;
  /** QA only (D21): gh's login with a token given on standard input, in place of the browser code. */
  tokenLogin?: ((host: string) => Promise<void>) | null;
  say?: (line: string) => void;
};

/**
 * `container gh-login --host <host>`: gh in the Office container logged in to the company's Git host (H2), through
 * gh's browser code. A login gh already has is kept. gh keeps its token in the data volume and never shows it.
 */
export async function ghLogin(host: string, d: GhLoginDeps = {}): Promise<{ github: string; login: "kept" | "logged-in" }> {
  if (!GIT_HOST.test(host)) fail("ARGUMENT", "--host must be a Git host name such as github.example.com.");
  const say = d.say ?? ((line: string) => console.error(line));
  const status =
    d.status ?? (async (h: string) => (await ghStatus(h, { pathEnv: CONTAINER_PATH, home: homedir() })).ok);
  if (await status(host)) {
    say(`GitHub(${host}) 로그인이 이미 되어 있습니다`);
    return { github: host, login: "kept" };
  }
  if (d.tokenLogin) {
    // QA only (D21): the install line's PAZMO_QA_GH_TOKEN_FILE, in place of the browser code.
    say(`GitHub(${host})에 시험용 토큰으로 로그인합니다(PAZMO_QA_GH_TOKEN_FILE)`);
    await d.tokenLogin(host);
  } else {
    const login = d.login === undefined ? containerGhLogin() : d.login;
    if (!login) fail("GH_LOGIN_TTY", `GitHub(${host}) 로그인은 터미널에서 해야 합니다. Mac 터미널에서 설치 명령을 다시 실행하세요.`);
    say(`GitHub(${host})에 로그인합니다. 아래에 나오는 한 번용 코드를 복사해, 브라우저에서 https://${host}/login/device 를 열고 입력하세요.`);
    await login(host);
  }
  if (!(await status(host)))
    fail("GH_LOGIN_FAILED", `GitHub(${host}) 로그인을 마치지 못했습니다. 설치 명령을 다시 실행하세요.`);
  say(`GitHub(${host}) 로그인을 마쳤습니다`);
  return { github: host, login: "logged-in" };
}

/** gh's arguments for the browser-code login in the Office container (`containerGhLogin`). */
export const CONTAINER_GH_LOGIN_ARGS = (host: string): string[] => [
  "auth",
  "login",
  "--hostname",
  host,
  "--web",
  "--clipboard=false",
  "--git-protocol",
  "https",
];

/**
 * gh's browser-code login in the Office container, only when a person is at the terminal. The container has no browser
 * and no clipboard, so gh gets no terminal input and no clipboard: it then prints only the one-time code and the device
 * page and waits for the approval, without "Press Enter to open … in your browser", the failed browser and clipboard
 * lines or its "Authenticate Git…?" question (gh 2.105.0 in the image, 2026-12-10). git's credential helper is set by
 * the repo sync (`gh auth setup-git`). gh's output goes to stderr, so stdout keeps only the JSON result.
 */
export function containerGhLogin(
  stdin: { isTTY?: boolean } = process.stdin,
  spawnFn: typeof spawn = spawn,
): ((host: string) => Promise<void>) | null {
  if (!stdin.isTTY) return null;
  return (host) =>
    new Promise<void>((resolve, reject) => {
      const child = spawnFn("gh", CONTAINER_GH_LOGIN_ARGS(host), { stdio: ["ignore", 2, "inherit"] });
      child.once("error", reject);
      child.once("exit", () => resolve());
    });
}

/** `GitHub 로그인` on a Mac not connected to the hub yet: whose repos these are is known once it is (D25). */
export const GH_AFTER_CONNECT = "담당 레포의 GitHub 로그인은 다음 단계(내 Mac 연결)에서 이 Mac을 허브에 연결한 뒤 합니다.";
/** `GitHub 로그인` for a member who owns no repo on the hub yet. */
export const GH_NO_REPOS = "허브에 내 담당 레포가 아직 없어 GitHub 로그인은 담당 레포를 받을 때 합니다.";

/** The Git hosts of `repos` (the hub's `host/path` remotes) that gh can take, each once, in their order. */
export function ownGitHosts(repos: readonly { remote: string }[]): string[] {
  const hosts: string[] = [];
  for (const { remote } of repos) {
    const host = remote.split("/")[0];
    if (GIT_HOST.test(host) && !hosts.includes(host)) hosts.push(host);
  }
  return hosts;
}

export type MemberGhLoginDeps = {
  /** The data root; default `dataRoot()`. */
  root?: string;
  call?: MacCall;
  /** One host's login; default `ghLogin` (QA's token when the install line gives one). */
  login?: (host: string) => Promise<unknown>;
  say?: (line: string) => void;
};

/**
 * `container gh-login --hub <hub>` (`GitHub 로그인`, D25): gh in the Office container logged in to the Git hosts of the
 * repos this Mac's member owns on `hub`, never another member's. The hub knows whose they are only once this Mac is
 * connected to it: on a Mac connected already (the install line run again, or the earlier Office's connection moved
 * in) they are logged in to here; on one that is not, `mac connect` logs in to them right after pairing (`내 Mac
 * 연결`). A hub that no longer knows this Mac is the same as none.
 */
export async function ghLoginForMember(
  hub: string,
  d: MemberGhLoginDeps = {},
): Promise<{ github: string[]; login: "after-connect" | "no-repos" | "logged-in" }> {
  const origin = hubOrigin(hub) ?? fail("ARGUMENT", "--hub must be the hub's https origin.");
  const say = d.say ?? ((line: string) => console.error(line));
  let file: MacLinkFile | null = null;
  try {
    file = readMacLink(d.root ?? dataRoot());
  } catch {
    // A connection file that cannot be used: mac connect pairs again.
  }
  const later = () => {
    say(GH_AFTER_CONNECT);
    return { github: [], login: "after-connect" as const };
  };
  if (!file || file.hub !== origin) return later();
  let hosts: string[];
  try {
    hosts = ownGitHosts(await macClient(file, d.call).repos());
  } catch (error) {
    if ((error as { status?: unknown } | null)?.status === 401) return later();
    throw hubFailure(error, origin);
  }
  if (!hosts.length) {
    say(GH_NO_REPOS);
    return { github: [], login: "no-repos" };
  }
  const login = d.login ?? memberGhLogin();
  for (const host of hosts) await login(host);
  return { github: hosts, login: "logged-in" };
}

/**
 * One Git host's login as `GitHub 로그인` does it (`ghLogin`): the browser code at the terminal, or, for QA (D21), the
 * token the install line gives on standard input, read once for every host. `mac connect` in the image logs in with
 * it to a host of the member's repos gh is not logged in to (D25).
 */
export function memberGhLogin(env: NodeJS.ProcessEnv = process.env): (host: string) => Promise<void> {
  let token: Promise<string> | null = null;
  const tokenLogin = qaTokenStdin(env)
    ? async (host: string) => ghTokenLogin(await (token ??= readTokenInput()))(host)
    : null;
  return async (host) => {
    await ghLogin(host, tokenLogin ? { tokenLogin } : {});
  };
}

// ---- QA only (D21): a token on standard input ----

/** Bigger than any claude or gh token. */
const TOKEN_INPUT_MAX = 8192;

/**
 * The one token the install line gives on standard input for QA (PAZMO_QA_TOKEN_STDIN), in place of a browser login:
 * one line of printable characters, as `readClaudeToken` takes one. Anything else is refused without quoting it.
 */
export async function readTokenInput(input: Readable = process.stdin): Promise<string> {
  const text = (await readInputBytes(input, TOKEN_INPUT_MAX, "토큰 입력이 너무 큽니다.", "QA_TOKEN_INPUT")).toString("utf8");
  const token = text.replace(/\r?\n$/, "");
  if (!/^[\x21-\x7e]{16,4000}$/.test(token))
    fail("QA_TOKEN_INPUT", "표준 입력의 토큰을 쓸 수 없습니다: 공백 없는 한 줄(16자 이상)이어야 합니다.");
  return token;
}

/** `gh auth login --with-token` in the image for `host`, the token on its standard input, never in an argument. */
export function ghTokenLogin(token: string): (host: string) => Promise<void> {
  return (host) =>
    new Promise<void>((resolve, reject) => {
      const gh = findOnPath(CONTAINER_PATH, "gh");
      if (!gh) return reject(new Error("gh is not in the Office image"));
      const child = spawn(gh, ["auth", "login", "--hostname", host, "--git-protocol", "https", "--with-token"], {
        stdio: ["pipe", 2, "inherit"],
        env: { HOME: homedir(), PATH: CONTAINER_PATH, LANG: "C", ...toolContainerEnv() },
      });
      child.once("error", reject);
      child.once("exit", () => resolve());
      child.stdin!.on("error", () => {});
      child.stdin!.end(`${token}\n`);
    });
}

// ---- the commit author ----

/** The commit author `container git-identity` falls back to and the handover then fails without (D29). */
export const AUTHOR_FROM_GITHUB = (host: string) =>
  `이 Mac의 git에 이름이나 이메일이 없어, Office의 커밋 작성자로 GitHub 계정(${host})의 이름과 GitHub noreply 주소를 씁니다. 바꾸려면 Mac에서 git config --global user.name과 user.email을 정한 뒤 설치 명령을 다시 실행하세요.`;
export const AUTHOR_KEPT = "이 Mac의 git에 이름이나 이메일이 없어, Office에 전에 넣은 커밋 작성자를 그대로 씁니다.";
export const AUTHOR_MISSING =
  "커밋 작성자(git 이름·이메일)를 정하지 못했습니다: 이 Mac의 git에 없고 GitHub 계정도 읽지 못했습니다. 이대로는 Task를 넘길 때 커밋하지 못하니, Mac에서 git config --global user.name과 user.email을 정한 뒤 설치 명령을 다시 실행하세요.";

/** A GitHub login as gh's API names it. */
const GH_LOGIN = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/;
const AUTHOR_KEYS = ["user.name", "user.email"] as const;
type AuthorKey = (typeof AUTHOR_KEYS)[number];
export type GhAccount = { login: string; id: number; name: string | null };

export type GitIdentityDeps = {
  /** The data volume's home; default the image's. */
  home?: string;
  /** Where git and gh are; default the image's PATH. */
  pathEnv?: string;
  /** gh's logins file; default the image's (`~/.config/gh/hosts.yml`). */
  ghHosts?: string;
  /** The gh account logged in to `host`; null when gh cannot say. Default `gh api user --hostname <host>`. */
  account?: (host: string) => Promise<GhAccount | null>;
  say?: (line: string) => void;
};

/** The hosts gh is logged in to, in the order of its logins file (its top-level keys). */
export function ghLoggedInHosts(text: string): string[] {
  const hosts: string[] = [];
  for (const line of text.split("\n")) {
    const host = /^([a-z0-9][a-z0-9.-]*):\s*$/.exec(line)?.[1];
    if (host && GIT_HOST.test(host) && !hosts.includes(host)) hosts.push(host);
  }
  return hosts;
}

/** The gh account's commit author: its name (its login when it has none) and its GitHub noreply address. */
export function githubAuthor(host: string, account: GhAccount): Record<AuthorKey, string> {
  return {
    "user.name": account.name ?? account.login,
    "user.email": `${account.id}+${account.login}@users.noreply.${host}`,
  };
}

/** The account of `gh api user`'s answer, when it is one: a plain login, a positive id and a one-line name (if any). */
export function ghAccountOf(text: string): GhAccount | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const { login, id, name } = value as Record<string, unknown>;
  if (typeof login !== "string" || !GH_LOGIN.test(login) || !Number.isSafeInteger(id) || (id as number) < 1) return null;
  const plain = typeof name === "string" ? name.replace(/[\x00-\x1f\x7f]+/g, " ").trim().slice(0, 200) : "";
  return { login, id: id as number, name: plain || null };
}

/**
 * `container git-identity` (D29): the commit author of the Office's git in the data volume (`~/.gitconfig`), for a Mac
 * whose own git has no name or email. The install line copies the Mac's own (`git config --global` in the container,
 * each value an argument) and runs this only for what the Mac lacks: a value the volume holds already is kept (an
 * earlier run's); one it lacks becomes the gh account's (the first host of gh's logins whose account gh can read): its
 * name, or its login, and its GitHub noreply address. With neither, it says how to fix it and leaves the Task's
 * handover to fail with that reason (src/team/branch.ts). Nothing of the author is printed but the host.
 */
export async function gitIdentity(d: GitIdentityDeps = {}): Promise<{ gitIdentity: "kept" | "github" | "missing" }> {
  const home = d.home ?? homedir();
  const pathEnv = d.pathEnv ?? CONTAINER_PATH;
  const say = d.say ?? ((line: string) => console.error(line));
  const git = findOnPath(pathEnv, "git") ?? fail("GIT_FAILED", "git is not in the Office image.");
  const env = { HOME: home, PATH: pathEnv, LANG: "C" };
  const config = (args: string[]) => runCommand(git, ["config", "--global", ...args], { timeoutMs: 10000, maxBytes: 64 * 1024, env, cwd: home });
  const missing: AuthorKey[] = [];
  for (const key of AUTHOR_KEYS) {
    const got = await config(["--get", key]);
    if (got.exitCode !== 0 || !got.stdout.trim()) missing.push(key);
  }
  if (!missing.length) {
    say(AUTHOR_KEPT);
    return { gitIdentity: "kept" };
  }
  let hosts: string[] = [];
  try {
    hosts = ghLoggedInHosts(readFileSync(d.ghHosts ?? CONTAINER_GH_HOSTS, "utf8"));
  } catch {
    // No gh login yet: no account to fall back to.
  }
  const account = d.account ?? ((host: string) => ghAccount(host, { home, pathEnv }));
  for (const host of hosts) {
    const found = await account(host);
    if (!found) continue;
    const author = githubAuthor(host, found);
    for (const key of missing) {
      const set = await config(["--", key, author[key]]);
      if (set.exitCode !== 0) fail("GIT_FAILED", `git config ${key} failed in the Office's data.`);
    }
    say(AUTHOR_FROM_GITHUB(host));
    return { gitIdentity: "github" };
  }
  say(AUTHOR_MISSING);
  return { gitIdentity: "missing" };
}

// ---- the commit author per GitHub address (office-commits-per-github-account) ----

export type GitAddressDeps = {
  /** The data root; default `dataRoot()`. */
  root?: string;
  call?: MacCall;
  /** gh's logins file; default the image's. */
  ghHosts?: string;
  /** An owner's name as its GitHub writes it; null when it has no such owner. Default `gh api users/<owner>`. */
  owner?: (host: string, owner: string) => Promise<string | null>;
};

/**
 * `container git-addresses`: the addresses the install line asks this Mac's git about, one a line: the Git hosts of the
 * member's repos on the hub and of gh's logins, then each owner of those repos (`github.example.com/Team`), since a
 * person may keep a company's repos on github.com apart by owner. The hub keeps remotes in lower case and git's patterns
 * do not fold case, so the owner's name is asked of its GitHub, and both spellings go out, GitHub's first: a person may
 * have cloned, and set their git, with either (`writeGitAuthors` takes one). A GitHub that does not say is a failure: the
 * wrong spelling would bring the plain author back with nobody told (D4).
 */
export async function gitAddresses(d: GitAddressDeps = {}): Promise<string[]> {
  let file: MacLinkFile | null = null;
  try {
    file = readMacLink(d.root ?? dataRoot());
  } catch {
    // Not connected: gh's logins only.
  }
  let repos: { remote: string }[] = [];
  if (file) {
    try {
      repos = await macClient(file, d.call).repos();
    } catch (error) {
      throw hubFailure(error, file.hub);
    }
  }
  const hosts = ownGitHosts(repos);
  try {
    for (const host of ghLoggedInHosts(readFileSync(d.ghHosts ?? CONTAINER_GH_HOSTS, "utf8"))) if (!hosts.includes(host)) hosts.push(host);
  } catch {
    // No gh login yet.
  }
  const owners = [...new Set(repos.map((r) => r.remote.split("/").slice(0, 2).join("/")))].filter((a) => GIT_ADDRESS.test(a) && a.includes("/"));
  const ask = d.owner ?? ghOwner;
  const named = await Promise.all(
    owners.map(async (address) => {
      const [host, owner] = address.split("/");
      const name = await ask(host, owner);
      return name !== null && name !== owner && name.toLowerCase() === owner ? [`${host}/${name}`, address] : [address];
    }),
  );
  return [...hosts, ...named.flat()];
}

/** `container git-addresses` in the Office image, over this Mac's hub connection. */
export async function containerGitAddresses(): Promise<string[]> {
  assertOfficeContainer();
  prepareContainerCa();
  return gitAddresses();
}

/** `gh api users/<owner>` in the image (an organisation answers there too), as `ghOwnerOf` reads it. */
async function ghOwner(host: string, owner: string): Promise<string | null> {
  const gh = findOnPath(CONTAINER_PATH, "gh") ?? fail("GITHUB_OWNER", "gh is not in the Office image.");
  const result = await runCommand(gh, ["api", `users/${owner}`, "--hostname", host, "--jq", ".login"], {
    timeoutMs: 10000,
    maxBytes: 64 * 1024,
    env: { HOME: homedir(), PATH: CONTAINER_PATH, LANG: "C", ...toolContainerEnv() },
  });
  return ghOwnerOf(host, result);
}

/** The owner's name in its own case; null when that GitHub has no such owner (404). Anything else fails. */
export function ghOwnerOf(host: string, result: { exitCode: number | null; stdout: string; stderr: string }): string | null {
  const name = result.stdout.trim();
  if (result.exitCode === 0 && name) return name;
  if (result.exitCode === 1 && /\(HTTP 404\)/.test(result.stderr)) return null;
  return fail("GITHUB_OWNER", `GitHub(${host})에서 담당 레포의 조직 이름을 확인하지 못했습니다. 잠시 뒤 설치 명령을 다시 실행하세요.`);
}

/** `gh api user --hostname <host>` in the image, with gh's own login and the company certificate: null on any failure. */
async function ghAccount(host: string, o: { home: string; pathEnv: string }): Promise<GhAccount | null> {
  const gh = findOnPath(o.pathEnv, "gh");
  if (!gh) return null;
  const result = await runCommand(gh, ["api", "user", "--hostname", host], {
    timeoutMs: 30000,
    maxBytes: 256 * 1024,
    env: { HOME: o.home, PATH: o.pathEnv, LANG: "C", ...toolContainerEnv() },
  });
  return result.exitCode === 0 ? ghAccountOf(result.stdout) : null;
}

// ---- the earlier Office's Mac connection ----

/** Bigger than any mac-link.json. */
const LINK_INPUT_MAX = 64 * 1024;
const LINK_FILE_PROBLEMS = new Set(["MAC_LINK_PERMISSIONS", "MAC_LINK_INVALID"]);

/**
 * `container mac-link --hub <hub>`: the Mac connection of the Office the earlier install line ran on this Mac (its
 * `mac-link.json`, on standard input), put in the data volume so that `mac connect` here keeps the same Mac instead of
 * pairing again (E4). Only a connection to `hub` is taken, and only when the volume holds no usable one to it; anything
 * that is not a connection file is left out, and `mac connect` then pairs. The file is checked and written as `mac
 * connect` writes its own (600); nothing of it is said but the hub's origin.
 */
export function importMacLink(
  text: string,
  hub: string,
  o: { root?: string; say?: (line: string) => void } = {},
): { macLink: "moved" | "kept" | "other-hub" | "invalid" } {
  const origin = hubOrigin(hub) ?? fail("ARGUMENT", "--hub must be the hub's https origin.");
  const root = o.root ?? dataRoot();
  const say = o.say ?? ((line: string) => console.error(line));
  let value: unknown = null;
  try {
    value = JSON.parse(text);
  } catch {
    // Not a connection file; its text is never quoted (it may hold the Mac token).
  }
  const from = typeof value === "object" && value !== null ? hubOrigin((value as { hub?: unknown }).hub) : null;
  if (from === null) {
    say("옛 Office의 Mac 연결 파일을 쓸 수 없어 가져오지 않았습니다 — 허브와 새로 짝짓습니다");
    return { macLink: "invalid" };
  }
  if (from !== origin) {
    say(`옛 Office는 다른 허브(${from})에 연결돼 있어 그 연결은 가져오지 않았습니다`);
    return { macLink: "other-hub" };
  }
  try {
    if (readMacLink(root)?.hub === origin) {
      say("Office 컨테이너에 이미 이 허브의 Mac 연결이 있습니다");
      return { macLink: "kept" };
    }
  } catch (error) {
    // The volume's own file cannot be used: the earlier Office's replaces it.
    if (!(error instanceof OfficeError) || !LINK_FILE_PROBLEMS.has(error.code)) throw error;
  }
  try {
    writeMacLink(root, value as MacLinkFile);
  } catch (error) {
    if (!(error instanceof OfficeError) || error.code !== "MAC_LINK_INVALID") throw error;
    say("옛 Office의 Mac 연결 파일을 쓸 수 없어 가져오지 않았습니다 — 허브와 새로 짝짓습니다");
    return { macLink: "invalid" };
  }
  say("옛 Office의 Mac 연결을 Office 컨테이너로 옮겼습니다");
  return { macLink: "moved" };
}

// ---- the Mac's pazmo-office: mac disconnect and uninstall ----

export type VolumeRemoveDeps = {
  /** This process's pid; default `process.pid`. */
  pid?: number;
  /** The data root; default `dataRoot()`. */
  root?: string;
  forgetEarlier?: (root: string) => void;
  /** Has this process trust the company certificate for its Hub call; default `prepareContainerCa()`. */
  trustCa?: () => unknown;
  /** `mac disconnect` in the image (it removes the logins too); default `macCommand("disconnect")`. */
  disconnect?: (root: string) => Promise<unknown>;
  forgetLogins?: () => unknown;
  say?: (line: string) => void;
};

/**
 * `container disconnect|uninstall` (docs/stories/office-in-container.md, T8): the data volume's part of the Mac's
 * `~/.pazmo/bin/pazmo-office mac disconnect` and `uninstall` (src/hub/installer.ts). The Mac runs it once the Office
 * container stopped, as the first process of a container of its own on the data volume: pid 1, so no Office runs
 * beside it, and the stopped Office's saved state goes first (its pids name nothing here). `disconnect` is `mac
 * disconnect`: the Hub forgets this Mac, and its link files, the member's claude and GitHub logins and the commit author
 * (D29, H8) leave the volume. `uninstall` removes the logins and the author alone and keeps the Mac connection, for
 * the Office an earlier install line set up on this Mac (roll back). The clones and the rest of the Office's data stay.
 */
export async function removeFromVolume(action: "disconnect" | "uninstall", d: VolumeRemoveDeps = {}): Promise<unknown> {
  if ((d.pid ?? process.pid) !== 1)
    fail(
      "CONTAINER_ONE_OFF",
      "이 명령은 Office 컨테이너 안에서 실행하지 않습니다. Mac 터미널에서 ~/.pazmo/bin/pazmo-office로 실행하세요.",
    );
  const root = d.root ?? dataRoot();
  (d.forgetEarlier ?? forgetEarlierContainer)(root);
  if (action === "disconnect") {
    // The Hub is called through the company certificate, as the Office calls it (D1).
    (d.trustCa ?? (() => prepareContainerCa()))();
    return (d.disconnect ?? ((dataDir: string) => macCommand("disconnect", { dataDir }, { container: true })))(root);
  }
  (d.forgetLogins ?? (() => forgetContainerLogins()))();
  (d.say ?? ((line: string) => console.error(line)))(LOGINS_REMOVED);
  return { uninstalled: true, loginsRemoved: true };
}

// ---- the tracker token (tracker-records-kit-plans T5) ----

/**
 * `container tracker-login`: what the Mac's `~/.pazmo/bin/pazmo-office tracker login` runs in the Office container, the
 * token on standard input (the Mac read it with echo off). It goes into the data volume, is checked through the
 * recording run on the image's claude, and the Hub hears what was found (`trackerLogin`); never the token.
 */
export async function containerTrackerLogin(o: { input?: Readable; say?: (line: string) => void } = {}): Promise<TrackerLoginResult> {
  return trackerLogin(...(await trackerLoginRun(o)));
}
/**
 * `container tracker-login --on [--address <url>]` (easy-tracker-setup T4): the same for a person who said yes to the Mac's
 * question: the token is checked first, and the member's 작업 기록 goes on with it (`trackerConnect`).
 */
export async function containerTrackerConnect(o: { address?: string; input?: Readable; say?: (line: string) => void } = {}): Promise<TrackerConnectResult> {
  return trackerConnect(...(await trackerLoginRun(o)), o.address === undefined ? {} : { address: o.address });
}
async function trackerLoginRun(o: { input?: Readable; say?: (line: string) => void }): Promise<[Buffer, TrackerConnectDeps]> {
  assertOfficeContainer();
  mkdirSync(CONTAINER_SECRETS, { recursive: true, mode: 0o700 });
  const input = await readInputBytes(o.input ?? process.stdin, 8192 + 2, "토큰이 너무 깁니다. 트래커에서 받은 토큰 하나만 넣으세요.", "TRACKER_TOKEN_INVALID");
  const root = dataRoot();
  // The Hub is called through the company certificate, as the Office calls it (D1).
  prepareContainerCa();
  const deps: TrackerConnectDeps = {
    root,
    link: () => {
      try {
        return readMacLink(root);
      } catch {
        return null;
      }
    },
    client: (file) => macClient(file),
    claude: async () => {
      const install = await discoverRunner("claude", { pathEnv: CONTAINER_PATH, home: CONTAINER_HOME });
      return install.status === "ready" && !install.blocked && install.path && install.sha256
        ? { binary: install.path, sha256: install.sha256, model: TRACKER_MODEL }
        : null;
    },
    say: o.say ?? ((line) => console.error(line)),
  };
  return [input, deps];
}

/**
 * `container tracker on|off|status|guide|setup [--project <name or id>]` (tracker-records-kit-plans T9, S7, E2): what the
 * Mac's `~/.pazmo/bin/pazmo-office tracker on|off|status|guide` runs in the Office container. The Hub is asked over this
 * Mac's connection (`trackerSwitch`): the member's own 작업 기록 switch, its state, or the projects' 기록 안내 글; `setup`
 * is what the Mac's `tracker on` asks its question by (easy-tracker-setup T4).
 */
export async function containerTrackerSwitch(action: TrackerSwitchAction, o: { project?: string }): Promise<string[]> {
  assertOfficeContainer();
  const root = dataRoot();
  // The Hub is called through the company certificate, as the Office calls it (D1).
  prepareContainerCa();
  return trackerSwitch(action, o, {
    link: () => readMacLink(root),
    client: (file) => macClient(file),
    tokenInPlace: () => readTrackerToken(CONTAINER_TRACKER_TOKEN) !== null,
    tokenAgreed: (file) => tokenAgreed({ root, file, client: macClient(file) }),
  });
}

/** `container tracker projects` and `container tracker key --project <name or id> --key <KEY>` (easy-tracker-setup T5, E10),
 * what the Mac's `tracker projects|key` runs: the projects' keys, and one saved as this Mac's member (`trackerKeys`). */
export async function containerTrackerKeys(action: TrackerKeyAction, o: { project?: string; key?: string }): Promise<string[]> {
  assertOfficeContainer();
  const root = dataRoot();
  prepareContainerCa();
  return trackerKeys(action, o, { link: () => readMacLink(root), client: (file) => macClient(file) });
}

/** Bigger than the names and emails of any member's addresses. */
const AUTHORS_INPUT_MAX = 256 * 1024;

/** `container ca|claude-login|gh-login|mac-link|git-identity|git-authors|disconnect|uninstall` in the Office image. */
export async function containerSetupCommand(action: string, o: { host?: string; hub?: string }): Promise<unknown> {
  assertOfficeContainer();
  mkdirSync(CONTAINER_SECRETS, { recursive: true, mode: 0o700 });
  if (action === "ca") {
    const certificates = writeCompanyCa(await readInput());
    console.error(certificates ? `회사 인증서 ${certificates}개를 Office에 두었습니다` : "회사 인증서 없음: 공개 루트 인증서만 씁니다");
    return { companyCertificates: certificates };
  }
  // QA only (D21): the install line gives the token on standard input instead of the browser (PAZMO_QA_TOKEN_STDIN).
  const qaToken = qaTokenStdin();
  if (action === "claude-login") return claudeLogin(qaToken ? { tokenInput: () => readTokenInput() } : {});
  if (action === "gh-login") {
    // The install line's GitHub 로그인: the hosts of this member's repos (D25). One named host still works.
    if (o.hub !== undefined && o.host === undefined) return ghLoginForMember(o.hub);
    return ghLogin(
      o.host ?? fail("ARGUMENT", "container gh-login needs --hub or --host."),
      qaToken ? { tokenLogin: async (host) => ghTokenLogin(await readTokenInput())(host) } : {},
    );
  }
  if (action === "mac-link")
    return importMacLink(
      await readInput(process.stdin, LINK_INPUT_MAX, "Mac 연결 파일 입력이 너무 큽니다."),
      o.hub ?? fail("ARGUMENT", "--hub is required."),
    );
  if (action === "git-identity") return gitIdentity();
  if (action === "git-authors") {
    const authors = parseGitAuthors(await readInput(process.stdin, AUTHORS_INPUT_MAX, "커밋 작성자 입력이 너무 큽니다."));
    return { gitAuthors: writeGitAuthors(authors, { home: CONTAINER_HOME, pathEnv: CONTAINER_PATH }) };
  }
  if (action === "disconnect" || action === "uninstall") return removeFromVolume(action);
  return fail("ARGUMENT", "container needs an action: run, ca, claude-login, gh-login, mac-link, git-identity, git-authors, disconnect or uninstall.");
}
