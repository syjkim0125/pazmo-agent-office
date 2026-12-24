#!/usr/bin/env bash
set -u
# Whole QA run for docs/stories/mac-page-one-way.md, no model needed. Run: bash qa/mac-page-one-way.run.sh [--serve | --e5]
# Needs an agent: E8's and E9's [복사] (the clipboard in a browser), the page's live refresh with the folds, quality:
#   keyboard and quality: narrow (a browser on the addresses --serve prints)
# Needs a model: E5 and E7's conversations, with --e5 (the claude test token ~/.pazmo-probe/claude-token, docs/qa.md;
#   three conversations, about 12 messages)
# Needs a person: the screen reader row (at the final review), and E5 on a real Mac with the real install line.
#
#   1. This branch's hub with its own CA (no install line): the Unchanged words of its /mac.
#   2. This branch's hub in router mode (https://hub.example.test, docs/qa.md) on an empty data folder. Test members, each
#      with their own state of /mac, made through the hub's own routes and Mac API:
#        none     no Mac (E1, E8)                       pending  allowed a Mac that has not taken its answer (E2)
#        expired  the same, but its code is over        fresh    paired, its Office not heard from yet (E2, E4 확인 중)
#        half     paired, claude login missing (E2)     done     the setup check passed (E3)
#        again    done, and a second Mac just allowed   locked   its Office takes no work (E4)
#        gone     its Office was heard from, then nothing for over 180 s (E4)
#      Then `fresh` is moved to 14 minutes after its pairing (still 확인 중) and to over 15 (off; E4, H2), and the first Mac
#      of `again` goes off while its new one is allowed (E2). Neither 180 s nor 15 minutes is waited for: the code of
#      `expired` is ended and the Macs' times are moved back in the test hub's database. The hub takes ten new Macs in
#      ten minutes from one address, and these with E5's make ten: reuse a member rather than pair another Mac.
#   3. A throwaway HOME where the plugin commands of the prompt in docs/INSTALL-WITH-CLAUDE.md run for real (from
#      GitHub), and the plugin's launcher with scripts/qa-fake-terminal. The hub's real install line is never run: a TLS
#      front (its own test CA, reached through that HOME's .curlrc) answers https://hub.example.test/install.sh with a
#      stand-in, which pairs a test Mac with the test hub, puts a stand-in ~/.pazmo/bin/pazmo-office in that HOME
#      (this repository's own `mac status` and `tracker` code, asking the test hub) and writes the install's record.
# --serve: step 2 only; prints one signed-in address per member and keeps the hub up (Ctrl-C ends it).
cd "$(git rev-parse --show-toplevel)" || exit 1
ROOT=$(pwd)
T=$(mktemp -d) || exit 1
T=$(cd "$T" && pwd -P) || exit 1
APP_PID=""; FRONT_PID=""; PROXY_PID=""; BEAT_PID=""; PORTS=""
stop_app() {
  local p
  for p in $BEAT_PID $PROXY_PID $FRONT_PID $APP_PID; do pkill -P "$p" 2>/dev/null; kill "$p" 2>/dev/null; wait "$p" 2>/dev/null; done
  APP_PID=""; FRONT_PID=""; PROXY_PID=""; BEAT_PID=""
}
cleanup() { stop_app; rm -rf "${T:?}"; }
trap cleanup EXIT
export PATH="$HOME/.nvm/versions/node/v24.19.0/bin:/opt/homebrew/opt/node@24/bin:$PATH"
[ "$(node -p 'process.versions.node.split(".")[0]')" = 24 ] || { echo "FAIL setup: Node 24 is not first on PATH"; exit 2; }
[ -d node_modules ] || npm ci >"$T/npm.log" 2>&1 || { echo "FAIL setup: npm ci"; tail -5 "$T/npm.log"; exit 2; }
free_port() { node -e 'const s=require("net").createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})'; }
QA_HOME="$T/home"
export QA_STATE="$T/state" QA_HOME
mkdir -p "$T/hub" "$T/lan" "$QA_STATE" "$QA_HOME/tmp" "$QA_HOME/work" || exit 1
chmod 700 "$QA_STATE"
status=0

router_hub() {
  PORT="${PORT:-$(free_port)}"; PORTS="$PORTS $PORT"
  PAZMO_HUB_PUBLIC_URL=https://hub.example.test PAZMO_HUB_LISTEN="127.0.0.1:$PORT" PAZMO_HUB_DATA_DIR="$T/hub" \
    PAZMO_OFFICE_COMMIT="$(git rev-parse HEAD)" node bin/pazmo-hub.mjs >"$T/hub.log" 2>&1 &
  APP_PID=$!
  export BASE_URL="http://127.0.0.1:$PORT"
  for _ in $(seq 1 600); do curl -s -o /dev/null -H "Host: hub.example.test" "$BASE_URL/" && break; sleep 1; done
  curl -s -o /dev/null -H "Host: hub.example.test" "$BASE_URL/" || { echo "FAIL setup: hub not ready"; tail -20 "$T/hub.log"; exit 2; }
  head -1 "$T/hub.log" >"$QA_STATE/first.json"
}

cat >"$T/fixture.mjs" <<'JS'
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
const [root, via, dir, command, ...args] = process.argv.slice(2);
const c = await import(join(root, "scripts/qa-hub-client.mjs"));
const t = c.hubTarget({ hub: "https://hub.example.test", via });
const file = join(dir, "state.json");
const S = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { session: {}, mac: {} };
const secret = (name, value) => writeFileSync(join(dir, name), value, { mode: 0o600 });
const save = () => {
  secret("state.json", JSON.stringify(S));
  for (const [who, s] of Object.entries(S.session)) secret(`session.${who}`, `Cookie: pazmo_hub=${s}\n`);
};
const csrfOf = (html) => /name="csrf" value="([^"]+)"/.exec(html)?.[1] ?? c.refuse("no csrf on the page");
const page = async (who, path) => (await c.hubRequest(t, "GET", path, { cookie: S.session[who] })).text;
const form = (who, path, fields) => c.hubRequest(t, "POST", path, { cookie: S.session[who], body: new URLSearchParams(fields) });
const accept = async (link, email) => {
  const token = /\/invite\/([A-Za-z0-9_-]{43})/.exec(link)?.[1] ?? c.refuse("no invite link");
  const password = randomBytes(18).toString("base64url");
  const a = await c.hubRequest(t, "POST", `/invite/${token}`, { body: new URLSearchParams({ email, password, password2: password, label: "QA" }) });
  return [a.headers["set-cookie"] ?? []].flat().map((l) => /^pazmo_hub=([^;]+)/.exec(l)?.[1]).find(Boolean) ?? c.refuse(`the invite of ${email} was not accepted (${a.status})`);
};
const invite = async (who, extra = {}) => {
  const made = await form("admin", "/invites", { csrf: csrfOf(await page("admin", "/members")), name: `QA ${who}`, email: `qa-${who}@example.test`, ...extra });
  S.session[who] = await accept(made.text, `qa-${who}@example.test`);
};
const pair = async (who) => (S.mac[who] = await c.pairMac(t, S.session[who], `QA ${who} Mac`));
const beat = (who, state = "idle", detail = null) => c.macCall(t, S.mac[who].macToken, "POST", "/api/mac/heartbeat", { state, detail, until: null });
// The allow of a Mac's code on /mac/approve, without the Mac taking its answer. Where the browser is sent goes back.
const allow = async (who, name) => {
  const started = await c.hubRequest(t, "POST", "/api/mac/start", { body: { name }, protocol: c.MAC_PROTOCOL });
  if (!started.json?.userCode) c.refuse(`POST /api/mac/start: ${c.apiReason(started)}`);
  const csrf = csrfOf(await page(who, `/mac/approve?code=${started.json.userCode}`));
  const res = await form(who, "/mac/approve", { code: started.json.userCode, csrf });
  return { to: `${res.status} ${res.headers.location}`, deviceCode: started.json.deviceCode };
};
const link = (who) => c.macCall(t, S.mac[who].macToken, "POST", "/api/mac/link", { repoId: S.repoId });
const trackerForm = (server) => ({ preset: "direct", server, settings: server ? "JIRA_URL=https://jira.example.com" : "", tokenName: server ? "JIRA_PERSONAL_TOKEN" : "", issueUrl: server ? "https://jira.example.com/browse/{key}" : "" });
// Moves a time of that member's Mac back in the test hub's database: `heard` (its last heartbeat) or `paired`.
const age = (who, what, seconds, data) => {
  const column = { heard: "last_seen", paired: "created_at" }[what] ?? c.refuse(`no time ${what}`);
  const db = new DatabaseSync(join(data, "team-hub", "hub.sqlite"));
  const moved = db.prepare(`UPDATE hub_macs SET ${column}=? WHERE id=? AND revoked_at IS NULL${what === "heard" ? " AND last_seen IS NOT NULL" : " AND last_seen IS NULL"}`).run(Date.now() - Number(seconds) * 1000, S.mac[who].macId);
  db.close();
  if (moved.changes !== 1) c.refuse(`the Mac of ${who} was not found`);
};
const steps = {
  async admin() {
    S.session.admin = await accept(JSON.parse(readFileSync(join(dir, "first.json"), "utf8")).adminInvite, "qa-admin@example.test");
    await form("admin", "/mac/exempt", { csrf: csrfOf(await page("admin", "/mac")), on: "1" });
    await form("admin", "/repos", { csrf: csrfOf(await page("admin", "/repos")), name: "app-be", remote: "https://example.test/team/app-be.git" });
    S.repoId = new RegExp("/repos/([0-9a-f-]{36})").exec(await page("admin", "/repos"))?.[1] ?? c.refuse("no repo id on /repos");
  },
  async members() {
    for (const who of ["none", "pending", "expired", "fresh", "half", "done", "again", "locked", "gone"]) await invite(who);
    await pair("gone");
    await beat("gone");
    await pair("done");
    await beat("done");
    await page("done", "/mac");
    await pair("again");
    await beat("again");
    await page("again", "/mac");
    S.againTo = (await allow("again", "QA again new Mac")).to;
    await pair("locked");
    await beat("locked", "locked");
    await pair("half");
    await beat("half", "limited", "claude: login");
    const e = await allow("expired", "QA expired Mac");
    const db = new DatabaseSync(join(args[0], "team-hub", "hub.sqlite"));
    const over = db.prepare("UPDATE hub_mac_codes SET expires_at=? WHERE decision='approved' AND delivered_at IS NULL AND name='QA expired Mac'").run(Date.now() - 1);
    db.close();
    if (over.changes !== 1) c.refuse("the expired code was not found");
    void e;
  },
  // The two states that last a moment (a code nobody took yet, an Office not heard from yet), right before their checks.
  async moment() {
    const p = await allow("pending", "QA pending Mac");
    S.pendingTo = p.to;
    secret("pending.to", p.to);
    S.pendingCode = p.deviceCode;
    await pair("fresh");
  },
  async age() { age(args[0], args[1], args[2], args[3]); },
  async take() {
    const poll = await c.hubRequest(t, "POST", "/api/mac/token", { body: { deviceCode: S.pendingCode }, protocol: c.MAC_PROTOCOL });
    if (poll.json?.state !== "approved") c.refuse(`the pending Mac: ${c.apiReason(poll)}`);
    S.mac.pending = { macToken: poll.json.macToken };
  },
  async beat() { await beat(args[0], args[1], args[2]); },
  // E5's people: `talk` owns app-be, `alone` owns no repo; `card` only for the launcher check.
  async person() { await invite(args[0], args[1] === "repo" ? { repo: S.repoId } : {}); },
  async tracker() {
    const res = await form("admin", "/tracker", { csrf: csrfOf(await page("admin", "/tracker")), ...trackerForm(`ghcr.io/sooperset/mcp-atlassian@sha256:${"0".repeat(64)}`) });
    if (res.status !== 303) c.refuse(`POST /tracker answered ${res.status}`);
  },
  // What the window's install does for its person: pair (the person allows it), the Mac's link file, the first beat.
  async install() {
    await pair(args[0]);
    writeFileSync(args[1], JSON.stringify(S.mac[args[0]]), { mode: 0o600 });
    await beat(args[0]);
    if (args[2] === "tracker") await c.macCall(t, S.mac[args[0]].macToken, "POST", "/api/mac/tracker-token", { state: "missing" });
  },
  async link() { await link(args[0]); },
  // What `tracker on` in the person's terminal does: the token works, and their 작업 기록 is on.
  async token() {
    await c.macCall(t, S.mac[args[0]].macToken, "POST", "/api/mac/tracker-token", { state: "ok", user: "qa.member" });
    await form(args[0], "/me/tracker-records", { csrf: csrfOf(await page(args[0], "/tracker")), on: "1" });
  },
};
await c.runFixture(async () => {
  await (steps[command] ?? c.refuse(`unknown step ${command}`))();
  // `beat` and `link` run beside the others and change nothing kept here.
  if (command !== "beat" && command !== "link") save();
});
JS
fixture() { node "$T/fixture.mjs" "$ROOT" "$BASE_URL" "$QA_STATE" "$@" >"$T/fixture.$1.log" 2>&1
  tail -1 "$T/fixture.$1.log" | grep -q 'RESULT: OK' || { echo "FAIL setup: fixture $*: $(tail -1 "$T/fixture.$1.log")"; exit 2; }; }

# One forwarding proxy per member (docs/qa.md "Browser access to a router-mode Hub") that signs a browser in as them;
# each port is in $QA_STATE/proxy.<member>.
proxies() {
  node -e '
const http=require("http"),fs=require("fs");const [port,dir,...who]=process.argv.slice(1);
for(const w of who){const cookie=fs.readFileSync(dir+"/session."+w,"utf8").trim().slice(8);
const s=http.createServer((q,r)=>{const h={...q.headers,host:"hub.example.test",cookie};if(q.headers.origin)h.origin="https://hub.example.test";
const o=http.request({host:"127.0.0.1",port,path:q.url,method:q.method,headers:h},(u)=>{const hs={...u.headers};delete hs["set-cookie"];r.writeHead(u.statusCode,hs);u.pipe(r)});
o.on("error",()=>{r.writeHead(502);r.end()});q.pipe(o)});s.listen(0,"127.0.0.1",()=>fs.writeFileSync(dir+"/proxy."+w,String(s.address().port)));}
process.on("SIGTERM",()=>process.exit(0));' "$PORT" "$QA_STATE" "$@" &
  PROXY_PID=$!
  local w
  for w in "$@"; do for _ in $(seq 1 40); do [ -s "$QA_STATE/proxy.$w" ] && break; sleep 0.25; done
    [ -s "$QA_STATE/proxy.$w" ] || { echo "FAIL setup: proxy of $w"; exit 2; }; PORTS="$PORTS $(cat "$QA_STATE/proxy.$w")"; done
}
MEMBERS="none pending expired fresh half done again locked gone"

# The throwaway HOME's way to https://hub.example.test: a TLS front with a test CA, whose /install.sh is the stand-in.
front() {
  local port; port=$(free_port); PORTS="$PORTS $port"
  openssl req -x509 -newkey rsa:2048 -nodes -keyout "$T/ca.key" -out "$T/ca.pem" -days 2 -subj "/CN=pazmo QA test CA" \
    -addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,keyCertSign,cRLSign" >/dev/null 2>&1 &&
    openssl req -newkey rsa:2048 -nodes -keyout "$T/hub.key" -out "$T/hub.csr" -subj "/CN=hub.example.test" >/dev/null 2>&1 &&
    printf 'subjectAltName=DNS:hub.example.test\nextendedKeyUsage=serverAuth\nbasicConstraints=CA:FALSE\n' >"$T/hub.ext" &&
    openssl x509 -req -in "$T/hub.csr" -CA "$T/ca.pem" -CAkey "$T/ca.key" -CAcreateserial -out "$T/hub.pem" -days 2 \
      -extfile "$T/hub.ext" >/dev/null 2>&1 || { echo "FAIL setup: test certificate"; exit 2; }
  cat /etc/ssl/cert.pem "$T/ca.pem" >"$T/ca-bundle.pem"
  FRONT_PORT=$port
  cat >"$T/front.mjs" <<'EOF'
import https from "node:https"; import http from "node:http"; import { readFileSync } from "node:fs";
const [port, target, dir] = process.argv.slice(2);
https.createServer({ key: readFileSync(`${dir}/hub.key`), cert: readFileSync(`${dir}/hub.pem`) }, (req, res) => {
  if (req.url === "/install.sh") { res.writeHead(200, { "content-type": "text/plain; charset=utf-8" }); return res.end(readFileSync(`${dir}/install-standin.sh`)); }
  const up = http.request({ host: "127.0.0.1", port: Number(target), method: req.method, path: req.url, headers: req.headers },
    (r) => { res.writeHead(r.statusCode ?? 502, r.headers); r.pipe(res); });
  up.on("error", () => { res.writeHead(502); res.end(); });
  req.pipe(up);
}).listen(Number(port), "127.0.0.1");
EOF
  # The stand-in of the hub's install line. $HOME/.qa-who names the test member whose Mac this HOME is.
  cat >"$T/install-standin.sh" <<EOF
#!/bin/sh
HUB='https://hub.example.test'
WHO=\$(cat "\$HOME/.qa-who") || exit 1
mkdir -p "\$HOME/.pazmo/bin"
rec() { printf 'hub=%s\ntime=%s\nstate=%s\nstep=%s\n' "\$HUB" "\$(date -u +%Y-%m-%dT%H:%M:%SZ)" "\$1" "\$2" >"\$HOME/.pazmo/install-status"; }
rec running "내 Mac 연결"
echo "브라우저에서 이 Mac을 허용해 주세요: \$HUB/mac/approve?code=QAQA-0000"
'$(command -v node)' '$T/fixture.mjs' '$ROOT' '$BASE_URL' '$QA_STATE' install "\$WHO" "\$HOME/.pazmo/qa-mac-link.json" \$(cat "\$HOME/.qa-tracker" 2>/dev/null) || exit 1
cat >"\$HOME/.pazmo/bin/pazmo-office" <<'MAC'
#!/bin/sh
printf '%s %s\n' "\$(date +%s)" "\$*" >>"\$HOME/mac-command.log"
exec '$(command -v node)' '$T/mac-command.mjs' '$ROOT' '$BASE_URL' "\$HOME/.pazmo/qa-mac-link.json" "\$@"
MAC
chmod 755 "\$HOME/.pazmo/bin/pazmo-office"
rec done ""
echo "설치가 끝났습니다."
EOF
  # The stand-in Mac command: this repository's own words for `mac status` and `tracker on|off|status`, on the test hub.
  cat >"$T/mac-command.mjs" <<'EOF'
import { readFileSync } from "node:fs"; import { join } from "node:path";
const [root, via, linkFile, ...argv] = process.argv.slice(2);
const c = await import(join(root, "scripts/qa-hub-client.mjs"));
const { macClient } = await import(join(root, "src/team/mac.ts"));
const { setupLines } = await import(join(root, "src/cli/mac.ts"));
const { trackerSwitch } = await import(join(root, "src/team/tracker-switch.ts"));
const t = c.hubTarget({ hub: "https://hub.example.test", via });
const file = JSON.parse(readFileSync(linkFile, "utf8"));
const client = macClient(file, (target, method, path, body) => c.macCall(t, target.token, method, path, body));
const what = argv.join(" ");
try {
  if (what === "mac status") process.stdout.write(setupLines(file.hub, await client.setup()));
  else if (["tracker on", "tracker off", "tracker status"].includes(what)) console.log((await trackerSwitch(argv[1], {}, { link: () => file, client: () => client })).join("\n"));
  else { console.error(`qa: not in this stand-in: ${what}`); process.exitCode = 2; }
} catch (error) { console.error(JSON.stringify({ code: error.code, error: error.message })); process.exitCode = 1; }
EOF
  node "$T/front.mjs" "$port" "$PORT" "$T" >"$T/front.log" 2>&1 &
  FRONT_PID=$!
}
# test_home <folder> <member> [tracker]: a throwaway HOME whose Mac is that member's.
test_home() {
  mkdir -p "$1/tmp" "$1/work" || exit 1
  printf 'connect-to = hub.example.test:443:127.0.0.1:%s\ncacert = %s\n' "$FRONT_PORT" "$T/ca-bundle.pem" >"$1/.curlrc"
  echo "$2" >"$1/.qa-who"
  if [ -n "${3:-}" ]; then echo "$3" >"$1/.qa-tracker"; fi
  for _ in $(seq 1 40); do HOME="$1" curl -fsS -o /dev/null https://hub.example.test/install.sh 2>/dev/null && return 0; sleep 0.5; done
  echo "FAIL setup: the TLS front is not ready"; exit 2
}

if [ "${1:-}" = "--serve" ]; then
  router_hub; fixture admin; fixture members "$T/hub"; fixture moment
  fixture age gone heard 185 "$T/hub"
  # shellcheck disable=SC2086
  proxies $MEMBERS admin
  echo "Serving $BASE_URL (Host: hub.example.test), fixture and sessions in $QA_STATE"
  for w in $MEMBERS; do echo "  $w: http://127.0.0.1:$(cat "$QA_STATE/proxy.$w")/mac?approved=1"; done
  echo "  admin: http://127.0.0.1:$(cat "$QA_STATE/proxy.admin")/members"
  echo "  a step: node $T/fixture.mjs $ROOT $BASE_URL $QA_STATE take | beat <member> <state> [detail] | age <member> heard|paired <seconds> $T/hub"
  wait "$APP_PID"; exit 0
fi

if [ "${1:-}" = "--e5" ]; then
  [ -s "$HOME/.pazmo-probe/claude-token" ] || { echo "Not run: ~/.pazmo-probe/claude-token is missing (docs/qa.md)"; exit 2; }
  router_hub; fixture admin; fixture person alone; fixture person talk repo; front
  test_home "$T/home-alone" alone; test_home "$T/home-talk" talk tracker
  export QA_LOGS="${QA_KEEP_LOGS:-$T/logs}"; mkdir -p "$QA_LOGS"
  # The Macs stay on; talk's Office gets its repo about 70 s after the first look at the setup check.
  ( exec 2>/dev/null; while kill -0 "$APP_PID"; do
      for w in alone talk; do if [ -s "$T/home-$w/.pazmo/qa-mac-link.json" ]; then
        node "$T/fixture.mjs" "$ROOT" "$BASE_URL" "$QA_STATE" beat "$w" >/dev/null 2>&1; fi; done
      at=$(awk '/mac status/{print $1; exit}' "$T/home-talk/mac-command.log" 2>/dev/null)
      if [ -n "$at" ] && [ ! -e "$T/linked" ] && [ $(($(date +%s) - at)) -ge 70 ]; then
        node "$T/fixture.mjs" "$ROOT" "$BASE_URL" "$QA_STATE" link talk >/dev/null 2>&1; touch "$T/linked"; fi
      sleep 10
    done ) &
  BEAT_PID=$!
  export QA_FIXTURE="node $T/fixture.mjs $ROOT $BASE_URL $QA_STATE"
  QA_HOME="$T/home-alone" bash qa/mac-page-one-way.sh E5-not-joined E5-no-repo-no-tracker || status=1
  fixture tracker
  QA_HOME="$T/home-talk" bash qa/mac-page-one-way.sh E5-whole || status=1
else
  # 1. The hub with its own CA.
  LAN_PORT=$(free_port); PORTS="$LAN_PORT"
  node bin/pazmo-office.mjs hub --host 127.0.0.1 --port "$LAN_PORT" --data-dir "$T/lan" >"$T/lan.log" 2>&1 &
  APP_PID=$!
  for _ in $(seq 1 600); do curl -sk -o /dev/null "https://127.0.0.1:$LAN_PORT/" && break; sleep 1; done
  BASE_URL="https://127.0.0.1:$LAN_PORT" QA_LAN_LOG="$T/lan.log" QA_LAN_CA="$T/lan/team-hub/tls/ca.pem" bash qa/mac-page-one-way.sh U-own-ca || status=1
  stop_app
  # 2 and 3.
  router_hub; fixture admin; fixture members "$T/hub"; fixture person card; front; test_home "$QA_HOME" card
  # shellcheck disable=SC2086
  proxies $MEMBERS
  fixture moment
  bash qa/mac-page-one-way.sh E1 E2 E3 E4-starting E4-locked E8 E9 E6 E7-docs U A11y-E1 A11y-E2 A11y-E3 || status=1
  fixture take
  bash qa/mac-page-one-way.sh E2-taken E5-plugin || status=1
  # A Mac never heard from has 15 minutes; one heard from once is off after 3 minutes.
  fixture age fresh paired 840 "$T/hub"; fixture age gone heard 170 "$T/hub"
  bash qa/mac-page-one-way.sh E4-14min E4-heard || status=1
  fixture age fresh paired 905 "$T/hub"; fixture age gone heard 185 "$T/hub"
  bash qa/mac-page-one-way.sh E4-15min E4-off A11y-E4 || status=1
  fixture age again heard 185 "$T/hub"
  bash qa/mac-page-one-way.sh E2-swap || status=1
fi

cleanup; trap - EXIT
left=""
for p in $PORTS; do pid=$(lsof -ti "tcp:$p" -s tcp:listen 2>/dev/null | head -1); [ -n "$pid" ] && left="$left $pid $p"; done
echo "Left running: ${left:-none}"
exit $status
