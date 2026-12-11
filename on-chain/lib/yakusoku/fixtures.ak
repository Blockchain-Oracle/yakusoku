//// Test fixtures: one account with three signers (2 of 3), one overseer, a
//// wallet holding ada and a stablecoin, and terms with caps, tiers and a payee
//// total. Only tests use this module.

use aiken/collection/list
use aiken/crypto.{VerificationKeyHash}
use aiken/interval
use cardano/address.{Address, Credential, Inline, Script, VerificationKey}
use cardano/assets.{Assets}
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Transaction,
}
use contracts_library/settings/types.{SettingsDatum} as settings_types
use contracts_library/smart_wallet/types.{WalletConfig,
  WalletDatum} as wallet_types
use yakusoku/records.{
  AssetClass, AssetTerms, Control, Members, Overseers, Parts, PayeeTotal,
  RulesState, Team, Terms, Tier, control_token, settings_token,
}

pub const a: ByteArray =
  #"aa000000000000000000000000000000000000000000000000000001"

pub const rules_hash: ByteArray =
  #"ee000000000000000000000000000000000000000000000000000001"

pub const library_rule: ByteArray =
  #"ee000000000000000000000000000000000000000000000000000002"

pub const ada_ = AssetClass { policy: "", name: "" }

pub const usd =
  AssetClass {
    policy: #"e675b46e4d2242c991a8932a99db3044e80515ae14b4c4ccf6b3f4c9",
    name: #"0014df10745553444d",
  }

pub const alice: VerificationKeyHash =
  #"a1000000000000000000000000000000000000000000000000000001"

pub const bob: VerificationKeyHash =
  #"b0000000000000000000000000000000000000000000000000000002"

pub const carol: VerificationKeyHash =
  #"c0000000000000000000000000000000000000000000000000000003"

pub const olu: VerificationKeyHash =
  #"0f000000000000000000000000000000000000000000000000000004"

pub const mallory: VerificationKeyHash =
  #"dd000000000000000000000000000000000000000000000000000005"

/// A payee (Ngozi, a contributor).
pub const ngozi: VerificationKeyHash =
  #"9a000000000000000000000000000000000000000000000000000006"

pub fn parts() -> Parts {
  Parts {
    signers: #"51000000000000000000000000000000000000000000000000000001",
    terms: #"7e000000000000000000000000000000000000000000000000000001",
    wallet: #"3a000000000000000000000000000000000000000000000000000001",
    wallet_token: "wallet",
    stake: #"5c000000000000000000000000000000000000000000000000000001",
    stream: #"57000000000000000000000000000000000000000000000000000001",
    milestone: #"3e000000000000000000000000000000000000000000000000000001",
    airdrop: #"a4000000000000000000000000000000000000000000000000000001",
    vesting: #"7c000000000000000000000000000000000000000000000000000001",
    home: #"40000000000000000000000000000000000000000000000000000001",
    claims: #"c1000000000000000000000000000000000000000000000000000001",
  }
}

pub fn control() -> Control {
  Control {
    parts: parts(),
    overseers: [olu],
    overseer_threshold: 1,
    paused: False,
    frozen: [],
    closed: False,
  }
}

pub fn person(key: VerificationKeyHash) -> Address {
  Address { payment_credential: VerificationKey(key), stake_credential: None }
}

pub fn wallet_address() -> Address {
  Address {
    payment_credential: Script(parts().wallet),
    stake_credential: Some(Inline(Script(parts().stake))),
  }
}

pub fn at_script(hash: ByteArray) -> Address {
  Address {
    payment_credential: Script(hash),
    stake_credential: Some(Inline(Script(parts().stake))),
  }
}

/// Terms: ada tiers (over ₳2,000 a month: 2 signers; over ₳50,000: the
/// overseer too), a $10,000 monthly stablecoin cap, and Ngozi's ₳5,000 total.
pub fn terms() -> Terms {
  Terms {
    rules: [rules_hash, library_rule],
    depositors: [],
    end_date: Some(10_000_000_000),
    return_address: person(alice),
    treasury_funded: False,
    mode: Team,
    assets: [
      AssetTerms {
        asset: ada_,
        interval: month,
        cap: None,
        tiers: [
          Tier { over: 2_000_000_000, needs: Members(2) },
          Tier { over: 50_000_000_000, needs: Overseers },
        ],
      },
      AssetTerms {
        asset: usd,
        interval: month,
        cap: Some(10_000_000_000),
        tiers: [],
      },
    ],
    payees: [
      PayeeTotal {
        payee: VerificationKey(ngozi),
        asset: ada_,
        total: 5_000_000_000,
      },
    ],
    schedule_to: [],
    revenue: None,
    points: None,
  }
}

pub const month = 2_592_000_000

/// "Now" in the tests: inside the second month from POSIX 0.
pub const now = 2_600_000_000

pub fn oref(index: Int) -> OutputReference {
  OutputReference {
    transaction_id: #"0000000000000000000000000000000000000000000000000000000000000000",
    output_index: index,
  }
}

pub fn record(index: Int, address: Address, value: Assets, datum: Data) -> Input {
  Input {
    output_reference: oref(index),
    output: Output {
      address,
      value,
      datum: InlineDatum(datum),
      reference_script: None,
    },
  }
}

pub fn control_input(c: Control) -> Input {
  record(
    90,
    Address { payment_credential: Script(a), stake_credential: None },
    assets.from_lovelace(2_000_000) |> assets.add(a, control_token, 1),
    c,
  )
}

pub fn settings_input(index: Int, policy: ByteArray, current: Data) -> Input {
  record(
    index,
    Address { payment_credential: Script(policy), stake_credential: None },
    assets.from_lovelace(2_000_000) |> assets.add(policy, settings_token, 1),
    SettingsDatum { current, next: None, next_apply: None },
  )
}

pub fn signers_input() -> Input {
  settings_input(
    91,
    parts().signers,
    WalletConfig { members: [alice, bob, carol], threshold: 1 },
  )
}

pub fn terms_input(t: Terms) -> Input {
  settings_input(92, parts().terms, t)
}

/// The account's records as reference inputs.
pub fn references(c: Control, t: Terms) -> List<Input> {
  [control_input(c), signers_input(), terms_input(t)]
}

pub fn wallet_value(lovelace: Int, dollars: Int) -> Assets {
  assets.from_lovelace(lovelace)
    |> assets.add(usd.policy, usd.name, dollars)
    |> assets.add(parts().wallet, parts().wallet_token, 1)
}

pub fn wallet_datum(state: RulesState) -> WalletDatum {
  let own: Data = state
  let stateless: Data = 0
  WalletDatum {
    spenders: [Pair(rules_hash, own), Pair(library_rule, stateless)],
    depositors: [],
  }
}

pub fn wallet_input(value: Assets, state: RulesState) -> Input {
  record(1, wallet_address(), value, wallet_datum(state))
}

/// The wallet input's redeemer: what it is spent for.
pub fn wallet_spent_for(action: Data) -> Pair<transaction.ScriptPurpose, Data> {
  Pair(
    transaction.Spend(
      wallet_input(assets.zero, RulesState { periods: [], paid: [] }).output_reference,
    ),
    action,
  )
}

pub fn wallet_output(value: Assets, state: RulesState) -> Output {
  Output {
    address: wallet_address(),
    value,
    datum: InlineDatum(wallet_datum(state)),
    reference_script: None,
  }
}

pub fn pay(to: Address, value: Assets) -> Output {
  Output { address: to, value, datum: NoDatum, reference_script: None }
}

/// A transaction valid from `from` to `to` (both finite, inclusive).
pub fn valid(tx: Transaction, from: Int, to: Int) -> Transaction {
  Transaction { ..tx, validity_range: interval.between(from, to) }
}

pub fn signed_by(
  tx: Transaction,
  keys: List<VerificationKeyHash>,
) -> Transaction {
  Transaction { ..tx, extra_signatories: keys }
}

pub fn with_rules(tx: Transaction) -> Transaction {
  Transaction {
    ..tx,
    withdrawals: [Pair(Script(rules_hash), 0), ..tx.withdrawals],
  }
}

pub fn credential(key: VerificationKeyHash) -> Credential {
  VerificationKey(key)
}

/// The transaction's reference inputs with one record swapped.
pub fn without(inputs: List<Input>, index: Int) -> List<Input> {
  list.filter(inputs, fn(i) { i.output_reference != oref(index) })
}
