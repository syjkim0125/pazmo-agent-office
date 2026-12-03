// Shared by the office-in-container QA fixtures (scripts/qa-earlier-office.mjs, scripts/qa-hub-data.mjs): a small
// client for a team Hub as a member's browser and a Mac reach it. Not a fixture itself; it prints nothing.
//
// A Hub is named by its public origin (--hub https://<QA hub>). A local router-mode Hub copy (docs/qa.md) listens on
// plain HTTP and expects its own Host: --via http://127.0.0.1:<port> sends every request there with the Hub's Host,
// and every POST carries the Hub's Origin, as docs/qa.md says for scripts. Secrets (passwords, session cookies, Mac
// and link tokens) are read from files or the Hub's answers and never printed, put in a URL or passed as an argument.
import { readFileSync, statSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { getCACertificates } from "node:tls";

export const MAC_PROTOCOL = "4";
export const STORY_PROTOCOL = "3";
const COOKIE = "pazmo_hub";
const SECRET = /^[A-Za-z0-9_-]{43}$/;

/** A refusal the fixture prints as its result line. */
export class FixtureError extends Error {}
export const refuse = (message) => {
  throw new FixtureError(message);
};

/**
 * `--name value` options and bare words. `flags` are the options that take no value; repeatable ones collect arrays.
 * An unknown option is refused, so a typo never runs with a default.
 */
export function parseArgs(argv, { values = [], flags = [], repeat = [] }) {
  const options = {};
  const words = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith("--")) {
      words.push(arg);
      continue;
    }
    const name = arg.slice(2);
    if (flags.includes(name)) {
      options[name] = true;
      continue;
    }
    if (!values.includes(name) && !repeat.includes(name)) refuse(`unknown option ${arg}`);
    const value = argv[i + 1];
    if (value === undefined || value.startsWith("--")) refuse(`${arg} needs a value`);
    i += 1;
    if (repeat.includes(name)) (options[name] ??= []).push(value);
    else if (name in options) refuse(`${arg} is given twice`);
    else options[name] = value;
  }
  return { options, words };
}

/** One line of a secret file (a password, a session cookie, a token), which only this user may read. */
export function readSecretFile(path, what) {
  let text;
  try {
    if ((statSync(path).mode & 0o077) !== 0) refuse(`${what} file ${path} can be read by others: chmod 600 it first`);
    text = readFileSync(path, "utf8");
  } catch (error) {
    if (error instanceof FixtureError) throw error;
    return refuse(`${what} file ${path} cannot be read`);
  }
  const lines = text.split("\n").filter((line) => line.trim() !== "");
  if (lines.length !== 1) refuse(`${what} file ${path} must hold exactly one line`);
  return lines[0].trim();
}

/** The Hub's origin, checked: https, a host and at most a port, nothing else. */
export function hubOrigin(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return refuse(`--hub ${value} is not an address`);
  }
  if (url.protocol !== "https:" || url.href !== `${url.origin}/`)
    refuse(`--hub must be the Hub's https origin, such as https://hub.example.test (got ${value})`);
  return url.origin;
}

/** The Hub as the fixture reaches it: directly, or through --via (a local copy on plain HTTP on this Mac). */
export function hubTarget({ hub, via }) {
  const origin = hubOrigin(hub);
  let connect = new URL(origin);
  if (via !== undefined) {
    connect = new URL(via);
    if (connect.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(connect.hostname) || connect.href !== `${connect.origin}/`)
      refuse(`--via must be http://127.0.0.1:<port> of a local Hub copy (got ${via})`);
  }
  // The Hub's certificate is checked against Node's roots and this Mac's keychain (a company proxy's certificate).
  const ca = [...new Set([...getCACertificates("default"), ...getCACertificates("system")])];
  return { origin, host: new URL(origin).host, connect, ca };
}

/** One request. `body` is an object (JSON) or a URLSearchParams (a form). Answers { status, headers, text, json }. */
export function hubRequest(t, method, path, { body, headers = {}, cookie, token, protocol, timeoutMs = 30000 } = {}) {
  const url = new URL(path, t.connect);
  const send = url.protocol === "https:" ? httpsRequest : httpRequest;
  const head = { host: t.host, accept: "application/json, text/html", ...headers };
  if (method === "POST") head.origin = t.origin;
  if (cookie) head.cookie = `${COOKIE}=${cookie}`;
  if (token) head.authorization = `Bearer ${token}`;
  if (protocol) head["x-pazmo-hub-protocol"] = protocol;
  let payload;
  if (body instanceof URLSearchParams) {
    payload = Buffer.from(body.toString());
    head["content-type"] = "application/x-www-form-urlencoded";
  } else if (body !== undefined) {
    payload = Buffer.from(JSON.stringify(body));
    head["content-type"] = "application/json";
  }
  if (payload) head["content-length"] = String(payload.length);
  return new Promise((resolve, reject) => {
    const req = send(
      url,
      { method, headers: head, ...(url.protocol === "https:" ? { ca: t.ca, servername: url.hostname } : {}), timeout: timeoutMs },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {
            // An HTML page or an empty answer.
          }
          resolve({ status: res.statusCode ?? 0, headers: res.headers, text, json });
        });
      },
    );
    req.on("timeout", () => req.destroy(new Error(`no answer from the Hub within ${timeoutMs / 1000} s`)));
    req.on("error", (error) => reject(new FixtureError(`${method} ${path} did not reach the Hub: ${error.message}`)));
    if (payload) req.write(payload);
    req.end();
  });
}

/** What an API refusal says, without echoing anything but its code and message. */
export const apiReason = (answer) =>
  answer.json && typeof answer.json === "object"
    ? `${answer.status} ${answer.json.error ?? ""} ${answer.json.message ?? ""}`.trim()
    : `HTTP ${answer.status}`;

function sessionOf(answer) {
  const cookies = [answer.headers["set-cookie"] ?? []].flat();
  for (const line of cookies) {
    const m = new RegExp(`^${COOKIE}=([^;]+)`).exec(line);
    if (m && m[1]) return m[1];
  }
  return null;
}

/**
 * A member's browser session: from --session-file (the pazmo_hub cookie's value), from accepting --invite (the link an
 * admin made, with --email and --password-file), or from signing in with --email and --password-file.
 */
export async function signIn(t, o) {
  if (o["session-file"]) {
    if (o.invite || o.email || o["password-file"]) refuse("--session-file goes alone, without --invite, --email or --password-file");
    const session = readSecretFile(o["session-file"], "session");
    const answer = await hubRequest(t, "GET", "/account", { cookie: session });
    if (answer.status !== 200) refuse(`the session in ${o["session-file"]} is not signed in to ${t.origin} (GET /account answered ${answer.status})`);
    return session;
  }
  if (!o.email || !o["password-file"]) refuse("sign in with --email and --password-file, --invite <link> with both, or --session-file");
  const password = readSecretFile(o["password-file"], "password");
  if (o.invite) {
    const m = /\/invite\/([A-Za-z0-9_-]{43})$/.exec(o.invite);
    if (!m) refuse("--invite must be an invite or password-reset link ending in /invite/<43 characters>");
    const form = new URLSearchParams({ email: o.email, password, password2: password, label: "QA fixture" });
    const answer = await hubRequest(t, "POST", `/invite/${m[1]}`, { body: form });
    const session = sessionOf(answer);
    if (!session) refuse(`the invite was not accepted (HTTP ${answer.status}); an invite works once, then sign in with --email and --password-file`);
    return session;
  }
  const answer = await hubRequest(t, "POST", "/login", { body: new URLSearchParams({ email: o.email, password }) });
  const session = sessionOf(answer);
  if (!session) refuse(`signing in as ${o.email} failed (HTTP ${answer.status})`);
  return session;
}

/**
 * Pairs a new Mac for the signed-in member through the Hub's Mac API (docs/qa.md): start, the member's allow on
 * /mac/approve, token. The Hub retires the member's earlier Mac. Answers the Mac link as Office keeps it
 * (mac-link.json, version 1) and the member's name.
 */
export async function pairMac(t, session, name) {
  const started = await hubRequest(t, "POST", "/api/mac/start", { body: { name }, protocol: MAC_PROTOCOL });
  if (started.status !== 200 || !started.json || !SECRET.test(started.json.deviceCode ?? ""))
    refuse(`POST /api/mac/start: ${apiReason(started)}`);
  const { deviceCode, userCode } = started.json;
  const page = await hubRequest(t, "GET", `/mac/approve?code=${encodeURIComponent(userCode)}`, { cookie: session });
  const csrf = /name="csrf" value="([^"]+)"/.exec(page.text)?.[1];
  if (page.status !== 200 || !csrf) refuse(`GET /mac/approve answered ${page.status} without its allow form`);
  const allowed = await hubRequest(t, "POST", "/mac/approve", { cookie: session, body: new URLSearchParams({ code: userCode, csrf }) });
  if (allowed.status !== 302 && allowed.status !== 303) refuse(`POST /mac/approve answered ${allowed.status}`);
  const poll = await hubRequest(t, "POST", "/api/mac/token", { body: { deviceCode }, protocol: MAC_PROTOCOL });
  const got = poll.json ?? {};
  if (poll.status !== 200 || got.state !== "approved" || !SECRET.test(got.macToken ?? ""))
    refuse(`POST /api/mac/token: ${got.state ? `state ${got.state}` : apiReason(poll)}`);
  return {
    version: 1,
    hub: t.origin,
    macId: got.macId,
    macToken: got.macToken,
    memberId: got.member.id,
    memberName: got.member.name,
    name,
  };
}

/** A call of a paired Mac (Bearer Mac token). */
export async function macCall(t, macToken, method, path, body) {
  const answer = await hubRequest(t, method, path, { token: macToken, protocol: MAC_PROTOCOL, body });
  if (answer.status !== 200 || !answer.json) refuse(`${method} ${path}: ${apiReason(answer)}`);
  return answer.json;
}

/** A call of an Office's repo link (Bearer link token) on the team Story routes. */
export async function storyCall(t, linkToken, method, path, body) {
  const answer = await hubRequest(t, method, path, { token: linkToken, protocol: STORY_PROTOCOL, body });
  if (answer.status !== 200 || !answer.json) refuse(`${method} ${path}: ${apiReason(answer)}`);
  return answer.json;
}

/** The result block every fixture ends with: one `key: value` line each, then OK or FAILED. */
export function report(lines) {
  for (const [key, value] of lines) console.log(`${key}: ${value}`);
}

/** Runs a fixture's main, printing `RESULT: OK` or `RESULT: FAILED — <reason>` last, and exits 0 or 1. */
export async function runFixture(main) {
  try {
    await main();
    console.log("RESULT: OK");
  } catch (error) {
    const reason = error instanceof FixtureError ? error.message : error instanceof Error ? (error.stack ?? error.message) : String(error);
    console.log(`RESULT: FAILED — ${reason}`);
    process.exitCode = 1;
  }
}
