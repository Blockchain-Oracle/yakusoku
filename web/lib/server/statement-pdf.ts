import "server-only";
import { color as c, left, right, span, paymentPaper } from "./payment-paper";
import { quantity } from "../format";
import { receiptLinks } from "../receipt-links";
import { symbol, statementCsv, type Statement, type StatementParty } from "../statement";

const party = (p: StatementParty) => p.label || p.key.slice(0, 10) + "…" + p.key.slice(-8);
const ref = (i: number) => "T" + String(i + 1).padStart(3, "0");

export async function statementPdf(s: Statement, origin: string) {
  const dates = s.from + "  –  " + s.through + " UTC";
  const { doc, page, put, label, summary, code, rule, qr, balance, button, finish, wrap } = paymentPaper(
    s.network,
    "Account statement · " + s.name,
    Date.parse(s.through + "T00:00Z"),
  );
  const start = (title: string, sub: string) => page(title, summary(sub, 176, "mono", 10), dates);
  const amt = (n: string, d: number | null) => quantity(n, d ?? 0);
  const attached = Buffer.from(statementCsv(s, "journal", origin));
  const proof = origin ? origin + "/" + s.network + "/" + s.project + "/proof" : "";
  const ada = s.assets[0];
  start("Account statement", s.name);
  balance(
    "Treasury · Closing balance",
    amt(ada.closing, 6) + " ADA",
    s.movements.length +
      (s.movements.length === 1 ? " transaction" : " transactions") +
      "   /   " +
      s.assets.length +
      (s.assets.length === 1 ? " asset" : " assets") +
      "   /   " +
      s.network,
    false,
  );
  label("Account", left, 290);
  put(s.name, left, 306, { font: "display", size: 19, width: span });
  code(s.account, left, 338, span, 8.7);
  rule(379);
  label("Balance summary", left, 399);
  label("Available funds", right - 180, 399, { align: "right" });
  const columns = ["Asset", "Opening", "Money in", "Money out", "Fees", "Closing"];
  const edges = [left, 128, 214, 304, 391, 462, right];
  function headings(y: number) {
    doc.roundedRect(left, y, span, 25, 6).fill("#f1efe9");
    columns.forEach((v, i) => label(v, edges[i] + 5, y + 7, { align: i ? "right" : "left", size: 8, width: edges[i + 1] - edges[i] - 10 }));
  }
  let y = 421;
  headings(y);
  y += 25;
  for (const a of s.assets) {
    if (y > 572) {
      start("Balance summary", s.name);
      y = 150;
      headings(y);
      y += 25;
    }
    const vals = [symbol(a), a.opening, a.credits, a.debits, a.fees, a.closing];
    vals.forEach((v, j) =>
      put(j ? amt(v, a.decimals) : summary(v, 79, "medium", 10), edges[j] + 5, y + 10, {
        font: j === 0 || j === 5 ? "medium" : "regular",
        ink: j === 2 ? c.moss : j === 4 ? c.rust : c.ink,
        width: edges[j + 1] - edges[j] - 10,
        align: j ? "right" : "left",
        size: 10,
        min: 5,
      }),
    );
    y += 32;
    rule(y);
  }
  put("Opening balance + money in − money out − treasury fees = closing balance.", left, 620, { font: "medium", size: 11 });
  put("Funds set aside leave the wallet once. Returns enter it again. Other wallets’ fees are excluded.", left, 643, {
    size: 9.3,
    ink: c.muted,
  });
  doc.roundedRect(left, 678, span, 105, 12).fill("#f2efe8");
  qr(proof || s.account, left + 9, 685, 90);
  put(proof ? "Check the public account" : "Treasury address", left + 113, 691, { font: "display", size: 15 });
  put("The full journal is attached to this PDF as a CSV file.", left + 113, 714, { ink: c.muted });
  if (proof) button("Open public proof", proof, left + 113, 738, true);
  else put("Scan to copy the address.", left + 113, 742);
  doc.file(attached, { name: "journal.csv", type: "text/csv", description: "Reconciled account movements in UTC" });
  // One ledger per asset. The same payment can fund several individual outputs.
  for (const a of s.assets) {
    let carried = a.opening;
    const entries = s.entries.filter((e) => e.unit === a.unit);
    const number = (s: string) => amt(s, a.decimals);
    const rightAlign = (text: string, x: number, y: number, width: number, ink = c.ink) =>
      put(text, x, y, { size: 10.2, font: "medium", ink, align: "right", width, min: 6 });
    function begin(next: boolean) {
      start("Account movements", s.name);
      put(symbol(a), left, 146, { font: "display", size: 18, width: span });
      code(a.unit, left, 173, span, 8);
      doc.roundedRect(left, 207, span, 24, 6).fill("#f1efe9");
      label("UTC · Ref", left + 5, 214);
      label("Movement", left + 92, 214);
      label("Change", right - 206, 214, { align: "right", width: 92 });
      label("Balance", right - 105, 214, { align: "right", width: 100 });
      put(next ? "Brought forward" : "Opening balance", left + 5, 243, { size: 10, ink: c.muted });
      rightAlign(number(carried), right - 110, 243, 105);
      rule(268);
      y = 275;
    }
    begin(false);
    for (const e of entries) {
      if (y + 51 > 748) {
        label("Carried forward", left + 5, 759);
        rightAlign(number(carried), right - 137, 757, 132);
        begin(true);
      }
      const tx = s.movements[e.row],
        url = receiptLinks(s.network, tx.hash, origin, e.output).proof;
      const title = e.kind === "fee" ? "Network fee" : tx.title;
      put(tx.time.slice(0, 10), left + 5, y + 3, { size: 9.3, font: "medium" });
      put(tx.time.slice(11, 16) + " · " + ref(e.row), left + 5, y + 19, { font: "mono", size: 8.2, ink: c.muted });
      put(summary(title, 203, "medium", 10.5), left + 92, y + 3, { size: 10.5, font: "medium", url });
      put(
        summary(
          (e.output !== undefined ? "#" + e.output + " · " : "") + (e.label === title ? tx.reason || "View proof" : e.label),
          203,
          "regular",
          9.2,
        ),
        left + 92,
        y + 19,
        { size: 9.2, ink: c.rust, url },
      );
      rightAlign(
        (BigInt(e.amount) > 0n ? "+" : "") + number(e.amount),
        right - 210,
        y + 5,
        96,
        e.kind === "credit" ? c.moss : e.kind === "fee" ? c.rust : c.ink,
      );
      carried = e.balance;
      rightAlign(number(carried), right - 110, y + 5, 105);
      rule(y + 38);
      y += 46;
    }
    if (!entries.length) {
      put("No movements during this period.", left + 5, y + 7, { ink: c.muted });
      y += 45;
    }
    doc.roundedRect(left, y, span, 35, 8).fill(c.mint);
    label("Closing balance", left + 10, y + 11, { ink: c.moss });
    rightAlign(number(a.closing), right - 147, y + 10, 137, c.moss);
  }
  // Keep every full hash and approving key, including older or unnamed signers.
  y = 999;
  for (const [i, m] of s.movements.entries()) {
    const url = receiptLinks(s.network, m.hash, origin).proof;
    function more(continued = false) {
      start("Transaction details", s.name);
      y = 148;
      if (continued) {
        label(ref(i) + " · Continued", left, y);
        y += 20;
      }
    }
    if (y + 208 > 775) more();
    const ensure = (space: number) => {
      if (y + space > 779) more(true);
    };
    doc.roundedRect(left, y, span, 29, 6).fill("#f1efe9");
    put(ref(i) + "    " + m.title, left + 7, y + 6, { font: "medium", size: 12, width: 277, url });
    put(m.time.slice(0, 19).replace("T", " ") + " UTC", right - 205, y + 8, { font: "mono", size: 9, align: "right", width: 198 });
    y += 37;
    put(m.hash, left, y, { font: "mono", size: 9.4, ink: c.rust, url });
    put("Block " + m.block, right - 126, y, { size: 9.6, align: "right", width: 126 });
    y += 20;
    const field = (name: string, text: string, mono = false) => {
      const face = mono ? "mono" : "regular";
      const size = mono ? 8.7 : 9.7;
      for (const [j, line] of wrap(text, span - 99, face, size).entries()) {
        ensure(15);
        if (j === 0) label(name, left, y, { size: 8 });
        put(line, left + 99, y, { font: face, size, width: span - 99 });
        y += 14;
      }
      y += 4;
    };
    if (m.reason) field("Purpose", m.reason);
    field("Proposed by", m.proposer ? party(m.proposer) : "No proposer recorded");
    if (!m.signers.length) field("Approvals", "No account approval recorded");
    for (const p of m.signers) field("Signed by", (p.label ? p.label + "  /  " : "") + p.key, true);
    field("Checks", m.rules.join(" "));
    if (m.evidence) field(m.invoice ? "Invoice SHA-256" : "Evidence SHA-256", m.evidence, true);
    field(
      "Network fee",
      amt(m.fee, 6) +
        " ADA  /  " +
        (m.feeSource === "treasury"
          ? "Charged to treasury"
          : m.feeSource === "separate"
            ? "Paid separately"
            : "Included in net movement where applicable"),
    );
    rule(y + 3);
    y += 21;
  }
  return finish("SHA-256  " + s.fingerprint);
}
