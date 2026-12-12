import { describe, expect, it } from "vitest";
import { transactionPrototypeToHex } from "@meshsdk/core-cst";
import { assembleTxPrototype, serializeData } from "@meshsdk/core";
import type { Loaded } from "./account/state.js";
import { dueAt, type Stream } from "./account/stream.js";
import { vestingPlanPart, vestingPayouts, vestingOf } from "./account/vesting.js";

const start = 1_797_148_800_000;
const cliff = start + 12_000;
const end = start + 36_000;
const loaded = {
  scripts: { scripts: { home: { hash: "aa".repeat(28) } }, addresses: { vesting: "vesting" } },
} as unknown as Loaded;
const terms = {
  start,
  cliff,
  end,
  recovery: end + 90_000,
  amounts: [{ asset: { policy: "", name: "" }, total: 12_000_003n }],
  beneficiary: { kind: "key" as const, hash: "bb".repeat(28) },
};

describe("Cliff outputs", () => {
  it("commits the plan start and share in the format read by the signing page", () => {
    const { prototype } = assembleTxPrototype([vestingPlanPart(start, 2500)], { fee: 160000n });
    expect(transactionPrototypeToHex(prototype)).toBe(
      "84a30180021a000271000758207e590742489e322d6766516e7396bd6614748ddbe3f10ab313434ea836a6c79fa0f5a11a594b5643837179616b75736f6b752d636c6966662d76316d313739373134383830303030306432353030",
    );
  });

  it("locks exactly the chosen percentage and gives the linear leg all rounding dust", () => {
    const payments = vestingPayouts(loaded, { ...terms, cliffBps: 2500 });
    expect(payments.map((p) => p.assets.lovelace)).toEqual([3_000_000n, 9_000_003n]);
    const records = payments.map(({ datum }) => {
      if (datum?.type !== "inline") throw Error("Missing vesting datum");
      return vestingOf(serializeData(datum.data));
    });
    expect(records.map((r) => [r.startTime, r.endTime, r.vesting[0]!.total])).toEqual([
      [cliff - 1000, cliff, 3_000_000n],
      [cliff, end, 9_000_003n],
    ]);
    for (const record of records) expect(record).toMatchObject({ beneficiary: terms.beneficiary, recoveryTime: terms.recovery });
  });

  it("keeps elapsed time as the default and leaves schedules without a cliff intact", () => {
    expect(vestingPayouts(loaded, terms).map((p) => p.assets.lovelace)).toEqual([4_000_001n, 8_000_002n]);
    expect(vestingPayouts(loaded, { ...terms, cliff: null }).map((p) => p.assets.lovelace)).toEqual([12_000_003n]);
  });

  it("rejects malformed splits, missing dates and releases below a base unit", () => {
    for (const cliffBps of [0, 2.5, 10000, NaN]) expect(() => vestingPayouts(loaded, { ...terms, cliffBps })).toThrow(/cliff/);
    for (const date of [null, start, end, end - 1000])
      expect(() => vestingPayouts(loaded, { ...terms, cliff: date, cliffBps: 2500 })).toThrow(/cliff/);
    expect(() => vestingPayouts(loaded, { ...terms, cliffBps: 2500, amounts: [{ asset: { policy: "", name: "" }, total: 3n }] })).toThrow(
      /base unit/,
    );
  });
});

describe("Continuous pay", () => {
  it("covers a delayed signature through expiry and subtracts any past claim, excluding the reserve", () => {
    const stream: Stream = {
      record: {
        recipient: terms.beneficiary,
        recipientAddress: "recipient",
        assets: [{ asset: { policy: "", name: "" }, total: 18_000_000n }],
        start,
        cliff: start,
        end: start + 1_140_000,
        reserve: 2_000_000n,
      },
      utxo: {
        input: { txHash: "ab".repeat(32), outputIndex: 0 },
        output: { address: "stream", amount: [{ unit: "lovelace", quantity: "20000000" }] },
      },
    };
    expect(dueAt(stream, start + 135_000).get("lovelace")).toBe(2_131_578n);
    expect(dueAt(stream, start + 283_000).get("lovelace")).toBe(4_468_421n);
    stream.utxo.output.amount[0]!.quantity = "18000000";
    expect(dueAt(stream, start + 283_000).get("lovelace")).toBe(2_468_421n);
    expect(dueAt(stream, start + 1_200_000).get("lovelace")).toBe(16_000_000n);
  });
});
