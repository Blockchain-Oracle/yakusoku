import { describe, expect, it, vi } from "vitest";
import type { WalletReceipt } from "../wallet-report";
import type { PaymentRecord } from "../payment-record";
import { payslipPdf } from "./payslip-pdf";
import { receiptPdf } from "./receipt-pdf";

vi.mock("server-only", () => ({}));
const hash = "ac".repeat(32);
const origin = "https://payments.example";
const address = "addr_test1" + "q".repeat(98);
const account = "addr_test1" + "r".repeat(98);
const ada = "1250000";
const token = { unit: "ce".repeat(60), ticker: "W".repeat(24), decimals: 18, output: "9123456789012345678", amount: "9123456789012345678" };
const payment: WalletReceipt = {
  hash,
  address,
  project: "studio",
  block: 45,
  time: 1767000012000,
  kind: "Payment",
  index: 1,
  assets: [{ unit: "lovelace", amount: ada, output: ada, ticker: "ADA", decimals: 6 }],
};
function inspect(buffer: Buffer) {
  const file = buffer.toString("latin1");
  expect(file.startsWith("%PDF-")).toBe(true);
  return { pages: file.match(/\/Type \/Page\b/g)?.length, urls: [...file.matchAll(/\/URI \(([^)]+)\)/g)].map((m) => m[1]) };
}

describe("Payment documents", () => {
  it("keeps a payslip on one page and points the QR, reference and button to the very same output", async () => {
    const details = { origin, project: "Yakusoku", recipient: "Kofi" };
    const render = () => payslipPdf("preprod", 45, account, payment, details);
    const pdf = await render();
    const { pages, urls } = inspect(pdf);
    expect(pages).toBe(1);
    const proof = origin + "/preprod/explore/proof?receipt=" + hash + "%231";
    expect(urls).toEqual([proof, proof, proof, "https://preprod.cexplorer.io/tx/" + hash]);
    // A re-download of a file used as evidence must give the same bytes.
    expect(pdf.equals(await render())).toBe(true);
  });
  it("handles long names, extended tokens and Japanese text on a single sheet", async () => {
    const receipt = { ...payment, assets: [...payment.assets, token] };
    const pdf = await payslipPdf("mainnet", 7, account, receipt, {
      origin: "",
      project: "国際開発チーム".repeat(6),
      recipient: "W".repeat(80),
    });
    const { pages, urls } = inspect(pdf);
    expect(pages).toBe(1);
    expect(new Set(urls)).toEqual(new Set(["https://cexplorer.io/tx/" + hash]));
    expect(pdf.toString("latin1")).toContain("NotoSansJP");
  });
  it("paginates a large payroll and links every output individually, including the last one", async () => {
    const data: PaymentRecord = {
      number: 4,
      network: "devnet",
      account,
      id: "ab".repeat(6),
      project: "Test group",
      slug: "test-group",
      input: "aa".repeat(32) + "#2",
      txHash: hash,
      block: 5,
      confirmedAt: new Date(payment.time).toISOString(),
      fee: "900000",
      reason: "支払明細書".repeat(8),
      approvers: [{ key: "ac".repeat(28), drafter: true, label: "Member" }],
      evidence: { kind: "file", sha256: "ac".repeat(32) },
      rules: ["Two outputs were reviewed."],
      outputs: Array.from({ length: 20 }, (_, index) => ({ ...token, index, address, ada, label: "W".repeat(64) })),
    };
    const base = "http://localhost:4632";
    const { pages, urls } = inspect(await receiptPdf(data, base));
    expect(pages).toBeGreaterThan(3);
    const proof = base + "/devnet/explore/proof?receipt=" + hash;
    expect(urls).toContain(proof);
    for (const line of data.outputs) expect(urls).toContain(proof + "%23" + line.index);
    const explorer = base + "/devnet/explore/transaction/" + hash;
    expect(urls).toContain(explorer);
    expect(urls.every((link) => link === explorer || link.startsWith(base + "/devnet/explore/proof?receipt="))).toBe(true);
  });
});
