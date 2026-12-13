import { Left } from "@/components/app/live-time";
import { ArrowLeft, ArrowUpRight, MessagesSquare } from "lucide-react";
import {Suspense} from "react";
import {Discussion} from "@/components/app/govern/discussion";
import { discussionLink } from "@/lib/governance-power";
import {Power} from "@/components/app/govern/power";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Ballot } from "@/components/app/govern/holders";
import { Art } from "@/components/app/art";
import { ActionBox } from "@/components/yk/action";
import { Chip, Identicon, Label, VerifyLink } from "@/components/yk/bits";
import { type Phase, Phases } from "@/components/yk/decision";
import { DotField } from "@/components/yk/dots";
import { decodeAddress, shortAddress } from "@/lib/address";
import { listWords, moment, money, possessive, tokenAmount } from "@/lib/format";
import { phaseWord } from "@/lib/govern-words";
import { explorerTx, type Network } from "@/lib/networks";
import { loadProject } from "@/lib/server/accounts";
import { lastFeeOf } from "@/lib/server/chain-actions";
import { governView, type ProposalView } from "@/lib/server/govern";
import { listPayments } from "@/lib/server/payments";
import { freshPayments, projectContext } from "@/lib/server/project";

export const metadata = { title: "Proposal" };

const ORDER: ProposalView["phase"][] = ["draft", "voting", "closing", "counting", "decided"];

/** The timeline: each step done says when it happened; each to come says until when. */
function phasesOf(p: ProposalView): Phase[] {
  const at = p.phase === "missed" ? 0 : ORDER.indexOf(p.phase);
  const s = (i: number): Phase["state"] =>
    p.phase === "missed" ? (i === 0 ? "done" : "skipped") : i < at ? "done" : i === at ? "now" : "next";
  const passed = p.outcome.carries && p.outcome.winner === 0;
  const when = (done: number | null, end: number, state: Phase["state"]) =>
    state === "done" && done ? moment(done) : state === "done" ? `by ${moment(end)}` : `until ${moment(end)}`;
  const last: Phase = p.ended
    ? p.ended.how === "executed"
      ? {
          label: p.ended.by.length ? `Carried out by ${listWords(p.ended.by, "and")}` : "Carried out by the stewards",
          when: moment(p.ended.at),
          state: "done",
        }
      : { label: "Closed · nothing paid, the deposit went back", when: moment(p.ended.at), state: "done" }
    : p.phase !== "decided"
      ? { label: "Carried out, or closed", state: p.phase === "missed" ? "skipped" : "next" }
      : passed
        ? {
            label: p.execute?.state === "confirmed" ? "Carried out by the stewards" : "Passed · the stewards carry it out",
            state: p.execute?.state === "confirmed" ? "done" : "now",
          }
        : { label: "Not passed · close it to send the deposit home", state: "now" };
  return [
    { label: `Proposed by ${p.by}`, when: moment(p.times.proposed), state: "done" },
    p.phase === "missed"
      ? { label: "Draft closed without enough backing", when: moment(p.bounds.draftEnd), state: "done" }
      : { label: "Backed by holders, then accepted", when: when(p.times.accepted, p.bounds.draftEnd, s(0)), state: s(0) },
    { label: "Voting", when: when(p.times.votingEnded, p.bounds.votingEnd, s(1)), state: s(1) },
    {
      label: "Votes counted",
      when: when(p.times.counted, p.bounds.tallyEnd, at > 3 ? "done" : "next"),
      state: p.phase === "missed" ? "skipped" : at > 3 ? "done" : at === 3 ? "now" : "next",
    },
    last,
  ];
}

export default async function ProposalPage({ params }: PageProps<"/[network]/[project]/govern/[id]">) {
  const { network: n, project, id } = await params;
  const network = n as Network;
  if (!/^[0-9a-f]{8,64}$/.test(id)) notFound();
  await freshPayments(network, project);
  const ctx = await projectContext(network, project);
  if (ctx.kind !== "open") return null;
  const { view, viewer, role } = ctx;
  const base = `/${network}/${project}`;
  const [items, { loaded }] = await Promise.all([listPayments(network, project), loadProject(ctx.row)]);
  const g = await governView(network, ctx.row, loaded, view, items);
  const ended = g.ended.find((x) => x.id === id);
  const p = g.proposals.find((x) => x.id === id) ?? ended?.view ?? null;
  if (!p) {
    // Ended before its page kept a record: say how, and link the transaction.
    const tx = ended ? explorerTx(network, ended.txHash) : null;
    return (
      <main className="product-page">
        <Link href={`${base}/govern`} className="inline-flex items-center gap-1.5 text-[13px] text-ink-2 hover:text-ink">
          <ArrowLeft className="size-3.5" /> {view.name} governance
        </Link>
        <h1 className="t-display-sm mt-6 max-w-[720px] text-balance">
          {ended ? `${ended.title}: ${ended.how === "executed" ? "carried out" : "closed"}.` : "This proposal isn't open."}{" "}
          <span className="text-ink-2">{ended ? `It ended ${moment(ended.at)}.` : "It ended, or never reached the chain."}</span>
        </h1>
        {ended && (
          <p className="mt-4 font-mono text-[12px] text-ink-2">
            {tx ? (
              <a href={tx} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-blue hover:underline">
                Transaction {ended.txHash.slice(0, 8)}…{ended.txHash.slice(-8)} <ArrowUpRight className="size-3.5" />
              </a>
            ) : (
              <Link href={`/${network}/explore/proof?receipt=${ended.txHash}`} className="text-blue hover:underline">
                Transaction {ended.txHash.slice(0, 8)}…{ended.txHash.slice(-8)} · on Proof
              </Link>
            )}
          </p>
        )}
      </main>
    );
  }
  const tok = { unit: g.token?.unit ?? "", ticker: g.token?.ticker ?? "", decimals: g.token?.decimals ?? 0 };
  const amount = (unit: string, q: string) => (unit === tok.unit ? tokenAmount(tok, q) : money(unit, q).text);
  const you = viewer?.keyHash ?? null;
  const mine = you ? g.stakes.filter((s) => (s.delegate ?? s.owner) === you) : [];
  const holderOf = (k: string) => g.token?.holders.find((h) => decodeAddress(h.address)?.paymentHash === k);
  const youLabel = you ? (view.members.find((m) => m.key === you)?.label ?? holderOf(you)?.label ?? null) : null;
  // A person's mark is drawn from their address everywhere; a voter the account doesn't know, from their key.
  const seedOf = (k: string) => view.members.find((m) => m.key === k)?.address ?? holderOf(k)?.address ?? k;
  const ph = phaseWord(p);
  const phases = phasesOf(p);
  const fees = {
    cosign: lastFeeOf(network, "cosign", ""),
    accept: lastFeeOf(network, "accept", ""),
    vote: lastFeeOf(network, "vote", ""),
    "end-voting": lastFeeOf(network, "end-voting", ""),
    tally: lastFeeOf(network, "tally", ""),
    close: lastFeeOf(network, "close", ""),
  };
  const proofHref = p.ended ? "/" + network + "/explore/proof?receipt=" + p.ended.txHash : base + "/proof";
  const summary = listWords(
    p.pays.map((x) => amount(x.unit, x.amount) + " to " + x.label),
    "and",
  );
  const counting = p.phase === "counting" || p.phase === "decided" || !!p.ended;
  const votesFor = (side: number, total: string) =>
    BigInt(total) + (counting ? 0n : p.uncounted.filter((v) => v.option === side).reduce((sum, v) => sum + BigInt(v.stake), 0n));
  const yes = votesFor(0, p.counted.yes);
  const no = votesFor(1, p.counted.no);
  const threshold = BigInt(p.thresholds.execute);
  const scale = [yes + no, threshold, 1n].reduce((a, b) => (a > b ? a : b));
  const percent = (x: bigint) => Number((x * 1000000n) / scale) / 10000;
  // Voters: yes first, then no, one square each; yours in blue.
  const voters = [...p.voters].sort((a, b) => a.option - b.option || Number(BigInt(b.stake) - BigInt(a.stake)));
  const yesCount = voters.filter((v) => v.option === 0).length;
  const yourAt = you ? voters.findIndex((v) => v.owner === you) : -1;
  const counted = voters.filter((v) => v.counted).length;
  const before = p.phase === "draft";
  const votesHeading =
    voters.length === 0
      ? before
        ? "Voting has yet to open"
        : p.ended || p.phase === "missed"
          ? "No recorded votes"
          : "No votes yet"
      : p.phase === "voting" || p.phase === "closing"
        ? `${voters.length} vote${voters.length === 1 ? "" : "s"} cast`
        : p.phase === "counting"
          ? `${voters.length} vote${voters.length === 1 ? "" : "s"} · ${counted} counted`
          : `${voters.length} holder${voters.length === 1 ? "" : "s"} voted`;
  const votesSub =
    p.phase === "voting" || p.phase === "closing"
      ? "They are counted after voting ends, each weighed by the stake behind it."
      : p.phase === "counting"
        ? "Each vote counts by the stake behind it, once someone counts it."
        : before
          ? "Voting opens once the draft is accepted."
          : p.phase === "missed"
            ? "The draft closed before voting opened."
            : "Each counted vote is weighted by stake.";
  const talk = p.link ? discussionLink(p.link) : null;
  return (
    <main className="product-page proposal-page">
      <nav className="browse-line mb-6" aria-label="Proposal navigation">
        <Link href={base + "/govern"} className="back-link">
          <ArrowLeft size={15} />
          {view.name} governance
        </Link>
        <Link href={"/" + network + "/explore/governance?view=projects"} className="back-link">
          All proposals <ArrowUpRight size={15} />
        </Link>
      </nav>
      <header className="decision-hero">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Label>{view.name} · Proposal</Label>
            <Chip tone={ph.tone}>{ph.text}</Chip>
            {!p.ended && (p.phase==="voting" || p.phase==="draft" || p.phase==="counting") && (
              <span className="chain-time" data-live="true">
              {p.phase==="voting"?"Voting":p.phase==="draft"?"Backing":"Counting"} closes in{" "}
              <Left to={p.phase==="voting"?p.bounds.votingEnd:p.phase==="draft"?p.bounds.draftEnd:p.bounds.tallyEnd} done="a moment" />
              </span>
            )}
          </div>
          <h1>{p.title}</h1>
          <p>
            {p.ended?.how === "closed" ? "Proposed payment" : p.ended?.how === "executed" ? "Paid" : "One payment of"} {summary}
          </p>
          <small>
            Proposed by {p.by} · {moment(p.times.proposed)}
            {network==="preprod" && ((ctx.row.setup as {purpose?:string})?.purpose??"").startsWith("Preprod demonstration") && <span className="block mt-1">Demo proposal with test wallets</span>}
          </small>
          {talk && (
            <nav className="chain-links" aria-label="Proposal discussion">
              <a href="#discussion">
                <MessagesSquare size={14} /> Discussion
              </a>
              <a href={talk} target="_blank" rel="noopener noreferrer">
                Open on {new URL(talk).hostname} <ArrowUpRight size={13} />
              </a>
            </nav>
          )}
        </div>
        <Art name="vote" />
      </header>
      <div className="proposal-layout">
        <div className="proposal-steps">
          <Power {...{g,base,you}} proposal={p}/>
          <ActionBox className="proposal-action">
            <Ballot
              network={network}
              slug={project}
              p={p}
              token={tok}
              you={you}
              youLabel={youLabel}
              signer={role === "signer"}
              mine={mine}
              members={view.members.map((m) => ({ key: m.key, label: m.label, address: m.address }))}
              threshold={view.threshold}
              account={view.name}
              circulating={g.circulating}
              fees={fees}
              governHref={`${base}/govern?proposal=${p.id}#positions`}
              now={g.now}
            />
          </ActionBox>
          <section aria-labelledby="stands" className="ledger-box">
            <h2 id="stands">Timeline</h2>
            <Phases phases={phases} className="mt-5" />
            <VerifyLink href={proofHref} className="mt-4">
              {p.ended ? "Verify transaction" : "Account proof"}
            </VerifyLink>
          </section>
        </div>
        <div className="proposal-content">
          {p.body&&<section className="ledger-box"><h2>Proposal details</h2><p className="whitespace-pre-wrap break-words mt-3">{p.body}</p>
           <small>Provided by the proposer. The payment below shows what this vote authorizes.</small></section>}
          {p.link&&<Suspense fallback={<section id="discussion" className="ledger-box" role="status">Loading forum discussion…</section>}><Discussion input={p.link} {...{network,project}} proposal={p.id} signedIn={!!viewer}/></Suspense>}
          {!before && p.phase !== "missed" && (
            <section className="ledger-box">
              <div className="browse-line">
                <h2>{p.ended || p.phase === "decided" ? "Vote result" : "Where the vote stands"}</h2>
                <strong>
                  {tokenAmount(tok, yes + no)} {counting ? "counted" : "cast"}
                </strong>
              </div>
              <div className="proposal-meter" aria-hidden="true">
                <div
                  style={{
                    background:
                      "linear-gradient(to right,#3668e8 " +
                      percent(yes) +
                      "%, #3b403e " +
                      percent(yes) +
                      "% " +
                      percent(yes + no) +
                      "%,var(--sunken) " +
                      percent(yes + no) +
                      "%)",
                  }}
                />
                <b style={{ left: percent(threshold) + "%" }} />
              </div>
              <div className="browse-line proposal-legend">
                <span>Yes · {tokenAmount(tok, yes)}</span>
                <span>No · {tokenAmount(tok, no)}</span>
                <span>Required yes · {tokenAmount(tok, threshold)}</span>
              </div>
              <p>
                Yes must reach {tokenAmount(tok, threshold)} and outweigh No.{" "}{threshold > yes + no ? "The bar shows progress toward the required weight." : "The bar shows the split by voting weight."}
                {counting && p.uncounted.length > 0 && " Uncounted votes are excluded."}
              </p>
            </section>
          )}
          <section className="ledger-box" aria-labelledby="does">
            <h2 id="does" className="border-b border-hairline pb-3 text-[21px] tracking-[-0.02em]">
              Payment terms
            </h2>
            <ol className="mt-1 divide-y divide-hairline">
              {[
                ...p.pays.map((x) => [
                  "Pays",
                  <>
                    {amount(x.unit, x.amount)} to{" "}
                    {x.label === shortAddress(x.address) ? (
                      <span className="font-mono text-[13px]">{x.label}</span>
                    ) : (
                      <>
                        {x.label} (<span className="font-mono text-[13px]">{shortAddress(x.address)}</span>)
                      </>
                    )}
                    , only that address.
                  </>,
                ]),
                ["From", `${possessive(view.name)} wallet, in one transaction that also ends this proposal.`],
                ["Fixed", "Stewards can only execute the payment that holders approved."],
                ["Deposit", `${money("lovelace", p.deposit).text} · back to ${p.refundLabel} when it ends, either way.`],
              ].map(([k, v], i) => (
                <li key={`${String(k)}${i}`} className="grid grid-cols-[60px_minmax(0,1fr)] gap-3 py-3.5 text-[14.5px] leading-[21px]">
                  <span className="pt-[3px] font-mono text-[11px] uppercase tracking-[0.06em] text-ink-3">{k}</span>
                  <span className="text-ink">{v}</span>
                </li>
              ))}
            </ol>
          </section>

          <section className="ledger-box" aria-labelledby="votes">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <h2 id="votes" className="text-[21px] tracking-[-0.02em]">
                {votesHeading}
              </h2>
              {voters.length > 0 && <span className="font-mono text-[11px] text-ink-3">one square per vote</span>}
            </div>
            <p className="mt-1 text-[13.5px] leading-5 text-ink-2">{votesSub}</p>
            {voters.length > 0 && (
              <>
                <div className="mt-4 overflow-x-auto rounded-lg bg-raised p-5">
                  <DotField
                    total={voters.length}
                    filled={yesCount}
                    cols={Math.max(12, Math.min(48, voters.length))}
                    dot={9}
                    gap={3}
                    yours={yourAt >= 0 ? yourAt : undefined}
                    hollowEmpty
                    label={`${yesCount} yes, ${voters.length - yesCount} no`}
                  />
                  <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px] text-ink-3">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="size-[8px] rounded-[1.5px] bg-dot" /> Yes · {yesCount}
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="size-[8px] rounded-[1.5px] border border-ink-faint" /> No · {voters.length - yesCount}
                    </span>
                    {yourAt >= 0 && (
                      <span className="inline-flex items-center gap-1.5">
                        <span className="size-[8px] rounded-[1.5px] bg-blue" /> You
                      </span>
                    )}
                  </div>
                </div>
                <ul className="mt-4 divide-y divide-hairline border-y border-hairline">
                  {voters.map((v, i) => (
                    <li
                      key={`${v.owner}${i}`}
                      className="grid grid-cols-[16px_minmax(0,1fr)_auto_auto] items-center gap-3 py-3 text-[14px]"
                    >
                      <Identicon seed={seedOf(v.owner)} size={16} you={v.owner === you} />
                      <span className="min-w-0">
                        <span className={v.owner === you ? "text-blue" : "text-ink"}>
                          {v.label}
                          {v.owner === you && " (you)"}
                        </span>
                        <span className="block font-mono text-[11px] text-ink-3">
                          {v.counted ? "counted" : p.phase === "counting" ? "awaiting count" : "cast"}
                          {v.ref && <Link href={explorerTx(network,v.ref.split("#")[0]!) ?? proofHref} className="ml-2 text-blue" aria-label={"Vote receipt for " + v.label}>Receipt ↗</Link>}
                        </span>
                      </span>
                      <span className={v.option === 0 ? "w-8 text-ink" : "w-8 text-ink-3"}>{v.option === 0 ? "Yes" : "No"}</span>
                      <span className="text-right font-mono text-[12.5px] text-ink-2">{tokenAmount(tok, v.stake)}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>

          <details className="ledger-box">
            <summary className="cursor-pointer font-medium">Proposal data and votes</summary>
            {p.record && <Link href={explorerTx(network,p.record.reference.split("#")[0]!) ?? proofHref} className="back-link mt-3">Verify proposal on chain ↗</Link>}
            <pre className="mt-4 max-h-[520px] overflow-auto whitespace-pre-wrap break-all text-xs">{JSON.stringify({
              id:p.id,chainRecord:p.record,title:p.title,body:p.body,proposer:p.by,discussion:p.link,phase:p.phase,dates:p.times,
              deadlines:p.bounds,payments:p.pays,thresholds:p.thresholds,votes:p.voters,counted:p.counted,
              outcome:p.ended||p.phase==="decided"?p.outcome:null,execution:p.ended
            },null,2)}</pre>
          </details>
        </div>
      </div>
    </main>
  );
}
