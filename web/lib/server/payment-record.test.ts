import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/[network]/sign/[payment]/receipt/route";
import { hexToBech32 } from "../address";
import { receiptEnvelope } from "./payment-record";

const mocks = vi.hoisted(() => ({
  viewer: vi.fn(),
  project: vi.fn(),
  load: vi.fn(),
  get: vi.fn(),
  role: vi.fn(),
  paymentView: vi.fn(),
  server: vi.fn(),
  pdf: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("../db", () => ({}));
vi.mock("./auth", () => ({ viewer: mocks.viewer }));
vi.mock("./chain", () => ({ availability: () => ({ open: true }) }));
vi.mock("./offchain", () => ({ offchainServer: mocks.server }));
vi.mock("./accounts", () => ({ projectRow: mocks.project, loadProject: mocks.load, roleOf: mocks.role }));
vi.mock("./payments", () => ({ getPayment: mocks.get, paymentView: mocks.paymentView }));
vi.mock("./document-origin", () => ({ documentOrigin: () => "" }));
vi.mock("@/lib/server/receipt-pdf", () => ({ receiptPdf: mocks.pdf }));

const keyHash = "11".repeat(28);
const address = hexToBech32("60" + keyHash);
const project = { network: "devnet", slug: "studio" };
const row = {
  id: "aa".repeat(6),
  network: "devnet",
  project: project.slug,
  kind: "payment",
  state: "confirmed",
  confirmedAt: new Date(),
  drafterKey: keyHash,
  drafterAddress: address,
  reason: "private draft",
  spends: "{}",
  txHash: "22".repeat(32),
};
const session = { keyHash, address, network: "devnet" };
const request = () =>
  GET(new Request("http://localhost/devnet/sign/" + row.id + "/receipt"), {
    params: Promise.resolve({ network: "devnet", payment: row.id }),
  });

describe("Evidence on the signer copy", () => {
  // Same public Mesh prototype used by payment-evidence.test.ts.
  const commitment = "b74d9b3363727388105e6fa5a2c9f03e872552fd6938e876dc70e3b15657ecf4";
  const tx = "84a30180021a00027100075820" + commitment + "a0f5a11a594b5355836b79616b75736f6b752d76316466696c657840" + "61".repeat(64);
  const evidence = { kind: "file" as const, sha256: "a".repeat(64) };
  const noMetadata = "84a0a0f5f6";

  it("takes only the fingerprint authenticated by the signed body", () => {
    expect(receiptEnvelope({ tx, evidence }, commitment).evidence).toEqual(evidence);
    expect(receiptEnvelope({ tx: noMetadata, evidence: null }).evidence).toBeNull();
  });

  it("rejects a different kind, digest, auxiliary commitment or original payload", () => {
    expect(() => receiptEnvelope({ tx, evidence: { ...evidence, kind: "link" } })).toThrow();
    expect(() => receiptEnvelope({ tx, evidence: { ...evidence, sha256: "b".repeat(64) } })).toThrow();
    expect(() => receiptEnvelope({ tx, evidence }, "0".repeat(64))).toThrow();
    expect(() => receiptEnvelope({ tx: tx.slice(0, -2) + "62", evidence })).toThrow();
    expect(() => receiptEnvelope({ tx, evidence: null })).toThrow();
    expect(() => receiptEnvelope({ tx: noMetadata, evidence })).toThrow();
  });
});

describe("Private project payment PDF", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.viewer.mockResolvedValue(session);
    mocks.project.mockResolvedValue(project);
    mocks.get.mockResolvedValue(row);
    mocks.role.mockReturnValue("signer");
    mocks.paymentView.mockReturnValue(row);
    const addresses = { wallet: "account" };
    mocks.load.mockResolvedValue({
      view: { ...project, addresses },
      loaded: { signers: { members: [keyHash] }, scripts: { addresses, settings: { networkId: 0 } } },
    });
  });

  it("requires a signed-in wallet on the same network before looking up the payment", async () => {
    for (const viewer of [null, { ...session, network: "preprod" }, { ...session, keyHash: "22".repeat(28) }]) {
      mocks.viewer.mockResolvedValue(viewer);
      expect((await request()).status).toBe(401);
    }
    expect(mocks.get).not.toHaveBeenCalled();
  });

  it("hides payment data from recipients, overseers and past signers, even the original drafter", async () => {
    for (const role of ["payee", "overseer", null]) {
      mocks.role.mockReturnValue(role);
      const result = await request();
      expect(result.status).toBe(404);
      expect(result.headers.get("cache-control")).toBe("private, no-store");
      expect(await result.text()).not.toContain(row.reason);
    }
    mocks.role.mockReturnValue("signer");
    mocks.load.mockResolvedValue({ view: project, loaded: { signers: { members: [] } } });
    expect((await request()).status).toBe(404);
    expect(mocks.load).toHaveBeenCalledWith(project, { fresh: true });
    expect(mocks.paymentView).not.toHaveBeenCalled();
    expect(mocks.pdf).not.toHaveBeenCalled();
  });

  it("does not issue a document for an unsigned, unrelated, or stale payment", async () => {
    for (const patch of [{ confirmedAt: null }, { network: "preprod" }, { kind: "vesting" }, { state: "stale" }]) {
      mocks.get.mockResolvedValue({ ...row, ...patch });
      expect((await request()).status).toBe(404);
    }
    expect(mocks.server).not.toHaveBeenCalled();
  });

  it("refuses a different body even for an authorized signer and never renders unverified data", async () => {
    const resolveTxHash = vi.fn(() => "99".repeat(32));
    mocks.server.mockResolvedValue({ resolveTxHash });
    const response = await request();
    expect(response.status).toBe(503);
    expect(resolveTxHash).toHaveBeenCalled();
    expect(mocks.pdf).not.toHaveBeenCalled();
    expect(await response.text()).not.toContain(row.reason);
  });
});
