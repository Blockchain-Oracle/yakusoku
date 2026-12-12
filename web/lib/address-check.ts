import { sha256 } from "@noble/hashes/sha2.js";
import { decodeAddress } from "./address";
import { NETWORK, type Network } from "./networks";

// PAY-16. A spoken cross-check only. Bind the complete canonical wallet address
// (including stake credentials) to the named network. Devnet and Preprod both
// use addr_test. Keep leading zeroes and never use a code as a payment target.
export function addressCode(network: Network, address: string): string | null {
  const wallet = decodeAddress(address);
  if (!wallet?.keyPayment || wallet.networkId !== NETWORK[network].networkId) return null;
  const text = `yakusoku:address-check:v1:${network}:${wallet.bech32.toLowerCase()}`;
  const digest = sha256(new TextEncoder().encode(text));
  const value = new DataView(digest.buffer, digest.byteOffset).getBigUint64(0) % 1_000_000_000_000n;
  const digits = String(value).padStart(12, "0");
  return `${digits.slice(0, 4)} ${digits.slice(4, 8)} ${digits.slice(8)}`;
}

export function compareAddressCode(expected: string | null, entered: string) {
  const text = entered.trim();
  if (!text) return "empty";
  if (!expected || !/^\d{4}[ -]?\d{4}[ -]?\d{4}$/.test(text)) return "invalid";
  return text.replace(/[ -]/g, "") === expected.replaceAll(" ", "") ? "match" : "mismatch";
}
