//// The account in Community mode: the holders vote with the library DAO, and
//// a won vote does exactly what the proposal said, nothing else.
////
//// - `proposal_payload(A, proposals, dao_reject)` attaches a payload (what
////   the proposal will do) to a proposal as it is created: one payload NFT
////   named like the proposal's NFT, at this script's address, with options
////   "yes" (`dao_execute`, from the account's terms) and "no" (`dao_reject`).
////   The payload never changes; it burns when the proposal ends, however it
////   ends, and its deposit goes back to the proposer.
//// - `dao_execute(A, proposals, payloads)` is the "yes" effect: it runs only
////   when the library's tally named it the winner, and checks the
////   transaction does the payload and nothing more: the listed payouts, the
////   listed settings changes, the listed mints and certificates, spending
////   only the account's wallet and what the payload lists. Its withdrawal is
////   what the account's rules and `team_auth` look for in Community mode.
//// - `dao_reject(proposals)` is the "no" effect: a winning "no" can always
////   end its proposal.

use aiken/collection/dict
use aiken/collection/list
use aiken/collection/pairs
use aiken/crypto.{ScriptHash}
use aiken/option
use cardano/address.{Address, Credential, Script}
use cardano/assets.{AssetName, Assets, PolicyId}
use cardano/certificate.{
  AlwaysAbstain, Certificate, DelegateCredential, DelegateVote,
}
use cardano/transaction.{
  Datum, InlineDatum, Input, NoDatum, Output, OutputReference, Spend,
  Transaction,
}
use contracts_library/dao/proposal/effect.{am_i_the_winner}
use contracts_library/dao/types.{
  Draft, EndProposal, ProposalDatum, ProposalThresholds, ProposalTimingConfig,
  Tally,
} as dao_types
use contracts_library/settings/types.{SettingsDatum} as settings_types
use contracts_library/smart_wallet/types.{WalletConfig} as wallet_types
use contracts_library/withdraw_zero.{accept_registration}
use yakusoku/fixtures.{alice, bob, carol, mallory, ngozi, now} as fx
use yakusoku/read.{must}
use yakusoku/records.{
  Community, Control, Parts, RulesState, Terms, control_token, max_home_fee,
  settings_token,
}

/// A quantity of one asset (ada is the empty policy and name). Lists of these
/// are sorted by policy, then name, as the ledger sorts a value.
pub type Amount {
  policy: PolicyId,
  name: AssetName,
  quantity: Int,
}

/// One payout: its address, its exact value, its datum.
pub type Pay {
  address: Address,
  value: List<Amount>,
  datum: Datum,
}

/// What a proposal does if it wins.
pub type Payload {
  /// What leaves the account, output by output.
  pays: List<Pay>,
  /// Other inputs it spends (a stream it stops, a lock it opens).
  spends: List<OutputReference>,
  /// The settings records it changes: the record's policy, its next value.
  settings: Pairs<PolicyId, Data>,
  /// The control record after, if it changes it.
  control: Option<Control>,
  /// What it mints or burns, sorted by policy then name.
  mints: List<Amount>,
  /// The certificates it publishes (a new delegation).
  certificates: List<Certificate>,
  /// Who gets the payload's deposit back when the proposal ends.
  refund: Address,
}

pub type PayloadAction {
  Attach
  Detach
}

/// The single proposal input of a transaction and its NFT's name.
fn the_proposal(self: Transaction, proposals: PolicyId) -> (Input, AssetName) {
  expect [proposal] = list.filter(
    self.inputs,
    fn(input) {
      input.output.address.payment_credential == Script(proposals) && assets.has_any_nft(
        input.output.value,
        proposals,
      )
    },
  )
  expect [Pair(id, 1)] = dict.to_pairs(
    assets.tokens(proposal.output.value, proposals),
  )
  (proposal, id)
}

validator proposal_payload(
  a: PolicyId,
  proposals: PolicyId,
  dao_reject: ScriptHash,
) {
  mint(redeemer: PayloadAction, policy: PolicyId, self: Transaction) {
    let minted = dict.to_pairs(assets.tokens(self.mint, policy))
    when redeemer is {
      Attach -> {
        let control = read.control(self, a)
        let terms = read.terms(self, control.parts)
        expect Community { dao_execute } = terms.mode
        // The proposal being created in this transaction.
        expect [Pair(id, 1)] = dict.to_pairs(
          assets.tokens(self.mint, proposals),
        )
        expect [proposal_output] = list.filter(
          self.outputs,
          fn(output) { assets.quantity_of(output.value, proposals, id) == 1 },
        )
        expect InlineDatum(raw_proposal) = proposal_output.datum
        expect proposal: ProposalDatum = raw_proposal
        expect [payload_output] = list.filter(
          self.outputs,
          fn(output) { assets.quantity_of(output.value, policy, id) == 1 },
        )
        expect InlineDatum(raw_payload) = payload_output.datum
        expect _: Payload = raw_payload
        and {
          must(minted == [Pair(id, 1)], @"one payload, named like its proposal"),
          must(
            proposal.results == [dao_execute, dao_reject],
            @"the options must be yes (execute) and no (reject)",
          ),
          must(
            payload_output.address.payment_credential == Script(policy),
            @"the payload sits at its own address",
          ),
          must(payload_output.reference_script == None, @"no reference script"),
        }
      }
      Detach -> list.all(minted, fn(pair) { pair.2nd < 0 })
    }
  }

  spend(
    datum: Option<Payload>,
    _redeemer: Data,
    own_ref: OutputReference,
    self: Transaction,
  ) {
    expect Some(payload) = datum
    expect Some(own) = transaction.find_input(self.inputs, own_ref)
    expect Script(policy) = own.output.address.payment_credential
    expect [Pair(id, 1)] = dict.to_pairs(
      assets.tokens(own.output.value, policy),
    )
    // The deposit, and anything else it held, back to the proposer in an
    // output tagged with this payload, so two payloads closing together
    // can't share one refund.
    let tag: Data = own_ref
    let refunded = list.any(
      self.outputs,
      fn(output) {
        output.address == payload.refund && output.datum == InlineDatum(tag) && read.covers(
          output.value,
          assets.add(own.output.value, policy, id, -1),
          0,
        )
      },
    )
    and {
      must(
        assets.quantity_of(self.mint, proposals, id) == -1,
        @"a payload leaves only when its proposal ends",
      ),
      must(
        assets.quantity_of(self.mint, policy, id) == -1,
        @"the payload burns",
      ),
      must(refunded, @"the deposit goes back to the proposer"),
    }
  }

  else(_) {
    fail
  }
}

/// A value as a list of amounts, in the ledger's order.
pub fn amounts(value: Assets) -> List<Amount> {
  list.map(
    assets.flatten(value),
    fn(entry) {
      let (policy, name, quantity) = entry
      Amount { policy, name, quantity }
    },
  )
}

/// Is this output exactly the payout?
fn is_pay(output: Output, pay: Pay) -> Bool {
  and {
    output.address == pay.address,
    output.datum == pay.datum,
    output.reference_script == None,
    amounts(output.value) == pay.value,
  }
}

/// Every payout is its own output in the transaction (two equal payouts need
/// two outputs), and the wallet loses no more than the payouts and the fee.
fn pays_exactly(self: Transaction, parts: Parts, payload: Payload) -> Bool {
  let matched = list.foldl(
    payload.pays,
    Some(self.outputs),
    fn(pay, remaining) {
      when remaining is {
        Some(outputs) ->
          when list.find(outputs, fn(output) { is_pay(output, pay) }) is {
            Some(output) -> Some(list.delete(outputs, output))
            None -> None
          }
        None -> None
      }
    },
  )
  let fee = if self.fee < max_home_fee {
    self.fee
  } else {
    max_home_fee
  }
  let budget = list.foldl(
    payload.pays,
    assets.from_lovelace(fee),
    fn(pay, acc) {
      list.foldl(
        pay.value,
        acc,
        fn(amount, acc) {
          assets.add(acc, amount.policy, amount.name, amount.quantity)
        },
      )
    },
  )
  let within_budget = when
    (read.wallet_input(self, parts), read.wallet_output(self, parts))
  is {
    (Some(before), Some(after)) -> {
      let lost = assets.merge(before.value, assets.negate(after.value))
      list.all(
        assets.flatten(lost),
        fn(entry) {
          let (policy, name, quantity) = entry
          quantity <= 0 || quantity <= assets.quantity_of(budget, policy, name)
        },
      )
    }
    (None, None) -> True
    _ -> False
  }
  option.is_some(matched) && within_budget
}

/// Each listed settings change is proposed exactly as voted.
fn settings_as_voted(self: Transaction, payload: Payload) -> Bool {
  list.all(
    payload.settings,
    fn(change) {
      let Pair(policy, next) = change
      list.any(
        self.outputs,
        fn(output) {
          if assets.quantity_of(output.value, policy, settings_token) == 1 {
            expect InlineDatum(raw) = output.datum
            expect record: SettingsDatum = raw
            record.next == Some(next)
          } else {
            False
          }
        },
      )
    },
  )
}

/// The control record, if the payload changes it, ends up exactly as voted.
fn control_as_voted(self: Transaction, a: PolicyId, payload: Payload) -> Bool {
  when payload.control is {
    None -> True
    Some(voted) -> {
      let expected: Data = voted
      list.any(
        self.outputs,
        fn(output) {
          assets.quantity_of(output.value, a, control_token) == 1 && output.datum == InlineDatum(
            expected,
          )
        },
      )
    }
  }
}

validator dao_execute(a: PolicyId, proposals: PolicyId, payloads: PolicyId) {
  withdraw(_redeemer: Data, own: Credential, self: Transaction) {
    expect Script(own_hash) = own
    let control = read.control(self, a)
    let parts = control.parts
    let (proposal, id) = the_proposal(self, proposals)
    expect Some(payload_input) = list.find(
      self.inputs,
      fn(input) { assets.quantity_of(input.output.value, payloads, id) == 1 },
    )
    expect InlineDatum(raw) = payload_input.output.datum
    expect payload: Payload = raw
    let listed = fn(input: Input) {
      let credential = input.output.address.payment_credential
      or {
        credential == Script(parts.wallet),
        input.output_reference == proposal.output_reference,
        input.output_reference == payload_input.output_reference,
        list.has(payload.spends, input.output_reference),
        credential == Script(a) && option.is_some(payload.control),
        credential == Script(parts.signers) && pairs.has_key(
          payload.settings,
          parts.signers,
        ),
        credential == Script(parts.terms) && pairs.has_key(
          payload.settings,
          parts.terms,
        ),
      }
    }
    let mints = list.filter_map(
      assets.flatten(self.mint),
      fn(entry) {
        let (policy, name, quantity) = entry
        if policy == proposals || policy == payloads {
          None
        } else {
          Some(Amount { policy, name, quantity })
        }
      },
    )
    and {
      must(
        am_i_the_winner(proposals, own_hash, self),
        @"the vote did not choose this",
      ),
      must(
        assets.quantity_of(self.mint, payloads, id) == -1,
        @"the payload must burn (no second execution)",
      ),
      must(
        list.all(self.inputs, listed),
        @"spends something the vote did not approve",
      ),
      must(
        pays_exactly(self, parts, payload),
        @"pays something the vote did not approve",
      ),
      must(
        settings_as_voted(self, payload),
        @"changes a setting the vote did not approve",
      ),
      must(
        control_as_voted(self, a, payload),
        @"changes the account the vote did not approve",
      ),
      must(mints == payload.mints, @"mints what the vote did not approve"),
      must(
        self.certificates == payload.certificates,
        @"publishes what the vote did not approve",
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

validator dao_reject(proposals: PolicyId) {
  withdraw(_redeemer: Data, own: Credential, self: Transaction) {
    expect Script(own_hash) = own
    must(am_i_the_winner(proposals, own_hash, self), @"the vote did not say no")
  }

  publish(_redeemer: Data, certificate: Certificate, _self: Transaction) {
    accept_registration(certificate)
  }

  else(_) {
    fail
  }
}

// ------------------------------------------------------------------ tests

const ada = 1_000_000

const proposals = #"d0000000000000000000000000000000000000000000000000000001"

const payloads = #"d1000000000000000000000000000000000000000000000000000001"

const execute = #"d2000000000000000000000000000000000000000000000000000001"

const reject = #"d3000000000000000000000000000000000000000000000000000001"

const id = #"1d00000000000000000000000000000000000000000000000000000000000001"

fn community() -> Terms {
  Terms { ..fx.terms(), mode: Community { dao_execute: execute } }
}

fn proposal(status: dao_types.ProposalStatus, results: List<ScriptHash>) -> Data {
  let datum: Data = ProposalDatum {
    thresholds: ProposalThresholds {
      create: 1,
      cosign: 1,
      accept: 1,
      vote: 1,
      execute: 1,
    },
    timing_config: ProposalTimingConfig {
      draft_length: 1,
      voting_length: 1,
      tally_length: 1,
    },
    start_time: 0,
    status,
    results,
  }
  datum
}

fn proposal_input() -> Input {
  fx.record(
    20,
    Address { payment_credential: Script(proposals), stake_credential: None },
    assets.from_lovelace(2 * ada) |> assets.add(proposals, id, 1),
    proposal(Tally { votes: [10, 3] }, [execute, reject]),
  )
}

/// Pay Ngozi ₳300.
fn to_ngozi() -> Payload {
  Payload {
    pays: [
      Pay {
        address: fx.person(ngozi),
        value: [Amount { policy: "", name: "", quantity: 300 * ada }],
        datum: NoDatum,
      },
    ],
    spends: [],
    settings: [],
    control: None,
    mints: [],
    certificates: [],
    refund: fx.person(bob),
  }
}

fn payload_input(payload: Payload) -> Input {
  fx.record(
    21,
    Address { payment_credential: Script(payloads), stake_credential: None },
    assets.from_lovelace(2 * ada) |> assets.add(payloads, id, 1),
    payload,
  )
}

fn ended(winner: ScriptHash) -> Pairs<transaction.ScriptPurpose, Data> {
  let end: Data = EndProposal { winner: Some(winner) }
  [Pair(Spend(fx.oref(20)), end)]
}

fn burns() -> Assets {
  assets.from_asset(proposals, id, -1) |> assets.add(payloads, id, -1)
}

/// The execution of "pay Ngozi ₳300" from a ₳1,000 wallet.
fn execution(
  winner: ScriptHash,
  extra_inputs: List<Input>,
  outputs: List<Output>,
  mint: Assets,
  certificates: List<Certificate>,
) -> Bool {
  let state = RulesState { periods: [], paid: [] }
  let tx = Transaction {
    ..transaction.placeholder,
    inputs: [
      fx.wallet_input(fx.wallet_value(1_000 * ada, 0), state),
      proposal_input(),
      payload_input(to_ngozi()),
      ..extra_inputs
    ],
    reference_inputs: fx.references(fx.control(), community()),
    outputs,
    mint,
    redeemers: ended(winner),
    certificates,
    fee: 200_000,
    withdrawals: [Pair(Script(execute), 0)],
  }
    |> fx.valid(now, now + 1_000)
  dao_execute.withdraw(fx.a, proposals, payloads, Void, Script(execute), tx)
}

fn wallet_after(lovelace: Int) -> Output {
  fx.wallet_output(
    fx.wallet_value(lovelace, 0),
    RulesState { periods: [], paid: [] },
  )
}

fn usual_outputs() -> List<Output> {
  [
    fx.pay(fx.person(ngozi), assets.from_lovelace(300 * ada)),
    wallet_after(700 * ada - 200_000),
    fx.pay(fx.person(bob), assets.from_lovelace(2 * ada)),
  ]
}

test a_won_vote_pays_what_it_said() {
  execution(execute, [], usual_outputs(), burns(), [])
}

test a_lost_vote_executes_nothing() fail {
  execution(reject, [], usual_outputs(), burns(), [])
}

test an_execution_cannot_pay_more() fail {
  execution(
    execute,
    [],
    [
      fx.pay(fx.person(ngozi), assets.from_lovelace(300 * ada)),
      fx.pay(fx.person(mallory), assets.from_lovelace(50 * ada)),
      wallet_after(650 * ada - 200_000),
    ],
    burns(),
    [],
  )
}

test an_execution_cannot_pay_someone_else() fail {
  execution(
    execute,
    [],
    [
      fx.pay(fx.person(mallory), assets.from_lovelace(300 * ada)),
      wallet_after(700 * ada - 200_000),
    ],
    burns(),
    [],
  )
}

test an_execution_cannot_stop_a_stream_on_the_side() fail {
  let stream = fx.record(
    30,
    fx.at_script(fx.parts().stream),
    assets.from_lovelace(100 * ada),
    Void,
  )
  execution(execute, [stream], usual_outputs(), burns(), [])
}

test a_vote_executes_once() fail {
  // The payload does not burn, so the same vote could run again.
  execution(
    execute,
    [],
    usual_outputs(),
    assets.from_asset(proposals, id, -1),
    [],
  )
}

test an_execution_cannot_mint_on_the_side() fail {
  execution(
    execute,
    [],
    usual_outputs(),
    burns() |> assets.add(mallory, "x", 1),
    [],
  )
}

test an_execution_cannot_redelegate_on_the_side() fail {
  execution(
    execute,
    [],
    usual_outputs(),
    burns(),
    [
      DelegateCredential {
        credential: Script(fx.parts().stake),
        delegate: DelegateVote { delegate_representative: AlwaysAbstain },
      },
    ],
  )
}

/// A vote to make Carol a signer (2 of 3 becomes 2 of 3 with Carol for Bob).
fn signers_change(proposed: List<ByteArray>) -> Bool {
  let voted: Data = WalletConfig {
    members: [alice, carol, ngozi],
    threshold: 2,
  }
  let proposed_config: Data = WalletConfig { members: proposed, threshold: 2 }
  let payload = Payload {
    ..to_ngozi(),
    pays: [],
    settings: [Pair(fx.parts().signers, voted)],
  }
  let current: Data = WalletConfig {
    members: [alice, bob, carol],
    threshold: 1,
  }
  let tx = Transaction {
    ..transaction.placeholder,
    inputs: [proposal_input(), payload_input(payload), fx.signers_input()],
    reference_inputs: fx.references(fx.control(), community()),
    outputs: [
      Output {
        address: Address {
          payment_credential: Script(fx.parts().signers),
          stake_credential: None,
        },
        value: assets.from_lovelace(2 * ada)
          |> assets.add(fx.parts().signers, settings_token, 1),
        datum: InlineDatum(
          SettingsDatum {
            current,
            next: Some(proposed_config),
            next_apply: Some(now + 7 * 86_400_000),
          },
        ),
        reference_script: None,
      },
      fx.pay(fx.person(bob), assets.from_lovelace(2 * ada)),
    ],
    mint: burns(),
    redeemers: ended(execute),
    fee: 200_000,
  }
    |> fx.valid(now, now + 1_000)
  dao_execute.withdraw(fx.a, proposals, payloads, Void, Script(execute), tx)
}

test a_vote_changes_the_signers_as_voted() {
  signers_change([alice, carol, ngozi])
}

test a_vote_cannot_change_the_signers_otherwise() fail {
  signers_change([alice, carol, mallory])
}

fn attach(results: List<ScriptHash>, minted_proposal: Bool) -> Bool {
  let mint = if minted_proposal {
    assets.from_asset(proposals, id, 1) |> assets.add(payloads, id, 1)
  } else {
    assets.from_asset(payloads, id, 1)
  }
  let tx = Transaction {
    ..transaction.placeholder,
    reference_inputs: fx.references(fx.control(), community()),
    outputs: [
      Output {
        address: Address {
          payment_credential: Script(proposals),
          stake_credential: None,
        },
        value: assets.from_lovelace(2 * ada) |> assets.add(proposals, id, 1),
        datum: InlineDatum(proposal(Draft { cosigning_stake: 5 }, results)),
        reference_script: None,
      },
      Output {
        address: Address {
          payment_credential: Script(payloads),
          stake_credential: None,
        },
        value: assets.from_lovelace(2 * ada) |> assets.add(payloads, id, 1),
        datum: InlineDatum(to_ngozi()),
        reference_script: None,
      },
    ],
    mint,
  }
    |> fx.valid(now, now + 1_000)
  proposal_payload.mint(fx.a, proposals, reject, Attach, payloads, tx)
}

test a_payload_attaches_to_a_new_proposal() {
  attach([execute, reject], True)
}

test a_proposal_whose_no_cannot_end_is_refused() fail {
  // "No" pointing at a script that never runs would strand the proposal.
  attach([execute, mallory], True)
}

test a_payload_cannot_attach_to_an_old_proposal() fail {
  attach([execute, reject], False)
}

fn leave(mint: Assets) -> Bool {
  leave_with(mint, refund(True))
}

/// The proposer's refund of the payload's ₳2, tagged with it or not.
fn refund(tagged: Bool) -> Output {
  let tag: Data = fx.oref(21)
  Output {
    ..fx.pay(fx.person(bob), assets.from_lovelace(2 * ada)),
    datum: if tagged {
      InlineDatum(tag)
    } else {
      NoDatum
    },
  }
}

fn leave_with(mint: Assets, back: Output) -> Bool {
  let tx = Transaction {
    ..transaction.placeholder,
    inputs: [proposal_input(), payload_input(to_ngozi())],
    outputs: [back],
    mint,
  }
  proposal_payload.spend(
    fx.a,
    proposals,
    reject,
    Some(to_ngozi()),
    Void,
    fx.oref(21),
    tx,
  )
}

test a_payload_refunds_when_its_proposal_ends() {
  leave(burns())
}

test a_refund_must_name_its_payload() fail {
  // Untagged, one refund could stand for two payloads closing together.
  leave_with(burns(), refund(False))
}

test a_payload_cannot_be_swapped_while_its_proposal_runs() fail {
  leave(assets.from_asset(payloads, id, -1))
}

fn rejection(winner: ScriptHash) -> Bool {
  let tx = Transaction {
    ..transaction.placeholder,
    inputs: [proposal_input(), payload_input(to_ngozi())],
    redeemers: ended(winner),
    mint: burns(),
  }
  dao_reject.withdraw(proposals, Void, Script(reject), tx)
}

test a_winning_no_ends_its_proposal() {
  rejection(reject)
}

test no_runs_only_when_no_won() fail {
  rejection(execute)
}
