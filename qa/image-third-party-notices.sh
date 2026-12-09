#!/usr/bin/env bash
# QA checks for docs/stories/image-third-party-notices.md.
# Run from the repository root: [QA_DOCKER_HOST=unix://<socket> QA_IMAGE=<Office image>] bash qa/image-third-party-notices.sh
#   E1, E3 and the Unchanged items read the repository (THIRD_PARTY_NOTICES.md, LICENSING.md, deploy/office/Dockerfile).
#   E2 and the image's versions run a container of QA_IMAGE on the docker at QA_DOCKER_HOST (qa/image-third-party-notices.run.sh
#   builds one from this branch in a test Colima VM). Without them E2 prints NOT RUN and the script exits 2.
#   BASE_URL is not used (no app answers HTTP here).
set -u
cd "$(git rev-parse --show-toplevel)" || exit 1
failed=0
notrun=0
pass() { echo "PASS $1: $2"; }
fail() { echo "FAIL $1: $2"; failed=1; }
# has <id> <file> <text that must appear>
has() { if grep -qF -- "$3" "$2"; then pass "$1" "$2 has \"$3\""; else fail "$1" "$2 is missing \"$3\""; fi; }
# hasnt <id> <file> <text that must not appear>
hasnt() { if grep -qF -- "$3" "$2"; then fail "$1" "$2 still has \"$3\""; else pass "$1" "$2 has no \"$3\""; fi; }

N=THIRD_PARTY_NOTICES.md
L=LICENSING.md
D=deploy/office/Dockerfile
BASE="${QA_BASE:-d82a7d2}"

# The section "Programs in the Office image" alone (up to the next "## ").
section=$(awk '/^## Programs in the Office image$/{on=1; next} on && /^## /{exit} on' "$N")
# row <program text>: the table row of the section that names it.
row() { grep -F -- "| $1" <<<"$section" | head -1; }

# Versions the Dockerfile pins (read here, so E3 follows the Dockerfile).
arg() { sed -n "s/^ARG $1=\\([0-9.]*\\)$/\\1/p" "$D" | head -1; }
NODE_V=$(sed -n 's/^FROM node:\([0-9.]*\)-bookworm-slim@.*/\1/p' "$D" | sort -u)
DOCKER_V=$(sed -n 's/^FROM docker:\([0-9.]*\)-cli@.* AS docker-cli$/\1/p' "$D")
GH_V=$(arg GH_VERSION)
CODEX_V=$(arg CODEX_EXECUTOR_VERSION)
CLAUDE_V=$(arg CLAUDE_CODE_VERSION)
GITLEAKS_V=$(arg GITLEAKS_VERSION)
OPENGREP_V=$(arg OPENGREP_VERSION)

# E1: one row per program with version, license, the source of that version and the license file(s) in the image.
[ -n "$section" ] && pass E1 "$N has the section \"Programs in the Office image\"" || fail E1 "$N has no section \"Programs in the Office image\""
has E1 "$N" "inside the image, in \`/usr/local/share/licenses/pazmo-office/\`"
# e1 <program text> <version> <license> <source URL> <license file>...
e1() {
  local name=$1 v=$2 lic=$3 src=$4 r f
  shift 4
  r=$(row "$name")
  if [ -z "$r" ]; then fail E1 "no row for $name"; return; fi
  local missing=""
  case "$r" in *"| $v |"*) ;; *) missing="$missing version $v;" ;; esac
  case "$r" in *"$lic"*) ;; *) missing="$missing license $lic;" ;; esac
  case "$r" in *"$src"*) ;; *) missing="$missing source $src;" ;; esac
  for f in "$@"; do case "$r" in *"$f"*) ;; *) missing="$missing file $f;" ;; esac; done
  if [ -n "$missing" ]; then fail E1 "row for $name lacks:$missing"; else pass E1 "$name | $v | $lic | $src | $*"; fi
}
e1 "Node.js" "$NODE_V" "MIT" "https://github.com/nodejs/node/tree/v$NODE_V" "nodejs-$NODE_V-LICENSE"
e1 "Docker CLI" "$DOCKER_V" "Apache-2.0" "https://github.com/docker/cli/tree/v$DOCKER_V" "docker-cli-$DOCKER_V-LICENSE" "docker-cli-$DOCKER_V-NOTICE"
e1 "GitHub CLI (gh)" "$GH_V" "MIT" "https://github.com/cli/cli/tree/v$GH_V" "gh-$GH_V-LICENSE"
e1 "Codex \`codex-exec-server\`" "$CODEX_V" "Apache-2.0" "https://github.com/openai/codex/tree/rust-v$CODEX_V" "codex-$CODEX_V-LICENSE" "codex-$CODEX_V-NOTICE"
e1 "Claude Code" "$CLAUDE_V" "Proprietary" "https://www.npmjs.com/package/@anthropic-ai/claude-code/v/$CLAUDE_V" "claude-code-$CLAUDE_V-LICENSE.md"
e1 "gitleaks" "$GITLEAKS_V" "MIT" "https://github.com/gitleaks/gitleaks/tree/v$GITLEAKS_V" "gitleaks-$GITLEAKS_V-LICENSE"
e1 "opengrep" "$OPENGREP_V" "LGPL-2.1" "https://github.com/opengrep/opengrep/tree/v$OPENGREP_V" "opengrep-$OPENGREP_V-LICENSE" "opengrep-$OPENGREP_V-SOURCE.txt"
# The Codex sentence says the image carries exec-server.
hasnt E1 "$N" "The CLI binary is not redistributed."
has E1 "$N" "Office image carries Codex's separate \`codex-exec-server\` binary"
# LICENSING.md's table has a row for the image's programs: the plan fixes the row, not its wording, so the row must
# start "| Programs in the team Office image (" and name each of the seven programs E1 lists (more, such as Yarn, may follow).
lrow=$(grep -F -- "| Programs in the team Office image (" "$L" | head -1)
if [ -z "$lrow" ]; then fail E1 "$L has no row \"| Programs in the team Office image (\""
else
  lmissing=""
  for p in "Node.js" "Docker CLI" "GitHub CLI" "Codex \`codex-exec-server\`" "Claude Code" "gitleaks" "opengrep"; do
    case "$lrow" in *"$p"*) ;; *) lmissing="$lmissing $p;" ;; esac
  done
  case "$lrow" in *"THIRD_PARTY_NOTICES.md"*) ;; *) lmissing="$lmissing THIRD_PARTY_NOTICES.md;" ;; esac
  if [ -n "$lmissing" ]; then fail E1 "$L row \"Programs in the team Office image\" lacks:$lmissing"
  else pass E1 "$L: $(cut -d'|' -f2 <<<"$lrow" | sed 's/^ *//; s/ *$//')"; fi
fi
# The license files the rows name are in the repository.
for f in "nodejs-$NODE_V-LICENSE" "docker-cli-$DOCKER_V-LICENSE" "docker-cli-$DOCKER_V-NOTICE" "gh-$GH_V-LICENSE" "codex-$CODEX_V-LICENSE" \
  "codex-$CODEX_V-NOTICE" "claude-code-$CLAUDE_V-LICENSE.md" "gitleaks-$GITLEAKS_V-LICENSE" "opengrep-$OPENGREP_V-LICENSE" "opengrep-$OPENGREP_V-SOURCE.txt"; do
  [ -s "licenses/office-image/$f" ] && pass E1 "licenses/office-image/$f" || fail E1 "licenses/office-image/$f is missing or empty"
done

# E3 (must not happen): a program the final image takes by COPY --from or npm install -g that the section does not list.
final_line=$(grep -n '^FROM ' "$D" | tail -1 | cut -d: -f1)
stages=$(tail -n +"$final_line" "$D" | sed -n 's/^COPY --from=\([^ ]*\) .*/\1/p' | sort -u | tr '\n' ' ')
for s in $stages; do
  case "$s" in
    docker-cli) [ -n "$(row "Docker CLI")" ] && pass E3 "COPY --from=docker-cli is listed (Docker CLI $DOCKER_V)" || fail E3 "COPY --from=docker-cli is not listed" ;;
    gh) [ -n "$(row "GitHub CLI")" ] && pass E3 "COPY --from=gh is listed (GitHub CLI $GH_V)" || fail E3 "COPY --from=gh is not listed" ;;
    executor) [ -n "$(row "Codex \`codex-exec-server\`")" ] && pass E3 "COPY --from=executor is listed (codex-exec-server $CODEX_V)" || fail E3 "COPY --from=executor is not listed" ;;
    scan-engines)
      # The stage installs these programs into /out (what is copied).
      for p in $(awk '/AS scan-engines$/{on=1} on && /^FROM / && !/AS scan-engines$/{exit} on' "$D" | sed -n 's|.*install -D -m [0-7]* [^ ]* /out/linux-arm64/\([a-z]*\)$|\1|p'); do
        [ -n "$(row "$p")" ] && pass E3 "COPY --from=scan-engines carries $p, listed" || fail E3 "COPY --from=scan-engines carries $p, not listed"
      done ;;
    *) fail E3 "COPY --from=$s: a stage this check does not know; is its program in $N?" ;;
  esac
done
for pkg in $(tail -n +"$final_line" "$D" | grep -o 'npm install -g [^;&]*' | grep -o '"@[^"@]*/[^"@]*@' | tr -d '"' | sed 's/@$//'); do
  if grep -qF -- "$pkg" <<<"$section"; then pass E3 "npm install -g $pkg is listed"; else fail E3 "npm install -g $pkg is not listed in $N"; fi
done

# Unchanged: the programs and versions of the image (the Dockerfile's pins) and the earlier notices.
dd=$(git diff "$BASE"...HEAD -- "$D")
removed=$(grep -c '^-[^-]' <<<"$dd")
added=$(grep '^+[^+]' <<<"$dd" | grep -vc '^+#')
added_copy=$(grep '^+[^+]' <<<"$dd" | grep -v '^+#')
if [ "$removed" = 0 ] && [ "$added" = 1 ] && [ "$added_copy" = "+COPY licenses/office-image/ /usr/local/share/licenses/pazmo-office/" ]; then
  pass Unchanged "Dockerfile since $BASE: only $added_copy (and comments)"
else fail Unchanged "Dockerfile since $BASE: $removed lines removed, $added added: $added_copy"; fi
app=$(git diff --name-only "$BASE"...HEAD -- src bin assets skills package.json package-lock.json | tr '\n' ' ')
[ -z "$app" ] && pass Unchanged "no Office code changed since $BASE (src bin assets skills package*.json)" || fail Unchanged "Office code changed: $app"
nrem=$(git diff "$BASE"...HEAD -- "$N" | grep '^-[^-]')
[ "$nrem" = "-entry and JSON formatting were changed. The CLI binary is not redistributed." ] \
  && pass Unchanged "$N: the only line removed is the Codex sentence E1 corrects" || fail Unchanged "$N removed: $nrem"
lrem=$(git diff "$BASE"...HEAD -- "$L" | grep -c '^-[^-]')
[ "$lrem" = 0 ] && pass Unchanged "$L: no line removed" || fail Unchanged "$L: $lrem lines removed"
has Unchanged "$N" "## Claw-Empire"
has Unchanged "$N" "https://github.com/openai/codex/tree/rust-v0.155.1. License: Apache-2.0;"
has Unchanged "$L" "| \`assets/codex/\` (Codex model catalog entry) | Apache-2.0; retain \`assets/codex/LICENSE\` and \`assets/codex/NOTICE\` |"
has Unchanged "$L" "MIT; those versions retain \`licenses/ai-workflow-kit-MIT.txt\`"

# E2: a container of the Office image.
if [ -z "${QA_IMAGE:-}" ] || [ -z "${QA_DOCKER_HOST:-}" ]; then
  echo "NOT RUN E2: set QA_DOCKER_HOST and QA_IMAGE (bash qa/image-third-party-notices.run.sh builds the image)"; notrun=1
else
  DK=(docker --host "$QA_DOCKER_HOST")
  W=/usr/local/share/licenses/pazmo-office
  run() { "${DK[@]}" run --rm --network none --entrypoint "$1" "$QA_IMAGE" "${@:2}"; }
  listing=$(run ls -1 "$W/" 2>&1) || fail E2 "ls $W/ in a container of $QA_IMAGE: $listing"
  echo "     ls $W/: $(tr '\n' ' ' <<<"$listing")"
  for f in "nodejs-$NODE_V-LICENSE" "docker-cli-$DOCKER_V-LICENSE" "gh-$GH_V-LICENSE" "codex-$CODEX_V-LICENSE" \
    "claude-code-$CLAUDE_V-LICENSE.md" "gitleaks-$GITLEAKS_V-LICENSE" "opengrep-$OPENGREP_V-LICENSE" "opengrep-$OPENGREP_V-SOURCE.txt"; do
    if grep -qxF -- "$f" <<<"$listing"; then pass E2 "$W/$f"; else fail E2 "$W/$f is not in the image"; fi
  done
  # The image's files are the repository's files, byte for byte.
  for f in licenses/office-image/*; do
    b=$(basename "$f")
    img=$(run sha256sum "$W/$b" 2>/dev/null | cut -d' ' -f1)
    repo=$(shasum -a 256 "$f" | cut -d' ' -f1)
    [ -n "$img" ] && [ "$img" = "$repo" ] && pass E2 "$b in the image = licenses/office-image/$b (sha256 ${img:0:12})" || fail E2 "$b in the image (${img:-missing}) differs from the repository ($repo)"
  done
  # Claude Code's text is the installed package's own LICENSE.md.
  pkg=$(run sh -c 'sha256sum "$(npm root -g)/@anthropic-ai/claude-code/LICENSE.md"' 2>/dev/null | cut -d' ' -f1)
  ours=$(shasum -a 256 "licenses/office-image/claude-code-$CLAUDE_V-LICENSE.md" | cut -d' ' -f1)
  [ -n "$pkg" ] && [ "$pkg" = "$ours" ] && pass E2 "claude-code-$CLAUDE_V-LICENSE.md = the installed @anthropic-ai/claude-code/LICENSE.md" \
    || fail E2 "claude-code-$CLAUDE_V-LICENSE.md (${ours:0:12}) differs from the installed package's LICENSE.md (${pkg:-missing})"
  # opengrep: the LGPL-2.1 in full, and beside it the source of 1.31.0.
  T=$(mktemp -d) || exit 1
  run cat "$W/opengrep-$OPENGREP_V-LICENSE" >"$T/lgpl" 2>&1
  run cat "$W/opengrep-$OPENGREP_V-SOURCE.txt" >"$T/source" 2>&1
  lgpl_missing=""
  for t in "GNU LESSER GENERAL PUBLIC LICENSE" "Version 2.1, February 1999" "Preamble" \
    "TERMS AND CONDITIONS FOR COPYING, DISTRIBUTION AND MODIFICATION" \
    "0. This License Agreement applies to any software library" "6. As an exception to the Sections above" \
    "14. If you wish to incorporate parts of the Library" "16. IN NO EVENT UNLESS REQUIRED BY APPLICABLE LAW" \
    "END OF TERMS AND CONDITIONS" "How to Apply These Terms to Your New Libraries"; do
    grep -qF -- "$t" "$T/lgpl" || lgpl_missing="$lgpl_missing \"$t\""
  done
  for n in $(seq 0 16); do grep -qE "^ *$n\. " "$T/lgpl" || lgpl_missing="$lgpl_missing section $n"; done
  [ -z "$lgpl_missing" ] && pass E2 "opengrep-$OPENGREP_V-LICENSE is the LGPL-2.1 in full ($(wc -l <"$T/lgpl" | tr -d ' ') lines, sections 0-16, \"END OF TERMS AND CONDITIONS\")" \
    || fail E2 "opengrep-$OPENGREP_V-LICENSE lacks:$lgpl_missing"
  for t in "opengrep $OPENGREP_V" "https://github.com/opengrep/opengrep/tree/v$OPENGREP_V" "https://github.com/opengrep/opengrep/releases/tag/v$OPENGREP_V" "GNU Lesser General Public License, version 2.1"; do
    grep -qF -- "$t" "$T/source" && pass E2 "opengrep-$OPENGREP_V-SOURCE.txt in the image has \"$t\"" || fail E2 "opengrep-$OPENGREP_V-SOURCE.txt in the image lacks \"$t\""
  done
  rm -rf "${T:?}"

  # Unchanged: the programs in the image run at the versions the Dockerfile pins.
  # uv <label> <expected text> <entrypoint> <args>...
  uv() { local out; out=$(run "${@:3}" 2>&1 | head -3)
    if grep -qF -- "$2" <<<"$out"; then pass Unchanged "$1: $(grep -F -- "$2" <<<"$out" | head -1)"; else fail Unchanged "$1: expected \"$2\", got \"$out\""; fi; }
  uv node "v$NODE_V" node --version
  uv docker "Docker version $DOCKER_V," docker --version
  uv gh "gh version $GH_V " gh --version
  uv claude "$CLAUDE_V (Claude Code)" claude --version
  uv gitleaks "$GITLEAKS_V" cat /usr/local/lib/pazmo-office/scan-engines/linux-arm64/VERSION
  uv opengrep "$OPENGREP_V" cat /usr/local/lib/pazmo-office/scan-engines/linux-arm64/opengrep.VERSION
  uv "codex-exec-server" "/usr/local/lib/pazmo-office/codex-exec-server" ls /usr/local/lib/pazmo-office/codex-exec-server
  uv "Office command" "pazmo-office" pazmo-office --help
fi

[ "$failed" = 0 ] && [ "$notrun" = 1 ] && exit 2
exit $failed
