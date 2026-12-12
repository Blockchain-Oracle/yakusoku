import { ArrowLeft, ExternalLink } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CardActions } from "@/components/app/cards/card-actions";
import { CARD_STAGE, CardFace } from "@/components/app/cards/card-face";
import { Tilt } from "@/components/app/cards/tilt";
import { CopyText } from "@/components/app/copy-text";
import { ProjectMark } from "@/components/app/shell";
import { ActionBox } from "@/components/yk/action";
import { Chip, Glyph, Identicon, Label, Tick, VerifyLink } from "@/components/yk/bits";
import { shortAddress } from "@/lib/address";
import { day, listWords, money, moneyShort, moment, shortHash, possessive } from "@/lib/format";
import { explorerTx, type Network } from "@/lib/networks";
import { loadProject } from "@/lib/server/accounts";
import { cardRow, cardView } from "@/lib/server/cards";
import { listPayments } from "@/lib/server/payments";
import { freshPayments, projectContext } from "@/lib/server/project";
import { cn } from "@/lib/utils";

export const metadata = { title: "Card" };

export default async function CardPage({ params }: PageProps<"/[network]/[project]/cards/[id]">) {
  const { network: n, project, id } = await params;
  const network = n as Network;
  if (!/^[0-9a-f]{12}$/.test(id)) notFound();
  await freshPayments(network, project);
  const ctx = await projectContext(network, project);
  if (ctx.kind !== "open") return null;
  const row = await cardRow(network, project, id);
  if (!row) notFound();
  const [items, { loaded }] = await Promise.all([listPayments(network, project), loadProject(ctx.row)]);
  const c = await cardView(network, ctx.row, row, loaded, ctx.view, items);
  const { view, viewer, role } = ctx;
  const base = `/${network}/${project}`;
  const you = viewer?.keyHash ?? null;
  const label = (a: string) => c.payees?.find((p) => p.address === a)?.label ?? view.payees.find((p) => p.address === a)?.label ?? shortAddress(a);
  const holderIsYou = you === c.holder.key;
  const st = CARD_STAGE[c.stage];
  const proof = `${base}/proof#card-${c.id}`;
  const spendable = moneyShort("lovelace", c.spendable).text;

  // What the chain holds the card to, in short, beside the card (as a schedule's page does).
  const promises = [
    `At most ${money("lovelace", c.cap).text} ${c.periodLabel}, network fees included.`,
    c.payees ? `Pays only ${listWords(c.payees.map((p) => p.label), "and")}.` : "Pays any address.",
    c.until ? `Spends nothing after ${day(c.until, { year: true })}.` : "Has no end date; it runs until revoked.",
    `${c.label} pays alone, with one signature.`,
    `Any one of ${possessive(view.name)} signers revokes it at once; everything in it comes home.`,
  ];
  const revokedLine =
    c.state === "revoked"
      ? `${c.revokedByLabel ?? "A signer"} revoked it${c.revokedAt ? ` on ${moment(c.revokedAt)}` : ""}.${c.home ? ` ${moneyShort("lovelace", c.home).text} came home to ${view.name}.` : " Everything in it came home."}`
      : null;

  return (
    <main className="mx-auto w-full max-w-[1264px] flex-1 px-4 pb-28 pt-8 sm:px-8 md:pt-10">
      <Link href={`${base}/cards`} className="inline-flex items-center gap-1.5 text-[13px] text-ink-2 hover:text-ink">
        <ArrowLeft className="size-3.5" /> Cards
      </Link>
      <div className="mt-6 grid grid-cols-1 gap-10 lg:grid-cols-[332px_minmax(0,566px)] lg:justify-center lg:gap-16">
        {/* Who runs it, what it promises, where to check: after the card's own column on phones, beside it from 1024 px. */}
        <aside className="order-2 min-w-0 space-y-7 lg:order-1">
          <div className="flex items-center gap-3 rounded-[14px] bg-raised p-4">
            <ProjectMark name={view.name} color={view.color} size={40} />
            <div className="min-w-0">
              <div className="truncate text-[16px] text-ink">{view.name}</div>
              <div className="text-[13px] text-ink-2">
                {view.threshold} of {view.members.length} signers · issued by {c.issuedBy}
              </div>
            </div>
          </div>
          <section aria-labelledby="promises">
            <Label>
              <span id="promises">This card promises</span>
            </Label>
            <ul className="mt-3 space-y-2.5">
              {promises.map((t) => (
                <li key={t} className="flex items-start gap-2.5 text-pretty text-[14px] leading-5 text-ink">
                  <Tick className="mt-0.5" />
                  <span>{t}</span>
                </li>
              ))}
            </ul>
            <VerifyLink href={proof} className="mt-4">
              Verify on chain
            </VerifyLink>
          </section>
          <section aria-labelledby="where" className="space-y-3 border-t border-hairline pt-5">
            <Label>
              <span id="where">Its wallet</span>
            </Label>
            <CopyText text={c.address} label={c.address} className="break-all text-left font-mono text-[11.5px] text-ink-2 [&>span]:whitespace-normal" />
            <div className="flex items-center gap-2 text-[13px] text-ink-2">
              <Identicon seed={c.holder.address} size={16} />
              <span className="min-w-0">
                Held by {c.label}, <CopyText text={c.holder.address} label={shortAddress(c.holder.address)} className="whitespace-nowrap font-mono text-[12px]" />
              </span>
            </div>
            <p className="text-pretty text-[12.5px] leading-[18px] text-ink-3">
              The card is a wallet of its own. Its limit, payees and end date are rules the chain checks, listed on the{" "}
              <Link href={proof} className="text-blue hover:underline">
                Proof page
              </Link>
              .
            </p>
          </section>
        </aside>

        <div className="order-1 min-w-0 space-y-8 lg:order-2">
          <div className="flex flex-wrap items-center gap-2">
            <Glyph place="cards" size={14} />
            <Label>Card {c.number}</Label>
            <Chip tone={st.tone}>{st.text}</Chip>
            {holderIsYou && <Chip tone="accent">yours</Chip>}
          </div>
          <h1 className="t-display-sm -mt-4 text-balance">
            {holderIsYou ? "Your card." : `A card for ${c.label}.`}{" "}
            <span className="text-ink-2" suppressHydrationWarning>
              {c.state === "active"
                ? `${spendable} to spend ${c.periodLabel === "a day" ? "today" : "this period"}; the limit resets ${moment(c.resetsAt)}.`
                : c.state === "limit"
                  ? `Its limit is used until ${moment(c.resetsAt)}.`
                  : c.state === "planned"
                    ? "Being issued: each step lands before the next."
                    : c.state === "granting"
                      ? "Issued. It can be funded once the account lists it as a payee, after the notice."
                      : c.state === "unfunded"
                        ? "Issued and ready; it needs funding before it can spend."
                        : c.state === "revoked"
                          ? revokedLine
                          : c.state === "expired"
                            ? "Past its end date; it spends no more."
                            : c.state === "frozen"
                              ? "Frozen by the account; it spends nothing until unfrozen."
                              : "Never issued; nothing moved."}
            </span>
          </h1>
          <Tilt className="max-w-[440px]" off={c.state === "revoked" || c.state === "expired" || c.state === "abandoned"}>
            <CardFace c={c} account={view.name} />
          </Tilt>

          <ActionBox>
            <div id="card-action">
              <CardActions
                network={network}
                slug={project}
                c={c}
                you={you}
                issuer={you === row.issuedBy}
                signer={role === "signer"}
                overseer={role === "overseer"}
                members={view.members.map((m) => ({ key: m.key, label: m.label }))}
                threshold={view.threshold}
                payees={view.payees.map((p) => ({ address: p.address, label: p.label }))}
                account={view.name}
                accountLovelace={view.balances.find((b) => b.unit === "lovelace")?.quantity ?? "0"}
                youLabel={viewer ? (view.members.find((m) => m.key === viewer.keyHash)?.label ?? (holderIsYou ? c.label : null)) : null}
              />
            </div>
          </ActionBox>

          <section aria-labelledby="road">
            <Label>
              <span id="road">Its road</span>
            </Label>
            <ol className="mt-3">
              {c.road.map((r, i) => {
                const href = r.tx ? explorerTx(network, r.tx) : null;
                return (
                  <li key={r.key} className="relative flex gap-3 pb-4 last:pb-0">
                    {i < c.road.length - 1 && <span aria-hidden className={cn("absolute left-[5px] top-4 h-[calc(100%-12px)] w-px", r.state === "done" ? "bg-ink/40" : "bg-hairline")} />}
                    <span
                      aria-hidden
                      className={cn(
                        "relative mt-[5px] grid size-[11px] shrink-0 place-items-center rounded-[3px]",
                        r.state === "done" ? "bg-kept" : r.state === "now" ? "bg-waiting ring-4 ring-waiting/25" : "border-2 border-dot-empty bg-paper",
                      )}
                    />
                    <div className="min-w-0 flex-1 text-[14px] leading-5">
                      <div className={r.state === "next" ? "text-ink-3" : "text-ink"}>
                        {r.text}
                        {r.state === "now" && <span className="sr-only"> (now)</span>}
                      </div>
                      {(r.note || r.at || r.tx) && (
                        <div className="mt-0.5 flex flex-wrap gap-x-2 font-mono text-[11.5px] text-ink-3" suppressHydrationWarning>
                          {r.note && <span className={cn("font-sans text-[13px]", r.state === "now" ? "text-ink-2" : "")}>{r.note}</span>}
                          {r.at && <span>{moment(r.at)}</span>}
                          {r.tx &&
                            (href ? (
                              <a href={href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:text-blue">
                                {shortHash(r.tx)} <ExternalLink className="size-3" />
                              </a>
                            ) : (
                              <span>{shortHash(r.tx)}</span>
                            ))}
                        </div>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
          </section>

          <section aria-labelledby="spent">
            <Label>
              <span id="spent">What it did</span>
            </Label>
            {c.history.length === 0 ? (
              <p className="mt-3 border-y border-hairline py-5 text-[14px] text-ink-3">Nothing yet. Each payment shows here with its fee and transaction.</p>
            ) : (
              <ol className="mt-3 divide-y divide-hairline border-y border-hairline">
                {[...c.history].reverse().map((h) => {
                  const href = explorerTx(network, h.txHash);
                  const paid = h.payouts.reduce((s, p) => s + BigInt(p.lovelace), 0n);
                  return (
                    <li key={h.txHash} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 py-3 text-[14px]">
                      <div className="min-w-0">
                        <div className="text-ink">
                          {h.kind === "pay"
                            ? `Paid ${listWords(
                                h.payouts.map((p) => label(p.address)),
                                "and",
                              )}`
                            : `${view.members.find((m) => m.key === h.by)?.label ?? "A signer"} revoked it; everything came home`}
                        </div>
                        <div className="mt-0.5 font-mono text-[11.5px] text-ink-3" suppressHydrationWarning>
                          {moment(h.at)} ·{" "}
                          {href ? (
                            <a href={href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:text-blue">
                              {shortHash(h.txHash)} <ExternalLink className="size-3" />
                            </a>
                          ) : (
                            shortHash(h.txHash)
                          )}
                        </div>
                      </div>
                      <span className="text-right font-mono text-[13px] text-ink" title={h.kind === "pay" ? money("lovelace", paid).text : h.home ? money("lovelace", h.home).text : undefined}>
                        {h.kind === "pay" ? (
                          <>
                            {moneyShort("lovelace", paid).text}
                            {h.fee && <span className="block text-[11.5px] text-ink-3">+ {moneyShort("lovelace", h.fee).text} fee</span>}
                          </>
                        ) : h.home ? (
                          `${moneyShort("lovelace", h.home).text} home`
                        ) : null}
                      </span>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}
