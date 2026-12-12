import { expect, it } from "vitest";
import { distribution, shareOf, unvested } from "./token-distribution";
it("reconciles holder pages against supply without rounding large quantities", () => {
  const a = { address: "a", quantity: "123456789000000001" },
    b = { address: "b", quantity: "1" };
  expect(distribution([b, a], "123456789000000002")).toEqual([a, b]);
  expect(() => distribution([a], "123456789000000002")).toThrow();
  expect(() => distribution([b, b], "2")).toThrow();
  expect(shareOf(1n, 10000000000000n)).toBe("<0.01%");
  expect(shareOf(999999n, 1000000n)).toBe(">99.99%");
  expect(shareOf(1n, 3n)).toBe("33.33%");
});
it("counts only unvested project units as locked, excluding claimable and unrelated balances", () => {
  const a = { unit: "a", total: "110", vested: "41", claimed: "12" };
  expect(unvested([a, { ...a, unit: "b" }], "a")).toBe(69n);
  expect(() => unvested([{ ...a, claimed: "55" }], "a")).toThrow();
});
