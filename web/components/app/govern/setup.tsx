"use client";

// Govern's setup (GOV-01, ACC-02's Community): four steps that hand an account to its token holders,
// each read from the chain and done by the signers in order. 1. The token: its terms, a seed at the
// account's store, a change that lets the wallet take it, then the mint of the whole supply into the
// account. 2. The holders' tokens, a payment. 3. The vote: thresholds and lengths, opened in one
// transaction, its scripts published at the store. 4. The switch to Community, a change with notice.

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { governItemAction, saveTokenAction } from "@/lib/actions";
import { addressProblem, decodeAddress } from "@/lib/address";
import { money, parseAmount } from "@/lib/format";
import { NETWORK, type Network } from "@/lib/networks";
import type { GovernView } from "@/lib/server/govern";
import { cn } from "@/lib/utils";
import { ChainActionButton, defaultSigners, SignersPick, TroubleNote, type Trouble, useDraftItem } from "../chain-action";
import { ChangeSteps } from "../change-steps";
import { Btn, TextField } from "../form";

type Base = {
  network: Network;
  slug: string;
  g: GovernView;
  you: string | null;
  signer: boolean;
  overseer: boolean;
  members: { key: string; label: string; address: string | null }[];
  threshold: number;
  account: string;
};

const STEP_STATE = { todo: "next", doing: "now", done: "done" } as const;

export function GovernSetup(p: Base) {
  const { g } = p;
  const order = ["token", "holders", "vote", "switch"] as const;
  const firstOpen = order.find((k) => g.steps[k] !== "done") ?? null;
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
        return (
          <li key={k} className={cn("rounded-[18px] p-5 sm:p-6", open ? "bg-raised" : "border border-hairline")}>
            <div className="flex items-start gap-3">
              <span
                aria-hidden
                className={cn(
                  "mt-[3px] grid size-5 shrink-0 place-items-center rounded-[5px] font-mono text-[11px]",
                  st === "done" ? "bg-ink text-on-primary" : open ? "bg-blue text-white" : "border-2 border-dot-empty text-ink-3",
                )}
              >
                {i + 1}
              </span>
              <div className="min-w-0 flex-1">
                <div className={cn("text-[16px] tracking-[-0.01em]", STEP_STATE[st] === "next" && !open ? "text-ink-3" : "text-ink")}>
                  {titles[k][0]}
                  {st === "done" && <span className="ml-2 font-mono text-[11px] uppercase tracking-[0.06em] text-kept-text">done</span>}
                </div>
                <p className="mt-1 text-pretty text-[13.5px] leading-5 text-ink-2">{titles[k][1]}</p>
                {open && (
                  <div className="mt-5">
                    {!p.signer ? (
                      <p className="text-[13.5px] text-ink-3">The account&apos;s signers take this step.</p>
                    ) : k === "token" ? (
                      <TokenStep {...p} />
                    ) : k === "holders" ? (
                      <HoldersStep {...p} />
                    ) : k === "vote" ? (
                      <VoteStep {...p} />
                    ) : (
                      <SwitchStep {...p} />
                    )}
                  </div>
                )}
                {st === "done" && k === "token" && g.token && (
                  <p className="mt-2 font-mono text-[12px] text-ink-3">
                    {g.token.supply} {g.token.ticker} · {money(g.token.unit ?? "", g.token.inWallet, { ticker: g.token.ticker, decimals: g.token.decimals }).text} in the account
                  </p>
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

function TokenStep(p: Base) {
  const { g } = p;
  if (g.tokenStep === "form") return <TokenForm {...p} />;
  if (g.tokenStep === "seed")
    return (
      <div className="space-y-3">
        <p className="text-[13.5px] leading-5 text-ink-2">
          {g.token!.name} ({g.token!.ticker}), {g.token!.supply} in all. First a seed: ₳ 2 at the account&apos;s store, which fixes the token&apos;s policy forever.
        </p>
        <ChainActionButton network={p.network} slug={p.slug} action={{ kind: "launch-seed" }} what={`Seed ${g.token!.ticker}'s policy`} sentLine="Seeded. The policy is fixed.">
          Send the seed
        </ChainActionButton>
      </div>
    );
  if (g.tokenStep === "allow")
    return g.allowChange ? (
      <div className="space-y-3">
        <p className="text-[13.5px] leading-5 text-ink-2">A change lets the account take {g.token!.ticker}{g.token!.holders.length ? " and lists its first holders as payees" : ""}.</p>
        <ChangeSteps network={p.network} slug={p.slug} change={g.allowChange} you={p.you} overseer={p.overseer} />
      </div>
    ) : (
      <ItemButton {...p} which="token-change" label={`Propose taking ${g.token!.ticker}`} line={`The account takes only the tokens its rules list. A change adds ${g.token!.ticker}${g.token!.holders.length ? " and lists the holders as payees" : ""}; it waits the account's notice, in public.`} />
    );
  if (g.tokenStep === "mint")
    return g.mintItem && ["collecting", "ready", "sending"].includes(g.mintItem.state) ? (
      <Link href={`/${p.network}/sign/${g.mintItem.id}`} className="text-[14px] text-blue hover:underline">
        The mint waits for signatures · open
      </Link>
    ) : (
      <ItemButton {...p} which="mint" label={`Mint ${g.token!.supply} ${g.token!.ticker}`} line="The whole supply, once, into the account. The policy refuses any second mint." />
    );
  return null;
}

function TokenForm({ network, slug, members, account }: Base) {
  const router = useRouter();
  const ticker0 = account.replace(/[^A-Za-z0-9]/g, "").slice(0, 4).toUpperCase() || "VOTE";
  const [name, setName] = useState(account.slice(0, 28));
  const [ticker, setTicker] = useState(ticker0);
  const [supply, setSupply] = useState("1000000");
  const people = members.filter((m) => m.address);
  const [holders, setHolders] = useState(() =>
    people.map((m) => ({ address: m.address!, label: m.label, amount: String(Math.floor(600000 / Math.max(1, people.length))) })),
  );
  const [busy, setBusy] = useState(false);
  const [trouble, setTrouble] = useState<Trouble | null>(null);
  const total = holders.reduce((s, h) => s + (parseAmount(h.amount, 0) ?? 0n), 0n);
  const sup = parseAmount(supply, 0);
  const bad = (a: string) => {
    const d = decodeAddress(a.trim());
    return !d || d.networkId !== NETWORK[network].networkId || !d.keyPayment;
  };
  const problem =
    !name.trim() || new TextEncoder().encode(name.trim()).length > 28
      ? "A name of at most 28 bytes."
      : !/^[A-Z0-9]{2,9}$/.test(ticker)
        ? "A ticker of 2 to 9 letters or digits."
        : sup === null || sup <= 0n
          ? "A supply above zero."
          : holders.length === 0
            ? "At least one holder: the vote needs someone to stake."
            : holders.some((h) => bad(h.address))
              ? "Each holder needs a wallet address on this network."
              : holders.some((h) => (parseAmount(h.amount, 0) ?? 0n) <= 0n)
                ? "Give each holder more than nothing."
                : total > sup
                  ? "The holders' tokens add up to more than the supply."
                  : null;
  const save = async () => {
    setBusy(true);
    setTrouble(null);
    const r = await saveTokenAction(network, slug, { name: name.trim(), ticker, decimals: 0, supply: sup!.toString(), holders: holders.map((h) => ({ ...h, amount: (parseAmount(h.amount, 0) ?? 0n).toString() })) });
    setBusy(false);
    if (!r.ok) return setTrouble({ title: "Not saved", message: r.error, fix: null });
    router.refresh();
  };
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-[1fr_140px_160px]">
        <TextField label="Name" value={name} onChange={setName} maxLength={28} />
        <TextField label="Ticker" value={ticker} onChange={(v) => setTicker(v.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 9))} mono />
        <TextField label="Supply" value={supply} onChange={setSupply} inputMode="decimal" />
      </div>
      <fieldset>
        <legend className="t-label mb-2">First holders</legend>
        <ul className="space-y-2">
          {holders.map((h, i) => (
            <li key={i} className="grid grid-cols-1 gap-2 rounded-[12px] border border-hairline p-3 sm:grid-cols-[120px_1fr_130px_auto] sm:items-end">
              <TextField label="Name" value={h.label} onChange={(v) => setHolders((s) => s.map((x, j) => (j === i ? { ...x, label: v } : x)))} />
              <TextField label="Address" value={h.address} mono onChange={(v) => setHolders((s) => s.map((x, j) => (j === i ? { ...x, address: v } : x)))} error={h.address.trim() ? addressProblem(h.address, network, { who: "A holder" }) : null} />
              <TextField label={ticker || "Amount"} value={h.amount} inputMode="decimal" onChange={(v) => setHolders((s) => s.map((x, j) => (j === i ? { ...x, amount: v } : x)))} />
              <Btn variant="ghost" aria-label={`Remove ${h.label || "holder"}`} onClick={() => setHolders((s) => s.filter((_, j) => j !== i))}>
                Remove
              </Btn>
            </li>
          ))}
        </ul>
        <Btn variant="quiet" className="mt-2" onClick={() => setHolders((s) => [...s, { address: "", label: "", amount: "" }])}>
          Add a holder
        </Btn>
        <p className="mt-2 font-mono text-[11.5px] text-ink-3">
          {total.toString()} to holders · {sup !== null && sup >= total ? (sup - total).toString() : "0"} stays in the account
        </p>
      </fieldset>
      <TroubleNote trouble={trouble} />
      {problem && <p className="text-[12.5px] text-ink-3">{problem}</p>}
      <Btn busy={busy} disabled={!!problem} onClick={save}>
        Save the token
      </Btn>
    </div>
  );
}

// ---- 2 the holders' tokens -----------------------------------------------------------------------

function HoldersStep(p: Base) {
  const { g } = p;
  if (g.handoutItem && ["collecting", "ready", "sending"].includes(g.handoutItem.state))
    return (
      <Link href={`/${p.network}/sign/${g.handoutItem.id}`} className="text-[14px] text-blue hover:underline">
        The handout waits for signatures · open
      </Link>
    );
  return (
    <ItemButton
      {...p}
      which="handout"
      label={`Give the holders their ${g.token?.ticker ?? "tokens"}`}
      line={`${g.token?.holders.map((h) => `${h.label || "a holder"} ${h.amount}`).join(", ")}. It goes through the payment flow, checked against every rule.`}
    />
  );
}

// ---- 3 the vote ----------------------------------------------------------------------------------

function VoteStep(p: Base) {
  const { g } = p;
  if (!g.dao) return <DaoForm {...p} />;
  return (
    <div className="space-y-3">
      <p className="text-[13.5px] leading-5 text-ink-2">
        The vote is open. Its {g.dao.toStore} scripts go to the account&apos;s store once, so every later transaction stays small: {g.dao.stored} of {g.dao.toStore} published.
      </p>
      <ChainActionButton network={p.network} slug={p.slug} action={{ kind: "dao-store" }} what="Publish the vote's scripts" sentLine="Published.">
        Publish the next scripts
      </ChainActionButton>
    </div>
  );
}

function DaoForm({ network, slug, g }: Base) {
  const supply = BigInt(g.token?.supply ?? "1000000");
  const pct = (n: bigint) => ((supply * n) / 100n || 1n).toString();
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
  const problem =
    [create, cosign, accept, vote, execute].some((x) => !/^\d+$/.test(x) || BigInt(x) <= 0n)
      ? "Every threshold is a whole number above zero."
      : BigInt(cosign) > BigInt(accept)
        ? "Co-signing can't ask for more than accepting."
        : BigInt(execute) > supply
          ? "The quorum can't exceed the supply."
          : [draft, voting, tally].some((x) => !(n(x) >= 1))
            ? "Each phase lasts at least a minute."
            : null;
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <TextField label={`To propose (${t} staked)`} value={create} onChange={setCreate} inputMode="decimal" />
        <TextField label={`To co-sign a draft (${t})`} value={cosign} onChange={setCosign} inputMode="decimal" />
        <TextField label={`To accept a draft (${t} behind it)`} value={accept} onChange={setAccept} inputMode="decimal" />
        <TextField label={`To vote (${t} staked)`} value={vote} onChange={setVote} inputMode="decimal" />
        <TextField label={`To carry a vote: the winner needs (${t})`} value={execute} onChange={setExecute} inputMode="decimal" className="sm:col-span-2" hint={`The quorum: the winning side's stake must reach this, of ${supply} in all.`} />
      </div>
      <div className="grid grid-cols-3 gap-3">
        <TextField label="Draft (min)" value={draft} onChange={setDraft} inputMode="numeric" />
        <TextField label="Voting (min)" value={voting} onChange={setVoting} inputMode="numeric" />
        <TextField label="Count (min)" value={tally} onChange={setTally} inputMode="numeric" />
      </div>
      {short && <p className="text-[12.5px] leading-[18px] text-ink-3">Minutes, so a walk on the devnet sees a vote through; a real project picks days.</p>}
      {problem && <p className="text-[12.5px] text-ink-3">{problem}</p>}
      <ChainActionButton
        network={network}
        slug={slug}
        disabled={!!problem}
        action={{ kind: "dao-open", terms: { create, cosign, accept, vote, execute, draftMin: n(draft), votingMin: n(voting), tallyMin: n(tally) } }}
        what={`Open the ${t} vote`}
        sentLine="The vote is open. Its scripts publish next."
      >
        Open the vote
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
      label="Propose the switch to the holders' vote"
      line="It drops the payee list too: each passed vote names its outputs exactly, and the chain checks them."
    />
  );
}

// ---- shared ----------------------------------------------------------------------------------------

function ItemButton({ network, slug, you, members, threshold, which, label, line }: Base & { which: "token-change" | "mint" | "handout" | "switch"; label: string; line: string }) {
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
