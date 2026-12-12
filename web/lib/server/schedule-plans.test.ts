import { beforeAll, afterAll, beforeEach, it, expect, vi } from "vitest";
import { testDb } from "../db/test-db";
import { schedulePlans, operations } from "../db/schema";
import { changePlan, deliveryPlan } from "./schedule-plans";
import { submitOperation, prepareOperation } from "./operations";

let handle: Awaited<ReturnType<typeof testDb>>;
const id = "12".repeat(32) + "-0";
const push = vi.fn();
const project = "cycles";
let stoppable = true;
vi.mock("server-only", () => ({}));
vi.mock("../db", () => ({ getDb: () => handle }));
vi.mock("./app-events", () => ({ publishApp: async () => {} }));
vi.mock("./chain", () => ({ getChain: async () => ({}) }));
vi.mock("./accounts", () => ({ invalidate: () => {} }));
vi.mock("./vesting", () => ({
  scheduleById: async () => ({
    loaded: { signers: { members: ["lead"] } },
    schedule: { view: { stoppable, recipient: { key: "owner" }, state: "releasing", start: 0, end: Date.now() + 1000000, cliff: null } },
  }),
}));
vi.mock("./offchain", () => ({
  offchainServer: async () => ({
    mergeWitness: async () => ({ signed: ["sponsor"], tx: "signed" }),
    resolveTxHash: () => "hash",
    submitTx: push,
  }),
}));
vi.mock("./devnet-wallets", () => ({}));
vi.mock("./payments", () => ({}));
vi.mock("./notifications", () => ({}));
beforeAll(async () => {
  handle = await testDb();
});
afterAll(async () => {
  await handle.close();
});
beforeEach(async () => {
  stoppable = true;
  push.mockClear();
  await handle.db.delete(schedulePlans);
  await handle.db.delete(operations);
});
const plan = (key: string, how: string, version: string | null = null) => changePlan("devnet", project, id, key, "owner", how, version);
it("requires the right wallet, recipient and network for delivery", async () => {
  await expect(plan("stranger", "daily")).rejects.toThrow();
  await expect(changePlan("devnet", project, id, "lead", "previous", "daily", null)).rejects.toThrow();
  await expect(changePlan("preprod", project, id, "owner", "owner", "daily", null)).rejects.toThrow();
  stoppable = false;
  await expect(plan("lead", "weekly")).rejects.toThrow();
  await plan("owner", "weekly");
  expect((await handle.db.select().from(schedulePlans))[0].mode).toBe("remind");
});
it("prevents an old tab from undoing a cancellation or replacing a submitted release", async () => {
  const initial = await plan("lead", "daily");
  const stopped = await plan("lead", "off", initial.revision);
  await expect(plan("owner", "daily", initial.revision)).rejects.toThrow();
  expect((await deliveryPlan("devnet", project, id))?.state).toBe("off");
  const active = await plan("owner", "daily", stopped.revision);
  await handle.db.update(schedulePlans).set({ state: "pending", hash: "hash" });
  await expect(plan("lead", "off", active.revision)).rejects.toThrow();
});
it("rolls back a lost reservation and never resubmits an uncertain transaction", async () => {
  await prepareOperation("devnet", project, "hash", "schedule");
  const submit = (reserve: () => Promise<void>) => submitOperation("devnet", project, "tx", "w", false, reserve);
  await expect(
    submit(async () => {
      throw Error("cancelled");
    }),
  ).rejects.toThrow("cancelled");
  expect((await handle.db.select().from(operations))[0].state).toBe("prepared");
  expect(push).not.toHaveBeenCalled();
  push.mockRejectedValueOnce(Error("timeout"));
  await submit(async () => {});
  expect((await handle.db.select().from(operations))[0]).toMatchObject({ state: "pending", signedTx: "signed" });
  await expect(submit(async () => {})).rejects.toThrow();
  expect(push).toHaveBeenCalledTimes(1);
});
