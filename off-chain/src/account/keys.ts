// Tree keys and values, exactly as `yakusoku/keys.ak` reads them: an entry is
// keyed by the claimant's full address (CIP-19 bytes, network nibble cleared)
// and valued by an amount (16 bytes, big-endian). Airdrops and seasons share
// them.

import { Trie } from "@aiken-lang/merkle-patricia-forestry";
import type { Credential } from "@contracts-library/meshjs";
import { deserializeAddress } from "@meshsdk/core";
import { Address as CardanoAddress } from "@meshsdk/core-cst";

import { Refused } from "./pay.js";

/** One line of a list: who, and how much. */
export type ListEntry = { address: string; amount: bigint };

/** An address as a tree key: its CIP-19 bytes with the network nibble cleared (`address_key`). */
export function addressKey(address: string): string {
  const raw = CardanoAddress.fromBech32(address).toBytes() as string;
  const header = parseInt(raw.slice(0, 2), 16);
  // Base (0–3) and enterprise (6–7) addresses only: pointer, Byron and reward addresses can't claim.
  if (!([0, 1, 2, 3, 6, 7] as number[]).includes(header >> 4))
    throw new Refused("an address that can claim", `${address} can't claim: use a base or enterprise address.`);
  return (header & 0xf0).toString(16).padStart(2, "0") + raw.slice(2);
}

/** An amount as a tree value: 16 bytes, big-endian (`amount_value`). */
export const amountValue = (n: bigint) => n.toString(16).padStart(32, "0");

export const keyOf = (address: string) => Buffer.from(addressKey(address), "hex");
export const valueOfAmount = (n: bigint) => Buffer.from(amountValue(n), "hex");

export async function treeOf(entries: ListEntry[]): Promise<Trie> {
  return Trie.fromList(entries.map((e) => ({ key: keyOf(e.address), value: valueOfAmount(e.amount) })));
}

/** A tree's root; an empty tree's is 32 zero bytes, as `mpf.root(mpf.empty)`. */
export const rootOf = (t: Trie) => (t.hash ? t.hash.toString("hex") : "00".repeat(32));

/** Who a vesting for this address belongs to: its payment credential. */
export function paymentCredentialOf(address: string): Credential {
  const a = deserializeAddress(address);
  return a.pubKeyHash ? { kind: "key", hash: a.pubKeyHash } : { kind: "script", hash: a.scriptHash };
}
