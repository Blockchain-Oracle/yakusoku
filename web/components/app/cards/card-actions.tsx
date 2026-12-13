"use client";

// Everything done on a card's page (CARD-03, CARD-05), each for the person it belongs to, one step at
// a time: the issuer sends the first two steps; the signers sign the card's wallet, propose it as a
// payee and fund it; the overseer applies the change; the holder pays alone (over the limit is
// refused, with the amount that fits); any one signer revokes. The current step is the box's one
// primary button, with who you are and its fee above it; on phones a bar pins it to the screen.

import { ExternalLink } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { askTopUpAction, fundCardAction, proposeCardPayeeAction } from "@/lib/actions";
import { addressProblem, decodeAddress } from "@/lib/address";
import { listWords, money, moneyShort, moment, parseAmount, shortHash, possessive } from "@/lib/format";
import { cardWords } from "@/lib/item-words";
import { explorerTx, NETWORK, type Network } from "@/lib/networks";
import type { CardView } from "@/lib/server/cards";
import { cn } from "@/lib/utils";
import { Identicon } from "@/components/yk/bits";
import { Countdown } from "@/components/yk/countdown";
import { PinnedAction } from "@/components/yk/pinned-action";
import { ChainActionButton, defaultSigners, SignersPick, TroubleNote, useDraftItem } from "../chain-action";
import { ChangeSteps } from "../change-steps";
import { LinkButton } from "../ctas";
import { Btn, TextField } from "../form";
import { Left } from "../live-time";
import { useWallet } from "../wallet";

type Ctx = {
  network: Network;
  slug: string;
  c: CardView;
  you: string | null;
  issuer: boolean;
  signer: boolean;
  overseer: boolean;
  members: { key: string; label: string; address?: string | null }[];
  threshold: number;
  payees: { address: string; label: string }[];
  account: string;
  /** What the account holds in ada, for the funding field's live line. */
  accountLovelace?: string;
  /** The signed-in person's name in this account (a signer's label, or the holder's card label). */
  youLabel: string | null;
};

const STEP_WORD: Record<string, string> = { seeds: "the card's seeds", records: "the card's record", wallet: "the card's wallet" };
const periodWord = (label: string) => (label === "a day" ? "today" : label.replace(/^a /, "this ").replace(/^every .*/, "this period"));

export function CardActions(p: Ctx) {
  const { c } = p;
  if (c.state === "planned") return <Issuing {...p} />;
  if (c.state === "abandoned")
    return (
      <div className="space-y-4">
        <p className="text-[14px] leading-5 text-ink-2">
          Its steps weren&apos;t all sent in time, so the card was never issued. Nothing reached the card{p.signer ? "; issue it again with the same terms." : "; a signer can issue it again."}
        </p>
        {p.signer && (
          <LinkButton href={`/${p.network}/${p.slug}/cards/new?from=${c.id}`} className="w-full">
            Issue it again
          </LinkButton>
        )}
      </div>
    );
  if (c.state === "revoked") return <Revoked {...p} />;
  return (
    <div className="space-y-6">
      {c.state === "granting" && <Granting {...p} />}
      {p.you === c.holder.key && <HolderPay {...p} />}
      {p.signer && c.state !== "granting" && c.state !== "expired" && <Fund {...p} />}
      {p.signer && <Revoke {...p} />}
      {!p.signer && p.you !== c.holder.key && !["to-propose", "signatures", "notice", "apply", "swap"].includes(c.stage) && (
        <p className="text-[13.5px] leading-5 text-ink-2">
          {c.label} pays with it; {possessive(p.account)} signers fund and revoke it.
        </p>
      )}
    </div>
  );
}

/** Who you are, and what the step costs, above its button (DESIGN, Action box). */
function Who({ who, fee, line }: { who: string | null; fee?: string | null; line?: string }) {
  if (!who && !fee && !line) return null;
  return (
    <p className="text-[12.5px] leading-[18px] text-ink-2">
      {[who, fee ? `fee about ${moneyShort("lovelace", fee).text}` : null, line].filter(Boolean).join(" · ")}
    </p>
  );
}

/** The phone bar: what waits on you, and a button that brings the box's own controls into view. */
function Bar({ top, sub, button, onGo }: { top: string; sub: string; button: string; onGo?: () => void }) {
  const go = () => {
    onGo?.();
    const box = document.getElementById("card-action");
    box?.scrollIntoView({ behavior: "smooth", block: "center" });
    window.setTimeout(() => box?.querySelector<HTMLElement>("input, button:not([disabled])")?.focus({ preventScroll: true }), 450);
  };
  return (
    <PinnedAction until="lg">
      <div className="min-w-0 flex-1">
        <div className="truncate font-mono text-[13px] text-ink">{top}</div>
        <div className="truncate text-[12px] text-ink-2">{sub}</div>
      </div>
      <Btn onClick={go}>{button}</Btn>
    </PinnedAction>
  );
}

function Issuing({ network, slug, c, issuer, you, youLabel, members }: Ctx) {
  const step = c.steps.find((s) => s.state === "to-sign" || s.state === "sent");
  const seedsDone = c.steps.filter((x) => x.name !== "wallet").every((x) => x.state === "landed");
  if (step && step.state === "sent")
    return (
      <div className="space-y-2">
        <div className="t-label">Issuing</div>
        <p className="text-[14px] leading-5 text-ink-2">Sent {STEP_WORD[step.name]}; waiting for the next block…</p>
      </div>
    );
  if (step && step.name !== "wallet")
    return (
      <div className="space-y-3">
        <div className="t-label">Issuing, {step.name === "seeds" ? 1 : 2} of 3</div>
        <p className="text-pretty text-[14px] leading-5 text-ink">
          Send {STEP_WORD[step.name]}. {step.name === "seeds" ? "It makes the card's one-off tokens; the record goes next." : "It writes the card's terms on chain; the signers sign its wallet next."}
        </p>
        {issuer ? (
          <>
            <Who who={youLabel ? `${youLabel}, who started this card` : null} fee={step.fee} line="your wallet pays it" />
            <ChainActionButton key={step.name} network={network} slug={slug} full action={{ kind: "card-step", card: c.id, step: step.name as "seeds" | "records" }} what={`Send ${STEP_WORD[step.name]} for ${c.label}`} sentLine="Sent.">
              Send {STEP_WORD[step.name]}
            </ChainActionButton>
            <Bar top={`Send ${STEP_WORD[step.name]}`} sub={`Card ${c.number}, issuing ${step.name === "seeds" ? 1 : 2} of 3`} button="Send it" />
          </>
        ) : (
          <p className="text-[13.5px] leading-5 text-ink-2">Waiting for {you ? "the signer who started it" : "its issuer"} to send it.</p>
        )}
      </div>
    );
  // The card's wallet: an item the signers sign together.
  const w = c.walletItem;
  if (!seedsDone || !w) return <p className="text-[14px] leading-5 text-ink-2">The signers sign the card&apos;s wallet next.</p>;
  const mine = !!you && w.signerKeys.includes(you) && !w.signedKeys.includes(you);
  const waitingOn = w.signerKeys.filter((k) => !w.signedKeys.includes(k)).map((k) => members.find((m) => m.key === k)?.label ?? "a signer");
  return (
    <div className="space-y-3">
      <div className="t-label">Issuing, 3 of 3</div>
      <p className="text-pretty text-[14px] leading-5 text-ink">
        The card&apos;s wallet: {w.signed} of {w.signers} signed. {waitingOn.length ? `Waiting for ${listWords(waitingOn, "and")}.` : "Every signature is in."}
      </p>
      {mine ? (
        <>
          <Who who={youLabel ? (w.signers === 1 ? `${youLabel}, its only signer` : `${youLabel}, one of its ${w.signers} signers`) : null} fee={w.fee} />
          <LinkButton href={`/${network}/sign/${w.id}`} className="w-full">
            Sign the card&apos;s wallet
          </LinkButton>
          <Bar top="Sign the card's wallet" sub={`${w.signed} of ${w.signers} signed`} button="Sign" />
        </>
      ) : (
        <Link href={`/${network}/sign/${w.id}`} className="inline-block text-[13.5px] text-blue hover:underline">
          Open the card&apos;s wallet item
        </Link>
      )}
    </div>
  );
}

function Granting({ network, slug, c, signer, you, youLabel, members, threshold, overseer, account }: Ctx) {
  const [signers, setSigners] = useState(() => (you ? defaultSigners(members, threshold, you) : []));
  const d = useDraftItem(network);
  if (c.payeeStep === "to-propose")
    return signer && you ? (
      <div className="space-y-3">
        <div className="t-label">Next · list it as a payee</div>
        <p className="text-pretty text-[14px] leading-5 text-ink">
          {account} pays only its listed payees. A change adds the card&apos;s wallet to that list; it waits the account&apos;s notice, in public, before the card can be funded.
        </p>
        <SignersPick members={members} threshold={threshold} you={you} value={signers} onChange={setSigners} />
        <Who who={youLabel ? `${youLabel}, a signer` : null} line="its fee shows on the item before anyone signs" />
        <Btn full busy={d.busy} onClick={() => d.draft("Connect the wallet you signed in with.", (payer) => proposeCardPayeeAction(network, slug, c.id, signers, payer))}>
          Draft the payee change
        </Btn>
        <TroubleNote trouble={d.trouble} />
        <Bar top="Draft the payee change" sub={`For card ${c.number}`} button="Draft it" />
      </div>
    ) : (
      <p className="text-[13.5px] leading-5 text-ink-2">Waiting for a signer to propose the card as one of {possessive(account)} payees.</p>
    );
  if (typeof c.payeeStep === "object") {
    const ch = c.payeeStep;
    const applyMine = ch.s === "apply" && (!ch.needsOverseers || (overseer && !!you));
    return (
      <div className="space-y-3">
        <div className="t-label">
          <span className="max-[359px]:hidden">Adding the card as a payee · change {ch.number}</span>
          <span className="min-[360px]:hidden">Payee change {ch.number}</span>
        </div>
        {applyMine && <Who who={youLabel ? `${youLabel}, ${ch.needsOverseers ? "an overseer" : "a signer"}` : null} />}
        <ChangeSteps network={network} slug={slug} change={ch} you={you} overseer={overseer} />
        {applyMine && <Bar top={`Apply change ${ch.number}`} sub="The notice is over" button="Apply it" />}
        {ch.s === "swap" && signer && <Bar top="Swap the rules" sub={`Change ${ch.number} is applied`} button="Swap rules" />}
      </div>
    );
  }
  return null;
}

function HolderPay({ network, slug, c, payees, youLabel }: Ctx) {
  const w = useWallet();
  const [to, setTo] = useState(c.payees?.[0]?.address ?? "");
  const [amount, setAmount] = useState("");
  const [asked, setAsked] = useState<"no" | "busy" | "yes">("no");
  const q = parseAmount(amount, 6);
  const spendable = BigInt(c.spendable);
  const fee = BigInt(c.feeGuess);
  // What fits: the fee comes out of the card and counts toward the limit too.
  const fits = spendable > fee + 1_000_000n ? ((spendable - fee) / 10_000n) * 10_000n : 0n;
  const held = BigInt(c.held);
  const left = BigInt(c.left);
  const moneyBound = held - 2_000_000n < left; // the card's balance, not its limit, is what stops it
  const a = decodeAddress(to.trim());
  const toOk = !!a && a.networkId === NETWORK[network].networkId;
  const listed = c.payees;
  const over = q !== null && q > fits;
  const ask = async () => {
    setAsked("busy");
    const r = await askTopUpAction(network, slug, c.id, "");
    setAsked(r.ok ? "yes" : "no");
  };
  const label = (x: string) => listed?.find((p) => p.address === x)?.label ?? payees.find((p) => p.address === x)?.label ?? null;
  if (c.state === "frozen" || c.state === "expired")
    return <p className="text-[13.5px] leading-5 text-ink-2">{c.state === "frozen" ? "The account froze this card; it pays nothing until it is unfrozen." : "This card is past its end date; it pays nothing more."}</p>;
  // What's left is less than a payment and its fee: the period's limit is used. Say when it comes back.
  if (c.state === "limit")
    return (
      <div className="space-y-4">
        <div className="t-label">Limit used · {periodWord(c.periodLabel)}</div>
        <p className="text-pretty text-[14px] leading-5 text-ink">
          {left > 0n
            ? `Your card has used ${moneyShort("lovelace", BigInt(c.cap) - left).text} of ${periodWord(c.periodLabel)}'s ${moneyShort("lovelace", c.cap).text}; what is left is too little for a payment and its fee.`
            : `Your card has used ${periodWord(c.periodLabel)}'s ${moneyShort("lovelace", c.cap).text}.`}{" "}
          It can pay again on{" "}
          <span suppressHydrationWarning className="whitespace-nowrap">
            {moment(c.resetsAt)}
          </span>
          .
        </p>
        <Countdown to={new Date(c.resetsAt).toISOString()} label="It can pay again in" size={3} />
        <p className="text-pretty text-[12.5px] leading-[18px] text-ink-3">
          {left > 0n ? `It can still spend ${moneyShort("lovelace", spendable).text}; a payment needs at least ₳ 1 plus its fee. ` : ""}A top-up adds money to the card, not limit; the limit resets on its own.
        </p>
      </div>
    );
  return (
    <div className="space-y-4">
      <div className="t-label">Pay with your card</div>
      {listed ? (
        <fieldset>
          <legend className="mb-1.5 text-[13px] text-ink-2">To</legend>
          <ul className="space-y-1">
            {listed.map((p) => (
              <li key={p.address}>
                <label className={cn("flex cursor-pointer items-center gap-3 rounded-[10px] px-2.5 py-1.5 text-[14px] hover:bg-sunken", to === p.address && "bg-sunken")}>
                  <input type="radio" name="card-to" checked={to === p.address} onChange={() => setTo(p.address)} className="size-4 accent-[var(--color-blue)]" />
                  <Identicon seed={p.address} size={18} />
                  <span className="min-w-0 truncate">{p.label}</span>
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
      ) : (
        <TextField label="To" value={to} onChange={setTo} mono placeholder={network === "mainnet" ? "addr1…" : "addr_test1…"} hint={toOk && label(to.trim()) ? label(to.trim()) : undefined} error={to.trim() ? addressProblem(to, network) : null} />
      )}
      <TextField
        label="Amount"
        value={amount}
        onChange={setAmount}
        inputMode="decimal"
        suffix="₳"
        hint={`${moneyShort("lovelace", c.spendable).text} to spend ${periodWord(c.periodLabel)}, fee included`}
      />
      <p className="-mt-2 text-[12px] text-ink-3" suppressHydrationWarning>
        The limit resets in <Left to={c.resetsAt} refresh={false} /> · {moment(c.resetsAt)}
      </p>
      {over ? (
        <div className="space-y-3 rounded-[12px] bg-sunken p-4">
          <p className="text-pretty text-[13.5px] leading-5 text-refused-text">
            {moneyBound
              ? `The card holds only ${moneyShort("lovelace", held - 2_000_000n > 0n ? held - 2_000_000n : 0n).text} to spend.`
              : `Over what's left: ${moneyShort("lovelace", left).text} until ${moment(c.resetsAt)}, and the fee counts toward it.`}{" "}
            {fits > 0n ? `${moneyShort("lovelace", fits).text} fits with its fee.` : "Nothing fits until it resets."}
          </p>
          <div className="flex flex-wrap gap-2">
            {fits > 0n && <Btn onClick={() => setAmount((Number(fits) / 1e6).toFixed(2))}>Pay {moneyShort("lovelace", fits).text} instead</Btn>}
            {moneyBound &&
              (asked === "yes" ? (
                <p className="self-center text-[13px] text-ink-2">Asked. The signers see it in Needs you and the bell.</p>
              ) : (
                <Btn variant="ghost" busy={asked === "busy"} onClick={ask}>
                  Ask for a top-up
                </Btn>
              ))}
          </div>
          {!moneyBound && <p className="text-[12.5px] text-ink-3">A top-up adds money to the card, not limit; the limit resets on its own.</p>}
        </div>
      ) : held <= 2_000_000n ? (
        <p className="text-[13.5px] leading-5 text-waiting-text">The card holds nothing to spend yet; the signers fund it.</p>
      ) : (
        <>
          <Who who={youLabel ? `${youLabel}, its holder` : null} fee={c.feeGuess} line="from the card, counted in the limit" />
          <ChainActionButton
            network={network}
            slug={slug}
            full
            disabled={!toOk || q === null || q < 1_000_000n}
            action={{ kind: "card-pay", card: c.id, payouts: [{ address: to.trim(), lovelace: (q ?? 0n).toString() }] }}
            what={`Pay ${q ? money("lovelace", q).text : ""} with ${cardWords(c).inline}`}
            connect="Connect the card holder's wallet. It pays alone."
            sentLine={`Paid. It and its fee count against ${periodWord(c.periodLabel)}'s limit.`}
            onSent={() => setAmount("")}
          >
            Pay {q && q >= 1_000_000n ? moneyShort("lovelace", q).text : ""}
          </ChainActionButton>
          <Bar top={`${moneyShort("lovelace", c.spendable).text} to spend`} sub={`On card ${c.number}`} button={q && q >= 1_000_000n ? "Pay" : "Enter an amount"} />
        </>
      )}
      {!w.connected && <p className="text-[12.5px] text-ink-3">Connect this card&apos;s wallet to pay.</p>}
    </div>
  );
}

function Fund({ network, slug, c, you, youLabel, members, threshold, account, accountLovelace }: Ctx) {
  const first = c.state === "unfunded";
  const [amount, setAmount] = useState(() => (Number(c.cap) / 1e6).toString());
  const [open, setOpen] = useState(first);
  const [signers, setSigners] = useState(() => (you ? defaultSigners(members, threshold, you) : []));
  const d = useDraftItem(network);
  const q = parseAmount(amount, 6);
  const waiting = c.funding.filter((f) => ["collecting", "ready", "sending"].includes(f.state));
  return (
    <div className="space-y-3 border-t border-hairline pt-5 first:border-0 first:pt-0">
      <div className="flex items-baseline justify-between gap-3">
        <div className="t-label">{first ? "Next · fund it" : "Top up"}</div>
        <span className="font-mono text-[12px] text-ink-3" title={money("lovelace", c.held).text}>
          holds {moneyShort("lovelace", c.held).text}
        </span>
      </div>
      {c.state === "limit" && (
        <p className="text-pretty text-[13px] leading-5 text-ink-2">
          Its limit is used until{" "}
          <span suppressHydrationWarning className="whitespace-nowrap">
            {moment(c.resetsAt)}
          </span>
          . A top-up adds money, not limit: it spends again after the reset.
        </p>
      )}
      {waiting.map((f) => (
        <Link key={f.id} href={`/${network}/sign/${f.id}`} className="block text-[13.5px] text-blue hover:underline">
          Funding of {moneyShort("lovelace", f.amount).text} waits for signatures · open
        </Link>
      ))}
      {open ? (
        <>
          <TextField
            label="Amount from the account"
            value={amount}
            onChange={setAmount}
            inputMode="decimal"
            suffix="₳"
            error={q !== null && accountLovelace !== undefined && q > BigInt(accountLovelace) ? `${account} holds only ${moneyShort("lovelace", accountLovelace).text}.` : undefined}
            hint={
              accountLovelace !== undefined
                ? `${account} holds ${moneyShort("lovelace", accountLovelace).text}${q && q <= BigInt(accountLovelace) ? `; ${moneyShort("lovelace", BigInt(accountLovelace) - q).text} after this` : ""}. A top-up adds money, not limit.`
                : "A top-up adds money; the limit each period stays the same."
            }
          />
          {you && <SignersPick members={members} threshold={threshold} you={you} value={signers} onChange={setSigners} />}
          <Who who={youLabel ? `${youLabel}, a signer` : null} line="its fee shows on the item before anyone signs" />
          <Btn
            full
            busy={d.busy}
            disabled={q === null || q < 1_000_000n}
            onClick={() => d.draft("Connect the wallet you signed in with.", (payer) => fundCardAction(network, slug, c.id, q!.toString(), signers, payer))}
          >
            Draft the {first ? "funding" : "top-up"}
            {q && q >= 1_000_000n ? ` of ${moneyShort("lovelace", q).text}` : ""}
          </Btn>
          <TroubleNote trouble={d.trouble} />
          {first && waiting.length === 0 && <Bar top="Fund the card" sub={`It holds ${moneyShort("lovelace", c.held).text}`} button="Draft funding" />}
          {!first && waiting.length === 0 && you && you !== c.holder.key && <Bar top="Top up the card" sub={`It holds ${moneyShort("lovelace", c.held).text}`} button="Draft top-up" />}
        </>
      ) : (
        <>
          <Btn variant="quiet" onClick={() => setOpen(true)}>
            Top up
          </Btn>
          {waiting.length === 0 && you && you !== c.holder.key && <Bar top="Top up the card" sub={`It holds ${moneyShort("lovelace", c.held).text}`} button="Top up" onGo={() => setOpen(true)} />}
        </>
      )}
    </div>
  );
}

function Revoke({ network, slug, c, account }: Ctx) {
  const [sure, setSure] = useState(false);
  return (
    <div className="space-y-3 border-t border-hairline pt-5">
      {sure ? (
        <>
          <p className="text-pretty text-[13.5px] leading-5 text-ink">
            Revoke {cardWords(c).inline}? It stops at once and the {money("lovelace", c.held).text} in it comes home to {account}. Any one signer can do this alone; your wallet pays the
            fee{c.revokeFee ? `, about ${moneyShort("lovelace", c.revokeFee).text}` : ""}.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <ChainActionButton network={network} slug={slug} action={{ kind: "card-revoke", card: c.id }} what={`Revoke ${cardWords(c).inline}`} sentLine="Revoked. Everything came home.">
              Revoke it now
            </ChainActionButton>
            <Btn variant="ghost" onClick={() => setSure(false)}>
              Keep it
            </Btn>
          </div>
        </>
      ) : (
        <Btn variant="quiet" onClick={() => setSure(true)}>
          Revoke this card
        </Btn>
      )}
    </div>
  );
}

function Revoked({ network, c, account }: Ctx) {
  const href = c.revokeTx ? explorerTx(network, c.revokeTx) : null;
  return (
    <div className="space-y-2 text-[14px] leading-5">
      <p className="text-pretty text-ink" suppressHydrationWarning>
        {c.revokedByLabel ?? "A signer"} revoked it{c.revokedAt ? ` on ${moment(c.revokedAt)}` : ""}.{" "}
        {c.home ? `${moneyShort("lovelace", c.home).text} came home to ${account}.` : `Everything in it came home to ${account}.`}
      </p>
      {c.revokeTx && (
        <p className="font-mono text-[12px] text-ink-3">
          {href ? (
            <a href={href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-blue hover:underline">
              {shortHash(c.revokeTx)} <ExternalLink className="size-3" />
            </a>
          ) : (
            shortHash(c.revokeTx)
          )}
        </p>
      )}
    </div>
  );
}
