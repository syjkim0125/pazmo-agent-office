#!/usr/bin/env bash
set -u
# Whole QA run for docs/stories/claude-plugin-installs-office.md, no model needed. Run: bash qa/claude-plugin-installs-office.run.sh [--serve]
# Needs an agent: E1's three 복사 on /mac and E7's two 복사 on the invite link page copy their blocks (a browser click;
#   open the --serve browser addresses)
# Needs a person: E2 and E5 (the QA Hub deployed from this branch: `oc login --web` and the QA Hub reachable from this
#   Mac, then a full install line with the pairing approved; a Mac already connected to that hub for E5).
# Runs on this Mac only, never on the person's own home: a fresh short test home (Colima's sockets need a short path) with
# the claude test token ~/.pazmo-probe/claude-token, the window stand-in scripts/qa-fake-terminal and its own Colima VM.
#   1. this branch's hub in its company-certificate mode on 127.0.0.1 (no install line): E4-not-a-hub, E4-not-apple-silicon
#   2. this branch's hub in router mode (public URL https://hub.example.test, Office commit HEAD, whose image is on no
#      registry) behind a TLS front with a test CA; the test home's .curlrc routes hub.example.test to it and trusts that
#      CA: E1 (/mac as a test member before the setup check), E4-no-homebrew, E3 (the install line stops at a step in the
#      window stand-in), E7 (the admin makes an invite on the team page). Its test data: the first admin (exempt from the
#      setup check, so they can invite) invites the test member qa-member@example.test; random passwords, the member's
#      and the admin's sessions kept in the temp folder, never printed.
# On exit it deletes the test home's VM and folder. --serve: step 2 only, with two forwarding proxies that sign a browser
#   in as the test member and as the admin; prints the test home and the proxies' addresses and keeps them until stopped.
cd "$(git rev-parse --show-toplevel)" || exit 1
T=$(mktemp -d) || exit 1
QA_HOME=$(mktemp -d /tmp/pqc.XXXX) || exit 1
QA_NAME=pazmo-qa-cpi
APP_PID=""; FRONT_PID=""; PROXY_PID=""; HUB_PORT=""; PORTS=""
export PATH="/opt/homebrew/opt/node@24/bin:/opt/homebrew/bin:$PATH"
stop_app() {
  for p in $APP_PID $FRONT_PID $PROXY_PID; do pkill -P "$p" 2>/dev/null; kill "$p" 2>/dev/null; wait "$p" 2>/dev/null; done
  APP_PID=""; FRONT_PID=""; PROXY_PID=""""
}
cleanup() {
  stop_app
  pkill -f "$QA_HOME/" 2>/dev/null
  HOME="$QA_HOME" /opt/homebrew/bin/colima delete -f -p "$QA_NAME" >/dev/null 2>&1
  if HOME="$QA_HOME" /opt/homebrew/bin/colima list 2>/dev/null | grep -q "^$QA_NAME "; then echo "Left running: Colima VM $QA_NAME of $QA_HOME"; fi
  case "$QA_HOME" in /tmp/pqc.*) rm -rf "${QA_HOME:?}" ;; esac
  rm -rf "${T:?}"
}
trap cleanup EXIT
free_port() { node -e 'const s=require("net").createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})'; }
[ -s "$HOME/.pazmo-probe/claude-token" ] || { echo "FAIL setup: ~/.pazmo-probe/claude-token is missing (docs/qa.md)"; exit 2; }
[ "$(node -p 'process.versions.node.split(".")[0]')" = 24 ] || { echo "FAIL setup: Node 24 is not first on PATH"; exit 2; }
for f in colima docker; do [ -x "/opt/homebrew/bin/$f" ] || { echo "FAIL setup: Homebrew $f is missing"; exit 2; }; done
[ -d node_modules ] || npm ci >"$T/npm.log" 2>&1 || { echo "FAIL setup: npm ci"; tail -5 "$T/npm.log"; exit 2; }
COMMIT=$(git rev-parse HEAD)
status=0

# 1. The company-certificate hub (its own CA): it serves no install line.
lan_hub() {
  local port; port=$(free_port); PORTS="$PORTS $port"
  mkdir -p "$T/lan" || return 1
  node bin/pazmo-office.mjs hub --host 127.0.0.1 --port "$port" --data-dir "$T/lan" >"$T/lan.log" 2>&1 &
  APP_PID=$!
  for _ in $(seq 1 600); do [ "$(curl -sk -o /dev/null -w '%{http_code}' "https://127.0.0.1:$port/")" != 000 ] && break; sleep 1; done
  [ "$(curl -sk -o /dev/null -w '%{http_code}' "https://127.0.0.1:$port/")" != 000 ] || { echo "FAIL setup: company-certificate hub not ready"; tail -20 "$T/lan.log"; return 1; }
  LAN_URL="https://127.0.0.1:$port"
}

# 2. The router-mode hub with a TLS front for https://hub.example.test, reached from the test home only.
router_hub() {
  local port front
  port=$(free_port); front=$(free_port); PORTS="$PORTS $port $front"; HUB_PORT=$port
  mkdir -p "$T/hub" || return 1
  openssl req -x509 -newkey rsa:2048 -nodes -keyout "$T/ca.key" -out "$T/ca.pem" -days 2 -subj "/CN=pazmo QA test CA" \
    -addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,keyCertSign,cRLSign" >/dev/null 2>&1 &&
    openssl req -newkey rsa:2048 -nodes -keyout "$T/hub.key" -out "$T/hub.csr" -subj "/CN=hub.example.test" >/dev/null 2>&1 &&
    printf 'subjectAltName=DNS:hub.example.test\nextendedKeyUsage=serverAuth\nbasicConstraints=CA:FALSE\n' >"$T/hub.ext" &&
    openssl x509 -req -in "$T/hub.csr" -CA "$T/ca.pem" -CAkey "$T/ca.key" -CAcreateserial -out "$T/hub.pem" -days 2 \
      -extfile "$T/hub.ext" >/dev/null 2>&1 || { echo "FAIL setup: test certificate"; return 1; }
  cat /etc/ssl/cert.pem "$T/ca.pem" >"$QA_HOME/qa-ca-bundle.pem"
  printf 'connect-to = hub.example.test:443:127.0.0.1:%s\ncacert = %s\n' "$front" "$QA_HOME/qa-ca-bundle.pem" >"$QA_HOME/.curlrc"
  cat >"$T/front.mjs" <<'EOF'
import https from "node:https"; import http from "node:http"; import { readFileSync } from "node:fs";
const [port, target, key, cert] = process.argv.slice(2);
https.createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (req, res) => {
  const up = http.request({ host: "127.0.0.1", port: Number(target), method: req.method, path: req.url, headers: req.headers },
    (r) => { res.writeHead(r.statusCode ?? 502, r.headers); r.pipe(res); });
  up.on("error", () => { res.writeHead(502); res.end(); });
  req.pipe(up);
}).listen(Number(port), "127.0.0.1");
EOF
  PAZMO_HUB_PUBLIC_URL=https://hub.example.test PAZMO_HUB_LISTEN="127.0.0.1:$port" PAZMO_HUB_DATA_DIR="$T/hub" \
    PAZMO_OFFICE_COMMIT="$COMMIT" node bin/pazmo-hub.mjs >"$T/hub.log" 2>&1 &
  APP_PID=$!
  node "$T/front.mjs" "$front" "$port" "$T/hub.key" "$T/hub.pem" >"$T/front.log" 2>&1 &
  FRONT_PID=$!
  for _ in $(seq 1 600); do HOME="$QA_HOME" curl -fsS -o /dev/null https://hub.example.test/install.sh 2>/dev/null && break; sleep 1; done
  [ "$(HOME="$QA_HOME" curl -fsS https://hub.example.test/install.sh 2>/dev/null | sed -n 1p)" = "#!/bin/sh" ] ||
    { echo "FAIL setup: router-mode hub not ready behind its TLS front"; tail -20 "$T/hub.log" "$T/front.log"; return 1; }
}

# The test member before the setup check (E1), through the router-mode hub's own routes: the first admin accepts their
# invite and exempts themself on /mac (so /members opens), invites qa-member@example.test, who accepts. Writes the
# member's session to $T/member.session and the admin's to $T/admin.session (mode 600).
member_session() {
  head -1 "$T/hub.log" >"$T/first.json"
  cat >"$T/member.mjs" <<'EOF'
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const [root, via, first, out, adminOut] = process.argv.slice(2);
const c = await import(join(root, "scripts/qa-hub-client.mjs"));
const t = c.hubTarget({ hub: "https://hub.example.test", via });
const csrfOf = (html) => /name="csrf" value="([^"]+)"/.exec(html)?.[1] ?? c.refuse("no csrf on the page");
const sessionOf = (a) => [a.headers["set-cookie"] ?? []].flat().map((l) => /^pazmo_hub=([^;]+)/.exec(l)?.[1]).find(Boolean);
const accept = async (link, email) => {
  const token = /\/invite\/([A-Za-z0-9_-]{43})/.exec(link)?.[1] ?? c.refuse("no invite link");
  const password = randomBytes(18).toString("base64url");
  const a = await c.hubRequest(t, "POST", `/invite/${token}`, { body: new URLSearchParams({ email, password, password2: password, label: "QA" }) });
  return sessionOf(a) ?? c.refuse(`the invite of ${email} was not accepted (${a.status})`);
};
await c.runFixture(async () => {
  const admin = await accept(JSON.parse(readFileSync(first, "utf8")).adminInvite, "qa-admin@example.test");
  writeFileSync(adminOut, admin, { mode: 0o600 });
  const mac = await c.hubRequest(t, "GET", "/mac", { cookie: admin });
  await c.hubRequest(t, "POST", "/mac/exempt", { cookie: admin, body: new URLSearchParams({ csrf: csrfOf(mac.text) }) });
  const members = await c.hubRequest(t, "GET", "/members", { cookie: admin });
  if (members.status !== 200) c.refuse(`the admin cannot open /members (${members.status})`);
  const made = await c.hubRequest(t, "POST", "/invites", { cookie: admin, body: new URLSearchParams({ csrf: csrfOf(members.text), name: "QA 팀원", email: "qa-member@example.test" }) });
  writeFileSync(out, await accept(made.text, "qa-member@example.test"), { mode: 0o600 });
});
EOF
  node "$T/member.mjs" "$PWD" "http://127.0.0.1:$HUB_PORT" "$T/first.json" "$T/member.session" "$T/admin.session" \
    >"$T/member.log" 2>&1
  tail -1 "$T/member.log" | grep -q 'RESULT: OK' || { echo "FAIL setup: test member: $(tail -1 "$T/member.log")"; return 1; }
}

# browser_proxy <session file> <name>: a forwarding proxy for a browser (docs/qa.md "Browser access to a router-mode
# Hub") that also sends that session (the test member's or the admin's), so a browser opens the hub as them without a
# password. Sets PROXY_URL.
browser_proxy() {
  local pf="$T/proxy-$2.port"
  node -e '
const http=require("http"),fs=require("fs");const [port,sess,pf]=process.argv.slice(1);const cookie="pazmo_hub="+fs.readFileSync(sess,"utf8").trim();
const s=http.createServer((q,r)=>{const h={...q.headers,host:"hub.example.test",cookie};if(q.headers.origin)h.origin="https://hub.example.test";
const o=http.request({host:"127.0.0.1",port,path:q.url,method:q.method,headers:h},(u)=>{const hs={...u.headers};delete hs["set-cookie"];r.writeHead(u.statusCode,hs);u.pipe(r)});
o.on("error",()=>{r.writeHead(502);r.end()});q.pipe(o)});s.listen(0,"127.0.0.1",()=>fs.writeFileSync(pf,String(s.address().port)));
process.on("SIGTERM",()=>process.exit(0));' "$HUB_PORT" "$1" "$pf" &
  PROXY_PID="$PROXY_PID $!"
  for _ in $(seq 1 20); do [ -s "$pf" ] && break; sleep 0.5; done
  [ -s "$pf" ] || { echo "FAIL setup: browser proxy"; return 1; }
  PROXY_URL="http://127.0.0.1:$(cat "$pf")"; PORTS="$PORTS $(cat "$pf")"
}

if [ "${1:-}" = "--serve" ]; then
  router_hub || exit 2
  member_session || exit 2
  browser_proxy "$T/member.session" member || exit 2
  MEMBER_URL=$PROXY_URL
  browser_proxy "$T/admin.session" admin || exit 2
  echo "Serving https://hub.example.test to the test home $QA_HOME (its .curlrc routes the name), Office commit ${COMMIT:0:7}"
  echo "Conversation: BASE_URL=https://hub.example.test QA_HOME=$QA_HOME bash qa/claude-plugin-installs-office.sh <check>"
  echo "E1: BASE_URL=https://hub.example.test QA_HOME=$QA_HOME QA_SESSION=$T/member.session bash qa/claude-plugin-installs-office.sh E1"
  echo "E7: BASE_URL=https://hub.example.test QA_HOME=$QA_HOME QA_ADMIN_SESSION=$T/admin.session bash qa/claude-plugin-installs-office.sh E7"
  echo "Browser as the test member qa-member@example.test (before the setup check): $MEMBER_URL/mac"
  echo "Browser as the admin qa-admin@example.test (exempt from the setup check; invites on the team page): $PROXY_URL/members"
  wait "$APP_PID"; exit 0
fi

if lan_hub; then
  BASE_URL="$LAN_URL" QA_HOME="$QA_HOME" QA_NAME="$QA_NAME" bash qa/claude-plugin-installs-office.sh E4-not-a-hub E4-not-apple-silicon || status=1
else status=2; fi
stop_app
if router_hub && member_session; then
  BASE_URL=https://hub.example.test QA_HOME="$QA_HOME" QA_NAME="$QA_NAME" QA_SESSION="$T/member.session" \
    QA_ADMIN_SESSION="$T/admin.session" bash qa/claude-plugin-installs-office.sh E1 E7 E4-no-homebrew E3 || status=1
else status=2; fi

cleanup; trap - EXIT
left=""
for p in $PORTS; do pid=$(lsof -ti "tcp:$p" 2>/dev/null | head -1); [ -n "$pid" ] && left="$left $pid $p"; done
echo "Left running: ${left:-none}"
exit $status
