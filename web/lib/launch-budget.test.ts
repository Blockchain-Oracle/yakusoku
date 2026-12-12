import { expect, it } from "vitest";
import { validateBudgets, type Budget } from "./launch-budget";

const start = Date.parse("2026-12-12");
const team: Budget = { category: "team", amount: "1000", share: "12.5", cliff: "2027-01-01", end: "2027-04-01" };
it("counts initial transfers and all launch budgets against the fixed supply in base units", () => {
  const budgets: Budget[] = [team, { category: "pool", amount: "1200" }, { category: "airdrop", amount: "3" }];
  expect(validateBudgets(budgets, 1n, 2204n, start)).toBe("");
  expect(validateBudgets(budgets, 2n, 2204n, start)).toMatch(/exceed/);
  expect(validateBudgets([team, team], 0n, 4000n, start)).toMatch(/once/);
});
it("blocks past or inverted cliffs, impossible dates and zero-unit releases", () => {
  for (const change of [{ cliff: "2027-02-31" }, { cliff: "2026-01-01" }, { end: team.cliff }, { amount: "1" }, { share: "100" }])
    expect(validateBudgets([{ ...team, ...change }], 0n, 2000n, start)).not.toBe("");
});
