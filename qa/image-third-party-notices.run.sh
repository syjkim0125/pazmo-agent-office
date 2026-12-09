#!/usr/bin/env bash
# Whole QA run for docs/stories/image-third-party-notices.md, no model needed. Run: bash qa/image-third-party-notices.run.sh [--serve]
#   A short test home (/tmp/pq.XXXXXX) with its own test Colima VM (profile pazmo-qa under <home>/.colima, never this
#   Mac's pazmo-office VM), where scripts/qa-office-images.mjs builds the Office image of HEAD (docs/qa.md "Test Office
#   images"; the company certificate ~/.pazmo-probe/corp-ca.pem only as a build secret, when it is there). Then
#   qa/image-third-party-notices.sh runs its repository checks and runs containers of that image (E2, versions).
#   Afterwards the test VM is deleted and the test home removed. With --serve the VM and the image stay, and the
#   docker command to reach them is printed; stop with Ctrl-C (the VM is deleted then).
# Needs an agent: none
set -u
cd "$(git rev-parse --show-toplevel)" || exit 1
export PATH="/opt/homebrew/opt/node@24/bin:/opt/homebrew/bin:$PATH"
NAME=pazmo-qa
H=$(mktemp -d /tmp/pq.XXXXXX) || exit 1
H=$(cd "$H" && pwd -P) || exit 1
VM_UP=""
cleanup() {
  if [ -n "$VM_UP" ]; then
    HOME="$H" COLIMA_HOME="$H/.colima" colima delete --profile "$NAME" --force --data >/dev/null 2>&1 \
      || HOME="$H" COLIMA_HOME="$H/.colima" colima delete --profile "$NAME" --force >/dev/null 2>&1
  fi
  if HOME="$H" COLIMA_HOME="$H/.colima" colima status --profile "$NAME" >/dev/null 2>&1; then
    echo "Left running: Colima VM $NAME under $H/.colima"
  else rm -rf "${H:?}"; fi
}
trap cleanup EXIT
trap 'exit 130' INT TERM
command -v colima >/dev/null && command -v docker >/dev/null || { echo "FAIL setup: colima and docker (Homebrew) are needed"; exit 2; }
CA=none
[ -s "$HOME/.pazmo-probe/corp-ca.pem" ] && CA="$HOME/.pazmo-probe/corp-ca.pem"
COMMIT=$(git rev-parse HEAD)
VM_UP=1
node scripts/qa-office-images.mjs --home "$H" --name "$NAME" --ca "$CA" --keep-local >"$H/images.log" 2>&1
tail -1 "$H/images.log" | grep -q 'RESULT: OK' || { echo "FAIL setup: test image build"; tail -30 "$H/images.log"; exit 2; }
export QA_DOCKER_HOST="unix://$H/.colima/$NAME/docker.sock"
export QA_IMAGE="localhost:5000/pazmo-office:$COMMIT"
docker --host "$QA_DOCKER_HOST" image inspect "$QA_IMAGE" >/dev/null 2>&1 || { echo "FAIL setup: $QA_IMAGE not in the test VM"; exit 2; }
if [ "${1:-}" = "--serve" ]; then
  echo "Serving: docker --host $QA_DOCKER_HOST run --rm -it --entrypoint bash $QA_IMAGE   (Ctrl-C deletes the test VM)"
  while :; do sleep 3600; done
fi
bash qa/image-third-party-notices.sh; status=$?
cleanup; VM_UP=""; trap - EXIT
exit $status
