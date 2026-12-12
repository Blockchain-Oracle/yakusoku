import "server-only";
import { clean } from "../format";


// Public mainnet asset identifiers. An identically named asset, or a testnet
// asset with the same policy bytes, must never inherit a pool's price.
const units = {
  iagon: "5d16cc1a177b5d9ba9cfa9793b07e60f1fb70fea1f8aef064415d114494147",
  "liqwid-finance": "da8c30857834c6ae7203935b89278c532b3995245295456f993e1d244c51",
  minswap: "29d222ce763455e3d7a09a665ce554f00ac89d2e99a1a83d267170c64d494e",
  snek: "279c909f348e533da5808898f87f9a14bb2c3dfbbacccd631d927a3f534e454b",
  sundaeswap: "9a9693a9a37912a5097918f97918d15240c92ab729a0b7c4aa144d7753554e444145",
  "world-mobile-token": "e5a42a1a1d3d1da71b0449663c32798725888d2eb0843c4dabeca05a576f726c644d6f62696c65546f6b656e58",
};

type PoolPair = {
  chainId: string;
  dexId: string;
  url: string;
  baseToken: { address: string; name: string; symbol: string };
  quoteToken: { address: string; symbol: string };
  priceNative: string;
  priceChange?: { h24?: number };
  volume?: { h24?: number };
  liquidity?: { usd?: number };
};
// Keep the original read time with the data. Never re-label cached quotes as fresh.
async function rows<T>(url: string) {
  const response = await fetch(url, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(6200),
    next: { revalidate: 60 },
  });
  if (!response.ok) throw new Error("Provider unavailable");
  const result: unknown = await response.json();
  if (!Array.isArray(result)) throw new Error("Missing provider result");
  const at = Date.parse(response.headers.get("date") ?? "");
  return { items: result as T[], at: Number.isFinite(at) ? at : null };
}
export async function marketPools() {
  const result = await Promise.all(
    Object.values(units).map(async (unit) => {
      try {
        const { items, at } = await rows<PoolPair>("https://api.dexscreener.com/token-pairs/v1/cardano/" + unit);
        const pair = items
          .filter(
            (p) =>
              p?.chainId === "cardano" &&
              p.baseToken?.address === unit &&
              p.quoteToken?.address === "0x" &&
              p.quoteToken.symbol === "ADA" &&
              /^https:\/\/dexscreener\.com\/cardano\/[a-z0-9]+$/i.test(p.url) &&
              /^\d+(?:\.\d+)?$/.test(p.priceNative) &&
              Number(p.priceNative) > 0 &&
              Number.isFinite(p.liquidity?.usd),
          )
          .sort((a, b) => b.liquidity!.usd! - a.liquidity!.usd!)[0];
        if (!pair) return null;
        const number = (n?: number) => (typeof n === "number" && Number.isFinite(n) ? n : null);
        return {
          unit,
          name: clean(pair.baseToken.name, 50),
          symbol: clean(pair.baseToken.symbol, 20),
          dex: clean(pair.dexId, 28),
          price: pair.priceNative,
          usd: pair.liquidity!.usd!,
          volume: number(pair.volume?.h24),
          change: number(pair.priceChange?.h24),
          url: pair.url,
          at,
        };
      } catch {
        return null;
      }
    }),
  );
  return { pairs: result.filter((p) => p !== null), unavailable: result.filter((p) => !p).length };
}
