import { describe, expect, it } from "vitest";
import { hexToBech32 } from "./address";
import { matchSlipOutputs, receiptMatchesSlip } from "./payslip";
import { verifyReceipts } from "./server/wallet-receipts";
import type { ReadOutput } from "./tx-read";

const key = "0a".repeat(28);
const recipient = hexToBech32("60" + key);
const account = hexToBech32("70" + "0b".repeat(28));
const token = "cc".repeat(28) + "01";
const line = { address: recipient, unit: token, amount: "250" };
const paid: ReadOutput = {
  address: recipient,
  index: 1,
  datum: false,
  script: false,
  inlineDatum: null,
  value: { lovelace: 1232660n, assets: [{ unit: token, quantity: 250n }] },
};

describe("Payslip output selection", () => {
  it("keeps the correct label when equal payouts go to the same address", () => {
    const lines = ["First", "Second"].map((label) => ({ ...line, label }));
    const slips = matchSlipOutputs("devnet", account, lines, [paid, { ...paid, index: 2 }]);
    expect(slips.map(({ index, label }) => [index, label])).toEqual([
      [1, "First"],
      [2, "Second"],
    ]);
  });
  it("uses the exact output once and refuses project change, wrong quantities, other assets and networks", () => {
    const selected = matchSlipOutputs("devnet", account, [line, line], [{ ...paid, address: account, index: 0 }, paid]);
    expect(selected.map((s) => [s.index, s.amount, s.ada])).toEqual([[1, "250", "1232660"]]);
    for (const mismatch of [{ amount: "251" }, { unit: token + "ff" }, { address: account }, { unit: "lovelace", amount: "1232660" }])
      expect(matchSlipOutputs("devnet", account, [{ ...line, ...mismatch }], [paid])).toEqual([]);
    expect(matchSlipOutputs("mainnet", account, [line], [paid])).toEqual([]);
  });
  it("requires the funding input and recipient's exact attached ADA on the live receipt", () => {
    const [slip] = matchSlipOutputs("devnet", account, [line], [paid]);
    const hash = "ca".repeat(32);
    const lookup = (sender: string, ada: string) =>
      verifyReceipts(
        "devnet",
        key,
        { hash, project: "Test", kind: "Payment", lines: [slip] },
        {
          hash,
          inputs: [{ tx_hash: "01".repeat(32), output_index: 0, address: sender, amount: [] }],
          outputs: [
            {
              address: recipient,
              output_index: 1,
              amount: [
                { unit: "lovelace", quantity: ada },
                { unit: token, quantity: "250" },
              ],
            },
          ],
        },
        10,
        1000,
        "200000",
        new Map(),
        account,
      )[0];
    expect(receiptMatchesSlip(lookup(account, "1232660"), slip)).toBe(true);
    expect(receiptMatchesSlip(lookup(account, "1232659"), slip)).toBe(false);
    expect(() => lookup(recipient, "1232660")).toThrow();
  });
});
