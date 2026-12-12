import { ArrowRight } from "lucide-react";
import { itemTitle, vestingWords } from "@/lib/item-words";

import Link from "next/link";
import { LinkButton, SignInButton } from "@/components/app/ctas";
import { ProjectMark } from "@/components/app/shell";
import { Chip, Identicon, Label } from "@/components/yk/bits";
import { SignatureDots } from "@/components/yk/decision";
import { DotMeter } from "@/components/yk/dots";
import { PromiseRow } from "@/components/yk/promise-row";
import { duration, money, moneyShort, usd } from "@/lib/format";
import { rulesOf } from "@/lib/rules";
import { adaPrice } from "@/lib/server/prices";
import { projectContext, projectHistory, refusalsOf, slotsFor } from "@/lib/server/project";
import { NETWORK, type Network } from "@/lib/networks";
import { TestFunds } from "@/components/app/test-funds";
import { Named, peopleOf } from "@/components/yk/named";
import { viewer } from "@/lib/server/auth";
import { dripState } from "@/lib/server/drip";
import { accountCards, liveExample, needsYou, switcherProjects, type AccountCard, type NeedsYou } from "@/lib/server/home";
import { myDrafts } from "@/lib/server/opening";
import type { Draft } from "@/lib/draft";

const PLACE_LABEL: Record<NeedsYou["place"], string> = { campaigns:"Rewards", pay: "Pay", vesting: "Vesting", cards: "Cards", govern: "Govern", proof: "Proof" };

export const metadata = { title: "Home" };

export default async function Home({ params }: PageProps<"/[network]/home">) {
  const network = (await params).network as Network;
  const v = await viewer();
  const all = await switcherProjects(network, v?.keyHash ?? null).catch(() => []);
  const mine = all.filter((p) => p.role);
  const examples = all.filter((p) => p.state === "open" && !p.role).slice(0, 3);
  const needs = v ? await needsYou(network, v.keyHash).catch(() => []) : [];
  const drafts = v ? await myDrafts(v, network).catch(() => []) : [];

  if (!v) {
    const exampleSlug = await liveExample(network).catch(() => null);
    const ex = exampleSlug ? await projectContext(network, exampleSlug).catch(() => null) : null;
    const shown = ex?.kind === "open" ? ex : null;
    const [history, refusals] = shown ? await Promise.all([projectHistory(shown.view), refusalsOf(network, shown.row.slug)]) : [[], []];
    const rules = shown ? rulesOf(shown.view) : [];
    const opened = shown ? (shown.row.openedAt?.getTime() ?? shown.row.createdAt.getTime()) : 0;
    const base = shown ? `/${network}/${shown.row.slug}` : "";
    const people = shown ? peopleOf(shown.view, base) : [];
    return (
      <main className="mx-auto w-full max-w-[1264px] flex-1 px-4 pb-24 pt-14 sm:px-8 md:pt-24">
        <h1 className="t-display max-w-[13em] text-balance">
          Your project&apos;s money, <span className="text-ink-2">under rules no one can break.</span>
        </h1>
        <p className="t-body mt-6 max-w-[34em] text-ink-2">The chain checks every payment against your rules, and anyone can see the proof.</p>
        <div className="mt-10 flex flex-wrap items-center gap-3">
          <SignInButton label="Connect a wallet" />
          {shown && (
            <LinkButton href="#example" variant="quiet">
              See a live account
            </LinkButton>
          )}
        </div>
        <p className="mt-4 text-[13px] text-ink-3">
          On {NETWORK[network].label}: {NETWORK[network].test ? "test money, real rules." : "real money, beta and unaudited: use small amounts."}
        </p>
        {shown && (
          <section id="example" className="mt-20 scroll-mt-24" aria-labelledby="live">
            <div className="mb-3 flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
              <div className="min-w-0">
                <Label>A live account on {NETWORK[network].label}</Label>
                <h2 id="live" className="t-headline mt-2 flex min-w-0 items-center gap-3">
                  <ProjectMark name={shown.row.name} color={shown.row.color} size={30} />
                  <span className="min-w-0">
                    {shown.row.name}. <span className="text-ink-2">{refusals.length ? `${rules.length}\u00a0promises held; ${refusals.length}\u00a0refused.` : `${rules.length}\u00a0promises, all kept.`}</span>
                  </span>
                </h2>
              </div>
              <Link href={`${base}/proof`} className="mb-1 flex shrink-0 items-center gap-1 text-[13.5px] text-blue hover:underline">
                Check its proof <ArrowRight className="size-3.5" />
              </Link>
            </div>
            <div className="divide-y divide-hairline rounded-lg bg-raised px-5 sm:px-6">
              {rules.slice(0, 4).map((r) => (
                <PromiseRow
                  key={r.id}
                  text={<Named text={r.text} people={people} />}
                  now={r.now}
                  slots={slotsFor(r.kind, opened, history, refusals)}
                  verifyHref={`${base}/proof#${r.id}`}
                  compact
                />
              ))}
            </div>
            {rules.length > 4 && (
              <Link href={base} className="mt-3 inline-flex items-center gap-1 text-[13.5px] text-blue hover:underline">
                See all {rules.length} on {shown.row.name} <ArrowRight className="size-3.5" />
              </Link>
            )}
          </section>
        )}
      </main>
    );
  }

  const resumable = drafts.filter((d) => d.state === "deploying" || d.state === "lapsed");
  const draftSlugs = new Set(drafts.map((d) => (d.draft as Draft).slug));
  const listed = mine.filter((p) => !(p.state === "opening" && draftSlugs.has(p.slug)));
  const [cards, price] = await Promise.all([accountCards(network, listed, v.keyHash).catch(() => listed.map(blankCard)), adaPrice(network).catch(() => null)]);
  const adaUsd = price?.adaUsd ?? null;
  const waiting = needs.length + resumable.length;
  const openCount = mine.filter((p) => p.state === "open").length;
  const leadIsOpenings = !needs.length && resumable.length > 0;
  const openingCount = mine.length - openCount;
  const unfinished = drafts.filter((d) => d.state === "draft").length;
  const second = mine.length
    ? `${openCount ? `${openCount}\u00a0${openCount === 1 ? "account" : "accounts"} on ${NETWORK[network].label}` : `None open on ${NETWORK[network].label} yet`}${openingCount && !leadIsOpenings ? `, ${openingCount}\u00a0opening` : ""}.`
    : unfinished
      ? `${unfinished === 1 ? "A draft waits" : `${unfinished}\u00a0drafts wait`} below.`
      : "Open one for your team.";
  const lead =
    needs.length && resumable.length
      ? `${waiting}\u00a0things need you.`
      : needs.length
        ? needs.some((n) => n.step)
          ? `${needs.length}\u00a0${needs.length === 1 ? "thing needs" : "things need"} you.`
          : `${needs.length}\u00a0${needs.every((n) => n.kind === "payment") ? (needs.length === 1 ? "payment needs" : "payments need") : needs.length === 1 ? "thing needs" : "things need"} your signature.`
        : resumable.length
          ? resumable.length === 1
            ? "An opening waits for you."
            : `${resumable.length}\u00a0openings wait for you.`
          : mine.length
            ? "Nothing needs you."
            : "No accounts yet.";

  return (
    <main className="mx-auto w-full max-w-[1264px] flex-1 px-4 pb-24 pt-10 sm:px-8 md:pt-16">
      <h1 className="t-display max-w-[14em] text-balance">
        {lead}{" "}
        <span className="text-ink-2">
          {second}
        </span>
      </h1>

      {needs.length > 0 && (
        <section className="mt-10" aria-labelledby="needs">
          <Label className="text-blue">Needs you · {needs.length}</Label>
          <h2 id="needs" className="sr-only">
            Needs you
          </h2>
          <ul className="mt-3 space-y-3">
            {needs.map((n) => {
              const left = n.validUntil - Date.now();
              const href = n.step?.href ?? `/${network}/sign/${n.id}`;
              return (
                <li key={n.id} className="flex flex-col gap-4 rounded-xl bg-sheet p-5 shadow-[var(--shadow-float)] sm:flex-row sm:items-center sm:gap-6 sm:p-6">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-[12.5px] text-ink-2">
                      <ProjectMark name={n.projectName} color={n.projectColor} size={16} />
                      <Link href={`/${network}/${n.project}/${n.place}`} className="hover:text-ink hover:underline">
                        {n.projectName} · {PLACE_LABEL[n.place]}
                      </Link>
                      {n.kind !== "payment" && <span className="font-mono text-[11px] text-ink-3">{itemTitle(n.kind, n.number, n.detail)}</span>}
                      {n.step ? <Chip tone="accent">Notice over</Chip> : <Chip tone="waiting">{left > 0 ? `Closes in ${duration(left)}` : "Closing"}</Chip>}
                    </div>
                    <Link href={href} className="mt-2.5 block text-[18px] leading-6 tracking-[-0.015em] text-ink hover:underline">
                      {n.kind === "payment" ? `Pay ${n.payouts.map((p) => `${p.label}\u00a0${money(p.unit, p.amount).text}`).join(", ")}` : (vestingWords(n.kind, n.detail) ?? n.reason)}
                    </Link>
                    <p className="mt-1 text-[13.5px] leading-5 text-ink-2">
                      {[n.kind === "payment" || (vestingWords(n.kind, n.detail) && n.reason !== vestingWords(n.kind, n.detail)) ? n.reason : null, ...n.caps.map((c) => `Inside the ${moneyShort(c.unit, c.cap).text} limit, ${moneyShort(c.unit, c.leftAfter).text} left after this.`)].filter(Boolean).join(" · ")}
                    </p>
                    {!n.step && <div className="mt-3.5 flex flex-wrap items-center gap-x-3 gap-y-2">
                      <SignatureDots have={n.signed} need={n.needed} of={n.needed} />
                      {n.signedBy.length > 0 && (
                        <span className="flex -space-x-1" aria-hidden>
                          {n.signedBy.map((s) => (
                            <Identicon key={s.seed} seed={s.seed} size={16} />
                          ))}
                        </span>
                      )}
                      <span className="font-mono text-[11.5px] text-ink-3">
                        {n.signed} of {n.needed}
                        {n.signedBy.length ? ` · ${n.signedBy.map((s) => s.label).join(", ")} signed` : " signed"}
                      </span>
                    </div>}
                  </div>
                  <LinkButton href={href} className="shrink-0 max-sm:w-full">
                    {n.step?.button ?? "Review and sign"}
                  </LinkButton>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {drafts.length > 0 && (
        <section className="mt-12" aria-labelledby="drafts">
          <Label>Not finished</Label>
          <h2 id="drafts" className="sr-only">
            Drafts
          </h2>
          <ul className="mt-3 divide-y divide-hairline rounded-lg bg-raised px-5">
            {drafts.map((d) => {
              const draft = d.draft as Draft;
              const steps = (d.steps as { landedAt: number | null }[] | null) ?? [];
              const landed = steps.filter((s) => s.landedAt).length;
              return (
                <li key={d.id} className="flex flex-col gap-2 py-3.5 sm:flex-row sm:items-center sm:gap-3">
                  <span className="flex min-w-0 flex-1 items-center gap-3">
                    <ProjectMark name={draft.name || "?"} color={draft.color} size={22} />
                    <span className="min-w-0 truncate text-[14px] text-ink">{draft.name || "Untitled account"}</span>
                  </span>
                  <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 max-sm:pl-[34px]">
                    <Chip tone={d.state === "lapsed" ? "refused" : "waiting"}>
                      {d.state === "draft" ? "Draft" : d.state === "lapsed" ? "Expired" : `${landed} of ${steps.length} on chain`}
                    </Chip>
                    <Link href={`/${network}/new?d=${d.id}`} className="whitespace-nowrap text-[13.5px] text-blue hover:underline">
                      {d.state === "draft" ? "Carry on" : `Resume from step ${landed + 1}`}
                    </Link>
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section className="mt-14" aria-labelledby="accounts">
        <div className="mb-5 flex items-end justify-between gap-4">
          <h2 id="accounts" className="t-headline">
            Your accounts.
          </h2>
          {mine.length > 0 && (
            <Link href={`/${network}/new`} className="mb-1 text-[13.5px] text-blue hover:underline">
              New account
            </Link>
          )}
        </div>
        {mine.length === 0 ? (
          <div className="rounded-lg bg-raised p-6">
            <p className="max-w-[40em] text-[14px] leading-[21px] text-ink-2">Open one now: about ten minutes and six signatures from your wallet.</p>
            <div className="mt-5">
              <LinkButton href={`/${network}/new`}>New account</LinkButton>
            </div>
            {examples.length > 0 && (
              <div className="mt-6 border-t border-hairline pt-5">
                <div className="text-[13px] text-ink-2">Or look at a live account:</div>
                <div className="mt-3 flex flex-wrap gap-2">
                  {examples.map((e) => (
                    <Link key={e.slug} href={`/${network}/${e.slug}`} className="inline-flex items-center gap-2 rounded-md border border-hairline bg-sheet px-3 py-2 text-[13.5px] text-ink hover:bg-paper">
                      <ProjectMark name={e.name} color={e.color} size={18} /> {e.name}
                    </Link>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : (
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {cards.map((c) => (
              <li key={c.slug}>
                <AccountCardView c={c} network={network} adaUsd={adaUsd} />
              </li>
            ))}
          </ul>
        )}
      </section>

      {network === "preprod" && <TestFunds network={network} initial={await dripState(network, v.keyHash).catch(() => ({ kind: "off" as const }))} className="mt-12" />}
    </main>
  );
}

const TEMPLATE: Record<string, string> = { team: "Team payroll", company: "Company", community: "Community", blank: "Own rules" };
const ROLE: Record<string, string> = { signer: "Signer", overseer: "Overseer", holder: "Card holder", payee: "Payee" };

function blankCard(p: AccountCard | Parameters<typeof accountCards>[1][number]): AccountCard {
  return { lovelace: null, spent: null, cap: null, resetsAt: null, threshold: null, members: null, paused: false, toSign: 0, waiting: 0, cardCount: 0, change: null, ...p };
}

function AccountCardView({ c, network, adaUsd }: { c: AccountCard; network: Network; adaUsd: number | null }) {
  const who = [TEMPLATE[c.template] ?? "Account", c.threshold && c.members ? `${c.threshold} of ${c.members}` : null, c.role ? ROLE[c.role] : null].filter(Boolean).join(" · ");
  const cap = c.cap ? BigInt(c.cap) : null;
  const spent = c.spent ? BigInt(c.spent) : 0n;
  const status: { tone: "kept" | "waiting" | "refused" | undefined; text: string } =
    c.state === "opening"
      ? { tone: "waiting", text: "Opening" }
      : c.toSign
        ? { tone: "waiting", text: `${c.toSign} to sign` }
        : c.paused
          ? { tone: "refused", text: "Paused" }
          : c.lovelace === null
            ? { tone: undefined, text: "Couldn't read it" }
            : c.change?.yours
              ? { tone: "waiting", text: c.change.step === "swap" ? "1 to swap" : "1 to apply" }
              : c.change
                ? { tone: undefined, text: c.change.step === "notice" ? "Change in its notice" : c.change.step === "swap" ? "Rules to swap" : "Change waits on an overseer" }
                : c.waiting
                  ? { tone: undefined, text: `${c.waiting} waiting on others` }
                  : { tone: "kept", text: "All clear" };
  return (
    <Link href={`/${network}/${c.slug}`} className="group flex h-full flex-col rounded-lg bg-raised p-5 transition-colors duration-200 hover:bg-sheet">
      <div className="flex items-center gap-3">
        <ProjectMark name={c.name} color={c.color} size={32} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[16px] tracking-[-0.01em] text-ink">{c.name}</div>
          <div className="truncate text-[12.5px] text-ink-3">{who}</div>
        </div>
        <ArrowRight className="size-4 shrink-0 text-ink-3 transition-transform duration-200 group-hover:translate-x-0.5" />
      </div>
      {c.lovelace !== null ? (
        <>
          <div className="mt-6 flex items-baseline justify-between gap-3">
            <span className="t-amount text-[22px] tracking-[-0.02em] text-ink">{moneyShort("lovelace", c.lovelace).text}</span>
            <span className="t-amount shrink-0 text-[12px] text-ink-3">{usd("lovelace", c.lovelace, adaUsd) ?? ""}</span>
          </div>
          {cap !== null ? (
            <>
              <DotMeter
                value={Number(spent > cap ? cap : spent)}
                total={Number(cap) || 1}
                segments={30}
                className="mt-4"
                label={`${moneyShort("lovelace", spent).text} of ${moneyShort("lovelace", cap).text} this period`}
              />
              <div className="mt-2 font-mono text-[11px] text-ink-3">
                {moneyShort("lovelace", spent).text} of {moneyShort("lovelace", cap).value} this period
              </div>
            </>
          ) : (
            <div className="mt-4 font-mono text-[11px] text-ink-3">No limit on ada</div>
          )}
          {c.cardCount > 0 && (
            <div className="mt-1.5 font-mono text-[11px] text-ink-3">
              {c.cardCount} {c.cardCount === 1 ? "card" : "cards"} in use
            </div>
          )}
        </>
      ) : (
        c.purpose && <p className="mt-4 line-clamp-2 text-[13.5px] leading-5 text-ink-2">{c.purpose}</p>
      )}
      <div className="mt-auto pt-4">
        <Chip tone={status.tone}>{status.text}</Chip>
      </div>
    </Link>
  );
}
