#!/bin/sh
# `just frontend`: run Yakusoku against preprod with one key, in one process.
# Checks the key, builds whatever changed, then serves http://localhost:${PORT:-3000}.
set -eu
cd "$(dirname "$0")/.."

# The one required key: from the environment, else ./.env.local.
key="${DEMETER_API_KEY:-}"
if [ -z "$key" ] && [ -f .env.local ]; then
  key=$(sed -n 's/^DEMETER_API_KEY=//p' .env.local | tail -n 1 | tr -d '"'"'"' \r')
fi
if [ -z "$key" ]; then
  cat <<'MSG'
Yakusoku needs one key: a Demeter preprod port key (a Blockfrost-compatible API, free).
  1. Sign in at https://demeter.run, create a project, add a "Cardano Blockfrost" port on preprod.
  2. cp .env.example .env.local, then set DEMETER_API_KEY to the port's key.
  3. just frontend
MSG
  exit 1
fi

# One call proves the key works. The key is part of the host name, so nothing here prints the URL.
code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 \
  "https://${key}.cardano-preprod.blockfrost-m1.demeter.run/api/v0/blocks/latest" || true)
case "$code" in
  200) echo "✓ Demeter preprod key works." ;;
  401|403|404) echo "✗ Demeter refused DEMETER_API_KEY (HTTP $code). Use the preprod port's key, not the project key."; exit 1 ;;
  429) echo "! Demeter is rate-limiting this key right now. Starting anyway; the app backs off and retries." ;;
  *) echo "! Could not reach Demeter (HTTP ${code:-none}). Starting anyway; the app retries and shows its status." ;;
esac

# Build what changed: the off-chain library the app imports, then the app. The stamp covers sources,
# lockfiles, migrations and deployment files, so a changed dependency or migration rebuilds too.
just -f off-chain/Justfile build
stamp=$( (find web/app web/components web/lib web/drizzle off-chain/dist deployments -type f 2>/dev/null; \
  ls web/*.ts web/*.json web/*.mjs 2>/dev/null) | LC_ALL=C sort | xargs cat | (shasum 2>/dev/null || sha1sum) | cut -c1-40)
if [ ! -f web/.next/BUILD_ID ] || [ "$(cat web/.next/yk-stamp 2>/dev/null)" != "$stamp" ]; then
  just -f web/Justfile build
  echo "$stamp" > web/.next/yk-stamp
else
  echo "✓ Web app already built for this source."
fi

echo "▶ Yakusoku on http://localhost:${PORT:-3000} (preprod). Ctrl-C to stop."
cd web
exec npm run --silent start -- --port "${PORT:-3000}"
