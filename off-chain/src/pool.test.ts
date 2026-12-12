import { expect, it } from "vitest";
import { initialPoolLiquidity } from "./account/pool.js";

it("rounds Minswap liquidity up without floating-point loss", () => {
  expect(initialPoolLiquidity(2_000_000n, 25_000n) - 10n).toBe(223597n);
  expect(initialPoolLiquidity(121n, 121n)).toBe(121n);
  const max = (1n << 63n) - 1n;
  expect(initialPoolLiquidity(max - 1n, max)).toBe(max);
  expect(() => initialPoolLiquidity(10n, 10n)).toThrow();
  expect(() => initialPoolLiquidity(0n, 50n)).toThrow();
  expect(() => initialPoolLiquidity(max + 1n, 1n)).toThrow();
});
