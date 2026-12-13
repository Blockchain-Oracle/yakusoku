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
    "Who can move the money?",
    "Yakusoku gives a Cardano project one shared treasury. Signers agree on who can be paid, how much and when. Anyone can check the result.",
    `
## Follow a payment

A coordinator has two people to pay. Ama is owed 2.40 ADA and Yaa is owed 3.15. The coordinator checks both agreements, then prepares one transaction. The signer sees each person and the 5.55 ADA total before the wallet opens.

![A signer reviewing two payments in one transaction on a local devnet](/guides/pay-review.webp)

The signed amounts travel together. Each person sees their own receipt. An observer can compare the transaction outputs with the public rules without opening the payroll register. These are test wallets on a local Cardano network.

## Choose your role

- **Signer** — [Fund the account](/docs/treasury), [invite a payee](/docs/payroll) and inspect each payment before signing.
- **Payee** — [Accept an agreement](/docs/payee), check your next pay date or find a payslip.
- **Token holder** — [Check the supply](/docs/token), [vote on a payment](/docs/governance) or [collect a reward](/docs/rewards).
- **Reviewer** — [Verify an output](/docs/proof) or [trace the contracts](/docs/architecture).

## Start on preprod

Open the [product map](/preprod/map) or [Explorer](/preprod/explore/proof). You can look around without signing in. To act, open [Try Yakusoku](/preprod/try): one click makes a funded Preprod test wallet in your browser and walks you through each place, with no extension. A browser wallet set to Cardano preprod works too; use only test ADA. The local projects shown here live on a separate devnet.
`,
  ),
  guide(
    "Get started",
    "wallet",
    "Wallet and settings",
    "Use the same wallet to return to your accounts, private agreements and claims.",
    `
## Connect and sign in

Check the network in the footer before you connect. Sign the sign-in challenge to see private information. A transaction opens a separate review with the network, outputs and fee. A request to sign in should never ask for recovery words.

If a wallet reports the wrong network, switch it to preprod and reconnect. An address beginning with **addr_test** alone cannot distinguish all Cardano test networks.

## Find your next action

[Accounts](/preprod/home) groups the work waiting for you under **Needs you**. Use **My wallet** for your own balances and claims. Press Command or Control and K to search, or use the [product map](/preprod/map) to see what this wallet can do for each project.

## Control notifications

In [Settings](/preprod/settings), save your name, pick an avatar and choose which activity can reach your email. The bell keeps the in-app record even when email is off. A saved Telegram handle is a profile field. Telegram delivery is unavailable. Review signed-in devices and end other sessions when a shared device is still connected.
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

## Give the right access

App membership and signing authority have different effects. A proposer can prepare work for a signer. A bookkeeper can check records and statements. Adding a member does not give them signing power. Confirm the wallet on a private membership link before sharing it.

For an account rule change, read which recipients, limits or signing keys will change. Collect the required signatures. If the change has a notice period, wait until it ends and then apply the change and finish any rule update. An approved change can still be waiting to take effect.

## Move funds

1. Open **Add money** and check the source wallet and destination project. Wait for a confirmed balance.
2. Choose **Send** and select the approved recipient, asset and amount. A limit refusal means the amount or the rule must change.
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

Open **My pay** from your wallet. A scheduled amount is still due until the project pays it. Open a confirmed entry for the transaction and PDF payslip. Sign in with the original wallet if a record is missing. Other workers’ agreements are private.

## Ask for a payment

Use a payment request for work outside the regular run. An invoice records the amount and what it covers. For a grant, check the deadline and the evidence needed for each milestone. A request, an approved milestone and a confirmed payment represent different events. Use the receipt to check that money arrived.
`,
  ),
  guide(
    "Run a project",
    "agents",
    "Agents and cards",
    "Give one assistant permission to read, propose or spend from a particular card.",
    `
## Start with a proposal

In **Agents** on a team or company account, create a separate identity. The self-managed option supports reading and proposals. The hosted test wallet can also sign a card payment on the server. Only use test funds.

![An agent with a card awaiting approval and a history of requests](/guides/guide-agents.webp)

A proposal puts a payment in front of the signers. In the local walkthrough the assistant proposed 2 test ADA for Kojo’s transport. The signer could inspect it in **Needs you**. Retrying with the same request ID returned the same proposal.

With a separate payment grant, the same agent received a refusal for 500 test ADA. It then paid Kojo 2 from card 2. A retry returned the original transaction. Disconnecting blocked the next request.

## Fund a card

Pick the recipients, period limit and expiry. Check the card wallet and issue it. Approve its address as a project payee, wait through any public notice and finish the rule update. Then fund the card. The signing wallet also needs its own ADA-only collateral output.

For example, a card for Yaa and Kojo with a limit of 20 ADA every 30 days must leave room for fees. A request for 20 ADA plus a fee would exceed the limit. Disconnect a client to end its access. Revoke the card to stop the card itself and return its balance.

## Connect a local MCP client

Use Node 22 or newer. Configure the client to run **node** with four arguments, in order.

1. The absolute path to **mcp/launch.mjs** in the repository.
2. Your local origin, for example **http://127.0.0.1:3000**.
3. The ID copied from Agents.
4. **read**, **propose** or **pay**.

Review the project and requested access in the browser. Choose the specific funded card for a payment grant. The grant lasts an hour. Use **read** to get recipient addresses. Use at least 1 ADA with at most six decimal places. Give each new payment a unique request_id of 8–80 letters, digits, dots, hyphens or underscores. Use **status** with the same ID if the result is unclear. The hosted preview gate limits external clients.
`,
  ),
  guide(
    "Community",
    "token",
    "Supply and liquidity",
    "Follow an allocation from issuance to its release date or a pool lock.",
    `
## Decide where the supply goes

Open **Token**. Choose a name, ticker and supply. Allocate the entire supply across the treasury and planned destinations. Check every wallet and the date when each locked allocation first becomes available. A cliff delays access to the first release.

After issuance, follow each remaining transfer or vesting action. Verify the distribution before sharing the project on the board. A holding address can be a script, so the number of addresses can exceed the number of holder wallets.

## Read a pool

![YRC supply and reserves in the local Minswap V2 pool](/guides/guide-token.webp)

In this devnet example the initial trading reserves were 2 test ADA and 250 YRC. Dividing 2 by 250 gives **0.008 ADA per YRC**. That reserve ratio is a reference. A swap depends on size, fees and execution.

## Lock liquidity

Review both assets, reserves and the LP lock date before signing. Permission to pay the pool contracts and creation of the pool are separate steps. The example locked 223,597 LP units through 12 March 2027. Locking LP units restricts withdrawal of that liquidity. It does not freeze transfers of YRC. This example ran on a local network. On Preprod, Lumen Works opened its SPRK pool the same way, with 76 test ADA and 38,000 SPRK, and locked its 1,699,402 LP units until 27 January 2027.

## Buy and sell

Anyone can trade from the token page through the token's own Minswap V2 pool. The panel quotes from the pool's reserves, shows the price impact, the 2 ADA Minswap order fee and the 2 ADA deposit that comes back with the result, and sets a price limit of 1, 2 or 5%. An order waits at Minswap's order contract until Minswap's batcher fills it. On Preprod a ₳5 buy from the token page filled 31 seconds after it landed, paying the 2,339 SPRK the panel quoted and the 2 ADA deposit back. **Cancel** under "Your open orders" returns everything in it.

## Manage it from the token page

Signers see **Manage this token** on the token page. It lists what holders check, each with its proof or the next move: the supply issued once, the first distribution, team and investor tokens on a schedule, a Minswap pool, locked LP, the notice before rule changes, and the name and artwork. It shows the project's share of the pool, then the moves: send, vest or stream, airdrop to a list, run a reward campaign and lock LP units. The notice period is fixed when the project opens, so the panel shows it rather than offering to change it.
`,
  ),
  guide(
    "Community",
    "governance",
    "Voting on payments",
    "Inspect the actual destination, amount and voting thresholds before deciding.",
    `
## Check your voting power

Choose a community project with Governance. A team account uses signer approvals instead. Check how much voting power is available for this proposal. A token in your wallet must be staked before it can vote. Check delegated positions and locks before changing a stake.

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
## Find the right network

Open [Explorer](/preprod/explore/proof) or use the search shortcut. Try an account name, address, token policy, proposal or transaction hash. A local devnet transaction cannot be found on a public preprod explorer.

## Compare the outputs

A receipt can contain several payments, change to the account and a fee. Find the recipient output by address and asset. Check the amount on that output instead of adding every output in the transaction.

![Transaction summary from a local Cardano devnet](/guides/explorer-receipt.webp)

The integrated transaction viewer covers devnet. Use the external explorer link for a public network. For example, [the preprod account opening](https://preprod.cardanoscan.io/transaction/c2f40620eac1435a176ace1044e6babfbd83703ecf624c165387640f1e4e7128) is a public transaction.

## Inspect the account

Choose **Treasury → View public rules** for the rule history and account activity. A change still under notice can differ from the current spending rules. For a private pay run, compare the fingerprint of your original register with the commitment on the receipt. The public record does not reveal the full register.
`,
  ),
  guide(
    "Review and build",
    "architecture",
    "How a payment works",
    "Follow one decision from a wallet review to a Cardano output.",
    `
## From terms to a receipt

![Payment flow through the browser, transaction builder, Cardano scripts and receipt](/guides/payment-flow.svg)

A browser-wallet signature proves control of a payment key. The web service keeps private agreements and drafts in PostgreSQL or embedded PGlite. It asks the TypeScript builders to read the live account and prepare the transaction. The wallet reviews the actual transaction. Depending on the project, several signers may need to approve the same body.

## Where the rules live

![Separate signer and terms records govern the smart wallet, with distinct paths for a card or schedule](/guides/account-rules.svg)

A seed output identifies an account. Two Contracts Library Settings instances keep signer authority and spending terms separate. The smart wallet and Aiken validators check the transaction. Separate outputs can hold a schedule, card or campaign. Updating an app profile cannot change a validator’s spending conditions.

Apps can be wrong about pending work. If an indexer lags after submission, keep the hash and wait for reconciliation. Creating another transaction can create a second payment.

## Inspect the code

The project began with [cardano-init](https://github.com/input-output-hk/cardano-init). Look in **on-chain/validators** for the local Plutus V3 rules and **off-chain/src/account** for the Mesh transaction builders. The web app uses Demeter for public network reads and Yaci for the local devnet. The preprod manifest records six opening transactions and four stored reference scripts. A derived script hash alone does not demonstrate a user flow.

## Run the frontend

Use the toolchain in the [repository](https://github.com/Blockchain-Oracle/yakusoku). Copy **.env.example** to **.env.local**, set **DEMETER_API_KEY** to your own Cardano Blockfrost preprod port key and run **just frontend** at the repository root. Open **http://localhost:3000/preprod/home**. Never place recovery words or a private key in the browser configuration.
`,
  ),
];
