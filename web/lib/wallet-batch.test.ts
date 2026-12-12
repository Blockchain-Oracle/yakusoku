import { it, expect } from "vitest";
import { walletBatch } from "./wallet-batch";
import { hexToBech32 } from "./address";

it("checks network and key payment credentials before reading public balances", () => {
  const key = "ea".repeat(28),
    address = hexToBech32("60" + key);
  const base = hexToBech32("00" + key + "ca".repeat(28));
  expect(walletBatch([address, base, address].join(",\n"), "devnet")).toEqual({ wallets: [[key, address]], duplicates: 2 });
  expect(walletBatch(address, "mainnet").error).toMatch(/Address 1/);
  expect(walletBatch(address + " " + hexToBech32("70" + key), "preprod").error).toMatch(/Address 2/);
  expect(walletBatch(Array(11).fill(address).join(" "), "devnet").error).toMatch(/ten/);
  expect(walletBatch(Array(10).fill(address).join(" "), "devnet").duplicates).toEqual(9);
});
