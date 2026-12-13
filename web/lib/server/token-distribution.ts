import { cache } from "react";
import "server-only";
import type { Network } from "@/lib/networks";
import { distribution, unvested, type Holding } from "@/lib/token-distribution";
import type { ProjectRow } from "./accounts";
import { getChain } from "./chain";
import { schedulesOf } from "./vesting";
import { decodeAddress } from "@/lib/address";

export async function holdings(n: Network, unit: string, supply: string) {
  if (!/^[0-9a-f]{56}(?:[0-9a-f]{2}){0,32}$/.test(unit)) throw Error("Unknown token");
  const chain = await getChain(n);
  const rows: Holding[] = [];
  const first = n === "devnet" ? 0 : 1;
  // Bound request cost. If the set exceeds the limit we withhold the count.
  for (let i = 0; i < 20; i++) {
    const next = (await chain.provider.get("assets/" + unit + "/addresses?count=100&page=" + (first + i))) as Holding[];
    if (!Array.isArray(next) || next.some((x) => !decodeAddress(x.address))) throw Error("Invalid indexer data");
    rows.push(...next);
    if (next.length < 100) break;
  }
  return distribution(rows, supply);
}

// One schedule read per request: the token page asks for the token's locks and the LP's locks, in
// the snapshot and again in the signers' console.
const projectSchedules = cache((row: ProjectRow) => schedulesOf(row));

export async function lockedSupply(row: ProjectRow, unit: string, supply: string) {
  const { found, skipped } = await projectSchedules(row);
  if (skipped) throw Error("Some schedules could not be read");
  const live = found.map((x) => x.view).filter((x) => x.unit === unit);
  const amount = unvested(live, unit);
  if (amount > BigInt(supply)) throw Error("Locked balance exceeds supply");
  return { amount, live: live.sort((a, b) => (a.next ?? Infinity) - (b.next ?? Infinity)) };
}
