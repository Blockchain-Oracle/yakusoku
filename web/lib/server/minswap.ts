import "server-only";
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
const preprod: Dex = {
  network: "preprod",
  poolStakeKey: "83ec96719dc0591034b78e472d6f477446261fec4bc517fa4d047f02",
  factoryAddress: "addr_test1zphz8lsh9dd4pc4dtxk7m8hg6jy0wnrlg6r0jxcrygs2mtvrajt8r8wqtygrfduwgukk73m5gcnplmztc5tl5ngy0upqjgg24z",
  hashes: {
    authen: "d6aae2059baee188f74917493cf7637e679cd219bdfbbf4dcbeb1d0b",
    factory: "6e23fe172b5b50e2ad59aded9ee8d488f74c7f4686f91b032220adad",
    pool: "d6ba9b7509eac866288ff5072d2a18205ac56f744bc82dcd808cb8fe",
    poolBatching: "fb39ea6bb975ea6de4a2c51572234dc584c89beccc09a49934389e51",
  },
  refs: {
    factory: { txHash: "9741d59656e9ad54f197b0763482eede9a6fa1616c4547797eee6617f92a1396", outputIndex: 0 },
    authen: { txHash: "c429b8ee27e5761ba8714e26e3a5899886cd28d136d43e969d4bc1acf0f72d4a", outputIndex: 0 },
  },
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

export async function reserveQuote(n: Network, unit: string, decimals: number) {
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
