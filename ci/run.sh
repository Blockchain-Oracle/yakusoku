#!/bin/sh
# Inside the CI container: clone the committed repo, then run what the rules ask for:
# `just build`, `just test` with the devnet end-to-end tests, and `just frontend`.
set -eu
git config --global --add safe.directory '*'
# /src is the repository (a mounted checkout, or a git bundle of it for a remote Docker host).
git clone --quiet "${REPO:-/src}" /home/node/yakusoku
cd /home/node/yakusoku
echo "== commit $(git rev-parse --short HEAD) · $(uname -m) · node $(node --version)"

echo "== just build"
just build

echo "== CARDANO_INIT_REQUIRE_DEVNET=1 just test"
CARDANO_INIT_REQUIRE_DEVNET=1 just test

if [ -n "${DEMETER_API_KEY:-}" ]; then
  echo "== just frontend (checks /api/health, then a live block)"
  PORT=3000 just frontend > /home/node/frontend.log 2>&1 &
  ok=""
  for i in $(seq 1 120); do
    if curl -sf localhost:3000/api/health > /home/node/health.json 2>/dev/null; then ok=1; break; fi
    sleep 2
  done
  [ -n "$ok" ] || { tail -40 /home/node/frontend.log; echo "✗ frontend never became healthy"; exit 1; }
  # Health answers as soon as the server is up; the first block follows a few seconds later.
  for i in $(seq 1 45); do
    curl -sf localhost:3000/api/health > /home/node/health.json 2>/dev/null || true
    node -e 'const p = require("/home/node/health.json").networks.find(n => n.network === "preprod"); process.exit(p && p.height ? 0 : 1)' && break
    sleep 2
  done
  node -e '
    const h = require("/home/node/health.json");
    const p = h.networks.find(n => n.network === "preprod");
    console.log("health ok:", h.ok, "· db:", h.database.driver, "· preprod height:", p.height, "·", p.status);
    if (!h.ok || !p.height) process.exit(1);
  ' || { tail -20 /home/node/frontend.log; echo "✗ no preprod block within 90 s"; exit 1; }
  curl -sf localhost:3000/ | grep -q "Every block, as it lands" || { echo "✗ the page did not render a following state"; exit 1; }
  echo "✓ page renders"
else
  echo "== DEMETER_API_KEY not given: skipping just frontend"
fi
echo "✓ CI passed"
