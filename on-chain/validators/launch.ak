//// The account's own token (Launch).
////
//// `token_policy(A, seed)` mints once, only with the team's approval, and
//// only by spending `seed`, so no more can ever be minted ("supply sealed").
//// It follows CIP-68 for fungible tokens: the whole supply (label 333) lands
//// in the account's wallet, and one reference token (label 100) sits at this
//// script's own address carrying the metadata, which the team can keep
//// current. Holders may burn their own tokens; burning the reference token
//// needs the team.

use aiken/collection/dict
use aiken/collection/list
use aiken/primitive/bytearray
use cardano/address.{Address, Script}
use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{InlineDatum, Output, OutputReference, Transaction}
use yakusoku/auth.{team_approves}
use yakusoku/fixtures.{alice, mallory, now} as fx
use yakusoku/read.{must}
use yakusoku/records.{RulesState}

/// CIP-68 label (100): the reference token.
pub const reference_label = #"000643b0"

/// CIP-68 label (333): the fungible token.
pub const fungible_label = #"0014df10"

/// The CIP-68 metadata datum.
pub type Metadata {
  metadata: Pairs<ByteArray, Data>,
  version: Int,
  extra: Data,
}

pub type LaunchAction {
  /// Mint the whole supply into the account, the reference token beside it.
  Launch { name: ByteArray, supply: Int }
  /// Burn tokens of this policy.
  Burn
}

pub type MetadataAction {
  /// Rewrite the metadata (a new logo, a new website).
  Update
  /// The reference token burns with the team's approval.
  Retire
}

/// The metadata output: at this script's address, the reference token, a
/// CIP-68 datum, no reference script.
fn metadata_ok(output: Output, policy: PolicyId, reference: AssetName) -> Bool {
  expect InlineDatum(raw) = output.datum
  expect metadata: Metadata = raw
  and {
    output.address.payment_credential == Script(policy),
    assets.quantity_of(output.value, policy, reference) == 1,
    output.reference_script == None,
    metadata.version >= 1,
  }
}

/// The reference token's name held by a value, if any.
fn reference_held(value: assets.Assets, policy: PolicyId) -> AssetName {
  expect Some(Pair(name, _)) =
    list.find(
      dict.to_pairs(assets.tokens(value, policy)),
      fn(pair) { bytearray.take(pair.1st, 4) == reference_label },
    )
  name
}

validator token_policy(a: PolicyId, seed: OutputReference) {
  mint(redeemer: LaunchAction, policy: PolicyId, self: Transaction) {
    let minted = dict.to_pairs(assets.tokens(self.mint, policy))
    when redeemer is {
      Launch { name, supply } -> {
        let reference = bytearray.concat(reference_label, name)
        let fungible = bytearray.concat(fungible_label, name)
        let control = read.control(self, a)
        expect Some(wallet) = read.wallet_output(self, control.parts)
        expect [metadata_output] =
          list.filter(
            self.outputs,
            fn(output) { assets.quantity_of(output.value, policy, reference) == 1 },
          )
        and {
          must(
            list.any(self.inputs, fn(i) { i.output_reference == seed }),
            @"the token mints once: its seed must be spent",
          ),
          must(supply > 0, @"the supply must be positive"),
          must(bytearray.length(name) <= 28, @"the name is too long"),
          must(
            minted == [Pair(reference, 1), Pair(fungible, supply)] || minted == [
              Pair(fungible, supply),
              Pair(reference, 1),
            ],
            @"mints exactly the supply and one reference token",
          ),
          must(
            assets.quantity_of(wallet.value, policy, fungible) == supply,
            @"the whole supply goes into the account",
          ),
          must(
            metadata_ok(metadata_output, policy, reference),
            @"the reference token sits at the metadata address",
          ),
          must(team_approves(self, a), @"only the team launches the token"),
        }
      }
      Burn -> {
        let burns_reference =
          list.any(
            minted,
            fn(pair) { bytearray.take(pair.1st, 4) == reference_label },
          )
        and {
          must(
            list.all(minted, fn(pair) { pair.2nd < 0 }),
            @"nothing more can ever be minted",
          ),
          must(
            !burns_reference || team_approves(self, a),
            @"only the team burns the reference token",
          ),
        }
      }
    }
  }

  spend(
    _datum: Option<Data>,
    redeemer: MetadataAction,
    own_ref: OutputReference,
    self: Transaction,
  ) {
    expect Some(own) = transaction.find_input(self.inputs, own_ref)
    expect Script(policy) = own.output.address.payment_credential
    let reference = reference_held(own.output.value, policy)
    when redeemer is {
      Update -> {
        expect [next] =
          list.filter(
            self.outputs,
            fn(output) { assets.quantity_of(output.value, policy, reference) == 1 },
          )
        and {
          must(team_approves(self, a), @"only the team updates the metadata"),
          must(
            next.address == own.output.address,
            @"the reference token stays at the metadata address",
          ),
          must(metadata_ok(next, policy, reference), @"the metadata must parse"),
        }
      }
      Retire ->
        and {
          must(team_approves(self, a), @"only the team retires the metadata"),
          must(
            assets.quantity_of(self.mint, policy, reference) == -1,
            @"the reference token must burn",
          ),
        }
    }
  }

  else(_) {
    fail
  }
}

// ------------------------------------------------------------------ tests

const token = #"70000000000000000000000000000000000000000000000000000001"

fn seed_ref() -> OutputReference {
  fx.oref(40)
}

const ticker = "YAK"

fn reference() -> ByteArray {
  bytearray.concat(reference_label, ticker)
}

fn fungible() -> ByteArray {
  bytearray.concat(fungible_label, ticker)
}

fn metadata() -> Data {
  let name: Data = "Yakusoku"
  let symbol: Data = "YAK"
  let decimals: Data = 6
  let logo: Data = "ipfs://bafy"
  let datum: Data = Metadata {
    metadata: [
      Pair("name", name),
      Pair("ticker", symbol),
      Pair("decimals", decimals),
      Pair("logo", logo),
    ],
    version: 1,
    extra: Void,
  }
  datum
}

fn metadata_address() -> Address {
  Address { payment_credential: Script(token), stake_credential: None }
}

fn metadata_output(at: Address) -> Output {
  Output {
    address: at,
    value: assets.from_lovelace(2_000_000) |> assets.add(token, reference(), 1),
    datum: InlineDatum(metadata()),
    reference_script: None,
  }
}

fn launch(
  signers: List<ByteArray>,
  inputs: List<transaction.Input>,
  into_wallet: Int,
  minted: Int,
  at: Address,
) -> Bool {
  let state = RulesState { periods: [], paid: [] }
  let held = fx.wallet_value(1_000_000_000, 0)
  let tx =
    Transaction {
      ..transaction.placeholder,
      inputs: [fx.wallet_input(held, state), ..inputs],
      reference_inputs: fx.references(fx.control(), fx.terms()),
      outputs: [
        fx.wallet_output(
          held |> assets.add(token, fungible(), into_wallet),
          state,
        ),
        metadata_output(at),
      ],
      mint: assets.from_asset(token, reference(), 1)
        |> assets.add(token, fungible(), minted),
      extra_signatories: signers,
    }
      |> fx.valid(now, now + 1_000)
  token_policy.mint(
    fx.a,
    seed_ref(),
    Launch { name: ticker, supply: minted },
    token,
    tx,
  )
}

fn the_seed() -> transaction.Input {
  fx.record(40, fx.person(alice), assets.from_lovelace(5_000_000), Void)
}

test the_team_launches_and_seals_the_supply() {
  launch([alice], [the_seed()], 1_000_000, 1_000_000, metadata_address())
}

test a_launch_needs_the_team() fail {
  launch([mallory], [the_seed()], 1_000_000, 1_000_000, metadata_address())
}

test the_token_mints_only_once() fail {
  // The seed is gone: a second launch can't spend it again.
  launch([alice], [], 1_000_000, 1_000_000, metadata_address())
}

test the_supply_cannot_be_kept_outside_the_account() fail {
  launch([alice], [the_seed()], 900_000, 1_000_000, metadata_address())
}

test the_reference_token_sits_at_the_metadata_address() fail {
  launch([alice], [the_seed()], 1_000_000, 1_000_000, fx.person(mallory))
}

test holders_burn_their_own_tokens() {
  let tx =
    Transaction {
      ..transaction.placeholder,
      mint: assets.from_asset(token, fungible(), -500),
    }
  token_policy.mint(fx.a, seed_ref(), Burn, token, tx)
}

test nobody_mints_more_by_calling_it_a_burn() fail {
  let tx =
    Transaction {
      ..transaction.placeholder,
      mint: assets.from_asset(token, fungible(), 500),
    }
  token_policy.mint(fx.a, seed_ref(), Burn, token, tx)
}

fn update(signers: List<ByteArray>, to: Address) -> Bool {
  let own =
    transaction.Input {
      output_reference: fx.oref(41),
      output: metadata_output(metadata_address()),
    }
  let tx =
    Transaction {
      ..transaction.placeholder,
      inputs: [own],
      reference_inputs: fx.references(fx.control(), fx.terms()),
      outputs: [metadata_output(to)],
      extra_signatories: signers,
    }
      |> fx.valid(now, now + 1_000)
  token_policy.spend(fx.a, seed_ref(), None, Update, fx.oref(41), tx)
}

test the_team_updates_the_metadata() {
  update([alice], metadata_address())
}

test only_the_team_updates_the_metadata() fail {
  update([mallory], metadata_address())
}

test the_metadata_cannot_move_away() fail {
  update([alice], fx.person(mallory))
}
