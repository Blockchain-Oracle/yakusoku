// Create an ADA/native-asset Minswap V2 pool as part of one account payment.
// Factory funds and freshly minted tokens never count as treasury outflow.
import { minCoin, output, mConStr0, mConStr1, mint, spend, type PartEntry, type UTxO } from "@meshsdk/core";
import { bytes, constr, decode, int } from "./data.js";
import { type Loaded, valueOf } from "./state.js";
import type { Payout } from "./pay.js";
import { vestingPayout } from "./vesting.js";

type Ref = { txHash: string; outputIndex: number };
export type PoolPair = {
  unit: string;
  lpUnit: string;
  poolAddress: string;
  factoryAddress: string;
  hashes: { factory: string; authen: string; poolBatching: string };
  refs: { factory: Ref; authen: Ref };
};
const MAX = 9223372036854775807n;
const POOL_ADA = 4500000n;
export function initialPoolLiquidity(a: bigint, b: bigint) {
  if (a <= 0n || b <= 0n || a > MAX || b > MAX) throw Error("Choose positive reserves within the token supply.");
  const product = a * b;
  let lo = 0n,
    hi = MAX;
  while (lo + 1n < hi) {
    const mid = (lo + hi) / 2n;
    if (mid * mid >= product) hi = mid;
    else lo = mid;
  }
  if (hi <= 10n) throw Error("Increase the reserves to cover the first 10 LP tokens.");
  return hi;
}

export function poolReserves(pair: PoolPair, pools: UTxO[]) {
  for (const u of pools) {
    try {
      const v = valueOf(u);
      if (u.output.address !== pair.poolAddress || v.get(pair.hashes.authen + "4d5350") !== 1n || !v.has(pair.lpUnit)) continue;
      const f = constr(decode(u.output.plutusData!)).fields;
      const asset = (i: number) =>
        constr(f[i]!)
          .fields.map((x) => bytes(x))
          .join("");
      if (asset(1) !== "" || asset(2) !== pair.unit) continue;
      const ada = int(f[4]!),
        tokens = int(f[5]!);
      if (ada <= 0n || tokens <= 0n || (v.get("lovelace") ?? 0n) < ada + POOL_ADA || (v.get(pair.unit) ?? 0n) < tokens) continue;
      return { ada, tokens, liquidity: int(f[3]!), feeA: int(f[6]!), feeB: int(f[7]!), ref: u.input };
    } catch {
      continue;
    }
  }
  return null;
}
function interval(pair: PoolPair, outputs: UTxO[]) {
  const lp = pair.lpUnit.slice(56);
  for (const u of outputs) {
    if (u.output.address !== pair.factoryAddress || valueOf(u).get(pair.hashes.authen + "4d5346") !== 1n) continue;
    const [head, tail] = constr(decode(u.output.plutusData!)).fields.map((x) => bytes(x));
    if (head && tail && head < lp && lp < tail) return { u, head, tail };
  }
  throw Error("No matching factory interval. Refresh to check whether the pool already exists.");
}
export function poolPlan(
  loaded: Loaded,
  pair: PoolPair,
  factories: UTxO[],
  ada: bigint,
  tokens: bigint,
  unlock: number,
  params: Parameters<typeof minCoin>[1],
) {
  const { u, head, tail } = interval(pair, factories);
  const { hashes, refs, lpUnit, unit } = pair;
  const name = lpUnit.slice(56);
  const factory = hashes.authen + "4d5346",
    nft = hashes.authen + "4d5350";
  const a = mConStr0(["", ""]),
    b = mConStr0([unit.slice(0, 56), unit.slice(56)]);
  const liquidity = initialPoolLiquidity(ada, tokens),
    lp = liquidity - 10n;
  const lock = vestingPayout(loaded, {
    beneficiary: { kind: "script", hash: loaded.scripts.scripts.home.hash },
    amounts: [{ asset: { policy: hashes.authen, name }, total: lp }],
    start: unlock - 1,
    end: unlock,
    recovery: unlock + 1000,
  });
  const parts: PartEntry[] = [
    spend.plutus({
      utxo: u,
      script: { reference: refs.factory, scriptHash: hashes.factory, version: "V2" },
      redeemer: { data: mConStr0([a, b]) },
    }),
    mint.plutus({
      script: { reference: refs.authen, scriptHash: hashes.authen, version: "V2" },
      assets: { [name]: MAX, "4d5346": 1n, "4d5350": 1n },
      redeemer: { data: mConStr1([]) },
    }),
  ];
  const payouts: Payout[] = [
    {
      address: pair.poolAddress,
      assets: { lovelace: ada + POOL_ADA, [unit]: tokens },
      keeps: { [lpUnit]: MAX - lp, [nft]: 1n },
      datum: {
        type: "inline",
        data: mConStr0([
          mConStr0([mConStr1([hashes.poolBatching])]),
          a,
          b,
          liquidity,
          ada,
          tokens,
          30n,
          30n,
          mConStr1([]),
          mConStr0([]),
        ]),
      },
    },
    {
      address: pair.factoryAddress,
      assets: {},
      keeps: { [factory]: 1n, lovelace: valueOf(u).get("lovelace")! },
      datum: { type: "inline", data: mConStr0([head, name]) },
    },
    { address: pair.factoryAddress, assets: {}, keeps: { [factory]: 1n }, datum: { type: "inline", data: mConStr0([name, tail]) } },
    { ...lock, assets: {}, keeps: { [lpUnit]: lp } },
  ];
  // Include each minimum in the draft so the review reconciles with the treasury debit.
  for (const item of payouts) {
    const value = { ...item.keeps, ...item.assets };
    const floor = minCoin(output({ address: item.address, value, datum: item.datum }), params);
    if ((value.lovelace ?? 0n) < floor) item.assets.lovelace = floor - (item.keeps?.lovelace ?? 0n);
  }
  return { payouts, parts, lp, factoryRef: u.input };
}
