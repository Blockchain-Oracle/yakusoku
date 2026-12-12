// A payroll template stores the same exact asset and integer quantity as a payment.
// Never bring a prior signature, reason, link or approval into a new payment.
import { clean, csv, parseAmount, quantity, type Token } from "./format";

export type PayrollLine = { address: string; unit: string; amount: string; tag?: string };
export type PayrollRun = { name: string; lines: PayrollLine[] };
export type ConfirmedRun = PayrollRun & { id: string };
type Payee = { address: string; label: string };
export type PayrollPreview = {
  lines: PayrollLine[];
  errors: { row: number; message: string }[];
  correction?: string;
};

export const MAX_PAYROLL_BYTES = 512 * 1024;
const maxQuantity = 2n ** 64n - 1n;
const columns = ["Name", "Address", "Amount", "Asset", "Tag"];
const fail = (message: string): PayrollPreview => ({ lines: [], errors: [{ row: 1, message }] });
const key = (s: string) => s.trim().toLowerCase();

// For manual entry allow correctly grouped thousands, but never treat "1,25" as 125.
export function paymentAmount(input: string, decimals: number) {
  const text = input.trim();
  if (text.length > 42 || !/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(text)) return null;
  const q = parseAmount(text, decimals);
  return q && q > maxQuantity ? null : q;
}

export function roster(payees: Payee[], unit: string) {
  return csv([columns, ...payees.map((p) => [p.label, p.address, "", unit === "lovelace" ? "ADA" : unit, ""])]);
}

export function displayAmount(line: PayrollLine, token: Token) {
  return quantity(line.amount, token.decimals).replaceAll(",", "");
}

// One person per line. Quoted fields may include delimiters and escaped double quotes.
// Reject malformed cells rather than shifting an amount into another column.
function cells(line: string, separator: string): string[] | null {
  const fields: string[] = [];
  let pos = 0;
  while (pos <= line.length) {
    let value = "";
    if (line[pos] === '"') {
      pos++;
      while (true) {
        const end = line.indexOf('"', pos);
        if (end < 0) return null;
        value += line.slice(pos, end);
        pos = end + 1;
        if (line[pos] !== '"') break;
        value += '"';
        pos++;
      }
      if (pos < line.length && line[pos] !== separator) return null;
    } else {
      const end = line.indexOf(separator, pos);
      value = line.slice(pos, end < 0 ? line.length : end);
      if (value.includes('"')) return null;
      pos += value.length;
    }
    fields.push(value.trim());
    pos++;
  }
  return fields;
}

export function parsePayroll(text: string, payees: Payee[], tokens: Token[], defaultUnit: string): PayrollPreview {
  if (new TextEncoder().encode(text).length > MAX_PAYROLL_BYTES) return fail("Use a spreadsheet under 512 KB.");
  const lines = text.replace(/^\uFEFF/, "").split(/\r\n?|\n/);
  const separator = lines[0].includes("\t") ? "\t" : ",";
  const header = cells(lines[0], separator)?.map(key);
  if (!header || !header.includes("amount") || (!header.includes("address") && !header.includes("name"))) {
    return fail("Start with Name or Address and Amount column headings. Asset and Tag are optional.");
  }
  if (new Set(header).size !== header.length || header.some((h) => !columns.map(key).includes(h))) {
    return fail("Use each column once. The available columns are Name, Address, Amount, Asset and Tag.");
  }
  const names = new Map<string, Payee | null>();
  const addresses = new Map(payees.map((p) => [p.address, p]));
  for (const p of payees) names.set(key(p.label), names.has(key(p.label)) ? null : p);
  const seen = new Set<string>();
  const result: PayrollPreview = { lines: [], errors: [] };
  const retry = [header];
  for (const [index, line] of lines.entries()) {
    if (!index || !line.trim()) continue;
    const row = cells(line, separator);
    retry.push(row ?? [line.trim()]);
    const report = (message: string) => result.errors.push({ row: index + 1, message });
    if (!row || row.length !== header.length) {
      report("Check the quotes and number of columns. Use one person per line.");
      continue;
    }
    const read = (h: string) => row[header.indexOf(h)] ?? "";
    const address = read("address"),
      name = read("name"),
      amount = read("amount"),
      tag = read("tag");
    const payee = header.includes("address") ? addresses.get(address) : names.get(key(name));
    if (!payee) {
      report(
        payee === null
          ? "Two recipients share this name. Include their addresses."
          : header.includes("address")
            ? "Use the full address of an approved recipient."
            : "Use an approved recipient’s exact name.",
      );
      continue;
    }
    if (name && key(name) !== key(payee.label) && !(address && name === "'" + payee.label && /^[=+@-]/.test(payee.label))) {
      report("This name and address belong to different recipients. Check both.");
      continue;
    }
    if (seen.has(payee.address)) {
      report("This recipient appears twice. Combine their amounts in one row.");
      continue;
    }
    seen.add(payee.address);
    const asset = read("asset");
    const unit = header.includes("asset") ? (key(asset) === "ada" ? "lovelace" : asset) : defaultUnit;
    const token = tokens.find((t) => t.unit === unit);
    if (!token || (unit === "lovelace" && header.includes("asset") && key(asset) !== "ada")) {
      report("Use ADA or the full identifier of an asset in this account.");
      continue;
    }
    const q = amount.length <= 42 && /^\d+(?:\.\d+)?$/.test(amount) ? parseAmount(amount, token.decimals) : null;
    if (!q || q > maxQuantity) {
      report(
        "Enter a positive " +
          token.ticker +
          " amount with " +
          (token.decimals ? "up to " + token.decimals + " decimal places." : "no decimals."),
      );
      continue;
    }
    if (clean(tag, 32) !== tag) {
      report("Use up to 32 characters for a tag, without hidden characters.");
      continue;
    }
    result.lines.push({ address: payee.address, unit, amount: q.toString(), tag });
  }
  if (!result.lines.length && !result.errors.length) return fail("Add at least one recipient under the headings.");
  if (result.errors.length) {
    result.lines = []; // Never silently pay part of a file.
    result.correction = csv(retry);
  }
  return result;
}

/** Resolve a saved template or confirmed payment against today's account. Never match a stale address by name. */
export function checkRun(lines: PayrollLine[], payees: Payee[], tokens: Token[]): PayrollPreview {
  if (!lines.length) return fail("This run has no recipients.");
  const allowed = new Set(payees.map((p) => p.address));
  const seen = new Set<string>();
  const errors: PayrollPreview["errors"] = [];
  lines.forEach(({ address, unit, amount, tag }, index) => {
    let message = "";
    if (!allowed.has(address)) message = "This address is no longer approved.";
    else if (seen.has(address)) message = "This recipient appears twice.";
    else if (!tokens.some((t) => t.unit === unit)) message = "This asset is no longer available.";
    else if (!/^[1-9]\d{0,19}$/.test(amount) || BigInt(amount) > maxQuantity) message = "The saved amount is invalid.";
    else if (tag && clean(tag, 32) !== tag) message = "The saved tag is invalid.";
    if (message) errors.push({ row: index + 1, message });
    seen.add(address);
  });
  return { lines: errors.length ? [] : lines, errors };
}

export function readTemplates(raw: string | null): PayrollRun[] {
  if (raw === null) return [];
  const data = JSON.parse(raw);
  if (
    !Array.isArray(data) ||
    !data.every(
      (run) =>
        typeof run?.name === "string" &&
        run.name.length &&
        clean(run.name, 48) === run.name &&
        Array.isArray(run.lines) &&
        run.lines.every(
          (line: PayrollLine) =>
            typeof line?.address === "string" &&
            typeof line.unit === "string" &&
            typeof line.amount === "string" &&
            (line.tag === undefined || typeof line.tag === "string"),
        ),
    )
  ) {
    throw new Error("Invalid template data.");
  }
  return data;
}
