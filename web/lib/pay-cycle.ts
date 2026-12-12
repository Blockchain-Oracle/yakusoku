import { amountFor, assetsOf, cleanText, dateField } from "./business";
import { clean, type Token } from "./format";
import { EMAIL } from "./profile";
import type { AccountView } from "./server/accounts";

export const frequencies = ["Monthly", "Twice a month", "Every two weeks", "Weekly"] as const;
export const kinds = ["Fixed", "Per task", "Milestone"] as const;
export const firstOptions = ["Calculated", "Full", "Custom"] as const;
export type TermsForm = {
  name: string;
  email: string;
  role: string;
  kind: (typeof kinds)[number];
  amount: string;
  unit: string;
  frequency: (typeof frequencies)[number];
  start: string;
  end: string;
  first: (typeof firstOptions)[number];
  custom: string;
  notice: string;
  note: string;
};
export type PayTerms = Omit<TermsForm, "email" | "unit"> & { token: Token };
export const today = (ms = Date.now()) => new Date(ms).toISOString().slice(0, 10);
export const displayDate = (date: string) =>
  new Date(date).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
export const freshTerms = (): TermsForm => ({
  name: "",
  email: "",
  role: "",
  kind: "Fixed",
  amount: "",
  unit: "lovelace",
  frequency: "Monthly",
  start: today(),
  end: "",
  first: "Calculated",
  custom: "",
  notice: "10",
  note: "",
});
export const dayMs = 86400000;
export function validateTerms(input: TermsForm, view: AccountView) {
  const token = assetsOf(view).find((a) => a.unit === input.unit);
  if (!token || !kinds.includes(input.kind) || !frequencies.includes(input.frequency) || !firstOptions.includes(input.first))
    throw Error("Choose a valid payment type, asset and cycle.");
  const start = dateField(input.start),
    end = input.end ? dateField(input.end) : "";
  if ((end && end < start) || start < "2000-01-01" || start > "2100-12-31" || end > "2100-12-31")
    throw Error("Check the start and end dates.");
  if (!/^\d{1,3}$/.test(input.notice) || Number(input.notice) > 365) throw Error("Enter a notice period of 0 to 365 days.");
  const email = input.email.trim().toLowerCase();
  if (email && (!EMAIL.test(email) || email.length > 254)) throw Error("Check the invitation email address.");
  const name = cleanText(input.name, "a name", 40),
    role = cleanText(input.role, "a role", 70);
  if (clean(name) !== name || clean(role) !== role) throw Error("Use visible characters in the name and role.");
  const terms: PayTerms = {
    name,
    role,
    kind: input.kind,
    token,
    amount: amountFor(input.amount, token),
    frequency: input.frequency,
    start,
    end,
    notice: input.notice,
    first: input.kind === "Fixed" ? input.first : "Full",
    custom: input.kind === "Fixed" && input.first === "Custom" ? amountFor(input.custom, token) : "",
    note: clean(input.note, 500),
  };
  if (terms.kind === "Fixed" && cycle(terms, start).amount === "0")
    throw Error("The calculated first payment rounds to zero. Choose a full or custom amount.");
  return { terms, email };
}

// Calendar periods and inclusive service days are UTC. Never turn a month into 30 days.
export function cycle(t: PayTerms, from: string) {
  const date = new Date(from);
  const d = date.getUTCDate(),
    m = date.getUTCMonth(),
    y = date.getUTCFullYear();
  const length = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  let size = length,
    left = length - d + 1;
  if (t.frequency === "Twice a month") {
    size = d <= 15 ? 15 : length - 15;
    if (d <= 15) left = 16 - d;
  } else if (t.frequency !== "Monthly") {
    size = t.frequency === "Weekly" ? 7 : 14;
    left = size;
  }
  const due = today(Date.parse(from) + (left - 1) * dayMs);
  const dateDue = t.end && t.end < due ? t.end : due;
  const days = 1 + (Date.parse(dateDue) - Date.parse(from)) / dayMs;
  const amount =
    from === t.start && t.first !== "Calculated"
      ? t.first === "Custom"
        ? t.custom
        : t.amount
      : String((BigInt(t.amount) * BigInt(days) + BigInt(Math.floor(size / 2))) / BigInt(size));
  return { due: dateDue, amount, next: today(Date.parse(dateDue) + dayMs) };
}
export function schedule(t: PayTerms, limit = 4, from = t.start) {
  const rows: ReturnType<typeof cycle>[] = [];
  if (t.kind === "Fixed")
    while (rows.length < limit && (!t.end || from <= t.end)) {
      const row = cycle(t, from);
      rows.push(row);
      from = row.next;
    }
  return rows;
}
export function dueNow(t: PayTerms, lastPaid: string | null, now: string) {
  const from = lastPaid ? today(Date.parse(lastPaid) + dayMs) : t.start;
  const upcoming = schedule(t, 1, from)[0];
  let amount = 0n;
  const dates: string[] = [];
  if (upcoming)
    for (let cursor = from; cursor <= now && (!t.end || cursor <= t.end);) {
      const line = cycle(t, cursor);
      if (line.due > now) break;
      amount += BigInt(line.amount);
      dates.push(line.due);
      cursor = line.next;
    }
  return { upcoming, amount: String(amount), dates };
}
