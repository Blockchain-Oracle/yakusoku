// The journal identifies possible receipts. Recover the UTC block time, recipient,
// output and quantities from the ledger before a receipt is eligible for export.
import { decodeAddress } from "../address";
import { clean } from "../format";
import { NETWORK, type Network } from "../networks";
import type { WalletReceipt } from "../wallet-report";

type Coin = { unit: string; quantity: string };
type Output = { address: string; output_index: number; amount: Coin[]; inline_datum?: string | null; collateral?: boolean };
export type LedgerBody = {
  hash: string;
  inputs: (Output & { reference?: boolean; tx_hash: string })[];
  outputs: Output[];
};
export type Expected = {
  address: string;
  unit: string;
  amount: string;
  index?: number;
  source?: string;
  releasedAda?: string;
  stopTopUp?: string;
  earned?: string;
};
export type Candidate = {
  project: string;
  payment?: string;
  hash: string;
  kind: "Payment" | "Voted payment" | "Campaign reward" | "Schedule release" | "Stream stop" | "Card payment" | "Membership redemption";
  lines: Expected[];
  otherMinimums?: string;
};
export type AssetLabels = Map<string, { ticker: string; decimals: number }>;

export function belongsTo(network: Network, key: string, address: string) {
  const owner = decodeAddress(address);
  return owner?.keyPayment && owner.networkId === NETWORK[network].networkId && owner.paymentHash === key;
}

function amount(output: Output, unit: string) {
  return BigInt(output.amount.find((x) => x.unit === unit)?.quantity ?? "0");
}

export function verifyReceipts(
  network: Network,
  key: string,
  item: Candidate,
  body: LedgerBody,
  block: number,
  time: number,
  fee: string,
  labels: AssetLabels,
  accountAddress?: string,
): WalletReceipt[] {
  const refuse = () => {
    throw new Error("Receipt could not be matched to this wallet.");
  };
  if (
    body.hash !== item.hash ||
    !/^[a-f0-9]{64}$/.test(item.hash) ||
    !Number.isSafeInteger(block) ||
    block <= 0 ||
    !Number.isSafeInteger(time) ||
    time <= 0 ||
    !/^\d+$/.test(fee)
  )
    refuse();
  const mine = (o: Output) => !o.collateral && belongsTo(network, key, o.address);
  const inputs = body.inputs.filter((i) => !i.collateral && !i.reference);
  if (accountAddress !== undefined && !inputs.some((i) => i.address === accountAddress)) refuse();
  const outputs = body.outputs.filter(mine);
  if (
    !outputs.length ||
    outputs.some((o) => !Number.isSafeInteger(o.output_index) || o.output_index < 0) ||
    new Set(outputs.map((o) => o.output_index)).size !== outputs.length
  )
    refuse();
  const personal = inputs.filter(mine);
  const total = (xs: Output[], unit: string) => xs.reduce((n, o) => n + amount(o, unit), 0n);
  const net = (unit: string) => total(outputs, unit) - total(personal, unit);
  const claims = ["Campaign reward", "Schedule release", "Membership redemption"].includes(item.kind);
  const used = new Set<number>();
  const receipts: WalletReceipt[] = [];
  for (const [row, line] of item.lines.entries()) {
    if (!belongsTo(network, key, line.address) || BigInt(line.amount) <= 0n) refuse();
    if (line.source && !inputs.some((i) => i.tx_hash + "#" + i.output_index === line.source)) refuse();
    const candidates = outputs.filter(
      (o) =>
        o.address === line.address &&
        !used.has(o.output_index) &&
        (line.index === undefined || o.output_index === line.index) &&
        amount(o, line.unit) > 0n,
    );
    // A direct claim carries the source reference. A vesting can instead be paid
    // into change. In either case the wallet's net movement must also reconcile.
    const exact = candidates.filter((o) => amount(o, line.unit) === BigInt(line.amount));
    const tagged = candidates.filter((o) => !!o.inline_datum);
    // A legacy stop before the first release could count the drafter's
    // change as a payout. A fee-only loss and no tagged output mean no receipt.
    if (
      item.kind === "Stream stop" &&
      line.index === undefined &&
      line.stopTopUp === undefined &&
      !tagged.length &&
      personal.length &&
      net("lovelace") === -BigInt(fee) &&
      (line.unit === "lovelace" || net(line.unit) === 0n) &&
      total(candidates, line.unit) === BigInt(line.amount)
    )
      continue;
    const options = item.kind === "Stream stop" || (item.kind === "Schedule release" && tagged.length) ? tagged : exact.length ? exact : candidates;
    const matched = options[0];
    if (
      !matched ||
      (options.length > 1 &&
        options.length !== item.lines.slice(row).filter((l) => l.address === line.address && l.unit === line.unit && l.amount === line.amount).length)
    )
      refuse();
    if (line.unit !== "lovelace" && !claims && item.kind !== "Stream stop" && amount(matched, line.unit) !== BigInt(line.amount)) refuse();
    const index = matched.output_index;
    used.add(index);
    const credited = new Map<string, bigint>([[line.unit, BigInt(line.amount)]]);
    // Include ADA attached by the sender to token payments. Claimants can fund
    // their own output minimum, and may get extra change in the same output.
    if (item.kind === "Stream stop") {
      // The builder returns the reserve to the account. Its payer covers
      // the fee and the output minimum. A signature alone proves neither.
      const delivered = amount(matched, line.unit);
      const ada = amount(matched, "lovelace");
      const paidHere = personal.length > 0;
      // Earlier drafts counted same-address change in toRecipient. Only a
      // tagged payout qualifies, and the original sum must still reconcile.
      const reported = BigInt(line.amount);
      if (
        reported !== delivered &&
        !(
          line.index === undefined &&
          paidHere &&
          total(
            outputs.filter((o) => o.address === line.address),
            line.unit,
          ) === reported
        )
      )
        refuse();
      // A joint stop may have multiple tagged payments for this wallet.
      // Reconcile their combined net below, never the full net against each.
      let grossAda = ada;
      if (line.stopTopUp !== undefined) {
        const topUp = BigInt(line.stopTopUp);
        if (topUp < 0n || topUp > ada) refuse();
        const earned = line.unit === "lovelace" ? delivered - topUp : delivered;
        if (line.earned !== undefined && earned !== BigInt(line.earned)) refuse();
        if (paidHere) grossAda -= topUp;
      } else if (paidHere) {
        if (item.lines.length !== 1) refuse();
        grossAda = net("lovelace") + BigInt(fee);
      }
      if (grossAda < 0n || grossAda > ada || (line.unit === "lovelace" && !grossAda)) refuse();
      credited.set(line.unit, delivered);
      if (grossAda > 0n) credited.set("lovelace", grossAda);
    } else if (!claims || (!personal.length && item.kind === "Schedule release" && !!matched.inline_datum)) {
      if (amount(matched, "lovelace") > 0n) credited.set("lovelace", amount(matched, "lovelace"));
    } else if (line.unit !== "lovelace" && BigInt(line.releasedAda ?? 0) > 0n) {
      credited.set("lovelace", BigInt(line.releasedAda!));
    }
    // Older lock receipts only named the released token. A single contract
    // input and single payment prove the full ADA reserve without guessing.
    if (
      item.kind === "Schedule release" &&
      line.unit !== "lovelace" &&
      line.releasedAda === undefined &&
      !personal.length &&
      body.outputs.length === 1 &&
      inputs.length === 1 &&
      amount(inputs[0], "lovelace") === amount(matched, "lovelace") + BigInt(fee)
    )
      credited.set("lovelace", amount(inputs[0], "lovelace"));
    const assets = Array.from(credited, ([unit, q]) => {
      const output = amount(matched, unit);
      if (output <= 0n || (q > output && !(claims && unit === "lovelace" && q - output <= BigInt(fee)))) refuse();
      if (!claims && item.kind !== "Stream stop" && unit === "lovelace" && line.unit === unit && output < BigInt(line.amount)) refuse();
      const label = unit === "lovelace" ? { ticker: NETWORK[network].ada, decimals: 6 } : labels.get(unit);
      return { unit, amount: String(q), output: String(output), ticker: label ? clean(label.ticker) : "", decimals: label?.decimals ?? null };
    });
    receipts.push({
      kind: item.kind,
      project: item.project,
      payment: item.payment,
      hash: item.hash,
      index,
      address: matched.address,
      block,
      time,
      assets,
    });
  }
  if (item.kind === "Stream stop" && receipts.length) {
    const gross = new Map<string, bigint>([["lovelace", 0n]]);
    for (const r of receipts) for (const a of r.assets) gross.set(a.unit, (gross.get(a.unit) ?? 0n) + BigInt(a.amount));
    for (const [unit, q] of gross) {
      const cost = unit === "lovelace" && personal.length ? BigInt(fee) + BigInt(item.otherMinimums ?? 0) : 0n;
      if (q - cost !== net(unit)) refuse();
    }
    if (personal.length) receipts[0].fee = fee;
  }
  if (claims) {
    const credited = new Map<string, bigint>([["lovelace", 0n]]);
    for (const r of receipts) for (const a of r.assets) credited.set(a.unit, (credited.get(a.unit) ?? 0n) + BigInt(a.amount));
    for (const [unit, gross] of credited) {
      const received = net(unit);
      if (unit === "lovelace" && gross - received === BigInt(fee) && gross > received) receipts[0].fee = fee;
      else if (received !== gross) refuse();
    }
  }
  return receipts;
}
