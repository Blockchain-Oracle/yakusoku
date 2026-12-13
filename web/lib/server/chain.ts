// One chain session per network, opened on first use: the provider and the transaction builder the
// off-chain package builds with. Preprod and mainnet go through Demeter (one key each); the devnet
// exists only when the scaffold's .env seam names a local one.

import "server-only";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { offchainServer, offchain } from "./offchain";
import type { Chain } from "yakusoku-off-chain/server";
import { NETWORK, type Network } from "../networks";
import { getConfig } from "./config";

export type NetworkAvailability = { network: Network; open: boolean; reason: string | null };

/** Whether `just -f off-chain/Justfile deploy mainnet` has recorded an account (deployments/ sits beside web/). */
let mainnetRecorded: boolean | null = null;
function mainnetDeployed(): boolean {
  if (mainnetRecorded !== null) return mainnetRecorded;
  const file = join(process.cwd(), "..", "deployments", "mainnet.json");
  try {
    mainnetRecorded = existsSync(file) && Object.keys(JSON.parse(readFileSync(file, "utf8")).accounts ?? {}).length > 0;
  } catch {
    mainnetRecorded = false;
  }
  return mainnetRecorded;
}

export function availability(network: Network): NetworkAvailability {
  const cfg = getConfig();
  if (network === "devnet") {
    return cfg.devnet
      ? { network, open: true, reason: null }
      : { network, open: false, reason: "The devnet runs only on a developer's machine (just -f devnet/Justfile dev)." };
  }
  const n = cfg.networks[network];
  if (network === "mainnet" && n.enabled && !mainnetDeployed()) {
    // Mainnet opens, as "Mainnet beta", once its deployment is recorded in this build.
    return { network, open: false, reason: "Mainnet opens once its deployment is recorded (just -f off-chain/Justfile deploy mainnet)." };
  }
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
  pendingTimes.delete(network);
}

// Share concurrent reads only. A new signing review always gets a new tip
// once the previous request has finished.
const pendingTimes = new Map<Network, Promise<number>>();
export function chainNow(network: Network): Promise<number> {
  const pending = pendingTimes.get(network);
  if (pending) return pending;
  const request = readChainTime(network).finally(() => {
    if (pendingTimes.get(network) === request) pendingTimes.delete(network);
  });
  pendingTimes.set(network, request);
  return request;
}
async function readChainTime(network: Network): Promise<number> {
  const { chainTime } = await offchain();
  const chain = await getChain(network);
  // One busy moment at the indexer shouldn't fail a signature: try again twice. (A failed request
  // surfaces from the provider as "XMLHttpRequest is not defined", its browser-only error parser.)
  for (let i = 0; ; i++) {
    try {
      const time = await chainTime(chain.provider);
      if (!Number.isSafeInteger(time) || time <= 0) throw new Error("Invalid block timestamp");
      return time;
    } catch (e) {
      if (i >= 2) throw new Error(`Couldn't read the chain's time from ${NETWORK[network].label}. Try again in a moment.`, { cause: e });
      await new Promise((r) => setTimeout(r, 400 * (i + 1)));
    }
  }
}

/**
 * "Now" for building a transaction. The chain's time comes from the last block the reader has seen; a
 * reader running behind would give every item a window that closes before anyone can sign it, so it
 * refuses plainly instead. (On the devnet the window is 4 minutes; elsewhere blocks are rarely 3 apart.)
 */
export async function buildFrom(network: Network): Promise<number> {
  const t = await chainNow(network);
  const chain = await getChain(network);
  const behind = Date.now() - t;
  if (behind > Math.min(chain.horizonMs / 2, 3 * 60_000))
    throw new Error(`${NETWORK[network].label}'s reader is ${Math.round(behind / 60_000) || 1} minute${Math.round(behind / 60_000) > 1 ? "s" : ""} behind the chain, so anything built now would close before it could land. Try again in a minute.`);
  return t;
}
