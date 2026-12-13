import type { Network } from "../networks";
import type { PaymentHeader } from "../payment-record";
import type { LedgerBody } from "./wallet-receipts";

type Reader = { get: (path: string) => Promise<unknown> };
type Header = PaymentHeader & { block?: string };

const integer = (n: unknown) => typeof n === "string" ? /^\d+$/.test(n) : typeof n === "number" && Number.isSafeInteger(n) && n >= 0;

// Mesh's fetchUTxOs drops the collateral flag. On a successful script call that
// can make the unused collateral return look like money someone received.
export async function readLedgerActivity(provider: Reader, network: Network, hash: string) {
  if (!/^[a-f0-9]{64}$/.test(hash)) return null;
  const [tx, io] = await Promise.all([
    provider.get("txs/" + hash) as Promise<Header>,
    provider.get("txs/" + hash + "/utxos") as Promise<LedgerBody>,
  ]);
  if (tx?.hash !== hash || io?.hash !== hash || (!tx.block && !(Number.isSafeInteger(tx.block_height) && tx.block_height > 0))) return null;
  // Local Yaci can supply only the inverse flag. A missing result on a public network is inconclusive.
  if (tx.invalid === true || tx.valid_contract === false) return { valid: false as const };
  if (tx.valid_contract !== true && !(network === "devnet" && tx.invalid === false)) return { valid: undefined };
  if (!integer(tx.fees) || !Array.isArray(io.inputs) || !Array.isArray(io.outputs)) return null;
  const inputs = io.inputs.filter((i) => !i.reference && !i.collateral);
  const outputs = io.outputs.filter((o) => !o.collateral);
  if (!inputs.length || !outputs.length || new Set(outputs.map((o) => o.output_index)).size !== outputs.length) return null;
  for (const point of [...inputs, ...outputs]) {
    if (!Number.isSafeInteger(point.output_index) || point.output_index < 0 || !point.address || !Array.isArray(point.amount)) return null;
    if (!point.amount.some((a) => a.unit === "lovelace") || !point.amount.every((a) => a.unit && integer(a.quantity))) return null;
  }
  if (outputs.some((o) => "tx_hash" in o && o.tx_hash != null && o.tx_hash !== hash)) return null;
  return { valid: true as const, tx, inputs, outputs };
}

export type ConfirmedActivity = Extract<Awaited<ReturnType<typeof readLedgerActivity>>, { valid: true }>;
