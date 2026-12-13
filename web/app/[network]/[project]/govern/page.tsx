import {CommunitySummary,Power} from "@/components/app/govern/power";
import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { TabHead } from "@/components/app/account/header";
import { Left } from "@/components/app/live-time";
import { GovernSetup } from "@/components/app/govern/setup";
import { NewProposalButton, StakeBox } from "@/components/app/govern/holders";
import { ActionBox } from "@/components/yk/action";
import { SignInButton } from "@/components/app/ctas";
import { Chip, Glyph, Identicon, Label } from "@/components/yk/bits";
import { duration, listWords, moment, money, tokenAmount } from "@/lib/format";
import { cn } from "@/lib/utils";
import { PREPROD_LEAF, type Network } from "@/lib/networks";
import { TestFunds } from "@/components/app/test-funds";
import { loadProject } from "@/lib/server/accounts";
import { lastFeeOf } from "@/lib/server/chain-actions";
import { phaseWord } from "@/lib/govern-words";
import { governView, heldOf, type ProposalView } from "@/lib/server/govern";
import { listPayments } from "@/lib/server/payments";
import { freshPayments, projectContext } from "@/lib/server/project";

export const metadata = { title: "Govern" };


export default async function GovernPage({ params, searchParams }: PageProps<"/[network]/[project]/govern">) {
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
  const target = (await searchParams).proposal;
  const backToVote = g.proposals.find(p=>p.id===target);
  const voteOpen = g.steps.vote === "done";
  const amt = (unit: string, q: string) => (tok && unit === tok.unit ? tokenAmount(tok, q) : money(unit,q).text);
  const paysWords = (pays: ProposalView["pays"]) => pays.map((x) => `${amt(x.unit, x.amount)} to ${x.label}`).join(", ");
  const proposalStake = mine.find((s) => (!s.delegate || s.delegate === you) && BigInt(s.amount) >= BigInt(g.dao?.thresholds.create ?? "0"));
  const toPropose = g.dao ? BigInt(g.dao.thresholds.create) : 0n;
  // The stake box is for holders: someone who holds the token or has staked it.
  const holder = mine.length > 0 || (held !== null && BigInt(held) > 0n);
  // Nothing staked yet, once the vote runs: staking is the one thing to do, so it comes first on phones and is
  // the page's primary. During setup the step still to do leads.
  const stakeFirst = community && voteOpen && holder && mine.length === 0;
  const titles = Object.fromEntries(g.proposals.map((p) => [p.id, p.title]));
  // Each proposal's next step, said on its row.
  const next = (p: ProposalView): { line: string; act: string | null; to: number | null } => {
    const yes = BigInt(p.counted.yes) + p.uncounted.filter((v) => v.option === 0).reduce((s, v) => s + BigInt(v.stake), 0n);
    const tally = tok ? `yes ${tokenAmount(tok, yes)} of ${tokenAmount(tok, p.thresholds.execute)}` : "";
    switch (p.phase) {
      case "draft":
        return { line: tok ? `${tokenAmount(tok, p.cosigned)} behind it of ${tokenAmount(tok, p.thresholds.accept)}` : "", act: BigInt(p.cosigned)>=BigInt(p.thresholds.accept)?"Open voting":"Back it", to: p.bounds.draftEnd };
      case "missed":
        return { line: "not enough backing", act: "Close it", to: null };
      case "voting":
        return { line: tally, act: "Vote", to: p.bounds.votingEnd };
      case "closing":
        return { line: `${p.uncounted.length} vote${p.uncounted.length === 1 ? "" : "s"} cast`, act: "Start the count", to: null };
      case "counting":
        return { line: `${p.uncounted.length} to count`, act: p.uncounted.length > 0 ? "Count votes" : null, to: p.bounds.tallyEnd };
      default: {
        const passed = p.outcome.carries && p.outcome.winner === 0;
        if (!passed) return { line: "nothing paid", act: "Close it", to: null };
        if (p.execute && ["collecting", "ready", "sending"].includes(p.execute.state)) return { line: `stewards signing · ${p.execute.signed} of ${p.execute.signers}`, act: "Open", to: null };
        return { line: tally, act: role === "signer" ? "Carry it out" : null, to: null };
      }
    }
  };

  return (
    <>
      <TabHead
        ctx={ctx}
        title="Governance"
        shellTitled
        line={community ? "The holders vote; the stewards carry out exactly what passed." : "Hand this account to its token holders' vote."}
        action={
          community && viewer && tok ? (
            proposalStake ? (
              <NewProposalButton network={network} slug={project} g={g} account={view.name} balances={view.balances} payees={payees} staked={proposalStake.amount} deposit={g.proposals[0]?.deposit ?? g.ended.find((e) => e.view)?.view?.deposit ?? null} fee={lastFeeOf(network, "propose", "")} />
            ) : (
              // Proposing needs stake: the button waits, and says what to do first.
              <div className="flex flex-col items-start gap-1">
                <button type="button" disabled className="inline-flex min-h-10 cursor-not-allowed items-center rounded-[10px] border border-hairline bg-raised px-4 text-[14px] text-ink-3">
                  New proposal
                </button>
                <span className="text-[12px] text-ink-3">Requires {tokenAmount(tok, toPropose.toString())} in one position you own and control</span>
              </div>
            )
          ) : undefined
        }
      />
      {community&&<div className="desk pt-6"><CommunitySummary {...{view,g,base}}/></div>}
      <main className="desk grid flex-1 grid-cols-1 gap-10 pt-6 lg:grid-cols-[minmax(0,1fr)_380px] lg:gap-12 lg:pt-10">
        {community&&<div className="lg:hidden"><Power {...{g,base,you}}/></div>}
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
                  base={base}
                  fees={{ seed: lastFeeOf(network, "launch-seed", ""), open: lastFeeOf(network, "dao-open", ""), store: lastFeeOf(network, "dao-store", "") }}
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
                  <span className="text-ink-2">A holder proposes a payment, holders vote, and the stewards carry out exactly what passed.</span>
                </p>
              </div>
            ) : (
              <ul className="mt-3 divide-y divide-hairline border-y border-hairline">
                {[...g.proposals].sort((a,b)=>Number(b.phase==="voting")-Number(a.phase==="voting")||a.bounds.votingEnd-b.bounds.votingEnd).map((p) => {
                  const ph = phaseWord(p);
                  const nx = next(p);
                  return (
                    <li key={p.id}>
                      <Link href={`${base}/govern/${p.id}`} className="group grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 py-4 hover:bg-sunken/50">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                            <span className="text-[15px] text-ink">{p.title}</span>
                            <Chip tone={ph.tone}>{ph.text}</Chip>
                          </div>
                          <div className="mt-1 text-[13px] text-ink-2">
                            {paysWords(p.pays)} · by {p.by}
                          </div>
                          <div className="mt-0.5 font-mono text-[11.5px] text-ink-3">
                            {nx.to !== null && (
                              <>
                                <Left to={nx.to} done="closing" refresh={false} /> left
                                {nx.line && " · "}
                              </>
                            )}
                            {nx.line}
                          </div>
                        </div>
                        <span className="inline-flex items-center gap-1 text-[13.5px] text-blue group-hover:underline">
                          {nx.act ?? "Open"} <ChevronRight className="size-4" />
                        </span>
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
                  <li key={e.id}>
                    <Link href={`${base}/govern/${e.id}`} className="group grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 py-3.5 hover:bg-sunken/50">
                      <span className="min-w-0">
                        <span className="block text-[14.5px] text-ink">{e.title}</span>
                        <span className="mt-0.5 block text-[13px] text-ink-2">
                          {e.how === "executed" ? `${e.pays.length ? `${paysWords(e.pays)} · ` : ""}carried out` : "closed · nothing paid, deposit home"} · {moment(e.at)}
                        </span>
                      </span>
                      <ChevronRight className="size-4 text-ink-3 group-hover:text-ink" />
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {voteOpen && tok && (
            <section aria-labelledby="stakes">
              <Label>
                <span id="stakes">
                  {g.stakes.length === 0 ? "Staked" : `Staked · ${tokenAmount(tok, staked)} in ${g.stakes.length} stake${g.stakes.length === 1 ? "" : "s"}`}
                </span>
              </Label>
              {g.stakes.length === 0 ? (
                <p className="mt-3 border-y border-hairline py-5 text-[14px] text-ink-3">Nobody has staked yet.</p>
              ) : (
                <ul className="mt-3 divide-y divide-hairline border-y border-hairline">
                  {[...new Set(g.stakes.map((s) => s.owner))].map((owner) => {
                    const ss = g.stakes.filter((s) => s.owner === owner);
                    const total = ss.reduce((a, s) => a + BigInt(s.amount), 0n);
                    const holding = [...new Set(ss.flatMap((s) => s.locks.map((l) => titles[l.proposal] ?? "a proposal")))];
                    const seed = view.members.find((m) => m.key === owner)?.address ?? g.token?.holders.find((h) => h.label === ss[0]!.ownerLabel)?.address ?? owner;
                    return (
                      <li key={owner} className="grid grid-cols-[16px_minmax(0,1fr)_auto] items-center gap-3 py-3 text-[14px]">
                        <Identicon seed={seed} size={16} you={owner === you} />
                        <span className="min-w-0">
                          <span className={owner === you ? "text-blue" : "text-ink"}>
                            {ss[0]!.ownerLabel}
                            {owner === you && " (you)"}
                          </span>
                          {holding.length > 0 && <span className="block truncate text-[12.5px] text-ink-3">held by {listWords(holding.map((h) => `“${h}”`), "and")}</span>}
                        </span>
                        <span className="text-right font-mono text-[13px] text-ink-2">
                          {tokenAmount(tok, total)}
                          {ss.length > 1 && <span className="block text-[11px] text-ink-3">in {ss.length} stakes</span>}
                        </span>
                      </li>
                    );
                  })}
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
                  ["To co-sign a draft", `${tokenAmount(tok, g.dao.thresholds.cosign)} staked`],
                  ["To accept a draft", `${tokenAmount(tok, g.dao.thresholds.accept)} behind it`],
                  ["To vote", `${tokenAmount(tok, g.dao.thresholds.vote)} staked`],
                  ["To pass", `yes reaches ${tokenAmount(tok, g.dao.thresholds.execute)}`],
                  // In the unit each length reads best in: minutes on a test network, days on a real one.
                  ["Drafting lasts", duration(g.dao.timings.draft)],
                  ["Voting lasts", duration(g.dao.timings.voting)],
                  ["Counting lasts", duration(g.dao.timings.tally)],
                ].map(([k, v]) => (
                  <div key={k} className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-3">
                    <dt className="text-ink-2">{k}</dt>
                    <dd className="font-mono text-[13px] text-ink">{v}</dd>
                  </div>
                ))}
              </dl>
            </section>
          )}
        </div>

        <aside id="positions" className={cn("min-w-0 lg:sticky lg:top-[88px] lg:self-start scroll-mt-24", stakeFirst && !g.proposals.length && "order-first lg:order-last")}>
          {backToVote && <Link className="back-link mb-4" href={base+"/govern/"+backToVote.id}>← Back to {backToVote.title}</Link>}
          {community&&<div className="hidden lg:block mb-5"><Power {...{g,base,you}}/></div>}
          {voteOpen && tok && holder ? (
            <ActionBox>
              <StakeBox network={network} slug={project} token={tok} mine={mine} now={g.now} held={held} titles={titles} toPropose={g.dao?.thresholds.create ?? null} />
            </ActionBox>
          ) : (
            <div className="rounded-[18px] border border-hairline p-5 text-[13.5px] leading-5 text-ink-2">
              {voteOpen
                ? `Holders stake ${g.token?.ticker ?? "the token"} here to propose and vote.${viewer ? held === null ? " Wallet balance unavailable. Reload to check again." : ` Your wallet holds no ${g.token?.ticker ?? "token"}.` : ""}`
                : g.steps.vote === "doing"
                  ? `Once the vote is set up on chain, holders stake ${g.token?.ticker ?? "the token"} here to propose and vote.`
                  : `Once the vote is set up, holders stake ${g.token?.ticker ?? "the token"} here to propose and vote.`}
              {voteOpen && viewer && network==="preprod" && tok?.unit===PREPROD_LEAF && <TestFunds network={network} compact className="mt-4" />}
              {voteOpen && !viewer && <SignInButton className="mt-4" label={`Connect to stake ${g.token?.ticker ?? "the token"}`} />}
            </div>
          )}
        </aside>
      </main>
    </>
  );
}
