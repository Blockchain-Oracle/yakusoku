import { expect, it } from "vitest";
import { membershipMetrics } from "./membership-metrics";

it("counts each pass once, keeps unredeemed benefits outstanding and ranks only collected rewards", () => {
  const event = (kind: string, amount: string, address = "A") => ({ address, amount, action: { kind } });
  const rows = [event("join", "10"), event("join", "10"), event("advance", "2"), event("retire", "10"), event("redeem", "12")];
  expect(membershipMetrics(10, [2], 6n, rows)).toMatchObject({
    outstanding: "12",
    members: 1,
    percent: 50,
    leaders: [{ address: "A", value: "2" }],
  });
  expect(membershipMetrics(10, [2], 6n, [event("redeem", "12")])).toMatchObject({ outstanding: null, percent: null });
  expect(membershipMetrics(10, [2], 6n, [])).toMatchObject({ outstanding: "0", percent: null });
});
