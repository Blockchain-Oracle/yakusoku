import Link from "next/link";
import { TabHead } from "@/components/app/account/header";
import { GovernSetup } from "@/components/app/govern/setup";
import { NewProposalButton, StakeBox } from "@/components/app/govern/holders";
import { tokenAmount } from "@/lib/format";
import { ActionBox } from "@/components/yk/action";
import { Chip, Glyph, Label } from "@/components/yk/bits";
import { moment } from "@/lib/format";
import type { Network } from "@/lib/networks";
import { loadProject } from "@/lib/server/accounts";
import { phaseWord } from "@/lib/govern-words";
import { governView, heldOf } from "@/lib/server/govern";
import { listPayments } from "@/lib/server/payments";
import { freshPayments, projectContext } from "@/lib/server/project";

export const metadata = { title: "Govern" };


export default async function GovernPage({ params }: PageProps<"/[network]/[project]/govern">) {
  const { network: n, project } = await params;
  const network = n as Network;
  await freshPayments(network, project);
  const ctx = await projectContext(network, project);
  if (ctx.kind !== "open") return null;
  const { view, role, viewer } = ctx;
  const base = `/${network}/${project}`;
  const [items, { loaded }] = await Promise.all([listPayments(network, project), loadProject(ctx.row)]);
  const g = await governView(network, ctx.row, loaded, view, items);
  const community = g.mode === "community";
  const tok = g.token?.unit ? { unit: g.token.unit, ticker: g.token.ticker, decimals: g.token.decimals } : null;
  const you = viewer?.keyHash ?? null;
  const mine = you ? g.stakes.filter((s) => s.owner === you) : [];
  const held = viewer && g.token?.unit ? await heldOf(network, viewer.address, g.token.unit).catch(() => null) : null;
  const staked = g.stakes.reduce((s, x) => s + BigInt(x.amount), 0n);
  const payees = [...view.payees.map((p) => ({ address: p.address, label: p.label })), ...(g.token?.holders ?? []).map((h) => ({ address: h.address, label: h.label }))].filter(
    (p, i, a) => a.findIndex((x) => x.address === p.address) === i,
  );
  const voteOpen = g.steps.vote === "done";

  return (
    <>
      <TabHead
        ctx={ctx}
        title="Govern."
        line={community ? "The holders vote; the stewards carry out exactly what passed." : "Hand this account to its token holders' vote."}
        action={community && viewer && tok ? <NewProposalButton network={network} slug={project} g={g} account={view.name} balances={view.balances} payees={payees} /> : undefined}
      />
      <main className="mx-auto grid w-full max-w-[1264px] flex-1 grid-cols-1 gap-10 px-4 pb-24 pt-8 sm:px-8 lg:grid-cols-[minmax(0,1fr)_380px] lg:gap-12 lg:pt-10">
        <div className="min-w-0 space-y-12">
          {!community && (
            <section aria-labelledby="setup">
              <Label>
                <span id="setup">Set up · {Object.values(g.steps).filter((s) => s === "done").length} of 4</span>
              </Label>
              <div className="mt-3">
                <GovernSetup
                  network={network}
                  slug={project}
                  g={g}
                  you={you}
                  signer={role === "signer"}
                  overseer={role === "overseer"}
                  members={view.members}
                  threshold={view.threshold}
                  account={view.name}
                />
              </div>
            </section>
          )}

          <section aria-labelledby="proposals">
            <Label>
              <span id="proposals">Proposals · {g.proposals.length}</span>
            </Label>
            {g.proposals.length === 0 ? (
              <div className="mt-3 rounded-[18px] bg-raised p-6">
                <Glyph place="govern" size={22} />
                <p className="mt-3 max-w-[600px] text-pretty text-[15px] leading-[22px] text-ink">
                  {community ? "No proposals open." : "Proposals open once the account runs on its holders' vote."}{" "}
                  <span className="text-ink-2">
                    A holder with enough stake proposes a payment with its outputs sealed; holders back the draft, vote, the votes are counted, and the stewards carry out exactly what passed, in one transaction.
                  </span>
                </p>
              </div>
            ) : (
              <ul className="mt-3 divide-y divide-hairline border-y border-hairline">
                {g.proposals.map((p) => {
                  const ph = phaseWord(p);
                  return (
                    <li key={p.id}>
                      <Link href={`${base}/govern/${p.id}`} className="flex flex-wrap items-center justify-between gap-3 py-4 hover:bg-sunken/50">
                        <div className="min-w-0">
                          <div className="text-[15px] text-ink">{p.title}</div>
                          <div className="mt-0.5 font-mono text-[11.5px] text-ink-3">
                            by {p.by} · {p.pays.map((x) => `${tok && x.unit === tok.unit ? tokenAmount(tok, x.amount) : tokenAmount({ unit: x.unit, ticker: "₳", decimals: 6 }, x.amount)} to ${x.label}`).join(", ")}
                          </div>
                        </div>
                        <Chip tone={ph.tone}>{ph.text}</Chip>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {g.ended.length > 0 && (
            <section aria-labelledby="ended">
              <Label>
                <span id="ended">Ended · {g.ended.length}</span>
              </Label>
              <ul className="mt-3 divide-y divide-hairline border-y border-hairline">
                {g.ended.map((e) => (
                  <li key={e.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-[14px]">
                    <span className="text-ink">{e.title}</span>
                    <span className="text-ink-3">
                      {e.how === "executed" ? "carried out" : "closed, deposit home"} · {moment(e.at)}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {voteOpen && tok && (
            <section aria-labelledby="stakes">
              <Label>
                <span id="stakes">
                  Staked · {tokenAmount(tok, staked)} in {g.stakes.length} stake{g.stakes.length === 1 ? "" : "s"}
                </span>
              </Label>
              {g.stakes.length === 0 ? (
                <p className="mt-3 border-y border-hairline py-5 text-[14px] text-ink-3">Nobody has staked yet.</p>
              ) : (
                <ul className="mt-3 divide-y divide-hairline border-y border-hairline">
                  {g.stakes.map((s) => (
                    <li key={s.ref} className="flex flex-wrap items-center justify-between gap-3 py-3 text-[14px]">
                      <span className={s.owner === you ? "text-blue" : "text-ink"}>
                        {s.ownerLabel}
                        {s.owner === you && " (you)"}
                      </span>
                      <span className="font-mono text-[13px] text-ink-2">
                        {tokenAmount(tok, s.amount)}
                        {s.locks.length > 0 && <span className="ml-2 text-ink-3">· held by {s.locks.length} proposal{s.locks.length === 1 ? "" : "s"}</span>}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          {g.dao && tok && (
            <section aria-labelledby="terms">
              <Label>
                <span id="terms">The vote&apos;s terms</span>
              </Label>
              <dl className="mt-3 divide-y divide-hairline border-y border-hairline text-[14px]">
                {[
                  ["To propose", `${tokenAmount(tok, g.dao.thresholds.create)} staked`],
                  ["To accept a draft", `${tokenAmount(tok, g.dao.thresholds.accept)} behind it`],
                  ["To vote", `${tokenAmount(tok, g.dao.thresholds.vote)} staked`],
                  ["To carry it", `the winner reaches ${tokenAmount(tok, g.dao.thresholds.execute)}`],
                  ["Draft · voting · count", `${g.dao.timings.draft / 60_000} · ${g.dao.timings.voting / 60_000} · ${g.dao.timings.tally / 60_000} minutes`],
                ].map(([k, v]) => (
                  <div key={k} className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-3">
                    <dt className="text-ink-2">{k}</dt>
                    <dd className="text-ink">{v}</dd>
                  </div>
                ))}
              </dl>
            </section>
          )}
        </div>

        <aside className="lg:sticky lg:top-[88px] lg:self-start">
          {voteOpen && tok ? (
            <ActionBox>
              <StakeBox network={network} slug={project} token={tok} mine={mine} now={g.now} held={held} />
            </ActionBox>
          ) : (
            <div className="rounded-[18px] border border-hairline p-5 text-[13.5px] leading-5 text-ink-2">
              Once the vote is open, holders stake {g.token?.ticker ?? "the token"} here to propose and vote.
            </div>
          )}
        </aside>
      </main>
    </>
  );
}
