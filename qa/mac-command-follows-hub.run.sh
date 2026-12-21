#!/usr/bin/env bash
# Whole QA run for docs/stories/mac-command-follows-hub.md, no model needed. Run: bash qa/mac-command-follows-hub.run.sh [--serve]
# Needs an agent: none
set -u
#
# The "app" is the Mac's login script ~/.pazmo/office-start.sh as this branch writes it (src/hub/installer.ts
# START_SCRIPT, printed by the Office CLI's `container start-script`). It runs only in test homes under a temp folder:
#   - The Office VM's docker and colima are stand-ins ($L/brew/bin): the Office container's state is the test home's
#     own ($HOME/.qa-office: vm on|off, running true|false, image, withhold), and `docker exec pazmo-qa pazmo-office …`
#     runs the Office CLI of the image's commit: this repository (HEAD, the hub's new version, which has `mac waiting`)
#     or the base's first parent a8b205f (before my-turn-on-hub, no `mac waiting`), `git archive`d.
#   - sleep is a stand-in that moves a test clock ($HOME/qa/clock, seconds) by its argument and sleeps QA_SHORT (60)
#     or QA_LONG (600) real seconds; hook files $HOME/qa/at/<seconds>.sh run when the clock passes them (the hub
#     redeployed, the network away, the VM stopped, the logout).
#   - curl is the real /usr/bin/curl behind a logging wrapper; the test home's ~/.curlrc sends hub.example.test to a
#     local TLS front (its own CA) in front of this branch's Hub in router mode (the real /mac-files.sha256), or to a
#     port nothing listens on (the hub out of reach).
#   - launchctl is scripts/qa-fake-launchctl (only its name reaches the start script). The real Office VM
#     (pazmo-office), this Mac's ~/.pazmo and the company hub are never touched.
# --serve: the Hub, the TLS front and one test home ready to log in; prints how to run a login, and keeps the Hub up.
cd "$(git rev-parse --show-toplevel)" || exit 1
ROOT=$(pwd)
T=$(mktemp -d) || exit 1
T=$(cd "$T" && pwd -P) || exit 1
APP_PID=""
FRONT_PID=""
cleanup() {
  if [ -n "$FRONT_PID" ]; then kill "$FRONT_PID" 2>/dev/null; fi
  if [ -n "$APP_PID" ]; then pkill -P "$APP_PID" 2>/dev/null; kill "$APP_PID" 2>/dev/null; fi
  # Any login script run of a test home still going (they all run from under $T).
  pkill -f "$T/login/home" 2>/dev/null
  rm -rf "${T:?}"
}
trap cleanup EXIT
export PATH="$HOME/.nvm/versions/node/v24.19.0/bin:/opt/homebrew/opt/node@24/bin:$PATH"
NODE=$(command -v node) || { echo "FAIL setup: no node"; exit 2; }
L="$T/login"
QA_HUB=https://hub.example.test
QA_LAUNCHCTL="$ROOT/scripts/qa-fake-launchctl"
OLD_COMMIT=a8b205f29ddede881f2dd0a162c05c74e73018a1
HEAD_COMMIT=$(git rev-parse HEAD) || exit 2
free_port() { node -e 'const s=require("net").createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})'; }
PORT="${PORT:-$(free_port)}"

# ---- The old Office image's tree and the files a Mac has from it.
mkdir -p "$L/old" "$L/brew/bin" "$L/files" || exit 2
git archive "$OLD_COMMIT" | tar -x -C "$L/old" && ln -s "$ROOT/node_modules" "$L/old/node_modules" || { echo "FAIL setup: old tree"; exit 2; }
for v in old new; do
  tree="$L/old"; [ "$v" = new ] && tree="$ROOT"
  "$NODE" "$tree/bin/pazmo-office.mjs" container mac-command --name pazmo-qa --launchctl "$QA_LAUNCHCTL" >"$L/files/mac-$v" \
    || { echo "FAIL setup: the $v Mac command"; exit 2; }
done
"$NODE" "$ROOT/bin/pazmo-office.mjs" container start-script --name pazmo-qa --launchctl "$QA_LAUNCHCTL" --hub "$QA_HUB" >"$L/files/start" \
  || { echo "FAIL setup: the start script"; exit 2; }
for g in upload finish; do
  "$NODE" "$L/old/bin/pazmo-office.mjs" team "$g" --guide >"$L/files/guide-$g" || { echo "FAIL setup: the $g guide"; exit 2; }
done
grep -q '"mac waiting")' "$L/files/mac-old" && { echo "FAIL setup: the old Mac command already has mac waiting"; exit 2; }
grep -q '"mac waiting")' "$L/files/mac-new" || { echo "FAIL setup: the new Mac command has no mac waiting"; exit 2; }

# ---- Stand-ins.
cat >"$L/brew/bin/docker" <<'SH'
#!/bin/sh
# QA stand-in for the test Office VM's docker (mac-command-follows-hub). State: $HOME/.qa-office. Every call is a line of
# $HOME/qa/docker.log with the test clock; each image answer a line of $HOME/qa/images.log.
S="$HOME/.qa-office"
Q="$HOME/qa"
[ "${1:-}" = --host ] && shift 2
printf 't=%s %s\n' "$(cat "$Q/clock" 2>/dev/null || echo -)" "$*" >>"$Q/docker.log"
[ "$(cat "$S/vm")" = on ] || { echo "Cannot connect to the Docker daemon. Is the docker daemon running?" >&2; exit 1; }
NAME=pazmo-qa
case "${1:-}" in
  version) echo 27.4.0; exit 0 ;;
  container)
    [ "${2:-}" = inspect ] && [ "${3:-}" = --format ] || exit 125
    [ "${5:-}" = "$NAME" ] || { echo "Error: No such container: ${5:-}" >&2; exit 1; }
    case "${4:-}" in
      '{{.State.Running}}') cat "$S/running" ;;
      '{{.Config.Image}}') cat "$S/image"; printf 't=%s %s\n' "$(cat "$Q/clock")" "$(cat "$S/image")" >>"$Q/images.log" ;;
      *) exit 125 ;;
    esac
    exit 0 ;;
  start)
    [ "${2:-}" = "$NAME" ] || { echo "Error: No such container: ${2:-}" >&2; exit 1; }
    echo true >"$S/running"; echo "$NAME"; exit 0 ;;
  exec)
    shift
    [ "${1:-}" = -i ] && shift
    { [ "${1:-}" = "$NAME" ] && [ "$(cat "$S/running")" = true ]; } || { echo "Error: container ${1:-} is not running" >&2; exit 1; }
    shift
    [ "${1:-}" = pazmo-office ] || exit 127
    shift
    # The Office does not give what $S/withhold names (its run fails), e.g. "container mac-command".
    if [ -f "$S/withhold" ]; then
      case "$*" in "$(cat "$S/withhold")"*) echo "QA: the Office image does not give this" >&2; exit 1 ;; esac
    fi
    IMAGE=$(cat "$S/image")
    TREE=$(cat "$S/trees/${IMAGE##*:}") || exit 125
    exec @NODE@ "$TREE/bin/pazmo-office.mjs" "$@" ;;
esac
exit 125
SH
cat >"$L/brew/bin/colima" <<'SH'
#!/bin/sh
# QA stand-in for colima: `colima start pazmo-qa …` turns the test Office VM on, unless $HOME/.qa-office/colima-fails.
printf 't=%s %s\n' "$(cat "$HOME/qa/clock" 2>/dev/null || echo -)" "$*" >>"$HOME/qa/colima.log"
[ -f "$HOME/.qa-office/colima-fails" ] && { echo "QA: colima could not start the VM" >&2; exit 1; }
{ [ "${1:-}" = start ] && [ "${2:-}" = pazmo-qa ]; } || exit 1
echo on >"$HOME/.qa-office/vm"
SH
cat >"$L/brew/bin/sleep" <<'SH'
#!/bin/sh
# QA stand-in for sleep: moves the test clock $HOME/qa/clock by $1 seconds, runs the hooks $HOME/qa/at/<seconds>.sh the
# clock passes (SCRIPT_PID: the start script run that sleeps), then sleeps QA_SHORT (60) or QA_LONG (600) real seconds.
Q="$HOME/qa"
c=$(cat "$Q/clock")
n=$((c + $1))
echo "$n" >"$Q/clock"
printf 't=%s pid=%s sleep %s\n' "$c" "$PPID" "$*" >>"$Q/sleep.log"
for f in "$Q"/at/*.sh; do
  [ -f "$f" ] || continue
  t=${f##*/}; t=${t%.sh}; t=$(expr "$t" + 0)
  if [ "$t" -gt "$c" ] && [ "$t" -le "$n" ]; then
    printf 't=%s hook %s\n' "$t" "$(tr '\n' ';' <"$f")" >>"$Q/hooks.log"
    SCRIPT_PID=$PPID /bin/sh "$f"
    mv "$f" "$f.done"
  fi
done
# A guard: no test run goes past a test day.
if [ "$n" -gt 86400 ]; then kill -TERM "$PPID"; fi
if [ "$1" = 600 ]; then /bin/sleep "${QA_LONG:-0}"; else /bin/sleep "${QA_SHORT:-0}"; fi
SH
cat >"$L/brew/bin/curl" <<'SH'
#!/bin/sh
# QA wrapper of the real curl: each call and its exit status are lines of $HOME/qa/curl.log with the test clock.
printf 't=%s %s\n' "$(cat "$HOME/qa/clock" 2>/dev/null || echo -)" "$*" >>"$HOME/qa/curl.log"
/usr/bin/curl "$@"
s=$?
printf 't=%s exit %s\n' "$(cat "$HOME/qa/clock" 2>/dev/null || echo -)" "$s" >>"$HOME/qa/curl.log"
exit "$s"
SH
perl -pi -e 's|\@NODE\@|'"$NODE"'|' "$L/brew/bin/docker" || exit 2
chmod 755 "$L/brew/bin/docker" "$L/brew/bin/colima" "$L/brew/bin/sleep" "$L/brew/bin/curl" || exit 2

# ---- This branch's Hub in router mode (the hub's new version), behind a TLS front for https://hub.example.test.
mkdir -p "$L/hub" && chmod 700 "$L/hub" || exit 2
env PAZMO_HUB_PUBLIC_URL="$QA_HUB" PAZMO_HUB_LISTEN="127.0.0.1:$PORT" PAZMO_HUB_DATA_DIR="$L/hub" PAZMO_HUB_KIT_SOURCE=off \
  PAZMO_OFFICE_COMMIT="$HEAD_COMMIT" "$NODE" "$ROOT/bin/pazmo-hub.mjs" >"$L/hub.log" 2>&1 &
APP_PID=$!
BASE_URL="http://127.0.0.1:$PORT"
for _ in $(seq 1 600); do curl -s -o /dev/null -H "Host: hub.example.test" "$BASE_URL/" && break; sleep 1; done
curl -s -o /dev/null -H "Host: hub.example.test" "$BASE_URL/" || { echo "FAIL setup: app not ready"; tail -20 "$L/hub.log"; exit 2; }
cat >"$L/front.mjs" <<'JS'
// The router in front of the QA Hub: TLS for hub.example.test (a certificate of its own CA, made by the Hub's own TLS
// code), each request passed on as it came to the Hub.
import { createServer } from "node:https";
import { request } from "node:http";
import { writeFileSync } from "node:fs";
const [root, dir, portFile, up] = process.argv.slice(2);
const { ensureHubTls } = await import(root + "/src/hub/tls.ts");
const tls = ensureHubTls(dir, { ip: "127.0.0.1", dns: "hub.example.test" });
const s = createServer({ key: tls.keyPem, cert: tls.certPem }, (q, r) => {
  const o = request({ host: "127.0.0.1", port: Number(up), path: q.url, method: q.method, headers: q.headers }, (u) => {
    r.writeHead(u.statusCode, u.headers); u.pipe(r); });
  o.on("error", () => { r.writeHead(502); r.end(); });
  q.pipe(o);
});
await new Promise((done) => s.listen(0, "127.0.0.1", done));
writeFileSync(portFile, s.address().port + "\n");
process.on("SIGTERM", () => process.exit(0));
JS
"$NODE" "$L/front.mjs" "$ROOT" "$L/tls" "$L/front.port" "$PORT" >"$L/front.log" 2>&1 &
FRONT_PID=$!
for _ in $(seq 1 60); do [ -s "$L/front.port" ] && break; sleep 0.25; done
[ -s "$L/front.port" ] || { echo "FAIL setup: the TLS front did not start: $(tail -3 "$L/front.log")"; exit 2; }
printf 'cacert = "%s"\nconnect-to = "hub.example.test:443:127.0.0.1:%s"\n' "$L/tls/ca.pem" "$(cat "$L/front.port")" >"$L/curlrc.next"
printf 'cacert = "%s"\nconnect-to = "hub.example.test:443:127.0.0.1:%s"\n' "$L/tls/ca.pem" "$(free_port)" >"$L/curlrc.none"
curl -fsS -K "$L/curlrc.next" -o /dev/null "$QA_HUB/mac-files.sha256?name=pazmo-qa&launchctl=$QA_LAUNCHCTL" \
  || { echo "FAIL setup: the Hub's /mac-files.sha256 does not answer through the TLS front"; exit 2; }

export QA_LOGIN="$L" QA_ROOT="$ROOT" QA_HUB QA_LAUNCHCTL OLD_COMMIT HEAD_COMMIT
if [ "${1:-}" = "--serve" ]; then
  QA_SERVE=1 bash qa/mac-command-follows-hub.sh || exit 2
  echo "Serving $BASE_URL (Host: hub.example.test), https://hub.example.test through $L/curlrc.next"
  echo "Test home: $L/home.serve (Office on, image of $OLD_COMMIT). Log in with:"
  echo "  env -i HOME=$L/home.serve PATH=/usr/bin:/bin PAZMO_BREW_PREFIX=$L/brew QA_SHORT=1 QA_LONG=5 /bin/sh $L/home.serve/.pazmo/office-start.sh"
  echo "Redeploy the Office: echo localhost:5000/pazmo-office:$HEAD_COMMIT > $L/home.serve/.qa-office/image"
  echo "No login or secret is needed."
  wait "$APP_PID"; exit 0
fi
BASE_URL="$BASE_URL" bash qa/mac-command-follows-hub.sh; status=$?
cleanup; APP_PID=""; FRONT_PID=""; trap - EXIT
pid=$(lsof -ti "tcp:$PORT" 2>/dev/null | head -1)
echo "Left running: ${pid:+$pid $PORT}${pid:-none}"
exit $status
