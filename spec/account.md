# The account

One account holds a team's money. Every way money leaves it (a payment, a
stream, a vesting, a card's allowance, a campaign or revenue season, a bond, a
token launch) runs under rules the chain checks, decided by the account's
signers, its overseers, or its holders' vote.

The account is built on IOG's contracts-library: its **smart wallet** holds the
money, two **Settings** records hold who signs and the terms, and the library's
**vesting**, **DAO** and **event-triggered bond** carry the schedules, votes
and bonds. Our validators compose with them through withdraw-0 scripts: each
one is a stake credential whose withdrawal of zero runs its checks in the same
transaction.

## Actors

| Actor | Role |
|---|---|
| Signers | The members in the signers record. `threshold` of them approve a payment, a proposal, an issue of a card, a season post. |
| Overseers | Optional second group. Approve the payments a tier sends to them, and the applying of a change once its notice has passed. |
| Depositor | Anyone the deposit rules allow: puts money into the wallet. |
| Payee | A payment's receiver; may have a lifetime total in the terms. |
| Recipient, beneficiary | The person a stream or a vesting pays. |
| Card holder | A key with its own small wallet, spending alone within the card's rules. |
| Holder | Holds the account's token; votes in Community mode, claims revenue shares. |
| Anyone | Can apply a change after its notice, push a stream's claim, sweep revenue, claim a season entitlement for its claimant. Money only ever reaches the person it belongs to. |

## Assets

- **Control NFT** (`account(seed)` policy `A`, name `control`): marks the
  control record. `A` names the account: every other script is parameterised
  by it.
- **Settings NFTs** (name `settings`): one under the signers record's policy,
  one under the terms record's policy (the library's Settings, each named from
  its own seed).
- **Wallet NFT** (name `wallet`, the library smart wallet's policy `W`): marks
  the wallet UTxO that holds the money.
- **Season NFTs** (`claims(A)`), **payload NFTs** (`proposal_payload`),
  **bond record NFTs** (`bond_admin(A)`): one per season, proposal payload and
  bond, each named from a seed UTxO.
- **The account's token** (`token_policy(A, seed)`): one CIP-68 fungible token
  (label 333) and its reference token (label 100).

## Records

| Record | Where | Datum | Changed by |
|---|---|---|---|
| Control | `account(seed)` script address | `Control { parts, overseers, overseer_threshold, paused, frozen, closed }` | `account(seed)` spend: pause, resume, overseers, freeze/unfreeze a card, close |
| Signers | library Settings | the library wallet config: spenders (rules) and depositors (rules), plus our `members` and `threshold` | propose (signers' threshold, `team_auth`), apply after notice (`apply_no_close`) |
| Terms | library Settings | `Terms { rules, depositors, end_date, return_address, treasury_funded, mode, assets, payees, schedule_to, revenue }` | same as signers |
| Wallet | library smart wallet | `[spenders' state, depositors' state]`, our entry is `RulesState { periods, paid }` | every payment and deposit |
| Script store | `script_store(A)` | none; reference scripts | never spent except by the team to retire |

`Parts` (in the control datum) names every script of the account, so any
validator can find the others from the control record alone.

## Validators

### `account(seed)`: mint and spend

- **Mint `Create`**: spends `seed`; mints exactly one `control`; the output at
  its own address carries a well-formed `Control` (`overseers` distinct, the
  threshold between 1 and their count, or 0 with none).
- **Spend**: the continuation keeps the NFT and the parts.
  - `Pause`: any one signer or overseer; nothing leaves until resumed.
  - `Resume`: the overseers' threshold (the signers' when there are none).
  - `ChangeOverseers`: the signers' threshold and the current overseers'; the
    result is well formed.
  - `Freeze { card }`: any one signer or overseer stops one card at once.
    `Unfreeze { card }`: the signers' threshold.
  - `Close`: marks the account closed, in the transaction whose wallet NFT
    burns (see `account_admin`). The control NFT never burns, so late returns
    still know where home is.

### `team_auth(A)`: withdraw

Approves when the signers record's `threshold` of its `members` signed. In
Community mode it also needs `dao_execute`'s withdrawal: a won vote.

### `apply_no_close(A)`: withdraw

The Settings records' `apply_auth`. It allows launching a record and applying a
pending change once its `next_apply` has passed. With overseers, applying needs
their threshold. It never allows closing a record early.

### `account_admin(A)`: withdraw

The wallet's admin. It allows creating the wallet only with the exact rules in
the terms, swapping rules only to what the terms list, and closing only when
everything goes to the return address (or the treasury, for a treasury-funded
account), after the end date or with the team's agreement. The close fee is
capped.

### `stake_guard(A)`: withdraw and publish

The stake part of every address the account owns. Rewards leave only to the
wallet. Registration is free; delegation and a DRep vote need the team.

### `script_store(A)`: spend

Holds the account's reference scripts (the wallet and `account_rules`). Only
the team can spend them, and only home.

### `account_rules(A, W)`: the wallet's own rule

One withdraw-0 spender of the smart wallet. It reads the terms and the control
record and checks, for every payment out of the wallet:

1. the rules in the wallet datum are the terms' current rules;
2. the account is not paused and the end date has not passed;
3. in Community mode, a vote won (`dao_execute` withdrew);
4. for each asset with a cap: the validity range sits inside one period
   (`upper <= (lower / interval + 1) * interval`), and what leaves this period
   (fees included for ada) stays within the cap;
5. for each tier the outflow passes, its need is met: that many members
   signed, or the overseers' threshold;
6. each payee's paid total stays within its lifetime total. Money into a
   stream counts for its recipient, into a vesting for its beneficiary.

A payee's total counts each output's whole value to them, so an output that
continues something they already hold (a card topped up) counts that balance
again: conservative, never in the payee's favour. Its state advances exactly: the period's spend (reset when a new period
starts) and each payee's total. Library rules run beside it, unmodified: the
recipient allow list, the fee cap, and the deposit allow list.

Refusal labels (each a trace the off-chain builder mirrors before signing):
`rules out of date: swap them first`, `the account is paused`, `after the end
date`, `not voted`, `one period per payment`, `over the period's cap`, `needs a
higher approval tier`, `over a payee's total`. A card adds `the card is
frozen` and `the card has expired`.

### `card_rules(A, Wg)` and `allowance_admin(A)`

A card is its own smart wallet whose rule checks the account's pause, the
card's freeze and its end date. `allowance_admin(A)` is every card's admin:
issued with the signers' threshold, revoked by any one signer, everything
going home.

### `stream(A)`: spend

A stream's record never changes: what was paid is the total minus what the UTxO
still holds.

- `Claim`: anyone; what has vested since the cliff, minus what was paid, goes to
  the recipient; the rest stays with the same datum.
- `Stop`: the team; earned pay to the recipient, the rest home.
- `Move`: the recipient only; to a new address.

### `return_to_account(A)` and `homebound(A)`

`return_to_account(A)` is the locker of every library vesting the account makes:
it approves only when what leaves those vestings arrives home. Anything at
`homebound(A)` can only go home.

### `claims(A)` and `revenue_in(A)`

A season holds a budget and two Merkle Patricia Forestry roots: what each
claimant is entitled to (cumulative) and what each has claimed.

- `Post`: the team posts a new entitled root; a dispute window opens, during
  which re-posting replaces a wrong root, which never pays.
- `Claim`: anyone, after the window and before the season ends, for a claimant:
  pays `entitled - claimed`, straight to the claimant or into a vesting, and
  records the new claimed total.
- `TopUp`: anyone. `Close`: after the end, anyone; what is left goes home.

`revenue_in(A)` receives revenue with or without a datum; anyone sweeps it, the
terms' share to the revenue season's pot and the rest into the wallet.

### `proposal_payload`, `dao_execute`, `dao_reject`

In Community mode the holders vote with the library DAO. A payload, created with
the proposal, says exactly what "yes" does. `dao_execute` runs only when the
library's tally named it the winner, and checks the transaction does the
payload and nothing more: the listed payouts, settings changes, mints and
certificates, spending only the wallet and what the payload lists.
`dao_reject` lets a winning "no" end its proposal.

### `bond_admin(A)`

The account as a bond's issuer for the library's event-triggered bond. Each
bond's ids are written once, with the team's approval, into a record; every
issuer action names its record and must fit it.

### `token_policy(A, seed)`

Mints once, with the team's approval, by spending `seed`: the supply is sealed.
The whole supply lands in the wallet; the reference token sits at the script
with the metadata, which the team can update. Holders may burn their own.

## Transactions

| Transaction | Spends | Mints | Withdraws (zero) | Signed by |
|---|---|---|---|---|
| Open, 1 seeds | payer | – | – | payer |
| Open, 2 control | seed | control | – | payer |
| Open, 3 records | two seeds | two settings NFTs | `apply_no_close` | payer |
| Open, 4 store | payer | – | – | payer |
| Open, 5 wallet | seed | wallet NFT | `account_admin`, every rule (published) | payer |
| Deposit | wallet | – | each depositor rule | depositor |
| Pay | wallet | – | `account_rules`, allow list, fee cap | the signers the tiers need |
| Pause, resume | control | – | – | one signer or overseer / overseers' threshold |
| Propose a change | the record | – | `team_auth` | threshold |
| Apply a change | the record | – | `apply_no_close` | anyone (overseers if set) |
| Swap rules | wallet | – | `account_admin`, old and new rules (published) | anyone, once the terms changed |
| Stream claim | stream | – | – | anyone (pays the recipient) |
| Stream stop | stream, wallet | – | `team_auth`, depositor rules | threshold |
| Vesting claim, recover | lock | – | `return_to_account` (recover) | beneficiary / anyone after recovery |
| Card issue, 1 seeds; 2 records; 3 wallet | seeds | card signers NFT; card wallet NFT | `apply_no_close`; `allowance_admin` | payer; the team's threshold |
| Card top-up | wallet, card | – | account rules, the card's depositor rule | the signers the tiers need |
| Card pay | card | – | `card_rules`, limit, fee cap | holder |
| Card freeze, unfreeze | control | – | – | one signer / threshold |
| Card revoke | card, card signers | burns both NFTs | `allowance_admin` | any one signer |
| Close | control, wallet, records | burns every NFT | `account_admin`, unpublishes every rule | threshold (anyone after the end date) |

Opening registers the stake credential of every withdraw-0 authoriser the
account has (`team_auth`, `apply_no_close`, `account_admin`, `stake_guard`,
`return_to_account`, `allowance_admin`, `bond_admin`), the feature ones
included, so a later flow never has to guess whether one is registered. Each
deposit is kept for good: an authoriser refuses deregistration, so no one can
unregister it and break its account. The rules' deposits come back at close.

The account's own script, its wallet, `account_rules` and each card's wallet
script are kept as reference scripts at the store, so control changes, the
close and card payments carry none of them inline.

The payment's fee is paid from the wallet: there is no change output, so the
allow list sees only payees and the wallet. Collateral is a signer's pure-ada
UTxO.

## Invariants

1. Nothing leaves the wallet except through its rules, which come only from the
   terms, which change only after notice.
2. Money only reaches the people it belongs to: payees on the allow list,
   recipients and beneficiaries, claimants, or home.
3. A period's spend never passes its cap, fees included.
4. A pause stops every outflow at once, and one person can pull it.
5. No change applies before its notice, and no record closes early.
6. The supply of the account's token is fixed at launch.
7. A won vote does exactly what its proposal said.

## Not yet built

`milestone(A)` (tranches released on reviewers' evidence), `airdrop(A)`
(shard NFTs and a claim tree), `purchase_points` and the redemption escrow
are named in `Parts` and the rules already route them; their validators come
next.
