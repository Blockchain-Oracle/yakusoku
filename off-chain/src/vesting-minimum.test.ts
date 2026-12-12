import { describe, expect, it } from "vitest";
import { minCoin, output, serializeData, type TxBuilder, type TxWallet } from "@meshsdk/core";
import { vestingDatumToData, vestingScriptAddress } from "@contracts-library/meshjs";
import { buildVestingClaim, buildVestingClaims, type Vesting, vestingClaimFloor } from "./account/vesting.js";

const params = { coinsPerUtxoSize: 4310 };
const start = 1_797_000_010_000;
const end = start + 30_000;
const token = "cc".repeat(28) + "dd".repeat(7);
const address = vestingScriptAddress(0);

function part(unit: string): Vesting {
  const isAda = unit === "lovelace";
  const record: Vesting["record"] = {
    beneficiary: { kind: "key", hash: "aa".repeat(28) },
    locker: { kind: "script", hash: "bb".repeat(28) },
    startTime: start,
    endTime: end,
    recoveryTime: end + 40_000,
    vesting: [{ policyId: isAda ? "" : unit.slice(0, 56), assetName: isAda ? "" : unit.slice(56), total: 12_000_000n }],
  };
  const amount = [{ unit, quantity: "12000000" }];
  if (!isAda) amount.push({ unit: "lovelace", quantity: "2000000" });
  return {
    record,
    utxo: {
      input: { txHash: "af".repeat(32), outputIndex: 0 },
      output: { address, amount, plutusData: serializeData(vestingDatumToData(record)) },
    },
  };
}

describe("Continuing vesting outputs", () => {
  it("keeps the library floor, raises it with the protocol, and releases all of it at maturity", () => {
    const ada = part("lovelace");
    expect(vestingClaimFloor(ada, start + 1, params)).toBe(1_500_000n);
    expect(vestingClaimFloor(ada, start + 1, { coinsPerUtxoSize: 9000 })).toBeGreaterThan(1_500_000n);
    expect(vestingClaimFloor(ada, end, params)).toBe(0n);
  });

  it("both builders retain enough ADA for the actual remaining tokens and datum", async () => {
    const v = part(token);
    const expected = minCoin(
      output({
        address,
        value: { [token]: 8_000_000n },
        datum: { type: "inline", data: vestingDatumToData(v.record) },
      }),
      params,
    );
    expect(expected).toBeGreaterThan(1_500_000n);
    const coins: string[] = [];
    // Inspect the library's parts before any transaction is assembled or submitted.
    const builder = {
      slotAt: (t: number) => t,
      timeAt: (t: number) => t,
      chain: async () => ({ params }),
      build: (parts: unknown[]) => {
        for (const part of parts.flat(Infinity) as ReturnType<typeof output>[]) {
          if (part?.kind === "output") coins.push(String(part.output.amount.coin));
        }
      },
    } as unknown as TxBuilder;
    const payer = { getUtxos: async () => [v.utxo] } as unknown as TxWallet;
    await buildVestingClaim(builder, v, payer, start + 10_000);
    await buildVestingClaims(builder, [v], payer, start + 10_000);
    expect(coins).toEqual([String(expected), String(expected)]);
  });
});
