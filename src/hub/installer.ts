import { fail } from "../cli/project.ts";
import { OFFICE_IMAGE_REPOSITORY } from "../team/office-image.ts";

/** What a hub's install line installs: the Office image of the commit this hub runs (null: it names none). */
export type InstallerConfig = { officeCommit: string | null };

// Every value below goes into the script inside single quotes, so each must be unable to hold a quote, a space,
// a backslash or any shell syntax. These patterns are the only gate; nothing else in the hub vets them.
// The hub's own origin: https, a plain host name, at most a port. (parsePublicUrl alone lets a quote through a host.)
const HUB = /^https:\/\/[A-Za-z0-9.-]+(:[0-9]{1,5})?$/;
const COMMIT = /^[0-9a-f]{40}$/;
/** A Git host as gh takes it; the hub keeps its repos' remotes as `<host>/<path>` in lower case. */
const GIT_HOST = /^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/;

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
  # The Office image of the commit this hub runs (empty: the hub names none), and the Git hosts of the hub's repos.
  COMMIT='@COMMIT@'
  IMAGE='@IMAGE@'
  GIT_HOSTS='@HOSTS@'
  RERUN="curl -fsSL '$HUB/install.sh' | sh"
  BREW="\${PAZMO_BREW_PREFIX:-/opt/homebrew}"
  # The Office's own VM, container and data volume. Its docker reads a configuration of its own, never ~/.docker (E8).
  PROFILE=pazmo-office
  CONTAINER=pazmo-office
  VOLUME=pazmo-office-data
  COLIMA_HOME="$HOME/.colima"
  DOCKER_CONFIG="$HOME/.pazmo/docker"
  export COLIMA_HOME DOCKER_CONFIG
  unset DOCKER_HOST DOCKER_CONTEXT DOCKER_TLS_VERIFY DOCKER_CERT_PATH
  SOCKET="unix://$COLIMA_HOME/$PROFILE/docker.sock"
  CA="$HOME/.pazmo/company-ca.pem"
  # Dialogs read the terminal, because standard input is this script. With no terminal they read nothing.
  TTY=/dev/tty
  (exec </dev/tty) 2>/dev/null || TTY=/dev/null
  # A dialog in the container gets a terminal only when there is one to give.
  TERMINAL=-i
  if [ "$TTY" = /dev/tty ]; then TERMINAL=-it; fi

  # One named step. When it fails, say which step and how to start over, and stop.
  run_step() {
    STEP="$1"
    shift
    echo "==> $STEP"
    if ! "$@"; then
      echo "" >&2
      echo "[$STEP] 단계에서 멈췄습니다. 위의 메시지를 확인한 뒤 아래 명령으로 다시 실행하세요." >&2
      echo "  $RERUN" >&2
      exit 1
    fi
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
    "$BREW/bin/colima" start "$PROFILE" --vm-type vz --cpu 2 --memory 4 --disk 20 --mount none --activate=false \\
      --ssh-config=false --ssh-agent=false --port-forwarder none </dev/null
  }

  # The company certificates an administrator or MDM put in this Mac's System keychain (D1), read again on every run.
  # None is no error: a network that inspects no TLS needs none.
  read_company_ca() {
    mkdir -p "$HOME/.pazmo" && {
      security find-certificate -a -p /Library/Keychains/System.keychain >"$CA" 2>/dev/null </dev/null || : >"$CA"
    }
  }

  # The VM's docker trusts them when it pulls the Office image and the sandbox image (D1); none removes them.
  vm_ca() {
    in_vm sudo sh -c 'set -e; t=$(mktemp); cat >"$t"; for r in ghcr.io docker.io registry-1.docker.io; do d=/etc/docker/certs.d/$r; if [ -s "$t" ]; then mkdir -p "$d"; install -m 0644 "$t" "$d/ca.crt"; else rm -f "$d/ca.crt"; fi; done; rm -f "$t"' <"$CA"
  }

  # The image of the hub's commit, pulled when the VM does not have it. Its tag is never replaced (D4) and the image
  # names the commit it was built from (D3): an image under that tag that names another is refused.
  get_image() {
    if ! office_docker image inspect "$IMAGE" >/dev/null 2>&1 </dev/null; then
      office_docker pull "$IMAGE" </dev/null || return 1
    fi
    BUILT="$(office_docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$IMAGE" </dev/null)" || return 1
    if [ "$BUILT" != "$COMMIT" ]; then
      echo "Office 이미지가 허브의 Office 버전(\${COMMIT})으로 만든 이미지가 아닙니다." >&2
      return 1
    fi
  }

  # The certificates also go into the Office's data, for claude, git and gh in the container (D1, D5).
  office_data_ca() {
    office_docker volume create "$VOLUME" >/dev/null </dev/null &&
      office_docker run --rm -i -v "$VOLUME:/home/node" "$IMAGE" pazmo-office container ca <"$CA"
  }

  # The Office container on this image: kept when it already runs it. Another version is replaced, but never under a
  # Task (stop --team refuses while one runs).
  office_on() {
    NOW="$(office_docker container inspect --format '{{.Config.Image}} {{.State.Running}}' "$CONTAINER" 2>/dev/null </dev/null || true)"
    case "$NOW" in
      "$IMAGE true")
        echo "Office가 이 버전으로 이미 켜져 있습니다."
        return 0 ;;
      *" true")
        if ! office_docker exec "$CONTAINER" pazmo-office stop --team >/dev/null </dev/null; then
          echo "Office가 일하는 중이라 새 버전으로 바꾸지 않았습니다. 일이 끝난 뒤 설치 명령을 다시 실행하세요." >&2
          return 1
        fi
        office_docker stop "$CONTAINER" >/dev/null </dev/null && office_docker rm "$CONTAINER" >/dev/null </dev/null || return 1 ;;
      ?*)
        office_docker rm "$CONTAINER" >/dev/null </dev/null || return 1 ;;
    esac
    # The VM's docker socket for the sandbox of each Task, with its group so the container's user can use it.
    GID="$(in_vm stat -c %g /var/run/docker.sock </dev/null)" || return 1
    case "$GID" in
      "" | *[!0-9]*)
        echo "Office VM의 docker 소켓을 확인하지 못했습니다." >&2
        return 1 ;;
    esac
    office_docker run -d --name "$CONTAINER" --init --stop-timeout 30 --log-opt max-size=10m --log-opt max-file=3 \\
      -v "$VOLUME:/home/node" -v /var/run/docker.sock:/run/docker.sock --group-add "$GID" "$IMAGE" >/dev/null </dev/null
  }

  prepare_office() {
    start_vm && read_company_ca && vm_ca && get_image && office_data_ca && office_on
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
    launchctl print "$OLD_JOB" >/dev/null 2>&1 </dev/null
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
          echo "옛 Office가 일하는 중이라 옮기지 않았습니다. 일이 끝난 뒤 설치 한 줄을 다시 실행하세요." >&2
          echo "  $RERUN" >&2
          exit 1 ;;
      esac
      echo "옛 Office를 멈추지 못했습니다: $OUT" >&2
      return 1
    fi
  }

  # Its LaunchAgent unloaded and deleted. One launchd still holds after three looks would start the earlier Office again
  # beside the container, so the install stops there.
  drop_old_agent() {
    launchctl bootout "$OLD_JOB" >/dev/null 2>&1 </dev/null || :
    rm -f "$OLD_AGENT" || return 1
    for LOOK in 1 2 3; do
      old_agent_loaded || return 0
      sleep 1 </dev/null
    done
    echo "옛 Office를 로그인할 때 켜던 자동 실행을 launchd가 아직 붙들고 있습니다. 로그아웃했다가 다시 로그인한 뒤 설치 명령을 다시 실행하세요." >&2
    return 1
  }

  # Stopped again after the LaunchAgent went: its interval may have started the earlier Office in between.
  move_old_office() {
    stop_old_office && drop_old_agent && stop_old_office &&
      echo "옛 Office를 멈추고 로그인할 때 자동 실행을 지웠습니다. 이 Mac의 허브 연결은 Office 컨테이너가 이어받고, 담당 repo는 컨테이너에 새로 받습니다."
  }

  # gh in the container, logged in to each Git host of the hub's repos (H2). gh keeps its token in the data volume.
  github_login() {
    for H in $GIT_HOSTS; do
      office_docker exec $TERMINAL "$CONTAINER" pazmo-office container gh-login --host "$H" <"$TTY" || return 1
    done
  }

  # The earlier Office's Mac connection, when there is one, goes first: mac connect then keeps the same Mac ("이미 이
  # 허브에 연결된 Mac입니다") instead of pairing again, and clones the repos in the container.
  connect_mac() {
    if [ -f "$OLD_LINK" ] && [ -r "$OLD_LINK" ]; then
      office_docker exec -i "$CONTAINER" pazmo-office container mac-link --hub "$HUB" <"$OLD_LINK" >/dev/null || return 1
    fi
    office_docker exec $TERMINAL "$CONTAINER" pazmo-office mac connect --hub "$HUB" --name "\${MAC_NAME:-Mac}" <"$TTY"
  }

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
    echo "Apple Silicon Mac에서만 설치할 수 있습니다. (이 컴퓨터: $OS $ARCH)" >&2
    exit 1
  fi

  if [ -z "$IMAGE" ]; then
    echo "이 허브는 Office 버전을 알리지 않아 Office를 설치할 수 없습니다. 허브 관리자에게 알리세요." >&2
    exit 1
  fi

  if [ ! -x "$BREW/bin/brew" ]; then
    echo "Homebrew가 아직 없습니다. 아래 명령을 터미널에 붙여넣어 Homebrew를 먼저 설치하세요." >&2
    # Under Rosetta the plain installer would put Intel Homebrew in /usr/local, and the next run would still find none here.
    if [ -n "$NATIVE" ]; then
      echo '  arch -arm64 /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"' >&2
    else
      echo '  /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"' >&2
    fi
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
  if [ -n "$MISSING" ]; then
    run_step "필요한 프로그램 설치" $NATIVE "$BREW/bin/brew" install $MISSING </dev/null
  else
    echo "필요한 프로그램이 이미 설치되어 있습니다."
  fi

  # Before the container starts: the two Offices never run side by side (they would take the same work).
  if [ -f "$OLD_AGENT" ] || old_agent_loaded || old_office_on; then
    run_step "옛 Office 옮기기" move_old_office
  fi

  run_step "Office 준비" prepare_office

  # The member's own claude token, made in the container through the browser and kept only in the data volume (H1).
  run_step "Claude 로그인" office_docker exec $TERMINAL "$CONTAINER" pazmo-office container claude-login <"$TTY"

  if [ -n "$GIT_HOSTS" ]; then
    run_step "GitHub 로그인" github_login
  else
    echo "==> GitHub 로그인"
    echo "허브에 등록된 레포가 아직 없어 GitHub 로그인은 담당 레포를 받을 때 합니다."
  fi

  # The container's own host name is no name for this Mac: the Hub shows the Mac's, as before.
  MAC_NAME="$(hostname 2>/dev/null </dev/null || true)"
  MAC_NAME="\${MAC_NAME%.local}"
  run_step "내 Mac 연결" connect_mac
}

main "$@"
`;

/**
 * The installer for one hub. Its values are checked again here, so the script never carries an unvetted one: the
 * hub's origin, the Office commit it runs (none: the script says so and installs nothing) and the Git hosts of its
 * repos (one that gh could not take is left out).
 */
export function installScript(o: { hub: string; officeCommit: string | null; gitHosts?: readonly string[] }): string {
  if (!HUB.test(o.hub)) fail("ARGUMENT", "The hub origin cannot go into the installer: it must be https://<host>[:<port>] with letters, digits, . and - only.");
  const commit = o.officeCommit !== null && COMMIT.test(o.officeCommit) ? o.officeCommit : "";
  const image = commit ? `${OFFICE_IMAGE_REPOSITORY}:${commit}` : "";
  const hosts = [...new Set((o.gitHosts ?? []).filter((h) => GIT_HOST.test(h)))].sort().join(" ");
  // Function replacers: a value is never read as a replacement pattern.
  return SCRIPT.replaceAll("@HUB@", () => o.hub)
    .replaceAll("@COMMIT@", () => commit)
    .replaceAll("@IMAGE@", () => image)
    .replaceAll("@HOSTS@", () => hosts);
}
