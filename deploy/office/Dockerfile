# syntax=docker/dockerfile:1
#
# The team Office image (docs/stories/office-in-container.md): Office and the programs it runs, at fixed versions, so
# a member's Office does not depend on what that Mac has installed (E8). Built for arm64 from the repository root:
#
#   docker buildx build --platform linux/arm64 -f deploy/office/Dockerfile --build-arg OFFICE_COMMIT=<40 hex> .
#
# The image holds the public root certificates (Debian ca-certificates) and no other (D1). A build machine behind a
# TLS-inspecting proxy passes its proxy's certificate as the optional build secret `extra_ca`
# (`--secret id=extra_ca,src=<pem>`): a secret is mounted for one RUN step and no layer keeps it. A Mac's company
# certificate reaches a running Office from its data, not from here. `scripts/check-office-image.mjs` checks both.

# Bases are fixed by digest. node:24.19.0-bookworm-slim is the base the task sandbox also uses
# (src/runners/container-verifier.ts IMAGE); from docker:29.5.2-cli only the docker client (a static binary) is taken,
# for the sandbox the Office starts on its VM's daemon.
FROM docker:29.5.2-cli@sha256:9ba8e32bfc35a2c7ae2feb1e3241b2778ae21dee80f4dcd31d04e1cfdea86ea2 AS docker-cli

FROM node:24.19.0-bookworm-slim@sha256:a9f5f7c91a432850b2a8a7797adf5eadb6c733ceed61167806cee7ea7fbc29df AS gh
# GitHub CLI release tarball, checked against the release's published sha256 (gh_<version>_checksums.txt).
ARG GH_VERSION=2.105.0
ARG GH_SHA256_ARM64=b1278c75107423d818f1937fd92cafc9e5e9b606631568f68d7fb816f5885a02
ARG TARGETARCH
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl \
 && rm -rf /var/lib/apt/lists/*
RUN --mount=type=secret,id=extra_ca,required=false <<'EOF'
set -eu
if [ "${TARGETARCH:-}" != "arm64" ]; then echo "The Office image is built for arm64 only (D2), not '${TARGETARCH:-unset}'." >&2; exit 1; fi
ca=/etc/ssl/certs/ca-certificates.crt
if [ -s /run/secrets/extra_ca ]; then
  cat /etc/ssl/certs/ca-certificates.crt /run/secrets/extra_ca > /tmp/build-ca.pem
  ca=/tmp/build-ca.pem
fi
curl -fsSL --cacert "$ca" -o /tmp/gh.tar.gz \
  "https://github.com/cli/cli/releases/download/v${GH_VERSION}/gh_${GH_VERSION}_linux_arm64.tar.gz"
rm -f /tmp/build-ca.pem
echo "${GH_SHA256_ARM64}  /tmp/gh.tar.gz" | sha256sum -c -
tar -xzf /tmp/gh.tar.gz -C /tmp
install -D -m 0755 "/tmp/gh_${GH_VERSION}_linux_arm64/bin/gh" /out/gh
EOF

FROM node:24.19.0-bookworm-slim@sha256:a9f5f7c91a432850b2a8a7797adf5eadb6c733ceed61167806cee7ea7fbc29df AS executor
# The sandbox's command server: the qualified Linux codex exec-server (src/runners/container-verifier.ts
# EXEC_SERVER_SHA256), from the official npm archive checked by its registry integrity, then the binary by its sha256.
# Office copies it into each Task's sandbox; it never talks to a model.
ARG CODEX_EXECUTOR_VERSION=0.154.0
ARG CODEX_EXECUTOR_SHA512=2a64c207a493e3ce3379894fa4a3ff2b93ff8116989ade938a1543fb3a2da1ee8ef6ad094813fe158bc2cf803fcd95d1ef10ce1d44534a31e9d2c0fcc164b461
ARG CODEX_EXECUTOR_SHA256=9b7c1c7abdc26fc3c4f47c77656a8e9121def5483dbae830ef1ee561758448a9
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl \
 && rm -rf /var/lib/apt/lists/*
RUN --mount=type=secret,id=extra_ca,required=false <<'EOF'
set -eu
ca=/etc/ssl/certs/ca-certificates.crt
if [ -s /run/secrets/extra_ca ]; then
  cat /etc/ssl/certs/ca-certificates.crt /run/secrets/extra_ca > /tmp/build-ca.pem
  ca=/tmp/build-ca.pem
fi
curl -fsSL --cacert "$ca" -o /tmp/codex.tgz \
  "https://registry.npmjs.org/@openai/codex/-/codex-${CODEX_EXECUTOR_VERSION}-linux-arm64.tgz"
rm -f /tmp/build-ca.pem
echo "${CODEX_EXECUTOR_SHA512}  /tmp/codex.tgz" | sha512sum -c -
tar -xzf /tmp/codex.tgz -C /tmp package/vendor/aarch64-unknown-linux-musl/bin/codex
echo "${CODEX_EXECUTOR_SHA256}  /tmp/package/vendor/aarch64-unknown-linux-musl/bin/codex" | sha256sum -c -
install -D -m 0555 /tmp/package/vendor/aarch64-unknown-linux-musl/bin/codex /out/codex-exec-server
EOF

FROM node:24.19.0-bookworm-slim@sha256:a9f5f7c91a432850b2a8a7797adf5eadb6c733ceed61167806cee7ea7fbc29df AS scan-engines
# The engines of the kit's scanner (@pazmo/cli 0.1.3, which the kit's story skill runs in a kit session), at the
# versions, release files and sha256 that version pins (its gitleaks and opengrep manifests), in the layout it reads
# under ~/.pazmo/bin: <platform>/gitleaks with VERSION, <platform>/opengrep with opengrep.VERSION. A kit session's
# home links there (src/team/kit-session.ts), so the scanner finds them and downloads nothing (kit-flow-followups D3).
ARG GITLEAKS_VERSION=8.30.1
ARG GITLEAKS_SHA256_ARM64=e4a487ee7ccd7d3a7f7ec08657610aa3606637dab924210b3aee62570fb4b080
ARG OPENGREP_VERSION=1.31.0
ARG OPENGREP_SHA256_ARM64=2b713a29a00237f85408b83002fc111db5b94c7fa8d263f0a93184a960655d9d
ARG TARGETARCH
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl \
 && rm -rf /var/lib/apt/lists/*
RUN --mount=type=secret,id=extra_ca,required=false <<'EOF'
set -eu
if [ "${TARGETARCH:-}" != "arm64" ]; then echo "The Office image is built for arm64 only (D2), not '${TARGETARCH:-unset}'." >&2; exit 1; fi
ca=/etc/ssl/certs/ca-certificates.crt
if [ -s /run/secrets/extra_ca ]; then
  cat /etc/ssl/certs/ca-certificates.crt /run/secrets/extra_ca > /tmp/build-ca.pem
  ca=/tmp/build-ca.pem
fi
curl -fsSL --cacert "$ca" -o /tmp/gitleaks.tar.gz \
  "https://github.com/gitleaks/gitleaks/releases/download/v${GITLEAKS_VERSION}/gitleaks_${GITLEAKS_VERSION}_linux_arm64.tar.gz"
curl -fsSL --cacert "$ca" -o /tmp/opengrep \
  "https://github.com/opengrep/opengrep/releases/download/v${OPENGREP_VERSION}/opengrep_manylinux_aarch64"
rm -f /tmp/build-ca.pem
echo "${GITLEAKS_SHA256_ARM64}  /tmp/gitleaks.tar.gz" | sha256sum -c -
echo "${OPENGREP_SHA256_ARM64}  /tmp/opengrep" | sha256sum -c -
mkdir /tmp/gitleaks
tar -xzf /tmp/gitleaks.tar.gz -C /tmp/gitleaks gitleaks
install -D -m 0555 /tmp/gitleaks/gitleaks /out/linux-arm64/gitleaks
install -D -m 0555 /tmp/opengrep /out/linux-arm64/opengrep
printf '%s\n' "$GITLEAKS_VERSION" > /out/linux-arm64/VERSION
printf '%s\n' "$OPENGREP_VERSION" > /out/linux-arm64/opengrep.VERSION
chmod 0444 /out/linux-arm64/VERSION /out/linux-arm64/opengrep.VERSION
EOF

FROM node:24.19.0-bookworm-slim@sha256:a9f5f7c91a432850b2a8a7797adf5eadb6c733ceed61167806cee7ea7fbc29df
ARG CLAUDE_CODE_VERSION=2.1.280
# The commit this image is built from, 40 hex characters (the workflow passes the merged main commit). Empty for a
# local build, which then names no commit.
ARG OFFICE_COMMIT=

LABEL org.opencontainers.image.title="pazmo-office" \
      org.opencontainers.image.description="Pazmo team Office with Claude Code, git, gh and the docker client" \
      org.opencontainers.image.source="https://github.com/syjkim0125/pazmo-agent-office" \
      org.opencontainers.image.licenses="LicenseRef-PolyForm-Shield-1.0.0" \
      org.opencontainers.image.revision="${OFFICE_COMMIT}"

# Claude Code follows this image's version, never its own updater. PAZMO_OFFICE_CONTAINER tells Office it runs in
# this image (src/runtime/container.ts): its runners, docker, git and gh are the image's, its home the data volume.
ENV LANG=C.UTF-8 \
    DISABLE_AUTOUPDATER=1 \
    PAZMO_OFFICE_CONTAINER=1

RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates git \
 && rm -rf /var/lib/apt/lists/*

COPY --from=docker-cli /usr/local/bin/docker /usr/local/bin/docker
COPY --from=gh /out/gh /usr/local/bin/gh
COPY --from=executor /out/codex-exec-server /usr/local/lib/pazmo-office/codex-exec-server
COPY --from=scan-engines /out/ /usr/local/lib/pazmo-office/scan-engines/

RUN --mount=type=secret,id=extra_ca,required=false <<'EOF'
set -eu
if [ -s /run/secrets/extra_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/extra_ca; fi
npm install -g --no-fund --no-audit "@anthropic-ai/claude-code@${CLAUDE_CODE_VERSION}"
npm cache clean --force
EOF

# Office: the files it reads at run time, owned by root so the Office process cannot change its own code.
WORKDIR /opt/pazmo-office
COPY package.json package-lock.json ./
RUN --mount=type=secret,id=extra_ca,required=false <<'EOF'
set -eu
if [ -s /run/secrets/extra_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/extra_ca; fi
npm ci --omit=dev --ignore-scripts --no-fund --no-audit
npm cache clean --force
EOF
COPY LICENSE LICENSING.md THIRD_PARTY_NOTICES.md ./
# The license texts of the other programs this image carries, at the versions it carries (THIRD_PARTY_NOTICES.md,
# "Programs in the Office image"; Story image-third-party-notices).
COPY licenses/office-image/ /usr/local/share/licenses/pazmo-office/
COPY bin ./bin
COPY assets ./assets
COPY skills ./skills
COPY upstream ./upstream
COPY src ./src
RUN <<'EOF'
set -eu
case "$OFFICE_COMMIT" in
  "") printf '{"commit":null}\n' > version.json ;;
  *) printf '%s' "$OFFICE_COMMIT" | grep -Eqx '[0-9a-f]{40}' || { echo "OFFICE_COMMIT must be 40 lowercase hex characters." >&2; exit 1; }
     printf '{"commit":"%s"}\n' "$OFFICE_COMMIT" > version.json ;;
esac
printf '#!/bin/sh\nexec node /opt/pazmo-office/bin/pazmo-office.mjs "$@"\n' > /usr/local/bin/pazmo-office
chmod 0755 /usr/local/bin/pazmo-office
EOF

# The team Office as the container's main process. The container runs on the Mac's Office VM with the data volume
# at /home/node, that VM's docker socket at /run/docker.sock (the sandbox of each Task runs beside it), and an
# init that reaps orphans (docker run --init): a `mac restart` leaves its Office to it.
USER node
WORKDIR /home/node
CMD ["pazmo-office", "container", "run"]
