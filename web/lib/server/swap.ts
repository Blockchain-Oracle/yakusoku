// Buying and selling a project's token through its Minswap V2 pool. The wallet signs a market order
// to Minswap's order contract; Minswap's batcher fills it against the pool (usually within a
// minute) and pays the result to the same wallet. Yakusoku never holds the funds: it only builds the
// order and reads the pool. The pool's history (every state it passed through) gives the price
// series and the trade list.
import "server-only";
import type { Network } from "../networks";
import { decodeAddress, hexToBech32 } from "../address";
import { dexConfig, lpName, reserveQuote } from "./minswap";
import { offchain } from "./offchain";
import { getChain } from "./chain";
import { payerFor, type PayerInput } from "./opening";
import { loadProject, projectRow } from "./accounts";

type Live = "preprod" | "mainnet";
const live = (n: Network): Live | null => (n === "preprod" || n === "mainnet" ? n : null);

/** Minswap's order contract with the sender's stake key (or none), as a bech32 address. */
export function orderAddress(n: Live, orderHash: string, stakeHash: string | null) {
  const id = n === "mainnet" ? 1 : 0;
  const header = (stakeHash ? 0x10 : 0x70) | id;
  return hexToBech32(header.toString(16).padStart(2, "0") + orderHash + (stakeHash ?? ""));
}

export type SwapInput = { unit: string; side: "buy" | "sell"; amount: string; min: string };

export async function buildSwap(network: Network, slug: string, a: SwapInput, input: PayerInput) {
  const n = live(network);
  if (!n) throw new Error("Trading runs on Minswap: open this token on Preprod or Mainnet.");
  if (input.kind !== "browser") throw new Error("Connect a browser wallet to trade.");
  if (a.side !== "buy" && a.side !== "sell") throw new Error("Choose buy or sell.");
  if (!/^\d{1,30}$/.test(a.amount) || !/^\d{1,30}$/.test(a.min)) throw new Error("Enter an amount.");
  const row = await projectRow(network, slug);
  if (!row || row.state !== "open") throw new Error("This project is unavailable.");
  const { view } = await loadProject(row);
  if (!view.tokens.some((t) => t.unit === a.unit)) throw new Error("This token doesn't belong to this project.");
  const dex = await dexConfig(network);
  const pool = dex ? await reserveQuote(network, a.unit, 0, { fresh: true }) : null;
  if (!dex || !pool) throw new Error("This token has no Minswap pool yet, so it can't be traded.");
  const lib = await offchain();
  const amountIn = BigInt(a.amount),
    minReceive = BigInt(a.min);
  const out =
    a.side === "buy" ? lib.swapOut(pool.ada, pool.tokens, amountIn, pool.feeA) : lib.swapOut(pool.tokens, pool.ada, amountIn, pool.feeB);
  if (minReceive > out) throw new Error("The price moved since your quote. Check the new amount and try again.");
  const sender = decodeAddress(input.address);
  if (!sender || !sender.keyPayment) throw new Error("Trade from a regular wallet address.");
  const consts = lib.MINSWAP_V2[n];
  const chain = await getChain(network);
  const built = await lib.buildSwapOrder(
    chain.builder,
    {
      orderAddress: orderAddress(n, consts.orderHash, sender.stakeHash),
      sender: { paymentHash: sender.paymentHash, stakeHash: sender.stakeHash },
      unit: a.unit,
      lpPolicy: dex.hashes.authen,
      lpName: lpName(a.unit),
      side: a.side,
      amountIn,
      minReceive,
    },
    await payerFor(network, input),
  );
  return { tx: built.tx, txHash: built.txHash, fee: built.fee };
}

// ---- The pool's history, from Koios (public, no key) -------------------------------------------

type KoiosOut = {
  payment_addr: { bech32: string };
  inline_datum: { value: { fields?: { int?: number | string }[] } } | null;
  asset_list: { policy_id: string; asset_name: string | null; quantity: string }[] | null;
};
// tx_info names its time tx_timestamp; asset_txs names it block_time. Times come from the asset_txs list.
type KoiosTx = { tx_hash: string; outputs: KoiosOut[] };
export type PoolPoint = { at: number; ada: string; tokens: string; hash: string };
export type Trade = { at: number; side: "buy" | "sell"; ada: string; tokens: string; hash: string };
export type PoolHistory = { points: PoolPoint[]; trades: Trade[] };

const g = globalThis as unknown as { __ykPoolHistory?: Map<string, { at: number; value: PoolHistory }> };

async function koios<T>(n: Live, path: string, body?: unknown): Promise<T> {
  const r = await fetch("https://" + (n === "preprod" ? "preprod" : "api") + ".koios.rest/api/v1/" + path, {
    method: body ? "POST" : "GET",
    headers: { accept: "application/json", ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(9000),
    cache: "no-store",
  });
  if (!r.ok) throw Error("Cardano data unavailable (" + r.status + ")");
  return (await r.json()) as T;
}

/** Every state the token's pool has been in (newest 60), and the swaps between them. */
export async function poolHistory(network: Network, unit: string): Promise<PoolHistory | null> {
  const n = live(network);
  const dex = n ? await dexConfig(network) : null;
  if (!n || !dex) return null;
  const lp = lpName(unit),
    lpUnit = dex.hashes.authen + lp;
  const cache = (g.__ykPoolHistory ??= new Map());
  const hit = cache.get(network + lpUnit);
  if (hit && Date.now() - hit.at < 20_000) return hit.value;
  try {
    const txs = await koios<{ tx_hash: string; block_time: number }[]>(
      n,
      `asset_txs?_asset_policy=${dex.hashes.authen}&_asset_name=${lp}&_history=true`,
    );
    const recent = txs.sort((a, b) => b.block_time - a.block_time).slice(0, 60);
    const info = recent.length ? await koios<KoiosTx[]>(n, "tx_info", { _tx_hashes: recent.map((t) => t.tx_hash), _assets: true, _scripts: true }) : [];
    const when = new Map(recent.map((t) => [t.tx_hash, t.block_time * 1000]));
    const points: PoolPoint[] = [];
    for (const t of info) {
      const at = when.get(t.tx_hash);
      if (at === undefined || !Number.isFinite(at)) continue;
      const o = t.outputs.find(
        (x) => x.payment_addr.bech32 === dex.poolAddress && x.asset_list?.some((a) => a.policy_id === dex.hashes.authen && a.asset_name === lp),
      );
      const f = o?.inline_datum?.value?.fields;
      if (!f || f[4]?.int === undefined || f[5]?.int === undefined) continue;
      points.push({ at, ada: String(BigInt(f[4].int)), tokens: String(BigInt(f[5].int)), hash: t.tx_hash });
    }
    points.sort((a, b) => a.at - b.at);
    const trades: Trade[] = [];
    for (let i = 1; i < points.length; i++) {
      const dAda = BigInt(points[i]!.ada) - BigInt(points[i - 1]!.ada),
        dTok = BigInt(points[i]!.tokens) - BigInt(points[i - 1]!.tokens);
      if (dAda > 0n && dTok < 0n) trades.push({ at: points[i]!.at, side: "buy", ada: String(dAda), tokens: String(-dTok), hash: points[i]!.hash });
      else if (dAda < 0n && dTok > 0n) trades.push({ at: points[i]!.at, side: "sell", ada: String(-dAda), tokens: String(dTok), hash: points[i]!.hash });
    }
    const value = { points, trades: trades.reverse() };
    cache.set(network + lpUnit, { at: Date.now(), value });
    return value;
  } catch {
    return hit?.value ?? null;
  }
}

/** Whether Minswap has taken an order yet: its output at the order contract is spent once filled or refunded. */
export async function orderState(network: Network, txHash: string): Promise<"waiting" | "open" | "done"> {
  const n = live(network);
  if (!n || !/^[0-9a-f]{64}$/.test(txHash)) return "waiting";
  const lib = await offchain();
  const orderHash = lib.MINSWAP_V2[n].orderHash;
  const outs = await koios<{ tx_hash: string; tx_index: number; address: string; is_spent: boolean }[]>(n, "utxo_info", {
    _utxo_refs: [0, 1, 2].map((i) => txHash + "#" + i),
  }).catch(() => []);
  const order = outs.find((o) => decodeAddress(o.address)?.paymentHash === orderHash);
  if (!order) return "waiting";
  return order.is_spent ? "done" : "open";
}

// ---- Your orders: what's still waiting at Minswap's order contract, and taking it back ---------

export type OpenOrder = { ref: string; at: number; side: "buy" | "sell"; amount: string; min: string };

type KoiosUtxo = {
  tx_hash: string;
  tx_index: number;
  block_time: number;
  inline_datum: { value: { fields?: unknown[] } } | null;
};
type DataNode = { fields?: DataNode[]; constructor?: number; bytes?: string; int?: number | string };

/** The orders this wallet has waiting for this token's pool. */
export async function openOrders(network: Network, address: string, unit: string): Promise<OpenOrder[]> {
  const n = live(network);
  const who = decodeAddress(address);
  const dex = n ? await dexConfig(network) : null;
  if (!n || !who || !who.keyPayment || !dex) return [];
  const lib = await offchain();
  const at = orderAddress(n, lib.MINSWAP_V2[n].orderHash, who.stakeHash);
  const lp = lpName(unit);
  const rows = await koios<KoiosUtxo[]>(n, "address_utxos", { _addresses: [at], _extended: true }).catch(() => []);
  const out: OpenOrder[] = [];
  for (const u of rows) {
    const f = (u.inline_datum?.value as DataNode | undefined)?.fields;
    if (!f) continue;
    const canceller = f[0]?.fields?.[0]?.bytes;
    const pool = f[5]?.fields;
    const step = f[6];
    if (canceller !== who.paymentHash || pool?.[0]?.bytes !== dex.hashes.authen || pool?.[1]?.bytes !== lp) continue;
    if (step?.constructor !== 0 || !step.fields) continue; // only SwapExactIn, the kind this app places
    const [direction, amount, min] = step.fields;
    out.push({
      ref: u.tx_hash + "#" + u.tx_index,
      at: u.block_time * 1000,
      side: direction?.constructor === 1 ? "buy" : "sell",
      amount: String(amount?.fields?.[0]?.int ?? "0"),
      min: String(min?.int ?? "0"),
    });
  }
  return out.sort((a, b) => b.at - a.at);
}

export async function buildSwapCancel(network: Network, a: { order: string }, input: PayerInput) {
  const n = live(network);
  if (!n) throw new Error("Minswap orders live on Preprod and Mainnet.");
  if (input.kind !== "browser") throw new Error("Connect the wallet that placed the order.");
  if (!/^[0-9a-f]{64}#\d{1,3}$/.test(a.order)) throw new Error("Unknown order.");
  const who = decodeAddress(input.address);
  if (!who || !who.keyPayment) throw new Error("Connect the wallet that placed the order.");
  const lib = await offchain();
  const chain = await getChain(network);
  const built = await lib.buildCancelSwapOrder(chain.builder, { order: a.order, network: n, owner: who.paymentHash }, await payerFor(network, input));
  return { tx: built.tx, txHash: built.txHash, fee: built.fee };
}
