import "server-only";
import PDFDocument from "pdfkit";
import QRCode from "qrcode";
import { join } from "node:path";
import { NETWORK, type Network } from "../networks";
import { receiptLinks } from "../receipt-links";

const inks = {
  ink: "#181916",
  muted: "#5c605b",
  light: "#dcded7",
  paper: "#fcfbf8",
  accent: "#ff5017",
  rust: "#a52d00",
  moss: "#006349",
  mint: "#d4f3e6",
  white: "#ffffff",
};
export const color = inks;
export const left = 38;
export const right = 557;
export const span = right - left;
type Face = "display" | "regular" | "medium" | "mono";
type Options = { font?: Face; size?: number; ink?: string; width?: number; min?: number; align?: "right" | "left"; url?: string };
type Links = ReturnType<typeof receiptLinks>;

// The fonts are static instances of the studio fonts. PDFKit subsets them for
// each file. Its WOFF2 loader cannot reliably subset the variable originals.
const folder = join(process.cwd(), "public", "fonts");
const ja = /[\u3000-\u30ff\u3400-\u9fff\uff00-\uffef]/u;
export const printable = (s: string) =>
  s
    .normalize("NFC")
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/gu, " ")
    .trim()
    .replaceAll("₳", "ADA ")
    .replaceAll("−", "-");
export function when(instant: number | string) {
  const t = new Date(instant);
  const date = t.toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
  return { date, time: t.toISOString().slice(11, 19) + " UTC" };
}

export function paymentPaper(network: Network, title: string, instant: number | string) {
  const net = NETWORK[network];
  const doc = new PDFDocument({
    size: "A4",
    margin: 0,
    font: join(folder, "document-regular.ttf"),
    autoFirstPage: false,
    bufferPages: true,
    lang: "en",
    info: { Title: "Yakusoku - " + title + " - " + net.label, Author: "Yakusoku", CreationDate: new Date(instant) },
  });
  const chunks: Buffer[] = [];
  const data = new Promise<Buffer>((resolve, reject) => {
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  for (const face of ["display", "regular", "medium", "mono"]) doc.registerFont(face, join(folder, "document-" + face + ".ttf"));
  doc.registerFont("ja", join(folder, "document-ja.woff"));
  function faceOf(s: string, face: Face = "regular") {
    return ja.test(s) ? "ja" : face;
  }
  function measure(text: string, font: Face, size: number) {
    return doc.font(faceOf(text, font)).fontSize(size).widthOfString(text);
  }
  // Amounts, reference IDs and addresses must be exact. Never use ellipses to fit them.
  function put(text: string, x: number, y: number, opts: Options = {}) {
    const s = printable(text);
    const width = opts.width ?? right - x;
    let size = opts.size ?? 10;
    doc.font(faceOf(s, opts.font)).fontSize(size);
    const natural = doc.widthOfString(s);
    if (natural > width) {
      size = (size * width) / natural;
      if (size < (opts.min ?? 7.5)) throw new Error("Document field does not fit.");
      doc.fontSize(size);
    }
    const w = doc.widthOfString(s);
    const start = opts.align === "right" ? x + width - w : x;
    doc.fillColor(opts.ink ?? inks.ink).text(s, start, y, { lineBreak: false });
    if (opts.url) doc.link(start, y - 1, w, size * 1.45, opts.url);
    return w;
  }
  function wrap(text: string, width: number, font: Face = "regular", size = 10) {
    const rows: string[] = [];
    let line = "";
    for (const word of printable(text).split(/\s+/)) {
      let candidate = line ? line + " " + word : word;
      if (line && measure(candidate, font, size) > width) {
        rows.push(line);
        candidate = word;
      }
      line = candidate;
      if (measure(line, font, size) > width) {
        line = "";
        for (const c of word) {
          if (line && measure(line + c, font, size) > width) {
            rows.push(line);
            line = "";
          }
          line += c;
        }
      }
    }
    if (line) rows.push(line);
    return rows;
  }
  // Only display names and summaries may be shortened. The exact address
  // or full detail section is always printed alongside them.
  function summary(text: string, width: number, font: Face, size: number) {
    const s = printable(text);
    if (measure(s, font, size) <= width) return s;
    const chars = Array.from(s);
    let low = 0,
      high = chars.length;
    while (low + 1 < high) {
      const mid = Math.floor((low + high) / 2);
      if (measure(chars.slice(0, mid).join("") + "…", font, size) <= width) low = mid;
      else high = mid;
    }
    return chars.slice(0, low).join("") + "…";
  }
  function label(s: string, x: number, y: number, opts: Options = {}) {
    put(s.toUpperCase(), x, y, { size: 8.8, font: "mono", ink: inks.muted, ...opts });
  }
  function code(s: string, x: number, y: number, width = span, size = 9, url?: string) {
    const chars = Math.max(1, Math.floor(width / measure("0", "mono", size)));
    let bottom = y;
    for (let i = 0; i < s.length; i += chars) {
      put(s.slice(i, i + chars), x, bottom, { font: "mono", width, size, ink: "#444941", url });
      bottom += size + 4;
    }
    return bottom;
  }
  function rule(y: number, x = left, end = right) {
    doc.moveTo(x, y).lineTo(end, y).lineWidth(0.75).stroke(inks.light);
  }
  function arrow(x: number, y: number, ink: string) {
    doc
      .save()
      .lineWidth(1.15)
      .lineCap("round")
      .lineJoin("round")
      .moveTo(x, y + 6)
      .lineTo(x + 6, y)
      .moveTo(x, y)
      .lineTo(x + 6, y)
      .lineTo(x + 6, y + 6)
      .stroke(ink)
      .restore();
  }
  function mark(x: number, y: number) {
    doc.save().translate(x, y).scale(0.8).path("M0 1H9.9L13.6 7.2 8.7 15ZM19.9 1H30L14.4 25H4.3Z").fill(inks.accent).restore();
    put("Yakusoku", x + 30, y - 3, { font: "display", size: 18 });
  }
  function page(heading: string, number: number | string, sub: string) {
    doc.addPage();
    doc.rect(0, 0, doc.page.width, doc.page.height).fill(inks.paper);
    mark(left, 34);
    const badge = net.label + (net.test ? "  /  Test assets" : "");
    const badgeWidth = measure(badge, "medium", 9.5) + 30;
    doc.roundedRect(right - badgeWidth, 30, badgeWidth, 23, 12).fill("#f1eee8");
    doc.circle(right - badgeWidth + 12, 41.5, 2.8).fill(inks.accent);
    put(badge, right - badgeWidth + 20, 35, { size: 9.5, font: "medium" });
    rule(73);
    put(heading, left, 89, { font: "display", size: 32, width: 340 });
    label(typeof number === "number" ? "Payment " + number : number, 365, 91, { width: 192, align: "right", size: 10, ink: inks.ink });
    put(sub, 365, 108, { width: 192, align: "right", size: 10, ink: inks.muted });
  }
  // Vector contours repeat the orange rings of the personal wallet, without
  // embedding a screenshot or losing detail on a printed statement.
  function balance(labelText: string, amount: string, detail: string, paid = true) {
    const y = 145,
      h = 122;
    doc.save().roundedRect(left, y, span, h, 15).clip();
    const gradient = doc.linearGradient(left + 130, y + 15, right, y + h - 42);
    gradient.stop(0, "#191916").stop(0.38, "#36211a").stop(0.75, "#ac3b0d").stop(1, "#ff581b");
    doc.rect(left, y, span, h).fill(gradient);
    doc
      .save()
      .translate(right + 15, y + h + 30)
      .rotate(-24);
    for (let i = 0; i < 36; i++) {
      doc
        .ellipse(-i * 1.2, 0, 41 + i * 7.2, 32 + i * 5.4)
        .lineWidth(0.65)
        .strokeOpacity(0.75 - i * 0.02)
        .stroke("#ffe3bc");
    }
    doc.restore().restore();
    label(labelText, left + 21, y + 17, { ink: "#f4dfcf", size: 9.5 });
    const split = amount.indexOf(" ");
    if (split > 0 && measure(amount, "display", 19) > 387) {
      put(amount.slice(0, split), left + 20, y + 29, { size: 25, font: "display", ink: inks.white, width: 387 });
      put(amount.slice(split + 1), left + 21, y + 62, { size: 13, font: "medium", ink: inks.white, width: 387 });
    } else put(amount, left + 20, y + 33, { size: 36, font: "display", ink: inks.white, width: 387 });
    put(detail, left + 21, y + 89, { ink: "#f5ebe3", size: 10.5, width: 373 });
    if (!paid) return;
    const x = right - 67,
      sy = y + 61;
    doc.save().rotate(12, { origin: [x, sy] });
    doc.circle(x, sy, 33).lineWidth(1.2).fillAndStroke(inks.mint, inks.moss);
    doc.circle(x, sy, 29.6).lineWidth(0.6).stroke(inks.moss);
    doc
      .lineWidth(2.2)
      .lineCap("round")
      .lineJoin("round")
      .moveTo(x - 6, sy - 10)
      .lineTo(x - 2, sy - 6)
      .lineTo(x + 6, sy - 15)
      .stroke(inks.moss);
    put("PAID", x - 15, sy, { font: "display", size: 13.2, ink: inks.moss });
    doc.restore();
  }
  function qr(payload: string, x: number, y: number, size: number) {
    const matrix = QRCode.create(payload, { errorCorrectionLevel: "M" }).modules;
    const cell = size / (matrix.size + 8);
    doc.rect(x, y, size, size).fill(inks.white);
    for (let row = 0; row < matrix.size; row++) {
      for (let col = 0; col < matrix.size;) {
        if (!matrix.get(row, col)) {
          col++;
          continue;
        }
        const start = col;
        while (col < matrix.size && matrix.get(row, col)) col++;
        doc.rect(x + (start + 4) * cell, y + (row + 4) * cell, (col - start) * cell + 0.02, cell + 0.02);
      }
    }
    doc.fill(inks.ink);
    if (payload.startsWith("http")) doc.link(x, y, size, size, payload);
  }
  function button(caption: string, url: string, x: number, y: number, primary = false) {
    const ink = primary ? inks.white : inks.ink;
    const w = measure(caption, "medium", 10) + 42;
    doc.roundedRect(x, y, w, 30, 15).fill(primary ? inks.ink : "#e6e6de");
    put(caption, x + 13, y + 8, { font: "medium", size: 10, ink });
    arrow(x + w - 19, y + 12, ink);
    doc.link(x, y, w, 30, url);
    return x + w + 8;
  }
  function verification(links: Links) {
    const { proof, explorer, reference, external } = links;
    const exact = reference.includes("#");
    const hasLink = proof.startsWith("http");
    const lookup = hasLink ? proof : reference;
    const single = proof === explorer;
    const manual = external && single;
    rule(612);
    label(exact ? "Payment reference" : "Transaction reference", left, 628);
    put(reference, left, 645, { font: "mono", size: 10.4, width: span, url: hasLink ? proof : undefined });
    doc.roundedRect(left, 674, span, 108, 13).fill("#f2efe8");
    qr(lookup, left + 9, 682, 92);
    put("Verify this payment", left + 116, 686, { font: "display", size: 15 });
    const explanation = !hasLink
      ? "Copy this reference into Public proof on " + net.label + "."
      : manual
        ? exact
          ? "Scan to open Cexplorer and check output #" + reference.split("#")[1] + "."
          : "Scan to check the transaction on Cexplorer."
        : network === "devnet"
          ? "Open on this computer with the local Devnet running."
          : exact
            ? "Scan for this output or open the whole transaction."
            : "Scan to open the confirmed transaction in Yakusoku.";
    put(explanation, left + 116, 709, { ink: inks.muted, size: 10, width: span - 134 });
    if (hasLink) {
      const x = single ? left + 116 : button(exact ? "Verify output" : "Open proof", proof, left + 116, 735, true);
      button(external ? "Open Cexplorer" : single ? "View transaction in Devnet explorer" : "Devnet explorer", explorer, x, 735, single);
    } else {
      put("Scan to copy the payment reference.", left + 116, 739, { font: "medium", size: 11 });
    }
  }
  function finish(note: string) {
    const { count } = doc.bufferedPageRange();
    for (let i = 0; i < count; i++) {
      doc.switchToPage(i);
      rule(798);
      put(note, left, 808, { size: 8.7, ink: inks.muted, width: 425 });
      put(i + 1 + "  /  " + count, 460, 807, { align: "right", font: "mono", size: 9, ink: inks.muted });
    }
    doc.end();
    return data;
  }
  return { doc, page, put, wrap, label, code, rule, balance, verification, finish, qr, button, arrow, measure, summary };
}
