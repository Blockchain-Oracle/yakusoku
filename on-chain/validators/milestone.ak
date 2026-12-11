//// `milestone(A)`: a grant paid in tranches as work is delivered.
////
//// The account pays the whole grant into one output here (its rules check
//// the record when it leaves the wallet). From then on the account can't
//// take it back before the deadline:
////
//// - `Release`: enough of the grant's reviewers sign (or its arbiter alone),
////   and the next tranche goes to the payee, at once or into a library
////   vesting that recovers home. The evidence's fingerprint is in the
////   redeemer, so the proof of what was approved is on chain. The rest stays
////   here with the same record minus that tranche; after the last one, the
////   reserve goes home.
//// - `Return`: after the deadline, anyone sends everything left home.

use aiken/collection/list
use cardano/address.{Address, Script}
use cardano/assets.{Assets, PolicyId}
use cardano/transaction.{
  InlineDatum, Input, Output, OutputReference, Transaction,
}
use contracts_library/smart_wallet/types.{WalletConfig} as wallet_types
use contracts_library/vesting/types.{VestedAsset, VestingDatum} as vesting_types
use yakusoku/fixtures.{alice, bob, carol, mallory, now, olu} as fx
use yakusoku/read.{must}
use yakusoku/records.{
  AtOnce, MilestoneDatum, Parts, RulesState, StreamAsset, Tranche, Vested,
  recovery_after,
}
use yakusoku/schedule.{as_bundle}

pub type MilestoneAction {
  /// Enough reviewers, or the arbiter: pay the next tranche. `evidence` is
  /// the fingerprint of what was delivered.
  Release { evidence: ByteArray }
  /// Anyone, after the deadline: everything left goes home.
  Return
}

/// A tranche's amounts as a value.
fn value_of(amounts: List<StreamAsset>) -> Assets {
  list.foldl(
    amounts,
    assets.zero,
    fn(item, acc) {
      assets.add(acc, item.asset.policy, item.asset.name, item.total)
    },
  )
}

/// Inputs at this milestone address.
fn milestone_inputs(self: Transaction, address: Address) -> List<Input> {
  list.filter(
    self.inputs,
    fn(input) {
      input.output.address.payment_credential == address.payment_credential
    },
  )
}

/// The tranche reaches the payee: at their address, tagged with this grant
/// (so two grants can't share a payout), or in a library vesting for them
/// that recovers home.
fn delivered(
  self: Transaction,
  parts: Parts,
  d: MilestoneDatum,
  tranche: Tranche,
  own_ref: OutputReference,
) -> Bool {
  let paid = value_of(tranche.amounts)
  when tranche.release is {
    AtOnce -> {
      let tag: Data = own_ref
      list.any(
        self.outputs,
        fn(output) {
          output.address == d.payee_address && output.datum == InlineDatum(tag) && read.covers(
            output.value,
            paid,
            0,
          )
        },
      )
    }
    Vested { start, end } -> {
      let schedule: Data = VestingDatum {
        beneficiary: d.payee,
        locker: Script(parts.home),
        vesting: as_bundle(tranche.amounts),
        start_time: start,
        end_time: end,
        recovery_time: end + recovery_after,
      }
      list.any(
        self.outputs,
        fn(output) {
          output.address == read.vesting_address(parts) && output.datum == InlineDatum(
            schedule,
          ) && read.covers(output.value, paid, 0)
        },
      )
    }
  }
}

fn approved(self: Transaction, d: MilestoneDatum) -> Bool {
  let arbiter_signed = when d.arbiter is {
    Some(key) -> list.has(self.extra_signatories, key)
    None -> False
  }
  arbiter_signed || read.count_signed(d.reviewers, self) >= d.reviewers_needed
}

validator milestone(a: PolicyId) {
  spend(
    datum: Option<MilestoneDatum>,
    redeemer: MilestoneAction,
    own_ref: OutputReference,
    self: Transaction,
  ) {
    expect Some(d) = datum
    expect Some(own) = transaction.find_input(self.inputs, own_ref)
    let address = own.output.address
    let control = read.control(self, a)
    when redeemer is {
      Release { .. } -> {
        expect [tranche, ..rest] = d.tranches
        let left = assets.merge(
          own.output.value,
          assets.negate(value_of(tranche.amounts)),
        )
        let settled = when rest is {
          [] ->
            read.home_receives(
              self,
              control,
              left,
              [address.payment_credential],
            )
          _ -> {
            let next: Data = MilestoneDatum { ..d, tranches: rest }
            list.any(
              self.outputs,
              fn(output) {
                output.address == address && output.datum == InlineDatum(next) && read.covers(
                  output.value,
                  left,
                  0,
                )
              },
            )
          }
        }
        and {
          // One grant per release keeps payouts and continuations unshared.
          must(
            list.length(milestone_inputs(self, address)) == 1,
            @"one grant per release",
          ),
          must(approved(self, d), @"needs the reviewers or the arbiter"),
          must(read.upper(self) <= d.deadline, @"past the deadline"),
          must(
            delivered(self, control.parts, d, tranche, own_ref),
            @"the tranche must reach the payee",
          ),
          // A vesting payout is matched by its record, which another
          // script's spend could carry too: nothing else is spent beside it
          // but the wallet, when the rest goes home.
          must(
            tranche.release == AtOnce || read.inputs_only_at(
              self,
              [address.payment_credential, Script(control.parts.wallet)],
            ),
            @"a vested release spends nothing else",
          ),
          must(settled, @"the rest must stay in the grant"),
        }
      }
      Return -> {
        // Every grant returned here together, so two can't share one deposit.
        let total = list.foldl(
          milestone_inputs(self, address),
          assets.zero,
          fn(input, acc) { assets.merge(acc, input.output.value) },
        )
        and {
          must(read.lower(self) > d.deadline, @"before the deadline"),
          must(
            read.home_receives(
              self,
              control,
              total,
              [address.payment_credential],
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

const ada = 1_000_000

const deadline = now + 90 * 86_400_000

fn first_tranche(release) -> Tranche {
  Tranche {
    amounts: [StreamAsset { asset: fx.ada_, total: 300 * ada }],
    release,
  }
}

fn second_tranche() -> Tranche {
  Tranche {
    amounts: [StreamAsset { asset: fx.ada_, total: 200 * ada }],
    release: AtOnce,
  }
}

/// A ₳500 grant to Bob in two tranches; two of three reviewers, Olu arbitrates.
fn a_grant(tranches: List<Tranche>) -> MilestoneDatum {
  MilestoneDatum {
    payee: fx.credential(bob),
    payee_address: fx.person(bob),
    reviewers: [alice, carol, mallory],
    reviewers_needed: 2,
    arbiter: Some(olu),
    tranches,
    deadline,
    reserve: 2 * ada,
  }
}

fn grant_address() -> Address {
  fx.at_script(fx.parts().milestone)
}

fn grant_input(index: Int, d: MilestoneDatum, lovelace: Int) -> Input {
  fx.record(index, grant_address(), assets.from_lovelace(lovelace), d)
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

fn rest_of(d: MilestoneDatum, lovelace: Int) -> Output {
  Output {
    address: grant_address(),
    value: assets.from_lovelace(lovelace),
    datum: InlineDatum(d),
    reference_script: None,
  }
}

fn release(
  d: MilestoneDatum,
  inputs: List<Input>,
  outputs: List<Output>,
  signers: List<ByteArray>,
  upper: Int,
) -> Bool {
  let tx = Transaction {
    ..transaction.placeholder,
    inputs,
    reference_inputs: fx.references(fx.control(), fx.terms()),
    outputs,
    extra_signatories: signers,
  }
    |> fx.valid(now, upper)
  milestone.spend(fx.a, Some(d), Release { evidence: #"e1" }, fx.oref(3), tx)
}

fn first_release(outputs: List<Output>, signers: List<ByteArray>) -> Bool {
  let d = a_grant([first_tranche(AtOnce), second_tranche()])
  release(d, [grant_input(3, d, 502 * ada)], outputs, signers, now + 60_000)
}

test two_reviewers_release_the_first_tranche() {
  first_release(
    [
      tagged(fx.person(bob), 300 * ada, 3),
      rest_of(a_grant([second_tranche()]), 202 * ada),
    ],
    [alice, carol],
  )
}

test the_arbiter_releases_alone() {
  first_release(
    [
      tagged(fx.person(bob), 300 * ada, 3),
      rest_of(a_grant([second_tranche()]), 202 * ada),
    ],
    [olu],
  )
}

test one_reviewer_is_not_enough() fail {
  first_release(
    [
      tagged(fx.person(bob), 300 * ada, 3),
      rest_of(a_grant([second_tranche()]), 202 * ada),
    ],
    [alice, bob],
  )
}

test a_release_cannot_pay_anyone_else() fail {
  first_release(
    [
      tagged(fx.person(mallory), 300 * ada, 3),
      rest_of(a_grant([second_tranche()]), 202 * ada),
    ],
    [alice, carol],
  )
}

test a_release_cannot_skim_the_rest() fail {
  first_release(
    [
      tagged(fx.person(bob), 300 * ada, 3),
      rest_of(a_grant([second_tranche()]), 150 * ada),
    ],
    [alice, carol],
  )
}

test a_release_cannot_rewrite_the_grant() fail {
  first_release(
    [
      tagged(fx.person(bob), 300 * ada, 3),
      rest_of(
        MilestoneDatum { ..a_grant([second_tranche()]), deadline: now },
        202 * ada,
      ),
    ],
    [alice, carol],
  )
}

test a_release_past_the_deadline_fails() fail {
  let d = a_grant([first_tranche(AtOnce), second_tranche()])
  release(
    d,
    [grant_input(3, d, 502 * ada)],
    [
      tagged(fx.person(bob), 300 * ada, 3),
      rest_of(a_grant([second_tranche()]), 202 * ada),
    ],
    [alice, carol],
    deadline + 1,
  )
}

test two_grants_cannot_share_one_payout() fail {
  let d = a_grant([first_tranche(AtOnce), second_tranche()])
  release(
    d,
    [grant_input(3, d, 502 * ada), grant_input(4, d, 502 * ada)],
    [
      tagged(fx.person(bob), 300 * ada, 3),
      rest_of(a_grant([second_tranche()]), 202 * ada),
    ],
    [alice, carol],
    now + 60_000,
  )
}

/// The first tranche released into a vesting, with `beside` spent too.
fn vested_release(beside: List<Input>) -> Bool {
  let start = now + 86_400_000
  let end = now + 30 * 86_400_000
  let d = a_grant([first_tranche(Vested { start, end }), second_tranche()])
  let schedule: Data = VestingDatum {
    beneficiary: fx.credential(bob),
    locker: Script(fx.parts().home),
    vesting: [VestedAsset { policy: "", name: "", total: 300 * ada }],
    start_time: start,
    end_time: end,
    recovery_time: end + recovery_after,
  }
  release(
    d,
    [grant_input(3, d, 502 * ada), ..beside],
    [
      Output {
        address: read.vesting_address(fx.parts()),
        value: assets.from_lovelace(300 * ada),
        datum: InlineDatum(schedule),
        reference_script: None,
      },
      rest_of(a_grant([second_tranche()]), 202 * ada),
    ],
    [alice, carol],
    now + 60_000,
  )
}

test a_vested_tranche_goes_into_a_vesting_that_recovers_home() {
  vested_release([])
}

test a_vested_release_spends_nothing_else() fail {
  vested_release(
    [
      fx.record(
        9,
        read.vesting_address(fx.parts()),
        assets.from_lovelace(400 * ada),
        Void,
      ),
    ],
  )
}

/// The last tranche: ₳200 to Bob, the ₳2 reserve home.
fn last_release(home: Int) -> Bool {
  let d = a_grant([second_tranche()])
  let state = RulesState { periods: [], paid: [] }
  let held = fx.wallet_value(1_000 * ada, 0)
  release(
    d,
    [grant_input(3, d, 202 * ada), fx.wallet_input(held, state)],
    [
      tagged(fx.person(bob), 200 * ada, 3),
      fx.wallet_output(fx.wallet_value(1_000 * ada + home, 0), state),
    ],
    [alice, carol],
    now + 60_000,
  )
}

test the_last_tranche_sends_the_reserve_home() {
  last_release(2 * ada)
}

test the_last_tranche_cannot_keep_the_reserve() fail {
  last_release(0)
}

fn return_grant(lower: Int, home: Int) -> Bool {
  let d = a_grant([first_tranche(AtOnce), second_tranche()])
  let state = RulesState { periods: [], paid: [] }
  let held = fx.wallet_value(1_000 * ada, 0)
  let tx = Transaction {
    ..transaction.placeholder,
    inputs: [grant_input(3, d, 502 * ada), fx.wallet_input(held, state)],
    reference_inputs: [
      fx.control_input(fx.control()),
      fx.settings_input(
        91,
        fx.parts().signers,
        WalletConfig { members: [alice, bob, carol], threshold: 2 },
      ),
      fx.terms_input(fx.terms()),
    ],
    outputs: [fx.wallet_output(fx.wallet_value(1_000 * ada + home, 0), state)],
  }
    |> fx.valid(lower, lower + 60_000)
  milestone.spend(fx.a, Some(d), Return, fx.oref(3), tx)
}

test anyone_returns_what_is_left_after_the_deadline() {
  return_grant(deadline + 1, 502 * ada)
}

test nothing_returns_before_the_deadline() fail {
  return_grant(deadline - 60_000, 502 * ada)
}

test a_return_cannot_keep_part_of_the_grant() fail {
  return_grant(deadline + 1, 400 * ada)
}
