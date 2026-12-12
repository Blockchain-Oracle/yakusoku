import { csv, quantity } from "./format";
import { receiptLinks } from "./receipt-links";
import type { Network } from "./networks";

export type Period = { from: string; through: string };
export type StatementAsset = { unit: string; ticker: string; decimals: number | null };
export type StatementParty = { key: string; label: string };
export type Movement = {
  hash: string;
  block: number;
  time: string;
  title: string;
  reason: string;
  reference: string;
  proposer: StatementParty | null;
  signers: StatementParty[];
  rules: string[];
  evidence: string;
  invoice: string;
  payment: string;
  fee: string;
  feeSource: "treasury" | "separate" | "mixed";
};
export type Entry = {
  row: number;
  unit: string;
  amount: string;
  balance: string;
  label: string;
  address: string;
  output?: number;
  kind: "credit" | "debit" | "fee" | "unchanged";
};
export type Balance = StatementAsset & { opening: string; credits: string; debits: string; fees: string; closing: string };
export type Statement = Period & {
  project: string;
  name: string;
  network: Network;
  account: string;
  anchor: string;
  assets: Balance[];
  movements: Movement[];
  entries: Entry[];
  fingerprint: string;
};

const day = 86400000;
export const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export function period(from: string, through: string, now = Date.now()): Period {
  for (const d of [from, through]) {
    if (!/^\d{4}-\d\d-\d\d$/.test(d) || !Number.isFinite(Date.parse(d)) || isoDay(Date.parse(d)) !== d)
      throw Error("Choose a valid start and end date.");
  }
  if (from > through) throw Error("The start date must come before or on the end date.");
  if (through > isoDay(now)) throw Error("Choose an end date no later than today in UTC.");
  return { from, through };
}
export function presets(now: number) {
  const today = isoDay(now),
    first = today.slice(0, 7) + "-01",
    end = isoDay(Date.parse(first) - day);
  return [
    { label: "This month", from: first, through: today },
    { label: "Last month", from: end.slice(0, 7) + "-01", through: end },
    { label: "Last 30 days", from: isoDay(Date.parse(today) - 29 * day), through: today },
    { label: "This year", from: today.slice(0, 4) + "-01-01", through: today },
  ];
}
export const units = (n: string | bigint, asset: StatementAsset) =>
  quantity(n, asset.decimals ?? 0)
    .replace(/,/g, "")
    .replace("−", "-");
export const symbol = (a: StatementAsset) => a.ticker + (a.decimals === null ? " base units" : "");
export type Funds = Map<string, bigint>;
export function sameFunds(a: Funds, b: Funds) {
  for (const u of new Set([...a.keys(), ...b.keys()])) if ((a.get(u) ?? 0n) !== (b.get(u) ?? 0n)) return false;
  return true;
}
export type Posting = { unit: string; amount: bigint; label: string; address: string; output?: number; fee?: boolean };
export type Change = { movement: Movement; before: Funds; after: Funds; parts: Posting[] };

// Reconcile the individual payment outputs, then the wallet transition and finally
// the period totals. No JS floating point or formatted quantities in these checks.
export function journal(opening: Funds, closing: Funds, changes: Change[], labels: Map<string, { ticker: string; decimals: number }>) {
  const balances = new Map(opening),
    entries: Entry[] = [];
  const totals = new Map<string, { credits: bigint; debits: bigint; fees: bigint }>();
  for (const [row, { movement: m, before, after, parts }] of changes.entries()) {
    if (!sameFunds(balances, before)) throw Error("Missing account history.");
    const postings = parts.slice();
    if (m.feeSource === "treasury")
      postings.push({ unit: "lovelace", amount: -BigInt(m.fee), label: "Network fee", address: "", fee: true });
    if (!postings.length) postings.push({ unit: "lovelace", amount: 0n, label: m.title, address: "" });
    for (const p of postings) {
      const balance = (balances.get(p.unit) ?? 0n) + p.amount;
      if (balance < 0n) throw Error("Invalid treasury balance.");
      balances.set(p.unit, balance);
      const t = totals.get(p.unit) ?? { credits: 0n, debits: 0n, fees: 0n };
      if (p.fee) t.fees -= p.amount;
      else if (p.amount > 0n) t.credits += p.amount;
      else t.debits -= p.amount;
      totals.set(p.unit, t);
      entries.push({
        row,
        unit: p.unit,
        amount: String(p.amount),
        balance: String(balance),
        label: p.label,
        address: p.address,
        output: p.output,
        kind: p.fee ? "fee" : p.amount > 0n ? "credit" : p.amount < 0n ? "debit" : "unchanged",
      });
    }
    if (!sameFunds(balances, after)) throw Error("Payment outputs do not match the ledger.");
  }
  if (!sameFunds(balances, closing)) throw Error("The statement does not balance.");
  const all = [...new Set(["lovelace", ...[...balances.keys()].sort()])];
  const assets = all.map((unit) => {
    const label =
      unit === "lovelace"
        ? { ticker: "ADA", decimals: 6 }
        : (labels.get(unit) ?? { ticker: unit.slice(0, 7) + "…" + unit.slice(-6), decimals: null });
    const start = opening.get(unit) ?? 0n,
      end = closing.get(unit) ?? 0n;
    const { credits, debits, fees } = totals.get(unit) ?? { credits: 0n, debits: 0n, fees: 0n };
    if (start + credits - debits - fees !== end) throw Error("The period totals do not match.");
    return {
      unit,
      ...label,
      opening: String(start),
      closing: String(end),
      credits: String(credits),
      debits: String(debits),
      fees: String(fees),
    };
  });
  return { assets, entries, movements: changes.map((c) => c.movement) };
}
export type ExportType = "journal" | "quickbooks" | "xero" | "koinly";
export function canUseKoinly(s: Statement) {
  const tickers = s.assets.map((a) => a.ticker.toUpperCase());
  return (
    new Set(tickers).size === tickers.length && s.assets.every((a) => a.decimals !== null && /^[A-Z][A-Z0-9._-]{0,30}$/i.test(a.ticker))
  );
}
function safe(s: string) {
  return s
    .trim()
    .replace(/[\r\n\t]+/g, " ")
    .replace(/^[＝＋－＠]/, "'$&");
}
export const party = (p: StatementParty) => (p.label ? p.label + " (" + p.key + ")" : p.key);
export function statementCsv(s: Statement, format: ExportType, origin: string, unit = "lovelace") {
  const bank = format === "quickbooks" || format === "xero";
  if (bank && !s.assets.some((a) => a.unit === unit && a.decimals !== null)) throw Error("Choose one asset with known precision.");
  if (format === "koinly" && !canUseKoinly(s)) throw Error("Check the asset tickers and precision in the journal.");
  const heads = {
    journal: [
      "Date (UTC)",
      "Description",
      "Amount",
      "Currency",
      "Asset ID",
      "Base units",
      "Running balance",
      "Kind",
      "Counterparty",
      "Address",
      "Transaction",
      "Output",
      "Proposer",
      "Approvers",
      "Rules checked",
      "Invoice SHA-256",
      "Evidence SHA-256",
      "Receipt",
      "Explorer",
      "Network",
      "Block",
      "Transaction fee payer",
      "Transaction fee ADA (once)",
      "Reason",
      "Payment review",
      "Statement SHA-256",
      "From (UTC)",
      "Through (UTC)",
      "Opening balance",
      "Closing balance",
      "Treasury address",
    ],
    xero: ["Date", "Amount", "Payee", "Description", "Reference"],
    quickbooks: ["Date", "Description", "Amount"],
    koinly: [
      "Date",
      "Sent Amount",
      "Sent Currency",
      "Received Amount",
      "Received Currency",
      "Fee Amount",
      "Fee Currency",
      "Label",
      "Description",
      "TxHash",
    ],
  };
  const rows: string[][] = [heads[format]];
  const seen = new Set<number>();
  const byUnit = new Map(s.assets.map((a) => [a.unit, a]));
  for (const e of s.entries) {
    if ((bank && unit !== e.unit) || (format !== "journal" && e.kind === "unchanged")) continue;
    const m = s.movements[e.row],
      a = byUnit.get(e.unit)!;
    const n = units(e.amount, a),
      date = m.time.slice(0, 10).split("-").reverse().join("/");
    const links = receiptLinks(s.network, m.hash, origin, e.output);
    const first = !seen.has(e.row);
    seen.add(e.row);
    const title = e.kind === "fee" ? "Network fee" : m.title;
    const id = m.hash.slice(0, 12) + (e.output !== undefined ? "-" + e.output : "");
    const name = safe(e.label);
    const payer = m.feeSource === "treasury" ? "Treasury" : m.feeSource === "separate" ? "Other wallet" : "Not separately attributed";
    const description = [title, name !== title ? name : "", a.ticker, id].filter(Boolean).join(" ");
    if (format === "journal") {
      rows.push([
        m.time,
        title,
        n,
        symbol(a),
        e.unit,
        e.amount,
        units(e.balance, a),
        e.kind,
        name,
        e.address,
        m.hash,
        String(e.output ?? ""),
        m.proposer ? safe(party(m.proposer)) : "",
        safe(m.signers.map(party).join(" | ")),
        m.rules.join(" | "),
        m.invoice,
        m.evidence,
        links.proof,
        links.explorer,
        s.network,
        String(m.block),
        payer,
        first ? units(m.fee, { unit: "lovelace", ticker: "ADA", decimals: 6 }) : "",
        safe(m.reason),
        m.payment && origin ? origin + "/" + s.network + "/sign/" + m.payment : "",
        s.fingerprint,
        s.from,
        s.through,
        units(a.opening, a),
        units(a.closing, a),
        s.account,
      ]);
    } else if (format === "quickbooks") {
      rows.push([
        date,
        description
          .replace(/[^a-zA-Z0-9 ]/g, " ")
          .replace(/ +/g, " ")
          .trim(),
        n,
      ]);
    } else if (format === "xero") {
      rows.push([date, n, name, description, links.reference]);
    } else {
      const debit = BigInt(e.amount) < 0n;
      rows.push([
        m.time.slice(0, 19).replace("T", " "),
        debit ? n.slice(1) : "",
        debit ? a.ticker : "",
        debit ? "" : n,
        debit ? "" : a.ticker,
        "",
        "",
        e.kind === "fee" ? "cost" : "",
        description,
        m.hash,
      ]);
    }
  }
  // Preserve carry-only balances without inventing a transaction or an import row.
  if (format === "journal") {
    const moved = new Set(s.entries.map((e) => e.unit));
    for (const a of s.assets)
      if (!moved.has(a.unit)) {
        const values: Record<string, string> = {
          Description: "Balance carried forward",
          Kind: "balance",
          Currency: symbol(a),
          "Asset ID": a.unit,
          Network: s.network,
          "Statement SHA-256": s.fingerprint,
          "From (UTC)": s.from,
          "Through (UTC)": s.through,
          "Opening balance": units(a.opening, a),
          "Closing balance": units(a.closing, a),
          "Treasury address": s.account,
        };
        rows.push(heads.journal.map((h) => values[h] ?? ""));
      }
  }
  if (format !== "journal" && rows.length === 1) throw Error("There are no movements to import for this selection.");
  if (format === "xero" && rows.length > 100001) throw Error("Choose a shorter period for Xero.");
  return csv(rows);
}
