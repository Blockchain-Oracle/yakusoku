import "server-only";
import PDFDocument from "pdfkit";
import QRCode from "qrcode";
import { quantity } from "../format";
import { NETWORK, type Network } from "../networks";
import type { WalletReceipt } from "../wallet-report";

// Only the ledger receipt for this one output enters the document. In particular,
// never include other recipients, signer names, template tags or a batch memo.
export async function payslipPdf(network: Network, number: number, account: string, receipt: WalletReceipt) {
  const net = NETWORK[network];
  const ref = receipt.hash + "#" + receipt.index;
  const qr = await QRCode.toBuffer(ref, { width: 300, margin: 1 });
  const sans = "Helvetica";
  const mono = "Courier";
  const doc = new PDFDocument({
    size: "A4",
    margin: 0,
    font: sans,
    info: { Title: "Yakusoku payslip - " + net.label + " - Payment " + number, Author: "Yakusoku" },
  });
  const bytes = new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  const ink = "#161715",
    muted = "#60635d",
    orange = "#ff5017";
  const put = (text: string, x: number, y: number, size: number, font = sans, color = ink, max = 506) => {
    doc.font(font).fontSize(size).fillColor(color);
    while (doc.widthOfString(text) > max && size > 8) doc.fontSize(--size);
    if (doc.widthOfString(text) > max) throw new Error("Line too long for payslip.");
    doc.text(text, x, y, { lineBreak: false });
  };
  const caption = (s: string, y: number, x = 44) => put(s, x, y, 9, mono, muted);
  const rule = (y: number) => doc.moveTo(44, y).lineTo(551, y).lineWidth(0.75).stroke("#dedfd9");
  const code = (s: string, y: number) => {
    const parts = s.match(/.{1,82}/g) ?? [];
    if (parts.length > 2) throw new Error("Identifier too long.");
    parts.forEach((part, i) => put(part, 44, y + 15 * i, 10, mono));
  };
  const main = receipt.assets.find((a) => a.unit !== "lovelace") ?? receipt.assets[0];
  const ada = receipt.assets.find((a) => a.unit === "lovelace")!;
  const token = main.unit !== "lovelace";
  const amount = main.decimals === null ? main.output + " base units" : quantity(main.output, main.decimals) + " " + main.ticker;
  const when = new Date(receipt.time).toISOString().slice(0, 19).replace("T", " ") + " UTC";

  doc.save().translate(44, 41).scale(0.84).path("M0 1H9.9L13.6 7.2 8.7 15ZM19.9 1H30L14.4 25H4.3Z").fill(orange).restore();
  put("Yakusoku", 75, 44, 18, "Helvetica-Bold");
  put(net.label.toUpperCase() + (net.test ? " / TEST ASSETS" : ""), 402, 45, 10, mono, muted, 148);
  rule(83);
  put("Payslip", 44, 110, 36, "Helvetica-Bold");
  caption("PAYMENT " + number + "   /   OUTPUT " + receipt.index, 122, 375);

  doc.roundedRect(44, 163, 507, 133, 15).fill("#fff1e9");
  doc.circle(69, 189, 3.5).fill(orange);
  caption("AMOUNT RECEIVED", 183, 81);
  put(amount, 65, 209, 34, "Helvetica-Bold", ink, 461);
  put(
    token ? "Also received  " + quantity(ada.output, 6) + " " + net.ada + " with the token" : ada.output + " lovelace",
    66,
    259,
    12,
    sans,
    muted,
  );

  caption("CONFIRMED", 321);
  put(when, 44, 339, 13, mono);
  caption("BLOCK", 321, 377);
  put(String(receipt.block), 377, 339, 13, mono);
  rule(375);

  caption("PROJECT ACCOUNT", 394);
  put(receipt.project, 44, 410, 15);
  code(account, 436);
  caption("RECIPIENT WALLET", 485);
  code(receipt.address, 504);
  if (token) {
    caption("TOKEN IDENTIFIER   /   " + main.output + " BASE UNITS", 549);
    code(main.unit, 568);
    put("ADA sent with token   " + ada.output + " lovelace", 44, 604, 10, mono, muted);
  }
  rule(635);
  caption("TRANSACTION HASH AND OUTPUT NUMBER", 654);
  code(ref, 673);
  doc.image(qr, 44, 713, { width: 76 });
  put("Check this payment", 140, 716, 15);
  put("Scan to copy the output reference. Look it up in Yakusoku", 140, 742, 12);
  put("under Public proof on " + net.label + ".", 140, 759, 12);
  doc.end();
  return bytes;
}
