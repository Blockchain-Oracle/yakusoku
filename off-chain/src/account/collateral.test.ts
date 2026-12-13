import { it, expect } from "vitest";
import type { TxWallet, UTxO } from "@meshsdk/core";
import { pickCollateral } from "./collateral.js";

const USDM = "e675b46e4d2242c991a8932a99db3044e80515ae14b4c4ccf6b3f4c90014df10745553444d";
const coin = (txHash: string, ada: number, tokens: string[] = []): UTxO => ({
  input: { txHash, outputIndex: 0 },
  output: {
    address: "addr_test1",
    amount: [{ unit: "lovelace", quantity: String(ada * 1_000_000) }, ...tokens.map((unit) => ({ unit, quantity: "1" }))],
  },
});
const wallet = (utxos: UTxO[], aside: UTxO[] = []) =>
  ({ getUtxos: async () => utxos, getCollateral: async () => aside }) as unknown as TxWallet;
const picked = async (w: TxWallet) => (await pickCollateral(w)).input.txHash;

it("puts up the coin the wallet keeps aside, then its largest pure-ada coin", async () => {
  expect(await picked(wallet([coin("tokens", 60, [USDM])], [coin("aside", 5)]))).toBe("aside");
  expect(await picked(wallet([coin("tokens", 60, [USDM]), coin("small", 6), coin("large", 9)]))).toBe("large");
});

it("puts up a coin holding tokens when the wallet has no pure-ada coin of 5 ada", async () => {
  // A guest wallet whose change gathered its tUSDM: the builder returns the rest of the coin.
  expect(await picked(wallet([coin("tokens", 60.82, [USDM])]))).toBe("tokens");
  expect(await picked(wallet([coin("tokens", 60, [USDM]), coin("dust", 3)]))).toBe("tokens");
});

it("refuses when no coin holds 5 ada", async () => {
  await expect(pickCollateral(wallet([coin("tokens", 4, [USDM]), coin("dust", 3)]))).rejects.toThrow(/at least 5 ada/);
});
