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
| Terms | library Settings | `Terms { rules, depositors, end_date, return_address, treasury_funded, mode, assets, payees, schedule_to, revenue, points }` | same as signers |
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
    result is well formed, and only the overseers and their threshold change
    (never `paused`, `frozen` or `closed`).
  - `Freeze { card }`: any one signer or overseer stops one card at once.
    `Unfreeze { card }`: the signers' threshold.
  - `Close`: marks the account closed, in the transaction whose wallet NFT
    burns (see `account_admin`, which in turn demands this). The control NFT
    never burns, so late returns still know where home is.

### `team_auth(A)`: withdraw

Approves when the signers record's `threshold` of its `members` signed. In
Community mode it also needs `dao_execute`'s withdrawal: a won vote.

### `apply_no_close(A)`: withdraw

The Settings records' `apply_auth`. It allows launching a record and applying a
pending change once its `next_apply` has passed. With overseers, applying needs
their threshold. It never allows closing a record early, and the account's own
signers and terms records never close at all: a closed account's late returns
read the terms for their return address. Other Settings records (a card's, the
DAO's) close only with the wallet.

### `account_admin(A)`: withdraw

The wallet's admin. It allows creating the wallet only with the exact rules in
the terms, and only with terms the account can keep (`terms_valid`: periods of
some length, caps and totals not negative, tiers with a reachable need, a
revenue share of at most 10,000 basis points, a positive points rate, at most
16 assets with spending rules and 200 entries in each list; every proposed
change of terms is held to the same). It swaps rules only to what the terms
list. It closes only after the end date or with the team's agreement, only
with the control record marked closed in the same transaction, and only when
everything goes to the return address (or the treasury, for a treasury-funded
account): the wallet's value, any rewards withdrawn beside the close, and ₳2
(`key_deposit`) for each stake deregistration the close refunds. A
treasury-funded close sends back at most what the returned tokens need (₳1.5
plus ₳0.5 a distinct token, however the outputs are split; nothing without
tokens). The close fee is capped.

### `stake_guard(A)`: withdraw and publish

The stake part of every address the account owns. Rewards leave only home:
into the wallet, with the close's routing as it closes, or to the return
address once it has (through `home_receives`, so never beside another kind of
return). Registration is free; delegation and a DRep vote need the team (a
treasury-funded account votes Abstain only); deregistration only as the ended
account's wallet closes.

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
   stream counts for its recipient, into a vesting for its beneficiary, into a
   milestone grant for its payee;
7. every stream, vesting, grant, shard and season it makes sits at the
   account's own address for it (the stake guard as its stake part, so it
   votes and earns as the account does) and is well formed and funded: a
   stream pays the recipient's own address (`recipient_address`'s payment
   credential is `recipient`) and holds its totals and reserve; a vesting
   recovers home after it ends, lists its bundle in the library's order and
   holds it; a grant pays its payee's own address, has tranches, reviewers who
   can release them, vested tranches that start before they end and list
   their amounts in the library's order, and holds every tranche plus its
   reserve.

A payee's total counts each output's whole value to them, so an output that
continues something they already hold (a card topped up) counts that balance
again: conservative, never in the payee's favour. Its state advances exactly: the period's spend (reset when a new period
starts) and each payee's total. Library rules run beside it, unmodified: the
recipient allow list, the fee cap, and the deposit allow list.

A Community account runs without the recipient allow list. Every payment
needs a won vote: each payout the payload names is its own exact output
(`pays_exactly`), the wallet loses no more than those payouts and a fee of at
most `max_home_fee`, and nothing is spent but the wallet, what the payload
lists and the executor's own keys; a list would add nothing but block the
proposer's refund.

Refusal labels (each a trace the off-chain builder mirrors before signing):
`rules out of date: swap them first`, `the account is paused`, `after the end
date`, `not voted`, `one period per payment`, `over the period's cap`, `needs a
higher approval tier`, `over a payee's total`. A card adds `the card is
frozen` and `the card has expired`.

### Optional payment evidence (PAY-08)

A payment can include one metadata entry under application label
`1498108757` (`0x594b5355`, YKSU). Its value is a list of three strings
`["yakusoku-v1", "file" | "link", sha256]`. The digest is exactly 64
lowercase hexadecimal characters. For files, hash the original bytes. For
links, hash the UTF-8 bytes of the HTTPS URL after trimming surrounding
whitespace. Retain the exact spelling, query and fragment. No request is made
to the destination. The digest covers the URL text, so changing the content
at that URL has no effect.

The builder commits the metadata before computing fees or gathering witnesses.
The fingerprint applies to every output of that payment. The signed transaction
body commits to the auxiliary bytes through its BLAKE2b-256 hash at key 7.
Verifiers check this commitment and the transaction ID before comparing a
locally recomputed SHA-256. A match establishes equality with the committed
digest. It cannot establish who made the file or whether its contents are true.

The file, its name, the raw URL and the payment reason are excluded from this
metadata. The digest and type are public and can reveal a match for guessed
inputs. No validator, required signer, spending limit or payee rule changes.

### `card_rules(A, Wg)` and `allowance_admin(A)`

A card is its own smart wallet whose rule checks the account's pause, the
card's freeze and its end date. `allowance_admin(A)` is every card's admin:
issued with the signers' threshold, revoked by any one signer, everything
going home.

### `stream(A)`: spend

A stream's record never changes: what was paid is the total minus what the UTxO
still holds.

- `Claim`: anyone; what has vested since the cliff, minus what was paid, goes to
  the recipient; the rest stays with the same datum. Once the stream has
  ended, the last claim pays the recipient everything it holds, the reserve
  and anything sent to it included, so nothing is left unguarded.
- `Stop`: the team; earned pay to the recipient, the rest home. Several
  streams stop in one transaction: each checks only its own recipient's pay,
  and the first stream input (by output reference) checks the team's approval
  and that the rest of every stream in the transaction goes home, once.
  Claims and moves are one stream per transaction, so every stream in a batch
  is stopping.
- `Move`: the recipient only; to a new address of the person it then names;
  one stream per transaction.

### `milestone(A)`: spend

A grant paid in tranches as the work is delivered. The account funds the whole
grant in one payment (its rules check the record, rule 7), after which the team
can't take it back before the deadline. The record never changes except to drop
the tranche just paid.

- `Release { evidence }`: `reviewers_needed` distinct reviewers sign, or the
  arbiter alone, before the deadline. The first tranche reaches the payee: at
  `payee_address` tagged with this grant's output reference (`AtOnce`), or into
  a library vesting for the payee whose locker is `return_to_account(A)` and
  that recovers `recovery_after` after it ends (`Vested`; nothing but the
  wallet is spent beside it, since a vesting payout is matched by its record,
  which another script's spend could carry too). The rest stays at the
  same address with the record minus that tranche; after the last tranche, what
  is left (the reserve) goes home. `evidence` is the fingerprint of what was
  approved, kept on chain in the redeemer. One grant per transaction, so two
  grants can't share a payout or a continuation.
- `Return`: anyone, after the deadline: every grant spent in the transaction
  goes home together.

Refusal labels: `one grant per release`, `needs the reviewers or the arbiter`,
`past the deadline`, `the tranche must reach the payee`, `the rest must stay in
the grant`, `before the deadline`, `it can only go home`.

### `airdrop(A)`: mint and spend

A list of claimants paid from K shards. One payment out of the wallet opens an
airdrop: each shard is an output here holding its NFT (minted by this script
beside it, named from a seed the payment spends, then a 2-byte index), and an
`AirdropDatum { list_hash, root, asset, ada_each, release, end_time }`. The
root is a Merkle Patricia Forestry of the shard's entries: key the claimant's
full address (CIP-19 bytes, network nibble cleared), value the amount (16
bytes, big-endian). `list_hash`, the fingerprint of the whole list, is what the
signers approve, with its count and total.

- `mint Open { seed }`: the seed is spent and the wallet pays (spent with
  `Spend`, not a `Deposit`, which anyone may make: so the wallet's signers and
  rules, and the vote in Community mode, approved the payment); every token
  minted is named from the seed, quantity 1, alone inside a well-formed shard here
  (32-byte hashes, `ada_each >= 0`, an end after the transaction, a vesting
  that starts before it ends). The shards are the transaction's outputs at
  this address, in their names' order (the minted names are sorted, so the
  check is one walk down both), and nothing else goes to the airdrop in an
  opening. One opening holds up to 40 shards within mainnet's limits (15,746
  bytes and 14.3M memory at 40, measured on the devnet; 45 passes the 16,384-byte
  limit; see `deployments/measurements.json`). `mint Retire`: only
  burns.
- `Claim { entries }`: anyone, before the end, one shard per transaction. Each
  entry is deleted from the tree with its proof, in order, so each is paid once;
  its amount plus `ada_each` reaches the claimant's own address tagged with this
  shard's output reference (`AtOnce`), or a library vesting for the claimant's
  payment credential that recovers home (`Vested`). Each entry takes an output
  of its own, so two can't be met by one; a vested claim spends nothing else
  beside the shard. The shard continues at the same address with its NFT and
  no other, the new root and at least the rest of its value.
- `Return`: anyone, after the end: every shard spent goes home together and
  each NFT burns.

Refusal labels: `the seed must be spent`, `only a payment from the account
opens an airdrop`, `nothing minted`, `each shard is named from the seed, into a
well-formed shard`, `retiring only burns`, `nothing claimed`, `the airdrop has
ended`, `one shard per claim`, `each claim must reach its claimant`, `the rest
must stay in the shard`, `the airdrop is still open`, `its NFT must burn`, `it
can only go home`.

### `return_to_account(A)` and `homebound(A)`

`return_to_account(A)` is the locker of every library vesting the account makes:
it approves only when what leaves those vestings arrives home. Anything at
`homebound(A)` can only go home: it is where a business sends the points or
coupons it accepts, so a redemption's only exit is a deposit into the account.

Every return home (these two, a stream's stop, a grant's or a shard's return,
a season's close, a revenue sweep, the store) goes through `home_receives`:
the caller counts everything at its own addresses, and no other script's input
may be spent beside them but the wallet's, so two kinds of return can never
count one deposit twice. Rewards withdrawn from the stake guard in the same
transaction must come home too. The submitter keeps at most `max_home_fee`.

### `purchase_points(A)`: mint

`Terms.points = Some(PointsTerms { paid_in, numerator, denominator, name })`
says "every unit of `paid_in` paid in earns `numerator / denominator` points";
it changes with notice like every term.

- `Award`: in the same transaction as a `Deposit`, mint exactly
  `floor(paid * numerator / denominator)` of `name`, where `paid` is how much
  more `paid_in` the wallet holds after. Every other input is a person's own
  key and no rewards are withdrawn, so only money from outside earns points: a
  shard, a stream, revenue going home or a bond vault earns no one anything.
  The points go wherever the payer sends them.
- `Burn`: anyone burns points they hold.

Refusal labels: `a points rate is positive`, `points are for money from outside
the account`, `points need a matching payment into the account`, `burning only
burns`.

### `claims(A)` and `revenue_in(A)`

A season holds a budget and two Merkle Patricia Forestry roots: what each
claimant is entitled to (cumulative) and what each has claimed.

- `mint Open { seed }`: the team's threshold approves (`team_auth`) and the
  seed is spent (the builders fund the budget from a payment out of the
  wallet): one NFT named from the seed, into one output at the account's
  season address holding the season with nothing claimed, a reserve not below
  zero, a vesting release that starts before it ends, an end after the first
  window, a dispute window above zero, and the first window
  counted from the end of the opening's validity (`posted_at >=` its upper
  bound), so an opening's list waits a full window like any post. `mint
  Retire`: only burns.
- `Post`: the team posts a new entitled root; a dispute window opens, during
  which re-posting replaces a wrong root, which never pays.
- `Claim`: anyone, after the window, and landing by the season's end (its
  upper bound at most `ends`), for a claimant: pays `entitled - claimed`,
  straight to the claimant or into a vesting, and records the new claimed
  total. Claims for the same account may share a transaction. For N > 1
  season inputs, the first N outputs pay them in ledger input order. Each
  has a separate receipt at the transaction hash and output index, even for
  identical vestings. No unrelated scripts may be spent in a batch or a
  vested claim. Each season keeps its own NFT, claimed root and reserve.
  A single immediate claim retains its original input-reference tag. Everything else the season holds
  stays in it, its reserve and any other token included, with its NFT and no
  other.
- `TopUp`: anyone. `Close`: after the end, anyone; what is left goes home.

`revenue_in(A)` receives revenue with or without a datum; anyone sweeps it, the
terms' share to the revenue season's pot and the rest into the wallet.

### `proposal_payload`, `dao_execute`, `dao_reject`

In Community mode the holders vote with the library DAO. A payload, created with
the proposal, says exactly what "yes" does. When its proposal ends, the payload
burns and its deposit, with anything else it held, goes back to the proposer in
an output tagged with the payload's output reference, so two payloads closing
together can't share one refund. `dao_execute` runs only when the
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
| Open, 2 refs (stores `account` and the wallet) | payer | – | – | payer |
| Open, 3 control | seed | control (`account` by reference) | – | payer |
| Open, 4 records | two seeds | two settings NFTs | `apply_no_close` | payer |
| Open, 5 store (`account_rules`, the deposit list) | payer | – | – | payer |
| Open, 6 wallet | seed | wallet NFT | `account_admin`, every rule (published) | payer |
| Open, 7 abstain (treasury-funded only) | – | – | `stake_guard` (vote delegation to Abstain) | payer: Abstain needs no signatures |
| Delegate | – | – | `stake_guard`: a pool and any DRep with `team_approves`; Abstain alone with none; a treasury-funded account Abstain only | threshold, or anyone for Abstain |
| Deposit | wallet | – | each depositor rule | depositor |
| Pay | wallet | – | `account_rules`, allow list, fee cap | the signers the tiers need |
| Pause, resume | control | – | – | one signer or overseer / overseers' threshold |
| Propose a change | the record | – | `team_auth` | threshold |
| Apply a change | the record | – | `apply_no_close` | anyone (overseers if set) |
| Swap rules | wallet | – | `account_admin`, old and new rules (published) | anyone, once the terms changed |
| Stream claim | stream | – | – | anyone (pays the recipient) |
| Stream stop | stream, wallet | – | `team_auth`, depositor rules | threshold |
| Vesting claim, recover | lock | – | `return_to_account` (recover) | beneficiary / anyone after recovery |
| Fund a grant | wallet | – | `account_rules`, allow list, fee cap | the signers the tiers need |
| Release a tranche | grant (wallet for the last) | – | depositor rules (last tranche) | the reviewers needed, or the arbiter |
| Return a grant | grants, wallet | – | depositor rules | anyone, after the deadline |
| Store the airdrop script | payer | – | – | payer (once per account) |
| Open an airdrop | wallet | the shards' NFTs (`airdrop` Open) | `account_rules`, allow list, fee cap | the signers the tiers need |
| Claim an airdrop | one shard | – | – | anyone (each entry fixes its destination) |
| Return an airdrop | shards, wallet | burns the shards' NFTs | depositor rules | anyone, after the end |
| Store the season scripts | payer | – | – | payer (once per account, in batches under 14 KB) |
| Open a season | wallet | the season NFT (`claims` Open) | `account_rules`, allow list, fee cap; `team_auth` | the signers the tiers need |
| Post a season's list | season | – | `team_auth` | threshold |
| Claim from seasons | one or more seasons of one account | – | – (a vesting for a vested season) | anyone (pays the claimant) |
| Top up a season | season | – | – | anyone |
| Close a season | season, wallet | burns the season NFT | depositor rules | anyone, after the end |
| Sweep revenue | `revenue_in` UTxOs, revenue season, wallet | – | depositor rules | anyone: the terms' share to the season's pot, the rest home |
| Buy with points | wallet (`Deposit`) | the points earned (`purchase_points` Award) | depositor rules | the buyer |
| Burn points | – | `purchase_points` Burn | – | the holder |
| Card issue, 1 seeds; 2 records; 3 wallet | seeds | card signers NFT; card wallet NFT | `apply_no_close`; `allowance_admin` | payer; the team's threshold |
| Card top-up | wallet, card | – | account rules, the card's depositor rule | the signers the tiers need |
| Card pay | card | – | `card_rules`, limit, fee cap | holder |
| Card freeze, unfreeze | control | – | – | one signer / threshold |
| Card revoke | card | burns the card wallet NFT (its signers record stays: the library's settings record has no close) | `allowance_admin` | any one signer |
| Close | control, wallet | burns the wallet NFT; the control record stays, marked closed, and the signers and terms records stay (`apply_no_close` refuses their burn) | `account_admin`, unregisters every rule (their deposits come back) | threshold, and the overseers' if there are any (anyone after the end date) |
| Store sweep | every store UTxO | – | – | threshold, after the close |
| Launch seed | payer | – | – | payer (an output at the store) |
| Launch | launch seed, wallet | reference token and supply (`token_policy`) | each depositor rule | threshold |
| DAO open | payer's seed | DAO settings NFT | `apply_no_close`; registers `dao_execute`, `dao_reject` | payer |
| Stake | holder | stake position NFT | – | holder |
| Propose (vote) | stake position | proposal NFT, payload NFT (`proposal_payload`) | – | holder |
| Accept, vote, end voting, tally | proposal (library) | vote NFT (vote) | – | holder / anyone |
| Execute | proposal, payload, wallet | burns the payload NFT | `dao_execute`, account rules, fee cap | the signers' threshold: the library wallet checks it on every spend, and no rule can waive it (they can't spend without a won vote; a Community account may set a threshold of 1 so any one steward executes) |
| Bond open | payer's seed | bond record NFT (`bond_admin`) | – | threshold; registers the bond's module credentials |
| Bond register | registry node (core) | registry node | `bond_admin` (issuer), core issuance | threshold |
| Vault from the wallet | wallet | vault NFT, named from the wallet's UTxO | `bond_admin` (vault authority), account rules | the signers the tiers need |
| Join from the wallet | wallet, vault | certificate step 0 | core issuance, bond issuance, account rules | the signers the tiers need |

Opening registers the stake credential of every withdraw-0 authoriser the
account has (`team_auth`, `apply_no_close`, `account_admin`, `stake_guard`,
`return_to_account`, `allowance_admin`, `bond_admin`), the feature ones
included, so a later flow never has to guess whether one is registered. Each
deposit is kept for good: an authoriser refuses deregistration, so no one can
unregister it and break its account. The rules' deposits come back at close.

The account's own script, its wallet, `account_rules` and each card's wallet
script are kept as reference scripts at the store, so control changes, the
close and card payments carry none of them inline. `allowance_admin` joins
them with the account's first card: that card's seeds step puts it at the
store, so a card's wallet step and its revoke read it from there beside the
card's five rule scripts, which they register or unregister inline (with it
inline too, a card with one payee passed the 16 KB limit).

The payment's fee is paid from the wallet: there is no change output, so the
allow list sees only payees and the wallet. Collateral is a signer's pure-ada
UTxO: the one its wallet keeps aside for collateral when it names one, else its
largest. Where the payer also pays the fee (a claim, a stop, a card's seeds),
the collateral stays out of coin selection, since some wallets refuse a body
whose collateral is also an input; a wallet holding a single coin and naming
no collateral uses that one coin for both, which the ledger allows.

Other contracts' parts ride inside a payment: a DAO execution, a vault
opening, a bond join. Each of their outputs that the wallet funds is a payout
(counted by the rules) carrying what was already there or is minted beside it,
so only the wallet's share counts as leaving it. A join's certificate is owned
by `team_auth(A)` as its stake credential, so moving or claiming it takes the
team's signatures. Never `stake_guard(A)`: it passes any zero withdrawal.

## Invariants

1. Nothing leaves the wallet except through its rules, which come only from the
   terms, which change only after notice.
2. Money only reaches the people it belongs to: payees on the allow list,
   recipients and beneficiaries, claimants, or home.
3. A period's spend never passes its cap, fees included.
4. A pause stops everything leaving the wallet and every card at once, and one
   person can pull it. Schedules already made (streams, vestings, grants,
   airdrops, seasons) keep paying the people they name: they can't be
   redirected, and a pause never holds back promised pay (ACC-11).
5. No change applies before its notice, no record closes early, and the
   signers and terms records never close.
6. The supply of the account's token is fixed at launch.
7. A won vote does exactly what its proposal said.
8. Whatever goes home is counted once: one kind of return per transaction,
   and every payout an output of its own (tagged with what it pays for, or
   the only one of its kind in the transaction).
9. Nothing the account holds can be stranded: a closed account's late
   returns and rewards reach the return address, every schedule and record
   it makes is one its scripts can spend, and a schedule's last payout takes
   everything it held.
