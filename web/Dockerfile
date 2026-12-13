# The hosted Yakusoku app: one `next start` process (pages, chain follower, jobs, live updates).
# Build context is the repository root:  docker build -f web/Dockerfile -t yakusoku-web .
# It compiles the validators with Aiken (the version on-chain/aiken.toml names), so the off-chain
# library inside carries the real blueprint, exactly as `just build` does.

# ---- 1. Validators -> blueprint/plutus.json -------------------------------------------------------
FROM node:22-bookworm-slim AS onchain
ARG AIKEN_VERSION=v1.1.24
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl \
 && rm -rf /var/lib/apt/lists/* \
 && curl -fsSL -o /tmp/aiken.tgz "https://github.com/aiken-lang/aiken/releases/download/${AIKEN_VERSION}/aiken-x86_64-unknown-linux-musl.tar.gz" \
 && curl -fsSL -o /tmp/aiken.tgz.sha256 "https://github.com/aiken-lang/aiken/releases/download/${AIKEN_VERSION}/aiken-x86_64-unknown-linux-musl.tar.gz.sha256" \
 && (cd /tmp && echo "$(cut -d' ' -f1 aiken.tgz.sha256)  aiken.tgz" | sha256sum -c -) \
 && mkdir -p /tmp/aiken && tar -xzf /tmp/aiken.tgz -C /tmp/aiken \
 && find /tmp/aiken -type f -name aiken -exec install -m 0755 {} /usr/local/bin/aiken \;
WORKDIR /repo/on-chain
COPY on-chain/ ./
RUN mkdir -p /repo/blueprint && aiken build && cp plutus.json /repo/blueprint/plain.json \
 && aiken build --trace-level verbose --trace-filter user-defined && cp plutus.json /repo/blueprint/plutus.json

# ---- 2. Off-chain library and the web app ---------------------------------------------------------
FROM node:22-bookworm-slim AS build
WORKDIR /repo
COPY off-chain/package.json off-chain/package-lock.json off-chain/
RUN cd off-chain && npm ci --no-fund --no-audit --loglevel=error
COPY web/package.json web/package-lock.json web/
RUN cd web && npm ci --no-fund --no-audit --loglevel=error
COPY --from=onchain /repo/blueprint/ blueprint/
COPY off-chain/ off-chain/
COPY deployments/ deployments/
COPY web/ web/
ENV NEXT_TELEMETRY_DISABLED=1
RUN cd off-chain && YK_LEGACY_PLAIN=1 npm run --silent build \
 && cd ../web && npm run --silent build \
 && cd ../off-chain && npm prune --omit=dev --no-fund --no-audit --loglevel=error \
 && cd ../web && npm prune --omit=dev --no-fund --no-audit --loglevel=error

# ---- 3. Runtime -----------------------------------------------------------------------------------
FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl \
 && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
WORKDIR /repo
COPY --from=build --chown=node:node /repo/off-chain/package.json /repo/off-chain/package-lock.json off-chain/
COPY --from=build --chown=node:node /repo/off-chain/dist off-chain/dist
COPY --from=build --chown=node:node /repo/off-chain/node_modules off-chain/node_modules
COPY --from=build --chown=node:node /repo/deployments deployments
COPY --from=build --chown=node:node /repo/web web
USER node
WORKDIR /repo/web
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=60s --retries=4 CMD curl -fsS http://127.0.0.1:3000/api/health || exit 1
# node is PID 1, so stop signals reach Next directly.
CMD ["node", "node_modules/next/dist/bin/next", "start"]
