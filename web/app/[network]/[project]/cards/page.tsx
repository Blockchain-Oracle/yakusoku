import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { TabHead } from "@/components/app/account/header";
import { CardFace } from "@/components/app/cards/card-face";
import { LinkButton } from "@/components/app/ctas";
import { Glyph, Label } from "@/components/yk/bits";
import { day, moneyShort } from "@/lib/format";
import { PaymentCard } from "@/components/app/pay/payment-card";
import { paymentView } from "@/lib/server/payments";
import type { Network } from "@/lib/networks";
import { cardRows, cardView } from "@/lib/server/cards";
import { cardWords } from "@/lib/item-words";
import { loadProject } from "@/lib/server/accounts";
import { listPayments } from "@/lib/server/payments";
import { freshPayments, projectContext } from "@/lib/server/project";

export const metadata = { title: "Cards" };

export default async function CardsPage({ params }: PageProps<"/[network]/[project]/cards">) {
  const { network: n, project } = await params;
  const network = n as Network;
  await freshPayments(network, project);
  const ctx = await projectContext(network, project);
  if (ctx.kind !== "open") return null;
  const { view, role, viewer } = ctx;
  const base = `/${network}/${project}`;
  const [rows, items, { loaded }] = await Promise.all([cardRows(network, project), listPayments(network, project), loadProject(ctx.row)]);
  const all = await Promise.all(rows.map((c) => cardView(network, ctx.row, c, loaded, view, items)));
  const live = all.filter((c) => c.state !== "abandoned" && c.state !== "revoked" && c.state !== "expired");
  const gone = all.filter((c) => !live.includes(c));
  const mine = viewer ? all.filter((c) => c.holder.key === viewer.keyHash && !gone.includes(c)) : [];
  const signer = role === "signer" && !!viewer;
  // The card items waiting for signatures (a card's wallet, its funding, the change that lists it) sit on top, as Pay's queue does.
  const cardIds = new Set(all.map((c) => c.id));
  const waiting = items
    .filter((p) => ["collecting", "ready", "sending"].includes(p.state))
    .filter((p) => p.kind.startsWith("card") || (p.kind === "change" && cardIds.has(String((p.detail as { purpose?: { card?: string } })?.purpose?.card ?? ""))))
    .map(paymentView);
  const open = (c: (typeof all)[number]) => (
    <Link href={`${base}/cards/${c.id}`} className="group block rounded-[14px] transition-transform duration-200 hover:-translate-y-0.5">
      <CardFace c={c} account={view.name} />
      <span className="mt-2 flex items-center justify-end gap-0.5 text-[12.5px] text-blue">
        Open <ChevronRight className="size-3.5 transition-transform group-hover:translate-x-0.5" />
      </span>
    </Link>
  );

  return (
    <>
      <TabHead
        ctx={ctx}
        title="Cards."
        line="Each person spends on their own card, within its limit, without asking."
        action={signer ? <LinkButton href={`${base}/cards/new`}>Issue a card</LinkButton> : undefined}
      />
      <main className="mx-auto w-full max-w-[1264px] flex-1 space-y-12 px-4 pb-24 pt-8 sm:px-8 lg:pt-10">
        {waiting.length > 0 && (
          <section aria-labelledby="waiting">
            <Label>
              <span id="waiting">Waiting for signatures · {waiting.length}</span>
            </Label>
            <ul className="mt-3 space-y-3">
              {waiting.map((p) => (
                <PaymentCard key={p.id} p={p} view={view} network={network} you={viewer?.keyHash ?? null} role={role} />
              ))}
            </ul>
          </section>
        )}
        {mine.length > 0 && (
          <section aria-labelledby="yours">
            <Label>
              <span id="yours">Yours</span>
            </Label>
            <ul className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {mine.map((c) => (
                <li key={c.id}>{open(c)}</li>
              ))}
            </ul>
          </section>
        )}

        <section aria-labelledby="cards">
          <Label>
            <span id="cards">{mine.length ? "All active cards" : "Active"} · {live.length}</span>
          </Label>
          {live.length === 0 ? (
            <div className="mt-3 flex flex-col gap-5 rounded-[18px] bg-raised p-6 sm:flex-row sm:items-center">
              {/* An empty card, its three facts in place: the limit, who it may pay, when it ends. */}
              <div aria-hidden className="flex aspect-[1.586/1] w-full max-w-[240px] shrink-0 flex-col justify-between rounded-[14px] border-2 border-dashed border-hairline p-3.5 font-mono text-[10.5px] uppercase tracking-[0.08em] text-ink-2">
                <span>limit · a week</span>
                <span>pays · its payees</span>
                <span>ends · a date</span>
              </div>
              <div className="min-w-0">
                <Glyph place="cards" size={22} />
                <p className="mt-3 max-w-[560px] text-pretty text-[15px] leading-[22px] text-ink">
                  {gone.length ? "No active cards." : "No cards yet."} <span className="text-ink-2">{gone.length ? "Ended ones are below." : "A wallet of its own for one person: they pay alone, within its limit; any signer revokes it."}</span>
                </p>
                {!signer && <p className="mt-3 text-[13px] text-ink-3">The account&apos;s signers issue cards.</p>}
              </div>
            </div>
          ) : (
            <ul className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {live.map((c) => (
                <li key={c.id}>{open(c)}</li>
              ))}
            </ul>
          )}
        </section>

        {gone.length > 0 && (
          <section aria-labelledby="gone">
            <Label>
              <span id="gone">Ended · {gone.length}</span>
            </Label>
            <ul className="mt-3 divide-y divide-hairline border-y border-hairline">
              {gone.map((c) => (
                <li key={c.id}>
                  <Link href={`${base}/cards/${c.id}`} className="group flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-3 text-[14px]">
                    <span className="text-ink group-hover:text-blue">
                      {cardWords(c).label}
                    </span>
                    <span className="inline-flex items-center gap-1 text-ink-2" suppressHydrationWarning>
                      {c.state === "revoked"
                        ? `revoked${c.revokedAt ? ` ${day(c.revokedAt)}` : ""}${c.home ? ` · ${moneyShort("lovelace", c.home).text} came home` : ""}`
                        : c.state === "expired"
                          ? `expired${c.until ? ` ${day(c.until)}` : ""}`
                          : "never issued, nothing reached it"}
                      <ChevronRight className="size-3.5 text-ink-3" />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}
      </main>
    </>
  );
}
