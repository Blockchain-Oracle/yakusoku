import "server-only";
import preprod from "./preprod-minswap.json";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { getConfig } from "./config";
import { hexToBech32 } from "../address";
import type { Network } from "../networks";
import type { AccountView } from "./accounts";
type Ref = { txHash: string; outputIndex: number };
export type Dex = {
  network: string;
  poolStakeKey: string;
  factoryAddress: string;
  hashes: { authen: string; pool: string; poolBatching: string; factory: string };
  refs: { factory: Ref; authen: Ref };
};
const sha3 = (hex: string) => createHash("sha3-256").update(Buffer.from(hex, "hex")).digest("hex");
export const lpName = (unit: string) => sha3(sha3("") + sha3(unit));
export async function dexConfig(n: Network) {
  if (n === "mainnet") return null;
  const d: Dex | null =
    n === "preprod"
      ? preprod
      : await readFile(join(/*turbopackIgnore: true*/ getConfig().dataDir, "devnet-minswap.json"), "utf8")
          .then((x) => JSON.parse(x))
          .catch(() => null);
  if (
    !d ||
    d.network !== n ||
    ![d.poolStakeKey, d.hashes?.authen, d.hashes?.factory, d.hashes?.pool, d.hashes?.poolBatching].every((s) =>
      /^[0-9a-f]{56}$/.test(s),
    )
  )
    return null;
  const factoryAddress = hexToBech32(n === "devnet" ? "70" + d.hashes.factory : "10" + d.hashes.factory + d.poolStakeKey);
  if (factoryAddress !== d.factoryAddress) return null;
  return { hashes: d.hashes, refs: d.refs, factoryAddress, poolAddress: hexToBech32("10" + d.hashes.pool + d.poolStakeKey) };
}
export async function marketTerms(view: AccountView, unit: string) {
  const d = await dexConfig(view.network);
  if (!d || !view.tokens.some((x) => x.unit === unit)) return null;
  const lp = lpName(unit),
    lpUnit = d.hashes.authen + lp;
  const listed = view.ref.settings.payees;
  const destinations = [d.factoryAddress, d.poolAddress];
  const deposits = structuredClone(view.ref.settings.deposits) as [string, string[]][];
  const current = deposits.find(([policy]) => policy === d.hashes.authen);
  const ready = (!listed || destinations.every((a) => listed.includes(a))) && !!current?.[1].includes(lp);
  if (!current) deposits.push([d.hashes.authen, [lp]]);
  else if (!current[1].includes(lp)) current[1].push(lp);
  return { ...d, lpUnit, ready, settings: { deposits, payees: listed ? [...new Set([...listed, ...destinations])] : null } };
}

import { offchain } from "./offchain";
import { getChain } from "./chain";

type Quote = Awaited<ReturnType<typeof readReserves>>;
const rq = globalThis as unknown as { __ykReserves?: Map<string, { at: number; value: Promise<Quote>; refreshing?: boolean }> };

/**
 * The pool's reserves and price, read at most every 15 s: every page that shows a token's value
 * asks, and a chain read costs 300–600 ms. Up to two minutes old, the last read is served while a
 * new one runs behind it. `fresh` reads now (a trade's last check). "No pool" is never kept, so a
 * pool shows the moment it opens.
 */
export async function reserveQuote(n: Network, unit: string, decimals: number, opts: { fresh?: boolean } = {}): Promise<Quote> {
  const cache = (rq.__ykReserves ??= new Map());
  const key = n + "/" + unit + "/" + decimals;
  const hit = cache.get(key);
  const age = hit ? Date.now() - hit.at : Infinity;
  if (hit && !opts.fresh && age < 120_000) {
    if (age >= 15_000 && !hit.refreshing) {
      hit.refreshing = true;
      const next = readReserves(n, unit, decimals);
      void next.then(
        (v) => {
          if (cache.get(key) === hit) v ? cache.set(key, { at: Date.now(), value: next }) : cache.delete(key);
        },
        () => {
          hit.refreshing = false;
        },
      );
    }
    return hit.value;
  }
  const value = readReserves(n, unit, decimals);
  const entry = { at: Date.now(), value };
  cache.set(key, entry);
  void value.then(
    (v) => {
      if (!v && cache.get(key) === entry) cache.delete(key);
    },
    () => {
      if (cache.get(key) === entry) cache.delete(key);
    },
  );
  return value;
}

async function readReserves(n: Network, unit: string, decimals: number) {
  const config = await dexConfig(n);
  if (!config) return null;
  const { utxosAt, poolReserves } = await offchain();
  const chain = await getChain(n);
  const lpUnit = config.hashes.authen + lpName(unit);
  const outputs =
    n === "devnet"
      ? await utxosAt(chain.provider, config.poolAddress)
      : await chain.provider.fetchAddressUTxOs(config.poolAddress, lpUnit);
  const pool = poolReserves({ ...config, unit, lpUnit }, outputs);
  if (!pool) return null;
  const adaPerToken = Number(pool.ada) / 1e6 / (Number(pool.tokens) / 10 ** decimals);
  return { ...pool, adaPerToken, lpUnit, address: config.poolAddress };
}
