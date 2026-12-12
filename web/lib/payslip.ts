// A payslip covers one output of an ordinary account payment. Match the exact
// destination, asset and quantity in the signed body before offering a download.
import { decodeAddress } from "./address";
import { NETWORK, type Network } from "./networks";
import type { PaymentView } from "./server/payments";
import { readTx, type ReadOutput } from "./tx-read";
import type { WalletReceipt } from "./wallet-report";

type Line = Pick<PaymentView["payouts"][number], "address" | "amount" | "unit"> & { label?: string };
type Slip = Line & { index: number; key: string; ada: string };

export function matchSlipOutputs(network: Network, account: string, lines: Line[], outputs: ReadOutput[]): Slip[] {
  const claimed = new Set<number>();
  const matches: Slip[] = [];
  for (const line of lines) {
    const owner = decodeAddress(line.address);
    if (!owner?.keyPayment || owner.networkId !== NETWORK[network].networkId || line.address === account) continue;
    const o = outputs.find(
      ({ index, address, value }) =>
        address === line.address &&
        !claimed.has(index) &&
        value.lovelace > 0n &&
        (line.unit === "lovelace"
          ? !value.assets.length && value.lovelace.toString() === line.amount
          : value.assets.length === 1 &&
            value.assets[0].unit === line.unit &&
            value.assets[0].quantity.toString() === line.amount),
    );
    if (!o) continue;
    claimed.add(o.index);
    matches.push({
      address: line.address,
      label: line.label,
      amount: line.amount,
      unit: line.unit,
      key: owner.paymentHash,
      index: o.index,
      ada: o.value.lovelace.toString(),
    });
  }
  return matches;
}

export function payslipsFor(network: Network, p: PaymentView, account: string, viewerKey: string | undefined, signer: boolean) {
  if (!viewerKey || p.state !== "confirmed" || p.kind !== "payment" || !p.confirmedAt) return [];
  try {
    return matchSlipOutputs(network, account, p.payouts, readTx(p.tx).outputs).filter((line) => signer || line.key === viewerKey);
  } catch {
    return [];
  }
}

export function receiptMatchesSlip(receipt: WalletReceipt, line: Slip) {
  return (
    receipt.index === line.index &&
    receipt.address === line.address &&
    receipt.assets.length === (line.unit === "lovelace" ? 1 : 2) &&
    receipt.assets.some((a) => a.unit === line.unit && a.output === line.amount) &&
    receipt.assets.some((a) => a.unit === "lovelace" && a.output === line.ada)
  );
}
