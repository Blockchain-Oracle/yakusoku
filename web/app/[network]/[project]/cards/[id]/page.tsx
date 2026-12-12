import { ArrowLeft, ExternalLink } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CardActions } from "@/components/app/cards/card-actions";
import { CardFace } from "@/components/app/cards/card-face";
import { ActionBox } from "@/components/yk/action";
import { Label } from "@/components/yk/bits";
import { shortAddress } from "@/lib/address";
import { listWords, money, moment, shortHash } from "@/lib/format";
import { explorerTx, type Network } from "@/lib/networks";
import { loadProject } from "@/lib/server/accounts";
import { cardRow, cardView } from "@/lib/server/cards";
import { listPayments } from "@/lib/server/payments";
import { freshPayments, projectContext } from "@/lib/server/project";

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

  const facts: [string, string][] = [
    ["Holder", `${c.label} · ${shortAddress(c.holder.address)}`],
    ["Limit", `${money("lovelace", c.cap).text} ${c.periodLabel}`],
    ["Pays", c.payees ? listWords(c.payees.map((p) => p.label), "or") : "anyone"],
    ["Ends", c.until ? moment(c.until) : "never"],
    ["Issued by", c.issuedBy],
    ["Revoked by", "any one of the account's signers"],
  ];

  return (
    <main className="mx-auto w-full max-w-[1100px] flex-1 px-4 pb-28 pt-8 sm:px-8 md:pt-10">
      <Link href={`${base}/cards`} className="inline-flex items-center gap-1.5 text-[13px] text-ink-2 hover:text-ink">
        <ArrowLeft className="size-3.5" /> Cards
      </Link>
      <div className="mt-5 grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_380px] lg:gap-12">
        <div className="min-w-0 space-y-10">
          <h1 className="t-display-sm text-balance">
            {holderIsYou ? "Your card." : `A card for ${c.label}.`}{" "}
            <span className="text-ink-2">
              {c.state === "active" || c.state === "limit"
                ? `${money("lovelace", c.left).text} left ${c.periodLabel === "a day" ? "today" : "this period"}; it resets ${moment(c.resetsAt)}.`
                : c.state === "planned"
                  ? "Being issued: each step is on chain before the next."
                  : c.state === "granting"
                    ? "Issued; it becomes one of the account's payees after the notice."
                    : c.state === "unfunded"
                      ? "Issued and ready; it needs funding before it can spend."
                      : c.state === "revoked"
                        ? "Revoked; everything in it came home."
                        : c.state === "expired"
                          ? "Past its end date; it spends no more."
                          : c.state === "frozen"
                            ? "Frozen by the account; it spends nothing until unfrozen."
                            : "Never issued; nothing moved."}
            </span>
          </h1>
          <div className="max-w-[440px]">
            <CardFace c={c} account={view.name} />
          </div>

          <dl className="divide-y divide-hairline border-y border-hairline text-[14px]">
            {facts.map(([k, v]) => (
              <div key={k} className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-3">
                <dt className="text-ink-2">{k}</dt>
                <dd className="text-right text-ink">{v}</dd>
              </div>
            ))}
          </dl>

          <section aria-labelledby="spent">
            <Label>
              <span id="spent">What it did</span>
            </Label>
            {c.history.length === 0 ? (
              <p className="mt-3 border-y border-hairline py-5 text-[14px] text-ink-3">Nothing yet. Each payment shows here with its transaction.</p>
            ) : (
              <ol className="mt-3 divide-y divide-hairline border-y border-hairline">
                {[...c.history].reverse().map((h) => {
                  const href = explorerTx(network, h.txHash);
                  return (
                    <li key={h.txHash} className="flex flex-wrap items-start justify-between gap-3 py-3 text-[14px]">
                      <div className="min-w-0">
                        <div className="text-ink">
                          {h.kind === "pay" ? `Paid ${listWords(h.payouts.map((p) => label(p.address)), "and")}` : "Revoked; everything came home"}
                        </div>
                        <div className="mt-0.5 font-mono text-[11.5px] text-ink-3">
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
                      {h.kind === "pay" && <span className="font-mono text-[13px] text-ink">{money("lovelace", h.payouts.reduce((s, p) => s + BigInt(p.lovelace), 0n)).text}</span>}
                    </li>
                  );
                })}
              </ol>
            )}
          </section>
          <p className="text-pretty text-[12.5px] leading-[18px] text-ink-3">
            The card is a wallet of its own at {shortAddress(c.address)}, run by the same library as the account&apos;s: its limit, payees and end date are rules the chain checks. See the{" "}
            <Link href={`${base}/proof`} className="text-blue hover:underline">
              Proof page
            </Link>
            .
          </p>
        </div>
        <div className="lg:sticky lg:top-[88px] lg:self-start">
          <ActionBox>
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
            />
          </ActionBox>
        </div>
      </div>
    </main>
  );
}
