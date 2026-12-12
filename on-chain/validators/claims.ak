//// Seasons: campaign rewards and revenue shares, claimed from two trees; and
//// the revenue splitter that fills a season's pot at the door.
////
//// `claims(A)` mints one NFT per season (named from a seed UTxO) and guards
//// the season's budget:
//// - `Post`: the team posts a new cumulative entitlement root; a dispute
////   window opens (re-posting during it replaces a wrong root, which never
////   pays);
//// - `Claim`: anyone, after the window, for a claimant: pays the claimant's
////   entitlement minus what they already claimed, straight to their address
////   or into a library vesting, and records the new claimed total;
//// - `TopUp`: anyone adds to the budget;
//// - `Close`: after the season ends, anyone sends what is left home.
////
//// `revenue_in(A)` receives revenue (with or without a datum) and lets anyone
//// sweep it: the terms' share to the revenue season's pot, the rest into the
//// account.

use aiken/collection/dict
use aiken/collection/list
use aiken/merkle_patricia_forestry.{Leaf, Proof} as mpf
use cardano/address.{Address, Script, VerificationKey}
use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Transaction,
}
use contracts_library/vesting/types.{VestedAsset, VestingDatum} as vesting_types
use yakusoku/auth.{team_approves}
use yakusoku/fixtures.{alice, bob, mallory, now} as fx
use yakusoku/keys.{address_key, amount_value, seed_name}
use yakusoku/read.{must}
use yakusoku/records.{
  AtOnce, Parts, RevenueTerms, RulesState, Season, Terms, Vested, recovery_after,
}

pub type SeasonMint {
  /// Open a season: its NFT is named from the seed it spends.
  Open { seed: OutputReference }
  /// Close a season (its NFT burns as the rest goes home).
  Retire
}

pub type SeasonAction {
  Post { entitled: ByteArray }
  Claim {
    claimant: Address,
    entitled: Int,
    claimed: Int,
    entitled_proof: Proof,
    claimed_proof: Proof,
  }
  TopUp
  Close
}

/// The season NFT's name for a seed.
pub fn season_name(seed: OutputReference) -> AssetName {
  seed_name(seed)
}

/// The season NFT (one of this policy) a value holds.
fn season_nft(value: assets.Assets, policy: PolicyId) -> AssetName {
  expect [Pair(name, 1)] = dict.to_pairs(assets.tokens(value, policy))
  name
}

/// The output continuing the season: same address, same NFT.
fn continuation(
  self: Transaction,
  own: Input,
  policy: PolicyId,
  name: AssetName,
) -> (Output, Season) {
  expect [output] = list.filter(
    self.outputs,
    fn(output) { assets.quantity_of(output.value, policy, name) == 1 },
  )
  expect output.address == own.output.address
  // Its own NFT and no other, so the next spend can find it.
  expect dict.to_pairs(assets.tokens(output.value, policy)) == [Pair(name, 1)]
  expect InlineDatum(raw) = output.datum
  expect next: Season = raw
  (output, next)
}

/// `due` of the season's asset reaches the claimant: at their address, or in
/// a library vesting for them that recovers home.
fn delivered(
  candidates: List<Output>,
  parts: Parts,
  season: Season,
  claimant: Address,
  due: Int,
  own_ref: OutputReference,
) -> Bool {
  when season.release is {
    AtOnce -> {
      let tag: Data = own_ref
      list.any(
        candidates,
        fn(output) {
          output.address == claimant && output.datum == InlineDatum(tag) && read.amount(
            output.value,
            season.asset,
          ) >= due
        },
      )
    }
    Vested { start, end } -> {
      let schedule: Data = VestingDatum {
        beneficiary: claimant.payment_credential,
        locker: Script(parts.home),
        vesting: [
          VestedAsset {
            policy: season.asset.policy,
            name: season.asset.name,
            total: due,
          },
        ],
        start_time: start,
        end_time: end,
        recovery_time: end + recovery_after,
      }
      list.any(
        candidates,
        fn(output) {
          output.address == read.vesting_address(parts) && output.datum == InlineDatum(
            schedule,
          ) && read.amount(output.value, season.asset) >= due
        },
      )
    }
  }
}

/// The claim check, as a function the tests call directly.
pub fn claim_ok(
  self: Transaction,
  a: PolicyId,
  policy: PolicyId,
  season: Season,
  own: Input,
  action: SeasonAction,
) -> Bool {
  expect Claim { claimant, entitled, claimed, entitled_proof, claimed_proof } = action
  let control = read.control(self, a)
  let now = read.lower(self)
  let key = address_key(claimant)
  let due = entitled - claimed
  let entitled_holds = mpf.has(
    mpf.from_root(season.entitled),
    key,
    amount_value(entitled),
    entitled_proof,
  )
  let new_claimed = if claimed == 0 {
    mpf.insert(
      mpf.from_root(season.claimed),
      key,
      amount_value(entitled),
      claimed_proof,
    )
  } else {
    mpf.update(
      mpf.from_root(season.claimed),
      key,
      claimed_proof,
      amount_value(claimed),
      amount_value(entitled),
    )
  }
  let name = season_nft(own.output.value, policy)
  // Input order is fixed by the ledger. In a batch reserve the first N
  // outputs, one for each of this account's N season inputs in that order.
  // Even identical vesting records then require separate funded outputs.
  let refs = season_refs(self, policy)
  let candidates = when refs is {
    [_] -> self.outputs
    _ -> {
      expect read.inputs_only_at(self, [Script(policy)])
      expect
        list.count(
          self.inputs,
          fn(i) { assets.quantity_of(i.output.value, policy, name) == 1 },
        ) == 1
      expect Some(index) = list.index_of(refs, own.output_reference)
      expect Some(payout) = list.at(self.outputs, index)
      [payout]
    }
  }
  let (next_output, next) = continuation(self, own, policy, name)
  // Everything stays but what is due: the reserve and any other token too.
  let stays = read.covers(
    next_output.value,
    assets.add(own.output.value, season.asset.policy, season.asset.name, -due),
    0,
  )
  and {
    must(now >= season.posted_at + season.window, @"the dispute window is open"),
    must(read.upper(self) <= season.ends, @"the season has ended"),
    // Do not share a vesting payout with an unrelated script.
    must(
      season.release == AtOnce || read.inputs_only_at(self, [Script(policy)]),
      @"a vested claim spends nothing else",
    ),
    must(entitled_holds, @"not in the entitlement tree"),
    must(due > 0, @"nothing more to claim"),
    must(
      next == Season { ..season, claimed: mpf.root(new_claimed) },
      @"the claimed tree must record this claim",
    ),
    must(
      stays && assets.lovelace_of(next_output.value) >= season.reserve,
      @"a claim takes only what is due",
    ),
    must(
      delivered(
        candidates,
        control.parts,
        season,
        claimant,
        due,
        own.output_reference,
      ),
      @"the claimant must receive it",
    ),
  }
}

fn season_refs(self: Transaction, policy: PolicyId) -> List<OutputReference> {
  self.inputs
    |> list.filter(
        fn(i) { i.output.address.payment_credential == Script(policy) },
      )
    |> list.map(fn(i) { i.output_reference })
}

validator claims(a: PolicyId) {
  mint(redeemer: SeasonMint, policy: PolicyId, self: Transaction) {
    when redeemer is {
      Open { seed } -> {
        let name = season_name(seed)
        expect [Pair(minted, 1)] = dict.to_pairs(
          assets.tokens(self.mint, policy),
        )
        expect [output] = list.filter(
          self.outputs,
          fn(output) { assets.quantity_of(output.value, policy, name) == 1 },
        )
        expect InlineDatum(raw) = output.datum
        expect season: Season = raw
        and {
          must(
            list.any(self.inputs, fn(i) { i.output_reference == seed }),
            @"the seed must be spent",
          ),
          (minted == name)?,
          (output.address == read.owned(read.control(self, a).parts, policy))?,
          // Release dates the library vesting can keep, a reserve, an end.
          when season.release is {
            Vested { start, end } -> start < end
            AtOnce -> True
          }?,
          (season.reserve >= 0 && assets.lovelace_of(output.value) >= season.reserve)?,
          (season.ends > season.posted_at + season.window)?,
          // Nothing claimed yet, and a window to dispute every post.
          (season.claimed == mpf.root(mpf.empty))?,
          (season.window > 0)?,
          must(season.posted_at >= read.upper(self), @"the window starts now"),
          must(team_approves(self, a), @"only the team opens a season"),
        }
      }
      Retire ->
        list.all(
          dict.to_pairs(assets.tokens(self.mint, policy)),
          fn(pair) {
            let Pair(_, quantity) = pair
            quantity < 0
          },
        )
    }
  }

  spend(
    datum: Option<Season>,
    redeemer: SeasonAction,
    own_ref: OutputReference,
    self: Transaction,
  ) {
    expect Some(season) = datum
    expect Some(own) = transaction.find_input(self.inputs, own_ref)
    expect Script(policy) = own.output.address.payment_credential
    // Only compatible claims can share this transaction. Each season's
    // own NFT identifies its continuation. All other actions stay exclusive.
    when redeemer is {
      Claim { .. } -> Void
      _ -> {
        expect [_] = season_refs(self, policy)
        Void
      }
    }
    when redeemer is {
      Post { entitled } -> {
        let name = season_nft(own.output.value, policy)
        let (output, next) = continuation(self, own, policy, name)
        and {
          must(team_approves(self, a), @"only the team posts a root"),
          must(
            next == Season { ..season, entitled, posted_at: next.posted_at },
            @"a post changes only the root",
          ),
          must(next.posted_at >= read.upper(self), @"the window starts now"),
          assets.match(own.output.value, output.value, <=)?,
        }
      }
      Claim { .. } -> claim_ok(self, a, policy, season, own, redeemer)
      TopUp -> {
        let name = season_nft(own.output.value, policy)
        let (output, next) = continuation(self, own, policy, name)
        and {
          (next == season)?,
          assets.match(own.output.value, output.value, <=)?,
        }
      }
      Close -> {
        let control = read.control(self, a)
        let name = season_nft(own.output.value, policy)
        and {
          must(read.lower(self) >= season.ends, @"the season is still running"),
          (assets.quantity_of(self.mint, policy, name) == -1)?,
          must(
            read.home_receives(
              self,
              control,
              assets.add(own.output.value, policy, name, -1),
              [Script(policy)],
            ),
            @"what is left goes home",
          ),
        }
      }
    }
  }

  else(_) {
    fail
  }
}

// -------------------------------------------------------------- revenue_in

/// The sweep check, as a function the tests call directly.
pub fn sweep_ok(self: Transaction, a: PolicyId, own: Input) -> Bool {
  let control = read.control(self, a)
  let parts = control.parts
  let terms = read.terms(self, parts)
  expect Some(RevenueTerms { share, season: season_name }) = terms.revenue
  // Everything waiting at the splitter, swept together.
  let swept = list.foldl(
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
  // The revenue season's pot, topped up in this transaction.
  expect Some(pot_in) = list.find(
    self.inputs,
    fn(i) { assets.quantity_of(i.output.value, parts.claims, season_name) == 1 },
  )
  expect InlineDatum(raw) = pot_in.output.datum
  expect season: Season = raw
  expect Some(pot_out) = list.find(
    self.outputs,
    fn(o) { assets.quantity_of(o.value, parts.claims, season_name) == 1 },
  )
  let incoming = read.amount(swept, season.asset)
  let to_pot = incoming * share / 10_000
  let pot_gain = read.amount(pot_out.value, season.asset) - read.amount(
    pot_in.output.value,
    season.asset,
  )
  let rest = assets.add(
    swept,
    season.asset.policy,
    season.asset.name,
    0 - to_pot,
  )
  and {
    must(pot_gain >= to_pot, @"the holders' share must reach the pot"),
    must(
      read.home_receives(
        self,
        control,
        rest,
        [own.output.address.payment_credential, Script(parts.claims)],
      ),
      @"the rest goes home",
    ),
  }
}

validator revenue_in(a: PolicyId) {
  // Revenue may arrive with no datum at all (CIP-69): `Option<Data>`.
  spend(
    _datum: Option<Data>,
    _redeemer: Data,
    own_ref: OutputReference,
    self: Transaction,
  ) {
    expect Some(own) = transaction.find_input(self.inputs, own_ref)
    sweep_ok(self, a, own)
  }

  else(_) {
    fail
  }
}

// ------------------------------------------------------------------ tests
//
// Trees from off-chain/scripts/claim-vectors.mjs (the npm library builds them
// from the same key and value encoding). Entitlements: Bob ₳500, Carol ₳300,
// Ngozi ₳200.

const ada = 1_000_000

const day = 86_400_000

const entitled_root =
  #"2a679a54067a8c281a993d8579f41ecce7f01c21e8fbec0bc577cd29d3dd5b6c"

fn entitled_bob() -> Proof {
  [
    Leaf {
      skip: 0,
      key: #"0e4d87a565c255929f5ee53d7afdc9ece69a624f59dfc2df3e53e245f54cf35d",
      value: #"5932c9f51e5136529e92da80ff9c930b539bec3a8d1aee4dc8d7d146fc58cc54",
    },
    Leaf {
      skip: 0,
      key: #"d923e9cae8497a03ab855160245600d4f49905d125daaff53f3f08a41d0aef4e",
      value: #"f47f86c3c2cd532a43f3ba7e93989f06da6df9b938ea594b93d5fad24e313583",
    },
  ]
}

/// A re-post that lowers Bob to ₳150 (Carol stays at ₳300).
const lowered_root =
  #"e3929d82609387358f30136acf23c7fb335b82b534c0256aaee9299375e5eb56"

fn lowered_bob() -> Proof {
  [
    Leaf {
      skip: 1,
      key: #"d923e9cae8497a03ab855160245600d4f49905d125daaff53f3f08a41d0aef4e",
      value: #"f47f86c3c2cd532a43f3ba7e93989f06da6df9b938ea594b93d5fad24e313583",
    },
  ]
}

/// Bob claims everything into an empty claimed tree.
const after_first_claim_root =
  #"423a659eb9ec23d14646429a9ba5e9a443c20bb4ca4f6ef6ecc29acf6b16f088"

/// Claimed so far: Bob ₳200, Carol ₳100.
const claimed_root =
  #"e1db786ec1abe4fb11398bf44eebf2a412122b73621533a875d281f9b45daaca"

fn claimed_bob() -> Proof {
  [
    Leaf {
      skip: 1,
      key: #"d923e9cae8497a03ab855160245600d4f49905d125daaff53f3f08a41d0aef4e",
      value: #"5a0885c8e65071844196c871d46c114c51063761ba859f4b6b69e6854bf11cbb",
    },
  ]
}

/// Bob ₳500 (was ₳200), Carol ₳100.
const after_second_claim_root =
  #"938cd12524d155dc68f25baeda85d240d72f2fa1a3bd0bbb1033102b8092f09e"

const season_id = #"5e000000000000000000000000000000000000000000000000000001"

fn a_season() -> Season {
  Season {
    asset: fx.ada_,
    entitled: entitled_root,
    claimed: mpf.root(mpf.empty),
    posted_at: now - 2 * day,
    window: day,
    ends: now + 30 * day,
    release: AtOnce,
    reserve: 2 * ada,
  }
}

fn season_address() -> Address {
  fx.at_script(fx.parts().claims)
}

fn season_value(lovelace: Int) -> assets.Assets {
  assets.from_lovelace(lovelace)
    |> assets.add(fx.parts().claims, season_id, 1)
}

fn season_input(index: Int, season: Season, lovelace: Int) -> Input {
  fx.record(index, season_address(), season_value(lovelace), season)
}

fn season_output(season: Season, lovelace: Int) -> Output {
  Output {
    address: season_address(),
    value: season_value(lovelace),
    datum: InlineDatum(season),
    reference_script: None,
  }
}

fn tagged(to: Address, lovelace: Int) -> Output {
  let tag: Data = fx.oref(5)
  Output {
    address: to,
    value: assets.from_lovelace(lovelace),
    datum: InlineDatum(tag),
    reference_script: None,
  }
}

fn first_claim() -> SeasonAction {
  Claim {
    claimant: fx.person(bob),
    entitled: 500 * ada,
    claimed: 0,
    entitled_proof: entitled_bob(),
    claimed_proof: [],
  }
}

/// Run a claim against `season` (₳1,000 in the pot) at `time`.
fn run_claim(
  season: Season,
  action: SeasonAction,
  outputs: List<Output>,
  time: Int,
) -> Bool {
  let tx = Transaction {
    ..transaction.placeholder,
    inputs: [season_input(5, season, 1_000 * ada)],
    reference_inputs: fx.references(fx.control(), fx.terms()),
    outputs,
  }
    |> fx.valid(time, time + 1_000)
  claims.spend(fx.a, Some(season), action, fx.oref(5), tx)
}

fn after_first(season: Season) -> Season {
  Season { ..season, claimed: after_first_claim_root }
}

test bob_claims_his_reward() {
  run_claim(
    a_season(),
    first_claim(),
    [
      tagged(fx.person(bob), 500 * ada),
      season_output(after_first(a_season()), 500 * ada),
    ],
    now,
  )
}

test a_second_claim_pays_only_the_difference() {
  let season = Season { ..a_season(), claimed: claimed_root }
  run_claim(
    season,
    Claim {
      claimant: fx.person(bob),
      entitled: 500 * ada,
      claimed: 200 * ada,
      entitled_proof: entitled_bob(),
      claimed_proof: claimed_bob(),
    },
    [
      tagged(fx.person(bob), 300 * ada),
      season_output(
        Season { ..season, claimed: after_second_claim_root },
        700 * ada,
      ),
    ],
    now,
  )
}

test nobody_claims_during_the_dispute_window() fail {
  let season = Season { ..a_season(), posted_at: now - 1_000 }
  run_claim(
    season,
    first_claim(),
    [
      tagged(fx.person(bob), 500 * ada),
      season_output(after_first(season), 500 * ada),
    ],
    now,
  )
}

test nobody_claims_after_the_season_ends() fail {
  let season = Season { ..a_season(), ends: now }
  run_claim(
    season,
    first_claim(),
    [
      tagged(fx.person(bob), 500 * ada),
      season_output(after_first(season), 500 * ada),
    ],
    now,
  )
}

test a_claim_that_could_land_after_the_end_is_refused() fail {
  // Starts before the end, but could be included after it.
  let season = Season { ..a_season(), ends: now + 500 }
  run_claim(
    season,
    first_claim(),
    [
      tagged(fx.person(bob), 500 * ada),
      season_output(after_first(season), 500 * ada),
    ],
    now,
  )
}

/// Bob's first claim from a season that also holds 7 USD, `kept` of which
/// stays in it.
fn claim_beside_usd(kept: Int) -> Bool {
  let usd = fx.usd
  let tx = Transaction {
    ..transaction.placeholder,
    inputs: [
      fx.record(
        5,
        season_address(),
        season_value(1_000 * ada) |> assets.add(usd.policy, usd.name, 7),
        a_season(),
      ),
    ],
    reference_inputs: fx.references(fx.control(), fx.terms()),
    outputs: [
      tagged(fx.person(bob), 500 * ada),
      Output {
        ..season_output(after_first(a_season()), 500 * ada),
        value: season_value(500 * ada) |> assets.add(usd.policy, usd.name, kept),
      },
    ],
  }
    |> fx.valid(now, now + 1_000)
  claims.spend(fx.a, Some(a_season()), first_claim(), fx.oref(5), tx)
}

test a_claim_keeps_everything_else_the_season_holds() {
  claim_beside_usd(7)
}

test a_claim_cannot_take_what_the_season_holds_beside_its_asset() fail {
  claim_beside_usd(0)
}

test a_claim_cannot_inflate_the_entitlement() fail {
  run_claim(
    a_season(),
    Claim {
      claimant: fx.person(bob),
      entitled: 600 * ada,
      claimed: 0,
      entitled_proof: entitled_bob(),
      claimed_proof: [],
    },
    [
      tagged(fx.person(bob), 600 * ada),
      season_output(after_first(a_season()), 400 * ada),
    ],
    now,
  )
}

test a_claim_cannot_pretend_less_was_claimed() fail {
  let season = Season { ..a_season(), claimed: claimed_root }
  run_claim(
    season,
    Claim {
      claimant: fx.person(bob),
      entitled: 500 * ada,
      claimed: 100 * ada,
      entitled_proof: entitled_bob(),
      claimed_proof: claimed_bob(),
    },
    [
      tagged(fx.person(bob), 400 * ada),
      season_output(
        Season { ..season, claimed: after_second_claim_root },
        600 * ada,
      ),
    ],
    now,
  )
}

test a_lowered_root_pays_nothing_more() fail {
  // The team re-posts during a dispute and lowers Bob below what he has
  // already claimed: the claim has nothing to take.
  let season = Season {
    ..a_season(),
    entitled: lowered_root,
    claimed: claimed_root,
  }
  run_claim(
    season,
    Claim {
      claimant: fx.person(bob),
      entitled: 150 * ada,
      claimed: 200 * ada,
      entitled_proof: lowered_bob(),
      claimed_proof: claimed_bob(),
    },
    [tagged(fx.person(bob), 0), season_output(season, 1_000 * ada)],
    now,
  )
}

test a_claim_leaves_the_promised_reserve() fail {
  let season = Season { ..a_season(), reserve: 501 * ada }
  run_claim(
    season,
    first_claim(),
    [
      tagged(fx.person(bob), 500 * ada),
      season_output(after_first(season), 500 * ada),
    ],
    now,
  )
}

test a_claim_must_record_itself() fail {
  run_claim(
    a_season(),
    first_claim(),
    [tagged(fx.person(bob), 500 * ada), season_output(a_season(), 500 * ada)],
    now,
  )
}

test a_claim_takes_only_what_is_due() fail {
  run_claim(
    a_season(),
    first_claim(),
    [
      tagged(fx.person(bob), 500 * ada),
      season_output(after_first(a_season()), 300 * ada),
    ],
    now,
  )
}

test a_claim_cannot_pay_someone_else() fail {
  run_claim(
    a_season(),
    first_claim(),
    [
      tagged(fx.person(mallory), 500 * ada),
      season_output(after_first(a_season()), 500 * ada),
    ],
    now,
  )
}

/// Bob's claim from a vested season, with `beside` spent too.
fn vested_claim(beside: List<Input>) -> Bool {
  let season = Season {
    ..a_season(),
    release: Vested { start: now, end: now + 90 * day },
  }
  let schedule: Data = VestingDatum {
    beneficiary: VerificationKey(bob),
    locker: Script(fx.parts().home),
    vesting: [VestedAsset { policy: "", name: "", total: 500 * ada }],
    start_time: now,
    end_time: now + 90 * day,
    recovery_time: now + 90 * day + recovery_after,
  }
  let tx = Transaction {
    ..transaction.placeholder,
    inputs: [season_input(5, season, 1_000 * ada), ..beside],
    reference_inputs: fx.references(fx.control(), fx.terms()),
    outputs: [
      Output {
        address: fx.at_script(fx.parts().vesting),
        value: assets.from_lovelace(500 * ada),
        datum: InlineDatum(schedule),
        reference_script: None,
      },
      season_output(after_first(season), 500 * ada),
    ],
  }
    |> fx.valid(now, now + 1_000)
  claims.spend(fx.a, Some(season), first_claim(), fx.oref(5), tx)
}

// Two distinct campaign NFTs. Both owe Bob exactly the same vesting.
fn paired_claims(both: Bool) -> Bool {
  let season = Season {
    ..a_season(),
    release: Vested { start: now, end: now + 90 * day },
  }
  let schedule: Data = VestingDatum {
    beneficiary: VerificationKey(bob),
    locker: Script(fx.parts().home),
    vesting: [VestedAsset { policy: "", name: "", total: 500 * ada }],
    start_time: now,
    end_time: now + 90 * day,
    recovery_time: now + 90 * day + recovery_after,
  }
  let payout = Output {
    address: fx.at_script(fx.parts().vesting),
    value: assets.from_lovelace(500 * ada),
    datum: InlineDatum(schedule),
    reference_script: None,
  }
  let second_value = fn(amount) {
    assets.from_lovelace(amount)
      |> assets.add(fx.parts().claims, #"abab", 1)
  }
  let first = season_output(after_first(season), 500 * ada)
  let second = Output { ..first, value: second_value(500 * ada) }
  let tx = Transaction {
    ..transaction.placeholder,
    inputs: [
      season_input(5, season, 1_000 * ada),
      fx.record(6, season_address(), second_value(1_000 * ada), season),
    ],
    reference_inputs: fx.references(fx.control(), fx.terms()),
    outputs: if both {
      [payout, payout, first, second]
    } else {
      [payout, first, second]
    },
  }
    |> fx.valid(now, now + 1_000)
  claims.spend(fx.a, Some(season), first_claim(), fx.oref(5), tx) && claims.spend(
    fx.a,
    Some(season),
    first_claim(),
    fx.oref(6),
    tx,
  )
}

test two_seasons_pay_two_identical_vestings() {
  paired_claims(True)
}

test two_seasons_cannot_share_one_vesting() fail {
  paired_claims(False)
}

test a_vested_claim_locks_for_the_claimant() {
  vested_claim([])
}

test a_vested_claim_spends_nothing_else() fail {
  vested_claim(
    [
      fx.record(
        9,
        fx.at_script(fx.parts().vesting),
        assets.from_lovelace(600 * ada),
        Void,
      ),
    ],
  )
}

test two_inputs_cannot_claim_the_same_season() fail {
  let tx = Transaction {
    ..transaction.placeholder,
    inputs: [
      season_input(5, a_season(), 1_000 * ada),
      season_input(6, a_season(), 1_000 * ada),
    ],
    reference_inputs: fx.references(fx.control(), fx.terms()),
    outputs: [
      tagged(fx.person(bob), 500 * ada),
      season_output(after_first(a_season()), 500 * ada),
    ],
  }
    |> fx.valid(now, now + 1_000)
  claims.spend(fx.a, Some(a_season()), first_claim(), fx.oref(5), tx)
}

fn post(signers: List<ByteArray>, next: Season) -> Bool {
  let tx = Transaction {
    ..transaction.placeholder,
    inputs: [season_input(5, a_season(), 1_000 * ada)],
    reference_inputs: fx.references(fx.control(), fx.terms()),
    outputs: [season_output(next, 1_000 * ada)],
    extra_signatories: signers,
  }
    |> fx.valid(now, now + 1_000)
  claims.spend(
    fx.a,
    Some(a_season()),
    Post { entitled: lowered_root },
    fx.oref(5),
    tx,
  )
}

/// The team opens a season from a seed: the NFT, named from the seed, sits
/// beside the season, whose first root gets a window like any post.
fn open_season(
  seed_spent: Bool,
  signers: List<ByteArray>,
  season: Season,
) -> Bool {
  open_season_at(season_address(), seed_spent, signers, season)
}

fn open_season_at(
  at: Address,
  seed_spent: Bool,
  signers: List<ByteArray>,
  season: Season,
) -> Bool {
  let seed = fx.oref(9)
  let name = season_name(seed)
  let policy = fx.parts().claims
  let tx = Transaction {
    ..transaction.placeholder,
    inputs: if seed_spent {
      [
        Input {
          output_reference: seed,
          output: fx.pay(fx.person(alice), assets.from_lovelace(5 * ada)),
        },
      ]
    } else {
      []
    },
    reference_inputs: fx.references(fx.control(), fx.terms()),
    outputs: [
      Output {
        address: at,
        value: assets.from_lovelace(100 * ada) |> assets.add(policy, name, 1),
        datum: InlineDatum(season),
        reference_script: None,
      },
    ],
    mint: assets.from_asset(policy, name, 1),
    extra_signatories: signers,
  }
    |> fx.valid(now, now + 1_000)
  claims.mint(fx.a, Open { seed }, policy, tx)
}

fn opened() -> Season {
  Season { ..a_season(), posted_at: now + 1_000 }
}

test the_team_opens_a_season() {
  open_season(True, [alice], opened())
}

test a_season_needs_its_seed() fail {
  open_season(False, [alice], opened())
}

test only_the_team_opens_a_season() fail {
  open_season(True, [mallory], opened())
}

test a_season_opens_its_window_now() fail {
  open_season(True, [alice], a_season())
}

test a_season_opens_only_where_it_votes_and_earns_as_the_account() fail {
  open_season_at(
    Address {
      payment_credential: Script(fx.parts().claims),
      stake_credential: None,
    },
    True,
    [alice],
    opened(),
  )
}

test a_vested_season_must_end_after_it_starts() fail {
  open_season(
    True,
    [alice],
    Season { ..opened(), release: Vested { start: now + day, end: now } },
  )
}

fn posted() -> Season {
  Season { ..a_season(), entitled: lowered_root, posted_at: now + 1_000 }
}

test the_team_posts_a_new_root() {
  post([alice], posted())
}

test only_the_team_posts_a_root() fail {
  post([mallory], posted())
}

test a_post_cannot_change_the_budget_rules() fail {
  post([alice], Season { ..posted(), window: 0 })
}

test a_post_cannot_backdate_its_window() fail {
  post([alice], Season { ..posted(), posted_at: now - 2 * day })
}

fn close(time: Int, home_gets: Int) -> Bool {
  let held = fx.wallet_value(1_000 * ada, 0)
  let state = RulesState { periods: [], paid: [] }
  let tx = Transaction {
    ..transaction.placeholder,
    inputs: [
      season_input(5, a_season(), 400 * ada),
      fx.wallet_input(held, state),
    ],
    reference_inputs: fx.references(fx.control(), fx.terms()),
    outputs: [
      fx.wallet_output(fx.wallet_value(1_000 * ada + home_gets, 0), state),
    ],
    mint: assets.from_asset(fx.parts().claims, season_id, -1),
    fee: 300_000,
  }
    |> fx.valid(time, time + 1_000)
  claims.spend(fx.a, Some(a_season()), Close, fx.oref(5), tx)
}

test an_ended_season_goes_home() {
  close(now + 30 * day, 400 * ada - 300_000)
}

test a_running_season_cannot_close() fail {
  close(now, 400 * ada - 300_000)
}

test a_closed_season_cannot_go_elsewhere() fail {
  close(now + 30 * day, 0)
}

// revenue_in

const splitter = #"9e000000000000000000000000000000000000000000000000000001"

/// Revenue sent with no datum at all, as an exchange or a wallet would.
fn revenue(index: Int, lovelace: Int) -> Input {
  Input {
    output_reference: fx.oref(index),
    output: Output {
      address: fx.at_script(splitter),
      value: assets.from_lovelace(lovelace),
      datum: NoDatum,
      reference_script: None,
    },
  }
}

/// ₳100 of revenue; 20% belongs to the holders' season.
fn sweep(to_pot: Int, home_gets: Int) -> Bool {
  let terms = Terms {
    ..fx.terms(),
    revenue: Some(RevenueTerms { share: 2_000, season: season_id }),
  }
  let held = fx.wallet_value(1_000 * ada, 0)
  let state = RulesState { periods: [], paid: [] }
  let tx = Transaction {
    ..transaction.placeholder,
    inputs: [
      revenue(7, 60 * ada),
      revenue(8, 40 * ada),
      season_input(5, a_season(), 400 * ada),
      fx.wallet_input(held, state),
    ],
    reference_inputs: fx.references(fx.control(), terms),
    outputs: [
      season_output(a_season(), 400 * ada + to_pot),
      fx.wallet_output(fx.wallet_value(1_000 * ada + home_gets, 0), state),
    ],
    fee: 300_000,
  }
  revenue_in.spend(fx.a, None, Void, fx.oref(7), tx)
}

test revenue_splits_between_holders_and_the_account() {
  sweep(20 * ada, 80 * ada - 300_000)
}

test the_holders_share_cannot_be_shorted() fail {
  sweep(10 * ada, 90 * ada - 300_000)
}

test the_rest_of_the_revenue_goes_home() fail {
  sweep(20 * ada, 40 * ada)
}
