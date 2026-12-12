import { tokenOf, type Token } from "./format";
import type { AccountView } from "./server/accounts";
import { paymentAmount } from "./payroll";
export type Invoice = {
  adjustment?: "Expense" | "Bonus" | "Overtime";
  address: string;
  label: string;
  amount: string;
  token: Token;
  reference: string;
  description: string;
  start: string;
  end: string;
  due: string;
};
export type TrancheInput = { title: string; amount: string; start?: number; end?: number };
export type GrantInput = {
  title: string;
  address: string;
  unit: string;
  tranches: TrancheInput[];
  deadline: number;
  reviewers: string[];
  needed: number;
  arbiter: string | null;
};
export type GrantPlan = GrantInput & { token: Token; owner: string; label: string; reserve: string; contract?: string };
export type Delivery = { grant: string; deadline: number; index: number; note: string; reviewers: string[]; arbiter: string | null };
export const retryable = (state?: string) => !!state && ["discarded", "stale", "expired", "failed"].includes(state);
export const fileLimit = 4 * 1024 * 1024;
export function statusOf(phase: string, payment: string | null, state?: string, due?: string, now = Date.now()) {
  if (phase === "declined") return "Declined";
  if (payment && state === "confirmed") return "Paid";
  if (payment && !retryable(state)) return "In a payment";
  return due && due < new Date(now).toISOString().slice(0, 10) ? "Overdue" : "Sent";
}
export function assetsOf(view: AccountView) {
  return [
    ...new Set(["lovelace", ...view.balances.map((b) => b.unit), ...view.tokens.map((t) => t.unit), ...view.limits.map((t) => t.unit)]),
  ]
    .filter((u) => u !== view.marker)
    .map((unit) =>
      tokenOf(
        unit,
        view.tokens.find((t) => t.unit === unit),
      ),
    );
}
export function dateField(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value)
    throw Error("Choose a valid calendar date.");
  return value;
}
export function cleanText(value: unknown, label: string, max: number) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > max || /[\u0000-\u0008\u000b-\u001f\u007f]/.test(value))
    throw Error("Enter " + label + " in up to " + max + " characters.");
  return value.trim();
}
export function amountFor(value: string, token: Token) {
  const n = paymentAmount(value, token.decimals);
  if (!n || n < 1n) throw Error("Enter a positive " + token.ticker + " amount with up to " + token.decimals + " decimal places.");
  return String(n);
}
export function invoiceOf(form: FormData, view: AccountView, owner: string): Invoice {
  const get = (name: string) => String(form.get(name) ?? "").trim();
  const who = view.payees.find((p) => p.key === owner && p.address === get("address"));
  if (!who || view.mode === "community") throw Error("Sign in with the approved recipient wallet for this request.");
  const token = assetsOf(view).find((t) => t.unit === get("asset"));
  if (!token) throw Error("Choose an account asset.");
  const start = dateField(get("start")),
    end = dateField(get("end")),
    due = dateField(get("due"));
  if (start > end) throw Error("The service period must end on or after its first day.");
  const adjustment = get("adjustment");
  if (adjustment && adjustment!=="Expense" && adjustment!=="Bonus" && adjustment!=="Overtime")
    throw Error("Select an adjustment type.");
  const reference = cleanText(get("reference"), "an invoice number", 32);
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._/-]*$/.test(reference)) throw Error("Use letters, digits, dots, slashes or dashes for the invoice number.");
  return {
    start,
    end,
    due,
    ...(adjustment ? {adjustment: adjustment as Invoice["adjustment"]} : {}),
    address: who.address,
    label: who.label,
    amount: amountFor(get("amount"), token),
    token,
    reference,
    description: cleanText(get("description"), "a description", 220),
  };
}

export function planOf(input: GrantInput, view: AccountView, from: number): GrantPlan {
  const who = view.payees.find((p) => p.address === input.address);
  if (!who || view.mode === "community") throw Error("Choose an approved vendor.");
  const token = assetsOf(view).find((t) => t.unit === input.unit);
  if (!token) throw Error("Choose an account asset.");
  if (
    !Array.isArray(input.reviewers) ||
    new Set(input.reviewers).size !== input.reviewers.length ||
    !Number.isInteger(input.needed) ||
    input.needed < 1 ||
    input.needed > input.reviewers.length
  )
    throw Error("Select distinct reviewers and a valid approval threshold.");
  if (input.reviewers.includes(who.key) || input.arbiter === who.key) throw Error("The vendor cannot review or arbitrate their own work.");
  if (input.arbiter !== null && input.reviewers.includes(input.arbiter))
    throw Error("Choose an independent arbiter outside the reviewer group.");
  const keys = [...view.payees, ...view.members, ...view.overseers].map((m) => m.key);
  if ([...input.reviewers, ...(input.arbiter !== null ? [input.arbiter] : [])].some((k) => !keys.includes(k) || !/^[0-9a-f]{56}$/.test(k)))
    throw Error("Choose reviewers and an arbiter from the account.");
  if (!Number.isSafeInteger(input.deadline) || input.deadline <= from || input.deadline > 253402300799999)
    throw Error("Choose a future deadline.");
  if (!Array.isArray(input.tranches) || !input.tranches.length) throw Error("Add at least one tranche.");
  const tranches = input.tranches.map((t) => {
    const amount = amountFor(t.amount, token);
    const title = cleanText(t.title, "acceptance criteria", 160);
    if (t.start === undefined && t.end === undefined) return { amount, title };
    if (
      typeof t.start !== "number" ||
      typeof t.end !== "number" ||
      !Number.isSafeInteger(t.start) ||
      !Number.isSafeInteger(t.end) ||
      t.start <= 0 ||
      t.end <= t.start ||
      t.end <= from ||
      t.end > 253370764799999
    )
      throw Error("Choose a vesting start before its future end.");
    return { amount, title, start: t.start, end: t.end };
  });
  const title = cleanText(input.title, "a grant title", 52);
  if (new TextEncoder().encode(title).length > 64) throw Error("Shorten the public grant title to 64 bytes.");
  return {
    title,
    address: who.address,
    owner: who.key,
    label: who.label,
    unit: token.unit,
    token,
    tranches,
    reviewers: input.reviewers,
    needed: input.needed,
    arbiter: input.arbiter,
    deadline: input.deadline,
    reserve: "3000000",
  };
}
export function reviewKeys(plan: GrantPlan, you: string, selected: string[], arbitrate: boolean) {
  if (arbitrate) {
    if (plan.arbiter !== you) throw Error("Only the named arbiter may rule on this tranche.");
    return [you];
  }
  if (
    !Array.isArray(selected) ||
    !selected.includes(you) ||
    new Set(selected).size !== plan.needed ||
    selected.length !== plan.needed ||
    selected.some((k) => !plan.reviewers.includes(k))
  )
    throw Error("Choose exactly the required reviewers, including yourself.");
  return selected;
}
