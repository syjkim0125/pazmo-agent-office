// Forwarding proxy for the browser scenarios of docs/stories/hub-setup-first.qa.md (docs/qa.md, router mode).
// Run: node qa/hub-setup-first-proxy.mjs <proxy port> <copy port>
// Listens on 127.0.0.1:<proxy port>, forwards every request to the router-mode copy on 127.0.0.1:<copy port>,
// sets Host: hub.example.test and, when the browser sent an Origin, replaces it with https://hub.example.test.
// Responses pass through unchanged.
import http from "node:http";

const [listenPort, copyPort] = process.argv.slice(2).map(Number);
if (!listenPort || !copyPort) {
  console.error("usage: node qa/hub-setup-first-proxy.mjs <proxy port> <copy port>");
  process.exit(2);
}
const server = http.createServer((req, res) => {
  const headers = { ...req.headers, host: "hub.example.test" };
  if (headers.origin !== undefined) headers.origin = "https://hub.example.test";
  const up = http.request({ host: "127.0.0.1", port: copyPort, method: req.method, path: req.url, headers }, (r) => {
    res.writeHead(r.statusCode ?? 502, r.headers);
    r.pipe(res);
  });
  up.on("error", (e) => {
    res.writeHead(502, { "content-type": "text/plain" });
    res.end(`proxy: ${e.message}`);
  });
  req.pipe(up);
});
server.listen(listenPort, "127.0.0.1", () => console.log(JSON.stringify({ proxy: `http://127.0.0.1:${listenPort}`, copy: copyPort })));
