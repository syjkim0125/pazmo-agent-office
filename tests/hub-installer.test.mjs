import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync, chmodSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { HubStore } from "../src/hub/store.ts";
import { StoryBoard } from "../src/hub/story-store.ts";
import { startHubServer } from "../src/hub/server.ts";
import { linkApi } from "../src/hub/link-api.ts";
import { main } from "../src/hub/main.ts";
import { startHub } from "../src/hub/run.ts";
import { installScript, macCommandFile, startScriptFile } from "../src/hub/installer.ts";
import { launchAgentPath, launchAgentPlist } from "../src/team/launch-agent.ts";
import { startTestHub } from "./hub-fixture.mjs";
import { claudePlugin, PLUGIN_CASES } from "./claude-plugin-fixture.mjs";
// The hubs these tests start never look for the kit on the network (hub-story-runs-on-kit D10).
process.env.PAZMO_HUB_KIT_SOURCE = "off";

const PUBLIC = "https://pazmo-hub.apps.example.com";
const HOST = "pazmo-hub.apps.example.com";
const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const IMAGE = `ghcr.io/syjkim0125/pazmo-office:${COMMIT}`;
const INSTALLER = { officeCommit: COMMIT };

async function proxyHub(t, installer) {
  const db = new DatabaseSync(":memory:");
  const store = new HubStore(db);
  const hub = await startHubServer(
    { store, listen: { kind: "proxy", publicUrl: PUBLIC, host: "127.0.0.1", port: 0 }, ...(installer ? { installer } : {}) },
    linkApi(store, new StoryBoard(db)),
  );
  t.after(() => hub.close());
  const call = (method, path, { host = HOST } = {}) =>
    new Promise((resolve, reject) => {
      const req = request({ host: "127.0.0.1", port: hub.port, method, path, headers: { host } }, (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (c) => (text += c));
        res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, text }));
      });
      req.on("error", reject);
      req.end();
    });
  return { hub, call, store };
}

// One #!/bin/sh stands in for every tool. It records its arguments and the kind of its standard input (and a file's
// content), and answers from FAKE_* variables, so no test touches the real Homebrew, Colima, docker, keychain or network.
const FAKE = `#!/bin/sh
name=\${0##*/}
echo "$name $*" >> "$FAKE_LOG"
if [ -c /dev/stdin ]; then kind=char; elif [ -f /dev/stdin ]; then kind=file; cat > "$FAKE_LOG.in.$name"; elif [ -p /dev/stdin ]; then kind=pipe; cat > "$FAKE_LOG.in.$name"; else kind=other; fi
# office-commits-per-github-account: the authors the install line gives have a file of their own, beside the last input.
case "$name $*" in
  *" container git-authors") mv "$FAKE_LOG.in.$name" "$FAKE_LOG.authors"; if [ -f "$FAKE_LOG.kept.$name" ]; then mv "$FAKE_LOG.kept.$name" "$FAKE_LOG.in.$name"; fi ;;
  *) if [ "$kind" != char ] && [ -f "$FAKE_LOG.in.$name" ]; then cp "$FAKE_LOG.in.$name" "$FAKE_LOG.kept.$name"; fi ;;
esac
echo "$name $kind" >> "$FAKE_LOG.stdin"
# FAKE_STATUS_SEEN: each call notes the install line's record (~/.pazmo/install-status) as it is then
# (claude-plugin-installs-office T2).
if [ -n "\${FAKE_STATUS_SEEN:-}" ] && [ -f "$HOME/.pazmo/install-status" ]; then
  { echo "--- $name $*"; cat "$HOME/.pazmo/install-status"; } >> "$FAKE_LOG.status"
fi
# FAKE_SAY: what a dialog in the Office container prints besides, on both streams, as a login code, a token or the
# address that allows this Mac would be (claude-plugin-installs-office T2, E6).
if [ -n "\${FAKE_SAY:-}" ]; then
  case "$name $*" in
    *" container claude-login"* | *" container gh-login "* | *" mac connect "*) echo "$FAKE_SAY"; echo "$FAKE_SAY" >&2 ;;
  esac
fi
# FAKE_HUP_IN: the call whose words hold it is cut off by the Terminal window closing: the install line gets SIGHUP.
if [ -n "\${FAKE_HUP_IN:-}" ]; then
  case "$name $*" in
    *"$FAKE_HUP_IN"*) kill -HUP "$PPID"; exit 1 ;;
  esac
fi
if [ -n "\${FAKE_FAIL:-}" ]; then
  case "$name $*" in
    "$FAKE_FAIL"*) echo "fake $name failed" >&2; exit 1 ;;
  esac
fi
if [ -n "\${FAKE_FAIL_IN:-}" ]; then
  case "$name $*" in
    *"$FAKE_FAIL_IN"*) echo "fake $name failed" >&2; exit 1 ;;
  esac
fi
case "$name" in
  sleep)
    # The start script's looks ten minutes apart after its first half hour (mac-command-follows-hub): the first
    # FAKE_LONG_LOOKS of them pass, then a later run of the script takes over, as at the next login, and this one ends.
    if [ "$1" = 600 ]; then
      n=$(( $(cat "$FAKE_LOG.long-n" 2>/dev/null || echo 0) + 1 )); echo "$n" > "$FAKE_LOG.long-n"
      # FAKE_LONG_DROP: the record of the run is removed instead (mac disconnect, then the install line again).
      if [ "$n" -gt "\${FAKE_LONG_LOOKS:-0}" ]; then
        if [ -n "\${FAKE_LONG_DROP:-}" ]; then rm -f "$HOME/.pazmo/office-start.pid"; else echo 1 > "$HOME/.pazmo/office-start.pid"; fi
      fi
    fi ;;
  uname)
    case "$1" in
      -s) echo Darwin ;;
      -m) echo "\${FAKE_ARCH:-arm64}" ;;
    esac ;;
  hostname) echo "\${FAKE_HOSTNAME-Team-MacBook-Pro.local}" ;;
  # This user's own home as the directory service has it (QA's PAZMO_QA_NAME needs a HOME other than it).
  dscl) echo "NFSHomeDirectory: \${FAKE_ACCOUNT_HOME:-/Users/nobody-here}" ;;
  sysctl)
    # Without FAKE_HW_ARM64 it fails like an older Intel Mac's "unknown oid".
    if [ "$*" = "-n hw.optional.arm64" ] && [ -n "\${FAKE_HW_ARM64:-}" ]; then echo "$FAKE_HW_ARM64"; else exit 1; fi ;;
  arch)
    shift
    exec "$@" ;;
  brew)
    if [ "$1 $2" = "list --versions" ]; then
      case " \${FAKE_HAVE:-} " in
        *" $3 "*) echo "$3 1.0"; exit 0 ;;
      esac
      exit 1
    fi ;;
  security)
    # A keychain without certificates fails, as security does.
    if [ -n "\${FAKE_CERTS:-}" ]; then printf '%s\\n' "$FAKE_CERTS"; else echo "no certificate" >&2; exit 44; fi ;;
  colima)
    case "$*" in
      *" stat -c %g /var/run/docker.sock") echo "\${FAKE_GID-991}" ;;
    esac ;;
  git)
    # This Mac's own git: its user.name and user.email are FAKE_GIT_NAME and FAKE_GIT_EMAIL; unset, git has none (exit 1).
    case "$*" in
      "config --get user.name") if [ -n "\${FAKE_GIT_NAME+set}" ]; then printf '%s\\n' "$FAKE_GIT_NAME"; else exit 1; fi ;;
      "config --get user.email") if [ -n "\${FAKE_GIT_EMAIL+set}" ]; then printf '%s\\n' "$FAKE_GIT_EMAIL"; else exit 1; fi ;;
    esac ;;
  xcode-select)
    # FAKE_NO_CLT: a Mac without the command line developer tools, whose /usr/bin/git only offers to install them.
    if [ -n "\${FAKE_NO_CLT:-}" ]; then echo "xcode-select: error: unable to get active developer directory" >&2; exit 2; fi
    echo /Library/Developer/CommandLineTools ;;
  curl)
    # The hub's /mac-files.sha256 for the start script at login (mac-upload-starts-kit-plan T7): with FAKE_HUB_PORT, what a
    # real hub listening on that port of 127.0.0.1 answers for the URL's path (https://<FAKE_HUB_HOST>/..., sent with that
    # Host); else FAKE_LOG.sums when a test wrote one; else a hub out of reach. With FAKE_HUB_AWAY=<n>, the hub is out of
    # reach for the first n asks (counted in FAKE_LOG.curl-n), as on a Mac whose network to it comes up after the login.
    for a in "$@"; do url="$a"; done
    if [ -n "\${FAKE_HUB_AWAY:-}" ]; then
      n=$(( $(cat "$FAKE_LOG.curl-n" 2>/dev/null || echo 0) + 1 )); echo "$n" > "$FAKE_LOG.curl-n"
      if [ "$n" -le "$FAKE_HUB_AWAY" ]; then echo "curl: (6) Could not resolve host" >&2; exit 6; fi
    fi
    if [ -n "\${FAKE_HUB_PORT:-}" ]; then
      rest="\${url#https://$FAKE_HUB_HOST}"
      if [ "$rest" = "$url" ]; then echo "curl: (6) Could not resolve host" >&2; exit 6; fi
      exec /usr/bin/curl -fsS --max-time 10 -H "Host: $FAKE_HUB_HOST" "http://127.0.0.1:$FAKE_HUB_PORT$rest"
    fi
    if [ -f "$FAKE_LOG.sums" ]; then cat "$FAKE_LOG.sums"; exit 0; fi
    echo "curl: (6) Could not resolve host" >&2; exit 6 ;;
  launchctl)
    # launchd knows the earlier Office's agent while FAKE_LOADED is set, until a bootout (unless FAKE_STUCK).
    case "$1" in
      bootout) : > "$FAKE_LOG.bootout" ;;
      print)
        if [ -n "\${FAKE_LOADED:-}" ] && { [ ! -e "$FAKE_LOG.bootout" ] || [ -n "\${FAKE_STUCK:-}" ]; }; then exit 0; fi
        echo "Could not find service" >&2; exit 113 ;;
    esac ;;
  node)
    # The earlier Office's CLI: on while FAKE_OLD_ON is set until a stop; a stop with FAKE_OLD_BUSY is refused, as a
    # running Task refuses it; FAKE_OLD_STOP_FAILS refuses it for another reason.
    case "$2" in
      status)
        if [ -n "\${FAKE_OLD_ON:-}" ] && [ ! -e "$FAKE_LOG.stopped" ]; then echo '{"status":"running","execution":"live"}'
        else echo '{"status":"stopped","execution":"locked"}'; fi ;;
      stop)
        if [ -n "\${FAKE_OLD_BUSY:-}" ]; then echo '{"code":"TASK_ACTIVE","error":"A Task is running."}' >&2; exit 1; fi
        if [ -n "\${FAKE_OLD_STOP_FAILS:-}" ]; then echo '{"code":"UNKNOWN","error":"Office startup or recovery is still pending."}' >&2; exit 1; fi
        : > "$FAKE_LOG.stopped"
        echo '{"status":"stopped","execution":"locked"}' ;;
    esac ;;
  docker)
    # easy-tracker-setup E9: a TOKEN docker inherits, and with which command.
    if [ -n "\${TOKEN+set}" ]; then echo "$TOKEN | $*" >> "$FAKE_LOG.docker-token"; fi
    echo "DOCKER_CONFIG=\${DOCKER_CONFIG:-} COLIMA_HOME=\${COLIMA_HOME:-} DOCKER_HOST=\${DOCKER_HOST:-}" >> "$FAKE_LOG.env"
    shift 2
    # git in the Office container: every argument in brackets, so that one with spaces or quotes shows as it came.
    if [ "$1" = exec ] && [ "$3" = git ]; then printf '[%s]' "$@" >> "$FAKE_LOG.git"; echo >> "$FAKE_LOG.git"; fi
    # The Mac's own files as the Office image prints them for the start script at login (mac-upload-starts-kit-plan T5):
    # FAKE_LOG.file.<mac-command|start-script> when a test wrote one; without it the image is one from before them, which
    # does not know the action.
    if [ "$1" = exec ] && [ "$4" = container ] && { [ "$5" = mac-command ] || [ "$5" = start-script ]; }; then
      # FAKE_LATER_AFTER=<n>: once the Office was asked for its image more than n times, FAKE_LOG.later.<file> is what
      # it prints, as the later image it changed to has (mac-command-follows-hub).
      if [ -n "\${FAKE_LATER_AFTER:-}" ] && [ "$(cat "$FAKE_LOG.image-n" 2>/dev/null || echo 0)" -gt "$FAKE_LATER_AFTER" ] && [ -f "$FAKE_LOG.later.$5" ]; then
        cat "$FAKE_LOG.later.$5"; exit 0
      fi
      if [ -f "$FAKE_LOG.file.$5" ]; then cat "$FAKE_LOG.file.$5"; exit 0; fi
      echo '{"code":"ARGUMENT","error":"container needs an action"}' >&2; exit 1
    fi
    case "$1 $2" in
      "image inspect")
        if [ "$3" = --format ]; then echo "\${FAKE_LABEL-}"; elif [ "\${FAKE_IMAGE:-}" != 1 ]; then exit 1; fi ;;
      "container inspect")
        # FAKE_STATES ("<name>=true|false ..."): each container's running state by name; one not named is not there.
        if [ -n "\${FAKE_STATES+set}" ]; then
          for a in "$@"; do last="$a"; done
          for s in $FAKE_STATES; do
            case "$s" in
              "$last="*)
                # Asked for its image: FAKE_RUN_IMAGE, the image it was started from; with FAKE_RUN_IMAGES ("<image> ..."),
                # the next one of them at each ask, the last one from then on (an Office that changes version meanwhile).
                if [ "$4" = "{{.Config.Image}}" ] && [ -n "\${FAKE_RUN_IMAGES:-}" ]; then
                  n=$(( $(cat "$FAKE_LOG.image-n" 2>/dev/null || echo 0) + 1 )); echo "$n" > "$FAKE_LOG.image-n"
                  i=0; for img in $FAKE_RUN_IMAGES; do i=$((i + 1)); pick="$img"; [ "$i" -lt "$n" ] || break; done
                  echo "$pick"
                elif [ "$4" = "{{.Config.Image}}" ]; then echo "\${FAKE_RUN_IMAGE:-}"; else echo "\${s#*=}"; fi
                exit 0 ;;
            esac
          done
          echo "No such container" >&2; exit 1
        fi
        if [ -n "\${FAKE_CONTAINER:-}" ]; then echo "$FAKE_CONTAINER"; else echo "No such container" >&2; exit 1; fi ;;
      "run --rm")
        # A container of its own: what its command printed (its JSON result).
        if [ -n "\${FAKE_RUN_OUT:-}" ]; then echo "$FAKE_RUN_OUT"; fi ;;
      "exec pazmo-office" | "exec pazmo-office-previous")
        # The Office in the container refuses stop --team while FAKE_TASK says a Task runs, as the real one does. The
        # install line and the Mac command stop it held, so that the container does not start it again (--hold).
        case "$*" in
          *" stop --team --hold")
            if [ -n "\${FAKE_TASK:-}" ]; then echo '{"code":"TASK_ACTIVE","error":"A Task is running."}' >&2; exit 1; fi ;;
          # The Office's own restart of its team Office (claude-plugin-installs-office T7): refused the same way.
          *" mac restart")
            if [ -n "\${FAKE_TASK:-}" ]; then echo '{"code":"TASK_ACTIVE","error":"A Task is running."}' >&2; exit 1; fi ;;
          # The team Office in the container: running, or stopped for the first FAKE_TEAM_UP_AFTER asks (counted in
          # FAKE_LOG.team-n), as one its container's main process is still starting.
          *" status --team")
            n=$(( $(cat "$FAKE_LOG.team-n" 2>/dev/null || echo 0) + 1 )); echo "$n" > "$FAKE_LOG.team-n"
            if [ "$n" -le "\${FAKE_TEAM_UP_AFTER:-0}" ]; then echo '{"status":"stopped","execution":"locked"}'
            else echo '{"status":"running","execution":"live","engine":"team"}'; fi ;;
          # mac status in the Office: FAKE_STATUS_REFUSE is its refusal; else for the first FAKE_HUB_ON_AFTER asks (counted
          # in FAKE_LOG.status-n) FAKE_EXEC_OUT_EARLY, as before the Office's first heartbeat reached the hub; then FAKE_EXEC_OUT.
          *" container mac-status")
            if [ -n "\${FAKE_STATUS_REFUSE:-}" ]; then echo "$FAKE_STATUS_REFUSE" >&2; exit 1; fi
            n=$(( $(cat "$FAKE_LOG.status-n" 2>/dev/null || echo 0) + 1 )); echo "$n" > "$FAKE_LOG.status-n"
            if [ "$n" -le "\${FAKE_HUB_ON_AFTER:-0}" ]; then echo "$FAKE_EXEC_OUT_EARLY"
            elif [ -n "\${FAKE_EXEC_OUT:-}" ]; then echo "$FAKE_EXEC_OUT"; fi ;;
          *" team upload --guide" | *" team finish --guide")
            # The image's guide: FAKE_LOG.guide.<upload|finish> when a test wrote one, else a small one of that name.
            g="$5"
            if [ -f "$FAKE_LOG.guide.$g" ]; then cat "$FAKE_LOG.guide.$g"; else printf -- '---\nname: pazmo-hub-%s\ndescription: test guide\n---\n# %s\n' "$g" "$g"; fi ;;
          # team plan --guide prints the upload's guide (mac-upload-starts-kit-plan T3).
          *" team plan --guide") printf -- '---\nname: pazmo-hub-upload\ndescription: test guide\n---\n# upload\n' ;;
          # What the Office printed for the Mac command's team plan that sends no words.
          *" container plan "*) if [ -n "\${FAKE_EXEC_OUT:-}" ]; then echo "$FAKE_EXEC_OUT"; fi ;;
          # easy-tracker-setup T4: what the Office says tracker on has to ask; unset, an Office from before it.
          *" container tracker setup") if [ -n "\${FAKE_SETUP:-}" ]; then echo "$FAKE_SETUP"; else echo '{"code":"ARGUMENT","error":"container tracker needs an action"}' >&2; exit 1; fi ;;
          # tracker-records-kit-plans T9: the Office's lines for tracker on|off|status|guide.
          *" container tracker "*) if [ -n "\${FAKE_EXEC_OUT:-}" ]; then echo "$FAKE_EXEC_OUT"; fi ;;
          # office-commits-per-github-account: the GitHub addresses of the member's repos ("<address> ...").
          *" container git-addresses") for a in \${FAKE_ADDRESSES:-}; do echo "$a"; done ;;
          # my-turn-on-hub: the Office's lines for mac waiting.
          *" container mac-waiting") if [ -n "\${FAKE_EXEC_OUT:-}" ]; then echo "$FAKE_EXEC_OUT"; fi ;;
        esac ;;
      "exec -i")
        # What the Office printed for the Mac command's team upload, finish or plan.
        case "$*" in
          *" container upload"* | *" container finish "* | *" container plan "*) if [ -n "\${FAKE_EXEC_OUT:-}" ]; then echo "$FAKE_EXEC_OUT"; fi ;;
          # easy-tracker-setup T4: the token of a person who said yes. Each one's standard input is kept (FAKE_LOG.token.<n>);
          # it ends with the n-th of FAKE_CONNECT_EXITS (default 0) and, at 0, says FAKE_EXEC_OUT.
          *" container tracker-login --on"*)
            n=$(( $(cat "$FAKE_LOG.connect-n" 2>/dev/null || echo 0) + 1 )); echo "$n" > "$FAKE_LOG.connect-n"
            cat "$FAKE_LOG.in.$name" > "$FAKE_LOG.token.$n"
            i=0; end=0; for e in \${FAKE_CONNECT_EXITS:-0}; do i=$((i + 1)); if [ "$i" = "$n" ]; then end="$e"; fi; done
            if [ "$end" = 0 ] && [ -n "\${FAKE_EXEC_OUT:-}" ]; then echo "$FAKE_EXEC_OUT"; fi
            exit "$end" ;;
          # tracker-records-kit-plans T5: the Office's lines for tracker login; FAKE_TRACKER_EXIT is its exit status.
          *" container tracker-login") if [ -n "\${FAKE_EXEC_OUT:-}" ]; then echo "$FAKE_EXEC_OUT"; fi; exit "\${FAKE_TRACKER_EXIT:-0}" ;;
        esac ;;
    esac ;;
esac
exit 0
`;

// Written once and linked into every world: the fake learns which tool it is from the name it was called by.
const SHARED = realpathSync(mkdtempSync(join(tmpdir(), "hub-installer-fake-")));
const FAKE_FILE = join(SHARED, "fake");
writeFileSync(FAKE_FILE, FAKE);
chmodSync(FAKE_FILE, 0o755);
process.once("exit", () => rmSync(SHARED, { recursive: true, force: true }));

/** A temp world: a fake Homebrew prefix, a fake uname, sysctl, arch and security first on PATH, an empty HOME. */
function world(t, { macGit = true } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hub-installer-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const prefix = join(root, "brew");
  const fakebin = join(root, "fakebin");
  const home = join(root, "home");
  const log = join(root, "calls.log");
  for (const d of [join(prefix, "bin"), fakebin, home]) mkdirSync(d, { recursive: true });
  const put = (path) => symlinkSync(FAKE_FILE, path);
  for (const name of ["brew", "colima", "docker"]) put(join(prefix, "bin", name));
  // launchctl too: the real one would answer for this Mac's own Office.
  // open too: no test opens a browser (easy-tracker-setup T4).
  // curl too: the start script at login asks the hub what the Mac's files are (mac-upload-starts-kit-plan T7).
  for (const name of ["uname", "sysctl", "arch", "security", "hostname", "launchctl", "sleep", "dscl", "xcode-select", "curl", "open"]) put(join(fakebin, name));
  // This Mac's own git, unless the test reads the real one's configuration under this HOME (macGit: false).
  if (macGit) put(join(fakebin, "git"));
  writeFileSync(log, "");
  const calls = () => readFileSync(log, "utf8").split("\n").filter(Boolean);
  const stdinKinds = () => readFileSync(`${log}.stdin`, "utf8").split("\n").filter(Boolean);
  const input = (name) => readFileSync(`${log}.in.${name}`, "utf8");
  /** The git commands run in the Office container, each argument in brackets. */
  const containerGit = () => (existsSync(`${log}.git`) ? readFileSync(`${log}.git`, "utf8").split("\n").filter(Boolean) : []);
  const socket = `unix://${home}/.colima/pazmo-office/docker.sock`;
  /** The docker calls, with the Office VM's --host left out (every one has it: checked once by a test). */
  const docker = () => calls().filter((c) => c.startsWith("docker ")).map((c) => c.replace(`docker --host ${socket} `, "docker "));
  /** Runs the script like a person's terminal would, with no controlling terminal (detached) and no stdin unless piped. */
  function run(script, { env = {}, pipe = false } = {}) {
    const file = join(root, "install.sh");
    writeFileSync(file, script);
    return new Promise((resolve, reject) => {
      const child = spawn("/bin/sh", pipe ? [] : [file], {
        cwd: root,
        detached: true,
        stdio: [pipe ? "pipe" : "ignore", "pipe", "pipe"],
        timeout: 30_000,
        env: { PATH: `${fakebin}:/usr/bin:/bin`, HOME: home, LANG: "C", PAZMO_BREW_PREFIX: prefix, FAKE_LOG: log, ...env },
      });
      let stdout = "";
      let stderr = "";
      child.stdout.setEncoding("utf8").on("data", (c) => (stdout += c));
      child.stderr.setEncoding("utf8").on("data", (c) => (stderr += c));
      child.on("error", reject);
      child.on("close", (code, signal) => resolve({ code, signal, stdout, stderr, text: stdout + stderr }));
      if (pipe) {
        child.stdin.on("error", () => {});
        child.stdin.end(script);
      }
    });
  }
  return { root, prefix, home, log, socket, calls, docker, stdinKinds, input, containerGit, run };
}

const MAC_LINK = {
  version: 1,
  hub: PUBLIC,
  macId: "mac-1",
  macToken: "m".repeat(43),
  memberId: "member-1",
  memberName: "팀원",
  name: "Team-MacBook-Pro",
};

/**
 * What the earlier install line left on a Mac (E4): its Office's code in ~/.pazmo/office, Homebrew's node@24, the
 * LaunchAgent mac connect wrote (`agent: false` leaves it out) and the Mac connection in its data folder. `data`,
 * `node` and `cli` move them, as a LaunchAgent can name others.
 */
function earlierOffice(w, o = {}) {
  const node = o.node ?? join(w.prefix, "opt", "node@24", "bin", "node");
  const cli = o.cli ?? join(w.home, ".pazmo", "office", "bin", "pazmo-office.mjs");
  const data = o.data ?? join(w.home, ".local", "share", "pazmo-agent-office");
  mkdirSync(join(node, ".."), { recursive: true });
  symlinkSync(FAKE_FILE, node);
  mkdirSync(join(cli, ".."), { recursive: true });
  writeFileSync(cli, "// the earlier Office\n");
  const plist = launchAgentPath(w.home);
  if (o.agent !== false) {
    mkdirSync(join(plist, ".."), { recursive: true });
    writeFileSync(plist, launchAgentPlist({ node, cli, root: data, home: w.home }));
  }
  const link = join(data, "team", "mac-link.json");
  const text = `${JSON.stringify(o.link ?? MAC_LINK)}\n`;
  mkdirSync(join(link, ".."), { recursive: true, mode: 0o700 });
  writeFileSync(link, text, { mode: 0o600 });
  return { node, cli, data, plist, link, text };
}

const script = (o = {}) => installScript({ hub: PUBLIC, ...INSTALLER, ...o });
/** Colima and docker installed, the image on the VM and built from the hub's commit: a test switches one thing off. */
const READY = { FAKE_HAVE: "colima docker", FAKE_IMAGE: "1", FAKE_LABEL: COMMIT };
const CERT = "-----BEGIN CERTIFICATE-----\nMIIBfake\n-----END CERTIFICATE-----";
const exec = (rest) => `docker exec -i pazmo-office pazmo-office ${rest}`;
const GIT_IDENTITY = "docker exec pazmo-office pazmo-office container git-identity";
// office-commits-per-github-account: what this Mac's git is asked about, and its answers (standard input), last.
const GIT_ADDRESSES = "docker exec pazmo-office pazmo-office container git-addresses";
const GIT_AUTHORS = "docker exec -i pazmo-office pazmo-office container git-authors";

test("install.sh is served in OpenShift mode as text/plain with this hub's origin and commit, no repo or Git host, and is 404 in self-CA mode", async (t) => {
  const { hub, call, store } = await proxyHub(t, INSTALLER);
  const res = await call("GET", "/install.sh");
  assert.equal(res.status, 200, "no session needed");
  assert.equal(res.headers["content-type"], "text/plain; charset=utf-8");
  assert.equal(res.headers["x-content-type-options"], "nosniff");
  assert.equal(res.text, installScript({ hub: hub.url, ...INSTALLER }));
  assert.match(res.text, /^\s*HUB='https:\/\/pazmo-hub\.apps\.example\.com'$/m, "the hub's own origin");
  assert.match(res.text, new RegExp(`^\\s*IMAGE='ghcr\\.io/syjkim0125/pazmo-office:${COMMIT}'$`, "m"), "the image of the hub's commit");
  // D25: the script names no repo or Git host; the Office asks the hub for the member's own once the Mac is connected.
  const admin = store.acceptInvite(store.bootstrapAdmin(), "mac").member;
  store.addRepo(admin, "app-be", "https://github.example.com/team/app-be.git");
  store.addRepo(admin, "app-fe", "git@git.corp.example.com:team/app-fe.git");
  const after = (await call("GET", "/install.sh")).text;
  assert.equal(after, res.text, "a repo registered later changes nothing in it");
  assert.doesNotMatch(after, /GIT_HOSTS|github\.example\.com|git\.corp\.example\.com|app-be/);
  assert.equal((await call("GET", "/install.sh", { host: "evil.example.com" })).status, 421, "the Host check still comes first");
  assert.equal((await call("GET", "/install.sh", { host: "10.128.2.7:8080" })).status, 421);

  const plain = await proxyHub(t);
  assert.equal((await plain.call("GET", "/install.sh")).status, 404, "a proxy hub without an installer serves none");

  const lan = await startTestHub(t);
  const noScript = await lan.call("GET", "/install.sh");
  assert.equal(noScript.status, 404, "self-CA hub: a certificate the Mac does not trust cannot serve curl | sh");
  assert.doesNotMatch(noScript.text, /main "\$@"/);
});

test("the script passes sh -n and its last line is main \"$@\"", async (t) => {
  const w = world(t);
  for (const text of [script(), script({ officeCommit: null })]) {
    assert.equal(text.trimEnd().split("\n").at(-1), 'main "$@"');
    assert.match(text, /^set -eu$/m);
    assert.doesNotMatch(text, /\bsudo\b(?! sh -c 'set -e; t=)/, "sudo only inside the Office VM");
    for (const shell of ["/bin/sh", "/bin/dash", "/bin/bash"].filter(existsSync)) {
      const file = join(w.root, "syntax.sh");
      writeFileSync(file, text);
      const done = await new Promise((resolve) => {
        const child = spawn(shell, ["-n", file], { stdio: ["ignore", "pipe", "pipe"] });
        let err = "";
        child.stderr.on("data", (c) => (err += c));
        child.on("close", (code) => resolve({ code, err }));
      });
      assert.deepEqual(done, { code: 0, err: "" }, `${shell} -n`);
    }
  }
});

test("a download cut short runs nothing", async (t) => {
  const w = world(t);
  const lines = script().trimEnd().split("\n");
  // Every cut that loses the last line: either a syntax error or a function that was only defined, never called.
  for (let keep = 1; keep < lines.length; keep++) {
    const r = await w.run(`${lines.slice(0, keep).join("\n")}\n`, { env: READY });
    assert.deepEqual(w.calls(), [], `cut after line ${keep}: ${r.text}`);
  }
  // A cut inside the main block is a syntax error, not a quiet success.
  const half = await w.run(`${lines.slice(0, Math.floor(lines.length / 2)).join("\n")}\n`, { env: READY });
  assert.notEqual(half.code, 0);
});

const TOOLS = /^(brew|colima|docker|security) /;

test("on an Intel Mac it stops with exit 1 and runs no brew", async (t) => {
  const w = world(t);
  const r = await w.run(script(), { env: { FAKE_ARCH: "x86_64" } });
  assert.equal(r.code, 1);
  assert.match(r.text, /Apple Silicon Mac에서만 설치할 수 있습니다/);
  assert.equal(w.calls().some((c) => TOOLS.test(c)), false, w.calls().join("\n"));
});

test("a hub that names no Office commit stops before installing anything", async (t) => {
  const w = world(t);
  const r = await w.run(script({ officeCommit: null }), { env: READY });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /이 허브는 Office 버전을 알리지 않아 Office를 설치할 수 없습니다/);
  assert.equal(w.calls().some((c) => TOOLS.test(c)), false, w.calls().join("\n"));
  // A malformed commit is no commit.
  assert.match(script({ officeCommit: "main" }), /^\s*IMAGE=''$/m);
});

test("a Rosetta terminal on Apple Silicon (uname x86_64, hw.optional.arm64 1) installs and runs every brew as arm64; an Intel Mac answering 0 still stops", async (t) => {
  const w = world(t);
  const brew = join(w.prefix, "bin", "brew");
  const r = await w.run(script(), { env: { ...READY, FAKE_HAVE: "docker", FAKE_ARCH: "x86_64", FAKE_HW_ARM64: "1" } });
  assert.equal(r.code, 0, r.text);
  const calls = w.calls();
  assert.ok(calls.includes(`arch -arm64 ${brew} install colima`), calls.join("\n"));
  const lists = calls.filter((c) => c.startsWith("arch -arm64") && c.includes(" list --versions "));
  assert.equal(lists.length, 2, "brew list runs as arm64 too");
  assert.ok(w.docker().includes(exec(`mac connect --hub ${PUBLIC} --name Team-MacBook-Pro`)), "it runs to the end");

  const native = world(t);
  await native.run(script(), { env: { ...READY, FAKE_HAVE: "docker" } });
  assert.equal(native.calls().some((c) => /^(arch|sysctl) /.test(c)), false, "a native terminal needs neither");

  const intel = world(t);
  const refused = await intel.run(script(), { env: { ...READY, FAKE_ARCH: "x86_64", FAKE_HW_ARM64: "0" } });
  assert.equal(refused.code, 1);
  assert.match(refused.text, /Apple Silicon Mac에서만 설치할 수 있습니다/);
  assert.equal(intel.calls().some((c) => /^(brew|arch|colima|docker|security) /.test(c)), false, intel.calls().join("\n"));
});

test("without Homebrew it prints the official install command and stops with exit 1", async (t) => {
  const w = world(t);
  rmSync(join(w.prefix, "bin", "brew"));
  const r = await w.run(script());
  assert.equal(r.code, 1);
  assert.ok(r.text.includes('/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"'), r.text);
  assert.match(r.text, /설치한 뒤 이 명령을 다시 실행하세요/);
  assert.ok(r.text.includes(`curl -fsSL '${PUBLIC}/install.sh' | sh`), "the rerun command is shown too");
  assert.equal(w.calls().some((c) => TOOLS.test(c)), false);
  assert.ok(!r.text.includes("arch -arm64"), "a native terminal gets the plain command");

  // Under Rosetta the plain command would install Intel Homebrew into /usr/local, and the next run would still find
  // none in /opt/homebrew: the hint runs it as arm64.
  const rosetta = world(t);
  rmSync(join(rosetta.prefix, "bin", "brew"));
  const r2 = await rosetta.run(script(), { env: { FAKE_ARCH: "x86_64", FAKE_HW_ARM64: "1" } });
  assert.equal(r2.code, 1);
  assert.ok(
    r2.text.includes('  arch -arm64 /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"'),
    r2.text,
  );
  assert.ok(r2.text.includes(`curl -fsSL '${PUBLIC}/install.sh' | sh`));
});

test("only colima and docker are installed, only the missing ones; never node, git, gh or Claude Code", async (t) => {
  const w = world(t);
  const some = await w.run(script(), { env: { ...READY, FAKE_HAVE: "docker" } });
  assert.equal(some.code, 0, some.text);
  assert.deepEqual(w.calls().filter((c) => c.startsWith("brew install")), ["brew install colima"], "one line, only the missing ones");
  assert.deepEqual(
    w.calls().filter((c) => c.startsWith("brew list")),
    ["colima", "docker"].map((f) => `brew list --versions ${f}`),
  );
  // node@24 is named only as the node an earlier Office ran on, which a Mac the earlier install line set up has (E4).
  assert.match(script(), /^\s*for f in colima docker; do$/m);
  assert.deepEqual(script().match(/.*node@24.*/g), ['  OLD_NODE="$BREW/opt/node@24/bin/node"']);
  assert.doesNotMatch(script(), /claude-code|npm |brew install --cask|git clone/);

  const none = world(t);
  const all = await none.run(script(), { env: READY });
  assert.equal(all.code, 0, all.text);
  assert.deepEqual(none.calls().filter((c) => c.startsWith("brew install")), [], "nothing missing, nothing installed");
  // E1: the step is named in its place even when there is nothing to install.
  assert.match(all.stdout, /^==> 필요한 프로그램 설치\n필요한 프로그램이 이미 설치되어 있습니다\.\n==> Office 준비$/m);
});

test("the steps come in the planned order, and every login and mac connect runs in the Office container", async (t) => {
  const w = world(t);
  const r = await w.run(script(), { env: { ...READY, FAKE_HAVE: "" } });
  assert.equal(r.code, 0, r.text);
  const steps = r.stdout.split("\n").filter((l) => l.startsWith("==> "));
  assert.deepEqual(steps, ["==> 필요한 프로그램 설치", "==> Office 준비", "==> Claude 로그인", "==> GitHub 로그인", "==> 내 Mac 연결"]);
  const docker = w.docker();
  const last = docker.slice(-8);
  assert.deepEqual(last, [
    exec("container claude-login"),
    // D25: the Git hosts of this member's repos, which the Office asks the hub for (none before the Mac is connected).
    exec(`container gh-login --hub ${PUBLIC}`),
    exec(`mac connect --hub ${PUBLIC} --name Team-MacBook-Pro`),
    GIT_ADDRESSES,
    // D29: this Mac's git has no author here, so the Office takes the gh account's.
    GIT_IDENTITY,
    GIT_AUTHORS,
    // The claude guides for the PL's hub upload and result approval, from the image (T9).
    "docker exec pazmo-office pazmo-office team upload --guide",
    "docker exec pazmo-office pazmo-office team finish --guide",
  ]);
  // The Mac's own name for the Hub, not the container's; a Mac that gives none is "Mac".
  const unnamed = world(t);
  await unnamed.run(script(), { env: { ...READY, FAKE_HOSTNAME: "" } });
  assert.ok(unnamed.docker().includes(exec(`mac connect --hub ${PUBLIC} --name Mac`)), unnamed.docker().join("\n"));
  // Without a terminal there is none to give the container (-it needs one): -i only.
  assert.equal(docker.some((c) => c.includes(" -it ")), false);
  // E1: every step is named, in order, also when colima and docker are there already.
  const ready = world(t);
  const again = await ready.run(script(), { env: READY });
  assert.equal(again.code, 0, again.text);
  assert.deepEqual(
    again.stdout.split("\n").filter((l) => l.startsWith("==> ")),
    ["==> 필요한 프로그램 설치", "==> Office 준비", "==> Claude 로그인", "==> GitHub 로그인", "==> 내 Mac 연결"],
  );
});

test("D25: a GitHub login that fails stops the install at its step, before mac connect", async (t) => {
  const w = world(t);
  const r = await w.run(script(), { env: { ...READY, FAKE_FAIL_IN: "container gh-login" } });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /\[GitHub 로그인\] 단계에서 멈췄습니다/);
  assert.equal(w.docker().some((c) => c.includes("mac connect")), false);
});

test("Office 준비: the Office's own Colima VM, the company certificates, the hub's image and the Office container", async (t) => {
  const w = world(t);
  const r = await w.run(script(), { env: { ...READY, FAKE_IMAGE: "", FAKE_CERTS: CERT } });
  assert.equal(r.code, 0, r.text);
  assert.ok(
    w.calls().includes(
      `colima start pazmo-office --vm-type vz --cpu 2 --memory 4 --disk 20 --mount none --activate=false --ssh-config=false --ssh-agent=false --port-forwarder none`,
    ),
    w.calls().join("\n"),
  );
  // Every docker call goes to the Office VM's socket, with a configuration of its own: never ~/.docker (E8).
  assert.ok(w.calls().filter((c) => c.startsWith("docker ")).every((c) => c.startsWith(`docker --host ${w.socket} `)));
  const env = [...new Set(readFileSync(`${w.log}.env`, "utf8").split("\n").filter(Boolean))];
  assert.deepEqual(env, [`DOCKER_CONFIG=${w.home}/.pazmo/docker COLIMA_HOME=${w.home}/.colima DOCKER_HOST=`]);
  // The System keychain's certificates, into the VM's docker and the Office's data (D1).
  assert.ok(w.calls().includes("security find-certificate -a -p /Library/Keychains/System.keychain"));
  const vm = w.calls().find((c) => c.startsWith("colima ssh --profile pazmo-office -- sudo sh -c "));
  assert.ok(vm && /ghcr\.io docker\.io registry-1\.docker\.io/.test(vm) && vm.includes("/etc/docker/certs.d/$r"), vm);
  assert.equal(w.input("colima").trim(), CERT, "the VM gets the certificates on its standard input");
  assert.equal(w.input("docker").trim(), CERT, "so does the Office's data");
  const docker = w.docker();
  const at = (c) => docker.indexOf(c);
  assert.ok(at(`docker pull ${IMAGE}`) > at(`docker image inspect ${IMAGE}`), "pulled when the VM does not have it");
  assert.ok(docker.includes(`docker image inspect --format {{index .Config.Labels "org.opencontainers.image.revision"}} ${IMAGE}`));
  assert.ok(at("docker volume create pazmo-office-data") > at(`docker pull ${IMAGE}`));
  assert.ok(at(`docker run --rm -i -v pazmo-office-data:/home/node ${IMAGE} pazmo-office container ca`) > at("docker volume create pazmo-office-data"));
  assert.ok(w.calls().includes(`colima ssh --profile pazmo-office -- stat -c %g /var/run/docker.sock`));
  assert.ok(
    docker.includes(
      `docker run -d --name pazmo-office --init --stop-timeout 30 --log-opt max-size=10m --log-opt max-file=3 -v pazmo-office-data:/home/node -v /var/run/docker.sock:/run/docker.sock --group-add 991 ${IMAGE}`,
    ),
    docker.join("\n"),
  );
  assert.ok(at(exec("container claude-login")) > at(`docker run -d --name pazmo-office --init --stop-timeout 30 --log-opt max-size=10m --log-opt max-file=3 -v pazmo-office-data:/home/node -v /var/run/docker.sock:/run/docker.sock --group-add 991 ${IMAGE}`));
  // No token anywhere on a command line (E9): the logins happen inside the container.
  assert.equal(w.calls().some((c) => /token|-e |--env/i.test(c)), false);

  // No company certificate: an empty input, which removes them in the VM and the Office's data.
  const plain = world(t);
  const r2 = await plain.run(script(), { env: READY });
  assert.equal(r2.code, 0, r2.text);
  assert.equal(plain.input("colima"), "");
  assert.equal(plain.input("docker"), "");
  assert.equal(plain.docker().some((c) => c.startsWith("docker pull")), false, "an image the VM has is not pulled again");
});

test("an image under the tag that names another commit is refused", async (t) => {
  const w = world(t);
  const r = await w.run(script(), { env: { ...READY, FAKE_LABEL: "f".repeat(40) } });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /Office 이미지가 허브의 Office 버전\(0123456789abcdef0123456789abcdef01234567\)으로 만든 이미지가 아닙니다/);
  assert.match(r.stderr, /\[Office 준비\] 단계에서 멈췄습니다/);
  assert.equal(w.docker().some((c) => c.startsWith("docker run")), false);
});

test("a run again keeps the Office container on this image, replaces another version only when no Task runs, and starts a stopped one", async (t) => {
  const same = world(t);
  const r = await same.run(script(), { env: { ...READY, FAKE_CONTAINER: `${IMAGE} true` } });
  assert.equal(r.code, 0, r.text);
  assert.match(r.stdout, /Office가 이 버전으로 이미 켜져 있습니다/);
  assert.equal(same.docker().some((c) => /^docker (run -d|stop|rm) /.test(c)), false, same.docker().join("\n"));

  const old = world(t);
  const r2 = await old.run(script(), { env: { ...READY, FAKE_CONTAINER: "ghcr.io/syjkim0125/pazmo-office:old true" } });
  assert.equal(r2.code, 0, r2.text);
  const d = old.docker();
  const at = (c) => d.findIndex((x) => x.startsWith(c));
  assert.ok(at("docker exec pazmo-office pazmo-office stop --team --hold") >= 0, d.join("\n"));
  assert.ok(at("docker stop pazmo-office") > at("docker exec pazmo-office pazmo-office stop --team --hold"));
  assert.ok(at("docker rm pazmo-office") > at("docker stop pazmo-office"));
  assert.ok(at("docker run -d --name pazmo-office") > at("docker rm pazmo-office"));

  const busy = world(t);
  const r3 = await busy.run(script(), {
    env: { ...READY, FAKE_CONTAINER: "ghcr.io/syjkim0125/pazmo-office:old true", FAKE_FAIL_IN: "pazmo-office stop --team" },
  });
  assert.equal(r3.code, 1);
  assert.match(r3.stderr, /Office가 일하는 중이라 새 버전으로 바꾸지 않았습니다. 일이 끝난 뒤 설치 명령을 다시 실행하세요/);
  assert.equal(busy.docker().some((c) => /^docker (run -d|stop|rm) /.test(c)), false, "a Task under way is never cut");

  const stopped = world(t);
  const r4 = await stopped.run(script(), { env: { ...READY, FAKE_CONTAINER: `${IMAGE} false` } });
  assert.equal(r4.code, 0, r4.text);
  const s = stopped.docker();
  assert.equal(s.some((c) => c.includes("stop --team")), false);
  assert.ok(s.findIndex((c) => c === "docker rm pazmo-office") < s.findIndex((c) => c.startsWith("docker run -d --name pazmo-office")));

  const noGid = world(t);
  const r5 = await noGid.run(script(), { env: { ...READY, FAKE_GID: "" } });
  assert.equal(r5.code, 1);
  assert.match(r5.stderr, /Office VM의 docker 소켓을 확인하지 못했습니다/);
});

test("a failed step names the step and the rerun command and exits 1", async (t) => {
  const rerun = `curl -fsSL '${PUBLIC}/install.sh' | sh`;
  const cases = [
    ["brew install", { ...READY, FAKE_HAVE: "" }, "필요한 프로그램 설치", "colima start", "prefix"],
    ["colima start", READY, "Office 준비", "docker "],
    [`pull ${IMAGE}`, { ...READY, FAKE_IMAGE: "" }, "Office 준비", "volume create"],
    ["container claude-login", READY, "Claude 로그인", "gh-login"],
    ["container gh-login", READY, "GitHub 로그인", "mac connect"],
    ["mac connect", READY, "내 Mac 연결", "never"],
  ];
  for (const [fail, env, step, after, how] of cases) {
    const w = world(t);
    const r = await w.run(script(), { env: { ...env, ...(how === "prefix" ? { FAKE_FAIL: fail } : { FAKE_FAIL_IN: fail }) } });
    assert.equal(r.code, 1, `${fail}: ${r.text}`);
    assert.ok(r.stderr.includes(`[${step}] 단계에서 멈췄습니다`), `${fail}: names the step "${step}" on stderr: ${r.stderr}`);
    assert.ok(r.stderr.includes(rerun), `${fail}: gives the rerun command on stderr`);
    assert.equal(w.calls().some((c) => c.includes(after)), false, `${fail}: stops before "${after}"`);
  }
});

test("no step reviews this Mac's claude plugins or uses this Mac's claude, gh or git; of git only the author's name and email are read (D29)", async (t) => {
  const w = world(t);
  const r = await w.run(script(), { env: READY });
  assert.equal(r.code, 0, r.text);
  const own = w.calls().filter((c) => /^(claude|gh|git|node|npm) /.test(c) || c.includes("runner plugins"));
  assert.deepEqual(own, ["git config --get user.name", "git config --get user.email"], w.calls().join("\n"));
  assert.doesNotMatch(script(), /회사 플러그인 확인/);
});

// ---- D29: the commit author of the Office's git ----

const AUTHOR_COPIED = "Office의 커밋 작성자로 이 Mac의 git 이름과 이메일을 넣었습니다";
/** A git config in the Office container as the fake docker recorded it, each argument in brackets. */
const containerConfig = (key, value) => `[exec][pazmo-office][git][config][--global][--][${key}][${value}]`;

test("D29: 내 Mac 연결 puts this Mac's git name and email in the Office's git, each value one argument as it is (spaces, quotes and shell syntax), never printed; a run again copies them again", async (t) => {
  const w = world(t);
  const name = `Dev "Jay" O'Neil $(touch ${w.root}/pwned) \`touch ${w.root}/pwned\` ; x`;
  const email = `dev o'neil+"x"$HOME@author.invalid`;
  const r = await w.run(script(), { env: { ...READY, FAKE_GIT_NAME: name, FAKE_GIT_EMAIL: email } });
  assert.equal(r.code, 0, r.text);
  assert.deepEqual(w.containerGit(), [containerConfig("user.name", name), containerConfig("user.email", email)]);
  assert.equal(existsSync(join(w.root, "pwned")), false, "no value is run by a shell");
  assert.ok(r.stdout.includes(AUTHOR_COPIED), r.stdout);
  assert.equal(r.text.includes("author.invalid"), false, "the email is not printed");
  assert.equal(r.text.includes("O'Neil"), false, "nor the name");
  // Read outside any repo, after mac connect and before the claude guides; the gh account is not needed.
  const calls = w.calls();
  const at = (c) => calls.findIndex((line) => line.startsWith(c));
  assert.ok(at("git config --get user.name") > at(`docker --host ${w.socket} exec -i pazmo-office pazmo-office mac connect`), calls.join("\n"));
  assert.ok(at(`docker --host ${w.socket} exec pazmo-office pazmo-office team upload --guide`) > at(`docker --host ${w.socket} exec pazmo-office git config`));
  assert.equal(w.docker().includes(GIT_IDENTITY), false);
  assert.deepEqual(w.stdinKinds().filter((l) => l.startsWith("git ")), ["git char", "git char"]);

  // A run again copies what the Mac's git says now.
  writeFileSync(`${w.log}.git`, "");
  const again = await w.run(script(), { env: { ...READY, FAKE_GIT_NAME: "Dev Two", FAKE_GIT_EMAIL: "two@example.com" } });
  assert.equal(again.code, 0, again.text);
  assert.deepEqual(w.containerGit(), [containerConfig("user.name", "Dev Two"), containerConfig("user.email", "two@example.com")]);
});

test("D29: the real git's own configuration under HOME is read as git reads it (quoted values included)", async (t) => {
  if (!existsSync("/usr/bin/git")) return t.skip("no /usr/bin/git on this machine");
  const w = world(t, { macGit: false });
  writeFileSync(join(w.home, ".gitconfig"), '[user]\n\tname = "Dev \\"Q\\" O\'Neil  two spaces"\n\temail = dev@example.com\n');
  const r = await w.run(script(), { env: { ...READY, GIT_CONFIG_NOSYSTEM: "1" } });
  assert.equal(r.code, 0, r.text);
  assert.deepEqual(w.containerGit(), [containerConfig("user.name", `Dev "Q" O'Neil  two spaces`), containerConfig("user.email", "dev@example.com")]);
});

test("D29: a Mac whose git has no name or email, only one of them, or no usable git leaves what it lacks to the gh account in the Office container; a failed copy stops 내 Mac 연결", async (t) => {
  // None: nothing is copied, and the Office takes the gh account's (it says so itself, on the terminal).
  const none = world(t);
  const r = await none.run(script(), { env: READY });
  assert.equal(r.code, 0, r.text);
  assert.deepEqual(none.containerGit(), []);
  assert.ok(none.docker().includes(GIT_IDENTITY), none.docker().join("\n"));
  assert.equal(r.stdout.includes(AUTHOR_COPIED), false);

  // The name alone: copied, and the email comes from the gh account.
  const half = world(t);
  assert.equal((await half.run(script(), { env: { ...READY, FAKE_GIT_NAME: "Dev One" } })).code, 0);
  assert.deepEqual(half.containerGit(), [containerConfig("user.name", "Dev One")]);
  assert.ok(half.docker().includes(GIT_IDENTITY));

  // /usr/bin/git without the command line developer tools would only offer to install them: it is not run.
  const noTools = world(t, { macGit: false });
  writeFileSync(join(noTools.home, ".gitconfig"), "[user]\n\tname = Dev\n\temail = dev@example.com\n");
  const bare = await noTools.run(script(), { env: { ...READY, FAKE_NO_CLT: "1", GIT_CONFIG_NOSYSTEM: "1" } });
  assert.equal(bare.code, 0, bare.text);
  assert.deepEqual(noTools.containerGit(), []);
  assert.ok(noTools.docker().includes(GIT_IDENTITY));

  // A copy the container refuses stops the step, before the guides.
  const refused = world(t);
  const stop = await refused.run(script(), { env: { ...READY, FAKE_GIT_NAME: "Dev", FAKE_GIT_EMAIL: "dev@example.com", FAKE_FAIL_IN: "git config --global -- user.email" } });
  assert.equal(stop.code, 1);
  assert.match(stop.stderr, /\[내 Mac 연결\] 단계에서 멈췄습니다/);
  assert.equal(refused.docker().some((c) => c.endsWith(" --guide")), false);
});

// ---- office-commits-per-github-account: the commit author per GitHub address ----

const PERSONAL = "[user]\n\tname = Home Person\n\temail = home@example.net\n";
/** What the install line told the Office: [address, name, email] each (a trailing space is the Office's to trim). */
const authorsOf = (w) => {
  const lines = readFileSync(`${w.log}.authors`, "utf8").split("\n").slice(0, -1);
  return Array.from({ length: lines.length / 3 }, (_, i) => lines.slice(i * 3, i * 3 + 3).map((l) => l.trim()));
};

test("E1, E2, E5: this Mac's git is asked who commits at each GitHub address, its conditional settings for an https or ssh origin included; nothing on the Mac changes and no value is printed", async (t) => {
  if (!existsSync("/usr/bin/git")) return t.skip("no /usr/bin/git on this machine");
  const w = world(t, { macGit: false });
  const config = `${PERSONAL}[includeIf "hasconfig:remote.*.url:https://github.example.com/**"]\n\tpath = ~/.gitconfig-work\n[includeIf "hasconfig:remote.*.url:git@ssh.example.com:*/**"]\n\tpath = ~/.gitconfig-work\n[includeIf "hasconfig:remote.*.url:https://github.com/Acme/**"]\n\tpath = ~/.gitconfig-acme\n`;
  writeFileSync(join(w.home, ".gitconfig"), config);
  writeFileSync(join(w.home, ".gitconfig-work"), `[user]\n\tname = Work "Q" $(touch ${w.root}/pwned)\n\temail = work@example.com\n`);
  writeFileSync(join(w.home, ".gitconfig-acme"), "[user]\n\temail = me@acme.example\n");
  const env = { ...READY, GIT_CONFIG_NOSYSTEM: "1", TMPDIR: join(w.root, "tmp"), FAKE_ADDRESSES: "github.example.com ssh.example.com github.com github.example.com/Team github.com/Acme github.com/me" };
  mkdirSync(env.TMPDIR);
  const r = await w.run(script(), { env });
  assert.equal(r.code, 0, r.text);
  const work = [`Work Q $(touch ${w.root}/pwned)`, "work@example.com"];
  assert.deepEqual(authorsOf(w), [
    ["github.example.com", ...work],
    ["ssh.example.com", ...work],
    ["github.com", "Home Person", "home@example.net"],
    ["github.example.com/Team", ...work],
    ["github.com/Acme", "Home Person", "me@acme.example"],
    ["github.com/me", "Home Person", "home@example.net"],
  ]);
  assert.deepEqual(w.containerGit(), [containerConfig("user.name", "Home Person"), containerConfig("user.email", "home@example.net")]);
  assert.ok(r.stdout.includes(AUTHOR_COPIED), r.stdout);
  assert.doesNotMatch(r.text, /work@|home@|me@acme|Home Person/);
  assert.doesNotMatch(w.calls().join("\n").replaceAll(/git config --global.*/g, ""), /work@example|me@acme/, "nor in a command's arguments");
  assert.equal(existsSync(join(w.root, "pwned")), false);
  assert.equal(readFileSync(join(w.home, ".gitconfig"), "utf8"), config);
  assert.deepEqual(readdirSync(env.TMPDIR), [], "no folder is left");
  const docker = w.docker();
  assert.ok(docker.indexOf(GIT_AUTHORS) > docker.findLastIndex((c) => c.startsWith("docker exec pazmo-office git config")), "last");
});

test("a Mac whose git has an author only per GitHub address lacks nothing: the gh account is not used; one address without one, and it is", async (t) => {
  if (!existsSync("/usr/bin/git")) return t.skip("no /usr/bin/git on this machine");
  for (const [addresses, falls] of [["github.example.com", false], ["github.example.com github.com", true], ["", true]]) {
    const w = world(t, { macGit: false });
    writeFileSync(join(w.home, ".gitconfig"), '[includeIf "hasconfig:remote.*.url:https://github.example.com/**"]\n\tpath = ~/w\n');
    writeFileSync(join(w.home, "w"), "[user]\n\tname = Work\n\temail = work@example.com\n");
    const r = await w.run(script(), { env: { ...READY, GIT_CONFIG_NOSYSTEM: "1", FAKE_ADDRESSES: addresses } });
    assert.equal(r.code, 0, r.text);
    assert.equal(w.docker().includes(GIT_IDENTITY), falls, addresses);
    assert.equal(r.stdout.includes(AUTHOR_COPIED), !falls, addresses);
    assert.deepEqual(authorsOf(w), addresses ? addresses.split(" ").map((a) => (a === "github.com" ? [a, "", ""] : [a, "Work", "work@example.com"])) : []);
  }
});

test("an Office that cannot name the addresses or keep the authors stops 내 Mac 연결 rather than commit as someone else; a Mac without git leaves them", async (t) => {
  for (const cut of ["container git-addresses", "container git-authors"]) {
    const w = world(t);
    const r = await w.run(script(), { env: { ...READY, FAKE_GIT_NAME: "Dev", FAKE_GIT_EMAIL: "dev@example.com", FAKE_FAIL_IN: cut } });
    assert.equal(r.code, 1, cut);
    assert.match(r.stderr, /\[내 Mac 연결\] 단계에서 멈췄습니다/);
    assert.equal(r.stdout.includes(AUTHOR_COPIED), false);
  }
  const none = world(t, { macGit: false });
  assert.equal((await none.run(script(), { env: { ...READY, FAKE_NO_CLT: "1" } })).code, 0);
  assert.equal(none.docker().some((c) => c === GIT_ADDRESSES || c === GIT_AUTHORS), false);
});

// ---- E6: the Office starts again at login ----

const START_LABEL = "com.pazmo.office.container";
const VM_START =
  "colima start pazmo-office --vm-type vz --cpu 2 --memory 4 --disk 20 --mount none --activate=false --ssh-config=false --ssh-agent=false --port-forwarder none";

/** What launchd does at a login: runs the start script the install line wrote, with launchd's bare environment (no
 * PAZMO_BREW_PREFIX on a real Mac; here the fake prefix) and the fake tools. Only this run's calls are returned.
 * `file`: the script to run, when a test runs a copy of it. */
function login(w, env = {}, file = join(w.home, ".pazmo", "office-start.sh")) {
  writeFileSync(w.log, "");
  return new Promise((resolve, reject) => {
    const child = spawn("/bin/sh", [file], {
      cwd: "/",
      stdio: ["ignore", "pipe", "pipe"],
      // A login whose files are looked at again at each of its 30 looks (T7) runs some 700 short commands.
      timeout: 120_000,
      env: { PATH: `${join(w.root, "fakebin")}:/usr/bin:/bin`, HOME: w.home, PAZMO_BREW_PREFIX: w.prefix, FAKE_LOG: w.log, ...env },
    });
    let out = "";
    child.stdout.setEncoding("utf8").on("data", (c) => (out += c));
    child.stderr.setEncoding("utf8").on("data", (c) => (out += c));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, out, log: readFileSync(join(w.home, ".pazmo", "office-start.log"), "utf8") }));
  });
}

/** An installed world: the install line ran to the end, and the Office VM's folder is there as Colima keeps it. */
async function installed(t) {
  const w = world(t);
  const r = await w.run(script(), { env: READY });
  assert.equal(r.code, 0, r.text);
  mkdirSync(join(w.home, ".colima", "pazmo-office"), { recursive: true });
  return w;
}

test("E6: Office 준비 writes the Office's own LaunchAgent, which runs the start script at login and leaves the VM running; it is enabled, not loaded, and a run again writes the same", async (t) => {
  const w = world(t);
  const r = await w.run(script(), { env: READY });
  assert.equal(r.code, 0, r.text);
  assert.match(r.stdout, /==> Office 준비\n(?:.*\n)*이 Mac에 로그인할 때마다 Office가 저절로 켜집니다\.\n==> Claude 로그인/);
  const plist = join(w.home, "Library", "LaunchAgents", `${START_LABEL}.plist`);
  const start = join(w.home, ".pazmo", "office-start.sh");
  const text = readFileSync(plist, "utf8");
  assert.match(text, new RegExp(`<key>Label</key>\\s*<string>${START_LABEL.replaceAll(".", "\\.")}</string>`));
  assert.match(text, new RegExp(`<key>ProgramArguments</key>\\s*<array>\\s*<string>/bin/sh</string>\\s*<string>${start}</string>\\s*</array>`));
  assert.match(text, /<key>RunAtLoad<\/key>\s*<true\/>/);
  // colima start leaves the VM behind it: launchd must not end it with the script.
  assert.match(text, /<key>AbandonProcessGroup<\/key>\s*<true\/>/);
  assert.match(text, /<key>KeepAlive<\/key>\s*<false\/>/);
  assert.doesNotMatch(text, /StartInterval|EnvironmentVariables|token/i, "once per login, nothing of the member's in it");
  if (existsSync("/usr/bin/plutil")) {
    const lint = await new Promise((resolve) => {
      const child = spawn("/usr/bin/plutil", ["-lint", plist], { stdio: ["ignore", "pipe", "pipe"] });
      child.on("close", resolve);
    });
    assert.equal(lint, 0, "plutil -lint");
  }
  assert.equal(statSync(plist).mode & 0o777, 0o644);
  assert.equal(statSync(start).mode & 0o777, 0o755);
  // Never another LaunchAgent: the earlier Office's label is what E4 moves away. (The start script starts the same VM
  // as the install line: the login tests below see the same colima start.)
  assert.ok(w.calls().includes(VM_START));
  const launchctl = w.calls().filter((c) => c.startsWith("launchctl "));
  assert.deepEqual(launchctl.filter((c) => c.includes(START_LABEL)), [`launchctl enable gui/${process.getuid()}/${START_LABEL}`]);
  assert.equal(launchctl.some((c) => /^launchctl (bootstrap|bootout|kickstart|load)/.test(c)), false, "the Office is on: loaded at the next login");
  assert.equal(existsSync(launchAgentPath(w.home)), false, "no com.pazmo.office");

  const again = await w.run(script(), { env: READY });
  assert.equal(again.code, 0, again.text);
  assert.equal(readFileSync(plist, "utf8"), text);
  assert.deepEqual(readdirSync(join(w.home, "Library", "LaunchAgents")), [`${START_LABEL}.plist`], "no temporary file left");

  // A home path XML must escape is written escaped, and the script still runs from it.
  const odd = world(t);
  const home = join(odd.root, "home & <more>");
  mkdirSync(home);
  const r2 = await odd.run(script(), { env: { ...READY, HOME: home } });
  assert.equal(r2.code, 0, r2.text);
  assert.ok(readFileSync(join(home, "Library", "LaunchAgents", `${START_LABEL}.plist`), "utf8").includes(`<string>${odd.root}/home &amp; &lt;more&gt;/.pazmo/office-start.sh</string>`));

  // A step that failed before it writes none.
  const failed = world(t);
  await failed.run(script(), { env: { ...READY, FAKE_GID: "" } });
  assert.equal(existsSync(join(failed.home, "Library", "LaunchAgents", `${START_LABEL}.plist`)), false);
});

test("E6: at login the start script starts the Office VM when its docker does not answer, then the stopped Office container", async (t) => {
  const w = await installed(t);
  const r = await login(w, { FAKE_FAIL_IN: "version --format", FAKE_STATES: "pazmo-office=false" });
  assert.equal(r.code, 0, r.log);
  assert.equal(r.out, "", "everything goes to its log");
  const calls = w.calls();
  const docker = w.docker();
  assert.ok(calls.includes(VM_START), calls.join("\n"));
  assert.ok(calls.indexOf(VM_START) < calls.findIndex((c) => c.includes(" start pazmo-office") && c.startsWith("docker ")));
  assert.deepEqual(docker.slice(0, 4), [
    "docker version --format {{.Server.Version}}",
    "docker container inspect --format {{.State.Running}} pazmo-office-update",
    "docker container inspect --format {{.State.Running}} pazmo-office",
    "docker start pazmo-office",
  ]);
  // Then half an hour of looks, a minute apart, for an Office container that runs (T5, E9): this fake one never says it
  // does, so nothing is put in place and nothing else runs.
  assert.deepEqual(docker.slice(4), Array(30).fill("docker container inspect --format {{.State.Running}} pazmo-office"));
  // Then ten minutes apart until the logout (mac-command-follows-hub): the fake sleep ends it at the first.
  assert.deepEqual(calls.filter((c) => c.startsWith("sleep ")), [...Array(29).fill("sleep 60"), "sleep 600"]);
  // The Office VM's own docker, never ~/.docker (E8).
  assert.ok(calls.filter((c) => c.startsWith("docker ")).every((c) => c.startsWith(`docker --host ${w.socket} `)));
  const env = [...new Set(readFileSync(`${w.log}.env`, "utf8").split("\n").filter(Boolean))];
  assert.ok(env.includes(`DOCKER_CONFIG=${w.home}/.pazmo/docker COLIMA_HOME=${w.home}/.colima DOCKER_HOST=`), env.join("\n"));
  assert.match(r.log, /Office를 켰습니다/);
  // No tool reads anything but /dev/null.
  assert.deepEqual(w.stdinKinds().slice(-calls.length).filter((l) => !l.endsWith(" char")), []);

  // Logged out and in again with the VM and the Office on: nothing is started.
  const on = await login(w, { FAKE_STATES: "pazmo-office=true" });
  assert.equal(on.code, 0, on.log);
  assert.equal(w.calls().some((c) => c.startsWith("colima ") || / start pazmo-office$/.test(c)), false, w.calls().join("\n"));
  assert.match(on.log, /Office가 이미 켜져 있습니다/);
});

test("E6: at login the start script leaves an Office that is changing version to the container doing it, and takes back the earlier container a cut-off change left", async (t) => {
  const w = await installed(t);
  const busy = await login(w, { FAKE_STATES: "pazmo-office-update=true pazmo-office=false" });
  assert.equal(busy.code, 0, busy.log);
  assert.equal(w.docker().some((c) => /^docker (start|rename|run|rm) /.test(c)), false, w.docker().join("\n"));
  assert.match(busy.log, /새 버전으로 바뀌는 중/);

  const cut = await login(w, { FAKE_STATES: "pazmo-office-previous=false" });
  assert.equal(cut.code, 0, cut.log);
  const after = w.docker().filter((c) => !c.startsWith("docker container inspect "));
  assert.deepEqual(after.slice(-2), ["docker rename pazmo-office-previous pazmo-office", "docker start pazmo-office"]);
});

test("E6: at login the start script makes nothing new: without the Office VM or the Office container it says to run the install line, and a VM that does not start is tried five times", async (t) => {
  const w = await installed(t);
  const none = await login(w, { FAKE_STATES: "" });
  assert.equal(none.code, 1);
  assert.match(none.log, /Office 컨테이너가 없습니다. 설치 명령을 다시 실행하세요/);
  assert.equal(w.calls().some((c) => /^(docker .*(run|start|pull)|sleep) /.test(c.replace(`--host ${w.socket} `, ""))), false, w.calls().join("\n"));

  rmSync(join(w.home, ".colima", "pazmo-office"), { recursive: true });
  const noVm = await login(w, { FAKE_FAIL_IN: "version --format", FAKE_STATES: "pazmo-office=false" });
  assert.equal(noVm.code, 1);
  assert.match(noVm.log, /Office VM이 없습니다. 설치 명령을 다시 실행하세요/);
  assert.equal(w.calls().some((c) => c.startsWith("colima ")), false, "colima start would make a new VM");

  mkdirSync(join(w.home, ".colima", "pazmo-office"));
  const down = await login(w, { FAKE_FAIL_IN: "version --format", FAKE_FAIL: "colima start", FAKE_STATES: "pazmo-office=false" });
  assert.equal(down.code, 1);
  assert.equal(w.calls().filter((c) => c === VM_START).length, 5);
  assert.deepEqual(w.calls().filter((c) => c.startsWith("sleep ")), ["sleep 60", "sleep 60", "sleep 60", "sleep 60"]);
  assert.equal(w.docker().some((c) => c.startsWith("docker start")), false);
  assert.match(down.log, /Office를 켜지 못했습니다/);
});

// ---- T8: the Mac's own command, to disconnect the Office or remove it (roll back) ----

const ONE_OFF = (what) => `docker run --rm -v pazmo-office-data:/home/node ${IMAGE} pazmo-office container ${what}`;
const commandPath = (w) => join(w.home, ".pazmo", "bin", "pazmo-office");
const startFiles = (w) => [join(w.home, "Library", "LaunchAgents", `${START_LABEL}.plist`), join(w.home, ".pazmo", "office-start.sh")];

/** What a person types in a Mac terminal: `~/.pazmo/bin/pazmo-office <args>`, run as itself (its #!/bin/sh), with the
 * fake tools. Only this run's calls are kept. */
/** `input`: what the command gets on its standard input (a pipe); none (/dev/null) when it is not given. */
function command(w, args, env = {}, input) {
  writeFileSync(w.log, "");
  return new Promise((resolve, reject) => {
    const child = spawn(commandPath(w), args, {
      cwd: "/",
      stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
      timeout: 30_000,
      env: { PATH: `${join(w.root, "fakebin")}:/usr/bin:/bin`, HOME: w.home, PAZMO_BREW_PREFIX: w.prefix, FAKE_LOG: w.log, ...env },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (c) => (stdout += c));
    child.stderr.setEncoding("utf8").on("data", (c) => (stderr += c));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout, stderr, text: stdout + stderr }));
    if (input !== undefined) {
      child.stdin.on("error", () => {});
      child.stdin.end(input);
    }
  });
}
/** The Office on, started from the hub's image. */
const ON = { FAKE_STATES: "pazmo-office=true", FAKE_RUN_IMAGE: IMAGE, FAKE_RUN_OUT: '{"disconnected":true,"hubRevoked":true,"loginsRemoved":true}' };

test("T8: Office 준비 first puts the Mac's own command in ~/.pazmo/bin, also when a later part of the step fails; a run again writes the same", async (t) => {
  const w = world(t);
  const r = await w.run(script(), { env: READY });
  assert.equal(r.code, 0, r.text);
  const file = commandPath(w);
  const text = readFileSync(file, "utf8");
  assert.equal(statSync(file).mode & 0o777, 0o755);
  assert.match(text, /^#!\/bin\/sh\n/);
  const lint = spawnSync("/bin/sh", ["-n", file]);
  assert.equal(lint.status, 0, String(lint.stderr));
  assert.doesNotMatch(r.stdout, /pazmo-office mac disconnect|uninstall/, "the install's own lines are as before (E1)");
  const again = await w.run(script(), { env: READY });
  assert.equal(again.code, 0, again.text);
  assert.equal(readFileSync(file, "utf8"), text);
  assert.deepEqual(readdirSync(join(w.home, ".pazmo", "bin")), ["pazmo-office"], "no temporary file left");

  const failed = world(t);
  const f = await failed.run(script(), { env: { ...READY, FAKE_FAIL: "colima start" } });
  assert.equal(f.code, 1);
  assert.equal(readFileSync(commandPath(failed), "utf8"), text, "an install that stopped half way can be undone");

  const usage = await command(w, []);
  assert.equal(usage.code, 2);
  assert.match(usage.stderr, /사용법: ~\/\.pazmo\/bin\/pazmo-office mac disconnect \| uninstall/);
  for (const args of [["mac"], ["mac", "status", "--now"], ["status"], ["disconnect"], ["uninstall", "--now"]]) {
    const other = await command(w, args);
    assert.equal(other.code, 2, args.join(" "));
  }
  assert.deepEqual(w.calls(), [], "a command it does not know touches nothing");
});

test("T8: mac disconnect stops the Office as the install line does, stops its start at login, ends the hub connection and removes the logins on the Office's data in a container of its own, then removes the Office container", async (t) => {
  const w = await installed(t);
  for (const f of startFiles(w)) assert.ok(existsSync(f));
  writeFileSync(join(w.home, ".pazmo", "office-start.log"), "Office를 켰습니다.\n");
  const r = await command(w, ["mac", "disconnect"], ON);
  assert.equal(r.code, 0, r.text);
  assert.deepEqual(w.docker(), [
    "docker version --format {{.Server.Version}}",
    "docker container inspect --format {{.State.Running}} pazmo-office-update",
    "docker container inspect --format {{.State.Running}} pazmo-office-previous",
    "docker container inspect --format {{.Config.Image}} pazmo-office",
    "docker container inspect --format {{.State.Running}} pazmo-office",
    "docker exec pazmo-office pazmo-office stop --team --hold",
    "docker stop pazmo-office",
    ONE_OFF("disconnect"),
    "docker container inspect --format {{.State.Running}} pazmo-office",
    "docker rm pazmo-office",
    "docker container inspect --format {{.State.Running}} pazmo-office-previous",
  ]);
  // The Office VM's own docker, never ~/.docker (E8).
  assert.ok(w.calls().filter((c) => c.startsWith("docker ")).every((c) => c.startsWith(`docker --host ${w.socket} `)));
  assert.deepEqual(
    w.calls().filter((c) => c.startsWith("launchctl ")),
    [`launchctl bootout gui/${process.getuid()}/${START_LABEL}`],
    "the container Office's own job only, never the earlier Office's com.pazmo.office",
  );
  for (const f of startFiles(w)) assert.equal(existsSync(f), false, f);
  assert.equal(existsSync(join(w.home, ".pazmo", "office-start.log")), false);
  // The VM (the earlier Office runs its sandboxes there), the data volume (the clones) and the image stay.
  assert.equal(w.calls().some((c) => /^colima /.test(c) || / (volume rm|rmi|image rm|system prune)/.test(c)), false, w.calls().join("\n"));
  assert.ok(existsSync(commandPath(w)), "it can be run again");
  assert.match(r.stdout, /Office를 멈춥니다\n로그인할 때 Office 자동 실행을 지웠습니다\n이 Mac의 허브 연결을 끊고 Office를 지웠습니다/);
  assert.doesNotMatch(r.stdout, /hubRevoked/, "the result is read, not shown");
  // No tool reads anything but /dev/null.
  assert.deepEqual(w.stdinKinds().slice(-w.calls().length).filter((l) => !l.endsWith(" char")), []);

  // Run again: nothing of the Office is left to stop, and nothing is made.
  const again = await command(w, ["mac", "disconnect"], { FAKE_STATES: "" });
  assert.equal(again.code, 1);
  assert.match(again.stderr, /Office 컨테이너가 없어 Office 데이터에서는 아무것도 지우지 못했습니다/);
  assert.equal(w.docker().some((c) => /^docker (run|start|exec|rm|stop) /.test(c)), false, w.docker().join("\n"));
});

test("T8: uninstall (roll back) does the same but keeps this Mac's hub connection, and an Office stopped already is not asked to stop", async (t) => {
  const w = await installed(t);
  const r = await command(w, ["uninstall"], ON);
  assert.equal(r.code, 0, r.text);
  const docker = w.docker();
  assert.ok(docker.includes(ONE_OFF("uninstall")), docker.join("\n"));
  assert.equal(docker.some((c) => c.includes("container disconnect")), false);
  assert.ok(docker.indexOf("docker stop pazmo-office") < docker.indexOf(ONE_OFF("uninstall")), "no Office runs on the data then");
  assert.ok(docker.indexOf(ONE_OFF("uninstall")) < docker.indexOf("docker rm pazmo-office"));
  for (const f of startFiles(w)) assert.equal(existsSync(f), false, f);
  assert.match(r.stdout, /Office를 지웠습니다\. 이 Mac의 허브 연결은 지우지 않았습니다\. 이전 방식으로 되돌리려면 그 허브 \/mac의 설치 명령을 실행하세요\./);

  // Stopped already (and only the earlier container a cut-off change left): no stop --team, the same removal.
  const w2 = await installed(t);
  const stopped = await command(w2, ["uninstall"], { FAKE_STATES: "pazmo-office-previous=false", FAKE_RUN_IMAGE: IMAGE });
  assert.equal(stopped.code, 0, stopped.text);
  assert.equal(w2.docker().some((c) => / (exec|stop) /.test(c)), false, w2.docker().join("\n"));
  assert.ok(w2.docker().includes(ONE_OFF("uninstall")));
  assert.deepEqual(w2.docker().filter((c) => c.startsWith("docker rm ")), ["docker rm pazmo-office-previous"]);
});

test("T8: a Task under way, an Office changing version or a stop refused otherwise changes nothing", async (t) => {
  const w = await installed(t);
  const busy = await command(w, ["mac", "disconnect"], { ...ON, FAKE_TASK: "1" });
  assert.equal(busy.code, 1);
  assert.match(busy.stderr, /Office가 일하는 중이라 아무것도 바꾸지 않았습니다\. 일이 끝난 뒤 다시 실행하세요\./);
  const changed = () => w.docker().filter((c) => /^docker (stop|run|rm|start) /.test(c));
  assert.deepEqual(changed(), []);
  assert.deepEqual(w.calls().filter((c) => c.startsWith("launchctl ")), []);
  for (const f of startFiles(w)) assert.ok(existsSync(f), f);

  for (const states of ["pazmo-office-update=true pazmo-office=true", "pazmo-office-previous=true"]) {
    const updating = await command(w, ["uninstall"], { FAKE_STATES: states, FAKE_RUN_IMAGE: IMAGE });
    assert.equal(updating.code, 1, states);
    assert.match(updating.stderr, /새 버전으로 바뀌는 중이라 아무것도 바꾸지 않았습니다/);
    assert.equal(w.docker().some((c) => / (exec|stop|run|rm) /.test(c)), false, w.docker().join("\n"));
    for (const f of startFiles(w)) assert.ok(existsSync(f), f);
  }

  const refused = await command(w, ["uninstall"], { ...ON, FAKE_FAIL_IN: "stop --team" });
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /Office를 멈추지 못해 아무것도 바꾸지 않았습니다: fake docker failed/);
  assert.deepEqual(changed(), []);
  for (const f of startFiles(w)) assert.ok(existsSync(f), f);
});

test("T8: with the Office VM off it is started to reach the Office's data; with no Office VM there is nothing but the start at login to remove", async (t) => {
  const w = await installed(t);
  const off = await command(w, ["mac", "disconnect"], { FAKE_FAIL_IN: "version --format", FAKE_STATES: "pazmo-office=false", FAKE_RUN_IMAGE: IMAGE });
  assert.equal(off.code, 0, off.text);
  assert.ok(w.calls().includes(VM_START), w.calls().join("\n"));
  assert.equal(w.docker().some((c) => / (exec|stop|start) /.test(c)), false, "the Office container is not started for it");
  assert.ok(w.docker().includes(ONE_OFF("disconnect")));
  assert.ok(w.docker().includes("docker rm pazmo-office"));
  // The hub was not reached (no hubRevoked true): the Office is gone, and the person is sent to /mac.
  assert.match(off.stdout, /Office를 지웠습니다\. 허브에서는 이 Mac을 해제하지 못했으니 위의 안내대로 허브의 \/mac 화면에서 해제하세요/);
  assert.doesNotMatch(off.stdout, /허브 연결을 끊고/);

  const down = await installed(t);
  const fails = await command(down, ["mac", "disconnect"], { FAKE_FAIL_IN: "version --format", FAKE_FAIL: "colima start", FAKE_STATES: "pazmo-office=true" });
  assert.equal(fails.code, 1);
  assert.match(fails.stderr, /Office VM을 켜지 못해 아무것도 바꾸지 않았습니다/);
  for (const f of startFiles(down)) assert.ok(existsSync(f), f);

  const none = await installed(t);
  rmSync(join(none.home, ".colima", "pazmo-office"), { recursive: true });
  const r = await command(none, ["mac", "disconnect"], { FAKE_FAIL_IN: "version --format" });
  assert.equal(r.code, 0, r.text);
  assert.equal(none.calls().some((c) => c.startsWith("colima ")), false, "colima start would make a new VM");
  for (const f of startFiles(none)) assert.equal(existsSync(f), false, f);
  assert.match(r.stdout, /Office VM이 없어 지울 Office가 없습니다[^\n]*\n허브의 \/mac 화면에서 이 Mac을 해제하세요/);
  const u = await command(none, ["uninstall"], { FAKE_FAIL_IN: "version --format" });
  assert.equal(u.code, 0);
  assert.doesNotMatch(u.stdout, /해제하세요/);
});

test("T8: when the work on the Office's data fails, the Office container stays (stopped) for a run again, and the start at login is gone", async (t) => {
  const w = await installed(t);
  const r = await command(w, ["mac", "disconnect"], { ...ON, FAKE_FAIL_IN: "container disconnect" });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /Office 데이터에서 마치지 못했습니다\. 위의 메시지를 확인한 뒤 다시 실행하세요: ~\/\.pazmo\/bin\/pazmo-office mac disconnect/);
  assert.equal(w.docker().some((c) => c.startsWith("docker rm ")), false);
  for (const f of startFiles(w)) assert.equal(existsSync(f), false, "a stopped Office must not come back at the next login");
});

// ---- claude-plugin-installs-office T1: mac status, the hub's setup check from the Mac ----

const STATUS_OUT = `허브 ${PUBLIC}의 설치 확인\nMac 연결됨: 통과\nOffice 켜짐: 통과\n실행기 준비됨: 통과\n담당 레포 연결됨: 통과\nOffice 0123456 · 허브와 같음`;
/** Nothing a status must not do: start, stop, remove or make a container, start the VM, or touch the start at login. */
const changedNothing = (w) => {
  assert.equal(w.docker().some((c) => /^docker (start|stop|rm|rename|create|pull|volume|image rm) /.test(c) || / stop --team/.test(c)), false, w.docker().join("\n"));
  assert.equal(w.calls().some((c) => /^(colima|launchctl|brew) /.test(c)), false, w.calls().join("\n"));
  for (const f of startFiles(w)) assert.ok(existsSync(f), f);
};

test("claude-plugin-installs-office T1, D1: mac status asks the hub in the Office container when it is on, or in a container of its own on the Office's data when it is off, prints what the Office printed and changes nothing", async (t) => {
  const w = await installed(t);
  const commandText = readFileSync(commandPath(w), "utf8");
  const on = await command(w, ["mac", "status"], { FAKE_STATES: "pazmo-office=true", FAKE_EXEC_OUT: STATUS_OUT });
  assert.equal(on.code, 0, on.text);
  assert.equal(on.stdout, `${STATUS_OUT}\n`);
  assert.equal(on.stderr, "");
  assert.deepEqual(w.docker(), [
    "docker version --format {{.Server.Version}}",
    "docker container inspect --format {{.State.Running}} pazmo-office",
    "docker exec pazmo-office pazmo-office container mac-status",
  ]);
  assert.ok(w.calls().filter((c) => c.startsWith("docker ")).every((c) => c.startsWith(`docker --host ${w.socket} `)), "the Office VM's own docker");
  assert.deepEqual(w.stdinKinds().slice(-w.calls().length).filter((l) => !l.endsWith(" char")), [], "no tool reads anything but /dev/null");
  changedNothing(w);

  // The Office container stopped: its image, on the Office's data, in a container of its own.
  const off = await command(w, ["mac", "status"], { FAKE_STATES: "pazmo-office=false", FAKE_RUN_IMAGE: IMAGE, FAKE_RUN_OUT: STATUS_OUT });
  assert.equal(off.code, 0, off.text);
  assert.equal(off.stdout, `${STATUS_OUT}\n`);
  assert.deepEqual(w.docker(), [
    "docker version --format {{.Server.Version}}",
    "docker container inspect --format {{.State.Running}} pazmo-office",
    "docker container inspect --format {{.State.Running}} pazmo-office-previous",
    "docker container inspect --format {{.Config.Image}} pazmo-office",
    ONE_OFF("mac-status"),
  ]);
  changedNothing(w);

  // While the Office changes to the hub's version, the earlier one still on answers.
  const changing = await command(w, ["mac", "status"], { FAKE_STATES: "pazmo-office-update=true pazmo-office-previous=true", FAKE_EXEC_OUT: STATUS_OUT });
  assert.equal(changing.code, 0, changing.text);
  assert.ok(w.docker().includes("docker exec pazmo-office-previous pazmo-office container mac-status"), w.docker().join("\n"));
  changedNothing(w);

  // What the Office could not get from the hub is its own line, and the exit code is its.
  const refused = await command(w, ["mac", "status"], { FAKE_STATES: "pazmo-office=true", FAKE_FAIL_IN: "container mac-status" });
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /fake docker failed/);
  assert.equal(readFileSync(commandPath(w), "utf8"), commandText);
});

test("claude-plugin-installs-office T1: mac status with the Office VM off says so without starting it; with no Office VM or no Office container it says to run the install line", async (t) => {
  const w = await installed(t);
  const vmOff = await command(w, ["mac", "status"], { FAKE_FAIL_IN: "version --format", FAKE_STATES: "pazmo-office=false" });
  assert.equal(vmOff.code, 1);
  assert.equal(vmOff.stdout, "");
  assert.deepEqual(JSON.parse(vmOff.stderr), {
    code: "OFFICE_VM_OFF",
    error: "Office가 꺼져 있습니다(Office VM이 꺼져 있어 허브에 설치 확인을 묻지 못했습니다). 허브의 /mac 화면에 있는 설치 명령을 Mac 터미널에서 다시 실행하세요.",
  });
  assert.deepEqual(w.docker(), ["docker version --format {{.Server.Version}}"]);
  changedNothing(w);

  const gone = await command(w, ["mac", "status"], { FAKE_STATES: "" });
  assert.equal(gone.code, 1);
  assert.equal(JSON.parse(gone.stderr).code, "OFFICE_NONE");
  assert.match(gone.stderr, /Office 컨테이너가 없습니다\. 허브의 \/mac 화면에 있는 설치 명령을 Mac 터미널에서 다시 실행하세요\./);
  assert.equal(w.docker().some((c) => / (exec|run) /.test(c)), false, w.docker().join("\n"));
  changedNothing(w);

  rmSync(join(w.home, ".colima", "pazmo-office"), { recursive: true });
  const none = await command(w, ["mac", "status"], { FAKE_FAIL_IN: "version --format" });
  assert.equal(none.code, 1);
  assert.deepEqual(JSON.parse(none.stderr), {
    code: "OFFICE_NONE",
    error: "이 Mac에는 Office가 없습니다. 허브의 /mac 화면에 있는 설치 명령을 Mac 터미널에서 실행하세요.",
  });
  changedNothing(w);
});

// ---- claude-plugin-installs-office T7: mac restart, the Office on again from the Mac (E9, D15) ----

const STATUS_EARLY = STATUS_OUT.replace("Office 켜짐: 통과", "Office 켜짐: 아직: Office가 꺼져 있습니다. Mac 터미널에서 설치 명령을 다시 실행하세요.");
/** `mac restart` as a person types it, its counted asks (the team Office's state, the hub's check) starting over. */
function restart(w, env = {}) {
  for (const n of ["team-n", "status-n"]) rmSync(`${w.log}.${n}`, { force: true });
  return command(w, ["mac", "restart"], env);
}
/** Nothing a restart must make, remove or move: no container made or removed, no image, no start at login touched. */
const madeNothing = (w) => {
  assert.equal(w.docker().some((c) => /^docker (run|rm|stop|create|pull|volume|image|rmi) /.test(c) || / stop --team/.test(c)), false, w.docker().join("\n"));
  assert.equal(w.calls().some((c) => /^(launchctl|brew) /.test(c)), false, w.calls().join("\n"));
  for (const f of startFiles(w)) assert.ok(existsSync(f), f);
};

// ---- my-turn-on-hub: mac waiting, what the plugin's new-conversation hook asks ----

const WAITING_OUT = `허브에서 기다리는 것 1건:\n· 최종 리뷰 — 차단 API (app-be), 2일째 — ${PUBLIC}/plans/p1`;

test("my-turn-on-hub E2, E4: mac waiting asks the Office that is on (or the earlier one while the Office changes version) and prints what it printed; an Office VM or container that is off ends it quietly, starting nothing", async (t) => {
  const w = await installed(t);
  const on = await command(w, ["mac", "waiting"], { FAKE_STATES: "pazmo-office=true", FAKE_EXEC_OUT: WAITING_OUT });
  assert.equal(on.code, 0, on.text);
  assert.equal(on.stdout, `${WAITING_OUT}\n`);
  assert.equal(on.stderr, "");
  assert.deepEqual(w.docker(), [
    "docker version --format {{.Server.Version}}",
    "docker container inspect --format {{.State.Running}} pazmo-office",
    "docker exec pazmo-office pazmo-office container mac-waiting",
  ]);
  changedNothing(w);

  const changing = await command(w, ["mac", "waiting"], { FAKE_STATES: "pazmo-office-update=true pazmo-office-previous=true", FAKE_EXEC_OUT: WAITING_OUT });
  assert.equal(changing.code, 0, changing.text);
  assert.ok(w.docker().includes("docker exec pazmo-office-previous pazmo-office container mac-waiting"), w.docker().join("\n"));
  changedNothing(w);

  // E4: nothing is started for it, unlike mac status, and nothing is said.
  const off = await command(w, ["mac", "waiting"], { FAKE_STATES: "pazmo-office=false", FAKE_RUN_IMAGE: IMAGE, FAKE_RUN_OUT: WAITING_OUT });
  assert.deepEqual([off.code, off.stdout, off.stderr], [1, "", ""]);
  assert.equal(w.docker().some((c) => / (exec|run) /.test(c)), false, w.docker().join("\n"));
  changedNothing(w);
  const vmOff = await command(w, ["mac", "waiting"], { FAKE_FAIL_IN: "version --format", FAKE_STATES: "pazmo-office=true" });
  assert.deepEqual([vmOff.code, vmOff.stdout, vmOff.stderr], [1, "", ""]);
  assert.deepEqual(w.docker(), ["docker version --format {{.Server.Version}}"]);
  changedNothing(w);
  // The Office's own failure (a hub out of reach, an image from before mac-waiting) is its exit code.
  const refused = await command(w, ["mac", "waiting"], { FAKE_STATES: "pazmo-office=true", FAKE_FAIL_IN: "container mac-waiting" });
  assert.equal(refused.code, 1);
  assert.equal(refused.stdout, "");
});

test("claude-plugin-installs-office T7, E9, D15: mac restart has an Office that is on restart its team Office in its container, waits for it, and ends with the hub's Office 켜짐 row", async (t) => {
  const w = await installed(t);
  const r = await restart(w, { FAKE_STATES: "pazmo-office=true", FAKE_EXEC_OUT: STATUS_OUT });
  assert.equal(r.code, 0, r.text);
  assert.equal(r.stdout, "Office를 다시 켭니다\nOffice 켜짐: 통과\n");
  assert.equal(r.stderr, "");
  assert.deepEqual(w.docker(), [
    "docker version --format {{.Server.Version}}",
    "docker container inspect --format {{.State.Running}} pazmo-office-update",
    "docker container inspect --format {{.State.Running}} pazmo-office-previous",
    "docker container inspect --format {{.State.Running}} pazmo-office",
    "docker exec pazmo-office pazmo-office mac restart",
    "docker exec pazmo-office pazmo-office status --team",
    "docker exec pazmo-office pazmo-office container mac-status",
  ]);
  // The Office VM's own docker, never ~/.docker; nothing started that was on; no tool reads anything but /dev/null.
  assert.ok(w.calls().filter((c) => c.startsWith("docker ")).every((c) => c.startsWith(`docker --host ${w.socket} `)));
  assert.equal(w.calls().some((c) => /^(colima|sleep) /.test(c)), false, w.calls().join("\n"));
  assert.deepEqual(w.stdinKinds().slice(-w.calls().length).filter((l) => !l.endsWith(" char")), []);
  madeNothing(w);
  // The hub has not seen the restarted Office yet: asked again, ten seconds apart, until its row passes.
  const later = await restart(w, { FAKE_STATES: "pazmo-office=true", FAKE_HUB_ON_AFTER: "2", FAKE_EXEC_OUT_EARLY: STATUS_EARLY, FAKE_EXEC_OUT: STATUS_OUT });
  assert.equal(later.code, 0, later.text);
  assert.equal(later.stdout, "Office를 다시 켭니다\nOffice 켜짐: 통과\n");
  assert.equal(w.docker().filter((c) => c.endsWith(" container mac-status")).length, 3);
  assert.deepEqual(w.calls().filter((c) => c.startsWith("sleep ")), ["sleep 10", "sleep 10"]);
  // It never does: after about two minutes the row as the hub gives it, said as not seen yet.
  const never = await restart(w, { FAKE_STATES: "pazmo-office=true", FAKE_EXEC_OUT: STATUS_EARLY });
  assert.equal(never.code, 0, never.text);
  assert.equal(
    never.stdout,
    "Office를 다시 켭니다\nOffice는 켜졌지만 허브가 아직 켜진 Office를 보지 못했습니다. 몇 분 뒤 Office 상태를 보세요.\nOffice 켜짐: 아직: Office가 꺼져 있습니다. Mac 터미널에서 설치 명령을 다시 실행하세요.\n",
  );
  assert.equal(w.docker().filter((c) => c.endsWith(" container mac-status")).length, 12);
  assert.equal(w.calls().filter((c) => c === "sleep 10").length, 11);
  madeNothing(w);
});

test("claude-plugin-installs-office T7, E9, D15: mac restart starts the Office VM and the Office container that are off, as at login, and waits for the team Office its container starts", async (t) => {
  const w = await installed(t);
  const r = await restart(w, {
    FAKE_FAIL_IN: "version --format",
    FAKE_STATES: "pazmo-office=false",
    FAKE_TEAM_UP_AFTER: "2",
    FAKE_HUB_ON_AFTER: "1",
    FAKE_EXEC_OUT_EARLY: STATUS_EARLY,
    FAKE_EXEC_OUT: STATUS_OUT,
  });
  assert.equal(r.code, 0, r.text);
  assert.equal(r.stdout, "Office VM을 켭니다\nOffice를 켭니다\nOffice 켜짐: 통과\n");
  const calls = w.calls();
  assert.ok(calls.includes(VM_START), calls.join("\n"));
  assert.ok(calls.indexOf(VM_START) < calls.findIndex((c) => c.endsWith(" start pazmo-office") && c.startsWith("docker ")));
  assert.deepEqual(w.docker().slice(1), [
    "docker container inspect --format {{.State.Running}} pazmo-office-update",
    "docker container inspect --format {{.State.Running}} pazmo-office-previous",
    "docker container inspect --format {{.State.Running}} pazmo-office",
    "docker start pazmo-office",
    "docker exec pazmo-office pazmo-office status --team",
    "docker exec pazmo-office pazmo-office status --team",
    "docker exec pazmo-office pazmo-office status --team",
    "docker exec pazmo-office pazmo-office container mac-status",
    "docker exec pazmo-office pazmo-office container mac-status",
  ]);
  assert.deepEqual(calls.filter((c) => c.startsWith("sleep ")), ["sleep 5", "sleep 5", "sleep 10"]);
  // Nothing to restart in it: it was off.
  assert.equal(w.docker().some((c) => c.endsWith(" mac restart")), false);
  madeNothing(w);

  // A change of version the Mac's shutdown cut off half way left only the earlier container: it is the Office.
  const cut = await restart(w, { FAKE_STATES: "pazmo-office-previous=false", FAKE_EXEC_OUT: STATUS_OUT });
  assert.equal(cut.code, 0, cut.text);
  assert.deepEqual(w.docker().filter((c) => /^docker (rename|start) /.test(c)), ["docker rename pazmo-office-previous pazmo-office", "docker start pazmo-office"]);

  // A team Office that does not come up in two minutes is said so; the hub is not asked.
  const down = await restart(w, { FAKE_STATES: "pazmo-office=false", FAKE_TEAM_UP_AFTER: "100" });
  assert.equal(down.code, 1);
  assert.equal(down.stdout, "Office를 켭니다\n");
  assert.equal(JSON.parse(down.stderr).code, "OFFICE_NOT_ON");
  assert.equal(w.docker().filter((c) => c.endsWith(" status --team")).length, 24);
  assert.equal(w.docker().some((c) => c.endsWith(" container mac-status")), false);
});

test("claude-plugin-installs-office T7, E9: mac restart changes nothing under a Task, while the Office changes version, or with no Office; what it cannot start or ask is its refusal", async (t) => {
  const w = await installed(t);
  const changed = () => w.docker().filter((c) => /^docker (start|stop|rm|rename|run) /.test(c) || c.endsWith(" status --team") || c.endsWith(" mac-status"));
  const refusal = (r) => (assert.equal(r.code, 1, r.text), JSON.parse(r.stderr.trim().split("\n").at(-1)));

  const busy = await restart(w, { FAKE_STATES: "pazmo-office=true", FAKE_TASK: "1", FAKE_EXEC_OUT: STATUS_OUT });
  assert.deepEqual(refusal(busy), { code: "TASK_ACTIVE", error: "Office가 일하는 중이라 다시 켜지 않았습니다. 일이 끝난 뒤 다시 실행하세요." });
  assert.equal(busy.stdout, "Office를 다시 켭니다\n");
  assert.deepEqual(changed(), []);

  const failed = await restart(w, { FAKE_STATES: "pazmo-office=true", FAKE_FAIL_IN: " mac restart" });
  assert.equal(refusal(failed).code, "OFFICE_RESTART");
  assert.deepEqual(changed(), []);

  for (const states of ["pazmo-office-update=true pazmo-office=true", "pazmo-office-previous=true"]) {
    const updating = await restart(w, { FAKE_STATES: states });
    assert.deepEqual(refusal(updating), {
      code: "OFFICE_CHANGING",
      error: "Office가 새 버전으로 바뀌는 중이라 다시 켜지 않았습니다. 바뀐 Office는 저절로 켜집니다. 몇 분 뒤 Office 상태를 보세요.",
    });
    assert.equal(updating.stdout, "");
    assert.equal(w.docker().some((c) => / (exec|start|rename) /.test(c)), false, w.docker().join("\n"));
  }

  const gone = await restart(w, { FAKE_STATES: "" });
  assert.deepEqual(refusal(gone), { code: "OFFICE_NONE", error: "Office 컨테이너가 없습니다. 허브의 /mac 화면에 있는 설치 명령을 Mac 터미널에서 다시 실행하세요." });
  assert.equal(w.docker().some((c) => / (exec|start|run|create) /.test(c)), false, w.docker().join("\n"));

  const noStart = await restart(w, { FAKE_STATES: "pazmo-office=false", FAKE_FAIL: "docker --host" + ` ${w.socket} start` });
  assert.equal(refusal(noStart).code, "OFFICE_START");

  const vmDown = await restart(w, { FAKE_FAIL_IN: "version --format", FAKE_FAIL: "colima start", FAKE_STATES: "pazmo-office=false" });
  assert.equal(refusal(vmDown).code, "OFFICE_VM_START");
  assert.equal(vmDown.stdout, "Office VM을 켭니다\n");
  assert.equal(w.docker().some((c) => / (exec|start) /.test(c)), false);

  // No Office VM: colima start would make a new one.
  rmSync(join(w.home, ".colima", "pazmo-office"), { recursive: true });
  const none = await restart(w, { FAKE_FAIL_IN: "version --format" });
  assert.deepEqual(refusal(none), { code: "OFFICE_NONE", error: "이 Mac에는 Office가 없습니다. 허브의 /mac 화면에 있는 설치 명령을 Mac 터미널에서 실행하세요." });
  assert.equal(w.calls().some((c) => c.startsWith("colima ")), false);
  mkdirSync(join(w.home, ".colima", "pazmo-office"));

  // The hub's own refusal: one that waiting does not change is said at once; any other after the last ask.
  const revoked = '{"code":"MAC_REVOKED","error":"허브(https://pazmo-hub.apps.example.com)에서 이 Mac 연결이 해제됐습니다."}';
  const off = await restart(w, { FAKE_STATES: "pazmo-office=true", FAKE_STATUS_REFUSE: revoked });
  assert.equal(off.code, 1);
  assert.equal(off.stdout, "Office를 다시 켭니다\n");
  assert.equal(off.stderr, `${revoked}\n`);
  assert.equal(w.calls().some((c) => c.startsWith("sleep ")), false);
  const away = '{"code":"HUB_UNREACHABLE","error":"허브에 닿지 않아 설치 확인을 받지 못했습니다."}';
  const unreachable = await restart(w, { FAKE_STATES: "pazmo-office=true", FAKE_STATUS_REFUSE: away });
  assert.equal(unreachable.stderr, `${away}\n`);
  assert.equal(w.docker().filter((c) => c.endsWith(" container mac-status")).length, 12);

  // It takes no option: anything after restart is the usage, and touches nothing.
  const usage = await command(w, ["mac", "restart", "--now"]);
  assert.equal(usage.code, 2);
  assert.match(usage.stderr, /~\/\.pazmo\/bin\/pazmo-office mac status \| restart/);
  assert.deepEqual(w.calls(), []);
});

// ---- T9: the PL's hub upload and result approval from the Mac (H5) ----

const guideDir = (w, name) => join(w.home, ".claude", "skills", `pazmo-hub-${name}`);
const sha256 = (text) => createHash("sha256").update(text).digest("hex");
const UPLOAD = "docker exec -i pazmo-office pazmo-office container upload";
const FINISH = (n, w) => `docker exec -i pazmo-office pazmo-office container finish --story ${n} --record ${join(w.home, ".pazmo", "approvals", `story-${n}-g4.json`)}`;

test("T9: 내 Mac 연결 puts the image's claude guides for the hub upload and the result approval in ~/.claude/skills, front matter first with the sidecar; a run again keeps them, brings ours up to date and leaves the person's", async (t) => {
  const w = world(t);
  const r = await w.run(script(), { env: READY });
  assert.equal(r.code, 0, r.text);
  for (const name of ["upload", "finish"]) {
    const text = readFileSync(join(guideDir(w, name), "SKILL.md"), "utf8");
    assert.equal(text, `---\nname: pazmo-hub-${name}\ndescription: test guide\n---\n# ${name}\n`, "byte for byte what the image printed");
    assert.equal(readFileSync(join(guideDir(w, name), ".pazmo-managed"), "utf8"), `${sha256(text)}\n`);
    assert.deepEqual(readdirSync(guideDir(w, name)).sort(), [".pazmo-managed", "SKILL.md"]);
  }
  assert.match(
    r.stdout,
    /==> 내 Mac 연결\nclaude용 허브 올리기 안내를 ~\/\.claude\/skills\/pazmo-hub-upload에 두었습니다\nclaude용 결과 승인 안내를 ~\/\.claude\/skills\/pazmo-hub-finish에 두었습니다\n/,
  );
  assert.equal(readdirSync(join(w.home, ".pazmo")).some((f) => f.endsWith(".tmp")), false, "no temporary file left");

  // The same again: nothing written. A newer guide in the image replaces ours; one the person edited stays.
  const same = await w.run(script(), { env: READY });
  assert.match(same.stdout, /허브 올리기 안내는 이미 최신입니다\nclaude용 결과 승인 안내는 이미 최신입니다/);
  writeFileSync(`${w.log}.guide.upload`, "---\nname: pazmo-hub-upload\ndescription: newer\n---\n# newer\n");
  const edited = join(guideDir(w, "finish"), "SKILL.md");
  writeFileSync(edited, "# the PL's own finish guide\n");
  writeFileSync(`${w.log}.guide.finish`, "---\nname: pazmo-hub-finish\ndescription: newer\n---\n# newer\n");
  const newer = await w.run(script(), { env: READY });
  assert.equal(newer.code, 0, newer.text);
  assert.equal(readFileSync(join(guideDir(w, "upload"), "SKILL.md"), "utf8"), readFileSync(`${w.log}.guide.upload`, "utf8"));
  assert.equal(readFileSync(edited, "utf8"), "# the PL's own finish guide\n");
  assert.match(newer.stdout, /허브 올리기 안내를 ~\/\.claude\/skills\/pazmo-hub-upload에 두었습니다\nclaude용 결과 승인 안내: 고친 안내가 있어 그대로 둡니다/);

  // A skills folder reached through a link is the person's: nothing is written through it.
  const linked = world(t);
  const elsewhere = join(linked.root, "elsewhere");
  mkdirSync(elsewhere);
  mkdirSync(join(linked.home, ".claude"));
  symlinkSync(elsewhere, join(linked.home, ".claude", "skills"));
  const l = await linked.run(script(), { env: READY });
  assert.equal(l.code, 0, l.text);
  assert.deepEqual(readdirSync(elsewhere), []);
  assert.match(l.stdout, /허브 올리기 안내: 고친 안내가 있어 그대로 둡니다\nclaude용 결과 승인 안내: 고친 안내가 있어 그대로 둡니다/);

  // A guide the image cannot give is said, and the Mac connection stands; a failed mac connect gives no guide.
  const failing = world(t);
  const f = await failing.run(script(), { env: { ...READY, FAKE_FAIL_IN: "--guide" } });
  assert.equal(f.code, 0, f.text);
  assert.equal(existsSync(guideDir(failing, "upload")), false);
  assert.match(f.stdout, /허브 올리기 안내를 두지 못했습니다\. ~\/\.pazmo\/bin\/pazmo-office team upload --guide로 볼 수 있습니다/);
  const unconnected = world(t);
  const u = await unconnected.run(script(), { env: { ...READY, FAKE_FAIL_IN: "mac connect" } });
  assert.equal(u.code, 1);
  assert.equal(unconnected.docker().some((c) => c.endsWith("--guide")), false);
});

test("T9: team upload hands the Story and Task files to the Office container on its standard input and prints what the Office answered; the Mac runs no Office of its own", async (t) => {
  const w = await installed(t);
  const story = join(w.root, "Story 한글.md");
  const tasks = join(w.root, "tasks.json");
  const storyText = "# Story: 쿠폰\r\n\n## MUST\n- M1. 무언가\n";
  writeFileSync(story, storyText);
  writeFileSync(tasks, '{"project":"쿠폰","tasks":[]}\n');
  const answer = '{"storyId":"s-1","number":8,"opened":true,"already":false}';
  const r = await command(w, ["team", "upload", "--story", story, "--tasks", tasks, "--project", "팀 프로젝트"], { ...ON, FAKE_EXEC_OUT: answer });
  assert.equal(r.code, 0, r.text);
  assert.equal(r.stdout, `${answer}\n`);
  assert.deepEqual(w.docker(), ["docker container inspect --format {{.State.Running}} pazmo-office", `${UPLOAD} --project 팀 프로젝트`]);
  assert.equal(w.input("docker"), `${Buffer.byteLength(storyText)}\n${storyText}{"project":"쿠폰","tasks":[]}\n`, "the files byte for byte");
  assert.equal(w.calls().some((c) => /^(node|git|gh|claude) /.test(c)), false);

  // No --project: none is passed. A refusal the Office prints is passed on with its exit status.
  const plain = await command(w, ["team", "upload", "--tasks", tasks, "--story", story], { ...ON, FAKE_FAIL_IN: "container upload" });
  assert.equal(plain.code, 1);
  assert.match(plain.stderr, /fake docker failed/);
  assert.ok(w.docker().includes(UPLOAD), w.docker().join("\n"));

  // The guide comes from the Office.
  const guide = await command(w, ["team", "upload", "--guide"], ON);
  assert.equal(guide.code, 0, guide.text);
  assert.match(guide.stdout, /^---\nname: pazmo-hub-upload\n/);
});

test("T9: team upload refuses before sending anything: no Office on, a file it cannot read, a missing file option; options it does not know are the usage", async (t) => {
  const w = await installed(t);
  const story = join(w.root, "story.md");
  const tasks = join(w.root, "tasks.json");
  writeFileSync(story, "# Story: x\n");
  writeFileSync(tasks, "{}\n");
  const sent = () => w.docker().some((c) => c.startsWith("docker exec"));
  const json = (text) => JSON.parse(text.trim());

  for (const states of ["pazmo-office=false", ""]) {
    const off = await command(w, ["team", "upload", "--story", story, "--tasks", tasks], { FAKE_STATES: states });
    assert.equal(off.code, 1, states);
    assert.equal(json(off.stderr).code, "OFFICE_OFF");
    assert.match(json(off.stderr).error, /Office가 켜져 있지 않아 아무것도 보내지 않았습니다/);
    assert.equal(sent(), false);
  }
  const noStory = await command(w, ["team", "upload", "--story", join(w.root, "none.md"), "--tasks", tasks], ON);
  assert.equal(json(noStory.stderr).code, "UPLOAD_STORY");
  const noTasks = await command(w, ["team", "upload", "--story", story, "--tasks", w.root], ON);
  assert.equal(json(noTasks.stderr).code, "UPLOAD_TASKS");
  const missing = await command(w, ["team", "upload", "--story", story], ON);
  assert.equal(missing.code, 1);
  assert.equal(json(missing.stderr).code, "ARGUMENT");
  assert.equal(sent(), false);
  for (const args of [["team"], ["team", "list"], ["team", "upload", "--story"], ["team", "upload", "--data-dir", "/x"], ["team", "upload", "--story", story, "--story", story, "--tasks", tasks], ["team", "upload", "--guide", "--story", story]]) {
    const usage = await command(w, args, ON);
    assert.equal(usage.code, 2, args.join(" "));
    assert.match(usage.stderr, /team upload --story <Story\.md> --tasks <tasks\.json>/);
    assert.deepEqual(w.calls(), [], "a command it does not know touches nothing");
  }
});

test("T9: team finish keeps the PL's record on the Mac in ~/.pazmo/approvals, hands it to the Office for each run, and sets it aside under the Office's name once the hub took it", async (t) => {
  const w = await installed(t);
  const approvals = join(w.home, ".pazmo", "approvals");
  const record = join(approvals, "story-7-g4.json");
  const needs = JSON.stringify({ status: "needs-approval", record: { path: record, template: { gate: "G4" } } });
  const first = await command(w, ["team", "finish", "--story", "7"], { ...ON, FAKE_EXEC_OUT: needs });
  assert.equal(first.code, 0, first.text);
  assert.equal(first.stdout, `${needs}\n`);
  assert.deepEqual(w.docker(), ["docker container inspect --format {{.State.Running}} pazmo-office", FINISH(7, w)]);
  assert.equal(w.input("docker"), "none\n", "no record yet");
  assert.equal(statSync(approvals).mode & 0o777, 0o700, "where the PL's claude writes the record");

  const text = '{"gate":"G4","story":7,"responseRef":"PL: \\"승인\\""}\n';
  writeFileSync(record, text);
  // Refused (the Office keeps nothing of it): the record stays for the PL's claude to fix or delete.
  const refused = await command(w, ["team", "finish", "--story", "7"], { ...ON, FAKE_FAIL_IN: "container finish" });
  assert.equal(refused.code, 1);
  assert.equal(w.input("docker"), `record\n${text}`);
  assert.equal(readFileSync(record, "utf8"), text);

  const name = `story-7-g4.${sha256(text).slice(0, 12)}.approved.json`;
  const approved = JSON.stringify({ status: "approved", already: false, story: { number: 7 }, recordSetAside: name });
  const r = await command(w, ["team", "finish", "--story", "7"], { ...ON, FAKE_EXEC_OUT: approved });
  assert.equal(r.code, 0, r.text);
  assert.equal(r.stdout, `${approved}\n`);
  assert.deepEqual(readdirSync(approvals), [name], "a later round needs a new answer");
  assert.equal(readFileSync(join(approvals, name), "utf8"), text);

  // A name the Office did not give in its shape moves nothing.
  writeFileSync(record, text);
  await command(w, ["team", "finish", "--story", "7"], { ...ON, FAKE_EXEC_OUT: '{"status":"approved","recordSetAside":"../../x.json"}' });
  assert.ok(existsSync(record));

  const off = await command(w, ["team", "finish", "--story", "7"], { FAKE_STATES: "" });
  assert.equal(JSON.parse(off.stderr).code, "OFFICE_OFF");
  for (const n of ["0", "07", "x", "1234567890", ""]) {
    const bad = await command(w, ["team", "finish", "--story", n], ON);
    assert.equal(bad.code, 1, n);
    assert.equal(JSON.parse(bad.stderr).code, "ARGUMENT");
    assert.equal(w.docker().some((c) => c.startsWith("docker exec")), false);
  }
  const guide = await command(w, ["team", "finish", "--guide"], ON);
  assert.match(guide.stdout, /^---\nname: pazmo-hub-finish\n/);
  for (const args of [["team", "finish"].concat(["--story"]), ["team", "finish", "--story", "7", "--record", "/x"], ["team", "finish", "--guide", "--story", "7"]]) {
    const usage = await command(w, args, ON);
    assert.equal(usage.code, 2, args.join(" "));
  }
});

// ---- mac-upload-starts-kit-plan T3: the PL's kit plans from the Mac ----

const PLAN = "docker exec -i pazmo-office pazmo-office container plan";
const PLAN_PLAIN = "docker exec pazmo-office pazmo-office container plan";

test("mac-upload-starts-kit-plan T3: team plan hands the PL's words to the Office container on its standard input byte for byte, the rest as options, and prints what the Office answered", async (t) => {
  const w = await installed(t);
  const words = "쿠폰을 한 번에 발급하고 싶어요.\r\n\n- 남은 질문: 만료일 \"따옴표\" $HOME `x`\n";
  const file = join(w.root, "요청 글.md");
  writeFileSync(file, words);
  const answer = '{"planId":"p-1","title":"쿠폰 발급","url":"https://hub.example.com/plans/p-1","already":false}';
  const r = await command(w, ["team", "plan", "start", "--title", "쿠폰 발급 \"새\"", "--text", file, "--project", "팀 프로젝트", "--direct"], { ...ON, FAKE_EXEC_OUT: answer });
  assert.equal(r.code, 0, r.text);
  assert.equal(r.stdout, `${answer}\n`);
  assert.deepEqual(w.docker(), ["docker container inspect --format {{.State.Running}} pazmo-office", `${PLAN} start --title 쿠폰 발급 "새" --project 팀 프로젝트 --direct`]);
  assert.equal(w.input("docker"), words, "the file byte for byte");
  assert.equal(w.calls().some((c) => /^(node|git|gh|claude) /.test(c)), false);
  // E1: a title claude gives that starts with "--", and a project named so, go on as the values they are (container
  // plan takes them as values too: tests/team-kit-plan.test.mjs).
  const dashed = await command(w, ["team", "plan", "start", "--title", "--dry-run 옵션 추가", "--project", "--실험", "--text", "-"], { ...ON, FAKE_EXEC_OUT: answer }, words);
  assert.equal(dashed.code, 0, dashed.text);
  assert.deepEqual(w.docker().slice(1), [`${PLAN} start --title --dry-run 옵션 추가 --project --실험`]);
  assert.equal(w.input("docker"), words);

  // --text -: this command's own standard input, byte for byte.
  const piped = await command(w, ["team", "plan", "answer", "--share", "s-1", "--turn", "3", "--text", "-"], { ...ON, FAKE_EXEC_OUT: '{"ok":true}' }, words);
  assert.equal(piped.code, 0, piped.text);
  assert.deepEqual(w.docker().slice(1), [`${PLAN} answer --share s-1 --turn 3`]);
  assert.equal(w.input("docker"), words);
  // Without --text the Office gets nothing (수락 takes no words).
  rmSync(`${w.log}.in.docker`);
  const accept = await command(w, ["team", "plan", "review", "--share", "s-1", "--turn", "4", "--verdict", "accept"], ON);
  assert.equal(accept.code, 0, accept.text);
  assert.deepEqual(w.docker().slice(1), [`${PLAN} review --share s-1 --turn 4 --verdict accept`]);
  assert.equal(existsSync(`${w.log}.in.docker`), false);
  // The actions that take no words get no standard input.
  for (const [args, sent] of [
    [["status"], "status"],
    [["projects"], "projects"],
    [["approve", "--share", "s-1", "--turn", "2", "--hash", "f".repeat(64)], `approve --share s-1 --turn 2 --hash ${"f".repeat(64)}`],
  ]) {
    const plain = await command(w, ["team", "plan", ...args], { ...ON, FAKE_EXEC_OUT: '{"plans":[]}' });
    assert.equal(plain.code, 0, plain.text);
    assert.equal(plain.stdout, '{"plans":[]}\n');
    assert.deepEqual(w.docker().slice(1), [`${PLAN_PLAIN} ${sent}`]);
  }
  // A refusal the Office prints is passed on with its exit status.
  const refused = await command(w, ["team", "plan", "status"], { ...ON, FAKE_FAIL_IN: "container plan" });
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /fake docker failed/);
  // The guide comes from the Office: the upload's.
  const guide = await command(w, ["team", "plan", "--guide"], ON);
  assert.equal(guide.code, 0, guide.text);
  assert.match(guide.stdout, /^---\nname: pazmo-hub-upload\n/);
  assert.deepEqual(w.docker().slice(1), ["docker exec pazmo-office pazmo-office team plan --guide"]);
});

test("mac-upload-starts-kit-plan T3: team plan refuses before sending anything: no Office on, a --text file it cannot read; an action or option it does not know, an option twice or without its value is the usage", async (t) => {
  const w = await installed(t);
  const file = join(w.root, "words.md");
  writeFileSync(file, "x\n");
  const sent = () => w.docker().some((c) => c.startsWith("docker exec"));
  const json = (text) => JSON.parse(text.trim());
  const off = await command(w, ["team", "plan", "start", "--title", "x", "--text", file], { FAKE_STATES: "pazmo-office=false" });
  assert.equal(off.code, 1);
  assert.equal(json(off.stderr).code, "OFFICE_OFF");
  const offStatus = await command(w, ["team", "plan", "status"], { FAKE_STATES: "" });
  assert.equal(json(offStatus.stderr).code, "OFFICE_OFF");
  for (const missing of [join(w.root, "none.md"), w.root]) {
    const noFile = await command(w, ["team", "plan", "answer", "--share", "s", "--turn", "1", "--text", missing], ON);
    assert.equal(noFile.code, 1);
    assert.equal(json(noFile.stderr).code, "PLAN_TEXT");
    assert.match(json(noFile.stderr).error, /글 파일\(--text\)을 읽을 수 없습니다/);
  }
  assert.equal(sent(), false);
  for (const args of [
    ["team", "plan"],
    ["team", "plan", "later"],
    ["team", "plan", "start", "--title"],
    ["team", "plan", "start", "--title", ""],
    ["team", "plan", "start", "--title", "x", "--title", "y"],
    ["team", "plan", "start", "--direct", "--direct"],
    ["team", "plan", "start", "--text", file, "--text", file],
    ["team", "plan", "start", "title"],
    ["team", "plan", "status", "--project", "p"],
    ["team", "plan", "projects", "--text", file],
    ["team", "plan", "answer", "--direct"],
    ["team", "plan", "approve", "--share", "s", "--turn", "1", "--hash", "h", "--text", file],
    ["team", "plan", "review", "--verdict", "fix", "--note", "x"],
    ["team", "plan", "--guide", "status"],
    ["team", "plan", "status", "--guide"],
    ["team", "plan", "status", "--data-dir", "/x"],
  ]) {
    const usage = await command(w, args, ON);
    assert.equal(usage.code, 2, args.join(" "));
    assert.match(usage.stderr, /team plan start --title <제목> --text <파일 또는 ->/);
    assert.deepEqual(w.calls(), [], "a command it does not know touches nothing");
  }
});

test("tracker-records-kit-plans T8, S3: team plan start takes --issue and hands it to the Office as it came; no other action takes it, nor twice or without its value", async (t) => {
  const w = await installed(t);
  const file = join(w.root, "words.md");
  writeFileSync(file, "x\n");
  const answer = '{"planId":"p-1","trackerIssue":"EEVEE-77"}';
  const r = await command(w, ["team", "plan", "start", "--title", "쿠폰 발급", "--issue", "EEVEE-77", "--text", file], { ...ON, FAKE_EXEC_OUT: answer });
  assert.equal(r.code, 0, r.text);
  assert.equal(r.stdout, `${answer}\n`);
  assert.deepEqual(w.docker().slice(1), [`${PLAN} start --title 쿠폰 발급 --issue EEVEE-77`]);
  // The Office checks the key (tests/team-kit-plan.test.mjs): what claude gives goes on as it came.
  const odd = await command(w, ["team", "plan", "start", "--issue", "EEVEE 77", "--title", "x", "--text", file], { ...ON, FAKE_EXEC_OUT: answer });
  assert.equal(odd.code, 0, odd.text);
  assert.deepEqual(w.docker().slice(1), [`${PLAN} start --issue EEVEE 77 --title x`]);
  for (const args of [
    ["team", "plan", "start", "--title", "x", "--issue"],
    ["team", "plan", "start", "--title", "x", "--issue", ""],
    ["team", "plan", "start", "--issue", "A-1", "--issue", "A-2"],
    ["team", "plan", "status", "--issue", "A-1"],
    ["team", "plan", "answer", "--share", "s", "--turn", "1", "--issue", "A-1"],
  ]) {
    const usage = await command(w, args, ON);
    assert.equal(usage.code, 2, args.join(" "));
    assert.match(usage.stderr, /team plan start --title <제목> --text <파일 또는 -> \[--project <프로젝트 이름 또는 id>\] \[--direct\] \[--issue <기존 트래커 이슈 키>\]/);
  }
});

// ---- mac-upload-starts-kit-plan T5 (S5, E9): at login the Office's own files for this Mac ----

const NAMES = { name: "pazmo-office", launchctl: "launchctl" };
/** The start script also carries the hub its install line came from (T7). */
const START_NAMES = { ...NAMES, hub: PUBLIC };
const startPath = (w) => join(w.home, ".pazmo", "office-start.sh");
const macFileCall = (what) =>
  `docker exec pazmo-office pazmo-office container ${what} --name pazmo-office --launchctl launchctl${what === "start-script" ? ` --hub ${PUBLIC}` : ""}`;
/** The Office on at login, running the hub's image. */
const ON_AT_LOGIN = { FAKE_STATES: "pazmo-office=true", FAKE_RUN_IMAGE: IMAGE };
/** A later hub version's file: the same with a line of its own after the first. */
const later = (text, line) => text.replace("\n", `\n${line}\n`);
const LATER_COMMAND = later(macCommandFile(NAMES), "# a later hub version's Mac command");
const LATER_START = later(startScriptFile(START_NAMES), "# a later hub version's start script");
const regex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** What the start script asks the hub at login (T7): over HTTPS, its address as the install line wrote it, the Mac's names. */
const SUMS_CALL = `curl -fsS --proto =https --max-time 30 --max-filesize 65536 ${PUBLIC}/mac-files.sha256?name=pazmo-office&launchctl=launchctl`;
const recordPath = (w) => join(w.home, ".pazmo", "mac-files.log");
const records = (w) => (existsSync(recordPath(w)) ? readFileSync(recordPath(w), "utf8").split("\n").filter(Boolean) : []);
/** The hub's answer as a test gives it (the fake curl prints FAKE_LOG.sums): each file's sha256, as the hub would vouch. */
const vouch = (w, files) =>
  writeFileSync(`${w.log}.sums`, Object.entries(files).map(([file, text]) => `${sha256(text)}  ${file}\n`).join(""));
/** One line of the record: the time, the file, what was done, the image's sha256, the hub's, the image. */
const recordLine = (file, did, sum, hubSum, image = IMAGE) =>
  new RegExp(`^\\d{4}-\\d\\d-\\d\\dT\\d\\d:\\d\\d:\\d\\dZ ${regex(file)} ${regex(did)} sha256=${sum} hub=${hubSum} office=${regex(image)}$`);
const WROTE = "허브가 알려 준 sha256과 같아 씁니다";
const DIFFERS = "허브가 알려 준 sha256과 달라 그대로 둡니다";
const UNSAID = "허브가 sha256을 알려 주지 않아 그대로 둡니다";

test("mac-upload-starts-kit-plan T5, T7, E9: at login, once the Office container is on, the start script puts the Office image's Mac command, itself and the claude guides in place as the install line does, each as the hub vouches for it and recorded; a guide the PL changed stays", async (t) => {
  const w = await installed(t);
  // What this version's install line wrote is what its Office image prints for this Mac, byte for byte.
  assert.equal(readFileSync(commandPath(w), "utf8"), macCommandFile(NAMES));
  assert.equal(readFileSync(startPath(w), "utf8"), startScriptFile(START_NAMES));
  // The hub went on to a later version, which the Office runs: its image has another Mac command, start script and
  // guides. The PL changed the result approval guide meanwhile.
  writeFileSync(`${w.log}.file.mac-command`, LATER_COMMAND);
  writeFileSync(`${w.log}.file.start-script`, LATER_START);
  const upload = "---\nname: pazmo-hub-upload\ndescription: later\n---\n# later\n";
  writeFileSync(`${w.log}.guide.upload`, upload);
  writeFileSync(`${w.log}.guide.finish`, "---\nname: pazmo-hub-finish\ndescription: later\n---\n# later\n");
  const edited = join(guideDir(w, "finish"), "SKILL.md");
  writeFileSync(edited, "# the PL's own finish guide\n");
  // The hub, on that version too, vouches for them (T7).
  vouch(w, { "mac-command": LATER_COMMAND, "start-script": LATER_START, "guide-upload": upload, "guide-finish": readFileSync(`${w.log}.guide.finish`, "utf8") });

  const r = await login(w, ON_AT_LOGIN);
  assert.equal(r.code, 0, r.log);
  assert.equal(readFileSync(commandPath(w), "utf8"), LATER_COMMAND);
  assert.equal(readFileSync(startPath(w), "utf8"), LATER_START);
  for (const f of [commandPath(w), startPath(w)]) assert.equal(statSync(f).mode & 0o777, 0o755);
  assert.equal(readFileSync(join(guideDir(w, "upload"), "SKILL.md"), "utf8"), upload);
  assert.equal(readFileSync(join(guideDir(w, "upload"), ".pazmo-managed"), "utf8"), `${sha256(upload)}\n`);
  assert.equal(readFileSync(edited, "utf8"), "# the PL's own finish guide\n");
  assert.match(
    r.log,
    new RegExp(
      `^Office가 이미 켜져 있습니다\\.\\nOffice\\(${regex(IMAGE)}\\)가 이 Mac에 둘 것을 확인합니다\\n` +
        "Mac 명령 ~/\\.pazmo/bin/pazmo-office를 Office의 버전으로 바꿨습니다\\n" +
        "로그인 스크립트 ~/\\.pazmo/office-start\\.sh를 Office의 버전으로 바꿨습니다\\. 다음 로그인부터 씁니다\\n" +
        "claude용 허브 올리기 안내를 ~/\\.claude/skills/pazmo-hub-upload에 두었습니다\\n" +
        "claude용 결과 승인 안내: 고친 안내가 있어 그대로 둡니다\\n$",
    ),
  );
  // Asked once for the image it runs, over half an hour of looks a minute apart; the Mac's names go with the ask.
  const docker = w.docker();
  assert.deepEqual(docker.filter((c) => c.startsWith("docker exec ")), [
    macFileCall("mac-command"),
    macFileCall("start-script"),
    "docker exec pazmo-office pazmo-office team upload --guide",
  ]);
  assert.equal(docker.filter((c) => c === "docker container inspect --format {{.Config.Image}} pazmo-office").length, 30);
  assert.deepEqual(w.calls().filter((c) => c.startsWith("sleep ")), [...Array(29).fill("sleep 60"), "sleep 600"]);
  assert.equal(w.calls().some((c) => c.startsWith("launchctl ") || c.startsWith("colima ")), false, w.calls().join("\n"));
  // The hub is asked once for this image, and each file written is a line of the record, the guide the PL changed none.
  assert.deepEqual(w.calls().filter((c) => c.startsWith("curl ")), [SUMS_CALL]);
  const lines = records(w);
  assert.equal(lines.length, 3, lines.join("\n"));
  assert.match(lines[0], recordLine("~/.pazmo/bin/pazmo-office", WROTE, sha256(LATER_COMMAND), sha256(LATER_COMMAND)));
  assert.match(lines[1], recordLine("~/.pazmo/office-start.sh", WROTE, sha256(LATER_START), sha256(LATER_START)));
  assert.match(lines[2], recordLine("~/.claude/skills/pazmo-hub-upload/SKILL.md", WROTE, sha256(upload), sha256(upload)));
  // The Office VM's own docker; no tool reads anything but /dev/null; no temporary file is left.
  assert.ok(w.calls().filter((c) => c.startsWith("docker ")).every((c) => c.startsWith(`docker --host ${w.socket} `)));
  assert.deepEqual(w.stdinKinds().slice(-w.calls().length).filter((l) => !l.endsWith(" char")), []);
  assert.deepEqual(readdirSync(join(w.home, ".pazmo", "bin")), ["pazmo-office"]);
  assert.equal(readdirSync(join(w.home, ".pazmo")).some((f) => f.endsWith(".tmp")), false);

  // The next login runs the script it put there, and with the same Office nothing is written again.
  const ino = [commandPath(w), startPath(w), join(guideDir(w, "upload"), "SKILL.md")].map((f) => statSync(f).ino);
  const again = await login(w, ON_AT_LOGIN);
  assert.equal(again.code, 0, again.log);
  assert.match(
    again.log,
    /Mac 명령 ~\/\.pazmo\/bin\/pazmo-office는 이미 최신입니다\n로그인 스크립트 ~\/\.pazmo\/office-start\.sh는 이미 최신입니다\nclaude용 허브 올리기 안내는 이미 최신입니다\nclaude용 결과 승인 안내: 고친 안내가 있어 그대로 둡니다\n/,
  );
  assert.deepEqual([commandPath(w), startPath(w), join(guideDir(w, "upload"), "SKILL.md")].map((f) => statSync(f).ino), ino);
  assert.equal(readFileSync(edited, "utf8"), "# the PL's own finish guide\n");
  // Nothing differs, so the hub is not asked and the record stays as it was.
  assert.equal(w.calls().some((c) => c.startsWith("curl ")), false);
  assert.deepEqual(records(w), lines);
});

test("mac-upload-starts-kit-plan T5, E9: an Office that changes to the hub's version after the login has its files put in place too; an Office image that has none leaves them; what is not a whole sh script, or a file that is gone, is not written", async (t) => {
  const w = await installed(t);
  // The Office comes on in the image it ran, then changes to the hub's version (office-in-container T6) by the third
  // look. Neither image gives the Mac command or the start script (an Office from before them, a hub rolled back): those
  // stay as the install line wrote them, and the guides are each image's. What did not come from the image is asked for
  // again at each look (T7: a run of the image that failed once is tried again); a guide already settled for an image
  // is not.
  const next = `ghcr.io/syjkim0125/pazmo-office:${"f".repeat(40)}`;
  const r = await login(w, { FAKE_STATES: "pazmo-office=true", FAKE_RUN_IMAGES: `${IMAGE} ${IMAGE} ${next}` });
  assert.equal(r.code, 0, r.log);
  assert.equal(r.log.match(/가 이 Mac에 둘 것을 확인합니다\n/g).length, 30, r.log);
  assert.match(r.log, new RegExp(`Office\\(${regex(IMAGE)}\\)가 (?:.*\\n)+Office\\(${regex(next)}\\)가 이 Mac에 둘 것을 확인합니다`));
  assert.equal(r.log.match(new RegExp(`Office\\(${regex(IMAGE)}\\)가 이 Mac에 둘 것을 확인합니다\\n`, "g")).length, 2, r.log);
  assert.equal(r.log.match(/Mac 명령 ~\/\.pazmo\/bin\/pazmo-office를 Office에서 받지 못해 그대로 둡니다\n/g).length, 30, r.log);
  assert.equal(r.log.match(/로그인 스크립트 ~\/\.pazmo\/office-start\.sh를 Office에서 받지 못해 그대로 둡니다\n/g).length, 30, r.log);
  assert.equal(r.log.match(/claude용 허브 올리기 안내는 이미 최신입니다\nclaude용 결과 승인 안내는 이미 최신입니다\n/g).length, 2, r.log);
  assert.equal(w.docker().filter((c) => c === macFileCall("mac-command")).length, 30);
  assert.equal(w.docker().filter((c) => c === "docker exec pazmo-office pazmo-office team upload --guide").length, 2, "once for each image");
  assert.equal(readFileSync(commandPath(w), "utf8"), macCommandFile(NAMES));
  assert.equal(readFileSync(startPath(w), "utf8"), startScriptFile(START_NAMES));
  assert.deepEqual(readdirSync(join(w.home, ".pazmo", "bin")), ["pazmo-office"], "no temporary file left");

  // What is not all of a sh script never goes in: nothing printed, a script sh cannot read, no #!/bin/sh first.
  for (const bad of ["", "#!/bin/sh\nif then\n", "echo hello\n", `${LATER_COMMAND.slice(0, LATER_COMMAND.indexOf("usage() {") + 10)}`]) {
    writeFileSync(`${w.log}.file.mac-command`, bad);
    const b = await login(w, ON_AT_LOGIN);
    assert.equal(b.code, 0, b.log);
    assert.equal(readFileSync(commandPath(w), "utf8"), macCommandFile(NAMES), JSON.stringify(bad.slice(0, 40)));
    assert.match(b.log, /Mac 명령 ~\/\.pazmo\/bin\/pazmo-office를 Office에서 받지 못해 그대로 둡니다\n/);
  }
  assert.deepEqual(readdirSync(join(w.home, ".pazmo", "bin")), ["pazmo-office"], "no temporary file left");
  // None of it came as far as the hub (T7): it was not asked, and the record has nothing.
  assert.equal(w.calls().some((c) => c.startsWith("curl ")), false);
  assert.deepEqual(records(w), []);

  // A Mac command or start script that is gone (mac disconnect and uninstall remove the start script while it may run)
  // is not made again: the install line's to put back. The Office is not even asked.
  writeFileSync(`${w.log}.file.mac-command`, LATER_COMMAND);
  writeFileSync(`${w.log}.file.start-script`, LATER_START);
  const running = join(w.root, "office-start-running.sh");
  copyFileSync(startPath(w), running);
  rmSync(startPath(w));
  rmSync(commandPath(w));
  const gone = await login(w, ON_AT_LOGIN, running);
  assert.equal(gone.code, 0, gone.log);
  assert.equal(existsSync(startPath(w)), false);
  assert.equal(existsSync(commandPath(w)), false);
  assert.match(gone.log, /Mac 명령 ~\/\.pazmo\/bin\/pazmo-office가 없어 두지 않았습니다\. 허브 \/mac의 설치 명령이 다시 둡니다\n/);
  assert.match(gone.log, /로그인 스크립트 ~\/\.pazmo\/office-start\.sh가 없어 두지 않았습니다\. 허브 \/mac의 설치 명령이 다시 둡니다\n/);
  assert.equal(w.docker().some((c) => / container (mac-command|start-script) /.test(c)), false);
});

test("mac-upload-starts-kit-plan T5, T7: container mac-command and container start-script print the Mac's files as the install line writes them, with the names given (and the start script's hub); names it cannot write are refused", async () => {
  const cli = new URL("../bin/pazmo-office.mjs", import.meta.url).pathname;
  const run = (args) => spawnSync(process.execPath, [cli, "container", ...args], { encoding: "utf8", env: { ...process.env, PAZMO_OFFICE_CONTAINER: "" } });
  const qa = { name: "pazmo-qa-mac2", launchctl: "/Users/qa/probe/qa-tools/launch_ctl-1.sh", hub: "https://hub.example.test:8443" };
  for (const names of [START_NAMES, qa]) {
    const given = ["--name", names.name, "--launchctl", names.launchctl];
    const command = run(["mac-command", ...given]);
    assert.equal(command.status, 0, command.stderr);
    assert.equal(command.stdout, macCommandFile(names), "as it is, not JSON");
    const start = run(["start-script", ...given, "--hub", names.hub]);
    assert.equal(start.status, 0, start.stderr);
    assert.equal(start.stdout, startScriptFile(names));
    assert.ok(start.stdout.split("\n").includes(`HUB=${names.hub}`));
  }
  const qaCommand = macCommandFile(qa);
  for (const line of ["PROFILE=pazmo-qa-mac2", "AGENT_LABEL=com.pazmo-qa-mac2.container", `LAUNCHCTL=${qa.launchctl}`]) assert.ok(qaCommand.split("\n").includes(line), line);
  assert.ok(macCommandFile(NAMES).split("\n").includes("AGENT_LABEL=com.pazmo.office.container"));
  assert.ok(startScriptFile(qa).split("\n").includes(`LAUNCHCTL=${qa.launchctl}`));
  assert.doesNotMatch(qaCommand, /^HUB=/m, "the Mac command names no hub");
  for (const text of [macCommandFile(NAMES), startScriptFile(START_NAMES), qaCommand, startScriptFile(qa)]) {
    assert.doesNotMatch(text, /__[A-Z_]+__/);
    assert.equal(spawnSync("/bin/sh", ["-n"], { input: text }).status, 0);
  }
  for (const [args, what] of [
    [["mac-command", "--name", "pazmo-office"], /--launchctl is required/],
    [["start-script", "--launchctl", "launchctl"], /--name is required/],
    [["mac-command", "--name", "pazmo-qa-Mac", "--launchctl", "launchctl"], /--name is the Office's name/],
    [["mac-command", "--name", "pazmo-office;id", "--launchctl", "launchctl"], /--name is the Office's name/],
    [["start-script", "--name", "pazmo-qa", "--launchctl", "qa/launchctl", "--hub", PUBLIC], /--launchctl is launchctl or an absolute path/],
    [["start-script", "--name", "pazmo-qa", "--launchctl", "/tmp/a|b", "--hub", PUBLIC], /--launchctl is launchctl or an absolute path/],
    [["start-script", "--name", "pazmo-qa", "--launchctl", "/tmp/a&b", "--hub", PUBLIC], /--launchctl is launchctl or an absolute path/],
    [["mac-command", "--name", "pazmo-office", "--launchctl", "launchctl", "--hub", PUBLIC], /--hub is not supported by container mac-command/],
    [["start-script", "--name", "pazmo-office", "--launchctl", "launchctl"], /--hub is required/],
    [["start-script", "--name", "pazmo-office", "--launchctl", "launchctl", "--hub", "http://hub.example.test"], /--hub is the hub's origin/],
    [["start-script", "--name", "pazmo-office", "--launchctl", "launchctl", "--hub", `${PUBLIC}/x`], /--hub is the hub's origin/],
    [["start-script", "--name", "pazmo-office", "--launchctl", "launchctl", "--hub", "https://a|b"], /--hub is the hub's origin/],
    [["ca", "--launchctl", "launchctl"], /--launchctl is not supported by container ca/],
  ]) {
    const refused = run(args);
    assert.equal(refused.status, 1, args.join(" "));
    assert.equal(refused.stdout, "", args.join(" "));
    assert.match(refused.stderr, what, args.join(" "));
  }
});

// ---- mac-upload-starts-kit-plan T7 (F2 (b), E9, E6): only what the hub vouches for, and a record of it ----

/** What the Office CLI prints for `team upload|finish --guide`: what the Office image gives the start script. */
const imageGuide = (which) => {
  const cli = new URL("../bin/pazmo-office.mjs", import.meta.url).pathname;
  const r = spawnSync(process.execPath, [cli, "team", which, "--guide"], { encoding: "utf8", env: { ...process.env, PAZMO_OFFICE_CONTAINER: "" } });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
};
/** The Office on at login, and the hub's /mac-files.sha256 answered by the hub listening on `port`. */
const hubAt = (port) => ({ ...ON_AT_LOGIN, FAKE_HUB_PORT: String(port), FAKE_HUB_HOST: HOST });
const SHOWN = {
  command: "~/.pazmo/bin/pazmo-office",
  start: "~/.pazmo/office-start.sh",
  upload: "~/.claude/skills/pazmo-hub-upload/SKILL.md",
  finish: "~/.claude/skills/pazmo-hub-finish/SKILL.md",
};

test("mac-upload-starts-kit-plan T7, F2 (b): /mac-files.sha256, open like /install.sh, gives the sha256 of each file the start script may put on a Mac with the names asked, as this hub's install line and Office image write them; 404 where there is no install line, 400 for names none writes", async (t) => {
  const { hub, call } = await proxyHub(t, INSTALLER);
  const res = await call("GET", "/mac-files.sha256?name=pazmo-office&launchctl=launchctl");
  assert.equal(res.status, 200, "no session needed");
  assert.equal(res.headers["content-type"], "text/plain; charset=utf-8");
  assert.equal(res.headers["x-content-type-options"], "nosniff");
  const upload = sha256(imageGuide("upload"));
  const finish = sha256(imageGuide("finish"));
  assert.equal(
    res.text,
    `${sha256(macCommandFile(NAMES))}  mac-command\n${sha256(startScriptFile({ ...NAMES, hub: hub.url }))}  start-script\n` +
      `${upload}  guide-upload\n${finish}  guide-finish\n`,
  );
  // What this hub's install line writes on a Mac is what the hub vouches for, byte for byte.
  const w = await installed(t);
  assert.equal(`${sha256(readFileSync(commandPath(w), "utf8"))}  mac-command`, res.text.split("\n")[0]);
  assert.equal(`${sha256(readFileSync(startPath(w), "utf8"))}  start-script`, res.text.split("\n")[1]);
  // QA's names (D21), as the start script sends them: their own Mac command and start script, the same guides.
  const launchctl = "/Users/qa/probe/qa-tools/launch_ctl-1.sh";
  const qa = await call("GET", `/mac-files.sha256?name=pazmo-qa-mac2&launchctl=${launchctl}`);
  assert.equal(qa.status, 200);
  const qaNames = { name: "pazmo-qa-mac2", launchctl, hub: hub.url };
  assert.equal(
    qa.text,
    `${sha256(macCommandFile(qaNames))}  mac-command\n${sha256(startScriptFile(qaNames))}  start-script\n${upload}  guide-upload\n${finish}  guide-finish\n`,
  );
  // Names no install line writes are refused, with nothing vouched for.
  for (const query of [
    "",
    "?name=pazmo-office",
    "?launchctl=launchctl",
    "?name=pazmo-office;id&launchctl=launchctl",
    "?name=pazmo-qa-Mac&launchctl=launchctl",
    "?name=pazmo-office&launchctl=qa/launchctl",
    "?name=pazmo-office&launchctl=%2Ftmp%2Fa%7Cb",
  ]) {
    const refused = await call("GET", `/mac-files.sha256${query}`);
    assert.equal(refused.status, 400, query);
    assert.doesNotMatch(refused.text, /[0-9a-f]{64}/, query);
  }
  assert.equal((await call("GET", "/mac-files.sha256?name=pazmo-office&launchctl=launchctl", { host: "evil.example.com" })).status, 421, "the Host check still comes first");
  // A hub without the install line answers none: the Mac then keeps its files.
  const plain = await proxyHub(t);
  assert.equal((await plain.call("GET", "/mac-files.sha256?name=pazmo-office&launchctl=launchctl")).status, 404);
  const lan = await startTestHub(t);
  assert.equal((await lan.call("GET", "/mac-files.sha256?name=pazmo-office&launchctl=launchctl")).status, 404);
});

test("mac-upload-starts-kit-plan T7, E9, E6: at login a file the Office image gives goes in only when the hub, asked over HTTPS, gives the same sha256; each file written or refused is a line of ~/.pazmo/mac-files.log, which only grows", async (t) => {
  const { hub } = await proxyHub(t, INSTALLER);
  const w = await installed(t);
  // The Mac has an earlier version's Mac command and start script; the Office now runs this hub's version, whose image
  // prints what the hub vouches for, guides included.
  const earlierCommand = later(macCommandFile(NAMES), "# an earlier hub version's Mac command");
  const earlierStart = later(startScriptFile(START_NAMES), "# an earlier hub version's start script");
  writeFileSync(commandPath(w), earlierCommand);
  writeFileSync(startPath(w), earlierStart);
  const files = { command: macCommandFile(NAMES), start: startScriptFile(START_NAMES), upload: imageGuide("upload"), finish: imageGuide("finish") };
  writeFileSync(`${w.log}.file.mac-command`, files.command);
  writeFileSync(`${w.log}.file.start-script`, files.start);
  writeFileSync(`${w.log}.guide.upload`, files.upload);
  writeFileSync(`${w.log}.guide.finish`, files.finish);

  const r = await login(w, hubAt(hub.port));
  assert.equal(r.code, 0, r.log);
  assert.equal(readFileSync(commandPath(w), "utf8"), files.command);
  assert.equal(readFileSync(startPath(w), "utf8"), files.start);
  for (const which of ["upload", "finish"]) {
    assert.equal(readFileSync(join(guideDir(w, which), "SKILL.md"), "utf8"), files[which]);
    assert.equal(readFileSync(join(guideDir(w, which), ".pazmo-managed"), "utf8"), `${sha256(files[which])}\n`);
  }
  assert.match(
    r.log,
    /Mac 명령 ~\/\.pazmo\/bin\/pazmo-office를 Office의 버전으로 바꿨습니다\n로그인 스크립트 ~\/\.pazmo\/office-start\.sh를 Office의 버전으로 바꿨습니다\. 다음 로그인부터 씁니다\nclaude용 허브 올리기 안내를 ~\/\.claude\/skills\/pazmo-hub-upload에 두었습니다\nclaude용 결과 승인 안내를 ~\/\.claude\/skills\/pazmo-hub-finish에 두었습니다\n/,
  );
  // Asked once, over HTTPS at the address the install line wrote, for this Mac's names.
  assert.deepEqual(w.calls().filter((c) => c.startsWith("curl ")), [SUMS_CALL]);
  const first = records(w);
  assert.equal(first.length, 4, first.join("\n"));
  for (const [i, key] of ["command", "start", "upload", "finish"].entries())
    assert.match(first[i], recordLine(SHOWN[key], WROTE, sha256(files[key]), sha256(files[key])));

  // The next login runs the start script the hub vouched for. The Office image now gives other files than the hub
  // says (E6): none goes in, each is a line of the record, and the record keeps what it had.
  const other = {
    command: LATER_COMMAND,
    start: later(files.start, "# not the hub's start script"),
    upload: `${files.upload}\n<!-- not the hub's guide -->\n`,
    finish: `${files.finish}\n<!-- not the hub's guide -->\n`,
  };
  writeFileSync(`${w.log}.file.mac-command`, other.command);
  writeFileSync(`${w.log}.file.start-script`, other.start);
  writeFileSync(`${w.log}.guide.upload`, other.upload);
  writeFileSync(`${w.log}.guide.finish`, other.finish);
  const refused = await login(w, hubAt(hub.port));
  assert.equal(refused.code, 0, refused.log);
  assert.equal(readFileSync(commandPath(w), "utf8"), files.command);
  assert.equal(readFileSync(startPath(w), "utf8"), files.start);
  for (const which of ["upload", "finish"]) {
    assert.equal(readFileSync(join(guideDir(w, which), "SKILL.md"), "utf8"), files[which]);
    assert.equal(readFileSync(join(guideDir(w, which), ".pazmo-managed"), "utf8"), `${sha256(files[which])}\n`);
  }
  const kept = "Office가 준 것이 허브가 알려 준 sha256과 달라 그대로 둡니다";
  assert.match(
    refused.log,
    new RegExp(
      `Mac 명령 ~/\\.pazmo/bin/pazmo-office: ${kept}\\n로그인 스크립트 ~/\\.pazmo/office-start\\.sh: ${kept}\\n` +
        `claude용 허브 올리기 안내: ${kept}\\nclaude용 결과 승인 안내: ${kept}\\n`,
    ),
  );
  assert.deepEqual(w.calls().filter((c) => c.startsWith("curl ")), [SUMS_CALL]);
  const second = records(w);
  assert.equal(second.length, 8, second.join("\n"));
  assert.deepEqual(second.slice(0, 4), first);
  for (const [i, key] of ["command", "start", "upload", "finish"].entries())
    assert.match(second[4 + i], recordLine(SHOWN[key], DIFFERS, sha256(other[key]), sha256(files[key])));
  assert.equal(readdirSync(join(w.home, ".pazmo")).some((f) => f.endsWith(".tmp")), false, "no temporary file left");
  assert.deepEqual(readdirSync(join(w.home, ".pazmo", "bin")), ["pazmo-office"]);

  // The record outlives what removes the start script (uninstall here, mac disconnect alike): no script of this Mac
  // cuts or removes it; the start script only appends to it.
  const before = readFileSync(recordPath(w), "utf8");
  const off = await command(w, ["uninstall"], ON);
  assert.equal(off.code, 0, off.text);
  assert.equal(existsSync(startPath(w)), false);
  assert.equal(readFileSync(recordPath(w), "utf8"), before);
  assert.deepEqual(startScriptFile(START_NAMES).match(/.*\$MAC_FILES_LOG.*/g), [
    '  echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) $1 $2 sha256=$FILE_SUM hub=${HUB_SUM:--} office=$(printf \'%s\' "$IMAGE" | tr -c \'A-Za-z0-9._/:@-\' \'?\')" >>"$MAC_FILES_LOG"',
  ]);
  for (const text of [script(), startScriptFile(START_NAMES), macCommandFile(NAMES)]) {
    assert.doesNotMatch(text, /\brm\b[^\n]*(mac-files|MAC_FILES_LOG)/);
    assert.equal((text.match(/\$MAC_FILES_LOG/g) ?? []).length, (text.match(/>>"\$MAC_FILES_LOG"/g) ?? []).length, "only ever appended to");
  }
  assert.doesNotMatch(macCommandFile(NAMES), /mac-files|MAC_FILES_LOG/);
});

test("mac-upload-starts-kit-plan T7, E9: when the hub cannot say (out of reach, a hub from before it, an answer without the file) the file stays and the record says so; when the record cannot be written, nothing is", async (t) => {
  const w = await installed(t);
  const upload = "---\nname: pazmo-hub-upload\ndescription: later\n---\n# later\n";
  const finish = "---\nname: pazmo-hub-finish\ndescription: later\n---\n# later\n";
  writeFileSync(`${w.log}.file.mac-command`, LATER_COMMAND);
  writeFileSync(`${w.log}.file.start-script`, LATER_START);
  writeFileSync(`${w.log}.guide.upload`, upload);
  writeFileSync(`${w.log}.guide.finish`, finish);
  const installedGuide = readFileSync(join(guideDir(w, "upload"), "SKILL.md"), "utf8");
  const unchanged = () => {
    assert.equal(readFileSync(commandPath(w), "utf8"), macCommandFile(NAMES));
    assert.equal(readFileSync(startPath(w), "utf8"), startScriptFile(START_NAMES));
    assert.equal(readFileSync(join(guideDir(w, "upload"), "SKILL.md"), "utf8"), installedGuide);
    assert.equal(readdirSync(join(w.home, ".pazmo")).some((f) => f.endsWith(".tmp")), false, "no temporary file left");
  };
  const unsaid = "허브에서 sha256을 받지 못해 그대로 둡니다";
  const saysUnsaid = (log) =>
    assert.match(
      log,
      new RegExp(
        `Mac 명령 ~/\\.pazmo/bin/pazmo-office: ${unsaid}\\n로그인 스크립트 ~/\\.pazmo/office-start\\.sh: ${unsaid}\\n` +
          `claude용 허브 올리기 안내: ${unsaid}\\nclaude용 결과 승인 안내: ${unsaid}\\n`,
      ),
    );
  const unsaidLines = (lines) => {
    assert.equal(lines.length, 4, lines.join("\n"));
    const sums = [LATER_COMMAND, LATER_START, upload, finish].map(sha256);
    for (const [i, key] of ["command", "start", "upload", "finish"].entries()) assert.match(lines[i], recordLine(SHOWN[key], UNSAID, sums[i], "-"));
  };

  // A hub out of reach: asked again at each of the 30 looks, while the record says so once for each file.
  const away = await login(w, ON_AT_LOGIN);
  assert.equal(away.code, 0, away.log);
  unchanged();
  saysUnsaid(away.log);
  assert.deepEqual(w.calls().filter((c) => c.startsWith("curl ")), Array(30).fill(SUMS_CALL));
  unsaidLines(records(w));

  // A hub from before this (no /mac-files.sha256: 404), as a hub rolled back past this work.
  const old = await proxyHub(t);
  const before = await login(w, hubAt(old.hub.port));
  assert.equal(before.code, 0, before.log);
  unchanged();
  saysUnsaid(before.log);
  assert.equal(w.calls().filter((c) => c.startsWith("curl ")).length, 30);
  unsaidLines(records(w).slice(4));

  // An answer that vouches for the Mac command only (a line it cannot read is no answer): only that goes in.
  writeFileSync(`${w.log}.sums`, `${sha256(LATER_COMMAND)}  mac-command\n${sha256(LATER_START).toUpperCase()}  start-script\nnot a sum  guide-upload\n`);
  const part = await login(w, ON_AT_LOGIN);
  assert.equal(part.code, 0, part.log);
  assert.equal(readFileSync(commandPath(w), "utf8"), LATER_COMMAND);
  assert.equal(readFileSync(startPath(w), "utf8"), startScriptFile(START_NAMES));
  assert.match(part.log, new RegExp(`Mac 명령 ~/\\.pazmo/bin/pazmo-office를 Office의 버전으로 바꿨습니다\\n로그인 스크립트 ~/\\.pazmo/office-start\\.sh: ${unsaid}\\n`));
  const partLines = records(w).slice(8);
  assert.equal(partLines.length, 4, partLines.join("\n"));
  assert.match(partLines[0], recordLine(SHOWN.command, WROTE, sha256(LATER_COMMAND), sha256(LATER_COMMAND)));
  assert.match(partLines[1], recordLine(SHOWN.start, UNSAID, sha256(LATER_START), "-"));

  // A record that cannot be written: the file the hub vouches for is not written either.
  const lines = records(w);
  writeFileSync(commandPath(w), macCommandFile(NAMES));
  const record = recordPath(w);
  rmSync(record);
  mkdirSync(record);
  vouch(w, { "mac-command": LATER_COMMAND });
  const blocked = await login(w, ON_AT_LOGIN);
  assert.equal(blocked.code, 0, blocked.log);
  assert.equal(readFileSync(commandPath(w), "utf8"), macCommandFile(NAMES), "the Mac command stays as it was");
  assert.equal(readdirSync(join(w.home, ".pazmo")).some((f) => f.endsWith(".tmp")), false, "no temporary file left");
  assert.match(blocked.log, /Mac 명령 ~\/\.pazmo\/bin\/pazmo-office: 기록 파일 ~\/\.pazmo\/mac-files\.log에 쓰지 못해 그대로 둡니다\n/);
  assert.equal(lines.length, 12);
});

test("mac-upload-starts-kit-plan T7, E9: when the hub cannot say at the first look and does at a later one in the same login (a network to it that comes up after the Office, say a VPN), the files go in at that look; the record says the hub could not say once for each file; a file settled for the image is not looked at again", async (t) => {
  const { hub } = await proxyHub(t, INSTALLER);
  const w = await installed(t);
  // As in "… goes in only when the hub …": an earlier version's Mac command and start script on the Mac, and the Office
  // runs this hub's version, whose image prints what the hub vouches for.
  writeFileSync(commandPath(w), later(macCommandFile(NAMES), "# an earlier hub version's Mac command"));
  writeFileSync(startPath(w), later(startScriptFile(START_NAMES), "# an earlier hub version's start script"));
  const files = { command: macCommandFile(NAMES), start: startScriptFile(START_NAMES), upload: imageGuide("upload"), finish: imageGuide("finish") };
  writeFileSync(`${w.log}.file.mac-command`, files.command);
  writeFileSync(`${w.log}.file.start-script`, files.start);
  writeFileSync(`${w.log}.guide.upload`, files.upload);
  writeFileSync(`${w.log}.guide.finish`, files.finish);

  // The hub is out of reach at the first two looks, and answers from the third.
  const r = await login(w, { ...hubAt(hub.port), FAKE_HUB_AWAY: "2" });
  assert.equal(r.code, 0, r.log);
  assert.equal(readFileSync(commandPath(w), "utf8"), files.command);
  assert.equal(readFileSync(startPath(w), "utf8"), files.start);
  for (const which of ["upload", "finish"]) {
    assert.equal(readFileSync(join(guideDir(w, which), "SKILL.md"), "utf8"), files[which]);
    assert.equal(readFileSync(join(guideDir(w, which), ".pazmo-managed"), "utf8"), `${sha256(files[which])}\n`);
  }
  // Asked at each look until it answered; then the image is done: the hub is not asked again, nor the image run.
  assert.deepEqual(w.calls().filter((c) => c.startsWith("curl ")), Array(3).fill(SUMS_CALL));
  assert.equal(w.docker().filter((c) => c === macFileCall("mac-command")).length, 3);
  assert.equal(w.docker().filter((c) => c.startsWith("docker exec ")).length, 12);
  const unsaid = "허브에서 sha256을 받지 못해 그대로 둡니다";
  const looks = r.log.split(new RegExp(`Office\\(${regex(IMAGE)}\\)가 이 Mac에 둘 것을 확인합니다\\n`)).slice(1);
  assert.equal(looks.length, 3, r.log);
  for (const look of looks.slice(0, 2))
    assert.equal(
      look,
      `Mac 명령 ~/.pazmo/bin/pazmo-office: ${unsaid}\n로그인 스크립트 ~/.pazmo/office-start.sh: ${unsaid}\n` +
        `claude용 허브 올리기 안내: ${unsaid}\nclaude용 결과 승인 안내: ${unsaid}\n`,
    );
  assert.equal(
    looks[2],
    "Mac 명령 ~/.pazmo/bin/pazmo-office를 Office의 버전으로 바꿨습니다\n로그인 스크립트 ~/.pazmo/office-start.sh를 Office의 버전으로 바꿨습니다. 다음 로그인부터 씁니다\n" +
      "claude용 허브 올리기 안내를 ~/.claude/skills/pazmo-hub-upload에 두었습니다\nclaude용 결과 승인 안내를 ~/.claude/skills/pazmo-hub-finish에 두었습니다\n",
  );
  // The record: that the hub could not say, once for each file, then each file written.
  const first = records(w);
  assert.equal(first.length, 8, first.join("\n"));
  for (const [i, key] of ["command", "start", "upload", "finish"].entries()) {
    assert.match(first[i], recordLine(SHOWN[key], UNSAID, sha256(files[key]), "-"));
    assert.match(first[4 + i], recordLine(SHOWN[key], WROTE, sha256(files[key]), sha256(files[key])));
  }

  // The next login, the image giving later files: the hub is out of reach at the first look; from the second it gives
  // another sha256 for the Mac command, the start script's own, and none for the guides. The Mac command (not what the
  // hub says) and the start script (written) are settled at the second look; only the guides are looked at again, to
  // the last look, and their record line is not written again.
  rmSync(`${w.log}.curl-n`, { force: true });
  const next = {
    command: LATER_COMMAND,
    start: later(files.start, "# a later hub version's start script"),
    upload: `${files.upload}\n<!-- later -->\n`,
    finish: `${files.finish}\n<!-- later -->\n`,
  };
  writeFileSync(`${w.log}.file.mac-command`, next.command);
  writeFileSync(`${w.log}.file.start-script`, next.start);
  writeFileSync(`${w.log}.guide.upload`, next.upload);
  writeFileSync(`${w.log}.guide.finish`, next.finish);
  vouch(w, { "mac-command": files.command, "start-script": next.start });
  const mixed = await login(w, { ...ON_AT_LOGIN, FAKE_HUB_AWAY: "1" });
  assert.equal(mixed.code, 0, mixed.log);
  assert.equal(readFileSync(commandPath(w), "utf8"), files.command);
  assert.equal(readFileSync(startPath(w), "utf8"), next.start);
  for (const which of ["upload", "finish"]) assert.equal(readFileSync(join(guideDir(w, which), "SKILL.md"), "utf8"), files[which]);
  assert.equal(w.calls().filter((c) => c.startsWith("curl ")).length, 30);
  const execs = w.docker().filter((c) => c.startsWith("docker exec "));
  assert.equal(execs.filter((c) => c === macFileCall("mac-command")).length, 2);
  assert.equal(execs.filter((c) => c === macFileCall("start-script")).length, 2);
  assert.equal(execs.filter((c) => c === "docker exec pazmo-office pazmo-office team upload --guide").length, 30);
  assert.equal(execs.filter((c) => c === "docker exec pazmo-office pazmo-office team finish --guide").length, 30);
  assert.equal(mixed.log.match(/가 이 Mac에 둘 것을 확인합니다\n/g).length, 30, mixed.log);
  assert.match(
    mixed.log,
    new RegExp(
      `Mac 명령 ~/\\.pazmo/bin/pazmo-office: Office가 준 것이 허브가 알려 준 sha256과 달라 그대로 둡니다\\n` +
        `로그인 스크립트 ~/\\.pazmo/office-start\\.sh를 Office의 버전으로 바꿨습니다\\. 다음 로그인부터 씁니다\\n` +
        `claude용 허브 올리기 안내: ${unsaid}\\nclaude용 결과 승인 안내: ${unsaid}\\n`,
    ),
  );
  const second = records(w);
  assert.equal(second.length, 14, second.join("\n"));
  assert.deepEqual(second.slice(0, 8), first);
  for (const [i, key] of ["command", "start", "upload", "finish"].entries()) assert.match(second[8 + i], recordLine(SHOWN[key], UNSAID, sha256(next[key]), "-"));
  assert.match(second[12], recordLine(SHOWN.command, DIFFERS, sha256(next.command), sha256(files.command)));
  assert.match(second[13], recordLine(SHOWN.start, WROTE, sha256(next.start), sha256(next.start)));
  assert.equal(readdirSync(join(w.home, ".pazmo")).some((f) => f.endsWith(".tmp")), false, "no temporary file left");
});

// ---- E4: a Mac the earlier install line set up ----

const BUSY = "옛 Office가 일하는 중이라 옮기지 않았습니다. 일이 끝난 뒤 설치 한 줄을 다시 실행하세요";
const macLinkImport = exec(`container mac-link --hub ${PUBLIC}`);
const macConnect = exec(`mac connect --hub ${PUBLIC} --name Team-MacBook-Pro`);
/** GitHub 로그인 (D25): after the earlier Office's connection went in, so the hub tells this member's repos. */
const ghLogin = exec(`container gh-login --hub ${PUBLIC}`);
/** The docker calls but the commit author's (D29) and the claude guides' (T9), which come last. */
const noGuides = (calls) => calls.filter((c) => !c.endsWith(" --guide") && ![GIT_IDENTITY, GIT_ADDRESSES, GIT_AUTHORS].includes(c) && !c.startsWith("docker exec pazmo-office git "));

test("E4: the earlier Office is stopped and its LaunchAgent removed before the container starts, and its Mac connection goes to the container before GitHub 로그인", async (t) => {
  const w = world(t);
  const old = earlierOffice(w);
  // Piped into sh, as a person runs it: none of the earlier Office's tools reads the script either.
  const r = await w.run(script(), {
    pipe: true,
    env: { ...READY, FAKE_LOADED: "1", FAKE_OLD_ON: "1", FAKE_GIT_NAME: "Dev Person", FAKE_GIT_EMAIL: "dev@example.com" },
  });
  assert.equal(r.code, 0, r.text);
  // D29: the commits keep the author the earlier Office's git gave them, this Mac's own.
  assert.deepEqual(w.containerGit(), [containerConfig("user.name", "Dev Person"), containerConfig("user.email", "dev@example.com")]);
  const readers = w.stdinKinds().filter((line) => /^(node|launchctl|sleep) /.test(line));
  assert.ok(readers.length >= 4, readers.join("\n"));
  assert.deepEqual(readers.filter((line) => !line.endsWith(" char")), []);
  const steps = r.stdout.split("\n").filter((l) => l.startsWith("==> "));
  assert.deepEqual(steps, ["==> 필요한 프로그램 설치", "==> 옛 Office 옮기기", "==> Office 준비", "==> Claude 로그인", "==> GitHub 로그인", "==> 내 Mac 연결"]);
  assert.match(r.stdout, /옛 Office를 멈추고 로그인할 때 자동 실행을 지웠습니다/);

  const calls = w.calls();
  const at = (c) => calls.indexOf(c);
  const job = `gui/${process.getuid()}/com.pazmo.office`;
  const stop = `node ${old.cli} stop --team --data-dir ${old.data}`;
  assert.ok(at(stop) >= 0, calls.join("\n"));
  assert.ok(at(`launchctl bootout ${job}`) > at(stop), "stopped first, then its LaunchAgent goes");
  assert.equal(calls.filter((c) => c === stop).length, 2, "and stopped again: the agent's interval may have started it in between");
  assert.ok(calls.lastIndexOf(stop) > at(`launchctl bootout ${job}`));
  assert.ok(calls.findIndex((c) => c.startsWith("colima start")) > calls.lastIndexOf(stop), "the two Offices never run side by side");
  assert.equal(existsSync(old.plist), false, "the LaunchAgent file is gone");

  // The same Mac: its connection goes into the container's volume (on standard input, never an argument), then mac
  // connect keeps it.
  const docker = w.docker();
  assert.deepEqual(noGuides(docker).slice(-3), [macLinkImport, ghLogin, macConnect]);
  assert.equal(w.input("docker"), old.text);
  assert.equal(calls.some((c) => c.includes(MAC_LINK.macToken)), false, "no Mac token on a command line (E9)");
  assert.equal(r.text.includes(MAC_LINK.macToken), false, "nor on the terminal");
  // The earlier Office's data stays as it was (D14).
  assert.equal(readFileSync(old.link, "utf8"), old.text);
});

test("E4: an earlier Office at work is not moved: the install says so and ends before anything changes", async (t) => {
  const w = world(t);
  const old = earlierOffice(w);
  const r = await w.run(script(), { env: { ...READY, FAKE_LOADED: "1", FAKE_OLD_ON: "1", FAKE_OLD_BUSY: "1" } });
  assert.equal(r.code, 1);
  assert.ok(r.stderr.includes(BUSY), r.stderr);
  assert.ok(r.stderr.includes(`curl -fsSL '${PUBLIC}/install.sh' | sh`), "with the command to run again");
  assert.equal(w.calls().some((c) => /^launchctl (bootout|bootstrap|enable)/.test(c)), false, w.calls().join("\n"));
  assert.equal(existsSync(old.plist), true, "its LaunchAgent stays");
  assert.equal(w.calls().some((c) => /^(colima|docker|security) /.test(c)), false, "no VM, image or container");
});

test("E4: the LaunchAgent names the earlier Office's node, code and data folder, entities and spaces included", async (t) => {
  const w = world(t);
  const old = earlierOffice(w, {
    node: join(w.root, "other node", "bin", "node"),
    cli: join(w.home, "work & play", "office", "bin", "pazmo-office.mjs"),
    data: join(w.home, "Office <data>"),
  });
  assert.match(readFileSync(old.plist, "utf8"), /work &amp; play/);
  const r = await w.run(script(), { env: { ...READY, FAKE_LOADED: "1" } });
  assert.equal(r.code, 0, r.text);
  assert.ok(w.calls().includes(`node ${old.cli} stop --team --data-dir ${old.data}`), w.calls().join("\n"));
  assert.deepEqual(noGuides(w.docker()).slice(-3), [macLinkImport, ghLogin, macConnect], "the connection from that data folder");
});

test("E4: an earlier Office that is on without its LaunchAgent is moved too; a stop refused for another reason stops the install", async (t) => {
  const w = world(t);
  const old = earlierOffice(w, { agent: false });
  const r = await w.run(script(), { env: { ...READY, FAKE_OLD_ON: "1" } });
  assert.equal(r.code, 0, r.text);
  assert.match(r.stdout, /==> 옛 Office 옮기기/);
  assert.ok(w.calls().includes(`node ${old.cli} stop --team --data-dir ${old.data}`));

  const f = world(t);
  earlierOffice(f);
  const r2 = await f.run(script(), { env: { ...READY, FAKE_LOADED: "1", FAKE_OLD_STOP_FAILS: "1" } });
  assert.equal(r2.code, 1);
  assert.match(r2.stderr, /옛 Office를 멈추지 못했습니다: .*still pending/);
  assert.match(r2.stderr, /\[옛 Office 옮기기\] 단계에서 멈췄습니다/);
  assert.equal(f.calls().some((c) => /^(launchctl bootout|colima )/.test(c)), false, f.calls().join("\n"));
});

test("E4: a LaunchAgent launchd still holds after the bootout stops the install before the container starts", async (t) => {
  const w = world(t);
  earlierOffice(w);
  const r = await w.run(script(), { env: { ...READY, FAKE_LOADED: "1", FAKE_STUCK: "1" } });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /자동 실행을 launchd가 아직 붙들고 있습니다. 로그아웃했다가 다시 로그인한 뒤 설치 명령을 다시 실행하세요/);
  assert.equal(w.calls().filter((c) => c.startsWith("sleep ")).length, 3, "it looked three times");
  assert.equal(w.calls().some((c) => c.startsWith("colima ")), false);
});

test("E4: run again after the move (the earlier Office off, its LaunchAgent gone) there is nothing to move, and the connection is still offered to the container", async (t) => {
  const w = world(t);
  const old = earlierOffice(w, { agent: false });
  const r = await w.run(script(), { env: READY });
  assert.equal(r.code, 0, r.text);
  assert.doesNotMatch(r.stdout, /옛 Office 옮기기/);
  assert.equal(w.calls().some((c) => c.startsWith("node ") && c.includes(" stop ")), false);
  assert.equal(w.calls().some((c) => c.startsWith("launchctl bootout")), false);
  assert.deepEqual(noGuides(w.docker()).slice(-3), [macLinkImport, ghLogin, macConnect]);
  assert.equal(w.input("docker"), old.text);

  // A Mac with no earlier Office: only launchd is asked, nothing is moved or offered.
  const fresh = world(t);
  const r2 = await fresh.run(script(), { env: READY });
  assert.equal(r2.code, 0, r2.text);
  assert.deepEqual(fresh.calls().filter((c) => /^(launchctl|node|sleep) /.test(c)), [
    `launchctl print gui/${process.getuid()}/com.pazmo.office`,
    `launchctl enable gui/${process.getuid()}/com.pazmo.office.container`,
  ]);
  assert.equal(fresh.docker().includes(macLinkImport), false);
});

test("piped into sh (curl | sh), no step reads the script and the dialogs read the terminal or /dev/null", async (t) => {
  const w = world(t);
  const r = await w.run(script(), { pipe: true, env: { ...READY, FAKE_HAVE: "" } });
  assert.equal(r.code, 0, r.text);
  assert.ok(w.docker().includes(exec(`mac connect --hub ${PUBLIC} --name Team-MacBook-Pro`)), "it ran to the end");
  const readers = w.stdinKinds().filter((line) => !line.startsWith("uname "));
  assert.ok(readers.length >= 10, readers.join("\n"));
  // Node hands a child a socket, not a pipe, for its stdin: "char" (/dev/null or a terminal) or the certificate file
  // are the only safe kinds.
  // The one pipe is the install line's own: the commit authors it gives the Office, none of the script.
  assert.deepEqual(readers.filter((line) => !line.endsWith(" char") && !line.endsWith(" file")), ["docker pipe"], "no tool inherits the stream that carries the script");
  assert.equal(readFileSync(`${w.log}.authors`, "utf8"), "");
});

test("installScript refuses an unsafe hub origin; main serves PAZMO_OFFICE_COMMIT and refuses a malformed one", async () => {
  assert.throws(() => installScript({ hub: "https://pazmo'hub.example.com", ...INSTALLER }), { code: "ARGUMENT" }, "a quote in the hub origin");
  assert.throws(() => installScript({ hub: "http://pazmo-hub.example.com", ...INSTALLER }), { code: "ARGUMENT" });
  for (const officeCommit of ["main", "0123", `${COMMIT}0`, "'; id; '", COMMIT.toUpperCase()])
    assert.match(installScript({ hub: PUBLIC, officeCommit }), /^\s*IMAGE=''$/m, officeCommit);

  const data = mkdtempSync(join(tmpdir(), "hub-installer-main-"));
  const before = new Set(process.listeners("SIGTERM"));
  const beforeInt = new Set(process.listeners("SIGINT"));
  const log = console.log;
  const error = console.error;
  const exit = process.exit;
  const lines = [];
  const errors = [];
  // Each call of main ends in one process.exit; every wait for it gets its own promise, so an earlier exit cannot satisfy a later wait.
  let exited = () => {};
  const nextExit = () => new Promise((resolve) => (exited = resolve));
  const withTimeout = (promise, ms, what) => {
    let timer;
    const limit = new Promise((_, reject) => (timer = setTimeout(() => reject(new Error(`${what} did not happen within ${ms} ms`)), ms)));
    return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
  };
  console.log = (line) => lines.push(line);
  console.error = (line) => errors.push(line);
  process.exit = (code) => exited(code);
  try {
    const env = (extra) => ({ PAZMO_HUB_PUBLIC_URL: PUBLIC, PAZMO_HUB_LISTEN: "127.0.0.1:0", PAZMO_HUB_DATA_DIR: data, ...extra });
    // A bad value stops the hub before it listens, like a bad public URL does.
    const refused = nextExit();
    await main(env({ PAZMO_OFFICE_COMMIT: "main" }));
    assert.equal(await withTimeout(refused, 10_000, "the exit of a refused start"), 1);
    assert.equal(JSON.parse(errors.at(-1)).code, "ARGUMENT");
    assert.equal(lines.length, 0, "nothing was announced");

    await main(env({ PAZMO_OFFICE_COMMIT: COMMIT }));
    const ready = JSON.parse(lines.at(-1));
    const port = Number(ready.listening.split(":")[1]);
    const text = await new Promise((resolve, reject) => {
      request({ host: "127.0.0.1", port, path: "/install.sh", headers: { host: HOST } }, (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (c) => (body += c));
        res.on("end", () => resolve(body));
      }).on("error", reject).end();
    });
    assert.equal(text, installScript({ hub: PUBLIC, officeCommit: COMMIT }));
  } finally {
    try {
      // Stop the hub in every outcome, and keep the stub until its shutdown has called process.exit: a late call
      // reaching the real process.exit would end the whole test file.
      const handler = process.listeners("SIGTERM").find((l) => !before.has(l));
      if (handler) {
        const stopped = nextExit();
        handler("SIGTERM");
        assert.equal(await withTimeout(stopped, 10_000, "the hub's shutdown"), 0, "stopping the hub exits 0");
      }
    } finally {
      console.log = log;
      console.error = error;
      process.exit = exit;
      for (const l of process.listeners("SIGTERM")) if (!before.has(l)) process.removeListener("SIGTERM", l);
      for (const l of process.listeners("SIGINT")) if (!beforeInt.has(l)) process.removeListener("SIGINT", l);
      rmSync(data, { recursive: true, force: true });
    }
  }
});

test("startHub in proxy mode serves the installer of its commit (none from a checkout), and an unsafe origin refuses to start", async (t) => {
  const data = mkdtempSync(join(tmpdir(), "hub-installer-run-"));
  t.after(() => rmSync(data, { recursive: true, force: true }));
  const hub = await startHub({ mode: "proxy", publicUrl: PUBLIC, listenHost: "127.0.0.1", listenPort: 0, dataDir: data });
  t.after(() => hub.stop());
  const port = Number(hub.address().split(":")[1]);
  const text = await new Promise((resolve, reject) => {
    request({ host: "127.0.0.1", port, path: "/install.sh", headers: { host: HOST } }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (c) => (body += c));
      res.on("end", () => resolve(body));
    }).on("error", reject).end();
  });
  assert.equal(text, installScript({ hub: PUBLIC, officeCommit: null }), "a hub run from a checkout names no commit");

  // parsePublicUrl lets a quote through a host name; the installer must not.
  const db = new DatabaseSync(":memory:");
  const store = new HubStore(db);
  await assert.rejects(
    startHubServer({ store, listen: { kind: "proxy", publicUrl: "https://pazmo'hub.example.com", host: "127.0.0.1", port: 0 }, installer: INSTALLER }),
    { code: "ARGUMENT" },
  );
});

// ---- QA only (docs/stories/office-in-container.decisions.md D21) ----

/** QA's stand-in for launchctl: records its calls apart from the fake launchctl on PATH, and knows no job. */
function qaLaunchctl(w) {
  const file = join(w.root, "qa-tools", "launchctl");
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, `#!/bin/sh\necho "$*" >> "$FAKE_LOG.qa-launchctl"\n[ "$1" = print ] && exit 113\nexit 0\n`);
  chmodSync(file, 0o755);
  return { file, calls: () => (existsSync(`${w.log}.qa-launchctl`) ? readFileSync(`${w.log}.qa-launchctl`, "utf8").split("\n").filter(Boolean) : []) };
}
const QA_REPOSITORY = "localhost:5000/pazmo-office";

test("D21: a QA setting the install line cannot use, or a PAZMO_QA_ name that is none of its settings, stops it before anything runs", async (t) => {
  const w = world(t);
  const stand = qaLaunchctl(w);
  const cases = [
    [{ PAZMO_QA_NAME: "pazmo-office", PAZMO_QA_LAUNCHCTL: stand.file }, "PAZMO_QA_NAME"],
    [{ PAZMO_QA_NAME: "pazmo-qa-Mac", PAZMO_QA_LAUNCHCTL: stand.file }, "PAZMO_QA_NAME"],
    [{ PAZMO_QA_NAME: "pazmo-qa" }, "PAZMO_QA_NAME"],
    // QA's name in this user's own home would write over this Mac's own ~/.pazmo.
    [{ PAZMO_QA_NAME: "pazmo-qa", PAZMO_QA_LAUNCHCTL: stand.file, FAKE_ACCOUNT_HOME: w.home }, "PAZMO_QA_NAME"],
    [{ PAZMO_QA_LAUNCHCTL: "launchctl" }, "PAZMO_QA_LAUNCHCTL"],
    [{ PAZMO_QA_LAUNCHCTL: join(w.root, "qa-tools", "none") }, "PAZMO_QA_LAUNCHCTL"],
    [{ PAZMO_QA_IMAGE_REPOSITORY: `${QA_REPOSITORY}:tag` }, "PAZMO_QA_IMAGE_REPOSITORY"],
    [{ PAZMO_QA_IMAGE_REPOSITORY: "pazmo-office" }, "PAZMO_QA_IMAGE_REPOSITORY"],
    [{ PAZMO_QA_IMAGE_REPOSITORY: "Localhost:5000/pazmo-office" }, "PAZMO_QA_IMAGE_REPOSITORY"],
    [{ PAZMO_QA_UPDATE_RETRY_SECONDS: "9" }, "PAZMO_QA_UPDATE_RETRY_SECONDS"],
    [{ PAZMO_QA_UPDATE_RETRY_SECONDS: "3601" }, "PAZMO_QA_UPDATE_RETRY_SECONDS"],
    [{ PAZMO_QA_UPDATE_RETRY_SECONDS: "1m" }, "PAZMO_QA_UPDATE_RETRY_SECONDS"],
    [{ PAZMO_QA_CLAUDE_TOKEN_FILE: join(w.root, "no-such-token") }, "PAZMO_QA_CLAUDE_TOKEN_FILE"],
    [{ PAZMO_QA_GH_TOKEN_FILE: w.root }, "PAZMO_QA_GH_TOKEN_FILE"],
    [{ PAZMO_QA_NO_COMPANY_CA: "yes" }, "PAZMO_QA_NO_COMPANY_CA"],
    [{ PAZMO_QA_FAILING_CLAUDE: "true" }, "PAZMO_QA_FAILING_CLAUDE"],
    [{ PAZMO_QA_ENGINEER_MS: "9999" }, "PAZMO_QA_ENGINEER_MS"],
    [{ PAZMO_QA_ENGINEER_MS: "600001" }, "PAZMO_QA_ENGINEER_MS"],
    [{ PAZMO_QA_ENGINEER_MS: "60s" }, "PAZMO_QA_ENGINEER_MS"],
    [{ PAZMO_QA_TOKEN_STDIN: "1" }, "PAZMO_QA_TOKEN_STDIN"],
    [{ PAZMO_QA_PROFILE: "pazmo-qa" }, "PAZMO_QA_PROFILE"],
  ];
  for (const [env, name] of cases) {
    writeFileSync(w.log, "");
    const r = await w.run(script(), { env: { ...READY, ...env } });
    assert.equal(r.code, 1, `${JSON.stringify(env)}: ${r.text}`);
    assert.match(r.stderr, new RegExp(`^${name} cannot be used: `, "m"), JSON.stringify(env));
    assert.equal(w.calls().some((c) => TOOLS.test(c) || c.startsWith("launchctl ")), false, `${JSON.stringify(env)}: ${w.calls().join("\n")}`);
    assert.deepEqual(stand.calls(), []);
    assert.equal(existsSync(join(w.home, ".pazmo")), false, "nothing written");
  }
});

test("D21: under PAZMO_QA_NAME the Office VM, container, volume, LaunchAgent and Mac command are QA's, launchd is only the stand-in, and the Office container gets the Office's QA settings", async (t) => {
  const w = world(t);
  const stand = qaLaunchctl(w);
  const qa = {
    ...READY,
    FAKE_IMAGE: "",
    PAZMO_QA_NAME: "pazmo-qa",
    PAZMO_QA_LAUNCHCTL: stand.file,
    PAZMO_QA_IMAGE_REPOSITORY: QA_REPOSITORY,
    PAZMO_QA_UPDATE_RETRY_SECONDS: "60",
    PAZMO_QA_FAILING_CLAUDE: "1",
    PAZMO_QA_ENGINEER_MS: "60000",
  };
  const r = await w.run(script(), { env: qa });
  assert.equal(r.code, 0, r.text);
  const image = `${QA_REPOSITORY}:${COMMIT}`;
  const socket = `unix://${w.home}/.colima/pazmo-qa/docker.sock`;
  const calls = w.calls();
  assert.ok(calls.includes(VM_START.replace("start pazmo-office", "start pazmo-qa")), calls.join("\n"));
  assert.ok(calls.filter((c) => c.startsWith("docker ")).every((c) => c.startsWith(`docker --host ${socket} `)), "the QA VM's docker only");
  // The production names never: only the in-container command is still called pazmo-office.
  assert.equal(calls.some((c) => /--name pazmo-office|pazmo-office-(data|update|previous)|--profile pazmo-office|start pazmo-office|(exec|exec -i) pazmo-office /.test(c)), false, calls.join("\n"));
  const docker = calls.filter((c) => c.startsWith("docker ")).map((c) => c.replace(`docker --host ${socket} `, "docker "));
  assert.ok(docker.includes(`docker pull ${image}`), "the QA registry's image of the hub's commit");
  assert.ok(docker.includes(`docker run --rm -i -v pazmo-qa-data:/home/node ${image} pazmo-office container ca`));
  assert.ok(
    docker.includes(
      `docker run -d --name pazmo-qa --init --stop-timeout 30 --log-opt max-size=10m --log-opt max-file=3 -v pazmo-qa-data:/home/node -v /var/run/docker.sock:/run/docker.sock --group-add 991 -e PAZMO_QA_NAME=pazmo-qa -e PAZMO_QA_IMAGE_REPOSITORY=${QA_REPOSITORY} -e PAZMO_QA_UPDATE_RETRY_SECONDS=60 -e PAZMO_QA_FAILING_CLAUDE=1 -e PAZMO_QA_ENGINEER_MS=60000 ${image}`,
    ),
    docker.join("\n"),
  );
  assert.ok(docker.includes("docker exec -i pazmo-qa pazmo-office container claude-login"));
  // launchd is never this user's: the stand-in alone is asked.
  assert.equal(calls.some((c) => c.startsWith("launchctl ")), false, calls.join("\n"));
  assert.deepEqual(stand.calls(), [`print gui/${process.getuid()}/com.pazmo.office`, `enable gui/${process.getuid()}/com.pazmo-qa.container`]);
  const agents = join(w.home, "Library", "LaunchAgents");
  assert.deepEqual(readdirSync(agents), ["com.pazmo-qa.container.plist"]);
  assert.match(readFileSync(join(agents, "com.pazmo-qa.container.plist"), "utf8"), /<key>Label<\/key>\s*<string>com\.pazmo-qa\.container<\/string>/);
  const start = readFileSync(join(w.home, ".pazmo", "office-start.sh"), "utf8");
  assert.match(start, /^PROFILE=pazmo-qa$/m);
  assert.match(start, /^CONTAINER=pazmo-qa$/m);
  assert.doesNotMatch(start, /__NAME__|pazmo-office-(update|previous)/);
  const command = readFileSync(join(w.home, ".pazmo", "bin", "pazmo-office"), "utf8");
  for (const line of ["PROFILE=pazmo-qa", "CONTAINER=pazmo-qa", "VOLUME=pazmo-qa-data", "AGENT_LABEL=com.pazmo-qa.container", `LAUNCHCTL=${stand.file}`])
    assert.ok(command.split("\n").includes(line), line);
  assert.doesNotMatch(command, /__[A-Z_]+__|pazmo-office-(update|previous)/);

  // At login the start script works on QA's VM and container, and the Mac command's disconnect only on QA's.
  mkdirSync(join(w.home, ".colima", "pazmo-qa"), { recursive: true });
  const at = await login(w, { FAKE_STATES: "pazmo-qa=false" });
  assert.equal(at.code, 0, at.log);
  assert.ok(readFileSync(w.log, "utf8").includes(`docker --host ${socket} start pazmo-qa`), readFileSync(w.log, "utf8"));
  // mac-upload-starts-kit-plan T5: the start script asks QA's Office container for QA's files, with QA's names, which
  // are what the install line wrote; launchd is not asked.
  const qaNames = { name: "pazmo-qa", launchctl: stand.file };
  assert.ok(start.split("\n").includes(`LAUNCHCTL=${stand.file}`));
  assert.equal(start, startScriptFile({ ...qaNames, hub: PUBLIC }));
  assert.equal(command, macCommandFile(qaNames));
  const launchctlBefore = stand.calls().length;
  const on = await login(w, { FAKE_STATES: "pazmo-qa=true", FAKE_RUN_IMAGE: image });
  assert.equal(on.code, 0, on.log);
  const asked = w.calls().map((c) => c.replace(`docker --host ${socket} `, "docker ")).filter((c) => c.startsWith("docker exec "));
  // The same at each of the 30 looks: this image gives neither Mac file and the hub is out of reach for the guides (T7).
  assert.deepEqual(
    asked,
    Array(30)
      .fill([
        `docker exec pazmo-qa pazmo-office container mac-command --name pazmo-qa --launchctl ${stand.file}`,
        `docker exec pazmo-qa pazmo-office container start-script --name pazmo-qa --launchctl ${stand.file} --hub ${PUBLIC}`,
        "docker exec pazmo-qa pazmo-office team upload --guide",
        "docker exec pazmo-qa pazmo-office team finish --guide",
      ])
      .flat(),
  );
  assert.equal(stand.calls().length, launchctlBefore);
  assert.equal(w.calls().some((c) => c.startsWith("launchctl ")), false);
  writeFileSync(w.log, "");
  const off = await new Promise((resolve) => {
    const child = spawn("/bin/sh", [join(w.home, ".pazmo", "bin", "pazmo-office"), "uninstall"], {
      stdio: ["ignore", "pipe", "pipe"],
      env: { PATH: `${join(w.root, "fakebin")}:/usr/bin:/bin`, HOME: w.home, PAZMO_BREW_PREFIX: w.prefix, FAKE_LOG: w.log, FAKE_STATES: "pazmo-qa=true", FAKE_RUN_IMAGE: image, FAKE_RUN_OUT: '{"uninstalled":true}' },
    });
    let out = "";
    child.stdout.on("data", (c) => (out += c));
    child.stderr.on("data", (c) => (out += c));
    child.on("close", (code) => resolve({ code, out }));
  });
  assert.equal(off.code, 0, off.out);
  const after = w.calls().map((c) => c.replace(`docker --host ${socket} `, "docker "));
  assert.ok(after.includes(`docker run --rm -v pazmo-qa-data:/home/node ${image} pazmo-office container uninstall`), after.join("\n"));
  assert.ok(after.includes("docker rm pazmo-qa"));
  assert.equal(after.some((c) => c.startsWith("launchctl ")), false);
  assert.ok(stand.calls().includes(`bootout gui/${process.getuid()}/com.pazmo-qa.container`));
});

test("D21: Claude and GitHub log in with the token files instead of the browser, given on standard input, and with PAZMO_QA_NO_COMPANY_CA no company certificate is read or handed on", async (t) => {
  const w = world(t);
  const claude = join(w.root, "claude-token");
  const gh = join(w.root, "gh-token");
  const claudeToken = `sk-ant-oat01-${"c".repeat(40)}`;
  const ghToken = `ghp_${"g".repeat(36)}`;
  writeFileSync(claude, `${claudeToken}\n`, { mode: 0o600 });
  writeFileSync(gh, `${ghToken}\n`, { mode: 0o600 });
  const r = await w.run(script(), {
    env: { ...READY, FAKE_CERTS: CERT, PAZMO_QA_CLAUDE_TOKEN_FILE: claude, PAZMO_QA_GH_TOKEN_FILE: gh, PAZMO_QA_NO_COMPANY_CA: "1" },
  });
  assert.equal(r.code, 0, r.text);
  const docker = w.docker();
  assert.deepEqual(docker.filter((c) => c.includes("-login") || c.includes("mac connect")), [
    "docker exec -i -e PAZMO_QA_TOKEN_STDIN=1 pazmo-office pazmo-office container claude-login",
    `docker exec -i -e PAZMO_QA_TOKEN_STDIN=1 pazmo-office pazmo-office container gh-login --hub ${PUBLIC}`,
    // D25: on a Mac paired just now, mac connect logs in to the member's Git hosts, with the same token.
    `docker exec -i -e PAZMO_QA_TOKEN_STDIN=1 pazmo-office pazmo-office mac connect --hub ${PUBLIC} --name Team-MacBook-Pro`,
  ]);
  // The tokens are the files', on standard input: never on a command line or in the terminal (E9).
  assert.equal(w.input("docker"), `${ghToken}\n`, "the last login read the GitHub token file");
  for (const token of [claudeToken, ghToken]) {
    assert.equal(r.text.includes(token), false);
    assert.equal(readFileSync(w.log, "utf8").includes(token), false);
  }
  assert.equal(w.calls().some((c) => c.startsWith("security ")), false, "the keychain is not read");
  assert.equal(readFileSync(join(w.home, ".pazmo", "company-ca.pem"), "utf8"), "");
  assert.equal(w.input("colima"), "", "the VM's docker gets none");
  // Without them the logins are the browser's, as before.
  const plain = world(t);
  await plain.run(script(), { env: READY });
  assert.deepEqual(plain.docker().filter((c) => c.includes("-login")), [exec("container claude-login"), exec(`container gh-login --hub ${PUBLIC}`)]);
});

// ---- claude-plugin-installs-office T2 (D4, D7): the install line's step record, for the plugin's Claude ----

const STEPS = ["필요한 프로그램 설치", "Office 준비", "Claude 로그인", "GitHub 로그인", "내 Mac 연결"];
const SEE_WINDOW = "터미널 창에 남은 메시지를 확인하세요.";
const ENDED = {
  reason: "설치가 끝나기 전에 멈췄습니다. 설치 창이 닫혔거나 예상하지 못한 오류가 났습니다.",
  fix: "터미널 창이 남아 있으면 그 메시지를 확인하세요.",
};
const statusFile = (w) => join(w.home, ".pazmo", "install-status");

/** The record as the plugin reads it: one key=value a line, these keys only, passed= once for each step passed. */
function parseStatus(text) {
  const lines = text.split("\n");
  assert.equal(lines.at(-1), "", `it ends with a newline: ${text}`);
  const status = { passed: [] };
  for (const line of lines.slice(0, -1)) {
    assert.match(line, /^(hub|time|state|step|passed|reason|fix)=/, `a line of the record: ${line}`);
    const at = line.indexOf("=");
    const key = line.slice(0, at);
    if (key === "passed") status.passed.push(line.slice(at + 1));
    else {
      assert.equal(status[key], undefined, `${key} once: ${text}`);
      status[key] = line.slice(at + 1);
    }
  }
  return status;
}
const readStatus = (w) => parseStatus(readFileSync(statusFile(w), "utf8"));
/** What the plugin tells the person from it: the state, the step, the steps passed and, for a stop, why and the fix. */
const told = ({ state, step, passed, reason, fix }) => ({ state, step, passed, reason, fix });
const stopped = (step, passed, reason, fix) => ({ state: "stopped", step, passed, reason, fix });

/** The record as each tool call saw it (FAKE_STATUS_SEEN), the Office VM's --host left out. */
function statusSeen(w) {
  return readFileSync(`${w.log}.status`, "utf8")
    .split(/^--- /m)
    .slice(1)
    .map((chunk) => {
      const nl = chunk.indexOf("\n");
      return { call: chunk.slice(0, nl).replace(`docker --host ${w.socket} `, "docker "), status: parseStatus(chunk.slice(nl + 1)) };
    });
}

// macOS's /bin/sh (bash) runs the EXIT trap when a signal ends it; dash does not.
const SH_TRAPS_SIGNALS = spawnSync("/bin/sh", ["-c", "echo $BASH_VERSION"], { encoding: "utf8" }).stdout.trim() !== "";

test("claude-plugin-installs-office T2, D4: the install line keeps ~/.pazmo/install-status: running at each step with the steps passed so far, done at the end, this user's only; a run again starts it over", async (t) => {
  const w = world(t);
  const r = await w.run(script(), { env: { ...READY, FAKE_HAVE: "", FAKE_STATUS_SEEN: "1" } });
  assert.equal(r.code, 0, r.text);
  const s = readStatus(w);
  assert.equal(s.hub, PUBLIC);
  assert.match(s.time, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
  assert.deepEqual(told(s), { state: "done", step: "", passed: STEPS, reason: undefined, fix: undefined });
  assert.equal(statSync(statusFile(w)).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(join(w.home, ".pazmo")).filter((f) => f.startsWith("install-status")), ["install-status"], "nothing left beside it");

  // While the window is at a step, the record says which, and which passed before it.
  const seen = statusSeen(w);
  const at = (call) => {
    const snap = seen.find((x) => x.call.startsWith(call));
    assert.ok(snap, `${call}: ${seen.map((x) => x.call).join("\n")}`);
    return told(snap.status);
  };
  const running = (step, passed) => ({ state: "running", step, passed, reason: undefined, fix: undefined });
  assert.deepEqual(at("uname -s"), running("", []), "before the first step");
  assert.deepEqual(at("brew install colima docker"), running(STEPS[0], []));
  assert.deepEqual(at("colima start pazmo-office"), running(STEPS[1], STEPS.slice(0, 1)));
  assert.deepEqual(at(exec("container claude-login")), running(STEPS[2], STEPS.slice(0, 2)));
  assert.deepEqual(at(exec(`container gh-login --hub ${PUBLIC}`)), running(STEPS[3], STEPS.slice(0, 3)));
  assert.deepEqual(at(exec(`mac connect --hub ${PUBLIC}`)), running(STEPS[4], STEPS.slice(0, 4)));

  // E5: on a Mac connected already a run again starts the record over and ends done the same way; one that stops
  // leaves no passed step of the run before.
  const again = await w.run(script(), { env: READY });
  assert.equal(again.code, 0, again.text);
  assert.deepEqual(told(readStatus(w)), { state: "done", step: "", passed: STEPS, reason: undefined, fix: undefined });
  const cut = await w.run(script(), { env: { ...READY, FAKE_FAIL: "colima start" } });
  assert.equal(cut.code, 1);
  assert.deepEqual(told(readStatus(w)), stopped(STEPS[1], STEPS.slice(0, 1), "Office VM을 켜지 못했습니다.", SEE_WINDOW));
});

test("claude-plugin-installs-office T2, E3: a step that stops leaves state=stopped, the step, the steps before it, and why with how to fix it in the line's own words; the window says what it said before", async (t) => {
  const cases = [
    [{ ...READY, FAKE_HAVE: "docker", FAKE_FAIL: "brew install" }, 0, "Homebrew로 필요한 프로그램(colima)을 설치하지 못했습니다.", SEE_WINDOW],
    [{ ...READY, FAKE_FAIL: "colima start" }, 1, "Office VM을 켜지 못했습니다.", SEE_WINDOW],
    // The example of E3: Office 준비 stops getting the image.
    [{ ...READY, FAKE_IMAGE: "", FAKE_FAIL_IN: `pull ${IMAGE}` }, 1, "Office 이미지를 받지 못했습니다.", "이 Mac에서 ghcr.io에 닿는지(인터넷, 사내 VPN·프록시) 확인하세요."],
    [{ ...READY, FAKE_LABEL: "f".repeat(40) }, 1, `Office 이미지가 허브의 Office 버전(${COMMIT})으로 만든 이미지가 아닙니다.`, "허브 관리자에게 알리세요."],
    [{ ...READY, FAKE_FAIL_IN: "container ca" }, 1, "회사 인증서를 Office 데이터에 넣지 못했습니다.", SEE_WINDOW],
    [
      { ...READY, FAKE_CONTAINER: "ghcr.io/syjkim0125/pazmo-office:old true", FAKE_FAIL_IN: "pazmo-office stop --team" },
      1,
      "Office가 일하는 중이라 새 버전으로 바꾸지 않았습니다.",
      "Office의 일이 끝나기를 기다리세요.",
    ],
    [{ ...READY, FAKE_GID: "" }, 1, "Office VM의 docker 소켓을 확인하지 못했습니다.", SEE_WINDOW],
    [{ ...READY, FAKE_FAIL_IN: "container claude-login" }, 2, "Claude 로그인을 마치지 못했습니다.", SEE_WINDOW],
    [{ ...READY, FAKE_FAIL_IN: "container gh-login" }, 3, "GitHub 로그인을 마치지 못했습니다.", SEE_WINDOW],
    [{ ...READY, FAKE_FAIL_IN: "mac connect" }, 4, "이 Mac을 허브에 연결하지 못했습니다.", SEE_WINDOW],
    [{ ...READY, FAKE_FAIL_IN: "container git-identity" }, 4, "Office의 커밋 작성자(git 이름과 이메일)를 넣지 못했습니다.", SEE_WINDOW],
  ];
  for (const [env, i, reason, fix] of cases) {
    const w = world(t);
    const r = await w.run(script(), { env });
    assert.equal(r.code, 1, `${reason}: ${r.text}`);
    assert.ok(r.stderr.includes(`[${STEPS[i]}] 단계에서 멈췄습니다`), r.stderr);
    assert.deepEqual(told(readStatus(w)), stopped(STEPS[i], STEPS.slice(0, i), reason, fix), r.text);
    assert.equal(readStatus(w).hub, PUBLIC);
  }
});

test("claude-plugin-installs-office T2, E3, E4: a run that stops before the first step, or while it moves the earlier Office, says why in the record too", async (t) => {
  const brewInstall = '/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"';
  const cases = [
    { env: { FAKE_ARCH: "x86_64" }, want: stopped("", [], "Apple Silicon Mac에서만 설치할 수 있습니다. (이 컴퓨터: Darwin x86_64)", "") },
    {
      env: READY,
      o: { officeCommit: null },
      want: stopped("", [], "이 허브는 Office 버전을 알리지 않아 Office를 설치할 수 없습니다.", "허브 관리자에게 알리세요."),
    },
    {
      env: {},
      noBrew: true,
      want: stopped("", [], "Homebrew가 아직 없습니다.", `이 명령을 터미널에 붙여넣어 Homebrew를 먼저 설치하세요: ${brewInstall}`),
    },
    {
      env: { FAKE_ARCH: "x86_64", FAKE_HW_ARM64: "1" },
      noBrew: true,
      want: stopped("", [], "Homebrew가 아직 없습니다.", `이 명령을 터미널에 붙여넣어 Homebrew를 먼저 설치하세요: arch -arm64 ${brewInstall}`),
    },
    {
      env: { ...READY, FAKE_LOADED: "1", FAKE_OLD_ON: "1", FAKE_OLD_BUSY: "1" },
      old: true,
      want: stopped("옛 Office 옮기기", STEPS.slice(0, 1), "옛 Office가 일하는 중이라 옮기지 않았습니다.", "옛 Office의 일이 끝나기를 기다리세요."),
    },
    {
      // What the earlier Office said stays in the window.
      env: { ...READY, FAKE_LOADED: "1", FAKE_OLD_STOP_FAILS: "1" },
      old: true,
      want: stopped("옛 Office 옮기기", STEPS.slice(0, 1), "옛 Office를 멈추지 못했습니다.", SEE_WINDOW),
    },
    {
      env: { ...READY, FAKE_LOADED: "1", FAKE_STUCK: "1" },
      old: true,
      want: stopped(
        "옛 Office 옮기기",
        STEPS.slice(0, 1),
        "옛 Office를 로그인할 때 켜던 자동 실행을 launchd가 아직 붙들고 있습니다.",
        "로그아웃했다가 다시 로그인하세요.",
      ),
    },
  ];
  for (const { env, o, noBrew, old, want } of cases) {
    const w = world(t);
    if (noBrew) rmSync(join(w.prefix, "bin", "brew"));
    if (old) earlierOffice(w);
    const r = await w.run(script(o), { env });
    assert.equal(r.code, 1, r.text);
    assert.deepEqual(told(readStatus(w)), want, r.text);
  }
  // A move that goes through is a step passed like the others.
  const moved = world(t);
  earlierOffice(moved);
  const r = await moved.run(script(), { env: { ...READY, FAKE_LOADED: "1", FAKE_OLD_ON: "1" } });
  assert.equal(r.code, 0, r.text);
  assert.deepEqual(readStatus(moved).passed, [STEPS[0], "옛 Office 옮기기", ...STEPS.slice(1)]);
});

test("claude-plugin-installs-office T2: a run that ends while the record still says running, as a command that stops the script outside a step does, is recorded as stopped where it was", async (t) => {
  // ~/.pazmo/docker is a file: making the folder fails before the first step, and set -e ends the run.
  const w = world(t);
  mkdirSync(join(w.home, ".pazmo"), { recursive: true });
  writeFileSync(join(w.home, ".pazmo", "docker"), "");
  const r = await w.run(script(), { env: READY });
  assert.equal(r.code, 1, r.text);
  assert.deepEqual(told(readStatus(w)), stopped("", [], ENDED.reason, ENDED.fix));
});

test("claude-plugin-installs-office T2: the Terminal window closing during a step leaves the record stopped at that step", { skip: !SH_TRAPS_SIGNALS && "/bin/sh is not bash" }, async (t) => {
  const w = world(t);
  const r = await w.run(script(), { env: { ...READY, FAKE_HUP_IN: "container claude-login" } });
  // It ends as it did before the record: by the signal.
  assert.deepEqual([r.code, r.signal], [null, "SIGHUP"], r.text);
  assert.deepEqual(told(readStatus(w)), stopped(STEPS[2], STEPS.slice(0, 2), ENDED.reason, ENDED.fix));
  assert.equal(w.docker().some((c) => c.includes("gh-login")), false, "nothing ran after it");
});

test("claude-plugin-installs-office T2, E6: nothing a program printed goes in the record, neither a login code, a token, an invite link nor the address that allows this Mac", async (t) => {
  const claudeToken = `sk-ant-oat01-${"c".repeat(40)}`;
  const ghToken = `ghp_${"g".repeat(36)}`;
  const said = `코드 WDJB-MJHT 를 붙여넣으세요 ${PUBLIC}/mac/approve?code=WDJB-MJHT ${PUBLIC}/invite/${"i".repeat(32)} ${claudeToken} ${ghToken}`;
  for (const fail of [{}, { FAKE_FAIL_IN: "container claude-login" }, { FAKE_FAIL_IN: "container gh-login" }, { FAKE_FAIL_IN: "mac connect" }]) {
    const w = world(t);
    const claude = join(w.root, "claude-token");
    const gh = join(w.root, "gh-token");
    writeFileSync(claude, `${claudeToken}\n`, { mode: 0o600 });
    writeFileSync(gh, `${ghToken}\n`, { mode: 0o600 });
    const r = await w.run(script(), {
      env: { ...READY, FAKE_SAY: said, FAKE_STATUS_SEEN: "1", PAZMO_QA_CLAUDE_TOKEN_FILE: claude, PAZMO_QA_GH_TOKEN_FILE: gh, ...fail },
    });
    assert.ok(r.text.includes("WDJB-MJHT"), "the window shows what the dialog said");
    const records = [readFileSync(statusFile(w), "utf8"), ...statusSeen(w).map((x) => JSON.stringify(x.status))];
    for (const text of records) {
      for (const secret of ["WDJB-MJHT", "approve", "invite", claudeToken, ghToken, "sk-ant", "ghp_"]) {
        assert.equal(text.includes(secret), false, `${JSON.stringify(fail)}: ${secret} in ${text}`);
      }
    }
    const text = records[0];
    parseStatus(text);
    assert.deepEqual(text.match(/https?:\/\/\S*/g), [PUBLIC], "the hub is the only address in it");
  }
});

test("claude-plugin-installs-office T2, Unchanged: the window shows what the line without its record shows, with the same step names and exit code", async (t) => {
  const quiet = (text) => text.replace('  install_status() {\n    REC_STATE="$1"\n', "  install_status() {\n    return 0\n");
  assert.notEqual(quiet(script()), script(), "the line without its record");
  const cases = [
    { env: { ...READY, FAKE_HAVE: "" } },
    { env: { ...READY, FAKE_CONTAINER: `${IMAGE} true`, FAKE_GIT_NAME: "Dev Person", FAKE_GIT_EMAIL: "dev@example.com" } },
    { env: { ...READY, FAKE_HAVE: "docker", FAKE_FAIL: "brew install" } },
    { env: { ...READY, FAKE_IMAGE: "", FAKE_FAIL_IN: `pull ${IMAGE}` } },
    { env: { ...READY, FAKE_LABEL: "f".repeat(40) } },
    { env: { ...READY, FAKE_CONTAINER: "ghcr.io/syjkim0125/pazmo-office:old true", FAKE_FAIL_IN: "pazmo-office stop --team" } },
    { env: { ...READY, FAKE_FAIL_IN: "container claude-login" } },
    { env: { ...READY, FAKE_FAIL_IN: "mac connect" } },
    { env: { FAKE_ARCH: "x86_64" } },
    { env: READY, o: { officeCommit: null } },
    { env: {}, noBrew: true },
    { env: { FAKE_ARCH: "x86_64", FAKE_HW_ARM64: "1" }, noBrew: true },
    { env: { ...READY, FAKE_LOADED: "1", FAKE_OLD_ON: "1" }, old: true },
    { env: { ...READY, FAKE_LOADED: "1", FAKE_OLD_ON: "1", FAKE_OLD_BUSY: "1" }, old: true },
    { env: { ...READY, FAKE_LOADED: "1", FAKE_STUCK: "1" }, old: true },
    { env: READY, dockerFile: true },
    ...(SH_TRAPS_SIGNALS ? [{ env: { ...READY, FAKE_HUP_IN: "container claude-login" } }] : []),
  ];
  for (const { env, o, noBrew, old, dockerFile } of cases) {
    const seen = [];
    for (const text of [script(o), quiet(script(o))]) {
      const w = world(t);
      if (noBrew) rmSync(join(w.prefix, "bin", "brew"));
      if (old) earlierOffice(w);
      if (dockerFile) {
        mkdirSync(join(w.home, ".pazmo"), { recursive: true });
        writeFileSync(join(w.home, ".pazmo", "docker"), "");
      }
      const r = await w.run(text, { env });
      const plain = (s) => s.replaceAll(w.root, "<root>");
      seen.push({ code: r.code, signal: r.signal, stdout: plain(r.stdout), stderr: plain(r.stderr), calls: w.calls().map(plain), record: existsSync(statusFile(w)) });
    }
    const [withRecord, without] = seen;
    assert.deepEqual({ ...withRecord, record: undefined }, { ...without, record: undefined }, JSON.stringify(env));
    assert.deepEqual([withRecord.record, without.record], [true, false]);
  }
});

// ---- claude-plugin-installs-office T6 (E8, E6): where Claude Code's pazmo-office plugin carries the guides ----

// osascript reads what Claude Code keeps (D12): macOS only.
const DARWIN = process.platform === "darwin";
const guideAsked = (which) => `docker exec pazmo-office pazmo-office team ${which} --guide`;
const PLUGIN_REMOVED = (which, label) => `${label}는 Claude Code의 pazmo-office 플러그인에 있어 ~/.claude/skills/pazmo-hub-${which}에서 지웠습니다`;
const PLUGIN_HAS = (label) => `${label}는 Claude Code의 pazmo-office 플러그인에 있습니다`;
const BOTH_SHOWN = (which, label) => `${label}: 고친 안내가 ~/.claude/skills에 있어 두 안내가 함께 보입니다: ~/.claude/skills/pazmo-hub-${which}/SKILL.md`;
const UPLOAD_LABEL = "claude용 허브 올리기 안내";
const FINISH_LABEL = "claude용 결과 승인 안내";

test("claude-plugin-installs-office T6, E8: on a Mac whose Claude Code has the pazmo-office plugin, 내 Mac 연결 puts no guide in ~/.claude/skills, removes the ones it put there before and keeps the one the person changed", { skip: !DARWIN }, async (t) => {
  const w = world(t);
  // Before the plugin the guides go in as they always have, and the person changes the result approval one.
  const before = await w.run(script(), { env: READY });
  assert.equal(before.code, 0, before.text);
  const edited = join(guideDir(w, "finish"), "SKILL.md");
  writeFileSync(edited, "# the PL's own finish guide\n");
  claudePlugin(w.home);
  writeFileSync(w.log, "");
  const r = await w.run(script(), { env: READY });
  assert.equal(r.code, 0, r.text);
  assert.equal(existsSync(guideDir(w, "upload")), false, "ours is gone, its folder too");
  assert.equal(readFileSync(edited, "utf8"), "# the PL's own finish guide\n");
  assert.deepEqual(readdirSync(guideDir(w, "finish")).sort(), [".pazmo-managed", "SKILL.md"], "the person's stays as it was");
  assert.ok(r.stdout.includes(`==> 내 Mac 연결\n${PLUGIN_REMOVED("upload", UPLOAD_LABEL)}\n${BOTH_SHOWN("finish", FINISH_LABEL)}\n`), r.stdout);
  // The Office is not asked for a guide the plugin carries; the Mac connection is made as before.
  assert.equal(w.docker().some((c) => c.endsWith(" --guide")), false);
  assert.ok(w.docker().includes(exec(`mac connect --hub ${PUBLIC} --name Team-MacBook-Pro`)));
  // Run again: nothing left to remove.
  const again = await w.run(script(), { env: READY });
  assert.equal(again.code, 0, again.text);
  assert.ok(again.stdout.includes(`${PLUGIN_HAS(UPLOAD_LABEL)}\n${BOTH_SHOWN("finish", FINISH_LABEL)}\n`), again.stdout);
  assert.deepEqual(readdirSync(join(w.home, ".claude", "skills")), ["pazmo-hub-finish"]);

  // A Mac whose Claude Code never had the guides: none is made.
  const fresh = world(t);
  claudePlugin(fresh.home);
  const f = await fresh.run(script(), { env: READY });
  assert.equal(f.code, 0, f.text);
  assert.equal(existsSync(join(fresh.home, ".claude", "skills")), false);
  assert.ok(f.stdout.includes(`==> 내 Mac 연결\n${PLUGIN_HAS(UPLOAD_LABEL)}\n${PLUGIN_HAS(FINISH_LABEL)}\n`), f.stdout);

  // A skills folder reached through a link is the person's: nothing is removed through it.
  const linked = world(t);
  const elsewhere = join(linked.root, "elsewhere");
  mkdirSync(join(elsewhere, "pazmo-hub-upload"), { recursive: true });
  const ours = "---\nname: pazmo-hub-upload\ndescription: test guide\n---\n# upload\n";
  writeFileSync(join(elsewhere, "pazmo-hub-upload", "SKILL.md"), ours);
  writeFileSync(join(elsewhere, "pazmo-hub-upload", ".pazmo-managed"), `${sha256(ours)}\n`);
  mkdirSync(join(linked.home, ".claude"));
  symlinkSync(elsewhere, join(linked.home, ".claude", "skills"));
  claudePlugin(linked.home);
  const l = await linked.run(script(), { env: READY });
  assert.equal(l.code, 0, l.text);
  assert.deepEqual(readdirSync(join(elsewhere, "pazmo-hub-upload")).sort(), [".pazmo-managed", "SKILL.md"]);
  assert.ok(l.stdout.includes(`${BOTH_SHOWN("upload", UPLOAD_LABEL)}\n${PLUGIN_HAS(FINISH_LABEL)}\n`), l.stdout);
});

test("claude-plugin-installs-office T6, D12, Unchanged: the install line counts the plugin only as Claude Code keeps it turned on in every folder, with the guide in its copy; otherwise each guide goes in as it always has", { skip: !DARWIN }, async (t) => {
  for (const { what, setup, counts } of PLUGIN_CASES) {
    const w = world(t);
    setup(w.home);
    const r = await w.run(script(), { env: READY });
    assert.equal(r.code, 0, `${what}: ${r.text}`);
    for (const [which, label] of [["upload", UPLOAD_LABEL], ["finish", FINISH_LABEL]]) {
      const plugin = counts.includes(`pazmo-hub-${which}`);
      assert.equal(existsSync(join(guideDir(w, which), "SKILL.md")), !plugin, `${what}: ${which}`);
      assert.equal(w.docker().includes(guideAsked(which)), !plugin, `${what}: ${which} asked of the Office`);
      assert.ok(r.stdout.includes(plugin ? PLUGIN_HAS(label) : `${label}를 ~/.claude/skills/pazmo-hub-${which}에 두었습니다`), `${what}: ${r.stdout}`);
    }
  }
});

test("claude-plugin-installs-office T6, E8: at login, on a Mac whose Claude Code has the plugin, the start script removes the guides put in ~/.claude/skills before, keeps the person's, and asks neither the Office nor the hub for them", { skip: !DARWIN }, async (t) => {
  const w = await installed(t);
  const edited = join(guideDir(w, "finish"), "SKILL.md");
  writeFileSync(edited, "# the PL's own finish guide\n");
  claudePlugin(w.home);
  const r = await login(w, ON_AT_LOGIN);
  assert.equal(r.code, 0, r.log);
  assert.equal(existsSync(guideDir(w, "upload")), false);
  assert.equal(readFileSync(edited, "utf8"), "# the PL's own finish guide\n");
  assert.ok(r.log.includes(`${PLUGIN_REMOVED("upload", UPLOAD_LABEL)}\n${BOTH_SHOWN("finish", FINISH_LABEL)}\n`), r.log);
  // Settled for the image at the first look: said once in the half hour, and never asked of the Office or the hub.
  assert.equal(r.log.split(UPLOAD_LABEL).length - 1, 1, r.log);
  assert.equal(r.log.split(FINISH_LABEL).length - 1, 1, r.log);
  assert.equal(w.docker().some((c) => c.endsWith(" --guide")), false);
  assert.deepEqual(records(w).filter((l) => l.includes("claude/skills")), []);
});

test("tracker-records-kit-plans T5, E2, E9, H8: tracker login hands the token from a pipe to the Office container on its standard input, never as an argument, and prints what the Office printed", async (t) => {
  const w = await installed(t);
  const TOKEN_LINE = "test-tracker-token-0123456789";
  const said = "트래커 토큰을 화면에 보이지 않게 이 Mac의 Office 데이터에만 두었습니다.\n작업 기록 연결됨: alice";
  const r = await command(w, ["tracker", "login"], { ...ON, FAKE_EXEC_OUT: said }, `${TOKEN_LINE}\n`);
  assert.equal(r.code, 0, r.text);
  assert.equal(r.stdout, `${said}\n`);
  assert.deepEqual(w.docker(), ["docker container inspect --format {{.State.Running}} pazmo-office", "docker exec -i pazmo-office pazmo-office container tracker-login"]);
  assert.equal(w.input("docker"), `${TOKEN_LINE}\n`, "the token on the Office's standard input");
  assert.equal(readFileSync(w.log, "utf8").includes(TOKEN_LINE), false, "no command got the token as an argument");
  assert.equal(r.text.includes(TOKEN_LINE), false, "nor printed it");

  // What the Office refused (a token the tracker does not take) is its exit status.
  const refused = await command(w, ["tracker", "login"], { ...ON, FAKE_EXEC_OUT: "아직: 트래커가 이 토큰을 받지 않습니다. 다시 넣으세요.", FAKE_TRACKER_EXIT: "1" }, `${TOKEN_LINE}\n`);
  assert.equal(refused.code, 1);
  assert.match(refused.stdout, /트래커가 이 토큰을 받지 않습니다/);
});

test("tracker-records-kit-plans T5, E9: tracker login refuses before sending anything a standard input that is neither the terminal nor a pipe, an empty token, an Office that is off, and any argument", async (t) => {
  const w = await installed(t);
  const sent = () => w.docker().some((c) => c.startsWith("docker exec"));
  const json = (text) => JSON.parse(text.trim());
  const none = await command(w, ["tracker", "login"], ON);
  assert.equal(none.code, 1);
  assert.equal(json(none.stderr).code, "TRACKER_TTY");
  assert.match(json(none.stderr).error, /토큰은 Mac 터미널에서 넣습니다/);
  const empty = await command(w, ["tracker", "login"], ON, "\n");
  assert.equal(json(empty.stderr).code, "TRACKER_TOKEN_EMPTY");
  const off = await command(w, ["tracker", "login"], { FAKE_STATES: "pazmo-office=false" }, "test-tracker-token-0123456789\n");
  assert.equal(json(off.stderr).code, "OFFICE_OFF");
  assert.equal(sent(), false);
  for (const args of [["tracker"], ["tracker", "login", "test-tracker-token-0123456789"], ["tracker", "logout"]]) {
    const usage = await command(w, args, ON, "x\n");
    assert.equal(usage.code, 2, args.join(" "));
    assert.match(usage.stderr, /tracker login/);
    assert.deepEqual(w.calls(), [], "a command it does not know touches nothing");
  }
});

// A terminal for tracker login: the command runs on a pseudo-terminal (python's pty; Node has none), and what it shows
// there comes back. `answer` is typed once the prompt shows: the token and Enter, or Ctrl-C. Ctrl-C waits a moment, as a
// person's does: macOS's sh misses one that comes in the microseconds between a prompt and its read, until the next key.
const PTY = `import os, pty, sys, time
answer = sys.argv[1].encode()
pid, fd = pty.fork()
if pid == 0:
    os.execv(sys.argv[2], sys.argv[2:])
seen, sent = b"", False
while True:
    try:
        d = os.read(fd, 4096)
    except OSError:
        break
    if not d:
        break
    seen += d
    if not sent and b"Enter" in seen:
        sent = True
        if answer == b"\\x03":
            time.sleep(0.2)
        os.write(fd, answer)
sys.stdout.buffer.write(seen)
sys.stdout.flush()
sys.exit(os.waitstatus_to_exitcode(os.waitpid(pid, 0)[1]))
`;
const HAS_PTY = spawnSync("python3", ["-c", "import os, pty; os.waitstatus_to_exitcode"]).status === 0;
function terminal(w, args, env, answer) {
  writeFileSync(w.log, "");
  return new Promise((resolve, reject) => {
    const child = spawn("python3", ["-c", PTY, answer, commandPath(w), ...args], {
      cwd: "/",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 30_000,
      env: { PATH: `${join(w.root, "fakebin")}:/usr/bin:/bin`, HOME: w.home, PAZMO_BREW_PREFIX: w.prefix, FAKE_LOG: w.log, LANG: "en_US.UTF-8", ...env },
    });
    let shown = "";
    child.stdout.setEncoding("utf8").on("data", (c) => (shown += c));
    child.stderr.resume();
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, shown }));
  });
}

test("tracker-records-kit-plans T3, E9: at the terminal, tracker login turns the echo off before it asks the Office or shows its prompt, so a token pasted the moment the prompt shows is not shown; every way out puts the terminal back", { skip: !HAS_PTY && "no python3 pty" }, async (t) => {
  const w = await installed(t);
  // stty as the terminal's own, which also shows on the terminal where in the run it was called.
  const stty = join(w.root, "fakebin", "stty");
  writeFileSync(stty, `#!/bin/sh\nprintf '[stty %s]' "$*" >/dev/tty\necho "stty $*" >>"$FAKE_LOG"\nexec /bin/stty "$@"\n`, { mode: 0o755 });
  const PROMPT = "트래커 토큰을 붙여 넣고 Enter를 누르세요(화면에 보이지 않습니다): ";
  const TOKEN_LINE = "test-tracker-token-0123456789";
  const said = "작업 기록 연결됨: alice";
  const sttys = () => w.calls().filter((c) => c.startsWith("stty "));

  const ok = await terminal(w, ["tracker", "login"], { ...ON, FAKE_EXEC_OUT: said }, `${TOKEN_LINE}\n`);
  assert.equal(ok.code, 0, ok.shown);
  const off = ok.shown.indexOf("[stty -echo]");
  assert.ok(off >= 0 && off < ok.shown.indexOf(PROMPT), `echo off before the prompt: ${ok.shown}`);
  assert.equal(ok.shown.includes(TOKEN_LINE), false, "the token is not shown");
  assert.equal(w.input("docker"), `${TOKEN_LINE}\n`, "the Office got the token");
  assert.ok(ok.shown.includes(said));
  const [saved, echoOff, restored] = sttys();
  assert.deepEqual([saved, echoOff, restored], ["stty -g", "stty -echo", `stty ${restored.slice(5)}`]);
  assert.notEqual(restored, "stty -echo");
  assert.ok(ok.shown.indexOf(PROMPT) < ok.shown.indexOf(`[${restored}]`), "put back after the token was read");
  const asked = w.calls().findIndex((c) => c.includes(" container inspect "));
  assert.ok(asked > w.calls().indexOf("stty -echo"), `echo off before the Office is asked: ${w.calls().join(" | ")}`);

  // Ctrl-C at the prompt: nothing sent, the terminal put back, 130.
  const cancelled = await terminal(w, ["tracker", "login"], ON, "\x03");
  assert.equal(cancelled.code, 130, cancelled.shown);
  assert.equal(sttys().at(-1), restored, cancelled.shown);
  assert.equal(w.docker().some((c) => c.startsWith("docker exec")), false);

  // An Office that is off is refused with the echo already off: the refusal puts it back too.
  const down = await terminal(w, ["tracker", "login"], { FAKE_STATES: "pazmo-office=false" }, `${TOKEN_LINE}\n`);
  assert.equal(down.code, 1, down.shown);
  assert.match(down.shown, /OFFICE_OFF/);
  assert.equal(down.shown.includes(PROMPT), false);
  assert.deepEqual(sttys().slice(1), ["stty -echo", restored]);
});

test("tracker-records-kit-plans T9, S7, E2: tracker on, off, status and guide hand the action to the Office container and print what the Office printed; only guide takes --project, and an Office that is off is refused", async (t) => {
  const w = await installed(t);
  const INSPECT = "docker container inspect --format {{.State.Running}} pazmo-office";
  const TRACKER = "docker exec pazmo-office pazmo-office container tracker";
  for (const [args, said, call] of [
    [["tracker", "on"], "작업 기록을 켰습니다.", `${TRACKER} on`],
    [["tracker", "off"], "작업 기록을 껐습니다.\n이제 내 이름으로는 트래커에 아무것도 남지 않습니다.", `${TRACKER} off`],
    [["tracker", "status"], "작업 기록 켜짐\n작업 기록 연결됨: alice", `${TRACKER} status`],
    [["tracker", "guide"], "쿠폰 개편 기록 안내 글:\n기획은 프로젝트 ABC의 Story로", `${TRACKER} guide`],
    [["tracker", "guide", "--project", "쿠폰 개편"], "쿠폰 개편 기록 안내 글:\n기획은 프로젝트 ABC의 Story로", `${TRACKER} guide --project 쿠폰 개편`],
  ]) {
    const r = await command(w, args, { ...ON, FAKE_EXEC_OUT: said });
    assert.equal(r.code, 0, r.text);
    assert.equal(r.stdout, `${said}\n`, args.join(" "));
    assert.deepEqual(w.docker(), [INSPECT, call], args.join(" "));
  }
  const off = await command(w, ["tracker", "on"], { FAKE_STATES: "pazmo-office=false" });
  assert.equal(off.code, 1);
  assert.equal(JSON.parse(off.stderr.trim()).code, "OFFICE_OFF");
  assert.deepEqual(w.docker(), [INSPECT], "nothing sent to an Office that is off");
  for (const args of [
    ["tracker", "on", "--project", "x"],
    ["tracker", "status", "now"],
    ["tracker", "guide", "--project"],
    ["tracker", "guide", "--project", ""],
    ["tracker", "guide", "--project", "a", "b"],
    ["tracker", "guide", "x"],
  ]) {
    const usage = await command(w, args, ON);
    assert.equal(usage.code, 2, args.join(" "));
    assert.match(usage.stderr, /tracker on \| off \| status \| guide \[--project <프로젝트 이름 또는 id>\]/);
    assert.deepEqual(w.calls(), [], `${args.join(" ")} touches nothing`);
  }
});

test("easy-tracker-setup T5 E10: tracker projects and tracker key hand the project and the key to the Office container as they came and print what it printed; anything else is the usage and touches nothing", async (t) => {
  const w = await installed(t);
  const INSPECT = "docker container inspect --format {{.State.Running}} pazmo-office";
  const TRACKER = "docker exec pazmo-office pazmo-office container tracker";
  const list = await command(w, ["tracker", "projects"], { ...ON, FAKE_EXEC_OUT: '{"off":null,"projects":[]}' });
  assert.deepEqual([list.code, list.stdout, w.docker()], [0, '{"off":null,"projects":[]}\n', [INSPECT, `${TRACKER} projects`]]);
  for (const args of [["--project", "쿠폰 $(x) 개편", "--key", "ABC"], ["--key", "ABC", "--project", "쿠폰 $(x) 개편"]]) {
    const r = await command(w, ["tracker", "key", ...args], { ...ON, FAKE_EXEC_OUT: "저장했습니다: 쿠폰 $(x) 개편 → ABC" });
    assert.deepEqual([r.code, r.stdout], [0, "저장했습니다: 쿠폰 $(x) 개편 → ABC\n"], r.text);
    assert.deepEqual(w.docker(), [INSPECT, `${TRACKER} key --project 쿠폰 $(x) 개편 --key ABC`]);
  }
  const off = await command(w, ["tracker", "key", "--project", "x", "--key", "ABC"], { FAKE_STATES: "pazmo-office=false" });
  assert.equal(JSON.parse(off.stderr.trim()).code, "OFFICE_OFF");
  assert.deepEqual(w.docker(), [INSPECT]);
  for (const args of [["projects", "x"], ["projects", "--project", "x"], ["key"], ["key", "--project", "x"], ["key", "--key", "ABC"], ["key", "--project", "x", "--key", ""], ["key", "--project", "x", "--key"], ["key", "--key", "A", "--key", "B", "--project", "x"], ["key", "--project", "x", "--key", "ABC", "--yes"], ["key", "x", "ABC"]]) {
    const usage = await command(w, ["tracker", ...args], ON);
    assert.equal(usage.code, 2, args.join(" "));
    assert.match(usage.stderr, /tracker projects \| tracker key --project <프로젝트 이름 또는 id> --key <Jira 프로젝트 키>/);
    assert.deepEqual(w.calls(), [], `${args.join(" ")} touches nothing`);
  }
});

// ---- easy-tracker-setup T4 (E3, E4, E5, E8, E9): tracker on asks once, and the install line asks at its end ----

const JIRA = "https://jira.example.com";
const TOKEN_PAGE = `${JIRA}/secure/ViewProfile.jspa?selectedTab=com.atlassian.pats.pats-plugin:jira-user-personal-access-tokens`;
const jiraSetup = (address = JIRA, sw = "off") =>
  ["state=open", `switch=${sw}`, "label=Jira", `address=${address}`, `host=${address.slice("https://".length)}`, `page=${address}/secure/ViewProfile.jspa?selectedTab=com.atlassian.pats.pats-plugin:jira-user-personal-access-tokens`].join("\n");
const E3_QUESTION = "이 Mac의 Claude Code에 Jira(jira.example.com)가 이미 연결돼 있습니다. 이 연결로 내 작업 기록을 켤까요? [Y/n]";
const E4_QUESTION = "Jira에 내 작업 기록을 남길까요? [Y/n]";
const TOKEN_PROMPT = "Jira 토큰을 붙여 넣고 Enter를 누르세요(화면에 보이지 않습니다): ";
const LATER = "나중에 켜려면 ~/.pazmo/bin/pazmo-office tracker on 을 실행하세요.";
const CONNECTED = "작업 기록을 켰습니다.\n작업 기록 연결됨: qa-admin";
const CLAUDE_TOKEN = "claude-code-jira-token-0123456789";
const TYPED_TOKEN = "typed-jira-token-9876543210";
const CONNECT = (address = JIRA) => `docker exec -i pazmo-office pazmo-office container tracker-login --on${address ? ` --address ${address}` : ""}`;
const jiraServer = (url, token = CLAUDE_TOKEN) => ({ type: "stdio", command: "uvx", args: ["mcp-atlassian"], env: { JIRA_URL: url, JIRA_PERSONAL_TOKEN: token } });
/** This Mac's Claude Code as it keeps its MCP servers: `servers` for the user, `project` for one folder only. */
const claudeCode = (w, servers, project = {}) =>
  writeFileSync(join(w.home, ".claude.json"), JSON.stringify({ numStartups: 3, mcpServers: servers, projects: { "/work": { mcpServers: project } } }, null, 2), { mode: 0o600 });
/** The tokens the Office got, in order. */
const tokensSent = (w) => readdirSync(w.root).filter((f) => f.startsWith("calls.log.token.")).sort().map((f) => readFileSync(join(w.root, f), "utf8"));
const forgetTokens = (w) => readdirSync(w.root).filter((f) => /^calls\.log\.(token|connect-n|in)/.test(f)).forEach((f) => rmSync(join(w.root, f)));
const opened = (w) => w.calls().filter((c) => c.startsWith("open "));

// A terminal a person answers at: each step waits for its words to show after the step before, then types its answer
// (null: the terminal is closed instead); a first step without words is typed before anything shows. The exit status is the command's (-<n>: ended by the signal n).
const PTY_STEPS = `import json, os, pty, sys, time
steps = json.loads(sys.argv[1])
pid, fd = pty.fork()
if pid == 0:
    os.execv(sys.argv[2], sys.argv[2:])
seen, at = b"", 0
if steps and steps[0][0] == "":
    os.write(fd, steps.pop(0)[1].encode())
while True:
    try:
        d = os.read(fd, 4096)
    except OSError:
        break
    if not d:
        break
    seen += d
    while steps and seen.find(steps[0][0].encode(), at) >= 0:
        words, answer = steps.pop(0)
        at = seen.find(words.encode(), at) + len(words.encode())
        if answer is None:
            os.close(fd)
            fd = -1
            break
        if answer == "\\x03":
            time.sleep(0.2)
        os.write(fd, answer.encode())
    if fd < 0:
        break
sys.stdout.buffer.write(seen)
sys.stdout.flush()
sys.exit(os.waitstatus_to_exitcode(os.waitpid(pid, 0)[1]) & 255)
`;
function atTerminal(w, argv, env, steps) {
  writeFileSync(w.log, "");
  forgetTokens(w);
  return new Promise((resolve, reject) => {
    const child = spawn("python3", ["-c", PTY_STEPS, JSON.stringify(steps), ...argv], {
      cwd: "/",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 30_000,
      env: { PATH: `${join(w.root, "fakebin")}:/usr/bin:/bin`, HOME: w.home, PAZMO_BREW_PREFIX: w.prefix, FAKE_LOG: w.log, LANG: "en_US.UTF-8", ...env },
    });
    let shown = "";
    child.stdout.setEncoding("utf8").on("data", (c) => (shown += c));
    child.stderr.resume();
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, shown: shown.replaceAll("\r\n", "\n") }));
  });
}
const trackerOn = (w, env, steps) => atTerminal(w, [commandPath(w), "tracker", "on"], { ...ON, FAKE_EXEC_OUT: CONNECTED, ...env }, steps);
/** Nothing went to the Office but questions: no token, no switch. */
const changedNone = (w) => {
  assert.deepEqual(tokensSent(w), []);
  assert.equal(w.docker().some((c) => / tracker-login| tracker (on|off)$/.test(c)), false, w.docker().join("\n"));
};
const NO_PTY = !HAS_PTY && "no python3 pty";
const NO_JXA = !DARWIN && "osascript is macOS's";

test("easy-tracker-setup T4 E3, E9: with the hub's Jira in this Mac's Claude Code, tracker on asks E3's question; Enter or y hands its token to the Office on standard input only, with the address asked about, and no token is asked for", { skip: NO_PTY || NO_JXA }, async (t) => {
  const w = await installed(t);
  claudeCode(w, { other: { type: "http", url: "https://mcp.example.com" }, "my jira": jiraServer(`${JIRA}/`) });
  for (const yes of ["\n", "y\n", "Y\n"]) {
    const r = await trackerOn(w, { FAKE_SETUP: jiraSetup() }, [[E3_QUESTION, yes]]);
    assert.equal(r.code, 0, r.shown);
    assert.ok(r.shown.endsWith(`${CONNECTED}\n`), r.shown);
    assert.deepEqual(tokensSent(w), [`${CLAUDE_TOKEN}\n`]);
    assert.equal(w.docker().at(-1), CONNECT());
    assert.equal(r.shown.includes(E4_QUESTION) || r.shown.includes(TOKEN_PROMPT), false);
    assert.deepEqual(opened(w), []);
    assert.equal(readFileSync(w.log, "utf8").includes(CLAUDE_TOKEN), false, "in no command's arguments");
    assert.equal(r.shown.includes(CLAUDE_TOKEN), false, "never shown");
  }
  const kept = readdirSync(join(w.home, ".pazmo"), { recursive: true, withFileTypes: true }).filter((f) => f.isFile());
  for (const f of kept) assert.equal(readFileSync(join(f.parentPath, f.name), "utf8").includes(CLAUDE_TOKEN), false, `${f.name} holds no token`);
});

test("easy-tracker-setup T4 E3, E4, E9: n, an input that ends and Ctrl-C at the question are no: nothing changes and the line says how to turn it on later; an Enter typed before the question showed is no answer", { skip: NO_PTY || NO_JXA }, async (t) => {
  const w = await installed(t);
  for (const [servers, question] of [[{ jira: jiraServer(JIRA) }, E3_QUESTION], [{}, E4_QUESTION]]) {
    claudeCode(w, servers);
    for (const [answer, code] of [["n\n", 0], ["N\n", 0], ["\x04", 0], ["\x03", 130], ["maybe\n", null]]) {
      const r = await trackerOn(w, { FAKE_SETUP: jiraSetup() }, code === null ? [[question, answer], [question, "n\n"]] : [[question, answer]]);
      assert.equal(r.code, code ?? 0, JSON.stringify([answer, r.shown]));
      assert.ok(r.shown.endsWith(`${LATER}\n`), r.shown);
      assert.equal(r.shown.split(LATER).length, 2, "said once");
      changedNone(w);
      assert.deepEqual(opened(w), []);
    }
  }
  // The Office takes a moment to say what to ask; what was typed meanwhile is dropped.
  const early = await trackerOn(w, { FAKE_SETUP: jiraSetup() }, [["", "\n\ny\n"], [E4_QUESTION, "n\n"]]);
  assert.equal(early.code, 0, early.shown);
  assert.ok(early.shown.endsWith(`${LATER}\n`), early.shown);
  assert.equal(early.shown.includes(TOKEN_PROMPT), false, early.shown);
  changedNone(w);
});

test("easy-tracker-setup T4 E4: without that Jira in Claude Code, tracker on asks E4's question, opens the Jira page that makes a token and takes one token without showing it; no token or Ctrl-C there changes nothing", { skip: NO_PTY }, async (t) => {
  const w = await installed(t);
  const steps = [[E4_QUESTION, "\n"], [TOKEN_PROMPT, `${TYPED_TOKEN}\n`]];
  const r = await trackerOn(w, { FAKE_SETUP: jiraSetup() }, steps);
  assert.equal(r.code, 0, r.shown);
  assert.ok(r.shown.endsWith(`${CONNECTED}\n`), r.shown);
  assert.deepEqual(opened(w), [`open ${TOKEN_PAGE}`]);
  assert.ok(r.shown.includes(`브라우저에 Jira의 토큰 만드는 화면을 엽니다: ${TOKEN_PAGE}\n`), r.shown);
  assert.deepEqual(tokensSent(w), [`${TYPED_TOKEN}\n`]);
  assert.equal(r.shown.includes(TYPED_TOKEN), false, "the token is not shown");
  assert.equal(readFileSync(w.log, "utf8").includes(TYPED_TOKEN), false, "nor an argument");

  const noBrowser = await trackerOn(w, { FAKE_SETUP: jiraSetup(), FAKE_FAIL: "open" }, steps);
  assert.equal(noBrowser.code, 0, noBrowser.shown);
  assert.match(noBrowser.shown, /브라우저를 열지 못했습니다\. 위 주소를 브라우저에서 여세요\./);

  const empty = await trackerOn(w, { FAKE_SETUP: jiraSetup() }, [[E4_QUESTION, "\n"], [TOKEN_PROMPT, "\n"]]);
  assert.equal(empty.code, 1);
  assert.ok(empty.shown.endsWith(`토큰을 받지 못해 작업 기록을 켜지 않았습니다.\n${LATER}\n`), empty.shown);
  changedNone(w);
  const cut = await trackerOn(w, { FAKE_SETUP: jiraSetup() }, [[E4_QUESTION, "\n"], [TOKEN_PROMPT, "\x03"]]);
  assert.equal(cut.code, 130);
  assert.ok(cut.shown.endsWith(`${LATER}\n`), cut.shown);
  changedNone(w);

  // The token was refused, or the hub's address changed meanwhile: neither turns it on.
  const refused = await trackerOn(w, { FAKE_SETUP: jiraSetup(), FAKE_CONNECT_EXITS: "3" }, steps);
  assert.equal(refused.code, 1);
  assert.ok(refused.shown.endsWith("Jira가 이 토큰을 받지 않아 작업 기록을 켜지 않았습니다. 다시 넣으려면 ~/.pazmo/bin/pazmo-office tracker on 을 실행하세요.\n"), refused.shown);
  const moved = await trackerOn(w, { FAKE_SETUP: jiraSetup(), FAKE_CONNECT_EXITS: "4" }, steps);
  assert.equal(moved.code, 4);
  assert.match(moved.shown, /허브의 트래커 주소가 바뀌어 토큰을 쓰지 않았습니다\. 아무것도 바꾸지 않았습니다\. 다시 실행하세요/);

  // 직접 입력: 트래커 in place of Jira, no page opened, no address to hold the token to.
  const direct = await trackerOn(w, { FAKE_SETUP: "state=open\nswitch=off" }, [["트래커에 내 작업 기록을 남길까요? [Y/n]", "\n"], ["트래커 토큰을 붙여 넣고 Enter를 누르세요(화면에 보이지 않습니다): ", `${TYPED_TOKEN}\n`]]);
  assert.equal(direct.code, 0, direct.shown);
  assert.deepEqual(opened(w), []);
  assert.equal(w.docker().at(-1), CONNECT(null));
});

test("easy-tracker-setup T4 E9: a TOKEN the person's shell exports does not carry the typed tracker token into docker's environment, at tracker login and tracker on", { skip: NO_PTY }, async (t) => {
  const w = await installed(t);
  const inherited = () => (existsSync(`${w.log}.docker-token`) ? readFileSync(`${w.log}.docker-token`, "utf8") : "");
  const piped = await command(w, ["tracker", "login"], { ...ON, TOKEN: "the-persons-own" }, `${TYPED_TOKEN}\n`);
  assert.equal(piped.code, 0, piped.text);
  assert.equal(w.input("docker"), `${TYPED_TOKEN}\n`);
  assert.equal(inherited(), "", "tracker login from a pipe");
  const typed = await terminal(w, ["tracker", "login"], { ...ON, TOKEN: "the-persons-own" }, `${TYPED_TOKEN}\n`);
  assert.equal(typed.code, 0, typed.shown);
  assert.equal(inherited(), "", "tracker login at the terminal");
  const on = await trackerOn(w, { FAKE_SETUP: jiraSetup(), TOKEN: "the-persons-own" }, [[E4_QUESTION, "\n"], [TOKEN_PROMPT, `${TYPED_TOKEN}\n`]]);
  assert.equal(on.code, 0, on.shown);
  assert.deepEqual(tokensSent(w), [`${TYPED_TOKEN}\n`]);
  assert.equal(inherited().includes(TYPED_TOKEN), false, "tracker on");
  assert.equal(inherited().includes("tracker-login"), false, "nor any TOKEN with the token's own docker");
});

test("easy-tracker-setup T4 E8: a Claude Code token Jira does not take is said so, and the token is asked for as in E4 without another question", { skip: NO_PTY || NO_JXA }, async (t) => {
  const w = await installed(t);
  claudeCode(w, { jira: jiraServer(JIRA) });
  const r = await trackerOn(w, { FAKE_SETUP: jiraSetup(), FAKE_CONNECT_EXITS: "3 0" }, [[E3_QUESTION, "\n"], [TOKEN_PROMPT, `${TYPED_TOKEN}\n`]]);
  assert.equal(r.code, 0, r.shown);
  assert.match(r.shown, /Jira가 Claude Code에 저장된 토큰을 받지 않습니다\. 토큰을 새로 넣으세요\.\n브라우저에 Jira의 토큰 만드는 화면을 엽니다/);
  assert.equal(r.shown.includes(E4_QUESTION), false);
  assert.deepEqual(tokensSent(w), [`${CLAUDE_TOKEN}\n`, `${TYPED_TOKEN}\n`]);
  assert.ok(r.shown.endsWith(`${CONNECTED}\n`), r.shown);
  assert.equal([CLAUDE_TOKEN, TYPED_TOKEN].some((x) => r.shown.includes(x)), false);
});

test("easy-tracker-setup T4 E3, E8, H1: Claude Code's Jira counts only at the hub's address, whatever its case, port or last slash, in the user's own settings and with a real token; tracker on --check says which without the token", { skip: NO_JXA }, async (t) => {
  const w = await installed(t);
  const check = async (address = JIRA) => {
    const r = await command(w, ["tracker", "on", "--check"], { ...ON, FAKE_SETUP: jiraSetup(address) });
    assert.equal(r.code, 0, r.text);
    assert.equal(r.text.includes(CLAUDE_TOKEN), false);
    changedNone(w);
    return r.stdout;
  };
  const ask = (address) => `next=ask\nsay=이 Mac의 Claude Code에 Jira(${address.slice(8)})가 이미 연결돼 있습니다. 이 연결로 내 작업 기록을 켤까요?\nrun=~/.pazmo/bin/pazmo-office tracker on --from-claude ${address}\n`;
  const terminalOnly = "next=terminal\nrun=~/.pazmo/bin/pazmo-office tracker on\n";
  assert.equal(await check(), terminalOnly, "no ~/.claude.json");
  writeFileSync(join(w.home, ".claude.json"), '{"mcpServers": {"jira": {"env": {"JIRA_PERSONAL_TOKEN"');
  assert.equal(await check(), terminalOnly, "a file it cannot read");
  for (const [url, address] of [
    [JIRA, JIRA],
    [`${JIRA}/`, JIRA],
    ["HTTPS://Jira.Example.COM:443//", JIRA],
    [`${JIRA}:8443/jira/`, `${JIRA}:8443/jira`],
  ]) {
    claudeCode(w, { "내 Jira": jiraServer(url) });
    assert.equal(await check(address), ask(address), url);
  }
  for (const url of ["http://jira.example.com", "https://jira.example.com.evil.example", "https://jira2.example.com", `${JIRA}/jira`, `${JIRA}:8443`, "https://jira.example.com@evil.example", "https://me@jira.example.com", `${JIRA}?x=1`, "${JIRA_URL}", "", 7]) {
    claudeCode(w, { jira: jiraServer(url) });
    assert.equal(await check(), terminalOnly, String(url));
  }
  for (const token of ["", "${JIRA_PERSONAL_TOKEN}", "short", "two words 123", null]) {
    claudeCode(w, { jira: jiraServer(JIRA, token) });
    assert.equal(await check(), terminalOnly, String(token));
  }
  claudeCode(w, {}, { jira: jiraServer(JIRA) });
  assert.equal(await check(), terminalOnly, "a project's own server");
  // The first with a token is the one, past another Jira and one without a token.
  claudeCode(w, { a: jiraServer("https://other.example.com", "other-jira-token-000"), b: jiraServer(JIRA, "${T}"), c: jiraServer(JIRA) });
  assert.equal(await check(), ask(JIRA));
});

test("easy-tracker-setup T4 E5, E9: tracker on --from-claude, after a yes in the conversation, turns it on without a terminal and asks nothing; another address, no such connection or a refused token is a refusal that says what to do", { skip: NO_JXA }, async (t) => {
  const w = await installed(t);
  claudeCode(w, { jira: jiraServer(JIRA) });
  const go = (env = {}, address = JIRA) => {
    forgetTokens(w);
    return command(w, ["tracker", "on", "--from-claude", address], { ...ON, FAKE_SETUP: jiraSetup(), FAKE_EXEC_OUT: CONNECTED, ...env });
  };
  const ok = await go();
  assert.deepEqual([ok.code, ok.stdout, ok.stderr], [0, `${CONNECTED}\n`, ""]);
  assert.deepEqual(tokensSent(w), [`${CLAUDE_TOKEN}\n`]);
  assert.equal(w.docker().at(-1), CONNECT());
  assert.equal(readFileSync(w.log, "utf8").includes(CLAUDE_TOKEN), false);

  const refusal = (r) => [r.code, JSON.parse(r.stderr.trim()).code];
  const elsewhere = "https://jira2.example.com";
  claudeCode(w, { jira: jiraServer(JIRA), two: jiraServer(elsewhere) });
  assert.deepEqual(refusal(await go({ FAKE_SETUP: jiraSetup(elsewhere) })), [1, "TRACKER_ADDRESS_CHANGED"], "the yes was to another address");
  assert.deepEqual(tokensSent(w), []);
  assert.deepEqual(refusal(await go({ FAKE_CONNECT_EXITS: "4" })), [1, "TRACKER_ADDRESS_CHANGED"], "changed while the token went");
  const refused = await go({ FAKE_CONNECT_EXITS: "3" });
  assert.deepEqual(refusal(refused), [1, "TRACKER_TOKEN_REFUSED"]);
  assert.match(refused.stderr, /Mac 터미널에서 ~\/\.pazmo\/bin\/pazmo-office tracker on 을 실행해 토큰을 새로 넣으세요/);
  claudeCode(w, {});
  assert.deepEqual(refusal(await go()), [1, "TRACKER_CLAUDE_NONE"]);
  assert.deepEqual(tokensSent(w), []);
  assert.deepEqual(opened(w), []);
  assert.deepEqual(refusal(await go({ FAKE_STATES: "pazmo-office=false" })), [1, "OFFICE_OFF"]);
});

test("easy-tracker-setup T4 E5, E8: with nothing to ask, tracker on turns the switch alone, at a terminal too, and --check says that or how it stands; without a terminal tracker on never asks", async (t) => {
  const w = await installed(t);
  const INSPECT = "docker container inspect --format {{.State.Running}} pazmo-office";
  const SETUP = "docker exec pazmo-office pazmo-office container tracker setup";
  const SWITCH = "docker exec pazmo-office pazmo-office container tracker on";
  const check = async (FAKE_SETUP) => (await command(w, ["tracker", "on", "--check"], { ...ON, FAKE_SETUP })).stdout;
  assert.equal(await check("state=connected\nswitch=on\nrow=작업 기록 연결됨: qa-admin"), "next=done\nsay=작업 기록 연결됨: qa-admin\n");
  assert.equal(await check("state=waiting\nswitch=on"), "next=done\n");
  for (const state of ["state=connected\nswitch=off\nrow=작업 기록 연결됨: qa-admin", "state=none\nswitch=off"]) assert.equal(await check(state), "next=on\nrun=~/.pazmo/bin/pazmo-office tracker on\n");
  const old = await command(w, ["tracker", "on", "--check"], ON);
  assert.equal(old.code, 1, "an Office that cannot say");
  assert.match(old.stderr, /"code":"ARGUMENT"/);

  const piped = await command(w, ["tracker", "on"], { ...ON, FAKE_SETUP: jiraSetup(), FAKE_EXEC_OUT: "작업 기록을 켰습니다." });
  assert.deepEqual([piped.code, piped.stdout], [0, "작업 기록을 켰습니다.\n"]);
  assert.deepEqual(w.docker(), [INSPECT, SWITCH]);
  for (const args of [["--check", "x"], ["--from-claude"], ["--from-claude", JIRA, "x"], ["--yes"], ["--after-install", "x"]]) assert.equal((await command(w, ["tracker", "on", ...args], ON)).code, 2, args.join(" "));
  if (!HAS_PTY) return;
  for (const FAKE_SETUP of ["state=connected\nswitch=off\nrow=x", "state=none\nswitch=off", "state=waiting\nswitch=on", ""]) {
    const r = await trackerOn(w, { FAKE_SETUP, FAKE_EXEC_OUT: "작업 기록을 켰습니다." }, []);
    assert.deepEqual([r.code, r.shown], [0, "작업 기록을 켰습니다.\n"], FAKE_SETUP);
    assert.deepEqual(w.docker(), [INSPECT, SETUP, INSPECT, SWITCH]);
  }
});

test("easy-tracker-setup T4 E3, E4, E8: the install line, as pasted, asks once it is done: its record says done before the question, and no answer, not Ctrl-C nor a closed window either, makes it a failure", { skip: NO_PTY }, async (t) => {
  const pasted = (w, env, steps) => {
    writeFileSync(join(w.root, "install.sh"), script());
    return atTerminal(w, ["/bin/sh", "-c", `cat '${join(w.root, "install.sh")}' | sh`], { ...READY, FAKE_STATUS_SEEN: "1", FAKE_SETUP: jiraSetup(), FAKE_EXEC_OUT: CONNECTED, ...env }, steps);
  };
  const done = (w) => assert.deepEqual(told(readStatus(w)), { state: "done", step: "", passed: STEPS, reason: undefined, fix: undefined });
  const w = world(t);
  if (DARWIN) {
    claudeCode(w, { jira: jiraServer(JIRA) });
    const yes = await pasted(w, {}, [[E3_QUESTION, "\n"]]);
    assert.equal(yes.code, 0, yes.shown);
    assert.ok(yes.shown.endsWith(`${CONNECTED}\n`), yes.shown);
    assert.ok(yes.shown.indexOf("==> 내 Mac 연결") < yes.shown.indexOf(E3_QUESTION));
    assert.deepEqual(tokensSent(w), [`${CLAUDE_TOKEN}\n`]);
    const asked = statusSeen(w).filter((x) => x.call.includes(" container tracker"));
    assert.deepEqual(asked.map((x) => [x.call, x.status.state]), [["docker exec pazmo-office pazmo-office container tracker setup", "done"], [CONNECT(), "done"]]);
    assert.equal(readFileSync(statusFile(w), "utf8").includes(CLAUDE_TOKEN), false);
    done(w);
    rmSync(join(w.home, ".claude.json"));
  }
  for (const [steps, env = {}] of [
    [[[E4_QUESTION, "n\n"]]],
    [[[E4_QUESTION, "\x04"]]],
    [[[E4_QUESTION, "\x03"]]],
    [[[E4_QUESTION, "\n"], [TOKEN_PROMPT, "\x03"]]],
    [[[E4_QUESTION, "\n"], [TOKEN_PROMPT, `${TYPED_TOKEN}\n`]], { FAKE_CONNECT_EXITS: "1" }],
  ]) {
    const r = await pasted(w, env, steps);
    assert.equal(r.code, 0, JSON.stringify([steps, r.shown]));
    if (!env.FAKE_CONNECT_EXITS) {
      assert.ok(r.shown.endsWith(`${LATER}\n`), r.shown);
      changedNone(w);
    }
    done(w);
  }
  if (SH_TRAPS_SIGNALS) {
    await pasted(w, {}, [[E4_QUESTION, null]]);
    changedNone(w);
    done(w);
  }

  // E8: connected already, no tracker, one it still checks, a hub that cannot say: no question and not a word.
  const plain = await pasted(w, { FAKE_SETUP: "" }, []);
  for (const FAKE_SETUP of ["state=connected\nswitch=off\nrow=작업 기록 연결됨: qa-admin", "state=none\nswitch=off", "state=waiting\nswitch=on"]) {
    const r = await pasted(w, { FAKE_SETUP }, []);
    assert.deepEqual([r.code, r.shown], [0, plain.shown], FAKE_SETUP);
    changedNone(w);
    done(w);
  }
  // No terminal: the hub's tracker is not even looked at.
  writeFileSync(w.log, "");
  const none = await w.run(script(), { env: { ...READY, FAKE_SETUP: jiraSetup() } });
  assert.equal(none.code, 0, none.text);
  assert.equal(w.docker().some((c) => c.includes(" container tracker")), false);
  assert.equal(none.text.includes("[Y/n]"), false);
  done(w);
});

// ---- mac-command-follows-hub: the start script goes on looking until the logout ----

test("mac-command-follows-hub E1, E2: past the first half hour the start script looks every ten minutes; when the Office has changed to the hub's later version it puts that version's Mac command and start script in place, and while nothing changes it asks the hub nothing and writes nothing", async (t) => {
  const w = await installed(t);
  const next = `ghcr.io/syjkim0125/pazmo-office:${"e".repeat(40)}`;
  // The image the Office came on in prints what the install line wrote; the later one, after the hub was redeployed,
  // prints the later files, which the hub vouches for.
  writeFileSync(`${w.log}.file.mac-command`, macCommandFile(NAMES));
  writeFileSync(`${w.log}.file.start-script`, startScriptFile(START_NAMES));
  writeFileSync(`${w.log}.later.mac-command`, LATER_COMMAND);
  writeFileSync(`${w.log}.later.start-script`, LATER_START);
  vouch(w, { "mac-command": LATER_COMMAND, "start-script": LATER_START });
  // 30 looks a minute apart and one ten minutes later on the image it came on in, then the later image at the next
  // look, ten minutes after that, and three more looks.
  const r = await login(w, {
    FAKE_STATES: "pazmo-office=true",
    FAKE_RUN_IMAGES: `${Array(31).fill(IMAGE).join(" ")} ${next}`,
    FAKE_LATER_AFTER: "31",
    FAKE_LONG_LOOKS: "4",
  });
  assert.equal(r.code, 0, r.log);
  const sleeps = w.calls().filter((c) => c.startsWith("sleep "));
  assert.deepEqual(sleeps, [...Array(29).fill("sleep 60"), ...Array(5).fill("sleep 600")]);
  assert.equal(w.docker().filter((c) => c === "docker container inspect --format {{.Config.Image}} pazmo-office").length, 34);
  // E1: the later version's files are in place, said in the log after its image was seen.
  assert.equal(readFileSync(commandPath(w), "utf8"), LATER_COMMAND);
  assert.equal(readFileSync(startPath(w), "utf8"), LATER_START);
  assert.match(
    r.log,
    new RegExp(
      `Office\\(${regex(next)}\\)가 이 Mac에 둘 것을 확인합니다\\n` +
        "Mac 명령 ~/\\.pazmo/bin/pazmo-office를 Office의 버전으로 바꿨습니다\\n" +
        "로그인 스크립트 ~/\\.pazmo/office-start\\.sh를 Office의 버전으로 바꿨습니다\\. 다음 로그인부터 씁니다\\n",
    ),
  );
  assert.equal(r.log.match(/가 이 Mac에 둘 것을 확인합니다\n/g).length, 2, "once for each image");
  // E2: the hub is asked once, for the later image; the record has its two files only; the Office is asked for the
  // Mac's files once for each image.
  assert.deepEqual(w.calls().filter((c) => c.startsWith("curl ")), [SUMS_CALL]);
  const lines = records(w);
  assert.equal(lines.length, 2, lines.join("\n"));
  assert.match(lines[0], recordLine("~/.pazmo/bin/pazmo-office", WROTE, sha256(LATER_COMMAND), sha256(LATER_COMMAND), next));
  assert.match(lines[1], recordLine("~/.pazmo/office-start.sh", WROTE, sha256(LATER_START), sha256(LATER_START), next));
  assert.deepEqual(w.docker().filter((c) => c === macFileCall("mac-command")), [macFileCall("mac-command"), macFileCall("mac-command")]);
  // It never started anything past the login, and left no temporary file.
  assert.equal(w.calls().some((c) => c.startsWith("colima ") || c.startsWith("launchctl ") || / (start|run|pull) /.test(c)), false, w.calls().join("\n"));
  assert.equal(readdirSync(join(w.home, ".pazmo")).some((f) => f.endsWith(".tmp")), false);
});

test("mac-command-follows-hub E2: with the same Office for hours past the first half hour, each look ten minutes apart is one docker inspect of its image: no ask of the Office or the hub, and no line added to either log", async (t) => {
  const w = await installed(t);
  writeFileSync(`${w.log}.file.mac-command`, macCommandFile(NAMES));
  writeFileSync(`${w.log}.file.start-script`, startScriptFile(START_NAMES));
  const r = await login(w, { ...ON_AT_LOGIN, FAKE_LONG_LOOKS: "12" });
  assert.equal(r.code, 0, r.log);
  assert.equal(w.calls().filter((c) => c === "sleep 600").length, 13);
  const looks = w.docker().filter((c) => c.startsWith("docker container inspect "));
  assert.equal(looks.filter((c) => c.endsWith("{{.Config.Image}} pazmo-office")).length, 42);
  assert.equal(r.log.match(/가 이 Mac에 둘 것을 확인합니다\n/g).length, 1, r.log);
  assert.match(r.log, /Mac 명령 ~\/\.pazmo\/bin\/pazmo-office는 이미 최신입니다\n/);
  assert.equal(w.docker().filter((c) => c === macFileCall("mac-command")).length, 1);
  assert.equal(w.calls().some((c) => c.startsWith("curl ")), false);
  assert.deepEqual(records(w), []);
});

test("mac-command-follows-hub E3: when the hub is out of reach at the later image's first looks, the files stay and the record says so once for each file; at the look the hub answers they go in", async (t) => {
  const w = await installed(t);
  const next = `ghcr.io/syjkim0125/pazmo-office:${"e".repeat(40)}`;
  writeFileSync(`${w.log}.file.mac-command`, macCommandFile(NAMES));
  writeFileSync(`${w.log}.file.start-script`, startScriptFile(START_NAMES));
  writeFileSync(`${w.log}.later.mac-command`, LATER_COMMAND);
  writeFileSync(`${w.log}.later.start-script`, LATER_START);
  vouch(w, { "mac-command": LATER_COMMAND, "start-script": LATER_START });
  const r = await login(w, {
    FAKE_STATES: "pazmo-office=true",
    FAKE_RUN_IMAGES: `${Array(31).fill(IMAGE).join(" ")} ${next}`,
    FAKE_LATER_AFTER: "31",
    FAKE_LONG_LOOKS: "5",
    FAKE_HUB_AWAY: "3",
  });
  assert.equal(r.code, 0, r.log);
  assert.equal(readFileSync(commandPath(w), "utf8"), LATER_COMMAND);
  assert.equal(readFileSync(startPath(w), "utf8"), LATER_START);
  assert.equal(w.calls().filter((c) => c.startsWith("curl ")).length, 4, "three looks out of reach, then the one it answered");
  const lines = records(w);
  assert.deepEqual(
    lines.map((l) => l.split(" ").slice(1, 3).join(" ")),
    ["~/.pazmo/bin/pazmo-office 허브가", "~/.pazmo/office-start.sh 허브가", "~/.pazmo/bin/pazmo-office 허브가", "~/.pazmo/office-start.sh 허브가"],
  );
  assert.match(lines[0], recordLine("~/.pazmo/bin/pazmo-office", UNSAID, sha256(LATER_COMMAND), "-", next));
  assert.match(lines[1], recordLine("~/.pazmo/office-start.sh", UNSAID, sha256(LATER_START), "-", next));
  assert.match(lines[2], recordLine("~/.pazmo/bin/pazmo-office", WROTE, sha256(LATER_COMMAND), sha256(LATER_COMMAND), next));
  assert.match(lines[3], recordLine("~/.pazmo/office-start.sh", WROTE, sha256(LATER_START), sha256(LATER_START), next));
});

test("mac-command-follows-hub E4, E5: past the first half hour a stopped Office stays stopped; the looks end when a later run of the script takes over, or when the script is gone (mac disconnect, uninstall)", async (t) => {
  const w = await installed(t);
  // E4: the Office was started at the login and stopped since: nothing is started again, however long it waits.
  const off = await login(w, { FAKE_STATES: "pazmo-office=false", FAKE_LONG_LOOKS: "6" });
  assert.equal(off.code, 0, off.log);
  assert.deepEqual(w.docker().filter((c) => /^docker (start|run|rename|pull) /.test(c)), ["docker start pazmo-office"], "only at the login");
  assert.equal(w.calls().some((c) => c.startsWith("colima ")), false);
  assert.equal(w.calls().filter((c) => c === "sleep 600").length, 7);
  // E5: this run named itself the one that looks, and ended once a later run did (the fake sleep is that run).
  assert.equal(readFileSync(join(w.home, ".pazmo", "office-start.pid"), "utf8"), "1\n");
  // The script gone: the run that started from it ends at its next look, before any ten-minute wait.
  const running = join(w.root, "office-start-running.sh");
  copyFileSync(startPath(w), running);
  rmSync(startPath(w));
  const gone = await login(w, { ...ON_AT_LOGIN, FAKE_LONG_LOOKS: "6" }, running);
  assert.equal(gone.code, 0, gone.log);
  assert.deepEqual(w.calls().filter((c) => c.startsWith("sleep ")), ["sleep 60"]);
  assert.equal(existsSync(startPath(w)), false);
  copyFileSync(running, startPath(w));
  // Its record removed while the script is back (mac disconnect, then the install line again, which starts no run):
  // the run that named itself ends at its next look instead of looking on with the hub it started with.
  const dropped = await login(w, { ...ON_AT_LOGIN, FAKE_LONG_LOOKS: "6", FAKE_LONG_DROP: "1" });
  assert.equal(dropped.code, 0, dropped.log);
  assert.deepEqual(w.calls().filter((c) => c === "sleep 600"), ["sleep 600"]);
  // A run that cannot start the Office ends before its looks and leaves the run that looks as it was.
  writeFileSync(join(w.home, ".pazmo", "office-start.pid"), "4242\n");
  const none = await login(w, { FAKE_STATES: "" });
  assert.equal(none.code, 1, none.log);
  assert.equal(readFileSync(join(w.home, ".pazmo", "office-start.pid"), "utf8"), "4242\n");
});
