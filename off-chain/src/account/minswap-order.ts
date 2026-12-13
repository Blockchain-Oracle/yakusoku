// A Minswap V2 market order: the wallet pays its ada (a buy) or its tokens (a sell) to Minswap's
// order contract with the order's terms in an inline datum. Minswap's batcher fills it against the
// pool, usually within a minute, and sends the result back to the same wallet; if the price has
// moved past the minimum, the order is refunded instead (kill on failure). The datum layout follows
// the official SDK (minswap/sdk src/types/order.ts, OrderV2.Datum) field for field.
import { type BuiltTx, guard, mConStr0, mConStr1, message, output, type Payer, spend, type TxBuilder } from "@meshsdk/core";

/** Minswap V2's order script and LP policy (minswap/sdk DexV2Constant.CONFIG). */
export const MINSWAP_V2 = {
  preprod: {
    orderHash: "da9525463841173ad1230b1d5a1b5d0a3116bbdeb4412327148a1b7a",
    lpPolicy: "d6aae2059baee188f74917493cf7637e679cd219bdfbbf4dcbeb1d0b",
    /** Where Minswap keeps the order script on chain (DexV2Constant.DEPLOYED_SCRIPTS). */
    orderScript: { txHash: "8c98f0530cba144d264fbd2731488af25257d7ce6a0cd1586fc7209363724f03", outputIndex: 0 },
  },
  mainnet: {
    orderHash: "c3e28c36c3447315ba5a56f33da6a6ddc1770a876a8d9f0cb3a97c4c",
    lpPolicy: "f5808c2c990d86da54bfc97d89cee6efa20cd8461616359478d96b4c",
    orderScript: { txHash: "cf4ecddde0d81f9ce8fcc881a85eb1f8ccdaf6807f03fea4cd02da896a621776", outputIndex: 0 },
  },
} as const;

/** The most Minswap's batcher may take per V2 order; the unused part comes back with the result. */
export const MINSWAP_ORDER_FEE = 2_000_000n;
/**
 * The ADA an order holds on top of the swap and the fee, so the batcher can send the result home
 * (an output carrying tokens needs ADA of its own). It comes back with the result. Minswap's own
 * orders hold it (amount + 2 + 2); an order without it sits at the contract and is never filled.
 */
export const MINSWAP_ORDER_DEPOSIT = 2_000_000n;
/** The pool fee is a numerator over this (30 = 0.3 %). */
export const MINSWAP_FEE_DENOMINATOR = 10_000n;

export type SwapOrder = {
  /** The order contract with the sender's stake credential, so the order's ada keeps its delegation. */
  orderAddress: string;
  sender: { paymentHash: string; stakeHash: string | null };
  /** The token's policy + name in hex; ada is the pool's asset A. */
  unit: string;
  lpPolicy: string;
  lpName: string;
  side: "buy" | "sell";
  /** Lovelace for a buy, base token units for a sell. */
  amountIn: bigint;
  /** Base token units for a buy, lovelace for a sell: below this the batcher refunds the order. */
  minReceive: bigint;
};

/** The ada the pool returns for `amountIn` (constant product, fee taken from the input). */
export function swapOut(reserveIn: bigint, reserveOut: bigint, amountIn: bigint, feeNumerator: bigint) {
  if (reserveIn <= 0n || reserveOut <= 0n || amountIn <= 0n) return 0n;
  const inWithFee = (MINSWAP_FEE_DENOMINATOR - feeNumerator) * amountIn;
  return (inWithFee * reserveOut) / (MINSWAP_FEE_DENOMINATOR * reserveIn + inWithFee);
}

/** A key-payment address as Plutus data: Address { payment: VerificationKey, stake: Some(Inline(VerificationKey)) | None }. */
function addressData(paymentHash: string, stakeHash: string | null) {
  return mConStr0([mConStr0([paymentHash]), stakeHash ? mConStr0([mConStr0([mConStr0([stakeHash])])]) : mConStr1([])]);
}

export function swapOrderDatum(o: SwapOrder) {
  const receiver = addressData(o.sender.paymentHash, o.sender.stakeHash);
  const noDatum = mConStr0([]);
  return mConStr0([
    mConStr0([o.sender.paymentHash]), // canceller: the sender's signature
    receiver, // refund receiver
    noDatum,
    receiver, // success receiver
    noDatum,
    mConStr0([o.lpPolicy, o.lpName]), // the pool, by its LP asset
    mConStr0([
      // SwapExactIn
      o.side === "buy" ? mConStr1([]) : mConStr0([]), // A_TO_B (ada → token) or B_TO_A
      mConStr0([o.amountIn]), // SPECIFIC_AMOUNT
      o.minReceive,
      mConStr1([]), // KILL_ON_FAILED: refund rather than wait when the minimum can't be met
    ]),
    MINSWAP_ORDER_FEE,
    mConStr1([]), // no expiry
  ]);
}

export async function buildSwapOrder(builder: TxBuilder, o: SwapOrder, payer: Payer): Promise<BuiltTx> {
  if (o.amountIn <= 0n) throw new Error("Choose an amount above zero.");
  if (o.minReceive <= 0n) throw new Error("This amount is too small to receive anything. Try a larger amount.");
  if (!/^[0-9a-f]{56}[0-9a-f]{0,64}$/.test(o.unit)) throw new Error("Unknown token.");
  const value: Record<string, bigint> =
    o.side === "buy"
      ? { lovelace: o.amountIn + MINSWAP_ORDER_FEE + MINSWAP_ORDER_DEPOSIT }
      : { lovelace: MINSWAP_ORDER_FEE + MINSWAP_ORDER_DEPOSIT, [o.unit]: o.amountIn };
  return builder.build(
    [
      output({ address: o.orderAddress, value, datum: { type: "inline", data: swapOrderDatum(o) } }),
      message({ text: ["Yakusoku: Minswap market order", o.side === "buy" ? "Buy" : "Sell"] }),
    ],
    { payer },
  );
}

/**
 * Takes back an order Minswap hasn't filled: spends it with CANCEL_ORDER_BY_OWNER (redeemer 1),
 * signed by the key the order names as its canceller. Everything in the order returns to the wallet.
 */
export async function buildCancelSwapOrder(
  builder: TxBuilder,
  o: { order: string; network: keyof typeof MINSWAP_V2; owner: string },
  payer: Payer,
): Promise<BuiltTx> {
  const c = MINSWAP_V2[o.network];
  const [txHash, index] = o.order.split("#");
  if (!txHash || !/^[0-9a-f]{64}$/.test(txHash) || !/^\d+$/.test(index ?? "")) throw new Error("Unknown order.");
  return builder.build(
    [
      spend.plutus({
        // A reference alone (no address or value): the builder looks the output up.
        utxo: { txHash, outputIndex: Number(index) },
        script: { reference: c.orderScript, scriptHash: c.orderHash, version: "V2" },
        redeemer: { data: mConStr1([]) },
      }),
      guard.pubKey({ keyHash: o.owner }),
      message({ text: ["Yakusoku: cancel Minswap order"] }),
    ],
    { payer },
  );
}
