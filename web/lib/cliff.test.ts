import { describe, expect, it } from "vitest";
import { signedMetadata, evidenceOfTx } from "./payment-evidence";
import { cliffLabel, firstUnlock, parseCliffShare, planStart, validShare } from "./cliff";
const times = { start: 1000, cliff: 13000, end: 37000, stoppable: false };
describe("First unlock", () => {
  it("checks the signed transaction commitment before reading plan metadata", () => {
    // Empty prototype from off-chain/src/vesting-cliff.test.ts.
    const tx =
      "84a30180021a000271000758207e590742489e322d6766516e7396bd6614748ddbe3f10ab313434ea836a6c79fa0f5a11a594b5643837179616b75736f6b752d636c6966662d76316d313739373134383830303030306432353030";
    expect(signedMetadata(tx, cliffLabel)).toEqual(["yakusoku-cliff-v1", "1797148800000", "2500"]);
    expect(signedMetadata(tx.slice(0, -2) + "31", cliffLabel)).toBeNull();
    expect(evidenceOfTx(tx)).toBeNull();
  });

  it("accepts precise percentages and refuses ambiguous values", () => {
    expect(["25", "25.05", "0.01", "99.99"].map(parseCliffShare)).toEqual([2500, 2505, 1, 9999]);
    for (const value of ["", "0", "100", "-1", "1.001", "NaN", "1e1", "25%"]) expect(parseCliffShare(value)).toBeNull();
  });
  it("distinguishes a 25% cliff from elapsed time and rounds down per recipient", () => {
    const split = { ...times, cliffBps: 2500 };
    expect(firstUnlock(1200n, times)).toEqual(400n);
    expect(firstUnlock(1200n, split)).toEqual(300n);
    expect([7n, 10n, 30n, 55n].map((n) => firstUnlock(n, split))).toEqual([1n, 2n, 7n, 13n]);
    expect(firstUnlock(999999999999999999n, split)).toEqual(249999999999999999n);
  });
  it("rejects percentages on cancellable streams, missing cliffs or malformed terms", () => {
    for (const invalid of [{ stoppable: true }, { cliff: null }, { cliffBps: 0 }, { cliffBps: 1.5 }, { cliffBps: 10000 }, { end: 13001 }])
      expect(validShare({ ...times, cliffBps: 2500, ...invalid })).toBe(false);
  });
  it("accepts a plan date only when it agrees with the two funded outputs", () => {
    const entry = ["yakusoku-cliff-v1", "1000", "2500"];
    expect(planStart(entry, 3n, 9n, 13000, 37000)).toBe(1000);
    expect(planStart(entry, 2n, 10n, 13000, 37000)).toBeNull();
    expect(planStart(entry, 3n, 9n, 999, 37000)).toBeNull();
  });
});
