import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { LinkButton, SignInButton } from "@/components/app/ctas";
import { ProjectMark } from "@/components/app/shell";
import { Chip, Glyph, Label } from "@/components/yk/bits";
import { SignatureDots } from "@/components/yk/decision";
import { duration, money } from "@/lib/format";
import { NETWORK, type Network } from "@/lib/networks";
import { TestFunds } from "@/components/app/test-funds";
import { viewer } from "@/lib/server/auth";
import { dripState } from "@/lib/server/drip";
import { needsYou, switcherProjects } from "@/lib/server/home";
import { myDrafts } from "@/lib/server/opening";
import type { Draft } from "@/lib/draft";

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
    return (
      <main className="mx-auto w-full max-w-[1264px] flex-1 px-4 pb-24 pt-14 sm:px-8 md:pt-24">
        <h1 className="t-display max-w-[13em] text-balance">
          One account for your team's money. <span className="text-ink-2">Every way it leaves, under rules the chain keeps.</span>
        </h1>
        <p className="t-body mt-6 max-w-[34em] text-ink-2">
          Signers, limits, payees and a notice before any change, checked on chain for every payment. Anyone can read the account's proof; nobody, the team included,
          can move money outside its rules.
        </p>
        <div className="mt-10 flex flex-wrap items-center gap-3">
          <SignInButton label="Connect a wallet" />
          {examples[0] && (
            <LinkButton href={`/${network}/${examples[0].slug}`} variant="quiet">
              See a live account
            </LinkButton>
          )}
        </div>
        <p className="mt-4 text-[13px] text-ink-3">
          On {NETWORK[network].label}: {NETWORK[network].test ? "test money, real rules." : "real money, beta and unaudited: use small amounts."}
        </p>
        <section className="mt-20 grid grid-cols-1 gap-3 md:grid-cols-3" aria-label="What an account does">
          {[
            { place: "pay" as const, title: "Pays only who you list", line: "Payees are written into the account. A payment to anyone else is refused by the chain." },
            { place: "proof" as const, title: "Limits it keeps", line: "A cap each period, more signatures above a tier, an end date. Every payment is checked." },
            { place: "govern" as const, title: "Changes with notice", line: "New signers or terms wait out a notice period everyone can see, before they apply." },
          ].map((c) => (
            <div key={c.title} className="rounded-lg bg-raised p-5">
              <Glyph place={c.place} size={16} />
              <div className="mt-4 text-[17px] leading-6 tracking-[-0.015em] text-ink">{c.title}</div>
              <p className="mt-1.5 text-[13.5px] leading-5 text-ink-2">{c.line}</p>
            </div>
          ))}
        </section>
      </main>
    );
  }

  return (
    <main className="mx-auto w-full max-w-[1264px] flex-1 px-4 pb-24 pt-10 sm:px-8 md:pt-16">
      <h1 className="t-display-md max-w-[16em] text-balance">
        {needs.length ? `${needs.length} ${needs.length === 1 ? "payment needs" : "payments need"} your signature.` : mine.length ? "Nothing needs you." : "No accounts yet."}{" "}
        <span className="text-ink-2">{mine.length ? `${mine.length} ${mine.length === 1 ? "account" : "accounts"} on ${NETWORK[network].label}.` : "Open one for your team: it pays only under rules the chain enforces."}</span>
      </h1>

      {needs.length > 0 && (
        <section className="mt-10" aria-labelledby="needs">
          <Label className="text-blue">Needs you · {needs.length}</Label>
          <h2 id="needs" className="sr-only">
            Needs you
          </h2>
          <ul className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-2">
            {needs.map((n) => (
              <li key={n.id}>
                <Link href={`/${network}/sign/${n.id}`} className="group block rounded-xl bg-sheet p-5 shadow-[var(--shadow-float)] transition-colors hover:bg-raised">
                  <div className="flex items-center gap-2 text-[12.5px] text-ink-2">
                    <Glyph place="pay" size={12} /> {n.projectName} · payment {n.number}
                    <ArrowRight className="ml-auto size-3.5 text-ink-3 transition-transform group-hover:translate-x-0.5" />
                  </div>
                  <div className="mt-2 text-[18px] leading-6 tracking-[-0.015em] text-ink">
                    Pay {n.payouts.map((p) => `${p.label} ${money(p.unit, p.amount).text}`).join(", ")}
                  </div>
                  {n.reason && <p className="mt-1 truncate text-[13.5px] text-ink-2">{n.reason}</p>}
                  <div className="mt-4 flex items-center justify-between gap-3">
                    <SignatureDots have={n.signed} need={n.needed} of={n.needed} />
                    <span className="font-mono text-[11.5px] text-ink-3">
                      {n.signed} of {n.needed} · closes in {duration(n.validUntil - Date.now())}
                    </span>
                  </div>
                </Link>
              </li>
            ))}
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
                <li key={d.id} className="flex flex-wrap items-center gap-3 py-3.5">
                  <ProjectMark name={draft.name || "?"} size={22} />
                  <span className="min-w-0 flex-1 truncate text-[14px] text-ink">{draft.name || "Untitled account"}</span>
                  <Chip tone={d.state === "lapsed" ? "refused" : "waiting"}>
                    {d.state === "draft" ? "Draft" : d.state === "lapsed" ? "Expired" : `${landed} of ${steps.length} on chain`}
                  </Chip>
                  <Link href={`/${network}/new?d=${d.id}`} className="text-[13.5px] text-blue hover:underline">
                    {d.state === "draft" ? "Carry on" : `Resume from step ${landed + 1}`}
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section className="mt-12" aria-labelledby="accounts">
        <div className="flex items-center justify-between gap-4">
          <Label>Your accounts</Label>
          <LinkButton href={`/${network}/new`}>New account</LinkButton>
        </div>
        <h2 id="accounts" className="sr-only">
          Your accounts
        </h2>
        {mine.length === 0 ? (
          <div className="mt-4 rounded-lg bg-raised p-6">
            <p className="max-w-[40em] text-[14px] leading-[21px] text-ink-2">
              Accounts you sign for, oversee or get paid from appear here, with your role in each. Open one now: it takes about ten minutes and six signatures from your wallet.
            </p>
            {examples.length > 0 && (
              <div className="mt-5 flex flex-wrap gap-2">
                {examples.map((e) => (
                  <Link key={e.slug} href={`/${network}/${e.slug}`} className="inline-flex items-center gap-2 rounded-md border border-hairline bg-sheet px-3 py-2 text-[13.5px] text-ink hover:bg-paper">
                    <ProjectMark name={e.name} color={e.color} size={18} /> {e.name}
                  </Link>
                ))}
              </div>
            )}
          </div>
        ) : (
          <ul className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {mine.map((p) => (
              <li key={p.slug}>
                <Link href={`/${network}/${p.slug}`} className="group flex h-full flex-col rounded-lg bg-raised p-5 transition-colors hover:bg-sheet">
                  <div className="flex items-center gap-3">
                    <ProjectMark name={p.name} color={p.color} size={32} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[16px] tracking-[-0.01em] text-ink">{p.name}</div>
                      <div className="font-mono text-[11.5px] text-ink-3">/{p.slug}</div>
                    </div>
                    <Chip>{p.state === "opening" ? "Opening" : p.role}</Chip>
                  </div>
                  {p.purpose && <p className="mt-4 line-clamp-2 text-[13.5px] leading-5 text-ink-2">{p.purpose}</p>}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      {network === "preprod" && <TestFunds network={network} initial={await dripState(network, v.keyHash).catch(() => ({ kind: "off" as const }))} className="mt-12" />}
    </main>
  );
}
