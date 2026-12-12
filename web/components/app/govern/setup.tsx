"use client";

// Govern's setup (GOV-01, ACC-02's Community): four steps that hand an account to its token holders,
// each read from the chain and done by the signers in order. 1. The token: its terms, a seed at the
// account's store, a change that lets the wallet take it, then the mint of the whole supply into the
// account. 2. The holders' tokens, a payment. 3. The vote: thresholds and lengths, opened in one
// transaction, its scripts published at the store. 4. The switch to Community, a change with notice.

import Link from "next/link";
import { useState } from "react";
import { governItemAction } from "@/lib/actions";
import { Check, ChevronRight } from "lucide-react";
import { listWords, money, parseAmount, quantity } from "@/lib/format";
import { DotBar } from "@/components/yk/dots";
import { type Network } from "@/lib/networks";
import type { GovernView } from "@/lib/server/govern";
import { cn } from "@/lib/utils";
import { ChainActionButton, defaultSigners, SignersPick, TroubleNote, useDraftItem } from "../chain-action";
import { ChangeSteps } from "../change-steps";
import { Btn, TextField } from "../form";

export type Base = {
  network: Network;
  slug: string;
  g: GovernView;
  you: string | null;
  signer: boolean;
  overseer: boolean;
  members: { key: string; label: string; address: string | null }[];
  threshold: number;
  account: string;
  /** The account's page ("/devnet/shea-growers"): people, items and the vote's terms link from here. */
  base: string;
  /** The last fee each one-wallet step was built with here (lovelace), or null before one was. */
  fees: { seed: string | null; open: string | null; store: string | null };
};

/** "SHEA 1,000,000": the token's amounts, unit first, with separators, before and after it has a unit. */
const tokenWords = (g: GovernView, q: string | bigint) => money(g.token?.unit ?? "", q, { ticker: g.token?.ticker ?? "", decimals: g.token?.decimals ?? 0 }).text;

/** Who pays a one-wallet step, and roughly what. */
const walletFee = (fee: string | null) => (fee ? `Network fee about ${money("lovelace", fee).text}, from your wallet.` : "Your wallet shows the network fee before you sign.");

const STEP_STATE = { todo: "next", doing: "now", done: "done" } as const;

export function GovernSetup(p: Base) {
  const { g } = p;
  const order = ["token", "holders", "vote", "switch"] as const;
  const firstOpen = order.find((k) => g.steps[k] !== "done") ?? null;
  // A done step folds to one line: what it made, and the link to it.
  const doneLine: Partial<Record<(typeof order)[number], React.ReactNode>> = {
    token: g.token ? (
      <>
        {tokenWords(g, g.token.supply)} minted · {tokenWords(g, g.token.inWallet)} in the account
        {g.mintItem && (
          <>
            {" · "}
            <Link href={`/${p.network}/sign/${g.mintItem.id}`} className="text-blue hover:underline">
              the mint
            </Link>
          </>
        )}
      </>
    ) : null,
    holders: g.token ? (
      <>
        {!g.token.holders.length&&"Entire initial supply allocated to the project"}
        {g.token.holders.map((h, i, all) => (
          <span key={h.address}>
            {i > 0 && (i === all.length - 1 ? " and " : ", ")}
            <Link href={`${p.base}/people#payees`} className="text-blue hover:underline">
              {h.label || "a holder"}
            </Link>{" "}
            {tokenWords(g, h.amount)}
          </span>
        ))}
        {g.handoutItem && (
          <>
            {" · "}
            <Link href={`/${p.network}/sign/${g.handoutItem.id}`} className="text-blue hover:underline">
              the payment
            </Link>
          </>
        )}
      </>
    ) : null,
    vote: g.dao ? (
      <>
        yes needs {tokenWords(g, g.dao.thresholds.execute)} to pass ·{" "}
        <a href="#terms" className="text-blue hover:underline">
          its terms
        </a>
      </>
    ) : null,
  };
  const titles: Record<(typeof order)[number], [string, string]> = {
    token: ["The token", "Its own token, with a closed supply: one mint, into the account, then never again."],
    holders: ["The holders' tokens", "A payment from the account gives each first holder their share."],
    vote: ["The vote", "How much stake it takes to propose, to accept a draft and to carry a vote, and how long each phase lasts."],
    switch: ["The switch", "A change, in public with its notice: from then on only a passed vote moves money, and the stewards carry it out."],
  };
  return (
    <ol className="space-y-3">
      {order.map((k, i) => {
        const st = g.steps[k];
        const open = k === firstOpen;
        if (st === "done")
          return (
            <li key={k} className="flex items-start gap-3 rounded-[14px] border border-hairline px-5 py-3.5">
              <span aria-hidden className="mt-[2px] grid size-5 shrink-0 place-items-center rounded-[5px] bg-ink text-on-primary">
                <Check className="size-3" strokeWidth={3} />
              </span>
              <div className="min-w-0 flex-1 text-[14px] leading-5">
                <span className="text-ink">{titles[k][0]}</span>
                {doneLine[k] && <span className="mt-0.5 block font-mono text-[12px] text-ink-2">{doneLine[k]}</span>}
              </div>
            </li>
          );
        return (
          <li key={k} className={cn("rounded-[18px] p-5 sm:p-6", open ? "bg-raised" : "border border-hairline")}>
            <div className="flex items-start gap-3">
              <span
                aria-hidden
                className={cn(
                  "mt-[3px] grid size-5 shrink-0 place-items-center rounded-[5px] font-mono text-[11px]",
                  open ? "bg-ink text-on-primary" : "border-2 border-dot-empty text-ink-2",
                )}
              >
                {i + 1}
              </span>
              <div className="min-w-0 flex-1">
                <div className={cn("text-[16px] tracking-[-0.01em]", STEP_STATE[st] === "next" && !open ? "text-ink-3" : "text-ink")}>
                  {titles[k][0]}
                </div>
                <p className="mt-1 text-pretty text-[13.5px] leading-5 text-ink-2">{titles[k][1]}</p>
                {open && (
                  <div className="mt-5">
                    {!p.signer ? (
                      <p className="text-[13.5px] text-ink-2">The account&apos;s signers take this step.</p>
                    ) : k === "token" || k === "holders" ? (
                      <Link className="pill primary" href={p.base+"/launch"}>Continue in Launchpad <ChevronRight size={15}/></Link>
                    ) : k === "vote" && !g.dao && BigInt(g.circulating)<=0n?(
                      <p>Distribute some tokens to voters first. <Link className="underline" href={p.base+"/pay?new=1"}>Plan a payment</Link></p>
                    ) : k === "vote" ? (
                      <VoteStep {...p} />
                    ) : (
                      <SwitchStep {...p} />
                    )}
                  </div>
                )}
              </div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

// ---- 1 the token ---------------------------------------------------------------------------------

export function TokenStep(p: Base) {
  const { g } = p;
  if (g.tokenStep === "form") return null;
  if (g.tokenStep === "seed")
    return (
      <div className="space-y-3">
        <p className="text-[13.5px] leading-5 text-ink-2">
          {g.token!.name}, {tokenWords(g, g.token!.supply)} in all. Your wallet deposits 2 ADA to reserve the token’s identity. The deposit goes to the project when the supply is issued.
        </p>
        <p className="text-[12.5px] leading-[18px] text-ink-2">One wallet, no other signatures. {walletFee(p.fees.seed)}</p>
        <ChainActionButton network={p.network} slug={p.slug} action={{ kind: "launch-seed" }} what={`Reserve ${g.token!.ticker} · 2 ADA deposit`} sentLine="Done. The token is fixed.">
          Review 2 ADA deposit
        </ChainActionButton>
      </div>
    );
  if (g.tokenStep === "allow")
    return g.allowChange ? (
      <div className="space-y-3">
        <p className="text-[13.5px] leading-5 text-ink-2">The change allows deposits of {g.token!.ticker}{g.token!.holders.length ? " and lists its first holders as payees" : ""}.</p>
        <ChangeSteps network={p.network} slug={p.slug} change={g.allowChange} you={p.you} overseer={p.overseer} />
      </div>
    ) : (
      <ItemButton {...p} which="token-change" label={`Review ${g.token!.ticker} policy`} line={`Update the project rules to accept ${g.token!.ticker}${g.token!.holders.length ? " and list the recipients as payees" : ""}. The account’s public notice period applies.`} />
    );
  if (g.tokenStep === "mint")
    return g.mintItem && ["collecting", "ready", "sending"].includes(g.mintItem.state) ? (
      <Link href={`/${p.network}/sign/${g.mintItem.id}`} className="inline-flex items-center gap-1 text-[14px] text-blue hover:underline">
        The mint waits for signatures · open <ChevronRight className="size-3.5" />
      </Link>
    ) : (
      <ItemButton {...p} which="mint" label={`Review issuance of ${tokenWords(g, g.token!.supply)}`} line="The full supply will be minted once into the project account along with the 2 ADA deposit." />
    );
  return null;
}

// ---- 2 the holders' tokens -----------------------------------------------------------------------

export function HoldersStep(p: Base) {
  const { g } = p;
  if (g.handoutItem && ["collecting", "ready", "sending"].includes(g.handoutItem.state))
    return (
      <Link href={`/${p.network}/sign/${g.handoutItem.id}`} className="inline-flex items-center gap-1 text-[14px] text-blue hover:underline">
        The holders&apos; payment waits for signatures · open <ChevronRight className="size-3.5" />
      </Link>
    );
  return (
    <ItemButton
      {...p}
      which="handout"
      label={`Give the holders their ${g.token?.ticker ?? "tokens"}`}
      line={
        <>
          {g.token?.holders.map((h, i, all) => (
            <span key={h.address}>
              {i > 0 && (i === all.length - 1 ? " and " : ", ")}
              <Link href={`${p.base}/people#payees`} className="text-blue hover:underline">
                {h.label || "a holder"}
              </Link>{" "}
              <span className="font-mono text-[12.5px]">{tokenWords(g, h.amount)}</span>
            </span>
          ))}
          . A payment from the account, checked against every rule; the signing page shows its exact fee.
        </>
      }
    />
  );
}

// ---- 3 the vote ----------------------------------------------------------------------------------

function VoteStep(p: Base) {
  const { g } = p;
  if (!g.dao) return <DaoForm {...p} />;
  const part = Math.min(g.dao.stored + 1, g.dao.toStore);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <DotBar total={g.dao.toStore} filled={g.dao.stored} dot={10} gap={4} label={`${g.dao.stored} of ${g.dao.toStore} parts on chain`} />
        <span className="font-mono text-[12px] text-ink-2">
          {g.dao.stored} of {g.dao.toStore} parts on chain
        </span>
      </div>
      <p className="text-pretty text-[13.5px] leading-5 text-ink-2">
        Its terms are set. The vote&apos;s rules now go on chain in {g.dao.toStore} parts, once, so each vote later stays small and cheap. Each is one transaction from your wallet, no other signatures; each part&apos;s small deposit stays at the account&apos;s store while the vote runs. Holders can stake once every part is on chain.
      </p>
      <p className="text-[12.5px] leading-[18px] text-ink-2">{walletFee(p.fees.store)}</p>
      <ChainActionButton network={p.network} slug={p.slug} action={{ kind: "dao-store" }} what={`Set up the vote on chain, part ${part} of ${g.dao.toStore}`} sentLine="That part is on chain.">
        Set up the vote · part {part} of {g.dao.toStore}
      </ChainActionButton>
    </div>
  );
}

function DaoForm({ network, slug, g, fees }: Base) {
  const supply=BigInt(g.token!.supply);
  const precision=g.token!.decimals;
  const raw=(input:string)=>/^\d+(?:\.\d+)?$/.test(input)?parseAmount(input,precision)??0n:0n;
  const display=(n:bigint)=>quantity(n,precision).replace(/,/g,"");
  // What could ever vote: the holders' tokens, not what the account keeps.
  const holders = g.token?.holders ?? [];
  const held = BigInt(g.circulating);
  const pct = (n: bigint) => display((supply * n) / 100n || 1n);
  const short = network === "devnet";
  const [create, setCreate] = useState(pct(1n));
  const [cosign, setCosign] = useState(pct(1n));
  const [accept, setAccept] = useState(pct(5n));
  const [vote, setVote] = useState("1");
  const [execute, setExecute] = useState(pct(10n));
  const [draft, setDraft] = useState(short ? "4" : "15");
  const [voting, setVoting] = useState(short ? "4" : "30");
  const [tally, setTally] = useState(short ? "3" : "10");
  const t = g.token?.ticker ?? "";
  const n = (v: string) => Number(v);
  const whole=(x:string)=>raw(x)>0n;
  // The refusal, and the fields that cause it: each is marked, and the line by the button says why.
  const [problem, at]: [string | null, string[]] = ![create, cosign, accept, vote, execute].every(whole)
    ? ["Enter positive thresholds within the token’s precision.", (["create", "cosign", "accept", "vote", "execute"] as const).filter((k) => !whole({ create, cosign, accept, vote, execute }[k]))]
    : raw(cosign) > raw(accept)
      ? ["Co-signing can't ask for more than accepting.", ["cosign", "accept"]]
      : raw(execute) > supply
        ? ["The quorum can't exceed the supply.", ["execute"]]
        : held > 0n && raw(execute) > held
          ? [`No vote could pass: holders hold ${tokenWords(g, held)}, less than ${tokenWords(g, raw(execute))}.`, ["execute"]]
          : [draft, voting, tally].some((x) => !(n(x) >= 1))
            ? ["Each phase lasts at least a minute.", (["draft", "voting", "tally"] as const).filter((k) => !(n({ draft, voting, tally }[k]) >= 1))]
            : [null, []];
  const bad = (k: string) => at.includes(k);
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <TextField label={`To propose (${t} staked)`} value={create} onChange={setCreate} inputMode="decimal" invalid={bad("create")} />
        <TextField label={`To co-sign a draft (${t})`} value={cosign} onChange={setCosign} inputMode="decimal" invalid={bad("cosign")} />
        <TextField label={`To accept a draft (${t} behind it)`} value={accept} onChange={setAccept} inputMode="decimal" invalid={bad("accept")} />
        <TextField label={`To vote (${t} staked)`} value={vote} onChange={setVote} inputMode="decimal" invalid={bad("vote")} />
        <TextField
          label={`To pass: yes needs (${t})`}
          value={execute}
          onChange={setExecute}
          inputMode="decimal"
          className="sm:col-span-2"
          invalid={bad("execute")}
          hint={
            held > 0n && whole(execute) && raw(execute) <= held
              ? `Holders hold ${tokenWords(g, held)}; the account keeps the rest. Yes passes at ${tokenWords(g, raw(execute))}, ${Math.round(Number((raw(execute) * 1000n) / held) / 10)}% of what holders hold.`
              : held > 0n
                ? `Holders hold ${tokenWords(g, held)}; the account keeps the rest. The winning side's stake must reach this.`
                : "The quorum: the winning side's stake must reach this."
          }
        />
      </div>
      {(() => {
        // One holder who could pass a vote alone is worth knowing before the vote opens.
        const big = whole(execute) ? holders.filter((h) => BigInt(h.amount) >= raw(execute)) : [];
        return big.length > 0 ? (
          <p className="rounded-md bg-waiting/10 px-3.5 py-2.5 text-[13px] leading-[19px] text-ink">
            {listWords(big.map((h) => `${h.label || "a holder"} (${tokenWords(g, h.amount)})`), "and").replace(/^a /, "A ")} received an initial allocation large enough to pass a vote alone. Check current holdings before choosing the quorum.
          </p>
        ) : null;
      })()}
      <fieldset>
        <legend className="t-label mb-2">Each phase, in minutes</legend>
        <div className="grid grid-cols-3 gap-3">
          <TextField label="Draft" value={draft} onChange={setDraft} inputMode="numeric" invalid={bad("draft")} />
          <TextField label="Voting" value={voting} onChange={setVoting} inputMode="numeric" invalid={bad("voting")} />
          <TextField label="Count" value={tally} onChange={setTally} inputMode="numeric" invalid={bad("tally")} />
        </div>
      </fieldset>
      {short && <p className="text-[12.5px] leading-[18px] text-ink-2">Short windows for this test network; a real project picks days.</p>}
      <p className="text-[12.5px] leading-[18px] text-ink-2">
        One wallet, no other signatures: it puts ₳ 3 or more of your ada into the record that holds the vote&apos;s settings. {walletFee(fees.open)}
      </p>
      {problem && <p className="text-[12.5px] text-ink-3">{problem}</p>}
      <ChainActionButton
        network={network}
        slug={slug}
        disabled={!!problem}
        action={{ kind: "dao-open", terms: { create:String(raw(create)), cosign:String(raw(cosign)), accept:String(raw(accept)), vote:String(raw(vote)), execute:String(raw(execute)), draftMin: n(draft), votingMin: n(voting), tallyMin: n(tally) } }}
        what={`Open the ${t} vote`}
        sentLine="Terms set. The vote goes on chain next, in parts."
      >
        Set the vote&apos;s terms
      </ChainActionButton>
    </div>
  );
}

// ---- 4 the switch --------------------------------------------------------------------------------

function SwitchStep(p: Base) {
  const { g } = p;
  if (g.switchChange) return <ChangeSteps network={p.network} slug={p.slug} change={g.switchChange} you={p.you} overseer={p.overseer} />;
  return (
    <ItemButton
      {...p}
      which="switch"
      label="Propose the switch"
      line="From then on only a passed vote moves money. It drops the payee list too: each passed vote names exactly what it pays, and the account refuses anything else."
    />
  );
}

// ---- shared ----------------------------------------------------------------------------------------

function ItemButton({ network, slug, you, members, threshold, which, label, line }: Base & { which: "token-change" | "mint" | "handout" | "switch"; label: string; line: React.ReactNode }) {
  const [signers, setSigners] = useState(() => (you ? defaultSigners(members, threshold, you) : []));
  const d = useDraftItem(network);
  return (
    <div className="space-y-3">
      <p className="text-pretty text-[13.5px] leading-5 text-ink-2">{line}</p>
      {you && <SignersPick members={members} threshold={threshold} you={you} value={signers} onChange={setSigners} />}
      <Btn busy={d.busy} onClick={() => d.draft("Connect the wallet you signed in with.", (payer) => governItemAction(network, slug, which, signers, payer))}>
        {label}
      </Btn>
      <TroubleNote trouble={d.trouble} />
    </div>
  );
}
