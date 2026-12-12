"use client";

// What holders do in Govern (GOV-02, GOV-04, GOV-05, GOV-06): stake the token (each stake is its own
// position: one that proposed or voted is locked to that proposal until it ends, so stake again to
// do more at once), propose "pay once" with its outputs fixed, then, on the proposal's page, co-sign
// and accept the draft, vote, end the voting, count, and execute or close.

import { useState } from "react";
import { draftExecuteAction } from "@/lib/actions";
import { addressProblem, decodeAddress, shortAddress } from "@/lib/address";
import { money, parseAmount, quantity, tokenAmount } from "@/lib/format";
import { NETWORK, type Network } from "@/lib/networks";
import type { GovernView, ProposalView, StakeView } from "@/lib/server/govern";
import { cn } from "@/lib/utils";
import { ChainActionButton, defaultSigners, SignersPick, TroubleNote, useDraftItem } from "../chain-action";
import { Btn, Segmented, TextField } from "../form";
import { Left } from "../live-time";
import { SheetButton, SheetFooter, SheetScroll } from "../sheet";

type Tok = { unit: string; ticker: string; decimals: number };

// ---- staking ---------------------------------------------------------------------------------------

export function StakeBox({ network, slug, token, mine, now, held }: { network: Network; slug: string; token: Tok; mine: StakeView[]; now: number; held?: string | null }) {
  const [amount, setAmount] = useState("");
  const q = parseAmount(amount, token.decimals);
  return (
    <div className="space-y-5">
      <div>
        <div className="t-label">Stake {token.ticker}</div>
        <p className="mt-1 text-pretty text-[13px] leading-[19px] text-ink-2">Staked tokens propose and vote. Take them back any time no proposal holds them.</p>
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
              return (
                <li key={s.ref} className="text-[13.5px] leading-5">
                  <div className="flex items-center justify-between gap-3">
                    <span className="font-mono text-ink">{tokenAmount(token, s.amount)}</span>
                    {locked.length === 0 ? (
                      <ChainActionButton network={network} slug={slug} variant="ghost" action={{ kind: "unstake", ref: s.ref }} what={`Take back ${tokenAmount(token, s.amount)}`} sentLine="Back in your wallet.">
                        Take back
                      </ChainActionButton>
                    ) : (
                      <span className="text-[12.5px] text-ink-3">
                        held until <Left to={Math.max(...locked.map((l) => l.until))} refresh={false} />
                      </span>
                    )}
                  </div>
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

type Row = { address: string; unit: string; amount: string };

export function NewProposalButton(props: { network: Network; slug: string; g: GovernView; account: string; balances: { unit: string; quantity: string }[]; payees: { address: string; label: string }[] }) {
  return (
    <SheetButton label="New proposal" kicker={`${props.account} · pay once`} title="Propose a payment">
      {(close) => <NewProposal {...props} close={close} />}
    </SheetButton>
  );
}

function NewProposal({ network, slug, g, balances, payees, close }: { network: Network; slug: string; g: GovernView; account: string; balances: { unit: string; quantity: string }[]; payees: { address: string; label: string }[]; close: () => void }) {
  const tok = g.token!;
  const units = ["lovelace", ...(tok.unit ? [tok.unit] : [])];
  const word = (u: string) => (u === "lovelace" ? "₳" : tok.ticker);
  const dec = (u: string) => (u === "lovelace" ? 6 : tok.decimals);
  const [title, setTitle] = useState("");
  const [link, setLink] = useState("");
  const [rows, setRows] = useState<Row[]>([{ address: payees[0]?.address ?? "", unit: "lovelace", amount: "" }]);
  const parsed = rows.map((r) => ({ ...r, q: parseAmount(r.amount, dec(r.unit)), ok: (() => {
    const a = decodeAddress(r.address.trim());
    return !!a && a.networkId === NETWORK[network].networkId;
  })() }));
  const asked = new Map<string, bigint>();
  for (const r of parsed) if (r.q) asked.set(r.unit, (asked.get(r.unit) ?? 0n) + r.q);
  const held = new Map(balances.map((b) => [b.unit, BigInt(b.quantity)]));
  const short = [...asked].find(([u, q]) => (held.get(u) ?? 0n) < q);
  const problem = !title.trim()
    ? "Give it a title."
    : parsed.some((r) => !r.ok)
      ? "Each payee needs an address on this network."
      : parsed.some((r) => r.q === null || r.q <= 0n)
        ? "Each payment pays more than nothing."
        : short
          ? `The account holds ${money(short[0], held.get(short[0]) ?? 0n, short[0] === "lovelace" ? undefined : { ticker: tok.ticker, decimals: tok.decimals }).text}; this asks for more.`
          : null;
  const label = (a: string) => payees.find((p) => p.address === a.trim())?.label ?? (a.trim() ? shortAddress(a.trim()) : "…");
  return (
    <>
      <SheetScroll>
        <TextField label="Title" value={title} onChange={setTitle} placeholder="Pay the indexer grant" maxLength={120} />
        <TextField label="Discussion link (optional)" value={link} onChange={setLink} placeholder="https://forum…" />
        <fieldset>
          <legend className="t-label mb-2">What it pays, exactly</legend>
          <ul className="space-y-2">
            {rows.map((r, i) => (
              <li key={i} className="space-y-2 rounded-[12px] border border-hairline p-3">
                {payees.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {payees.map((p) => (
                      <button
                        key={p.address}
                        type="button"
                        onClick={() => setRows((s) => s.map((x, j) => (j === i ? { ...x, address: p.address } : x)))}
                        className={cn("rounded-full border px-2.5 py-1 text-[12.5px]", r.address === p.address ? "border-blue text-ink" : "border-hairline text-ink-2 hover:text-ink")}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                )}
                <TextField label="To" value={r.address} mono onChange={(v) => setRows((s) => s.map((x, j) => (j === i ? { ...x, address: v } : x)))} placeholder={network === "mainnet" ? "addr1…" : "addr_test1…"} error={r.address.trim() ? addressProblem(r.address, network) : null} />
                <div className="grid grid-cols-[1fr_auto] items-end gap-2">
                  <TextField label="Amount" value={r.amount} inputMode="decimal" suffix={word(r.unit)} onChange={(v) => setRows((s) => s.map((x, j) => (j === i ? { ...x, amount: v } : x)))} />
                  {units.length > 1 && (
                    <Segmented label="Asset" value={r.unit} onChange={(u) => setRows((s) => s.map((x, j) => (j === i ? { ...x, unit: u } : x)))} options={units.map((u) => ({ value: u, label: word(u) }))} />
                  )}
                </div>
                {rows.length > 1 && (
                  <Btn variant="ghost" onClick={() => setRows((s) => s.filter((_, j) => j !== i))}>
                    Remove
                  </Btn>
                )}
              </li>
            ))}
          </ul>
          <Btn variant="quiet" className="mt-2" onClick={() => setRows((s) => [...s, { address: "", unit: "lovelace", amount: "" }])}>
            Add a payee
          </Btn>
        </fieldset>
        <section className="rounded-[14px] bg-raised p-4 text-[13.5px] leading-5" aria-label="Before you propose">
          <p className="text-ink">
            {parsed.filter((r) => r.q).map((r) => `${money(r.unit, r.q!, r.unit === "lovelace" ? undefined : { ticker: tok.ticker, decimals: tok.decimals }).text} to ${label(r.address)}`).join(", ") || "Nothing yet"}, once, from the account.
          </p>
          <ul className="mt-2 space-y-1 text-ink-2">
            <li>Proposing locks {g.dao ? tokenAmount({ unit: tok.unit ?? "", ticker: tok.ticker, decimals: tok.decimals }, g.dao.thresholds.create) : "your stake"} of your own stake until it ends, and a small deposit that comes back to you.</li>
            <li>It needs {g.dao ? tokenAmount({ unit: tok.unit ?? "", ticker: tok.ticker, decimals: tok.decimals }, g.dao.thresholds.accept) : "enough"} behind it as a draft, then the winning side needs {g.dao ? tokenAmount({ unit: tok.unit ?? "", ticker: tok.ticker, decimals: tok.decimals }, g.dao.thresholds.execute) : "the quorum"}.</li>
            <li>These outputs are sealed now; the stewards can carry out only exactly these.</li>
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
            action={{ kind: "propose", title: title.trim(), link: link.trim(), pays: parsed.map((r) => ({ address: r.address.trim(), unit: r.unit, amount: (r.q ?? 0n).toString(), label: label(r.address) })) }}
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

export function Ballot({
  network,
  slug,
  p,
  token,
  you,
  signer,
  mine,
  members,
  threshold,
}: {
  network: Network;
  slug: string;
  p: ProposalView;
  token: Tok;
  you: string | null;
  signer: boolean;
  mine: StakeView[];
  members: { key: string; label: string; address?: string | null }[];
  threshold: number;
}) {
  const [choice, setChoice] = useState<0 | 1>(0);
  const [signers, setSigners] = useState(() => (you ? defaultSigners(members, threshold, you) : []));
  const d = useDraftItem(network);
  const free = mine.filter((s) => !s.locks.some((l) => l.proposal === p.id));
  const weight = free.reduce((s, x) => (BigInt(x.amount) > s ? BigInt(x.amount) : s), 0n);
  const t = (q: string | bigint) => tokenAmount(token, q);
  const cast = p.uncounted.reduce((a, v) => [v.option === 0 ? a[0] + BigInt(v.stake) : a[0], v.option === 1 ? a[1] + BigInt(v.stake) : a[1]], [0n, 0n]);
  const yes = BigInt(p.counted.yes) + cast[0];
  const no = BigInt(p.counted.no) + cast[1];
  const quorum = BigInt(p.thresholds.execute);

  if (p.phase === "draft") {
    const backed = BigInt(p.cosigned);
    const need = BigInt(p.thresholds.accept);
    return (
      <div className="space-y-5">
        <div>
          <div className="t-label">A draft · open for backing for</div>
          <div className="mt-1 font-mono text-[22px] text-ink">
            <Left to={p.bounds.draftEnd} done="closing" />
          </div>
        </div>
        <Meter value={backed} of={need} label={`${t(backed)} behind it of ${t(need)} to accept`} />
        {backed >= need ? (
          <ChainActionButton network={network} slug={slug} full action={{ kind: "accept", id: p.id }} what={`Accept the draft: ${p.title}`} sentLine="Accepted. Voting is open.">
            Accept it and open the vote
          </ChainActionButton>
        ) : (
          <ChainActionButton
            network={network}
            slug={slug}
            full
            variant="quiet"
            action={{ kind: "cosign", id: p.id }}
            what={`Back the draft: ${p.title}`}
            connect="Connect the wallet that staked."
            sentLine="Backed. Your stake counts toward accepting it."
          >
            Back it with your stake{weight > 0n ? ` (${t(weight)})` : ""}
          </ChainActionButton>
        )}
        <p className="text-[12.5px] leading-[18px] text-ink-3">Backing locks that stake until the vote ends. Once {t(need)} stands behind it, anyone can accept it.</p>
      </div>
    );
  }
  if (p.phase === "missed")
    return (
      <div className="space-y-4">
        <p className="text-[14px] leading-5 text-ink">Not enough backing before the draft closed.</p>
        <ChainActionButton network={network} slug={slug} full variant="quiet" action={{ kind: "close", id: p.id }} what={`Close the draft: ${p.title}`} sentLine="Closed. The deposit went home.">
          Close it and send the deposit home
        </ChainActionButton>
      </div>
    );
  if (p.phase === "voting")
    return (
      <div className="space-y-5">
        <div>
          <div className="t-label">Voting ends in</div>
          <div className="mt-1 font-mono text-[22px] text-ink">
            <Left to={p.bounds.votingEnd} done="closing" />
          </div>
        </div>
        <Tally yes={yes} no={no} quorum={quorum} t={t} note="cast so far" />
        <fieldset>
          <legend className="t-label mb-2">Your choice</legend>
          <div className="grid grid-cols-2 gap-2">
            {(["Yes, pay it", "No"] as const).map((w, i) => (
              <label key={w} className={cn("flex cursor-pointer items-center gap-3 rounded-md px-4 py-3 text-[15px]", choice === i ? "border-2 border-ink bg-sheet" : "border border-hairline text-ink-2 hover:border-ink-3")}>
                <input type="radio" name="vote" className="sr-only" checked={choice === i} onChange={() => setChoice(i as 0 | 1)} />
                <span className={cn("size-4 rounded-[4px]", choice === i ? "bg-ink" : "border-2 border-dot-empty")} />
                {w}
              </label>
            ))}
          </div>
        </fieldset>
        <ChainActionButton
          network={network}
          slug={slug}
          full
          action={{ kind: "vote", id: p.id, option: choice }}
          what={`Vote ${choice === 0 ? "yes" : "no"} on: ${p.title}`}
          connect="Connect the wallet that staked."
          sentLine="Voted. It is counted after the vote ends."
        >
          Vote {choice === 0 ? "yes" : "no"}
          {weight > 0n ? ` with ${t(weight)}` : ""}
        </ChainActionButton>
        <p className="text-[12.5px] leading-[18px] text-ink-3">Each stake votes once on a proposal. A stake that proposed or backed it can&apos;t vote on it: stake again to vote.</p>
      </div>
    );
  if (p.phase === "closing")
    return (
      <div className="space-y-4">
        <Tally yes={yes} no={no} quorum={quorum} t={t} note="cast" />
        <p className="text-[13.5px] leading-5 text-ink-2">Voting is over. Anyone can close it and start the count.</p>
        <ChainActionButton network={network} slug={slug} full action={{ kind: "end-voting", id: p.id }} what={`End the voting on: ${p.title}`} sentLine="Voting closed. Counting is open.">
          End the voting
        </ChainActionButton>
      </div>
    );
  if (p.phase === "counting")
    return (
      <div className="space-y-5">
        <div>
          <div className="t-label">Counting closes in</div>
          <div className="mt-1 font-mono text-[22px] text-ink">
            <Left to={p.bounds.tallyEnd} done="closed" />
          </div>
        </div>
        <Tally yes={BigInt(p.counted.yes)} no={BigInt(p.counted.no)} quorum={quorum} t={t} note={`counted · ${p.uncounted.length} vote${p.uncounted.length === 1 ? "" : "s"} still to count`} />
        {p.uncounted.length > 0 ? (
          <ChainActionButton network={network} slug={slug} full action={{ kind: "tally", id: p.id }} what={`Count votes on: ${p.title}`} sentLine="Counted. Each voter's deposit went home.">
            Count {Math.min(4, p.uncounted.length)} vote{Math.min(4, p.uncounted.length) === 1 ? "" : "s"}
          </ChainActionButton>
        ) : (
          <p className="text-[13.5px] leading-5 text-ink-2">Every vote is counted. The result is final once the count closes.</p>
        )}
      </div>
    );
  // Decided.
  const passed = p.outcome.carries && p.outcome.winner === 0;
  const ended = p.execute?.state === "confirmed";
  return (
    <div className="space-y-5">
      <Tally yes={BigInt(p.counted.yes)} no={BigInt(p.counted.no)} quorum={quorum} t={t} note="final" />
      {passed ? (
        ended ? (
          <p className="text-[14px] leading-5 text-ink">Carried out. The payment went exactly as voted.</p>
        ) : p.execute && ["collecting", "ready", "sending"].includes(p.execute.state) ? (
          <a href={`/${network}/sign/${p.execute.id}`} className="block text-[14px] text-blue hover:underline">
            The stewards are signing it · {p.execute.signed} of {p.execute.signers} · open
          </a>
        ) : signer && you ? (
          <div className="space-y-3">
            <p className="text-[13.5px] leading-5 text-ink-2">Passed. The stewards carry it out: one transaction ends the proposal and pays exactly what was voted.</p>
            <SignersPick members={members} threshold={threshold} you={you} value={signers} onChange={setSigners} label="Stewards who sign" />
            <Btn full busy={d.busy} onClick={() => d.draft("Connect your steward wallet.", (payer) => draftExecuteAction(network, slug, p.id, signers, payer))}>
              Carry it out
            </Btn>
            <TroubleNote trouble={d.trouble} />
          </div>
        ) : (
          <p className="text-[13.5px] leading-5 text-ink-2">Passed. The account&apos;s stewards carry it out next.</p>
        )
      ) : (
        <div className="space-y-3">
          <p className="text-[14px] leading-5 text-ink">
            {p.outcome.winner === 1 ? "Voted down." : p.outcome.winner === null ? "No winner: a tie, or no votes." : "The winning side didn't reach the quorum."} Nothing is paid.
          </p>
          <ChainActionButton network={network} slug={slug} full variant="quiet" action={{ kind: "close", id: p.id }} what={`Close: ${p.title}`} sentLine="Closed. The deposit went home.">
            Close it and send the deposit home
          </ChainActionButton>
        </div>
      )}
    </div>
  );
}

function Meter({ value, of, label }: { value: bigint; of: bigint; label: string }) {
  const pct = of > 0n ? Math.min(100, Number((value * 1000n) / of) / 10) : 0;
  return (
    <div>
      <div className="h-2 overflow-hidden rounded-full bg-dot-empty" role="img" aria-label={label}>
        <div className="h-full rounded-full bg-ink transition-[width] duration-500" style={{ width: `${pct}%` }} />
      </div>
      <div className="mt-2 font-mono text-[11px] text-ink-3">{label}</div>
    </div>
  );
}

function Tally({ yes, no, quorum, t, note }: { yes: bigint; no: bigint; quorum: bigint; t: (q: bigint) => string; note: string }) {
  const top = yes > quorum ? yes : quorum;
  const w = (q: bigint) => (top > 0n ? Math.min(100, Number((q * 1000n) / top) / 10) : 0);
  const mark = top > 0n ? Number((quorum * 1000n) / top) / 10 : 0;
  return (
    <div className="space-y-2.5">
      {(
        [
          ["Yes", yes, "bg-ink"],
          ["No", no, "bg-ink-3"],
        ] as const
      ).map(([k, q, c]) => (
        <div key={k}>
          <div className="flex justify-between font-mono text-[11.5px] text-ink-2">
            <span>{k}</span>
            <span className="text-ink">{t(q)}</span>
          </div>
          <div className="relative mt-1 h-2 rounded-full bg-dot-empty">
            <div className={cn("h-full rounded-full", c)} style={{ width: `${w(q)}%` }} />
            <span aria-hidden className="absolute -top-1 h-4 w-[2px] bg-blue" style={{ left: `calc(${mark}% - 1px)` }} />
          </div>
        </div>
      ))}
      <div className="font-mono text-[11px] text-ink-3">
        {note} · the blue line is the quorum, {t(quorum)}
      </div>
    </div>
  );
}

