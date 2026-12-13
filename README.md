<p align="center">
  <a href="https://yakusoku.ink">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset=".github/assets/banner-dark.png">
      <source media="(prefers-color-scheme: light)" srcset=".github/assets/banner-light.png">
      <img src=".github/assets/banner-light.png" width="100%" alt="Yakusoku: One treasury. Your rules. Pay your team, lock a token allocation or put a grant to a vote. Cardano enforces the rules and anyone can check the receipt.">
    </picture>
  </a>
</p>

<h1 align="center">Yakusoku · 約束</h1>

<p align="center"><i>No single key. No broken promises.</i></p>
<p align="center"><b>One treasury. Your rules.</b><br>Pay your team, lock a token allocation or put a grant to a vote. Cardano enforces the rules and anyone can check the receipt.</p>

<p align="center"><b><a href="https://app.yakusoku.ink/preprod/try">Try it in one click</a> · <a href="https://app.yakusoku.ink/preprod/home">Open the app</a> · <a href="https://docs.yakusoku.ink/docs">Docs</a> · <a href="deployments/preprod.json">Preprod deployment record</a></b></p>

Yakusoku is one shared account for a Cardano team, DAO or token project, where every way money leaves it runs under rules the signers set and cannot break, with public proof for everyone else. A project opens one treasury on Cardano and pays from it: payroll and pay runs, payments with signer review, allowance cards for people and AI agents, a token launch with allocations, vesting and a locked Minswap V2 pool, Buy and Sell from the token page, rewards campaigns, memberships and holder-voted proposals. Every payment is checked by the project's own Aiken validators and the [Contracts Library](https://github.com/input-output-hk/contracts-library) smart wallet it is built on, then gets a public receipt.

Built for the **Cardano DevX Hackathon** (one brief: a DeFi dApp or protocol) · [how it meets the brief](#how-yakusoku-meets-the-hackathon). *Yakusoku* (約束) is Japanese for "promise".

**Team:** Abu ([@Blockchain-Oracle](https://github.com/Blockchain-Oracle)), solo entry.

## At a glance

| | |
|---|---|
| **What it is** | A shared Cardano treasury whose payments, cards, vesting, token supply, rewards and votes all run under on-chain rules the signers set. |
| **Who it's for** | Teams, companies, community DAOs and token projects; their payees and holders; anyone who wants to check where a project's money went. |
| **On chain** | 22 Aiken validators in [10 files](on-chain/validators), composed with Contracts Library v0.2.0 (smart wallet, two Settings records, vesting, allow-list, fee cap, DAO, bond). 24 scripts applied on Preprod, listed [below](#deployment-on-preprod). |
| **Networks** | Preprod, live at [app.yakusoku.ink](https://app.yakusoku.ink/preprod/home). A local Yaci devnet for the end-to-end tests. Mainnet is off until it is deployed. |
| **How you act** | A CIP-30 browser wallet, or the one-click Preprod guest wallet. AI agents act over MCP inside an allowance card. A [command line](off-chain/src/cli.ts) covers every account operation. |
| **Safety** | The chain refuses a payment over a period cap, to a payee off the allow-list, after the end date, while paused or without enough signers. The app refuses it first, in a plain sentence, before anyone signs. Rule changes wait a notice period. |
| **Proof** | [Real Preprod transactions](#proof) for three demonstration projects, each with a public receipt in the app's Explorer. |
| **Tests** | 250 Aiken tests, 47 devnet end-to-end cases, 22 off-chain and 154 web unit tests ([details](#tests-and-ci)). |
| **Size** | About 88,000 lines of Aiken and TypeScript. First commit 10 Dec 2026, 14:10 UTC, from cardano-init. |
| **Try it** | [app.yakusoku.ink/preprod/try](https://app.yakusoku.ink/preprod/try): a funded Preprod wallet in one click, no extension. |
| **Docs** | [docs.yakusoku.ink](https://docs.yakusoku.ink/docs), also as one text file: [llms-full.txt](https://docs.yakusoku.ink/llms-full.txt). |

## The problem

A Cardano project's money usually sits in a wallet that whoever holds the keys can empty. On 7 September 2026, Empowa [disclosed](https://www.empowa.io/news/community-update-unauthorised-transfers/) that its project wallets were plain seed-phrase wallets created in March 2022. Between November 2025 and June 2026 about 143,700 ada left its treasury wallet. About 36,000 NIGHT from its Midnight airdrop allocation and about 4.24 million EMP, the undistributed rest of its public and ISPO allocations, left too. In the project's words, "no person was authorised to move these assets."

Many projects run the same way today. The founders make a wallet, or a multisig, and share the keys. Payroll is a spreadsheet and a round of manual sends. Team and investor allocations sit in an ordinary wallet, and the unlock schedule lives in a blog post. A vote happens on a forum, then someone with the keys pays out. Contributors and holders find out what happened from screenshots.

A multisig answers one question: who signs. It cannot say who may be paid, how much per month, when an allocation unlocks, or that only a passed vote can spend. Nobody outside the signers can check any of it. When the keys change hands, or one person keeps them, every promise is only as good as that person.

## The idea

Yakusoku turns those promises into the treasury's spending rules. The signers write them once: who signs, the threshold, approved payees and their totals, caps per day, week or 30 days, extra approvals above an amount, an end date and where leftovers go. Cardano then checks every way money leaves against them. Pay runs, cards, vesting, a token's supply, reward lists and voted payments all spend through the same rules. A rule can change only after a notice period, in public.

The signers' job becomes reviewing real transactions instead of trusting each other. A contributor accepts terms with their own wallet and later downloads a payslip. A holder sees exactly what unlocks and when. Anyone can open a receipt and see who approved a payment and which rule allowed it.

**One journey on Preprod, from real transactions.** Keta Studio is a demonstration company account run with test wallets.

1. It [opened](https://preprod.cardanoscan.io/transaction/e3862d75851ea5fa9fe72a9a04520c93d17b378efe6bc709884a0043f116a8cd) in six transactions and took a [deposit](https://preprod.cardanoscan.io/transaction/1f8a21d45a187f22adc382fc6321ea1051e1ebc29f4db319f46e9b1b01ce15a1).
2. It paid Kojo Mensah's invoice, ₳2.40, with [two signatures](https://preprod.cardanoscan.io/transaction/85d3fe0de2c737850c50447e68d9329fa2e251c1a0c4539ace7145a034613b34). The invoice file's SHA-256 is in the transaction metadata.
3. The signers proposed a new rule, 2 of 3 signatures, and [applied it](https://preprod.cardanoscan.io/transaction/306e6562d230ef6767cfe3217124632208b8940282436f77d67e041f08dd7963) after the notice period. They then set the ADA limit to ₳100 a period, [the same way](https://preprod.cardanoscan.io/transaction/97ab7f8a6cdf0b7ee5f2e31d9015bfe35764bae9ae1e72d725c45570bba6783a).
4. One signer [paused](https://preprod.cardanoscan.io/transaction/cc6438a8efafcfa36efaaede7fe00bb4b304e0e460a2805310fa354d8ee80ad3) every payment and the account [resumed](https://preprod.cardanoscan.io/transaction/226822b7431a67b8acca11e7c5f6f155ec044d2020e176cea3696103c058ae48).
5. Anyone can open the [public receipt](https://app.yakusoku.ink/preprod/explore/proof?receipt=85d3fe0de2c737850c50447e68d9329fa2e251c1a0c4539ace7145a034613b34) for the invoice payment.

<p align="center"><a href="https://app.yakusoku.ink/preprod/explore/proof?receipt=85d3fe0de2c737850c50447e68d9329fa2e251c1a0c4539ace7145a034613b34"><img src=".github/assets/captures/receipt.png" width="760" alt="Public receipt for Keta Studio's ₳2.40 invoice payment, confirmed on Preprod in block 5522092"></a></p>

## Demo video

<p align="center"><a href="https://app.yakusoku.ink/preprod/try"><img src=".github/assets/demo-cover.png" width="760" alt="Try Yakusoku live on Preprod: a funded test wallet in one click"></a></p>

The cover opens the live app rather than a recording. Follow the proof yourself:

1. Open [the Try page](https://app.yakusoku.ink/preprod/try) and press **Make my test wallet**. It makes a Preprod wallet for your browser, signs you in and sends it test ada, tUSDM and LEAF.
2. On [Lumen Works' token page](https://app.yakusoku.ink/preprod/lumen-works/launch#trade), buy SPRK. The order goes to Minswap's order contract and Minswap's batcher fills it, about 30 seconds on 13 Dec; the trade then shows on the price chart. **Cancel** under "Your open orders" returns everything in an order that hasn't filled.
3. Open [Explorer](https://app.yakusoku.ink/preprod/explore/proof) and follow any payment to its receipt.
4. Read [Canopy Commons' proposals](https://app.yakusoku.ink/preprod/canopy-commons/govern), where LEAF holders vote on payments.
5. [Start a project](https://app.yakusoku.ink/preprod/new) of your own: name the signers, set the rules and sign the opening with the test wallet.

## How it works

<p align="center"><a href="https://docs.yakusoku.ink/docs/architecture"><picture><source media="(prefers-color-scheme: dark)" srcset=".github/assets/system-dark.png"><img src=".github/assets/system-light.png" width="100%" alt="System map: browser and wallet, the Next.js server, Demeter and Koios, and the Yakusoku, Contracts Library and Minswap scripts on Cardano Preprod"></picture></a></p>
<p align="center"><a href="https://docs.yakusoku.ink/docs/architecture">Open the detailed map</a> · <a href=".github/diagrams/readme-system.mmd">Edit the Mermaid source</a></p>

The browser asks the server for a transaction. The [builders](off-chain/src/account) read the account from the chain and return it unsigned; the person's own wallet signs. The server [submits and reconciles it](web/lib/server/operations.ts). Private records (agreements, drafts, sessions) live in Postgres or an embedded PGlite. Rules and money live only on Cardano.

<p align="center"><a href="https://docs.yakusoku.ink/docs/architecture"><picture><source media="(prefers-color-scheme: dark)" srcset=".github/assets/payment-dark.png"><img src=".github/assets/payment-light.png" width="100%" alt="One payment: built against the live rules, refused early if it breaks one, signed, checked on chain, then given a public receipt"></picture></a></p>
<p align="center"><a href="https://docs.yakusoku.ink/docs/architecture">Open the detailed map</a> · <a href=".github/diagrams/readme-payment.mmd">Edit the Mermaid source</a></p>

| Built on | What it does here | Where |
|---|---|---|
| [cardano-init](https://github.com/input-output-hk/cardano-init) | Generated the repository: the [first commit](https://github.com/Blockchain-Oracle/yakusoku/commit/54752d8), the Justfiles and the on-chain, off-chain and devnet layout. | [Justfile](Justfile) |
| Contracts Library v0.2.0 (Aiken and MeshJS) | Smart wallet holding the balance; Settings records for signers and terms; vesting; allow-list; fee cap; deposit list; card spending limits; DAO stake, proposal and vote; event-triggered bond. | [scripts.ts](off-chain/src/account/scripts.ts), [cards.ts](off-chain/src/account/cards.ts), [dao.ts](off-chain/src/account/dao.ts) |
| Aiken, Plutus V3 | The project's own 22 validators. | [on-chain/validators](on-chain/validators) |
| Mesh SDK 2.0.1 | Transaction building and the wallet interface. | [off-chain/package.json](off-chain/package.json) |
| Demeter (Blockfrost-compatible) | Chain reads and submission, with one externally supplied key. | [chain.ts](web/lib/server/chain.ts) |
| Koios | Minswap pool history and Cardano governance actions, no key. | [swap.ts](web/lib/server/swap.ts) |
| Minswap V2 | The token's pool and the order contract that Buy and Sell use. | [minswap-order.ts](off-chain/src/account/minswap-order.ts) |
| Yaci DevKit 0.12.0 | A throwaway local network for the end-to-end tests. | [devnet](devnet) |

## Everything Yakusoku does

The app has six places: **Treasury, Governance, Launchpad, My wallet, Rewards** and **Explorer** ([product-nav.ts](web/lib/product-nav.ts)). Inside a project: Treasury, Payroll, Token, Governance, Rewards and Agents ([project-nav.ts](web/lib/project-nav.ts)).

<details>
<summary><b>Try and the guest wallet</b>: a funded Preprod wallet in one click</summary>

- [`/preprod/try`](web/app/%5Bnetwork%5D/try/page.tsx) offers **Make my test wallet** or **Use my own wallet**. The first time a wallet is ready, a seven-step tour opens in a modal, one place per step with a link to it ([try-tour.tsx](web/components/app/try-tour.tsx)), and the page keeps a short list of six things to try.
- The server makes a key, seals it with AES-256-GCM in `guest_wallets` and gives the browser an httpOnly cookie for 60 days ([guest-wallets.ts](web/lib/server/guest-wallets.ts)).
- The page registers a CIP-30 wallet, "Yakusoku guest", on Preprod pages only ([guest-wallet.tsx](web/components/app/guest-wallet.tsx)).
- It is funded with 250 test ada, plus 25 tUSDM and 100 LEAF while the app's drip holds them ([drip.ts](web/lib/server/drip.ts)). At most 30 new wallets per IP address an hour, and 60 a day in all.

</details>

<details>
<summary><b>Treasury</b>: open a project, its rules, people, statements, pause</summary>

| What a person can do | Code |
|---|---|
| **Start a project** as Team payroll, Treasury-funded team, Company, Community DAO, Token project or Own rules. Opening costs about ₳151 besides the opening deposit; about ₳127 comes back if the account closes. | [start.tsx](web/components/app/create/start.tsx), [draft.ts](web/lib/draft.ts), [create.ts](off-chain/src/account/create.ts) |
| Browse **Projects** by kind; open a project's overview: "Who can move money?", **View public rules**, balance, **Add money**, **Send**. | [projects](web/app/%5Bnetwork%5D/projects/page.tsx), [overview](web/app/%5Bnetwork%5D/%5Bproject%5D/page.tsx) |
| See signers, overseers and a rule change waiting out its notice period; **Pause payments** and **Resume payments**. | [people](web/app/%5Bnetwork%5D/%5Bproject%5D/people/page.tsx) |
| Give app roles (proposer, bookkeeper, viewer) that never replace an on-chain signer. | [access.ts](web/lib/server/access.ts) |
| Export a statement as PDF, a journal, or for Xero, QuickBooks or Koinly. | [export route](web/app/%5Bnetwork%5D/%5Bproject%5D/activity/statement/export/route.ts) |
| Signers and overseers download the account's command-line client as a ZIP, to run the account without the app. | [proof package](web/app/%5Bnetwork%5D/%5Bproject%5D/proof/package/route.ts) |

</details>

<details>
<summary><b>Payroll and payments</b>: agreements, pay runs, invoices, grants, signer review</summary>

| What a person can do | Code |
|---|---|
| Add a person on fixed, per-task or milestone pay; **Send invitation** or **Create invite link**. The payee will **Accept and sign** with the wallet that receives the pay. | [add.tsx](web/components/app/payroll/add.tsx), [accept.tsx](web/app/%5Bnetwork%5D/join/pay/%5Bcode%5D/accept.tsx) |
| **Approve and pay** a pay run: everyone due, in one transaction, with the run file's SHA-256 attached. | [run.tsx](web/components/app/payroll/run.tsx), [pay-agreements.ts](web/lib/server/pay-agreements.ts) |
| Draft a payment with an optional file or link fingerprint; payees **Request payment**; signers fund milestone grants a reviewer releases. | [new-payment.tsx](web/components/app/pay/new-payment.tsx), [milestone.ts](off-chain/src/account/milestone.ts) |
| Review the real outputs and fee, then **Sign with** a wallet or **Decline payment**; download a receipt PDF and payslips. | [sign-panel.tsx](web/components/app/pay/sign-panel.tsx) |
| As a payee, see what you are owed and your own payslips only. | [My pay](web/app/%5Bnetwork%5D/explore/wallet/pay/page.tsx) |

</details>

<details>
<summary><b>Cards and AI agents</b>: allowances for people and assistants, over MCP</summary>

| What a person can do | Code |
|---|---|
| Issue a card: holder, limit per day, week or 30 days, **Only these** payees, an end date. Each card is its own library smart wallet with a spending-period limit and a fee cap. | [issue-card.tsx](web/components/app/cards/issue-card.tsx), [cards.ts](off-chain/src/account/cards.ts) |
| **Fund the card**, **Top up**, **Revoke** (everything goes home). | [card-actions.tsx](web/components/app/cards/card-actions.tsx) |
| Connect an assistant to read, propose or pay. [`mcp/launch.mjs`](mcp/launch.mjs) gets a one-hour grant through a loopback callback. | [agents page](web/app/%5Bnetwork%5D/%5Bproject%5D/agents/page.tsx), [token route](web/app/api/oauth/token/route.ts) |
| Tools `read`, `propose` (moves no funds), `pay` and `status`. Paying needs an unexpired card, a named payee and allowance left; mainnet is refused. | [agent-tools.ts](web/lib/server/agent-tools.ts), [agent-rules.ts](web/lib/agent-rules.ts) |

</details>

<details>
<summary><b>Launchpad and trading</b>: supply, allocations, vesting, the pool, Buy and Sell</summary>

| What a person can do | Code |
|---|---|
| Plan a token: supply, team and investor vesting, liquidity, airdrop and campaign shares. | [launch-plan.tsx](web/components/app/discover/launch-plan.tsx), [launch-budget.ts](web/lib/launch-budget.ts) |
| Issue it once: a CIP-68 policy that mints only by spending a seed, with the team's approval. | [launch.ak](on-chain/validators/launch.ak), [launch.ts](off-chain/src/account/launch.ts) |
| Vesting, timed locks and continuous pay, with CSV import, a cliff and who may stop it (nobody, or the account). | [new-vesting.tsx](web/components/app/vesting/new-vesting.tsx), [schedules.ak](on-chain/validators/schedules.ak) |
| **Create pool and lock LP**: a Minswap V2 pool funded from the treasury, its LP tokens locked in a vesting script. | [pool.ts](off-chain/src/account/pool.ts) |
| Buy and Sell with live quotes, price impact, the ₳2 Minswap order fee, the ₳2 deposit that comes back with the result, and a 1, 2 or 5% price limit; **Cancel** under "Your open orders". Preprod only. | [trade.tsx](web/components/app/discover/trade.tsx), [swap.ts](web/lib/server/swap.ts), [minswap-order.ts](off-chain/src/account/minswap-order.ts) |
| Signers **Manage this token** from its page: what holders check (supply issued once, first distribution, schedules, a Minswap pool, locked LP, the rule-change notice, name and artwork), each with its proof or next move; the project's share of the pool; and Send, Vest or stream, Airdrop to a list, Run a reward campaign and Lock LP tokens. | [token-console.tsx](web/components/app/discover/token-console.tsx) |

<p align="center"><img src=".github/assets/captures/token-trade.png" width="720" alt="Lumen Works token page on Preprod: Trade SPRK with Buy and Sell, a fixed supply of 1,000,000 SPRK and 11 holder wallets"></p>

</details>

<details>
<summary><b>Rewards</b>: campaigns, memberships, airdrops</summary>

| What a person can do | Code |
|---|---|
| **Fund a campaign**, publish "Who earned a reward?", and let each wallet claim. | [campaigns.tsx](web/components/app/campaigns.tsx), [claims.ak](on-chain/validators/claims.ak) |
| **Join this season** with a deposit, collect rewards, **Redeem balance for ADA**. Built on the library's event-triggered bond over CIP-113. | [membership.tsx](web/components/app/membership.tsx), [membership.ts](off-chain/src/account/membership.ts) |
| Airdrops from Merkle Patricia Forestry shards, from the command line. | [airdrop.ak](on-chain/validators/airdrop.ak) |

</details>

<details>
<summary><b>Governance</b>: holder votes that control the treasury</summary>

| What a person can do | Code |
|---|---|
| Stake the project token, propose a payment, co-sign, vote and count; stewards execute what passed. | [govern.ts](web/lib/server/govern.ts), [dao.ts](off-chain/src/account/dao.ts) |
| In a community account every payment needs `dao_execute`, which pays exactly what the winning proposal said. | [rules.ak](on-chain/validators/rules.ak), [dao.ak](on-chain/validators/dao.ak) |
| Read Cardano governance actions in Explorer. | [cardano-actions.ts](web/lib/server/cardano-actions.ts) |

<p align="center"><img src=".github/assets/captures/governance.png" width="720" alt="Canopy Commons governance on Preprod: three proposals in voting, 15 holder wallets, 9 stakers"></p>

</details>

<details>
<summary><b>My wallet and Explorer</b>: documents, test funds, public proof</summary>

| What a person can do | Code |
|---|---|
| My wallet: cards, votes, membership, approvals, payments, documents; **Check a wallet**; **Get test funds** on Preprod. | [inbox.tsx](web/components/app/inbox.tsx), [test-funds.tsx](web/components/app/test-funds.tsx) |
| Any project's public proof: history, who can move money, the rules, every check as CSV. | [proof page](web/app/%5Bnetwork%5D/%5Bproject%5D/proof/page.tsx) |
| A receipt for any transaction hash, with explorer links; eleven guides. | [wallet-report.ts](web/lib/wallet-report.ts), [guides.ts](web/lib/guides.ts) |

</details>

<details>
<summary><b>Command line</b>: every account operation</summary>

[`cli.ts`](off-chain/src/cli.ts) has 66 commands. Revenue sweeps, points, bonds, delegation and closing an account have no web screen.

```bash
just -f off-chain/Justfile open accounts/example.json   # six transactions
just -f off-chain/Justfile yk pay example <address>=10 --sign <signer> <signer>
just -f off-chain/Justfile yk pause example
just -f off-chain/Justfile yk help
```

</details>

## Under the hood

<details>
<summary><b>Money leaves only within the rules</b></summary>

A consumed seed gives each account its control NFT ([account.ak](on-chain/validators/account.ak)). The library smart wallet holds the balance and runs the scripts the terms name. [`account_rules`](on-chain/validators/rules.ak) checks that the rules are current, the account isn't paused, the end date hasn't passed, a community payment was voted, schedules are well formed, every asset's period cap and approval tier holds, and no payee goes over their total. The library allow-list and fee cap run beside it. All 24 scripts are derived in [scripts.ts](off-chain/src/account/scripts.ts).

</details>

<details>
<summary><b>Rules change only in the open</b></summary>

Signers and terms are two Contracts Library Settings records. Signers propose a change ([`team_auth`](on-chain/validators/account.ak)); it applies only after the notice period and can't close the record early ([`apply_no_close`](on-chain/validators/account.ak)). The wallet admin (`account_admin`) swaps rules only to the exact new terms and closes only to the return address.

</details>

<details>
<summary><b>Refused before anyone signs</b></summary>

The builders check a payment against the live rules and explain a failure in a sentence: "This would bring this period's spending to ₳160, past its cap of ₳150." ([pay.ts](off-chain/src/account/pay.ts)). [refusals.ts](off-chain/src/account/refusals.ts) maps each of the validators' 119 trace labels to a sentence, so a node refusal reads the same way.

</details>

<details>
<summary><b>Schedules, grants, claims and tokens keep their promises</b></summary>

| Promise | Kept by |
|---|---|
| Vesting and locks pay out, and whatever leaves goes home | [`stream`, `homebound`, `return_to_account`](on-chain/validators/schedules.ak) |
| Grant tranches release when enough reviewers, or the arbiter, sign, with the evidence's fingerprint | [`milestone`](on-chain/validators/milestone.ak) |
| A claim season posts a cumulative root, then waits out a dispute window | [`claims`, `revenue_in`](on-chain/validators/claims.ak) |
| An airdrop pays each listed claimant once | [`airdrop`](on-chain/validators/airdrop.ak) |
| A token is minted once, with team approval | [`token_policy`](on-chain/validators/launch.ak) |
| A DAO payment does exactly what the winning proposal said | [`dao_execute`](on-chain/validators/dao.ak) |
| A card stops when the account pauses, the card is frozen or it expires; any one signer can revoke it, and everything goes home | [`card_rules`, `allowance_admin`](on-chain/validators/rules.ak) |

</details>

<details>
<summary><b>Keys stay with their owners</b></summary>

People sign in their own CIP-30 wallet. The server keeps a key only for Preprod guest wallets, hosted test agent wallets and Preprod practice signers, each sealed with AES-256-GCM under a key derived from `AGENT_KEY_SECRET` ([work-requests.ts](web/lib/server/work-requests.ts)). Hosted agent wallets refuse mainnet ([agents.ts](web/lib/server/agents.ts)); the test-funds drip runs only on Preprod ([drip.ts](web/lib/server/drip.ts)).

</details>

<details>
<summary><b>Nothing is sent twice</b></summary>

The signed transaction and its hash are stored before submission. A submitted one is looked up on chain before anything new is built, and its effects apply once ([operations.ts](web/lib/server/operations.ts)). The chain follower detects rollbacks and rewinds ([follower](web/lib/follower/index.ts)).

</details>

## How Yakusoku meets the hackathon

The brief: “Ship a DeFi dApp or protocol that holds up on mainnet.” Among its examples are “Token launches and vesting; DAO treasuries; Multisig smart wallets; … Payments and escrow.” Yakusoku puts those four in one account. It also opens and trades a Minswap V2 pool, holds tUSDM under per-asset caps, and stakes the project token for votes. It does not lend.

| Rule or criterion (verbatim) | How Yakusoku meets it | Where to check |
|---|---|---|
| “Technical execution: Architecture, code quality, engineering.” | 22 validators composed with the library; one set of builders behind the app, the CLI and MCP; reconciliation by hash; 116 transactions measured against protocol limits. | [on-chain](on-chain/validators), [off-chain/src/account](off-chain/src/account), [measurements.json](deployments/measurements.json) |
| “Innovation and real world applicability.” | Rules on where money goes, not only who signs, across payroll, cards, AI agents, token launch, rewards and votes; public receipts for outsiders. | [The problem](#the-problem), [the Keta journey](#the-idea) |
| “Completion: Is the project complete?” | Live on Preprod with three demonstration projects, trading and a one-click wallet. | [Proof](#proof), [app.yakusoku.ink/preprod/try](https://app.yakusoku.ink/preprod/try) |
| “Security: Is the protocol secure?” | 250 Aiken tests, 169 of them refusals; pause; notice periods; refusals before signing; no server keys on mainnet. | [Under the hood](#under-the-hood), [Tests](#tests-and-ci) |
| “Tools: Does the protocol use the designated tools correctly?” · event page: “Does the protocol use cardano-init and ContractsLibrary correctly?” | Generated by cardano-init; the account is a library smart wallet with library Settings, vesting, allow-list, fee cap, DAO and bond. | [first commit](https://github.com/Blockchain-Oracle/yakusoku/commit/54752d8), [scripts.ts](off-chain/src/account/scripts.ts) |
| “Have as the first commit of the repository a project generated by https://github.com/input-output-hk/cardano-init, and use https://github.com/input-output-hk/contracts-library to create the project.” | First commit `54752d8`, 10 Dec 2026 14:10 UTC. Library pinned at v0.2.0 in Aiken and MeshJS. | [aiken.toml](on-chain/aiken.toml), [off-chain/package.json](off-chain/package.json) |
| “Pass ‘just build’ and ‘just test’, including the devnet end-to-end tests, and include tests written by the team for its own validators.” | `just test` runs Aiken, off-chain, web and the devnet suite on a throwaway Yaci network. | [Justfile](Justfile), [devnet-test.sh](devnet/scripts/devnet-test.sh) |
| “Have its validators deployed to the Cardano preprod network, with the deployed script addresses and policy IDs listed in the README.” | All 24 scripts with hashes, policy IDs, addresses and reference scripts. | [Deployment on Preprod](#deployment-on-preprod) |
| “Include a frontend that runs against preprod with a single command documented in the README (e.g. ‘just frontend’), with a ‘.env.example’ file, and that accepts an externally provided preprod provider key (e.g. Blockfrost or Koios).” | `just frontend`, with `DEMETER_API_KEY` (a Blockfrost-compatible Demeter key) in `.env.local`. | [Run against Preprod](#run-against-preprod), [.env.example](.env.example) |
| “Be developed in a public GitHub repository created after the start of the Hackathon Period, December 10th 12 pm, UTC-0, and kept public from its creation.” | Public repository created 10 Dec 2026, 14:10 UTC. | [Repository](https://github.com/Blockchain-Oracle/yakusoku) |
| “Include the team members and a project overview, in addition to deployment details.” | Team and overview at the top; deployment below. | [At a glance](#at-a-glance), [Deployment](#deployment-on-preprod) |

## Proof

These are demonstration projects run on Preprod with dedicated test wallets, so the counts are test activity. Times are UTC, read back from the chain through Koios and Demeter on 13 Dec 2026. Any hash also opens as a receipt at `app.yakusoku.ink/preprod/explore/proof?receipt=<hash>`.

| Time | What happened | Transaction |
|---|---|---|
| 12 Dec 20:27–20:29 | The deployment account `yakusoku` opens: seeds, reference scripts, control NFT, signers and terms records, rule scripts, smart wallet | [1](https://preprod.cardanoscan.io/transaction/99b4a25f8248b6dd6758c4531eb5878d33919ea54d30408989e7060caf4863e0) · [2](https://preprod.cardanoscan.io/transaction/0b7fa0446a40d1a3e1857fce5d8676308cf53b77bc6eb5d25ad027591e0885c1) · [3](https://preprod.cardanoscan.io/transaction/13fbcbcd9ff80a9a35f3083b1a51cdc994fbdad028aadae37166fffb367463a7) · [4](https://preprod.cardanoscan.io/transaction/e7ab304e063eb169809ed988fc93ce0600b6baf7c04b0c55ccd927023b0e21ba) · [5](https://preprod.cardanoscan.io/transaction/8e7c6c030bd953fce9d18dab573679ce008f1605608a13f58bdcf1666cedbc15) · [6](https://preprod.cardanoscan.io/transaction/c2f40620eac1435a176ace1044e6babfbd83703ecf624c165387640f1e4e7128) |
| 12 Dec 22:43–23:28 | Keta Studio pays an invoice with two signatures and a ₳16 workshop fee with three, changes its signers and limit after notice, pauses and resumes | [the journey above](#the-idea), [₳16 payment](https://preprod.cardanoscan.io/transaction/94b621456fc2db11102fc4c3b136e27acace536cffded9bd663dbcadf867064c) |
| 13 Dec 00:00 | Lumen Works issues 1,000,000 SPRK | [`4e5d1103…`](https://preprod.cardanoscan.io/transaction/4e5d11031872931616da1ed067758f68c313b5ed69e4d5fcd64a16aa1858ba1b) |
| 13 Dec 00:02 | One payment sends 245,350 SPRK to 11 founding wallets | [`c5cee8c4…`](https://preprod.cardanoscan.io/transaction/c5cee8c4c90a96811901d50053c5fabd791fd94b0ffca9e8fb8087db8aa06b77) |
| 13 Dec 00:06 | Lumen opens its Screening club membership; Noor joins at 00:20 | [`6082a7d1…`](https://preprod.cardanoscan.io/transaction/6082a7d1b9d9bbf2e16c5c61b2a653b86f2ad8d28204d74c4cd8e36b42596316), [`dde06977…`](https://preprod.cardanoscan.io/transaction/dde069770d4469501ef9068b1b34013539515fb616c579207643ea02bb98930e) |
| 13 Dec 00:20 | Minswap V2 pool opened with ₳76 and 38,000 SPRK; 1,699,402 LP tokens locked until 27 Jan 2027 | [`27ad256a…`](https://preprod.cardanoscan.io/transaction/27ad256a85d083a514640ec5955720fa76f76a4382be0f4e88283e72cfefdc64) |
| 13 Dec 00:22–00:27 | Lumen funds its Screening volunteers campaign; Dayo and Nia claim | [`69e0db2b…`](https://preprod.cardanoscan.io/transaction/69e0db2b6b56788f5f9c753efea13c235ae341e6aaac0d3902dc11f46521b724), [`ac25f9ac…`](https://preprod.cardanoscan.io/transaction/ac25f9ace5de30b56344b95155f66a6879ecd1ec5697fa1217a53b6b4c287646), [`175d735c…`](https://preprod.cardanoscan.io/transaction/175d735c35d8bcc1b86631faed1734c308fd8d8c7020b31fb6ab15d9a192e595) |
| 13 Dec 00:00–00:01 | Canopy Commons issues 1,000,000 LEAF and sends it to founding wallets in one payment | [`08457637…`](https://preprod.cardanoscan.io/transaction/0845763712bb5307adde53f568ab82605bd17e275d1a6abb031109e1b580c45a), [`7d3f8885…`](https://preprod.cardanoscan.io/transaction/7d3f88857c05dc398beac2151db1129068e50fcaa0ae59dbd98ec58d93145351) |
| 13 Dec 00:05–00:10 | Kofi stakes LEAF; Abena proposes "Fund 24 shade trees for the east footpath"; Noor votes Yes (19 votes on three proposals in all) | [`723d15f5…`](https://preprod.cardanoscan.io/transaction/723d15f56546fee742e47a851371a155a10f1224d18a4771cb6477d14d66ea50), [`a87358c6…`](https://preprod.cardanoscan.io/transaction/a87358c64f0c00abdd3c5d70e843e9e04001c39db131dcb96022e03ecf24fe4d), [`68926a21…`](https://preprod.cardanoscan.io/transaction/68926a21658fea580ca1ccbafd17a18a9ccb5bd7747830e061385f273e01eda4) |
| 13 Dec 00:29 | Canopy's field budget account closes: its ada goes to the return address and the wallet token is burned | [`0004de81…`](https://preprod.cardanoscan.io/transaction/0004de81923a7de2b92e4f0378f6a435c7fab07b14f513d15e90ca8c2d4f32c4) |
| 13 Dec 02:27–02:29 | A one-click guest wallet places a ₳10 SPRK buy at Minswap's order contract, then cancels it; the ₳12 order comes back less the fee | [`75174078…`](https://preprod.cardanoscan.io/transaction/751740781370e6132cc2c12f08f12f45b1a4a04b40a8c0bc5c9af9bca4be30eb), [`c54add3b…`](https://preprod.cardanoscan.io/transaction/c54add3b095cc011713365dcff5f2113da4e7103364daa2e4ce463098330f4b2) |
| 13 Dec 03:04–03:34 | A one-click guest wallet, with no extension, opens Pier Coin Club in six transactions, reserves its PIER token, waits out the 10-minute notice to accept it, then issues 1,000,000 PIER | [`93c81852…`](https://preprod.cardanoscan.io/transaction/93c8185210742ac0e18cb3b3c627d7911874a4c84605a93fd8c692f0e45a9340) to [`908c3c0c…`](https://preprod.cardanoscan.io/transaction/908c3c0c199e97a64b10df653042655154a544882635c345e33480be0761d492), [`0420b611…`](https://preprod.cardanoscan.io/transaction/0420b611571419ce643aa3ba9a0eba859c3505d857bdbe27a21123c5360fdbd0), [`7e2d9840…`](https://preprod.cardanoscan.io/transaction/7e2d98407d58dbc87e22a1cb7b9cdc18bc79dc2457e5c7d883b191a1468480c9), [`3ca64856…`](https://preprod.cardanoscan.io/transaction/3ca6485661a453b831a5899a60fa6b5295ddc0116453fb3cc578986eb426cdd6) |
| 13 Dec 05:37 | A one-click guest wallet buys SPRK for ₳5 on the token page; Minswap's batcher fills the order 31 seconds later, paying the 2,339 SPRK the panel quoted and the ₳2 deposit back | [`36b9998d…`](https://preprod.cardanoscan.io/transaction/36b9998d78b1774419d514ae17daec1d33f17db3edfb29b4a44bfa4664eafe97), [`3dfa2a88…`](https://preprod.cardanoscan.io/transaction/3dfa2a88e3189c98d02b08ae17a26978638944e37d7b4e1bb75fb4d76c61ff4e) |

After that fill the SPRK pool held 35,661 SPRK ([`3dfa2a88…#1`](https://preprod.cardanoscan.io/transaction/3dfa2a88e3189c98d02b08ae17a26978638944e37d7b4e1bb75fb4d76c61ff4e)); the panel reads the pool's current output on every block.

### Tests and CI

| Suite | Result | Run |
|---|---|---|
| Aiken (`cd on-chain && aiken check`) | 250 tests pass: 249 unit, 1 property; 169 expect a refusal | 13 Dec 2026 |
| Off-chain unit (vitest) | 22 pass | 13 Dec 2026 |
| Web unit (vitest) | 154 pass, 1 skipped, in 36 files | 13 Dec 2026 |
| Full `just build`, `CARDANO_INIT_REQUIRE_DEVNET=1 just test`, then `just frontend` | Every stage passes: the three suites above, then 69 off-chain cases (22 unit, 47 end to end) in 8 files on a fresh Yaci network (35 minutes), then the built app's `/api/health` and a live Preprod block (5,522,974) | 13 Dec 2026, commit `2eef611`, clean Linux container (x86_64, Node 22.24.0) |

[CI](.github/workflows/ci.yml) builds [ci/Dockerfile](ci/Dockerfile) (Node 22, just 1.58.0, Aiken 1.1.24, Yaci DevKit 0.12.0) and runs [ci/run.sh](ci/run.sh): `just build`, then `CARDANO_INIT_REQUIRE_DEVNET=1 just test`, then `just frontend` against Preprod when a key is given.

## Deployment on Preprod

Network magic **1**. The [deployment record](deployments/preprod.json) describes the account derived at commit `2fe7788`; its six opening transactions are the first row under [Proof](#proof). Four reference scripts are stored on chain. Every project opened in the app derives its own scripts the same way.

<details open>
<summary>All 24 applied script hashes, policy IDs, addresses and references</summary>

<!-- deployments:preprod:start -->
Applied to the `yakusoku` account (control policy `55c1b15ffce63299d37422159a05be30af1e193d1d4190e4b1f9cacf`), written by `just -f off-chain/Justfile deploy preprod` at commit `2fe7788`. Check it against your checkout with `just test-deployment preprod`.

| Script | What it does | Hash | Hash is policy ID | Address | Reference script | Bytes |
|---|---|---|---|---|---|---|
| `account` | Control policy: mints the account's one control NFT from a seed. Every other script is applied to it. | `55c1b15ffce63299d37422159a05be30af1e193d1d4190e4b1f9cacf` | Yes | [addr_test1wp2urv2llnnr9xwnws3ptxs9hcc278se85w5ry8yk8uu4ncu0z7qp](https://preprod.cardanoscan.io/address/addr_test1wp2urv2llnnr9xwnws3ptxs9hcc278se85w5ry8yk8uu4ncu0z7qp) | [0b7fa0446a…#1](https://preprod.cardanoscan.io/transaction/0b7fa0446a40d1a3e1857fce5d8676308cf53b77bc6eb5d25ad027591e0885c1) | 7026 |
| `teamAuth` | Lets the signers propose a change to the signers or terms record. | `ef2a7b3048771854d4487b4ac3862268d53d5c23330e8e3cb9e84dc2` | – | – | – | 4008 |
| `applyNoClose` | Applies a proposed change once the notice period is over; can't close a record early. | `81f1c112453a84b0dabf0d73ac88c6accde5841fd51406e134fe2ce8` | – | – | – | 1948 |
| `accountAdmin` | Wallet admin: swaps the rules only to the exact new terms, closes only to the return address. | `a78a4d74e5d14e5dec8e5e00939e303cd8e491f56d69369999f3674a` | – | – | – | 6280 |
| `stakeGuard` | Stake credential of every account address: delegation needs the signers' threshold, rewards only go home. | `bddf8d75a7e45e1f3081cbe0ea3acdb5d15b49286e5c27a1dc73d869` | – | – | – | 5899 |
| `store` | Holds the account's reference scripts; one leaves only by sending its ada home. | `ce9924898786c86911a95cbefd20071abbf53f8a096b1b84f7e8e2e2` | – | [addr_test1wr8fjfyfs7rvs6g349wtalfqqudthafl3gykkxuy7l5w9csmravqp](https://preprod.cardanoscan.io/address/addr_test1wr8fjfyfs7rvs6g349wtalfqqudthafl3gykkxuy7l5w9csmravqp) | – | 5721 |
| `stream` | Holds vesting streams and token locks, paying out on their schedule. | `e64923030dd77506a83bb210e52684fb2b98bc2e63b1222ee568ab30` | – | [addr_test1xrnyjgcrphth2p4g8weppefxsnajhx9u9e3mzg3wu452kv9am7xhtflytc0npqwtur4r4nd469d5j2rwtsn6rhrnmp5sjxxe8l](https://preprod.cardanoscan.io/address/addr_test1xrnyjgcrphth2p4g8weppefxsnajhx9u9e3mzg3wu452kv9am7xhtflytc0npqwtur4r4nd469d5j2rwtsn6rhrnmp5sjxxe8l) | – | 7802 |
| `milestone` | Holds grant tranches; releases one when enough reviewers or the arbiter sign, with the evidence's fingerprint. | `6eaaf964b3f924b8e547add6af946fcf5b8276e2972ce5ea7480b397` | – | [addr_test1xph247tyk0ujfw89g7kadtu5dl84hqnku2tjee02wjqt89aam7xhtflytc0npqwtur4r4nd469d5j2rwtsn6rhrnmp5svpnv6e](https://preprod.cardanoscan.io/address/addr_test1xph247tyk0ujfw89g7kadtu5dl84hqnku2tjee02wjqt89aam7xhtflytc0npqwtur4r4nd469d5j2rwtsn6rhrnmp5svpnv6e) | – | 5865 |
| `airdrop` | Airdrop shards: pays each listed claimant once; after the end, the rest goes home. | `2d9d3e5886dcd5d82f844404e709fbc1450a4423e6053908e8dad630` | Yes | [addr_test1xqke60jcsmwdtkp0s3zqfecfl0q52zjyy0nq2wggarddvv9am7xhtflytc0npqwtur4r4nd469d5j2rwtsn6rhrnmp5sx04mkh](https://preprod.cardanoscan.io/address/addr_test1xqke60jcsmwdtkp0s3zqfecfl0q52zjyy0nq2wggarddvv9am7xhtflytc0npqwtur4r4nd469d5j2rwtsn6rhrnmp5sx04mkh) | – | 11007 |
| `points` | Mints the points a payment into the wallet earns, and burns them. | `866001eeb360144bea68bb446f22e3cd7ab2eac4f8ead9201b126a44` | Yes | – | – | 3462 |
| `home` | Locker of every vesting the account makes: what leaves arrives home. | `24c7d6fad17707f760bb2dbcedffe93237f4af5ee28a67122e147400` | – | – | – | 4782 |
| `homebound` | Where accepted points or coupons are sent; the only way out is a deposit into the account. | `214dd104a65e89dd9610f4b34fd345d891c1f8ac8038077fb8df28d2` | – | [addr_test1xqs5m5gy5e0gnhvkzr6txn7nghvfrs0c4jqrspmlhr0j354am7xhtflytc0npqwtur4r4nd469d5j2rwtsn6rhrnmp5s9639lq](https://preprod.cardanoscan.io/address/addr_test1xqs5m5gy5e0gnhvkzr6txn7nghvfrs0c4jqrspmlhr0j354am7xhtflytc0npqwtur4r4nd469d5j2rwtsn6rhrnmp5s9639lq) | – | 4139 |
| `claims` | Claim seasons: a cumulative root, a dispute window, then each claim paid once. | `ebfb3a340fc09ea41a0cd1630bded276587e308005ac81abb02fd4f1` | Yes | [addr_test1xr4lkw35plqfafq6pngkxz776fm9sl3ssqz6eqdtkqhafudam7xhtflytc0npqwtur4r4nd469d5j2rwtsn6rhrnmp5sjw7zp6](https://preprod.cardanoscan.io/address/addr_test1xr4lkw35plqfafq6pngkxz776fm9sl3ssqz6eqdtkqhafudam7xhtflytc0npqwtur4r4nd469d5j2rwtsn6rhrnmp5sjw7zp6) | – | 13514 |
| `revenueIn` | Receives revenue for a revenue-share season. | `dba3eee9e14ac0c50f9808d13113df4caba413fdcffd048ce26b51e7` | – | [addr_test1xrd68mhfu99vp3g0nqydzvgnmax2hfqnlh8l6pyvuf44reaam7xhtflytc0npqwtur4r4nd469d5j2rwtsn6rhrnmp5scd9puk](https://preprod.cardanoscan.io/address/addr_test1xrd68mhfu99vp3g0nqydzvgnmax2hfqnlh8l6pyvuf44reaam7xhtflytc0npqwtur4r4nd469d5j2rwtsn6rhrnmp5scd9puk) | – | 4806 |
| `allowanceAdmin` | Card admin: any one signer can revoke a card, and everything on it goes home. | `9cb8cda143ff7b27e0f1c12b244e46771f46417df90d2546df7e62ee` | – | – | – | 3196 |
| `bondAdmin` | The account as a membership bond's issuer, limited to what each bond's record allows. | `90db89def03241bb7b025595a88602469aca8a08e4d03e1e15773088` | Yes | – | – | 6634 |
| `signers` | Contracts Library Settings record: who signs and how many must. | `57bfd8c9d44c337bb6c238a29fd79663b1f8c2b0cc440716f67dfd11` | Yes | [addr_test1wptmlkxf63xrx7akcgu2987hje3mr7xzkrxygpck7e7l6ygtzed03](https://preprod.cardanoscan.io/address/addr_test1wptmlkxf63xrx7akcgu2987hje3mr7xzkrxygpck7e7l6ygtzed03) | – | 2641 |
| `terms` | Contracts Library Settings record: payees, caps per period, end date, return address, accepted assets. | `0ebab079e2f785a3f0f728258621259a1ece28b0f717b49a3724950f` | Yes | [addr_test1wq8t4vreutmctgls7u5ztp3pykdpan3gkrm30dy6xujf2rclgf963](https://preprod.cardanoscan.io/address/addr_test1wq8t4vreutmctgls7u5ztp3pykdpan3gkrm30dy6xujf2rclgf963) | – | 2641 |
| `wallet` | Contracts Library smart wallet: holds the balance and runs the rules the terms name. | `e7bbe78bd33854a8703db65df82acf8aef59d9aa6fc18cfa4dcc4e56` | Yes | [addr_test1xrnmheut6vu9f2rs8km9m7p2e79w7kwe4fhurr86fhxyu44am7xhtflytc0npqwtur4r4nd469d5j2rwtsn6rhrnmp5ssrkd0l](https://preprod.cardanoscan.io/address/addr_test1xrnmheut6vu9f2rs8km9m7p2e79w7kwe4fhurr86fhxyu44am7xhtflytc0npqwtur4r4nd469d5j2rwtsn6rhrnmp5ssrkd0l) | [0b7fa0446a…#0](https://preprod.cardanoscan.io/transaction/0b7fa0446a40d1a3e1857fce5d8676308cf53b77bc6eb5d25ad027591e0885c1) | 5926 |
| `vesting` | Contracts Library vesting: allocations that unlock on a schedule. | `22de5b9b3db7c2e9f7cef943d5c8a6e667193114328c9676276a8bb1` | – | [addr_test1xq3dukum8kmu960hemu584wg5mnxwxf3zsege9nkya4ghvdam7xhtflytc0npqwtur4r4nd469d5j2rwtsn6rhrnmp5srm9lmf](https://preprod.cardanoscan.io/address/addr_test1xq3dukum8kmu960hemu584wg5mnxwxf3zsege9nkya4ghvdam7xhtflytc0npqwtur4r4nd469d5j2rwtsn6rhrnmp5srm9lmf) | – | 1889 |
| `accountRules` | The account's main rule: current rules, not paused, before the end date, within caps, voted when required. | `3e8357fa72342290c991e8bbb4f6bc93506ed7336f0ec506b087fcff` | – | – | [8e7c6c030b…#0](https://preprod.cardanoscan.io/transaction/8e7c6c030bd953fce9d18dab573679ce008f1605608a13f58bdcf1666cedbc15) | 11204 |
| `allowList` | Contracts Library allow-list: pays only listed payees. | `9d1b7003d6567e4b017fcef5e2dd39ba8ff1c13cb00efea9da9dcf5f` | – | – | – | 2534 |
| `feeCap` | Contracts Library fee cap: a payment's network fee stays under the cap. | `49625b3411540a18ed4a0098f2fc115851aff1d080a340e70ce5de81` | – | – | – | 1721 |
| `depositList` | Contracts Library deposit list: which assets the treasury accepts. | `767c06ae04a19a4bf11d5d612cf45bffcf7db4fad7586781647312ef` | – | – | [8e7c6c030b…#1](https://preprod.cardanoscan.io/transaction/8e7c6c030bd953fce9d18dab573679ce008f1605608a13f58bdcf1666cedbc15) | 2588 |
<!-- deployments:preprod:end -->

</details>

## Code map

```text
on-chain/            Aiken validators and their tests (cardano-init component)
  validators/          account, rules, schedules, milestone, airdrop, claims, points, launch, dao, bond
  lib/yakusoku/        shared auth, reads, records, keys and schedule maths
off-chain/           MeshJS SDK and command line (cardano-init component)
  src/account/         31 builders: create, pay, cards, launch, pool, minswap-order, dao, membership…
  src/cli/, cli.ts     the `yk` command line
  src/provider/        rate-limited Demeter client
  devnet-minswap/      checks the pinned Minswap V2 scripts; publishes them on a local devnet
  scripts/             preprod demonstration script and deployment schema writer
web/                 Next.js app, server, in-app docs and the MCP endpoint
  app/                 routes: [network]/try, home, projects, new, [project]/…, explore, sign, docs, api
  components/app/      screens: create, pay, payroll, cards, agents, discover (launch, trade), govern…
  lib/server/          server code: guest wallets, drip, swap, governance, operations…
  lib/follower, lib/db, drizzle/   chain follower, Postgres or PGlite, 18 migrations
  public/art, fonts    product art and typefaces (with their licences)
mcp/                 local MCP launcher for AI assistants
devnet/              Yaci DevKit setup and the end-to-end test script (cardano-init component)
deployments/         preprod.json, mainnet.json (empty), schema, measurements.json
spec/                the account specification
scripts/frontend.sh  `just frontend`
ci/                  clean Linux container and the CI script
blueprint/           build output of `just build` (kept empty in Git)
.github/             CI workflow, README art and diagram sources
```

Read first: [rules.ak](on-chain/validators/rules.ak), [account.ak](on-chain/validators/account.ak), [scripts.ts](off-chain/src/account/scripts.ts), [pay.ts](off-chain/src/account/pay.ts), [operations.ts](web/lib/server/operations.ts), [swap.ts](web/lib/server/swap.ts), [guest-wallets.ts](web/lib/server/guest-wallets.ts), [spec/account.md](spec/account.md). Also: [DEVELOPMENT.md](DEVELOPMENT.md) and the [friction log](FRICTION.md).

## Run it locally

What runs in a fresh clone with no outside account: the validator tests and the unit tests. Use Node 22 (see [.nvmrc](.nvmrc)), npm, [just](https://github.com/casey/just) and Aiken 1.1.24.

```sh
cd on-chain && aiken check          # 250 validator tests
just test-off-chain                 # off-chain unit tests; devnet cases skip without a devnet
just test-web                       # web unit tests
```

The full build and the devnet end-to-end suite also need Yaci DevKit 0.12.0 (the [CI image](ci/Dockerfile) pins every tool). The suite starts its own disposable network and can replace local devnet state.

```sh
just build
CARDANO_INIT_REQUIRE_DEVNET=1 just test
```

### Run against Preprod

This needs one outside account: a free [Demeter](https://demeter.run) project with a **Cardano Blockfrost** port on preprod.

1. Copy [`.env.example`](.env.example) to `.env.local` at the repository root and set `DEMETER_API_KEY` to the port's key (not the project key). The tracked `.env` belongs to the devnet tooling.
2. Start the app with one command:

```sh
just frontend
```

The [launcher](scripts/frontend.sh) checks the key with one call, builds the off-chain library, rebuilds the app when its sources changed, and serves http://localhost:3000 (`PORT` changes it). It uses the committed Preprod deployment, so you deploy nothing and hold no signing key. Open [Treasury](http://localhost:3000/preprod/home) or [Explorer](http://localhost:3000/preprod/explore/proof). Browsing works without a wallet. To sign, use a CIP-30 wallet on Preprod with test ada from the faucet. The one-click guest wallet and **Get test funds** also work locally once `DRIP_MNEMONIC` is set.

| Optional setting | What it turns on |
|---|---|
| `DEMETER_API_KEY_MAINNET` | Mainnet reads. Without it mainnet shows as off. |
| `DATABASE_URL` | Postgres instead of the embedded PGlite; then set `SESSION_SECRET` and `AGENT_KEY_SECRET` too. |
| `DATA_DIR` | Where PGlite and generated secrets live (default `web/.data`). |
| `SESSION_SECRET`, `AGENT_KEY_SECRET` | Session signing and the key that seals server-held wallets; made on first run if unset. |
| `DRIP_MNEMONIC` | A Preprod wallet holding test ada, tUSDM and LEAF that funds guest wallets and **Get test funds**. |
| `ACCESS_PASSPHRASE`, `NOINDEX` | A passphrase page in front of a hosted preview, and a no-index header. |
| `FOLLOW_POLL_MS` | How often the chain follower polls (default 10 s). |
| `PORT` | Port for `just frontend`. |
| `MNEMONIC` | Command line only: a throwaway Preprod wallet for `just -f off-chain/Justfile …`. |

## Limits

- This is unaudited test software. Use test ada only. Contracts Library is pre-release; its behaviour and script hashes may change between v0.x versions.
- Mainnet is not deployed: its record is [empty](deployments/mainnet.json) because the deploy wallet is unfunded, so the app is Preprod-only for judging. Agents refuse mainnet by design.
- The 116 [transaction measurements](deployments/measurements.json) against protocol limits came from devnet, not Preprod.
- Guest wallets are Preprod-only, and their keys live on the server by design.
- Automatic stream payouts run only on local devnet. Revenue sweeps, points, bonds, closing an account and freezing a card are command-line only.
- The three Preprod projects are demonstrations run with test wallets. Canopy Commons' three proposals were still in their voting window on 13 Dec, so no voted payment has executed on Preprod yet; DAO execution is covered by the devnet suite.

## Licence and credits

The on-chain package declares Apache-2.0 in [aiken.toml](on-chain/aiken.toml). The repository has no top-level licence file. The bundled typefaces keep their SIL Open Font Licence texts in [web/public/fonts](web/public/fonts). As the rules require, the first commit was generated by [cardano-init](https://github.com/input-output-hk/cardano-init) and the project is built on [Contracts Library](https://github.com/input-output-hk/contracts-library).
