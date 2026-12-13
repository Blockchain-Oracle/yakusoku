import { ArrowLeft, ExternalLink } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CardActions } from "@/components/app/cards/card-actions";
import { CARD_STAGE, CardFace } from "@/components/app/cards/card-face";
import { Tilt } from "@/components/app/cards/tilt";
import { CopyText } from "@/components/app/copy-text";
import { ProgramIdentity } from "@/components/app/program-identity";
import { ActionBox } from "@/components/yk/action";
import { Chip, Glyph, Identicon, Label, Tick, VerifyLink } from "@/components/yk/bits";
import { shortAddress } from "@/lib/address";
import { day, listWords, money, moneyShort, moment, shortHash, possessive } from "@/lib/format";
import { explorerTx, type Network } from "@/lib/networks";
import { loadProject } from "@/lib/server/accounts";
import { abandonedCost, cardRow, cardView } from "@/lib/server/cards";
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

  // What the chain holds the card to, in short, beside the card (as a schedule's page does). Kept ticks
  // only while it can keep them; its terms while it is being issued; past tense once it has ended.
  const tense: "now" | "terms" | "past" | "would" =
    c.state === "abandoned" ? "would" : c.state === "revoked" || c.state === "expired" ? "past" : c.state === "active" || c.state === "limit" || c.state === "frozen" ? "now" : "terms";
  const cap = `${money("lovelace", c.cap).text} ${c.periodLabel}`;
  const payeeWords = c.payees ? listWords(c.payees.map((p) => p.label), "and") : null;
  const ends = c.until ? day(c.until, { year: true }) : null;
  const signersOf = `${possessive(view.name)} signers`;
  const promises =
    tense === "would"
      ? [
          `spend at most ${cap}, network fees included`,
          payeeWords ? `pay only ${payeeWords}` : "pay any address",
          ends ? `spend nothing after ${ends}` : "run until revoked",
          `let ${c.label} pay alone, with one signature`,
          `let any one of ${signersOf} revoke it at once`,
        ]
      : tense === "past"
        ? [
            `It spent at most ${cap}, network fees included.`,
            payeeWords ? `It paid only ${payeeWords}.` : "It could pay any address.",
            ends ? `It was to spend nothing after ${ends}.` : "It had no end date.",
            `${c.label} paid alone, with one signature.`,
            `Any one of ${signersOf} could revoke it; everything in it came home.`,
          ]
        : [
            `At most ${cap}, network fees included.`,
            payeeWords ? `Pays only ${payeeWords}.` : "Pays any address.",
            ends ? `Spends nothing after ${ends}.` : "Has no end date; it runs until revoked.",
            `${c.label} pays alone, with one signature.`,
            `Any one of ${signersOf} revokes it at once; everything in it comes home.`,
          ];
  const promisesLabel = tense === "now" ? "This card promises" : tense === "terms" ? "Its terms, once it is funded" : tense === "past" ? "It promised" : "Had it been issued, it would";
  const lost = c.state === "abandoned" ? await abandonedCost(network, project, id).catch(() => null) : null;
  const thisPeriod = c.periodLabel === "a month" ? "this month" : c.periodLabel === "a week" ? "this week" : c.periodLabel === "a day" ? "today" : "this period";
  const appliers = view.overseers.length ? listWords(view.overseers.map((o) => o.label), "or") : "anyone";
  const people = `${base}/people#payees`;
  const named = (addresses: string[]) =>
    addresses.map((a, i) => (
      <span key={a}>
        {i > 0 && (i === addresses.length - 1 ? " and " : ", ")}
        <Link href={people} className="text-blue underline-offset-[3px] hover:underline">
          {label(a)}
        </Link>
      </span>
    ));
  const revokedLine =
    c.state === "revoked"
      ? `${c.revokedByLabel ?? "A signer"} revoked it${c.revokedAt ? ` on ${moment(c.revokedAt)}` : ""}.${c.home ? ` ${moneyShort("lovelace", c.home).text} came home to ${view.name}.` : " Everything in it came home."}`
      : null;

  return (
    <main className="desk flex-1 px-4 pb-28 pt-8 sm:px-8 md:pt-10">
      <Link href={`${base}/cards`} className="inline-flex items-center gap-1.5 text-[13px] text-ink-2 hover:text-ink">
        <ArrowLeft className="size-3.5" /> Cards
      </Link>
      <div className="mt-6 grid grid-cols-1 gap-10 lg:grid-cols-[332px_minmax(0,566px)] lg:justify-center lg:gap-8">
        {/* Who runs it, what it promises, where to check: after the card's own column on phones, beside it from 1024 px. */}
        <aside className="order-2 min-w-0 space-y-7 lg:order-1">
          <ProgramIdentity name={view.name} color={view.color} sub={`${view.threshold} of ${view.members.length} signers · issued by ${c.issuedBy}`} className="hidden lg:flex" />
          <section aria-labelledby="promises">
            <Label>
              <span id="promises">{promisesLabel}</span>
            </Label>
            <ul className="mt-3 space-y-2.5">
              {promises.map((t) => (
                <li key={t} className={cn("flex items-start gap-2.5 text-pretty text-[14px] leading-5", tense === "now" ? "text-ink" : "text-ink-2")}>
                  {tense === "now" ? <Tick className="mt-0.5" /> : <span aria-hidden className="mt-[7px] size-[5px] shrink-0 rounded-[1px] bg-ink-3" />}
                  <span>{t}</span>
                </li>
              ))}
            </ul>
            {tense !== "would" && (
              <VerifyLink href={proof} className="mt-4">
                Verify on chain
              </VerifyLink>
            )}
          </section>
          <section aria-labelledby="where" className="space-y-3 border-t border-hairline pt-5">
            <Label>
              <span id="where">{c.state === "abandoned" ? "Its wallet · never made" : "Its wallet"}</span>
            </Label>
            {c.state === "abandoned" ? (
              <p className="text-pretty text-[13px] leading-5 text-ink-2">Its wallet step ran out of signing time, so the card has no wallet and nothing can reach it.</p>
            ) : (
              <CopyText text={c.address} label={shortAddress(c.address)} className="font-mono text-[12px] text-ink-2" />
            )}
            <div className="flex items-center gap-2 text-[13px] text-ink-2">
              <Identicon seed={c.holder.address} size={16} />
              <span className="min-w-0">
                {c.state === "abandoned" ? "Was for" : "Held by"} {c.label}, <CopyText text={c.holder.address} label={shortAddress(c.holder.address)} className="whitespace-nowrap font-mono text-[12px]" />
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
          <ProgramIdentity
            compact
            name={view.name}
            color={view.color}
            sub={
              <>
                {view.threshold} of {view.members.length} signers<span className="max-[359px]:hidden"> · issued by {c.issuedBy}</span>
              </>
            }
            className="mb-4 lg:hidden"
          />
          <div className="flex flex-wrap items-center gap-2">
            <Glyph place="cards" size={14} />
            <Label>
              Card {c.number}
              {c.purpose ? ` · ${c.purpose}` : ""}
            </Label>
            <Chip tone={st.tone}>{st.text}</Chip>
            {holderIsYou && <Chip tone="accent">yours</Chip>}
          </div>
          {(() => {
            // A short status stays in the heading, in grey; a long one goes under it, so the heading stays a heading.
            const status: string =
              (c.state === "active"
                ? `${spendable} to spend ${thisPeriod}; the limit resets ${moment(c.resetsAt)}.`
                : c.state === "limit"
                  ? `It has used ${BigInt(c.left) > 0n ? moneyShort("lovelace", BigInt(c.cap) - BigInt(c.left)).text + " of " : ""}${thisPeriod}'s ${moneyShort("lovelace", c.cap).text}; it can pay again ${moment(c.resetsAt)}.`
                  : c.state === "planned"
                    ? "Being issued: each step lands before the next."
                    : c.state === "granting"
                      ? c.stage === "to-propose"
                        ? "Issued. Next, a signer proposes listing it as a payee; a public notice runs before it can be funded."
                        : c.stage === "signatures"
                          ? "Issued. The change that lists it as a payee is collecting signatures."
                          : c.stage === "apply"
                            ? `The notice is over: ${appliers} can apply the change now, then the card can be funded.`
                            : c.stage === "swap"
                              ? "Applied. One swap of the rules and it can be funded."
                              : "Issued. It can be funded once the account lists it as a payee, after the notice."
                      : c.state === "unfunded"
                        ? "Issued and ready; it needs funding before it can spend."
                        : c.state === "revoked"
                          ? revokedLine
                          : c.state === "expired"
                            ? "Past its end date; it spends no more."
                            : c.state === "frozen"
                              ? "Frozen by the account; it spends nothing until unfrozen."
                              : lost && (BigInt(lost.fees) > 0n || BigInt(lost.record) > 0n)
                                ? `Never issued. Its first steps cost ${possessive(c.issuedBy)} wallet ${moneyShort("lovelace", BigInt(lost.fees) + BigInt(lost.store) + BigInt(lost.record)).text}.`
                                : "Never issued. None of its steps landed, so nothing moved.") ?? "";
            const head = holderIsYou ? "Your card." : `A card for ${c.label}.`;
            return status.length <= 72 ? (
              <h1 className="t-display-sm -mt-4 text-balance">
                {head}{" "}
                <span className="text-ink-2" suppressHydrationWarning>
                  {status}
                </span>
              </h1>
            ) : (
              <div className="-mt-4">
                <h1 className="t-display-sm text-balance">{head}</h1>
                <p suppressHydrationWarning className="mt-3 max-w-[56ch] text-pretty text-[16px] leading-6 text-ink-2">
                  {status}
                </p>
              </div>
            );
          })()}
          {lost && (BigInt(lost.fees) > 0n || BigInt(lost.record) > 0n) && (
            <dl className="-mt-3 divide-y divide-hairline rounded-[14px] bg-raised px-4 text-[13.5px]">
              {[
                ["Network fees, its seeds and record", lost.fees, "spent"],
                ["Its script, kept at the account's store", lost.store, "comes home in the store's sweep if the account closes"],
                ["Its holder record", lost.record, "stays locked: a card's record closes only with its wallet, and this one never had one"],
              ]
                .filter(([, q]) => BigInt(q) > 0n)
                .map(([what, q, fate]) => (
                  <div key={what} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2.5">
                    <dt className="min-w-0 text-ink">
                      {what}
                      <span className="block text-[12.5px] text-ink-3">{fate}</span>
                    </dt>
                    <dd className="font-mono text-ink" title={money("lovelace", q).text}>
                      {moneyShort("lovelace", q).text}
                    </dd>
                  </div>
                ))}
            </dl>
          )}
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
                members={view.members.map((m) => ({ key: m.key, label: m.label, address: m.address }))}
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
                              <a href={href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-blue hover:underline">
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
              <p className="mt-3 border-y border-hairline py-5 text-[14px] text-ink-3">
                {c.state === "abandoned"
                  ? "It was never issued, so it never paid anyone."
                  : c.state === "revoked" || c.state === "expired"
                    ? "It paid nobody before it ended."
                    : "Nothing yet. Each payment shows here with its fee and transaction."}
              </p>
            ) : (
              <ol className="mt-3 divide-y divide-hairline border-y border-hairline">
                {[...c.history].reverse().map((h) => {
                  const href = explorerTx(network, h.txHash);
                  const paid = h.payouts.reduce((s, p) => s + BigInt(p.lovelace), 0n);
                  return (
                    <li key={h.txHash} className="flex items-start justify-between gap-3 py-3 text-[14px]">
                      <div className="min-w-0 flex-1">
                        <div className="text-ink">
                          {h.kind === "pay" ? <>Paid {named(h.payouts.map((p) => p.address))}</> : `${view.members.find((m) => m.key === h.by)?.label ?? "A signer"} revoked it; everything came home`}
                        </div>
                        <div className="mt-0.5 font-mono text-[11.5px] text-ink-3" suppressHydrationWarning>
                          {moment(h.at)} ·{" "}
                          {href ? (
                            <a href={href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-blue hover:underline">
                              {shortHash(h.txHash)} <ExternalLink className="size-3" />
                            </a>
                          ) : (
                            shortHash(h.txHash)
                          )}
                        </div>
                      </div>
                      <span className="shrink-0 text-right font-mono text-[13px] text-ink" title={h.kind === "pay" ? money("lovelace", paid).text : h.home ? money("lovelace", h.home).text : undefined}>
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
