import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { testDb } from "../db/test-db";
import { requests, workFiles } from "../db/schema";
import { fileLimit } from "../business";
import type { AccountView } from "./accounts";
import { linkRequest } from "./request-link";
import { attachment, available, canRead, decline, hashFile, protect, reveal, saveWork, type WorkRow } from "./work-requests";
vi.mock("server-only", () => ({}));
vi.mock("./secrets", () => ({ getSecrets: () => ({ agentKeySecret: "temporary test material" }) }));
vi.mock("./project", () => ({}));
vi.mock("./notifications", () => ({ notify: vi.fn() }));
vi.mock("./devnet-wallets", () => ({}));
vi.mock("./payments", () => ({ refreshPayment: vi.fn(async (_network, id) => ({ state: id, project: "studio" })) }));
vi.mock("../db", () => ({ getDb: () => handle }));
let handle: Awaited<ReturnType<typeof testDb>>;
const bytes = Buffer.from("%PDF-1.7\nSample invoice\n%%EOF");
const invoice = {
  id: "first",
  network: "devnet",
  project: "studio",
  owner: "vendor",
  kind: "invoice",
  subject: "vendor/123",
  payload: {},
  fingerprint: hashFile(bytes),
};
const view = { slug: "studio", network: "devnet", members: [{ key: "signer" }], overseers: [{ key: "overseer" }] } as AccountView;
describe("private files", () => {
  it("keeps invoice details with the vendor and account, and delivery details with reviewers", () => {
    const delivery = { ...invoice, kind: "delivery", payload: { reviewers: ["reviewer"], arbiter: "arbiter" } } as WorkRow;
    const keys = ["vendor", "signer", "overseer", "reviewer", "arbiter", "other", ""];
    expect(keys.filter((key) => canRead(invoice as WorkRow, view, key))).toEqual(["vendor", "signer", "overseer"]);
    expect(keys.filter((key) => canRead(delivery, view, key))).toEqual(["vendor", "reviewer", "arbiter"]);
    expect(keys.filter((key) => canRead({ ...delivery, kind: "contract" }, view, key))).toEqual(keys.slice(0, 5));
    expect(canRead({ ...delivery, project: "other" }, view, "vendor")).toBe(false);
    expect(canRead({ ...delivery, network: "mainnet" }, view, "vendor")).toBe(false);
  });
  it("binds each encrypted document to its ID and rejects modified files", () => {
    const encrypted = protect("one", bytes);
    expect(protect("one", bytes)).not.toBe(encrypted);
    expect(reveal("one", encrypted)).toEqual(bytes);
    expect(() => reveal("different", encrypted)).toThrow();
    const damaged = Buffer.from(encrypted, "base64");
    damaged[28] ^= 1;
    expect(() => reveal("one", damaged.toString("base64"))).toThrow();
  });
  it("checks the PDF signature and file size before saving", async () => {
    const f = new FormData();
    expect(await attachment(f, true)).toBeNull();
    f.set("file", new File([bytes], "invoice.pdf"));
    expect(await attachment(f, true)).toEqual(bytes);
    f.set("file", new File(["not a pdf"], "report.pdf", { type: "application/pdf" }));
    await expect(attachment(f, true)).rejects.toThrow(/PDF/);
    f.set("file", new File([new Uint8Array(fileLimit + 1)], "delivery.bin"));
    await expect(attachment(f)).rejects.toThrow(/4 MB/);
  });
  it("keeps a pending or confirmed transaction linked, including while the ledger is being checked", async () => {
    for (const payment of ["collecting", "ready", "sending", "confirmed"])
      expect(await available({ ...invoice, payment } as WorkRow)).toBe(false);
    expect(await available({ ...invoice, payment: "expired" } as WorkRow)).toBe(true);
  });
});
describe("request revisions against the actual schema", () => {
  beforeAll(async () => {
    handle = await testDb();
  }, 30000);
  afterAll(async () => {
    await handle?.close();
  });
  const read = async (id: string) => (await handle.db.select().from(requests).where(eq(requests.id, id)))[0];
  it("prevents simultaneous approvals or a stale decline from replacing a linked draft", async () => {
    await saveWork(invoice, bytes);
    const first = await read(invoice.id);
    const link = (id: string) => handle.db.transaction((tx) => linkRequest(tx, "devnet", "studio", { id: first.id, revision: 0 }, id));
    const trials = await Promise.allSettled([link("a"), link("b")]);
    expect(trials.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    await expect(decline(first, "signer", "Changes")).rejects.toThrow(/changed/);
    expect(await read(first.id)).toMatchObject({ revision: 1, phase: "linked" });
    await expect(saveWork({ ...invoice, id: "duplicate" }, bytes)).rejects.toThrow(/already exists/);
    const docs = await handle.db.select().from(workFiles);
    expect(docs).toHaveLength(1);
    expect(reveal(first.id, docs[0].encrypted)).toEqual(bytes);
  });
  it("keeps a declined original, exactly one revision, and prevents an outdated ruling", async () => {
    const original = { ...invoice, kind: "delivery", subject: "grant/0", payload: { grant: "grant" }, id: "original" };
    await saveWork(original, bytes);
    await expect(decline(await read(original.id), "reviewer", " ")).rejects.toThrow(/reason/);
    await decline(await read(original.id), "reviewer", "Please add references");
    const old = await read(original.id);
    expect(old.decision).toBe("Please add references");
    await saveWork({ ...original, id: "next", parent: old.id }, bytes);
    await expect(saveWork({ ...original, id: "again", parent: old.id }, bytes)).rejects.toThrow(/already exists/);
    await expect(
      linkRequest(handle.db, "devnet", "studio", { id: old.id, revision: old.revision, override: true }, "ruling"),
    ).rejects.toThrow();
    expect((await read(old.id)).phase).toBe("declined");
  });
  it("rejects attempts to review a different account or network", async () => {
    const target = { ...invoice, id: "wrong", subject: "vendor/124" };
    await saveWork(target, bytes);
    for (const [network, project] of [
      ["devnet", "other"],
      ["mainnet", "studio"],
    ]) {
      await expect(linkRequest(handle.db, network, project, { id: target.id, revision: 0 }, "other")).rejects.toThrow(/already reviewed/);
    }
    expect((await read(target.id)).payment).toBeNull();
  });
});
