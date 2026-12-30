import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fail, packageRoot } from "../cli/project.ts";
import { OFFICE_IMAGE_REPOSITORY } from "../team/office-image.ts";

/**
 * The claude guides of the PL's hub upload and result approval: what `team upload|finish --guide` prints (in the Office
 * image), and what the hub's `/mac-files.sha256` vouches for. The hub bundle carries both files (scripts/hub-bundle.mjs).
 */
export const HUB_GUIDE_FILES = {
  upload: join(packageRoot, "skills", "pazmo-hub-upload", "SKILL.md"),
  finish: join(packageRoot, "skills", "pazmo-hub-finish", "SKILL.md"),
} as const;

/** What a hub's install line installs: the Office image of the commit this hub runs (null: it names none). */
export type InstallerConfig = { officeCommit: string | null };

// Every value below goes into the script inside single quotes, so each must be unable to hold a quote, a space,
// a backslash or any shell syntax. These patterns are the only gate; nothing else in the hub vets them.
// The hub's own origin: https, a plain host name, at most a port. (parsePublicUrl alone lets a quote through a host.)
const HUB = /^https:\/\/[A-Za-z0-9.-]+(:[0-9]{1,5})?$/;
const COMMIT = /^[0-9a-f]{40}$/;

// The Mac's own Office files below are written with this Mac's names (QA's under PAZMO_QA_NAME and PAZMO_QA_LAUNCHCTL,
// D21) in place of __NAME__, __AGENT_LABEL__ and __LAUNCHCTL__: by the install line (sed), and by the Office image for
// the start script at login (macCommandFile, startScriptFile), so that both write the same bytes.
const NAME = /^(pazmo-office|pazmo-qa(-[a-z0-9]{1,12})?)$/;
const LAUNCHCTL = /^(launchctl|\/[A-Za-z0-9._/-]+)$/;

// sh functions of the install line and of the start script at login: the claude guides of the PL's hub upload and
// result approval, from the Office container (office-in-container H5, T9; mac-upload-starts-kit-plan S5, E9). They use
// the script's own office_docker, CONTAINER and vet_file (mac-upload-starts-kit-plan F2 (b), T7): the install line's
// takes the image's guide as it comes, as it always has; the start script's at login only what the hub vouches for.
// Each script runs hub_guide and say_guide in its own way: the install line once for both guides (hub_guides), the
// start script at each look for a guide not yet settled for the image (office_files).
const GUIDES = `sha256_of() {
  shasum -a 256 "$1" </dev/null | cut -d ' ' -f 1
}

# Why a file the Office image gave was left as it is ($1: what vet_file answered).
kept_why() {
  case "$1" in
    4) echo "Office가 준 것이 허브가 알려 준 sha256과 달라 그대로 둡니다" ;;
    5) echo "허브에서 sha256을 받지 못해 그대로 둡니다" ;;
    *) echo "기록 파일 ~/.pazmo/mac-files.log에 쓰지 못해 그대로 둡니다" ;;
  esac
}

# Whether this Mac's Claude Code has the guide pazmo-hub-$1 (upload or finish) of its pazmo-office plugin in every
# folder (claude-plugin-installs-office T6, D12), as Claude Code itself keeps it: ~/.claude/plugins/installed_plugins.json
# has pazmo-office@pazmo-agent-office for this user (scope user, turned on in ~/.claude/settings.json) or from the
# organization (scope managed), and that installed copy holds skills/pazmo-hub-$1/SKILL.md; no organization setting
# (~/.claude/remote-settings.json, /Library/Application Support/ClaudeCode/managed-settings.json) turns it off. A plugin
# of one project only does not count. The Mac has no node: osascript's JavaScript reads the JSON. Anything it cannot
# read counts as no plugin, so the guides stay as they are without one.
plugin_guide() {
  grep -qF '"pazmo-office@pazmo-agent-office"' "$HOME/.claude/plugins/installed_plugins.json" 2>/dev/null </dev/null || return 1
  [ "$(osascript -l JavaScript -e '
function run(argv) {
  var home = argv[0], guide = argv[1], id = "pazmo-office@pazmo-agent-office";
  function read(path) {
    var text = $.NSString.stringWithContentsOfFileEncodingError(path, $.NSUTF8StringEncoding, null);
    if (text.isNil()) return null;
    try { return JSON.parse(text.js); } catch (e) { return null; }
  }
  function turned(settings) {
    var on = settings && settings.enabledPlugins;
    return on && typeof on === "object" && Object.prototype.hasOwnProperty.call(on, id) ? on[id] : null;
  }
  var managed = [home + "/.claude/remote-settings.json", "/Library/Application Support/ClaudeCode/managed-settings.json"];
  for (var m = 0; m < managed.length; m++) if (turned(read(managed[m])) === false) return "no";
  var user = turned(read(home + "/.claude/settings.json")) === true;
  var installed = read(home + "/.claude/plugins/installed_plugins.json");
  var entries = installed && installed.plugins && installed.plugins[id];
  if (!Array.isArray(entries)) return "no";
  for (var i = 0; i < entries.length; i++) {
    var e = entries[i];
    if (!e || typeof e.installPath !== "string" || e.installPath.charAt(0) !== "/") continue;
    if (e.scope !== "managed" && !(e.scope === "user" && user)) continue;
    var dir = Ref();
    if ($.NSFileManager.defaultManager.fileExistsAtPathIsDirectory(e.installPath + "/skills/" + guide + "/SKILL.md", dir) && !dir[0]) return "yes";
  }
  return "no";
}' "$HOME" "pazmo-hub-$1" 2>/dev/null </dev/null)" = yes ]
}

# The guide pazmo-hub-$1 of ~/.claude/skills where Claude Code's pazmo-office plugin carries one (E8): none goes in; the
# one the install line or the start script wrote goes, with its sidecar and its folder when nothing else is in it; the
# person's (changed, without the sidecar, or reached through a link) stays, beside the plugin's.
# 7: removed. 8: none there. 9: the person's stays. 10: could not be removed.
plugin_hub_guide() {
  if [ -n "$LINKED" ]; then
    if [ -e "$G/SKILL.md" ]; then return 9; fi
    return 8
  fi
  if [ ! -e "$G/SKILL.md" ]; then
    rm -f "$G/.pazmo-managed" 2>/dev/null </dev/null
    rmdir "$G" 2>/dev/null </dev/null
    return 8
  fi
  if [ ! -f "$G/SKILL.md" ] || [ "$(sha256_of "$G/SKILL.md")" != "$(sed -n 1p "$G/.pazmo-managed" 2>/dev/null </dev/null)" ]; then
    return 9
  fi
  if rm -f "$G/SKILL.md" </dev/null && rm -f "$G/.pazmo-managed" </dev/null; then
    rmdir "$G" 2>/dev/null </dev/null
    return 7
  fi
  return 10
}

# One claude guide for the PL's hub upload or result approval (H5): ~/.claude/skills/pazmo-hub-$1/SKILL.md as the
# Office image prints it (team $1 --guide), so that the PL's claude runs ~/.pazmo/bin/pazmo-office for it. A guide
# the install line or the start script wrote is brought up to date: beside it, .pazmo-managed holds the sha256 of what
# was written (the guide's front matter stays at its first byte). Any other guide, or one reached through a link, is
# the person's and stays. One that differs goes in only when vet_file takes it. Where Claude Code's pazmo-office plugin
# carries the guide, plugin_hub_guide answers instead.
# 0: written. 1: not written. 2: the person's. 3: the same already. 4, 5, 6: vet_file did not take it (kept_why).
# 7, 8, 9, 10: as plugin_hub_guide.
hub_guide() {
  G="$HOME/.claude/skills/pazmo-hub-$1"
  LINKED=""
  for P in "$HOME/.claude" "$HOME/.claude/skills" "$G" "$G/SKILL.md" "$G/.pazmo-managed"; do
    if [ -L "$P" ]; then LINKED=1; fi
  done
  if plugin_guide "$1"; then
    plugin_hub_guide
    return
  fi
  if [ -n "$LINKED" ]; then return 2; fi
  if [ -e "$G/SKILL.md" ]; then
    if [ ! -f "$G/SKILL.md" ] || [ "$(sha256_of "$G/SKILL.md")" != "$(sed -n 1p "$G/.pazmo-managed" 2>/dev/null </dev/null)" ]; then
      return 2
    fi
  fi
  T="$HOME/.pazmo/guide.$$.tmp"
  if ! office_docker exec "$CONTAINER" pazmo-office team "$1" --guide >"$T" 2>/dev/null </dev/null ||
    [ "$(sed -n 1p "$T" </dev/null)" != --- ] || [ "$(sed -n 2p "$T" </dev/null)" != "name: pazmo-hub-$1" ]; then
    rm -f "$T"
    return 1
  fi
  if [ -f "$G/SKILL.md" ] && cmp -s "$T" "$G/SKILL.md" </dev/null; then
    rm -f "$T"
    return 3
  fi
  vet_file "guide-$1" "$T" "~/.claude/skills/pazmo-hub-$1/SKILL.md"
  VETTED=$?
  if [ "$VETTED" != 0 ]; then
    rm -f "$T"
    return "$VETTED"
  fi
  M="$G/.pazmo-managed.$$.tmp"
  # The sidecar first: if the guide's own move then fails, a guide that was not there is simply written next time.
  if mkdir -p "$G" && sha256_of "$T" >"$M" && mv -f "$M" "$G/.pazmo-managed" && mv -f "$T" "$G/SKILL.md"; then
    return 0
  fi
  rm -f "$T" "$M"
  return 1
}

# How one claude guide went ($1: upload or finish; $2: what hub_guide answered for it).
say_guide() {
  if [ "$1" = upload ]; then GUIDE_NAME="claude용 허브 올리기 안내"; else GUIDE_NAME="claude용 결과 승인 안내"; fi
  case "$2" in
    0) echo "\${GUIDE_NAME}를 ~/.claude/skills/pazmo-hub-$1에 두었습니다" ;;
    2) echo "\${GUIDE_NAME}: 고친 안내가 있어 그대로 둡니다" ;;
    3) echo "\${GUIDE_NAME}는 이미 최신입니다" ;;
    4 | 5 | 6) echo "\${GUIDE_NAME}: $(kept_why "$2")" ;;
    7) echo "\${GUIDE_NAME}는 Claude Code의 pazmo-office 플러그인에 있어 ~/.claude/skills/pazmo-hub-$1에서 지웠습니다" ;;
    8) echo "\${GUIDE_NAME}는 Claude Code의 pazmo-office 플러그인에 있습니다" ;;
    9) echo "\${GUIDE_NAME}: 고친 안내가 ~/.claude/skills에 있어 두 안내가 함께 보입니다: ~/.claude/skills/pazmo-hub-$1/SKILL.md" ;;
    10) echo "\${GUIDE_NAME}는 Claude Code의 pazmo-office 플러그인에 있지만 ~/.claude/skills/pazmo-hub-$1의 안내를 지우지 못했습니다" ;;
    *) echo "\${GUIDE_NAME}를 두지 못했습니다. ~/.pazmo/bin/pazmo-office team $1 --guide로 볼 수 있습니다" ;;
  esac
}
`;

// The start script at login, ~/.pazmo/office-start.sh (office-in-container E6, T7; mac-upload-starts-kit-plan S5, E9).
const START_SCRIPT = `#!/bin/sh
# Pazmo Office at login: the LaunchAgent com.pazmo.office.container, which the hub's install line wrote, runs this to
# start the Office's own Colima VM and the Office container on it. It makes nothing new: without the Office VM or the
# Office container it only says so, and the install line makes them again. Once the Office container is on, it puts
# what that Office has for this Mac in place, as the install line does: the Mac's command ~/.pazmo/bin/pazmo-office,
# this script, and the claude guides of the hub upload and the result approval (a guide the person changed stays; where
# Claude Code's pazmo-office plugin carries them, none goes in and the ones put there before go).
# Each goes in only when the hub, asked over HTTPS, gives the same sha256 for it; every file written or left that way
# is a line of ~/.pazmo/mac-files.log, which this script only adds to. It goes on looking until the logout, so a later
# hub version reaches this Mac while the person stays logged in too (mac-command-follows-hub).
BREW="\${PAZMO_BREW_PREFIX:-/opt/homebrew}"
PROFILE=__NAME__
CONTAINER=__NAME__
LAUNCHCTL=__LAUNCHCTL__
# The hub whose install line wrote this script, as that line named it.
HUB=__HUB__
COLIMA_HOME="$HOME/.colima"
DOCKER_CONFIG="$HOME/.pazmo/docker"
PATH="$BREW/bin:$PATH"
export COLIMA_HOME DOCKER_CONFIG PATH
unset DOCKER_HOST DOCKER_CONTEXT DOCKER_TLS_VERIFY DOCKER_CERT_PATH
SOCKET="unix://$COLIMA_HOME/$PROFILE/docker.sock"
START="$HOME/.pazmo/office-start.sh"
MAC_COMMAND="$HOME/.pazmo/bin/pazmo-office"
MAC_FILES_LOG="$HOME/.pazmo/mac-files.log"
# The run of this script that goes on looking: the last one that started the Office and began its looks
# (mac-command-follows-hub E5). An earlier run that finds another one named here, or none once it named itself (the
# Mac command's mac disconnect and uninstall remove it), ends at its next look.
OWNER="$HOME/.pazmo/office-start.pid"
# The lines of the last login only.
exec >"$HOME/.pazmo/office-start.log" 2>&1 </dev/null

office_docker() {
  "$BREW/bin/docker" --host "$SOCKET" "$@"
}

# true or false for a container that is there, nothing for one that is not.
state() {
  office_docker container inspect --format '{{.State.Running}}' "$1" 2>/dev/null
}

# 0: on. 1: try again. 2: nothing this script can start.
start_office() {
  if ! office_docker version --format '{{.Server.Version}}' >/dev/null 2>&1; then
    if [ ! -d "$COLIMA_HOME/$PROFILE" ]; then
      echo "Office VM이 없습니다. 설치 명령을 다시 실행하세요."
      return 2
    fi
    "$BREW/bin/colima" start "$PROFILE" --vm-type vz --cpu 2 --memory 4 --disk 20 --mount none --activate=false \\
      --ssh-config=false --ssh-agent=false --port-forwarder none || return 1
  fi
  # The Office is changing to the Hub's version (T6): the container doing it starts the Office itself.
  if [ "$(state "$CONTAINER-update")" = true ]; then
    echo "Office가 새 버전으로 바뀌는 중이라 그대로 둡니다."
    return 0
  fi
  NOW="$(state "$CONTAINER")"
  # A change of version the Mac's shutdown cut off half way leaves only the earlier container: it is the Office.
  if [ -z "$NOW" ] && [ -n "$(state "$CONTAINER-previous")" ]; then
    office_docker rename "$CONTAINER-previous" "$CONTAINER" || return 1
    NOW=false
  fi
  case "$NOW" in
    true)
      echo "Office가 이미 켜져 있습니다." ;;
    false)
      office_docker start "$CONTAINER" >/dev/null || return 1
      echo "Office를 켰습니다." ;;
    *)
      echo "Office 컨테이너가 없습니다. 설치 명령을 다시 실행하세요."
      return 2 ;;
  esac
}

# What the hub says this Mac's files are (mac-upload-starts-kit-plan F2 (b)): the "<sha256>  <file>" lines of its
# /mac-files.sha256 for this Mac's names, asked over HTTPS the way the install line was fetched (curl with the system's
# trust, at the address that line wrote above, no redirect), at most once a look (office_files asks again at the next).
# None when the hub cannot say: a hub from before it answers that path with its sign-in wall (401 behind the router), a
# hub without the install line 404 and one out of reach nothing; curl -f fails on each, and the files stay.
hub_sums() {
  if [ -n "$SUMS_ASKED" ]; then return 0; fi
  SUMS_ASKED=1
  SUMS="$(curl -fsS --proto =https --max-time 30 --max-filesize 65536 "$HUB/mac-files.sha256?name=$CONTAINER&launchctl=$LAUNCHCTL" 2>/dev/null)" || SUMS=""
}

# One line of the record of this Mac's files: the time, the file, what was done, the sha256 of what the Office image gave
# and of what the hub said, and the image. Appended: this script never cuts or removes the record.
record() {
  echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) $1 $2 sha256=$FILE_SUM hub=\${HUB_SUM:--} office=$(printf '%s' "$IMAGE" | tr -c 'A-Za-z0-9._/:@-' '?')" >>"$MAC_FILES_LOG"
}

# Whether what the Office image gave for this Mac's file $1 (in the file $2; $3 is the file as the record names it) goes
# in: only when the hub says the same sha256 for it. Each answer is a line of the record, written before the file is.
# That the hub could not say is written once for an image and file in a run of this script: the file is looked at again
# at the next look (office_files), and the record is never cut.
# 0: the hub's, recorded. 4: not what the hub says. 5: the hub cannot say. 6: the record could not be written.
vet_file() {
  hub_sums
  HUB_SUM="$(printf '%s\\n' "$SUMS" | awk -v k="$1" 'NF == 2 && $2 == k && length($1) == 64 && $1 !~ /[^0-9a-f]/ { print $1; exit }')"
  if [ -z "$HUB_SUM" ]; then
    # The words between the quotes are matched as they are, the image's name included.
    case "$UNSAID" in
      *"$NL$1 $IMAGE$NL"*) return 5 ;;
    esac
  fi
  FILE_SUM="$(sha256_of "$2")"
  if [ -z "$HUB_SUM" ]; then
    record "$3" "허브가 sha256을 알려 주지 않아 그대로 둡니다" && UNSAID="$UNSAID$1 $IMAGE$NL"
    return 5
  fi
  if [ "$FILE_SUM" != "$HUB_SUM" ]; then
    record "$3" "허브가 알려 준 sha256과 달라 그대로 둡니다"
    return 4
  fi
  record "$3" "허브가 알려 준 sha256과 같아 씁니다" || return 6
}

${GUIDES}
# One of this Mac's own Office files ($1: mac-command or start-script) as the Office's image writes it with this Mac's
# names (and the options after $3), put in place of the file $2 when it differs and vet_file takes it ($3: the file as
# the record names it), as the install line puts it: a new file in its place, never one written over (this script runs
# on from the file it started from). Only what the image's run printed in full and is a whole sh script is looked at. A
# file that is not there is left to the install line: mac disconnect and uninstall remove this script, and it must not
# come back.
# 0: written. 1: not written. 2: not there. 3: the same already. 4, 5, 6: vet_file did not take it (kept_why).
mac_file() {
  KEY="$1" FILE="$2" SHOWN="$3"
  shift 3
  if [ ! -f "$FILE" ]; then return 2; fi
  T="$FILE.$$.tmp"
  if ! office_docker exec "$CONTAINER" pazmo-office container "$KEY" --name "$CONTAINER" --launchctl "$LAUNCHCTL" "$@" >"$T" 2>/dev/null ||
    [ "$(sed -n 1p "$T")" != "#!/bin/sh" ] || ! /bin/sh -n "$T" 2>/dev/null; then
    rm -f "$T"
    return 1
  fi
  if cmp -s "$T" "$FILE"; then
    rm -f "$T"
    return 3
  fi
  vet_file "$KEY" "$T" "$SHOWN"
  VETTED=$?
  if [ "$VETTED" != 0 ]; then
    rm -f "$T"
    return "$VETTED"
  fi
  if chmod 0755 "$T" && mv -f "$T" "$FILE"; then return 0; fi
  rm -f "$T"
  return 1
}

# Whether this Mac's file $1 (mac-command, start-script, guide-upload or guide-finish) is still to be looked at for the
# image $IMAGE: not when an earlier look settled it (settle).
unsettled() {
  case "$SETTLED" in
    *"$NL$1 $IMAGE$NL"*) return 1 ;;
  esac
}

# What a look at this Mac's file $1 came to ($2). Not received from the image (1), the hub could not say (5) or a guide
# the plugin carries could not be removed (10): looked at again at the next look (say a network to the hub that comes up
# a minute or more after the Office). Anything else (written, the same already, not there or the person's, not what the
# hub says, not recorded, removed for the plugin) stands for this image.
settle() {
  case "$2" in
    1 | 5 | 10) LOOK_AGAIN=1 ;;
    *) SETTLED="$SETTLED$1 $IMAGE$NL" ;;
  esac
}

# What the Office container on now has for this Mac: the Mac's command, this script, then the claude guides, each not
# yet settled for this image. An Office image from before this script (an earlier hub version) gives no Mac command or
# script: those stay as they are. LOOK_AGAIN: a file is to be looked at again at the next look.
office_files() {
  # The hub is asked again at each look.
  SUMS_ASKED=""
  LOOK_AGAIN=""
  if unsettled mac-command; then
    mac_file mac-command "$MAC_COMMAND" "~/.pazmo/bin/pazmo-office"
    GOT=$?
    case $GOT in
      0) echo "Mac 명령 ~/.pazmo/bin/pazmo-office를 Office의 버전으로 바꿨습니다" ;;
      2) echo "Mac 명령 ~/.pazmo/bin/pazmo-office가 없어 두지 않았습니다. 허브 /mac의 설치 명령이 다시 둡니다" ;;
      3) echo "Mac 명령 ~/.pazmo/bin/pazmo-office는 이미 최신입니다" ;;
      4 | 5 | 6) echo "Mac 명령 ~/.pazmo/bin/pazmo-office: $(kept_why "$GOT")" ;;
      *) echo "Mac 명령 ~/.pazmo/bin/pazmo-office를 Office에서 받지 못해 그대로 둡니다" ;;
    esac
    settle mac-command "$GOT"
  fi
  if unsettled start-script; then
    mac_file start-script "$START" "~/.pazmo/office-start.sh" --hub "$HUB"
    GOT=$?
    case $GOT in
      0) echo "로그인 스크립트 ~/.pazmo/office-start.sh를 Office의 버전으로 바꿨습니다. 다음 로그인부터 씁니다" ;;
      2) echo "로그인 스크립트 ~/.pazmo/office-start.sh가 없어 두지 않았습니다. 허브 /mac의 설치 명령이 다시 둡니다" ;;
      3) echo "로그인 스크립트 ~/.pazmo/office-start.sh는 이미 최신입니다" ;;
      4 | 5 | 6) echo "로그인 스크립트 ~/.pazmo/office-start.sh: $(kept_why "$GOT")" ;;
      *) echo "로그인 스크립트 ~/.pazmo/office-start.sh를 Office에서 받지 못해 그대로 둡니다" ;;
    esac
    settle start-script "$GOT"
  fi
  for WHICH in upload finish; do
    if unsettled "guide-$WHICH"; then
      hub_guide "$WHICH"
      GOT=$?
      say_guide "$WHICH" "$GOT"
      settle "guide-$WHICH" "$GOT"
    fi
  done
}

# Right after a login the VM may not start at once: five tries, a minute apart.
for TRY in 1 2 3 4 5; do
  start_office
  case $? in
    0) break ;;
    2) exit 1 ;;
  esac
  if [ "$TRY" = 5 ]; then
    echo "Office를 켜지 못했습니다. 설치 명령을 다시 실행하세요."
    exit 1
  fi
  sleep 60
done

# The Office may change to the hub's version minutes after it came on (office-in-container T6): for half an hour, every
# minute, the files are put in place from each image the Office container is seen running. After that the Office still
# follows the hub whenever it is redeployed, so the looks go on every ten minutes until the logout (mac-command-follows-
# hub E1); a look at an image that is done is one docker inspect, and asks the hub nothing (E2). An image is done once
# each of its files is settled; until then the next look tries those that are not. The looks end when this script is
# gone (mac disconnect, uninstall) or a later run of it took over (E5).
NL='
'
# "<file> <image>" lines, each between newlines: the files settled for an image, and those whose record already says
# the hub could not say (vet_file).
SETTLED="$NL"
UNSAID="$NL"
DONE=""
LOOK=1
CLAIMED=""
if echo "$$" >"$OWNER.$$.tmp" && mv -f "$OWNER.$$.tmp" "$OWNER"; then CLAIMED=1; else rm -f "$OWNER.$$.tmp"; fi
while :; do
  if [ "$(state "$CONTAINER")" = true ]; then
    IMAGE="$(office_docker container inspect --format '{{.Config.Image}}' "$CONTAINER" 2>/dev/null)" || IMAGE=""
    if [ -n "$IMAGE" ] && [ "$IMAGE" != "$DONE" ]; then
      echo "Office($IMAGE)가 이 Mac에 둘 것을 확인합니다"
      office_files
      if [ -z "$LOOK_AGAIN" ]; then DONE="$IMAGE"; fi
    fi
  fi
  if [ "$LOOK" -lt 30 ]; then sleep 60; else sleep 600; fi
  LOOK=$((LOOK + 1))
  [ -f "$START" ] || exit 0
  case "$(cat "$OWNER" 2>/dev/null)" in
    "$$") ;;
    "") [ -z "$CLAIMED" ] || exit 0 ;;
    *) exit 0 ;;
  esac
done
`;

// The Mac's own command, ~/.pazmo/bin/pazmo-office (office-in-container T8, H5; mac-upload-starts-kit-plan T3, E9).
const MAC_COMMAND = `#!/bin/sh
# Pazmo Office on this Mac. The hub's install line put this here, and the Office's start at login keeps it the Office's
# version: the Office runs in a container on its own Colima VM (pazmo-office), and this is how a person reaches it
# from the Mac.
#   ~/.pazmo/bin/pazmo-office mac disconnect
#     Ends this Mac's connection to the hub, removes the member's claude and GitHub logins, the tracker token and the
#     commit author (git user.name and user.email) from the Office's data, removes the Office container and stops the
#     Office starting at login. The hub's install line connects it again.
#   ~/.pazmo/bin/pazmo-office uninstall
#     The same, but this Mac stays connected to the hub: to go back to the Office an earlier hub's install line set up.
# A Task under way refuses both, and then nothing changes. The Office VM and the Office's data (the repos it cloned)
# stay.
#   ~/.pazmo/bin/pazmo-office mac status
#     The hub's setup check for this Mac's member, as the hub's /mac shows it: its four rows (Mac 연결됨, Office 켜짐,
#     실행기 준비됨, 담당 레포 연결됨), each 통과 or 아직 with why, and the Office version line. It changes nothing.
#   ~/.pazmo/bin/pazmo-office mac restart
#     Turns the Office on again: the Office VM when it is off, then the Office (restarted when it is on; a Task under way
#     refuses that, and then nothing changes). Once the Office runs, its last line is the hub's Office 켜짐 row.
#   ~/.pazmo/bin/pazmo-office mac waiting
#     What waits on this Mac's member on the hub, as their board's 확인할 것 lists it: 허브에서 기다리는 것 N건: and a line
#     per item; nothing when nothing waits. Only an Office that is on is asked: one that is off, or its VM, stays off and
#     says nothing. What the pazmo-office plugin of the member's Claude Code runs when a new conversation starts.
#   ~/.pazmo/bin/pazmo-office team upload --story <Story.md> --tasks <tasks.json> [--project <name or id>]
#   ~/.pazmo/bin/pazmo-office team finish --story <Story number>
#     The PL's hub upload of a Story in the older story-qa shape, which the PL runs by hand, and the result approval,
#     which the PL's claude runs (--guide prints their guides: pazmo-hub-upload, whose last section is the upload's,
#     and pazmo-hub-finish). They run in the Office container, which must be on, with its hub
#     connection, repos and GitHub login. The Story and Task files go to it on standard input; the PL's approval record
#     stays on this Mac, in ~/.pazmo/approvals, and goes to it on standard input for each run.
#   ~/.pazmo/bin/pazmo-office team plan start|projects|status|answer|approve|review [options] [--text <file> | --text -]
#     The PL's kit plans on the hub, which the PL's claude runs (its guide pazmo-hub-upload; team plan --guide prints
#     it): start one from the conversation, list the projects one may start in, show the PL's plans and what waits on
#     the PL, and send the PL's answer, plan approval or final review. They run in the Office container too, on its hub
#     connection; the PL's words go to it byte for byte on standard input.
#   ~/.pazmo/bin/pazmo-office tracker login
#     Puts the member's tracker token (작업 기록) in the Office's data: typed or pasted at the terminal, which does not
#     show it, or given on standard input from a pipe; never as an argument. The Office, which must be on, checks it with
#     the hub's tracker MCP server and tells the hub, whose /mac row 작업 기록 연결됨 shows the result; it prints the
#     result too, never the token.
#   ~/.pazmo/bin/pazmo-office tracker on | off | status
#   ~/.pazmo/bin/pazmo-office tracker guide [--project <name or id>]
#     The member's own 작업 기록 switch on the hub, the same one as its 작업 기록 연동 page's: on and off turn it, status
#     says it (and 작업 기록 연결됨 while it is on); guide prints the projects' 기록 안내 글 (only the one named with
#     --project), read only. They run in the Office container, which must be on, on its hub connection; no token here.
#     At a terminal, on first asks once when the member's token does not work yet: with a yes it turns the switch on with
#     the Jira connection of this Mac's Claude Code (~/.claude.json), when that is at the hub's address, or with a token
#     pasted once. The install line asks the same at its end.
#   ~/.pazmo/bin/pazmo-office tracker on --check
#   ~/.pazmo/bin/pazmo-office tracker on --from-claude <address>
#     The same for a claude, which asks the person itself: what to ask, without a token, then the yes to it.
#   ~/.pazmo/bin/pazmo-office tracker projects
#   ~/.pazmo/bin/pazmo-office tracker key --project <name or id> --key <project key>
#     For a claude too: the hub's projects with their Jira project keys and whether this Mac's member may change each, as
#     JSON, then one key saved as that member, which the claude does only after the person's yes.
BREW="\${PAZMO_BREW_PREFIX:-/opt/homebrew}"
PROFILE=__NAME__
CONTAINER=__NAME__
VOLUME=__NAME__-data
COLIMA_HOME="$HOME/.colima"
DOCKER_CONFIG="$HOME/.pazmo/docker"
PATH="$BREW/bin:$PATH"
export COLIMA_HOME DOCKER_CONFIG PATH
unset DOCKER_HOST DOCKER_CONTEXT DOCKER_TLS_VERIFY DOCKER_CERT_PATH
SOCKET="unix://$COLIMA_HOME/$PROFILE/docker.sock"
AGENT_LABEL=__AGENT_LABEL__
LAUNCHCTL=__LAUNCHCTL__
AGENT="$HOME/Library/LaunchAgents/$AGENT_LABEL.plist"
START="$HOME/.pazmo/office-start.sh"
APPROVALS="$HOME/.pazmo/approvals"

usage() {
  echo "사용법: ~/.pazmo/bin/pazmo-office mac disconnect | uninstall" >&2
  echo "        ~/.pazmo/bin/pazmo-office mac status | restart | waiting" >&2
  echo "        ~/.pazmo/bin/pazmo-office team upload --story <Story.md> --tasks <tasks.json> [--project <프로젝트 이름 또는 id>]" >&2
  echo "        ~/.pazmo/bin/pazmo-office team finish --story <Story 번호>" >&2
  echo "        ~/.pazmo/bin/pazmo-office team plan start --title <제목> --text <파일 또는 -> [--project <프로젝트 이름 또는 id>] [--direct] [--issue <기존 트래커 이슈 키>]" >&2
  echo "        ~/.pazmo/bin/pazmo-office team plan projects | team plan status" >&2
  echo "        ~/.pazmo/bin/pazmo-office team plan answer --share <shareId> --turn <turn> --text <파일 또는 ->" >&2
  echo "        ~/.pazmo/bin/pazmo-office team plan approve --share <shareId> --turn <turn> --hash <계획 hash>" >&2
  echo "        ~/.pazmo/bin/pazmo-office team plan review --share <shareId> --turn <turn> --verdict accept|fix|redirect [--text <파일 또는 ->]" >&2
  echo "        ~/.pazmo/bin/pazmo-office team upload --guide | team finish --guide | team plan --guide" >&2
  echo "        ~/.pazmo/bin/pazmo-office tracker login" >&2
  echo "        ~/.pazmo/bin/pazmo-office tracker on | off | status | guide [--project <프로젝트 이름 또는 id>]" >&2
  echo "        ~/.pazmo/bin/pazmo-office tracker on --check | tracker on --from-claude <트래커 주소>" >&2
  echo "        ~/.pazmo/bin/pazmo-office tracker projects | tracker key --project <프로젝트 이름 또는 id> --key <Jira 프로젝트 키>" >&2
  exit 2
}

# The Office VM's docker, never ~/.docker.
office_docker() {
  "$BREW/bin/docker" --host "$SOCKET" "$@" </dev/null
}

# The same, reading what this command gives it on its standard input.
office_docker_input() {
  "$BREW/bin/docker" --host "$SOCKET" "$@"
}

# true or false for a container that is there, nothing for one that is not.
state() {
  office_docker container inspect --format '{{.State.Running}}' "$1" 2>/dev/null
}

# A refusal as the Office prints one ({"code":…,"error":…} on stderr), for the PL's claude to read. Only this script's
# own words go in it.
refuse() {
  printf '{"code":"%s","error":"%s"}\\n' "$1" "$2" >&2
  exit 1
}

# The hub upload and the result approval run in the Office container, on the Office's data (H5).
office_on() {
  if [ "$(state "$CONTAINER")" != true ]; then
    refuse OFFICE_OFF "이 Mac의 Office가 켜져 있지 않아 아무것도 보내지 않았습니다. 몇 분 뒤 다시 실행하세요. 허브 /mac에서 Office가 계속 꺼져 있으면 허브 /mac의 설치 명령을 다시 실행하세요."
  fi
}

# team upload: the two files, read here, go to the Office as <Story byte count>, a newline, the Story, the Task file.
team_upload() {
  STORY="" TASKS="" PROJECT="" GUIDE=""
  while [ $# -gt 0 ]; do
    case "$1" in
      --guide)
        [ -z "$GUIDE" ] || usage
        GUIDE=1
        shift
        continue ;;
      --story | --tasks | --project)
        if [ $# -lt 2 ] || [ -z "$2" ]; then usage; fi ;;
      *) usage ;;
    esac
    case "$1" in
      --story) [ -z "$STORY" ] || usage; STORY="$2" ;;
      --tasks) [ -z "$TASKS" ] || usage; TASKS="$2" ;;
      --project) [ -z "$PROJECT" ] || usage; PROJECT="$2" ;;
    esac
    shift 2
  done
  if [ -n "$GUIDE" ]; then
    [ -z "$STORY$TASKS$PROJECT" ] || usage
    office_on
    office_docker exec "$CONTAINER" pazmo-office team upload --guide
    return
  fi
  if [ -z "$STORY" ] || [ -z "$TASKS" ]; then
    refuse ARGUMENT "team upload needs --story <Story.md> and --tasks <tasks.json> (see team upload --guide)."
  fi
  if [ ! -f "$STORY" ] || [ ! -r "$STORY" ]; then
    refuse UPLOAD_STORY "Story 파일(--story)을 읽을 수 없습니다. 경로를 확인한 뒤 다시 실행하세요."
  fi
  if [ ! -f "$TASKS" ] || [ ! -r "$TASKS" ]; then
    refuse UPLOAD_TASKS "Task 파일(--tasks)을 읽을 수 없습니다. 경로를 확인한 뒤 다시 실행하세요."
  fi
  office_on
  SIZE="$(wc -c <"$STORY" | tr -d ' ')"
  if [ -n "$PROJECT" ]; then set -- --project "$PROJECT"; else set --; fi
  { printf '%s\\n' "$SIZE"; cat "$STORY" "$TASKS"; } | office_docker_input exec -i "$CONTAINER" pazmo-office container upload "$@"
}

# team finish: the PL's record is this Mac's ~/.pazmo/approvals/story-<N>-g4.json, where the PL's claude writes it. It
# goes to the Office for each run (none when there is none), and once the hub took it, or it lost to an approval the
# hub had already, it is set aside under the name the Office gives it, so that a later round needs a new answer.
team_finish() {
  N="" GUIDE=""
  while [ $# -gt 0 ]; do
    case "$1" in
      --guide)
        [ -z "$GUIDE" ] || usage
        GUIDE=1
        shift ;;
      --story)
        if [ $# -lt 2 ] || [ -n "$N" ]; then usage; fi
        N="$2"
        shift 2 ;;
      *) usage ;;
    esac
  done
  if [ -n "$GUIDE" ]; then
    [ -z "$N" ] || usage
    office_on
    office_docker exec "$CONTAINER" pazmo-office team finish --guide
    return
  fi
  case "$N" in
    "" | 0* | *[!0-9]*) refuse ARGUMENT "team finish needs --story <Story 번호> (see team finish --guide)." ;;
  esac
  if [ "\${#N}" -gt 9 ]; then refuse ARGUMENT "team finish needs --story <Story 번호> (see team finish --guide)."; fi
  RECORD="$APPROVALS/story-$N-g4.json"
  office_on
  if ! mkdir -p "$APPROVALS" || ! chmod 700 "$APPROVALS"; then
    refuse FINISH_RECORD "승인 기록 폴더 ~/.pazmo/approvals를 만들지 못했습니다."
  fi
  GIVEN=none
  if [ -f "$RECORD" ]; then GIVEN=record; fi
  if OUT="$( { echo "$GIVEN"; if [ "$GIVEN" = record ]; then cat "$RECORD"; fi; } |
    office_docker_input exec -i "$CONTAINER" pazmo-office container finish --story "$N" --record "$RECORD")"; then
    CODE=0
  else
    CODE=$?
  fi
  if [ -n "$OUT" ]; then printf '%s\\n' "$OUT"; fi
  if [ "$CODE" = 0 ] && [ "$GIVEN" = record ]; then
    NAME="$(printf '%s\\n' "$OUT" | sed -E -n 's/.*"recordSetAside":"(story-[0-9]+-g4\\.[0-9a-z-]+\\.(approved|superseded)\\.json)".*/\\1/p')"
    if [ -n "$NAME" ] && ! mv -f "$RECORD" "$APPROVALS/$NAME"; then
      echo "승인 기록 $RECORD 을(를) 옮기지 못했습니다. 허브는 이미 승인을 받았으니 이 파일을 지우세요." >&2
    fi
  fi
  return "$CODE"
}

# team plan: the PL's kit plans on the hub (mac-upload-starts-kit-plan). The PL's words (the request, an answer, a note)
# go to the Office byte for byte on standard input: the file --text names, or with --text - this command's own standard
# input; without --text, none. Every other option goes to the Office as it came, which checks it; each is taken once.
team_plan() {
  if [ "\${1:-}" = --guide ]; then
    [ $# -eq 1 ] || usage
    office_on
    office_docker exec "$CONTAINER" pazmo-office team plan --guide
    return
  fi
  ACTION="\${1:-}"
  case "$ACTION" in
    start) TAKES=" --title --project --issue --text " ;;
    projects | status) TAKES=" " ;;
    answer) TAKES=" --share --turn --text " ;;
    approve) TAKES=" --share --turn --hash " ;;
    review) TAKES=" --share --turn --verdict --text " ;;
    *) usage ;;
  esac
  shift
  TEXT="" SEEN=" " LEFT=$#
  # What goes to the Office is put back on the argument list, in order, without --text.
  while [ "$LEFT" -gt 0 ]; do
    OPT="$1"
    shift
    LEFT=$((LEFT - 1))
    case "$OPT" in --*) ;; *) usage ;; esac
    case "$SEEN" in *" $OPT "*) usage ;; esac
    SEEN="$SEEN$OPT "
    if [ "$ACTION $OPT" = "start --direct" ]; then
      set -- "$@" "$OPT"
      continue
    fi
    case "$TAKES" in *" $OPT "*) ;; *) usage ;; esac
    if [ "$LEFT" -lt 1 ] || [ -z "$1" ]; then usage; fi
    if [ "$OPT" = --text ]; then TEXT="$1"; else set -- "$@" "$OPT" "$1"; fi
    shift
    LEFT=$((LEFT - 1))
  done
  if [ -n "$TEXT" ] && [ "$TEXT" != - ] && { [ ! -f "$TEXT" ] || [ ! -r "$TEXT" ]; }; then
    refuse PLAN_TEXT "글 파일(--text)을 읽을 수 없습니다. 경로를 확인한 뒤 다시 실행하세요."
  fi
  office_on
  case "$TAKES" in
    *" --text "*) ;;
    *)
      office_docker exec "$CONTAINER" pazmo-office container plan "$ACTION" "$@"
      return ;;
  esac
  if [ -z "$TEXT" ]; then
    office_docker exec -i "$CONTAINER" pazmo-office container plan "$ACTION" "$@"
  elif [ "$TEXT" = - ]; then
    office_docker_input exec -i "$CONTAINER" pazmo-office container plan "$ACTION" "$@"
  else
    office_docker_input exec -i "$CONTAINER" pazmo-office container plan "$ACTION" "$@" <"$TEXT"
  fi
}

# tracker login (tracker-records-kit-plans T5, E2, H8): the member's tracker token goes to the Office on its standard
# input, read here with the terminal's echo off (or from a pipe, for a script; a file or nothing is refused), never from an
# argument. printf is the shell's own, so the token is in no process's arguments. The Office writes it into its data
# (mode 600), checks it through its recording run, tells the hub and prints the result without the token.
# The echo goes off before the Office is asked and before the prompt shows, so a token pasted the moment the prompt
# appears (or before it) is never shown (E9); every way out (the token read, a refusal, Ctrl-C) puts the terminal back.
echo_off() {
  if ! SAVED="$(stty -g 2>/dev/null)"; then
    refuse TRACKER_TTY "터미널 설정을 읽지 못해 토큰을 받지 않았습니다. Mac 터미널에서 다시 실행하세요."
  fi
  trap 'stty "$SAVED" 2>/dev/null' EXIT
  trap 'stty "$SAVED" 2>/dev/null; echo >&2; later; exit 130' INT TERM HUP QUIT
  if ! stty -echo 2>/dev/null; then
    refuse TRACKER_TTY "터미널이 입력을 숨기지 못해 토큰을 받지 않았습니다. Mac 터미널에서 다시 실행하세요."
  fi
}

# One line of the terminal into TOKEN after the prompt $1, then the echo back.
read_token() {
  printf '%s' "$1" >&2
  IFS= read -r TOKEN || :
  stty "$SAVED"
  trap - INT TERM HUP QUIT EXIT
  echo >&2
}

# How to turn 작업 기록 on another time, for a person who said no to tracker on's question (LATER is set there only).
LATER=""
later() {
  if [ -n "$LATER" ]; then echo "$LATER"; fi
}

tracker_login() {
  # A TOKEN the person's shell exports would stay exported with the typed token in it, for every docker below to inherit.
  unset TOKEN
  TOKEN=""
  if [ -t 0 ]; then
    echo_off
    office_on
    read_token "트래커 토큰을 붙여 넣고 Enter를 누르세요(화면에 보이지 않습니다): "
  elif [ -p /dev/stdin ] || [ -S /dev/stdin ]; then
    # A pipe from another program (a shell's pipe, or a socket pair as node gives its children).
    office_on
    IFS= read -r TOKEN || :
  else
    refuse TRACKER_TTY "토큰은 Mac 터미널에서 넣습니다(화면에 보이지 않게 입력받습니다). 터미널에서 ~/.pazmo/bin/pazmo-office tracker login 을 실행하세요."
  fi
  if [ -z "$TOKEN" ]; then
    refuse TRACKER_TOKEN_EMPTY "토큰을 받지 못했습니다. 다시 실행해 트래커에서 받은 토큰을 붙여 넣으세요."
  fi
  if printf '%s\n' "$TOKEN" | office_docker_input exec -i "$CONTAINER" pazmo-office container tracker-login; then CODE=0; else CODE=$?; fi
  TOKEN=""
  return "$CODE"
}

# tracker on|off|status|guide (tracker-records-kit-plans T9, S7, E2): the member's own 작업 기록 switch and the
# projects' 기록 안내 글, asked of the hub by the Office over this Mac's connection. Only guide takes --project.
tracker_switch() {
  ACTION="$1"
  shift
  PROJECT=""
  if [ "$ACTION" = guide ] && [ "\${1:-}" = --project ]; then
    if [ $# -ne 2 ] || [ -z "$2" ]; then usage; fi
    PROJECT="$2"
    shift 2
  fi
  if [ $# -ne 0 ]; then usage; fi
  office_on
  if [ -n "$PROJECT" ]; then
    office_docker exec "$CONTAINER" pazmo-office container tracker guide --project "$PROJECT"
  else
    office_docker exec "$CONTAINER" pazmo-office container tracker "$ACTION"
  fi
}

# tracker projects, tracker key (easy-tracker-setup T5, E10): the projects' keys on the hub, and one saved as this Mac's
# member. The Office asks the hub, which decides who may; the options go to it as they came, each once.
tracker_key() {
  ACTION="$1" PROJECT="" KEY=""
  shift
  while [ "$ACTION" = key ] && [ $# -ge 2 ] && [ -n "$2" ]; do
    case "$1" in
      --project) [ -z "$PROJECT" ] || usage; PROJECT="$2" ;;
      --key) [ -z "$KEY" ] || usage; KEY="$2" ;;
      *) usage ;;
    esac
    shift 2
  done
  [ $# -eq 0 ] || usage
  if [ "$ACTION" = key ]; then
    if [ -z "$PROJECT" ] || [ -z "$KEY" ]; then usage; fi
    set -- --project "$PROJECT" --key "$KEY"
  fi
  office_on
  office_docker exec "$CONTAINER" pazmo-office container tracker "$ACTION" "$@"
}

# The member's Jira connection of this Mac's Claude Code (easy-tracker-setup T4, E3, E9, H1), as Claude Code keeps it for
# this user in every folder: ~/.claude.json, mcpServers.<any name>.env with JIRA_URL and JIRA_PERSONAL_TOKEN. One of a
# project only does not count, nor one at another address than $2 (the hub's; upper and lower case of the host, the
# default port and slashes at the end aside), nor a token that is a \${...} name or no token's shape.
# $1 have: prints yes when there is one, and nothing else of the file. This is all that is asked before the person's yes.
# $1 token: prints its token, for a pipe into the Office alone: it is never kept in this script or shown.
# The Mac has no node: osascript's JavaScript reads the JSON. A file it cannot read has no connection.
claude_jira() {
  grep -qF '"JIRA_PERSONAL_TOKEN"' "$HOME/.claude.json" 2>/dev/null </dev/null || return 0
  osascript -l JavaScript -e '
function run(argv) {
  function address(raw) {
    var m = typeof raw === "string" && /^\\s*(https?):\\/\\/([A-Za-z0-9.-]+|\\[[0-9A-Fa-f:.]+\\])(?::([0-9]{1,5}))?(\\/[^\\s?#]*)?\\s*$/i.exec(raw);
    if (!m) return null;
    var scheme = m[1].toLowerCase(), port = m[3] ? parseInt(m[3], 10) : 0;
    if (port === (scheme === "https" ? 443 : 80)) port = 0;
    return scheme + "://" + m[2].toLowerCase() + (port ? ":" + port : "") + (m[4] || "").replace(/\\/+$/, "");
  }
  var text = $.NSString.stringWithContentsOfFileEncodingError(argv[1] + "/.claude.json", $.NSUTF8StringEncoding, null);
  if (text.isNil()) return "";
  var servers, wanted = address(argv[2]);
  try { servers = JSON.parse(text.js).mcpServers; } catch (e) { return ""; }
  if (!wanted || !servers || typeof servers !== "object") return "";
  for (var name in servers) {
    var env = servers[name] && servers[name].env;
    if (!env || typeof env !== "object" || address(env.JIRA_URL) !== wanted) continue;
    var token = typeof env.JIRA_PERSONAL_TOKEN === "string" ? env.JIRA_PERSONAL_TOKEN.trim() : "";
    if (!/^[\\x21-\\x7e]{8,4000}$/.test(token) || token.indexOf("$" + "{") >= 0) continue;
    return argv[0] === "token" ? token : "yes";
  }
  return "";
}' "$1" "$HOME" "$2" 2>/dev/null </dev/null
}

# What the Office says tracker on has to ask (container tracker setup, src/team/tracker-switch.ts): STATE is none,
# connected, waiting or open; with open, for a tracker the hub picked by name, LABEL, ADDRESS, HOST (the address as the
# question shows it) and PAGE (where a person makes a token). $1 quiet: a refusal is not said. 1: the Office did not say.
tracker_told() {
  if [ "\${1:-}" = quiet ]; then
    TOLD="$(office_docker exec "$CONTAINER" pazmo-office container tracker setup 2>/dev/null)" || return 1
  else
    TOLD="$(office_docker exec "$CONTAINER" pazmo-office container tracker setup)" || return 1
  fi
  STATE="$(told state)" LABEL="$(told label)" ADDRESS="$(told address)" HOST="$(told host)" PAGE="$(told page)"
  if [ -z "$LABEL" ]; then LABEL="트래커"; fi
  [ -n "$STATE" ]
}
told() {
  printf '%s\\n' "$TOLD" | sed -n "s/^$1=//p" | head -n 1
}

# The Claude Code connection may be offered: the hub's tracker is Jira at an address, and Claude Code has that one.
from_claude() {
  [ -n "$ADDRESS" ] && [ "$(claude_jira have "$ADDRESS")" = yes ]
}

# The token on standard input goes to the Office with the person's yes: it checks the token on the hub's tracker, which
# must still be at ADDRESS, keeps one that works, turns 작업 기록 on and prints both (src/team/tracker-token.ts
# trackerConnect). 0: on. 3: the tracker does not take the token. 4: the hub's address changed. Else: the Office said why.
tracker_connect() {
  if [ -n "$ADDRESS" ]; then set -- --address "$ADDRESS"; else set --; fi
  office_docker_input exec -i "$CONTAINER" pazmo-office container tracker-login --on "$@"
}
MOVED="허브의 트래커 주소가 바뀌어 토큰을 쓰지 않았습니다. 아무것도 바꾸지 않았습니다."

# The question $1 at the terminal: 0 for yes (Enter or y), 1 for no (n, or the input ended). Ctrl-C is no as well, and
# ends this command. What was typed before the question showed answers nothing, so an Enter pressed during a long
# install is not a yes. Another answer is asked again, three times in all.
said_yes() {
  trap 'stty "$SAVED" 2>/dev/null; echo >&2; later; exit 130' INT TERM HUP QUIT
  if SAVED="$(stty -g 2>/dev/null)" && stty -icanon min 0 time 0 2>/dev/null; then cat >/dev/null; fi
  stty "$SAVED" 2>/dev/null
  YES=1
  for LOOK in 1 2 3; do
    printf '%s ' "$1" >&2
    if ! IFS= read -r ANSWER; then
      echo >&2
      break
    fi
    case "$ANSWER" in
      "" | y | Y | yes | Yes | YES)
        YES=0
        break ;;
      n | N | no | No | NO) break ;;
    esac
    echo "y나 n으로 답하세요." >&2
  done
  trap - INT TERM HUP QUIT
  return "$YES"
}

# tracker on at a terminal, and the install line's end (easy-tracker-setup T4, E3, E4, E8): one question, only when the
# hub has a tracker and the member's token does not work yet; Enter turns 작업 기록 on with the Jira connection of this
# Mac's Claude Code, or with a token pasted once. $1 install: asks and says nothing when there is nothing to ask.
tracker_ask() {
  if [ "$1" = install ]; then
    tracker_told quiet || return 0
    [ "$STATE" = open ] || return 0
  else
    office_on
    if ! tracker_told quiet || [ "$STATE" != open ]; then
      # Nothing to ask, or an Office or hub that cannot say: the switch alone, whose answer says which.
      tracker_switch on
      return
    fi
  fi
  LATER="나중에 켜려면 ~/.pazmo/bin/pazmo-office tracker on 을 실행하세요."
  if from_claude; then
    if ! said_yes "이 Mac의 Claude Code에 \${LABEL}(\${HOST})가 이미 연결돼 있습니다. 이 연결로 내 작업 기록을 켤까요? [Y/n]"; then
      later
      return 0
    fi
    checking
    claude_jira token "$ADDRESS" | tracker_connect
    CODE=$?
    trap - INT TERM HUP QUIT
    if [ "$CODE" != 3 ]; then
      ended "$CODE"
      return
    fi
    echo "\${LABEL}가 Claude Code에 저장된 토큰을 받지 않습니다. 토큰을 새로 넣으세요."
  elif ! said_yes "\${LABEL}에 내 작업 기록을 남길까요? [Y/n]"; then
    later
    return 0
  fi
  # Not exported, as in tracker_login.
  unset TOKEN
  TOKEN=""
  echo_off
  case "$PAGE" in
    https://*)
      echo "브라우저에 \${LABEL}의 토큰 만드는 화면을 엽니다: $PAGE"
      if ! open "$PAGE" >/dev/null 2>&1 </dev/null; then echo "브라우저를 열지 못했습니다. 위 주소를 브라우저에서 여세요."; fi ;;
  esac
  read_token "\${LABEL} 토큰을 붙여 넣고 Enter를 누르세요(화면에 보이지 않습니다): "
  if [ -z "$TOKEN" ]; then
    echo "토큰을 받지 못해 작업 기록을 켜지 않았습니다."
    later
    return 1
  fi
  checking
  printf '%s\\n' "$TOKEN" | tracker_connect
  CODE=$?
  TOKEN=""
  trap - INT TERM HUP QUIT
  if [ "$CODE" = 3 ]; then
    echo "\${LABEL}가 이 토큰을 받지 않아 작업 기록을 켜지 않았습니다. 다시 넣으려면 ~/.pazmo/bin/pazmo-office tracker on 을 실행하세요."
    return 1
  fi
  ended "$CODE"
}

# While the Office checks the token, Ctrl-C ends the wait, not the Office's check.
checking() {
  trap 'echo >&2; echo "확인이 끝나기 전에 멈췄습니다. 작업 기록이 켜졌는지는 ~/.pazmo/bin/pazmo-office tracker status 로 보세요."; exit 130' INT TERM HUP QUIT
}

# What is left to say once tracker_connect ended with $1; the Office said the rest.
ended() {
  if [ "$1" = 4 ]; then echo "$MOVED 다시 실행하세요: ~/.pazmo/bin/pazmo-office tracker on"; fi
  return "$1"
}

# tracker on --check (easy-tracker-setup T4, E5): what a claude asks the person, without a token and changing nothing,
# as name=value lines: next=ask (say is the question, run is the command after the person's yes), next=terminal (this
# Mac's Claude Code has no such connection: the person runs run in a terminal), next=on (nothing to ask: run turns the
# switch on) or next=done (작업 기록 is on; say is how it stands, when the hub said so).
tracker_check() {
  office_on
  tracker_told || return 1
  case "$STATE $(told switch)" in
    open*)
      if from_claude; then
        echo "next=ask"
        echo "say=이 Mac의 Claude Code에 \${LABEL}(\${HOST})가 이미 연결돼 있습니다. 이 연결로 내 작업 기록을 켤까요?"
        echo "run=~/.pazmo/bin/pazmo-office tracker on --from-claude $ADDRESS"
      else
        echo "next=terminal"
        echo "run=~/.pazmo/bin/pazmo-office tracker on"
      fi ;;
    *" on")
      echo "next=done"
      ROW="$(told row)"
      if [ -n "$ROW" ]; then echo "say=$ROW"; fi ;;
    *)
      echo "next=on"
      echo "run=~/.pazmo/bin/pazmo-office tracker on" ;;
  esac
}

# tracker on --from-claude <address> (easy-tracker-setup T4, E5, E9): what a claude runs once the person said yes in the
# conversation to tracker on --check's question. It asks nothing. The address is the one the person said yes to: a hub
# that has another by now gets no token.
tracker_from_claude() {
  office_on
  tracker_told || return 1
  if [ "$STATE" != open ]; then
    tracker_switch on
    return
  fi
  if [ "$ADDRESS" != "$1" ]; then
    refuse TRACKER_ADDRESS_CHANGED "$MOVED ~/.pazmo/bin/pazmo-office tracker on --check 로 다시 확인하세요."
  fi
  if ! from_claude; then
    refuse TRACKER_CLAUDE_NONE "이 Mac의 Claude Code에 같은 주소의 Jira 연결이 없어 아무것도 바꾸지 않았습니다. Mac 터미널에서 ~/.pazmo/bin/pazmo-office tracker on 을 실행하세요."
  fi
  claude_jira token "$ADDRESS" | tracker_connect
  CODE=$?
  case "$CODE" in
    3) refuse TRACKER_TOKEN_REFUSED "Jira가 Claude Code에 저장된 토큰을 받지 않아 작업 기록을 켜지 않았습니다. Mac 터미널에서 ~/.pazmo/bin/pazmo-office tracker on 을 실행해 토큰을 새로 넣으세요." ;;
    4) refuse TRACKER_ADDRESS_CHANGED "$MOVED ~/.pazmo/bin/pazmo-office tracker on --check 로 다시 확인하세요." ;;
  esac
  return "$CODE"
}

# tracker on (easy-tracker-setup T4): a person at a terminal is asked; without one it turns the switch alone, as before.
tracker_on() {
  case "$#:\${1:-}" in
    0:)
      if [ -t 0 ] && [ -t 2 ]; then tracker_ask on; else tracker_switch on; fi ;;
    1:--check) tracker_check ;;
    1:--after-install) if [ -t 0 ] && [ -t 2 ]; then tracker_ask install; fi ;;
    2:--from-claude) tracker_from_claude "$2" ;;
    *) usage ;;
  esac
}

# mac status (claude-plugin-installs-office T1, D1): the hub's setup check for this Mac's member and the Office version
# line, in the hub's own words. The hub is asked with this Mac's token, which only the Office's data holds: in the
# Office container when it is on, else in a container of its own on that data from the Office's image (as mac
# disconnect does). It changes nothing: an Office VM that is off stays off, and no Office is started.
mac_status() {
  if ! office_docker version --format '{{.Server.Version}}' >/dev/null 2>&1; then
    if [ ! -d "$COLIMA_HOME/$PROFILE" ]; then
      refuse OFFICE_NONE "이 Mac에는 Office가 없습니다. 허브의 /mac 화면에 있는 설치 명령을 Mac 터미널에서 실행하세요."
    fi
    refuse OFFICE_VM_OFF "Office가 꺼져 있습니다(Office VM이 꺼져 있어 허브에 설치 확인을 묻지 못했습니다). 허브의 /mac 화면에 있는 설치 명령을 Mac 터미널에서 다시 실행하세요."
  fi
  # The Office on, or the earlier one still on while the Office changes to the hub's version.
  for C in "$CONTAINER" "$CONTAINER-previous"; do
    if [ "$(state "$C")" = true ]; then
      office_docker exec "$C" pazmo-office container mac-status
      return
    fi
  done
  IMAGE=""
  for C in "$CONTAINER" "$CONTAINER-previous"; do
    IMAGE="$(office_docker container inspect --format '{{.Config.Image}}' "$C" 2>/dev/null)" || IMAGE=""
    if [ -n "$IMAGE" ]; then break; fi
  done
  if [ -z "$IMAGE" ]; then
    refuse OFFICE_NONE "Office 컨테이너가 없습니다. 허브의 /mac 화면에 있는 설치 명령을 Mac 터미널에서 다시 실행하세요."
  fi
  office_docker run --rm -v "$VOLUME:/home/node" "$IMAGE" pazmo-office container mac-status
}

# mac waiting (my-turn-on-hub E2, E4): what waits on this Mac's member on the hub, in the hub's words, as the Office in
# its container asks it with this Mac's token; nothing when nothing waits. The pazmo-office plugin runs it when a new
# Claude Code conversation starts, so it never waits on anything: an Office VM that is off, an Office container that is
# not on (no container of its own is started for it, unlike mac status) or an Office from before it end it, exit 1,
# and nothing is started or changed.
mac_waiting() {
  office_docker version --format '{{.Server.Version}}' >/dev/null 2>&1 || exit 1
  for C in "$CONTAINER" "$CONTAINER-previous"; do
    if [ "$(state "$C")" = true ]; then
      office_docker exec "$C" pazmo-office container mac-waiting
      return
    fi
  done
  exit 1
}

# mac restart (claude-plugin-installs-office T7, E9, D15): the Office on again, for a person who asks for it (the
# plugin's "Office 다시 켜줘"). The Office VM is started when its docker does not answer, as at login. An Office container
# that is on restarts its team Office itself (its own mac restart: a Task under way refuses it, and then nothing has
# changed); one that is off is started, and its main process starts the team Office. Nothing new is made, and an Office
# changing to the hub's version is left to the container doing it. Once the team Office runs, the hub is asked for the
# setup check as mac status asks it, until its Office 켜짐 row passes (the Office's first heartbeat) or about two minutes
# have gone: that row is the last line.
mac_restart() {
  if ! office_docker version --format '{{.Server.Version}}' >/dev/null 2>&1; then
    if [ ! -d "$COLIMA_HOME/$PROFILE" ]; then
      refuse OFFICE_NONE "이 Mac에는 Office가 없습니다. 허브의 /mac 화면에 있는 설치 명령을 Mac 터미널에서 실행하세요."
    fi
    echo "Office VM을 켭니다"
    # What colima says goes to the error stream: the lines on standard output are this command's own.
    if ! "$BREW/bin/colima" start "$PROFILE" --vm-type vz --cpu 2 --memory 4 --disk 20 --mount none --activate=false \\
      --ssh-config=false --ssh-agent=false --port-forwarder none </dev/null >&2; then
      refuse OFFICE_VM_START "Office VM을 켜지 못했습니다. 잠시 뒤 다시 실행하세요. 계속 안 되면 허브의 /mac 화면에 있는 설치 명령을 Mac 터미널에서 다시 실행하세요."
    fi
  fi
  if [ "$(state "$CONTAINER-update")" = true ] || [ "$(state "$CONTAINER-previous")" = true ]; then
    refuse OFFICE_CHANGING "Office가 새 버전으로 바뀌는 중이라 다시 켜지 않았습니다. 바뀐 Office는 저절로 켜집니다. 몇 분 뒤 Office 상태를 보세요."
  fi
  NOW="$(state "$CONTAINER")"
  # A change of version the Mac's shutdown cut off half way leaves only the earlier container: it is the Office, as at
  # login.
  if [ -z "$NOW" ] && [ -n "$(state "$CONTAINER-previous")" ]; then
    if ! office_docker rename "$CONTAINER-previous" "$CONTAINER" >/dev/null; then
      refuse OFFICE_START "Office 컨테이너를 켜지 못했습니다. 잠시 뒤 다시 실행하세요. 계속 안 되면 허브의 /mac 화면에 있는 설치 명령을 Mac 터미널에서 다시 실행하세요."
    fi
    NOW=false
  fi
  case "$NOW" in
    true)
      echo "Office를 다시 켭니다"
      if ! OUT="$(office_docker exec "$CONTAINER" pazmo-office mac restart 2>&1 >/dev/null)"; then
        case "$OUT" in
          *'"code":"TASK_ACTIVE"'*) refuse TASK_ACTIVE "Office가 일하는 중이라 다시 켜지 않았습니다. 일이 끝난 뒤 다시 실행하세요." ;;
        esac
        refuse OFFICE_RESTART "Office를 다시 켜지 못했습니다. 몇 분 뒤 Office 상태를 보세요. 계속 꺼져 있으면 허브의 /mac 화면에 있는 설치 명령을 Mac 터미널에서 다시 실행하세요."
      fi ;;
    false)
      echo "Office를 켭니다"
      if ! office_docker start "$CONTAINER" >/dev/null; then
        refuse OFFICE_START "Office 컨테이너를 켜지 못했습니다. 잠시 뒤 다시 실행하세요. 계속 안 되면 허브의 /mac 화면에 있는 설치 명령을 Mac 터미널에서 다시 실행하세요."
      fi ;;
    *)
      refuse OFFICE_NONE "Office 컨테이너가 없습니다. 허브의 /mac 화면에 있는 설치 명령을 Mac 터미널에서 다시 실행하세요." ;;
  esac
  # The team Office running in its container: at once after its own restart, within a minute or two of a start.
  LOOK=1
  until office_docker exec "$CONTAINER" pazmo-office status --team 2>/dev/null | grep -q '"status":"running"'; do
    if [ "$LOOK" -ge 24 ]; then
      refuse OFFICE_NOT_ON "Office 컨테이너는 켰지만 Office가 아직 켜지지 않았습니다. 몇 분 뒤 Office 상태를 보세요. 계속 꺼져 있으면 허브의 /mac 화면에 있는 설치 명령을 Mac 터미널에서 다시 실행하세요."
    fi
    LOOK=$((LOOK + 1))
    sleep 5
  done
  # The hub's Office 켜짐 row, once the Office's heartbeat reached it. A refusal that waiting does not change (this Mac
  # disconnected on the hub, a hub before the setup check) is said at once.
  LOOK=1
  while :; do
    ROW=""
    if SAID="$(office_docker exec "$CONTAINER" pazmo-office container mac-status 2>&1)"; then
      ROW="$(printf '%s\\n' "$SAID" | grep '^Office 켜짐: ' | head -n 1)"
      if [ "$ROW" = "Office 켜짐: 통과" ]; then
        echo "$ROW"
        return 0
      fi
    else
      case "$SAID" in
        *'"code":"MAC_REVOKED"'* | *'"code":"MAC_NOT_CONNECTED"'* | *'"code":"HUB_TOO_OLD"'*) LOOK=12 ;;
      esac
    fi
    if [ "$LOOK" -ge 12 ]; then break; fi
    LOOK=$((LOOK + 1))
    sleep 10
  done
  if [ -n "$ROW" ]; then
    echo "Office는 켜졌지만 허브가 아직 켜진 Office를 보지 못했습니다. 몇 분 뒤 Office 상태를 보세요."
    echo "$ROW"
    return 0
  fi
  # What the Office could not get from the hub, in its own words.
  printf '%s\\n' "$SAID" >&2
  exit 1
}

case "\${1:-}" in
  team)
    case "\${2:-}" in
      upload) shift 2; team_upload "$@" ;;
      finish) shift 2; team_finish "$@" ;;
      plan) shift 2; team_plan "$@" ;;
      *) usage ;;
    esac
    exit ;;
  tracker)
    case "\${2:-}" in
      on)
        shift 2
        tracker_on "$@"
        exit ;;
      off | status | guide)
        shift
        tracker_switch "$@"
        exit ;;
      projects | key)
        shift
        tracker_key "$@"
        exit ;;
    esac ;;
esac

case "$*" in
  "mac status")
    mac_status
    exit ;;
  "mac restart")
    mac_restart
    exit ;;
  "mac waiting")
    mac_waiting
    exit ;;
  "tracker login")
    tracker_login
    exit ;;
  "mac disconnect") WHAT=disconnect ;;
  uninstall) WHAT=uninstall ;;
  *) usage ;;
esac

# The Office no more at login. A job launchd still holds has no script left to run.
drop_autostart() {
  "$LAUNCHCTL" bootout "gui/$(id -u </dev/null)/$AGENT_LABEL" >/dev/null 2>&1 </dev/null || :
  rm -f "$AGENT" "$START" "$HOME/.pazmo/office-start.log" "$HOME/.pazmo/office-start.pid"
}

if ! office_docker version --format '{{.Server.Version}}' >/dev/null 2>&1; then
  if [ ! -d "$COLIMA_HOME/$PROFILE" ]; then
    drop_autostart
    echo "이 Mac에는 Office VM이 없어 지울 Office가 없습니다. 로그인할 때 Office 자동 실행은 지웠습니다."
    if [ "$WHAT" = disconnect ]; then echo "허브의 /mac 화면에서 이 Mac을 해제하세요."; fi
    exit 0
  fi
  # The Office's data is on the VM: it is started (the Office container does not start with it).
  echo "Office VM을 켭니다"
  if ! "$BREW/bin/colima" start "$PROFILE" --vm-type vz --cpu 2 --memory 4 --disk 20 --mount none --activate=false \\
    --ssh-config=false --ssh-agent=false --port-forwarder none </dev/null; then
    echo "Office VM을 켜지 못해 아무것도 바꾸지 않았습니다. 위의 메시지를 확인한 뒤 다시 실행하세요." >&2
    exit 1
  fi
fi

# An Office changing to the hub's version (T6) is left to the container doing it.
if [ "$(state "$CONTAINER-update")" = true ] || [ "$(state "$CONTAINER-previous")" = true ]; then
  echo "Office가 새 버전으로 바뀌는 중이라 아무것도 바꾸지 않았습니다. 몇 분 뒤 다시 실행하세요." >&2
  exit 1
fi

# The image the Office ran: what is done in its data runs in a container of its own from it.
IMAGE=""
for C in "$CONTAINER" "$CONTAINER-previous"; do
  IMAGE="$(office_docker container inspect --format '{{.Config.Image}}' "$C" 2>/dev/null)" || IMAGE=""
  if [ -n "$IMAGE" ]; then break; fi
done
if [ -z "$IMAGE" ]; then
  drop_autostart
  echo "Office 컨테이너가 없어 Office 데이터에서는 아무것도 지우지 못했습니다. 로그인할 때 Office 자동 실행은 지웠습니다. 허브 /mac의 설치 명령을 실행한 뒤 이 명령을 다시 실행하세요." >&2
  exit 1
fi

# Stopped the way the install line stops it: a Task under way refuses, and then nothing has changed. --hold keeps the
# container from starting its Office again before it stops.
if [ "$(state "$CONTAINER")" = true ]; then
  if ! OUT="$(office_docker exec "$CONTAINER" pazmo-office stop --team --hold 2>&1 >/dev/null)"; then
    case "$OUT" in
      *'"code":"TASK_ACTIVE"'*)
        echo "Office가 일하는 중이라 아무것도 바꾸지 않았습니다. 일이 끝난 뒤 다시 실행하세요." >&2 ;;
      *)
        echo "Office를 멈추지 못해 아무것도 바꾸지 않았습니다: $OUT" >&2 ;;
    esac
    exit 1
  fi
  echo "Office를 멈춥니다"
  if ! office_docker stop "$CONTAINER" >/dev/null; then
    echo "Office 컨테이너를 멈추지 못했습니다. 다시 실행하세요." >&2
    exit 1
  fi
fi
drop_autostart
echo "로그인할 때 Office 자동 실행을 지웠습니다"

# On the Office's data, in a container of its own where no Office runs: disconnect ends the hub connection, and the
# member's claude and GitHub logins, the tracker token and the commit author go. It says what it did; its result says whether the hub took the disconnect.
if ! RESULT="$(office_docker run --rm -v "$VOLUME:/home/node" "$IMAGE" pazmo-office container "$WHAT")"; then
  echo "Office 데이터에서 마치지 못했습니다. 위의 메시지를 확인한 뒤 다시 실행하세요: ~/.pazmo/bin/pazmo-office $*" >&2
  exit 1
fi

for C in "$CONTAINER" "$CONTAINER-previous"; do
  if [ -n "$(state "$C")" ] && ! office_docker rm "$C" >/dev/null; then
    echo "Office 컨테이너($C)를 지우지 못했습니다. 다시 실행하세요: ~/.pazmo/bin/pazmo-office $*" >&2
    exit 1
  fi
done
if [ "$WHAT" = disconnect ]; then
  case "$RESULT" in
    *'"hubRevoked":true'*) echo "이 Mac의 허브 연결을 끊고 Office를 지웠습니다. Office가 받은 repo는 Office 데이터에 남아 있습니다. 다시 연결하려면 허브 /mac의 설치 명령을 실행하세요." ;;
    *) echo "Office를 지웠습니다. 허브에서는 이 Mac을 해제하지 못했으니 위의 안내대로 허브의 /mac 화면에서 해제하세요. Office가 받은 repo는 Office 데이터에 남아 있습니다." ;;
  esac
else
  echo "Office를 지웠습니다. 이 Mac의 허브 연결은 지우지 않았습니다. 이전 방식으로 되돌리려면 그 허브 /mac의 설치 명령을 실행하세요."
fi
`;

/** A file of the Mac's own above with this Mac's names (and, for the start script, its hub), as the install line's sed
 * writes it. */
function macFile(template: string, o: { name: string; launchctl: string; hub?: string }): string {
  if (!NAME.test(o.name))
    fail("ARGUMENT", "--name is the Office's name on the Mac: pazmo-office, pazmo-qa or pazmo-qa-<1 to 12 lowercase letters or digits>.");
  if (!LAUNCHCTL.test(o.launchctl))
    fail("ARGUMENT", "--launchctl is launchctl or an absolute path with only letters, digits, ., _, / and -.");
  if (template.includes("__HUB__") && (o.hub === undefined || !HUB.test(o.hub)))
    fail("ARGUMENT", "--hub is the hub's origin: https://<host>[:<port>] with letters, digits, . and - only.");
  // The install line's labels: the production one, or QA's com.<name>.container.
  const label = o.name === "pazmo-office" ? "com.pazmo.office.container" : `com.${o.name}.container`;
  // In the install line's order, each value as it is (function replacers: never read as a replacement pattern).
  return template
    .replaceAll("__NAME__", () => o.name)
    .replaceAll("__AGENT_LABEL__", () => label)
    .replaceAll("__LAUNCHCTL__", () => o.launchctl)
    .replaceAll("__HUB__", () => o.hub ?? "");
}

/**
 * `container mac-command` and `container start-script` (mac-upload-starts-kit-plan S5, E9; T7): the Mac's
 * ~/.pazmo/bin/pazmo-office and ~/.pazmo/office-start.sh as this Office image's install line writes them, with the
 * names the Mac's start script gives (its Office name and launchctl) and, in the start script, the hub its install line
 * came from. The start script puts them in place at login when the hub vouches for them (macFileSums).
 */
export const macCommandFile = (o: { name: string; launchctl: string }): string => macFile(MAC_COMMAND, o);
export const startScriptFile = (o: { name: string; launchctl: string; hub: string }): string => macFile(START_SCRIPT, o);

const sha256 = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");

/** The guides' sums, read once: the files do not change under a running hub. A file it cannot read is not kept. */
const guideSums = new Map<keyof typeof HUB_GUIDE_FILES, string>();
function guideSum(which: keyof typeof HUB_GUIDE_FILES): string | null {
  let sum = guideSums.get(which);
  if (sum === undefined) {
    try {
      // As `team upload|finish --guide` prints it: the file read as UTF-8 and written out again.
      sum = sha256(readFileSync(HUB_GUIDE_FILES[which], "utf8"));
    } catch {
      return null;
    }
    guideSums.set(which, sum);
  }
  return sum;
}

/**
 * `GET /mac-files.sha256?name=<name>&launchctl=<launchctl>` (mac-upload-starts-kit-plan F2 (b), T7): the sha256 of each
 * file the start script at login may put on a Mac with these names, as this hub's install line and its Office image
 * write them, one `<sha256>  <file>` line each (mac-command, start-script, guide-upload, guide-finish). The start
 * script writes one only when the Office image gave exactly that. Null for names no install line writes. A guide this
 * hub cannot read has no line, so that the Mac keeps its own.
 */
export function macFileSums(o: { hub: string; name: string; launchctl: string }): string | null {
  if (!HUB.test(o.hub) || !NAME.test(o.name) || !LAUNCHCTL.test(o.launchctl)) return null;
  const sums: [string, string | null][] = [
    ["mac-command", sha256(macCommandFile(o))],
    ["start-script", sha256(startScriptFile(o))],
    ["guide-upload", guideSum("upload")],
    ["guide-finish", guideSum("finish")],
  ];
  return sums.flatMap(([file, sum]) => (sum === null ? [] : [`${sum}  ${file}\n`])).join("");
}

/** Shell text for inside the install line's main: each line that has any, two spaces in. */
const indent = (text: string): string => text.replace(/^(?=.)/gm, "  ");

// POSIX sh. A person runs it as `curl -fsSL '<hub>/install.sh' | sh`, so the script is the shell's standard input:
// everything is one function called on the last line (a download that stops early defines nothing runnable), and every
// command that could read input gets /dev/null, a file or the terminal instead of the script. It never asks for
// administrator rights.
//
// docs/stories/office-in-container.md (E1, T4): the Mac gets Colima and docker only. Office, claude, git and gh run in
// the Office image on the Office's own Colima VM, with everything of the member's in one data volume (D5).
const SCRIPT = `#!/bin/sh
# Installs the Pazmo team Office on an Apple Silicon Mac and connects it to the team hub.
#   curl -fsSL '@HUB@/install.sh' | sh
# It needs no administrator rights. Everything is inside main, which is called on the last line.
set -eu

main() {
  HUB='@HUB@'
  # The Office image of the commit this hub runs (empty: the hub names none).
  COMMIT='@COMMIT@'
  IMAGE='@IMAGE@'
  RERUN="curl -fsSL '$HUB/install.sh' | sh"
  BREW="\${PAZMO_BREW_PREFIX:-/opt/homebrew}"

  # QA only (docs/stories/office-in-container.decisions.md D21). The PAZMO_QA_ settings run this line against a QA hub
  # on a Mac that has an Office of its own, without reaching it. A person never sets one. Each refuses a value it cannot
  # use before anything changes, and so does a PAZMO_QA_ name that is none of them. The ones the Office reads go into
  # its container (QA_ENV); the Office hands them on to the containers it starts.
  qa_refuse() {
    echo "$1 cannot be used: $2" >&2
    exit 1
  }
  # Whether $2 is not empty and made only of the characters $1 lists (spelt out: a range would follow the locale).
  qa_chars() {
    case "$2" in "" | *[!$1]*) return 1 ;; esac
  }
  LOWER=abcdefghijklmnopqrstuvwxyz
  DIGITS=0123456789
  for V in $(env | sed -n 's/^\\(PAZMO_QA_[A-Za-z0-9_]*\\)=.*/\\1/p'); do
    case "$V" in
      PAZMO_QA_NAME | PAZMO_QA_LAUNCHCTL | PAZMO_QA_IMAGE_REPOSITORY | PAZMO_QA_UPDATE_RETRY_SECONDS | \\
        PAZMO_QA_CLAUDE_TOKEN_FILE | PAZMO_QA_GH_TOKEN_FILE | PAZMO_QA_NO_COMPANY_CA | PAZMO_QA_FAILING_CLAUDE | \\
        PAZMO_QA_ENGINEER_MS) ;;
      *) qa_refuse "$V" "it is no setting of this install line" ;;
    esac
  done
  QA_ENV=""
  # PAZMO_QA_LAUNCHCTL: an executable that stands in for launchctl (absolute path), so that no launchd job of this user
  # is enabled, looked at or booted out.
  LAUNCHCTL=launchctl
  if [ -n "\${PAZMO_QA_LAUNCHCTL:-}" ]; then
    case "$PAZMO_QA_LAUNCHCTL" in /*) ;; *) qa_refuse PAZMO_QA_LAUNCHCTL "it is an absolute path" ;; esac
    if ! qa_chars "$LOWER$DIGITS"'ABCDEFGHIJKLMNOPQRSTUVWXYZ._/-' "$PAZMO_QA_LAUNCHCTL" || [ ! -f "$PAZMO_QA_LAUNCHCTL" ] ||
      [ ! -x "$PAZMO_QA_LAUNCHCTL" ]; then
      qa_refuse PAZMO_QA_LAUNCHCTL "it is an executable file whose path has only letters, digits, ., _, / and -"
    fi
    LAUNCHCTL="$PAZMO_QA_LAUNCHCTL"
  fi
  # PAZMO_QA_NAME: the Office VM (Colima profile), container, data volume and LaunchAgent label under a QA name, never
  # pazmo-office. It needs a HOME that is not this user's own (everything this line writes under HOME lands there) and
  # PAZMO_QA_LAUNCHCTL.
  NAME=pazmo-office
  AGENT_LABEL=com.pazmo.office.container
  if [ -n "\${PAZMO_QA_NAME:-}" ]; then
    case "$PAZMO_QA_NAME" in
      pazmo-qa) ;;
      pazmo-qa-*)
        S="\${PAZMO_QA_NAME#pazmo-qa-}"
        if ! qa_chars "$LOWER$DIGITS" "$S" || [ "\${#S}" -gt 12 ]; then
          qa_refuse PAZMO_QA_NAME "it is pazmo-qa or pazmo-qa-<1 to 12 lowercase letters or digits>"
        fi ;;
      *) qa_refuse PAZMO_QA_NAME "it is pazmo-qa or pazmo-qa-<1 to 12 lowercase letters or digits>" ;;
    esac
    if [ "$LAUNCHCTL" = launchctl ]; then qa_refuse PAZMO_QA_NAME "it needs PAZMO_QA_LAUNCHCTL too"; fi
    ACCOUNT_HOME="$(dscl . -read "/Users/$(id -un </dev/null)" NFSHomeDirectory 2>/dev/null </dev/null | sed -n 's/^NFSHomeDirectory: //p')"
    if [ -z "$ACCOUNT_HOME" ] || [ "$(cd "$HOME" 2>/dev/null && pwd -P)" = "$(cd "$ACCOUNT_HOME" 2>/dev/null && pwd -P)" ]; then
      qa_refuse PAZMO_QA_NAME "it needs a HOME other than this user's own"
    fi
    NAME="$PAZMO_QA_NAME"
    AGENT_LABEL="com.$NAME.container"
    QA_ENV="$QA_ENV -e PAZMO_QA_NAME=$NAME"
  fi
  # PAZMO_QA_IMAGE_REPOSITORY: the Office images come from this repository (a QA registry) instead of ghcr.io.
  if [ -n "\${PAZMO_QA_IMAGE_REPOSITORY:-}" ]; then
    if ! qa_chars "$LOWER$DIGITS._/:-" "$PAZMO_QA_IMAGE_REPOSITORY" || ! printf '%s\\n' "$PAZMO_QA_IMAGE_REPOSITORY" |
      LC_ALL=C grep -Eqx '((localhost|[a-z0-9-]+(\\.[a-z0-9-]+)+)(:[0-9]{1,5})?|[a-z0-9-]+:[0-9]{1,5})(/[a-z0-9]+([._-][a-z0-9]+)*)+'; then
      qa_refuse PAZMO_QA_IMAGE_REPOSITORY "it is <registry host[:port]>/<path> in lowercase, without a tag, such as localhost:5000/pazmo-office"
    fi
    if [ -n "$COMMIT" ]; then IMAGE="$PAZMO_QA_IMAGE_REPOSITORY:$COMMIT"; fi
    QA_ENV="$QA_ENV -e PAZMO_QA_IMAGE_REPOSITORY=$PAZMO_QA_IMAGE_REPOSITORY"
  fi
  # PAZMO_QA_UPDATE_RETRY_SECONDS: the Office tries a change to the hub's version again after this many seconds.
  if [ -n "\${PAZMO_QA_UPDATE_RETRY_SECONDS:-}" ]; then
    case "$PAZMO_QA_UPDATE_RETRY_SECONDS" in
      [123456789][0123456789] | [123456789][0123456789][0123456789] | [123456789][0123456789][0123456789][0123456789]) ;;
      *) qa_refuse PAZMO_QA_UPDATE_RETRY_SECONDS "it is a whole number of seconds from 10 to 3600" ;;
    esac
    if [ "$PAZMO_QA_UPDATE_RETRY_SECONDS" -gt 3600 ]; then
      qa_refuse PAZMO_QA_UPDATE_RETRY_SECONDS "it is a whole number of seconds from 10 to 3600"
    fi
    QA_ENV="$QA_ENV -e PAZMO_QA_UPDATE_RETRY_SECONDS=$PAZMO_QA_UPDATE_RETRY_SECONDS"
  fi
  # PAZMO_QA_CLAUDE_TOKEN_FILE and PAZMO_QA_GH_TOKEN_FILE: Claude 로그인 and GitHub 로그인 take the token in this file
  # instead of the browser. It goes to the Office container on standard input, never in an argument.
  qa_token_file() {
    if [ -n "$2" ] && { [ ! -f "$2" ] || [ ! -r "$2" ]; }; then qa_refuse "$1" "it is a file this user can read"; fi
  }
  QA_CLAUDE_TOKEN_FILE="\${PAZMO_QA_CLAUDE_TOKEN_FILE:-}"
  qa_token_file PAZMO_QA_CLAUDE_TOKEN_FILE "$QA_CLAUDE_TOKEN_FILE"
  QA_GH_TOKEN_FILE="\${PAZMO_QA_GH_TOKEN_FILE:-}"
  qa_token_file PAZMO_QA_GH_TOKEN_FILE "$QA_GH_TOKEN_FILE"
  qa_flag() {
    case "$2" in "" | 1) ;; *) qa_refuse "$1" "it is 1 or not set" ;; esac
  }
  # PAZMO_QA_NO_COMPANY_CA=1: no company certificate goes to the Office, as on a Mac whose keychain has none (E5).
  QA_NO_COMPANY_CA="\${PAZMO_QA_NO_COMPANY_CA:-}"
  qa_flag PAZMO_QA_NO_COMPANY_CA "$QA_NO_COMPANY_CA"
  # PAZMO_QA_FAILING_CLAUDE=1: the Office's claude runs of a role are a stand-in that fails on purpose (E7).
  qa_flag PAZMO_QA_FAILING_CLAUDE "\${PAZMO_QA_FAILING_CLAUDE:-}"
  if [ -n "\${PAZMO_QA_FAILING_CLAUDE:-}" ]; then QA_ENV="$QA_ENV -e PAZMO_QA_FAILING_CLAUDE=1"; fi
  # PAZMO_QA_ENGINEER_MS: the time limit of one Engineer run of a Task, so that a run over it shows sooner.
  if [ -n "\${PAZMO_QA_ENGINEER_MS:-}" ]; then
    case "$PAZMO_QA_ENGINEER_MS" in
      [123456789][0123456789][0123456789][0123456789][0123456789] | \\
        [123456789][0123456789][0123456789][0123456789][0123456789][0123456789]) ;;
      *) qa_refuse PAZMO_QA_ENGINEER_MS "it is a whole number of milliseconds from 10000 to 600000" ;;
    esac
    if [ "$PAZMO_QA_ENGINEER_MS" -gt 600000 ]; then
      qa_refuse PAZMO_QA_ENGINEER_MS "it is a whole number of milliseconds from 10000 to 600000"
    fi
    QA_ENV="$QA_ENV -e PAZMO_QA_ENGINEER_MS=$PAZMO_QA_ENGINEER_MS"
  fi

  # The Office's own VM, container and data volume. Its docker reads a configuration of its own, never ~/.docker (E8).
  PROFILE="$NAME"
  CONTAINER="$NAME"
  VOLUME="$NAME-data"
  COLIMA_HOME="$HOME/.colima"
  DOCKER_CONFIG="$HOME/.pazmo/docker"
  export COLIMA_HOME DOCKER_CONFIG
  unset DOCKER_HOST DOCKER_CONTEXT DOCKER_TLS_VERIFY DOCKER_CERT_PATH
  SOCKET="unix://$COLIMA_HOME/$PROFILE/docker.sock"
  CA="$HOME/.pazmo/company-ca.pem"
  # What starts them again at login (E6).
  AGENT="$HOME/Library/LaunchAgents/$AGENT_LABEL.plist"
  START="$HOME/.pazmo/office-start.sh"
  # The Mac's own command for this Office: disconnect, and remove it to roll back (T8).
  MAC_COMMAND="$HOME/.pazmo/bin/pazmo-office"
  # Dialogs read the terminal, because standard input is this script. With no terminal they read nothing.
  TTY=/dev/tty
  (exec </dev/tty) 2>/dev/null || TTY=/dev/null
  # A dialog in the container gets a terminal only when there is one to give.
  TERMINAL=-i
  if [ "$TTY" = /dev/tty ]; then TERMINAL=-it; fi

  # The record of this run, for Claude Code's pazmo-office plugin (claude-plugin-installs-office D4, D7), which opens this
  # line in a Terminal window and cannot read that window: ~/.pazmo/install-status, written whole at each change (a new
  # file put in its place, readable by this user only). Its lines are hub=<this hub>, time=<UTC>, state=running, done or
  # stopped, step=<the step it is on or stopped at; empty before the first step and once done>, passed=<a step passed>
  # for each in order, and for a stop reason=<why> and fix=<how to fix it; may be empty>. Every value is this line's own
  # words: nothing a program printed goes in, for a login code, a token or the address that allows this Mac could be in
  # it. Writing it prints nothing, and a record it cannot write changes nothing of the install.
  STATUS="$HOME/.pazmo/install-status"
  NL='
'
  REC_STATE=""
  REC_STEP=""
  REC_PASSED=""
  WHY=""
  FIX=""
  # How to fix a stop when this line knows nothing more: the Terminal window shows what the program said.
  SEE_WINDOW="터미널 창에 남은 메시지를 확인하세요."

  # Why the step under way would stop and how to fix it, for the record: set before each part of a step that can fail.
  why() {
    WHY="$1"
    FIX="$2"
  }

  one_line() {
    printf '%s' "$1" | tr '\\r\\n' '  '
  }

  # The record with the state $1 (running, done or stopped: a stop's why and fix are WHY and FIX).
  install_status() {
    REC_STATE="$1"
    if mkdir -p "$HOME/.pazmo" 2>/dev/null </dev/null &&
      (
        umask 077
        {
          echo "hub=$HUB"
          echo "time=$(date -u +%Y-%m-%dT%H:%M:%SZ </dev/null)"
          echo "state=$REC_STATE"
          echo "step=$REC_STEP"
          printf '%s' "$REC_PASSED"
          if [ "$REC_STATE" = stopped ]; then
            echo "reason=$(one_line "$WHY")"
            echo "fix=$(one_line "$FIX")"
          fi
        } >"$STATUS.$$.tmp"
      ) 2>/dev/null </dev/null && mv -f "$STATUS.$$.tmp" "$STATUS" 2>/dev/null </dev/null; then
      return 0
    fi
    rm -f "$STATUS.$$.tmp" 2>/dev/null </dev/null || :
  }

  # A run that ends while the record still says running (the Terminal window closed, the run cut off, a command that
  # stopped the script outside a step) is recorded as stopped where it was. It changes neither the output nor the exit code.
  install_status_at_exit() {
    if [ "$REC_STATE" = running ]; then
      why "설치가 끝나기 전에 멈췄습니다. 설치 창이 닫혔거나 예상하지 못한 오류가 났습니다." "터미널 창이 남아 있으면 그 메시지를 확인하세요."
      install_status stopped
    fi
  }

  # One named step. When it fails, say which step and how to start over, and stop.
  run_step() {
    STEP="$1"
    shift
    REC_STEP="$STEP"
    install_status running
    echo "==> $STEP"
    if ! "$@"; then
      if [ -z "$WHY" ]; then why "$STEP 단계를 마치지 못했습니다." "$SEE_WINDOW"; fi
      install_status stopped
      echo "" >&2
      echo "[$STEP] 단계에서 멈췄습니다. 위의 메시지를 확인한 뒤 아래 명령으로 다시 실행하세요." >&2
      echo "  $RERUN" >&2
      exit 1
    fi
    REC_PASSED="\${REC_PASSED}passed=$STEP$NL"
    why "" ""
  }

  # The Office VM's docker.
  office_docker() {
    "$BREW/bin/docker" --host "$SOCKET" "$@"
  }

  # A command in the Office VM, from / (the VM has no folder of this Mac to start in).
  in_vm() {
    (cd / && "$BREW/bin/colima" ssh --profile "$PROFILE" -- "$@")
  }

  # Chained with && on purpose: inside run_step the shell ignores set -e.
  start_vm() {
    why "Office VM을 켜지 못했습니다." "$SEE_WINDOW"
    "$BREW/bin/colima" start "$PROFILE" --vm-type vz --cpu 2 --memory 4 --disk 20 --mount none --activate=false \\
      --ssh-config=false --ssh-agent=false --port-forwarder none </dev/null
  }

  # The company certificates an administrator or MDM put in this Mac's System keychain (D1), read again on every run.
  # None is no error: a network that inspects no TLS needs none.
  read_company_ca() {
    why "이 Mac의 회사 인증서를 ~/.pazmo/company-ca.pem에 읽어 두지 못했습니다." "$SEE_WINDOW"
    mkdir -p "$HOME/.pazmo" || return 1
    # QA only (D21): PAZMO_QA_NO_COMPANY_CA hands none on.
    if [ -n "$QA_NO_COMPANY_CA" ]; then : >"$CA"; return; fi
    security find-certificate -a -p /Library/Keychains/System.keychain >"$CA" 2>/dev/null </dev/null || : >"$CA"
  }

  # The VM's docker trusts them when it pulls the Office image and the sandbox image (D1); none removes them.
  vm_ca() {
    why "회사 인증서를 Office VM에 넣지 못했습니다." "$SEE_WINDOW"
    in_vm sudo sh -c 'set -e; t=$(mktemp); cat >"$t"; for r in ghcr.io docker.io registry-1.docker.io; do d=/etc/docker/certs.d/$r; if [ -s "$t" ]; then mkdir -p "$d"; install -m 0644 "$t" "$d/ca.crt"; else rm -f "$d/ca.crt"; fi; done; rm -f "$t"' <"$CA"
  }

  # The image of the hub's commit, pulled when the VM does not have it. Its tag is never replaced (D4) and the image
  # names the commit it was built from (D3): an image under that tag that names another is refused.
  get_image() {
    if ! office_docker image inspect "$IMAGE" >/dev/null 2>&1 </dev/null; then
      why "Office 이미지를 받지 못했습니다." "이 Mac에서 \${IMAGE%%/*}에 닿는지(인터넷, 사내 VPN·프록시) 확인하세요."
      office_docker pull "$IMAGE" </dev/null || return 1
    fi
    why "Office 이미지를 확인하지 못했습니다." "$SEE_WINDOW"
    BUILT="$(office_docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$IMAGE" </dev/null)" || return 1
    if [ "$BUILT" != "$COMMIT" ]; then
      why "Office 이미지가 허브의 Office 버전(\${COMMIT})으로 만든 이미지가 아닙니다." "허브 관리자에게 알리세요."
      echo "Office 이미지가 허브의 Office 버전(\${COMMIT})으로 만든 이미지가 아닙니다." >&2
      return 1
    fi
  }

  # The certificates also go into the Office's data, for claude, git and gh in the container (D1, D5).
  office_data_ca() {
    why "회사 인증서를 Office 데이터에 넣지 못했습니다." "$SEE_WINDOW"
    office_docker volume create "$VOLUME" >/dev/null </dev/null &&
      office_docker run --rm -i -v "$VOLUME:/home/node" "$IMAGE" pazmo-office container ca <"$CA"
  }

  # The Office container on this image: kept when it already runs it. Another version is replaced, but never under a
  # Task (stop --team refuses while one runs); --hold keeps the container from starting its Office again before it stops.
  office_on() {
    NOW="$(office_docker container inspect --format '{{.Config.Image}} {{.State.Running}}' "$CONTAINER" 2>/dev/null </dev/null || true)"
    case "$NOW" in
      "$IMAGE true")
        echo "Office가 이 버전으로 이미 켜져 있습니다."
        return 0 ;;
      *" true")
        if ! office_docker exec "$CONTAINER" pazmo-office stop --team --hold >/dev/null </dev/null; then
          why "Office가 일하는 중이라 새 버전으로 바꾸지 않았습니다." "Office의 일이 끝나기를 기다리세요."
          echo "Office가 일하는 중이라 새 버전으로 바꾸지 않았습니다. 일이 끝난 뒤 설치 명령을 다시 실행하세요." >&2
          return 1
        fi
        why "이전 버전의 Office 컨테이너를 멈추고 지우지 못했습니다." "$SEE_WINDOW"
        office_docker stop "$CONTAINER" >/dev/null </dev/null && office_docker rm "$CONTAINER" >/dev/null </dev/null || return 1 ;;
      ?*)
        why "멈춰 있던 Office 컨테이너를 지우지 못했습니다." "$SEE_WINDOW"
        office_docker rm "$CONTAINER" >/dev/null </dev/null || return 1 ;;
    esac
    # The VM's docker socket for the sandbox of each Task, with its group so the container's user can use it.
    why "Office VM의 docker 소켓을 확인하지 못했습니다." "$SEE_WINDOW"
    GID="$(in_vm stat -c %g /var/run/docker.sock </dev/null)" || return 1
    case "$GID" in
      "" | *[!0-9]*)
        echo "Office VM의 docker 소켓을 확인하지 못했습니다." >&2
        return 1 ;;
    esac
    why "Office 컨테이너를 켜지 못했습니다." "$SEE_WINDOW"
    office_docker run -d --name "$CONTAINER" --init --stop-timeout 30 --log-opt max-size=10m --log-opt max-file=3 \\
      -v "$VOLUME:/home/node" -v /var/run/docker.sock:/run/docker.sock --group-add "$GID" $QA_ENV "$IMAGE" >/dev/null </dev/null
  }

  # At every login of this user, launchd runs a small script that starts the Office VM and the Office container again
  # (E6, T7), then puts what that Office has for this Mac in place (mac-upload-starts-kit-plan S5, E9). The Mac has no
  # node, so the script is sh. The LaunchAgent is the container Office's own, never the earlier Office's
  # com.pazmo.office (that one is what E4 moves away). It is not loaded now: the Office is on already, and launchd
  # reads it at the next login. Its own process group is left running, as the VM must be.
  autostart() {
    why "로그인할 때 Office를 켜는 자동 실행을 두지 못했습니다." "$SEE_WINDOW"
    mkdir -p "$HOME/.pazmo" "$HOME/Library/LaunchAgents" || return 1
    T="$START.$$.tmp"
    # The names are this line's (QA's under PAZMO_QA_NAME and PAZMO_QA_LAUNCHCTL, D21), and so is the hub the script asks
    # what its files are (mac-upload-starts-kit-plan T7).
    sed -e "s|__NAME__|$NAME|g" -e "s|__AGENT_LABEL__|$AGENT_LABEL|g" -e "s|__LAUNCHCTL__|$LAUNCHCTL|g" -e "s|__HUB__|$HUB|g" >"$T" <<'START_EOF'
${START_SCRIPT}START_EOF
    chmod 0755 "$T" && mv -f "$T" "$START" || { rm -f "$T"; return 1; }
    X="$(printf '%s\\n' "$START" | sed -e 's/&/\\&amp;/g' -e 's/</\\&lt;/g' -e 's/>/\\&gt;/g')"
    T="$AGENT.$$.tmp"
    cat >"$T" <<PLIST_EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>$AGENT_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/sh</string>
    <string>$X</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <false/>
  <key>AbandonProcessGroup</key>
  <true/>
</dict>
</plist>
PLIST_EOF
    chmod 0644 "$T" && mv -f "$T" "$AGENT" || { rm -f "$T"; return 1; }
    # A label left disabled would not load at the next login; enabling one that is not is no change.
    "$LAUNCHCTL" enable "gui/$(id -u </dev/null)/$AGENT_LABEL" >/dev/null 2>&1 </dev/null || :
    echo "이 Mac에 로그인할 때마다 Office가 저절로 켜집니다."
  }

  # This Mac has no Office of its own, nor node: what a person runs here to disconnect the Office or remove it is a sh
  # script (docs/stories/office-in-container.md, T8, Personal data, Operability). Both stop the Office the way the
  # install line does (a Task under way refuses it, and nothing changes), stop its starting at login, take the member's
  # claude and GitHub logins, the tracker token and the commit author (D29, H8) out of its data and remove the Office container. disconnect also ends this Mac's hub
  # connection; uninstall keeps it, for the Office an earlier hub's install line set up (roll back). The Office VM, the
  # data volume (the clones) and the image stay: the earlier Office runs its sandboxes on the same VM. Written first,
  # so that an install that stops half way can be undone.
  mac_command() {
    why "Mac 명령 ~/.pazmo/bin/pazmo-office를 두지 못했습니다." "$SEE_WINDOW"
    mkdir -p "$HOME/.pazmo/bin" || return 1
    T="$MAC_COMMAND.$$.tmp"
    # The names are this line's (QA's under PAZMO_QA_NAME and PAZMO_QA_LAUNCHCTL, D21).
    sed -e "s|__NAME__|$NAME|g" -e "s|__AGENT_LABEL__|$AGENT_LABEL|g" -e "s|__LAUNCHCTL__|$LAUNCHCTL|g" >"$T" <<'COMMAND_EOF'
${MAC_COMMAND}COMMAND_EOF
    chmod 0755 "$T" && mv -f "$T" "$MAC_COMMAND" || { rm -f "$T"; return 1; }
  }

  prepare_office() {
    mac_command && start_vm && read_company_ca && vm_ca && get_image && office_data_ca && office_on && autostart
  }

  # An Office the earlier install line set up on this Mac (E4, T5) runs on the Mac itself, from its own code with
  # Homebrew's node, and its LaunchAgent starts it at login. The LaunchAgent names the node, the code and the data folder
  # it runs (src/team/launch-agent.ts writes one <string> per line); without one, they are where that install line put
  # them. Its Mac connection moves to the container, so the hub keeps this Mac; the rest of its data stays where it is.
  OLD_AGENT="$HOME/Library/LaunchAgents/com.pazmo.office.plist"
  OLD_JOB="gui/$(id -u </dev/null)/com.pazmo.office"
  OLD_NODE="$BREW/opt/node@24/bin/node"
  OLD_CLI="$HOME/.pazmo/office/bin/pazmo-office.mjs"
  OLD_DATA="\${XDG_DATA_HOME:-$HOME/.local/share}/pazmo-agent-office"

  # Argument $1 (from 1) of the earlier Office's LaunchAgent, XML entities undone.
  old_agent_arg() {
    sed -n '/<key>ProgramArguments<\\/key>/,/<\\/array>/s/^[[:space:]]*<string>\\(.*\\)<\\/string>[[:space:]]*$/\\1/p' "$OLD_AGENT" 2>/dev/null </dev/null |
      sed -n "$1p" | sed -e 's/&lt;/</g' -e 's/&gt;/>/g' -e 's/&quot;/"/g' -e "s/&apos;/'/g" -e 's/&amp;/\\&/g'
  }

  old_agent_loaded() {
    "$LAUNCHCTL" print "$OLD_JOB" >/dev/null 2>&1 </dev/null
  }

  # Whether the earlier Office is on (or starting, or not answering): anything but stopped.
  old_office_on() {
    [ -x "$OLD_NODE" ] && [ -f "$OLD_CLI" ] || return 1
    case "$("$OLD_NODE" "$OLD_CLI" status --team --data-dir "$OLD_DATA" 2>/dev/null </dev/null || :)" in
      *'"status":"stopped"'*) return 1 ;;
      *'"status":'*) return 0 ;;
    esac
    return 1
  }

  # The earlier Office stopped. A Task under way refuses it: then nothing has changed, and the install ends here.
  stop_old_office() {
    [ -x "$OLD_NODE" ] && [ -f "$OLD_CLI" ] || return 0
    if ! OUT="$("$OLD_NODE" "$OLD_CLI" stop --team --data-dir "$OLD_DATA" 2>&1 >/dev/null </dev/null)"; then
      case "$OUT" in
        *'"code":"TASK_ACTIVE"'*)
          why "옛 Office가 일하는 중이라 옮기지 않았습니다." "옛 Office의 일이 끝나기를 기다리세요."
          install_status stopped
          echo "옛 Office가 일하는 중이라 옮기지 않았습니다. 일이 끝난 뒤 설치 한 줄을 다시 실행하세요." >&2
          echo "  $RERUN" >&2
          exit 1 ;;
      esac
      # What the earlier Office said stays in the window only.
      why "옛 Office를 멈추지 못했습니다." "$SEE_WINDOW"
      echo "옛 Office를 멈추지 못했습니다: $OUT" >&2
      return 1
    fi
  }

  # Its LaunchAgent unloaded and deleted. One launchd still holds after three looks would start the earlier Office again
  # beside the container, so the install stops there.
  drop_old_agent() {
    "$LAUNCHCTL" bootout "$OLD_JOB" >/dev/null 2>&1 </dev/null || :
    why "옛 Office의 자동 실행 파일 ~/Library/LaunchAgents/com.pazmo.office.plist를 지우지 못했습니다." "$SEE_WINDOW"
    rm -f "$OLD_AGENT" || return 1
    for LOOK in 1 2 3; do
      old_agent_loaded || return 0
      sleep 1 </dev/null
    done
    why "옛 Office를 로그인할 때 켜던 자동 실행을 launchd가 아직 붙들고 있습니다." "로그아웃했다가 다시 로그인하세요."
    echo "옛 Office를 로그인할 때 켜던 자동 실행을 launchd가 아직 붙들고 있습니다. 로그아웃했다가 다시 로그인한 뒤 설치 명령을 다시 실행하세요." >&2
    return 1
  }

  # Stopped again after the LaunchAgent went: its interval may have started the earlier Office in between.
  move_old_office() {
    stop_old_office && drop_old_agent && stop_old_office &&
      echo "옛 Office를 멈추고 로그인할 때 자동 실행을 지웠습니다. 이 Mac의 허브 연결은 Office 컨테이너가 이어받고, 담당 repo는 컨테이너에 새로 받습니다."
  }

  # The earlier Office's Mac connection, when there is one, goes into the container first (E4): GitHub 로그인 then
  # knows this member's repos, and mac connect keeps the same Mac ("이미 이 허브에 연결된 Mac입니다") instead of pairing
  # again.
  old_link() {
    if [ -f "$OLD_LINK" ] && [ -r "$OLD_LINK" ]; then
      why "옛 Office의 Mac 연결을 Office 컨테이너로 옮기지 못했습니다." "$SEE_WINDOW"
      office_docker exec -i "$CONTAINER" pazmo-office container mac-link --hub "$HUB" <"$OLD_LINK" >/dev/null || return 1
    fi
  }

  # gh in the container, logged in to the Git hosts of the repos this member owns on the hub (H2, D25), never another
  # member's. On a Mac not connected yet the hub cannot say whose they are: mac connect logs in to them right after
  # pairing. gh keeps its token in the data volume.
  github_login() {
    old_link || return 1
    why "GitHub 로그인을 마치지 못했습니다." "$SEE_WINDOW"
    if [ -n "$QA_GH_TOKEN_FILE" ]; then
      # QA only (D21): the token of PAZMO_QA_GH_TOKEN_FILE, on standard input, in place of the browser code.
      office_docker exec -i -e PAZMO_QA_TOKEN_STDIN=1 "$CONTAINER" pazmo-office container gh-login --hub "$HUB" <"$QA_GH_TOKEN_FILE"
    else
      office_docker exec $TERMINAL "$CONTAINER" pazmo-office container gh-login --hub "$HUB" <"$TTY"
    fi
  }

  # The member's own claude token, made in the container through the browser and kept only in the data volume (H1).
  claude_login() {
    why "Claude 로그인을 마치지 못했습니다." "$SEE_WINDOW"
    if [ -n "$QA_CLAUDE_TOKEN_FILE" ]; then
      # QA only (D21): the token of PAZMO_QA_CLAUDE_TOKEN_FILE, on standard input, in place of the browser.
      office_docker exec -i -e PAZMO_QA_TOKEN_STDIN=1 "$CONTAINER" pazmo-office container claude-login <"$QA_CLAUDE_TOKEN_FILE"
    else
      office_docker exec $TERMINAL "$CONTAINER" pazmo-office container claude-login <"$TTY"
    fi
  }

  # mac connect clones the member's repos in the container, logging in to a Git host of theirs gh is not logged in to
  # (D25: on a Mac paired just now, GitHub 로그인 could not know them).
  connect_mac() {
    why "이 Mac을 허브에 연결하지 못했습니다." "$SEE_WINDOW"
    if [ -n "$QA_GH_TOKEN_FILE" ]; then
      # QA only (D21): that login takes the token of PAZMO_QA_GH_TOKEN_FILE, as GitHub 로그인 does.
      office_docker exec -i -e PAZMO_QA_TOKEN_STDIN=1 "$CONTAINER" pazmo-office mac connect --hub "$HUB" --name "\${MAC_NAME:-Mac}" <"$QA_GH_TOKEN_FILE" || return 1
    else
      office_docker exec $TERMINAL "$CONTAINER" pazmo-office mac connect --hub "$HUB" --name "\${MAC_NAME:-Mac}" <"$TTY" || return 1
    fi
    why "Office의 커밋 작성자(git 이름과 이메일)를 넣지 못했습니다." "$SEE_WINDOW"
    git_author || return 1
    hub_guides
  }

  # One value of this Mac's own git configuration, read as the Office's git read it when the Office ran on the Mac
  # (outside any repo); nothing when it has none.
  mac_git_config() {
    (cd / && "$MAC_GIT" config --get "$1" 2>/dev/null </dev/null) || :
  }

  # The same as it is in a repo of the GitHub address $1 (a host, or a host/owner), so with the conditional settings the
  # person has for that address: git is told of an origin there, in each form a clone's may have. No repo is made and
  # nothing on this Mac is written. One line, whatever the value holds.
  mac_git_config_at() {
    case "$1" in
      */*) AT="$1/office.git" ;;
      *) AT="$1/pazmo/office.git" ;;
    esac
    (cd / && "$MAC_GIT" -c "remote.origin.url=https://$AT" -c "remote.scp.url=git@\${AT%%/*}:\${AT#*/}" \\
      -c "remote.ssh.url=ssh://git@$AT" config --get "$2" 2>/dev/null </dev/null) | tr '\\n' ' ' || :
  }

  # The commit author of the Office's git in the data volume (D29): this Mac's own git name and email, the ones the
  # person's commits carried when the Office ran on the Mac, copied again on every run (a move from the earlier Office
  # too). Each value is an argument of its own to git config in the container, never read by a shell, and is never
  # printed. What the Mac's git lacks, or a Mac without git, the Office takes from the gh account (container
  # git-identity), and that says so.
  # Beside that one author, the one the Mac's git gives at each GitHub address of the member's repos
  # (office-commits-per-github-account): the Office commits in a repo as the person would there themselves. They go in
  # on standard input, and last. ALL_AT: every address has a whole author of its own, so nothing is lacking.
  git_author() {
    MAC_GIT="$(command -v git 2>/dev/null </dev/null || :)"
    # Without the command line developer tools, /usr/bin/git only offers to install them: no git then.
    case "$MAC_GIT" in
      /usr/bin/git) xcode-select -p >/dev/null 2>&1 </dev/null || MAC_GIT="" ;;
      /*) ;;
      *) MAC_GIT="" ;;
    esac
    AUTHOR_NAME=""
    AUTHOR_EMAIL=""
    if [ -n "$MAC_GIT" ]; then
      AUTHOR_NAME="$(mac_git_config user.name)"
      AUTHOR_EMAIL="$(mac_git_config user.email)"
    fi
    AUTHORS_AT=""
    ALL_AT=""
    if [ -n "$MAC_GIT" ]; then
      ADDRESSES="$(office_docker exec "$CONTAINER" pazmo-office container git-addresses </dev/null)" || return 1
      if [ -n "$ADDRESSES" ]; then ALL_AT=1; fi
      for ADDRESS in $ADDRESSES; do
        NAME_AT="$(mac_git_config_at "$ADDRESS" user.name)"
        EMAIL_AT="$(mac_git_config_at "$ADDRESS" user.email)"
        if [ -z "$NAME_AT" ] || [ -z "$EMAIL_AT" ]; then ALL_AT=""; fi
        AUTHORS_AT="$AUTHORS_AT$ADDRESS$NL$NAME_AT$NL$EMAIL_AT$NL"
      done
    fi
    if [ -n "$AUTHOR_NAME" ]; then
      office_docker exec "$CONTAINER" git config --global -- user.name "$AUTHOR_NAME" </dev/null || return 1
    fi
    if [ -n "$AUTHOR_EMAIL" ]; then
      office_docker exec "$CONTAINER" git config --global -- user.email "$AUTHOR_EMAIL" </dev/null || return 1
    fi
    if [ -z "$ALL_AT" ] && { [ -z "$AUTHOR_NAME" ] || [ -z "$AUTHOR_EMAIL" ]; }; then
      office_docker exec "$CONTAINER" pazmo-office container git-identity >/dev/null </dev/null || return 1
      COPIED=""
    else
      COPIED=1
    fi
    # A Mac without git leaves the ones an earlier run put there, as it leaves the one author.
    if [ -n "$MAC_GIT" ]; then
      printf '%s' "$AUTHORS_AT" | office_docker exec -i "$CONTAINER" pazmo-office container git-authors >/dev/null || return 1
    fi
    if [ -n "$COPIED" ]; then echo "Office의 커밋 작성자로 이 Mac의 git 이름과 이메일을 넣었습니다"; fi
  }

  # The claude guides go in as the Office image prints them: the person runs this line, on the image it just checked.
  # The start script at login puts one only when the hub vouches for it (mac-upload-starts-kit-plan F2 (b)).
  vet_file() {
    return 0
  }

  # The Mac connection stands whatever happens to the guides: each says how it went.
  hub_guides() {
    hub_guide upload
    say_guide upload $?
    hub_guide finish
    say_guide finish $?
  }

${indent(GUIDES)}
  # The install is done and its record says so: now the Mac's command asks once whether to turn 작업 기록 on, when there is
  # something to ask (easy-tracker-setup E3, E4, E8). Without a terminal nothing is asked. No answer makes the install a
  # failure: Ctrl-C reaches this line's shell too, which only waits (the command starts with the signals as they were).
  tracker_question() {
    if [ "$TTY" != /dev/tty ]; then return 0; fi
    trap : INT QUIT
    "$MAC_COMMAND" tracker on --after-install <"$TTY" 2>"$TTY" || :
  }

  # Colima and docker, only the missing ones.
  install_tools() {
    if [ -z "$MISSING" ]; then
      echo "필요한 프로그램이 이미 설치되어 있습니다."
      return 0
    fi
    why "Homebrew로 필요한 프로그램(\${MISSING# })을 설치하지 못했습니다." "$SEE_WINDOW"
    $NATIVE "$BREW/bin/brew" install $MISSING </dev/null
  }

  # From here on the record says how this run goes (D4), also when it stops before the first step.
  install_status running
  trap install_status_at_exit EXIT

  echo "Pazmo Office를 설치하고 이 Mac을 팀 허브에 연결합니다. 몇 분 걸릴 수 있습니다."

  OS="$(uname -s)"
  ARCH="$(uname -m)"
  # A terminal under Rosetta says x86_64 on an Apple Silicon Mac, whose hardware still answers 1 here (an Intel Mac answers
  # 0 or nothing). Homebrew refuses to install into /opt/homebrew from such a shell, so every brew then runs as arm64.
  NATIVE=""
  if [ "$OS" = Darwin ] && [ "$ARCH" = x86_64 ] && [ "$(sysctl -n hw.optional.arm64 2>/dev/null)" = 1 ]; then
    ARCH=arm64
    NATIVE="arch -arm64"
  fi
  if [ "$OS" != Darwin ] || [ "$ARCH" != arm64 ]; then
    why "Apple Silicon Mac에서만 설치할 수 있습니다. (이 컴퓨터: $OS $ARCH)" ""
    install_status stopped
    echo "Apple Silicon Mac에서만 설치할 수 있습니다. (이 컴퓨터: $OS $ARCH)" >&2
    exit 1
  fi

  if [ -z "$IMAGE" ]; then
    why "이 허브는 Office 버전을 알리지 않아 Office를 설치할 수 없습니다." "허브 관리자에게 알리세요."
    install_status stopped
    echo "이 허브는 Office 버전을 알리지 않아 Office를 설치할 수 없습니다. 허브 관리자에게 알리세요." >&2
    exit 1
  fi

  if [ ! -x "$BREW/bin/brew" ]; then
    BREW_INSTALL='/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"'
    # Under Rosetta the plain installer would put Intel Homebrew in /usr/local, and the next run would still find none here.
    if [ -n "$NATIVE" ]; then BREW_INSTALL="arch -arm64 $BREW_INSTALL"; fi
    why "Homebrew가 아직 없습니다." "이 명령을 터미널에 붙여넣어 Homebrew를 먼저 설치하세요: $BREW_INSTALL"
    install_status stopped
    echo "Homebrew가 아직 없습니다. 아래 명령을 터미널에 붙여넣어 Homebrew를 먼저 설치하세요." >&2
    echo "  $BREW_INSTALL" >&2
    echo "설치한 뒤 이 명령을 다시 실행하세요." >&2
    echo "  $RERUN" >&2
    exit 1
  fi

  # colima finds lima's limactl and docker here.
  PATH="$BREW/bin:$PATH"
  export PATH
  mkdir -p "$DOCKER_CONFIG"

  if [ -f "$OLD_AGENT" ] && [ "$(old_agent_arg 6)" = --data-dir ]; then
    N="$(old_agent_arg 1)"
    C="$(old_agent_arg 2)"
    D="$(old_agent_arg 7)"
    case "$N:$C:$D" in
      /*:/*:/*) OLD_NODE="$N" OLD_CLI="$C" OLD_DATA="$D" ;;
    esac
  fi
  OLD_LINK="$OLD_DATA/team/mac-link.json"

  # Colima and docker only: node, git, gh and Claude Code are the image's (E1, E8).
  MISSING=""
  for f in colima docker; do
    if ! $NATIVE "$BREW/bin/brew" list --versions "$f" >/dev/null 2>&1 </dev/null; then
      MISSING="$MISSING $f"
    fi
  done
  # The step is named every time, in its place (E1).
  run_step "필요한 프로그램 설치" install_tools

  # Before the container starts: the two Offices never run side by side (they would take the same work).
  if [ -f "$OLD_AGENT" ] || old_agent_loaded || old_office_on; then
    run_step "옛 Office 옮기기" move_old_office
  fi

  run_step "Office 준비" prepare_office

  run_step "Claude 로그인" claude_login

  run_step "GitHub 로그인" github_login

  # The container's own host name is no name for this Mac: the Hub shows the Mac's, as before.
  MAC_NAME="$(hostname 2>/dev/null </dev/null || true)"
  MAC_NAME="\${MAC_NAME%.local}"
  run_step "내 Mac 연결" connect_mac

  REC_STEP=""
  install_status done
  tracker_question
}

main "$@"
`;

/**
 * The installer for one hub. Its values are checked again here, so the script never carries an unvetted one: the
 * hub's origin and the Office commit it runs (none: the script says so and installs nothing). It names no repo or Git
 * host: the Office asks the hub for the member's own once this Mac is connected (D25).
 */
export function installScript(o: { hub: string; officeCommit: string | null }): string {
  if (!HUB.test(o.hub)) fail("ARGUMENT", "The hub origin cannot go into the installer: it must be https://<host>[:<port>] with letters, digits, . and - only.");
  const commit = o.officeCommit !== null && COMMIT.test(o.officeCommit) ? o.officeCommit : "";
  const image = commit ? `${OFFICE_IMAGE_REPOSITORY}:${commit}` : "";
  // Function replacers: a value is never read as a replacement pattern.
  return SCRIPT.replaceAll("@HUB@", () => o.hub)
    .replaceAll("@COMMIT@", () => commit)
    .replaceAll("@IMAGE@", () => image);
}
