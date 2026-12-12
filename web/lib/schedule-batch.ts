import { csv, quantity, type Token } from "./format";
import { MAX_PAYROLL_BYTES, parsePayroll, type PayrollPreview } from "./payroll";
import type { VestingInput } from "./server/vesting";
import { firstUnlock, validShare } from "./cliff";

type Payee = { address: string; label: string };
type Entry = { address: string; amount: string };
export type ScheduleBatch = {
  id: string;
  rows: Entry[];
  decimals: number;
  terms: Pick<VestingInput, "start" | "cliff" | "cliffBps" | "end" | "recovery" | "stoppable" | "unit" | "signers" | "reason">;
};
export type ScheduleDraft = {
  id: string;
  run: string;
  index: number;
  state: string;
  address: string;
  amount: string;
  unit: string;
};

export function scheduleTemplate(payees: Payee[]) {
  return csv([["Address", "Amount", "Label"], ...payees.map((p) => [p.address, "", p.label])]);
}

// A corrected import must never silently copy a completed or unresolved row.
export function remainingSchedules(batch: ScheduleBatch, drafts: ScheduleDraft[]) {
  const progress = scheduleProgress(batch, drafts);
  if (!progress || progress.blocked || progress.index < 0) return null;
  return csv([
    ["Address", "Amount"],
    ...batch.rows.slice(progress.index).map((row) => [row.address, quantity(row.amount, batch.decimals).replaceAll(",", "")]),
  ]);
}

// Reuse the payment spreadsheet reader. Schedules always name the approved
// address, even when its optional label is present, and use one common asset.
export function scheduleImport(text: string, payees: Payee[], token: Token): PayrollPreview {
  const fail = (message: string) => ({ lines: [], errors: [{ row: 1, message }] });
  if (new TextEncoder().encode(text).length > MAX_PAYROLL_BYTES) return fail("Use a CSV under 512 KB.");
  const [head, ...rest] = text.replace(/^\uFEFF/, "").split(/\r\n?|\n/);
  const separator = head.includes("\t") ? "\t" : ",";
  const names = head.split(separator).map((c) =>
    c
      .trim()
      .replace(/^"([a-z]+)"$/i, "$1")
      .toLowerCase(),
  );
  if (
    !names.includes("address") ||
    !names.includes("amount") ||
    new Set(names).size !== names.length ||
    names.some((c) => !["address", "amount", "label"].includes(c))
  ) {
    return fail("Use Address and Amount headings, with an optional Label column.");
  }
  const parsed = parsePayroll(
    [names.map((c) => (c === "label" ? "name" : c)).join(separator), ...rest].join("\n"),
    payees,
    [token],
    token.unit,
  );
  if (parsed.correction) parsed.correction = parsed.correction.replace(/^[^\r\n]*/, names.join(","));
  return parsed;
}

export function validScheduleBatch(run: ScheduleBatch): boolean {
  if (
    !run ||
    typeof run !== "object" ||
    typeof run.id !== "string" ||
    !/^[a-f0-9]{32}$/.test(run.id) ||
    !run.terms ||
    !Array.isArray(run.rows) ||
    !run.rows.length
  )
    return false;
  const t = run.terms;
  return (
    Number.isInteger(run.decimals) &&
    run.decimals >= 0 &&
    run.decimals <= 255 &&
    typeof t.unit === "string" &&
    typeof t.reason === "string" &&
    !!t.reason.trim() &&
    new TextEncoder().encode(t.reason.trim()).length <= 64 &&
    typeof t.stoppable === "boolean" &&
    Array.isArray(t.signers) &&
    !!t.signers.length &&
    t.signers.every((s) => typeof s === "string") &&
    Number.isSafeInteger(t.start) &&
    Number.isSafeInteger(t.end) &&
    t.start < t.end &&
    (t.cliff === null || (Number.isSafeInteger(t.cliff) && t.cliff > t.start && t.cliff < t.end)) &&
    validShare(t) &&
    Number.isSafeInteger(t.recovery) &&
    t.recovery > t.end &&
    run.rows.every(
      (r) =>
        typeof r?.address === "string" &&
        typeof r.amount === "string" &&
        /^[1-9]\d{0,19}$/.test(r.amount) &&
        BigInt(r.amount) < 2n ** 64n &&
        (t.cliffBps === undefined || (firstUnlock(BigInt(r.amount), t) ?? 0n) > 0n),
    ) &&
    new Set(run.rows.map((r) => r.address)).size === run.rows.length
  );
}

// The server supplies the newest attempt first. Nothing in local storage can
// mark a row confirmed or authorize skipping an earlier agreement.
export function scheduleProgress(batch: ScheduleBatch, drafts: ScheduleDraft[]) {
  const byIndex = new Map<number, ScheduleDraft>();
  for (const d of drafts) {
    if (d.run !== batch.id) continue;
    const row = batch.rows[d.index];
    if (!row || row.address !== d.address || row.amount !== d.amount || batch.terms.unit !== d.unit) return null;
    if (!byIndex.has(d.index)) byIndex.set(d.index, d);
    else if (!["expired", "stale", "discarded"].includes(d.state)) return null;
  }
  const index = batch.rows.findIndex((_, i) => byIndex.get(i)?.state !== "confirmed");
  if (index >= 0 && Array.from(byIndex.keys()).some((i) => i > index)) return null;
  const current = byIndex.get(index);
  const blocked = !!current && !["expired", "stale", "discarded"].includes(current.state);
  return { byIndex, index, blocked, current };
}
