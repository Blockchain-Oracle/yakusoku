// ada's price in dollars, for "≈ USD" beside amounts (ACC-07). CoinGecko's keyless simple price
// first, Coinbase's spot price if it fails; cached a minute; its age and source shown with it.

import "server-only";
import { NETWORK, type Network } from "../networks";

export type Price = { adaUsd: number; source: "CoinGecko" | "Coinbase"; at: number };

const g = globalThis as unknown as { __ykPrice?: { value: Price | null; at: number; pending?: Promise<Price | null> } };

async function fetchJson(url: string): Promise<unknown> {
  const r = await fetch(url, { signal: AbortSignal.timeout(4_000), headers: { accept: "application/json" }, cache: "no-store" });
  if (!r.ok) throw new Error(`${r.status}`);
  return r.json();
}

async function read(): Promise<Price | null> {
  try {
    const j = (await fetchJson("https://api.coingecko.com/api/v3/simple/price?ids=cardano&vs_currencies=usd")) as { cardano?: { usd?: number } };
    if (typeof j.cardano?.usd === "number") return { adaUsd: j.cardano.usd, source: "CoinGecko", at: Date.now() };
  } catch {}
  try {
    const j = (await fetchJson("https://api.coinbase.com/v2/prices/ADA-USD/spot")) as { data?: { amount?: string } };
    const n = Number(j.data?.amount);
    if (Number.isFinite(n) && n > 0) return { adaUsd: n, source: "Coinbase", at: Date.now() };
  } catch {}
  return null;
}

/** The ada price for amounts on `network`: none on test networks, whose money has no price (DESIGN, Amount). */
export async function adaPrice(network: Network): Promise<Price | null> {
  if (NETWORK[network].test) return null;
  const c = (g.__ykPrice ??= { value: null, at: 0 });
  if (c.value && Date.now() - c.at < 60_000) return c.value;
  c.pending ??= read().then((v) => {
    if (v) {
      c.value = v;
      c.at = Date.now();
    } else if (c.value && Date.now() - c.at > 10 * 60_000) {
      c.value = null;
    }
    c.pending = undefined;
    return c.value;
  });
  return c.pending;
}
