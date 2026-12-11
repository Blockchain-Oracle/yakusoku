//// Money maths for schedules and periods. Each function here is mirrored by
//// `off-chain/src/rules/check.ts` and property-tested.

use aiken/collection/list
use aiken/fuzz
use contracts_library/vesting/types.{VestedAsset}
use yakusoku/records.{StreamAsset, StreamDatum}

/// End of the fixed period (from POSIX 0) containing `time`.
pub fn period_end(time: Int, interval: Int) -> Int {
  ( time / interval + 1 ) * interval
}

/// How much of `total` a linear schedule has released at `time`, with nothing
/// before `cliff` and everything from `end`.
pub fn earned(total: Int, start: Int, end: Int, cliff: Int, time: Int) -> Int {
  if time < cliff || time <= start {
    0
  } else if time >= end {
    total
  } else {
    total * ( time - start ) / ( end - start )
  }
}

/// A stream record is well formed.
pub fn stream_valid(datum: StreamDatum) -> Bool {
  and {
    // The person the payee list names is the one paid.
    datum.recipient_address.payment_credential == datum.recipient,
    datum.start < datum.end,
    datum.cliff >= datum.start,
    datum.cliff <= datum.end,
    datum.reserve >= 0,
    datum.assets != [],
    totals_positive(datum.assets),
  }
}

/// Amounts as the library vesting's bundle, in the order given.
pub fn as_bundle(amounts: List<StreamAsset>) -> List<VestedAsset> {
  list.map(
    amounts,
    fn(item) {
      VestedAsset {
        policy: item.asset.policy,
        name: item.asset.name,
        total: item.total,
      }
    },
  )
}

/// Every amount is positive and every asset listed once.
pub fn totals_positive(amounts: List<StreamAsset>) -> Bool {
  when amounts is {
    [] -> True
    [first, ..rest] ->
      first.total > 0 && !has_asset(rest, first) && totals_positive(rest)
  }
}

fn has_asset(amounts: List<StreamAsset>, item: StreamAsset) -> Bool {
  when amounts is {
    [] -> False
    [first, ..rest] -> first.asset == item.asset || has_asset(rest, item)
  }
}

// ------------------------------------------------------------------ tests

test earned_nothing_before_start() {
  earned(1_000, 100, 200, 100, 50) == 0
}

test earned_nothing_before_cliff() {
  earned(1_000, 100, 200, 150, 149) == 0
}

test earned_jumps_at_cliff() {
  earned(1_000, 100, 200, 150, 150) == 500
}

test earned_everything_at_end() {
  earned(1_000, 100, 200, 100, 200) == 1_000 && earned(
    1_000,
    100,
    200,
    100,
    999,
  ) == 1_000
}

fn schedule_fuzzer() -> Fuzzer<(Int, Int, Int, Int, Int, Int)> {
  let total <- fuzz.and_then(fuzz.int_between(1, 1_000_000_000_000))
  let start <- fuzz.and_then(fuzz.int_between(0, 1_000_000))
  let length <- fuzz.and_then(fuzz.int_between(1, 1_000_000))
  let cliff_offset <- fuzz.and_then(fuzz.int_between(0, length))
  let t1 <- fuzz.and_then(fuzz.int_between(0, 3_000_000))
  let t2 <- fuzz.map(fuzz.int_between(0, 3_000_000))
  (total, start, start + length, start + cliff_offset, t1, t2)
}

/// Released never exceeds the total, never goes backwards, and is never
/// negative: a claim can't take more than the schedule, and two claims can't
/// add up to more than one.
test earned_is_bounded_and_monotone(v via schedule_fuzzer()) {
  let (total, start, end, cliff, t1, t2) = v
  let (early, late) = if t1 <= t2 {
    (t1, t2)
  } else {
    (t2, t1)
  }
  let a = earned(total, start, end, cliff, early)
  let b = earned(total, start, end, cliff, late)
  a >= 0 && a <= b && b <= total
}
