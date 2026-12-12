import { beforeEach, describe, expect, it, vi } from "vitest";
import { hexToBech32 } from "../address";
import { notifyScheduleOperation } from "./schedule-notifications";

const { sent } = vi.hoisted(() => ({ sent: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("./notifications", () => ({ notify: sent }));
vi.mock("./accounts", () => ({
  projectRow: async () => ({ name: "Studio" }),
  loadProject: async () => ({ view: { members: [{ key: "signer" }, { key: "old" }], overseers: [{ key: "reviewer" }] } }),
}));

const change = {
  area: "schedule-change" as const,
  schedule: "abc",
  unit: "lovelace",
  amount: "4000000",
  ada: "4000000",
  account: "Studio",
  previousRecipient: "old",
  destination: hexToBech32("60" + "01".repeat(28)),
};
const keys = () => sent.mock.calls.map(([n]) => n.recipientKey).sort();

describe("Confirmed schedule notifications", () => {
  beforeEach(() => {
    sent.mockClear();
  });
  it("addresses both wallets and all signers once with stable keys for retries", async () => {
    const move = { ...change, action: "move" as const };
    await notifyScheduleOperation("devnet", "studio", "hash", move);
    expect(keys()).toEqual(["01".repeat(28), "old", "signer"]);
    const first = sent.mock.calls.map(([n]) => [n.recipientKey, n.kind, n.item]);
    sent.mockClear();
    await notifyScheduleOperation("devnet", "studio", "hash", move);
    expect(sent.mock.calls.map(([n]) => [n.recipientKey, n.kind, n.item])).toEqual(first);
    expect(sent.mock.calls[0][0].href).toBe("/devnet/studio/vesting/abc");
  });
  it("notifies the prior recipient, signers and reviewers for a recovery", async () => {
    await notifyScheduleOperation("devnet", "studio", "hash", { ...change, action: "recover" });
    expect(keys()).toEqual(["old", "reviewer", "signer"]);
  });
  it("sends pushed and claimed receipts to recipients and signers", async () => {
    for (const action of ["push", "claim"] as const) {
      sent.mockClear();
      await notifyScheduleOperation("devnet", "studio", "hash", {
        area: "schedule",
        action,
        schedule: "abc",
        recipient: "receiver",
        destination: change.destination,
        released: "1000000",
        adaReleased: "1000000",
        unit: "lovelace",
      });
      expect(keys()).toEqual(["old", "receiver", "signer"]);
    }
  });
});
