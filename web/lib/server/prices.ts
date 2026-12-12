import "server-only";
import { type Network } from "../networks";
import {reserveQuote} from "./minswap";
import { tokenOf, type Token } from "../format";

const base = "https://agg-api.minswap.org/aggregator";
// DexScreener represents ADA as the quote (address 0x), not a "lovelace" base token.
const MIN = "29d222ce763455e3d7a09a665ce554f00ac89d2e99a1a83d267170c64d494e";
type Source = "Minswap V2 pool" | "Minswap" | "DexScreener";
export type Price = { adaUsd: number; source: Source; at: number };
type AssetPrice = { usd: number | null; logo?: string; source: Source; at: number; decimals?: number };
type Pair = {
  chainId: string;
  baseToken: { address: string };
  quoteToken: { address: string; symbol: string };
  priceNative: string;
  priceUsd: string;
  liquidity?: { usd?: number };
};
type TokenQuote = { token_id: string; price_by_usd: number | null; logo: string | null; decimals: number };
const valid = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;
async function json<T>(url: string, data?: object): Promise<T> {
  const r = await fetch(url, {
    method: data ? "POST" : "GET",
    body: data ? JSON.stringify(data) : undefined,
    headers: { Accept: "application/json", ...(data ? { "Content-Type": "application/json" } : {}) },
    signal: AbortSignal.timeout(2800),
    cache: "no-store",
  });
  if (!r.ok) throw Error("Market data unavailable");
  return r.json();
}
async function pairs(units: string[]) {
  const list = await json<Pair[]>("https://api.dexscreener.com/tokens/v1/cardano/" + units.join(","));
  return list
    .filter((p) => p.chainId === "cardano" && units.includes(p.baseToken?.address) && valid(Number(p.priceUsd)) && valid(p.liquidity?.usd))
    .sort((a, b) => b.liquidity!.usd! - a.liquidity!.usd!);
}
async function read(): Promise<Price | null> {
  try {
    const j = await json<{ value?: { price: number } | null; price?: number }>(base + "/ada-price?currency=usd");
    const adaUsd = j.value?.price ?? j.price;
    if (valid(adaUsd)) return { adaUsd, source: "Minswap", at: Date.now() };
  } catch {}
  try {
    const p = (await pairs([MIN])).find(
      (p) => p.quoteToken?.address === "0x" && p.quoteToken.symbol === "ADA" && valid(Number(p.priceNative)),
    );
    const adaUsd = p && Number(p.priceUsd) / Number(p.priceNative);
    if (valid(adaUsd)) return { adaUsd, source: "DexScreener", at: Date.now() };
  } catch {}
  return null;
}
type Cache = { value: Price | null; checked: number; pending?: Promise<Price | null>; assets: Map<string, AssetPrice> };
const g = globalThis as unknown as { __ykRates?: Cache };
const cache: Cache = (g.__ykRates ??= { value: null, checked: 0, assets: new Map() });
export async function adaPrice(_network: Network): Promise<Price | null> {
  if (Date.now() - cache.checked < 60000 && (!cache.value || Date.now() - cache.value.at < 600000)) return cache.value;
  return (cache.pending ??= read()
    .then((fresh) => {
      cache.checked = Date.now();
      if (fresh || !cache.value || Date.now() - cache.value.at >= 600000) cache.value = fresh;
      return cache.value;
    })
    .finally(() => {
      cache.pending = undefined;
    }));
}

// Never use ticker matches or mainnet pools to value assets on a different ledger.
export async function assetPrices(network: Network, units: string[]) {
  if (network !== "mainnet") return new Map<string, AssetPrice>();
  const wanted = [...new Set(units.filter((u) => /^[a-f0-9]{56}([a-f0-9]{2}){0,32}$/.test(u)))];
  const stale = wanted.filter((u) => Date.now() - (cache.assets.get(u)?.at ?? 0) > 60000);
  while (stale.length) {
    const batch = stale.splice(0, 20);
    const found = new Map<string, AssetPrice>();
    try {
      const { tokens } = await json<{ tokens: TokenQuote[] }>(base + "/tokens", { query: "", only_verified: false, assets: batch });
      for (const t of tokens)
        if (batch.includes(t.token_id))
          found.set(t.token_id, {
            usd: valid(t.price_by_usd) ? t.price_by_usd : null,
            logo: t.logo?.startsWith("https://static.minswap.org/") ? t.logo : undefined,
            source: "Minswap",
            at: Date.now(),
            decimals: t.decimals,
          });
    } catch {}
    const missing = batch.filter((u) => !found.get(u)?.usd);
    if (missing.length)
      try {
        for (const p of await pairs(missing)) {
          const unit = p.baseToken.address;
          if (!found.get(unit)?.usd)
            found.set(unit, { ...found.get(unit), usd: Number(p.priceUsd), source: "DexScreener", at: Date.now() });
        }
      } catch {}
    for (const [unit, q] of found) if (q.usd || !cache.assets.has(unit)) cache.assets.set(unit, q);
  }
  const result = new Map<string, AssetPrice>();
  for (const unit of wanted) {
    const q = cache.assets.get(unit);
    if (q && Date.now() - q.at < 600000) result.set(unit, q);
  }
  return result;
}

export async function pricedBalances(network: Network, balances: { unit: string; quantity: string }[], ada: Price | null, tokens:Token[]=[]) {
  const prices = await assetPrices(
    network,
    balances.map((b) => b.unit),
  );
  if(network!=="mainnet"&&ada)await Promise.all(tokens.filter(t=>balances.some(b=>b.unit===t.unit)).map(async t=>{
   const current=await reserveQuote(network,t.unit,t.decimals).catch(()=>null);
   if(current)prices.set(t.unit,{usd:current.adaPerToken*ada.adaUsd,decimals:t.decimals,source:"Minswap V2 pool",at:ada.at});
  }));
  return balances.map(({ unit, quantity }) => {
    const quote = prices.get(unit);
    const registered=tokens.find(t=>t.unit===unit);
    const token = registered ?? tokenOf(unit, { decimals: quote?.decimals });
    const rate = unit === "lovelace" ? ada?.adaUsd : quote?.usd;
    const amount = rate == null || (unit!=="lovelace"&&!registered&&quote?.decimals===undefined) ? null : (Number(quantity) * rate) / 10 ** token.decimals;
    return { unit, quantity, token, logo: quote?.logo, amount, source: quote?.source ?? ada?.source, at: quote?.at ?? ada?.at };
  });
}
