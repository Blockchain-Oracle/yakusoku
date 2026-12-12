import { ArrowLeft, ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Ballot } from "@/components/app/govern/holders";
import { ProgramIdentity } from "@/components/app/program-identity";
import { ActionBox } from "@/components/yk/action";
import { Chip, Glyph, Identicon, Label, Tick, VerifyLink } from "@/components/yk/bits";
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
  const s = (i: number): Phase["state"] => (p.phase === "missed" ? (i === 0 ? "done" : "skipped") : i < at ? "done" : i === at ? "now" : "next");
  const passed = p.outcome.carries && p.outcome.winner === 0;
  const when = (done: number | null, end: number, state: Phase["state"]) => (state === "done" && done ? moment(done) : state === "done" ? `by ${moment(end)}` : `until ${moment(end)}`);
  const last: Phase = p.ended
    ? p.ended.how === "executed"
      ? { label: p.ended.by.length ? `Carried out by ${listWords(p.ended.by, "and")}` : "Carried out by the stewards", when: moment(p.ended.at), state: "done" }
      : { label: "Closed · nothing paid, the deposit went back", when: moment(p.ended.at), state: "done" }
    : p.phase !== "decided"
      ? { label: "Carried out, or closed", state: p.phase === "missed" ? "skipped" : "next" }
      : passed
        ? { label: p.execute?.state === "confirmed" ? "Carried out by the stewards" : "Passed · the stewards carry it out", state: p.execute?.state === "confirmed" ? "done" : "now" }
        : { label: "Not passed · close it to send the deposit home", state: "now" };
  return [
    { label: `Proposed by ${p.by}`, when: moment(p.times.proposed), state: "done" },
    p.phase === "missed"
      ? { label: "Draft closed without enough backing", when: moment(p.bounds.draftEnd), state: "done" }
      : { label: "Backed by holders, then accepted", when: when(p.times.accepted, p.bounds.draftEnd, s(0)), state: s(0) },
    { label: "Voting", when: when(p.times.votingEnded, p.bounds.votingEnd, s(1)), state: s(1) },
    { label: "Votes counted", when: when(p.times.counted, p.bounds.tallyEnd, at > 3 ? "done" : "next"), state: p.phase === "missed" ? "skipped" : at > 3 ? "done" : at === 3 ? "now" : "next" },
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
      <main className="mx-auto w-full max-w-[1264px] flex-1 px-4 pb-24 pt-8 sm:px-8 md:pt-10">
        <Link href={`${base}/govern`} className="inline-flex items-center gap-1.5 text-[13px] text-ink-2 hover:text-ink">
          <ArrowLeft className="size-3.5" /> Govern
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
              <Link href={`${base}/proof#payments`} className="text-blue hover:underline">
                Transaction {ended.txHash.slice(0, 8)}…{ended.txHash.slice(-8)} · on Proof
              </Link>
            )}
          </p>
        )}
      </main>
    );
  }
  const tok = { unit: g.token?.unit ?? "", ticker: g.token?.ticker ?? "", decimals: g.token?.decimals ?? 0 };
  const amount = (unit: string, q: string) => (unit === tok.unit ? tokenAmount(tok, q) : tokenAmount({ unit, ticker: "₳", decimals: 6 }, q));
  const you = viewer?.keyHash ?? null;
  const mine = you ? g.stakes.filter((s) => s.owner === you) : [];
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
  const sub = `The holders vote, weighed by stake · proposed by ${p.by}`;
  const promises = [
    `Pays ${p.pays.map((x) => `${amount(x.unit, x.amount)} to ${x.label}`).join(", ")}, once, and nothing else.`,
    `Passes only with yes at ${tokenAmount(tok, p.thresholds.execute)} of stake or more, and more yes than no.`,
    // The stewards (the account's signers) sign the one transaction that carries it out; nobody can change what it pays.
    `Once it passes, ${possessive(view.name)} stewards carry it out exactly as proposed; nothing about it can change.`,
  ];
  // Voters: yes first, then no, one square each; yours in blue.
  const voters = [...p.voters].sort((a, b) => a.option - b.option || Number(BigInt(b.stake) - BigInt(a.stake)));
  const yesCount = voters.filter((v) => v.option === 0).length;
  const yourAt = you ? voters.findIndex((v) => v.owner === you) : -1;
  const counted = voters.filter((v) => v.counted).length;
  const before = p.phase === "draft" || p.phase === "missed";
  const votesHeading =
    voters.length === 0
      ? before
        ? "No votes yet: it is still a draft"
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
          : "Each vote counted by the stake behind it.";
  return (
    <main className="mx-auto w-full max-w-[1264px] flex-1 px-4 pb-28 pt-8 sm:px-8 md:pt-10">
      <Link href={`${base}/govern`} className="inline-flex items-center gap-1.5 text-[13px] text-ink-2 hover:text-ink">
        <ArrowLeft className="size-3.5" /> Govern
      </Link>
      <div className="mt-6 grid grid-cols-1 gap-10 lg:grid-cols-[332px_minmax(0,566px)] lg:justify-center lg:gap-8">
        {/* Who decides, what it promises, where it stands: after the proposal's own column on phones, beside it from 1024 px. */}
        <aside className="order-2 min-w-0 space-y-7 lg:order-1">
          <ProgramIdentity name={view.name} color={view.color} sub={sub} className="hidden lg:flex" />
          <section aria-labelledby="promises">
            <Label>
              <span id="promises">This proposal promises</span>
            </Label>
            <ul className="mt-3 space-y-2.5">
              {promises.map((t) => (
                <li key={t} className="flex items-start gap-2.5 text-pretty text-[14px] leading-5 text-ink">
                  <Tick className="mt-0.5" />
                  <span>{t}</span>
                </li>
              ))}
            </ul>
            <VerifyLink href={`${base}/proof`} className="mt-4">
              Verify on chain
            </VerifyLink>
          </section>
          <section aria-labelledby="stands" className="border-t border-hairline pt-5">
            <Label>
              <span id="stands">Where it stands</span>
            </Label>
            <Phases phases={phases} className="mt-4" />
          </section>
        </aside>

        <div className="order-1 min-w-0 lg:order-2">
          <ProgramIdentity compact name={view.name} color={view.color} sub={`proposed by ${p.by}`} className="mb-4 lg:hidden" />
          <div className="flex flex-wrap items-center gap-2">
            <Glyph place="govern" size={14} />
            <Label>Proposal · pay once</Label>
            <Chip tone={ph.tone}>{ph.text}</Chip>
          </div>
          <h1 className="t-display-sm mt-3 text-balance">
            {p.title}. <span className="text-ink-2">{listWords(p.pays.map((x) => amount(x.unit, x.amount)), "and")}, once.</span>
          </h1>

          <ActionBox className="mt-8">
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
              governHref={`${base}/govern`}
              now={g.now}
            />
          </ActionBox>

          <section className="mt-12" aria-labelledby="does">
            <h2 id="does" className="border-b border-hairline pb-3 text-[21px] tracking-[-0.02em]">
              What it does, exactly
            </h2>
            <ol className="mt-1 divide-y divide-hairline">
              {[
                ...p.pays.map((x) => [
                  "Pays",
                  <>
                    {amount(x.unit, x.amount)} to {x.label === shortAddress(x.address) ? <span className="whitespace-nowrap font-mono text-[13px]">{x.label}</span> : <>{x.label} (<span className="whitespace-nowrap font-mono text-[13px]">{shortAddress(x.address)}</span>)</>}, only that address.
                  </>,
                ]),
                ["From", `${possessive(view.name)} wallet, in one transaction that also ends this proposal.`],
                ["Fixed", "What it pays was fixed when it was proposed. Nobody can change it; the account refuses any other payment."],
                ["Deposit", `${money("lovelace", p.deposit).text} · back to ${p.refundLabel} when it ends, either way.`],
              ].map(([k, v], i) => (
                <li key={`${String(k)}${i}`} className="grid grid-cols-[72px_1fr] gap-4 py-3.5 text-[14.5px] leading-[21px]">
                  <span className="pt-[3px] font-mono text-[11px] uppercase tracking-[0.06em] text-ink-3">{k}</span>
                  <span className="text-ink">{v}</span>
                </li>
              ))}
            </ol>
          </section>

          <section className="mt-12" aria-labelledby="votes">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <h2 id="votes" className="text-[21px] tracking-[-0.02em]">
                {votesHeading}
              </h2>
              {voters.length > 0 && <span className="font-mono text-[11px] text-ink-3">one square per vote</span>}
            </div>
            <p className="mt-1 text-[13.5px] leading-5 text-ink-2">{votesSub}</p>
            {voters.length > 0 && (
              <>
                <div className="mt-4 rounded-lg bg-raised p-5">
                  <DotField total={voters.length} filled={yesCount} cols={Math.max(12, Math.min(48, voters.length))} dot={9} gap={3} yours={yourAt >= 0 ? yourAt : undefined} hollowEmpty label={`${yesCount} yes, ${voters.length - yesCount} no`} />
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
                    <li key={`${v.owner}${i}`} className="grid grid-cols-[16px_minmax(0,1fr)_auto_auto] items-center gap-3 py-3 text-[14px]">
                      <Identicon seed={seedOf(v.owner)} size={16} you={v.owner === you} />
                      <span className="min-w-0">
                        <span className={v.owner === you ? "text-blue" : "text-ink"}>
                          {v.label}
                          {v.owner === you && " (you)"}
                        </span>
                        <span className="block font-mono text-[11px] text-ink-3">{v.counted ? "counted" : p.phase === "counting" ? "waiting to be counted" : "cast"}</span>
                      </span>
                      <span className={v.option === 0 ? "w-8 text-ink" : "w-8 text-ink-3"}>{v.option === 0 ? "Yes" : "No"}</span>
                      <span className="text-right font-mono text-[12.5px] text-ink-2">{tokenAmount(tok, v.stake)}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>

          {p.link && (
            <div className="mt-10 border-t border-hairline pt-5">
              <a href={p.link} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-[14px] text-blue hover:underline">
                The discussion <ArrowUpRight className="size-3.5" />
              </a>
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
