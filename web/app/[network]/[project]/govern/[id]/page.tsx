import { ArrowLeft, ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Ballot } from "@/components/app/govern/holders";
import { tokenAmount, possessive } from "@/lib/format";
import { ActionBox } from "@/components/yk/action";
import { Chip, Glyph, Identicon, Label, Tick, VerifyLink } from "@/components/yk/bits";
import { ProgramIdentity } from "@/components/app/program-identity";
import { type Phase, Phases } from "@/components/yk/decision";
import { shortAddress } from "@/lib/address";
import { moment } from "@/lib/format";
import { phaseWord } from "@/lib/govern-words";
import type { Network } from "@/lib/networks";
import { loadProject } from "@/lib/server/accounts";
import { governView, type ProposalView } from "@/lib/server/govern";
import { listPayments } from "@/lib/server/payments";
import { freshPayments, projectContext } from "@/lib/server/project";

export const metadata = { title: "Proposal" };

const ORDER: ProposalView["phase"][] = ["draft", "voting", "closing", "counting", "decided"];

function phasesOf(p: ProposalView, counted: string): Phase[] {
  const at = p.phase === "missed" ? 0 : ORDER.indexOf(p.phase);
  const s = (i: number): Phase["state"] => (p.phase === "missed" ? (i === 0 ? "done" : "skipped") : i < at ? "done" : i === at ? "now" : "next");
  const passed = p.outcome.carries && p.outcome.winner === 0;
  return [
    { label: `Proposed by ${p.by}`, when: moment(p.bounds.start), state: "done" },
    { label: p.phase === "missed" ? "Draft closed without enough backing" : "Backed by holders, then accepted", when: `until ${moment(p.bounds.draftEnd)}`, state: s(0) },
    { label: "Voting", when: `until ${moment(p.bounds.votingEnd)}`, state: s(1) },
    { label: "Votes counted", when: `until ${moment(p.bounds.tallyEnd)}`, state: at >= 3 ? (at > 3 ? "done" : "now") : s(2) === "skipped" ? "skipped" : "next" },
    {
      label: p.phase !== "decided" ? "Carried out, or closed" : passed ? (p.execute?.state === "confirmed" ? "Carried out by the stewards" : "Passed · the stewards carry it out") : `Not passed · ${counted}`,
      state: p.phase === "decided" ? (p.execute?.state === "confirmed" || !passed ? "done" : "now") : p.phase === "missed" ? "skipped" : "next",
    },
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
  const p = g.proposals.find((x) => x.id === id);
  const ended = g.ended.find((x) => x.id === id);
  if (!p)
    return (
      <main className="mx-auto w-full max-w-[720px] flex-1 px-4 pb-24 pt-14 sm:px-8">
        <h1 className="t-display-sm text-balance">
          {ended ? `${ended.title}: ${ended.how === "executed" ? "carried out" : "closed"}.` : "This proposal isn't open."}{" "}
          <span className="text-ink-2">{ended ? `It ended ${moment(ended.at)}; its transaction is on the Proof page.` : "It ended, or never reached the chain."}</span>
        </h1>
        <Link href={`${base}/govern`} className="mt-6 inline-flex text-[14px] text-blue hover:underline">
          Back to Govern
        </Link>
      </main>
    );
  const tok = { unit: g.token?.unit ?? "", ticker: g.token?.ticker ?? "", decimals: g.token?.decimals ?? 0 };
  const amount = (unit: string, q: string) => (unit === tok.unit ? tokenAmount(tok, q) : tokenAmount({ unit, ticker: "₳", decimals: 6 }, q));
  const you = viewer?.keyHash ?? null;
  const mine = you ? g.stakes.filter((s) => s.owner === you) : [];
  const ph = phaseWord(p);
  const counted = `yes ${tokenAmount(tok, p.counted.yes)}, no ${tokenAmount(tok, p.counted.no)}`;
  const phases = phasesOf(p, counted);
  const voterLabel = (key: string) => g.stakes.find((s) => s.owner === key)?.ownerLabel ?? view.members.find((m) => m.key === key)?.label ?? `${key.slice(0, 8)}…`;

  // What it promises, in short, for the left column (the program page's identity side).
  const promises = [
    `Pays ${p.pays.map((x) => `${amount(x.unit, x.amount)} to ${x.label}`).join(", ")}, once, and nothing else.`,
    `Passes only with ${tokenAmount(tok, p.thresholds.execute)} of stake voting and more yes than no.`,
    // The stewards (the account's signers) sign the one transaction that carries it out; nobody can change what it pays.
    `Once it passes, ${possessive(view.name)} stewards carry it out exactly as proposed; nothing about it can change.`,
  ];
  return (
    <main className="mx-auto w-full max-w-[1264px] flex-1 px-4 pb-28 pt-8 sm:px-8 md:pt-10">
      <Link href={`${base}/govern`} className="inline-flex items-center gap-1.5 text-[13px] text-ink-2 hover:text-ink">
        <ArrowLeft className="size-3.5" /> Govern
      </Link>
      <div className="mt-6 grid grid-cols-1 gap-10 lg:grid-cols-[332px_minmax(0,566px)] lg:justify-center lg:gap-8">
        {/* Who decides, what it promises, where it stands: after the proposal's own column on phones, beside it from 1024 px. */}
        <aside className="order-2 min-w-0 space-y-7 lg:order-1">
          <ProgramIdentity name={view.name} color={view.color} sub={`The holders vote, weighed by stake · proposed by ${p.by}`} className="hidden lg:flex" />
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
          {p.link && (
            <div className="border-t border-hairline pt-5">
              <a href={p.link} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-[13.5px] text-blue hover:underline">
                The discussion <ArrowUpRight className="size-3.5" />
              </a>
            </div>
          )}
        </aside>

        <div className="order-1 min-w-0 lg:order-2">
          <ProgramIdentity compact name={view.name} color={view.color} sub={`The holders vote, weighed by stake · proposed by ${p.by}`} className="mb-4 lg:hidden" />
          <div className="flex flex-wrap items-center gap-2">
            <Glyph place="govern" size={14} />
            <Label>Proposal · pay once</Label>
            <Chip tone={ph.tone}>{ph.text}</Chip>
          </div>
          <h1 className="t-display-sm mt-3 text-balance">
            {p.title}. <span className="text-ink-2">{p.pays.map((x) => `${amount(x.unit, x.amount)} to ${x.label}`).join(", ")}, once, from {view.name}.</span>
          </h1>

          <ActionBox className="mt-8">
            <Ballot
              network={network}
              slug={project}
              p={p}
              token={tok}
              you={you}
              signer={role === "signer"}
              mine={mine}
              members={view.members.map((m) => ({ key: m.key, label: m.label, address: m.address }))}
              threshold={view.threshold}
            />
          </ActionBox>

          <section className="mt-12" aria-labelledby="does">
            <h2 id="does" className="border-b border-hairline pb-3 text-[21px] tracking-[-0.02em]">
              What it does, exactly
            </h2>
            <ol className="mt-1 divide-y divide-hairline">
              {[
                ...p.pays.map((x) => ["Pays", `${amount(x.unit, x.amount)} to ${x.label === shortAddress(x.address) ? x.label : `${x.label} (${shortAddress(x.address)})`}, only that address.`]),
                ["From", `${possessive(view.name)} wallet, in one transaction that also ends this proposal.`],
                ["Fixed", "These outputs were sealed when it was proposed. Nobody can change them; the chain refuses any other payment."],
                ["Deposit", `Comes back to ${shortAddress(p.refund)} when it ends, either way.`],
              ].map(([k, v], i) => (
                <li key={`${k}${i}`} className="grid grid-cols-[72px_1fr] gap-4 py-3.5 text-[14.5px] leading-[21px]">
                  <span className="pt-[3px] font-mono text-[11px] uppercase tracking-[0.06em] text-ink-3">{k}</span>
                  <span className="text-ink">{v}</span>
                </li>
              ))}
            </ol>
          </section>

          <section className="mt-12" aria-labelledby="votes">
            <h2 id="votes" className="text-[21px] tracking-[-0.02em]">
              {p.uncounted.length > 0
                ? `${p.uncounted.length} vote${p.uncounted.length === 1 ? "" : "s"} waiting to be counted`
                : p.phase === "draft" || p.phase === "missed" || p.phase === "voting"
                  ? "No votes yet"
                  : "Every vote is counted"}
            </h2>
            <p className="mt-1 text-[13.5px] leading-5 text-ink-2">
              {p.uncounted.length > 0 || p.phase === "voting" ? "Counted so far" : "Counted"}: {counted}. Each vote is weighed by the stake behind it.
            </p>
            {p.uncounted.length > 0 && (
              <ul className="mt-4 divide-y divide-hairline border-y border-hairline">
                {p.uncounted.map((v) => (
                  <li key={v.ref} className="flex items-center gap-3 py-3 text-[14px]">
                    <Identicon seed={v.owner} size={16} />
                    <span className={v.owner === you ? "flex-1 text-blue" : "flex-1 text-ink"}>
                      {voterLabel(v.owner)}
                      {v.owner === you && " (you)"}
                    </span>
                    <span className={v.option === 0 ? "w-10 text-ink" : "w-10 text-ink-3"}>{v.option === 0 ? "Yes" : "No"}</span>
                    <span className="w-[120px] text-right font-mono text-[12.5px] text-ink-2">{tokenAmount(tok, v.stake)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}
