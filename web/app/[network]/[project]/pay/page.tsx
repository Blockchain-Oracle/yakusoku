import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { TabHead } from "@/components/app/account/header";
import { Money } from "@/components/app/account/money";
import { NewPaymentButton } from "@/components/app/pay/new-payment";
import { PaymentCard } from "@/components/app/pay/payment-card";
import { Glyph, Label } from "@/components/yk/bits";
import { shortAddress } from "@/lib/address";
import { money, relative } from "@/lib/format";
import { explorerTx, type Network } from "@/lib/networks";
import { refusalTitle } from "@/lib/rules";
import { listPayments, paymentView } from "@/lib/server/payments";
import { adaPrice } from "@/lib/server/prices";
import { freshPayments, projectContext, projectHistory } from "@/lib/server/project";

export const metadata = { title: "Pay" };

const OPEN = ["collecting", "ready", "sending", "stale", "expired", "failed"];

export default async function PayPage({ params }: PageProps<"/[network]/[project]/pay">) {
  const { network: n, project } = await params;
  const network = n as Network;
  await freshPayments(network, project);
  const ctx = await projectContext(network, project);
  if (ctx.kind !== "open") return null;
  const { view, role, viewer } = ctx;
  const [rows, price, history] = await Promise.all([listPayments(network, project), adaPrice(network).catch(() => null), projectHistory(view)]);
  const adaUsd = price?.adaUsd ?? null;
  const onAccount = role === "signer" || role === "overseer";
  const open = rows.filter((p) => OPEN.includes(p.state)).map(paymentView);
  const closed = rows.filter((p) => !OPEN.includes(p.state));
  const known = new Set(rows.map((p) => p.txHash).filter(Boolean));
  const outside = history.filter((h) => h.kind === "payment" && !known.has(h.hash));
  const label = (a: string) => view.payees.find((p) => p.address === a)?.label ?? shortAddress(a);
  const empty = view.balances.every((b) => b.unit !== "lovelace" || BigInt(b.quantity) <= 25_000_000n);

  type Line = { key: string; at: number; text: string; sub: string; tone: "kept" | "refused" | "ink"; href: string | null; amount: string };
  const lines: Line[] = [
    ...closed.map((p): Line => {
      const payouts = p.payouts as { label: string; unit: string; amount: string }[];
      const amount = payouts.map((x) => money(x.unit, x.amount).text).join(" + ");
      const refusal = p.state === "refused" ? (JSON.parse(p.error ?? "{}") as { label?: string; message?: string }) : null;
      return {
        key: p.id,
        at: (p.confirmedAt ?? p.updatedAt).getTime(),
        text: p.state === "refused" ? `Refused before anyone signed: ${refusalTitle(refusal?.label ?? "a rule said no").toLowerCase()}` : `Paid ${payouts.map((x) => x.label).join(" and ")}`,
        sub:
          p.state === "refused"
            ? `${payouts.map((x) => `${x.label} ${money(x.unit, x.amount).text}`).join(", ")} · ${refusal?.message ?? ""}`
            : p.state === "discarded"
              ? `Discarded by ${view.members.find((m) => m.key === p.closedBy)?.label ?? "a signer"} · nothing was sent`
              : `Payment ${p.number} · ${p.reason}`,
        tone: p.state === "confirmed" ? "kept" : p.state === "refused" ? "refused" : "ink",
        href: p.state === "confirmed" ? explorerTx(network, p.txHash) : null,
        amount,
      };
    }),
    ...outside.map(
      (h): Line => ({
        key: h.hash,
        at: h.time,
        text: `Paid ${h.paid.map((x) => label(x.address)).join(" and ")}`,
        sub: "Signed outside Yakusoku; the account's rules checked it all the same",
        tone: "kept",
        href: explorerTx(network, h.hash),
        amount: h.paid.map((x) => money(x.unit, x.quantity).text).join(" + "),
      }),
    ),
  ]
    .map((l) => (l.text.startsWith("Paid") && closed.find((p) => p.id === l.key)?.state === "discarded" ? { ...l, text: `Discarded: pay ${l.text.slice(5)}`, tone: "ink" as const } : l))
    .sort((a, b) => b.at - a.at);

  return (
    <>
      <TabHead
        ctx={ctx}
        title="Pay."
        line="Nothing leaves outside the rules."
        action={role === "signer" && viewer ? <NewPaymentButton network={network} view={view} you={viewer.keyHash} adaUsd={adaUsd} /> : undefined}
      />
      <main className="mx-auto grid w-full max-w-[1264px] flex-1 grid-cols-1 gap-10 px-4 pt-8 sm:px-8 lg:grid-cols-[minmax(0,1fr)_380px] lg:gap-12 lg:pt-10">
        <div className="min-w-0 space-y-12">
          <section aria-labelledby="queue">
            <Label>
              <span id="queue">Waiting · {open.length}</span>
            </Label>
            {open.length === 0 ? (
              <div className="mt-3 rounded-[18px] border border-dashed border-hairline p-6 text-[14px] leading-5 text-ink-2">
                {empty && role === "signer" ? (
                  <>
                    Nothing waiting, and {view.name} holds only its opening deposit.{" "}
                    <Link href={`/${network}/${project}/deposit`} className="text-blue hover:underline">
                      Add money
                    </Link>{" "}
                    before the first payment.
                  </>
                ) : role === "signer" ? (
                  "Nothing waiting. A payment you draft waits here until every signer it names has signed."
                ) : (
                  "Nothing waiting for signatures."
                )}
              </div>
            ) : onAccount ? (
              <ul className="mt-3 space-y-3">
                {open.map((p) => (
                  <PaymentCard key={p.id} p={p} view={view} network={network} you={viewer?.keyHash ?? null} role={role} />
                ))}
              </ul>
            ) : (
              <p className="mt-3 rounded-[18px] bg-raised p-5 text-[14px] text-ink-2">
                {open.length === 1 ? "One payment is" : `${open.length} payments are`} waiting for signatures. Who and how much show here once it is sent.
              </p>
            )}
          </section>

          <section aria-labelledby="history">
            <Label>
              <span id="history">History</span>
            </Label>
            {lines.length === 0 ? (
              <p className="mt-3 border-y border-hairline py-6 text-[14px] text-ink-3">No payments yet. Each one lands here with its transaction.</p>
            ) : (
              <ol className="mt-3 divide-y divide-hairline border-y border-hairline">
                {lines.map((l) => (
                  <li key={l.key} className="flex items-start gap-3 py-3.5">
                    <Glyph place="pay" size={15} className="mt-[3px]" mono={l.tone !== "kept"} />
                    <div className="min-w-0 flex-1">
                      <p className={l.tone === "refused" ? "text-[14px] leading-5 text-refused-text" : "text-[14px] leading-5 text-ink"}>{l.text}</p>
                      <p className="mt-0.5 truncate text-[12.5px] text-ink-3">{l.sub}</p>
                    </div>
                    <div className="shrink-0 text-right">
                      <div className={l.tone === "kept" ? "t-amount text-[14px] text-ink" : "t-amount text-[14px] text-ink-3 line-through decoration-ink-3/50"}>{l.amount}</div>
                      <div className="mt-0.5 flex items-center justify-end gap-2 text-[12px] text-ink-3">
                        {relative(l.at)}
                        {l.href && (
                          <a href={l.href} target="_blank" rel="noreferrer" className="inline-flex items-center text-blue hover:underline" aria-label="View the transaction">
                            <ArrowUpRight className="size-3.5" />
                          </a>
                        )}
                      </div>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </div>
        <aside className="lg:sticky lg:top-[128px] lg:self-start">
          <Money view={view} adaUsd={adaUsd} base={`/${network}/${project}`} />
        </aside>
      </main>
    </>
  );
}
