import {stopLines} from "@/lib/stream-stop";
import Link from "next/link";
import { ArrowUpRight, Download, ExternalLink } from "lucide-react";
import { ShareButton } from "@/components/app/account/share";
import { BalanceChart } from "@/components/app/account/balance-chart";
import {balanceSeries} from "@/lib/balance";
import { MovementRow, type Check } from "@/components/app/account/activity-list";
import { ProposalCard } from "@/components/app/account/proposal-card";
import { VerifyAll, VerifyScript, VerifyStatus } from "@/components/app/account/verify";
import {RewardAccount} from "@/components/app/account/reward-account";
import {ReadAgain} from "@/components/app/account/read-again";
import { Identity } from "@/components/app/account/identity";
import { CopyText } from "@/components/app/copy-text";
import { Amount, Chip, Identicon, Tick } from "@/components/yk/bits";
import { PromiseRow } from "@/components/yk/promise-row";
import { Named, peopleOf } from "@/components/yk/named";
import { shortAddress } from "@/lib/address";
import { counted, duration, moment, money, moneyShort, relative, shortHash, usd, possessive } from "@/lib/format";
import { explorerAddress, explorerTx, NETWORK, type Network } from "@/lib/networks";
import { rulesOf } from "@/lib/rules";
import { listPayments } from "@/lib/server/payments";
import { ChangeSteps } from "@/components/app/change-steps";
import { changeView, openChange } from "@/lib/server/changes";
import { getChain } from "@/lib/server/chain";
import type { HistoryItem } from "@/lib/server/history";
import { loadProject } from "@/lib/server/accounts";
import { type Parts, partsOf } from "@/lib/server/part-scripts";
import { adaPrice } from "@/lib/server/prices";
import { projectContext, projectHistoryRead, refusalsOf, slotsFor } from "@/lib/server/project";
import { SET_ASIDE } from "@/lib/item-words";

export const metadata = { title: "Proof" };

// What each script is for, in words. The first group runs on this account's payments and changes;
// the rest are installed with every account and do nothing until one of its other places is used.
const SCRIPT_WORDS: Record<string, string> = {
  accountRules: "limits, tiers, payee totals, signers, end date",
  allowList: "the payee list",
  feeCap: "the fee limit",
  depositList: "what it takes in",
  applyNoClose: "the notice and the overseers",
  teamAuth: "who may propose a change",
  account: "the account's identity",
  accountAdmin: "swapping rules",
  wallet: "the wallet itself",
  signers: "the signers record",
  terms: "the terms record",
  store: "the reference scripts",
  stakeGuard: "the stake part of every address it owns",
};
const OTHER_WORDS: Record<string, string> = {
  stream: "vesting the account can stop, paid by the second",
  milestone: "a grant paid by milestones",
  airdrop: "an airdrop paid out in parts",
  points: "points for purchases",
  claims: "season rewards and revenue shares",
  revenueIn: "takes in revenue for a season",
  home: "brings vested and locked money home",
  homebound: "money that can only go home",
  allowanceAdmin: "issues and revokes cards",
  bondAdmin: "a bond's issuer",
  vesting: "the library's vesting",
};
const WORST = { before: 0, empty: 1, success: 2, degraded: 3, error: 4 } as const;

/** The account's proof (PROOF-01): every rule in words, each checked against the chain and verifiable here. */
export default async function ProofPage({ params }: PageProps<"/[network]/[project]/proof">) {
  const { network: n, project } = await params;
  const network = n as Network;
  const ctx = await projectContext(network, project);
  if(ctx.kind==="error")return <ReadAgain name={ctx.row.name} network={network}/>;
  if (ctx.kind !== "open") return null;
  const { view } = ctx;
  const {loaded: chainRecords}=await (await import("@/lib/server/accounts")).loadProject(ctx.row);
  const people = peopleOf(view, `/${network}/${project}`);
  const [{ items: history, failed: unread }, refusals, price, tip] = await Promise.all([
    projectHistoryRead(view),
    refusalsOf(network, project),
    adaPrice(network).catch(() => null),
    getChain(network)
      .then((c) => c.provider.get("blocks/latest") as Promise<{ height: number }>)
      .catch(() => null),
  ]);
  const { loaded } = await loadProject(ctx.row);
  const parts: Parts = await partsOf(network, ctx.row, loaded, view.payees).catch(() => ({ schedules: [], groups: [], sharedInUse: [] }));
  // A payee's total counts every send; what a stop sent home is said beside it, since the count never goes down.
  const back = new Map<string, bigint>();
  const records=await listPayments(network,project).catch(()=>[]);
  const approvals=new Map(records.filter(p=>p.state==="confirmed").map(p=>[p.txHash,(p.signed as string[]).map(k=>[...view.members,...view.overseers].find(m=>m.key===k)?.label??shortHash(k))]));
  for (const p of records)
    if (p.kind === "stop" && p.state === "confirmed") {
      for (const d of stopLines(p.detail)) {
      const payee = view.payees.find((x) => x.address === d.recipientAddress);
      if (payee && d.home) back.set(`total-${payee.key}-${d.unit ?? "lovelace"}`, (back.get(`total-${payee.key}-${d.unit ?? "lovelace"}`) ?? 0n) + BigInt(d.home));
      }
    }
  const rules = rulesOf(view).map((r) => {
    const q = back.get(r.id);
    if (!q || !r.now) return r;
    const unit = r.id.split("-").slice(2).join("-");
    return { ...r, now: `${r.now} · ${money(unit, q).text} of it came home from stopped schedules and still counts toward the total` };
  });
  const change = changeView(await openChange(network, project).catch(() => null), view);
  const pendingChange = change && change.s !== "in-force" && change.s !== "lost" ? change : null;
  const base = `/${network}/${project}`;
  const opened = ctx.row.openedAt?.getTime() ?? ctx.row.createdAt.getTime();
  const hashOf = (name: string) => view.scripts.find((s) => s.name === name)?.hash ?? null;
  const paidCount = history.filter((h) => h.kind === "payment").length;
  const lastRefused = refusals.sort((a, b) => b.at - a.at)[0];
  const ADDR: Record<string, string> = { wallet: "The money", signers: "Signers record", terms: "Terms record", control: "Control", store: "Reference scripts" };
  // Every promise's days. While no rule has refused anything, they all say the same: one bar says it once.
  const perRule = rules.map((r) => slotsFor(r.kind, opened, history, refusals));
  const shared = perRule[0]?.map((_, i) => perRule.map((x) => x[i]!).reduce((a, b) => (WORST[b.status as keyof typeof WORST] > WORST[a.status as keyof typeof WORST] ? b : a))) ?? [];
  const rowsDiffer = perRule.some((x) => x.some((d) => d.status === "error"));
  // The rules the chain ran on a movement, each linking to its promise.
  const checksFor = (h: HistoryItem): Check[] => {
    if (h.kind === "deposit") return [{ word: "deposit list", anchor: "deposits" }];
    if (h.kind !== "payment") return [];
    const units = [...new Set(h.paid.map((p) => p.unit))];
    const out: Check[] = [{ word: "payee list", anchor: "payees" }];
    for (const u of units) {
      const l = view.limits.find((x) => x.unit === u);
      if (l?.cap) out.push({ word: "period limit", anchor: `cap-${u}` });
      const t = l?.tiers.find((x) => x.needs === "overseers");
      if (t) out.push({ word: "approval tier", anchor: `tier-${u}-${t.over}` });
    }
    for (const p of h.paid) {
      const payee = view.payees.find((x) => x.address === p.address);
      const t = payee?.totals.find((x) => x.unit === p.unit);
      if (payee && t) out.push({ word: `${possessive(payee.label)} total`, anchor: `total-${payee.key}-${p.unit}` });
    }
    out.push({ word: "signers", anchor: "signers" }, { word: "fee limit", anchor: "fee" });
    return out.filter((c, i, all) => all.findIndex((x) => x.anchor === c.anchor) === i);
  };
  const amounts=history.map(h=>BigInt(h.delta.find(a=>a.unit==="lovelace")?.quantity??0));
  const inflow=amounts.reduce((s,n)=>n>0n?s+n:s,0n);
  const outflow=amounts.reduce((s,n)=>n<0n?s-n:s,0n);
  const destinations=new Set(history.flatMap(h=>h.paid.map(p=>p.address))).size;
  const moves = history.filter((h) => h.kind !== "change");
  // A shared script a schedule or a card runs on is in use: it joins the account's own list.
  const inUse = (name: string) => !!SCRIPT_WORDS[name] || parts.sharedInUse.includes(name);
  const used = view.scripts.filter((x) => inUse(x.name));
  const others = view.scripts.filter((x) => !inUse(x.name));
  const partHashes = parts.groups.flatMap((g) => g.scripts.map((x) => x.hash));

  return (
    <main className="mx-auto w-full max-w-[766px] flex-1 px-4 pt-10 sm:px-8 sm:pt-14">
      <Identity row={ctx.row}/>
      <h1 className="t-display-sm mt-3 text-balance">
        {pendingChange ? (
          <>
            {rules.length} promises kept. <span className="text-ink-2">One change is waiting in public.</span>
          </>
        ) : (
          <>
            {rules.length} promises. <span className="text-ink-2">{refusals.length ? `All held; ${refusals.length === 1 ? "one attempt" : `${refusals.length} attempts`} to break one refused.` : "All kept."}</span>
          </>
        )}
      </h1>

      <div
        role="status"
        className={`mt-8 flex flex-wrap items-start gap-3 rounded-lg p-4 sm:flex-nowrap sm:items-center sm:p-5 ${lastRefused ? "bg-[color-mix(in_oklab,var(--refused)_12%,var(--raised))]" : unread || pendingChange ? "bg-[color-mix(in_oklab,var(--waiting)_14%,var(--raised))]" : "bg-[color-mix(in_oklab,var(--kept)_14%,var(--raised))]"}`}
      >
        <Tick tone={lastRefused ? "refused" : unread || pendingChange ? "waiting" : "kept"} className="mt-0.5 sm:mt-0" />
        <div className="min-w-0 flex-1">
          <p className="text-[15px] leading-[21px] text-ink">
            {lastRefused
              ? `${relative(lastRefused.at).replace(/^in /, "")}: an attempt was refused before anyone signed (${lastRefused.label}). Nothing left.`
              : pendingChange
                ? `${pendingChange.what}. ${pendingChange.s === "collecting" ? "Its signers are signing it" : pendingChange.applyAfter && pendingChange.s === "waiting" ? `It can apply from ${moment(pendingChange.applyAfter)}` : pendingChange.s === "apply" ? "Its notice is over; it can be applied now" : "It is applied; the rules swap next"}. Until it is in force, every rule below stays as it is.`
              : unread
                ? `Its movements couldn't be read from ${NETWORK[network].label} just now, so this page can't show how they went. The rules below bind every transaction either way; reload to read them again.`
                : paidCount
                ? paidCount === 1 ? "Its one payment matched every rule." : `All ${paidCount} of its payments matched every rule.`
                : "Nothing has left yet. Every payment will be checked against these rules by the chain itself."}
          </p>
          <p className="mt-0.5 text-[12.5px] leading-[18px] text-ink-2">
            <VerifyStatus
              read={`Read from ${NETWORK[network].label}${tip ? ` at block ${tip.height.toLocaleString("en-US")}` : ""} as this page loaded`}
              at={tip ? `Read at block ${tip.height.toLocaleString("en-US")}` : `Read from ${NETWORK[network].label}`}
            />
          </p>
        </div>
        <VerifyAll network={network} slug={project} hashes={view.scripts.map((x) => x.hash)} className="max-sm:ml-[34px] max-sm:w-[calc(100%-34px)] max-sm:justify-center" />
      </div>

      {!view.closed&&<RewardAccount row={ctx.row}/>}
      <ProposalCard network={network} id={(ctx.row.setup as {proposal?:string})?.proposal}/>
      {!unread&&<section className="ledger-box mt-8">
        <div className="browse-line"><h2>Treasury history</h2><Link className="back-link" href="#payments">View transactions</Link></div>
        <div className="token-metrics my-5">
         <div><small>Available ADA</small><strong>{moneyShort("lovelace",view.balances.find(b=>b.unit==="lovelace")?.quantity??"0").text}</strong></div>
         <div><small>ADA in</small><strong>{moneyShort("lovelace",inflow).text}</strong></div>
         <div><small>ADA out</small><strong>{moneyShort("lovelace",outflow).text}</strong></div>
         <div><small>Payment destinations</small><strong>{destinations}</strong></div>
        </div>
        <p className="text-xs text-ink-2">Net ADA movements in the {counted(history.length, "transaction")} shown, including fees paid by the account. Destinations include contracts.</p>
        <BalanceChart series={balanceSeries(view.balances,history,opened)} opened={opened} adaUsd={price?.adaUsd??null} className="mt-4"/>
      </section>}
      {change && change.s !== "in-force" && change.s !== "lost" && (
        <section className="mt-10 rounded-lg border border-hairline p-5 sm:p-6" aria-labelledby="change">
          <div className="flex flex-wrap items-center gap-2">
            <Chip tone="waiting">{change.s === "waiting" ? "a change waits its notice" : "a change on its way"}</Chip>
            {change.txHash && explorerTx(network, change.txHash) && (
              <a href={explorerTx(network, change.txHash)!} target="_blank" rel="noreferrer" className="ml-auto inline-flex items-center gap-1 text-[12.5px] text-blue hover:underline">
                Verify on chain <ExternalLink className="size-3" />
              </a>
            )}
          </div>
          <h2 id="change" className="mt-3 text-[19px] leading-6 tracking-[-0.015em] text-ink">
            {change.what}.{" "}
            <span className="text-ink-2">
              {change.s === "waiting" && change.applyAfter
                ? `It can't apply before ${moment(change.applyAfter)}; until then the rules below stay in force.`
                : "Until it is in force, the rules below are the ones the chain checks."}
            </span>
          </h2>
          <div className="mt-5">
            <ChangeSteps network={network} slug={project} change={change} you={ctx.viewer?.keyHash ?? null} overseer={ctx.role === "overseer"} />
          </div>
        </section>
      )}

      <section className="mt-12" aria-labelledby="rules">
        <div className="flex items-end justify-between gap-4 border-b border-hairline pb-3">
          <h2 id="rules" className="text-[21px] tracking-[-0.02em]">
            The promises
          </h2>
          <span className="font-mono text-[11px] uppercase tracking-[0.06em] text-ink-3">{rowsDiffer ? "Last 90 days" : `Open ${duration(Date.now() - opened)}`}</span>
        </div>
        {!rowsDiffer && !unread && (
          <div className="border-b border-hairline">
            <PromiseRow
              id="every-day"
              text={`Every promise, every day since it opened (${duration(Date.now() - opened)}).`}
              now={paidCount ? `${paidCount} ${paidCount === 1 ? "payment" : "payments"} checked, none refused` : "Nothing has left yet"}
              slots={shared}
            />
          </div>
        )}
        <div className="divide-y divide-hairline">
          {rules.map((r, i) => {
            const h = hashOf(r.script);
            const record = r.kind==="signers"?chainRecords.signers:r.kind==="overseers"?chainRecords.control:
              ["payees","deposits","fee"].includes(r.kind)?chainRecords.wallet:chainRecords.terms;
            const anchor = record && explorerTx(network, record.utxo.input.txHash);
            return (
              <div key={r.id}>
                <PromiseRow
                  id={r.id}
                  text={<Named text={r.text} people={people} />}
                  now={r.now}
                  slots={rowsDiffer ? perRule[i]! : []}
                  bar={rowsDiffer}
                  verify={h ? <VerifyScript network={network} slug={project} hash={h} /> : undefined}
                />
                {h && (
                  <p className="-mt-3 pb-4 pl-[30px] font-mono text-[11px] text-ink-3">
                    {anchor && <a className="mr-3 inline-flex items-center gap-1 text-blue hover:underline" target="_blank" rel="noreferrer" href={anchor}>Verify on chain <ExternalLink size={12}/></a>}
                    Enforced by {r.script} · <CopyText text={h} label={shortHash(h)} />
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </section>

      <section className="mt-14 grid gap-10 sm:grid-cols-2" aria-label="Who and where">
        <div id="people" className="scroll-mt-32">
          <h2 className="border-b border-hairline pb-3 text-[21px] tracking-[-0.02em]">Who can move it</h2>
          <p className="mt-4 text-[14.5px] leading-[21px] text-ink-2">
            Any {view.threshold} of these {view.members.length} signers, together, and only to the payees.
          </p>
          <ul className="mt-4 space-y-2.5">
            {view.members.map((m) => (
              <li key={m.key} className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[14px] text-ink">
                <Identicon seed={m.address ?? m.key} size={16} /> {m.label}
                {m.address && <CopyText text={m.address} label={shortAddress(m.address)} className="font-mono text-[11px] text-ink-3" />}
              </li>
            ))}
            {view.overseers.map((m) => (
              <li key={m.key} className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[14px] text-ink">
                <Identicon seed={m.address ?? m.key} size={16} /> {m.label} <Chip>overseer</Chip>
                {m.address && <CopyText text={m.address} label={shortAddress(m.address)} className="font-mono text-[11px] text-ink-3" />}
              </li>
            ))}
          </ul>
          <p className="mt-5 text-[14.5px] leading-[21px] text-ink-2">Nobody can pay anyone outside the list, or change a rule without the public notice. Not even the signers.</p>
        </div>
        <div id="addresses" className="scroll-mt-32">
          {view.treasuryFunded && <p className="mb-5 rounded-lg border bg-sheet p-4"><strong>Cardano treasury account</strong><br/>This account must abstain in Cardano votes. At closure it returns unused ada to the treasury. Remaining tokens and their minimum ada go to <code className="break-all">{view.returnAddress}</code>.</p>}
          <div className="flex items-baseline justify-between gap-3 border-b border-hairline pb-3">
            <h2 className="text-[21px] tracking-[-0.02em]">Where the money is</h2>
            {!view.closed && (
              <Link href={`/${network}/${project}/deposit`} className="shrink-0 text-[13px] text-blue hover:underline">
                Add money
              </Link>
            )}
          </div>
          <ul className="mt-2 divide-y divide-hairline">
            {view.balances.map((b) => {
              const m = money(b.unit, b.quantity);
              return (
                <li key={b.unit} className="flex items-baseline justify-between gap-3 py-3">
                  <Amount unit={m.unit} value={m.value} />
                  <span className="t-amount text-[12px] text-ink-3">{usd(b.unit, b.quantity, price?.adaUsd ?? null) ?? ""}</span>
                </li>
              );
            })}
            {view.setAside
              .filter((s) => s.count > 0 || s.unavailable)
              .map((s) => (
                <li key={s.kind} className="flex items-baseline justify-between gap-3 py-3 text-[13px] text-ink-2">
                  Set aside · {SET_ASIDE[s.kind]?.toLowerCase() ?? s.kind}
                  <span className="t-amount text-ink">{s.unavailable?"Unavailable":s.quantity.map((q) => money(q.unit, q.quantity).text).join(" + ")}</span>
                </li>
              ))}
          </ul>
          <ul className="mt-3 space-y-1.5">
            {Object.entries(view.addresses)
              .filter(([k]) => ADDR[k])
              .map(([k, a]) => {
                const href = explorerAddress(network, a);
                return (
                  <li key={k} className="flex items-center justify-between gap-3 text-[12.5px]">
                    <span className="text-ink-2">{ADDR[k]}</span>
                    {href ? (
                      <a href={href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-mono text-[11.5px] text-blue hover:underline">
                        {shortAddress(a)} <ArrowUpRight className="size-3" />
                      </a>
                    ) : (
                      <CopyText text={a} label={shortAddress(a)} className="font-mono text-[11.5px] text-ink-3" />
                    )}
                  </li>
                );
              })}
          </ul>
          <p className="mt-4 text-[12.5px] leading-[18px] text-ink-3">
            These addresses are for checking on an explorer, not for sending: money sent straight to a script doesn&apos;t join the account&apos;s balance. Add money through the account.
          </p>
        </div>
      </section>

      <section className="mt-14" aria-labelledby="checked" id="payments">
        <div className="flex items-end justify-between gap-4 border-b border-hairline pb-3">
          <h2 id="checked" className="text-[21px] tracking-[-0.02em]">
            Every movement, checked
          </h2>
          <span className="font-mono text-[11px] uppercase tracking-[0.06em] text-ink-3">{unread ? "—" : moves.length + refusals.length}</span>
        </div>
        {unread ? (
          <p role="status" className="py-6 text-[14px] text-ink">
            Couldn&apos;t read the movements from {NETWORK[network].label} just now. <span className="text-ink-2">Reload to read them again.</span>
          </p>
        ) : moves.length + refusals.length === 0 ? (
          <p className="py-6 text-[14px] text-ink-3">Nothing has moved yet.</p>
        ) : (
          <ol className="divide-y divide-hairline">
            {[
              ...moves.map((h) => ({ at: h.time, h, r: null as null | (typeof refusals)[number] })),
              ...refusals.map((r) => ({ at: r.at, h: null as HistoryItem | null, r })),
            ]
              .sort((a, b) => b.at - a.at)
              .map(({ h, r }, i) =>
                h ? (
                  <MovementRow key={h.hash} h={h} view={view} network={network} checks={checksFor(h)} approvers={approvals.get(h.hash)} />
                ) : (
                  <li key={`r${i}`} className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 py-3.5">
                    <Tick tone="refused" className="mt-[1px] size-4" />
                    <div className="min-w-0">
                      <p className="text-[14px] leading-5 text-refused-text">Refused before anyone signed · {r!.message}</p>
                      <p className="mt-0.5 text-[12px] text-ink-3" suppressHydrationWarning>
                        {relative(r!.at)} · held by {r!.label} · nothing left
                      </p>
                    </div>
                  </li>
                ),
              )}
          </ol>
        )}
      </section>

      <section className="mt-14" aria-labelledby="scripts" id="scripts">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-hairline pb-3">
          <h2 id="scripts" className="text-[21px] tracking-[-0.02em]">
            The scripts
          </h2>
          <VerifyAll network={network} slug={project} hashes={[...view.scripts.map((x) => x.hash), ...partHashes]} />
        </div>
        <p className="mt-3 max-w-[40em] text-[13.5px] leading-5 text-ink-2">
          Each rule is a script; the chain runs it on every transaction that touches the account. Verify fetches a script&apos;s code and hashes it in your browser: if the hash matches,
          that code is what the account runs. The code comes from the chain where a copy is stored there, otherwise from Yakusoku&apos;s published build; either way its hash has to
          match the one the chain checks.
        </p>
        <ScriptList scripts={used} words={{ ...OTHER_WORDS, ...SCRIPT_WORDS }} network={network} slug={project} />
        {others.length > 0 && (
          <details className="group mt-2 border-t border-hairline">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 py-3 text-[13.5px] text-ink-2 hover:text-ink">
              {others.length} more installed with every account, unused until one of its other places is switched on
              <span className="font-mono text-[11px] uppercase tracking-[0.06em] text-blue group-open:hidden">Show</span>
            </summary>
            <ScriptList scripts={others} words={OTHER_WORDS} network={network} slug={project} />
          </details>
        )}
      </section>

      {(parts.schedules.length > 0 || parts.groups.length > 0) && (
        <section className="mt-14" aria-labelledby="parts" id="parts">
          <h2 id="parts" className="border-b border-hairline pb-3 text-[21px] tracking-[-0.02em]">
            Its schedules, cards and vote
          </h2>
          <p className="mt-3 max-w-[40em] text-[13.5px] leading-5 text-ink-2">
            Every schedule runs on a script the account shares with its others; a card or a vote runs on scripts of its own, made for it. Each is checked the same way.
          </p>
          {parts.schedules.length > 0 && (
            <div className="mt-6">
              <h3 className="font-mono text-[11px] uppercase tracking-[0.08em] text-ink-3">Schedules · {parts.schedules.length}</h3>
              <ul className="mt-2 divide-y divide-hairline">
                {parts.schedules.map((x) => (
                  <li key={x.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 py-2.5 max-[519px]:grid-cols-1">
                    <span className="min-w-0">
                      <Link href={x.href as never} className="text-[13.5px] text-blue underline-offset-[3px] hover:underline">
                        {x.title}
                      </Link>
                      <span className="block text-[12.5px] text-ink-2">
                        runs on {x.runsOn.name}
                        <CopyText text={x.runsOn.hash} label={x.runsOn.hash} className="ml-1.5 break-all text-left font-mono text-[11px] text-ink-3 [&>span]:whitespace-normal" />
                      </span>
                    </span>
                    <VerifyScript network={network} slug={project} hash={x.runsOn.hash} />
                  </li>
                ))}
              </ul>
            </div>
          )}
          {parts.groups.map((g) => (
            <div key={g.key} id={g.key} className="mt-8 scroll-mt-24">
              <h3 className="text-[15px] tracking-[-0.01em]">
                <Link href={g.href as never} className="text-ink underline-offset-[3px] hover:underline">
                  {g.title}
                </Link>
              </h3>
              {g.note && <p className="mt-1 text-[12.5px] text-ink-2">{g.note}</p>}
              {g.facts && (
                <ul className="mt-2 space-y-1 text-pretty text-[13.5px] leading-5 text-ink">
                  {g.facts.map((f) => (
                    <li key={f}>{f}</li>
                  ))}
                </ul>
              )}
              {g.address && (
                <div className="mt-2 flex flex-wrap items-baseline gap-x-2 text-[12.5px] text-ink-2">
                  Its address
                  <CopyText text={g.address} label={g.address} className="break-all text-left font-mono text-[11.5px] text-ink-2 [&>span]:whitespace-normal" />
                </div>
              )}
              <ScriptList
                scripts={g.scripts.map((x) => ({ name: x.name, hash: x.hash }))}
                words={Object.fromEntries(g.scripts.map((x) => [x.name, x.words]))}
                network={network}
                slug={project}
              />
            </div>
          ))}
        </section>
      )}

      {(ctx.role==="signer" || ctx.role==="overseer") && (
        <section className="ledger-box mt-8" id="operate">
          <div className="desk-row">
            <div>
              <h2>Run without Yakusoku</h2>
              <p>Keep the scripts, addresses, current records and command-line tools for this account. The download excludes keys and private documents.</p>
            </div>
            <a className="pill" href={base+"/proof/package"} download><Download size={16}/>Download ZIP</a>
          </div>
          <small>Open README.md to check the archive offline. Get a new copy when the account rules change.</small>
        </section>
      )}
      <div className="mt-14 flex flex-wrap gap-2 border-t border-hairline pt-6">
        <a href={`/${network}/${project}/proof/csv`} className="inline-flex h-10 items-center gap-2 rounded-[10px] border border-hairline bg-raised px-3.5 text-[14px] text-ink hover:bg-sheet">
          <Download className="size-4" strokeWidth={1.7} /> Every check as CSV
        </a>
        <ShareButton title={`${view.name}: proof`} />
      </div>
    </main>
  );
}

function ScriptList({ scripts, words, network, slug }: { scripts: { name: string; hash: string }[]; words: Record<string, string>; network: Network; slug: string }) {
  return (
    <ul className="mt-3 divide-y divide-hairline">
      {scripts.map((x) => (
        <li key={x.name} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 py-2.5 max-[519px]:grid-cols-1">
          <span className="min-w-0">
            <span className="text-[13.5px] text-ink">{x.name}</span>
            {words[x.name] && <span className="text-[12.5px] text-ink-2"> · {words[x.name]}</span>}
            <span className="block">
              <CopyText text={x.hash} label={x.hash} className="break-all text-left font-mono text-[11px] text-ink-3 [&>span]:whitespace-normal" />
            </span>
          </span>
          <VerifyScript network={network} slug={slug} hash={x.hash} />
        </li>
      ))}
    </ul>
  );
}
