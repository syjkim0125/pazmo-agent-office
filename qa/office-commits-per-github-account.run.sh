#!/usr/bin/env bash
# Whole QA run for docs/stories/office-commits-per-github-account.md, no model needed. Run:
#   bash qa/office-commits-per-github-account.run.sh [--claude | --serve]
# Needs an agent: none
set -u
# It runs the real install line of a router-mode Hub of this checkout (docs/qa.md) six times in a test home with its own
# Colima VM, on the Office images built from HEAD, with another ~/.gitconfig each time, and reads the author and
# committer of the commits that Office's own code makes in the repos it cloned. The company's Hub, this Mac's own
# Office, its ~/.gitconfig and OpenShift are never used.
# Real: the install line, Colima, the image and its git, gh and claude logins with the test tokens, the Hub, the clones,
#   github.com (the test repo of docs/qa.md; read only: nothing is ever pushed there).
# Stand-ins: https://hub.example.test and https://github.example.test are one local TLS server of this script (the VM's
#   own names, a throwaway certificate). The first passes on to the local Hub; the second is a small GitHub: its API
#   answers what gh asks, and git http-backend serves a bare repo in the temp folder. A `security` on PATH adds that
#   certificate to the ones the install line reads from the System keychain (only read), which this script never changes.
# --claude: also gives the Office real work on the stand-in's repo, about 10 minutes of claude runs: a Task (Engineer and
#   Reviewer), whose pushed commit is read in the repo (its PR then fails: the stand-in makes none), and
#   a kit plan (the Office splits it, the PL confirms), whose kit container is asked who commits there; then the plan is
#   cancelled: the kit's own commit, which comes after an approved plan, is not waited for.
# Needs: Homebrew's colima, docker and git; Node 24; ~/.pazmo-probe/{claude-token,gh-token,corp-ca.pem}; about 10 GB of
#   disk while the images are built. Each install asks claude's smallest model one short question. About 15 minutes.
#   QA_HOME (default /tmp/pq) is refused when it exists and deleted with its VM at the end. QA_REUSE=1 takes one that is
#   there, with its VM and images, and keeps it.
cd "$(git rev-parse --show-toplevel)" || exit 1
ROOT=$(pwd)
PROBE="$HOME/.pazmo-probe"
export PATH="$HOME/.nvm/versions/node/v24.19.0/bin:/opt/homebrew/opt/node@24/bin:/opt/homebrew/bin:$PATH"
QA_HOME="${QA_HOME:-/tmp/pq}"; QA_NAME=pazmo-qa; REUSE="${QA_REUSE:-}"
HUB_REPO=github.com/syjkim0125/pazmo-story-test-be
GHE_REPO=github.example.test/team-x/be
for f in claude-token gh-token corp-ca.pem; do [ -s "$PROBE/$f" ] || { echo "Not run: $PROBE/$f is missing (docs/qa.md)"; exit 2; }; done
case "$(node --version)" in v24.*) ;; *) echo "Not run: Node 24 is not first on PATH"; exit 2 ;; esac
if [ -e "$QA_HOME" ] && [ -z "$REUSE" ]; then echo "Not run: $QA_HOME exists (a test home of an earlier run); delete it with its VM first"; exit 2; fi
[ "$(df -g /tmp | awk 'END{print $4}')" -ge 15 ] || [ -n "$REUSE" ] || { echo "Not run: less than 15 GB of disk is free"; exit 2; }
mkdir -p "$QA_HOME/.pazmo/docker"
[ "$(cd "$QA_HOME" && pwd -P)" != "$(cd "$HOME" && pwd -P)" ] || { echo "Not run: QA_HOME is this user's own home"; exit 2; }
T=$(mktemp -d) || exit 1
APP_PID=""; FRONT_PID=""
# Every colima and docker call of this script goes to the test home's VM.
col() { (cd / && HOME="$QA_HOME" COLIMA_HOME="$QA_HOME/.colima" DOCKER_CONFIG="$QA_HOME/.pazmo/docker" colima "$@"); }
vm() { col ssh --profile "$QA_NAME" -- "$@"; }
dk() { DOCKER_CONFIG="$QA_HOME/.pazmo/docker" docker --host "unix://$QA_HOME/.colima/$QA_NAME/docker.sock" "$@"; }
cleanup() {
  for p in "$FRONT_PID" "$APP_PID"; do if [ -n "$p" ]; then pkill -P "$p" 2>/dev/null; kill "$p" 2>/dev/null; fi; done
  if [ -z "$REUSE" ]; then
    col delete -f --data -p "$QA_NAME" >/dev/null 2>&1
    if col list 2>/dev/null | grep -q "^$QA_NAME "; then echo "Left running: Colima VM $QA_NAME of $QA_HOME"; else rm -rf -- "${QA_HOME:?}"; fi
  fi
  rm -rf "${T:?}"
}
trap cleanup EXIT
trap 'exit 130' INT TERM
stop() { echo "FAIL setup: $*"; exit 2; }
log() { echo "== $(date '+%T') $*"; }
free_port() { node -e 'const s=require("net").createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})'; }
umask 077
mkdir -p "$T/hub" "$T/state/tmp" "$T/bin" "$T/tls" "$T/ghe/team-x"
A=$(git rev-parse HEAD)

log "the test VM and the Office images of ${A:0:7}"
if ! dk version >/dev/null 2>&1; then
  # The install line's own options, with the two test names (never a .com one: the VM then answers no other .com name).
  col start "$QA_NAME" --vm-type vz --cpu 2 --memory 4 --disk 20 --mount none --activate=false --ssh-config=false --ssh-agent=false \
    --port-forwarder none --dns-host hub.example.test=192.168.5.2 --dns-host github.example.test=192.168.5.2 >"$T/vm.log" 2>&1 || stop "colima start: $(tail -2 "$T/vm.log")"
fi
if [ -z "$REUSE" ] || ! vm curl -sf "http://localhost:5000/v2/pazmo-office/manifests/$A" -H 'Accept: application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.v2+json, application/vnd.oci.image.manifest.v1+json' -o /dev/null; then
  node scripts/qa-office-images.mjs --home "$QA_HOME" --name "$QA_NAME" --ca "$PROBE/corp-ca.pem" >"$T/images.log" 2>&1
  tail -1 "$T/images.log" | grep -q 'RESULT: OK' || stop "test images: $(tail -1 "$T/images.log" | cut -c1-400)"
  # The build's cache is most of the disk; the images are in the VM's registry.
  vm sh -c 'docker builder prune -af >/dev/null; sudo fstrim -a' >/dev/null 2>&1
fi

# A kept VM starts without an Office of an earlier run.
dk ps -aq --filter "name=$QA_NAME-kit-" | while read -r c; do dk rm -f "$c" >/dev/null 2>&1; done; dk rm -f "$QA_NAME" >/dev/null 2>&1; dk volume rm "$QA_NAME-data" >/dev/null 2>&1

log "the Hub, and the local stand-in for the company GitHub"
PORT="${PORT:-$(free_port)}"; FRONT=$(free_port); BASE_URL="http://127.0.0.1:$PORT"
PAZMO_OFFICE_COMMIT=$A PAZMO_HUB_PUBLIC_URL=https://hub.example.test PAZMO_HUB_LISTEN=127.0.0.1:$PORT PAZMO_HUB_DATA_DIR="$T/hub" node bin/pazmo-hub.mjs >"$T/app.log" 2>&1 &
APP_PID=$!
(cd "$T/tls" && openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj "/CN=Pazmo QA throwaway CA" -keyout ca.key -out ca.pem \
  && openssl req -newkey rsa:2048 -nodes -subj "/CN=hub.example.test" -keyout srv.key -out srv.csr \
  && printf 'subjectAltName=DNS:hub.example.test,DNS:github.example.test\nbasicConstraints=CA:FALSE\n' >ext \
  && openssl x509 -req -in srv.csr -CA ca.pem -CAkey ca.key -CAcreateserial -days 2 -extfile ext -out srv.pem) >"$T/tls.log" 2>&1 || stop "test certificate"
g() { GIT_CONFIG_GLOBAL=/dev/null GIT_AUTHOR_NAME="Someone Else" GIT_AUTHOR_EMAIL=else@example.com GIT_COMMITTER_NAME="Someone Else" GIT_COMMITTER_EMAIL=else@example.com git "$@"; }
{ g init -q -b main "$T/seed" && echo QA >"$T/seed/README.md" && g -C "$T/seed" add -A && g -C "$T/seed" commit -qm seed \
  && g clone -q --bare "$T/seed" "$T/ghe/team-x/be.git" && g -C "$T/ghe/team-x/be.git" config http.receivepack true; } || stop "the bare repo"
node -e 'console.log("qa_"+require("crypto").randomBytes(18).toString("hex"))' >"$T/ghe-token"
cat >"$T/front.mjs" <<'JS'
import { createServer } from "node:https";
import { request } from "node:http";
import { spawn, execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
const [dir, port, hub] = process.argv.slice(2);
const token = readFileSync(`${dir}/ghe-token`, "utf8").trim();
const backend = `${execFileSync("git", ["--exec-path"], { encoding: "utf8" }).trim()}/git-http-backend`;
const user = { login: "qa-work", id: 7, name: "QA Work" };
const json = (r, status, body) => { r.writeHead(status, { "content-type": "application/json", "x-oauth-scopes": "repo, read:org, gist, workflow", "x-github-request-id": "qa" }); r.end(JSON.stringify(body)); };
function github(q, r) {
  const url = new URL(q.url, "https://x");
  const auth = q.headers.authorization ?? "";
  const given = /^Basic /i.test(auth) ? Buffer.from(auth.slice(6), "base64").toString().split(":").slice(1).join(":") : auth.replace(/^\S+ /, "");
  const path = url.pathname.toLowerCase();
  if (given !== token) { r.writeHead(401, { "www-authenticate": 'Basic realm="GitHub"' }); return r.end("{}"); }
  if (path === "/api/v3/" || path === "/api/v3") return json(r, 200, {});
  if (path === "/api/v3/user") return json(r, 200, user);
  if (path === "/api/v3/users/team-x") return json(r, 200, { login: "Team-X", id: 8, type: "Organization" });
  if (path === "/api/graphql") return json(r, 200, { data: { viewer: user } });
  if (path.startsWith("/api/")) return json(r, 404, { message: "Not Found" });
  const child = spawn(backend, [], { env: { PATH: process.env.PATH, HOME: dir, GIT_CONFIG_GLOBAL: "/dev/null", GIT_PROJECT_ROOT: `${dir}/ghe`, GIT_HTTP_EXPORT_ALL: "1", PATH_INFO: path, QUERY_STRING: url.search.slice(1), REQUEST_METHOD: q.method, CONTENT_TYPE: q.headers["content-type"] ?? "", ...(q.headers["content-length"] ? { CONTENT_LENGTH: q.headers["content-length"] } : {}), HTTP_CONTENT_ENCODING: q.headers["content-encoding"] ?? "", HTTP_GIT_PROTOCOL: q.headers["git-protocol"] ?? "", REMOTE_USER: "qa-work", REMOTE_ADDR: "127.0.0.1" }, stdio: ["pipe", "pipe", "inherit"] });
  child.stdin.on("error", () => {});
  q.pipe(child.stdin);
  let head = Buffer.alloc(0), open = false;
  child.stdout.on("data", (d) => {
    if (open) return r.write(d);
    head = Buffer.concat([head, d]);
    const cut = head.indexOf("\r\n\r\n");
    if (cut < 0) return;
    const h = {};
    for (const line of head.subarray(0, cut).toString().split("\r\n")) { const i = line.indexOf(":"); h[line.slice(0, i).toLowerCase()] = line.slice(i + 1).trim(); }
    const status = parseInt(h.status ?? "200", 10);
    delete h.status;
    r.writeHead(status, h);
    open = true;
    r.write(head.subarray(cut + 4));
  });
  child.stdout.on("end", () => { if (!open) r.writeHead(500); r.end(); });
}
createServer({ key: readFileSync(`${dir}/tls/srv.key`), cert: readFileSync(`${dir}/tls/srv.pem`) }, (q, r) => {
  if (q.headers.host === "github.example.test") return github(q, r);
  const o = request({ host: "127.0.0.1", port: hub, path: q.url, method: q.method, headers: q.headers }, (u) => { r.writeHead(u.statusCode, u.headers); u.pipe(r); });
  o.on("error", () => { r.writeHead(502); r.end(); });
  q.pipe(o);
}).listen(Number(port), "127.0.0.1");
JS
node "$T/front.mjs" "$T" "$FRONT" "$PORT" >"$T/front.log" 2>&1 &
FRONT_PID=$!
ready() { curl -s -o /dev/null -H "Host: hub.example.test" "$BASE_URL/"; }
for _ in $(seq 1 600); do ready && break; sleep 1; done
ready || { tail -20 "$T/app.log"; stop "app not ready"; }
# The VM reaches this Mac's 127.0.0.1 at 192.168.5.2; https there is this script's server.
vm sudo sh -c "iptables -t nat -F PREROUTING_QA 2>/dev/null || { iptables -t nat -N PREROUTING_QA; iptables -t nat -I PREROUTING -j PREROUTING_QA; iptables -t nat -I OUTPUT -j PREROUTING_QA; }; iptables -t nat -A PREROUTING_QA -d 192.168.5.2 -p tcp --dport 443 -j DNAT --to-destination 192.168.5.2:$FRONT" || stop "the VM's way to the test server"
vm curl -sko /dev/null https://hub.example.test/ || stop "the VM does not reach the Hub"
cat >"$T/bin/security" <<SH
#!/bin/sh
/usr/bin/security "\$@" || exit \$?
if [ "\$1" = find-certificate ]; then cat "$T/tls/ca.pem"; fi
SH
chmod 0755 "$T/bin/security"

cat >"$T/fixture.mjs" <<'JS'
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
const [root, via, dir, command, ...args] = process.argv.slice(2);
const c = await import(`${root}/scripts/qa-hub-client.mjs`);
const t = c.hubTarget({ hub: "https://hub.example.test", via });
const file = `${dir}/session`;
const session = existsSync(file) ? readFileSync(file, "utf8") : null;
const csrf = async (s, path) => /name="csrf" value="([^"]+)"/.exec((await c.hubRequest(t, "GET", path, { cookie: s })).text)?.[1] ?? c.refuse(`no csrf on ${path}`);
const form = async (s, path, fields) => {
  const a = await c.hubRequest(t, "POST", path, { cookie: s, body: new URLSearchParams(fields) });
  if (a.status !== 302 && a.status !== 303 && a.status !== 200) c.refuse(`POST ${path}: ${a.status}`);
};
const repo = async (s, name, remote) => form(s, "/repos", { csrf: await csrf(s, "/repos"), name, remote });
await c.runFixture(async () => {
  if (command === "setup") {
    const { adminInvite } = JSON.parse(readFileSync(`${dir}/first.json`, "utf8"));
    const password = randomBytes(18).toString("base64url");
    const a = await c.hubRequest(t, "POST", `/invite/${/\/invite\/([A-Za-z0-9_-]{43})/.exec(adminInvite)[1]}`, { body: new URLSearchParams({ email: "qa-pl@example.test", password, password2: password, label: "QA" }) });
    const s = [a.headers["set-cookie"] ?? []].flat().map((l) => /^pazmo_hub=([^;]+)/.exec(l)?.[1]).find(Boolean) ?? c.refuse(`the invite was not accepted (${a.status})`);
    writeFileSync(file, s, { mode: 0o600 });
    // A router-mode Hub holds a member at /mac until a Mac is on; the install line's Mac takes this one's place.
    const mac = await c.pairMac(t, s, "QA stand-in Mac");
    await c.macCall(t, mac.macToken, "POST", "/api/mac/heartbeat", { state: "idle", detail: null, until: null });
    await repo(s, args[0], args[1]);
  } else if (command === "repo") await repo(session, args[0], args[1]);
  else if (command === "approve") await form(session, "/mac/approve", { csrf: await csrf(session, `/mac/approve?code=${args[0]}`), code: args[0] });
  else if (command === "kit") {
    // The Hub takes the kit from its public repository when it starts; the Office's planner then proposes the split.
    const wait = async (path, sign, seconds) => {
      for (let i = 0; i < seconds; i += 3) {
        const { text } = await c.hubRequest(t, "GET", path, { cookie: session });
        if (sign.test(text)) return text;
        // A split whose answer the Office could not read: the page's 다시 시도.
        const retry = /action="(\/plans\/[^"]+\/retry)"/.exec(text)?.[1];
        if (retry) await form(session, retry, { csrf: await csrf(session, path), revision: /name="revision" value="(\d+)"/.exec(text)?.[1] ?? "" });
        await new Promise((resolve) => setTimeout(resolve, 3000));
      }
      return c.refuse(`${path} did not show ${sign} in ${seconds} s`);
    };
    const page = (await c.hubRequest(t, "GET", "/projects/new", { cookie: session })).text;
    const id = new RegExp(`name="repo" value="([^"]+)"> ${args[0]}<`).exec(page)?.[1] ?? c.refuse(`no repo ${args[0]} for a new project`);
    const opened = await c.hubRequest(t, "POST", "/projects", { cookie: session, body: new URLSearchParams({ csrf: await csrf(session, "/projects/new"), name: "QA kit", repo: id, [`base-${id}`]: "main" }) });
    const project = `/projects/${/([0-9a-f-]{36})/.exec(opened.headers.location ?? "")?.[1] ?? c.refuse(`the project was not made (${opened.status} ${opened.headers.location})`)}`;
    await wait(`${project}/new-story`, /진행합니다/, 180);
    const made = await c.hubRequest(t, "POST", `${project}/plans`, { cookie: session, body: new URLSearchParams({ csrf: await csrf(session, `${project}/new-story`), title: "QA 시험 kit 기획", intent: "README 첫 줄 끝에 마침표를 붙이고 싶어요." }) });
    const plan = /^\/plans\/([^/?#]+)$/.exec(made.headers.location ?? "")?.[1] ?? c.refuse(`the plan was not made (${made.status})`);
    writeFileSync(`${dir}/plan`, plan);
    const html = await wait(`/plans/${plan}`, /name="row" value="/, 600);
    const row = /name="row" value="([^"]+)"/.exec(html)[1];
    await form(session, `/plans/${plan}/confirm`, { csrf: await csrf(session, `/plans/${plan}`), revision: /name="revision" value="(\d+)"/.exec(html)[1], row, repo: row, [`text-${row}`]: "README 첫 줄 끝에 마침표를 붙인다", [`order-${row}`]: "1", [`estimate-${row}`]: "1시간" });
  } else if (command === "cancel-kit") {
    const plan = `/plans/${readFileSync(`${dir}/plan`, "utf8")}`;
    const { text } = await c.hubRequest(t, "GET", plan, { cookie: session });
    await form(session, `${plan}/cancel`, { csrf: await csrf(session, plan), revision: /name="revision" value="(\d+)"/.exec(text)?.[1] ?? "", confirm: "yes" });
  } else c.refuse(`unknown step ${command}`);
});
JS
head -1 "$T/app.log" >"$T/state/first.json"
fixture() { node "$T/fixture.mjs" "$ROOT" "$BASE_URL" "$T/state" "$@" >"$T/fixture.log" 2>&1
  tail -1 "$T/fixture.log" | grep -q 'RESULT: OK' || stop "fixture $1: $(tail -1 "$T/fixture.log")"; }
fixture setup be "https://$HUB_REPO.git"

# The names and emails of the test Mac's git: made up, on example addresses.
cat >"$T/state/names" <<SH
HUB_REPO=$HUB_REPO GHE_REPO=$GHE_REPO
HOME_NAME="Qa Home Person" HOME_MAIL=home@example.net
WORK_NAME="Qa Work \"Q\" O'Neil" WORK_MAIL=work@example.com WORK_MAIL2=work-new@example.com
SH
. "$T/state/names"
echo "localhost:5000/pazmo-office:$A" >"$T/state/image"
# mac_git <condition or -> <work email> [plain]: the test home's git settings: the plain author (unless "none") and the
# work author at the addresses the condition names.
mac_git() {
  rm -f "$QA_HOME/.gitconfig" "$QA_HOME/.gitconfig-work"
  if [ "${3:-}" != none ]; then HOME="$QA_HOME" git config --global user.name "$HOME_NAME"; HOME="$QA_HOME" git config --global user.email "$HOME_MAIL"; else : >"$QA_HOME/.gitconfig"; fi
  if [ "$1" != - ]; then
    HOME="$QA_HOME" git config --global "includeIf.hasconfig:remote.*.url:$1.path" "~/.gitconfig-work"
    HOME="$QA_HOME" git config --file "$QA_HOME/.gitconfig-work" user.name "$WORK_NAME"; HOME="$QA_HOME" git config --file "$QA_HOME/.gitconfig-work" user.email "$2"
  fi; }
# A repo of the person's on the test Mac, for E5.
if [ ! -d "$QA_HOME/work/repo" ]; then g init -q -b main "$QA_HOME/work/repo"; g -C "$QA_HOME/work/repo" remote add origin "https://$HUB_REPO.git"; g -C "$QA_HOME/work/repo" commit -q --allow-empty -m "QA: the person's repo"; fi
# What is the person's in the test home: all but what the install line and Colima keep there (.claude: the two claude guides), by content; the names too.
snap() { (cd "$QA_HOME" && { ls -A | grep -vxE '\.pazmo|\.colima|\.claude|Library|launchctl\.log|\.qa-launchd'; find .gitconfig* work -type f -print0 | sort -z | xargs -0 shasum -a 256; }) >"$T/state/$1"; }
n=0
# install: the Hub's own install line in the test home, without a terminal; it allows the Mac's pairing on the Hub.
install() {
  local pid code done="" L="$T/state/install.log"; n=$((n + 1))
  [ "$(df -g /tmp | awk 'END{print $4}')" -ge 6 ] || stop "less than 6 GB of disk is free"
  curl -fsS -H "Host: hub.example.test" "$BASE_URL/install.sh" >"$T/install.sh" || stop "install.sh"
  snap mac.before; : >"$L"
  # A session of its own has no /dev/tty: nothing is asked.
  (cd "$QA_HOME" && exec env HOME="$QA_HOME" PATH="$T/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin" TMPDIR="$T/state/tmp" PAZMO_QA_NAME="$QA_NAME" \
    PAZMO_QA_LAUNCHCTL="$ROOT/scripts/qa-fake-launchctl" PAZMO_QA_IMAGE_REPOSITORY=localhost:5000/pazmo-office \
    PAZMO_QA_CLAUDE_TOKEN_FILE="$PROBE/claude-token" PAZMO_QA_GH_TOKEN_FILE="$PROBE/gh-token" \
    perl -MPOSIX -e 'POSIX::setsid(); exec @ARGV' sh "$T/install.sh" </dev/null >>"$L" 2>&1) &
  pid=$!
  while kill -0 "$pid" 2>/dev/null; do
    if [ -z "$done" ]; then code=$(grep -oE '코드: [A-Z0-9]+-[0-9A-Z]+' "$L" | head -1 | sed 's/코드: //'); if [ -n "$code" ]; then fixture approve "$code"; done=1; fi; fi
    sleep 1; done
  wait "$pid" || { tail -15 "$L"; stop "install $n"; }
  snap mac.after; [ -z "${QA_KEEP_LOGS:-}" ] || cp "$L" "$QA_KEEP_LOGS/install-$n.log"; }
status=0
check() { QA_HOME="$QA_HOME" QA_NAME="$QA_NAME" QA_STATE="$T/state" BASE_URL="$BASE_URL" bash qa/office-commits-per-github-account.sh "$@" || status=1; }
mac_command() { (cd "$QA_HOME" && HOME="$QA_HOME" "$QA_HOME/.pazmo/bin/pazmo-office" "$@") >"$T/state/$1.log" 2>&1 </dev/null || { tail -5 "$T/state/$1.log"; stop "$1"; }; }

log "install 1 (E1, E5): the test repo's GitHub is the one with an account of its own"
mac_git "https://github.com/**" "$WORK_MAIL"
install
if [ "${1:-}" = "--serve" ]; then
  echo "Serving $BASE_URL (Host: hub.example.test), the Office container $QA_NAME on unix://$QA_HOME/.colima/$QA_NAME/docker.sock; Ctrl-C stops all. The PL is qa-pl@example.test (random password)."
  wait "$APP_PID"; exit 0
fi
check git E1 E5 U:steps

log "uninstall, then install 2 on a Mac whose git has no name or email"
mac_command uninstall
check U:gone:uninstall U:reason
mac_git - - none
install
check U:github E5

log "a second repo, on the company GitHub; install 3 (E3): the plain name and email only"
dk exec -i -e PAZMO_QA_TOKEN_STDIN=1 "$QA_NAME" pazmo-office container gh-login --host github.example.test <"$T/ghe-token" >"$T/ghe-login.log" 2>&1 || { tail -3 "$T/ghe-login.log"; stop "gh login at the stand-in"; }
fixture repo be-company "https://$GHE_REPO.git"
# The Office that is on takes a new repo by itself within 5 minutes; a restart takes it at once.
mac_command mac restart
for _ in $(seq 1 72); do dk exec "$QA_NAME" grep -q "$GHE_REPO" .local/share/pazmo-agent-office/team/team.json && break; sleep 5; done
mac_git -
install
check E3 E5

log "install 4: the Mac's git has no name or email any more"
mac_git - - none
install
check U:kept E5

log "install 5 (E1, E2): the company's GitHub organisation has the work account, written in its own case"
mac_git "https://github.example.test/Team-X/**" "$WORK_MAIL"
install
check E2 E5 U:steps
if [ "${1:-}" = --claude ]; then
  log "a real kit plan of the company repo"
  fixture kit be-company
  for _ in $(seq 1 90); do KIT=$(dk ps --format '{{.Names}}' | grep -E "^$QA_NAME-kit-[0-9a-f]{16}\$" | head -1); [ -n "$KIT" ] && break; sleep 4; done
  KIT="${KIT:-}" check E1:kit
  fixture cancel-kit
  for _ in $(seq 1 60); do dk ps --format '{{.Names}}' | grep -q "^$QA_NAME-kit-" || break; sleep 5; done
  log "a real Task of the company repo"
  node scripts/qa-hub-data.mjs task --hub https://hub.example.test --via "$BASE_URL" --office-container "$QA_NAME" --home "$QA_HOME" --repo be-company --kind plain >"$T/task.log" 2>&1
  tail -1 "$T/task.log" | grep -q 'RESULT: OK' || stop "test Task: $(tail -1 "$T/task.log")"
  N=$(grep -oE '^story: #[0-9]+' "$T/task.log" | tr -dc 0-9)
  for _ in $(seq 1 150); do [ -n "$(git -C "$T/ghe/team-x/be.git" for-each-ref "refs/heads/feature/story-$N/task-*")" ] && break; sleep 10; done
  GHE_GIT="$T/ghe/team-x/be.git" STORY="$N" check E1:task
  dk logs "$QA_NAME" >"$T/office.log" 2>&1; [ -z "${QA_KEEP_LOGS:-}" ] || cp "$T/office.log" "$QA_KEEP_LOGS/office.log"
fi

log "values set by hand in the Office, then install 6 (E4): another work email, set for the ssh address"
dk exec "$QA_NAME" git config --global user.email by-hand@example.com
dk exec "$QA_NAME" sh -c 'for f in ~/.pazmo-git-authors/*/*; do git config --file "$f" user.email by-hand@example.com; done'
mac_git "git@github.example.test:*/**" "$WORK_MAIL2"
install
check E4 E5

log "mac disconnect, with the authors of both in the Office"
mac_command mac disconnect
check U:gone:mac U:reason

KEEP=""; [ -n "$REUSE" ] && KEEP=" (QA_REUSE: the VM $QA_NAME of $QA_HOME is kept)"
cleanup; APP_PID=""; FRONT_PID=""; trap - EXIT
pid=$(lsof -ti "tcp:$PORT" -ti "tcp:$FRONT" -sTCP:LISTEN 2>/dev/null | head -1)
echo "Left running: ${pid:-none}$KEEP"
exit $status
