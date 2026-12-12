"use server";
import { portfolio } from "./portfolio";
import { isNetwork, type Network } from "../networks";
import { walletBatch } from "../wallet-batch";
import { availability } from "./chain";

export async function checkWallets(network: Network, raw: string) {
  if (
    typeof network !== "string" ||
    !isNetwork(network) ||
    !availability(network).open ||
    typeof raw !== "string" ||
    raw.length > 1800
  )
    return { error: "Check the network and the list of addresses." } as const;
  const batch = walletBatch(raw, network);
  if (!batch.wallets) return { error: batch.error } as const;
  const rows = [];
  // Each wallet already reads two projects at a time. Never forward private portfolio fields.
  for (const [key, address] of batch.wallets) {
    try {
      const { ready, upcoming, missing, checking } = await portfolio(network, key, false, address);
      const items = [
        ...ready.map((e) => ({ when: "Ready", value: e.value, project: e.line })),
        ...upcoming.map((e) => ({ when: "Upcoming", value: e.value, project: e.line })),
      ];
      rows.push({ address, items, incomplete: !!(missing.length || checking.length) });
    } catch {
      rows.push({ address, items: [], incomplete: true });
    }
  }
  return { rows, duplicates: batch.duplicates } as const;
}
