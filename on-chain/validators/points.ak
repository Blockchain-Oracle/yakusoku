//// `purchase_points(A)`: points for purchases.
////
//// When the account's terms set a points rate, anyone who pays into the
//// account's wallet (a `Deposit`) may mint the account's points token in the
//// same transaction, exactly what the payment earns at that rate. Only money
//// from people's own keys counts: no script's input (nothing the account
//// holds, nor anything else) may be spent beside it and no rewards may be
//// withdrawn, so a shard or a stream going home earns no one points. The
//// points go wherever the payer sends them (their own wallet, usually).
//// Anyone may burn points they hold; what points buy is the business's to
//// decide.

use aiken/collection/dict
use aiken/collection/list
use cardano/address.{Address, Script}
use cardano/assets.{PolicyId}
use cardano/transaction.{Input, Output, OutputReference, Transaction}
use yakusoku/fixtures.{bob} as fx
use yakusoku/read.{must}
use yakusoku/records.{AssetClass, PointsTerms, RulesState, Terms}

pub type PointsAction {
  /// Mint the points a payment into the wallet earns.
  Award
  /// Burn points.
  Burn
}

/// What a payment of `paid` earns.
pub fn earned(points: PointsTerms, paid: Int) -> Int {
  paid * points.numerator / points.denominator
}

validator purchase_points(a: PolicyId) {
  mint(redeemer: PointsAction, policy: PolicyId, self: Transaction) {
    let minted = dict.to_pairs(assets.tokens(self.mint, policy))
    when redeemer is {
      Award -> {
        let control = read.control(self, a)
        let terms: Terms = read.terms(self, control.parts)
        expect Some(points) = terms.points
        expect Some(before) = read.wallet_input(self, control.parts)
        expect Some(after) = read.wallet_output(self, control.parts)
        let paid = read.amount(after.value, points.paid_in) - read.amount(
          before.value,
          points.paid_in,
        )
        and {
          // Only money from people's own keys earns points: no script's
          // input (a schedule going home, a card, a bond vault, a door) and
          // no rewards may stand in for a payment.
          must(
            read.inputs_only_at(self, [Script(control.parts.wallet)]) && read.rewards(
              self,
              control.parts,
            ) == 0,
            @"points are for money from outside the account",
          ),
          must(
            points.numerator > 0 && points.denominator > 0,
            @"a points rate is positive",
          ),
          must(
            minted == [Pair(points.name, earned(points, paid))] && earned(
              points,
              paid,
            ) > 0,
            @"points need a matching payment into the account",
          ),
        }
      }
      Burn ->
        must(list.all(minted, fn(pair) { pair.2nd < 0 }), @"burning only burns")
    }
  }

  else(_) {
    fail
  }
}

// ------------------------------------------------------------------ tests

const ada = 1_000_000

/// Ten points per ada paid.
fn ten_per_ada() -> PointsTerms {
  PointsTerms {
    paid_in: AssetClass { policy: "", name: "" },
    numerator: 10,
    denominator: ada,
    name: "points",
  }
}

const points_policy =
  #"90000000000000000000000000000000000000000000000000000001"

/// Bob pays ₳`paid` into the wallet and mints `points`.
fn purchase(terms: Terms, paid: Int, points: Int) -> Bool {
  let state = RulesState { periods: [], paid: [] }
  let tx = Transaction {
    ..transaction.placeholder,
    inputs: [fx.wallet_input(fx.wallet_value(1_000 * ada, 0), state)],
    reference_inputs: fx.references(fx.control(), terms),
    outputs: [
      fx.wallet_output(fx.wallet_value(1_000 * ada + paid, 0), state),
      fx.pay(
        fx.person(bob),
        assets.from_lovelace(2 * ada)
          |> assets.add(points_policy, "points", points),
      ),
    ],
    mint: assets.from_asset(points_policy, "points", points),
  }
  purchase_points.mint(fx.a, Award, points_policy, tx)
}

fn with_points() -> Terms {
  Terms { ..fx.terms(), points: Some(ten_per_ada()) }
}

test a_purchase_earns_its_points() {
  // ₳25 paid: 250 points.
  purchase(with_points(), 25 * ada, 250)
}

test points_cannot_pass_what_was_paid() fail {
  purchase(with_points(), 25 * ada, 251)
}

test no_payment_no_points() fail {
  purchase(with_points(), 0, 10)
}

/// A stream's leftovers going home earn no one points.
test money_already_the_accounts_earns_nothing() fail {
  let state = RulesState { periods: [], paid: [] }
  let stream = Input {
    output_reference: OutputReference { transaction_id: #"77", output_index: 0 },
    output: fx.pay(
      fx.at_script(fx.parts().stream),
      assets.from_lovelace(25 * ada),
    ),
  }
  let tx = Transaction {
    ..transaction.placeholder,
    inputs: [fx.wallet_input(fx.wallet_value(1_000 * ada, 0), state), stream],
    reference_inputs: fx.references(fx.control(), with_points()),
    outputs: [fx.wallet_output(fx.wallet_value(1_025 * ada, 0), state)],
    mint: assets.from_asset(points_policy, "points", 250),
  }
  purchase_points.mint(fx.a, Award, points_policy, tx)
}

/// The account's own rewards withdrawn into the wallet earn no one points.
test rewards_earn_no_points() fail {
  let state = RulesState { periods: [], paid: [] }
  let tx = Transaction {
    ..transaction.placeholder,
    inputs: [fx.wallet_input(fx.wallet_value(1_000 * ada, 0), state)],
    reference_inputs: fx.references(fx.control(), with_points()),
    outputs: [fx.wallet_output(fx.wallet_value(1_025 * ada, 0), state)],
    mint: assets.from_asset(points_policy, "points", 250),
    withdrawals: [Pair(Script(fx.parts().stake), 25 * ada)],
  }
  purchase_points.mint(fx.a, Award, points_policy, tx)
}

/// Money from a script that isn't the account's (a bond vault, say) earns
/// nothing either: only people's own keys buy points.
test money_from_a_script_earns_nothing() fail {
  let state = RulesState { periods: [], paid: [] }
  let vault = Input {
    output_reference: OutputReference { transaction_id: #"78", output_index: 0 },
    output: fx.pay(
      Address { payment_credential: Script(#"bd"), stake_credential: None },
      assets.from_lovelace(25 * ada),
    ),
  }
  let tx = Transaction {
    ..transaction.placeholder,
    inputs: [fx.wallet_input(fx.wallet_value(1_000 * ada, 0), state), vault],
    reference_inputs: fx.references(fx.control(), with_points()),
    outputs: [fx.wallet_output(fx.wallet_value(1_025 * ada, 0), state)],
    mint: assets.from_asset(points_policy, "points", 250),
  }
  purchase_points.mint(fx.a, Award, points_policy, tx)
}

test no_points_on_an_account_without_a_rate() fail {
  purchase(fx.terms(), 25 * ada, 250)
}

test anyone_burns_their_points() {
  let tx = Transaction {
    ..transaction.placeholder,
    mint: assets.from_asset(points_policy, "points", -40),
  }
  purchase_points.mint(fx.a, Burn, points_policy, tx)
}

test burning_cannot_mint() fail {
  let tx = Transaction {
    ..transaction.placeholder,
    mint: assets.from_asset(points_policy, "points", 40),
  }
  purchase_points.mint(fx.a, Burn, points_policy, tx)
}
