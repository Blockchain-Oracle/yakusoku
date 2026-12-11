import Link from "next/link";
import { cn } from "@/lib/utils";
import { ArrowUpRight, ChevronDown } from "lucide-react";
import { TabHead } from "@/components/app/account/header";
import { Money } from "@/components/app/account/money";
import { NewPaymentButton } from "@/components/app/pay/new-payment";
import { LinkButton, SignInButton } from "@/components/app/ctas";
import { DiscardAll, PaymentCard } from "@/components/app/pay/payment-card";
import { Glyph, Label } from "@/components/yk/bits";
import { Named, peopleOf } from "@/components/yk/named";
import { shortAddress } from "@/lib/address";
import { listWords, money, relative, shortHash } from "@/lib/format";
import { explorerTx, type Network } from "@/lib/networks";
import { DEAD } from "@/lib/payment-states";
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
  const base = `/${network}/${project}`;
  const you = viewer?.keyHash ?? null;
  const open = rows.filter((p) => OPEN.includes(p.state)).map(paymentView);
  // Waiting: what can still be signed or sent, the one that needs your signature first. Stale and
  // expired ones moved no money and need building again: they're folded away below.
  const needsYou = (p: (typeof open)[number]) => !!you && p.state === "collecting" && p.signers.includes(you) && !p.signed.includes(you);
  const live = open.filter((p) => !DEAD.includes(p.state)).sort((a, b) => Number(needsYou(b)) - Number(needsYou(a)) || b.number - a.number);
  const dead = open.filter((p) => DEAD.includes(p.state));
  const closed = rows.filter((p) => !OPEN.includes(p.state));
  const landed = closed.filter((p) => p.state === "confirmed" && p.confirmedAt).sort((a, b) => a.confirmedAt!.getTime() - b.confirmedAt!.getTime());
  // For a stale payment, the first of ours that landed after it was built: what changed under it.
  const landedFirst = (p: (typeof open)[number]) => {
    const x = landed.find((c) => c.confirmedAt!.getTime() > Date.parse(p.createdAt));
    return x ? { number: x.number, id: x.id } : null;
  };
  const known = new Set(rows.map((p) => p.txHash).filter(Boolean));
  const outside = history.filter((h) => h.kind === "payment" && !known.has(h.hash));
  const people = peopleOf(view, base);
  const label = (a: string) => view.payees.find((p) => p.address === a)?.label ?? shortAddress(a);
  const nameOf = (k: string) => view.members.find((m) => m.key === k)?.label ?? view.overseers.find((m) => m.key === k)?.label ?? "a signer";
  const empty = view.balances.every((b) => b.unit !== "lovelace" || BigInt(b.quantity) <= 25_000_000n);

  type Line = {
    key: string;
    at: number;
    text: string;
    tone: "kept" | "refused" | "ink";
    amount: string;
    /** The payment's own page (its read-back, or its receipt once landed). */
    payment: { number: number; href: string } | null;
    sub: string;
    hash: string | null;
  };
  const lines: Line[] = [
    ...closed.map((p): Line => {
      const payouts = p.payouts as { label: string; unit: string; amount: string }[];
      const amount = payouts.map((x) => money(x.unit, x.amount).text).join(" + ");
      const refusal = p.state === "refused" ? (JSON.parse(p.error ?? "{}") as { label?: string; message?: string }) : null;
      const signers = (p.signed as string[]).map(nameOf);
      return {
        key: p.id,
        at: (p.confirmedAt ?? p.updatedAt).getTime(),
        text:
          p.state === "refused"
            ? `Refused before anyone signed: ${refusalTitle(refusal?.label ?? "a rule said no").toLowerCase()}`
            : p.state === "discarded"
              ? `Discarded: pay ${payouts.map((x) => x.label).join(" and ")}`
              : `Paid ${payouts.map((x) => x.label).join(" and ")}`,
        tone: p.state === "confirmed" ? "kept" : p.state === "refused" ? "refused" : "ink",
        amount,
        payment: p.state === "refused" ? null : { number: p.number, href: `/${network}/sign/${p.id}` },
        sub:
          p.state === "refused"
            ? `${payouts.map((x) => `${x.label} ${money(x.unit, x.amount).text}`).join(", ")} · ${refusal?.message ?? ""}`
            : p.state === "discarded"
              ? `${p.reason} · discarded by ${view.members.find((m) => m.key === p.closedBy)?.label ?? "a signer"}, nothing was sent`
              : `${p.reason}${signers.length ? ` · signed by ${listWords(signers, "and")}` : ""}`,
        hash: p.state === "confirmed" ? p.txHash : null,
      };
    }),
    ...outside.map(
      (h): Line => ({
        key: h.hash,
        at: h.time,
        text: `Paid ${h.paid.map((x) => label(x.address)).join(" and ")}`,
        tone: "kept",
        amount: h.paid.map((x) => money(x.unit, x.quantity).text).join(" + "),
        payment: null,
        sub: "Signed outside Yakusoku; the account's rules checked it all the same",
        hash: h.hash,
      }),
    ),
  ].sort((a, b) => b.at - a.at);

  return (
    <>
      <TabHead
        ctx={ctx}
        title="Pay."
        line="Nothing leaves outside the rules."
        action={
          role === "signer" && viewer ? (
            empty ? (
              // Only its opening deposit: adding money comes first, and the button says so.
              <div className="flex flex-wrap items-center gap-2">
                <LinkButton href={`${base}/deposit`}>Add money</LinkButton>
                <NewPaymentButton network={network} view={view} you={viewer.keyHash} adaUsd={adaUsd} variant="quiet" />
              </div>
            ) : (
              <NewPaymentButton network={network} view={view} you={viewer.keyHash} adaUsd={adaUsd} />
            )
          ) : undefined
        }
      />
      <main className="mx-auto grid w-full max-w-[1264px] flex-1 grid-cols-1 gap-10 px-4 pt-8 sm:px-8 lg:grid-cols-[minmax(0,1fr)_380px] lg:gap-12 lg:pt-10">
        <div className="min-w-0 space-y-12">
          <section aria-labelledby="queue">
            <Label>
              <span id="queue">Waiting · {live.length}</span>
            </Label>
            {live.length === 0 ? (
              <div className="mt-3 rounded-[18px] bg-raised p-5 text-[14px] leading-5 text-ink-2">
                {empty && role === "signer" ? (
                  <>
                    Nothing waiting, and {view.name} holds only its opening deposit.{" "}
                    <Link href={`${base}/deposit`} className="text-blue hover:underline">
                      Add money
                    </Link>{" "}
                    before the first payment.
                  </>
                ) : role === "signer" ? (
                  "Nothing waiting. A payment you draft waits here until every signer it names has signed."
                ) : (
                  "Nothing waiting for signatures."
                )}
                {!viewer && <ConnectLine />}
              </div>
            ) : onAccount ? (
              <ul className="mt-3 space-y-3">
                {live.map((p) => (
                  <PaymentCard key={p.id} p={p} view={view} network={network} you={you} role={role} />
                ))}
              </ul>
            ) : (
              <div className="mt-3 rounded-[18px] bg-raised p-5 text-[14px] leading-5 text-ink-2">
                {live.length === 1 ? "One payment is" : `${live.length} payments are`} waiting for signatures. Who and how much show here once each is sent.
                {!viewer && <ConnectLine />}
              </div>
            )}
            {onAccount && dead.length > 0 && (
              <details className="group mt-4 rounded-[18px] border border-hairline">
                <summary className="flex cursor-pointer list-none items-start gap-2 px-4 py-3.5 text-[14px] leading-5 text-ink-2 hover:text-ink sm:px-5">
                  <ChevronDown className="mt-0.5 size-4 shrink-0 transition-transform group-open:rotate-180" />
                  <span className="min-w-0">
                    {dead.length} {dead.length === 1 ? "needs" : "need"} building again <span className="text-ink-3">· nothing was sent</span>
                  </span>
                </summary>
                <div className="px-4 pb-2 sm:px-5">
                  <DiscardAll network={network} ids={dead.filter((p) => you && (p.drafterKey === you || p.signers.includes(you))).map((p) => p.id)} />
                  <ul className="divide-y divide-hairline">
                    {dead.map((p) => (
                      <PaymentCard key={p.id} compact p={p} view={view} network={network} you={you} role={role} landedFirst={p.state === "stale" ? landedFirst(p) : null} />
                    ))}
                  </ul>
                </div>
              </details>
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
                {lines.map((l) => {
                  const tx = l.hash ? explorerTx(network, l.hash) : null;
                  return (
                    <li key={l.key} className="flex items-start gap-3 py-3.5">
                      <Glyph place="pay" size={15} className="mt-[3px]" mono={l.tone !== "kept"} />
                      {/* Under 400px the amount and time sit on a line under the title, so the title and its line keep the width. */}
                      <div className="grid min-w-0 flex-1 grid-cols-1 gap-x-3 min-[400px]:grid-cols-[minmax(0,1fr)_auto]">
                        <p className={cn("text-[14px] leading-5 min-[400px]:col-start-1 min-[400px]:row-start-1", l.tone === "refused" ? "text-refused-text" : "text-ink")}>
                          <Named text={l.text} people={people} />
                          {l.payment && (
                            <>
                              {" · "}
                              <Link href={l.payment.href} className="text-blue underline-offset-[3px] hover:underline">
                                payment {l.payment.number}
                              </Link>
                            </>
                          )}
                        </p>
                        <div className="mt-0.5 flex items-baseline gap-2 min-[400px]:col-start-2 min-[400px]:row-span-3 min-[400px]:row-start-1 min-[400px]:mt-0 min-[400px]:block min-[400px]:text-right">
                          <div className={l.tone === "kept" ? "t-amount text-[14px] text-ink" : "t-amount text-[14px] text-ink-3 line-through decoration-ink-3/50"}>{l.amount}</div>
                          <div className="text-[12px] text-ink-3 min-[400px]:mt-0.5 min-[400px]:whitespace-nowrap">{relative(l.at)}</div>
                        </div>
                        <p className="mt-0.5 text-[12.5px] leading-[18px] text-ink-3 [overflow-wrap:anywhere] min-[400px]:col-start-1">{l.sub}</p>
                        {l.hash &&
                          (tx ? (
                            <a href={tx} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-0.5 justify-self-start whitespace-nowrap font-mono text-[11.5px] text-blue hover:underline min-[400px]:col-start-1">
                              {shortHash(l.hash)}
                              <ArrowUpRight className="size-3" />
                            </a>
                          ) : (
                            <span className="mt-1 block whitespace-nowrap font-mono text-[11.5px] text-ink-3 min-[400px]:col-start-1" title={l.hash}>
                              {shortHash(l.hash)}
                            </span>
                          ))}
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>
        </div>
        <aside className="lg:sticky lg:top-[128px] lg:self-start">
          <Money view={view} adaUsd={adaUsd} base={base} history={history} />
        </aside>
      </main>
    </>
  );
}

/** For a visitor: signers draft and sign once they connect, from right here. */
function ConnectLine() {
  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-hairline pt-4">
      <span className="text-[13px] text-ink-2">Signers: connect to draft or sign.</span>
      <SignInButton />
    </div>
  );
}
