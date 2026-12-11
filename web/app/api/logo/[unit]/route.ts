// Token logos (SHELL-09), from our own origin: ada and USDM (tUSDM shows USDM's mark) from
// CoinGecko, any other token from its registry entry on the chain provider. Served as an image
// only (sandboxed, no sniffing), cached for a day; a token without a logo answers 404 and the page
// shows its ticker instead.

import { TUSDM, USDM, isNetwork } from "@/lib/networks";
import { getChain } from "@/lib/server/chain";

export const dynamic = "force-dynamic";

const COINGECKO: Record<string, string> = { lovelace: "cardano", [USDM]: "usdm-2", [TUSDM]: "usdm-2" };
const g = globalThis as unknown as { __ykLogos?: Map<string, Promise<{ type: string; bytes: ArrayBuffer } | null>> };
const MAX = 256 * 1024;

async function fromCoinGecko(id: string) {
  const r = await fetch(`https://api.coingecko.com/api/v3/coins/${id}?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false`, {
    signal: AbortSignal.timeout(8_000),
  });
  if (!r.ok) return null;
  const url = ((await r.json()) as { image?: { small?: string } }).image?.small;
  if (!url || !/^https:\/\/(coin-images|assets)\.coingecko\.com\//.test(url)) return null;
  const img = await fetch(url, { signal: AbortSignal.timeout(8_000) });
  const type = img.headers.get("content-type") ?? "";
  if (!img.ok || !/^image\/(png|jpeg|webp|gif)$/.test(type)) return null;
  const bytes = await img.arrayBuffer();
  return bytes.byteLength <= MAX ? { type, bytes } : null;
}

async function fromRegistry(network: string, unit: string) {
  if (!isNetwork(network)) return null;
  const chain = await getChain(network);
  const a = (await chain.provider.get(`assets/${unit}`).catch(() => null)) as { metadata?: { logo?: string } } | null;
  const b64 = a?.metadata?.logo;
  if (!b64 || b64.length > MAX * 1.4) return null;
  const bytes = Buffer.from(b64, "base64");
  // PNG only, as the registry specifies.
  if (bytes.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") return null;
  return { type: "image/png", bytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer };
}

export async function GET(request: Request, { params }: { params: Promise<{ unit: string }> }) {
  const { unit } = await params;
  if (unit !== "lovelace" && !/^[0-9a-f]{56,120}$/.test(unit)) return new Response("Not a unit", { status: 400 });
  const network = new URL(request.url).searchParams.get("network") ?? "preprod";
  const key = `${COINGECKO[unit] ?? `${network}:${unit}`}`;
  g.__ykLogos ??= new Map();
  let p = g.__ykLogos.get(key);
  if (!p) {
    p = (COINGECKO[unit] ? fromCoinGecko(COINGECKO[unit]) : fromRegistry(network, unit)).catch(() => null);
    g.__ykLogos.set(key, p);
    // A miss is retried after ten minutes.
    void p.then((x) => !x && setTimeout(() => g.__ykLogos?.delete(key), 600_000));
  }
  const logo = await p;
  if (!logo) return new Response("No logo", { status: 404, headers: { "cache-control": "public, max-age=600" } });
  return new Response(logo.bytes, {
    headers: {
      "content-type": logo.type,
      "cache-control": "public, max-age=86400, immutable",
      "content-security-policy": "default-src 'none'; sandbox",
      "x-content-type-options": "nosniff",
    },
  });
}
