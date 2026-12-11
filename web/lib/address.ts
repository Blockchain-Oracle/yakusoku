// Cardano addresses in the browser and on the server alike: bech32 in and out, the payment key
// behind an address, and which network it belongs to. No Mesh here, so public pages stay small.

import { bech32, hex } from "@scure/base";
import type { Network } from "./networks";
import { NETWORK } from "./networks";

export type AddressInfo = {
  bech32: string;
  networkId: 0 | 1;
  /** Header type: 0–3 base, 6–7 enterprise (CIP-19). */
  kind: "base" | "enterprise" | "other";
  /** The payment part is a key (a person's wallet) rather than a script. */
  keyPayment: boolean;
  /** Payment key hash or script hash, hex. */
  paymentHash: string;
  stakeHash: string | null;
};

export function decodeAddress(input: string): AddressInfo | null {
  try {
    const text = input.trim();
    const { prefix, words } = bech32.decode(text as `${string}1${string}`, 1023);
    if (prefix !== "addr" && prefix !== "addr_test") return null;
    const bytes = bech32.fromWords(words);
    const header = bytes[0]!;
    const type = header >> 4;
    const networkId = (header & 0x0f) as 0 | 1;
    if ((prefix === "addr") !== (networkId === 1)) return null;
    const payment = hex.encode(bytes.slice(1, 29));
    if (type <= 3 && bytes.length === 57) {
      return { bech32: text, networkId, kind: "base", keyPayment: type === 0 || type === 2, paymentHash: payment, stakeHash: hex.encode(bytes.slice(29, 57)) };
    }
    if ((type === 6 || type === 7) && bytes.length === 29) {
      return { bech32: text, networkId, kind: "enterprise", keyPayment: type === 6, paymentHash: payment, stakeHash: null };
    }
    return { bech32: text, networkId, kind: "other", keyPayment: false, paymentHash: payment, stakeHash: null };
  } catch {
    return null;
  }
}

/** A CIP-30 hex address as bech32. */
export function hexToBech32(addressHex: string): string {
  const bytes = hex.decode(addressHex);
  const networkId = bytes[0]! & 0x0f;
  return bech32.encode(networkId === 1 ? "addr" : "addr_test", bech32.toWords(bytes), 1023);
}

/** Why an address can't be used on this network, in words, or null. */
export function addressProblem(input: string, network: Network, opts: { key?: boolean } = {}): string | null {
  if (!input.trim()) return "Paste an address.";
  const a = decodeAddress(input);
  if (!a) return "That isn't a Cardano address.";
  if (a.networkId !== NETWORK[network].networkId)
    return a.networkId === 1 ? "That is a mainnet address; this account is on a test network." : "That is a test-network address; this account is on mainnet.";
  if (opts.key && !a.keyPayment) return "A signer needs a wallet address (a key), not a script's.";
  return null;
}

/**
 * The one short form (DESIGN, Address): the network prefix up to bech32's separator, then the last six,
 * as `addr_test1…74t9rr`. The bech32 alphabet has no "1", so the last one is the separator.
 */
export const shortAddress = (a: string) => {
  if (a.length <= 24) return a;
  const sep = a.lastIndexOf("1");
  const head = sep > 0 && sep < 16 ? a.slice(0, sep + 1) : a.slice(0, 8);
  return `${head}…${a.slice(-6)}`;
};
