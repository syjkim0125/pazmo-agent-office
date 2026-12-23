import { createServer } from "node:https";
import { createServer as createHttpServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createHash, timingSafeEqual } from "node:crypto";
import type { AddressInfo } from "node:net";
import { HubError, type HubStore, type Member } from "./store.ts";
import type { HubTls } from "./tls.ts";
import * as page from "./pages.ts";
import * as storyPages from "./story-pages.ts";
import * as planPages from "./plan-pages.ts";
import * as kitPlanPages from "./kit-plan-pages.ts";
import * as boardPages from "./board-pages.ts";
import * as trackerPages from "./tracker-pages.ts";
import { safePath } from "./paths.ts";
import { COPY_SCRIPT } from "./copy-script.ts";
import { LIVE_SCRIPT } from "./live-script.ts";
import { macApi } from "./mac-api.ts";
import { trackerRow } from "./setup.ts";
import { createRateLimit } from "./rate-limit.ts";
import { installScript, macFileSums, type InstallerConfig } from "./installer.ts";
import type { StoryBoard } from "./story-store.ts";
import type { PlanBoard } from "./plan-store.ts";
import { PLAN_LIMITS } from "./plan-protocol.ts";
import { deviceLabel, normalizeEmail } from "./account.ts";
import type { KitLine } from "./kit.ts";
import type { KitPlanBoard } from "./kit-plan-store.ts";

export type HubListen =
  | { kind: "tls"; tls: HubTls; host: string; port: number; names: string[] }
  | { kind: "proxy"; publicUrl: string; host: string; port: number };
/** `installer` is set only behind the router, where the public certificate lets a Mac run `curl | sh`; without it /install.sh is a 404.
 * `board` serves the member's work page at `/` and the Story pages, and lets the Mac approve page name a Task the member's
 * earlier Mac holds; without it `/` is the request board, the Story pages are 404 and the approve page says nothing about Tasks.
 * `plans` is the PL's Story plans, on the same database as `board`. */
export type HubServerConfig = {
  store: HubStore;
  listen: HubListen;
  installer?: InstallerConfig;
  board?: StoryBoard;
  plans?: PlanBoard;
  /** The Office commit the Macs follow (office-in-container E3): told in each heartbeat answer and compared on the Mac
   * rows of /mac and /team. Absent: the installer's; null: none. */
  officeCommit?: string | null;
  /** The kit new Stories run on (hub-story-runs-on-kit E1, E8): the new Story page says its version and the latest
   * refusal. Absent: the page says nothing about a kit, as before the kit. */
  kit?: { line(): KitLine };
  /** The PL's kit plans (hub-story-runs-on-kit T2, T3), on the same database as `board`: what new Stories become. With
   * them the new Story page starts a kit plan and `/plans/<id>` shows a kit plan's page; plans made before stay on the
   * old pages. Absent, the Hub has none. */
  kitPlans?: KitPlanBoard;
};
export type HubServer = { url: string; port: number; close(): Promise<void> };
export const FORM_LIMIT = 64 * 1024;
export const LINK_LIMIT = 1024 * 1024;
/** POST /api/mac/start, per client: it needs no credential, and every start holds one of the hub's pending codes. */
const START_LIMIT = 10;
const START_WINDOW_MS = 600_000;
/** Per signed-in member: a user code can only be guessed by someone who is in, so this bounds it. POST /mac/approve and /mac/deny
 * each spend one, and so does a GET /mac/approve that names no live code; opening a live or decided code is free. */
const DECIDE_LIMIT = 10;
const DECIDE_WINDOW_MS = 600_000;
/** H5: wrong passwords for one mail, and sign-in tries from one client, per window; a window ends the hold. */
const LOGIN_MAIL_LIMIT = 5;
const LOGIN_CLIENT_LIMIT = 30;
const LOGIN_WINDOW_MS = 15 * 60_000;
const LOGIN_WRONG = "메일 또는 비밀번호가 맞지 않습니다.";
const LOGIN_HELD = "로그인 시도가 너무 많습니다. 잠시 뒤에 다시 시도해주세요.";
const COOKIE = "pazmo_hub";
const COOKIE_AGE = 30 * 86400;
const ID = "([0-9a-f-]{36})";
/**
 * A new Story carries a pasted planning document (65536 bytes is about 196 KB urlencoded) and an answer round three
 * 4000-character answers (about 108 KB): only these two forms read up to 1 MiB, on a hub with plans. Every other form keeps FORM_LIMIT.
 */
export const PLAN_FORM_LIMIT = 1024 * 1024;
const PLAN_FORMS = new RegExp(`^/(?:projects/${ID}/plans|plans/${ID}/(?:answer|confirm))$`);
const ANSWER_IDS = Array.from({ length: PLAN_LIMITS.questionsPerRound }, (_, i) => `Q${i + 1}`);
const HEADERS = {
  "content-security-policy":
    "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'; connect-src 'self'",
  "referrer-policy": "same-origin",
  "x-content-type-options": "nosniff",
  "cache-control": "no-store",
  "strict-transport-security": "max-age=31536000",
};

const LIVE_TAG = '<script src="/live.js" defer></script>';
export function send(res: ServerResponse, status: number, type: string, body: string, extra: Record<string, string> = {}) {
  // U51: the theme this browser chose with the 다크 모드 switch, on every page (before the tag, so each theme has its own).
  const theme = type.startsWith("text/html") && res.req ? themeOf(res.req) : undefined;
  if (theme) body = body.replace('<html lang="ko">', `<html lang="ko" data-theme="${theme}">`);
  if (status === 200 && type.startsWith("text/html") && res.req?.method === "GET") {
    // The tag is the hash of the page as built; a live page also carries it, so its first poll can already get a 304.
    const tag = `"${createHash("sha256").update(body).digest("hex").slice(0, 16)}"`;
    if (res.req.headers["if-none-match"] === tag) {
      res.writeHead(304, { ...HEADERS, ...extra, etag: tag });
      res.end();
      return;
    }
    if (body.includes(LIVE_TAG)) body = body.replace('<meta charset="utf-8">', `<meta charset="utf-8"><meta name="etag" content="${tag.replace(/"/g, "&quot;")}">`);
    extra = { ...extra, etag: tag };
  }
  res.writeHead(status, { ...HEADERS, "content-type": type, ...extra });
  res.end(body);
}
const html = (res: ServerResponse, status: number, body: string, extra?: Record<string, string>) =>
  send(res, status, "text/html; charset=utf-8", body, extra);
export const json = (res: ServerResponse, status: number, value: unknown) =>
  send(res, status, "application/json; charset=utf-8", JSON.stringify(value));
const redirect = (res: ServerResponse, to: string, extra: Record<string, string | string[]> = {}) => {
  res.writeHead(303, { ...HEADERS, location: to, ...extra });
  res.end();
};
/** Reads at most `limit` bytes; a larger body is drained and refused. */
export function readBody(req: IncomingMessage, limit: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const tooLarge = () => new HubError("TOO_LARGE", 413, "입력이 너무 큽니다.");
    if (Number(req.headers["content-length"] ?? 0) > limit) return reject(tooLarge());
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit * 4) {
        reject(tooLarge());
        req.destroy();
      } else if (size <= limit) chunks.push(chunk);
    });
    req.on("end", () =>
      size > limit ? reject(tooLarge()) : resolve(Buffer.concat(chunks).toString("utf8")),
    );
    req.on("error", reject);
  });
}
function cookieOf(req: IncomingMessage, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return undefined;
}
const cookie = (req: IncomingMessage) => cookieOf(req, COOKIE);
/** U51: the browser's theme cookie, "dark" or "light"; anything else is no choice (the device setting decides). */
const THEME_COOKIE = "pazmo_theme";
function themeOf(req: IncomingMessage): "dark" | "light" | undefined {
  const value = cookieOf(req, THEME_COOKIE);
  return value === "dark" || value === "light" ? value : undefined;
}
// The page a person opened before they had a session, kept so the invite can bring them back to it.
const NEXT_COOKIE = "pazmo_next";
const NEXT_AGE = 72 * 60 * 60;
const NEXT_ATTRS = "HttpOnly; Secure; SameSite=Lax; Path=/";
const same = (a: string, b: string) => {
  const x = Buffer.from(a),
    y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};
export type LinkHandler = (req: IncomingMessage, res: ServerResponse, url: URL) => Promise<void>;
const fail404 = (message: string): never => {
  throw new HubError("NOT_FOUND", 404, message);
};
/** The plan board's own words for the same refusal, on the page that comes before it. */
const NEW_STORY_FORBIDDEN = "프로젝트의 모든 레포 담당자만 새 Story를 만들 수 있습니다.";
/** A revision or a turn from a form: a whole number, or NaN, which the boards refuse as INVALID after their permission check. */
const revisionOf = (raw: string) => (/^\d+$/.test(raw) ? Number(raw) : Number.NaN);

export function startHubServer(c: HubServerConfig, linkApi?: (base: () => string) => LinkHandler): Promise<HubServer> {
  let hosts = new Set<string>(),
    origins = new Set<string>(),
    base = "";
  const link = linkApi?.(() => base);
  // The address a per-client limit counts by. Behind the router the router appends the peer it saw as the LAST
  // X-Forwarded-For value, while anything before it is whatever the client sent; with no router the header is not trusted.
  const clientKey = (req: IncomingMessage) =>
    (c.listen.kind === "proxy" ? String(req.headers["x-forwarded-for"] ?? "").split(",").pop()?.trim() : "") ||
    req.socket.remoteAddress ||
    "unknown";
  const officeCommit = c.officeCommit !== undefined ? c.officeCommit : (c.installer?.officeCommit ?? null);
  const decideLimit = createRateLimit(DECIDE_LIMIT, DECIDE_WINDOW_MS);
  const loginMailLimit = createRateLimit(LOGIN_MAIL_LIMIT, LOGIN_WINDOW_MS);
  const loginClientLimit = createRateLimit(LOGIN_CLIENT_LIMIT, LOGIN_WINDOW_MS);
  // Only the self-CA mode has a certificate to show; behind the router the router's certificate is the public one.
  const tls = c.listen.kind === "tls" ? c.listen.tls : null;
  // Checked once the public origin is known (it carries the port in self-CA mode); null serves a 404. The script is made
  // for each request: it names the Git hosts of the repos registered by then.
  let installer: (() => string) | null = null;
  /** The one-line command a Mac runs to install, on a hub that serves the installer; null elsewhere. */
  const installLine = () => (installer === null ? null : `curl -fsSL ${base}/install.sh | sh`);
  // One limiter per hub: two hubs in a process never share a client's count.
  const kitBoard = c.kitPlans;
  const mac = macApi(c.store, {
    base: () => base,
    clientKey,
    startLimit: createRateLimit(START_LIMIT, START_WINDOW_MS),
    officeCommit,
    install: installLine,
    ...(kitBoard ? { beat: () => kitBoard.assignWaiting() } : {}),
    ...(c.board ? { tracker: c.board.tracker } : {}),
    ...(c.board
      ? {
          projects: (member: Member) => {
            const owners = new Map(c.store.repos(member.id).map((r) => [r.id, r.owners.map((x) => x.name)]));
            return c.board!.projects({ member }).map((p) => ({ id: p.id, name: p.name, createdBy: p.createdBy.name, owners: [...new Set(p.repos.flatMap((r) => owners.get(r.id) ?? []))] }));
          },
        }
      : {}),
    // my-turn-on-hub E2: the member's 확인할 것, from the same view the Story board builds for them (every project, not
    // only their own Stories, no cancelled ones).
    ...(c.board
      ? {
          waiting: (member: Member) => {
            const projects = c.board!.board({ member }, { mine: false, cancelled: false });
            return boardPages.waitingItems(member, {
              projects,
              plans: c.plans ? projects.flatMap((p) => c.plans!.projectPlans(p.project.id)) : [],
              kitPlans: c.kitPlans ? projects.flatMap((p) => c.kitPlans!.projectPlans(p.project.id)) : [],
            });
          },
          now: () => c.board!.clock(),
        }
      : {}),
  });
  /** hub-setup-first: a hub that installs a Mac in one line holds a member at /mac until they pass the setup check. A hub
   * on its own certificate cannot pair a Mac, so it gates nobody. */
  const setupGated = (memberId: string) => installer !== null && !c.store.setupPassed(memberId);
  /** What a member who has not passed the setup check may still open (H3): /mac and the Mac allow pages, their own
   * sign-ins, the theme switch, revoking their own Mac, and (an admin) exempting themself. */
  function openWhileGated(path: string, post: boolean, memberId: string): boolean {
    if (!post) return path === "/mac" || path === "/mac/approve" || path === "/account";
    if (["/account/logout-others", "/mac/approve", "/mac/deny", "/me/theme", "/mac/exempt"].includes(path)) return true;
    if (new RegExp(`^/account/devices/${ID}/logout$`).test(path)) return true;
    const mac = new RegExp(`^/macs/${ID}/revoke$`).exec(path);
    return !!mac && c.store.macs(memberId).some((k) => k.id === mac[1]);
  }
  async function browser(req: IncomingMessage, res: ServerResponse, url: URL) {
    const path = url.pathname,
      post = req.method === "POST";
    if (!post && req.method !== "GET") return html(res, 405, page.error("지원하지 않는 요청입니다."));
    if (!post && (path === "/ca.pem" || path === "/trust") && !tls) return html(res, 404, page.error("페이지를 찾을 수 없습니다."));
    if (!post && path === "/ca.pem" && tls)
      return send(res, 200, "application/x-pem-file", tls.caPem, {
        "content-disposition": 'attachment; filename="pazmo-team-hub-ca.pem"',
      });
    // Open on purpose: the connection string's #fragment never reaches the server, so this page cannot echo it.
    if (!post && path === "/connect") return html(res, 200, page.connectHelp());
    if (!post && path === "/live.js") return send(res, 200, "text/javascript; charset=utf-8", LIVE_SCRIPT);
    if (!post && path === "/copy.js") return send(res, 200, "text/javascript; charset=utf-8", COPY_SCRIPT);
    // Open on purpose, like /copy.js: a Mac runs it before it has any session, and the script holds no secret.
    if (!post && path === "/install.sh")
      return installer === null ? html(res, 404, page.error("페이지를 찾을 수 없습니다.")) : send(res, 200, "text/plain; charset=utf-8", installer());
    // Open under the same rule as /install.sh, on the hubs that serve it (mac-upload-starts-kit-plan F2 (b), T7): the
    // sha256 of each file the start script that line wrote may put on a Mac with these names at login. Hashes only.
    if (!post && path === "/mac-files.sha256") {
      if (installer === null) return html(res, 404, page.error("페이지를 찾을 수 없습니다."));
      const sums = macFileSums({ hub: base, name: url.searchParams.get("name") ?? "", launchctl: url.searchParams.get("launchctl") ?? "" });
      return sums === null
        ? send(res, 400, "text/plain; charset=utf-8", "name is pazmo-office, pazmo-qa or pazmo-qa-<1 to 12 lowercase letters or digits>, and launchctl is launchctl or an absolute path.\n")
        : send(res, 200, "text/plain; charset=utf-8", sums);
    }
    if (!post && path === "/trust" && tls) return html(res, 200, page.trust(tls.fingerprint));
    if (post && !origins.has(String(req.headers.origin ?? "")))
      throw new HubError("ORIGIN", 403, "다른 사이트에서 보낸 요청은 받지 않습니다.");
    // Where a browser goes once it has a session: the page it asked for before, or the first page. A member who has not
    // passed the setup check lands on /mac, where they can do nothing else (hub-setup-first).
    const signedIn = (session: string, memberId: string, back?: string) => {
      let next: string | null = null;
      try {
        next = safePath(decodeURIComponent(cookieOf(req, NEXT_COOKIE) ?? ""));
      } catch {
        // A value that does not decode is ignored like any other odd one.
      }
      const land = setupGated(memberId) ? "/mac" : c.board ? (next ?? "/") : "/start";
      // A hub without the Story board has no board to land on.
      return redirect(res, back ?? land, {
        "set-cookie": [
          `${COOKIE}=${session}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${COOKIE_AGE}`,
          ...(cookieOf(req, NEXT_COOKIE) !== undefined ? [`${NEXT_COOKIE}=; Max-Age=0; ${NEXT_ATTRS}`] : []),
        ],
      });
    };
    let m = /^\/invite\/([A-Za-z0-9_-]{43})$/.exec(path);
    if (m) {
      const link = c.store.invite(m[1]);
      if (!post) return html(res, 200, page.invite(link));
      const form = new URLSearchParams(await readBody(req, FORM_LIMIT));
      const label = form.get("label")?.trim() || deviceLabel(req.headers["user-agent"]);
      try {
        const { session, member } = c.store.acceptInvite(m[1], label, {
          email: form.get("email") ?? "",
          password: form.get("password") ?? "",
          again: form.get("password2") ?? "",
        });
        return signedIn(session, member.id);
      } catch (error) {
        // A mail or password the form can fix is said on the same form; a dead link stays the error page.
        if (!(error instanceof HubError) || !link || (error.status !== 400 && error.status !== 409)) throw error;
        return html(res, error.status, page.invite(link, { error: error.message, email: form.get("email") ?? "" }));
      }
    }
    /** M3: signs in from the form; `macBack` is the Mac approve address whose own form posted it, to return to. */
    const login = async (macBack?: string) => {
      const form = new URLSearchParams(await readBody(req, FORM_LIMIT));
      const email = form.get("email") ?? "";
      const mailKey = normalizeEmail(email) ?? email.trim().toLowerCase();
      const note = (error: string) => ({ error, email: email.trim() });
      const again = (status: number, error: string) =>
        html(res, status, macBack ? page.macSignedOut(note(error)) : page.signedOut(note(error)));
      // Every try spends the client's allowance; only a wrong one spends the mail's, so a member who signs in often is not held.
      if (!loginClientLimit.take(clientKey(req)) || loginMailLimit.full(mailKey)) return again(429, LOGIN_HELD);
      const done = c.store.login(email, form.get("password") ?? "", deviceLabel(req.headers["user-agent"]));
      if (!done) {
        loginMailLimit.take(mailKey);
        return again(401, LOGIN_WRONG);
      }
      return signedIn(done.session, done.member.id, macBack);
    };
    if (post && path === "/login") return login();
    const s = c.store.session(cookie(req));
    // A signed-out browser gets the sign-in form wherever it went, and comes back there when the page is one it may return to.
    if (!s) {
      // The approve page's sign-in form posts to its own address, so the page never writes the code and comes back to it.
      if (path === "/mac/approve") {
        const code = url.searchParams.get("code") ?? "";
        if (post) return login(/^[A-Za-z0-9 -]{1,16}$/.test(code) ? `/mac/approve?code=${encodeURIComponent(code)}` : "/mac");
        return html(res, 401, page.macSignedOut());
      }
      const remember = !post && safePath(path) ? { "set-cookie": `${NEXT_COOKIE}=${encodeURIComponent(path)}; Max-Age=${NEXT_AGE}; ${NEXT_ATTRS}` } : undefined;
      return html(res, 401, page.signedOut(), remember);
    }
    // The store slides the session on use, so the browser's cookie slides with it.
    const token = cookie(req) as string;
    res.setHeader("set-cookie", `${COOKIE}=${token}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${COOKIE_AGE}`);
    // The limit is chosen by the route before a byte is read; the Origin check above has already run.
    // The 작업 기록 연동 form carries a 기록 안내 글 per project, so it reads as much as a plan form.
    const limit = c.board && (((c.plans || c.kitPlans) && PLAN_FORMS.test(path)) || path === "/tracker") ? PLAN_FORM_LIMIT : FORM_LIMIT;
    const form = post ? new URLSearchParams(await readBody(req, limit)) : new URLSearchParams();
    const f = (key: string) => form.get(key) ?? "";
    if (post && !same(f("csrf"), s.csrf)) throw new HubError("CSRF", 403, "화면을 새로 고친 뒤 다시 시도해주세요.");
    const me = s.member;
    const signedOutCookie = `${COOKIE}=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0`;
    if (post && path === "/logout") {
      c.store.logoutDevice(me, s.deviceId);
      return redirect(res, "/", { "set-cookie": signedOutCookie });
    }
    // M6: a member from before mail sign-in sets a mail and a password before anything else.
    if (s.setup) {
      // On the Mac approve address the form posts to that address, so the member comes back to the same code.
      const code = url.searchParams.get("code") ?? "";
      const macHere = path === "/mac/approve" && /^[A-Za-z0-9 -]{1,16}$/.test(code);
      if (post && (path === "/account/setup" || macHere)) {
        try {
          c.store.setupAccount(me, f("email"), f("password"), f("password2"));
        } catch (error) {
          if (!(error instanceof HubError) || (error.status !== 400 && error.status !== 409)) throw error;
          return html(res, error.status, page.setupAccount(me, s.csrf, { error: error.message, email: f("email") }, macHere));
        }
        return signedIn(token, me.id, macHere ? `/mac/approve?code=${encodeURIComponent(code)}` : undefined);
      }
      if (post) throw new HubError("SETUP", 403, "먼저 메일과 비밀번호를 정해주세요.");
      const remember = safePath(path) ? { "set-cookie": `${NEXT_COOKIE}=${encodeURIComponent(path)}; Max-Age=${NEXT_AGE}; ${NEXT_ATTRS}` } : undefined;
      return html(res, 200, page.setupAccount(me, s.csrf, {}, macHere), remember);
    }
    // hub-setup-first: until the member passes the setup check, only /mac, the Mac allow pages and their own sign-ins
    // answer (H3). Any other page sends them to /mac, and any other form is refused there without doing anything (E6).
    const gated = setupGated(me.id);
    if (gated && !openWhileGated(path, post, me.id)) return redirect(res, "/mac");
    const trust = !!tls;
    // The repos a member may put in a project from the web: their own, or every repo for a hub admin.
    const projectRepos = () => c.store.repos(me.id).filter((r) => r.isOwner || me.admin).map((r) => ({ id: r.id, name: r.name }));
    const projectOf = (id: string) =>
      c.board?.projects({ member: me }).find((p) => p.id === id) ?? fail404("프로젝트를 찾을 수 없습니다.");
    const tooMany = () => new HubError("RATE_LIMITED", 429, "허용과 거절을 너무 많이 시도했습니다. 10분 뒤 다시 시도하세요.");
    // Read when a page is drawn, so the header shows the state after whatever this request did.
    const chrome = (): page.Chrome => ({
      trust,
      mac: c.store.macBadge(me.id),
      autoWork: c.board?.autoWork(me.id),
      csrf: s.csrf,
      ...(safePath(path) ? { path } : {}),
      ...(gated ? { gated: true } : {}),
    });
    const live = (): page.Chrome => ({ ...chrome(), live: true });
    /** tracker-records-kit-plans E1: the 작업 기록 연동 page as the member sees it now. */
    const trackerPage = (o: Parameters<typeof trackerPages.trackerPage>[3] = {}) => {
      const t = c.board!.tracker;
      const projects = c.board!.projects({ member: me });
      const mayKey = new Set(projects.filter((p) => t.maySetProjectKey(me, p.id)).map((p) => p.id));
      const v = { team: t.team(), guides: t.directGuides(), projects, keys: t.projectKeys(), checks: t.keyChecks(), mayKey, recordsOn: t.recordsOn(me.id), switchedAt: t.switchedAt(me.id) };
      // The page is /tracker also as the answer to a refused /tracker/project form: the menu item and the way back.
      return trackerPages.trackerPage(me, s.csrf, v, o, { ...chrome(), path: "/tracker" });
    };
    /** A kit plan's page as the viewer sees it now, with the PL's and each executor's Mac (E9). */
    const kitPage = (id: string, o: { changed: boolean; error?: string; kept?: kitPlanPages.KitKept }) => {
      const v = c.kitPlans!.plan({ member: me }, id);
      const macs = new Map([v.pl.id, ...v.shares.map((x) => x.executor.id), ...v.choices.map((x) => x.executor.id)].map((who) => [who, c.store.macBadge(who)] as const));
      const reached = new Map<string, Set<string>>();
      const reach = (who: string) => reached.get(who) ?? reached.set(who, c.store.reachableRepos(who)).get(who)!;
      const unreached = new Set(v.shares.filter((x) => !reach(x.executor.id).has(x.repo.id)).map((x) => x.id));
      // tracker-records-kit-plans H9: the admin's 이슈 주소, through which the tracker keys link to their issues.
      const issueUrl = c.board?.tracker.team().issueUrl ?? "";
      return kitPlanPages.kitPlanPage(me, s.csrf, v, { macs, unreached, issueUrl, ...o }, live());
    };
    /**
     * A kit plan action the Hub refused. A mistake in what was typed: the page with the reason and the typed text back
     * in its box. A second click or an older tab (the plan moved on): the page as it is now, saying so, with the typed
     * text kept when there was any. Anything else is the error page.
     */
    const kitRefused = (error: unknown, id: string, kept?: kitPlanPages.KitKept) => {
      if (!(error instanceof HubError)) throw error;
      if (error.code === "INVALID") return html(res, 400, kitPage(id, { changed: false, error: error.message, kept }));
      if (error.code !== "STALE" && error.code !== "STATE") throw error;
      const typed = !!kept && (kept.split !== undefined || !!kept.answer?.trim() || !!kept.note?.trim());
      return typed ? html(res, 409, kitPage(id, { changed: true, kept })) : redirect(res, `/plans/${id}?changed=1`);
    };
    // M9: the member's own sign-ins.
    if (!post && path === "/account") return html(res, 200, page.account(me, s.csrf, s.deviceId, c.store.account(me.id), chrome()));
    if (post && path === "/account/logout-others") {
      c.store.logoutOthers(me, s.deviceId);
      return redirect(res, "/account");
    }
    if (post && (m = new RegExp(`^/account/devices/${ID}/logout$`).exec(path))) {
      c.store.logoutDevice(me, m[1]);
      return m[1] === s.deviceId ? redirect(res, "/", { "set-cookie": signedOutCookie }) : redirect(res, "/account");
    }
    // Only a hub that serves the installer can give a Mac the one-line command.
    const install = installLine();
    const pin = tls ? ` --fingerprint ${tls.fingerprint}` : "";
    const fingerprintNote = tls
      ? ` 링크와 별도로 허브 인증서 지문(${tls.fingerprint})도 함께 전달해 받는 사람이 /trust 화면과 대조하게 하세요.`
      : "";
    const deviceNote = tls
      ? ` 링크와 별도로 허브 인증서 지문(${tls.fingerprint})도 함께 전달해 /trust 화면과 대조하게 하세요.`
      : "";
    if (!post) {
      // Without a Story board the request board keeps the first page.
      if (path === "/requests" || (path === "/" && !c.board)) {
        const asked = url.searchParams.get("view");
        const view = asked === "mine" || asked === "repos" ? asked : "all";
        return html(res, 200, page.board(me, s.csrf, c.store.requests(me.id, view), c.store.repos(me.id), view, chrome()));
      }
      if (c.board) {
        const board = c.board,
          actor = { member: me };
        // The Story board is the first page (D43); /tasks is the Task board of every Story (D42's board).
        if (path === "/" || path === "/board" || path === "/tasks") {
          const plans = c.plans;
          const projects = board.board(actor, { mine: url.searchParams.get("mine") === "1", cancelled: url.searchParams.get("cancelled") === "1" });
          // kit-plans-done-archive: the Story board's 완료 column and its "보관함 보기(<n>)" (E1, E2, E7); /tasks has neither.
          const storyBoard = path !== "/tasks";
          // Per project, how many plans and Stories /archive lists, counted without reading them (every board load).
          const archived = new Map<string, number>();
          if (storyBoard)
            for (const counts of [board.archivedStoryCounts(), c.kitPlans?.archivedCounts() ?? new Map<string, number>()])
              for (const [projectId, n] of counts) archived.set(projectId, (archived.get(projectId) ?? 0) + n);
          const v = {
            projects,
            plans: plans ? projects.flatMap((p) => plans.projectPlans(p.project.id)) : [],
            kitPlans: c.kitPlans ? projects.flatMap((p) => c.kitPlans!.projectPlans(p.project.id)) : [],
            ...(storyBoard ? { recentKitPlans: c.kitPlans?.recentPlans() ?? [], archived } : {}),
            badges: c.store.macBadges(),
            now: board.clock(),
            mine: url.searchParams.get("mine") === "1",
            cancelled: url.searchParams.get("cancelled") === "1",
            project: url.searchParams.get("project"),
            canCreateProject: !!plans,
            canPlan: new Set(plans ? projects.filter((p) => board.ownsProject(me.id, p.project.id)).map((p) => p.project.id) : []),
          };
          return html(res, 200, (path === "/tasks" ? boardPages.taskBoardPage : boardPages.storyBoardPage)(me, s.csrf, v, live()));
        }
        // kit-plans-done-archive E3, E7, E8: what left the 완료 column, and the cancelled kit plans, per project.
        if (path === "/archive") {
          const v = { projects: board.projects(actor), plans: c.kitPlans?.archivedPlans() ?? [], stories: board.archivedStories() };
          return html(res, 200, boardPages.archivePage(me, v, chrome()));
        }
        if (path === "/me") {
          const ch = chrome();
          const work = board.memberWork(me.id, c.store.reachableRepos(me.id));
          const o = {
            macNudge: install !== null && ch.mac?.state === "none",
            wait: c.store.macWait(me.id),
            ...(c.plans ? { plans: c.plans.myPlans(me.id) } : {}),
            ...(c.kitPlans ? { kitPlans: c.kitPlans.myPlans(me.id), doneKitPlans: c.kitPlans.recentPlans({ plMemberId: me.id }) } : {}),
          };
          return html(res, 200, storyPages.home(me, s.csrf, work, o, { ...ch, live: true }));
        }
        if (path === "/tracker") return html(res, 200, trackerPage({ saved: url.searchParams.get("saved") === "1", project: { saved: url.searchParams.get("saved") ?? undefined } }));
        // A refused key answers at its form's own address; opened again (a reload, the address bar), it is the page.
        if (path === "/tracker/project") return redirect(res, "/tracker");
        if (path === "/team") {
          const badges = c.store.macBadges(),
            current = board.currentTasks();
          const rows = c.store
            .members()
            .filter((m) => !m.revoked)
            .map((m) => {
              const t = current.get(m.id);
              return {
                id: m.id,
                name: m.name,
                admin: m.admin,
                mac: badges.get(m.id) ?? { state: "none" as const, lastSeen: null },
                autoWork: board.autoWork(m.id),
                task: t ? { taskId: t.taskId, label: `Story #${t.storyNumber} Task #${t.number} ${t.title}` } : null,
              };
            });
          return html(res, 200, page.teamPage(me, rows, { trust, officeCommit }, live()));
        }
        if (c.plans) {
          if (path === "/projects/new") return html(res, 200, planPages.newProjectPage(me, s.csrf, projectRepos(), chrome()));
          if ((m = new RegExp(`^/projects/${ID}/new-story$`).exec(path))) {
            const project = projectOf(m[1]);
            if (!board.ownsProject(me.id, project.id)) throw new HubError("FORBIDDEN", 403, NEW_STORY_FORBIDDEN);
            if (c.kitPlans)
              return html(res, 200, kitPlanPages.newKitStoryPage(me, s.csrf, project, chrome(), { kit: c.kit?.line(), asksIssue: c.kitPlans.tracker.wouldRecord(me.id) }));
            return html(res, 200, planPages.newStoryPage(me, s.csrf, project, chrome(), { kit: c.kit?.line() }));
          }
          if ((m = new RegExp(`^/plans/${ID}$`).exec(path)) && c.kitPlans?.has(m[1]))
            return html(res, 200, kitPage(m[1], { changed: url.searchParams.get("changed") === "1" }));
          if ((m = new RegExp(`^/plans/${ID}$`).exec(path))) {
            const v = c.plans.plan(actor, m[1]);
            const reached = c.store.reachableRepos(v.pl.id);
            const o = {
              plMac: c.store.macBadge(v.pl.id),
              plOpenTask: board.openTaskOfMember(v.pl.id),
              changed: url.searchParams.get("changed") === "1",
              unlinked: v.repos.filter((r) => !reached.has(r.id)).map((r) => r.name),
              opened: url.searchParams.get("opened") === "1",
            };
            return html(res, 200, planPages.planPage(me, s.csrf, v, o, live()));
          }
        }
        if ((m = new RegExp(`^/stories/${ID}$`).exec(path))) {
          const v = board.story(actor, m[1]);
          const lane = board.storyBoard(actor, v.id);
          const taskBoard = lane ? boardPages.storyTaskBoard(lane, c.store.macBadges(), me) : null;
          const approve = board.approvalView(actor, v.id);
          const devCard = board.devCard(actor, v.id);
          return html(res, 200, storyPages.storyPage(me, s.csrf, v, { upload: board.storyUpload(v.id), board: taskBoard, finish: board.storyFinish(v.id), approve, dev: devCard, oldWay: board.oldWayStopped(v.id) }, live()));
        }
        if ((m = new RegExp(`^/tasks/${ID}$`).exec(path))) {
          const d = board.taskDetail(actor, m[1]);
          const who = d.task.assignee?.id ?? null;
          const o = {
            actions: board.taskActions(me, m[1], c.store.reachableRepos(me.id)),
            wait: who === null ? null : c.store.macWait(who),
            assigneeMac: who === null ? null : c.store.macBadge(who),
          };
          return html(res, 200, storyPages.taskPage(me, s.csrf, d, o, live()));
        }
      }
      if ((m = new RegExp(`^/requests/${ID}$`).exec(path)))
        return html(res, 200, page.request(me, s.csrf, c.store.requestView(m[1], me.id), chrome()));
      if (path === "/start") {
        const ch = chrome();
        return html(res, 200, page.start(me, s.csrf, { macNudge: install !== null && ch.mac?.state === "none" }, ch));
      }
      if (path === "/repos") return html(res, 200, page.repos(me, s.csrf, c.store.repos(me.id), c.store.members(), chrome()));
      if (path === "/members" && me.admin)
        return html(res, 200, page.members(me, s.csrf, c.store.members(), chrome(), c.store.repos(me.id).map((r) => ({ id: r.id, name: r.name }))));
      if (path === "/mac") {
        // The setup check is shown only where it gates: a hub that can install a Mac in one line.
        const checked = install === null ? null : c.store.setupCheck(me.id, install);
        // tracker-records-kit-plans S6, E2: the 작업 기록 연결됨 row beside the four, on a hub with a tracker server.
        const tracker = c.board?.tracker;
        const setup =
          checked && tracker && tracker.team().kind !== null ? { ...checked, tracker: trackerRow(tracker.token(me.id), checked.rows) } : checked;
        return html(res, 200, page.mac(me, s.csrf, { macs: c.store.macs(me.id), install, approved: url.searchParams.get("approved") === "1", pending: c.store.macPending(me.id), setup, officeCommit, hub: base }, live()));
      }
      if (path === "/mac/approve") {
        // Checked before the lookup, so a member who is over the limit cannot tell a live code from a dead one.
        if (decideLimit.full(me.id)) throw tooMany();
        const typed = url.searchParams.get("code") ?? "";
        const info = c.store.macCode(typed);
        if (!info) {
          // A miss is a guess as far as the limit goes; opening a code that is live or already decided costs nothing.
          decideLimit.take(me.id);
          return html(res, 410, page.macCodeGone(me, chrome()));
        }
        if (info.state !== "pending") throw new HubError("MAC_CODE_USED", 409, "이미 허용하거나 거절한 코드입니다. 새 코드가 필요하면 Mac 터미널에서 설치 명령을 다시 실행하세요.");
        // macCode accepted it, so it reads as four letters and four digits however it was typed; the page shows that form.
        const code = typed.toUpperCase().replace(/[\s-]/g, "");
        // Allowing revokes the earlier Mac and its links, but its claim is the member's and stays until the PL releases it.
        const held = c.store.macs(me.id).length > 0 ? (c.board?.openTaskOfMember(me.id) ?? null) : null;
        return html(res, 200, page.macApprove(me, s.csrf, `${code.slice(0, 4)}-${code.slice(4)}`, info, held, chrome()));
      }
      return html(res, 404, page.error("페이지를 찾을 수 없습니다."));
    }
    if (path === "/requests")
      return redirect(res, `/requests/${c.store.createRequest(me, f("repo"), f("body"), f("risk") as "normal" | "high")}`);
    if ((m = new RegExp(`^/requests/${ID}/(accept|release|cancel|decline|answer)$`).exec(path))) {
      const [, id, action] = m;
      if (action === "accept") c.store.accept(me, id);
      else if (action === "release") c.store.release(me, id);
      else if (action === "cancel") c.store.cancel(me, id);
      else if (action === "decline") c.store.decline(me, id, f("reason"));
      else c.store.answer(me, id, f("decision"), Number(f("option")), f("note"));
      return redirect(res, `/requests/${id}`);
    }
    if (path === "/repos") {
      c.store.addRepo(me, f("name"), f("remote"));
      return redirect(res, "/repos");
    }
    if ((m = new RegExp(`^/repos/${ID}/dev-branch$`).exec(path))) {
      c.store.setDevBranch(me, m[1], f("branch"));
      return redirect(res, "/repos");
    }
    if ((m = new RegExp(`^/repos/${ID}/owners$`).exec(path))) {
      c.store.addOwner(me, m[1], f("member"));
      return redirect(res, "/repos");
    }
    if ((m = new RegExp(`^/repos/${ID}/owners/${ID}/remove$`).exec(path))) {
      c.store.removeOwner(me, m[1], m[2]);
      return redirect(res, "/repos");
    }
    if ((m = new RegExp(`^/repos/${ID}/link-code$`).exec(path))) {
      const code = c.store.createLinkCode(me, m[1]);
      return html(res, 200, page.created(me, "내 Office 연결",
        "10분 안에, 이 레포를 클론해 둔 내 PC에서 실행하세요.",
        `pazmo-office hub-link --project <이 레포의 로컬 경로> --hub ${base} --code ${code}${pin}`, chrome(), "한 번만 쓸 수 있습니다."));
    }
    if (path === "/start/connect-code") {
      const code = c.store.createConnectCode(me);
      const value = `${base}/connect#c=${code}${tls ? `&fp=${tls.fingerprint}` : ""}`;
      return html(res, 200, page.created(me, "내 Office 연결",
        "Mac 한 줄 설치를 쓸 수 없는 허브에서는 레포 폴더마다 pazmo-office hub-link --project <레포 폴더> --connect '이 문자열' 을 실행하세요.", value, chrome(), "10분 안에 한 번만 쓸 수 있습니다."));
    }
    if (path === "/invites") {
      const raw = c.store.createInvite(me, f("name"), f("email"), form.getAll("repo"));
      // claude-plugin-installs-office E7 (D11): where the hub gives the install line, the words to send with the link.
      const more = install === null ? "" : page.SEND_WITH;
      return html(res, 200, page.created(me, "초대 링크", `받는 사람에게만 전달하세요.${fingerprintNote}`, `${base}/invite/${raw}`, chrome(), "72시간 동안 한 번만 쓸 수 있습니다.", more));
    }
    if ((m = new RegExp(`^/members/${ID}/password-reset$`).exec(path))) {
      const raw = c.store.createPasswordReset(me, m[1]);
      return html(res, 200, page.created(me, "비밀번호 재설정 링크", `그 팀원에게만 전달하세요. 링크에서 새 비밀번호를 정하면 그 팀원의 다른 브라우저 로그인은 끝납니다.${deviceNote}`, `${base}/invite/${raw}`, chrome(), "72시간 동안 한 번만 쓸 수 있습니다. Mac과 Office 연결은 그대로입니다."));
    }
    // S2: an admin lets a member use the hub without the setup check, or ends that; on /mac an admin may do it for themself (E9).
    if ((m = new RegExp(`^/members/${ID}/setup-exempt$`).exec(path))) {
      const on = f("on");
      if (on !== "1" && on !== "0") throw new HubError("INVALID", 400, "허용 또는 해제를 골라주세요.");
      c.store.setSetupExempt(me, m[1], on === "1");
      return redirect(res, "/members");
    }
    if (path === "/mac/exempt") {
      c.store.setSetupExempt(me, me.id, true);
      return redirect(res, c.board ? "/" : "/start");
    }
    if ((m = new RegExp(`^/members/${ID}/revoke$`).exec(path))) {
      c.store.revokeMember(me, m[1]);
      // tracker-records-kit-plans D21: the member's Office leaves with their Mac, so the Hub forgets their token state.
      c.board?.tracker.forgetToken(m[1]);
      return redirect(res, "/members");
    }
    if ((m = new RegExp(`^/devices/${ID}/revoke$`).exec(path))) {
      c.store.revokeDevice(me, m[1]);
      return redirect(res, me.admin ? "/members" : "/");
    }
    if (path === "/mac/approve" || path === "/mac/deny") {
      // Counted after the token is known good, so only the member's own page can spend their allowance.
      if (!decideLimit.take(me.id)) throw tooMany();
      if (path === "/mac/approve") c.store.approveMac(me, f("code"));
      else c.store.denyMac(me, f("code"));
      return redirect(res, path === "/mac/approve" ? "/mac?approved=1" : "/mac");
    }
    if ((m = new RegExp(`^/macs/${ID}/revoke$`).exec(path))) {
      const { memberId } = c.store.revokeMac(me, m[1]);
      // tracker-records-kit-plans D21: as `mac disconnect` (/api/mac/revoke), a Mac ended here takes its token state
      // along, once the member has no connected Mac left (ending an old, already retired Mac leaves the new one's).
      if (c.store.macs(memberId).length === 0) c.board?.tracker.forgetToken(memberId);
      // An admin who ended someone else's Mac came from the member list.
      return redirect(res, me.admin && memberId !== me.id ? "/members" : "/mac");
    }
    if ((m = new RegExp(`^/links/${ID}/revoke$`).exec(path))) {
      c.store.revokeLink(me, m[1]);
      return redirect(res, "/repos");
    }
    if (path === "/me/theme") {
      const theme = f("theme");
      if (theme !== "dark" && theme !== "light") throw new HubError("INVALID", 400, "다크 또는 기본을 골라주세요.");
      return redirect(res, safePath(f("back")) ?? "/", { "set-cookie": `${THEME_COOKIE}=${theme}; Path=/; Max-Age=31536000; HttpOnly; Secure; SameSite=Strict` });
    }
    if (c.board) {
      const board = c.board;
      // tracker-records-kit-plans E1: the member's own 작업 기록 switch, and the admin's team settings (H7: the store refuses anyone else).
      if (path === "/me/tracker-records") {
        const on = f("on");
        if (on !== "1" && on !== "0") throw new HubError("INVALID", 400, "켜기 또는 끄기를 골라주세요.");
        board.tracker.setRecords(me, on === "1");
        return redirect(res, "/tracker");
      }
      if (path === "/tracker") {
        const guides: Record<string, string> = {};
        for (const [key, value] of form) if (key.startsWith("guide-")) guides[key.slice("guide-".length)] = value;
        // A form from before the choice (a page open while the Hub was updated) names no tracker: it is 직접 입력.
        const typed = { preset: f("preset") || "direct", baseUrl: f("baseUrl"), server: f("server"), settings: f("settings"), tokenName: f("tokenName"), issueUrl: f("issueUrl"), guides };
        try {
          if (typed.preset === "direct") {
            const { server, settings, tokenName, issueUrl } = typed;
            board.tracker.save(me, { server, settings, tokenName, issueUrl, guides });
          } else board.tracker.save(me, { preset: typed.preset, baseUrl: typed.baseUrl });
        } catch (error) {
          // A mistake in what was typed: the page with the reason and the form as typed, never lost.
          if (!(error instanceof HubError && error.code === "INVALID")) throw error;
          return html(res, 400, trackerPage({ error: error.message, typed }));
        }
        return redirect(res, "/tracker?saved=1");
      }
      // easy-tracker-setup E2: one project's key and 덧붙일 규칙 (H2: the store refuses who does not hold the project).
      if (path === "/tracker/project") {
        const typed = { projectId: f("project"), key: f("key"), rules: f("rules") };
        try {
          board.tracker.saveProjectKey(me, typed.projectId, typed);
        } catch (error) {
          if (!(error instanceof HubError && error.code === "INVALID")) throw error;
          return html(res, 400, trackerPage({ project: { error: error.message, typed } }));
        }
        return redirect(res, `/tracker?saved=${encodeURIComponent(typed.projectId)}#project-${encodeURIComponent(typed.projectId)}`);
      }
      if (path === "/me/auto-work") {
        const on = f("on");
        if (on !== "1" && on !== "0") throw new HubError("INVALID", 400, "켜기 또는 끄기를 골라주세요.");
        board.setAutoWork(me, on === "1");
        return redirect(res, safePath(f("back")) ?? "/");
      }
      if ((m = new RegExp(`^/tasks/${ID}/(pick|rerun|release|cancel)$`).exec(path))) {
        const [, id, action] = m;
        if (action === "pick" || action === "rerun") {
          try {
            if (action === "pick") board.pickTask(me, id, c.store.reachableRepos(me.id));
            else board.rerunTask(me, id, f("memo"), c.store.reachableRepos(me.id));
          } catch (error) {
            // A double click: the first submit already made the Task this member's claim, so the second shows it too.
            if (!(error instanceof HubError && error.code === "STATE" && board.claimedBy(me.id, id))) throw error;
          }
        } else if (action === "release") board.releaseTask({ member: me }, id);
        else {
          // Cancelling cannot be undone, so the form must carry the box.
          if (f("confirm") !== "yes") throw new HubError("INVALID", 400, "취소하려면 '정말 취소합니다'를 체크하세요.");
          board.cancelTask({ member: me }, id, { refuseLocked: true });
        }
        return redirect(res, `/tasks/${id}`);
      }
      if ((m = new RegExp(`^/stories/${ID}/approve$`).exec(path))) {
        const id = m[1];
        // D49: the PL's web result approval, bound to what the page showed; the box is the PL's word.
        if (f("confirm") !== "yes") throw new HubError("INVALID", 400, "승인하려면 '확인했습니다'를 체크하세요.");
        let commits: unknown;
        try {
          commits = JSON.parse(f("commits"));
        } catch {
          throw new HubError("INVALID", 400, "화면을 새로 고친 뒤 다시 시도해주세요.");
        }
        try {
          board.approveOnWeb({ member: me }, id, { fingerprint: f("fingerprint"), commits });
        } catch (error) {
          // Another approval came first (the PL's `team finish`): the Story page says who approved, so show it.
          const first = error instanceof HubError && error.code === "STATE" && board.storyFinish(id)?.approval;
          if (!first) throw error;
        }
        return redirect(res, `/stories/${id}`);
      }
      // D50: the PL asks the PL Office to open a PR of a repo's verified commit into dev, or to revert a merged one.
      // A double click is `already` and shows the Story again.
      if ((m = new RegExp(`^/stories/${ID}/dev$`).exec(path))) {
        board.requestDev({ member: me }, m[1], f("repo"), f("commit"));
        return redirect(res, `/stories/${m[1]}`);
      }
      if ((m = new RegExp(`^/stories/${ID}/dev-revert$`).exec(path))) {
        board.requestDevRevert({ member: me }, m[1], f("repo"));
        return redirect(res, `/stories/${m[1]}`);
      }
      if ((m = new RegExp(`^/stories/${ID}/recheck$`).exec(path))) {
        const id = m[1];
        try {
          board.recheckStory({ member: me }, id);
        } catch (error) {
          // A double click: the first submit already opened the Story's check again, so the second shows it too.
          const again = error instanceof HubError && error.code === "STATE" && board.story({ member: me }, id).state === "open";
          if (!again) throw error;
        }
        return redirect(res, `/stories/${id}`);
      }
      if ((m = new RegExp(`^/stories/${ID}/cancel$`).exec(path))) {
        const id = m[1];
        // Cancelling cannot be undone, so the form must carry the box.
        if (f("confirm") !== "yes") throw new HubError("INVALID", 400, "취소하려면 '정말 취소합니다'를 체크하세요.");
        try {
          board.cancelUpload({ member: me }, id);
        } catch (error) {
          // A double click: the first submit already cancelled the uploaded (or old-way) Story, so the second shows it too.
          const done = error instanceof HubError && error.code === "STATE" && (board.storyUpload(id) !== null || board.oldWayStopped(id)) && board.story({ member: me }, id).state === "cancelled";
          if (!done) throw error;
        }
        return redirect(res, `/stories/${id}`);
      }
      if (c.plans) {
        const plans = c.plans;
        if (path === "/projects") {
          const repos = form.getAll("repo").map((repoId) => ({ repoId, baseBranch: f(`base-${repoId}`).trim() }));
          let made: string;
          try {
            made = board.createProject({ member: me }, f("name"), repos, { ownedOnly: true }).projectId;
          } catch (error) {
            if (!(error instanceof HubError && error.code === "INVALID")) throw error;
            return html(res, 400, planPages.newProjectPage(me, s.csrf, projectRepos(), chrome(), { error: error.message }));
          }
          // On 전체 a project with no Story is only a name on one line (D44): the new one opens its own view, 새 Story in reach.
          return redirect(res, `/board?project=${encodeURIComponent(made)}`);
        }
        if ((m = new RegExp(`^/projects/${ID}/plans$`).exec(path)) && c.kitPlans) {
          // E1, E6, D6: a kit plan; 직접 수행 is the switch, and there is no risk to choose. tracker-records-kit-plans
          // S3 (T8): the existing tracker issue, empty for none (also from a form that did not show the field).
          const values = { title: f("title"), intent: f("intent"), direct: f("direct") === "on", trackerIssue: f("tracker_issue") };
          try {
            return redirect(res, `/plans/${c.kitPlans.createPlan(me, { projectId: m[1], ...values }).planId}`);
          } catch (error) {
            // A mistake in what was typed, or no kit yet: the form with the typed values, never lost.
            if (!(error instanceof HubError && (error.code === "INVALID" || error.code === "NO_KIT"))) throw error;
            return html(
              res,
              error.status,
              kitPlanPages.newKitStoryPage(me, s.csrf, projectOf(m[1]), chrome(), {
                error: error.message, values, kit: c.kit?.line(), asksIssue: c.kitPlans.tracker.wouldRecord(me.id),
              }),
            );
          }
        }
        if ((m = new RegExp(`^/plans/${ID}/(confirm|retry|cancel)$`).exec(path)) && c.kitPlans?.has(m[1])) {
          const [, id, action] = m;
          const kitPlans = c.kitPlans;
          let kept: kitPlanPages.KitKept | undefined;
          try {
            if (action === "confirm") {
              // E2: every row of the form, in the order the PL chose (a tie keeps the form's order); the rows ticked go in.
              const on = new Set(form.getAll("repo"));
              const rows = form.getAll("row").map((repoId, i) => {
                const order = f(`order-${repoId}`);
                // T6: 예상 시간 when the form asked for it (a form without it keeps the proposal's estimate).
                const asked = form.has(`estimate-${repoId}`);
                return { repoId, on: on.has(repoId), text: f(`text-${repoId}`), order: /^\d+$/.test(order) ? Number(order) : i + 1, estimate: f(`estimate-${repoId}`), asked, i };
              });
              kept = { split: rows.map(({ i: _, asked: __, ...r }) => r) };
              const shares = rows
                .filter((r) => r.on)
                .sort((a, b) => a.order - b.order || a.i - b.i)
                .map((r) => ({ repoId: r.repoId, text: r.text, ...(r.asked ? { estimate: r.estimate } : {}) }));
              kitPlans.confirmSplit(me, id, revisionOf(f("revision")), shares);
            } else if (action === "retry") kitPlans.retrySplit(me, id, revisionOf(f("revision")));
            else {
              if (f("confirm") !== "yes") throw new HubError("INVALID", 400, "취소하려면 '정말 취소합니다'를 체크하세요.");
              kitPlans.cancel({ member: me }, id, revisionOf(f("revision")));
            }
          } catch (error) {
            return kitRefused(error, id, kept);
          }
          return redirect(res, `/plans/${id}`);
        }
        if ((m = new RegExp(`^/plans/${ID}/shares/${ID}/(send|approve|review|retry)$`).exec(path)) && c.kitPlans?.has(m[1])) {
          const [, id, shareId, action] = m;
          const kitPlans = c.kitPlans;
          // Another plan's share, even the same PL's, is not this page's: as unknown, and nothing changes.
          if (!kitPlans.hasShare(id, shareId)) throw new HubError("NOT_FOUND", 404, "레포 몫을 찾을 수 없습니다.");
          const turn = revisionOf(f("turn"));
          let kept: kitPlanPages.KitKept | undefined;
          try {
            if (action === "send") {
              kept = { shareId, answer: f("text") };
              kitPlans.send(me, shareId, turn, f("text"));
            } else if (action === "approve") kitPlans.approvePlan(me, shareId, turn, f("hash"));
            else if (action === "review") {
              const verdict = f("verdict");
              if (verdict !== "accept") kept = { shareId, note: f("note") };
              kitPlans.review(me, shareId, turn, verdict as "accept" | "fix" | "redirect", verdict === "accept" ? null : f("note"));
            } else kitPlans.retryShare(me, shareId, turn);
          } catch (error) {
            return kitRefused(error, id, kept);
          }
          return redirect(res, `/plans/${id}#share-${shareId}`);
        }
        if ((m = new RegExp(`^/projects/${ID}/plans$`).exec(path))) {
          const values = { title: f("title"), intent: f("intent"), risk: f("risk") };
          try {
            return redirect(res, `/plans/${plans.createPlan(me, { projectId: m[1], ...values }).planId}`);
          } catch (error) {
            // A mistake in what was typed comes back as the form with the typed values, never lost.
            if (!(error instanceof HubError && error.code === "INVALID")) throw error;
            return html(res, 400, planPages.newStoryPage(me, s.csrf, projectOf(m[1]), chrome(), { error: error.message, values, kit: c.kit?.line() }));
          }
        }
        if ((m = new RegExp(`^/plans/${ID}/(answer|rewrite|approve|retry|cancel)$`).exec(path))) {
          const [, id, action] = m;
          // Not a whole number: NaN, which the board refuses as INVALID after its permission check.
          const raw = f("revision");
          const revision = /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
          // A cancel that found the plan's Story already open ended the plan with it: the page says so once.
          let opened = false;
          try {
            if (action === "answer") {
              const answers = Object.fromEntries(ANSWER_IDS.filter((q) => form.has(`answer-${q}`)).map((q) => [q, f(`answer-${q}`)]));
              plans.answer(me, id, revision, answers);
            } else if (action === "rewrite") plans.rewrite(me, id, revision, f("note"));
            else if (action === "approve") plans.approve(me, id, f("gate") as "G1" | "G3", revision, f("hash"));
            else if (action === "retry") plans.retry(me, id, revision);
            else {
              // Cancelling cannot be undone, so the form must carry the box.
              if (f("confirm") !== "yes") throw new HubError("INVALID", 400, "취소하려면 '정말 취소합니다'를 체크하세요.");
              opened = plans.cancel({ member: me }, id, revision).story !== undefined;
            }
          } catch (error) {
            // A second click or an older tab: show the plan as it is now instead of an error, and say why.
            if (error instanceof HubError && error.code === "STALE") return redirect(res, `/plans/${id}?changed=1`);
            throw error;
          }
          return redirect(res, `/plans/${id}${opened ? "?opened=1" : ""}`);
        }
      }
    }
    return html(res, 404, page.error("페이지를 찾을 수 없습니다."));
  }
  async function handle(req: IncomingMessage, res: ServerResponse) {
    // Pod health checks arrive by pod IP, so this answers before the Host check and needs no session.
    if (req.method === "GET" && (req.url ?? "").split("?")[0] === "/healthz")
      return send(res, 200, "text/plain; charset=utf-8", "ok");
    if (!hosts.has(req.headers.host ?? "")) return send(res, 421, "text/plain; charset=utf-8", "Misdirected Request");
    const url = new URL(req.url ?? "/", base);
    if (url.pathname.startsWith("/api/link/")) {
      if (!link) return json(res, 404, { error: "NOT_FOUND" });
      return link(req, res, url);
    }
    if (url.pathname.startsWith("/api/mac/")) return mac(req, res, url);
    return browser(req, res, url);
  }
  const onRequest = (req: IncomingMessage, res: ServerResponse) => {
    handle(req, res).catch((error: unknown) => {
      if (res.headersSent) return void res.destroy();
      const api = ["/api/link/", "/api/mac/"].some((prefix) => (req.url ?? "").startsWith(prefix));
      if (error instanceof HubError)
        return api
          ? json(res, error.status, { error: error.code, message: error.message })
          : html(res, error.status, page.error(error.message));
      console.error(`Team hub request failed: ${error instanceof Error ? error.message : String(error)}`);
      return api ? json(res, 500, { error: "FAILED" }) : html(res, 500, page.error("허브 내부 오류입니다."));
    });
  };
  const server =
    c.listen.kind === "tls"
      ? createServer({ key: c.listen.tls.keyPem, cert: c.listen.tls.certPem, minVersion: "TLSv1.2" }, onRequest)
      : createHttpServer(onRequest);
  // Behind the OpenShift router: outlast its idle timeout (60 s) so a reused connection is never
  // closed under an in-flight request. The LAN (TLS) server keeps Node's defaults.
  if (c.listen.kind === "proxy") {
    server.keepAliveTimeout = 65_000;
    server.headersTimeout = 66_000;
  }
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(c.listen.port, c.listen.host, () => {
      const port = (server.address() as AddressInfo).port;
      if (c.listen.kind === "tls") {
        hosts = new Set(c.listen.names.map((n) => `${n}:${port}`));
        origins = new Set(c.listen.names.map((n) => `https://${n}:${port}`));
        base = `https://${c.listen.names[0]}:${port}`;
      } else {
        const pub = new URL(c.listen.publicUrl);
        hosts = new Set([pub.hostname, `${pub.hostname}:443`]);
        origins = new Set([pub.origin]);
        base = pub.origin;
      }
      try {
        if (c.installer) {
          const { officeCommit } = c.installer;
          const script = installScript({ hub: base, officeCommit });
          installer = () => script;
        } else installer = null;
      } catch (error) {
        // An origin the script cannot carry safely: refuse to start rather than fail on every request.
        server.close();
        return reject(error);
      }
      resolve({
        url: base,
        port,
        close: () =>
          new Promise<void>((done) => {
            server.close(() => done());
            server.closeAllConnections();
          }),
      });
    });
  });
}
