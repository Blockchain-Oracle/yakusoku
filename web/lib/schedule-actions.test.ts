import { beforeEach, describe, expect, it, vi } from "vitest";
import { hexToBech32 } from "./address";
import type { ScheduleBatch } from "./schedule-batch";
import { draftScheduleRow } from "@/app/[network]/[project]/vesting/new/batch-actions";
import { draftVestingAction } from "./actions";

// These checks stop at the draft builder. No signing or submission is involved.
const mocks = vi.hoisted(() => ({ draft: vi.fn(), items: vi.fn(), context: vi.fn(), account: vi.fn() }));
vi.mock("./db", () => ({ getDb: async () => ({ withLock: async (_name: string, fn: () => unknown) => fn() }) }));
vi.mock("./server/auth", () => ({ viewer: vi.fn() }));
vi.mock("./server/chain", () => ({ availability: vi.fn() }));
vi.mock("./server/project", () => ({ projectContext: mocks.context, freshPayments: vi.fn() }));
vi.mock("./server/accounts", () => ({ loadProject: mocks.account }));
vi.mock("./server/vesting", () => ({ draftVesting: mocks.draft }));
vi.mock("./server/payments", () => ({ listPayments: mocks.items, paymentView: vi.fn() }));

const signer = "1".repeat(56);
const payer = { kind: "browser" as const, address: hexToBech32("60" + signer), utxos: [] };
const batch: ScheduleBatch = {
  id: "2".repeat(32),
  decimals: 6,
  rows: [
    { address: "first", amount: "2500000" },
    { address: "next", amount: "2100000" },
  ],
  terms: {
    unit: "lovelace",
    reason: "Monthly release",
    start: 1,
    cliff: null,
    end: 4102444800000,
    recovery: 4102444801000,
    stoppable: false,
    signers: [signer],
  },
};
const view = {
  mode: "team",
  walletRef: "account#0",
  tokens: [],
  balances: [{ unit: "lovelace" }],
  payees: batch.rows.map((r) => ({ address: r.address, label: r.address })),
};
const draft = (index = 0) => draftScheduleRow("devnet", "account", batch, signer, index, view.walletRef, payer);

describe("Schedule review ordering", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.context.mockResolvedValue({ kind: "open", role: "signer", viewer: { keyHash: signer }, view });
    mocks.account.mockResolvedValue({ view });
    mocks.items.mockResolvedValue([]);
    mocks.draft.mockResolvedValue({ ok: false, refusal: { message: "Check the fee" } });
  });
  it("keeps a list review out of the single-schedule action", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const single = {
        ...batch.terms,
        recipient: "first",
        label: "first",
        amount: "2500000",
        scheduleBatch: { id: batch.id, index: 0, count: 2 },
      };
      expect(await draftVestingAction("devnet", "account", single, payer)).toMatchObject({
        ok: false,
        error: expect.stringContaining("Resume"),
      });
      expect(mocks.draft).not.toHaveBeenCalled();
    } finally {
      error.mockRestore();
    }
  });
  it("checks the current output, earlier rows and the signing wallet before calling the builder", async () => {
    await draft(1);
    await draftScheduleRow("devnet", "account", batch, signer, 0, "old#1", payer);
    await draftScheduleRow("devnet", "account", batch, signer, 0, view.walletRef, {
      ...payer,
      address: hexToBech32("60" + "3".repeat(56)),
    });
    mocks.items.mockResolvedValueOnce([{ state: "collecting", id: "existing", spends: JSON.stringify({ wallet: view.walletRef }) }]);
    await draft();
    expect(mocks.draft).not.toHaveBeenCalled();
  });
  it("passes exactly one row to the review builder across overlapping requests", async () => {
    const results = await Promise.all([draft(), draft()]);
    expect(mocks.draft).toHaveBeenCalledTimes(1);
    expect(mocks.draft.mock.calls[0][3]).toMatchObject({
      recipient: "first",
      amount: "2500000",
      scheduleBatch: { id: batch.id, index: 0, count: 2 },
    });
    expect(results).toContainEqual(expect.objectContaining({ error: "Check the fee" }));
  });
  it("resumes the approved cliff share and refuses a change after the first funding", async () => {
    const terms = { ...batch.terms, cliff: 2000000000000, cliffBps: 2500 };
    mocks.items.mockResolvedValue([
      {
        id: "signed",
        state: "confirmed",
        kind: "vesting",
        drafterKey: signer,
        spends: JSON.stringify({ wallet: "prior#0" }),
        detail: { ...terms, recipient: "first", amount: "2500000", scheduleBatch: { id: batch.id, index: 0, count: 2 } },
      },
    ]);
    const resume = (cliffBps?: number) =>
      draftScheduleRow("devnet", "account", { ...batch, terms: { ...terms, cliffBps } }, signer, 1, view.walletRef, payer);
    await resume();
    await resume(3000);
    expect(mocks.draft).not.toHaveBeenCalled();
    await resume(2500);
    expect(mocks.draft).toHaveBeenCalledTimes(1);
    expect(mocks.draft.mock.calls[0][3]).toMatchObject({ recipient: "next", cliffBps: 2500 });
  });
});
