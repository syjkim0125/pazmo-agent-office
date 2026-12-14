#!/usr/bin/env bash
set -u
# Whole QA run for docs/stories/claude-plugin-installs-office.md, no model needed. Run: bash qa/claude-plugin-installs-office.run.sh [--serve]
# Needs an agent: E1's three 복사 on /mac and E7's two 복사 on the invite link page copy their blocks (a browser click;
#   open the --serve browser addresses)
# Needs a person: E2 and E5 (the QA Hub deployed from this branch: `oc login --web` and the QA Hub reachable from this
#   Mac, then a full install line with the pairing approved; a Mac already connected to that hub for E5).
# --qa-hub: E8 instead, on the QA Hub (docs/qa.md "QA Hub (office-in-container)"). Needs `oc login --web` done by the
#   person; ~/.pazmo-probe/{qa-hub-url,claude-token,gh-token,corp-ca.pem}; QA_SECRETS (default ~/.pazmo-probe/qa-secrets)
#   with m2.pw (or member2.pw), mode 600, of the QA Hub's test member QA_MEMBER (default qa-member2@example.test), who
#   allows the test Mac. It deploys this commit as the QA Hub (QA_DEPLOY=0 skips that) and announces it as the Office
#   commit (the earlier value is put back at the end; the Hub's code stays this commit), builds the test images in the
#   test home's VM, then runs E8-plugin, E8-guides-used, E8-no-plugin and E8-earlier-guides one after another in that
#   home: the plugin installed from this checkout's marketplace, E2's install through Claude (the window stand-in) with
#   the member allowing the Mac, the plugin removed and the install line run again, then the plugin installed again
#   after the person changed a guide. The test Mac stays on the hub as the member's (offline once its VM is deleted).
#   About 40 minutes; real claude calls: six conversations and the runner check of each Office start.
# --qa-hub <check>...: those checks instead of E8's, on the same QA Hub and test home, one after another. E9 and E6:
#   bash qa/claude-plugin-installs-office.run.sh --qa-hub E8-plugin E9-status E6-apart E9-restart E6-unasked \
#     E9-disconnect E6-no-plugin E6-secrets
#   (E8-plugin makes their starting state: the plugin installed and E2's install through Claude; E9-disconnect ends the
#   test Mac's connection, so the test Mac is not left on the hub. About 50 minutes; real claude calls: twelve
#   conversations and the runner check of each Office start.)
#   E2, E5 and U4 the same way, after E8-plugin (E2 reads the install E8-plugin made through Claude; E5 asks again on that
#   connected Mac; U4 looks where the tokens are). The whole plan in one test home, about 90 minutes:
#   bash qa/claude-plugin-installs-office.run.sh --qa-hub E8-plugin E2 E5 U4 E8-guides-used E9-status E6-apart \
#     E9-restart E6-unasked E6-no-plugin E8-earlier-guides E9-disconnect E6-secrets
# Runs on this Mac only, never on the person's own home: a fresh short test home (Colima's sockets need a short path) with
# the claude test token ~/.pazmo-probe/claude-token, the window stand-in scripts/qa-fake-terminal and its own Colima VM.
#   1. this branch's hub in its company-certificate mode on 127.0.0.1 (no install line): E4-not-a-hub, E4-not-apple-silicon
#   2. this branch's hub in router mode (public URL https://hub.example.test, Office commit HEAD, whose image is on no
#      registry) behind a TLS front with a test CA; the test home's .curlrc routes hub.example.test to it and trusts that
#      CA: E1 (/mac as a test member before the setup check), E7 (the admin makes an invite on the team page), U1-U3 (the
#      plan's Unchanged /mac, invite flow and setup rows), A11y ([quality: a11y-scan] of /mac through the member's
#      forwarding proxy), E4-no-homebrew, E3 (the install line stops at a step in the window stand-in). Its test data: the first admin (exempt from the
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
HB=""; HUB_ORIG=""
# The QA Hub announces again the Office commit it announced before --qa-hub.
hub_commit() { oc set env deploy/pazmo-hub-qa "PAZMO_OFFICE_COMMIT=$1" >/dev/null && oc rollout status deploy/pazmo-hub-qa --timeout=300s >/dev/null
  for _ in $(seq 1 150); do curl -s -o /dev/null -w '%{http_code}' "$HB/" | grep -qE '200|302|401' && return 0; sleep 2; done; return 1; }
cleanup() {
  stop_app
  if [ -n "$HUB_ORIG" ]; then hub_commit "$HUB_ORIG" || echo "Left: the QA Hub announces ${COMMIT:0:7}, not ${HUB_ORIG:0:7}"; HUB_ORIG=""; fi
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

# E8 on the QA Hub (--qa-hub, above).
qa_hub_run() {
  local probe="$HOME/.pazmo-probe" secrets="${QA_SECRETS:-$HOME/.pazmo-probe/qa-secrets}" member="${QA_MEMBER:-qa-member2@example.test}" pw f
  local -a checks=("$@")
  [ ${#checks[@]} -gt 0 ] || checks=(E8-plugin E8-guides-used E8-no-plugin E8-earlier-guides)
  for f in qa-hub-url claude-token gh-token corp-ca.pem; do [ -s "$probe/$f" ] || { echo "Not run: $probe/$f is missing (docs/qa.md)"; return 2; }; done
  pw="$secrets/m2.pw"; [ -s "$pw" ] || pw="$secrets/member2.pw"
  [ -s "$pw" ] || { echo "Not run: $secrets needs m2.pw (docs/qa.md: recover-admin and a password-reset link when it is gone)"; return 2; }
  oc whoami >/dev/null 2>&1 || { echo "Not run: needs a person: oc login --web"; return 2; }
  HB=$(tr -d '\n' <"$probe/qa-hub-url")
  mkdir -p "$T/qa-hub" || return 2
  if [ "${QA_DEPLOY:-1}" = 1 ]; then
    echo "== $(date '+%T') QA Hub: deploy this commit ${COMMIT:0:7}"
    npm run -s hub:bundle >"$T/qa-hub/bundle.log" 2>&1 && oc start-build pazmo-hub-qa --from-dir dist/hub-bundle --follow >"$T/qa-hub/build.log" 2>&1 \
      || { echo "Not run: QA Hub build: $(tail -1 "$T/qa-hub/build.log" 2>/dev/null)"; return 2; }
  fi
  HUB_ORIG=$(oc get deploy pazmo-hub-qa -o jsonpath='{.spec.template.spec.containers[0].env[?(@.name=="PAZMO_OFFICE_COMMIT")].value}')
  [ "$HUB_ORIG" = "$COMMIT" ] && HUB_ORIG=""
  echo "== $(date '+%T') QA Hub: announce this commit ${COMMIT:0:7} as the Office commit"
  oc set env deploy/pazmo-hub-qa "PAZMO_OFFICE_COMMIT=$COMMIT" >/dev/null; oc rollout restart deploy/pazmo-hub-qa >/dev/null 2>&1
  oc rollout status deploy/pazmo-hub-qa --timeout=300s >/dev/null
  for _ in $(seq 1 150); do curl -s -o /dev/null -w '%{http_code}' "$HB/" | grep -qE '200|302|401' && break; sleep 2; done
  [ "$(curl -fsS "$HB/install.sh" 2>/dev/null | grep -c 'pazmo-office@pazmo-agent-office')" -gt 0 ] ||
    { echo "Not run: the QA Hub's install line is not this commit's (no plugin look in it)"; return 2; }
  curl -sS -c "$T/qa-hub/m.jar" -b "$T/qa-hub/m.jar" -o /dev/null -H "Origin: $HB" --data-urlencode "email=$member" \
    --data-urlencode "password@-" "$HB/login" < <(tr -d '\n' <"$pw")
  [ "$(curl -sS -b "$T/qa-hub/m.jar" -o /dev/null -w '%{http_code}' "$HB/account")" = 200 ] ||
    { echo "Not run: $member cannot sign in to the QA Hub (the admin mints a password-reset link, docs/qa.md)"; return 2; }
  echo "== $(date '+%T') test home $QA_HOME: its VM and the test images"
  for f in user.name user.email; do v=$(cd / && git config --get "$f" 2>/dev/null) && [ -n "$v" ] && HOME="$QA_HOME" git config --global -- "$f" "$v"; done
  node scripts/qa-office-images.mjs --home "$QA_HOME" --name "$QA_NAME" --ca "$probe/corp-ca.pem" >"$T/qa-hub/images.log" 2>&1
  tail -1 "$T/qa-hub/images.log" | grep -q 'RESULT: OK' || { echo "Not run: test images: $(tail -1 "$T/qa-hub/images.log")"; return 2; }
  echo "== $(date '+%T') ${checks[*]} in $QA_HOME"
  BASE_URL="$HB" QA_HOME="$QA_HOME" QA_NAME="$QA_NAME" QA_JAR="$T/qa-hub/m.jar" QA_LOGS="${QA_KEEP_LOGS:-$QA_HOME/qa-logs}" \
    QA_SECRET_FILES="$probe/claude-token:$probe/gh-token:$pw" \
    bash qa/claude-plugin-installs-office.sh "${checks[@]}" 2>&1 |
    sed -e "s#$HB#<QA 허브>#g" -e "s#${HB#https://}#<QA 허브>#g"
  return "${PIPESTATUS[0]}"
}
if [ "${1:-}" = "--qa-hub" ]; then
  shift
  qa_hub_run "$@"; status=$?
  cleanup; trap - EXIT
  echo "Left running: none"
  exit $status
fi

if lan_hub; then
  BASE_URL="$LAN_URL" QA_HOME="$QA_HOME" QA_NAME="$QA_NAME" bash qa/claude-plugin-installs-office.sh E4-not-a-hub E4-not-apple-silicon || status=1
else status=2; fi
stop_app
if router_hub && member_session && browser_proxy "$T/member.session" member; then
  BASE_URL=https://hub.example.test QA_HOME="$QA_HOME" QA_NAME="$QA_NAME" QA_SESSION="$T/member.session" \
    QA_ADMIN_SESSION="$T/admin.session" QA_MEMBER_URL="$PROXY_URL" \
    bash qa/claude-plugin-installs-office.sh E1 E7 U1 U2 U3 A11y E4-no-homebrew E3 || status=1
else status=2; fi

cleanup; trap - EXIT
left=""
for p in $PORTS; do pid=$(lsof -ti "tcp:$p" 2>/dev/null | head -1); [ -n "$pid" ] && left="$left $pid $p"; done
echo "Left running: ${left:-none}"
exit $status
