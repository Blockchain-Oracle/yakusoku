// One chain session per network, opened on first use: the provider and the transaction builder the
// off-chain package builds with. Preprod and mainnet go through Demeter (one key each); the devnet
// exists only when the scaffold's .env seam names a local one.

import "server-only";
import { offchainServer, offchain } from "./offchain";
import type { Chain } from "yakusoku-off-chain/server";
import type { Network } from "../networks";
import { getConfig } from "./config";

export type NetworkAvailability = { network: Network; open: boolean; reason: string | null };

export function availability(network: Network): NetworkAvailability {
  const cfg = getConfig();
  if (network === "devnet") {
    return cfg.devnet
      ? { network, open: true, reason: null }
      : { network, open: false, reason: "The devnet runs only on a developer's machine (just -f devnet/Justfile dev)." };
  }
  if (network === "mainnet") {
    // Mainnet opens with S11's deploy and its beta labels (NET-03, NET-05).
    return { network, open: false, reason: "Mainnet opens after the preprod beta: the contracts library is a preview and not audited." };
  }
  const n = cfg.networks[network];
  return n.enabled ? { network, open: true, reason: null } : { network, open: false, reason: n.reason };
}

/** Networks a visitor can open on this run, preprod first. */
export function openNetworks(): Network[] {
  return (["preprod", "devnet", "mainnet"] as const).filter((n) => availability(n).open);
}

const g = globalThis as unknown as { __ykChains?: Map<Network, Promise<Chain>> };

export function getChain(network: Network): Promise<Chain> {
  g.__ykChains ??= new Map();
  let c = g.__ykChains.get(network);
  if (!c) {
    const cfg = getConfig();
    c = (async () => {
      const { openChain } = await offchainServer();
      if (network === "devnet") {
        if (!cfg.devnet) throw new Error("No local devnet is configured.");
        return openChain({ network: "devnet", indexerUrl: cfg.devnet.indexerUrl, adminUrl: cfg.devnet.adminUrl });
      }
      const n = cfg.networks[network];
      if (!n.enabled) throw new Error(n.reason);
      return openChain({ network, key: n.key });
    })().catch((e) => {
      g.__ykChains!.delete(network);
      throw e;
    });
    g.__ykChains.set(network, c);
  }
  return c;
}

/**
 * Drops a network's chain session so the next use opens a new one. A devnet restarted with a new
 * genesis needs this: the session's slot clock was read from the old chain's blocks, and every
 * validity window built with it would fall outside the new chain's slots.
 */
export function forgetChain(network: Network): void {
  g.__ykChains?.delete(network);
}

/** The chain's time now (the latest block's), which is what validity windows are measured against. */
export async function chainNow(network: Network): Promise<number> {
  const { chainTime } = await offchain();
  const chain = await getChain(network);
  return chainTime(chain.provider);
}
