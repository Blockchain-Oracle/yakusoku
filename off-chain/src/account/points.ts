// Points per purchase (`purchase_points(A)`): a payment into the account's
// wallet mints the points it earns at the terms' rate, to wherever the payer
// sends them. Anyone may burn points they hold.

import {
  type BuiltTx,
  collateral,
  mConStr0,
  mConStr1,
  minCoin,
  mint,
  output,
  referenceInput,
  type TxBuilder,
  type TxWallet,
} from "@meshsdk/core";

import { ownCollateral } from "./collateral.js";
import { type PointsTerms, unitOf } from "./data.js";
import { homeParts } from "./deposit.js";
import { Refused } from "./pay.js";
import type { Loaded } from "./state.js";

/** What a payment of `paid` earns: rounded down, as the policy counts it. */
export const pointsEarned = (p: PointsTerms, paid: bigint) => (paid * p.numerator) / p.denominator;

/** The account's points token, when its terms give points. */
export function pointsUnit(loaded: Loaded): string | null {
  const p = loaded.terms.record.points;
  return p ? loaded.scripts.scripts.points.hash + p.name : null;
}

/**
 * Pays `pay` into the account and mints the points it earns to `to`. The
 * deposit allow list must take what is paid.
 */
export async function buildPurchase(
  builder: TxBuilder,
  loaded: Loaded,
  pay: Record<string, bigint>,
  to: string,
  payer: TxWallet,
): Promise<{ tx: BuiltTx; points: bigint }> {
  const p = loaded.terms.record.points;
  if (!p) throw new Refused("no points", "This account doesn't give points.");
  const points = pointsEarned(p, pay[unitOf(p.paidIn)] ?? 0n);
  if (points <= 0n) throw new Refused("points need a matching payment into the account", "This payment is too small to earn a point.");
  const policy = loaded.scripts.scripts.points;
  const { params } = await builder.chain();
  const value: Record<string, bigint> = { [policy.hash + p.name]: points };
  value.lovelace = minCoin(output({ address: to, value }), params);
  const col = await ownCollateral(payer);
  const tx = await builder.build(
    [
      referenceInput({ utxo: loaded.control.utxo }),
      referenceInput({ utxo: loaded.terms.utxo }),
      homeParts(loaded, new Map(Object.entries(pay))),
      mint.plutus({ script: { code: policy.code, version: policy.version }, redeemer: { data: mConStr0([]) }, assets: { [p.name]: points } }),
      output({ address: to, value }),
      col.part,
    ],
    { payer, canSelect: col.canSelect },
  );
  return { tx, points };
}

/** Burns `amount` of the account's points from the payer's wallet. */
export async function buildBurnPoints(builder: TxBuilder, loaded: Loaded, amount: bigint, payer: TxWallet): Promise<BuiltTx> {
  const p = loaded.terms.record.points;
  if (!p) throw new Refused("no points", "This account doesn't give points.");
  const policy = loaded.scripts.scripts.points;
  const col = await ownCollateral(payer);
  return builder.build(
    [
      mint.plutus({ script: { code: policy.code, version: policy.version }, redeemer: { data: mConStr1([]) }, assets: { [p.name]: -amount } }),
      col.part,
    ],
    { payer, canSelect: col.canSelect },
  );
}
