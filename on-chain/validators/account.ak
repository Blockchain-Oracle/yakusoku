//// The account: its control record and the authorities around the library's
//// Settings records and smart wallet.
////
//// Parts (see `spec/account.md`):
//// - `account(seed)` mints the control NFT (policy `A`) and guards the
////   control record: pause, resume, overseers, card freeze.
//// - `team_auth(A)` approves when the signers record's threshold signed (in
////   Community mode, only alongside a won vote).
//// - `apply_no_close(A)` is the Settings records' `apply_auth`: launch, apply
////   after notice (overseers' threshold when there are overseers), never an
////   early close.
//// - `account_admin(A)` is the wallet's admin: creation and rule swaps only
////   to the exact terms, close only to the return address (and the treasury).
//// - `stake_guard(A)` is the stake part of every address the account owns.

use aiken/collection/dict
use aiken/collection/list
use aiken/collection/pairs
use aiken/crypto.{ScriptHash, VerificationKeyHash}
use cardano/address.{Address, Credential, Inline, Script}
use cardano/assets.{PolicyId}
use cardano/certificate.{
  AlwaysAbstain, Certificate, Delegate, DelegateCredential, DelegateVote,
  RegisterAndDelegateCredential, RegisterCredential, UnregisterCredential,
}
use cardano/transaction.{InlineDatum, Output, OutputReference, Transaction}
use contracts_library/settings/types.{SettingsDatum} as settings_types
use contracts_library/smart_wallet/types.{WalletDatum}
use contracts_library/smart_wallet/types.{WalletConfig} as wallet_types
use contracts_library/withdraw_zero.{accept_registration}
use yakusoku/auth.{team_approves, vote_won}
use yakusoku/fixtures.{alice, bob, carol, mallory, now, olu} as fx
use yakusoku/read.{must}
use yakusoku/records.{
  Community, Control, Parts, Terms, control_token, key_deposit, max_close_fee,
  max_frozen, settings_token, terms_valid,
}

// ----------------------------------------------------------------- account

pub type ControlMint {
  /// Create the account: spends the seed and mints the control NFT. The NFT
  /// never burns: a closed account keeps its record, so late returns still
  /// know where home is.
  Create
}

pub type ControlSpend {
  /// Any one overseer or signer: nothing leaves until resumed.
  Pause
  /// The overseers' threshold (the signers' when there are no overseers).
  Resume
  /// Replace the overseers: the signers' threshold and the current overseers'.
  ChangeOverseers
  /// Any one signer or overseer stops one card at once.
  Freeze { card: ScriptHash }
  /// The signers' threshold lets a frozen card spend again.
  Unfreeze { card: ScriptHash }
  /// Mark the account closed, in the transaction that closes its wallet.
  Close
}

fn overseers_valid(overseers: List<VerificationKeyHash>, threshold: Int) -> Bool {
  let distinct = list.length(list.unique(overseers))
  distinct == list.length(overseers) && if distinct == 0 {
    threshold == 0
  } else {
    threshold > 0 && threshold <= distinct
  }
}

/// Exactly one control NFT moves by `quantity` in this transaction.
fn control_minted(self: Transaction, policy: PolicyId, quantity: Int) -> Bool {
  when dict.to_pairs(assets.tokens(self.mint, policy)) is {
    [Pair(name, q)] -> name == control_token && q == quantity
    _ -> False
  }
}

/// The wallet NFT burns in this transaction (the wallet closes).
pub fn wallet_closing(self: Transaction, parts: Parts) -> Bool {
  assets.quantity_of(self.mint, parts.wallet, parts.wallet_token) == -1
}

/// Any one of `keys` signed.
fn any_signed(keys: List<VerificationKeyHash>, self: Transaction) -> Bool {
  list.any(keys, fn(key) { list.has(self.extra_signatories, key) })
}

validator account(seed: OutputReference) {
  mint(redeemer: ControlMint, policy: PolicyId, self: Transaction) {
    when redeemer is {
      Create -> {
        let seed_spent = list.any(
          self.inputs,
          fn(input) { input.output_reference == seed },
        )
        // The NFT lands at the account's own address with a fresh record.
        expect [record] = list.filter(
          self.outputs,
          fn(output) {
            assets.quantity_of(output.value, policy, control_token) > 0
          },
        )
        expect InlineDatum(raw) = record.datum
        expect control: Control = raw
        and {
          seed_spent?,
          control_minted(self, policy, 1)?,
          (record.address.payment_credential == Script(policy))?,
          (assets.quantity_of(record.value, policy, control_token) == 1)?,
          (record.reference_script == None)?,
          !control.paused?,
          !control.closed?,
          (control.frozen == [])?,
          overseers_valid(control.overseers, control.overseer_threshold)?,
        }
      }
    }
  }

  spend(
    datum: Option<Control>,
    redeemer: ControlSpend,
    own_ref: OutputReference,
    self: Transaction,
  ) {
    expect Some(old) = datum
    expect Some(own_input) = transaction.find_input(self.inputs, own_ref)
    expect Script(policy) = own_input.output.address.payment_credential
    let parts = old.parts
    when redeemer is {
      _ -> {
        // Exactly one continuation, at the same address, still holding the NFT.
        expect [next_output] = list.filter(
          self.outputs,
          fn(output) {
            assets.quantity_of(output.value, policy, control_token) > 0
          },
        )
        expect InlineDatum(raw) = next_output.datum
        expect next: Control = raw
        let kept = and {
          next_output.address == own_input.output.address,
          next_output.reference_script == None,
          assets.match(own_input.output.value, next_output.value, <=),
          next.parts == parts,
        }
        let signers = read.signers(self, parts)
        let team = read.signed(signers.members, signers.threshold, self)
        let has_overseers = old.overseers != []
        let overseers = read.overseers_signed(self, old)
        let terms = read.terms(self, parts)
        when redeemer is {
          Pause -> and {
              kept?,
              (any_signed(old.overseers, self) || any_signed(
                signers.members,
                self,
              ))?,
              (next == Control { ..old, paused: True })?,
            }
          Resume -> and {
              kept?,
              if has_overseers {
                overseers?
              } else {
                team?
              },
              (next == Control { ..old, paused: False })?,
            }
          ChangeOverseers -> and {
              kept?,
              team?,
              must(vote_won(self, terms), @"not voted"),
              if has_overseers {
                overseers?
              } else {
                True
              },
              overseers_valid(next.overseers, next.overseer_threshold)?,
              (next == Control {
                ..old,
                overseers: next.overseers,
                overseer_threshold: next.overseer_threshold,
              })?,
            }
          Freeze { card } -> and {
              kept?,
              (any_signed(old.overseers, self) || any_signed(
                signers.members,
                self,
              ))?,
              !list.has(old.frozen, card)?,
              (list.length(old.frozen) < max_frozen)?,
              (next == Control { ..old, frozen: [card, ..old.frozen] })?,
            }
          Unfreeze { card } -> and {
              kept?,
              team?,
              list.has(old.frozen, card)?,
              (next == Control { ..old, frozen: list.delete(old.frozen, card) })?,
            }
          Close -> and {
              kept?,
              must(wallet_closing(self, parts), @"only with the wallet"),
              (next == Control { ..old, closed: True })?,
            }
        }
      }
    }
  }

  else(_) {
    fail
  }
}

// --------------------------------------------------------------- team_auth

validator team_auth(a: PolicyId) {
  withdraw(_redeemer: Data, _account: Credential, self: Transaction) {
    team_approves(self, a)
  }

  publish(_redeemer: Data, certificate: Certificate, _self: Transaction) {
    accept_registration(certificate)
  }

  else(_) {
    fail
  }
}

// ---------------------------------------------------------- apply_no_close

validator apply_no_close(a: PolicyId) {
  withdraw(_redeemer: Data, _account: Credential, self: Transaction) {
    let control = read.control(self, a)
    let parts = control.parts
    // No Settings record of this account (signers, terms, a card's signers,
    // the DAO's settings) closes while the wallet lives.
    let burns_record = list.any(
      assets.flatten(self.mint),
      fn(item) {
        let (_, name, quantity) = item
        name == settings_token && quantity < 0
      },
    )
    let changes_record = list.any(
      self.inputs,
      fn(input) {
        assets.quantity_of(input.output.value, parts.signers, settings_token) == 1 || assets.quantity_of(
          input.output.value,
          parts.terms,
          settings_token,
        ) == 1
      },
    )
    // The account's own signers and terms never burn: a closed account's
    // late returns read the terms for their return address.
    let burns_own = assets.quantity_of(self.mint, parts.signers, settings_token) < 0 || assets.quantity_of(
      self.mint,
      parts.terms,
      settings_token,
    ) < 0
    and {
      must(!burns_own, @"the signers and terms records stay"),
      // An early close would leave the wallet unable to read its signers.
      must(
        !burns_record || wallet_closing(self, parts),
        @"records close only with the wallet",
      ),
      // The overseers' veto: a change to the signers or terms applies only
      // with their threshold. Launches (one-shot seeds) and card records pass.
      must(
        !changes_record || control.overseers == [] || read.overseers_signed(
          self,
          control,
        ),
        @"needs the overseers",
      ),
    }
  }

  publish(_redeemer: Data, certificate: Certificate, _self: Transaction) {
    accept_registration(certificate)
  }

  else(_) {
    fail
  }
}

// ----------------------------------------------------------- account_admin

/// The keys of a delegated-script map.
fn script_keys(scripts: Pairs<ScriptHash, Data>) -> List<ScriptHash> {
  pairs.keys(scripts)
}

/// The wallet datum's maps are exactly the terms' rule and depositor sets.
fn matches_terms(datum: WalletDatum, terms: Terms) -> Bool {
  and {
    read.same_set(script_keys(datum.spenders), terms.rules)?,
    read.same_set(script_keys(datum.depositors), terms.depositors)?,
  }
}

fn wallet_address(parts: Parts) -> Address {
  Address {
    payment_credential: Script(parts.wallet),
    stake_credential: Some(Inline(Script(parts.stake))),
  }
}

/// Everything the closing wallet held goes to the return address, and, for a
/// treasury-funded account, its ada (beyond what the returned tokens need) to
/// the Cardano treasury.
fn close_routed(
  self: Transaction,
  parts: Parts,
  wallet: Output,
  terms: Terms,
) -> Bool {
  let returned = list.foldl(
    self.outputs,
    assets.zero,
    fn(output, acc) {
      if output.address == terms.return_address {
        assets.merge(acc, output.value)
      } else {
        acc
      }
    },
  )
  let tokens_home = list.all(
    assets.flatten(assets.without_lovelace(wallet.value)),
    fn(item) {
      let (policy, name, quantity) = item
      policy == wallet_policy_of(wallet) || assets.quantity_of(
        returned,
        policy,
        name,
      ) >= quantity
    },
  )
  // The wallet's ada, the rewards withdrawn beside the close, and the stake
  // deposits its deregistrations refund (the ledger shows scripts no refund,
  // so each counts at the key deposit it was registered with).
  let refunds = key_deposit * list.count(
    self.certificates,
    fn(certificate) {
      when certificate is {
        UnregisterCredential { .. } -> True
        _ -> False
      }
    },
  )
  let held = assets.lovelace_of(wallet.value) + read.rewards(self, parts) + refunds
  let back = assets.lovelace_of(returned)
  // Distinct tokens going back (the wallet NFT burns).
  let tokens = list.count(
    assets.flatten(assets.without_lovelace(wallet.value)),
    fn(item) { item.1st != wallet_policy_of(wallet) },
  )
  let donated = when self.treasury_donation is {
    Some(d) -> d
    None -> 0
  }
  let ada_home = if terms.treasury_funded {
    // Only the minimum ada the returned tokens need goes back, however the
    // outputs are split; the rest of the held ada goes to the treasury.
    donated + back >= held - self.fee && back <= token_reserve(tokens)
  } else {
    back + donated >= held - self.fee
  }
  tokens_home? && ada_home?
}

/// The wallet NFT's policy, read from the wallet's own payment credential.
fn wallet_policy_of(wallet: Output) -> PolicyId {
  expect Script(hash) = wallet.address.payment_credential
  hash
}

/// The most ada a treasury-funded close may send back with `tokens` distinct
/// tokens: what their outputs need to exist, with room to spare (₳1.5 plus
/// ₳0.5 a token), and nothing when no token goes back.
pub fn token_reserve(tokens: Int) -> Int {
  if tokens == 0 {
    0
  } else {
    1_500_000 + 500_000 * tokens
  }
}

/// The control record's continuation is marked closed in this transaction.
fn control_closes(self: Transaction, a: PolicyId) -> Bool {
  list.any(
    self.outputs,
    fn(output) {
      if assets.quantity_of(output.value, a, control_token) == 1 {
        expect InlineDatum(raw) = output.datum
        expect control: Control = raw
        control.closed
      } else {
        False
      }
    },
  )
}

validator account_admin(a: PolicyId) {
  withdraw(_redeemer: Data, _account: Credential, self: Transaction) {
    let control = read.control(self, a)
    let parts = control.parts
    let terms = read.terms(self, parts)
    let wallet_move = assets.quantity_of(
      self.mint,
      parts.wallet,
      parts.wallet_token,
    )
    if wallet_move == 1 {
      // Creation: the wallet starts with exactly the terms' rules, at the
      // account's address (stake part included).
      expect Some(output) = read.wallet_output(self, parts)
      expect InlineDatum(raw) = output.datum
      expect datum: WalletDatum = raw
      and {
        (output.address == wallet_address(parts))?,
        matches_terms(datum, terms)?,
        must(terms_valid(terms), @"terms the account can keep"),
      }
    } else if wallet_move == -1 {
      // Close: after the end date anyone; before it, signers and overseers.
      expect Some(wallet) = read.wallet_input(self, parts)
      let ended = when terms.end_date is {
        Some(end) -> read.lower(self) >= end
        None -> False
      }
      let agreed = and {
        read.team_signed(self, parts),
        control.overseers == [] || read.overseers_signed(self, control),
        vote_won(self, terms),
      }
      and {
        must(ended || agreed, @"not ended, not agreed"),
        // A close runs no spending rules, so its own fee is bounded here.
        must(self.fee <= max_close_fee, @"close fee too high"),
        must(close_routed(self, parts, wallet, terms), @"close must go home"),
        // The control record closes with it, so late returns find the
        // return address instead of a wallet that is gone.
        must(control_closes(self, a), @"the control record must close too"),
      }
    } else {
      // A rule swap: anyone, but only to exactly the terms in force.
      expect Some(output) = read.wallet_output(self, parts)
      expect InlineDatum(raw) = output.datum
      expect datum: WalletDatum = raw
      matches_terms(datum, terms)
    }
  }

  publish(_redeemer: Data, certificate: Certificate, _self: Transaction) {
    accept_registration(certificate)
  }

  else(_) {
    fail
  }
}

// ------------------------------------------------------------- stake_guard

/// A delegation the account may make: Abstain only when treasury-funded (the
/// constitution's rule for held treasury ada); otherwise a pool or any DRep,
/// with the signers' threshold.
fn delegation_allowed(
  delegate: Delegate,
  self: Transaction,
  a: PolicyId,
) -> Bool {
  let control = read.control(self, a)
  let terms = read.terms(self, control.parts)
  if terms.treasury_funded {
    delegate == DelegateVote { delegate_representative: AlwaysAbstain }
  } else {
    let abstain_only = delegate == DelegateVote {
      delegate_representative: AlwaysAbstain,
    }
    abstain_only || team_approves(self, a)
  }
}

validator stake_guard(a: PolicyId) {
  withdraw(_redeemer: Data, account: Credential, self: Transaction) {
    // Rewards (a treasury payout included) can only go home: into the
    // wallet, with the close's routing as it closes, or to the return
    // address once it has.
    expect Some(amount) = pairs.get_first(self.withdrawals, account)
    if amount == 0 {
      True
    } else {
      let control = read.control(self, a)
      if wallet_closing(self, control.parts) {
        True
      } else {
        must(
          read.home_receives(self, control, assets.zero, []),
          @"rewards can only go home",
        )
      }
    }
  }

  publish(_redeemer: Data, certificate: Certificate, self: Transaction) {
    when certificate is {
      RegisterCredential { .. } -> True
      DelegateCredential { delegate, .. } ->
        delegation_allowed(delegate, self, a)
      RegisterAndDelegateCredential { delegate, .. } ->
        delegation_allowed(delegate, self, a)
      UnregisterCredential { .. } -> {
        // Only when the account has ended and its wallet closes.
        let control = read.control(self, a)
        let terms = read.terms(self, control.parts)
        let ended = when terms.end_date is {
          Some(end) -> read.lower(self) >= end
          None -> False
        }
        ended && wallet_closing(self, control.parts)
      }
      _ -> False
    }
  }

  else(_) {
    fail
  }
}

// ------------------------------------------------------------ script_store

/// Where the account's reference scripts sit (every script is tied to `A`,
/// so each account keeps its own). Nobody else can remove them; the team
/// takes one back (a swapped rule's old script) only by sending its ada
/// home, to the wallet or, once closed, to the return address.
validator script_store(a: PolicyId) {
  spend(
    _datum: Option<Data>,
    _redeemer: Data,
    own_ref: OutputReference,
    self: Transaction,
  ) {
    expect Some(own) = transaction.find_input(self.inputs, own_ref)
    let control = read.control(self, a)
    let leaving = list.foldl(
      self.inputs,
      assets.zero,
      fn(input, acc) {
        if input.output.address.payment_credential == own.output.address.payment_credential {
          assets.merge(acc, input.output.value)
        } else {
          acc
        }
      },
    )
    and {
      must(team_approves(self, a), @"only the team removes a reference script"),
      must(
        read.home_receives(
          self,
          control,
          leaving,
          [own.output.address.payment_credential],
        ),
        @"its ada goes home",
      ),
    }
  }

  else(_) {
    fail
  }
}

// ------------------------------------------------------------------ tests

const seed = fx.oref(7)

const pool = #"0b000000000000000000000000000000000000000000000000000001"

/// The account's records with a 2-of-3 signers record.
fn records_with(c: Control, t: Terms) -> List<transaction.Input> {
  [
    fx.control_input(c),
    fx.settings_input(
      91,
      fx.parts().signers,
      WalletConfig { members: [fx.alice, fx.bob, fx.carol], threshold: 2 },
    ),
    fx.terms_input(t),
  ]
}

fn tx_with(
  inputs: List<transaction.Input>,
  refs: List<transaction.Input>,
  outputs: List<Output>,
  signers: List<ByteArray>,
) -> Transaction {
  Transaction {
    ..transaction.placeholder,
    inputs,
    reference_inputs: refs,
    outputs,
    extra_signatories: signers,
  }
    |> fx.valid(now, now + 1_000)
}

fn control_output(c: Control) -> Output {
  let i = fx.control_input(c)
  i.output
}

fn create(c: Control, spend_seed: Bool) -> Transaction {
  let seed_input = fx.record(
    7,
    fx.person(fx.alice),
    assets.from_lovelace(10_000_000),
    Void,
  )
  Transaction {
    ..tx_with(
      if spend_seed {
        [seed_input]
      } else {
        []
      },
      [],
      [control_output(c)],
      [fx.alice],
    ),
    mint: assets.from_asset(fx.a, control_token, 1),
  }
}

test creates_an_account() {
  account.mint(seed, Create, fx.a, create(fx.control(), True))
}

test cannot_create_without_spending_the_seed() fail {
  account.mint(seed, Create, fx.a, create(fx.control(), False))
}

test cannot_create_an_account_already_paused() fail {
  account.mint(
    seed,
    Create,
    fx.a,
    create(Control { ..fx.control(), paused: True }, True),
  )
}

test cannot_create_with_an_overseer_threshold_above_the_overseers() fail {
  account.mint(
    seed,
    Create,
    fx.a,
    create(Control { ..fx.control(), overseer_threshold: 2 }, True),
  )
}

/// Spend the control record from `old` to `new`, signed by `signers`.
fn control_change(
  redeemer: ControlSpend,
  old: Control,
  new: Control,
  signers: List<ByteArray>,
) -> Bool {
  let tx = tx_with(
    [fx.control_input(old)],
    without_control(records_with(old, fx.terms())),
    [control_output(new)],
    signers,
  )
  account.spend(seed, Some(old), redeemer, fx.oref(90), tx)
}

fn without_control(refs: List<transaction.Input>) -> List<transaction.Input> {
  fx.without(refs, 90)
}

fn paused() -> Control {
  Control { ..fx.control(), paused: True }
}

test an_overseer_pauses_at_once() {
  control_change(Pause, fx.control(), paused(), [olu])
}

test any_one_signer_pauses_at_once() {
  control_change(Pause, fx.control(), paused(), [bob])
}

test a_stranger_cannot_pause() fail {
  control_change(Pause, fx.control(), paused(), [mallory])
}

test signers_alone_cannot_resume_when_there_are_overseers() fail {
  control_change(Resume, paused(), fx.control(), [alice, bob, carol])
}

test the_overseer_resumes() {
  control_change(Resume, paused(), fx.control(), [olu])
}

test a_pause_cannot_also_rewrite_the_parts() fail {
  let moved = Control {
    ..paused(),
    parts: Parts {
      ..fx.parts(),
      wallet: #"ff000000000000000000000000000000000000000000000000000001",
    },
  }
  control_change(Pause, fx.control(), moved, [olu])
}

const card = #"ca000000000000000000000000000000000000000000000000000001"

test any_one_signer_freezes_a_card() {
  control_change(
    Freeze { card },
    fx.control(),
    Control { ..fx.control(), frozen: [card] },
    [carol],
  )
}

test one_signer_cannot_unfreeze_a_card() fail {
  control_change(
    Unfreeze { card },
    Control { ..fx.control(), frozen: [card] },
    fx.control(),
    [carol],
  )
}

test the_signers_threshold_unfreezes_a_card() {
  control_change(
    Unfreeze { card },
    Control { ..fx.control(), frozen: [card] },
    fx.control(),
    [carol, alice],
  )
}

test overseers_change_only_with_the_team_and_the_overseers() fail {
  let replaced = Control {
    ..fx.control(),
    overseers: [mallory],
    overseer_threshold: 1,
  }
  control_change(ChangeOverseers, fx.control(), replaced, [alice, bob])
}

test changing_overseers_cannot_mark_the_account_closed() fail {
  let replaced = Control {
    ..fx.control(),
    overseers: [mallory],
    overseer_threshold: 1,
    closed: True,
  }
  control_change(ChangeOverseers, fx.control(), replaced, [alice, bob, olu])
}

test overseers_change_with_both_thresholds() {
  let replaced = Control {
    ..fx.control(),
    overseers: [mallory],
    overseer_threshold: 1,
  }
  control_change(ChangeOverseers, fx.control(), replaced, [alice, bob, olu])
}

// team_auth

test the_team_threshold_approves() {
  team_auth.withdraw(
    fx.a,
    Void,
    Script(#"00"),
    tx_with([], records_with(fx.control(), fx.terms()), [], [alice, carol]),
  )
}

test one_signer_is_below_the_team_threshold() fail {
  team_auth.withdraw(
    fx.a,
    Void,
    Script(#"00"),
    tx_with([], records_with(fx.control(), fx.terms()), [], [alice]),
  )
}

test community_mode_needs_a_won_vote_for_the_team() fail {
  let voted = Terms {
    ..fx.terms(),
    mode: Community {
      dao_execute: #"da000000000000000000000000000000000000000000000000000001",
    },
  }
  team_auth.withdraw(
    fx.a,
    Void,
    Script(#"00"),
    tx_with([], records_with(fx.control(), voted), [], [alice, carol]),
  )
}

// apply_no_close

fn apply_tx(signers: List<ByteArray>, burn: Bool) -> Transaction {
  let refs = records_with(fx.control(), fx.terms())
  // The terms record is spent (an Apply), the others read.
  Transaction {
    ..tx_with([fx.terms_input(fx.terms())], fx.without(refs, 92), [], signers),
    mint: if burn {
      assets.from_asset(fx.parts().terms, settings_token, -1)
    } else {
      assets.zero
    },
  }
}

test a_change_applies_with_the_overseer() {
  apply_no_close.withdraw(fx.a, Void, Script(#"00"), apply_tx([olu], False))
}

test a_change_cannot_apply_without_the_overseer() fail {
  apply_no_close.withdraw(
    fx.a,
    Void,
    Script(#"00"),
    apply_tx([alice, bob, carol], False),
  )
}

test the_terms_record_never_burns_even_as_the_wallet_closes() fail {
  let tx = Transaction {
    ..apply_tx([olu], True),
    mint: assets.from_asset(fx.parts().terms, settings_token, -1)
      |> assets.add(fx.parts().wallet, fx.parts().wallet_token, -1),
  }
  apply_no_close.withdraw(fx.a, Void, Script(#"00"), tx)
}

test the_terms_record_cannot_close_while_the_wallet_lives() fail {
  apply_no_close.withdraw(fx.a, Void, Script(#"00"), apply_tx([olu], True))
}

// account_admin

fn wallet_with(spenders: Pairs<ByteArray, Data>) -> Output {
  Output {
    address: fx.wallet_address(),
    value: fx.wallet_value(10_000_000, 0),
    datum: InlineDatum(WalletDatum { spenders, depositors: [] }),
    reference_script: None,
  }
}

fn stateless() -> Data {
  let marker: Data = 0
  marker
}

test the_wallet_starts_with_exactly_the_terms_rules() {
  let tx = Transaction {
    ..tx_with(
      [],
      records_with(fx.control(), fx.terms()),
      [
        wallet_with(
          [Pair(fx.rules_hash, stateless()), Pair(fx.library_rule, stateless())],
        ),
      ],
      [alice],
    ),
    mint: assets.from_asset(fx.parts().wallet, fx.parts().wallet_token, 1),
  }
  account_admin.withdraw(fx.a, Void, Script(#"00"), tx)
}

test the_wallet_cannot_start_with_terms_it_cannot_keep() fail {
  // A spending period of no length: no payment could ever be counted.
  let stalled = Terms {
    ..fx.terms(),
    assets: [
      records.AssetTerms { asset: fx.ada_, interval: 0, cap: None, tiers: [] },
    ],
  }
  let tx = Transaction {
    ..tx_with(
      [],
      records_with(fx.control(), stalled),
      [
        wallet_with(
          [Pair(fx.rules_hash, stateless()), Pair(fx.library_rule, stateless())],
        ),
      ],
      [alice],
    ),
    mint: assets.from_asset(fx.parts().wallet, fx.parts().wallet_token, 1),
  }
  account_admin.withdraw(fx.a, Void, Script(#"00"), tx)
}

test a_rule_swap_cannot_drop_a_rule_the_terms_keep() fail {
  let tx = tx_with(
    [fx.wallet_input(fx.wallet_value(10_000_000, 0), rules_state())],
    records_with(fx.control(), fx.terms()),
    [wallet_with([Pair(fx.rules_hash, stateless())])],
    [alice],
  )
  account_admin.withdraw(fx.a, Void, Script(#"00"), tx)
}

fn rules_state() -> records.RulesState {
  records.RulesState { periods: [], paid: [] }
}

fn close_tx(to: Address, lower: Int, signers: List<ByteArray>) -> Transaction {
  closing(to, lower, signers, [control_output(closed())])
}

fn closed() -> Control {
  Control { ..fx.control(), closed: True }
}

fn closing(
  to: Address,
  lower: Int,
  signers: List<ByteArray>,
  extra: List<Output>,
) -> Transaction {
  let held = fx.wallet_value(500_000_000, 1_000_000)
  Transaction {
    ..tx_with(
      [fx.wallet_input(held, rules_state())],
      records_with(fx.control(), fx.terms()),
      [
        fx.pay(
          to,
          assets.from_lovelace(499_800_000)
            |> assets.add(fx.usd.policy, fx.usd.name, 1_000_000),
        ),
        ..extra
      ],
      signers,
    ),
    mint: assets.from_asset(fx.parts().wallet, fx.parts().wallet_token, -1),
    fee: 200_000,
  }
    |> fx.valid(lower, lower + 1_000)
}

const after_end = 10_000_000_001

test anyone_closes_after_the_end_date_and_everything_goes_home() {
  account_admin.withdraw(
    fx.a,
    Void,
    Script(#"00"),
    close_tx(fx.person(fx.alice), after_end, []),
  )
}

test a_close_must_close_the_control_record() fail {
  account_admin.withdraw(
    fx.a,
    Void,
    Script(#"00"),
    closing(fx.person(fx.alice), after_end, [], []),
  )
}

test rewards_withdrawn_at_a_close_go_home_too() fail {
  // ₳5 of rewards beside the close, and the return address gets none of it.
  let tx = Transaction {
    ..close_tx(fx.person(fx.alice), after_end, []),
    withdrawals: [Pair(Script(fx.parts().stake), 5_000_000)],
  }
  account_admin.withdraw(fx.a, Void, Script(#"00"), tx)
}

test a_deregistration_refund_goes_home_too() fail {
  let tx = Transaction {
    ..close_tx(fx.person(fx.alice), after_end, []),
    certificates: [
      UnregisterCredential {
        credential: Script(fx.parts().stake),
        refund: Never,
      },
    ],
  }
  account_admin.withdraw(fx.a, Void, Script(#"00"), tx)
}

test a_treasury_close_sends_back_only_what_the_tokens_need() {
  // ₳3 beside the one token (its allowance is ₳2), and the rest donated.
  let tx = Transaction {
    ..closing(fx.person(fx.alice), after_end, [], [control_output(closed())]),
    reference_inputs: records_with(fx.control(), treasury_funded()),
    outputs: [
      fx.pay(
        fx.person(fx.alice),
        assets.from_lovelace(2_000_000)
          |> assets.add(fx.usd.policy, fx.usd.name, 1_000_000),
      ),
      control_output(closed()),
    ],
    treasury_donation: Some(497_800_000),
  }
  account_admin.withdraw(fx.a, Void, Script(#"00"), tx)
}

test a_treasury_close_cannot_split_ada_home_across_outputs() fail {
  // Ten ₳2.9 outputs to the return address: the token allows ₳2 in all.
  let tx = Transaction {
    ..closing(fx.person(fx.alice), after_end, [], []),
    reference_inputs: records_with(fx.control(), treasury_funded()),
    outputs: [
      fx.pay(
        fx.person(fx.alice),
        assets.from_lovelace(2_900_000)
          |> assets.add(fx.usd.policy, fx.usd.name, 1_000_000),
      ),
      ..list.concat(
        list.repeat(
          fx.pay(fx.person(fx.alice), assets.from_lovelace(2_900_000)),
          9,
        ),
        [control_output(closed())],
      )
    ],
    treasury_donation: Some(470_800_000),
  }
  account_admin.withdraw(fx.a, Void, Script(#"00"), tx)
}

test a_close_cannot_send_the_money_elsewhere() fail {
  account_admin.withdraw(
    fx.a,
    Void,
    Script(#"00"),
    close_tx(fx.person(mallory), after_end, []),
  )
}

test nobody_closes_early_without_the_team_and_the_overseers() fail {
  account_admin.withdraw(
    fx.a,
    Void,
    Script(#"00"),
    close_tx(fx.person(fx.alice), now, [alice, bob]),
  )
}

test the_team_and_the_overseers_close_early() {
  account_admin.withdraw(
    fx.a,
    Void,
    Script(#"00"),
    close_tx(fx.person(fx.alice), now, [alice, bob, olu]),
  )
}

// stake_guard

fn delegate(to: Delegate, t: Terms, signers: List<ByteArray>) -> Bool {
  stake_guard.publish(
    fx.a,
    Void,
    DelegateCredential { credential: Script(fx.parts().stake), delegate: to },
    tx_with([], records_with(fx.control(), t), [], signers),
  )
}

fn treasury_funded() -> Terms {
  Terms { ..fx.terms(), treasury_funded: True }
}

const drep =
  certificate.Registered(
    Script(#"d0000000000000000000000000000000000000000000000000000001"),
  )

test treasury_ada_votes_abstain() {
  delegate(
    DelegateVote { delegate_representative: AlwaysAbstain },
    treasury_funded(),
    [],
  )
}

test treasury_ada_never_goes_to_a_pool() fail {
  delegate(
    certificate.DelegateBlockProduction { stake_pool: pool },
    treasury_funded(),
    [alice, bob, olu],
  )
}

test a_project_account_delegates_to_its_drep_with_the_team() {
  delegate(
    DelegateVote { delegate_representative: drep },
    fx.terms(),
    [alice, bob],
  )
}

test one_signer_cannot_pick_the_drep() fail {
  delegate(DelegateVote { delegate_representative: drep }, fx.terms(), [alice])
}

test rewards_can_only_go_into_the_wallet() fail {
  let held = fx.wallet_value(10_000_000, 0)
  let tx = Transaction {
    ..tx_with(
      [fx.wallet_input(held, rules_state())],
      records_with(fx.control(), fx.terms()),
      [
        fx.wallet_output(held, rules_state()),
        fx.pay(fx.person(mallory), assets.from_lovelace(5_000_000)),
      ],
      [],
    ),
    withdrawals: [Pair(Script(fx.parts().stake), 5_000_000)],
  }
  stake_guard.withdraw(fx.a, Void, Script(fx.parts().stake), tx)
}

test a_treasury_payout_moves_into_the_wallet() {
  let held = fx.wallet_value(10_000_000, 0)
  let tx = Transaction {
    ..tx_with(
      [fx.wallet_input(held, rules_state())],
      records_with(fx.control(), fx.terms()),
      [fx.wallet_output(fx.wallet_value(15_000_000, 0), rules_state())],
      [],
    ),
    withdrawals: [Pair(Script(fx.parts().stake), 5_000_000)],
  }
  stake_guard.withdraw(fx.a, Void, Script(fx.parts().stake), tx)
}

test the_stake_part_cannot_leave_before_the_end() fail {
  stake_guard.publish(
    fx.a,
    Void,
    UnregisterCredential { credential: Script(fx.parts().stake), refund: Never },
    tx_with([], records_with(fx.control(), fx.terms()), [], [alice, bob, olu]),
  )
}

test a_close_cannot_burn_the_wallet_into_fees() fail {
  let tx = Transaction {
    ..close_tx(fx.person(fx.alice), after_end, []),
    fee: 6_000_000,
  }
  account_admin.withdraw(fx.a, Void, Script(#"00"), tx)
}

fn community() -> Terms {
  Terms {
    ..fx.terms(),
    mode: Community {
      dao_execute: #"da000000000000000000000000000000000000000000000000000001",
    },
  }
}

test community_overseers_change_only_by_vote() fail {
  let replaced = Control {
    ..fx.control(),
    overseers: [mallory],
    overseer_threshold: 1,
  }
  let tx = tx_with(
    [fx.control_input(fx.control())],
    fx.without(records_with(fx.control(), community()), 90),
    [control_output(replaced)],
    [alice, bob, olu],
  )
  account.spend(seed, Some(fx.control()), ChangeOverseers, fx.oref(90), tx)
}

/// The signers record proposing `next`, signed by the team.
fn propose_signers(next: Data) -> Bool {
  let proposal = Output {
    address: Address {
      payment_credential: Script(fx.parts().signers),
      stake_credential: None,
    },
    value: assets.from_lovelace(2_000_000)
      |> assets.add(fx.parts().signers, settings_token, 1),
    datum: InlineDatum(
      SettingsDatum {
        current: current_signers(),
        next: Some(next),
        next_apply: Some(now + 1),
      },
    ),
    reference_script: None,
  }
  team_auth.withdraw(
    fx.a,
    Void,
    Script(#"00"),
    tx_with(
      [],
      records_with(fx.control(), fx.terms()),
      [proposal],
      [alice, bob],
    ),
  )
}

test the_team_proposes_a_new_signer() {
  propose_signers(
    WalletConfig { members: [alice, bob, carol, mallory], threshold: 2 },
  )
}

test the_team_cannot_propose_an_unreachable_threshold() fail {
  propose_signers(WalletConfig { members: [alice, bob], threshold: 3 })
}

/// The team proposes `next` as the account's terms, `current` in force.
fn propose_terms(current: Terms, next: Terms) -> Bool {
  let next: Data = next
  let proposal = Output {
    address: Address {
      payment_credential: Script(fx.parts().terms),
      stake_credential: None,
    },
    value: assets.from_lovelace(2_000_000)
      |> assets.add(fx.parts().terms, settings_token, 1),
    datum: InlineDatum(
      SettingsDatum { current, next: Some(next), next_apply: Some(now + 1) },
    ),
    reference_script: None,
  }
  team_auth.withdraw(
    fx.a,
    Void,
    Script(#"00"),
    tx_with([], records_with(fx.control(), current), [proposal], [alice, bob]),
  )
}

test the_team_proposes_new_terms() {
  propose_terms(
    fx.terms(),
    Terms {
      ..fx.terms(),
      revenue: Some(records.RevenueTerms { share: 2_500, season: "s" }),
    },
  )
}

test a_treasury_funded_account_stays_treasury_funded() fail {
  let funded = Terms { ..fx.terms(), treasury_funded: True }
  propose_terms(funded, Terms { ..funded, treasury_funded: False })
}

test a_proposal_cannot_share_more_than_all_revenue() fail {
  propose_terms(
    fx.terms(),
    Terms {
      ..fx.terms(),
      revenue: Some(records.RevenueTerms { share: 10_001, season: "s" }),
    },
  )
}

test no_settings_record_closes_while_the_wallet_lives() fail {
  // A card's signers record (another policy) burns.
  let tx = Transaction {
    ..tx_with([], records_with(fx.control(), fx.terms()), [], [olu]),
    mint: assets.from_asset(
      #"c5000000000000000000000000000000000000000000000000000001",
      settings_token,
      -1,
    ),
  }
  apply_no_close.withdraw(fx.a, Void, Script(#"00"), tx)
}

test the_control_record_marks_closed_only_with_the_wallet() fail {
  control_change(
    Close,
    fx.control(),
    Control { ..fx.control(), closed: True },
    [alice, bob, olu],
  )
}

test treasury_ada_cannot_follow_a_drep() fail {
  delegate(
    DelegateVote { delegate_representative: drep },
    treasury_funded(),
    [alice, bob, olu],
  )
}

fn current_signers() -> Data {
  let config: Data = WalletConfig { members: [alice, bob, carol], threshold: 2 }
  config
}

fn reclaim(signers: List<ByteArray>, home_gets: Int) -> Bool {
  let store = #"5d000000000000000000000000000000000000000000000000000001"
  let held = fx.wallet_value(1_000_000_000, 0)
  let state = rules_state()
  let tx = Transaction {
    ..transaction.placeholder,
    inputs: [
      fx.record(70, fx.at_script(store), assets.from_lovelace(30_000_000), Void),
      fx.wallet_input(held, state),
    ],
    reference_inputs: fx.references(fx.control(), fx.terms()),
    outputs: [
      fx.wallet_output(fx.wallet_value(1_000_000_000 + home_gets, 0), state),
    ],
    extra_signatories: signers,
    fee: 300_000,
  }
    |> fx.valid(now, now + 1_000)
  script_store.spend(fx.a, None, Void, fx.oref(70), tx)
}

test the_team_reclaims_a_reference_script_home() {
  reclaim([alice], 30_000_000 - 300_000)
}

test nobody_else_removes_a_reference_script() fail {
  reclaim([mallory], 30_000_000 - 300_000)
}

test a_reclaimed_script_cannot_go_elsewhere() fail {
  reclaim([alice], 0)
}
