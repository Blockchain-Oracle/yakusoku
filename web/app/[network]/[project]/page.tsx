import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { CheckBox } from "@/components/app/account/check-box";
import { CoverLayout } from "@/components/app/account/cover-layout";
import { DepositBox } from "@/components/app/account/deposit-box";
import { Money } from "@/components/app/account/money";
import { ActivityList } from "@/components/app/account/activity-list";
import { LinkButton } from "@/components/app/ctas";
import { ProjectMark } from "@/components/app/shell";
import { ActionBox } from "@/components/yk/action";
import { Chip, Label } from "@/components/yk/bits";
import { SignatureDots } from "@/components/yk/decision";
import { Named, peopleOf } from "@/components/yk/named";
import { PromiseRow } from "@/components/yk/promise-row";
import { balanceSeries } from "@/lib/balance";
import { day, duration, listWords, money, moneyShort } from "@/lib/format";
import { NETWORK, type Network } from "@/lib/networks";
import { headline, rulesOf } from "@/lib/rules";
import { needsYou } from "@/lib/server/home";
import { itemTitle } from "@/lib/item-words";
import { adaPrice } from "@/lib/server/prices";
import { projectContext, projectHistory, refusalsOf, slotsFor } from "@/lib/server/project";

export default async function Overview({ params }: PageProps<"/[network]/[project]">) {
  const { network: n, project } = await params;
  const network = n as Network;
  const ctx = await projectContext(network, project);
  if (ctx.kind === "missing") return null;
  const base = `/${network}/${project}`;

  if (ctx.kind === "opening") {
    return (
      <main className="mx-auto w-full max-w-[720px] flex-1 px-4 pb-24 pt-16 sm:px-8">
        <h1 className="t-display-md text-balance">
          {ctx.row.name} is being opened. <span className="text-ink-2">Its rules apply once the last of its transactions is on chain.</span>
        </h1>
        {ctx.viewer && ctx.viewer.keyHash === ctx.row.leadKey && (
          <LinkButton href={`/${network}/home`} className="mt-8">
            Carry on from Home
          </LinkButton>
        )}
      </main>
    );
  }
  if (ctx.kind === "error") {
    return (
      <main className="mx-auto w-full max-w-[720px] flex-1 px-4 pb-24 pt-16 sm:px-8">
        <h1 className="t-display-sm text-balance">
          Couldn&apos;t read {ctx.row.name} from {NETWORK[network].label}. <span className="text-ink-2">The chain provider didn&apos;t answer; this page tries again with the next block.</span>
        </h1>
        <p className="mt-6 font-mono text-[12px] text-ink-3">{ctx.message.slice(0, 200)}</p>
      </main>
    );
  }

  const { view, role, viewer } = ctx;
  const [price, history, refusals] = await Promise.all([adaPrice(network).catch(() => null), projectHistory(view), refusalsOf(network, project)]);
  const adaUsd = price?.adaUsd ?? null;
  const rules = rulesOf(view);
  const words = headline(view);
  const opened = ctx.row.openedAt?.getTime() ?? ctx.row.createdAt.getTime();
  const units = ["lovelace", ...view.deposits.flatMap((d) => d.names.map((nm) => d.policy + nm))];
  const ada = BigInt(view.balances.find((b) => b.unit === "lovelace")?.quantity ?? "0");
  // The wallet's opening deposit is all it holds until someone adds money.
  const empty = !history.some((h) => h.kind === "deposit" || h.kind === "payment") && view.balances.every((b) => b.unit === "lovelace") && ada <= 25_000_000n;
  const mine = viewer && (role === "signer" || role === "overseer") ? (await needsYou(network, viewer.keyHash)).filter((x) => x.project === project) : [];
  const people = peopleOf(view, base);
  const purpose = (ctx.row.setup as { purpose?: string } | null)?.purpose;
  const balances = Object.fromEntries(view.balances.map((b) => [b.unit, b.quantity]));
  const paidTo: Record<string, { unit: string; quantity: string }[]> = {};
  for (const h of history) for (const p of h.paid) (paidTo[p.address] ??= []).push({ unit: p.unit, quantity: p.quantity });

  return (
    <CoverLayout
      hang={empty}
      head={
        <>
          <div className="flex flex-wrap items-center gap-3">
            <ProjectMark name={view.name} color={view.color} size={44} />
            <div className="min-w-0 text-[19px] leading-6 tracking-[-0.02em] text-ink">{view.name}</div>
            <div className="flex flex-wrap gap-1.5 sm:ml-4">
              <Chip pill>
                {NETWORK[network].label}
              </Chip>
              <Chip>
                {view.threshold} of {view.members.length} sign
              </Chip>
              <Chip>Since {day(opened)}</Chip>
              {view.paused && <Chip tone="waiting">Paused</Chip>}
            </div>
          </div>
          <h1 className="t-display-md mt-8 max-w-[15em] text-balance sm:mt-12">
            {empty ? `${view.name} has only its opening deposit.` : <Named text={words.sentence} people={people} />}{" "}
            <span className="text-ink-2">{empty ? "Add money, then pay the people it lists." : <Named text={words.consequence} people={people} />}</span>
          </h1>
        </>
      }
      lead={purpose ? <p className="max-w-[36em] text-pretty text-[15px] leading-[22px] text-ink-2">{purpose}</p> : undefined}
      box={
        <ActionBox>
          {empty ? (
            <>
              <DepositBox
                network={network}
                slug={project}
                name={view.name}
                units={units}
                adaUsd={adaUsd}
                balances={balances}
                kicker="Step 1 of 2 · Add money"
                waiting={`Waiting for the first deposit · it holds only its ${moneyShort("lovelace", ada).text} opening deposit`}
                qr="row"
              />
              {role === "signer" && (
                <p className="mt-4 text-pretty text-[13px] leading-[19px] text-ink-2">
                  Step 2:{" "}
                  <Link href={`${base}/pay?new=1`} className="text-blue hover:underline">
                    draft its first payment
                  </Link>{" "}
                  once money is in.
                </p>
              )}
            </>
          ) : role === "signer" || role === "overseer" ? (
            <NeedsYouBox base={base} network={network} role={role} needs={mine} community={view.mode === "community"} />
          ) : (
            <CheckBox name={view.name} payees={view.payees} paidTo={paidTo} depositHref={`${base}/deposit`} />
          )}
        </ActionBox>
      }
      aside={<Money view={view} adaUsd={adaUsd} base={base} history={history} chart={{ series: balanceSeries(view.balances, history, opened), opened }} />}
    >
      <div className="space-y-14">
        <section aria-labelledby="promises">
          <div className="mb-3 flex items-end justify-between gap-4">
            <div>
              <Label>Promises</Label>
              <h2 id="promises" className="t-headline mt-2">
                {rules.length} promises.{" "}
                <span className="whitespace-nowrap text-ink-2">
                  {refusals.length ? `All held; ${refusals.length} ${refusals.length === 1 ? "attempt" : "attempts"} refused.` : "All kept."}
                </span>
              </h2>
            </div>
            <Link href={`${base}/proof`} className="mb-1 flex shrink-0 items-center gap-1 text-[13.5px] text-blue hover:underline">
              {rules.length > 4 ? `All ${rules.length} on Proof` : "All proof"} <ArrowRight className="size-3.5" />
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
        </section>

        <section aria-labelledby="latest">
          <div className="mb-4 flex items-end justify-between">
            <div>
              <Label>Activity</Label>
              <h2 id="latest" className="t-headline mt-2">
                Latest.
              </h2>
            </div>
            <Link href={`${base}/activity`} className="mb-1 text-[13.5px] text-blue hover:underline">
              All activity
            </Link>
          </div>
          <ActivityList items={history.slice(0, 6)} network={network} view={view} />
        </section>
      </div>
    </CoverLayout>
  );
}

function NeedsYouBox({
  base,
  network,
  role,
  needs,
  community,
}: {
  base: string;
  network: Network;
  role: "signer" | "overseer";
  needs: Awaited<ReturnType<typeof needsYou>>;
  /** On the holders' vote a signer is a steward: money leaves from a passed proposal, never a new payment. */
  community: boolean;
}) {
  const first = needs[0];
  return (
    <>
      <div className="flex items-center justify-between">
        <Label className={needs.length ? "text-blue" : undefined}>{needs.length ? `Needs you · ${needs.length}` : "Nothing needs you"}</Label>
        <Chip>{role}</Chip>
      </div>
      {needs.slice(0, 2).map((n) => (
        <Link key={n.id} href={`/${network}/sign/${n.id}`} className="group mt-4 block rounded-[14px] bg-raised p-4 transition-colors hover:bg-paper">
          <div className="flex items-center gap-2">
            <Chip tone="waiting">{n.validUntil > Date.now() ? `Closes in ${duration(n.validUntil - Date.now())}` : "Closing"}</Chip>
            <span className="font-mono text-[11px] text-ink-3">{itemTitle(n.kind, n.number, n.detail)}</span>
            <ArrowRight className="ml-auto size-3.5 text-ink-3 transition-transform group-hover:translate-x-0.5" />
          </div>
          <div className="mt-2 text-[16px] leading-[22px] tracking-[-0.01em] text-ink">
            Pay {n.payouts.map((p) => `${p.label} ${money(p.unit, p.amount).text}`).join(", ")}
          </div>
          {(n.reason || n.caps.length > 0) && (
            <p className="mt-1 text-[13px] leading-[19px] text-ink-2">
              {[n.reason, ...n.caps.map((c) => `${moneyShort(c.unit, c.leftAfter).text} of the limit left after this.`)].filter(Boolean).join(" · ")}
            </p>
          )}
          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <SignatureDots have={n.signed} need={n.needed} of={n.needed} />
            <span className="text-[13px] text-ink-2">
              {n.signedBy.length ? `${listWords(n.signedBy.map((x) => x.label), "and")} signed · ` : ""}
              <span className="text-blue">waits for you</span>
            </span>
          </div>
        </Link>
      ))}
      {!needs.length && (
        <p className="mt-3 text-[14px] leading-5 text-ink-2">
          Nothing is waiting for your signature.
        </p>
      )}
      <div className="mt-5 grid gap-2 border-t border-hairline pt-4">
        {first && (
          <Link href={`/${network}/sign/${first.id}`} className="inline-flex h-10 items-center justify-center gap-2 rounded-[10px] bg-ink px-3 text-[14px] text-on-primary hover:opacity-85">
            Review and sign{needs.length > 1 ? ` ${itemTitle(first.kind, first.number, first.detail).toLowerCase()}` : ""} <ArrowRight className="size-3.5" />
          </Link>
        )}
        <div className="flex gap-2">
          {role === "signer" && (
            <Link
              href={community ? `${base}/govern` : `${base}/pay?new=1`}
              className={
                first
                  ? "inline-flex h-10 flex-1 items-center justify-center rounded-[10px] border border-hairline bg-raised px-3 text-[14px] text-ink hover:bg-sheet"
                  : "inline-flex h-10 flex-1 items-center justify-center rounded-[10px] bg-ink px-3 text-[14px] text-on-primary hover:opacity-85"
              }
            >
              {community ? "Proposals" : "New payment"}
            </Link>
          )}
          <Link href={`${base}/deposit`} className="inline-flex h-10 flex-1 items-center justify-center rounded-[10px] border border-hairline bg-raised px-3 text-[14px] text-ink hover:bg-sheet">
            Add money
          </Link>
        </div>
      </div>
    </>
  );
}
