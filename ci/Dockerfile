# The toolchain a judge's Linux machine needs, and nothing else: Node 22, just, Aiken (the version
# on-chain/aiken.toml names) and Yaci DevKit. Nothing is cached: Yaci downloads its node and indexer
# on the first devnet test, as it would on a fresh machine.
#
#   docker build --platform linux/amd64 -t yakusoku-ci ci
#   docker run --platform linux/amd64 --rm -e DEMETER_API_KEY -v "$PWD":/src:ro yakusoku-ci
#
# The run clones the committed repository from /src, so only what is committed is tested. On a remote
# Docker host, mount a bundle instead (git bundle create yk.bundle --all; -v …/yk.bundle:/src:ro).
# x86_64 hardware only: Aiken's Linux build stops with "Illegal instruction" under Rosetta emulation.
FROM node:22-bookworm

ARG JUST_VERSION=1.58.0
ARG AIKEN_VERSION=v1.1.24
ARG YACI_DEVKIT_VERSION=0.12.0

RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl git procps \
 && rm -rf /var/lib/apt/lists/*

RUN curl -fsSL "https://github.com/casey/just/releases/download/${JUST_VERSION}/just-${JUST_VERSION}-x86_64-unknown-linux-musl.tar.gz" \
    | tar -xz -C /usr/local/bin just \
 && curl -fsSL -o /tmp/aiken.tgz "https://github.com/aiken-lang/aiken/releases/download/${AIKEN_VERSION}/aiken-x86_64-unknown-linux-musl.tar.gz" \
 && curl -fsSL -o /tmp/aiken.tgz.sha256 "https://github.com/aiken-lang/aiken/releases/download/${AIKEN_VERSION}/aiken-x86_64-unknown-linux-musl.tar.gz.sha256" \
 && (cd /tmp && echo "$(cut -d' ' -f1 aiken.tgz.sha256)  aiken.tgz" | sha256sum -c -) \
 && mkdir -p /tmp/aiken && tar -xzf /tmp/aiken.tgz -C /tmp/aiken \
 && find /tmp/aiken -type f -name aiken -exec install -m 0755 {} /usr/local/bin/aiken \; \
 && rm -rf /tmp/aiken /tmp/aiken.tgz* \
 && npm install -g "@bloxbean/yaci-devkit@${YACI_DEVKIT_VERSION}" --no-fund --no-audit --loglevel=error \
 && just --version && aiken --version

# A plain user with its own home, as on a judge's machine (Yaci and npm write there).
USER node
WORKDIR /home/node

# Clone the committed repo, then run that commit's own ci/run.sh, so a change to the checks is tested
# by the run that checks it (a script baked into the image would go stale).
CMD ["sh", "-c", "set -eu; git config --global --add safe.directory '*'; git clone --quiet \"${REPO:-/src}\" /home/node/yakusoku && exec sh /home/node/yakusoku/ci/run.sh"]
