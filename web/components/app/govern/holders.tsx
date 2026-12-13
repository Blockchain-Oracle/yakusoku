"use client";

// What holders do in Govern (GOV-02, GOV-04, GOV-05, GOV-06): stake the token (each stake is its own
// position: one that proposed or voted is locked to that proposal until it ends, so stake again to
// do more at once), propose "pay once" with its outputs fixed, then, on the proposal's page, co-sign
// and accept the draft, vote, end the voting, count, and execute or close.

import { ArrowUpRight, Check, ChevronRight } from "lucide-react";
import Link from "next/link";
import { PREPROD_LEAF } from "@/lib/networks";
import { TestFunds } from "../test-funds";
import { useState } from "react";
import { Tick } from "@/components/yk/bits";
import { Countdown } from "@/components/yk/countdown";
import { DotMeter } from "@/components/yk/dots";
import { draftExecuteAction } from "@/lib/actions";
import { addressProblem, decodeAddress, shortAddress } from "@/lib/address";
import { clock, listWords, moment, money, parseAmount, possessive, quantity, tokenAmount } from "@/lib/format";
import { explorerTx, NETWORK, type Network } from "@/lib/networks";
import type { GovernView, ProposalView, StakeView } from "@/lib/server/govern";
import { cn } from "@/lib/utils";
import { ChainActionButton, defaultSigners, SignersPick, TroubleNote, useDraftItem } from "../chain-action";
import { Btn, Segmented, TextField } from "../form";
import { Left } from "../live-time";
import { SheetButton, SheetFooter, SheetScroll } from "../sheet";
import { useWallet } from "../wallet";

type Tok = { unit: string; ticker: string; decimals: number };

// ---- staking ---------------------------------------------------------------------------------------

export function StakeBox({
  network,
  slug,
  token,
  mine,
  now,
  held,
  titles = {},
  toPropose = null,
}: {
  network: Network;
  slug: string;
  token: Tok;
  mine: StakeView[];
  now: number;
  held?: string | null;
  /** Proposal titles by id: a held stake says which proposal holds it. */
  titles?: Record<string, string>;
  toPropose?: string | null;
}) {
  const [amount, setAmount] = useState("");
  const q = parseAmount(amount, token.decimals);
  return (
    <div className="space-y-5">
      <div>
        <div className="t-label">Stake {token.ticker}</div>
        <p className="mt-1 text-pretty text-[13px] leading-[19px] text-ink-2">
          Staked {token.ticker} proposes and votes{toPropose ? ` (${tokenAmount(token, toPropose)} to propose)` : ""}. Take it back any time no proposal holds it.
        </p>
      </div>
      <TextField
        label="Amount"
        value={amount}
        onChange={setAmount}
        inputMode="decimal"
        suffix={token.ticker}
        hint={
          held == null ? undefined : BigInt(held) > 0n ? (
            <>
              Your wallet holds {tokenAmount(token, held)}.{" "}
              <button type="button" onClick={() => setAmount(quantity(held, token.decimals).replace(/,/g, ""))} className="text-blue hover:underline">
                Stake all
              </button>
            </>
          ) : (
            `Your wallet holds no ${token.ticker}.`
          )
        }
      />
      <ChainActionButton
        network={network}
        slug={slug}
        full
        disabled={q === null || q <= 0n}
        action={{ kind: "stake", amount: (q ?? 0n).toString() }}
        what={`Stake ${q ? tokenAmount(token, q) : ""}`}
        connect="Connect the wallet that holds your tokens."
        sentLine="Staked. It counts once it is on chain."
        onSent={() => setAmount("")}
      >
        Stake {q && q > 0n ? tokenAmount(token, q) : ""}
      </ChainActionButton>
      {mine.length > 0 && (
        <div className="border-t border-hairline pt-4">
          <div className="t-label mb-2">Your stakes</div>
          <ul className="space-y-3">
            {mine.map((s) => {
              const locked = s.locks.filter((l) => l.until > now);
              const last = locked.length ? locked.reduce((a, l) => (l.until > a.until ? l : a)) : null;
              return (
                <li key={s.ref} className="text-[13.5px] leading-5">
                  <div className="flex items-center justify-between gap-3">
                    <span className="font-mono text-ink">{tokenAmount(token, s.amount)}</span>
                    {!last ? (
                      <ChainActionButton network={network} slug={slug} variant="quiet" action={{ kind: "unstake", ref: s.ref }} what={`Take back ${tokenAmount(token, s.amount)}`} sentLine="Back in your wallet.">
                        Take back
                      </ChainActionButton>
                    ) : null}
                  </div>
                  {last && (
                    <p className="mt-0.5 text-[12.5px] text-ink-3">
                      Held by “{titles[last.proposal] ?? "a proposal"}”{locked.length > 1 ? ` and ${locked.length - 1} more` : ""} until {clock(last.until)} (<Left to={last.until} refresh={false} />)
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

// ---- proposing ---------------------------------------------------------------------------------------

type Row = { address: string; name: string; unit: string; amount: string };

type NewProposalProps = {
  network: Network;
  slug: string;
  g: GovernView;
  account: string;
  balances: { unit: string; quantity: string }[];
  payees: { address: string; label: string }[];
  /** What you have staked, and the deposit and fee the last proposal here took (lovelace), when known. */
  staked: string;
  deposit?: string | null;
  fee?: string | null;
};

export function NewProposalButton(props: NewProposalProps) {
  return (
    <SheetButton label="New proposal" kicker={`${props.account} · pay once`} title="Propose a payment">
      {(close) => <NewProposal {...props} close={close} />}
    </SheetButton>
  );
}

function NewProposal({ network, slug, g, account, balances, payees, staked, deposit, fee, close }: NewProposalProps & { close: () => void }) {
  const tok = g.token!;
  const units = ["lovelace", ...(tok.unit ? [tok.unit] : [])];
  const word = (u: string) => (u === "lovelace" ? "₳" : tok.ticker);
  const dec = (u: string) => (u === "lovelace" ? 6 : tok.decimals);
  const ext = (u: string) => (u === "lovelace" ? undefined : { ticker: tok.ticker, decimals: tok.decimals });
  const tokT = { unit: tok.unit ?? "", ticker: tok.ticker, decimals: tok.decimals };
  const [title, setTitle] = useState("");
  const [link, setLink] = useState("");
  const [body,describe]=useState("");
  const [rows, setRows] = useState<Row[]>([{ address: payees[0]?.address ?? "", name: payees[0]?.label ?? "", unit: "lovelace", amount: "" }]);
  const parsed = rows.map((r) => ({
    ...r,
    q: parseAmount(r.amount, dec(r.unit)),
    ok: (() => {
      const a = decodeAddress(r.address.trim());
      return !!a && a.networkId === NETWORK[network].networkId;
    })(),
  }));
  const asked = new Map<string, bigint>();
  for (const r of parsed) if (r.q) asked.set(r.unit, (asked.get(r.unit) ?? 0n) + r.q);
  const held = new Map(balances.map((b) => [b.unit, BigInt(b.quantity)]));
  const short = [...asked].find(([u, q]) => (held.get(u) ?? 0n) < q);
  const need = g.dao ? BigInt(g.dao.thresholds.create) : 0n;
  const problem = BigInt(staked) < need
    ? `Proposing needs ${tokenAmount(tokT, need)} staked; you have ${tokenAmount(tokT, staked)}.`
    : !title.trim()
      ? "Give it a title."
      : parsed.some((r) => !r.ok)
        ? "Each payee needs an address on this network."
        : parsed.some((r) => r.q === null || r.q <= 0n)
          ? "Each payment pays more than nothing."
          : short
            ? `${account} holds ${money(short[0], held.get(short[0]) ?? 0n, ext(short[0])).text}; this asks for ${money(short[0], short[1], ext(short[0])).text}.`
            : null;
  // A payee goes by the name typed for them, else the name the account knows, else their short address.
  const label = (r: Row) => r.name.trim() || payees.find((p) => p.address === r.address.trim())?.label || (r.address.trim() ? shortAddress(r.address.trim()) : "…");
  const set = (i: number, patch: Partial<Row>) => setRows((s) => s.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  return (
    <>
      <SheetScroll>
        <TextField label="Title" value={title} onChange={setTitle} placeholder="Pay the indexer grant" maxLength={120} />
        <label className="grid gap-2 text-sm">Proposal details
        <textarea value={body} onChange={e=>describe(e.target.value)} maxLength={4000} rows={5} className="rounded-xl border border-hairline p-3" placeholder="What will this payment fund? How will holders know it worked?"/>
        <small>Published on the proposal page. Only the payment terms are enforced on chain.</small></label>
        <TextField label="Discussion link (optional)" value={link} onChange={setLink} placeholder="https://forum…" />
        <fieldset className="min-w-0">
          <legend className="t-label mb-2">What it pays, exactly</legend>
          <ul className="space-y-2">
            {rows.map((r, i) => (
              <li key={i} className="min-w-0 space-y-3 rounded-[12px] border border-hairline p-3">
                {payees.length > 0 && (
                  <div className="flex flex-wrap gap-1.5" role="group" aria-label="People this account knows">
                    {payees.map((p) => (
                      <button
                        key={p.address}
                        type="button"
                        aria-pressed={r.address === p.address}
                        onClick={() => set(i, { address: p.address, name: p.label })}
                        className={cn("rounded-[6px] border px-2.5 py-1 text-[12.5px]", r.address === p.address ? "border-ink bg-sheet text-ink" : "border-hairline text-ink-2 hover:text-ink")}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                )}
                <TextField label="To" value={r.address} mono onChange={(v) => set(i, { address: v })} placeholder={network === "mainnet" ? "addr1…" : "addr_test1…"} error={r.address.trim() ? addressProblem(r.address, network) : null} />
                <TextField
                  label="Their name (optional)"
                  value={r.name}
                  onChange={(v) => set(i, { name: v })}
                  maxLength={40}
                  placeholder="Who this pays, as holders will read it"
                />
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
                  {/* One unit control: with a choice of asset the toggle says the unit, so the field doesn't repeat it. */}
                  <TextField label="Amount" value={r.amount} inputMode="decimal" suffix={units.length > 1 ? undefined : word(r.unit)} onChange={(v) => set(i, { amount: v })} />
                  {units.length > 1 && <Segmented label="Asset" value={r.unit} onChange={(u) => set(i, { unit: u })} options={units.map((u) => ({ value: u, label: word(u) }))} />}
                </div>
                {rows.length > 1 && (
                  <Btn variant="ghost" onClick={() => setRows((s) => s.filter((_, j) => j !== i))}>
                    Remove
                  </Btn>
                )}
              </li>
            ))}
          </ul>
          <Btn variant="quiet" className="mt-2" onClick={() => setRows((s) => [...s, { address: "", name: "", unit: "lovelace", amount: "" }])}>
            Add a payee
          </Btn>
        </fieldset>
        <section className="rounded-[14px] bg-raised p-4 text-[13.5px] leading-5" aria-label="Before you propose">
          <p className="text-ink">
            {parsed.filter((r) => r.q).map((r) => `${money(r.unit, r.q!, ext(r.unit)).text} to ${label(r)}`).join(", ") || "Nothing yet"}, once, from {account}.
          </p>
          <ul className="mt-2 space-y-1 text-ink-2">
            {[...asked].map(([u, q]) => {
              const h = held.get(u) ?? 0n;
              return (
                <li key={u}>
                  {account} holds {money(u, h, ext(u)).text}
                  {h >= q ? `; ${money(u, h - q, ext(u)).text} left after this.` : ": not enough for this."}
                </li>
              );
            })}
            <li>
              Proposing holds {g.dao ? tokenAmount(tokT, g.dao.thresholds.create) : "some"} of your stake until it ends, and a deposit{deposit ? ` of about ${money("lovelace", deposit).text}` : ""} that comes back to you either way.
            </li>
            <li>
              It needs {g.dao ? tokenAmount(tokT, g.dao.thresholds.accept) : "enough"} behind it as a draft, then yes at {g.dao ? tokenAmount(tokT, g.dao.thresholds.execute) : "the quorum"} to pass.
            </li>
            <li>Fixed now: the stewards can carry out only this payment.</li>
            <li>{fee ? `Network fee about ${money("lovelace", fee).text}, from your wallet.` : "Your wallet shows the network fee before you sign."}</li>
          </ul>
        </section>
      </SheetScroll>
      <SheetFooter>
        {problem && <p className="text-[12.5px] text-ink-3">{problem}</p>}
        <div className="flex gap-2">
          <Btn variant="ghost" onClick={close}>
            Cancel
          </Btn>
          <ChainActionButton
            network={network}
            slug={slug}
            className="min-w-0 flex-1"
            disabled={!!problem}
            action={{ kind: "propose", title: title.trim(),body:body.trim(), link: link.trim(), pays: parsed.map((r) => ({ address: r.address.trim(), unit: r.unit, amount: (r.q ?? 0n).toString(), label: label(r) })) }}
            what={`Propose: ${title.trim()}`}
            connect="Connect the wallet that staked."
            sentLine="Proposed. It opens as a draft for holders to back."
          >
            Propose it
          </ChainActionButton>
        </div>
      </SheetFooter>
    </>
  );
}

// ---- the ballot ---------------------------------------------------------------------------------------
// The Decision shape (DESIGN → Decision): when it closes (the matrix countdown), how close to enough (one
// row of dots for the stake that could vote, yes then no, a tick where yes passes), who you are and what it
// costs, then the one thing to do now.

export type BallotProps = {
  network: Network;
  slug: string;
  p: ProposalView;
  token: Tok;
  you: string | null;
  youLabel: string | null;
  signer: boolean;
  mine: StakeView[];
  members: { key: string; label: string; address?: string | null }[];
  threshold: number;
  account: string;
  /** The token outside the account's wallet: what could stake and vote. */
  circulating: string;
  /** The last fee each action was built with here (lovelace), or null before one was. */
  fees: Partial<Record<"cosign" | "accept" | "vote" | "end-voting" | "tally" | "close", string | null>>;
  governHref: string;
  /** The server's moment, so the countdown renders alike before and after hydration. */
  now: number;
};

export function Ballot(b: BallotProps) {
  const { p, token, you } = b;
  const t = (q: string | bigint) => tokenAmount(token, q);
  const yes = BigInt(p.counted.yes);
  const no = BigInt(p.counted.no);
  const quorum = BigInt(p.thresholds.execute);
  const of = BigInt(b.circulating);
  // Match the transaction builder's first eligible position, including delegated stake.
  const minimum = BigInt(p.phase === "draft" ? p.thresholds.cosign : p.thresholds.vote);
  const eligible = b.mine.find(s=>!s.locks.some(l=>l.proposal===p.id) && BigInt(s.amount)>=minimum);
  const weight = BigInt(eligible?.amount ?? "0");
  const committed = b.mine.some(s => s.locks.some(l => l.proposal === p.id));
  const recorded = p.voters.filter(v => v.owner === you);
  const staked = b.mine.reduce((s, x) => s + BigInt(x.amount), 0n);
  const head = (label: string, to: number, right?: React.ReactNode) => (
    <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
      <div>
        <div className="t-label">{label}</div>
        <div className="mt-2.5">
          <Countdown to={new Date(to).toISOString()} label={label} size={3} from={b.now} refresh />
        </div>
      </div>
      {right}
    </div>
  );
  const counts = (q: bigint, word: string) =>
    you && q > 0n ? (
      <div className="text-right">
        <div className="t-label">{word}</div>
        <div className="mt-2 font-mono text-[17px] text-ink">{t(q)}</div>
      </div>
    ) : null;
  // Who you are here, and what the button costs, said before it (DESIGN → Action box).
  const who = (fee: string | null | undefined, extra?: string) => (
    <p className="text-[12.5px] leading-[18px] text-ink-2">
      {you ? (
        <>
          You are {b.youLabel ?? "this wallet"}
          {staked > 0n ? `, ${t(staked)} in voting positions` : b.signer ? ", a steward" : ""}.{" "}
        </>
      ) : null}
      {extra ? `${extra} ` : ""}
      {fee ? `Network fee about ${money("lovelace", fee).text}, from your wallet.` : "Your wallet shows the network fee before you sign."}
    </p>
  );

  if (p.phase === "draft") {
    const backed = BigInt(p.cosigned);
    const need = BigInt(p.thresholds.accept);
    return (
      <div className="space-y-6">
        {head("Open for backing for", p.bounds.draftEnd, counts(weight, "Your stake backs it with"))}
        <div>
          <DotMeter value={Number(backed)} total={Number(need > of ? need : of)} mark={Number(need)} segments={48} label={`${t(backed)} behind it of ${t(need)} to accept`} />
          <div className="mt-2.5 font-mono text-[11px] text-ink-3">
            <span className="text-ink">{t(backed)}</span> behind it · accepted at {t(need)}
          </div>
        </div>
        {backed >= need ? (
          <>
            {who(b.fees.accept, "Enough stands behind it: anyone can accept it, and voting opens.")}
            <ChainActionButton network={b.network} slug={b.slug} full action={{ kind: "accept", id: p.id }} what={`Accept the draft: ${p.title}`} sentLine="Accepted. Voting is open.">
              Accept it and open the vote
            </ChainActionButton>
          </>
        ) : !you ? (
          <Visitor what="Holders with staked" token={token} />
        ) : weight === 0n ? (
          <NoStake t={t} need={BigInt(p.thresholds.cosign)} token={token} href={b.governHref} doing="back it" />
        ) : (
          <>
            {who(b.fees.cosign, `Backing holds that stake until the vote ends.`)}
            <ChainActionButton network={b.network} slug={b.slug} full action={{ kind: "cosign", id: p.id }} what={`Back the draft: ${p.title}`} connect="Connect the wallet that staked." sentLine="Backed. Your stake counts toward accepting it.">
              Back it with {t(weight)}
            </ChainActionButton>
          </>
        )}
      </div>
    );
  }
  if (p.phase === "missed")
    return (
      <div className="space-y-4">
        <p className="text-[14px] leading-5 text-ink">Not enough holders backed it before the draft closed. Nothing is paid.</p>
        {who(b.fees.close, `Closing sends ${possessive(p.refundLabel)} ${money("lovelace", p.deposit).text} deposit home; anyone can.`)}
        <ChainActionButton network={b.network} slug={b.slug} full variant="quiet" action={{ kind: "close", id: p.id }} what={`Close the draft: ${p.title}`} sentLine="Closed. The deposit went home.">
          Close it and send the deposit home
        </ChainActionButton>
      </div>
    );
  if (p.phase === "voting")
    return (
      <div className="space-y-6">
        {head("Voting ends in", p.bounds.votingEnd, counts(weight, "Your stake counts"))}
        {!you ? (
          <Visitor what="Holders with staked" token={token} />
        ) : weight === 0n && committed ? (
          <div className="space-y-2">
            <strong>{recorded.length ? "Your vote is recorded" : "Your stake is backing this proposal"}</strong>
            {recorded.map((v,i) => <p key={i}>{v.option === 0 ? "Yes" : "No"} · {t(v.stake)}</p>)}
            <p className="text-sm text-ink-2">This stake is committed until voting ends. Each position can only be used once per proposal.</p>
            <a href="#votes" className="back-link">See all votes ↓</a>
          </div>
        ) : weight === 0n ? (
          <NoStake t={t} need={BigInt(p.thresholds.vote)} token={token} href={b.governHref} doing="vote" />
        ) : (
          <VoteChoice b={b} weight={weight} t={t} who={who} />
        )}
      </div>
    );
  if (p.phase === "closing")
    return (
      <div className="space-y-6">
        <p className="text-[14px] leading-5 text-ink">
          Voting is over: {p.uncounted.length} vote{p.uncounted.length === 1 ? "" : "s"} cast. Start the count, then each vote is counted by the stake behind it.
        </p>
        {who(b.fees["end-voting"], "Anyone can start it.")}
        <ChainActionButton network={b.network} slug={b.slug} full action={{ kind: "end-voting", id: p.id }} what={`Start the count on: ${p.title}`} sentLine="The count is open.">
          Start the count
        </ChainActionButton>
      </div>
    );
  if (p.phase === "counting") {
    const yours = you ? p.uncounted.filter((v) => v.owner === you) : [];
    const n = Math.min(4, p.uncounted.length);
    return (
      <div className="space-y-6">
        {head("Counting closes in", p.bounds.tallyEnd)}
        {p.uncounted.length > 0 ? (
          <>
            <p className="text-[13.5px] leading-5 text-ink-2">
              {p.uncounted.length} vote{p.uncounted.length === 1 ? "" : "s"} still to count. Anyone can count them until {clock(p.bounds.tallyEnd)}; a vote not counted by then is left out of the result.
            </p>
            {who(b.fees.tally)}
            {yours.length > 0 && p.uncounted.length > yours.length ? (
              <div className="flex flex-wrap gap-2">
                <ChainActionButton network={b.network} slug={b.slug} className="min-w-0 flex-1" action={{ kind: "tally", id: p.id, own: true }} what={`Count your vote on: ${p.title}`} sentLine="Counted. Your vote's deposit went home.">
                  Count my vote
                </ChainActionButton>
                <ChainActionButton network={b.network} slug={b.slug} variant="quiet" action={{ kind: "tally", id: p.id }} what={`Count votes on: ${p.title}`} sentLine="Counted. Each voter's deposit went home.">
                  Count {n} vote{n === 1 ? "" : "s"}
                </ChainActionButton>
              </div>
            ) : (
              <ChainActionButton network={b.network} slug={b.slug} full action={{ kind: "tally", id: p.id }} what={`Count votes on: ${p.title}`} sentLine="Counted. Each voter's deposit went home.">
                Count {n} vote{n === 1 ? "" : "s"}
              </ChainActionButton>
            )}
          </>
        ) : (
          // Every vote counted: the outcome is known now, and only becomes final when counting closes.
          <p className="text-[13.5px] leading-5 text-ink-2">
            {yes >= quorum && yes > no
              ? `Every vote is counted: yes reached ${t(quorum)}, so it passes. It is final at ${clock(p.bounds.tallyEnd)}, when counting closes; then the stewards carry it out.`
              : `Every vote is counted: ${yes < quorum ? `yes is short of ${t(quorum)}` : "yes doesn't outweigh no"}, so it doesn't pass. It is final at ${clock(p.bounds.tallyEnd)}, when counting closes; then anyone can close it and the deposit goes home.`}
          </p>
        )}
      </div>
    );
  }
  return <Decided b={b} who={who} />;
}

function VoteChoice({ b, weight, t, who }: { b: BallotProps; weight: bigint; t: (q: string | bigint) => string; who: (fee: string | null | undefined, extra?: string) => React.ReactNode }) {
  // No preselected answer: the holder picks.
  const [choice, setChoice] = useState<0 | 1 | null>(null);
  return (
    <>
      <fieldset>
        <legend className="t-label mb-2.5">Your choice</legend>
        <div className="grid grid-cols-2 gap-2">
          {(["Yes, pay it", "No"] as const).map((w, i) => (
            <label key={w} className={cn("flex cursor-pointer items-center gap-3 whitespace-nowrap rounded-md px-4 py-3 text-[15px]", choice === i ? "border-2 border-ink bg-sheet text-ink" : "border border-hairline text-ink-2 hover:border-ink-3")}>
              <input type="radio" name="vote" className="sr-only" checked={choice === i} onChange={() => setChoice(i as 0 | 1)} />
              <span className={cn("grid size-4 shrink-0 place-items-center rounded-[4px]", choice === i ? "bg-ink text-paper" : "border-2 border-dot-empty")}>{choice === i && <Check className="size-3" strokeWidth={3} />}</span>
              <span className="truncate">{i === 0 ? <><span className="sm:hidden">Yes</span><span className="hidden sm:inline">{w}</span></> : w}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="sm:max-w-[60%]">{who(b.fees.vote, `Your ${b.token.ticker} stays staked until the count.`)}</div>
        <ChainActionButton
          network={b.network}
          slug={b.slug}
          disabled={choice === null}
          className="sm:shrink-0"
          action={{ kind: "vote", id: b.p.id, option: choice ?? 0 }}
          what={`Vote ${choice === 1 ? "no" : "yes"} on: ${b.p.title}`}
          connect="Connect the wallet that staked."
          sentLine="Voted. It is counted after voting ends."
        >
          {choice === null ? "Pick yes or no" : `Vote ${choice === 0 ? "yes" : "no"} with ${t(weight)}`}
        </ChainActionButton>
      </div>
    </>
  );
}

function Decided({ b, who }: { b: BallotProps; who: (fee: string | null | undefined, extra?: string) => React.ReactNode }) {
  const { p, network } = b;
  const [signers, setSigners] = useState(() => (b.you ? defaultSigners(b.members, b.threshold, b.you) : []));
  const d = useDraftItem(network);
  const passed = p.outcome.carries && p.outcome.winner === 0;
  const pays = p.pays.map((x) => `${x.unit === b.token.unit ? tokenAmount(b.token, x.amount) : money(x.unit, x.amount).text} to ${x.label}`).join(", ");
  // The try before this one died unsigned or unsent: say how, and that nothing moved.
  const lastTry = p.lastTry ? (
    <Link href={`/${network}/sign/${p.lastTry.id}`} className="flex items-start justify-between gap-3 rounded-md bg-sunken px-4 py-3 text-[13.5px] leading-5 text-ink-2 hover:text-ink">
      <span>
        {p.lastTry.state === "expired"
          ? "The last try expired before every steward signed."
          : p.lastTry.state === "stale"
            ? "The last try went out of date: the account changed under it."
            : p.lastTry.state === "failed"
              ? "The network refused the last try."
              : `${p.lastTry.by ?? "A steward"} discarded the last try.`}{" "}
        Nothing was paid.
      </span>
      <ChevronRight className="mt-0.5 size-4 shrink-0 text-ink-3" />
    </Link>
  ) : null;
  if (p.ended) {
    const tx = explorerTx(network, p.ended.txHash);
    const receipt = p.execute?.id ? `/${network}/sign/${p.execute.id}` : null;
    return (
      <div className="space-y-5">
        <div className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.08em] text-ink-2">
          <Tick tone={p.ended.how === "executed" ? "kept" : "waiting"} />
          {p.ended.how === "executed" ? "Carried out" : "Closed"} · {moment(p.ended.at)}
        </div>
        <p className="text-[19px] leading-[25px] tracking-[-0.015em] text-ink">
          {p.ended.how === "executed" ? (
            <>
              Paid {pays}. <span className="text-ink-2">Exactly as voted, in one transaction.</span>
            </>
          ) : (
            <>
              Nothing was paid. <span className="text-ink-2">{possessive(p.refundLabel)} {money("lovelace", p.deposit).text} deposit went back.</span>
            </>
          )}
        </p>
        {p.ended.how === "executed" && p.ended.by.length > 0 && <p className="text-[13.5px] text-ink-2">Signed by {listWords(p.ended.by, "and")}, the stewards.</p>}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          {tx ? (
            <a href={tx} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 font-mono text-[11.5px] uppercase tracking-[0.06em] text-blue hover:underline">
              Transaction {p.ended.txHash.slice(0, 4)}…{p.ended.txHash.slice(-4)} <ArrowUpRight className="size-3.5" />
            </a>
          ) : (
            <span className="font-mono text-[11.5px] uppercase tracking-[0.06em] text-ink-2">
              Transaction {p.ended.txHash.slice(0, 4)}…{p.ended.txHash.slice(-4)}
            </span>
          )}
          {receipt && (
            <Link href={receipt} className="inline-flex items-center gap-1 text-[13px] text-blue hover:underline">
              The receipt <ChevronRight className="size-3.5" />
            </Link>
          )}
        </div>
      </div>
    );
  }
  return (
    <div className="space-y-5">
      {passed ? (
        p.execute && ["collecting", "ready", "sending"].includes(p.execute.state) ? (
          <Link href={`/${network}/sign/${p.execute.id}`} className="flex items-center justify-between gap-3 rounded-md border border-hairline px-4 py-3 text-[14px] text-ink hover:border-ink-3">
            <span>
              Passed. The stewards are signing it · {p.execute.signed} of {p.execute.signers}
            </span>
            <ChevronRight className="size-4 text-ink-3" />
          </Link>
        ) : b.signer && b.you ? (
          <div className="space-y-4">
            {lastTry}
            <p className="text-[14px] leading-5 text-ink">
              {p.lastTry ? "Still passed, still unpaid." : "Passed."} As a steward you carry it out: one transaction ends the proposal and pays exactly what was voted, {pays}.
            </p>
            <SignersPick members={b.members} threshold={b.threshold} you={b.you} value={signers} onChange={setSigners} label="Stewards who sign" />
            <p className="text-[12.5px] leading-[18px] text-ink-2">You are {b.youLabel ?? "a steward"}, a steward. The signing page shows the exact fee before anyone signs.</p>
            <Btn full busy={d.busy} onClick={() => d.draft("Connect your steward wallet.", (payer) => draftExecuteAction(network, b.slug, p.id, signers, payer))}>
              {p.lastTry ? "Carry it out again" : "Carry it out"}
            </Btn>
            <TroubleNote trouble={d.trouble} />
          </div>
        ) : (
          <div className="space-y-3">
            {lastTry}
            <p className="text-[14px] leading-5 text-ink">Passed. {possessive(b.account)} stewards carry it out {p.lastTry ? "again" : "next"}: {pays}, exactly as voted.</p>
          </div>
        )
      ) : (
        <div className="space-y-4">
          <p className="text-[14px] leading-5 text-ink">
            {p.outcome.winner === 1 ? "Voted down." : p.outcome.winner === null ? "No winner: a tie, or no votes counted." : `Yes won, but short of the ${tokenAmount(b.token, p.thresholds.execute)} it needed.`} Nothing is paid.
          </p>
          {who(b.fees.close, `Closing sends ${possessive(p.refundLabel)} ${money("lovelace", p.deposit).text} deposit home; anyone can.`)}
          <ChainActionButton network={network} slug={b.slug} full variant="quiet" action={{ kind: "close", id: p.id }} what={`Close: ${p.title}`} sentLine="Closed. The deposit went home.">
            Close it and send the deposit home
          </ChainActionButton>
        </div>
      )}
    </div>
  );
}

/** A visitor sees the count; voting is for holders, so connect only to act. */
function Visitor({ what, token }: { what: string; token: Tok }) {
  const w = useWallet();
  return (
    <p className="text-[13.5px] leading-5 text-ink-2">
      {what} {token.ticker} decide this.{" "}
      {!w.connected && (
        <button type="button" onClick={() => w.openConnect(`Connect the wallet that holds your ${token.ticker}.`)} className="text-blue hover:underline">
          Hold {token.ticker}? Connect
        </button>
      )}
    </p>
  );
}

/** Connected, with nothing free to use here: why, and the fix. */
function NoStake({ t, need, token, href, doing }: { t: (q: string | bigint) => string; need: bigint; token: Tok; href: string; doing: string }) {
  return (
    <div className="rounded-md bg-raised px-4 py-3 text-[13.5px] leading-5">
      <p className="text-ink">
        To {doing}, you need {t(need)} or more staked that isn&apos;t already behind this proposal.
      </p>
      <Link href={href} className="mt-1 inline-flex items-center gap-1 text-blue hover:underline">
        Stake {token.ticker} to {doing} <ChevronRight className="size-3.5" />
      </Link>
      {token.unit === PREPROD_LEAF && href.startsWith("/preprod/") && (
        <TestFunds network="preprod" compact stakeHref={href} className="mt-4 border-t border-hairline pt-3" />
      )}
    </div>
  );
}
