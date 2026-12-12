import "server-only";
import { quantity } from "../format";
import { NETWORK } from "../networks";
import type { PaymentRecord } from "../payment-record";
import { receiptLinks } from "../receipt-links";
import { color, left, right, span, paymentPaper, when } from "./payment-paper";

type Output = PaymentRecord["outputs"][number];
function amount(o: Output, q = o.amount) {
  return quantity(q, o.decimals) + " " + (o.ticker || "base units");
}

// A project signer can reconcile the whole spend. The cover is a summary.
// Exact destinations, signatures, rule checks and evidence follow on the same file.
export async function receiptPdf(record: PaymentRecord, origin: string) {
  const { network, outputs, project, number, txHash, approvers, confirmedAt, fee, evidence } = record;
  if (!outputs.length || !approvers.length) throw new Error("Incomplete payment record.");
  const net = NETWORK[network];
  const links = receiptLinks(network, txHash, origin);
  const date = when(confirmedAt);
  const ada = (q: string | bigint) => quantity(q, 6) + " " + net.ada;
  const total = outputs.reduce((n, o) => n + BigInt(o.ada), 0n);
  // Tickers may collide. Never sum assets by name or add token amounts to ADA.
  const tokens = new Map<string, { output: Output; sum: bigint }>();
  for (const output of outputs) {
    if (output.unit === "lovelace") continue;
    const item = tokens.get(output.unit) ?? { output, sum: 0n };
    item.sum += BigInt(output.amount);
    tokens.set(output.unit, item);
  }
  const [first] = tokens.values();
  const tokenOnly = first && tokens.size === 1 && outputs.every((o) => o.unit === first.output.unit);
  const top = tokenOnly ? amount(first.output, String(first.sum)) : ada(total);
  const count = new Set(outputs.map((o) => o.address)).size;
  const summary = count + " recipient" + (count === 1 ? "" : "s");
  const sent = tokenOnly
    ? "Plus " + ada(total) + " with the tokens"
    : tokens.size
      ? "Plus " + tokens.size + " token " + (tokens.size === 1 ? "asset" : "assets")
      : "Excludes the network fee";
  const {
    doc,
    page,
    put,
    wrap,
    label,
    code,
    rule,
    balance,
    verification,
    finish,
    arrow,
    button,
    summary: short,
    measure,
  } = paymentPaper(network, "Receipt " + number, confirmedAt);
  const display = (o: Output) => o.label || "Output #" + o.index;
  page("Payment receipt", number, summary);
  balance(tokenOnly || !tokens.size ? "Total paid" : "ADA paid", top, sent + "    /    " + summary);
  label("Paid by", left, 286);
  put(short(project, 255, "display", 10.5), left, 302, { size: 13, font: "display", width: 255 });
  label("Confirmed", 310, 286);
  put(date.date + "   /   " + date.time, 310, 302, { size: 11, font: "medium", width: 247 });
  put(short(record.reason || "Account payment", span, "regular", 10), left, 330, { size: 11, width: span, ink: color.muted });
  doc.roundedRect(left, 357, span, 28, 6).fill("#fbe4d8");
  label("Recipient", left + 11, 365, { ink: color.rust });
  label("Output", 277, 365, { ink: color.rust });
  label("Amount", 360, 365, { ink: color.rust, align: "right", width: 185 });
  let row = 395;
  for (const o of outputs.slice(0, 3)) {
    const target = receiptLinks(network, txHash, origin, o.index).proof;
    put(short(display(o), 211, "medium", 10), left + 11, row, { size: 11, font: "medium", width: 211 });
    put(o.address.slice(0, 12) + "…" + o.address.slice(-8), left + 11, row + 15, { size: 8.5, font: "mono", ink: color.muted });
    const n = put("#" + o.index, 277, row + 5, { size: 10, font: "mono", ink: color.rust });
    if (target.startsWith("http")) {
      arrow(283 + n, row + 9, color.rust);
      doc.link(273, row, 57, 24, target);
    }
    if (measure(amount(o), "medium", 8) > 199) {
      put(quantity(o.amount, o.decimals), 346, row - 4, { size: 10, font: "medium", width: 199, align: "right" });
      put(o.ticker || "base units", 346, row + 7, { size: 9, font: "medium", width: 199, align: "right" });
      put("+ " + ada(o.ada), 346, row + 18, { size: 8.5, width: 199, ink: color.muted, align: "right" });
    } else {
      put(amount(o), 346, row, { size: 11, font: "medium", width: 199, align: "right" });
      if (o.unit !== "lovelace") put("+ " + ada(o.ada), 346, row + 15, { size: 9, width: 199, ink: color.muted, align: "right" });
    }
    rule(row + 32);
    row += 41;
  }
  if (outputs.length > 3) {
    put("Showing the first 3 of " + outputs.length + " outputs. All destinations follow.", left + 11, row, { size: 9.5, ink: color.muted });
    row += 22;
  }
  put("Network fee", left + 11, row + 2, { size: 10.5, ink: color.muted });
  put(ada(fee), 312, row + 2, { size: 11, width: 233, align: "right" });
  put(tokens.size ? "Total ADA debited" : "Total debited", left + 11, row + 27, { size: 13, font: "medium" });
  put(ada(total + BigInt(fee)), 260, row + 22, { size: 17, font: "display", width: 285, align: "right" });
  if (tokens.size && outputs.length <= 3) {
    const other = tokens.size === 1 ? amount(first.output, String(first.sum)) : tokens.size + " assets listed on the following pages";
    put("Tokens debited", left + 11, row + 53, { size: 10.5, ink: color.muted });
    put(other, 197, row + 53, { size: 10.5, align: "right", width: 348 });
  }
  verification(links);

  let y = 0;
  function details() {
    page("Payment details", number, "Block " + record.block);
    y = 144;
  }
  function room(height: number) {
    if (y + height > 779) details();
  }
  function section(title: string, leading: number) {
    room(leading + 40);
    rule(y);
    put(title, left, y + 11, { size: 14, font: "display" });
    y += 39;
  }
  function paragraph(s: string, width = span) {
    for (const line of wrap(s, width, "regular", 10.5)) {
      room(17);
      put(line, left, y, { size: 10.5, width });
      y += 16;
    }
  }
  details();
  label("Project account", left, y);
  y += 15;
  paragraph(project);
  y = code(record.account, left, y + 2);
  const [hash, index] = record.input.split("#");
  const input = receiptLinks(network, hash, origin, Number(index));
  label("Account input", left, y + 7);
  y = code(record.input, left, y + 21, span, 9, input.proof.startsWith("http") ? input.proof : undefined) + 15;
  if (record.reason) {
    label("Payment reason", left, y);
    y += 15;
    paragraph(record.reason);
    y += 11;
  }
  const names = outputs.map((o) => wrap(display(o), 265, "medium", 11));
  const outputSpace = (o: Output, i: number) => 52 + names[i].length * 15 + (o.unit === "lovelace" ? 0 : 51);
  section("Recipients", outputSpace(outputs[0], 0));
  for (const [i, o] of outputs.entries()) {
    const lines = names[i];
    const token = o.unit !== "lovelace";
    room(outputSpace(o, i));
    const target = receiptLinks(network, txHash, origin, o.index);
    const url = target.proof.startsWith("http") ? target.proof : undefined;
    const n = put("#" + o.index, left, y, { font: "mono", size: 10, ink: color.rust, url });
    if (url) {
      arrow(left + n + 4, y + 4, color.rust);
      doc.link(left + n, y, 14, 14, url);
    }
    const wide = measure(amount(o), "medium", 8) > 200;
    if (wide) {
      put(quantity(o.amount, o.decimals), 357, y, { size: 10, font: "medium", align: "right", width: 200 });
      put(o.ticker || "base units", 357, y + 13, { size: 9, font: "medium", align: "right", width: 200 });
    } else put(amount(o), 357, y, { size: 11, font: "medium", align: "right", width: 200 });
    for (const line of lines) {
      put(line, 85, y, { font: "medium", size: 11, width: 265 });
      y += 15;
    }
    if (wide && lines.length === 1) y += 12;
    y = code(o.address, left, y + 1, span, 8.8, url);
    if (token) {
      put(o.amount + " token base units    /    " + ada(o.ada) + " attached", left, y + 1, { size: 9.5, ink: color.muted });
      y = code(o.unit, left, y + 17, span, 8.6);
    }
    y += 11;
  }
  section("Approvals", 45);
  for (const person of approvers) {
    const lines = wrap(person.label || "Signing wallet", 342, "medium", 11);
    room(28 + lines.length * 15);
    label(person.drafter ? "Drafter and signer" : "Signer", 405, y, { width: 152, align: "right", ink: color.moss });
    for (const line of lines) {
      put(line, left, y, { size: 11, font: "medium", width: 342 });
      y += 15;
    }
    y = code(person.key, left, y + 1, span, 8.6) + 10;
  }
  section("Account checks", record.rules.length * 19 + 12);
  for (const check of record.rules) {
    const lines = wrap(check, span - 24, "regular", 10);
    room(lines.length * 14 + 6);
    doc
      .save()
      .lineWidth(1.2)
      .lineCap("round")
      .lineJoin("round")
      .moveTo(left + 2, y + 6)
      .lineTo(left + 5, y + 9)
      .lineTo(left + 10, y + 3)
      .stroke(color.moss)
      .restore();
    for (const line of lines) {
      put(line, left + 20, y, { size: 10, width: span - 24 });
      y += 14;
    }
    y += 5;
  }
  if (evidence) {
    y += 9;
    section("Payment evidence", 71);
    label((evidence.kind === "file" ? "File contents" : "Exact link text") + "  /  SHA-256", left, y);
    y = code(evidence.sha256, left, y + 16, span, 9.6) + 7;
    if (links.proof.startsWith("http") && (!links.external || links.proof !== links.explorer)) {
      button(evidence.kind === "file" ? "Check original file" : "Check original link", links.proof, left, y);
    }
  }
  return finish("Yakusoku    /    " + record.slug + "    /    Signer copy    /    " + net.label);
}
