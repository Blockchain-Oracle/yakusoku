import { describe, it, expect } from "vitest";
import { splitStops, stopLines } from "./stream-stop";
import { ref, type Point } from "./schedule-path";
import { firstRun, followingRun } from "./schedule-plan";

const point = (address: string, ada: bigint, index = 0, tag?: string): Point => ({
  tx_hash: "aa".repeat(32),
  address,
  amount: [{ unit: "lovelace", quantity: String(ada) }],
  output_index: index,
  inline_datum: tag ? "d8799f5820" + tag + "0" + index + "ff" : null,
});
const wallet = point("wallet", 90071992547409933n);
const sources = [0, 1].map((i) => ({
  point: point("stream", 10_000_000n, i),
  unit: "lovelace",
  due: i ? 1_000_000n : 4_000_000n,
  reserve: 2_000_000n,
  address: "Kofi",
}));
const outputs = [
  point("Kofi", 4_000_000n, 0, sources[0].point.tx_hash),
  point("Kofi", 1_200_000n, 1, sources[1].point.tx_hash),
  point("Kofi", 8_000_000n),
  point("wallet", 90071992562409933n),
];

describe("joint stops", () => {
  it("accounts for the drafter's minimum and excludes ordinary change even at the same address", () => {
    const splits = splitStops(sources, outputs, wallet);
    expect(splits.get(ref(sources[0].point))).toMatchObject({
      earned: 4_000_000n,
      paid: 4_000_000n,
      home: [{ unit: "lovelace", quantity: "6000000" }],
    });
    expect(splits.get(ref(sources[1].point))).toMatchObject({ earned: 1_000_000n, topUp: 200_000n, paid: 1_200_000n });
  });
  it("rejects a duplicate input, reused payout, short payment or missing return", () => {
    expect(() => splitStops([...sources, sources[0]], outputs, wallet)).toThrow();
    expect(() => splitStops(sources, [...outputs, outputs[0]], wallet)).toThrow();
    expect(() => splitStops(sources, outputs.slice(1), wallet)).toThrow();
    expect(() =>
      splitStops(sources, [{ ...outputs[0], amount: [{ unit: "lovelace", quantity: "3999999" }] }, ...outputs.slice(1)], wallet),
    ).toThrow();
    expect(() => splitStops(sources, [...outputs.slice(0, 3), point("wallet", 90071992562409932n)], wallet)).toThrow();
  });
  it("handles tokens, ADA reserve and a stream with no further pay", () => {
    const p = point("stream", 2000000n);
    p.amount.push({ unit: "asset", quantity: "100" });
    const payout = point("Kofi", 1500000n, 0, p.tx_hash);
    payout.amount.push({ unit: "asset", quantity: "25" });
    const back = point("wallet", 90071992559409933n);
    back.amount.push({ unit: "asset", quantity: "75" });
    const rows = splitStops(
      [
        { ...sources[0], point: p, unit: "asset", due: 25n },
        { ...sources[1], due: 0n },
      ],
      [payout, back],
      wallet,
    );
    expect(rows.get(ref(p))).toMatchObject({ paid: 25n, topUp: 1500000n });
    expect(rows.get(ref(sources[1].point))?.target).toBeUndefined();
  });
  it("retains old receipt links", () => {
    expect(stopLines({ schedule: "one" })).toEqual([{ schedule: "one" }]);
    expect(stopLines({ stops: [{ schedule: "one" }, { schedule: "two" }] })).toHaveLength(2);
  });
});
describe("schedule delivery", () => {
  it("respects the cliff and always checks at the final unlock", () => {
    const s = { start: 100, cliff: 900000, end: 950000 };
    expect(firstRun(s, 100, "weekly")).toBe(s.end);
    expect(firstRun(s, 100, "final")).toBe(s.end);
    expect(followingRun(300, s.end, "daily")).toBe(s.end);
    expect(followingRun(s.end, s.end, "weekly")).toBeNull();
  });
  it("clamps short months and skips missed occurrences", () => {
    const end = Date.UTC(2028, 3, 1);
    expect(followingRun(Date.UTC(2028, 0, 31, 9), end, "monthly")).toBe(Date.UTC(2028, 1, 29, 9));
    expect(followingRun(Date.UTC(2028, 1, 6), end, "weekly")).toBe(Date.UTC(2028, 1, 13));
  });
});
