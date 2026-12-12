import { describe, expect, it } from "vitest";
import { invoiceOf, planOf, reviewKeys, statusOf, type GrantInput } from "./business";
import type { AccountView } from "./server/accounts";
const [vendor, a, b, c, arbiter] = ["1", "2", "3", "4", "5"].map((x) => x.repeat(56));
const address = "vendor-address";
const unit = "a".repeat(56) + "4243";
const view = {
  network: "devnet",
  slug: "studio",
  payees: [{ address, key: vendor, label: "Vendor" }],
  members: [a, b, c, arbiter].map((key) => ({ key })),
  overseers: [],
  balances: [],
  tokens: [{ unit, decimals: 2, ticker: "BC" }],
  limits: [],
} as unknown as AccountView;
function form(values: Record<string, string> = {}) {
  const f = new FormData();
  for (const [k, v] of Object.entries({
    reference: "KOF-12",
    description: "Illustration",
    address,
    asset: "lovelace",
    amount: "12.5",
    start: "2026-12-01",
    end: "2026-12-09",
    due: "2026-12-11",
    ...values,
  }))
    f.set(k, v);
  return f;
}
describe("private payment requests", () => {
  it("uses the approved address and exact asset precision", () => {
    expect(invoiceOf(form(), view, vendor)).toMatchObject({ address, amount: "12500000", label: "Vendor" });
    expect(invoiceOf(form({ asset: unit, amount: "1,500.27" }), view, vendor).amount).toBe("150027");
    expect(() => invoiceOf(form(), view, a)).toThrow(/approved/);
    expect(() => invoiceOf(form({ asset: unit, amount: "1.001" }), view, vendor)).toThrow(/decimal/);
  });
  it("rejects impossible dates, inverted periods and unsafe amounts", () => {
    const invalid: Record<string, string>[] = [{ due: "2026-02-29" }, { end: "2026-11-30" }, { amount: "0" }, { amount: "1e2" }, { reference: "../" }];
    for (const fields of invalid)
      expect(() => invoiceOf(form(fields), view, vendor)).toThrow();
  });
  it("rolls over at midnight UTC, prioritizes an active payment, and reopens expired drafts", () => {
    const at = Date.parse("2026-12-12T00:00Z"),
      due = "2026-12-11";
    expect(statusOf("sent", null, undefined, due, at - 1)).toBe("Sent");
    expect(statusOf("sent", null, undefined, due, at)).toBe("Overdue");
    for (const state of ["collecting", "sending", "ready", undefined])
      expect(statusOf("linked", "id", state, due, at)).toBe("In a payment");
    for (const state of ["discarded", "stale", "expired"]) expect(statusOf("linked", "id", state, due, at)).toBe("Overdue");
    expect(statusOf("linked", "id", "confirmed", due, at)).toBe("Paid");
    expect(statusOf("declined", "id", "expired", due, at)).toBe("Declined");
  });
});
const input: GrantInput = {
  address,
  unit: "lovelace",
  title: "Commission",
  deadline: 5000,
  reviewers: [a, b, c],
  needed: 2,
  arbiter,
  tranches: [
    { title: "Concept", amount: "4", start: 1100, end: 2000 },
    { title: "Delivery", amount: "5" },
  ],
};
describe("milestone grant terms", () => {
  it("preserves order and exact amounts for mixed releases", () => {
    const plan = planOf(input, view, 1000);
    expect(plan.tranches.map((t) => [t.amount, t.start])).toEqual([
      ["4000000", 1100],
      ["5000000", undefined],
    ]);
    expect(plan.reserve).toBe("3000000");
  });
  it("refuses self approval, duplicate reviewers and invalid thresholds", () => {
    for (const fields of [
      { reviewers: [vendor, b, c] },
      { arbiter: vendor },
      { arbiter: b },
      { reviewers: [a, a, c] },
      { needed: 0 },
      { needed: 4 },
      { needed: 1.5 },
      { reviewers: [a, b, "0".repeat(56)] },
    ])
      expect(() => planOf({ ...input, ...fields }, view, 1000)).toThrow();
  });
  it("rejects elapsed deadlines and invalid vesting windows", () => {
    expect(() => planOf(input, view, 5000)).toThrow(/future deadline/);
    expect(() => planOf({ ...input, tranches: [{ ...input.tranches[0], end: 1100 }] }, view, 1000)).toThrow(/vesting/);
  });
  it("accepts exactly the required reviewers, or the independent arbiter", () => {
    const plan = planOf(input, view, 1000);
    expect(reviewKeys(plan, b, [c, b], false)).toEqual([c, b]);
    expect(reviewKeys(plan, arbiter, [], true)).toEqual([arbiter]);
    for (const selected of [[a], [a, a], [a, arbiter], [b, c], [a, b, c]]) expect(() => reviewKeys(plan, a, selected, false)).toThrow();
    expect(() => reviewKeys(plan, a, [], true)).toThrow(/arbiter/);
  });
});
