//// The account's promises on every payment, and the cards.
////
//// `account_rules(A, W)` is one wallet rule (a withdraw-0 spender of the
//// library smart wallet) that keeps every promise of ours at once, reading its
//// parameters from the terms record `T`, so a terms change needs no script
//// swap. Its state (each asset's period spend, each payee's paid total) lives
//// in its own entry of the wallet datum. Library rules (payee allow list, ada
//// cap, fee cap, deposit allow list) run beside it, unmodified.
////
//// `card_rules(A, Wg)` is a card wallet's own rule: the account's pause, the
//// card's freeze and its end date. `allowance_admin(A)` is every card
//// wallet's admin: issued by the signers' threshold, revoked by any one signer
//// with everything going home.

use aiken/collection/dict
use aiken/collection/list
use aiken/collection/pairs
use aiken/crypto.{ScriptHash}
use cardano/address.{Address, Credential, Inline, Script}
use cardano/assets.{AssetName, PolicyId}
use cardano/certificate.{Certificate}
use cardano/transaction.{InlineDatum, Output, Transaction}
use contracts_library/smart_wallet/types.{WalletDatum}
use contracts_library/smart_wallet/types.{WalletConfig} as wallet_types
use contracts_library/smart_wallet/withdrawal.{Spender}
use contracts_library/vesting/linear.{bundle_well_formed}
use contracts_library/vesting/types.{VestedAsset, VestingDatum} as vesting_types
use contracts_library/withdraw_zero.{accept_registration}
use yakusoku/fixtures.{ada_, alice, bob, mallory, ngozi, now, olu, usd} as fx
use yakusoku/read.{must}
use yakusoku/records.{
  AssetClass, AssetTerms, Community, Control, Members, MilestoneDatum, Need,
  Overseers, Paid, Parts, PayeeTotal, PeriodSpend, RulesState, StreamDatum,
  Terms, Vested,
}
use yakusoku/schedule.{as_bundle, period_end, stream_valid, totals_positive}

// ------------------------------------------------------------ the promises

/// The state a fresh `account_rules` entry starts with.
pub fn initial_state() -> RulesState {
  RulesState { periods: [], paid: [] }
}

/// A required approval is present.
fn need_met(need: Need, self: Transaction, control: Control) -> Bool {
  when need is {
    Members(m) -> {
      let config = read.signers(self, control.parts)
      read.count_signed(config.members, self) >= m
    }
    Overseers -> read.overseers_signed(self, control)
  }
}

/// Every asset's period, cap and tiers; returns the next period state, or
/// fails naming the promise that broke.
fn charge_periods(
  self: Transaction,
  control: Control,
  terms: Terms,
  current: List<PeriodSpend>,
) -> List<PeriodSpend> {
  let lower = read.lower(self)
  let upper = read.upper(self)
  list.map(
    terms.assets,
    fn(at: AssetTerms) {
      let out = read.outflow(self, control.parts, at.asset)
      let period = period_end(lower, at.interval)
      let previous = list.find(
        current,
        fn(p: PeriodSpend) { p.asset == at.asset },
      )
      let carried = when previous is {
        Some(p) -> {
          // Periods only move forward.
          expect p.period <= period
          if p.period == period {
            p.spent
          } else {
            0
          }
        }
        None -> 0
      }
      let spent = carried + out
      // The validity range sits inside one period, so the charge is honest.
      expect must(upper <= period, @"one period per payment")
      let within_cap = when at.cap is {
        Some(cap) -> spent <= cap
        None -> True
      }
      expect must(within_cap, @"over the period's cap")
      // Tiers apply only when this asset moves.
      let tiers_met = out == 0 || list.all(
        at.tiers,
        fn(tier) { spent <= tier.over || need_met(tier.needs, self, control) },
      )
      expect must(tiers_met, @"needs a higher approval tier")
      PeriodSpend { asset: at.asset, period, spent }
    },
  )
}

/// Who an output pays, for payee totals: the address itself, or the recipient
/// named in a stream, vesting or milestone record.
fn paid_to(output: Output, parts: Parts) -> Option<Credential> {
  let payment = output.address.payment_credential
  if payment == Script(parts.stream) {
    expect InlineDatum(raw) = output.datum
    expect datum: StreamDatum = raw
    Some(datum.recipient)
  } else if payment == Script(parts.milestone) {
    expect InlineDatum(raw) = output.datum
    expect datum: MilestoneDatum = raw
    Some(datum.payee)
  } else if payment == Script(parts.vesting) {
    expect InlineDatum(raw) = output.datum
    expect datum: VestingDatum = raw
    Some(datum.beneficiary)
  } else if payment == Script(parts.wallet) {
    None
  } else {
    Some(payment)
  }
}

/// Every payee's running total; fails if one would pass their total.
fn charge_payees(
  self: Transaction,
  parts: Parts,
  terms: Terms,
  current: List<Paid>,
) -> List<Paid> {
  list.map(
    terms.payees,
    fn(pt: PayeeTotal) {
      let now = list.foldl(
        self.outputs,
        0,
        fn(output, acc) {
          if paid_to(output, parts) == Some(pt.payee) {
            acc + read.amount(output.value, pt.asset)
          } else {
            acc
          }
        },
      )
      let before = when
        list.find(
          current,
          fn(p: Paid) { p.payee == pt.payee && p.asset == pt.asset },
        )
      is {
        Some(p) -> p.paid
        None -> 0
      }
      let paid = before + now
      expect must(paid <= pt.total, @"over a payee's total")
      Paid { payee: pt.payee, asset: pt.asset, paid }
    },
  )
}

/// A schedule may name this recipient.
fn recipient_allowed(terms: Terms, recipient: Credential) -> Bool {
  terms.schedule_to == [] || list.has(terms.schedule_to, recipient)
}

/// Every output into one of the account's schedule addresses carries a record
/// the account can keep its promises about.
fn schedules_well_formed(self: Transaction, parts: Parts, terms: Terms) -> Bool {
  list.all(
    self.outputs,
    fn(output) {
      let payment = output.address.payment_credential
      // Whatever the account locks keeps its stake part, so it votes and
      // earns as the account does (Abstain, for treasury ada).
      let staked = fn(script) { output.address == read.owned(parts, script) }
      if payment == Script(parts.stream) {
        expect InlineDatum(raw) = output.datum
        expect datum: StreamDatum = raw
        and {
          staked(parts.stream)?,
          stream_valid(datum)?,
          recipient_allowed(terms, datum.recipient)?,
          stream_funded(output, datum)?,
        }
      } else if payment == Script(parts.vesting) {
        expect InlineDatum(raw) = output.datum
        expect datum: VestingDatum = raw
        and {
          staked(parts.vesting)?,
          // A bundle the library can release, and the money to release.
          bundle_well_formed(datum.vesting)?,
          read.covers(
            output.value,
            list.foldl(
              datum.vesting,
              assets.zero,
              fn(item, acc) {
                assets.add(acc, item.policy, item.name, item.total)
              },
            ),
            0,
          )?,
          // Recovery and unlocks can only come home.
          (datum.locker == Script(parts.home))?,
          (datum.recovery_time > datum.end_time)?,
          (datum.start_time < datum.end_time)?,
          (datum.beneficiary == Script(parts.home) || recipient_allowed(
            terms,
            datum.beneficiary,
          ))?,
        }
      } else if payment == Script(parts.milestone) {
        expect InlineDatum(raw) = output.datum
        expect datum: MilestoneDatum = raw
        and {
          staked(parts.milestone)?,
          (datum.tranches != [])?,
          list.all(
            datum.tranches,
            fn(t) {
              totals_positive(t.amounts) && when t.release is {
                // Released as a library vesting, so in its order.
                Vested { start, end } ->
                  start < end && bundle_well_formed(as_bundle(t.amounts))
                _ -> True
              }
            },
          )?,
          (datum.payee_address.payment_credential == datum.payee)?,
          (datum.reviewers_needed > 0)?,
          (datum.reviewers_needed <= list.length(list.unique(datum.reviewers)))?,
          recipient_allowed(terms, datum.payee)?,
          grant_funded(output, datum)?,
        }
      } else if payment == Script(parts.airdrop) {
        // A shard carries its own NFT, minted in this transaction.
        let shard_nfts = assets.tokens(output.value, parts.airdrop)
        staked(parts.airdrop) && dict.size(shard_nfts) == 1 && list.all(
          dict.keys(shard_nfts),
          fn(name) { assets.quantity_of(self.mint, parts.airdrop, name) == 1 },
        )
      } else if payment == Script(parts.claims) {
        // A season carries its own NFT: opened here, or topped up from its
        // own input. Anything else there could never leave.
        let season_nfts = assets.tokens(output.value, parts.claims)
        staked(parts.claims) && dict.size(season_nfts) == 1 && list.all(
          dict.keys(season_nfts),
          fn(name) {
            assets.quantity_of(self.mint, parts.claims, name) == 1 || list.any(
              self.inputs,
              fn(input) {
                assets.quantity_of(input.output.value, parts.claims, name) == 1
              },
            )
          },
        )
      } else {
        True
      }
    },
  )
}

/// A stream output holds its totals and its reserve.
fn stream_funded(output: Output, datum: StreamDatum) -> Bool {
  list.all(
    datum.assets,
    fn(item) {
      let extra = if item.asset.policy == "" {
        datum.reserve
      } else {
        0
      }
      read.amount(output.value, item.asset) >= item.total + extra
    },
  )
}

/// A grant output holds every tranche and its reserve.
fn grant_funded(output: Output, datum: MilestoneDatum) -> Bool {
  let promised = list.foldl(
    datum.tranches,
    assets.from_lovelace(datum.reserve),
    fn(t, acc) {
      list.foldl(
        t.amounts,
        acc,
        fn(item, acc) {
          assets.add(acc, item.asset.policy, item.asset.name, item.total)
        },
      )
    },
  )
  read.covers(output.value, promised, 0)
}

/// The promise check, as a function the tests call directly.
pub fn keeps_promises(
  self: Transaction,
  a: PolicyId,
  current: RulesState,
  next: RulesState,
) -> Bool {
  let control = read.control(self, a)
  let parts = control.parts
  let terms = read.terms(self, parts)
  let before_end = when terms.end_date is {
    Some(end) -> read.upper(self) <= end
    None -> True
  }
  let voted = when terms.mode is {
    Community { dao_execute } ->
      pairs.has_key(self.withdrawals, Script(dao_execute))
    _ -> True
  }
  // The wallet runs exactly the rules the terms name (a terms change applies
  // to the library rules through a rule swap before anything else leaves).
  let current_rules = when read.wallet_input(self, parts) is {
    Some(input) -> {
      expect InlineDatum(raw) = input.datum
      expect datum: WalletDatum = raw
      read.same_set(pairs.keys(datum.spenders), terms.rules) && read.same_set(
        pairs.keys(datum.depositors),
        terms.depositors,
      )
    }
    None -> False
  }
  and {
    must(current_rules, @"rules out of date: swap them first"),
    must(!control.paused, @"the account is paused"),
    must(before_end, @"after the end date"),
    must(voted, @"not voted"),
    schedules_well_formed(self, parts, terms)?,
    must(
      next == RulesState {
        periods: charge_periods(self, control, terms, current.periods),
        paid: charge_payees(self, parts, terms, current.paid),
      },
      @"state not advanced honestly",
    ),
  }
}

validator account_rules(
  a: PolicyId,
  wallet: Credential,
  wallet_token_name: AssetName,
) {
  withdraw(_redeemer: Data, account: Credential, self: Transaction) {
    expect Script(own_hash) = account
    expect current: RulesState = withdrawal.own_withdrawal_data_in(
      self,
      wallet,
      wallet_token_name,
      own_hash,
    )
    expect next: RulesState = withdrawal.own_withdrawal_data(
      self,
      wallet,
      wallet_token_name,
      own_hash,
    )
    keeps_promises(self, a, current, next)
  }

  publish(_redeemer: Data, certificate: Certificate, self: Transaction) {
    withdrawal.reference_publish(
      certificate,
      self,
      wallet,
      wallet_token_name,
      Spender,
      fn(data) {
        let fresh: Data = initial_state()
        data == fresh
      },
    )
  }

  else(_) {
    fail
  }
}

// ------------------------------------------------------------------ cards

/// A card may spend: the account isn't paused, the card isn't frozen and its
/// end date hasn't passed.
pub fn card_may_spend(
  self: Transaction,
  a: PolicyId,
  card: ScriptHash,
  until: Option<Int>,
) -> Bool {
  let control = read.control(self, a)
  let in_time = when until is {
    Some(end) -> read.upper(self) <= end
    None -> True
  }
  and {
    must(!control.paused, @"the account is paused"),
    must(!list.has(control.frozen, card), @"the card is frozen"),
    must(in_time, @"the card has expired"),
  }
}

validator card_rules(
  a: PolicyId,
  wallet: Credential,
  wallet_token_name: AssetName,
  until: Option<Int>,
) {
  withdraw(_redeemer: Data, account: Credential, self: Transaction) {
    expect Script(own_hash) = account
    expect Script(card) = wallet
    withdrawal.reference_withdraw(
      self,
      wallet,
      wallet_token_name,
      own_hash,
      Spender,
      fn(tx) { card_may_spend(tx, a, card, until) },
    )
  }

  publish(_redeemer: Data, certificate: Certificate, self: Transaction) {
    withdrawal.reference_publish(
      certificate,
      self,
      wallet,
      wallet_token_name,
      Spender,
      withdrawal.stateless_data_valid,
    )
  }

  else(_) {
    fail
  }
}

/// The cards an `allowance_admin` call acts on.
pub type CardRef {
  card: ScriptHash,
  token: AssetName,
}

/// The mint of this transaction is exactly these cards, each moving by
/// `quantity` (so no other wallet can borrow this admin's approval).
fn mint_is_exactly(
  self: Transaction,
  cards: List<CardRef>,
  quantity: Int,
) -> Bool {
  let expected = list.map(cards, fn(c) { (c.card, c.token, quantity) })
  let actual = assets.flatten(self.mint)
  list.length(actual) == list.length(expected) && list.all(
    expected,
    fn(e) { list.has(actual, e) },
  )
}

/// A closing card's every asset arrives in the account's wallet.
fn card_goes_home(self: Transaction, parts: Parts, cards: List<CardRef>) -> Bool {
  expect Some(before) = read.wallet_input(self, parts)
  expect Some(after) = read.wallet_output(self, parts)
  let closing = list.foldl(
    self.inputs,
    assets.zero,
    fn(input, acc) {
      if list.any(
        cards,
        fn(c) { assets.quantity_of(input.output.value, c.card, c.token) == 1 },
      ) {
        assets.merge(acc, input.output.value)
      } else {
        acc
      }
    },
  )
  let gained = assets.merge(after.value, assets.negate(before.value))
  list.all(
    assets.flatten(closing),
    fn(item) {
      let (policy, name, quantity) = item
      if list.any(cards, fn(c) { c.card == policy }) {
        // The card's own NFT burns.
        True
      } else if policy == "" {
        assets.lovelace_of(gained) >= quantity - self.fee
      } else {
        assets.quantity_of(gained, policy, name) >= quantity
      }
    },
  )
}

validator allowance_admin(a: PolicyId) {
  withdraw(redeemer: List<CardRef>, _account: Credential, self: Transaction) {
    let control = read.control(self, a)
    let parts = control.parts
    expect redeemer != []
    if mint_is_exactly(self, redeemer, 1) {
      // Issue: the signers' threshold.
      read.team_signed(self, parts)
    } else if mint_is_exactly(self, redeemer, -1) {
      // Revoke: any one signer, everything home.
      let config = read.signers(self, parts)
      and {
        (read.count_signed(config.members, self) >= 1)?,
        card_goes_home(self, parts, redeemer)?,
      }
    } else {
      // New limits mean a new card.
      must(False, @"cards are not rewritten")
    }
  }

  publish(_redeemer: Data, certificate: Certificate, _self: Transaction) {
    accept_registration(certificate)
  }

  else(_) {
    fail
  }
}

// ------------------------------------------------------------------ tests

/// A payment from the wallet: `outputs` paid, the wallet keeping the rest.
fn payment(
  outputs: List<Output>,
  held: assets.Assets,
  kept: assets.Assets,
  state: RulesState,
  next: RulesState,
  signers: List<ByteArray>,
) -> Transaction {
  transaction.placeholder
    |> fn(tx) {
        Transaction {
          ..tx,
          inputs: [fx.wallet_input(held, state)],
          reference_inputs: fx.references(fx.control(), fx.terms()),
          outputs: list.concat(outputs, [fx.wallet_output(kept, next)]),
        }
      }
    |> fx.valid(now, now + 86_400_000)
    |> fx.signed_by(signers)
    |> fx.with_rules
}

const ada = 1_000_000

/// The period that holds `now` (the second month).
const this_month = 5_184_000_000

fn state(ada_spent: Int, usd_spent: Int, ngozi_paid: Int) -> RulesState {
  RulesState {
    periods: [
      PeriodSpend { asset: ada_, period: this_month, spent: ada_spent },
      PeriodSpend { asset: usd, period: this_month, spent: usd_spent },
    ],
    paid: [Paid { payee: fx.credential(ngozi), asset: ada_, paid: ngozi_paid }],
  }
}

fn pays(key: ByteArray, lovelace: Int) -> Output {
  fx.pay(fx.person(key), assets.from_lovelace(lovelace))
}

test pays_a_payee_within_every_promise() {
  let tx = payment(
    [pays(ngozi, 1_000 * ada)],
    fx.wallet_value(100_000 * ada, 20_000_000_000),
    fx.wallet_value(99_000 * ada, 20_000_000_000),
    initial_state(),
    state(1_000 * ada, 0, 1_000 * ada),
    [alice],
  )
  keeps_promises(tx, fx.a, initial_state(), state(1_000 * ada, 0, 1_000 * ada))
}

test the_validator_reads_its_own_state_from_the_wallet() {
  let next = state(1_000 * ada, 0, 1_000 * ada)
  let tx = payment(
    [pays(ngozi, 1_000 * ada)],
    fx.wallet_value(100_000 * ada, 20_000_000_000),
    fx.wallet_value(99_000 * ada, 20_000_000_000),
    initial_state(),
    next,
    [alice],
  )
  account_rules.withdraw(
    fx.a,
    Script(fx.parts().wallet),
    fx.parts().wallet_token,
    Void,
    Script(fx.rules_hash),
    tx,
  )
}

test refuses_while_paused() fail {
  let next = state(1_000 * ada, 0, 1_000 * ada)
  let tx = payment(
    [pays(ngozi, 1_000 * ada)],
    fx.wallet_value(100_000 * ada, 0),
    fx.wallet_value(99_000 * ada, 0),
    initial_state(),
    next,
    [alice],
  )
  let paused = Control { ..fx.control(), paused: True }
  let tx = Transaction {
    ..tx,
    reference_inputs: fx.references(paused, fx.terms()),
  }
  keeps_promises(tx, fx.a, initial_state(), next)
}

test refuses_after_the_end_date() fail {
  let next = state(1_000 * ada, 0, 1_000 * ada)
  let tx = payment(
    [pays(ngozi, 1_000 * ada)],
    fx.wallet_value(100_000 * ada, 0),
    fx.wallet_value(99_000 * ada, 0),
    initial_state(),
    next,
    [alice],
  )
  let ended = Terms { ..fx.terms(), end_date: Some(now + 1) }
  let tx = Transaction {
    ..tx,
    reference_inputs: fx.references(fx.control(), ended),
  }
  keeps_promises(tx, fx.a, initial_state(), next)
}

test refuses_over_the_stablecoin_cap() fail {
  let over = 10_000_000_001
  let next = state(0, over, 0)
  let tx = payment(
    [fx.pay(fx.person(bob), assets.from_asset(usd.policy, usd.name, over))],
    fx.wallet_value(10 * ada, 20_000_000_000),
    fx.wallet_value(10 * ada, 20_000_000_000 - over),
    initial_state(),
    next,
    [alice],
  )
  keeps_promises(tx, fx.a, initial_state(), next)
}

test the_cap_counts_the_whole_period() fail {
  // ₳0 and $9,000 already spent this month; $1,001 more passes $10,000.
  let before = state(0, 9_000_000_000, 0)
  let next = state(0, 10_001_000_000, 0)
  let tx = payment(
    [
      fx.pay(
        fx.person(bob),
        assets.from_asset(usd.policy, usd.name, 1_001_000_000),
      ),
    ],
    fx.wallet_value(10 * ada, 20_000_000_000),
    fx.wallet_value(10 * ada, 18_999_000_000),
    before,
    next,
    [alice],
  )
  keeps_promises(tx, fx.a, before, next)
}

test a_new_period_starts_from_zero() {
  // Last month's $9,500 doesn't count this month.
  let before = RulesState {
    periods: [
      PeriodSpend { asset: ada_, period: this_month - fx.month, spent: 0 },
      PeriodSpend {
        asset: usd,
        period: this_month - fx.month,
        spent: 9_500_000_000,
      },
    ],
    paid: [],
  }
  let next = state(0, 1_000_000_000, 0)
  let tx = payment(
    [
      fx.pay(
        fx.person(bob),
        assets.from_asset(usd.policy, usd.name, 1_000_000_000),
      ),
    ],
    fx.wallet_value(10 * ada, 20_000_000_000),
    fx.wallet_value(10 * ada, 19_000_000_000),
    before,
    next,
    [alice],
  )
  keeps_promises(tx, fx.a, before, next)
}

test refuses_above_the_two_signer_tier_with_one() fail {
  let next = state(3_000 * ada, 0, 0)
  let tx = payment(
    [pays(bob, 3_000 * ada)],
    fx.wallet_value(100_000 * ada, 0),
    fx.wallet_value(97_000 * ada, 0),
    initial_state(),
    next,
    [alice],
  )
  keeps_promises(tx, fx.a, initial_state(), next)
}

test passes_the_two_signer_tier_with_two() {
  let next = state(3_000 * ada, 0, 0)
  let tx = payment(
    [pays(bob, 3_000 * ada)],
    fx.wallet_value(100_000 * ada, 0),
    fx.wallet_value(97_000 * ada, 0),
    initial_state(),
    next,
    [alice, bob],
  )
  keeps_promises(tx, fx.a, initial_state(), next)
}

test the_tier_counts_the_running_total() fail {
  // ₳1,500 earlier this month + ₳1,000 now passes ₳2,000: one signer isn't enough.
  let before = state(1_500 * ada, 0, 0)
  let next = state(2_500 * ada, 0, 0)
  let tx = payment(
    [pays(bob, 1_000 * ada)],
    fx.wallet_value(100_000 * ada, 0),
    fx.wallet_value(99_000 * ada, 0),
    before,
    next,
    [alice],
  )
  keeps_promises(tx, fx.a, before, next)
}

test refuses_above_the_overseer_tier_without_the_overseer() fail {
  let next = state(60_000 * ada, 0, 0)
  let tx = payment(
    [pays(bob, 60_000 * ada)],
    fx.wallet_value(100_000 * ada, 0),
    fx.wallet_value(40_000 * ada, 0),
    initial_state(),
    next,
    [alice, bob, carol_key],
  )
  keeps_promises(tx, fx.a, initial_state(), next)
}

const carol_key = fx.carol

test passes_the_overseer_tier_with_the_overseer() {
  let next = state(60_000 * ada, 0, 0)
  let tx = payment(
    [pays(bob, 60_000 * ada)],
    fx.wallet_value(100_000 * ada, 0),
    fx.wallet_value(40_000 * ada, 0),
    initial_state(),
    next,
    [alice, bob, olu],
  )
  keeps_promises(tx, fx.a, initial_state(), next)
}

test refuses_a_payee_over_their_total() fail {
  // Ngozi's total is ₳5,000; ₳4,500 paid earlier, ₳1,000 more is over.
  let before = state(0, 0, 4_500 * ada)
  let next = state(1_000 * ada, 0, 5_500 * ada)
  let tx = payment(
    [pays(ngozi, 1_000 * ada)],
    fx.wallet_value(100_000 * ada, 0),
    fx.wallet_value(99_000 * ada, 0),
    before,
    next,
    [alice, bob],
  )
  keeps_promises(tx, fx.a, before, next)
}

test refuses_rewritten_state() fail {
  // Pays ₳1,000 but writes the month's spend back to zero.
  let next = state(0, 0, 1_000 * ada)
  let tx = payment(
    [pays(ngozi, 1_000 * ada)],
    fx.wallet_value(100_000 * ada, 0),
    fx.wallet_value(99_000 * ada, 0),
    initial_state(),
    next,
    [alice],
  )
  keeps_promises(tx, fx.a, initial_state(), next)
}

test refuses_a_validity_range_across_two_periods() fail {
  let next = state(1_000 * ada, 0, 1_000 * ada)
  let tx = payment(
    [pays(ngozi, 1_000 * ada)],
    fx.wallet_value(100_000 * ada, 0),
    fx.wallet_value(99_000 * ada, 0),
    initial_state(),
    next,
    [alice],
  )
    |> fx.valid(now, this_month + 1)
  keeps_promises(tx, fx.a, initial_state(), next)
}

test refuses_a_stream_that_ends_before_it_starts() fail {
  let stream = StreamDatum {
    recipient: fx.credential(bob),
    recipient_address: fx.person(bob),
    assets: [records.StreamAsset { asset: ada_, total: 100 * ada }],
    start: now + 10,
    end: now,
    cliff: now + 10,
    reserve: 2 * ada,
  }
  let out = Output {
    address: fx.at_script(fx.parts().stream),
    value: assets.from_lovelace(102 * ada),
    datum: InlineDatum(stream),
    reference_script: None,
  }
  let next = state(102 * ada, 0, 0)
  let tx = payment(
    [out],
    fx.wallet_value(1_000 * ada, 0),
    fx.wallet_value(898 * ada, 0),
    initial_state(),
    next,
    [alice],
  )
  keeps_promises(tx, fx.a, initial_state(), next)
}

/// `out` leaves the wallet for one of the account's schedules (₳100 in all).
fn fund(out: Output) -> Bool {
  let spent = assets.lovelace_of(out.value)
  let next = state(spent, 0, 0)
  let tx = payment(
    [out],
    fx.wallet_value(1_000 * ada, 0),
    fx.wallet_value(1_000 * ada - spent, 0),
    initial_state(),
    next,
    [alice],
  )
  keeps_promises(tx, fx.a, initial_state(), next)
}

fn bobs_stream() -> StreamDatum {
  StreamDatum {
    recipient: fx.credential(bob),
    recipient_address: fx.person(bob),
    assets: [records.StreamAsset { asset: ada_, total: 98 * ada }],
    start: now,
    end: now + 100,
    cliff: now,
    reserve: 2 * ada,
  }
}

fn stream_out(at: Address, datum: StreamDatum) -> Output {
  Output {
    address: at,
    value: assets.from_lovelace(100 * ada),
    datum: InlineDatum(datum),
    reference_script: None,
  }
}

test funds_a_stream_to_its_recipient() {
  fund(stream_out(fx.at_script(fx.parts().stream), bobs_stream()))
}

test refuses_a_stream_that_pays_another_address_than_it_names() fail {
  fund(
    stream_out(
      fx.at_script(fx.parts().stream),
      StreamDatum { ..bobs_stream(), recipient_address: fx.person(mallory) },
    ),
  )
}

test refuses_a_stream_staked_away_from_the_account() fail {
  fund(
    stream_out(
      Address {
        payment_credential: Script(fx.parts().stream),
        stake_credential: Some(Inline(fx.credential(mallory))),
      },
      bobs_stream(),
    ),
  )
}

/// A vesting for Bob that recovers home, holding ₳100 and 50 USD.
fn vesting_out(bundle: List<VestedAsset>, held: Int) -> Output {
  Output {
    address: fx.at_script(fx.parts().vesting),
    value: assets.from_lovelace(held)
      |> assets.add(usd.policy, usd.name, 50),
    datum: InlineDatum(
      VestingDatum {
        beneficiary: fx.credential(bob),
        locker: Script(fx.parts().home),
        vesting: bundle,
        start_time: now,
        end_time: now + 100,
        recovery_time: now + 200,
      },
    ),
    reference_script: None,
  }
}

fn ada_and_usd() -> List<VestedAsset> {
  [
    VestedAsset { policy: "", name: "", total: 98 * ada },
    VestedAsset { policy: usd.policy, name: usd.name, total: 50 },
  ]
}

test funds_a_vesting_that_recovers_home() {
  fund(vesting_out(ada_and_usd(), 100 * ada))
}

test refuses_a_vesting_bundle_the_library_cannot_release() fail {
  fund(vesting_out(list.reverse(ada_and_usd()), 100 * ada))
}

test refuses_a_vesting_short_of_its_bundle() fail {
  fund(vesting_out(ada_and_usd(), 90 * ada))
}

/// A ₳500 grant to Bob in two tranches, paid out of the wallet with `held`.
/// ₳100 leaves into a shard or a season at `policy`'s address, holding one
/// NFT of `policy`: minted here, held by an input spent here, or neither.
fn fund_holder(policy: ByteArray, nft: Int, minted: Bool, spent: Bool) -> Bool {
  let name = #"5e01"
  let d: Data = 0
  let out = Output {
    address: fx.at_script(policy),
    value: assets.from_lovelace(100 * ada) |> assets.add(policy, name, nft),
    datum: InlineDatum(d),
    reference_script: None,
  }
  let next = state(100 * ada, 0, 0)
  let tx = payment(
    [out],
    fx.wallet_value(1_000 * ada, 0),
    fx.wallet_value(900 * ada, 0),
    initial_state(),
    next,
    [alice],
  )
  let held = fx.record(
    7,
    fx.at_script(policy),
    assets.from_lovelace(2 * ada) |> assets.add(policy, name, 1),
    d,
  )
  let tx = Transaction {
    ..tx,
    inputs: if spent {
      [held, ..tx.inputs]
    } else {
      tx.inputs
    },
    mint: if minted {
      assets.from_asset(policy, name, 1)
    } else {
      assets.zero
    },
  }
  keeps_promises(tx, fx.a, initial_state(), next)
}

test opens_an_airdrop_shard_with_its_nft() {
  fund_holder(fx.parts().airdrop, 1, True, False)
}

test refuses_a_shard_whose_nft_was_not_minted_here() fail {
  fund_holder(fx.parts().airdrop, 1, False, True)
}

test opens_a_season_with_its_nft() {
  fund_holder(fx.parts().claims, 1, True, False)
}

test tops_up_a_running_season() {
  fund_holder(fx.parts().claims, 1, False, True)
}

test refuses_money_into_the_claims_address_without_a_season() fail {
  fund_holder(fx.parts().claims, 0, False, False)
}

fn fund_grant(tranches: List<records.Tranche>, held: Int) -> Bool {
  let grant = MilestoneDatum {
    payee: fx.credential(bob),
    payee_address: fx.person(bob),
    reviewers: [alice, olu],
    reviewers_needed: 1,
    arbiter: None,
    tranches,
    deadline: now + 90 * 86_400_000,
    reserve: 2 * ada,
  }
  let out = Output {
    address: fx.at_script(fx.parts().milestone),
    value: assets.from_lovelace(held),
    datum: InlineDatum(grant),
    reference_script: None,
  }
  let next = state(held, 0, 0)
  let tx = payment(
    [out],
    fx.wallet_value(1_000 * ada, 0),
    fx.wallet_value(1_000 * ada - held, 0),
    initial_state(),
    next,
    [alice],
  )
  keeps_promises(tx, fx.a, initial_state(), next)
}

fn tranche(total: Int, release: records.Release) -> records.Tranche {
  records.Tranche {
    amounts: [records.StreamAsset { asset: ada_, total }],
    release,
  }
}

test funds_a_grant_with_every_tranche() {
  fund_grant(
    [tranche(300 * ada, records.AtOnce), tranche(200 * ada, records.AtOnce)],
    502 * ada,
  )
}

test refuses_a_grant_short_of_its_tranches() fail {
  fund_grant(
    [tranche(300 * ada, records.AtOnce), tranche(200 * ada, records.AtOnce)],
    400 * ada,
  )
}

test refuses_a_vested_tranche_that_ends_before_it_starts() fail {
  fund_grant(
    [
      tranche(300 * ada, Vested { start: now + 10, end: now }),
      tranche(200 * ada, records.AtOnce),
    ],
    502 * ada,
  )
}

test refuses_a_grant_that_pays_another_address_than_it_names() fail {
  let grant = MilestoneDatum {
    payee: fx.credential(bob),
    payee_address: fx.person(mallory),
    reviewers: [alice, olu],
    reviewers_needed: 1,
    arbiter: None,
    tranches: [tranche(300 * ada, records.AtOnce)],
    deadline: now + 90 * 86_400_000,
    reserve: 2 * ada,
  }
  fund(
    Output {
      address: fx.at_script(fx.parts().milestone),
      value: assets.from_lovelace(302 * ada),
      datum: InlineDatum(grant),
      reference_script: None,
    },
  )
}

/// A grant to Bob of one vested tranche of `amounts` (₳300 and 50 USD).
fn vested_grant(amounts: List<records.StreamAsset>) -> Output {
  Output {
    address: fx.at_script(fx.parts().milestone),
    value: assets.from_lovelace(302 * ada)
      |> assets.add(usd.policy, usd.name, 50),
    datum: InlineDatum(
      MilestoneDatum {
        payee: fx.credential(bob),
        payee_address: fx.person(bob),
        reviewers: [alice, olu],
        reviewers_needed: 1,
        arbiter: None,
        tranches: [
          records.Tranche {
            amounts,
            release: Vested { start: now, end: now + 10 },
          },
        ],
        deadline: now + 90 * 86_400_000,
        reserve: 2 * ada,
      },
    ),
    reference_script: None,
  }
}

fn ada_then_usd() -> List<records.StreamAsset> {
  [
    records.StreamAsset { asset: ada_, total: 300 * ada },
    records.StreamAsset { asset: usd, total: 50 },
  ]
}

test funds_a_vested_tranche_in_the_librarys_order() {
  fund(vested_grant(ada_then_usd()))
}

test refuses_a_vested_tranche_the_library_cannot_release() fail {
  fund(vested_grant(list.reverse(ada_then_usd())))
}

test refuses_a_vesting_that_does_not_recover_home() fail {
  let vesting = VestingDatum {
    beneficiary: fx.credential(bob),
    locker: fx.credential(alice),
    vesting: [],
    start_time: now,
    end_time: now + 100,
    recovery_time: now + 200,
  }
  let out = Output {
    address: fx.at_script(fx.parts().vesting),
    value: assets.from_lovelace(100 * ada),
    datum: InlineDatum(vesting),
    reference_script: None,
  }
  let next = state(100 * ada, 0, 0)
  let tx = payment(
    [out],
    fx.wallet_value(1_000 * ada, 0),
    fx.wallet_value(900 * ada, 0),
    initial_state(),
    next,
    [alice],
  )
  keeps_promises(tx, fx.a, initial_state(), next)
}

test community_mode_refuses_a_payment_without_a_won_vote() fail {
  let next = state(1_000 * ada, 0, 1_000 * ada)
  let tx = payment(
    [pays(ngozi, 1_000 * ada)],
    fx.wallet_value(100_000 * ada, 0),
    fx.wallet_value(99_000 * ada, 0),
    initial_state(),
    next,
    [alice],
  )
  let voted = Terms {
    ..fx.terms(),
    mode: Community {
      dao_execute: #"da000000000000000000000000000000000000000000000000000001",
    },
  }
  let tx = Transaction {
    ..tx,
    reference_inputs: fx.references(fx.control(), voted),
  }
  keeps_promises(tx, fx.a, initial_state(), next)
}

test community_mode_pays_with_a_won_vote() {
  let next = state(1_000 * ada, 0, 1_000 * ada)
  let dao_execute = #"da000000000000000000000000000000000000000000000000000001"
  let tx = payment(
    [pays(ngozi, 1_000 * ada)],
    fx.wallet_value(100_000 * ada, 0),
    fx.wallet_value(99_000 * ada, 0),
    initial_state(),
    next,
    [alice],
  )
  let voted = Terms { ..fx.terms(), mode: Community { dao_execute } }
  let tx = Transaction {
    ..tx,
    reference_inputs: fx.references(fx.control(), voted),
    withdrawals: [Pair(Script(dao_execute), 0), ..tx.withdrawals],
  }
  keeps_promises(tx, fx.a, initial_state(), next)
}

// Cards

const card = #"ca000000000000000000000000000000000000000000000000000001"

fn card_spend(c: Control) -> Transaction {
  transaction.placeholder
    |> fn(tx) {
        Transaction { ..tx, reference_inputs: fx.references(c, fx.terms()) }
      }
    |> fx.valid(now, now + 1_000)
}

test a_card_spends_while_the_account_runs() {
  card_may_spend(card_spend(fx.control()), fx.a, card, Some(now + 1_000))
}

test a_frozen_card_cannot_spend() fail {
  card_may_spend(
    card_spend(Control { ..fx.control(), frozen: [card] }),
    fx.a,
    card,
    None,
  )
}

test a_card_cannot_spend_while_the_account_is_paused() fail {
  card_may_spend(
    card_spend(Control { ..fx.control(), paused: True }),
    fx.a,
    card,
    None,
  )
}

test an_expired_card_cannot_spend() fail {
  card_may_spend(card_spend(fx.control()), fx.a, card, Some(now + 999))
}

fn revoke(home: assets.Assets, signers: List<ByteArray>) -> Transaction {
  let card_input = fx.record(
    5,
    fx.at_script(card),
    assets.from_lovelace(50 * ada) |> assets.add(card, "card", 1),
    Void,
  )
  transaction.placeholder
    |> fn(tx) {
        Transaction {
          ..tx,
          inputs: [
            fx.wallet_input(fx.wallet_value(100 * ada, 0), initial_state()),
            card_input,
          ],
          reference_inputs: fx.references(fx.control(), fx.terms()),
          outputs: [fx.wallet_output(home, initial_state())],
          mint: assets.from_asset(card, "card", -1),
          fee: 200_000,
        }
      }
    |> fx.signed_by(signers)
}

test any_one_signer_revokes_a_card_and_its_money_goes_home() {
  allowance_admin.withdraw(
    fx.a,
    [CardRef { card, token: "card" }],
    Script(#"00"),
    revoke(fx.wallet_value(150 * ada - 200_000, 0), [bob]),
  )
}

test a_revoke_cannot_send_the_card_money_elsewhere() fail {
  allowance_admin.withdraw(
    fx.a,
    [CardRef { card, token: "card" }],
    Script(#"00"),
    revoke(fx.wallet_value(110 * ada, 0), [bob]),
  )
}

test a_stranger_cannot_revoke_a_card() fail {
  allowance_admin.withdraw(
    fx.a,
    [CardRef { card, token: "card" }],
    Script(#"00"),
    revoke(fx.wallet_value(150 * ada - 200_000, 0), [fx.mallory]),
  )
}

test issuing_a_card_needs_the_signers_threshold() fail {
  let config = fx.signers_input()
  let two_of_three = fx.settings_input(
    91,
    fx.parts().signers,
    WalletConfig { members: [alice, bob, fx.carol], threshold: 2 },
  )
  let tx = transaction.placeholder
    |> fn(tx) {
        Transaction {
          ..tx,
          reference_inputs: [
            fx.control_input(fx.control()),
            two_of_three,
            fx.terms_input(fx.terms()),
          ],
          mint: assets.from_asset(card, "card", 1),
        }
      }
    |> fx.signed_by([alice])
  config == config && allowance_admin.withdraw(
    fx.a,
    [CardRef { card, token: "card" }],
    Script(#"00"),
    tx,
  )
}

test refuses_while_the_wallet_runs_stale_rules() fail {
  // The terms now name a new library rule the wallet hasn't swapped in.
  let next = state(1_000 * ada, 0, 1_000 * ada)
  let tx = payment(
    [pays(ngozi, 1_000 * ada)],
    fx.wallet_value(100_000 * ada, 0),
    fx.wallet_value(99_000 * ada, 0),
    initial_state(),
    next,
    [alice],
  )
  let newer = Terms {
    ..fx.terms(),
    rules: [
      fx.rules_hash,
      #"ee000000000000000000000000000000000000000000000000000003",
    ],
  }
  let tx = Transaction {
    ..tx,
    reference_inputs: fx.references(fx.control(), newer),
  }
  keeps_promises(tx, fx.a, initial_state(), next)
}
