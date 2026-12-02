#!/usr/bin/env node
// QA helper for qa/office-in-container.sh (Q17): a read-only forwarding proxy in front of the QA Hub that sends a test
// member's session cookie, so the pinned axe CLI (which opens a URL without any session) scans the page that member sees.
// Usage: node --use-system-ca qa/office-in-container-proxy.mjs <QA Hub base URL> <cookie jar (curl format)> <port file>
// It listens on a free 127.0.0.1 port, writes the port to <port file> and stops on SIGTERM. GET and HEAD pass through;
// with --allow-post a POST is forwarded too, its Origin set to the Hub's own (the browser steps of Q15).
import { createServer } from "node:http";
import { request } from "node:https";
import { readFileSync, writeFileSync } from "node:fs";

const args = process.argv.slice(2);
const allowPost = args.includes("--allow-post");
const [base, jar, portFile] = args.filter((a) => a !== "--allow-post");
if (!base || !jar || !portFile) { console.error("usage: <base URL> <cookie jar> <port file>"); process.exit(2); }
const upstream = new URL(base);
const cookie = readFileSync(jar, "utf8").split("\n")
  .map((l) => l.replace(/^#HttpOnly_/, ""))
  .filter((l) => l && !l.startsWith("#"))
  .map((l) => l.split("\t"))
  .filter((f) => f.length >= 7)
  .map((f) => `${f[5]}=${f[6]}`).join("; ");

const server = createServer((req, res) => {
  const post = req.method === "POST" && allowPost;
  if (req.method !== "GET" && req.method !== "HEAD" && !post) { res.writeHead(405).end(); return; }
  const headers = { cookie, accept: req.headers.accept || "*/*", "user-agent": "qa-proxy" };
  if (post) { headers.origin = upstream.origin; if (req.headers["content-type"]) headers["content-type"] = req.headers["content-type"]; }
  const out = request({ host: upstream.hostname, port: upstream.port || 443, path: req.url, method: req.method, headers }, (up) => {
    res.writeHead(up.statusCode || 502, up.headers);
    up.pipe(res);
  });
  out.on("error", () => { res.writeHead(502).end(); });
  if (post) req.pipe(out); else out.end();
});
server.listen(0, "127.0.0.1", () => writeFileSync(portFile, String(server.address().port)));
process.on("SIGTERM", () => server.close(() => process.exit(0)));
