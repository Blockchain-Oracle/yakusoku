import { it, expect, vi } from "vitest";
import { transferLines } from "./explorer";
vi.mock("server-only", () => ({}));
it("exposes only the public transfer fields and skips malformed transfers", () => {
  const row = { address: "recipient", unit: "lovelace", amount: "2000000" };
  expect(
    transferLines([
      { ...row, label: "Private name", memo: "pay", email: "ignored" },
      null,
      { ...row, amount: "-1" },
      { ...row, amount: "0.5" },
    ]),
  ).toEqual([row]);
  expect(transferLines(undefined)).toEqual([]);
});
