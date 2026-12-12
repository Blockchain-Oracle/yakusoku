"use client";

// Everything done on a card's page (CARD-03, CARD-05), each for the person it belongs to: the issuer
// sends the first two steps; the signers sign the card's wallet, propose it as a payee and fund it;
// the holder pays alone (over the limit is refused, with "Ask for a top-up"); any one signer revokes.

import Link from "next/link";
import { useState } from "react";
import { askTopUpAction, fundCardAction, proposeCardPayeeAction } from "@/lib/actions";
import { decodeAddress } from "@/lib/address";
import { money, parseAmount } from "@/lib/format";
import { NETWORK, type Network } from "@/lib/networks";
import type { CardView } from "@/lib/server/cards";
import { cn } from "@/lib/utils";
import { ChainActionButton, defaultSigners, SignersPick, TroubleNote, useDraftItem } from "../chain-action";
import { ChangeSteps } from "../change-steps";
import { Btn, TextField } from "../form";
import { Left } from "../live-time";
import { useWallet } from "../wallet";
import { cardWords } from "@/lib/item-words";

type Ctx = {
  network: Network;
  slug: string;
  c: CardView;
  you: string | null;
  issuer: boolean;
  signer: boolean;
  overseer: boolean;
  members: { key: string; label: string }[];
  threshold: number;
  payees: { address: string; label: string }[];
};

const STEP_WORD: Record<string, string> = { seeds: "The card's seeds", records: "The card's record", wallet: "The card's wallet" };

export function CardActions(p: Ctx) {
  const { c } = p;
  if (c.state === "planned") return <Issuing {...p} />;
  if (c.state === "abandoned")
    return <p className="text-[14px] leading-5 text-ink-2">Its steps weren&apos;t all sent in time, so the card was never issued. Nothing reached the card; issue a new one.</p>;
  if (c.state === "revoked")
    return <p className="text-[14px] leading-5 text-ink-2">Revoked{c.revokedAt ? ` on ${new Date(c.revokedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}` : ""}. Everything in it came home to the account.</p>;
  return (
    <div className="space-y-6">
      {c.state === "granting" && <Granting {...p} />}
      {p.you === c.holder.key && <HolderPay {...p} />}
      {p.signer && c.state !== "granting" && c.state !== "expired" && <Fund {...p} />}
      {p.signer && <Revoke {...p} />}
      {!p.signer && p.you !== c.holder.key && <p className="text-[13.5px] leading-5 text-ink-2">Its holder pays with it; the account&apos;s signers fund and revoke it.</p>}
    </div>
  );
}

function Issuing({ network, slug, c, issuer, you }: Ctx) {
  return (
    <div className="space-y-4">
      <div className="t-label">Issuing, step by step</div>
      <ol className="space-y-3">
        {c.steps.map((s) => {
          const done = s.state === "landed";
          const now = s.state === "to-sign" || (s.name === "wallet" && !done && c.steps.filter((x) => x.name !== "wallet").every((x) => x.state === "landed"));
          return (
            <li key={s.name} className="flex gap-3">
              <span
                aria-hidden
                className={cn("mt-[5px] size-2.5 shrink-0 rounded-[2px]", done ? "bg-ink" : now ? "bg-blue ring-4 ring-blue-tint" : s.state === "sent" ? "bg-waiting" : "border-2 border-dot-empty")}
              />
              <div className="min-w-0 flex-1 text-[13.5px] leading-5">
                <div className={done || now || s.state === "sent" ? "text-ink" : "text-ink-3"}>{STEP_WORD[s.name] ?? s.name}</div>
                <div className="mt-1 text-ink-2">
                  {done ? (
                    "On chain"
                  ) : s.state === "sent" ? (
                    "Sent, waiting for the next block…"
                  ) : s.name === "wallet" ? (
                    c.walletItem ? (
                      <Link href={`/${network}/sign/${c.walletItem.id}`} className="text-blue hover:underline">
                        {c.walletItem.signed} of {c.walletItem.signers} signed · open to sign
                      </Link>
                    ) : (
                      "The signers sign it next."
                    )
                  ) : s.state === "to-sign" ? (
                    issuer ? (
                      <ChainActionButton network={network} slug={slug} variant="quiet" action={{ kind: "card-step", card: c.id, step: s.name as "seeds" | "records" }} what={`${STEP_WORD[s.name]} for ${c.label}`} sentLine="Sent.">
                        Send it
                      </ChainActionButton>
                    ) : (
                      `Waiting for ${you ? "the signer who started it" : "its issuer"} to send it.`
                    )
                  ) : null}
                </div>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function Granting({ network, slug, c, signer, you, members, threshold, overseer }: Ctx) {
  const [signers, setSigners] = useState(() => (you ? defaultSigners(members, threshold, you) : []));
  const d = useDraftItem(network);
  if (c.payeeStep === "to-propose")
    return signer && you ? (
      <div className="space-y-3">
        <p className="text-pretty text-[13.5px] leading-5 text-ink-2">The account pays only its listed payees. A change adds the card&apos;s wallet to that list; it waits the account&apos;s notice, in public, before the card can be funded.</p>
        <SignersPick members={members} threshold={threshold} you={you} value={signers} onChange={setSigners} />
        <Btn variant="quiet" busy={d.busy} onClick={() => d.draft("Connect the wallet you signed in with.", (payer) => proposeCardPayeeAction(network, slug, c.id, signers, payer))}>
          Propose the card as a payee
        </Btn>
        <TroubleNote trouble={d.trouble} />
      </div>
    ) : (
      <p className="text-[13.5px] leading-5 text-ink-2">Waiting for a signer to propose the card as one of the account&apos;s payees.</p>
    );
  if (typeof c.payeeStep === "object")
    return (
      <div className="space-y-3">
        <div className="t-label">Adding the card as a payee</div>
        <ChangeSteps network={network} slug={slug} change={c.payeeStep} you={you} overseer={overseer} compact />
      </div>
    );
  return null;
}

function HolderPay({ network, slug, c, payees }: Ctx) {
  const w = useWallet();
  const [to, setTo] = useState(c.payees?.[0]?.address ?? "");
  const [amount, setAmount] = useState("");
  const [asked, setAsked] = useState<"no" | "busy" | "yes">("no");
  const q = parseAmount(amount, 6);
  const left = BigInt(c.left);
  const held = BigInt(c.held);
  const a = decodeAddress(to.trim());
  const toOk = !!a && a.networkId === NETWORK[network].networkId;
  const listed = c.payees;
  const over = q !== null && q > left;
  const ask = async () => {
    setAsked("busy");
    const r = await askTopUpAction(network, slug, c.id, "");
    setAsked(r.ok ? "yes" : "no");
  };
  const label = (x: string) => listed?.find((p) => p.address === x)?.label ?? payees.find((p) => p.address === x)?.label ?? null;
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
                  {p.label}
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
      ) : (
        <TextField label="To" value={to} onChange={setTo} mono placeholder={network === "mainnet" ? "addr1…" : "addr_test1…"} hint={toOk && label(to.trim()) ? label(to.trim()) : undefined} />
      )}
      <TextField label="Amount" value={amount} onChange={setAmount} inputMode="decimal" suffix="₳" hint={`${money("lovelace", left).text} left until the reset in`} />
      <p className="-mt-2 font-mono text-[11.5px] text-ink-3">
        resets in <Left to={c.resetsAt} refresh={false} />
      </p>
      {over ? (
        <div className="space-y-3 rounded-[12px] bg-sunken p-4">
          <p className="text-[13.5px] leading-5 text-refused-text">Over what&apos;s left this period. The card&apos;s limit refuses it.</p>
          {asked === "yes" ? (
            <p className="text-[13px] text-ink-2">Asked. The signers see it in Needs you and the bell.</p>
          ) : (
            <Btn variant="quiet" busy={asked === "busy"} onClick={ask}>
              Ask for a top-up
            </Btn>
          )}
        </div>
      ) : held <= 2_000_000n ? (
        <p className="text-[13.5px] leading-5 text-waiting-text">The card holds nothing to spend yet; the signers fund it.</p>
      ) : (
        <ChainActionButton
          network={network}
          slug={slug}
          full
          disabled={!toOk || q === null || q < 1_000_000n}
          action={{ kind: "card-pay", card: c.id, payouts: [{ address: to.trim(), lovelace: (q ?? 0n).toString() }] }}
          what={`Pay ${q ? money("lovelace", q).text : ""} with ${cardWords(c).inline}`}
          connect="Connect the card holder's wallet. It pays alone."
          sentLine="Paid. It counts against this period's limit."
          onSent={() => setAmount("")}
        >
          Pay {q && q >= 1_000_000n ? money("lovelace", q).text : ""}
        </ChainActionButton>
      )}
      {left === 0n && !over && asked !== "yes" && (
        <Btn variant="ghost" busy={asked === "busy"} onClick={ask}>
          Ask for a top-up
        </Btn>
      )}
      {!w.connected && <p className="text-[12.5px] text-ink-3">Connect this card&apos;s wallet to pay.</p>}
    </div>
  );
}

function Fund({ network, slug, c, you, members, threshold }: Ctx) {
  const [amount, setAmount] = useState(() => (Number(c.cap) / 1e6).toString());
  const [open, setOpen] = useState(c.state === "unfunded");
  const [signers, setSigners] = useState(() => (you ? defaultSigners(members, threshold, you) : []));
  const d = useDraftItem(network);
  const q = parseAmount(amount, 6);
  const waiting = c.funding.filter((f) => ["collecting", "ready", "sending"].includes(f.state));
  return (
    <div className="space-y-3 border-t border-hairline pt-5 first:border-0 first:pt-0">
      <div className="flex items-baseline justify-between gap-3">
        <div className="t-label">{c.state === "unfunded" ? "Fund it" : "Top up"}</div>
        <span className="font-mono text-[12px] text-ink-3">holds {money("lovelace", c.held).text}</span>
      </div>
      {waiting.map((f) => (
        <Link key={f.id} href={`/${network}/sign/${f.id}`} className="block text-[13.5px] text-blue hover:underline">
          Funding of {money("lovelace", f.amount).text} waits for signatures · open
        </Link>
      ))}
      {open ? (
        <>
          <TextField label="Amount from the account" value={amount} onChange={setAmount} inputMode="decimal" suffix="₳" hint="A top-up adds money; the limit each period stays the same." />
          {you && <SignersPick members={members} threshold={threshold} you={you} value={signers} onChange={setSigners} />}
          <Btn variant="quiet" busy={d.busy} disabled={q === null || q < 1_000_000n} onClick={() => d.draft("Connect the wallet you signed in with.", (payer) => fundCardAction(network, slug, c.id, q!.toString(), signers, payer))}>
            Draft the funding
          </Btn>
          <TroubleNote trouble={d.trouble} />
        </>
      ) : (
        <Btn variant="quiet" onClick={() => setOpen(true)}>
          Top up
        </Btn>
      )}
    </div>
  );
}

function Revoke({ network, slug, c }: Ctx) {
  const [sure, setSure] = useState(false);
  return (
    <div className="space-y-3 border-t border-hairline pt-5">
      {sure ? (
        <>
          <p className="text-pretty text-[13.5px] leading-5 text-ink-2">
            Revoke {cardWords(c).inline}? It stops at once and the {money("lovelace", c.held).text} in it comes home to the account. Any one signer can do this alone.
          </p>
          <div className="flex flex-wrap gap-2">
            <ChainActionButton network={network} slug={slug} action={{ kind: "card-revoke", card: c.id }} what={`Revoke ${cardWords(c).inline}`} sentLine="Revoked. Everything came home.">
              Revoke it now
            </ChainActionButton>
            <Btn variant="ghost" onClick={() => setSure(false)}>
              Keep it
            </Btn>
          </div>
        </>
      ) : (
        <Btn variant="ghost" onClick={() => setSure(true)}>
          Revoke this card
        </Btn>
      )}
    </div>
  );
}
