// Every payment and refused attempt with the rules that checked it: the proof page's list and its
// CSV (PROOF-01). A payment that landed passed every script it ran; an attempt the app refused
// never reached the chain and moved nothing.

import "server-only";
import { decodeAddress, shortAddress } from "../address";
import { money } from "../format";
import type { Network } from "../networks";
import type { AccountView } from "./accounts";
import type { HistoryItem } from "./history";
import { refusalsOf } from "./project";

export type CheckLine = {
  at: number;
  kind: "payment" | "refused" | "deposit";
  text: string;
  amount: string;
  hash: string | null;
  result: "kept" | "refused";
  rules: string;
};

const PAY_RULES = "payee list, period limit, approval tier, payee total, signers, fee limit";

export async function checksOf(network: Network, view: AccountView, history: HistoryItem[]): Promise<CheckLine[]> {
  // Who an address is to the account: a payee by address, a signer or overseer by its payment key.
  const label = (a: string) => {
    const payee = view.payees.find((p) => p.address === a);
    if (payee) return payee.label;
    const key = decodeAddress(a)?.paymentHash;
    return (key && (view.members.find((m) => m.key === key) ?? view.overseers.find((m) => m.key === key))?.label) || shortAddress(a);
  };
  const refused = await refusalsOf(network, view.slug);
  const lines: CheckLine[] = [
    ...history
      .filter((h) => h.kind === "payment" || h.kind === "deposit")
      .map(
        (h): CheckLine =>
          h.kind === "payment"
            ? {
                at: h.time,
                kind: "payment",
                text: `Paid ${h.paid.map((x) => label(x.address)).join(" and ")}${h.payment?.reason ? ` · ${h.payment.reason}` : ""}`,
                amount: h.paid.map((x) => money(x.unit, x.quantity).text).join(" + "),
                hash: h.hash,
                result: "kept",
                rules: PAY_RULES,
              }
            : {
                at: h.time,
                kind: "deposit",
                text: `Added${h.from ? ` by ${label(h.from)}` : ""}`,
                amount: h.delta.filter((d) => BigInt(d.quantity) > 0n).map((d) => money(d.unit, d.quantity).text).join(" + "),
                hash: h.hash,
                result: "kept",
                rules: "deposit list",
              },
      ),
    ...refused.map(
      (r): CheckLine => ({
        at: r.at,
        kind: "refused",
        text: `Refused before signing · ${r.message}`,
        amount: "",
        hash: null,
        result: "refused",
        rules: r.label,
      }),
    ),
  ];
  return lines.sort((a, b) => b.at - a.at);
}
