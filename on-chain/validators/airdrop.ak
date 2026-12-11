//// `airdrop(A)`: a list of claimants paid from shards.
////
//// The account pays an airdrop out of its wallet as K shards, each an output
//// here holding its NFT (minted by this same script, in that payment) and a
//// Merkle Patricia Forestry root of the entries it still owes: key the
//// claimant's address, value the amount. The signers approve the list as a
//// whole (its fingerprint, `list_hash`, is in every shard).
////
//// - `Claim`: anyone, before the end, for one or more entries of one shard.
////   Each entry is deleted from the tree with its proof, so it can be claimed
////   once; its amount (plus the shard's `ada_each`) reaches the claimant's own
////   address, or a library vesting for them that recovers home. The shard
////   continues with the new root and the rest of its value.
//// - `Return`: anyone, after the end: every shard spent goes home and its NFT
////   burns.
////
//// The NFT policy (`mint`) opens shards only beside the account's wallet (so
//// only in a payment its rules approved), each named from a seed the
//// transaction spends, and only into a well-formed shard here; anything may
//// burn.

use aiken/collection/dict
use aiken/collection/list
use aiken/merkle_patricia_forestry.{Leaf, Proof} as mpf
use aiken/primitive/bytearray
use cardano/address.{Address, Script}
use cardano/assets.{AssetName, Assets, PolicyId}
use cardano/transaction.{
  InlineDatum, Input, Output, OutputReference, Transaction,
}
use contracts_library/smart_wallet/types as wallet_types
use contracts_library/vesting/types.{VestedAsset, VestingDatum} as vesting_types
use yakusoku/fixtures.{bob, carol, mallory, now} as fx
use yakusoku/keys.{address_key, amount_value, seed_name}
use yakusoku/read.{must}
use yakusoku/records.{
  AirdropDatum, AssetClass, AtOnce, Release, RulesState, Vested, recovery_after,
}

pub type AirdropMint {
  /// Open shards: each NFT is named from `seed` (spent here) and its index.
  Open { seed: OutputReference }
  /// Burn shard NFTs (their shards go home).
  Retire
}

pub type Entry {
  claimant: Address,
  amount: Int,
  proof: Proof,
}

pub type AirdropAction {
  /// Pay these entries of one shard, deleting each from its tree in order.
  Claim { entries: List<Entry> }
  /// After the end: everything home, the NFT burnt.
  Return
}

/// A shard NFT's name: the seed's name, then the shard's 2-byte index.
pub fn shard_name(seed: OutputReference, index: Int) -> ByteArray {
  bytearray.concat(seed_name(seed), bytearray.from_int_big_endian(index, 2))
}

/// What one entry pays: its amount of the airdrop's asset and `ada_each`.
fn claim_value(d: AirdropDatum, amount: Int) -> Assets {
  assets.from_lovelace(d.ada_each)
    |> assets.add(d.asset.policy, d.asset.name, amount)
}

fn well_formed(d: AirdropDatum, self: Transaction) -> Bool {
  and {
    bytearray.length(d.list_hash) == 32,
    bytearray.length(d.root) == 32,
    d.ada_each >= 0,
    d.end_time > read.upper(self),
    when d.release is {
      Vested { start, end } -> start < end
      AtOnce -> True
    },
  }
}

/// Does `output` pay this entry: at the claimant's address, tagged with this
/// shard (so two shards can't share a payout), or as a library vesting for
/// them that recovers home? The claim takes one output per entry, so two
/// entries can't share one either.
fn pays_entry(
  vesting_at: Address,
  home: ByteArray,
  d: AirdropDatum,
  entry: Entry,
  own_ref: OutputReference,
) -> fn(Output) -> Bool {
  let paid = claim_value(d, entry.amount)
  when d.release is {
    AtOnce -> {
      let tag: Data = own_ref
      fn(output: Output) {
        output.address == entry.claimant && output.datum == InlineDatum(tag) && read.covers(
          output.value,
          paid,
          0,
        )
      }
    }
    Vested { start, end } -> {
      let schedule: Data = VestingDatum {
        beneficiary: entry.claimant.payment_credential,
        locker: Script(home),
        vesting: [
          VestedAsset {
            policy: d.asset.policy,
            name: d.asset.name,
            total: entry.amount,
          },
        ],
        start_time: start,
        end_time: end,
        recovery_time: end + recovery_after,
      }
      fn(output: Output) {
        output.address == vesting_at && output.datum == InlineDatum(schedule) && read.covers(
          output.value,
          paid,
          0,
        )
      }
    }
  }
}

/// Inputs at this airdrop's address.
fn shards_spent(self: Transaction, policy: PolicyId) -> List<Input> {
  list.filter(
    self.inputs,
    fn(input) { input.output.address.payment_credential == Script(policy) },
  )
}

/// Each minted name, in order, into the next output at the airdrop: one NFT
/// named from the seed, a well-formed shard. No shard output is left over, so
/// an opening carries nothing else to the airdrop.
fn opened(
  minted: Pairs<AssetName, Int>,
  shards: List<Output>,
  prefix: ByteArray,
  policy: PolicyId,
  self: Transaction,
) -> Bool {
  when minted is {
    [] -> shards == []
    [Pair(name, quantity), ..rest] ->
      when shards is {
        [] -> False
        [output, ..more] -> and {
            quantity == 1,
            bytearray.length(name) == 30,
            bytearray.take(name, 28) == prefix,
            dict.to_pairs(assets.tokens(output.value, policy)) == [
              Pair(name, 1),
            ],
            when output.datum is {
              InlineDatum(raw) ->
                if raw is d: AirdropDatum {
                  well_formed(d, self)
                } else {
                  False
                }
              _ -> False
            },
            opened(rest, more, prefix, policy, self),
          }
      }
  }
}

validator airdrop(a: PolicyId) {
  mint(redeemer: AirdropMint, policy: PolicyId, self: Transaction) {
    let minted = dict.to_pairs(assets.tokens(self.mint, policy))
    when redeemer is {
      Open { seed } -> {
        let control = read.control(self, a)
        let prefix = seed_name(seed)
        and {
          must(
            list.any(self.inputs, fn(i) { i.output_reference == seed }),
            @"the seed must be spent",
          ),
          // The wallet pays (not a deposit, which anyone may make), so its
          // signers and rules (and the vote, in Community mode) approved it.
          must(
            read.wallet_pays(self, control.parts),
            @"only a payment from the account opens an airdrop",
          ),
          must(minted != [], @"nothing minted"),
          // The minted names come sorted, and the shards follow them in the
          // same order: one walk down both, so the check grows with the
          // number of shards, not its square.
          must(
            opened(
              minted,
              list.filter(
                self.outputs,
                fn(output) {
                  output.address.payment_credential == Script(policy)
                },
              ),
              prefix,
              policy,
              self,
            ),
            @"each shard is named from the seed, into a well-formed shard",
          ),
        }
      }
      Retire ->
        must(
          list.all(minted, fn(pair) { pair.2nd < 0 }),
          @"retiring only burns",
        )
    }
  }

  spend(
    datum: Option<AirdropDatum>,
    redeemer: AirdropAction,
    own_ref: OutputReference,
    self: Transaction,
  ) {
    expect Some(d) = datum
    expect Some(own) = transaction.find_input(self.inputs, own_ref)
    expect Script(policy) = own.output.address.payment_credential
    let control = read.control(self, a)
    when redeemer is {
      Claim { entries } -> {
        expect [Pair(nft, 1)] = dict.to_pairs(
          assets.tokens(own.output.value, policy),
        )
        let root = list.foldl(
          entries,
          mpf.from_root(d.root),
          fn(entry, tree) {
            mpf.delete(
              tree,
              address_key(entry.claimant),
              amount_value(entry.amount),
              entry.proof,
            )
          },
        )
          |> mpf.root
        let paid = list.foldl(
          entries,
          assets.zero,
          fn(entry, acc) { assets.merge(acc, claim_value(d, entry.amount)) },
        )
        let left = assets.merge(own.output.value, assets.negate(paid))
        let next: Data = AirdropDatum { ..d, root }
        let vesting_at = read.vesting_address(control.parts)
        and {
          must(entries != [], @"nothing claimed"),
          must(read.upper(self) <= d.end_time, @"the airdrop has ended"),
          // One shard per claim keeps payouts and continuations unshared.
          must(
            list.length(shards_spent(self, policy)) == 1,
            @"one shard per claim",
          ),
          must(
            list.foldl(
              entries,
              Some(self.outputs),
              fn(entry, left) {
                when left is {
                  Some(outputs) ->
                    read.take_first(
                      outputs,
                      pays_entry(
                        vesting_at,
                        control.parts.home,
                        d,
                        entry,
                        own_ref,
                      ),
                    )
                  None -> None
                }
              },
            ) != None,
            @"each claim must reach its claimant",
          ),
          // A vesting payout is matched by its record, which another
          // script's spend (another feature's claim, a vesting's own
          // continuation) could carry too: nothing else is spent beside it.
          must(
            d.release == AtOnce || read.inputs_only_at(self, [Script(policy)]),
            @"a vested claim spends nothing else",
          ),
          must(
            list.any(
              self.outputs,
              fn(output) {
                and {
                  output.address == own.output.address,
                  output.datum == InlineDatum(next),
                  // Its own NFT and no other, so the next claim can run.
                  dict.to_pairs(assets.tokens(output.value, policy)) == [
                    Pair(nft, 1),
                  ],
                  read.covers(output.value, left, 0),
                }
              },
            ),
            @"the rest must stay in the shard",
          ),
        }
      }
      Return -> {
        // Every shard returned here together, so two can't share one deposit.
        let total = list.foldl(
          shards_spent(self, policy),
          assets.zero,
          fn(input, acc) { assets.merge(acc, input.output.value) },
        )
        let nfts = assets.restricted_to(total, [policy])
        and {
          must(read.lower(self) > d.end_time, @"the airdrop is still open"),
          must(
            assets.flatten(assets.restricted_to(self.mint, [policy])) == assets.flatten(
              assets.negate(nfts),
            ),
            @"its NFT must burn",
          ),
          must(
            read.home_receives(
              self,
              control,
              assets.merge(total, assets.negate(nfts)),
              [Script(policy)],
            ),
            @"it can only go home",
          ),
        }
      }
    }
  }

  else(_) {
    fail
  }
}

// ------------------------------------------------------------------ tests
//
// Trees from off-chain/scripts/airdrop-vectors.mjs: Bob ₳50, Carol ₳30 and
// Ngozi ₳20, an ada airdrop.

const ada = 1_000_000

const list_root =
  #"150a2e8eccb1c068ffbba374f950fa0bae8aea5210e67ccf8c94bc4c83dc1a38"

fn bob_in_list() -> Proof {
  [
    Leaf {
      skip: 0,
      key: #"0e4d87a565c255929f5ee53d7afdc9ece69a624f59dfc2df3e53e245f54cf35d",
      value: #"fa6b4788ea9083a6c998ed392da6bb82a382277e8e1f6fb17bb0bf97e3abb49c",
    },
    Leaf {
      skip: 0,
      key: #"d923e9cae8497a03ab855160245600d4f49905d125daaff53f3f08a41d0aef4e",
      value: #"2fe00f7465d56e058229f8bd3e96e9efba1cc4c744881bbcb66fa8b2263d97bb",
    },
  ]
}

const without_bob_root =
  #"842bf0357e6057c627796be3fc28939c37a3b6420a8f43a3cf1541d2ba531f72"

fn carol_without_bob() -> Proof {
  [
    Leaf {
      skip: 0,
      key: #"0e4d87a565c255929f5ee53d7afdc9ece69a624f59dfc2df3e53e245f54cf35d",
      value: #"fa6b4788ea9083a6c998ed392da6bb82a382277e8e1f6fb17bb0bf97e3abb49c",
    },
  ]
}

const without_bob_and_carol_root =
  #"335d755bcc1bc8f5704ee3a6982230b4892da064ccf7c23593dcb273699a3da3"

const end = now + 30 * 86_400_000

const ada_class = AssetClass { policy: "", name: "" }

const nft = #"5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed0000"

fn shard(root: ByteArray, release: Release) -> AirdropDatum {
  AirdropDatum {
    list_hash: #"11111111111111111111111111111111111111111111111111111111111111aa",
    root,
    asset: ada_class,
    ada_each: 0,
    release,
    end_time: end,
  }
}

fn shard_address() -> Address {
  fx.at_script(fx.parts().airdrop)
}

fn shard_value(lovelace: Int) -> Assets {
  assets.from_lovelace(lovelace) |> assets.add(fx.parts().airdrop, nft, 1)
}

fn shard_input(index: Int, d: AirdropDatum, lovelace: Int) -> Input {
  fx.record(index, shard_address(), shard_value(lovelace), d)
}

fn shard_output(d: AirdropDatum, lovelace: Int) -> Output {
  Output {
    address: shard_address(),
    value: shard_value(lovelace),
    datum: InlineDatum(d),
    reference_script: None,
  }
}

fn tagged(to: Address, lovelace: Int, index: Int) -> Output {
  let tag: Data = fx.oref(index)
  Output {
    address: to,
    value: assets.from_lovelace(lovelace),
    datum: InlineDatum(tag),
    reference_script: None,
  }
}

fn bob_entry() -> Entry {
  Entry { claimant: fx.person(bob), amount: 50 * ada, proof: bob_in_list() }
}

fn carol_entry() -> Entry {
  Entry {
    claimant: fx.person(carol),
    amount: 30 * ada,
    proof: carol_without_bob(),
  }
}

/// A claim against a ₳102 shard (₳100 owed, ₳2 to keep it alive).
fn claim_with(
  d: AirdropDatum,
  entries: List<Entry>,
  inputs: List<Input>,
  outputs: List<Output>,
  upper: Int,
) -> Bool {
  let tx = Transaction {
    ..transaction.placeholder,
    inputs,
    reference_inputs: fx.references(fx.control(), fx.terms()),
    outputs,
  }
    |> fx.valid(now, upper)
  airdrop.spend(fx.a, Some(d), Claim { entries }, fx.oref(3), tx)
}

fn claim(entries: List<Entry>, outputs: List<Output>) -> Bool {
  let d = shard(list_root, AtOnce)
  claim_with(d, entries, [shard_input(3, d, 102 * ada)], outputs, now + 60_000)
}

test anyone_pushes_bobs_claim_to_bob() {
  claim(
    [bob_entry()],
    [
      tagged(fx.person(bob), 50 * ada, 3),
      shard_output(shard(without_bob_root, AtOnce), 52 * ada),
    ],
  )
}

test a_batch_pays_bob_and_carol_in_one_spend() {
  claim(
    [bob_entry(), carol_entry()],
    [
      tagged(fx.person(bob), 50 * ada, 3),
      tagged(fx.person(carol), 30 * ada, 3),
      shard_output(shard(without_bob_and_carol_root, AtOnce), 22 * ada),
    ],
  )
}

test a_claim_cannot_pay_anyone_else() fail {
  claim(
    [bob_entry()],
    [
      tagged(fx.person(mallory), 50 * ada, 3),
      shard_output(shard(without_bob_root, AtOnce), 52 * ada),
    ],
  )
}

test a_claim_cannot_take_more_than_its_entry() fail {
  claim(
    [Entry { ..bob_entry(), amount: 60 * ada }],
    [
      tagged(fx.person(bob), 60 * ada, 3),
      shard_output(shard(without_bob_root, AtOnce), 42 * ada),
    ],
  )
}

test a_claim_cannot_skim_the_shard() fail {
  claim(
    [bob_entry()],
    [
      tagged(fx.person(bob), 50 * ada, 3),
      shard_output(shard(without_bob_root, AtOnce), 30 * ada),
    ],
  )
}

test a_claim_cannot_keep_its_entry_in_the_tree() fail {
  // The continuation keeps the old root: Bob could claim again.
  claim(
    [bob_entry()],
    [
      tagged(fx.person(bob), 50 * ada, 3),
      shard_output(shard(list_root, AtOnce), 52 * ada),
    ],
  )
}

test nothing_is_claimed_after_the_end() fail {
  let d = shard(list_root, AtOnce)
  claim_with(
    d,
    [bob_entry()],
    [shard_input(3, d, 102 * ada)],
    [
      tagged(fx.person(bob), 50 * ada, 3),
      shard_output(shard(without_bob_root, AtOnce), 52 * ada),
    ],
    end + 1,
  )
}

test two_shards_cannot_share_one_claim() fail {
  let d = shard(list_root, AtOnce)
  claim_with(
    d,
    [bob_entry()],
    [shard_input(3, d, 102 * ada), shard_input(4, d, 102 * ada)],
    [
      tagged(fx.person(bob), 50 * ada, 3),
      shard_output(shard(without_bob_root, AtOnce), 52 * ada),
    ],
    now + 60_000,
  )
}

/// Bob's claim from a vested shard, with `beside` spent too.
fn vested_claim(beside: List<Input>) -> Bool {
  let start = now
  let finish = now + 90 * 86_400_000
  let d = shard(list_root, Vested { start, end: finish })
  let schedule: Data = VestingDatum {
    beneficiary: fx.credential(bob),
    locker: Script(fx.parts().home),
    vesting: [VestedAsset { policy: "", name: "", total: 50 * ada }],
    start_time: start,
    end_time: finish,
    recovery_time: finish + recovery_after,
  }
  claim_with(
    d,
    [bob_entry()],
    [shard_input(3, d, 102 * ada), ..beside],
    [
      Output {
        address: read.vesting_address(fx.parts()),
        value: assets.from_lovelace(50 * ada),
        datum: InlineDatum(schedule),
        reference_script: None,
      },
      shard_output(
        shard(without_bob_root, Vested { start, end: finish }),
        52 * ada,
      ),
    ],
    now + 60_000,
  )
}

test a_vested_airdrop_claims_into_a_vesting_that_recovers_home() {
  vested_claim([])
}

test a_vested_claim_spends_nothing_else() fail {
  // A vesting spent beside it could carry the same record on as its own
  // continuation, and stand in for this payout.
  vested_claim(
    [
      fx.record(
        9,
        read.vesting_address(fx.parts()),
        assets.from_lovelace(60 * ada),
        Void,
      ),
    ],
  )
}

test a_claim_cannot_slip_another_nft_into_the_shard() fail {
  // A second shard NFT in the continuation would stop every later claim.
  claim(
    [bob_entry()],
    [
      tagged(fx.person(bob), 50 * ada, 3),
      Output {
        ..shard_output(shard(without_bob_root, AtOnce), 52 * ada),
        value: shard_value(52 * ada)
          |> assets.add(fx.parts().airdrop, #"5eed01", 1),
      },
    ],
  )
}

/// After the end: the ₳102 shard home, its NFT burnt.
fn return_shard(lower: Int, home: Int, burn: Int) -> Bool {
  let d = shard(list_root, AtOnce)
  let state = RulesState { periods: [], paid: [] }
  let held = fx.wallet_value(1_000 * ada, 0)
  let tx = Transaction {
    ..transaction.placeholder,
    inputs: [shard_input(3, d, 102 * ada), fx.wallet_input(held, state)],
    reference_inputs: fx.references(fx.control(), fx.terms()),
    outputs: [fx.wallet_output(fx.wallet_value(1_000 * ada + home, 0), state)],
    mint: assets.from_asset(fx.parts().airdrop, nft, burn),
  }
    |> fx.valid(lower, lower + 60_000)
  airdrop.spend(fx.a, Some(d), Return, fx.oref(3), tx)
}

test anyone_sends_a_shard_home_after_the_end() {
  return_shard(end + 1, 102 * ada, -1)
}

test a_shard_stays_open_until_the_end() fail {
  return_shard(end - 60_000, 102 * ada, -1)
}

test a_return_cannot_keep_part_of_the_shard() fail {
  return_shard(end + 1, 80 * ada, -1)
}

test a_return_must_burn_the_nft() fail {
  return_shard(end + 1, 102 * ada, 0)
}

/// A payment that opens two shards named from the seed (input 7).
fn open_shards(
  wallet: Option<wallet_types.SpendRedeemer>,
  shard_at: Address,
  names: List<ByteArray>,
) -> Bool {
  let seed = fx.oref(7)
  let state = RulesState { periods: [], paid: [] }
  let held = fx.wallet_value(1_000 * ada, 0)
  let seed_input = Input {
    output_reference: seed,
    output: fx.pay(fx.person(bob), assets.from_lovelace(5 * ada)),
  }
  let policy = fx.parts().airdrop
  let tx = Transaction {
    ..transaction.placeholder,
    inputs: when wallet is {
      Some(_) -> [seed_input, fx.wallet_input(held, state)]
      None -> [seed_input]
    },
    redeemers: when wallet is {
      Some(action) -> [fx.wallet_spent_for(action)]
      None -> []
    },
    reference_inputs: fx.references(fx.control(), fx.terms()),
    outputs: list.map(
      names,
      fn(name) {
        Output {
          address: shard_at,
          value: assets.from_lovelace(52 * ada) |> assets.add(policy, name, 1),
          datum: InlineDatum(shard(list_root, AtOnce)),
          reference_script: None,
        }
      },
    ),
    mint: list.foldl(
      names,
      assets.zero,
      fn(name, acc) { assets.add(acc, policy, name, 1) },
    ),
  }
    |> fx.valid(now, now + 60_000)
  airdrop.mint(fx.a, Open { seed }, policy, tx)
}

test a_payment_opens_shards_named_from_its_seed() {
  open_shards(
    Some(wallet_types.Spend),
    shard_address(),
    [shard_name(fx.oref(7), 0), shard_name(fx.oref(7), 1)],
  )
}

test only_a_payment_from_the_account_opens_shards() fail {
  open_shards(None, shard_address(), [shard_name(fx.oref(7), 0)])
}

test a_deposit_cannot_open_shards() fail {
  open_shards(
    Some(wallet_types.Deposit { out_ix: 0 }),
    shard_address(),
    [shard_name(fx.oref(7), 0)],
  )
}

test a_shard_name_must_come_from_the_seed() fail {
  open_shards(
    Some(wallet_types.Spend),
    shard_address(),
    [shard_name(fx.oref(8), 0)],
  )
}

test a_shard_nft_cannot_leave_the_airdrop() fail {
  open_shards(
    Some(wallet_types.Spend),
    fx.person(mallory),
    [shard_name(fx.oref(7), 0)],
  )
}

test the_shards_follow_their_names_order() fail {
  open_shards(
    Some(wallet_types.Spend),
    shard_address(),
    [shard_name(fx.oref(7), 1), shard_name(fx.oref(7), 0)],
  )
}
