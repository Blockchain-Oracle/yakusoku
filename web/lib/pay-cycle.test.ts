import { describe, it, expect } from "vitest";
import { freshTerms, schedule, dueNow, validateTerms, type PayTerms } from "./pay-cycle";
import type { AccountView } from "./server/accounts";

const fixed: PayTerms = {
  ...freshTerms(),
  name: "Sam",
  role: "Writer",
  start: "2028-02-15",
  amount: "29000000",
  token: { name: "ADA", ticker: "ADA", decimals: 6, unit: "lovelace" },
};
describe("Calendar payroll", () => {
  it("prorates leap February inclusively in base units, then pays full March", () => {
    expect(schedule(fixed, 2)).toEqual([
      { due: "2028-02-29", next: "2028-03-01", amount: "15000000" },
      { due: "2028-03-31", next: "2028-04-01", amount: "29000000" },
    ]);
  });
  it("splits at the 15th, caps the final date and honours a custom first amount once", () => {
    const t: PayTerms = {
      ...fixed,
      frequency: "Twice a month",
      first: "Custom",
      custom: "9999999",
      amount: "14000000",
      end: "2028-02-18",
    };
    expect(schedule(t)).toEqual([
      { due: "2028-02-15", next: "2028-02-16", amount: "9999999" },
      { due: "2028-02-18", next: "2028-02-19", amount: "3000000" },
    ]);
    expect(dueNow(t, "2028-02-18", "2028-03-01").upcoming).toBeUndefined();
  });
  it("aggregates unpaid dates only, never a future period or a paid one", () => {
    const t: PayTerms = { ...fixed, start: "2026-12-25", frequency: "Weekly" };
    expect(dueNow(t, null, "2026-12-30").dates).toEqual([]);
    expect(dueNow(t, "2026-12-31", "2027-01-20")).toMatchObject({ dates: ["2027-01-07", "2027-01-14"], amount: "58000000" });
    expect(dueNow({ ...t, frequency: "Every two weeks" }, null, "2027-01-07").dates).toEqual(["2027-01-07"]);
  });
  it("doesn't automatically pay work awaiting approval", () => {
    for (const kind of ["Per task", "Milestone"] as const) expect(dueNow({ ...fixed, kind }, null, "2029-01-01").dates).toEqual([]);
  });
  it("rejects invalid service dates and inconsistent caps", () => {
    const view = { balances: [], tokens: [], limits: [] } as unknown as AccountView;
    const form = { ...freshTerms(), name: "Sam", role: "Writer", start: "2026-01-01", amount: "20" };
    expect(validateTerms(form, view).terms.amount).toBe("20000000");
    for (const edit of [{ start: "2026-02-29" }, { end: "2025-12-30" }, { notice: "400" }, { amount: "0" }])
      expect(() => validateTerms({ ...form, ...edit }, view)).toThrow();
  });
});
