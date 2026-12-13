#!/bin/sh
# What `just test` will run on this machine, and afterwards what it did run. A suite that can't run here
# is named with the reason and the fix, before and after, so a skip never reads as a pass.
#
#   sh scripts/test-check.sh before   the plan, printed first
#   sh scripts/test-check.sh after    the verdict, printed last (only reached when every suite passed)
#
# `just test` needs no keys or accounts. CARDANO_INIT_REQUIRE_DEVNET=1 (what CI sets) turns the devnet skip
# into a failure.
set -eu
cd "$(dirname "$0")/.."
mode="${1:-before}"

if [ -t 1 ]; then G='\033[32m'; Y='\033[33m'; R='\033[31m'; B='\033[1m'; N='\033[0m'; else G=''; Y=''; R=''; B=''; N=''; fi
want_aiken=$(sed -n 's/^compiler = "v\{0,1\}\([0-9.]*\)".*/\1/p' on-chain/aiken.toml | head -1)
have_aiken=$(aiken --version 2>/dev/null | sed -n 's/^aiken v\{0,1\}\([0-9.]*\).*/\1/p' | head -1 || true)
have_yaci=$(command -v yaci-devkit >/dev/null 2>&1 && echo 1 || echo "")
strict="${CARDANO_INIT_REQUIRE_DEVNET:-}"
pg="${TEST_DATABASE_URL:-}"

if [ "$mode" = "before" ]; then
  printf "${B}What \`just test\` runs here${N} (no keys or accounts needed)\n"
  if [ -n "$have_aiken" ]; then
    note=""; [ -n "$want_aiken" ] && [ "$have_aiken" != "$want_aiken" ] && note=" ${Y}(project pins $want_aiken)${N}"
    printf "  ${G}✓${N} validators (Aiken)        aiken $have_aiken$note\n"
  else
    printf "  ${R}✗${N} validators (Aiken)        aiken not found: install $want_aiken (https://aiken-lang.org/installation-instructions). The build stops here.\n"
  fi
  printf "  ${G}✓${N} off-chain unit tests      nothing needed\n"
  if [ -n "$pg" ]; then
    printf "  ${G}✓${N} web unit tests            all, including the Postgres lock test (TEST_DATABASE_URL is set)\n"
  else
    printf "  ${G}✓${N} web unit tests            all but 1: the Postgres lock test needs TEST_DATABASE_URL (a throwaway database)\n"
  fi
  if [ -n "$have_yaci" ]; then
    printf "  ${G}✓${N} devnet end to end         yaci-devkit found: starts its own throwaway network (first run downloads about 650 MB)\n"
  elif [ -n "$strict" ]; then
    printf "  ${R}✗${N} devnet end to end         yaci-devkit not installed and CARDANO_INIT_REQUIRE_DEVNET is set: this will fail\n"
  else
    printf "  ${Y}!${N} devnet end to end         ${Y}will be SKIPPED${N}: yaci-devkit not installed (npm install -g @bloxbean/yaci-devkit@0.12.0)\n"
  fi
  printf "  Not part of \`just test\`: \`just test-deployment preprod\` checks the live Preprod scripts against this code (needs DEMETER_API_KEY).\n\n"
  exit 0
fi

if [ -z "$have_yaci" ]; then
  printf "\n${Y}${B}  !  Tests passed, but the devnet end-to-end suite was SKIPPED  ${N}\n"
  printf "  yaci-devkit is not installed, so the transactions were not run on a network.\n"
  printf "  Install it (npm install -g @bloxbean/yaci-devkit@0.12.0) and run \`just test\` again, or set\n"
  printf "  CARDANO_INIT_REQUIRE_DEVNET=1 to make a missing devnet a failure.\n"
  exit 0
fi
extra=""; [ -z "$pg" ] && extra=" (1 Postgres lock test skipped: no TEST_DATABASE_URL)"
printf "\n${G}${B}  ✓  All tests passed, including the devnet end to end${N}$extra\n"
