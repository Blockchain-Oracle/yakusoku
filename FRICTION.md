# Friction log

What broke or surprised us while building Yakusoku during the Cardano DevX Hackathon (10–13 Dec 2026),
and what we did about it. The hosts asked to hear this; it is kept as it happens, with the time in UTC.

## Sharp edges worth knowing

- **`DEMETER_API_KEY` means two things.** `cardano-init` puts it in the host name
  (`https://<key>.cardano-<network>.blockfrost-m1.demeter.run/api/v0`), so it is a Demeter **port** key,
  one per network. Demeter's own sign-up writes its **project** key under the same name, and that key
  creates ports rather than calling them. Our `.env.example` says which one to use, and `just frontend`
  checks it with one call before starting.
- **A cold machine needs a longer devnet wait.** Yaci DevKit downloads about 650 MB on its first start,
  which outlasts the scaffold's 150 s readiness wait, so the first `just test` fails with "Devnet did not
  become ready". `devnet/scripts/devnet-test.sh` now waits up to 900 s when nothing is cached.
- **Yaci DevKit reads `NODE_VERSION` as its cardano-node version.** Its CLI is a Spring Boot app, and
  Spring binds the environment variable `NODE_VERSION` onto its `node.version` setting. The official
  `node` Docker images set `NODE_VERSION` to the Node.js version (22.24.0), so Yaci downloads
  `cardano-node-22.24.0-linux-amd64.tar.gz`, gets a 404, and the devnet never forms ("Cluster not found:
  default"). Our devnet scripts start Yaci with `env -u NODE_VERSION`.
- **Mesh's providers can't be throttled from outside.** Demeter's free port refuses bursts (HTTP 429 with no
  `Retry-After`) and errors can carry the URL, which holds the key. `off-chain/src/provider/` is a small
  client with one token bucket per process, backoff that pauses every caller, and the key scrubbed from
  every message.
- **The embedded database allows one process.** Two processes on one PGlite folder lose rows without an
  error, so the app holds a lock file and a second `just frontend` stops with a sentence saying why.
- **Next.js 16** renamed `middleware.ts` to `proxy.ts`, generates `PageProps` and `LayoutProps` types
  (`next typegen` before `tsc` on a fresh clone), and serves 500 forever if `register()` in
  `instrumentation.ts` rejects. Our start-up never rejects: a database failure logs one line and exits.

## Log

| Time (UTC) | What happened | Cause | What we did |
|---|---|---|---|
| 10 Dec 14:09 | `cardano-init` 0.6.0 → 0.6.1 from the GitHub release | 0.6.1 moved the public fallback from Blockfrost (closing) to Demeter | Updated; checksum matched |
| 10 Dec 14:10 | `cardano-init -n yakusoku --contracts-library -d yaci` made the project and its first commit | — | Worked first time |
| 10 Dec 14:12 | `DEMETER_API_KEY` names both a port key and a project key | Two tools, one name | See above |
| 10 Dec 14:12 | `off-chain/.env.example` says copy to `.env.local`; `.gitignore` calls `off-chain/.env` the secrets file | Template wording | Both are ignored; we use one `.env.local` at the repo root |
| 10 Dec 14:14 | Demeter's console shows ports on `*.dmtr.host`; `cardano-init` builds `*.demeter.run` | Two host names | Both answer on preprod and mainnet |
| 10 Dec 14:16 | Demeter's agent API kept refusing a mainnet port (`pre_claim_limit`) after the project was claimed | Limit not lifted on the API | Made the port in the console |
| 11 Dec 03:22 | `CARDANO_INIT_REQUIRE_DEVNET=1 just test` passed (10 tests); the gift card devnet test alone took 376 s on an Apple Silicon Mac | cardano-node 11.0.1 for macOS is an Intel build, run under Rosetta | Budget about 8 minutes per full run |
| 11 Dec 03:35 | First devnet start on a clean machine outlasts the 150 s wait | Download and readiness share one deadline | Longer wait on a cold cache |
| 11 Dec 03:36 | An unknown Demeter port key answers HTTP 401 | — | `just frontend` explains it in one sentence |
| 11 Dec 03:38 | `next build` warned that paths built from `process.cwd()` trace the whole project, and that `process.exit` in `instrumentation.ts` isn't Edge-safe | Static analysis of the server bundle | `/*turbopackIgnore: true*/` on those calls; Node-only start-up in its own module |
| 11 Dec 03:39 | `tsc --noEmit` failed on a fresh clone | Next 16 generates `PageProps`/`LayoutProps` | `typecheck` runs `next typegen` first |
| 11 Dec 03:41 | Followed preprod and mainnet through Demeter at 1 request a second, bursts of 5: no refusals | — | Kept the throttle |
| 11 Dec 04:08 | Aiken's x86_64 Linux release stops with "Illegal instruction" in an amd64 container on Apple Silicon (OrbStack's Rosetta) | Emulation lacks an instruction the build uses | The clean-machine check runs on a real x86_64 Linux server |
| 11 Dec 04:26 | In a clean `node:22` container the devnet never became ready (900 s): "Cluster not found: default" | Yaci DevKit 0.12.0 took `NODE_VERSION=22.24.0` (the Node.js version) as the cardano-node version and got a 404 downloading it | `env -u NODE_VERSION` wherever the repo starts Yaci |
| 12 Dec 20:30 | Resuming a multi-step opening after interruption could repeat completed work | The builder has several dependent transactions | [Persist a private plan](off-chain/scripts/deploy.ts) and check each transaction before resuming. |
| 12 Dec 21:39 | Reusing a registered transfer credential blocked another membership season | Registration status outlived the previous season | [Read registration history](off-chain/src/account/registration.ts) before budgeting deposits. |
| 12 Dec 21:56 | The preprod table omitted two addresses and three policy IDs | The deployment writer listed a subset of the derived scripts | Map milestone and airdrop addresses, plus the airdrop, points and bond administrator policies in the [writer](off-chain/scripts/deploy.ts). |
| 13 Dec 00:44–05:37 | Our Minswap V2 orders sat at the order contract for hours, never filled and with no error, while another wallet's order filled in the same block it landed | The order held the swap amount and the 2 ADA batcher fee but not the 2 ADA deposit Minswap's SDK adds (`FIXED_DEPOSIT_ADA`) so the batcher can send the result home; the datum is valid either way, so nothing refuses the order | Orders now hold the deposit ([minswap-order.ts](off-chain/src/account/minswap-order.ts)) and the panel shows it; a ₳5 buy then filled in 31 seconds ([`3dfa2a88…`](https://preprod.cardanoscan.io/transaction/3dfa2a88e3189c98d02b08ae17a26978638944e37d7b4e1bb75fb4d76c61ff4e)); the two stuck orders were cancelled for a full refund less the fee |
| 13 Dec 02:44 | The hosted landing said "Preprod isn't open here yet" although Preprod was open | Next.js prerendered the root page during `docker build`, where no provider key exists, and cached it for a year | The page opts out of prerendering with `await connection()` ([page.tsx](web/app/page.tsx)) |
