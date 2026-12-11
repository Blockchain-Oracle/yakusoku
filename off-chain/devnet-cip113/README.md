# A CIP-113 core for the local devnet

The bond (membership) flows build on a deployed CIP-113 programmable-token
core. Preprod and mainnet have the Cardano Foundation's; a local devnet has
none, so the devnet walk deploys one with these files.

`data.ts` and `template.ts` are copied unchanged (apart from `.js` import
suffixes) from the contracts-library repository, `offchain/meshjs/e2e/src/cip113/`,
commit `34747a1` (6 Dec 2026), under the Apache License 2.0. The compiled core
from `cardano-foundation/cip113-programmable-tokens` came the same way; it now
ships in the library (`src/account/cip113/blueprint.ts`), because preprod and
mainnet bonds apply the foundation's core from it (`src/account/core.ts`), and
`scripts.ts` uses the same application. `deploy.ts` is ours: the same genesis
order, written with Mesh's `TxBuilder` parts.

Test tooling only: this folder doesn't ship in the off-chain library's build.
