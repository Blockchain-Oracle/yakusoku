"use server";

import { isNetwork } from "./networks";

/** Whether Minswap has taken a swap order yet (see lib/server/swap.ts orderState). */
export async function swapOrderStateAction(network: string, txHash: string): Promise<"waiting" | "open" | "done"> {
  if (!isNetwork(network) || !/^[0-9a-f]{64}$/.test(txHash)) return "waiting";
  try {
    const { orderState } = await import("./server/swap");
    return await orderState(network, txHash);
  } catch {
    return "waiting";
  }
}

/** The orders a wallet still has waiting at Minswap for this token. */
export async function swapOpenOrdersAction(network: string, address: string, unit: string) {
  if (!isNetwork(network) || !/^addr(_test)?1[0-9a-z]{20,120}$/.test(address) || !/^[0-9a-f]{56,120}$/.test(unit)) return [];
  try {
    const { openOrders } = await import("./server/swap");
    return await openOrders(network, address, unit);
  } catch {
    return [];
  }
}
