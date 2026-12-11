//// Money that leaves the account on a schedule, and the paths home.
////
//// - `return_to_account(A)` is the locker of every library vesting the account
////   creates (and the beneficiary of its own locks): it approves only when
////   what leaves those vestings arrives home.
//// - `homebound(A)`: anything at this address can only go home (merchant
////   redemptions, a buyback's proceeds and refund, a rescue).
//// - `stream(A)`: a stoppable stream. The record never changes; what was
////   paid is the total minus what the UTxO still holds. Anyone pushes a
////   claim (the money can only reach the recipient), the team stops it
////   (earned pay to the recipient, the rest home), and only the recipient can
////   move it to a new address.

use aiken/collection/list
use aiken/collection/pairs
use cardano/address.{Address, Credential, Script, VerificationKey}
use cardano/assets.{Assets, PolicyId}
use cardano/certificate.{Certificate}
use cardano/transaction.{
  InlineDatum, Input, Output, OutputReference, Spend, Transaction,
}
use contracts_library/smart_wallet/types.{WalletConfig} as wallet_types
use contracts_library/vesting/types.{Cancel,
  VestingDatum, VestingRedeemer} as vesting_types
use contracts_library/withdraw_zero.{accept_registration}
use yakusoku/auth.{team_approves}
use yakusoku/fixtures.{alice, bob, carol, mallory, now} as fx
use yakusoku/read.{must}
use yakusoku/records.{Control} as control_records
use yakusoku/records.{RulesState, StreamAsset, StreamDatum}
use yakusoku/schedule.{earned}

// ------------------------------------------------------ return_to_account

/// The redeemer a spent input runs with, if it is a script input.
fn redeemer_of(self: Transaction, input: Input) -> Option<Data> {
  pairs.get_first(self.redeemers, Spend(input.output_reference))
}

/// What leaves the account's own vestings in this transaction: the account's
/// locks (claimed or recovered) and recoveries of vestings it locked.
pub fn leaving_vestings(
  self: Transaction,
  vesting: ByteArray,
  home: Credential,
) -> Assets {
  let counted = list.filter(
    self.inputs,
    fn(input) {
      if input.output.address.payment_credential == Script(vesting) {
        expect InlineDatum(raw) = input.output.datum
        expect datum: VestingDatum = raw
        let recovered = when redeemer_of(self, input) is {
          Some(r) -> {
            expect action: VestingRedeemer = r
            action == Cancel
          }
          None -> False
        }
        datum.beneficiary == home || datum.locker == home && recovered
      } else {
        False
      }
    },
  )
  let taken = list.foldl(
    counted,
    assets.zero,
    fn(i, acc) { assets.merge(acc, i.output.value) },
  )
  // Continuations of the counted vestings stay where they are.
  let kept = list.foldl(
    self.outputs,
    assets.zero,
    fn(output, acc) {
      if list.any(
        counted,
        fn(i) {
          i.output.address == output.address && i.output.datum == output.datum
        },
      ) {
        assets.merge(acc, output.value)
      } else {
        acc
      }
    },
  )
  assets.merge(taken, assets.negate(kept))
}

validator return_to_account(a: PolicyId) {
  withdraw(_redeemer: Data, account: Credential, self: Transaction) {
    let control = read.control(self, a)
    let leaving = leaving_vestings(self, control.parts.vesting, account)
    must(
      read.home_receives(
        self,
        control,
        leaving,
        [Script(control.parts.vesting)],
      ),
      @"what leaves a vesting must come home",
    )
  }

  publish(_redeemer: Data, certificate: Certificate, _self: Transaction) {
    accept_registration(certificate)
  }

  else(_) {
    fail
  }
}

// --------------------------------------------------------------- homebound

/// Everything at `credential` spent in this transaction.
fn spent_at(self: Transaction, credential: Credential) -> Assets {
  list.foldl(
    self.inputs,
    assets.zero,
    fn(input, acc) {
      if input.output.address.payment_credential == credential {
        assets.merge(acc, input.output.value)
      } else {
        acc
      }
    },
  )
}

validator homebound(a: PolicyId) {
  spend(
    _datum: Option<Data>,
    _redeemer: Data,
    own_ref: OutputReference,
    self: Transaction,
  ) {
    expect Some(own) = transaction.find_input(self.inputs, own_ref)
    let control = read.control(self, a)
    // All of this address's inputs together, so two can't share one deposit.
    let total = spent_at(self, own.output.address.payment_credential)
    must(
      read.home_receives(
        self,
        control,
        total,
        [own.output.address.payment_credential],
      ),
      @"it can only go home",
    )
  }

  else(_) {
    fail
  }
}

// ------------------------------------------------------------------ stream

pub type StreamAction {
  /// Anyone: pay what has been earned so far to the recipient.
  Claim
  /// The team: pay what has been earned to the recipient, the rest home.
  Stop
  /// The recipient: point the stream at a new address.
  Move { recipient: Credential, recipient_address: Address }
}

/// What the stream still holds of each asset, and what is due at `time`.
fn due_at(datum: StreamDatum, value: Assets, time: Int) -> Assets {
  list.foldl(
    datum.assets,
    assets.zero,
    fn(item, acc) {
      let held = read.amount(value, item.asset)
      let remaining = if item.asset.policy == "" {
        held - datum.reserve
      } else {
        held
      }
      let paid = item.total - remaining
      let due = earned(item.total, datum.start, datum.end, datum.cliff, time) - paid
      if due > 0 {
        assets.add(acc, item.asset.policy, item.asset.name, due)
      } else {
        acc
      }
    },
  )
}

/// One output to the recipient's address, tagged with the stream it pays
/// (so two streams in one transaction can't share a payout), holding `due`.
fn paid_out(
  self: Transaction,
  datum: StreamDatum,
  own_ref: OutputReference,
  due: Assets,
) -> Bool {
  let tag: Data = own_ref
  list.any(
    self.outputs,
    fn(output) {
      output.address == datum.recipient_address && output.datum == InlineDatum(
        tag,
      ) && read.covers(output.value, due, 0)
    },
  )
}

fn authorized(credential: Credential, self: Transaction) -> Bool {
  when credential is {
    VerificationKey(key) -> list.has(self.extra_signatories, key)
    Script(_) -> pairs.has_key(self.withdrawals, credential)
  }
}

/// The first input at this stream address. In a stop of several streams it
/// alone checks the team's approval and that everything the stops don't pay
/// goes home, once for the whole batch. That is sound because a claim and a
/// move must each be the only stream in their transaction, so every stream in
/// a batch, the leader included, is stopping.
fn leader(self: Transaction, address: Address) -> OutputReference {
  expect Some(first) = list.find(
    self.inputs,
    fn(input) {
      input.output.address.payment_credential == address.payment_credential
    },
  )
  first.output_reference
}

/// Inputs at this stream address in the transaction.
fn stream_inputs(self: Transaction, address: Address) -> List<Input> {
  list.filter(
    self.inputs,
    fn(input) {
      input.output.address.payment_credential == address.payment_credential
    },
  )
}

validator stream(a: PolicyId) {
  spend(
    datum: Option<StreamDatum>,
    redeemer: StreamAction,
    own_ref: OutputReference,
    self: Transaction,
  ) {
    expect Some(d) = datum
    expect Some(own) = transaction.find_input(self.inputs, own_ref)
    let address = own.output.address
    when redeemer is {
      Claim -> {
        let now = read.lower(self)
        let finished = now >= d.end
        // The last claim pays out everything the stream still holds (its
        // reserve and anything sent to it), so nothing is left unguarded.
        let due = if finished {
          own.output.value
        } else {
          due_at(d, own.output.value, now)
        }
        let continues = finished || list.any(
          self.outputs,
          fn(output) {
            output.address == address && output.datum == own.output.datum && read.covers(
              output.value,
              assets.merge(own.output.value, assets.negate(due)),
              0,
            )
          },
        )
        and {
          // One stream per claim keeps continuations unshared.
          must(
            list.length(stream_inputs(self, address)) == 1,
            @"one stream per claim",
          ),
          must(!assets.is_zero(due), @"nothing due yet"),
          must(paid_out(self, d, own_ref, due), @"the recipient must be paid"),
          must(continues, @"the rest must stay in the stream"),
        }
      }
      Stop -> {
        // Earned pay is judged at the upper bound: the recipient is paid at
        // least up to the moment the stop can land.
        let now = read.upper(self)
        let due = due_at(d, own.output.value, now)
        let pays = must(
          assets.is_zero(due) || paid_out(self, d, own_ref, due),
          @"earned pay must reach the recipient",
        )
        if leader(self, address) != own_ref {
          pays
        } else {
          let control = read.control(self, a)
          // Everything the stops in this transaction don't pay goes home.
          let home = list.foldl(
            stream_inputs(self, address),
            assets.zero,
            fn(input, acc) {
              expect InlineDatum(raw) = input.output.datum
              expect other: StreamDatum = raw
              assets.merge(
                acc,
                assets.merge(
                  input.output.value,
                  assets.negate(due_at(other, input.output.value, now)),
                ),
              )
            },
          )
          and {
            must(team_approves(self, a), @"only the team stops a stream"),
            pays,
            must(
              read.home_receives(
                self,
                control,
                home,
                [address.payment_credential],
              ),
              @"the rest must go home",
            ),
          }
        }
      }
      Move { recipient, recipient_address } -> {
        let moved: Data = StreamDatum { ..d, recipient, recipient_address }
        let continues = list.any(
          self.outputs,
          fn(output) {
            output.address == address && output.datum == InlineDatum(moved) && assets.match(
              own.output.value,
              output.value,
              <=,
            )
          },
        )
        and {
          must(authorized(d.recipient, self), @"only the recipient moves it"),
          must(
            recipient_address.payment_credential == recipient,
            @"payouts go to the recipient's own address",
          ),
          must(
            list.length(stream_inputs(self, address)) == 1,
            @"one stream per move",
          ),
          must(continues, @"the stream continues unchanged"),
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

const length = 1_200_000

fn a_stream() -> StreamDatum {
  StreamDatum {
    recipient: fx.credential(bob),
    recipient_address: fx.person(bob),
    assets: [StreamAsset { asset: fx.ada_, total: 1_200 * ada }],
    start: now,
    end: now + length,
    cliff: now,
    reserve: 2 * ada,
  }
}

fn stream_address() -> Address {
  fx.at_script(fx.parts().stream)
}

/// The stream with `paid` already paid out.
fn stream_input(index: Int, paid: Int) -> Input {
  fx.record(
    index,
    stream_address(),
    assets.from_lovelace(1_202 * ada - paid),
    a_stream(),
  )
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

fn continuation(lovelace: Int) -> Output {
  Output {
    address: stream_address(),
    value: assets.from_lovelace(lovelace),
    datum: InlineDatum(a_stream()),
    reference_script: None,
  }
}

/// Half way through: ₳600 earned, ₳100 already claimed, ₳500 due.
fn claim_at_half(outputs: List<Output>, inputs: List<Input>) -> Bool {
  let tx = Transaction { ..transaction.placeholder, inputs, outputs }
    |> fx.valid(now + length / 2, now + length / 2 + 1_000)
  stream.spend(fx.a, Some(a_stream()), Claim, fx.oref(3), tx)
}

test anyone_pushes_a_claim_to_the_recipient() {
  claim_at_half(
    [tagged(fx.person(bob), 500 * ada, 3), continuation(602 * ada)],
    [stream_input(3, 100 * ada)],
  )
}

test a_claim_cannot_take_more_than_was_earned() fail {
  claim_at_half(
    [tagged(fx.person(bob), 600 * ada, 3), continuation(502 * ada)],
    [stream_input(3, 100 * ada)],
  )
}

test a_claim_cannot_pay_anyone_else() fail {
  claim_at_half(
    [tagged(fx.person(mallory), 500 * ada, 3), continuation(602 * ada)],
    [stream_input(3, 100 * ada)],
  )
}

test a_claim_cannot_rewrite_the_record() fail {
  let rewritten: Data = StreamDatum { ..a_stream(), end: now + length / 2 }
  claim_at_half(
    [
      tagged(fx.person(bob), 500 * ada, 3),
      Output { ..continuation(602 * ada), datum: InlineDatum(rewritten) },
    ],
    [stream_input(3, 100 * ada)],
  )
}

test two_streams_cannot_share_one_payout() fail {
  // Two identical streams, one payout and one continuation: the second
  // stream's money would be free for the taking.
  claim_at_half(
    [tagged(fx.person(bob), 500 * ada, 3), continuation(602 * ada)],
    [stream_input(3, 100 * ada), stream_input(4, 100 * ada)],
  )
}

/// A stop at the half-way mark: ₳500 due to Bob, the rest (₳602) home.
fn stop(signers: List<ByteArray>, to_bob: Int, home: Int) -> Bool {
  stop_tx(
    signers,
    [stream_input(3, 100 * ada)],
    [tagged(fx.person(bob), to_bob, 3)],
    home,
  )
    |> stream.spend(fx.a, Some(a_stream()), Stop, fx.oref(3), _)
}

fn stop_tx(
  signers: List<ByteArray>,
  streams: List<Input>,
  payouts: List<Output>,
  home: Int,
) -> Transaction {
  let held = fx.wallet_value(1_000 * ada, 0)
  let state = RulesState { periods: [], paid: [] }
  Transaction {
    ..transaction.placeholder,
    inputs: list.concat(streams, [fx.wallet_input(held, state)]),
    reference_inputs: [
      fx.control_input(fx.control()),
      fx.settings_input(
        91,
        fx.parts().signers,
        WalletConfig { members: [alice, bob, carol], threshold: 2 },
      ),
      fx.terms_input(fx.terms()),
    ],
    outputs: list.concat(
      payouts,
      [fx.wallet_output(fx.wallet_value(1_000 * ada + home, 0), state)],
    ),
    extra_signatories: signers,
  }
    |> fx.valid(now + length / 2 - 1_000, now + length / 2)
}

/// Two streams stopped together: each pays Bob ₳500, ₳1,204 goes home.
fn stop_two(home: Int, which: Int) -> Bool {
  stop_tx(
    [alice, carol],
    [stream_input(3, 100 * ada), stream_input(4, 100 * ada)],
    [tagged(fx.person(bob), 500 * ada, 3), tagged(fx.person(bob), 500 * ada, 4)],
    home,
  )
    |> stream.spend(fx.a, Some(a_stream()), Stop, fx.oref(which), _)
}

test the_team_stops_two_streams_in_one_transaction() {
  stop_two(1_204 * ada, 3) && stop_two(1_204 * ada, 4)
}

test the_first_stream_sends_the_whole_batch_home() fail {
  // The second stream's rest kept back: the leader refuses the batch.
  stop_two(602 * ada, 3)
}

test the_team_stops_a_stream_paying_what_was_earned() {
  stop([alice, carol], 500 * ada, 602 * ada)
}

test a_stop_needs_the_team() fail {
  stop([alice], 500 * ada, 602 * ada)
}

test a_stop_cannot_short_the_recipient() fail {
  stop([alice, carol], 400 * ada, 702 * ada)
}

test a_stop_cannot_keep_the_rest_from_home() fail {
  stop([alice, carol], 500 * ada, 300 * ada)
}

fn move_tx(signers: List<ByteArray>) -> Bool {
  let moved: Data = StreamDatum {
    ..a_stream(),
    recipient: fx.credential(carol),
    recipient_address: fx.person(carol),
  }
  let tx = Transaction {
    ..transaction.placeholder,
    inputs: [stream_input(3, 0)],
    outputs: [Output { ..continuation(1_202 * ada), datum: InlineDatum(moved) }],
    extra_signatories: signers,
  }
    |> fx.valid(now, now + 1_000)
  stream.spend(
    fx.a,
    Some(a_stream()),
    Move {
      recipient: fx.credential(carol),
      recipient_address: fx.person(carol),
    },
    fx.oref(3),
    tx,
  )
}

test a_move_pays_only_the_recipients_own_address() fail {
  let tx = Transaction {
    ..transaction.placeholder,
    inputs: [stream_input(3, 0)],
    outputs: [
      Output {
        ..continuation(1_202 * ada),
        datum: InlineDatum(
          StreamDatum {
            ..a_stream(),
            recipient: fx.credential(carol),
            recipient_address: fx.person(mallory),
          },
        ),
      },
    ],
    extra_signatories: [bob],
  }
    |> fx.valid(now, now + 1_000)
  stream.spend(
    fx.a,
    Some(a_stream()),
    Move {
      recipient: fx.credential(carol),
      recipient_address: fx.person(mallory),
    },
    fx.oref(3),
    tx,
  )
}

/// After the end: ₳1,200 earned, ₳100 claimed, ₳1,102 held with the reserve.
fn last_claim(to_bob: Int) -> Bool {
  let tx = Transaction {
    ..transaction.placeholder,
    inputs: [stream_input(3, 100 * ada)],
    outputs: [tagged(fx.person(bob), to_bob, 3)],
  }
    |> fx.valid(now + length, now + length + 1_000)
  stream.spend(fx.a, Some(a_stream()), Claim, fx.oref(3), tx)
}

test the_last_claim_pays_out_the_reserve_too() {
  last_claim(1_102 * ada)
}

test the_last_claim_cannot_leave_the_reserve_to_the_submitter() fail {
  last_claim(1_100 * ada)
}

test the_recipient_moves_their_stream() {
  move_tx([bob])
}

test nobody_else_moves_a_stream() fail {
  move_tx([alice, carol])
}

// return_to_account and homebound

const home = #"40000000000000000000000000000000000000000000000000000001"

fn own_lock(beneficiary: Credential) -> Input {
  fx.record(
    6,
    fx.at_script(fx.parts().vesting),
    assets.from_lovelace(300 * ada),
    VestingDatum {
      beneficiary,
      locker: Script(home),
      vesting: [],
      start_time: now - 10,
      end_time: now - 5,
      recovery_time: now - 1,
    },
  )
}

fn unlock(lock: Input, home_gets: Int) -> Bool {
  let held = fx.wallet_value(1_000 * ada, 0)
  let state = RulesState { periods: [], paid: [] }
  let tx = Transaction {
    ..transaction.placeholder,
    inputs: [lock, fx.wallet_input(held, state)],
    reference_inputs: fx.references(fx.control(), fx.terms()),
    outputs: [
      fx.wallet_output(fx.wallet_value(1_000 * ada + home_gets, 0), state),
    ],
    fee: 300_000,
  }
    |> fx.valid(now, now + 1_000)
  return_to_account.withdraw(fx.a, Void, Script(home), tx)
}

test the_accounts_own_lock_unlocks_home() {
  unlock(own_lock(Script(home)), 300 * ada - 300_000)
}

test an_unlocked_lock_cannot_go_elsewhere() fail {
  unlock(own_lock(Script(home)), 0)
}

test home_goes_to_the_return_address_once_closed() {
  let lock = own_lock(Script(home))
  let closed = Control { ..fx.control(), closed: True }
  let tx = Transaction {
    ..transaction.placeholder,
    inputs: [lock],
    reference_inputs: fx.references(closed, fx.terms()),
    outputs: [
      fx.pay(fx.person(alice), assets.from_lovelace(300 * ada - 300_000)),
    ],
    fee: 300_000,
  }
    |> fx.valid(now, now + 1_000)
  return_to_account.withdraw(fx.a, Void, Script(home), tx)
}

fn redeem_escrow(deposit: Int, fee: Int) -> Bool {
  redeem_escrow_with(deposit, fee, [], [])
}

/// The escrow's two outputs going home, with `beside` spent too and
/// `rewards` withdrawn from the account's stake credential.
fn redeem_escrow_with(
  deposit: Int,
  fee: Int,
  beside: List<Input>,
  rewards: Pairs<Credential, Int>,
) -> Bool {
  let escrow = #"4b000000000000000000000000000000000000000000000000000001"
  let state = RulesState { periods: [], paid: [] }
  let held = fx.wallet_value(1_000 * ada, 0)
  let tx = Transaction {
    ..transaction.placeholder,
    inputs: [
      fx.record(8, fx.at_script(escrow), assets.from_lovelace(40 * ada), Void),
      fx.record(9, fx.at_script(escrow), assets.from_lovelace(60 * ada), Void),
      fx.wallet_input(held, state),
      ..beside
    ],
    withdrawals: rewards,
    reference_inputs: fx.references(fx.control(), fx.terms()),
    outputs: [
      fx.wallet_output(fx.wallet_value(1_000 * ada + deposit, 0), state),
    ],
    fee,
  }
  homebound.spend(fx.a, None, Void, fx.oref(8), tx)
}

test the_escrow_empties_into_the_wallet() {
  redeem_escrow(100 * ada - 200_000, 200_000)
}

test two_escrow_outputs_cannot_share_one_deposit() fail {
  // Only the first output's ₳40 arrives; the second's ₳60 would leak.
  redeem_escrow(40 * ada, 200_000)
}

test a_return_home_spends_no_other_scripts_input() fail {
  // A stream spent beside the escrow could count the same deposit twice.
  redeem_escrow_with(100 * ada - 200_000, 200_000, [stream_input(3, 0)], [])
}

test rewards_withdrawn_beside_a_return_come_home_too() fail {
  redeem_escrow_with(
    100 * ada - 200_000,
    200_000,
    [],
    [Pair(Script(fx.parts().stake), 5 * ada)],
  )
}

test a_submitter_cannot_eat_what_goes_home_in_fees() fail {
  redeem_escrow(90 * ada, 10 * ada)
}
