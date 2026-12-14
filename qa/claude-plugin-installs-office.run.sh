#!/usr/bin/env bash
# Whole QA run for docs/stories/claude-plugin-installs-office.md, no model needed. Run: bash qa/claude-plugin-installs-office.run.sh [--serve]
# Needs an agent: none
# Needs a person: E2 and E5 (the QA Hub deployed from this branch: `oc login --web` and the QA Hub reachable from this
#   Mac, then a full install line with the pairing approved; a Mac already connected to that hub for E5).
# Runs on this Mac only, never on the person's own home: a fresh short test home (Colima's sockets need a short path) with
# the claude test token ~/.pazmo-probe/claude-token, the window stand-in scripts/qa-fake-terminal and its own Colima VM.
#   1. this branch's hub in its company-certificate mode on 127.0.0.1 (no install line): E4-not-a-hub, E4-not-apple-silicon
#   2. this branch's hub in router mode (public URL https://hub.example.test, Office commit HEAD, whose image is on no
#      registry) behind a TLS front with a test CA; the test home's .curlrc routes hub.example.test to it and trusts that
#      CA: E4-no-homebrew, E3 (the install line stops at a step in the window stand-in).
# On exit it deletes the test home's VM and folder. --serve: step 2 only, prints the test home and keeps it until stopped.
set -u
cd "$(git rev-parse --show-toplevel)" || exit 1
T=$(mktemp -d) || exit 1
QA_HOME=$(mktemp -d /tmp/pqc.XXXX) || exit 1
QA_NAME=pazmo-qa-cpi
APP_PID=""; FRONT_PID=""; PORTS=""
export PATH="/opt/homebrew/opt/node@24/bin:/opt/homebrew/bin:$PATH"
stop_app() {
  for p in $APP_PID $FRONT_PID; do pkill -P "$p" 2>/dev/null; kill "$p" 2>/dev/null; wait "$p" 2>/dev/null; done
  APP_PID=""; FRONT_PID=""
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
  port=$(free_port); front=$(free_port); PORTS="$PORTS $port $front"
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

if [ "${1:-}" = "--serve" ]; then
  router_hub || exit 2
  echo "Serving https://hub.example.test to the test home $QA_HOME (its .curlrc routes the name), Office commit ${COMMIT:0:7}"
  echo "Conversation: BASE_URL=https://hub.example.test QA_HOME=$QA_HOME bash qa/claude-plugin-installs-office.sh <check>"
  wait "$APP_PID"; exit 0
fi

if lan_hub; then
  BASE_URL="$LAN_URL" QA_HOME="$QA_HOME" QA_NAME="$QA_NAME" bash qa/claude-plugin-installs-office.sh E4-not-a-hub E4-not-apple-silicon || status=1
else status=2; fi
stop_app
if router_hub; then
  BASE_URL=https://hub.example.test QA_HOME="$QA_HOME" QA_NAME="$QA_NAME" bash qa/claude-plugin-installs-office.sh E4-no-homebrew E3 || status=1
else status=2; fi

cleanup; trap - EXIT
left=""
for p in $PORTS; do pid=$(lsof -ti "tcp:$p" 2>/dev/null | head -1); [ -n "$pid" ] && left="$left $pid $p"; done
echo "Left running: ${left:-none}"
exit $status
