"use client";

// The guest wallet (judge access) in the browser: on Preprod it sits in window.cardano beside any
// installed wallet, so Connect lists it and every flow (sign-in, payments, trades) works unchanged.
// It answers CIP-30 by asking the server, where its key is sealed; the cookie that holds it is
// httpOnly. Nowhere else: on Mainnet or the devnet it is taken away.
import { useEffect } from "react";
import { guestCallAction, guestHeldAction, guestOpenAction } from "@/lib/guest-actions";
import type { Network } from "@/lib/networks";

const ID = "yakusoku";
const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" rx="11" fill="#1d4ed8"/><path d="M11 11l9 10.5L29 11M20 21.5V30" stroke="#fff" stroke-width="3.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const ICON = "data:image/svg+xml," + encodeURIComponent(SVG);

class WalletError extends Error {
  info: string;
  code: number;
  constructor(message: string, code = -1) {
    super(message);
    this.info = message;
    this.code = code;
  }
}

async function call<T>(method: string, ...args: unknown[]): Promise<T> {
  const r = await guestCallAction(method, args);
  if (!r.ok) throw new WalletError(r.error);
  return r.value as T;
}

function api() {
  return {
    getNetworkId: async () => 0,
    getExtensions: async () => [{ cip: 142 }],
    getUtxos: () => call<string[]>("getUtxos"),
    getCollateral: () => call<string[]>("getCollateral"),
    getBalance: async () => "00",
    getChangeAddress: () => call<string>("getChangeAddress"),
    getUsedAddresses: () => call<string[]>("getUsedAddresses"),
    getUnusedAddresses: async () => [] as string[],
    getRewardAddresses: () => call<string[]>("getRewardAddresses"),
    signTx: (tx: string) => call<string>("signTx", tx),
    signData: (addr: string, payload: string) => call<{ signature: string; key: string }>("signData", addr, payload),
    submitTx: (tx: string) => call<string>("submitTx", tx),
    cip142: { getNetworkMagic: async () => 1 },
    experimental: { getCollateral: () => call<string[]>("getCollateral") },
  };
}

export function GuestWallet({ network }: { network: Network }) {
  useEffect(() => {
    const w = window as unknown as { cardano?: Record<string, unknown> };
    if (network !== "preprod") {
      if (w.cardano) delete w.cardano[ID];
      return;
    }
    w.cardano ??= {};
    w.cardano[ID] = {
      name: "Yakusoku guest",
      icon: ICON,
      apiVersion: "0.1.0",
      enable: async () => {
        const r = await guestOpenAction();
        if (!r.ok) throw new WalletError(r.error);
        return api();
      },
      isEnabled: () => guestHeldAction(),
    };
  }, [network]);
  return null;
}
