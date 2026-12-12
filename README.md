<p align="center"><img src="web/app/icon.svg" width="66" alt=""></p>

<h1 align="center">Yakusoku</h1>

<p align="center">A shared Cardano treasury where the team sets spending rules and anyone can check a payment.</p>
<p align="center"><a href="https://yakusoku.ink">Website</a> · <a href="https://app.yakusoku.ink/preprod/home">Preprod app</a> · <a href="https://docs.yakusoku.ink/docs">Guides</a> · <a href="https://docs.yakusoku.ink/llms-full.txt">Guides as text</a> · <a href="deployments/preprod.json">Deployment record</a></p>

**Team** — Abu ([@Blockchain-Oracle](https://github.com/Blockchain-Oracle)), solo entry for the [Cardano DevX Hackathon](https://alwaystrue.io/hackathon).

## Payday for two people

Ama is owed 2.40 ADA and Yaa is owed 3.15. The coordinator knows what each earned. The signer has to check where 5.55 ADA will go. The two workers want a receipt without sharing the rest of the payroll. A community member wants to see whether the project followed its rules.

Yakusoku puts both payments in one transaction. Each signer sees the outputs and can check the fingerprint of the private register. Each worker can retrieve their own payslip. Anyone with the transaction can check the amounts, addresses and spending rules. The same account can fund a card for an assistant, release tokens over time or carry out a holder vote.

[![Real signer review for Ama and Yaa on local devnet](web/public/guides/pay-review.webp)](web/public/guides/pay-review.webp)

*Local Cardano devnet with test wallets. The public preprod account has its own [six opening receipts](#preprod-evidence).*

## Run against preprod

Use **Node 22** with npm and **just**. The [Linux toolchain](ci/Dockerfile) pins Node, just, Aiken 1.1.24 and Yaci DevKit 0.12.0 for a full build and integration tests. Use an isolated environment for devnet tests.

1. Get a **Cardano Blockfrost port key for preprod** from [Demeter](https://demeter.run).
2. From the repository root, copy [`.env.example`](.env.example) to `.env.local` and set `DEMETER_API_KEY` there. Keep it private. The tracked `.env` belongs to the devnet tooling.
3. Start the app with one command.

```sh
just frontend
```

Open [Accounts](http://localhost:3000/preprod/home), [Explorer](http://localhost:3000/preprod/explore/proof) or the [guides](http://localhost:3000/docs). The [launcher](scripts/frontend.sh) checks the key and builds the dependencies. It uses the committed preprod deployment. You do not need to deploy scripts or supply a signing key. Use a CIP-30 wallet configured for preprod and test ADA for signing. Public browsing works without a wallet. The hosted preview has a passphrase while under review.

## What to try

| Question | Where to look | Implementation |
| --- | --- | --- |
| Who can spend the balance? | Treasury → View public rules | [Account scripts](off-chain/src/account/scripts.ts), [payment builder](off-chain/src/account/pay.ts), [rules](on-chain/validators/rules.ak) |
| Who is due this week? | Payroll → People → Review pay run | [Due dates](web/lib/pay-cycle.ts), [agreement approval](web/lib/server/pay-agreements.ts), [signer review](web/app/%5Bnetwork%5D/sign/%5Bpayment%5D/page.tsx) |
| Can I check my own pay? | My pay and personal wallet | [Wallet](web/app/%5Bnetwork%5D/explore/wallet), [receipts and proof](web/lib/guides.ts) |
| How much can an assistant spend? | Agents → allowance card | [MCP launcher](mcp/README.md), [tool authorization and payments](web/lib/server/agent-tools.ts), [card builder](off-chain/src/account/cards.ts) |
| When do tokens unlock? | Token → allocations, vesting and LP lock | [Launch](off-chain/src/account/launch.ts), [schedules](on-chain/validators/schedules.ak), [Minswap V2](off-chain/devnet-minswap/README.md) |
| Did the payment pass a vote? | Governance → proposals on a community account | [Votes and execution](on-chain/validators/dao.ak), [voting power](web/lib/server/govern.ts) |
| Will my reward pay out? | Rewards → claim or membership | [Claims](on-chain/validators/claims.ak), [membership](off-chain/src/account/membership.ts), [earn listings](web/lib/server/earn.ts) |

<details>
<summary>More workflows and evidence from local devnet</summary>

* **Project operations.** App members, signers and overseers have different authority. The project supports recipient changes with notice, signer review, payment requests, invoice and grant records, treasury statements, streams, vesting, cards and account controls. A private app role cannot substitute for an on-chain signer.
* **Workers.** A wallet can accept terms or ask for edits. Only fixed agreements generate calendar pay runs. A payee can download their own PDF after settlement. The app reserves due periods during approval.
* **Community.** Five wallets staked 510,000 BOLGA across eight positions. A proposal backed by 100,000 failed a 200,000 quorum and returned its deposit. A separate launch created a local Minswap V2 pool with 2 test ADA and 250 YRC in trading reserves.
* **Members.** A 10 test ADA deposit and three 2 test ADA rewards settled in two redemptions of 4 and 12 gross. Each transaction incurs a fee. The app estimates vault coverage from observed joins and redemptions.
* **Automation.** An MCP proposal needed signer review. With a separate payment grant a funded card refused 500 test ADA, paid Kojo 2, and returned the same hash on retry. The [launcher](mcp/launch.mjs) uses a one-hour grant and a loopback callback. The hosted preview gate limits external clients.
* **Additional protocol surfaces.** The [CLI](off-chain/src/cli.ts) also exposes revenue sweeps, points, bonds, delegation, disputes and closure. See the [account specification](spec/account.md) for the rules. Web coverage varies by operation.

</details>

## Repository layout

The scaffold provides **on-chain**, **off-chain**, **devnet** and **spec**. The additional **web** directory contains the frontend, server and docs. **mcp** holds the local agent launcher. **deployments** holds public network records, **scripts** starts the frontend, and **ci** isolates the build and test environment.

## How the money moves

![Signer settings and spending terms govern the wallet and the outputs it can create](web/public/guides/account-rules.svg)

The [first commit](https://github.com/Blockchain-Oracle/yakusoku/commit/54752d8) came from [cardano-init](https://github.com/input-output-hk/cardano-init). Yakusoku builds on [Contracts Library](https://github.com/input-output-hk/contracts-library). A consumed seed gives the account its identity. Two Settings instances separate signer authority and spending terms. The library smart wallet holds the balance. The [local Aiken validators](on-chain/validators) and [Mesh builders](off-chain/src/account) constrain what can leave, where it can go and when. The library ships its own scripts separately from the local blueprint.

The [Next.js app](web/app) stores private agreements, sessions and pending work in PGlite or Postgres. The browser wallet signs the transaction body. Local demo wallets and opt-in hosted test agents sign on the server. The app reconciles submitted transactions against network data. A pending result calls for a lookup by hash before any new payment.

## Build and test

```sh
just build
CARDANO_INIT_REQUIRE_DEVNET=1 just test
```

The [root recipes](Justfile) build Aiken first, then the off-chain library and web app. Run in a fresh clone with the toolchain above. The integration suite starts its own disposable Yaci network and can replace local devnet state. Allow time for node and indexer downloads. See [CI](ci/run.sh), [development notes](DEVELOPMENT.md) and the [friction log](FRICTION.md).

<details>
<summary>How to review this entry</summary>

| Area | Evidence |
| --- | --- |
| Technical execution | [Aiken source and local tests](on-chain), [account integration cases](off-chain/src/account.integration.test.ts), [SDK](off-chain/src/server.ts) and [web](web) |
| Applicability | One project can pay a team, issue a limited card and publish evidence for people outside the project. The example above shows a real batched payment review. |
| Completion | [Preprod record](deployments/preprod.json), [one-command frontend](scripts/frontend.sh), [local integration suite](devnet/Justfile) and [limitations](#limits) |
| Security | [Rule validators](on-chain/validators/rules.ak), [account controls](on-chain/validators/account.ak), [schedule conditions](on-chain/validators/schedules.ak) and [agent restrictions](web/lib/agent-rules.ts) |
| Required tools | [Aiken dependencies](on-chain/aiken.toml), [Mesh dependencies](off-chain/package.json) and [account composition](off-chain/src/account/scripts.ts) |

</details>

## Preprod evidence

Network magic **1**. The [machine-readable manifest](deployments/preprod.json) describes the account derived at `2fe7788`. The six opening transactions below were read back independently. Four reference scripts are stored on chain. The table includes derived addresses and policies for later operations. A derived ID alone does not show that every operation has run on preprod.

| Transaction | Block | Fee in lovelace |
| --- | ---: | ---: |
| [Seeds](https://preprod.cardanoscan.io/transaction/99b4a25f8248b6dd6758c4531eb5878d33919ea54d30408989e7060caf4863e0) | 5521777 | 177161 |
| [References](https://preprod.cardanoscan.io/transaction/0b7fa0446a40d1a3e1857fce5d8676308cf53b77bc6eb5d25ad027591e0885c1) | 5521779 | 739745 |
| [Control](https://preprod.cardanoscan.io/transaction/13fbcbcd9ff80a9a35f3083b1a51cdc994fbdad028aadae37166fffb367463a7) | 5521780 | 327665 |
| [Records](https://preprod.cardanoscan.io/transaction/e7ab304e063eb169809ed988fc93ce0600b6baf7c04b0c55ccd927023b0e21ba) | 5521781 | 567690 |
| [Store](https://preprod.cardanoscan.io/transaction/8e7c6c030bd953fce9d18dab573679ce008f1605608a13f58bdcf1666cedbc15) | 5521783 | 776705 |
| [Wallet](https://preprod.cardanoscan.io/transaction/c2f40620eac1435a176ace1044e6babfbd83703ecf624c165387640f1e4e7128) | 5521784 | 1098324 |

<details>
<summary>All 24 applied script hashes, policy IDs, addresses and references</summary>

<!-- deployments:preprod:start -->
Applied to the `yakusoku` account (control policy `55c1b15ffce63299d37422159a05be30af1e193d1d4190e4b1f9cacf`), written by `just -f off-chain/Justfile deploy preprod` at commit `2fe7788`.

| Script | Hash | Hash is policy ID | Address | Reference script | Bytes |
|---|---|---|---|---|---|
| `account` | `55c1b15ffce63299d37422159a05be30af1e193d1d4190e4b1f9cacf` | Yes | [addr_test1wp2urv2llnnr9xwnws3ptxs9hcc278se85w5ry8yk8uu4ncu0z7qp](https://preprod.cardanoscan.io/address/addr_test1wp2urv2llnnr9xwnws3ptxs9hcc278se85w5ry8yk8uu4ncu0z7qp) | [0b7fa0446a…#1](https://preprod.cardanoscan.io/transaction/0b7fa0446a40d1a3e1857fce5d8676308cf53b77bc6eb5d25ad027591e0885c1) | 7026 |
| `teamAuth` | `ef2a7b3048771854d4487b4ac3862268d53d5c23330e8e3cb9e84dc2` | – | – | – | 4008 |
| `applyNoClose` | `81f1c112453a84b0dabf0d73ac88c6accde5841fd51406e134fe2ce8` | – | – | – | 1948 |
| `accountAdmin` | `a78a4d74e5d14e5dec8e5e00939e303cd8e491f56d69369999f3674a` | – | – | – | 6280 |
| `stakeGuard` | `bddf8d75a7e45e1f3081cbe0ea3acdb5d15b49286e5c27a1dc73d869` | – | – | – | 5899 |
| `store` | `ce9924898786c86911a95cbefd20071abbf53f8a096b1b84f7e8e2e2` | – | [addr_test1wr8fjfyfs7rvs6g349wtalfqqudthafl3gykkxuy7l5w9csmravqp](https://preprod.cardanoscan.io/address/addr_test1wr8fjfyfs7rvs6g349wtalfqqudthafl3gykkxuy7l5w9csmravqp) | – | 5721 |
| `stream` | `e64923030dd77506a83bb210e52684fb2b98bc2e63b1222ee568ab30` | – | [addr_test1xrnyjgcrphth2p4g8weppefxsnajhx9u9e3mzg3wu452kv9am7xhtflytc0npqwtur4r4nd469d5j2rwtsn6rhrnmp5sjxxe8l](https://preprod.cardanoscan.io/address/addr_test1xrnyjgcrphth2p4g8weppefxsnajhx9u9e3mzg3wu452kv9am7xhtflytc0npqwtur4r4nd469d5j2rwtsn6rhrnmp5sjxxe8l) | – | 7802 |
| `milestone` | `6eaaf964b3f924b8e547add6af946fcf5b8276e2972ce5ea7480b397` | – | [addr_test1xph247tyk0ujfw89g7kadtu5dl84hqnku2tjee02wjqt89aam7xhtflytc0npqwtur4r4nd469d5j2rwtsn6rhrnmp5svpnv6e](https://preprod.cardanoscan.io/address/addr_test1xph247tyk0ujfw89g7kadtu5dl84hqnku2tjee02wjqt89aam7xhtflytc0npqwtur4r4nd469d5j2rwtsn6rhrnmp5svpnv6e) | – | 5865 |
| `airdrop` | `2d9d3e5886dcd5d82f844404e709fbc1450a4423e6053908e8dad630` | Yes | [addr_test1xqke60jcsmwdtkp0s3zqfecfl0q52zjyy0nq2wggarddvv9am7xhtflytc0npqwtur4r4nd469d5j2rwtsn6rhrnmp5sx04mkh](https://preprod.cardanoscan.io/address/addr_test1xqke60jcsmwdtkp0s3zqfecfl0q52zjyy0nq2wggarddvv9am7xhtflytc0npqwtur4r4nd469d5j2rwtsn6rhrnmp5sx04mkh) | – | 11007 |
| `points` | `866001eeb360144bea68bb446f22e3cd7ab2eac4f8ead9201b126a44` | Yes | – | – | 3462 |
| `home` | `24c7d6fad17707f760bb2dbcedffe93237f4af5ee28a67122e147400` | – | – | – | 4782 |
| `homebound` | `214dd104a65e89dd9610f4b34fd345d891c1f8ac8038077fb8df28d2` | – | [addr_test1xqs5m5gy5e0gnhvkzr6txn7nghvfrs0c4jqrspmlhr0j354am7xhtflytc0npqwtur4r4nd469d5j2rwtsn6rhrnmp5s9639lq](https://preprod.cardanoscan.io/address/addr_test1xqs5m5gy5e0gnhvkzr6txn7nghvfrs0c4jqrspmlhr0j354am7xhtflytc0npqwtur4r4nd469d5j2rwtsn6rhrnmp5s9639lq) | – | 4139 |
| `claims` | `ebfb3a340fc09ea41a0cd1630bded276587e308005ac81abb02fd4f1` | Yes | [addr_test1xr4lkw35plqfafq6pngkxz776fm9sl3ssqz6eqdtkqhafudam7xhtflytc0npqwtur4r4nd469d5j2rwtsn6rhrnmp5sjw7zp6](https://preprod.cardanoscan.io/address/addr_test1xr4lkw35plqfafq6pngkxz776fm9sl3ssqz6eqdtkqhafudam7xhtflytc0npqwtur4r4nd469d5j2rwtsn6rhrnmp5sjw7zp6) | – | 13514 |
| `revenueIn` | `dba3eee9e14ac0c50f9808d13113df4caba413fdcffd048ce26b51e7` | – | [addr_test1xrd68mhfu99vp3g0nqydzvgnmax2hfqnlh8l6pyvuf44reaam7xhtflytc0npqwtur4r4nd469d5j2rwtsn6rhrnmp5scd9puk](https://preprod.cardanoscan.io/address/addr_test1xrd68mhfu99vp3g0nqydzvgnmax2hfqnlh8l6pyvuf44reaam7xhtflytc0npqwtur4r4nd469d5j2rwtsn6rhrnmp5scd9puk) | – | 4806 |
| `allowanceAdmin` | `9cb8cda143ff7b27e0f1c12b244e46771f46417df90d2546df7e62ee` | – | – | – | 3196 |
| `bondAdmin` | `90db89def03241bb7b025595a88602469aca8a08e4d03e1e15773088` | Yes | – | – | 6634 |
| `signers` | `57bfd8c9d44c337bb6c238a29fd79663b1f8c2b0cc440716f67dfd11` | Yes | [addr_test1wptmlkxf63xrx7akcgu2987hje3mr7xzkrxygpck7e7l6ygtzed03](https://preprod.cardanoscan.io/address/addr_test1wptmlkxf63xrx7akcgu2987hje3mr7xzkrxygpck7e7l6ygtzed03) | – | 2641 |
| `terms` | `0ebab079e2f785a3f0f728258621259a1ece28b0f717b49a3724950f` | Yes | [addr_test1wq8t4vreutmctgls7u5ztp3pykdpan3gkrm30dy6xujf2rclgf963](https://preprod.cardanoscan.io/address/addr_test1wq8t4vreutmctgls7u5ztp3pykdpan3gkrm30dy6xujf2rclgf963) | – | 2641 |
| `wallet` | `e7bbe78bd33854a8703db65df82acf8aef59d9aa6fc18cfa4dcc4e56` | Yes | [addr_test1xrnmheut6vu9f2rs8km9m7p2e79w7kwe4fhurr86fhxyu44am7xhtflytc0npqwtur4r4nd469d5j2rwtsn6rhrnmp5ssrkd0l](https://preprod.cardanoscan.io/address/addr_test1xrnmheut6vu9f2rs8km9m7p2e79w7kwe4fhurr86fhxyu44am7xhtflytc0npqwtur4r4nd469d5j2rwtsn6rhrnmp5ssrkd0l) | [0b7fa0446a…#0](https://preprod.cardanoscan.io/transaction/0b7fa0446a40d1a3e1857fce5d8676308cf53b77bc6eb5d25ad027591e0885c1) | 5926 |
| `vesting` | `22de5b9b3db7c2e9f7cef943d5c8a6e667193114328c9676276a8bb1` | – | [addr_test1xq3dukum8kmu960hemu584wg5mnxwxf3zsege9nkya4ghvdam7xhtflytc0npqwtur4r4nd469d5j2rwtsn6rhrnmp5srm9lmf](https://preprod.cardanoscan.io/address/addr_test1xq3dukum8kmu960hemu584wg5mnxwxf3zsege9nkya4ghvdam7xhtflytc0npqwtur4r4nd469d5j2rwtsn6rhrnmp5srm9lmf) | – | 1889 |
| `accountRules` | `3e8357fa72342290c991e8bbb4f6bc93506ed7336f0ec506b087fcff` | – | – | [8e7c6c030b…#0](https://preprod.cardanoscan.io/transaction/8e7c6c030bd953fce9d18dab573679ce008f1605608a13f58bdcf1666cedbc15) | 11204 |
| `allowList` | `9d1b7003d6567e4b017fcef5e2dd39ba8ff1c13cb00efea9da9dcf5f` | – | – | – | 2534 |
| `feeCap` | `49625b3411540a18ed4a0098f2fc115851aff1d080a340e70ce5de81` | – | – | – | 1721 |
| `depositList` | `767c06ae04a19a4bf11d5d612cf45bffcf7db4fad7586781647312ef` | – | – | [8e7c6c030b…#1](https://preprod.cardanoscan.io/transaction/8e7c6c030bd953fce9d18dab573679ce008f1605608a13f58bdcf1666cedbc15) | 2588 |
<!-- deployments:preprod:end -->

</details>

## Limits

This is unaudited test software. Use test ADA only. The 116 [transaction measurements](deployments/measurements.json) came from devnet. Browser-extension signing and pool creation on preprod still need a live walk. Public forum posting and outbound email were excluded from the local walkthrough. The app has no verified mainnet deployment.

<details>
<summary>Use the command line with your own test account</summary>

```bash
just -f off-chain/Justfile open accounts/example.json   # six transactions (seven if treasury-funded); writes accounts/<name>.json
just -f off-chain/Justfile show example
just -f off-chain/Justfile yk deposit example 50
just -f off-chain/Justfile yk pay example <address>=10 <address>=2.5 --sign <signer> <signer>
just -f off-chain/Justfile yk pause example             # one signer stops every payment
just -f off-chain/Justfile yk resume example --sign <signer> <signer>
just -f off-chain/Justfile yk delegate example --pool <pool id> --drep abstain --sign <signer> <signer>
just -f off-chain/Justfile yk sign pay-1a2b3c4d.tx.json # a co-signer adds a signature
just -f off-chain/Justfile yk submit pay-1a2b3c4d.tx.json
just -f off-chain/Justfile yk help                      # streams, vestings, grants, cards, airdrops,
                                                        # seasons, revenue, points, token, DAO, bond
```

A payment the rules refuse is refused before anything is signed, in the validator's own words and a plain sentence (for example `over the period's cap`: "This would bring this period's spending to ₳160, past its cap of ₳150."). The validators keep their labels on chain too, so a transaction a node refuses names its rule the same way. The library is pre-release and not audited: its behavior and script hashes may change between v0.x versions.

</details>
