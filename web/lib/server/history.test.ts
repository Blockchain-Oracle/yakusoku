import { expect, it, vi } from "vitest";
import type { AccountView } from "./accounts";
import { accountHistory } from "./history";

const mocks = vi.hoisted(() => ({ get: vi.fn(), where: vi.fn(), update: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("./chain", () => ({ getChain: async () => ({ provider: { get: mocks.get } }) }));
vi.mock("../db", () => ({
  getDb: async () => ({
    db: {
      select: () => ({ from: () => ({ where: mocks.where }) }),
      insert: () => ({ values: () => ({ onConflictDoUpdate: mocks.update }) }),
    },
  }),
}));

const view = {
  slug: "test", network: "mainnet", marker: "marker", addresses: { wallet: "treasury", vesting: "lock" },
} as unknown as AccountView;
const point = (address: string, lovelace: number, output_index = 0) => ({
  address, output_index, amount: [
    { unit: "lovelace", quantity: String(lovelace) },
    ...(address === "treasury" ? [{ unit: "marker", quantity: "1" }] : []),
  ],
});

it("refreshes legacy cache rows, removes reference and collateral entries, and reuses the corrected history", async () => {
  const hashes = ["aa", "bb", "cc", "dd"].map((prefix) => prefix.repeat(32));
  const listed = hashes.map((tx_hash, index) => ({ tx_hash, block_time: 100 + index }));
  const bodies = [
    { inputs: [point("owner", 6)], outputs: [point("treasury", 5)] },
    {
      inputs: [{ ...point("script", 30), reference: true }, point("treasury", 5), point("owner", 4)],
      outputs: [point("treasury", 8)],
    },
    {
      inputs: [point("treasury", 8), { ...point("owner", 15), collateral: true }],
      outputs: [point("owner", 1), point("treasury", 6, 1), { ...point("owner", 13, 2), collateral: true }],
    },
    { inputs: [point("treasury", 6)], outputs: [point("lock", 2), point("treasury", 3, 1)] },
  ];
  mocks.get.mockImplementation(async (path: string) => {
    if (path.startsWith("addresses/")) return listed;
    const [, hash, suffix] = path.split("/");
    return suffix ? { hash, ...bodies[hashes.indexOf(hash)] } : { hash, block_height: 10, valid_contract: true, fees: "1" };
  });
  const cached = hashes.map((hash) => ({ hash, body: { inputs: [], outputs: [point("stale", 999)] } }));
  mocks.where.mockResolvedValueOnce(cached).mockResolvedValue([]);
  const items = await accountHistory(view, { fresh: true });
  expect(items.map((i) => i.kind)).toEqual(["opened", "deposit", "payment", "payment"]);
  expect(items[1].from).toBe("owner");
  expect(items[2].paid).toEqual([{ address: "owner", unit: "lovelace", quantity: "1" }]);
  expect(items[3].paid[0]).toMatchObject({ label: "Vesting contract", quantity: "2" });
  expect(mocks.update).toHaveBeenCalledTimes(4);
  const refreshed = mocks.update.mock.calls.map(([{ set }], i) => ({ hash: hashes[i], body: set.body }));
  mocks.where.mockResolvedValueOnce(refreshed);
  mocks.get.mockClear();
  expect(await accountHistory(view, { fresh: true })).toEqual(items);
  expect(mocks.get).toHaveBeenCalledTimes(1);
});

it("does not fall back to unfiltered data when confirmation is unavailable", async () => {
  const hash = "ab".repeat(32);
  mocks.get.mockResolvedValueOnce([{ tx_hash: hash, block_time: 100 }]).mockRejectedValue(Error("Offline"));
  mocks.where.mockResolvedValueOnce([{ hash, body: { inputs: [], outputs: [point("treasury", 1000)] } }]).mockResolvedValue([]);
  expect(await accountHistory(view, { fresh: true })).toEqual([]);
});
