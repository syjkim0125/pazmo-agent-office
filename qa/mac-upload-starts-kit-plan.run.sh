#!/usr/bin/env bash
set -u
# Whole QA run for docs/stories/mac-upload-starts-kit-plan.md (E1–E13 as far as the Hub, the Mac command and the login
# script show them), no model needed.
# Run: [QA_KIT_SOURCE=<a local git copy of the public kit>] [QA_EXAMPLES=E9] bash qa/mac-upload-starts-kit-plan.run.sh [--serve]
#   0. (checks only; QA_EXAMPLES=E9 runs only this) E9 and E6's Office-image bullet: five test Macs
#      ($T/login/home.a … home.e) as this version's install line leaves them (its own text writes
#      ~/.pazmo/bin/pazmo-office and ~/.pazmo/office-start.sh with QA's names and the hub https://hub.example.test, and
#      its own hub_guides the two claude guides), the Office VM then off and the Office container stopped. The next Hub
#      version is this commit's tree (`git archive HEAD`) with a line added to each claude guide, to the Mac command and
#      to the login script; "other" is that tree with one more line in the Mac command and the upload guide (an Office
#      image that gives what the Hub does not say). The test Office VM's docker and colima are stand-ins: `docker exec
#      pazmo-qa pazmo-office …` runs the Office of the image the container runs (this repository, the next version's
#      tree, or other). Two Hubs in router mode, as https://hub.example.test behind a local TLS front (the router; its
#      own CA): the next version's (from the next tree, announcing the next commit) and the base commit e8c50f7's (no
#      /mac-files.sha256). A test Mac reaches one of them, or none, by its ~/.curlrc (connect-to and the front's CA:
#      the test Mac's DNS and trust; the start script's own curl is unchanged). The checks then log in (launchd's
#      /bin/sh ~/.pazmo/office-start.sh) and read what the Mac has after it, and its ~/.pazmo/mac-files.log.
#   The PL's claude runs `~/.pazmo/bin/pazmo-office team plan …`, the Mac command the install line writes. Here that is
#   the real Mac command (generated from src/hub/installer.ts) in a test home ($T/home), whose Office VM docker is a
#   stand-in: `docker exec … pazmo-office container plan <action> …` runs this repository's Office CLI as `team plan
#   <action> … --data-dir <the Office data folder in QA_OFFICE>` (the words on standard input, as `container plan` takes
#   them). The test home also has the guides the install line puts in ~/.claude/skills (what `team upload --guide` and
#   `team finish --guide` print).
#   Three Hubs, one after another, each with its own CA and an empty data folder; test data made through each Hub's own
#   routes:
#   1. (checks only) The Hub of the base commit e8c50f7 (`git archive`, Hub only, kit off): E4's 옛 허브.
#   2. This branch's Hub before it has a kit (its kit source, a folder, is not there yet): E4's kit 없음. The first admin
#      as the PL with a paired test Mac "QA 맥북", the repos app-be and app-fe the PL registers (so owns), app-ops that the
#      test member QA 팀원 registers (the PL does not own it), the Mac's link to app-be and app-fe, QA 팀원 invited for
#      app-fe, the project "QA Mac 기획 프로젝트" (app-be, app-fe) and "QA 남의 레포 프로젝트" (app-be, app-ops). The Office
#      data folders: this Mac's (`mac connect`'s mac-link.json of "QA 맥북", app-be registered with `team add`, its link
#      file) and a second one for E4/E6's newer Mac (app-be registered; its Mac link comes when the checks pair it).
#   3. The same Hub started again on the same data, now with a clone of QA_KIT_SOURCE (never the network) as its kit.
#      Two kit plans, each followed by the PL Office's split proposal (app-be then app-fe) posted on the PL's app-be link
#      through kit-split-next and kit-split-result, as the Office does:
#        mac  started through POST /api/link/story/kit-plan-start on the PL's current Mac's link (what `team plan` sends)
#        web  started on the web's 새 Story (POST /projects/<id>/plans)
#      The checks then run `team plan` through the Mac command, and play the PL's app-be Office (kit-share-next,
#      kit-share-report, kit-share-merged on its link) between them.
#   --serve: Hubs 2 and 3 with their test data, without the checks; prints the address, the PL's sign-in proxy (for a
#   browser), the sessions' files, the test home and the Office data folders, and keeps Hub 3 running until stopped.
#   QA_SERVE_AT=oldhub or nokit with --serve keeps Hub 1 (the base commit's) or Hub 2 (no kit yet) running instead, with
#   its test data, for the PL's claude to meet E4's 옛 허브 or kit 없음.
# Needs an agent: E1, E2, E3, E4, E5, E6, E10, E11, E12, E13 (what the PL's claude says and sends in the conversation,
#   run with --serve and the guide in the test home; for E5's lost answer, `touch <test home>/.qa-lose-answer` before
#   "허브에 올려줘": the next start makes the plan and answers HUB_UNREACHABLE), quality: keyboard, quality: narrow (a
#   browser on the proxy --serve prints)
# Test passwords are random, kept in the temp folder and never printed; the link tokens stay in mode 600 files.
cd "$(git rev-parse --show-toplevel)" || exit 1
ROOT=$(pwd)
T=$(mktemp -d) || exit 1
T=$(cd "$T" && pwd -P) || exit 1
APP_PID=""
PROXY_PID=""
E9_PIDS=""
e9_stop() { local p; for p in $E9_PIDS; do pkill -P "$p" 2>/dev/null; kill "$p" 2>/dev/null; wait "$p" 2>/dev/null; done; E9_PIDS=""; }
cleanup() { if [ -n "$PROXY_PID" ]; then kill "$PROXY_PID" 2>/dev/null; fi; e9_stop
  if [ -n "$APP_PID" ]; then pkill -P "$APP_PID" 2>/dev/null; kill "$APP_PID" 2>/dev/null; fi; rm -rf "${T:?}"; }
trap cleanup EXIT
export PATH="$HOME/.nvm/versions/node/v24.19.0/bin:/opt/homebrew/opt/node@24/bin:$PATH"
MODE="${1:-}"
status=0

# ---- 0. E9 (and E6's Office-image bullet): a login after the Hub moved to its next version.
L="$T/login"
QA_NAME=pazmo-qa
QA_LAUNCHCTL="$ROOT/scripts/qa-fake-launchctl"
E9_HUB=https://hub.example.test
OLD_COMMIT=e8c50f799e2bab63be6f57f83411306271fa3ebe
THIS_COMMIT=$(git rev-parse HEAD) || exit 2
NEXT_COMMIT=$(printf 'qa next version after %s' "$THIS_COMMIT" | shasum | cut -c1-40)
OTHER_COMMIT=$(printf 'qa other image after %s' "$THIS_COMMIT" | shasum | cut -c1-40)
login_fixture() {
  local H NODE
  NODE=$(command -v node) || return 1
  mkdir -p "$L/next" "$L/other" "$L/old" "$L/brew/bin" || return 1
  # The next version's Office: each file it gives the Mac has one more line. "other": an Office image whose Mac command
  # and upload guide have one line more again (not what the next version's Hub says).
  for v in next other; do
    git archive HEAD | tar -x -C "$L/$v" && ln -s "$ROOT/node_modules" "$L/$v/node_modules" || return 1
    perl -0pi -e 's/^(const MAC_COMMAND = `#!\/bin\/sh\n)/$1# QA: the next version of the Mac command\n/m; s/^(const START_SCRIPT = `#!\/bin\/sh\n)/$1# QA: the next version of the login script\n/m' \
      "$L/$v/src/hub/installer.ts" || return 1
    [ "$(grep -c '^# QA: the next version of the' "$L/$v/src/hub/installer.ts")" = 2 ] || { echo "the $v version's installer.ts was not changed"; return 1; }
    for g in upload finish; do printf '\nQA 다음 버전: 이 안내가 바뀌었습니다.\n' >>"$L/$v/skills/pazmo-hub-$g/SKILL.md" || return 1; done
  done
  perl -0pi -e 's/^(# QA: the next version of the Mac command\n)/$1# QA: not what the hub says\n/m' "$L/other/src/hub/installer.ts" || return 1
  grep -q '^# QA: not what the hub says$' "$L/other/src/hub/installer.ts" || { echo "the other image's installer.ts was not changed"; return 1; }
  printf 'QA: 허브가 알려 주지 않은 줄입니다.\n' >>"$L/other/skills/pazmo-hub-upload/SKILL.md" || return 1
  # The base commit's Hub (no /mac-files.sha256).
  git archive "$OLD_COMMIT" | tar -x -C "$L/old" && ln -s "$ROOT/node_modules" "$L/old/node_modules" || return 1
  printf '%s\n' "localhost:5000/pazmo-office:$NEXT_COMMIT" >"$L/image.next"
  printf '%s\n' "localhost:5000/pazmo-office:$OTHER_COMMIT" >"$L/image.other"
  # The test Office VM's docker and colima.
  cat >"$L/brew/bin/docker" <<'SH'
#!/bin/sh
# QA stand-in for the test Office VM's docker (E9). Its state is the test Mac's own, in $HOME/.qa-office: vm (on|off),
# name (the Office container), running (true|false), image (the image the Office container runs) and trees/<commit>
# (the Office of that image's commit), and withhold (a run of the Office that fails). Every call is appended to
# $HOME/docker.log.
S="$HOME/.qa-office"
printf '%s\n' "$*" >>"$HOME/docker.log"
[ "${1:-}" = --host ] && shift 2
[ "$(cat "$S/vm")" = on ] || { echo "Cannot connect to the Docker daemon. Is the docker daemon running?" >&2; exit 1; }
NAME=$(cat "$S/name")
case "${1:-}" in
  version) echo 27.4.0; exit 0 ;;
  container)
    [ "${2:-}" = inspect ] && [ "${3:-}" = --format ] || exit 125
    [ "${5:-}" = "$NAME" ] || { echo "Error: No such container: ${5:-}" >&2; exit 1; }
    case "${4:-}" in
      '{{.State.Running}}') cat "$S/running" ;;
      '{{.Config.Image}}') cat "$S/image" ;;
      *) exit 125 ;;
    esac
    exit 0 ;;
  start)
    [ "${2:-}" = "$NAME" ] || { echo "Error: No such container: ${2:-}" >&2; exit 1; }
    echo true >"$S/running"
    echo "$NAME"
    exit 0 ;;
  exec)
    shift
    [ "${1:-}" = -i ] && shift
    { [ "${1:-}" = "$NAME" ] && [ "$(cat "$S/running")" = true ]; } || { echo "Error: container ${1:-} is not running" >&2; exit 1; }
    shift
    [ "${1:-}" = pazmo-office ] || exit 127
    shift
    # The Office image does not give what $S/withhold names (its run fails), e.g. "team finish --guide".
    if [ -f "$S/withhold" ] && [ "$*" = "$(cat "$S/withhold")" ]; then echo "QA: the Office image does not give this" >&2; exit 1; fi
    IMAGE=$(cat "$S/image")
    TREE=$(cat "$S/trees/${IMAGE##*:}") || exit 125
    exec @NODE@ "$TREE/bin/pazmo-office.mjs" "$@" ;;
esac
exit 125
SH
  perl -pi -e 's|\@NODE\@|'"$NODE"'|' "$L/brew/bin/docker" || return 1
  cat >"$L/brew/bin/colima" <<'SH'
#!/bin/sh
# QA stand-in for colima (E9): `colima start <the Office VM> …` turns the test Office VM on.
printf '%s\n' "$*" >>"$HOME/colima.log"
{ [ "${1:-}" = start ] && [ "${2:-}" = "$(cat "$HOME/.qa-office/name")" ]; } || exit 1
echo on >"$HOME/.qa-office/vm"
SH
  chmod 755 "$L/brew/bin/docker" "$L/brew/bin/colima" || return 1
  # The install line's own text: its Mac command and login script heredocs and its claude guide functions.
  node --input-type=module -e '
    const { installScript } = await import(process.argv[1] + "/src/hub/installer.ts");
    process.stdout.write(installScript({ hub: "https://hub.example.test", officeCommit: null }));' "$ROOT" >"$L/install.sh" || return 1
  heredoc() { sed -n "/<<'$1'\$/,/^$1\$/p" "$L/install.sh" | sed '1d;$d'; }
  # The install line's own vet_file (it takes the image's guide as it comes) and its guide functions: from vet_file to
  # the end of say_guide, the last of the guide functions it shares with the start script.
  awk '/^  vet_file\(\) \{$/ { p = 1 } p { print } p && /^  say_guide\(\) \{$/ { g = 1 } g && /^  }$/ { exit }' "$L/install.sh" >"$L/guides.sh"
  for f in vet_file hub_guides sha256_of kept_why hub_guide say_guide; do
    grep -q "^  $f() {\$" "$L/guides.sh" || { echo "no $f in the install line's guide functions"; return 1; }
  done
  for H in "$L/home.a" "$L/home.b" "$L/home.c" "$L/home.d" "$L/home.e"; do
    mkdir -p "$H/.pazmo/bin" "$H/.colima/$QA_NAME" "$H/.qa-office/trees" "$H/Library/LaunchAgents" && chmod 700 "$H" || return 1
    echo "$QA_NAME" >"$H/.qa-office/name"; echo on >"$H/.qa-office/vm"; echo true >"$H/.qa-office/running"
    echo "localhost:5000/pazmo-office:$THIS_COMMIT" >"$H/.qa-office/image"
    echo "$ROOT" >"$H/.qa-office/trees/$THIS_COMMIT"; echo "$L/next" >"$H/.qa-office/trees/$NEXT_COMMIT"
    echo "$L/other" >"$H/.qa-office/trees/$OTHER_COMMIT"
    # What the install line does (autostart, mac_command, then hub_guides once the Office runs this version), with
    # QA's names (PAZMO_QA_NAME=pazmo-qa, PAZMO_QA_LAUNCHCTL) and the hub the install line came from.
    heredoc START_EOF | sed -e "s|__NAME__|$QA_NAME|g" -e "s|__AGENT_LABEL__|com.$QA_NAME.container|g" -e "s|__LAUNCHCTL__|$QA_LAUNCHCTL|g" \
      -e "s|__HUB__|$E9_HUB|g" >"$H/.pazmo/office-start.sh" && chmod 0755 "$H/.pazmo/office-start.sh" || return 1
    heredoc COMMAND_EOF | sed -e "s|__NAME__|$QA_NAME|g" -e "s|__AGENT_LABEL__|com.$QA_NAME.container|g" -e "s|__LAUNCHCTL__|$QA_LAUNCHCTL|g" \
      >"$H/.pazmo/bin/pazmo-office" && chmod 0755 "$H/.pazmo/bin/pazmo-office" || return 1
    env -i HOME="$H" PATH=/usr/bin:/bin:/usr/sbin:/sbin BREW="$L/brew" CONTAINER="$QA_NAME" SOCKET="unix://$H/.colima/$QA_NAME/docker.sock" \
      /bin/sh -c 'office_docker() { "$BREW/bin/docker" --host "$SOCKET" "$@"; }; . "$1"; hub_guides' sh "$L/guides.sh" >"$H/install-guides.log" 2>&1 || return 1
    grep -q 'pazmo-hub-finish에 두었습니다' "$H/install-guides.log" || { echo "the install line's guides: $(tr '\n' '|' <"$H/install-guides.log")"; return 1; }
    # Then the Mac is shut down: at the next login the Office VM is off and the Office container stopped.
    echo off >"$H/.qa-office/vm"; echo false >"$H/.qa-office/running"
  done
  # home.a: the Office followed the Hub to the next version while the Mac was on, before it was shut down.
  echo "localhost:5000/pazmo-office:$NEXT_COMMIT" >"$L/home.a/.qa-office/image"
  # home.b: the PL changed the hub upload guide.
  printf '\nPL이 고친 줄: 이 팀은 올리기 전에 프로젝트 이름을 꼭 묻습니다.\n' >>"$L/home.b/.claude/skills/pazmo-hub-upload/SKILL.md"
  # home.c: the Office container runs an image that gives other files than the Hub says (E6).
  echo "localhost:5000/pazmo-office:$OTHER_COMMIT" >"$L/home.c/.qa-office/image"
  # home.d: the Office followed the Hub, but at the first logins the Hub cannot say (out of reach, then the base commit's).
  echo "localhost:5000/pazmo-office:$NEXT_COMMIT" >"$L/home.d/.qa-office/image"
  # home.e: the Office followed the Hub; in one login the network to the Hub comes up after the Office (a VPN).
  echo "localhost:5000/pazmo-office:$NEXT_COMMIT" >"$L/home.e/.qa-office/image"
}
# login_hubs: the next version's Hub and the base commit's, each in router mode (plain HTTP on 127.0.0.1) behind one
# TLS front that plays the router for https://hub.example.test with its own CA; then the ~/.curlrc lines a test Mac uses
# to reach either Hub, or none (a port nothing listens on).
login_hubs() { local v p ports _
  for v in next old; do
    p=$(node -e 'const s=require("net").createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})') || return 1
    mkdir -p "$L/hub.$v" && chmod 700 "$L/hub.$v" || return 1
    env PAZMO_HUB_PUBLIC_URL="$E9_HUB" PAZMO_HUB_LISTEN="127.0.0.1:$p" PAZMO_HUB_DATA_DIR="$L/hub.$v" PAZMO_HUB_KIT_SOURCE=off \
      PAZMO_OFFICE_COMMIT="$([ "$v" = next ] && echo "$NEXT_COMMIT" || echo "$OLD_COMMIT")" \
      node "$L/$v/bin/pazmo-hub.mjs" >"$L/hub.$v.log" 2>&1 &
    E9_PIDS="$E9_PIDS $!"
    for _ in $(seq 1 120); do curl -s -o /dev/null -H "Host: ${E9_HUB#https://}" "http://127.0.0.1:$p/" && break; sleep 0.5; done
    curl -s -o /dev/null -H "Host: ${E9_HUB#https://}" "http://127.0.0.1:$p/" || { echo "the $v Hub did not start: $(tail -3 "$L/hub.$v.log")"; return 1; }
    echo "$p" >"$L/hub.$v.port"
  done
  cat >"$L/front.mjs" <<'JS'
// The router in front of the E9 Hubs: TLS for hub.example.test (a certificate of its own CA, made by the Hub's own TLS
// code), each request passed on as it came to the Hub on the port this listener stands for.
import { createServer } from "node:https";
import { request } from "node:http";
import { writeFileSync } from "node:fs";
const [root, dir, portFile, ...ups] = process.argv.slice(2);
const { ensureHubTls } = await import(root + "/src/hub/tls.ts");
const tls = ensureHubTls(dir, { ip: "127.0.0.1", dns: "hub.example.test" });
const ports = [];
for (const up of ups) {
  const s = createServer({ key: tls.keyPem, cert: tls.certPem }, (q, r) => {
    const o = request({ host: "127.0.0.1", port: Number(up), path: q.url, method: q.method, headers: q.headers }, (u) => {
      r.writeHead(u.statusCode, u.headers); u.pipe(r); });
    o.on("error", () => { r.writeHead(502); r.end(); });
    q.pipe(o);
  });
  await new Promise((done) => s.listen(0, "127.0.0.1", done));
  ports.push(s.address().port);
}
writeFileSync(portFile, ports.join(" ") + "\n");
process.on("SIGTERM", () => process.exit(0));
JS
  node "$L/front.mjs" "$ROOT" "$L/tls" "$L/front.ports" "$(cat "$L/hub.next.port")" "$(cat "$L/hub.old.port")" >"$L/front.log" 2>&1 &
  E9_PIDS="$E9_PIDS $!"
  for _ in $(seq 1 60); do [ -s "$L/front.ports" ] && break; sleep 0.25; done
  read -r -a ports <"$L/front.ports" 2>/dev/null; [ "${#ports[@]}" = 2 ] || { echo "the TLS front did not start: $(tail -3 "$L/front.log")"; return 1; }
  printf 'cacert = "%s"\nconnect-to = "%s:443:127.0.0.1:%s"\n' "$L/tls/ca.pem" "${E9_HUB#https://}" "${ports[0]}" >"$L/curlrc.next"
  printf 'cacert = "%s"\nconnect-to = "%s:443:127.0.0.1:%s"\n' "$L/tls/ca.pem" "${E9_HUB#https://}" "${ports[1]}" >"$L/curlrc.old"
  p=$(node -e 'const s=require("net").createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})') || return 1
  printf 'cacert = "%s"\nconnect-to = "%s:443:127.0.0.1:%s"\n' "$L/tls/ca.pem" "${E9_HUB#https://}" "$p" >"$L/curlrc.none"
  curl -fsS -K "$L/curlrc.next" -o /dev/null "$E9_HUB/install.sh" || { echo "the next version's Hub does not answer through the TLS front"; return 1; }
}
if [ "$MODE" != --serve ]; then
  login_fixture || { echo "FAIL setup: E9's test Macs"; exit 2; }
  login_hubs || { echo "FAIL setup: E9's Hubs"; exit 2; }
  QA_PHASE=login QA_LOGIN="$L" E9_HUB="$E9_HUB" bash qa/mac-upload-starts-kit-plan.sh || status=1
  e9_stop
fi
if [ "${QA_EXAMPLES:-}" = E9 ]; then
  left=$(pgrep -f "$L/" | head -1)
  cleanup; trap - EXIT
  echo "Left running: ${left:-none}"
  exit $status
fi

KIT_SOURCE="${QA_KIT_SOURCE:-$HOME/.claude/plugins/marketplaces/pazmo-story-to-dev}"
git -C "$KIT_SOURCE" rev-parse --verify -q HEAD >/dev/null \
  || { echo "Not run: set QA_KIT_SOURCE to a local git copy of the public kit (never the network)"; exit 2; }
free_port() { node -e 'const s=require("net").createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})'; }
PORT="${PORT:-$(free_port)}"
BASE_URL="https://127.0.0.1:$PORT"
kgit() { git -C "$1" -c user.name="QA" -c user.email="qa@example.test" -c commit.gpgsign=false "${@:2}"; }

# The PL's clone of app-be, with an origin that names host and path as `team add` asks.
mkdir -p "$T/pl" && git init -q -b main "$T/pl/app-be" && kgit "$T/pl/app-be" commit -q --allow-empty -m init \
  && git -C "$T/pl/app-be" remote add origin https://example.test/team/app-be.git || { echo "FAIL setup: PL clone"; exit 2; }

# The test home: the Mac command the install line writes, with this run's names; the Office VM's docker is the stand-in.
mkdir -p "$T/home/.pazmo/bin" "$T/brew/bin" && chmod 700 "$T/home" || exit 2
node --input-type=module -e '
  const { installScript } = await import(process.argv[1] + "/src/hub/installer.ts");
  const m = /<<\x27COMMAND_EOF\x27\n([\s\S]*?)\nCOMMAND_EOF\n/.exec(installScript({ hub: "https://hub.example.test", officeCommit: null }));
  if (!m) { console.error("no Mac command in the install script"); process.exit(1); }
  process.stdout.write(m[1].replaceAll("__NAME__", "pazmo-office").replaceAll("__AGENT_LABEL__", "com.pazmo.office").replaceAll("__LAUNCHCTL__", "/usr/bin/false") + "\n");
' "$ROOT" >"$T/home/.pazmo/bin/pazmo-office" && chmod 755 "$T/home/.pazmo/bin/pazmo-office" || { echo "FAIL setup: the Mac command"; exit 2; }
cat >"$T/brew/bin/docker" <<'SH'
#!/bin/sh
# QA stand-in for the Office VM's docker: the Office container is on, and its `pazmo-office` is this repository's
# Office CLI on the Office data folder QA_OFFICE (`container plan` as `team plan`, the words on standard input).
[ "${1:-}" = --host ] && shift 2
case "${1:-}" in
  container) [ "${2:-}" = inspect ] && echo true; exit 0 ;;
  exec)
    shift
    input=""
    if [ "${1:-}" = -i ]; then input=1; shift; fi
    shift
    [ "${1:-}" = pazmo-office ] || exit 125
    shift
    case "$*" in
      "team upload --guide" | "team finish --guide" | "team plan --guide") exec node "$QA_ROOT/bin/pazmo-office.mjs" "$@" ;;
    esac
    [ "${1:-} ${2:-}" = "container plan" ] || exit 125
    shift 2
    # E5: while the test home has .qa-lose-answer, the next start reaches the Hub (the plan is made) but its answer is
    # lost on the way back, as when the Hub's reply never came: the Office says HUB_UNREACHABLE. The flag goes with it.
    if [ "${1:-}" = start ] && [ -n "$input" ] && [ -f "$HOME/.qa-lose-answer" ]; then
      rm -f "$HOME/.qa-lose-answer"
      node "$QA_ROOT/bin/pazmo-office.mjs" team plan "$@" --data-dir "$QA_OFFICE" --text - >"$HOME/.qa-lost-answer.out" 2>&1
      echo '{"code":"HUB_UNREACHABLE","error":"허브에 연결할 수 없습니다. 허브가 켜져 있고 같은 네트워크인지 확인해주세요."}' >&2
      exit 1
    fi
    if [ -n "$input" ]; then exec node "$QA_ROOT/bin/pazmo-office.mjs" team plan "$@" --data-dir "$QA_OFFICE" --text -; fi
    exec node "$QA_ROOT/bin/pazmo-office.mjs" team plan "$@" --data-dir "$QA_OFFICE" ;;
esac
exit 125
SH
chmod 755 "$T/brew/bin/docker"
# The guides the install line puts there: what the Office's `team upload --guide` and `team finish --guide` print.
for g in upload finish; do
  mkdir -p "$T/home/.claude/skills/pazmo-hub-$g" \
    && HOME="$T/home" PAZMO_BREW_PREFIX="$T/brew" QA_ROOT="$ROOT" "$T/home/.pazmo/bin/pazmo-office" team "$g" --guide \
      >"$T/home/.claude/skills/pazmo-hub-$g/SKILL.md" || { echo "FAIL setup: the $g guide"; exit 2; }
done

cat >"$T/fixture.mjs" <<'JS'
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
const [root, hub, stateDir, command, ...rest] = process.argv.slice(2);
const c = await import(join(root, "scripts/qa-hub-client.mjs"));
const t = c.hubTarget({ hub });
t.ca.push(readFileSync(process.env.HUB_CA, "utf8"));
const file = join(stateDir, "state.json");
const S = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
const csrfOf = (html) => /name="csrf" value="([^"]+)"/.exec(html)?.[1] ?? c.refuse("no csrf on the page");
const sessionOf = (a) => [a.headers["set-cookie"] ?? []].flat().map((l) => /^pazmo_hub=([^;]+)/.exec(l)?.[1]).find(Boolean);
const page = async (session, path) => (await c.hubRequest(t, "GET", path, { cookie: session })).text;
const form = (session, path, fields) => c.hubRequest(t, "POST", path, { cookie: session, body: new URLSearchParams(fields) });
const beat = (m) => c.macCall(t, m, "POST", "/api/mac/heartbeat", { state: "idle", detail: null, until: null });
const hubLine = () => readFileSync(join(stateDir, "..", "hub.log"), "utf8").split("\n").map((l) => { try { return JSON.parse(l); } catch { return null; } }).find((j) => j && j.adminInvite) ?? c.refuse("no adminInvite in the Hub's output");
const accept = async (token, email) => {
  const password = randomBytes(18).toString("base64url");
  const a = await c.hubRequest(t, "POST", `/invite/${token}`, { body: new URLSearchParams({ email, password, password2: password, label: "QA" }) });
  return sessionOf(a) ?? c.refuse(`the invite for ${email} was not accepted (${a.status})`);
};
const SPLIT = [["app-be", "결제 API를 더한다"], ["app-fe", "결제 화면을 만든다"]];
// The PL's Office proposes the split of plan `planId` on its app-be link, as the Office's split step posts it.
const proposeSplit = async (planId) => {
  const holder = randomBytes(16).toString("hex");
  const l = (await c.storyCall(t, S.links["app-be"], "POST", "/api/link/story/kit-split-next", { holder })).lease ?? c.refuse("kit-split-next gave no lease");
  if (l.plan.id !== planId) c.refuse(`kit-split-next leased another plan (${l.plan.title})`);
  const r = await c.storyCall(t, S.links["app-be"], "POST", "/api/link/story/kit-split-result", { holder, planId, leaseId: l.leaseId, revision: l.revision,
    result: { kind: "proposal", shares: SPLIT.map(([repo, text]) => ({ repoId: S.repos[repo], text })) } });
  c.report([["split revision", r.revision]]);
};
// An Office data folder as `mac connect` leaves it: the Mac link and app-be's link file (app-be was registered with
// `team add` before this step).
const writeOffice = async (office, clone, mac, token) => {
  const { writeMacLink } = await import(join(root, "src/team/mac.ts"));
  const { writeLinkConfig } = await import(join(root, "src/runtime/hub-link.ts"));
  const { locate } = await import(join(root, "src/cli/project.ts"));
  writeMacLink(office, mac);
  const { dataDir } = locate(clone, office);
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const line = hubLine();
  writeLinkConfig(dataDir, { hub: t.origin, caPem: readFileSync(process.env.HUB_CA, "utf8"), fingerprint: line.fingerprint ?? null,
    token, memberId: mac.memberId, memberName: mac.memberName, repoId: S.repos["app-be"], repoName: "app-be", macId: mac.macId });
};
await c.runFixture(async () => {
  if (command === "setup") {
    const token = /\/invite\/([A-Za-z0-9_-]{43})/.exec(hubLine().adminInvite)?.[1] ?? c.refuse("no invite link");
    S.pl = await accept(token, "qa-pl@example.test");
    const mac = await c.pairMac(t, S.pl, "QA 맥북");
    S.mac = mac.macToken; S.macId = mac.macId; S.plMember = { id: mac.memberId, name: mac.memberName };
    writeFileSync(join(stateDir, "mac-link.json"), JSON.stringify(mac), { mode: 0o600 });
    await beat(S.mac);
    S.repos = {}; S.links = {};
    for (const [repo] of SPLIT) {
      await form(S.pl, "/repos", { csrf: csrfOf(await page(S.pl, "/repos")), name: repo, remote: `https://example.test/team/${repo}.git` });
      S.repos[repo] = (await c.macCall(t, S.mac, "GET", "/api/mac/repos")).repos.find((r) => r.name === repo)?.repoId ?? c.refuse(`${repo} was not registered`);
      S.links[repo] = (await c.macCall(t, S.mac, "POST", "/api/mac/link", { repoId: S.repos[repo] })).token;
    }
    const inv = await form(S.pl, "/invites", { csrf: csrfOf(await page(S.pl, "/members")), name: "QA 팀원", email: "qa-member@example.test", repo: S.repos["app-fe"] });
    const mtoken = /\/invite\/([A-Za-z0-9_-]{43})/.exec(inv.text)?.[1] ?? c.refuse(`no invite link for QA 팀원 (${inv.status})`);
    S.member = await accept(mtoken, "qa-member@example.test");
    S.project = (await c.storyCall(t, S.links["app-be"], "POST", "/api/link/story/projects", { name: "QA Mac 기획 프로젝트", repos: SPLIT.map(([r]) => ({ repoId: S.repos[r], baseBranch: "main" })) })).projectId;
    // E4: app-ops, a repo only QA 팀원 owns (QA 팀원 registers it), and a project of app-be and app-ops, in which the PL
    // does not own every repo.
    await form(S.member, "/repos", { csrf: csrfOf(await page(S.member, "/repos")), name: "app-ops", remote: "https://example.test/team/app-ops.git" });
    S.repos["app-ops"] = /name="repo" value="([^"]+)">app-ops</.exec(await page(S.pl, "/members"))?.[1] ?? c.refuse("app-ops was not registered");
    S.otherProject = (await c.storyCall(t, S.links["app-be"], "POST", "/api/link/story/projects", { name: "QA 남의 레포 프로젝트",
      repos: ["app-be", "app-ops"].map((r) => ({ repoId: S.repos[r], baseBranch: "main" })) })).projectId;
    writeFileSync(join(stateDir, "session.pl"), S.pl, { mode: 0o600 });
    writeFileSync(join(stateDir, "session.member"), S.member, { mode: 0o600 });
    writeFileSync(join(stateDir, "link.app-be.header"), `Authorization: Bearer ${S.links["app-be"]}\n`, { mode: 0o600 });
    writeFileSync(join(stateDir, "repos.json"), JSON.stringify(S.repos));
  } else if (command === "office") {
    // E5 and the Mac command's checks: this Mac's Office data folder as `mac connect` leaves it.
    const [office, clone] = rest;
    await writeOffice(office, clone, JSON.parse(readFileSync(join(stateDir, "mac-link.json"), "utf8")), S.links["app-be"]);
  } else if (command === "mac2") {
    // E4, E6: the PL connects a newer Mac, "QA 맥북 2", whose Office has the second data folder: "QA 맥북" is no longer
    // the PL's current Mac.
    const [office, clone] = rest;
    const mac = await c.pairMac(t, S.pl, "QA 맥북 2");
    await beat(mac.macToken);
    const token = (await c.macCall(t, mac.macToken, "POST", "/api/mac/link", { repoId: S.repos["app-be"] })).token;
    await writeOffice(office, clone, mac, token);
    writeFileSync(join(stateDir, "link2.app-be.header"), `Authorization: Bearer ${token}\n`, { mode: 0o600 });
  } else if (command === "kitready") {
    if (!(await page(S.pl, `/projects/${S.project}/new-story`)).includes("진행합니다")) c.refuse("the new Story page names no kit version yet");
  } else if (command === "mac") {
    // The PL's claude starts a kit plan through the PL's current Mac's link (what `team plan` sends), then the split.
    await beat(S.mac);
    const started = await c.storyCall(t, S.links["app-be"], "POST", "/api/link/story/kit-plan-start",
      { projectId: S.project, title: "QA 결제 기능 (Mac에서 시작)", intent: "결제 기능을 만들고 싶습니다. 고객이 주문을 카드로 결제합니다.", direct: false });
    if (started.already !== false || started.path !== `/plans/${started.planId}`) c.refuse(`kit-plan-start answered ${JSON.stringify(started)}`);
    c.report([["plan", started.path]]);
    await proposeSplit(started.planId);
    writeFileSync(join(stateDir, "plan.mac"), started.planId);
  } else if (command === "web") {
    // The PL starts a kit plan on the web's 새 Story, then the split.
    await beat(S.mac);
    const made = await form(S.pl, `/projects/${S.project}/plans`, { csrf: csrfOf(await page(S.pl, `/projects/${S.project}/new-story`)), title: "QA 결제 기능 (웹에서 시작)", intent: "결제 기능을 만들고 싶습니다. 고객이 주문을 카드로 결제합니다." });
    const planId = /^\/plans\/([^/?#]+)$/.exec(made.headers.location ?? "")?.[1] ?? c.refuse(`POST /projects/<id>/plans answered ${made.status}`);
    c.report([["plan", `/plans/${planId}`]]);
    await proposeSplit(planId);
    writeFileSync(join(stateDir, "plan.web"), planId);
  } else c.refuse(`unknown command ${command}`);
  writeFileSync(file, JSON.stringify(S), { mode: 0o600 });
});
JS
# fixture <log name> <command…>: on the Hub at FX_URL (CA FX_CA), with the state folder FX_STATE.
fixture() { local name="$1"; shift
  HUB_CA="$FX_CA" node "$T/fixture.mjs" "$ROOT" "$FX_URL" "$FX_STATE" "$@" >"$FX_STATE/fixture.$name.log" 2>&1
  tail -1 "$FX_STATE/fixture.$name.log" | grep -q 'RESULT: OK' || { echo "FAIL setup: fixture $name:"; grep -m1 -A3 "RESULT: FAILED" "$FX_STATE/fixture.$name.log"; exit 2; }; }
# start_hub <bin/pazmo-office.mjs> <data folder> <port> <log> [VAR=value…]: one Hub in the background (APP_PID).
start_hub() { local bin="$1" data="$2" port="$3" log="$4"; shift 4
  env "$@" node "$bin" hub --host 127.0.0.1 --port "$port" --data-dir "$data" >"$log" 2>&1 &
  APP_PID=$!
  local ca="$data/team-hub/tls/ca.pem" _
  for _ in $(seq 1 600); do [ -f "$ca" ] && curl -s -o /dev/null --cacert "$ca" "https://127.0.0.1:$port/" && return 0; sleep 1; done
  echo "FAIL setup: app not ready"; tail -20 "$log"; exit 2; }
stop_hub() { local port="$1" _
  pkill -P "$APP_PID" 2>/dev/null; kill "$APP_PID" 2>/dev/null; wait "$APP_PID" 2>/dev/null; APP_PID=""
  for _ in $(seq 1 30); do lsof -ti "tcp:$port" >/dev/null 2>&1 || return 0; sleep 1; done
  echo "FAIL setup: the Hub on port $port did not stop"; exit 2; }
checks() { BASE_URL="$1" HUB_CA="$2" QA_STATE="$3" QA_PHASE="$4" E5_OFFICE="$5" QA_HOME="$T/home" QA_BREW="$T/brew" \
  QA_OFFICE2="$T/office2" QA_CLONE="$T/pl/app-be" QA_FIXTURE="$T/fixture.sh" QA_PROXY="${QA_PROXY:-}" bash qa/mac-upload-starts-kit-plan.sh || status=1; }
# proxy_start <Hub base URL> <its CA> <session file>: a local HTTP proxy that signs a browser (or the pinned axe CLI) in
# as that session on the Hub, which has its own CA; QA_PROXY is its address. GET and POST pass through, a POST's Origin
# set to the Hub's own; the Hub's cookies are not passed back.
proxy_start() { : >"$T/proxy.port"
  node -e '
const https = require("https"), http = require("http"), fs = require("fs");
const [base, caFile, sess, portFile] = process.argv.slice(1);
const up = new URL(base), ca = fs.readFileSync(caFile, "utf8"), cookie = "pazmo_hub=" + fs.readFileSync(sess, "utf8").trim();
const s = http.createServer((q, r) => {
  const h = { ...q.headers, host: up.host, cookie };
  if (q.headers.origin) h.origin = up.origin;
  const o = https.request({ host: up.hostname, port: up.port, path: q.url, method: q.method, headers: h, ca }, (u) => {
    const hs = { ...u.headers }; delete hs["set-cookie"]; r.writeHead(u.statusCode, hs); u.pipe(r); });
  o.on("error", () => { r.writeHead(502); r.end(); });
  q.pipe(o);
});
s.listen(0, "127.0.0.1", () => fs.writeFileSync(portFile, String(s.address().port)));
process.on("SIGTERM", () => process.exit(0));' "$1" "$2" "$3" "$T/proxy.port" 2>"$T/proxy.log" &
  PROXY_PID=$!
  local _; for _ in $(seq 1 40); do [ -s "$T/proxy.port" ] && break; sleep 0.25; done
  [ -s "$T/proxy.port" ] || { echo "FAIL setup: the sign-in proxy did not start: $(head -c 300 "$T/proxy.log")"; exit 2; }
  QA_PROXY="http://127.0.0.1:$(cat "$T/proxy.port")"; }
proxy_stop() { if [ -n "$PROXY_PID" ]; then kill "$PROXY_PID" 2>/dev/null; wait "$PROXY_PID" 2>/dev/null; PROXY_PID=""; fi; QA_PROXY=""; }
# serve_here <what>: --serve with QA_SERVE_AT: prints where things are and keeps this Hub running until stopped.
serve_here() { proxy_start "$FX_URL" "$FX_CA" "$FX_STATE/session.pl"
  echo "Serving $FX_URL (CA $FX_CA): $1"
  echo "  PL qa-pl@example.test in a browser (signed in): $QA_PROXY/board; session file $FX_STATE/session.pl"
  echo "  the test home (HOME for the PL's claude): $T/home, with PAZMO_BREW_PREFIX=$T/brew QA_ROOT=$ROOT QA_OFFICE=$2"
  wait "$APP_PID"; exit 0; }

# ---- 1. The base commit's Hub (E4: 옛 허브), checks only (or served with QA_SERVE_AT=oldhub).
if [ "$MODE" != --serve ] || [ "${QA_SERVE_AT:-}" = oldhub ]; then
  mkdir -p "$T/old/src" "$T/old/hub" "$T/old/state" "$T/old/office" && chmod 700 "$T/old/state" "$T/old/office" || exit 2
  git archive "$OLD_COMMIT" | tar -x -C "$T/old/src" && ln -s "$ROOT/node_modules" "$T/old/src/node_modules" \
    || { echo "FAIL setup: the base commit's Hub"; exit 2; }
  OLD_PORT=$(free_port)
  start_hub "$T/old/src/bin/pazmo-office.mjs" "$T/old/hub" "$OLD_PORT" "$T/old/hub.log" PAZMO_HUB_KIT_SOURCE=off
  FX_URL="https://127.0.0.1:$OLD_PORT" FX_CA="$T/old/hub/team-hub/tls/ca.pem" FX_STATE="$T/old/state"
  fixture setup setup
  node bin/pazmo-office.mjs team add --project "$T/pl/app-be" --data-dir "$T/old/office" >"$T/old/state/team-add.log" 2>&1 \
    || { echo "FAIL setup: team add: $(tail -1 "$T/old/state/team-add.log")"; exit 2; }
  fixture office office "$T/old/office" "$T/pl/app-be"
  [ "$MODE" = --serve ] && serve_here "the base commit's Hub (E4: 옛 허브)" "$T/old/office"
  checks "$FX_URL" "$FX_CA" "$T/old/state" oldhub "$T/old/office"
  stop_hub "$OLD_PORT"
fi

# ---- 2. This branch's Hub before its kit is there (E4: kit 없음), and the test data.
mkdir -p "$T/hub" "$T/state" "$T/office" "$T/office2" && chmod 700 "$T/state" "$T/office" "$T/office2" || exit 2
CA="$T/hub/team-hub/tls/ca.pem"
start_hub bin/pazmo-office.mjs "$T/hub" "$PORT" "$T/hub.log" PAZMO_HUB_KIT_SOURCE="$T/kit"
FX_URL="$BASE_URL" FX_CA="$CA" FX_STATE="$T/state"
fixture setup setup
for o in office office2; do
  node bin/pazmo-office.mjs team add --project "$T/pl/app-be" --data-dir "$T/$o" >"$T/state/team-add.$o.log" 2>&1 \
    || { echo "FAIL setup: team add: $(tail -1 "$T/state/team-add.$o.log")"; exit 2; }
done
fixture office office "$T/office" "$T/pl/app-be"
printf '#!/usr/bin/env bash\nset -u\nHUB_CA=%q node %q %q %q %q "$@"\n' "$CA" "$T/fixture.mjs" "$ROOT" "$BASE_URL" "$T/state" >"$T/fixture.sh"
[ "$MODE" = --serve ] && [ "${QA_SERVE_AT:-}" = nokit ] && serve_here "this branch's Hub before it has a kit (E4: kit 없음)" "$T/office"
[ "$MODE" = --serve ] || checks "$BASE_URL" "$CA" "$T/state" nokit "$T/office"
stop_hub "$PORT"

# ---- 3. The same Hub on the same data, now with its kit.
# The kit for the Hub: a full copy keeps its history; a shallow one becomes one commit with the same files.
if [ "$(git -C "$KIT_SOURCE" rev-parse --is-shallow-repository)" = false ]; then
  git clone -q --no-local -- "$KIT_SOURCE" "$T/kit" || { echo "FAIL setup: clone of QA_KIT_SOURCE"; exit 2; }
else
  git init -q -b main "$T/kit" && git -C "$KIT_SOURCE" archive HEAD | tar -x -C "$T/kit" && kgit "$T/kit" add -A \
    && kgit "$T/kit" commit -q -m "kit (QA base)" || { echo "FAIL setup: copy of QA_KIT_SOURCE"; exit 2; }
fi
start_hub bin/pazmo-office.mjs "$T/hub" "$PORT" "$T/hub2.log" PAZMO_HUB_KIT_SOURCE="$T/kit"
kit_ok=""; for _ in $(seq 1 40); do HUB_CA="$CA" node "$T/fixture.mjs" "$ROOT" "$BASE_URL" "$T/state" kitready 2>&1 | tail -1 | grep -q 'RESULT: OK' && { kit_ok=1; break; }; sleep 3; done
[ -n "$kit_ok" ] || { echo "FAIL setup: the Hub never showed its kit version"; tail -5 "$T/hub2.log"; exit 2; }
fixture mac mac
fixture web web
proxy_start "$BASE_URL" "$CA" "$T/state/session.pl"

if [ "$MODE" = --serve ]; then
  echo "Serving $BASE_URL (CA $CA); plans /plans/$(cat "$T/state/plan.mac") (Mac) and /plans/$(cat "$T/state/plan.web") (web)"
  echo "  PL qa-pl@example.test in a browser (signed in): $QA_PROXY/board"
  echo "  PL qa-pl@example.test: session in $T/state/session.pl; QA 팀원 qa-member@example.test: $T/state/session.member (cookie pazmo_hub)"
  echo "  the PL's Mac Office data folder (team plan --data-dir): $T/office; a newer Mac's: $T/office2 (fixture: bash $T/fixture.sh mac2 $T/office2 $T/pl/app-be)"
  echo "  the test home (HOME for the PL's claude): $T/home, with PAZMO_BREW_PREFIX=$T/brew QA_ROOT=$ROOT QA_OFFICE=$T/office"
  echo "  state (repo ids, link header): $T/state"
  wait "$APP_PID"; exit 0
fi
checks "$BASE_URL" "$CA" "$T/state" main "$T/office"
cleanup; APP_PID=""; PROXY_PID=""; trap - EXIT
pid=$(lsof -ti "tcp:$PORT" 2>/dev/null | head -1)
echo "Left running: ${pid:+$pid $PORT}${pid:-none}"
exit $status
