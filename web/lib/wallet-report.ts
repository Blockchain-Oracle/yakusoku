import { clean, csv, quantity } from "./format";
import { NETWORK, type Network } from "./networks";

export type WalletAsset = { unit: string; amount: string; output: string; ticker: string; decimals: number | null };
export type WalletReceipt = {
  project: string;
  payment?: string;
  kind: string;
  hash: string;
  index: number;
  address: string;
  time: number;
  block: number;
  assets: WalletAsset[];
  // Only the fee attributable to this recipient. Shown once per transaction.
  fee?: string;
};

export type WalletReport = { address: string; receipts: WalletReceipt[]; missing: string[] };
export type WalletFormat = "detailed" | "koinly";

export const proofPath = (network: Network, hash: string, index?: number) =>
  "/" + network + "/explore/proof?receipt=" + hash + (index === undefined ? "" : "%23" + index);

export const utcDate = (time: number) => new Date(time).toISOString().slice(0, 10);

export function during(receipts: WalletReceipt[], from: string, through: string) {
  return receipts.filter(({ time }) => (!from || utcDate(time) >= from) && (!through || utcDate(time) <= through));
}

// A name alone cannot establish the precision of an asset.
export function canImport(receipts: WalletReceipt[]) {
  const seen = new Map<string, string>();
  for (const { assets } of receipts) {
    for (const { ticker, decimals, unit } of assets) {
      const symbol = ticker.toUpperCase();
      if (decimals === null || !/^[A-Z][A-Z0-9._-]{0,30}$/.test(symbol)) return false;
      if (symbol === "ADA" && unit !== "lovelace") return false;
      if (seen.has(symbol) && seen.get(symbol) !== unit) return false;
      seen.set(symbol, unit);
    }
  }
  return true;
}

export function walletCsv(network: Network, receipts: WalletReceipt[], format: WalletFormat, origin: string) {
  const koinly = format === "koinly";
  if (koinly && !canImport(receipts)) throw new Error("Check token symbols and precision in the detailed CSV.");
  const rows: string[][] = [
    koinly
      ? ["Date", "Sent Amount", "Sent Currency", "Received Amount", "Received Currency", "Fee Amount", "Fee Currency", "TxHash", "Description"]
      : [
          "Time (UTC)",
          "Network",
          "Project",
          "Type",
          "Currency",
          "Gross amount",
          "Gross base units",
          "Asset ID",
          "Output base units",
          "Recipient fee (ADA, once per transaction)",
          "Recipient",
          "Block",
          "Transaction",
          "Output",
          "Proof",
        ],
  ];
  const decimal = (q: string, d: number) => quantity(q, d).replaceAll(",", "");
  const asNumber = (value: string) => (value.includes(".") ? value : value + ".0");
  for (const r of receipts) {
    const date = new Date(r.time).toISOString().slice(0, 19).replace("T", " ");
    const project = clean(r.project);
    const proof = origin + proofPath(network, r.hash, r.index);
    r.assets.forEach(({ amount, ticker, unit, decimals, output }, i) => {
      const value = decimals === null ? "" : decimal(amount, decimals);
      const fee = i === 0 && r.fee ? decimal(r.fee, 6) : "";
      rows.push(
        koinly
          ? [
              date,
              "",
              "",
              asNumber(value),
              clean(ticker),
              fee && asNumber(fee),
              fee ? NETWORK[network].ada : "",
              r.hash,
              [NETWORK[network].label, project, r.kind, "Output #" + r.index, unit, proof].join(" · "),
            ]
          : [
              date,
              NETWORK[network].label,
              project,
              r.kind,
              clean(ticker),
              value,
              amount,
              unit,
              output,
              fee,
              r.address,
              String(r.block),
              r.hash,
              String(r.index),
              proof,
            ],
      );
    });
  }
  return csv(rows);
}
