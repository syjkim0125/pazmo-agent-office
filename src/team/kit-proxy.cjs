// The kit session's way out (hub-story-runs-on-kit D3): an HTTPS proxy that only tunnels CONNECT to the hosts it is
// given, on port 443 (an entry `host:port` allows that port instead, for tests). Plain HTTP requests are refused. It
// reads nothing of the tunnelled traffic. Run by src/team/kit-session.ts as `node -e <this> <allow JSON> <port>` in a
// container that sits on the kit's internal network and on a network that reaches out; prints `listening <port>`.
"use strict";
const net = require("node:net");
const http = require("node:http");

const allow = new Set(JSON.parse(process.argv[1] || "[]").map((h) => String(h).toLowerCase()));
const port = Number(process.argv[2] || 3128);
const HOST = /^([A-Za-z0-9](?:[A-Za-z0-9-]{0,62})(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,62}))*):(\d{1,5})$/;

const server = http.createServer((req, res) => {
  res.writeHead(403, { "content-type": "text/plain" });
  res.end("pazmo kit proxy: only HTTPS through CONNECT\n");
});
server.on("connect", (req, client, head) => {
  const m = HOST.exec(req.url || "");
  const host = m ? m[1].toLowerCase() : "";
  const to = m ? Number(m[2]) : 0;
  if (!m || !((to === 443 && allow.has(host)) || allow.has(`${host}:${to}`))) {
    process.stderr.write(`refused ${JSON.stringify(String(req.url || "").slice(0, 300))}\n`);
    client.end("HTTP/1.1 403 Forbidden\r\n\r\n");
    return;
  }
  const upstream = net.connect(to, host, () => {
    client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    if (head && head.length) upstream.write(head);
    upstream.pipe(client);
    client.pipe(upstream);
  });
  upstream.on("error", () => client.destroy());
  client.on("error", () => upstream.destroy());
});
server.on("clientError", (_error, socket) => socket.destroy());
server.listen(port, "0.0.0.0", () => process.stdout.write(`listening ${server.address().port}\n`));
