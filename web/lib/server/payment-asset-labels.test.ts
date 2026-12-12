import { beforeEach, describe, expect, it, vi } from "vitest";
import { NETWORK } from "../networks";
import { paymentAssetLabels } from "./payment-asset-labels";

const { where } = vi.hoisted(() => ({ where: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("../db", () => ({
  getDb: async () => ({ db: { select: () => ({ from: () => ({ where }) }) } }),
}));

const unit = "aa".repeat(28) + "01";
const other = "bb".repeat(28) + "01";
const view = {
  network: "preprod" as const,
  slug: "studio",
  tokens: [{ unit, ticker: "OLD", name: "Old token", decimals: 4 }],
};
const modern = { detail: { ticker: "NEW", issuance: { unit, decimals: 6 } } };
const legacy = { detail: { ticker: "OLD" } };

describe("Payment document asset labels", () => {
  beforeEach(() => {
    where.mockReset();
  });

  it("uses the network stablecoin without a launch lookup for an ADA and stablecoin payment", async () => {
    const stable = NETWORK.preprod.stable!;
    const labels = await paymentAssetLabels(view, ["lovelace", stable.unit]);
    expect(labels.get(stable.unit)).toMatchObject({ ticker: stable.ticker, decimals: stable.decimals });
    expect(where).not.toHaveBeenCalled();
  });

  it("uses identical precision for a single payslip and a multi-output payment receipt", async () => {
    where.mockResolvedValue([modern, legacy]);
    const one = await paymentAssetLabels(view, [unit]);
    const many = await paymentAssetLabels(view, [unit, other, unit]);
    expect(one.get(unit)).toEqual({ ticker: "NEW", decimals: 6 });
    expect(many).toEqual(one);
    expect(many.has(other)).toBe(false);
  });

  it("uses a matching account token only for legacy confirmed launches", async () => {
    where.mockResolvedValueOnce([]).mockResolvedValueOnce([legacy]).mockResolvedValueOnce([modern]);
    expect((await paymentAssetLabels(view, [unit])).size).toBe(0);
    expect((await paymentAssetLabels(view, [unit, other])).get(unit)).toEqual({ ticker: "OLD", decimals: 4 });
    const different = { ...view, tokens: [{ ...view.tokens[0], unit: other }] };
    expect((await paymentAssetLabels(different, [other])).size).toBe(0);
  });

  it("leaves unknown or invalid precision in integer base units", async () => {
    for (const [ticker, decimals] of [
      ["ADA", 6],
      ["lovelace", 0],
      ["NEW", 19],
      ["NEW", 2.5],
      ["NEW", -1],
      ["bad label", 6],
    ]) {
      where.mockResolvedValueOnce([{ detail: { ticker, issuance: { unit, decimals } } }]);
      expect((await paymentAssetLabels(view, [unit])).size).toBe(0);
    }
  });
});
