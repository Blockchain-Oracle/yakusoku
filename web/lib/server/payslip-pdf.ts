import "server-only";
import { quantity } from "../format";
import { NETWORK, type Network } from "../networks";
import { receiptLinks } from "../receipt-links";
import type { WalletReceipt } from "../wallet-report";
import { color, left, right, span, paymentPaper, when } from "./payment-paper";

// Keep the payee's statement separate from the signer's full batch record.
// Only the verified output, its own label and the paying account enter the PDF.
export async function payslipPdf(
  network: Network,
  number: number,
  account: string,
  receipt: WalletReceipt,
  details: { origin: string; project: string; recipient?: string },
) {
  const net = NETWORK[network];
  const links = receiptLinks(network, receipt.hash, details.origin, receipt.index);
  const { doc, page, put, label, code, rule, balance, verification, finish, wrap, summary, measure } = paymentPaper(
    network,
    "Payslip " + number + " - Output " + receipt.index,
    receipt.time,
  );
  const ada = receipt.assets.find((a) => a.unit === "lovelace")!;
  const token = receipt.assets.find((a) => a.unit !== "lovelace");
  const main = token ?? ada;
  const caption = token ? (main.decimals === null ? "base units" : main.ticker) : net.ada;
  const amount = quantity(main.output, main.decimals ?? 0) + " " + caption;
  const adaAmount = quantity(ada.output, 6) + " " + net.ada;
  const date = when(receipt.time);

  page("Payslip", number, "Output #" + receipt.index);
  balance("Amount received", amount, token ? "Plus " + adaAmount + " sent with the token" : "Confirmed on Cardano  /  " + net.label);
  const parties = [
    { x: left, title: "Paid by", name: details.project || receipt.project, address: account },
    { x: 310, title: "Paid to", name: details.recipient || "Recipient wallet", address: receipt.address },
  ];
  for (const p of parties) {
    label(p.title, p.x, 289);
    const long = measure(p.name, "display", 11) > 244;
    if (long) {
      const [first, ...rest] = wrap(p.name, 244, "display", 10.5);
      put(first, p.x, 302, { size: 10.5, font: "display", width: 244 });
      put(summary(rest.join(" "), 244, "display", 10.5), p.x, 315, { size: 10.5, font: "display", width: 244 });
    } else put(p.name, p.x, 305, { size: 14, font: "display", width: 244 });
    code(p.address, p.x, long ? 333 : 329, 244, 8.7);
  }
  rule(381);
  const columns = [
    [left, "Payment date", date.date],
    [220, "Time", date.time],
    [413, "Block", String(receipt.block)],
  ] as const;
  for (const [x, head, value] of columns) {
    label(head, x, 396);
    put(value, x, 412, { size: 11, font: "medium" });
  }

  doc.roundedRect(left, 448, span, 29, 6).fill("#fbe4d8");
  label("Description", left + 12, 456, { ink: color.rust });
  label("Base units", 220, 456, { ink: color.rust });
  label("Amount", 390, 456, { ink: color.rust, align: "right", width: right - 402 });
  function row(description: string, base: string, value: string, y: number) {
    put(description, left + 12, y, { size: 10.5, width: 154 });
    put(base, 220, y, { size: 10, width: 157, ink: color.muted });
    const wide = measure(value, "medium", 8) > right - 401;
    const gap = value.indexOf(" ");
    if (wide && gap > 0) {
      put(value.slice(0, gap), 389, y - 5, { size: 10, width: right - 401, align: "right", font: "medium" });
      put(value.slice(gap + 1), 340, y + 8, { size: 9, width: right - 352, align: "right", font: "medium" });
    } else put(value, 389, y, { size: 11, width: right - 401, align: "right", font: "medium" });
  }
  row(token ? "Token payment" : "Account payment", main.output + (token ? "" : " lovelace"), amount, 488);
  rule(511);
  if (token) {
    row(net.ada + " with tokens", ada.output + " lovelace", adaAmount, 520);
    label("Token identifier", left, 548);
    code(token.unit, left, 564, span, 8.5);
  } else {
    put("Total received", left + 12, 528, { font: "medium", size: 12 });
    put(adaAmount, 310, 522, { font: "display", size: 19, align: "right", width: right - 322 });
    put("The project paid the network fee.", left + 12, 558, { ink: color.muted, size: 10 });
  }
  verification(links);
  return finish("Yakusoku    /    " + receipt.project + "    /    " + net.label);
}
