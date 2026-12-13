<p align="center">
  <a href="https://yakusoku.ink">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset=".github/assets/banner-dark.png">
      <source media="(prefers-color-scheme: light)" srcset=".github/assets/banner-light.png">
      <img src=".github/assets/banner-light.png" width="100%" alt="Yakusoku · Run your project on Cardano. Pay your team, launch a token or let holders vote on treasury spending. Contributors and holders can check the rules and receipts.">
    </picture>
  </a>
</p>

<h1 align="center">Yakusoku · 約束</h1>

<p align="center"><b>Run your project on Cardano.</b><br>Pay your team, launch a token or let holders vote on treasury spending. Contributors and holders can check the rules and receipts.</p>

<p align="center"><b><a href="https://yakusoku.ink/demo">Watch the demo</a> · <a href="https://app.yakusoku.ink/preprod/try">Try Preprod</a> · <a href="https://app.yakusoku.ink/mainnet">Mainnet beta</a> · <a href="https://docs.yakusoku.ink/docs">Docs</a> · <a href="#proof">Contracts</a> · <a href="#mainnet-transactions">Mainnet transactions</a> · <a href="#run-it-locally">Run it locally</a></b></p>

Yakusoku is a financial management platform for Cardano teams, companies, DAOs and token projects. The team sets spending limits and approval rules on a shared [Contracts Library](https://github.com/input-output-hk/contracts-library) wallet. Cardano checks those rules when the treasury pays an invoice, funds a reward campaign or carries out a vote.

**Running a project?** Set up [payroll](https://docs.yakusoku.ink/docs/payroll), give a person or an AI assistant a [limited allowance](https://docs.yakusoku.ink/docs/agents), or [issue a token](https://docs.yakusoku.ink/docs/token), schedule releases and lock your share of a Minswap pool.

**Taking part?** Find your payslips in [My pay](https://app.yakusoku.ink/preprod/explore/wallet/pay), collect rewards, [inspect and trade SPRK](https://app.yakusoku.ink/preprod/lumen-works/launch#trade) or [vote on a grant](https://app.yakusoku.ink/preprod/canopy-commons/govern). Anyone can [check a payment](https://app.yakusoku.ink/preprod/keta-studio/proof) without connecting a wallet.

**Team** · Abu ([@Blockchain-Oracle](https://github.com/Blockchain-Oracle)), solo entry for the [Cardano DevX Hackathon](#how-yakusoku-meets-the-hackathon). *Yakusoku* (約束) means “promise” in Japanese.

<p align="center">
  <a href="https://yakusoku.ink/demo"><img src=".github/assets/demo-cover.png" width="960" alt="Play the 2 minute 53 second Yakusoku demo. Abu shows a confirmed 1.25 ADA treasury payment on Cardano mainnet."></a>
  <br><b><a href="https://yakusoku.ink/demo">Watch the demo</a></b> · 2:53 · <a href="https://yakusoku.ink/demo?t=12">Mainnet receipts</a> · <a href="https://yakusoku.ink/demo?t=85">Agent allowance</a> · <a href="https://youtu.be/QhzNCJUJZA8">YouTube</a>
</p>

## At a glance

| | |
|---|---|
| **What it is** | [Project finances](https://docs.yakusoku.ink/docs) on Cardano, with [spending rules](on-chain/validators/rules.ak) and [public receipts](https://docs.yakusoku.ink/docs/proof). |
| **Who it's for** | Teams, companies, community DAOs and token projects; their payees and holders; anyone who wants to check where a project's money went. |
| **On chain** | 22 Aiken validators in [10 files](on-chain/validators), composed with Contracts Library v0.2.0 (smart wallet, two Settings records, vesting, allow-list, fee cap, DAO, bond). 24 applied scripts on [mainnet](#mainnet) and [Preprod](#contracts-on-preprod). |
| **Networks** | [Cardano mainnet](https://app.yakusoku.ink/mainnet) is live in beta with real ADA. It is unaudited. Use small amounts. [Preprod](https://app.yakusoku.ink/preprod/try) provides free test funds. Local Yaci devnet runs the end-to-end tests. |
| **How you act** | A CIP-30 browser wallet, or the one-click Preprod guest wallet. AI agents act over MCP inside an allowance card. The [CLI](off-chain/src/cli.ts) supports account administration and payments. |
| **Safety** | The chain refuses a payment over a period cap, to a payee off the allow-list, after the end date, while paused or without enough signers. The app refuses it first, in a plain sentence, before anyone signs. Rule changes are public and wait the account's notice period. |
| **Proof** | [Mainnet receipts](#mainnet-transactions) show the project using its own funds. [Preprod examples](#transactions) cover payroll, trading and community votes with test wallets. |
| **Tests** | 250 Aiken tests, 47 devnet end-to-end cases, 22 off-chain and 189 web tests ([details](#tests-and-ci)). |
| **Size** | About 88,000 lines of Aiken and TypeScript. First commit 10 Dec 2026, 14:10 UTC, from cardano-init. |
| **Try it** | [app.yakusoku.ink/preprod/try](https://app.yakusoku.ink/preprod/try): a server-hosted test wallet on Preprod, no extension. |
| **Docs** | [docs.yakusoku.ink](https://docs.yakusoku.ink/docs), also as one text file: [llms-full.txt](https://docs.yakusoku.ink/llms-full.txt). |

[All guides in plain text](https://docs.yakusoku.ink/llms-full.txt) · [Guide index](https://docs.yakusoku.ink/llms.txt) · [Feature reference](#everything-yakusoku-does) · [Under the hood](#under-the-hood) · [Code map](#code-map)

## The problem

Liqwid DAO proposed a [12-month salary budget of $1.61 million](https://gov.liqwid.finance/t/liqwid-dao-core-development-team-operating-budget-2025-2026-salary-plan/1890) with a monthly borrowing limit of $134,167. In a separate [token sale discussion](https://gov.liqwid.finance/t/strengthening-institutional-readiness-and-liqwids-financial-foundations-with-a-private-lq-token-sale/1936), members asked when investors would receive their tokens. The team explained how it would release them in quarterly installments.

**Once a community agrees on the terms, what makes the money move that way? How can a member check?**

Who controls a project wallet matters. In September 2026, [Empowa reported unauthorized transfers](https://www.empowa.io/news/community-update-unauthorised-transfers/) from three project wallets involving roughly 143,700 ADA, 36,000 NIGHT and 4.24 million EMP. [Amaru built its own treasury contracts](https://github.com/pragma-org/amaru-treasury) to restrict spending by budget and require another budget owner’s approval. It also publishes a transaction journal.

Cardano already has [network governance](https://gov.tools/), and [Clarity](https://www.clarity.community/) supports community voting and treasury management. Yakusoku focuses on the everyday work that follows a decision. Can a team put a budget into effect without building its own treasury software? Can a contributor check a payment while keeping the invoice private?

## The idea

Start with the treasury. Signers choose eligible recipients, limits per asset and when extra approval is required. The [validator](on-chain/validators/rules.ak) counts earlier payments in the same period. Splitting a payment into smaller ones still uses the same budget. Signers publish changes and apply them after the signing window and any configured notice period.

The same project has a public side. A contributor can verify a transfer without sharing an invoice. A holder can check which tokens are actually locked. In a community treasury, stewards can execute a successful payment vote only for the [approved recipients and amounts](on-chain/validators/dao.ak).

### Follow Kojo’s invoice

Open [Keta Studio](https://app.yakusoku.ink/preprod/keta-studio), a demonstration company on Cardano Preprod. Keta paid this invoice before it changed its signing threshold and spending limit. The transactions below show the sequence.

1. It [opened](https://preprod.cardanoscan.io/transaction/e3862d75851ea5fa9fe72a9a04520c93d17b378efe6bc709884a0043f116a8cd) in six transactions and took a [deposit](https://preprod.cardanoscan.io/transaction/1f8a21d45a187f22adc382fc6321ea1051e1ebc29f4db319f46e9b1b01ce15a1).
2. It paid Kojo Mensah's invoice, ₳2.40, with [two signatures](https://preprod.cardanoscan.io/transaction/85d3fe0de2c737850c50447e68d9329fa2e251c1a0c4539ace7145a034613b34). The invoice file's SHA-256 is in the transaction metadata.
3. The signers proposed a new rule, 2 of 3 signatures, and [applied it](https://preprod.cardanoscan.io/transaction/306e6562d230ef6767cfe3217124632208b8940282436f77d67e041f08dd7963) after the notice period. They then set the ADA limit to ₳100 a period, [the same way](https://preprod.cardanoscan.io/transaction/97ab7f8a6cdf0b7ee5f2e31d9015bfe35764bae9ae1e72d725c45570bba6783a).
4. One signer [paused](https://preprod.cardanoscan.io/transaction/cc6438a8efafcfa36efaaede7fe00bb4b304e0e460a2805310fa354d8ee80ad3) every payment and the account [resumed](https://preprod.cardanoscan.io/transaction/226822b7431a67b8acca11e7c5f6f155ec044d2020e176cea3696103c058ae48).
5. Anyone can open the [public receipt](https://app.yakusoku.ink/preprod/explore/proof?receipt=85d3fe0de2c737850c50447e68d9329fa2e251c1a0c4539ace7145a034613b34) for the invoice payment.

<table>
  <tr>
    <td width="50%"><a href="https://app.yakusoku.ink/preprod/keta-studio"><img src=".github/assets/screen-treasury.jpg" alt="Keta Studio's treasury: 2 of 3 signers approve each payment; ₳20.10 of its ₳100 limit spent this period"></a><br><sub><b>Treasury:</b> who can move money, and how much is left this period</sub></td>
    <td width="50%"><a href="https://app.yakusoku.ink/preprod/keta-studio/proof"><img src=".github/assets/screen-proof.jpg" alt="Keta Studio's proof page: 11 promises, all kept; every payment matched every rule; verify all 24 scripts in your browser"></a><br><sub><b>Proof:</b> check recorded payments and verify script hashes in your browser</sub></td>
  </tr>
  <tr>
    <td width="50%"><a href="https://app.yakusoku.ink/preprod/explore/proof?receipt=85d3fe0de2c737850c50447e68d9329fa2e251c1a0c4539ace7145a034613b34"><img src=".github/assets/screen-receipt.jpg" alt="Public receipt for Keta Studio's ₳2.40 invoice payment, confirmed on Preprod in block 5,522,092"></a><br><sub><b>Public receipt</b> for Kojo Mensah's ₳2.40 invoice, open to anyone</sub></td>
    <td width="50%"><a href="https://app.yakusoku.ink/preprod/try"><img src=".github/assets/screen-try.jpg" alt="Try Yakusoku: make a funded Preprod test wallet in one click, no extension or seed words"></a><br><sub><b>Try it in one click:</b> a server-hosted Preprod wallet without an extension</sub></td>
  </tr>
  <tr>
    <td width="50%"><a href="https://app.yakusoku.ink/preprod/lumen-works/launch#trade"><img src=".github/assets/screen-trade.jpg" alt="Lumen Works' token page: SPRK price since the pool opened, the latest trade, and Buy and Sell through Minswap V2 with every fee shown"></a><br><sub><b>Buy and Sell</b> through Minswap V2's order contract, every fee shown first</sub></td>
    <td width="50%"><a href="https://app.yakusoku.ink/preprod/canopy-commons/govern"><img src=".github/assets/screen-governance.jpg" alt="Canopy Commons governance: three proposals in their voting window, 10 stakers, LEAF holders vote on payments"></a><br><sub><b>Governance:</b> LEAF holders vote; the stewards pay only what passed</sub></td>
  </tr>
  <tr>
    <td width="50%"><a href="https://app.yakusoku.ink/preprod/lumen-works/vesting"><img src=".github/assets/screen-lock.jpg" alt="Lumen Works' locked liquidity: 1,699,402 LP tokens unlock on 27 Jan 2027; nobody can stop it"></a><br><sub><b>Locked liquidity:</b> the pool's LP tokens unlock on 27 Jan 2027, and nobody can stop it</sub></td>
    <td width="50%"><a href="https://app.yakusoku.ink/preprod/sign/08042c68ba06"><img src=".github/assets/screen-change-receipt.jpg" alt="Receipt for Kiln Walk Test's token approval: Accept KILN deposits, signed by Walk Tester, confirmed on Preprod"></a><br><sub><b>Rule changes</b> wait a public notice; this one let Kiln accept its own token</sub></td>
  </tr>
</table>

## Demo video

Switch between **Mainnet** and **Preprod** in the header, banner or wallet picker. You can browse either network without connecting. The wallet’s own network setting stays under your control. [Explore the mainnet treasury](https://app.yakusoku.ink/mainnet/yakusoku), [verify receipts](https://app.yakusoku.ink/mainnet/explore/proof) or [find five Cardano DAOs](https://app.yakusoku.ink/mainnet/explore/governance?view=daos). The directory links to each community’s own governance process. Yakusoku’s example project votes run on Preprod.

[Watch the demo](https://yakusoku.ink/demo) and [check the mainnet transactions](#mainnet-transactions). Keta Studio, Lumen Works and Canopy Commons use Preprod test wallets. The payroll and AI allowance scenes use local Devnet.

1. **Run a team.** Compare [Keta’s spending limit](https://app.yakusoku.ink/preprod/keta-studio) with [Kojo’s approvals](https://app.yakusoku.ink/preprod/keta-studio/proof). The [payroll guide](https://docs.yakusoku.ink/docs/payroll) shows what a signer sees in a private pay run on local devnet.
2. **Check a launch.** Open [Lumen’s lock](https://app.yakusoku.ink/preprod/lumen-works/vesting). The lock covers the tokens representing the project’s share of the pool. Holders can still [buy and sell SPRK](https://app.yakusoku.ink/preprod/lumen-works/launch#trade). Check the funded list for [volunteer rewards](https://app.yakusoku.ink/preprod/lumen-works/campaigns).
3. **Follow a vote.** [Canopy Commons](https://app.yakusoku.ink/preprod/canopy-commons/govern) asks LEAF holders to decide who gets paid. Compare the proposed recipient and amount with the outcome once counting and execution are complete.

To act, [make a Preprod test wallet](https://app.yakusoku.ink/preprod/try) and wait for funding, or connect a compatible wallet on Preprod. [Start your own project](https://app.yakusoku.ink/preprod/new) to try the team controls. A visitor cannot open someone else’s private payroll.

## How it works

<p align="center"><a href="https://docs.yakusoku.ink/docs/architecture"><picture><source media="(prefers-color-scheme: dark)" srcset=".github/assets/system-dark.png"><img src=".github/assets/system-light.png" width="100%" alt="System map: browser and wallet, the Next.js server, Demeter and Koios, and the Yakusoku, Contracts Library and Minswap scripts on Cardano Preprod"></picture></a></p>
<p align="center"><a href="https://docs.yakusoku.ink/docs/architecture">Open the detailed map</a> · <a href=".github/diagrams/readme-system.mmd">Edit the Mermaid source</a></p>

The browser asks the server for a transaction. The [builders](off-chain/src/account) read the account from the chain and return it unsigned; the person's own wallet signs. The server [submits and reconciles it](web/lib/server/operations.ts). Private records (agreements, drafts, sessions) live in Postgres or an embedded PGlite. Rules and money live only on Cardano.

<p align="center"><a href="https://docs.yakusoku.ink/docs/architecture"><picture><source media="(prefers-color-scheme: dark)" srcset=".github/assets/payment-dark.png"><img src=".github/assets/payment-light.png" width="100%" alt="One payment: built against the live rules, refused early if it breaks one, signed, checked on chain, then given a public receipt"></picture></a></p>
<p align="center"><a href="https://docs.yakusoku.ink/docs/architecture">Open the detailed map</a> · <a href=".github/diagrams/readme-payment.mmd">Edit the Mermaid source</a></p>

### Built on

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

**What is ours and what is used as published.** The 22 validators in [on-chain/validators](on-chain/validators), the off-chain library, the web app, the MCP launcher and the devnet test scripts were written during the event, on top of the cardano-init scaffold. Contracts Library v0.2.0, the Aiken stdlib v4.0.0, [Merkle Patricia Forestry](https://github.com/aiken-lang/merkle-patricia-forestry) (the airdrop and claim trees), Mesh SDK 2.0.1, the CIP-113 core and Minswap V2 are used unchanged, pinned by version in [aiken.toml](on-chain/aiken.toml) and [package.json](off-chain/package.json); nothing is vendored or patched.

## Everything Yakusoku does

The app has six places: **Treasury, Governance, Launchpad, My wallet, Rewards** and **Explorer** ([product-nav.ts](web/lib/product-nav.ts)). Inside a project: Treasury, Payroll, Token, Governance, Rewards and Agents ([project-nav.ts](web/lib/project-nav.ts)).

<details>
<summary><b>Try and the guest wallet</b>: a server-hosted test wallet on Preprod</summary>

- [`/preprod/try`](web/app/%5Bnetwork%5D/try/page.tsx) offers **Make my test wallet** or **Use my own wallet**. The first time a wallet is ready, a seven-step tour opens in a modal, one place per step with a link to it ([try-tour.tsx](web/components/app/try-tour.tsx)), and the page keeps a short list of six things to try.
- The server makes a key, seals it with AES-256-GCM in `guest_wallets` and gives the browser an httpOnly cookie for 60 days ([guest-wallets.ts](web/lib/server/guest-wallets.ts)).
- The page registers a CIP-30 wallet, "Yakusoku guest", on Preprod pages only ([guest-wallet.tsx](web/components/app/guest-wallet.tsx)).
- It requests 250 test ada, plus 25 tUSDM and 100 LEAF while the app's drip holds them ([drip.ts](web/lib/server/drip.ts)). At most 30 new wallets per IP address an hour, and 60 a day in all.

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
| **Approve and pay** a pay run: selected eligible periods in one transaction, with the run file's SHA-256 attached. | [run.tsx](web/components/app/payroll/run.tsx), [pay-agreements.ts](web/lib/server/pay-agreements.ts) |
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
| Buy and Sell with live quotes, price impact, a Minswap order fee of up to ₳2, a refundable ₳2 deposit, and a 1, 2 or 5% price limit; **Cancel** under "Your open orders". Preprod only. Cancellation needs an unfilled order and incurs a network fee. | [trade.tsx](web/components/app/discover/trade.tsx), [swap.ts](web/lib/server/swap.ts), [minswap-order.ts](off-chain/src/account/minswap-order.ts) |
| Signers **Manage this token** from its page: what holders check (supply issued once, first distribution, schedules, a Minswap pool, locked LP, the rule-change notice, name and artwork), each with its proof or next move; the project's share of the pool; and Send, Vest or stream, Airdrop to a list, Run a reward campaign and Lock LP tokens. | [token-console.tsx](web/components/app/discover/token-console.tsx) |

<p align="center"><img src=".github/assets/screen-trade.jpg" width="720" alt="Lumen Works token page on Preprod: the SPRK price since the pool opened, the latest trade, and Buy and Sell through Minswap V2 with every fee shown"></p>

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
| **Governance → Cardano** lists network actions. A registered DRep can review and submit a vote with a compatible CIP-95 browser wallet. The guest wallet cannot cast this vote. | [cardano-actions.ts](web/lib/server/cardano-actions.ts), [vote.ts](web/app/%5Bnetwork%5D/explore/%5Barea%5D/%5Baction%5D/vote.ts) |

<p align="center"><img src=".github/assets/screen-governance.jpg" width="720" alt="Canopy Commons governance on Preprod: three proposals in voting, 15 holder wallets, 10 stakers"></p>

</details>

<details>
<summary><b>My wallet and Explorer</b>: documents, test funds, public proof</summary>

| What a person can do | Code |
|---|---|
| My wallet: cards, votes, membership, approvals, payments, documents; **Check a wallet**; **Get test funds** on Preprod. | [inbox.tsx](web/components/app/inbox.tsx), [test-funds.tsx](web/components/app/test-funds.tsx) |
| Any project's public proof: history, who can move money, the rules, every check as CSV. | [proof page](web/app/%5Bnetwork%5D/%5Bproject%5D/proof/page.tsx) |
| A receipt for any transaction hash, with explorer links; twelve guides. | [wallet-report.ts](web/lib/wallet-report.ts), [guides.ts](web/lib/guides.ts) |

</details>

<details>
<summary><b>Command line</b> · account and protocol operations</summary>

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

Signers and terms are two Contracts Library Settings records. Signers propose a change ([`team_auth`](on-chain/validators/account.ak)); it applies only after the notice period and can't close the record early ([`apply_no_close`](on-chain/validators/account.ak)). The wallet admin (`account_admin`) swaps rules only to the exact new terms and checks the destination on closure. Early closure requires the applicable signatures, oversight and community vote. After the end date anyone can close. Tokens return to the designated address. On Cardano treasury-funded accounts, surplus ADA goes back to the Cardano treasury after fees and the ADA needed to return tokens.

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
<summary><b>Who holds each signing key</b></summary>

People sign in their own CIP-30 wallet. The server keeps a key only for Preprod guest wallets, hosted test agent wallets and Preprod practice signers, each sealed with AES-256-GCM under a key derived from `AGENT_KEY_SECRET` ([work-requests.ts](web/lib/server/work-requests.ts)). Hosted agent wallets refuse mainnet ([agents.ts](web/lib/server/agents.ts)); the test-funds drip runs only on Preprod ([drip.ts](web/lib/server/drip.ts)).

</details>

<details>
<summary><b>Tracking a submitted transaction</b></summary>

The signed transaction and its hash are stored before submission. Use that hash to follow the original transaction while confirmation is uncertain. A fresh payment could pay twice ([operations.ts](web/lib/server/operations.ts)). The chain follower detects rollbacks and rewinds ([follower](web/lib/follower/index.ts)).

</details>

## How Yakusoku meets the hackathon

The brief: “Ship a DeFi dApp or protocol that holds up on mainnet.” Among its examples are “Token launches and vesting; DAO treasuries; Multisig smart wallets; … Payments and escrow.” Yakusoku puts those four in one account. It also opens and trades a Minswap V2 pool, holds tUSDM under per-asset caps, and stakes the project token for votes. It does not lend.

| Rule or criterion (verbatim) | How Yakusoku meets it | Where to check |
|---|---|---|
| “Technical execution: Architecture, code quality, engineering.” | 22 validators composed with the library; one set of builders behind the app, the CLI and MCP; reconciliation by hash; 116 transactions measured against protocol limits. | [on-chain](on-chain/validators), [off-chain/src/account](off-chain/src/account), [measurements.json](deployments/measurements.json) |
| “Innovation and real world applicability.” | Teams set budgets for payroll, fund limited cards and distribute tokens. Contributors and holders can verify the results. | [The problem](#the-problem), [the Keta journey](#the-idea) |
| “Completion: Is the project complete?” | Live on [mainnet](#mainnet) and Preprod. Three Preprod demonstrations, trading and a one-click test wallet are available. | [Proof](#proof), [app.yakusoku.ink/preprod/try](https://app.yakusoku.ink/preprod/try) |
| “Security: Is the protocol secure?” | 250 Aiken tests, 169 of them refusals; pause; notice periods; refusals before signing; no server keys on mainnet. | [Under the hood](#under-the-hood), [Tests](#tests-and-ci) |
| “Tools: Does the protocol use the designated tools correctly?” · event page: “Does the protocol use cardano-init and ContractsLibrary correctly?” | Generated by cardano-init; the account is a library smart wallet with library Settings, vesting, allow-list, fee cap, DAO and bond. | [first commit](https://github.com/Blockchain-Oracle/yakusoku/commit/54752d8), [scripts.ts](off-chain/src/account/scripts.ts) |
| “Have as the first commit of the repository a project generated by https://github.com/input-output-hk/cardano-init, and use https://github.com/input-output-hk/contracts-library to create the project.” | First commit `54752d8`, 10 Dec 2026 14:10 UTC. Library pinned at v0.2.0 in Aiken and MeshJS. | [aiken.toml](on-chain/aiken.toml), [off-chain/package.json](off-chain/package.json) |
| “Pass ‘just build’ and ‘just test’, including the devnet end-to-end tests, and include tests written by the team for its own validators.” | `just test` runs Aiken, off-chain, web and the devnet suite on a throwaway Yaci network. | [Justfile](Justfile), [devnet-test.sh](devnet/scripts/devnet-test.sh) |
| “Have its validators deployed to the Cardano preprod network, with the deployed script addresses and policy IDs listed in the README.” | All 24 scripts of the deployment account with hashes, policy IDs, addresses and reference scripts; then each demonstration project's own wallet, token policy ID and DAO and membership scripts. | [Contracts on Preprod](#contracts-on-preprod) |
| “Include a frontend that runs against preprod with a single command documented in the README (e.g. ‘just frontend’), with a ‘.env.example’ file, and that accepts an externally provided preprod provider key (e.g. Blockfrost or Koios).” | `just frontend`, with `DEMETER_API_KEY` (a Blockfrost-compatible Demeter key) in `.env.local`. | [Run against Preprod](#run-against-preprod), [.env.example](.env.example) |
| “Be developed in a public GitHub repository created after the start of the Hackathon Period, December 10th 12 pm, UTC-0, and kept public from its creation.” | Public repository created 10 Dec 2026, 14:10 UTC. | [Repository](https://github.com/Blockchain-Oracle/yakusoku) |
| “Include the team members and a project overview, in addition to deployment details.” | Team and overview at the top; deployment below. | [At a glance](#at-a-glance), [Deployment](#contracts-on-preprod) |

## Proof

Both deployments are public. Mainnet uses network magic **764824073** and Preprod uses **1**. Run `just test-deployment mainnet` or `just test-deployment preprod` with the appropriate read key. The [checker](off-chain/scripts/check-deployment.ts) derives every script hash from this checkout and verifies the account records and reference scripts against that network.

### Contracts on Preprod

The [deployment record](deployments/preprod.json) describes the account derived at commit `2fe7788`; its six opening transactions are the first row under [Transactions](#transactions). Four reference scripts are stored on chain. Every project opened in the app derives its own copy of these scripts the same way, applied to its own control policy.

<details open>
<summary>All 24 applied scripts: what each does, hash, policy ID, address and reference</summary>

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

**The demonstration projects.** Each project is its own account: the same 24 validators applied to its own seeds, so its hashes differ from the account above. Every value here is derived from the code by [`deriveAccount`](off-chain/src/account/scripts.ts), [`deriveToken`](off-chain/src/account/launch.ts) and [`deriveDao`](off-chain/src/account/dao.ts), and was read back on chain through Koios on 13 Dec.

| Project | Its wallet (Contracts Library smart wallet) | Token policy ID | Its other scripts |
|---|---|---|---|
| [Keta Studio](https://app.yakusoku.ink/preprod/keta-studio) (company payroll) | [`addr_test1xz2l4zaq0u…`](https://preprod.cardanoscan.io/address/addr_test1xz2l4zaq0u43ql4nr0jfatg2uz8wqanje3a5lsydu3c4zdgzwdkguteqh765xnzrxx2ucju03g8t5vy623ywdmpcl9ls35kh5s) | none | the 24 account scripts |
| [Lumen Works](https://app.yakusoku.ink/preprod/lumen-works) (token project) | [`addr_test1xq2wesf8e9…`](https://preprod.cardanoscan.io/address/addr_test1xq2wesf8e9nz8mdwppwaz39dzp3smetdqe5ecdc4n7m3y8znumkflp222n4023y2tzw3p25rsr6ac7van3x069tazjss6nk7dw) | SPRK [`45f9408d1e2a2246350f789ecbf946ca81f6ee336401945897c0e65c`](https://preprod.cardanoscan.io/tokenPolicy/45f9408d1e2a2246350f789ecbf946ca81f6ee336401945897c0e65c) | token metadata [`addr_test1wpzljsydrc…`](https://preprod.cardanoscan.io/address/addr_test1wpzljsydrc4zy334paufajlegm9grahwxdjqr9zcjlqwvhq79sfzv); Screening club membership policy [`353a688bee3e15eb63ddf9fa3130ad6d2d77f59a40a9c42099862390`](https://preprod.cardanoscan.io/tokenPolicy/353a688bee3e15eb63ddf9fa3130ad6d2d77f59a40a9c42099862390), voucher policy [`c8d0afca07da9f40cf5affb6b6969bbed210125f670eeca20584c766`](https://preprod.cardanoscan.io/tokenPolicy/c8d0afca07da9f40cf5affb6b6969bbed210125f670eeca20584c766), club vault [`addr_test1wqm0u06xsn…`](https://preprod.cardanoscan.io/address/addr_test1wqm0u06xsnxayxes87kkcr7jp2rwj3tsgnpleesdllca5pqxddge4); DAO settings [`addr_test1wpduvmr77t…`](https://preprod.cardanoscan.io/address/addr_test1wpduvmr77t6765mn70m4qe4vwe3asryat92eea7rgl7qxwquxdrgl); stake [`addr_test1wq2s9k5jdh…`](https://preprod.cardanoscan.io/address/addr_test1wq2s9k5jdhu7upq85f2yj92sk26gx9memxanrne504fkpegkm3sx6); proposal [`addr_test1wz6r9xs7p4…`](https://preprod.cardanoscan.io/address/addr_test1wz6r9xs7p4t6s3r39r9qq68xz9hmfsm0u63xeatg9s2l4rgl7nfyp); vote [`addr_test1wpv7z8jc0a…`](https://preprod.cardanoscan.io/address/addr_test1wpv7z8jc0ax3eadl9l88vejwdqmeca0h2r53atuvy8p5pxsllvndr); voted-payment payload [`addr_test1wpu5rsn3j5…`](https://preprod.cardanoscan.io/address/addr_test1wpu5rsn3j52evfanjafz4kprxzu2x0970l4v62cqfdy4dyc4sc8l8); reject `474f35b2ef3b2399…`, execute `819506b9b7d5df88…` (withdrawal scripts) |
| [Canopy Commons](https://app.yakusoku.ink/preprod/canopy-commons) (community DAO) | [`addr_test1xp9sxuakwq…`](https://preprod.cardanoscan.io/address/addr_test1xp9sxuakwqc3gxc8jptqy4y33fept63q0yfgekkq4vkt5nr29vm9dpw2s7qtpr0dt9fcyej7czyf9wckezv9macc7x6qtklte8) | LEAF [`10dd83becc26455aed784f5d71e58dba6ecda01e041b45e234b40425`](https://preprod.cardanoscan.io/tokenPolicy/10dd83becc26455aed784f5d71e58dba6ecda01e041b45e234b40425) | token metadata [`addr_test1wqgdmqa7es…`](https://preprod.cardanoscan.io/address/addr_test1wqgdmqa7esny2khd0p846u093kaxandqrczpk30zxj6qgfg0gcrg0); DAO settings [`addr_test1wqr9kyss8q…`](https://preprod.cardanoscan.io/address/addr_test1wqr9kyss8qxl5heq95xy980vphgx4tf73l50ftwm8sf48gcxfqyw3); stake [`addr_test1wpgvv2ez9v…`](https://preprod.cardanoscan.io/address/addr_test1wpgvv2ez9v3pw35uat434sdnntnupcmwkvu38aep4ql3v4gekucqv); proposal [`addr_test1wpfv4jun87…`](https://preprod.cardanoscan.io/address/addr_test1wpfv4jun87hyzuqknxzs7rrec54afvrh74w5n8ce3eyl0mcfzqyfj); vote [`addr_test1wrpxsyw5xq…`](https://preprod.cardanoscan.io/address/addr_test1wrpxsyw5xqs375wcx9dxtzsj48l60ug7cd8d4z5ea8kc6jchrx8ty); voted-payment payload [`addr_test1wr09yrenpt…`](https://preprod.cardanoscan.io/address/addr_test1wr09yrenptmfzjrdmtt992vzstw6yqxt7t9rtf7mmvp2a9gax7eqn); reject `8824557701a4966e…`, execute `e59b3544eee2fdf1…` (withdrawal scripts) |
| [Kiln Walk Test](https://app.yakusoku.ink/preprod/kiln-walk-test) (opened by a guest wallet, 13 Dec) | [`addr_test1xqaajvk2ah…`](https://preprod.cardanoscan.io/address/addr_test1xqaajvk2ah8yaeyl7vu6j6duzwwmuek92q2rf9cpmxyz6027guzcr8vqk8vlndemfrushtye824eacj3cy6a6xkjtaqqt4nx52) | KILN [`765e2395517bbd9900d093759d4f191846fde17f87d80b8e191642b8`](https://preprod.cardanoscan.io/tokenPolicy/765e2395517bbd9900d093759d4f191846fde17f87d80b8e191642b8) | the 24 account scripts |

**Outside scripts Yakusoku uses but did not deploy.**

| Script | Who runs it | What Yakusoku does with it | Where |
|---|---|---|---|
| Minswap V2 order | Minswap; reference script at [`8c98f053…#0`](https://preprod.cardanoscan.io/transaction/8c98f0530cba144d264fbd2731488af25257d7ce6a0cd1586fc7209363724f03) | Buy and Sell from the token page; Cancel returns an unfilled order. Hash `da9525463841173ad1230b1d5a1b5d0a3116bbdeb4412327148a1b7a`. | [minswap-order.ts](off-chain/src/account/minswap-order.ts) |
| Minswap V2 pool, factory and LP policy | Minswap | Opens the token's pool from the project account and locks its LP tokens. Pool `d6ba9b7509eac866288ff5072d2a18205ac56f744bc82dcd808cb8fe`, LP policy `d6aae2059baee188f74917493cf7637e679cd219bdfbbf4dcbeb1d0b`. | [pool.ts](off-chain/src/account/pool.ts), [preprod-minswap.json](web/lib/server/preprod-minswap.json) |
| CIP-113 programmable-token core | Cardano Foundation, v0.0.1, bootstrapped in [`f4118e53…`](https://preprod.cardanoscan.io/transaction/f4118e53fc0fac1dddf96c6dcc3b4670265f25558d9943feb4ee564488f5c896) | Where a membership bond's policy registers. Registry `3083d387537f9318b6ff5aeab7de5f5629d26495319b8fafd409222a`. | [core.ts](off-chain/src/account/core.ts) |
| Contracts Library v0.2.0 | Applied per account, so they appear in the table above as `signers`, `terms`, `wallet`, `vesting`, `allowList`, `feeCap` and `depositList` | The smart wallet and its rules. | [scripts.ts](off-chain/src/account/scripts.ts) |

### Mainnet

**[Live on Cardano mainnet](https://app.yakusoku.ink/mainnet) · Beta, unaudited.** This [project treasury](https://app.yakusoku.ink/mainnet/yakusoku) uses real ADA. Start with [free Preprod funds](https://app.yakusoku.ink/preprod/try) to experiment. The [mainnet deployment](deployments/mainnet.json) records 24 script hashes and four on-chain reference scripts. The [opening transactions](#mainnet-transactions) and account activity are linked below.

<!-- deployments:mainnet:start -->
Applied to the `yakusoku` account (control policy `e8a042fe5f6b6ab28ea222ffe37479b4f1b5236f8b5f44dd80352b63`), written by `just -f off-chain/Justfile deploy mainnet` at commit `ec87185`. Check it against your checkout with `just test-deployment mainnet`.

| Script | What it does | Hash | Hash is policy ID | Address | Reference script | Bytes |
|---|---|---|---|---|---|---|
| `account` | Control policy: mints the account's one control NFT from a seed. Every other script is applied to it. | `e8a042fe5f6b6ab28ea222ffe37479b4f1b5236f8b5f44dd80352b63` | Yes | [addr1w852qsh7ta4k4v5w5g30lcm50x60rdfrd79473xasq6jkcchhvrkc](https://cardanoscan.io/address/addr1w852qsh7ta4k4v5w5g30lcm50x60rdfrd79473xasq6jkcchhvrkc) | [8f2205dab6…#1](https://cardanoscan.io/transaction/8f2205dab6a2fc0bd0ef0a2bb9580f0f8a927edf23e3d80ae5c585fc06739a9f) | 7026 |
| `teamAuth` | Lets the signers propose a change to the signers or terms record. | `49802885ad5a4fd387a4392e04b03c952d931048f1e052b32889fc62` | – | – | – | 4008 |
| `applyNoClose` | Applies a proposed change once the notice period is over; can't close a record early. | `2ecdcf1b846c9bf98560e2bae4d7d5cdadeafae676b3d609cbdd5e6b` | – | – | – | 1948 |
| `accountAdmin` | Wallet admin: swaps the rules only to the exact new terms, closes only to the return address. | `1cd663ed0598d38c2f5db13b2105397eb7f0c245724e2c66a21ab324` | – | – | – | 6280 |
| `stakeGuard` | Stake credential of every account address: delegation needs the signers' threshold, rewards only go home. | `38fe9ac4e50a1a846924205ad641e1591d78df3c548cb465c4a9b420` | – | – | – | 5899 |
| `store` | Holds the account's reference scripts; one leaves only by sending its ada home. | `c918f11040b403dfe497eb6b169a0de76965bfd3f162bb71218f2655` | – | [addr1w8y33ugsgz6q8hlyjl4kk956phnkjedl60ck9wm3yx8jv4gkw9jvu](https://cardanoscan.io/address/addr1w8y33ugsgz6q8hlyjl4kk956phnkjedl60ck9wm3yx8jv4gkw9jvu) | – | 5721 |
| `stream` | Holds vesting streams and token locks, paying out on their schedule. | `a85268a7bb80727d72f8d1ff5d162cc0d8aeb9fd84e7151c6b65578f` | – | [addr1xx59y698hwq8yltjlrgl7hgk9nqd3t4elkzww9guddj40recl6dvfeg2r2zxjfpqtttyrc2er4ud70z53j6xt39fkssqmml4ql](https://cardanoscan.io/address/addr1xx59y698hwq8yltjlrgl7hgk9nqd3t4elkzww9guddj40recl6dvfeg2r2zxjfpqtttyrc2er4ud70z53j6xt39fkssqmml4ql) | – | 7802 |
| `milestone` | Holds grant tranches; releases one when enough reviewers or the arbiter sign, with the evidence's fingerprint. | `186d3a40567ff1865e12ee8c08973d748546e5a2651107896c957b78` | – | [addr1xyvx6wjq2ellrpj7zthgczyh846g23h95fj3zpufdj2hk7pcl6dvfeg2r2zxjfpqtttyrc2er4ud70z53j6xt39fkssqyzprfu](https://cardanoscan.io/address/addr1xyvx6wjq2ellrpj7zthgczyh846g23h95fj3zpufdj2hk7pcl6dvfeg2r2zxjfpqtttyrc2er4ud70z53j6xt39fkssqyzprfu) | – | 5865 |
| `airdrop` | Airdrop shards: pays each listed claimant once; after the end, the rest goes home. | `f9f3785899d89297031c9eaa14dbde76a643e64c3833f09cb3338189` | Yes | [addr1x8ulx7zcn8vf99crrj0259xmmem2vslxfsur8uyukvecrzfcl6dvfeg2r2zxjfpqtttyrc2er4ud70z53j6xt39fkssqx7cye9](https://cardanoscan.io/address/addr1x8ulx7zcn8vf99crrj0259xmmem2vslxfsur8uyukvecrzfcl6dvfeg2r2zxjfpqtttyrc2er4ud70z53j6xt39fkssqx7cye9) | – | 11007 |
| `points` | Mints the points a payment into the wallet earns, and burns them. | `581cc178962ab07d97ba73b5d3b7d7f8e751f848c7e68046e4e99b2c` | Yes | – | – | 3462 |
| `home` | Locker of every vesting the account makes: what leaves arrives home. | `a7cc18858051a89931184bcc36ed3834d065a80383a4f82ae8a61618` | – | – | – | 4782 |
| `homebound` | Where accepted points or coupons are sent; the only way out is a deposit into the account. | `762854b29a65ca949210baa957bf8203f764c2b499e5283a42b99568` | – | [addr1x9mzs49jnfju49yjzza2j4alsgplwexzkjv722p6g2ue26pcl6dvfeg2r2zxjfpqtttyrc2er4ud70z53j6xt39fkssq4w4gjd](https://cardanoscan.io/address/addr1x9mzs49jnfju49yjzza2j4alsgplwexzkjv722p6g2ue26pcl6dvfeg2r2zxjfpqtttyrc2er4ud70z53j6xt39fkssq4w4gjd) | – | 4139 |
| `claims` | Claim seasons: a cumulative root, a dispute window, then each claim paid once. | `5cae37a1c61d6f17f91acac0465b3868e664e829043e4b4d462d8d06` | Yes | [addr1x9w2udapccwk79lert9vq3jm8p5wve8g9yzruj6dgckc6p3cl6dvfeg2r2zxjfpqtttyrc2er4ud70z53j6xt39fkssq4ex4e9](https://cardanoscan.io/address/addr1x9w2udapccwk79lert9vq3jm8p5wve8g9yzruj6dgckc6p3cl6dvfeg2r2zxjfpqtttyrc2er4ud70z53j6xt39fkssq4ex4e9) | – | 13514 |
| `revenueIn` | Receives revenue for a revenue-share season. | `7c730c31a8e7afcc89dc6adbe6d0569627435adc178de8525dc3ecfa` | – | [addr1x978xrp34rn6lnyfm34dheks26tzws66mstcm6zjthp7e73cl6dvfeg2r2zxjfpqtttyrc2er4ud70z53j6xt39fkssqvkg48k](https://cardanoscan.io/address/addr1x978xrp34rn6lnyfm34dheks26tzws66mstcm6zjthp7e73cl6dvfeg2r2zxjfpqtttyrc2er4ud70z53j6xt39fkssqvkg48k) | – | 4806 |
| `allowanceAdmin` | Card admin: any one signer can revoke a card, and everything on it goes home. | `74d70d8551269dcfd17f9b01225ede9b290aaf5fae660a78dc28c704` | – | – | – | 3196 |
| `bondAdmin` | The account as a membership bond's issuer, limited to what each bond's record allows. | `f6773cb4f65bb472fa3aa6b5407f3b1b701f8bccd66ec7bf5bd1cc6f` | Yes | – | – | 6634 |
| `signers` | Contracts Library Settings record: who signs and how many must. | `69c0106eb64965200aea690d43a9a58a5ec509e2f6e55a555d04a366` | Yes | [addr1w95uqyrwkeyk2gq2af5s6saf5k99a3gfutmw2kj4t5z2xesuzp8rw](https://cardanoscan.io/address/addr1w95uqyrwkeyk2gq2af5s6saf5k99a3gfutmw2kj4t5z2xesuzp8rw) | – | 2641 |
| `terms` | Contracts Library Settings record: payees, caps per period, end date, return address, accepted assets. | `9bb951de96a07c63fa0e535777b01d2ac33d5d513ed97dc5fefd2601` | Yes | [addr1wxdmj5w7j6s8ccl6pef4waasr54vx02a2yldjlw9lm7jvqgtr858f](https://cardanoscan.io/address/addr1wxdmj5w7j6s8ccl6pef4waasr54vx02a2yldjlw9lm7jvqgtr858f) | – | 2641 |
| `wallet` | Contracts Library smart wallet: holds the balance and runs the rules the terms name. | `41db96c3284b1fd1cac3c0dd723f23c3bf250c12f8142f66d7ed5803` | Yes | [addr1x9qah9kr9p93l5w2c0qd6u3ly0pm7fgvztupgtmx6lk4sqecl6dvfeg2r2zxjfpqtttyrc2er4ud70z53j6xt39fkssqde4n4d](https://cardanoscan.io/address/addr1x9qah9kr9p93l5w2c0qd6u3ly0pm7fgvztupgtmx6lk4sqecl6dvfeg2r2zxjfpqtttyrc2er4ud70z53j6xt39fkssqde4n4d) | [8f2205dab6…#0](https://cardanoscan.io/transaction/8f2205dab6a2fc0bd0ef0a2bb9580f0f8a927edf23e3d80ae5c585fc06739a9f) | 5926 |
| `vesting` | Contracts Library vesting: allocations that unlock on a schedule. | `22de5b9b3db7c2e9f7cef943d5c8a6e667193114328c9676276a8bb1` | – | [addr1xy3dukum8kmu960hemu584wg5mnxwxf3zsege9nkya4ghvfcl6dvfeg2r2zxjfpqtttyrc2er4ud70z53j6xt39fkssq48g28z](https://cardanoscan.io/address/addr1xy3dukum8kmu960hemu584wg5mnxwxf3zsege9nkya4ghvfcl6dvfeg2r2zxjfpqtttyrc2er4ud70z53j6xt39fkssq48g28z) | – | 1889 |
| `accountRules` | The account's main rule: current rules, not paused, before the end date, within caps, voted when required. | `088836d4677542c729eb01878a0ede679fa7dcf16dd40791cc7ee4e3` | – | – | [e240bc30a9…#0](https://cardanoscan.io/transaction/e240bc30a9c49eb6e8336751bcb20b31251d97918e14426aba1682ee08aa8b7a) | 11204 |
| `allowList` | Contracts Library allow-list: pays only listed payees. | `a5c635b16acd11ea3c15ba50f4066f989313c880ef220c31570bd4a4` | – | – | – | 2534 |
| `feeCap` | Contracts Library fee cap: a payment's network fee stays under the cap. | `153fa72e76753d2a9262664e2dbcffc3283b8acf3185bd8727ab2614` | – | – | – | 1721 |
| `depositList` | Contracts Library deposit list: which assets the treasury accepts. | `a467f3a91c781759ddfb75da2a82566e4556317bca8d036d8c12a0c5` | – | – | [e240bc30a9…#1](https://cardanoscan.io/transaction/e240bc30a9c49eb6e8336751bcb20b31251d97918e14426aba1682ee08aa8b7a) | 2588 |
<!-- deployments:mainnet:end -->

<!-- mainnet-receipts:start -->
#### Mainnet transactions

The [deployment record](deployments/mainnet.json) lists these six transactions in the order they opened the [Yakusoku smart wallet](https://cardanoscan.io/address/addr1x9qah9kr9p93l5w2c0qd6u3ly0pm7fgvztupgtmx6lk4sqecl6dvfeg2r2zxjfpqtttyrc2er4ud70z53j6xt39fkssqde4n4d). Run `just test-deployment mainnet` to compare the scripts and account records with the chain.

| Step | What happened | Transaction |
|---|---|---|
| 1 | Create the four seed outputs | [`191ab6b270b9…`](https://cardanoscan.io/transaction/191ab6b270b959e521eb7ad259d00b82a3539a287f0a6b0324e52f2def20471e) |
| 2 | Store the control policy and smart wallet scripts | [`8f2205dab6a2…`](https://cardanoscan.io/transaction/8f2205dab6a2fc0bd0ef0a2bb9580f0f8a927edf23e3d80ae5c585fc06739a9f) |
| 3 | Mint the control NFT and register the authorisers | [`59bd486bfa29…`](https://cardanoscan.io/transaction/59bd486bfa292269f18ca25689b8953f377deafa6fa3079ba3e17d7ce7062682) |
| 4 | Create the signer and spending terms records | [`b442c52ec008…`](https://cardanoscan.io/transaction/b442c52ec008e4a7ed1a4d0a6c77071e10f3f8fb27259308d7f11dd2d3c4b96a) |
| 5 | Store the spending rules and deposit list scripts | [`e240bc30a9c4…`](https://cardanoscan.io/transaction/e240bc30a9c49eb6e8336751bcb20b31251d97918e14426aba1682ee08aa8b7a) |
| 6 | Open the smart wallet and publish the rules | [`f606721b3130…`](https://cardanoscan.io/transaction/f606721b3130f4136062ee5b5694103b3d4a95c346f399148c873f2677d0eb40) |

The six opening transactions on 13 December 2026 paid **₳3.679878** in network fees. The treasury opened with **₳5**. The remaining setup funds cover reference scripts, records and deposits.

#### Mainnet treasury activity

The project used its own deployment wallet for both the payment and the lock beneficiary. The account has one signer. These records demonstrate a real transfer and a time restriction on the team’s own funds. The two-signature invoice shown in the film is a separate Preprod payment.

| UTC · 13 Dec 2026 | Confirmed action | Block | Fee (ADA) | On-chain record |
|---|---|---:|---:|---|
| 13:24:31 | Deposited ₳3, raising the treasury from ₳5 to ₳8 | 14323702 | 0.395158 | [`e3d602e96216…`](https://cardanoscan.io/transaction/e3d602e96216bd08b6bd0e5066fd9c60d41de669c85bfb35c12580e1a4b1e53a) · [Receipt](https://app.yakusoku.ink/mainnet/explore/proof?receipt=e3d602e96216bd08b6bd0e5066fd9c60d41de669c85bfb35c12580e1a4b1e53a) |
| 13:25:20 | Paid ₳1.25 to the project wallet | 14323704 | 0.821025 | [`bb90992c04e7…`](https://cardanoscan.io/transaction/bb90992c04e71708588ee5439fffdca2f5fe4916b09b46fc139e2836b3713d74) · [Receipt](https://app.yakusoku.ink/mainnet/explore/proof?receipt=bb90992c04e71708588ee5439fffdca2f5fe4916b09b46fc139e2836b3713d74) |
| 13:25:57 | Locked ₳2 until 13:28:51 UTC for the project wallet | 14323708 | 0.839767 | [`997318c882d7…`](https://cardanoscan.io/transaction/997318c882d7f4383ace681848180def775eec1edd29af25b3529e16c59b9301) · [Receipt](https://app.yakusoku.ink/mainnet/explore/proof?receipt=997318c882d7f4383ace681848180def775eec1edd29af25b3529e16c59b9301) |
| 13:29:39 | Claimed the vested ₳2 after the unlock time | 14323717 | 0.264353 | [`8f7d3ec531d4…`](https://cardanoscan.io/transaction/8f7d3ec531d46420868280fd5e4e5a8e96f9282fd9f04ba8350ba7fb85706b82) · [Receipt](https://app.yakusoku.ink/mainnet/explore/proof?receipt=8f7d3ec531d46420868280fd5e4e5a8e96f9282fd9f04ba8350ba7fb85706b82) |

The treasury retained **₳3.089208** after the payment, lock and their two fees. The project wallet paid the deposit and claim fees separately. To verify the claim, match the lock output to the input spent by the final transaction.

<!-- mainnet-receipts:end -->

#### Signed through the web app

On 13 December 2026 we connected the deployment wallet to the [live app](https://app.yakusoku.ink/mainnet/yakusoku) through a local Mesh wallet adapter. We signed in, deposited ADA, created a payment and approved a timed release. The deployment wallet was the sole signer and recipient. The app submitted each signed transaction. Anyone can [check the public records](https://app.yakusoku.ink/mainnet/explore/proof) without signing in.

| UTC | Action | Block | Fee (ADA) | Transaction |
|---|---|---:|---:|---|
| 13:48:06 | Deposited ₳5, bringing the treasury to ₳8.089208 | 14323776 | 0.396313 | [`dc0072ed3674…`](https://cardanoscan.io/transaction/dc0072ed3674f162a077f983c04157df84bf87b9a45f319e01670513bd666b54) · [Receipt](https://app.yakusoku.ink/mainnet/explore/proof?receipt=dc0072ed3674f162a077f983c04157df84bf87b9a45f319e01670513bd666b54) |
| 13:49:51 | [Approved ₳1.50 back to the project wallet](https://app.yakusoku.ink/mainnet/sign/64708576776a) | 14323782 | 0.823253 | [`d297433f0433…`](https://cardanoscan.io/transaction/d297433f0433ab3418dc6bddbdbbf0add200e4d0394db33872b068d5f225f107) · [Receipt](https://app.yakusoku.ink/mainnet/explore/proof?receipt=d297433f0433ab3418dc6bddbdbbf0add200e4d0394db33872b068d5f225f107) |
| 13:50:55 | [Locked ₳2 until 13:56 UTC](https://app.yakusoku.ink/mainnet/sign/20e92eb8901e) | 14323785 | 0.839767 | [`b30860e1766f…`](https://cardanoscan.io/transaction/b30860e1766f8e389bef12f5f2870be5739a02103fb9b5c35591ac76aa3ccafe) · [Receipt](https://app.yakusoku.ink/mainnet/explore/proof?receipt=b30860e1766f8e389bef12f5f2870be5739a02103fb9b5c35591ac76aa3ccafe) |
| 13:58:19 | Claimed ₳2. The wallet received ₳1.735236 after the fee. | 14323806 | 0.264764 | [`30e5979cae44…`](https://cardanoscan.io/transaction/30e5979cae447804fcf6ec6aed55fc5b7809c9e7b4fc3cd97459889d6430124c) · [Receipt](https://app.yakusoku.ink/mainnet/explore/proof?receipt=30e5979cae447804fcf6ec6aed55fc5b7809c9e7b4fc3cd97459889d6430124c) |

The [release history](https://app.yakusoku.ink/mainnet/yakusoku/vesting/b30860e1766f8e389bef12f5f2870be5739a02103fb9b5c35591ac76aa3ccafe-0) shows the original lock, the unlock time and the final payout. The four web transactions cost **₳2.324097** in fees and left **₳2.926188** in the treasury. All fourteen mainnet transactions together cost **₳8.324278** in network fees. The mainnet project is a team treasury. The [community voting example](https://app.yakusoku.ink/preprod/canopy-commons/govern) runs on Preprod.


### Transactions

These are demonstration projects run on Preprod with dedicated test wallets, plus one-click guest wallets driven through the live app, so the counts are test activity. Times are UTC, read back from the chain through Koios and Demeter on 13 Dec 2026. Any hash also opens as a receipt at `app.yakusoku.ink/preprod/explore/proof?receipt=<hash>`.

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
| 13 Dec 00:05–00:10 | Kofi stakes LEAF; Abena proposes "Fund 24 shade trees for the east footpath"; Noor votes Yes (19 votes on three proposals that night) | [`723d15f5…`](https://preprod.cardanoscan.io/transaction/723d15f56546fee742e47a851371a155a10f1224d18a4771cb6477d14d66ea50), [`a87358c6…`](https://preprod.cardanoscan.io/transaction/a87358c64f0c00abdd3c5d70e843e9e04001c39db131dcb96022e03ecf24fe4d), [`68926a21…`](https://preprod.cardanoscan.io/transaction/68926a21658fea580ca1ccbafd17a18a9ccb5bd7747830e061385f273e01eda4) |
| 13 Dec 00:29 | Canopy's field budget account closes: its ada goes to the return address and the wallet token is burned | [`0004de81…`](https://preprod.cardanoscan.io/transaction/0004de81923a7de2b92e4f0378f6a435c7fab07b14f513d15e90ca8c2d4f32c4) |
| 13 Dec 02:27–02:29 | A one-click guest wallet places a ₳10 SPRK buy at Minswap's order contract, then cancels it; the ₳12 order comes back less the fee | [`75174078…`](https://preprod.cardanoscan.io/transaction/751740781370e6132cc2c12f08f12f45b1a4a04b40a8c0bc5c9af9bca4be30eb), [`c54add3b…`](https://preprod.cardanoscan.io/transaction/c54add3b095cc011713365dcff5f2113da4e7103364daa2e4ce463098330f4b2) |
| 13 Dec 03:04–03:34 | A one-click guest wallet, with no extension, opens Pier Coin Club in six transactions, reserves its PIER token, waits out the 10-minute notice to accept it, then issues 1,000,000 PIER | [`93c81852…`](https://preprod.cardanoscan.io/transaction/93c8185210742ac0e18cb3b3c627d7911874a4c84605a93fd8c692f0e45a9340) to [`908c3c0c…`](https://preprod.cardanoscan.io/transaction/908c3c0c199e97a64b10df653042655154a544882635c345e33480be0761d492), [`0420b611…`](https://preprod.cardanoscan.io/transaction/0420b611571419ce643aa3ba9a0eba859c3505d857bdbe27a21123c5360fdbd0), [`7e2d9840…`](https://preprod.cardanoscan.io/transaction/7e2d98407d58dbc87e22a1cb7b9cdc18bc79dc2457e5c7d883b191a1468480c9), [`3ca64856…`](https://preprod.cardanoscan.io/transaction/3ca6485661a453b831a5899a60fa6b5295ddc0116453fb3cc578986eb426cdd6) |
| 13 Dec 05:37 | An older guest order for SPRK that Minswap's batcher had not filled is cancelled, and everything in it comes back | [`d55a9ec1…`](https://preprod.cardanoscan.io/transaction/d55a9ec1c73f80861d3190aca27df49d909d6ac102861a366c1b1d18b55f246e) |
| 13 Dec 05:37 | A one-click guest wallet buys SPRK for ₳5 on the token page; Minswap's batcher fills the order 31 seconds later, paying the 2,339 SPRK the panel quoted and the ₳2 deposit back | [`36b9998d…`](https://preprod.cardanoscan.io/transaction/36b9998d78b1774419d514ae17daec1d33f17db3edfb29b4a44bfa4664eafe97), [`3dfa2a88…`](https://preprod.cardanoscan.io/transaction/3dfa2a88e3189c98d02b08ae17a26978638944e37d7b4e1bb75fb4d76c61ff4e) |
| 13 Dec 07:26 | The guest-wallet drip is topped up from two test wallets: 1,000 tADA, 200 tUSDM and 5,000 LEAF | [`dbad86b1…`](https://preprod.cardanoscan.io/transaction/dbad86b1a8f0102a8aa3692401f32c229f1c91ab20a13c0ed9f707b87196123f) |
| 13 Dec 07:30 | The test wallet sends a one-click guest wallet 200 tADA more, enough to open a project | [`744d1481…`](https://preprod.cardanoscan.io/transaction/744d14813be90b2febb05918379bcdb859d8efaa9acc9d5cd833e59e71ea7719) |
| 13 Dec 07:31–07:34 | That guest opens Kiln Walk Test from the app in six transactions, ₳170.53 in all | [`5db5d897…`](https://preprod.cardanoscan.io/transaction/5db5d897206e6bb9c52b5be5eecb9af23029d4ac96b9b106ef210c1ea2e11ecc), [`4fdf1814…`](https://preprod.cardanoscan.io/transaction/4fdf1814e82e751ef83c5df2834ad8cad040da9922c49e450d5762ecb8e16822), [`6260332a…`](https://preprod.cardanoscan.io/transaction/6260332abaa9051d8b4e86d322a44062fa6fe9700eec3be24ac33358ca40ee21), [`f023fa77…`](https://preprod.cardanoscan.io/transaction/f023fa775d47ed3d09e4240185f56b15bba6f31d3b761492642f4a898660da9e), [`5700eac9…`](https://preprod.cardanoscan.io/transaction/5700eac95400dcc763e76e4c2c73fca78f6afd44f620bd9b60bc917fd8ee43cc), [`a4009b1b…`](https://preprod.cardanoscan.io/transaction/a4009b1b4c31b3ba9aac9fdca4d916727924a97b44ae38668c6b36751c3fdda9) |
| 13 Dec 07:37–07:38 | Kiln reserves its KILN token (policy `765e2395…`) and proposes accepting it, which starts the public notice | [`1b63351a…`](https://preprod.cardanoscan.io/transaction/1b63351a77eed44a4e52302f3f978bd2b8269be4ca93b1bf8d701701ffaa024c), [`04c32f4e…`](https://preprod.cardanoscan.io/transaction/04c32f4eb38c95847fa8995830b28e7607f143adce230ceaa726f8510da13434) |
| 13 Dec 07:39–07:40 | The same guest stakes 100 LEAF in Canopy Commons and votes Yes on "Rent a generator for the seed swap" | [`4d189fd5…`](https://preprod.cardanoscan.io/transaction/4d189fd562820e70ee99e7206d1098d0820cbb2129c802d428aa8c2b5405fe16), [`8f6be969…`](https://preprod.cardanoscan.io/transaction/8f6be969f09b3c147cf55d9ead6277a3bf6386e5873b2d926b0212f96df94633) |
| 13 Dec 08:01–08:04 | After the notice, Kiln applies the change, updates the account rules and issues 1,000,000 KILN into its treasury | [`30afcf06…`](https://preprod.cardanoscan.io/transaction/30afcf06639829fdfcb39842cd55d6615e7db351fd48d2c4ece313814891e890), [`e68a9e7d…`](https://preprod.cardanoscan.io/transaction/e68a9e7dcf2538db7e1bb18b952223ab96127cb0e6bdd27edf70fa96d9a325fe), [`9fc1000e…`](https://preprod.cardanoscan.io/transaction/9fc1000ecb99effd976daef73c444d5ca6cba04d32fefeff902292fdf007c3d3) |
| 13 Dec 10:36–10:59 | Ama Owusu signs Kiln's pay terms in the app with her own guest wallet; Kiln proposes her as an approved recipient and, after the 10-minute notice, applies the change and updates the account rules | [`f8d48d8e…`](https://preprod.cardanoscan.io/transaction/f8d48d8e48db7b8cadd50789ac10add400d088ea4ce8c89f8d1fa4f189679d59), [`a4dc149f…`](https://preprod.cardanoscan.io/transaction/a4dc149f4dea7cc7f62c30bfdaa1c3afdeb43a196d6cf628593b8f3facc63015), [`351f6551…`](https://preprod.cardanoscan.io/transaction/351f65514489ba06a35ba4ecca644daab0c47544b0aba4490197070a0e99f3a6) |
| 13 Dec 10:39–10:42 | Kiln issues card 1 to Ama (₳5 a week, ends 13 Mar 2027): its seeds, its record, and its wallet signed by the signers | [`fdeeb6ba…`](https://preprod.cardanoscan.io/transaction/fdeeb6bad104a6421ad6918e630c4aae0686faf98cf17d2a59357ff24ab439c3), [`2d9eda50…`](https://preprod.cardanoscan.io/transaction/2d9eda505bdec5ccad3ef877064567970640db27659412ed062dca4e09644fb6), [`4aba8359…`](https://preprod.cardanoscan.io/transaction/4aba83599fa22af093591607db5d2d0560f3e2d3d36bebdbf02906749cd3cf78) |
| 13 Dec 11:00–11:21 | Kiln proposes the card's wallet as a payee, waits the notice, applies the change and updates the rules | [`5bba0642…`](https://preprod.cardanoscan.io/transaction/5bba06426227d8f218bd25e6ef3ef6c8fd3d1460a441e9b88fb7c296fbca5791), [`1b8cdfc0…`](https://preprod.cardanoscan.io/transaction/1b8cdfc0b74849ce11d78bf472ff861b5e9ac156b72f7b82cb7145fd1ca9ac4f), [`00600795…`](https://preprod.cardanoscan.io/transaction/00600795ba6bc05cad5f4683d11a7d22d61101ee7d0e307152c67801073dd1b1) |
| 13 Dec 11:06 | A pay run pays Ama's ₳5 for 30 Nov in one transaction, with the run file's SHA-256 attached. The signer's only coin also held tUSDM; it stood as collateral and the collateral return sent all of it back | [`967eed6a…`](https://preprod.cardanoscan.io/transaction/967eed6ace3e5fb519c7b104c9127810f57d41d37db8ed57066704e2590e11a5) |
| 13 Dec 11:08 | Walk Tester adds ₳20 to Kiln's treasury from its deposit page | [`26c77d49…`](https://preprod.cardanoscan.io/transaction/26c77d499ff0b3c92da83dba69feb9cac8f710b3b521cd34b12c749aaaeb03fa) |
| 13 Dec 11:12–11:15 | Kiln funds the milestone grant "Glaze test tiles" for Ama (₳3 and a ₳3 reserve); Ama submits her evidence; Walk Tester releases the tranche and the reserve returns to the account | [`ea88c8f5…`](https://preprod.cardanoscan.io/transaction/ea88c8f584df95bbb0919107e7d7826b27498e26bddfae7c9aa2cb523928207c), [`dc6a023d…`](https://preprod.cardanoscan.io/transaction/dc6a023d85d91787480ad4aa447fef3b472555d65ea427f114f876d214155a70) |
| 13 Dec 11:23–11:29 | Kiln funds card 1 with ₳5; Ama pays ₳3 from it alone, and its ₳0.72 fee counts toward the limit, so the page shows the week's limit used until 17 Dec; Walk Tester revokes the card and its ₳3.05 comes home | [`26712e53…`](https://preprod.cardanoscan.io/transaction/26712e530f655fcc67e61db1279b1fd194b1f7d1f5fe29cf5c2935496824d668), [`03089a0b…`](https://preprod.cardanoscan.io/transaction/03089a0b18492de4696f74206fb29bc763b22b63c79b8f7e0dce8cf5ad027c71), [`02a57890…`](https://preprod.cardanoscan.io/transaction/02a578901108985593ddb90fe0ed1b7452234559fe066000cf7ee7ef3f8ae2c6) |
| 13 Dec 11:39–11:44 | Kiln issues card 2 to Ama ("glaze samples", ₳5 a week, ends 13 Mar 2027): its seeds, its record, its wallet signed by the signers, and the change that proposes it as a payee | [`0bd00cf1…`](https://preprod.cardanoscan.io/transaction/0bd00cf185a67d9e2e2a2ae4d4536cef35fa60ae7883e070513b095a9a8e78fa), [`2e8f128f…`](https://preprod.cardanoscan.io/transaction/2e8f128f6b5c7777ea32e740da07ae7c7e7f2d0261f646c47b5b1eef9db12f12), [`6b7590a2…`](https://preprod.cardanoscan.io/transaction/6b7590a2edcd6eef9fdd8589136ffdb57debd0a0fb71233c9e4f6807d3ae46d9), [`096ba6fa…`](https://preprod.cardanoscan.io/transaction/096ba6fa34801f38e3cda66d090d5ca14f5256b99460376d8c081770fb7f5fb5) |
| 13 Dec 13:07–13:11 | After the notice, Kiln applies the change and updates the rules, then funds card 2 with ₳5; Ama pays ₳2.50 from it alone (fee ₳0.85), and the card shows ₳3.35 of the week's ₳5 used and ₳1.55 still spendable, too little for another payment and its fee | [`9fdec73a…`](https://preprod.cardanoscan.io/transaction/9fdec73a3d2eb9e9eaa95619e50cfa2329c4ecb0a18ccfecf8e58a76e73593a0), [`7ba9c797…`](https://preprod.cardanoscan.io/transaction/7ba9c797d5b1277e9ecbbaed437f803582f68874aeda4f6cc20f696f59d7c6ee), [`281d06c3…`](https://preprod.cardanoscan.io/transaction/281d06c3554e373a845f3710bb7f677efd5c304a33d0abbb0d550de08a02fb98), [`19fc1037…`](https://preprod.cardanoscan.io/transaction/19fc10371361479f7240f48d70b02f4648bb24e9b2c692b22773ad33d129f54e) |

After that fill the SPRK pool held 35,661 SPRK ([`3dfa2a88…#1`](https://preprod.cardanoscan.io/transaction/3dfa2a88e3189c98d02b08ae17a26978638944e37d7b4e1bb75fb4d76c61ff4e)); the panel reads the pool's current output on every block.

### Where each feature is proven

The middle column links these features to [Preprod activity](#transactions). The last column points to the [local integration tests](off-chain/src/account.integration.test.ts). Run `just ci` to require a working devnet.

| Feature | On Preprod | Devnet end to end (test line) |
|---|---|---|
| Open an account in six transactions | Keta Studio, Pier Coin Club and Kiln Walk Test, the last two from one-click guest wallets | [261](off-chain/src/account.integration.test.ts#L261), [585](off-chain/src/account.integration.test.ts#L585), [1205](off-chain/src/account.integration.test.ts#L1205), [1578](off-chain/src/account.integration.test.ts#L1578) |
| Pay with signer review; refusals naming the rule | Keta Studio: an invoice with 2 of 3 signatures, a ₳16 fee with 3 | [332](off-chain/src/account.integration.test.ts#L332), [341](off-chain/src/account.integration.test.ts#L341), [410](off-chain/src/account.integration.test.ts#L410), [541](off-chain/src/account.integration.test.ts#L541), [1621](off-chain/src/account.integration.test.ts#L1621) |
| Change rules after the notice | Keta Studio's signers and limit; Kiln accepting its own token, then approving Ama and her card as payees | [436](off-chain/src/account.integration.test.ts#L436) |
| Pause and resume | Keta Studio | [345](off-chain/src/account.integration.test.ts#L345) |
| Pay runs and streams | Kiln Walk Test pays Ama's ₳5 in a pay run; streams not yet on Preprod | [358](off-chain/src/account.integration.test.ts#L358), [1628](off-chain/src/account.integration.test.ts#L1628), [1641](off-chain/src/account.integration.test.ts#L1641) |
| Allowance cards: issue, spend alone within the cap, revoke | Kiln's card 1: issued, listed after the notice, funded, ₳3 spent by Ama alone, revoked. Card 2: issued, listed, funded, ₳2.50 spent by Ama alone, left with less than a payment's worth of the week's limit | [414](off-chain/src/account.integration.test.ts#L414), [485](off-chain/src/account.integration.test.ts#L485), [524](off-chain/src/account.integration.test.ts#L524) |
| Vesting: lock, claim, recover | Lumen's LP tokens locked until 27 Jan 2027 | [390](off-chain/src/account.integration.test.ts#L390), [531](off-chain/src/account.integration.test.ts#L531) |
| Milestone grants: reviewers, an arbiter, a lapsed grant | Kiln's "Glaze test tiles": funded, evidence submitted, released by its reviewer, reserve returned; no arbiter or lapse yet | [628](off-chain/src/account.integration.test.ts#L628), [673](off-chain/src/account.integration.test.ts#L673), [690](off-chain/src/account.integration.test.ts#L690), [705](off-chain/src/account.integration.test.ts#L705) |
| Token launch | SPRK, LEAF, PIER and KILN, each issued once | [1246](off-chain/src/account.integration.test.ts#L1246) |
| Holder vote and the voted payment | Canopy: stakes, three proposals, 20 votes; the payment waits for the voting window to end | [1275](off-chain/src/account.integration.test.ts#L1275), [1309](off-chain/src/account.integration.test.ts#L1309) |
| Rewards campaigns and claims | Lumen's Screening volunteers: Dayo and Nia claim | [807](off-chain/src/account.integration.test.ts#L807), [836](off-chain/src/account.integration.test.ts#L836), [868](off-chain/src/account.integration.test.ts#L868), [893](off-chain/src/account.integration.test.ts#L893), [927](off-chain/src/account.integration.test.ts#L927) |
| Memberships | Lumen's Screening club: Noor joins | [1395](off-chain/src/account.integration.test.ts#L1395), [1459](off-chain/src/account.integration.test.ts#L1459), [1481](off-chain/src/account.integration.test.ts#L1481), [1509](off-chain/src/account.integration.test.ts#L1509) |
| Airdrops | not yet on Preprod | [1085](off-chain/src/account.integration.test.ts#L1085), [1097](off-chain/src/account.integration.test.ts#L1097), [1111](off-chain/src/account.integration.test.ts#L1111), [1150](off-chain/src/account.integration.test.ts#L1150) |
| Points per purchase | not yet on Preprod | [947](off-chain/src/account.integration.test.ts#L947) |
| Close an account | Canopy's field budget account | [547](off-chain/src/account.integration.test.ts#L547), [561](off-chain/src/account.integration.test.ts#L561) |
| Buy and Sell through Minswap V2 | a confirmed buy and a cancelled order | Local tests create pools. Order filling needs the Minswap batcher |

### Tests and CI

| Suite | Command | Result |
|---|---|---|
| Validators | `just test-on-chain` | 250 pass: 249 unit, 1 property; 169 expect a refusal |
| Off-chain unit | `just test-off-chain` | 25 pass |
| Web unit | `just test-web` | 189 pass in 41 files with a disposable Postgres database. The lock test skips without `TEST_DATABASE_URL`. |
| Devnet end to end | `just test-integration` | 47 pass on a fresh Yaci network in about 35 minutes |
| Everything, as CI runs it | [ci/run.sh](ci/run.sh) in [ci/Dockerfile](ci/Dockerfile) | `just build`, then `CARDANO_INIT_REQUIRE_DEVNET=1 just test` (what `just ci` runs), then `just frontend` against Preprod. Passed in a clean Linux container (x86_64, Node 22) from a fresh clone of `0f0adf0` on 13 Dec, in 42 minutes: off-chain 72 of 73 with the devnet (the one skip is the stale-`INDEXER_URL` probe, which runs only when that devnet doesn't answer), web 188 of 189, then the app read Preprod block 5,524,721 |

[CI](.github/workflows/ci.yml) builds [ci/Dockerfile](ci/Dockerfile) (Node 22, just 1.58.0, Aiken 1.1.24, Yaci DevKit 0.12.0) and runs [ci/run.sh](ci/run.sh) in a fresh clone: `just build`, then `CARDANO_INIT_REQUIRE_DEVNET=1 just test`, then `just frontend` against Preprod when a key is given.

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
  scripts/             deploy, check-deployment, README script table, Preprod demonstrations
web/                 Next.js app, server, in-app docs and the MCP endpoint
  app/                 routes: [network]/try, home, projects, new, [project]/…, explore, sign, docs, api
  components/app/      screens: create, pay, payroll, cards, agents, discover (launch, trade), govern…
  lib/server/          server code: guest wallets, drip, swap, governance, operations…
  lib/follower, lib/db, drizzle/   chain follower, Postgres or PGlite, 18 migrations
  public/art, fonts    product art and typefaces (with their licences)
mcp/                 local MCP launcher for AI assistants
devnet/              Yaci DevKit setup and the end-to-end test script (cardano-init component)
deployments/         preprod.json, mainnet.json (written by the mainnet deploy), schema, measurements.json
spec/                the account specification
scripts/             frontend.sh (`just frontend`), test-check.sh (what `just test` runs and skips)
ci/                  clean Linux container and the CI script
blueprint/           build output of `just build` (kept empty in Git)
.github/             CI workflow, README art and diagram sources
```

Read first: [rules.ak](on-chain/validators/rules.ak), [account.ak](on-chain/validators/account.ak), [scripts.ts](off-chain/src/account/scripts.ts), [pay.ts](off-chain/src/account/pay.ts), [operations.ts](web/lib/server/operations.ts), [swap.ts](web/lib/server/swap.ts), [guest-wallets.ts](web/lib/server/guest-wallets.ts), [spec/account.md](spec/account.md). Also: [DEVELOPMENT.md](DEVELOPMENT.md) and the [friction log](FRICTION.md).

## Run it locally

You need Node 22 ([.nvmrc](.nvmrc)) with npm, [just](https://github.com/casey/just) and [Aiken 1.1.24](https://aiken-lang.org/installation-instructions). The devnet suite also needs Yaci DevKit 0.12.0 (`npm install -g @bloxbean/yaci-devkit@0.12.0`); its first run downloads about 650 MB.

```sh
git clone https://github.com/Blockchain-Oracle/yakusoku && cd yakusoku
just test-plan    # what `just test` will run on this machine, and what it would skip and why
just build
just test         # needs no keys and no accounts
```

`just test` runs the validators, the off-chain and web unit tests, then the devnet end-to-end suite on a throwaway network. It never hides a skip ([test-check.sh](scripts/test-check.sh)):

| When | What you see |
|---|---|
| Everything ran | `✓  All tests passed, including the devnet end to end` |
| Yaci DevKit is not installed | `!  Tests passed, but the devnet end-to-end suite was SKIPPED`, with the install command. `CARDANO_INIT_REQUIRE_DEVNET=1 just test` (what `just ci` and CI run) fails instead. |
| `INDEXER_URL` in `.env` names a devnet that doesn't answer | One failing test, "the devnet named in INDEXER_URL answers", with the fix, instead of 47 quiet skips |
| No `TEST_DATABASE_URL` | The web suite prints `skipped: the Postgres lock test needs TEST_DATABASE_URL` and counts it as skipped |
| A missing provider key | `just test-deployment` stops with `✗ Not checked:`, names the setting and where to get it, and exits 1 |

**Linux, or any machine with Docker, in two commands.** The [CI image](ci/Dockerfile) pins every tool, clones the checkout and runs [ci/run.sh](ci/run.sh):

```sh
docker build --platform linux/amd64 -t yakusoku-ci ci
docker run --platform linux/amd64 --rm -v "$PWD":/src:ro yakusoku-ci
```

Add `-e DEMETER_API_KEY` to the run to also start `just frontend` and check a live Preprod block; without the key it prints that it skipped that step.

### Run against Preprod

This needs one outside account: a free [Demeter](https://demeter.run) project with a **Cardano Blockfrost** port on preprod.

1. Copy [`.env.example`](.env.example) to `.env.local` at the repository root and set `DEMETER_API_KEY` to the port's key (not the project key). The tracked `.env` belongs to the devnet tooling.
2. Start the app, and check the live deployment against your checkout:

```sh
just frontend                     # http://localhost:3000
just test-deployment preprod      # ✓ preprod: all 24 recorded hashes match this checkout's code;
                                  #   the account's records and its 4 reference scripts are on chain.
```

The [launcher](scripts/frontend.sh) checks the key with one call, builds the off-chain library, rebuilds the app when its sources changed, and serves http://localhost:3000 (`PORT` changes it). It uses the committed Preprod deployment, so you deploy nothing and hold no signing key. Open [Treasury](http://localhost:3000/preprod/home) or [Explorer](http://localhost:3000/preprod/explore/proof). Browsing works without a wallet. To sign, use a CIP-30 wallet on Preprod with test ada from the faucet. The one-click guest wallet and **Get test funds** also work locally once `DRIP_MNEMONIC` is set.

### Deploy to Preprod or mainnet

```sh
just -f off-chain/Justfile deploy preprod    # MNEMONIC: a funded Preprod wallet; DEMETER_API_KEY
just -f off-chain/Justfile deploy mainnet    # MNEMONIC_MAINNET and DEMETER_API_KEY_MAINNET; about ₳175
just test-deployment mainnet
```

The deploy opens the deployment account in six transactions, showing each fee before it signs, stores the reference scripts, then writes `deployments/<network>.json` and that network's table in this README ([deploy.ts](off-chain/scripts/deploy.ts)). Running it again is safe: a recorded account isn't opened twice. A mainnet deploy refuses to start without its own wallet and key; it never falls back to the Preprod ones.

### Settings

`just build` and `just test` need none of these. Names only; [.env.example](.env.example) says how to get each.

| Setting | Needed by | What it turns on |
|---|---|---|
| `DEMETER_API_KEY` | `just frontend`, `just test-deployment preprod`, the command line on Preprod | Chain reads and submission on Preprod (a Blockfrost-compatible Demeter port key) |
| `DEMETER_API_KEY_MAINNET` | mainnet in the app, `just test-deployment mainnet`, `deploy mainnet` | Mainnet. Without it the app shows mainnet as off and everything else works |
| `MNEMONIC` | `just -f off-chain/Justfile …` on Preprod | A throwaway Preprod wallet that signs the command line's transactions. The web app never reads it |
| `MNEMONIC_MAINNET` | `just -f off-chain/Justfile deploy mainnet` | The mainnet deploy wallet, kept apart from every Preprod one |
| `DRIP_MNEMONIC` | the one-click guest wallet and **Get test funds** | A Preprod wallet holding test ada, tUSDM and LEAF that funds new wallets |
| `DATABASE_URL` with `SESSION_SECRET` and `AGENT_KEY_SECRET` | a hosted deployment | Postgres instead of the embedded PGlite. Locally both secrets are made on first run |
| `DATA_DIR` | optional | Where PGlite and the generated secrets live (default `web/.data`) |
| `RESEND_API_KEY`, `EMAIL_FROM`, `PUBLIC_URL` | optional, all three | Email for invites, pay offers and notices. Without them each is still a link to copy and a bell notification ([email.ts](web/lib/server/email.ts)) |
| `ROOT_DOMAIN` | a hosted deployment | Serves the app on `app.` and the docs on `docs.` of that domain |
| `TEST_DATABASE_URL` | `just test-web` | The Postgres lock test (a throwaway database) |
| `INDEXER_URL`, `YACI_ADMIN_URL` | written to `.env` by `just -f devnet/Justfile dev` | Points the command line and the tests at a devnet that stays up. `just test` starts its own and needs neither |
| `ACCESS_PASSPHRASE`, `NOINDEX` | optional | A passphrase page and a no-index header for a private preview. The hosted app uses neither |
| `FOLLOW_POLL_MS`, `PORT` | optional | Chain follower poll interval (default 10 s); port for `just frontend` (default 3000) |

## Limits

- Mainnet beta is unaudited and moves real funds. Use small amounts and check the network, recipient, amount and fee in your own wallet. Contracts Library is pre-release and its behaviour and script hashes may change between v0.x versions.
- The 116 [transaction measurements](deployments/measurements.json) against protocol limits came from devnet, not Preprod.
- Guest wallets are Preprod-only, and their keys live on the server by design.
- Automatic stream payouts run only on local devnet. Revenue sweeps, points, bonds, closing an account and freezing a card are command-line only.
- The [new project form](web/components/app/create/start.tsx) starts with one signer. Teams can add signers and require multiple approvals. The notice period can be zero.
- The featured Preprod projects are demonstrations with test wallets, not customer usage. Canopy Commons' three proposals were still in their voting window on 13 Dec, so no voted payment has executed on Preprod yet; DAO execution is covered by the devnet suite.

## Licence and credits

The on-chain package declares Apache-2.0 in [aiken.toml](on-chain/aiken.toml). The repository has no top-level licence file. The bundled typefaces keep their SIL Open Font Licence texts in [web/public/fonts](web/public/fonts). As the rules require, the first commit was generated by [cardano-init](https://github.com/input-output-hk/cardano-init) and the project is built on [Contracts Library](https://github.com/input-output-hk/contracts-library).
