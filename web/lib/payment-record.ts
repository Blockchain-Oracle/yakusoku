import { decodeAddress } from "./address";
import { clean } from "./format";
import { NETWORK, type Network } from "./networks";
import type { PaymentEvidence } from "./payment-evidence";
import type { PaymentView } from "./server/payments";
import type { AssetLabels, LedgerBody } from "./server/wallet-receipts";
import type { ReadTx } from "./tx-read";

/** Only the fields a signer may download. Never carry the raw witnesses, links,
 * contact details or private source files into a receipt. */
export type PaymentRecord = {
  network: Network;
  id: string;
  number: number;
  project: string;
  slug: string;
  account: string;
  input: string;
  txHash: string;
  block: number;
  confirmedAt: string;
  fee: string;
  reason: string;
  approvers: { key: string; label: string | null; drafter: boolean }[];
  outputs: {
    index: number;
    address: string;
    label: string | null;
    unit: string;
    amount: string;
    ada: string;
    ticker: string | null;
    decimals: number;
  }[];
  evidence: PaymentEvidence | null;
  rules: string[];
};

export type PaymentHeader = {
  hash: string;
  block_height: number;
  block_time?: number;
  slot: number;
  fees: string | number;
  invalid?: boolean;
  valid_contract?: boolean;
  auxiliary_data_hash?: string | null;
  reference_inputs?: LedgerBody["inputs"];
};

export function requirePayment(condition: unknown): asserts condition {
  if (!condition) throw new Error("The confirmed transaction and approval record could not be reconciled.");
}

export function sameKeys(actual: string[], expected: string[]) {
  const keys = new Set(actual);
  return (
    Array.isArray(actual) &&
    Array.isArray(expected) &&
    actual.length === expected.length &&
    keys.size === actual.length &&
    new Set(expected).size === expected.length &&
    expected.every((k) => keys.has(k))
  );
}

export function checkPaymentHeader(
  network: Network,
  payment: Pick<PaymentView, "txHash" | "fee" | "signed" | "signers" | "drafterKey">,
  tx: ReadTx,
  signed: string[],
  header: PaymentHeader,
) {
  const valid = header.valid_contract ?? (network === "devnet" && header.invalid === false);
  requirePayment(valid === true && header.invalid !== true && header.hash === payment.txHash);
  requirePayment(Number.isSafeInteger(header.block_height) && header.block_height > 0);
  requirePayment(
    tx.networkId === NETWORK[network].networkId && tx.fee > 0n && String(header.fees) === String(tx.fee) && payment.fee === String(tx.fee),
  );
  requirePayment(
    Number.isSafeInteger(header.slot) &&
      tx.validFrom !== null &&
      tx.validUntil !== null &&
      tx.validFrom <= header.slot &&
      header.slot < tx.validUntil,
  );
  // SignedKeyHashes has verified the Ed25519 witnesses against the body hash.
  requirePayment(
    tx.requiredSigners.includes(payment.drafterKey) &&
      sameKeys(tx.requiredSigners, payment.signers) &&
      sameKeys(payment.signers, payment.signed) &&
      sameKeys(payment.signed, signed),
  );
}

function amounts(coins: LedgerBody["outputs"][number]["amount"]) {
  const value = new Map<string, bigint>();
  for (const { unit, quantity } of coins) {
    requirePayment(typeof quantity === "string" && /^[1-9]\d*$/.test(quantity) && !value.has(unit));
    value.set(unit, BigInt(quantity));
  }
  return value;
}

/** Direct payments spend only the account output. Compare all outputs by index,
 * including the continuing account, and reconcile the entire debit with the fee. */
export function paymentOutputs(
  network: Network,
  payment: Pick<PaymentView, "txHash" | "payouts">,
  account: string,
  marker: string,
  input: string,
  tx: ReadTx,
  ledger: LedgerBody,
  labels: AssetLabels,
): PaymentRecord["outputs"] {
  const net = NETWORK[network];
  const wallet = decodeAddress(account);
  requirePayment(wallet && !wallet.keyPayment && wallet.networkId === net.networkId && marker.startsWith(wallet.paymentHash));
  requirePayment(ledger.hash === payment.txHash && tx.inputs.length === 1 && !tx.mint.length && !tx.certificates);
  const spent = ledger.inputs.filter((i) => !i.collateral && !i.reference);
  requirePayment(
    spent.length === 1 &&
      spent[0].address === account &&
      input === spent[0].tx_hash + "#" + spent[0].output_index &&
      input === tx.inputs[0].txHash + "#" + tx.inputs[0].index,
  );
  const remaining = amounts(spent[0].amount);
  requirePayment(remaining.get(marker) === 1n);
  const outputs = ledger.outputs.filter((o) => !o.collateral);
  requirePayment(outputs.length === tx.outputs.length && new Set(outputs.map((o) => o.output_index)).size === outputs.length);
  requirePayment(payment.payouts.length > 0 && tx.outputs.length === payment.payouts.length + 1);
  const unmatched = [...payment.payouts];
  const lines: PaymentRecord["outputs"] = [];
  let returned = false;
  for (const output of tx.outputs) {
    const actual = outputs.find((o) => o.output_index === output.index);
    requirePayment(actual && actual.address === output.address && decodeAddress(actual.address)?.networkId === net.networkId);
    const value = amounts(actual.amount);
    requirePayment(
      value.size === 1 + output.value.assets.length &&
        value.get("lovelace") === output.value.lovelace &&
        output.value.assets.every((a) => value.get(a.unit) === a.quantity),
    );
    for (const [unit, q] of value) remaining.set(unit, (remaining.get(unit) ?? 0n) - q);
    if (actual.address === account) {
      requirePayment(!returned && value.get(marker) === 1n && output.inlineDatum && actual.inline_datum === output.inlineDatum);
      returned = true;
      continue;
    }
    requirePayment(!output.datum && !output.script && output.value.assets.length <= 1);
    const asset = output.value.assets[0];
    const unit = asset?.unit ?? "lovelace";
    const ada = String(output.value.lovelace);
    const amount = asset ? String(asset.quantity) : ada;
    const index = unmatched.findIndex((line) => line.address === output.address && line.unit === unit && line.amount === amount);
    requirePayment(index >= 0);
    const [line] = unmatched.splice(index, 1);
    const token = unit === "lovelace" ? { ticker: net.ada, decimals: 6 } : labels.get(unit);
    lines.push({
      index: output.index,
      address: actual.address,
      label: clean(line.label ?? "") || null,
      unit,
      amount,
      ada,
      ticker: token?.ticker ?? null,
      decimals: token?.decimals ?? 0,
    });
  }
  requirePayment(returned && !unmatched.length);
  for (const [unit, q] of remaining) requirePayment(q === (unit === "lovelace" ? tx.fee : 0n));
  return lines;
}
