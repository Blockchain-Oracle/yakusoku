//// The account's on-chain records.
////
//// One account is identified by the policy `A` of its control record, a
//// one-shot NFT minted from a seed UTxO. Every other part of the account takes
//// `A` as its only identifying parameter and finds the rest through the control
//// record, which names the other parts once, at creation, and never changes
//// them. That breaks the hash loop between the library's Settings records and
//// the scripts that authorise them (see `spec/account.md`).

use aiken/collection/list
use aiken/crypto.{ScriptHash, VerificationKeyHash}
use cardano/address.{Address, Credential}
use cardano/assets.{AssetName, PolicyId}

/// The control NFT's asset name.
pub const control_token = "control"

/// The library Settings NFT's asset name (fixed by `@contracts-library/meshjs`).
pub const settings_token = "settings"

/// An asset: ada is the empty policy and the empty name.
pub type AssetClass {
  policy: PolicyId,
  name: AssetName,
}

/// The parts of one account, fixed when it is created.
pub type Parts {
  /// Policy of the signers record `P` (library `settings`, `WalletConfig`).
  signers: PolicyId,
  /// Policy of the terms record `T` (library `settings`, `Terms`).
  terms: PolicyId,
  /// The wallet `W` (library `smart_wallet`): its script hash is both its
  /// payment credential and its NFT policy.
  wallet: ScriptHash,
  /// The wallet NFT's asset name.
  wallet_token: AssetName,
  /// `stake_guard(A)`: the stake part of every address the account owns.
  stake: ScriptHash,
  /// `stream(A)`: stoppable schedules.
  stream: ScriptHash,
  /// `milestone(A)`: tranches released on evidence.
  milestone: ScriptHash,
  /// `airdrop(A)`: claim shards.
  airdrop: ScriptHash,
  /// The library `vesting` validator: schedules nobody can stop.
  vesting: ScriptHash,
  /// `return_to_account(A)`: the locker of every vesting the account creates.
  home: ScriptHash,
  /// `claims(A)`: campaign and revenue seasons (two-tree claims).
  claims: ScriptHash,
}

/// The control record's datum, at the address of `account(A)`.
pub type Control {
  parts: Parts,
  /// Independent overseers (may be empty).
  overseers: List<VerificationKeyHash>,
  /// How many overseers must agree to resume, apply a change or replace them.
  overseer_threshold: Int,
  /// While `True`, nothing leaves the wallet or any card.
  paused: Bool,
  /// Cards (their wallet script hashes) that may not spend.
  frozen: List<ScriptHash>,
  /// The wallet has closed: anything still coming home goes to the terms'
  /// return address instead (the control record itself is never burned, so
  /// late returns always have somewhere to go).
  closed: Bool,
}

/// Most cards frozen at once (keeps the record small enough to reference).
pub const max_frozen = 64

/// Most a close may spend on its own fee (a close runs no spending rules).
pub const max_close_fee = 5_000_000

/// Most a "goes home" transaction may take out of what goes home for its fee.
pub const max_home_fee = 2_000_000

/// The stake key deposit every account script registered with (mainnet's and
/// preprod's): what a deregistration at close refunds, which goes home too.
pub const key_deposit = 2_000_000

/// How the account is run.
pub type Mode {
  /// Signers approve every payment.
  Team
  /// Signers plus roles and cards (roles are enforced through tiers and cards).
  Company
  /// Holders vote: a payment must end a proposal won by `dao_execute`.
  Community { dao_execute: ScriptHash }
}

/// Who must also sign once a period's running total passes `over`.
pub type Need {
  /// At least this many of the signers record's members.
  Members(Int)
  /// The overseers' threshold.
  Overseers
}

/// An extra approval required above an amount.
pub type Tier {
  over: Int,
  needs: Need,
}

/// What the account promises about one asset.
pub type AssetTerms {
  asset: AssetClass,
  /// Period length in POSIX ms (fixed periods from 0, like the library's).
  interval: Int,
  /// Most that may leave in one period (`None`: no cap from this rule).
  cap: Option<Int>,
  /// Extra approvals above amounts, judged on the period's running total.
  tiers: List<Tier>,
}

/// "Each person gets at most their total."
pub type PayeeTotal {
  payee: Credential,
  asset: AssetClass,
  total: Int,
}

/// The terms record's datum (`T.current`).
pub type Terms {
  /// The wallet's spender scripts, exactly (library rules and ours).
  rules: List<ScriptHash>,
  /// The wallet's depositor scripts, exactly.
  depositors: List<ScriptHash>,
  /// After this time (POSIX ms) nothing leaves and anyone may close.
  end_date: Option<Int>,
  /// Where everything goes when the account closes.
  return_address: Address,
  /// Funded by a Cardano treasury withdrawal: held ada votes Abstain, never
  /// a pool, and leftover ada returns to the treasury on close.
  treasury_funded: Bool,
  mode: Mode,
  assets: List<AssetTerms>,
  payees: List<PayeeTotal>,
  /// Who a stream, vesting or milestone may name as its recipient (payment
  /// credentials). Empty: anyone the signers approve in the read-back.
  schedule_to: List<Credential>,
  /// The revenue splitter's share, when the account shares revenue.
  revenue: Option<RevenueTerms>,
  /// Points per purchase (`purchase_points(A)`), when the account gives them.
  points: Option<PointsTerms>,
}

/// "Every ₳1 you pay earns 10 points": minted by `purchase_points(A)` beside
/// a payment into the wallet, never more than the payment earns.
/// Most entries a terms list may hold, so every transaction that reads the
/// terms stays within the budget whatever the team proposes.
pub const max_terms_entries = 200

/// Most assets the terms may give spending rules.
pub const max_terms_assets = 16

/// Terms the account can keep: periods that move forward, caps and totals
/// that can't be negative, tiers with a reachable need, a revenue share of at
/// most the whole, a positive points rate, and lists of a bounded size.
pub fn terms_valid(terms: Terms) -> Bool {
  and {
    list.length(terms.assets) <= max_terms_assets,
    list.length(terms.payees) <= max_terms_entries,
    list.length(terms.schedule_to) <= max_terms_entries,
    list.all(
      terms.assets,
      fn(at) {
        and {
          at.interval > 0,
          when at.cap is {
            Some(cap) -> cap >= 0
            None -> True
          },
          list.all(
            at.tiers,
            fn(tier) {
              tier.over >= 0 && when tier.needs is {
                Members(n) -> n > 0
                Overseers -> True
              }
            },
          ),
        }
      },
    ),
    list.all(terms.payees, fn(p) { p.total >= 0 }),
    when terms.revenue is {
      Some(r) -> r.share >= 0 && r.share <= 10_000
      None -> True
    },
    when terms.points is {
      Some(p) -> p.numerator > 0 && p.denominator > 0
      None -> True
    },
  }
}

pub type PointsTerms {
  /// What a purchase pays in.
  paid_in: AssetClass,
  /// Points per unit paid: `paid * numerator / denominator`, rounded down.
  numerator: Int,
  denominator: Int,
  /// The points token's name under `purchase_points(A)`.
  name: ByteArray,
}

/// "X% of all revenue goes to holders": enforced at the door by `revenue_in`.
pub type RevenueTerms {
  /// Share of each sweep, in basis points (1/100 of a percent).
  share: Int,
  /// The season (its NFT name under `claims(A)`) whose pot receives the share.
  season: ByteArray,
}

/// `account_rules`'s own state in the wallet datum.
pub type RulesState {
  periods: List<PeriodSpend>,
  paid: List<Paid>,
}

pub type PeriodSpend {
  asset: AssetClass,
  /// End of the charged period (a multiple of the asset's interval).
  period: Int,
  spent: Int,
}

pub type Paid {
  payee: Credential,
  asset: AssetClass,
  paid: Int,
}

/// One asset of a stream and its total.
pub type StreamAsset {
  asset: AssetClass,
  total: Int,
}

/// A stoppable stream's record (`stream(A)`); it never changes except on Move.
pub type StreamDatum {
  /// Who may move the stream to a new address.
  recipient: Credential,
  /// Where every payout goes.
  recipient_address: Address,
  assets: List<StreamAsset>,
  /// Linear release from `start` to `end` (POSIX ms).
  start: Int,
  end: Int,
  /// Nothing is earned before this time; at it, the linear amount so far.
  cliff: Int,
  /// Lovelace held only to keep the output alive (never streamed).
  reserve: Int,
}

/// How a milestone tranche is paid.
pub type Release {
  /// Straight to the payee.
  AtOnce
  /// Into a library vesting from `start` to `end`.
  Vested { start: Int, end: Int }
}

/// One tranche of a milestone grant.
pub type Tranche {
  amounts: List<StreamAsset>,
  release: Release,
}

/// A milestone grant (`milestone(A)`).
pub type MilestoneDatum {
  payee: Credential,
  payee_address: Address,
  reviewers: List<VerificationKeyHash>,
  reviewers_needed: Int,
  /// May release alone (a dispute's tie-breaker).
  arbiter: Option<VerificationKeyHash>,
  /// Tranches still to pay, in order.
  tranches: List<Tranche>,
  /// After this, anyone may send what is left home.
  deadline: Int,
  reserve: Int,
}

/// One shard of an airdrop (`airdrop(A)`). Its NFT names it (the opening
/// seed's name, then a 2-byte shard index); `list_hash` is the whole list's
/// fingerprint, the same in every shard of one airdrop. `root` holds the
/// entries not yet claimed: key the claimant's address, value the amount.
pub type AirdropDatum {
  list_hash: ByteArray,
  root: ByteArray,
  asset: AssetClass,
  /// Lovelace each claim's output carries beside the amount (its minimum ada
  /// for a token; zero for an ada airdrop).
  ada_each: Int,
  release: Release,
  /// Claims close at this time; after it, anyone sends the shard home.
  end_time: Int,
}

/// A campaign or revenue season (`claims(A)`): one budget, two trees.
/// `entitled` holds each claimant's cumulative entitlement and is re-posted
/// each period, each post opening a dispute window; `claimed` holds what each
/// has already taken and only ever grows, so a new root can never pay twice.
pub type Season {
  asset: AssetClass,
  entitled: ByteArray,
  claimed: ByteArray,
  /// When the current entitlement root was posted (an upper bound).
  posted_at: Int,
  /// Claims wait this long after each post (disputes replace the root).
  window: Int,
  /// After this, anyone sends what is left home.
  ends: Int,
  release: Release,
  /// Lovelace held only to keep the output alive.
  reserve: Int,
}

/// How long after a vesting ends the account may recover what nobody claimed.
pub const recovery_after = 31_536_000_000
