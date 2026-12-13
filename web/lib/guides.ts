import { examples, headline, positioning, summary } from "./intro";

export type Guide = { id: string; title: string; description: string; group: string; body: string };
export const href = (g: Guide) => (g.id === "start" ? "/docs" : "/docs/" + g.id);
export const articleUrl = (g: Guide) => "/llms.mdx/docs/" + g.id + ".md";
export const markdown = (g: Guide) => "# " + g.title + "\n\n" + g.description + "\n\n" + g.body.trim() + "\n";
export function sections(g: Guide) {
  return g.body
    .trim()
    .split(/^## /m)
    .filter(Boolean)
    .map((s) => {
      const [heading = "", ...lines] = s.split("\n");
      return {
        heading,
        id: heading
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/-$/, ""),
        body: lines.join("\n").trim(),
      };
    });
}
const guide = (group: string, id: string, title: string, description: string, body: string): Guide => ({
  group,
  id,
  title,
  description,
  body,
});
export const guides = [
  guide(
    "Get started",
    "start",
    headline.join(" ") + ".",
    summary,
    `
## What happens after approval?

${positioning} When a team agrees on a budget, two questions follow. Can the next payment go through under the rules? How can the recipient check what actually arrived?

[See the Cardano examples behind these questions](/demo#background), or follow one payment below.

## Choose a network

- **Preprod** is the starting point for these guides. [Try a free test wallet](/preprod/try) to follow Keta Studio, Lumen Works and Canopy Commons with test funds.
- [Mainnet beta](/mainnet) uses real ADA. Check availability and [connect your own Cardano wallet](/docs/wallet#mainnet-beta) to sign. Yakusoku’s contracts are unaudited. Use small amounts.

## Verify a mainnet payout

[Watch the demo](/demo) or open [Explorer](/mainnet/explore/proof) without a wallet. The project used its own wallet for the following transactions.

1. A [5 ADA deposit](/mainnet/explore/proof?receipt=dc0072ed3674f162a077f983c04157df84bf87b9a45f319e01670513bd666b54) brought the treasury to 8.089208 ADA.
2. Open the [1.50 ADA payment](/mainnet/sign/64708576776a). Match the recipient and the fee to the [Cardano transaction](/mainnet/explore/proof?receipt=d297433f0433ab3418dc6bddbdbbf0add200e4d0394db33872b068d5f225f107).
3. Compare the [2 ADA timed lock](/mainnet/sign/20e92eb8901e) with its [release history](/mainnet/yakusoku/vesting/b30860e1766f8e389bef12f5f2870be5739a02103fb9b5c35591ac76aa3ccafe-0). The recipient claimed it after the unlock time. The [claim output](/mainnet/explore/proof?receipt=30e5979cae447804fcf6ec6aed55fc5b7809c9e7b4fc3cd97459889d6430124c) paid 1.735236 ADA after a 0.264764 ADA network fee.

## Follow an invoice

Open [Keta Studio](${examples.studio}) on Cardano Preprod. You can check these test transactions without signing in.

[![Keta Studio shows the signing threshold, wallet balance and period limit](/guides/treasury.jpg)](${examples.studio})

Keta currently requires two of three signers for each payment. Its **balance** is what it holds. **Spent this period** tracks how much of its budget it has used, including network fees. Depositing more ADA increases the balance while the period limit stays the same.

Open [Keta’s payment history](${examples.proof}). Find **Payment 1, Invoice payment** and check who approved it. Open the [receipt](${examples.invoice}) to see the 2.40 test ADA Kojo received. The larger amount in payment history includes the network fee of 0.842159 test ADA. The public record contains a fingerprint of the invoice. The invoice file stays private.

## Run a project

- [Open a treasury](/docs/setup), choose who signs, then [set limits and review payments](/docs/treasury).
- [Run payroll](/docs/payroll), approve an invoice or fund a grant. Try [an AI assistant’s allowance](/docs/agents) on Preprod.
- [Launch a token](/docs/token), schedule releases and lock your share of the trading pool.

## Take part

- **Contributors** can [check agreements and payslips](/docs/payee) and [claim rewards](/docs/rewards).
- **Holders** can check [Lumen’s pool lock](${examples.lock}) and [trade SPRK](${examples.trade}). They can also [vote on payments](/docs/governance) in projects that use holder voting.
- **Anyone** can [verify an output](/docs/proof). To try signing, [make a test wallet](/preprod/try) or connect a [Preprod wallet](/docs/wallet).

## How the parts fit together

![A browser wallet, the transaction builder, Cardano validators and Minswap](/guides/system-light.png)

The treasury holds the project’s funds. Its smart contracts check payments. Participants use their own wallets to receive payments and claim rewards. Read [how a payment works](/docs/architecture) or explore [the code and deployment records](https://github.com/Blockchain-Oracle/yakusoku#proof).
`,
  ),
  guide(
    "Get started",
    "wallet",
    "Wallet and settings",
    "Choose a free Preprod test wallet or connect your own Cardano wallet for the mainnet beta.",
    `
## Choose a wallet

[Try Yakusoku](/preprod/try) creates a **server-hosted test wallet** for this browser. Wait for the funding transaction. Test ADA, tUSDM and LEAF depend on available funds and request limits. Use this wallet only on Preprod. Clearing browser data can remove access.

Choose **Use my own wallet** for an extension you control. Preprod balances and prices are for testing. Local Devnet examples in these guides use separate wallets and a separate ledger.

## Mainnet beta

[Open Mainnet beta](/mainnet) or [check confirmed transactions](/mainnet/explore/proof) without connecting. Mainnet transactions spend real funds and incur fees in ADA. The contracts are unaudited. Use small amounts.

Set your own Cardano browser wallet to **Mainnet**, then choose **Connect wallet**. On a phone, use the browser inside your wallet app. Check the network, recipient, amount and fee in the wallet before signing. The free test wallet and practice signers work only on Preprod.

## Connect and sign in

Choose **Mainnet** or **Preprod** in the top bar, the banner or **Connect wallet**. You can browse either network without a wallet. The homepage remembers a switch for 30 days in this browser. An explicit link always opens its own network. When you switch from a project, payment or receipt, Yakusoku opens the relevant directory so you can choose a record on that network.

Check the network before you connect. Sign the sign-in challenge to see private information. A transaction opens a separate review with the network, outputs and fee. A request to sign in should never ask for recovery words.

Switching the site leaves your wallet settings alone. If the networks differ, follow the link to browse the wallet’s network or change the network in your wallet settings and retry. Some wallets report only “testnet”. Check for **Preprod** in your wallet before confirming. Preview is a different test network even though both use **addr_test** addresses.

## Find your next action

[Treasury](/preprod/home) groups the work waiting for you under **Needs you**. Use **My wallet** for your own balances and claims. Press Command or Control and K to search, or use the [product map](/preprod/map) to see what this wallet can do for each project.

## Control notifications

In [Settings](/preprod/settings), save your name, pick an avatar and choose which activity can reach your email. The bell keeps the in-app record even when email is off. A saved Telegram handle is a profile field. Telegram delivery is unavailable. Review signed-in devices and end other sessions when a shared device is still connected.
`,
  ),
  guide(
    "Run a project",
    "setup",
    "Start a project",
    "Choose who controls the money now, what members can check and how those rules can change.",
    `
## Choose the starting rules

Practice with a funded test wallet on [Preprod](/preprod/new). For a real treasury, read the [mainnet beta precautions](/docs/wallet#mainnet-beta) and select **Start a project** on [Mainnet beta](/mainnet). A project has one treasury. Its template determines the tools you see.

- **Team payroll** starts with named recipients. **Treasury-funded team** adds a return of surplus ADA to Cardano when the account closes. Opening this account does not apply for funding.
- **Company** supports spending limits, extra approvals and cards.
- **Token project** starts with issuance and allocation. **Community DAO** starts under steward control. Set up a token and governance, then hand control to the holders.
- **Own rules** lets you choose the terms directly.

## Check before signing

The new project form starts with your wallet as the only signer. For two approvals out of three, add two other signing wallets and set the threshold to two. Check any overseers, authorized recipients, asset limits, notice period and return address. The notice period is fixed at opening. Zero adds no delay after the signing window closes. Approved changes still need to be applied.

Review the funding estimate, including deposits and network fees. Keep the opening page available as you sign each step. Wait for confirmation before funding a second time. Then open [Treasury](/docs/treasury) and compare the public rules with your choices.

## Invite the right people

A project role grants access to the relevant screens. A signer controls payments. A payee can review their own agreement. Visitors will see a different set of tabs from members. In particular, **Payroll** and **Agents** belong to the project’s people.
`,
  ),
  guide(
    "Run a project",
    "treasury",
    "Treasury and approvals",
    "Read the spending rules before funding an account, proposing a transfer or changing who can sign.",
    `
## Choose the account

Open **Treasury**. Check the project name, the network and what is available after amounts set aside. The USD estimate uses a market reference. Test ADA has no cash value. An unpriced asset may still be part of the account.

![Treasury balance, authority, pending agent proposal and account controls](/guides/guide-treasury.webp)

## Check the remaining budget

[Keta Studio](${examples.studio}) set a limit of 100 test ADA. In the recorded example its treasury held 59.90 and had 79.90 left under its limit. It could spend only what it held, including fees. Two smaller payments in the same period count toward the same limit.

## Give the right access

App membership and signing authority have different effects. A proposer can prepare work for a signer. A bookkeeper can check records and statements. Adding a member does not give them signing power. Confirm the wallet on a private membership link before sharing it.

For an account rule change, read which recipients, limits or signing keys will change. Collect the required signatures. If the change has a notice period, wait until it ends and then apply the change and finish any rule update. An approved change can still be waiting to take effect.

## Move funds

1. Open **Add money** and check the source wallet and destination project. Wait for a confirmed balance.
2. Choose **Send** and select the approved recipient, asset and amount. If the payment exceeds the period limit, reduce the amount, wait for the limit to reset or propose a rule change.
3. Review the outputs and fee. Collect the required signatures. A waiting signature means the payment has yet to settle.
4. Find the result in Activity. If the outcome is unknown, [check the transaction](/docs/proof) before creating another.

A card, stream, vesting schedule or milestone can put money under a separate set of rules. Read its return and cancellation terms before signing.
`,
  ),
  guide(
    "Run a project",
    "payroll",
    "Payroll and invitations",
    "Agree on the terms first, invite the person and pay the periods that are due.",
    `
## Invite one person

Open **Payroll → Add person**. Enter a name, role, pay basis, amount and dates. Fixed agreements generate pay dates. Per-task and milestone terms need a separate payment decision.

Review the terms, then create the private link. An optional email sends it when delivery is configured. Otherwise share it privately. Treat it as confidential and cancel the invitation if it goes to the wrong person.

![The invitation is the last step after details, pay, dates and review](/guides/guide-terms.webp)

## Read both status columns

The employment column describes the agreement. Onboarding describes what the person and project still need to do. An invited person can request changes. After wallet acceptance, look in **Needs you**. A new recipient may require an on-chain change and notice before the agreement can become active.

![The People list with an invited coordinator and two active weekly agreements](/guides/guide-roster.webp)

## Approve and pay

In this separate Devnet example, Ama is due 2.40 test ADA and Yaa is due 3.15. The signer reviews 5.55 before fees.

![Reviewing a two-person payroll on local Devnet](/guides/pay-review.webp)

Open **Review pay run**. Match each name, wallet, period and amount. Choose **Approve and pay**. On the transaction review, use **Download pay run · JSON** if you need a private copy before signing. The payment commits to its fingerprint. A new register with different contents will have a different fingerprint.

Check the recipient outputs and fee, then collect the required signatures. A pending period is reserved so it cannot be included in another run. After confirmation check the receipt and ask the person to open [My pay](/docs/payee). A zero due count can mean the current periods are already covered.
`,
  ),
  guide(
    "Run a project",
    "payee",
    "My pay and invoices",
    "Accept the terms with the wallet that should receive your pay.",
    `
## Read your invitation

Check the project, role, rate, dates and network on the private invitation. Request edits before accepting if anything differs. Connect your own wallet, verify its receiving address and sign the agreement. The project may still have to approve you.

## Find a payment

Open [My pay](/preprod/explore/wallet/pay) from your wallet. A scheduled amount is still due until the project pays it. Open a confirmed entry for the transaction and PDF payslip. Sign in with the original wallet if a record is missing. Other workers’ agreements are private.

## Ask for a payment

Use a payment request for work outside the regular run. An invoice records the amount and what it covers. For a grant, check the deadline and the evidence needed for each milestone. A request, an approved milestone and a confirmed payment represent different events. Use the receipt to check that money arrived.
`,
  ),
  guide(
    "Run a project",
    "agents",
    "Agents and cards",
    "Use test funds to give one assistant permission to read, propose or spend from a particular card.",
    `
## Start with a proposal

Agents run on Preprod and local Devnet. The mainnet beta has no hosted agents. In **Agents** on a team or company account, create a separate identity. The self-managed option supports reading and proposals. The hosted test wallet can also sign a card payment on the server.

![An agent with a card awaiting approval and a history of requests](/guides/guide-agents.webp)

A proposal puts a payment in front of the signers. In the local walkthrough the assistant proposed 2 test ADA for Kojo’s transport. The signer could inspect it in **Needs you**. Retrying with the same request ID returned the same proposal.

With a separate payment grant, the same agent received a refusal for 500 test ADA. It then paid Kojo 2 from card 2. A retry returned the original transaction. Disconnecting blocked the next request.

## Fund a card

Pick the recipients, period limit and expiry. Check the card wallet and issue it. Approve its address as a project payee, wait through any public notice and finish the rule update. Then fund the card. The signing wallet also needs its own ADA-only collateral output.

For example, a card for Yaa and Kojo with a limit of 20 ADA every 30 days must leave room for fees. A request for 20 ADA plus a fee would exceed the limit. Adding funds does not reset the limit for the current period. Disconnect a client to end its access. Revoke the card to stop the card itself and return its balance.

## Connect a local MCP client

Use Node 22 or newer. Configure the client to run **node** with four arguments, in order.

1. The absolute path to **mcp/launch.mjs** in the repository.
2. Your local origin, for example **http://127.0.0.1:3000**.
3. The ID copied from Agents.
4. **read**, **propose** or **pay**.

Review the project and requested access in the browser. Choose the specific funded card for a payment grant. The grant lasts an hour. Use **read** to get recipient addresses. Use at least 1 ADA with at most six decimal places. Give each new payment a unique request_id of 8–80 letters, digits, dots, hyphens or underscores. Use **status** with the same ID if the result is unclear. Disconnect the client when finished.
`,
  ),
  guide(
    "Community",
    "token",
    "Supply and liquidity",
    "Follow an allocation from issuance to its release date or a pool lock.",
    `
## Inspect Lumen Works

Open [Lumen’s token](${examples.trade}). Compare the fixed supply with the amount still in the treasury. **Vesting & locks** shows which assets have actually moved into a schedule.

[![Lumen locked its pool position until 27 January 2027 on Preprod](/guides/lock.jpg)](${examples.lock})

## Decide where the supply goes

Open **Token**. Choose a name, ticker and supply. Allocate the entire supply across the treasury and planned destinations. Check every wallet and the date when each locked allocation first becomes available. A cliff delays access to the first release.

After issuance, follow each remaining transfer or vesting action. Verify the distribution before sharing the project on the board. A holding address can be a script, so the number of addresses can exceed the number of holder wallets.

## Read a pool

![YRC supply and reserves in the local Minswap V2 pool](/guides/guide-token.webp)

In this devnet example the initial trading reserves were 2 test ADA and 250 YRC. Dividing 2 by 250 gives **0.008 ADA per YRC**. That reserve ratio is a reference. A swap depends on size, fees and execution.

## Lock liquidity

Review both assets, reserves and the LP lock date before signing. Permission to pay the pool contracts and creation of the pool are separate steps. The example locked 223,597 LP units through 12 March 2027. Locking LP units restricts withdrawal of that liquidity. It does not freeze transfers of YRC. This example ran on a local network. On Preprod, Lumen Works opened its SPRK pool the same way, with 76 test ADA and 38,000 SPRK, and locked its 1,699,402 LP units until 27 January 2027.

## Buy and sell

[Open Trade SPRK](${examples.trade}) on Preprod. Buy and Sell use the connected wallet’s funds. The treasury’s pool position can stay locked while holders trade.

![A SPRK quote panel and market history on Preprod](/guides/trade.jpg)

Enter an amount to see a quote, price impact and minimum output. Review the price tolerance, network fee, Minswap order fee of up to 2 test ADA and refundable deposit of 2 test ADA. A signed order waits for Minswap to process it. A recorded buy of 5 test ADA returned 2,339 SPRK and the deposit. The next quote can differ.

For an unfilled order, use **Your open orders → Cancel** and wait for a confirmed refund. A network fee applies. Check the original order before retrying.

## Manage it from the token page

Signers and overseers can open **Manage this token** after issuance. Check the supply, distribution, planned vesting, pool position, LP locks, notice period and artwork. Depending on the treasury’s balances, signers can send tokens, vest or stream them, fund an airdrop or reward campaign, or lock LP units. In community mode, the panel directs signers to propose a payment for a holder vote.
`,
  ),
  guide(
    "Community",
    "governance",
    "Voting on payments",
    "Inspect the actual destination, amount and voting thresholds before deciding.",
    `
## Pick the right vote

[Mainnet → DAOs](/mainnet/explore/governance?view=daos) lists Liqwid, Minswap, Indigo, SundaeSwap and WingRiders. Search by token or policy ID. Each community runs its own discussions and votes. Listing a DAO does not give Yakusoku control over its treasury.

[Governance → Projects](/preprod/explore/governance?view=projects) covers decisions inside a project. [Governance → Cardano](/preprod/explore/governance) lists actions for the selected network. A registered delegated representative (DRep) can vote on an open network action using a compatible CIP-95 browser wallet. Guest wallets cannot cast those votes. Use [GovTool](https://gov.tools/) to propose a Cardano network action.

## Follow a project payment

Open [Canopy Commons](${examples.vote}) on Preprod. In **Fund 24 shade trees for the east footpath**, Abena proposes paying Dayo 24 test ADA. A vote in progress is still a proposal. Once the count is complete, the stewards must sign to execute a winning payment. The contract checks the approved recipient and amount.

![The shade tree, water tank and generator proposals on Preprod](/guides/governance.jpg)

## Check your voting power

Choose a community project with Governance. A team account uses signer approvals instead. Check how much voting power is available for this proposal. A token in your wallet must be staked before it can vote. Check the minimum stake for each action. Canopy’s recorded thresholds were 10 LEAF to vote and 1,000 LEAF to propose. A new test wallet may have enough for one action and too little for the other.

## Read a proposal

A holder proposes a payment. Once the draft has enough backing, the acceptance step opens voting. Read the recipient, amount and time left. Follow the linked discussion for context. Only an authorized forum account can post a reply. A discussion reply has no voting weight.

## Check the count

Look for the confirmed vote, then follow counting and execution as separate steps. On the local Bolga account, Yaa backed a payment for study materials with 100,000 BOLGA. The quorum was 200,000. No payment went out and the proposal deposit went home when the proposal closed.

![Closed proposals and the staked balances of five different holders](/guides/guide-govern.webp)
`,
  ),
  guide(
    "Community",
    "rewards",
    "Rewards and membership",
    "Compare the available funds with the benefits promised before you join.",
    `
## Check a funded list

[Lumen’s volunteer campaign](${examples.campaign}) shows the funding receipt and eligible wallets. Open **Funding receipt and public list** to compare addresses and amounts. The project publishes these details when it funds the campaign. Only a listed wallet can claim its amount once during the window.

## Find a claim

Use [Rewards](/preprod/explore/rewards) to find a campaign or a membership. Check the asset, eligible wallet and claim window. Funding requires the organizer to confirm that the recipient list can be published. Review the selected claims together and check the fee before signing.

## Read the deposit terms

![Workshop circle with its deposit, reward schedule and available balance](/guides/guide-membership.webp)

A local season called Workshop circle asked for 10 test ADA and offered three rewards of 2 each. Ama joined with her test wallet. The screen showed 28.69 ADA available against 16 in recorded obligations. The estimate uses activity recorded by this app. External activity may be missing and there is no guarantee of repayment.

## Collect, then redeem

Ama collected two reward vouchers and redeemed 4 test ADA. She then collected the third reward and requested the 10 ADA deposit back. That request issued another voucher. She redeemed both together for 12 ADA gross. The final redemption fee was 0.369159 ADA, leaving **11.630841 ADA** for that transaction. Joining, collecting and requesting the deposit have their own fees.

![Last redemption review on a phone with gross payout and fee](/guides/member-review-redeem.webp)

Check the vault payment in your history. A voucher still in the wallet has yet to be redeemed.
`,
  ),
  guide(
    "Review and build",
    "proof",
    "Check a receipt",
    "Start with a transaction hash and check what actually arrived.",
    `
## Check Kojo’s payment

[Open the invoice receipt](${examples.invoice}). The payment to Kojo was 2.40 test ADA. Find output 0 and compare its address and value with the transfer. The network fee is separate.

[![Keta Studio’s invoice payment confirmed on Cardano Preprod](/guides/receipt.jpg)](${examples.invoice})

**See approvals** leads to the project’s records. Check **Payment 1**. Use **Check file fingerprint** if you have the original invoice. A matching fingerprint means the bytes match the file referenced by the transaction. It cannot tell you if the work was delivered.

## Find the right network

Open Explorer on the network that processed the transaction. Use [Preprod Explorer](/preprod/explore/proof) for Kojo’s payment and [Mainnet Explorer](/mainnet/explore/proof) for real ADA payments when mainnet is enabled. Try an account name, address, token policy, proposal or transaction hash. Local Devnet uses a separate ledger.

## Compare the outputs

A receipt can contain several payments, change to the account and a fee. Find the recipient output by address and asset. Check the amount on that output instead of adding every output in the transaction.

![Transaction summary from a local Cardano devnet](/guides/explorer-receipt.webp)

Use the local transaction viewer on Devnet. On Preprod and mainnet, follow the external explorer link and compare the transaction hash, recipient output and fee.

To compare public records without connecting a wallet, open the final account setup transaction on [Preprod](https://preprod.cardanoscan.io/transaction/c2f40620eac1435a176ace1044e6babfbd83703ecf624c165387640f1e4e7128) and [mainnet](https://cardanoscan.io/transaction/f606721b3130f4136062ee5b5694103b3d4a95c346f399148c873f2677d0eb40). Each network has its own [deployment record](/docs/architecture#verify-a-deployment).

## Inspect the account

Choose **Treasury → View public rules** for current rules, pending changes and recent account activity. A change still under notice can differ from the current spending rules. For a private pay run, compare the fingerprint of your original register with the commitment on the receipt. The public record does not reveal the full register.
`,
  ),
  guide(
    "Review and build",
    "architecture",
    "How a payment works",
    "Follow one decision from a wallet review to a Cardano output.",
    `
## From a project to its participants

![The treasury, contracts and services used to read and submit transactions](/guides/system-light.png)

A team funds a project wallet. Payroll and grant payments leave under its rules. A holder buying SPRK places a separate order from their own wallet. Minswap processes the order against the pool. Those two transactions have different signers and different receipts.

## From terms to a receipt

![Payment flow through the browser, transaction builder, Cardano scripts and receipt](/guides/payment-flow.svg)

A browser-wallet signature proves control of a payment key. The web service keeps private agreements and drafts in PostgreSQL or embedded PGlite. It asks the TypeScript builders to read the live account and prepare the transaction. The wallet reviews the actual transaction. Depending on the project, several signers may need to approve the same body.

## Where the rules live

![Separate signer and terms records govern the smart wallet, with distinct paths for a card or schedule](/guides/account-rules.svg)

A seed output identifies an account. Two Contracts Library Settings instances keep signer authority and spending terms separate. The smart wallet and Aiken validators check the transaction. Separate outputs can hold a schedule, card or campaign. Updating an app profile cannot change a validator’s spending conditions.

Apps can be wrong about pending work. If an indexer lags after submission, keep the hash and wait for reconciliation. Creating another transaction can create a second payment.

## Inspect the code

The project began with [cardano-init](https://github.com/input-output-hk/cardano-init). Look in **on-chain/validators** for the local Plutus V3 rules and **off-chain/src/account** for the Mesh transaction builders. The web app uses Demeter for public network reads and Yaci for local Devnet.

## Verify a deployment

Choose the [Preprod manifest](https://github.com/Blockchain-Oracle/yakusoku/blob/master/deployments/preprod.json) or the [mainnet manifest](https://github.com/Blockchain-Oracle/yakusoku/blob/master/deployments/mainnet.json). Look under **accounts → yakusoku → opened** for the account opening transactions. Check the hashes in the explorer for that network. A deployment records the account and scripts. A payment needs its own [receipt](/docs/proof).

## Run the frontend

Use the toolchain in the [repository](https://github.com/Blockchain-Oracle/yakusoku). Copy **.env.example** to **.env.local**, set **DEMETER_API_KEY** to your own Cardano Blockfrost preprod port key and run **just frontend** at the repository root. Open **http://localhost:3000/preprod/home**. Never place recovery words or a private key in the browser configuration.

Mainnet beta requires both a recorded account in **deployments/mainnet.json** and a separate **DEMETER_API_KEY_MAINNET** on the server. Without both, the mainnet page explains that access is closed.
`,
  ),
];
