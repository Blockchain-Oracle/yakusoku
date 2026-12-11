//// Reads every account script shares: the control record, the signers and
//// terms records, the wallet's legs, signatures and time.

use aiken/collection/list
use aiken/crypto.{VerificationKeyHash}
use aiken/interval.{Finite}
use cardano/address.{Script}
use cardano/assets.{AssetName, Assets, PolicyId, has_nft}
use cardano/transaction.{InlineDatum, Input, Output, Transaction}
use contracts_library/settings/types.{SettingsDatum} as settings_types
use contracts_library/smart_wallet/types.{WalletConfig} as wallet_types
use yakusoku/records.{
  max_home_fee,
  AssetClass, Control, Parts, Terms, control_token, settings_token,
}

/// The output holding exactly one `policy`/`name` NFT among `inputs`.
fn find_holding(
  inputs: List<Input>,
  policy: PolicyId,
  name: AssetName,
) -> Option<Output> {
  list.find_map(
    inputs,
    fn(input) {
      if has_nft(input.output.value, policy, name) {
        Some(input.output)
      } else {
        None
      }
    },
  )
}

/// A record looked up first among reference inputs, then among spent inputs
/// (a record is spent when it is itself being changed).
pub fn record(self: Transaction, policy: PolicyId, name: AssetName) -> Output {
  when find_holding(self.reference_inputs, policy, name) is {
    Some(output) -> output
    None -> {
      expect Some(output) = find_holding(self.inputs, policy, name)
      output
    }
  }
}

/// The record's datum, which must be inline.
pub fn inline(output: Output) -> Data {
  expect InlineDatum(datum) = output.datum
  datum
}

/// The control record of account `a`.
pub fn control(self: Transaction, a: PolicyId) -> Control {
  let output = record(self, a, control_token)
  expect Script(holder) = output.address.payment_credential
  // The control NFT only ever sits at the account's own address.
  expect holder == a
  expect control: Control = inline(output)
  control
}

/// The signers record's current members and threshold.
pub fn signers(self: Transaction, parts: Parts) -> WalletConfig {
  expect settings: SettingsDatum = inline(
    record(self, parts.signers, settings_token),
  )
  expect config: WalletConfig = settings.current
  config
}

/// The terms record's current terms.
pub fn terms(self: Transaction, parts: Parts) -> Terms {
  expect settings: SettingsDatum = inline(
    record(self, parts.terms, settings_token),
  )
  expect terms: Terms = settings.current
  terms
}

/// Distinct `members` among the transaction's signatories.
pub fn count_signed(
  members: List<VerificationKeyHash>,
  self: Transaction,
) -> Int {
  list.count(
    list.unique(members),
    fn(member) { list.has(self.extra_signatories, member) },
  )
}

/// At least `threshold` distinct `members` signed, with a valid threshold.
pub fn signed(
  members: List<VerificationKeyHash>,
  threshold: Int,
  self: Transaction,
) -> Bool {
  threshold > 0 && threshold <= list.length(list.unique(members)) && count_signed(
    members,
    self,
  ) >= threshold
}

/// The team's threshold of the signers record signed.
pub fn team_signed(self: Transaction, parts: Parts) -> Bool {
  let WalletConfig { members, threshold } = signers(self, parts)
  signed(members, threshold, self)
}

/// The overseers' threshold signed (never true when there are none).
pub fn overseers_signed(self: Transaction, control: Control) -> Bool {
  signed(control.overseers, control.overseer_threshold, self)
}

/// The validity range's finite lower bound ("now" for anything that pays out).
pub fn lower(self: Transaction) -> Int {
  expect Finite(t) = self.validity_range.lower_bound.bound_type
  t
}

/// The validity range's finite upper bound.
pub fn upper(self: Transaction) -> Int {
  expect Finite(t) = self.validity_range.upper_bound.bound_type
  t
}

/// The wallet UTxO being spent, if any.
pub fn wallet_input(self: Transaction, parts: Parts) -> Option<Output> {
  find_holding(self.inputs, parts.wallet, parts.wallet_token)
}

/// The wallet's continuation output, if any.
pub fn wallet_output(self: Transaction, parts: Parts) -> Option<Output> {
  list.find(
    self.outputs,
    fn(output) {
      output.address.payment_credential == Script(parts.wallet) && has_nft(
        output.value,
        parts.wallet,
        parts.wallet_token,
      )
    },
  )
}

/// Quantity of `asset` in a value.
pub fn amount(value: Assets, asset: AssetClass) -> Int {
  assets.quantity_of(value, asset.policy, asset.name)
}

/// How much of `asset` the wallet loses in this transaction (never negative).
pub fn outflow(self: Transaction, parts: Parts, asset: AssetClass) -> Int {
  when wallet_input(self, parts) is {
    None -> 0
    Some(input) -> {
      let before = amount(input.value, asset)
      let after = when wallet_output(self, parts) is {
        Some(output) -> amount(output.value, asset)
        None -> 0
      }
      if before > after {
        before - after
      } else {
        0
      }
    }
  }
}

/// `cond`, or a failure that names the promise it broke (kept in tests; the
/// off-chain checker says the same sentence before anything is signed).
pub fn must(cond: Bool, label: String) -> Bool {
  if cond {
    True
  } else {
    trace label
    False
  }
}

/// `value` arrives home in this transaction: into the wallet by `Deposit`
/// while it lives, or to the terms' return address once it has closed. The
/// caller passes the total of everything going home in the transaction, so
/// two returns can't share one deposit.
pub fn home_receives(
  self: Transaction,
  control: Control,
  value: Assets,
) -> Bool {
  // The submitter may take at most a small fee out of what goes home.
  let fee =
    if self.fee < max_home_fee {
      self.fee
    } else {
      max_home_fee
    }
  if control.closed {
    let terms = terms(self, control.parts)
    let returned =
      list.foldl(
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
    covers(returned, value, fee)
  } else {
    expect Some(before) = wallet_input(self, control.parts)
    expect Some(after) = wallet_output(self, control.parts)
    covers(
      assets.merge(after.value, assets.negate(before.value)),
      value,
      fee,
    )
  }
}

/// `received` holds every token of `value` and its ada less the fee.
pub fn covers(received: Assets, value: Assets, fee: Int) -> Bool {
  list.all(
    assets.flatten(value),
    fn(item) {
      let (policy, name, quantity) = item
      if policy == "" {
        assets.lovelace_of(received) >= quantity - fee
      } else {
        assets.quantity_of(received, policy, name) >= quantity
      }
    },
  )
}

/// Two lists hold the same distinct elements.
pub fn same_set(left: List<a>, right: List<a>) -> Bool {
  list.length(list.unique(left)) == list.length(left) && list.length(left) == list.length(
    right,
  ) && list.all(left, fn(x) { list.has(right, x) })
}
