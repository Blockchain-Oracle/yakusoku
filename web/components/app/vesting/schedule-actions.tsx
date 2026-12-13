"use client";

// The schedule's ticket: what each person can do here, said to them by name. Its recipient claims
// (and, on a stoppable one, moves it to a new wallet); anyone sends what has vested of a stoppable
// one to its recipient; the signers stop a stoppable one, seeing first what the stop would do. Each
// says who it is for, so nobody is shown a button the chain would refuse. On phones the one action
// pins to the bottom of the screen while the ticket is out of view.

import Link from "next/link";
import { useState } from "react";
import { draftStopAction } from "@/lib/actions";
import { addressProblem, decodeAddress, shortAddress } from "@/lib/address";
import { exactMoment, moment, money, moneyShort, possessive } from "@/lib/format";
import { NETWORK, type Network } from "@/lib/networks";
import type { ScheduleView } from "@/lib/server/vesting";
import { Identicon } from "@/components/yk/bits";
import { PinnedAction } from "@/components/yk/pinned-action";
import { ChainActionButton, defaultSigners, SignersPick, TroubleNote, useDraftItem } from "../chain-action";
import { CopyText } from "../copy-text";
import { Btn, TextField } from "../form";
import { useWallet } from "../wallet";

export function ScheduleActions({
  network,
  slug,
  s,
  account,
  you,
  members,
  threshold,
  recipientAddress,
  peopleHref,
  claimFee = null,
  stopFee = null,
}: {
  network: Network;
  slug: string;
  s: ScheduleView;
  account: string;
  you: string | null;
  members: { key: string; label: string; address?: string | null }[];
  threshold: number;
  recipientAddress: string | null;
  peopleHref: string;
  /** The last claim's and the last stop's fees here, for "about ₳ 0.35"; null before there was one. */
  claimFee?: string | null;
  stopFee?: string | null;
}) {
  const w = useWallet();
  const mine = you === s.recipient.key || w.connected?.keyHash === s.recipient.key;
  const me = members.find((m) => m.key === you);
  const signer = !!me;
  const claimable = BigInt(s.claimable);
  const waiting = !claimable && BigInt(s.vested) < BigInt(s.total);
  const remaining = BigInt(s.total) - BigInt(s.claimed);
  const minimumHeld = !s.waitingForBlock && s.kind === "vesting" && s.unit === "lovelace" && BigInt(s.vested) > BigInt(s.claimed) + claimable;
  const shown = money(s.unit, waiting ? remaining : claimable);
  const [to, setTo] = useState("");
  const [checkTo, setCheckTo] = useState("");
  const [moving, setMoving] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [signers, setSigners] = useState(() => (you ? defaultSigners(members, threshold, you) : []));
  const d = useDraftItem(network);
  const toOk = (() => {
    const a = decodeAddress(to.trim());
    return (
      !!a && a.networkId === NETWORK[network].networkId && a.keyPayment && to.trim() !== s.recipient.address && to.trim() === checkTo.trim()
    );
  })();
  const them = s.recipient.named ? s.recipient.label : "the recipient";
  const who = mine ? (s.recipient.named ? `${s.recipient.label} · Recipient` : "Your schedule") : me ? `${me.label}, a signer` : null;

  const claimButton = (full: boolean) => (
    <ChainActionButton
      network={network}
      slug={slug}
      full={full}
      action={{ kind: "schedule", id: s.id, action: "claim" }}
      what={`Claim ${money(s.unit, s.claimable).text}`}
      connect="Connect the wallet this vests to. It claims alone."
      sentLine="Claimed. It is in your wallet."
    >
      Claim {moneyShort(s.unit, s.claimable).text}
    </ChainActionButton>
  );

  return (
    <div className="space-y-5">
      {who && <div className="t-label text-ink-2">{who}</div>}
      <div>
        <div className="t-label">{s.waitingForBlock ? "Pending unlock" : waiting ? (minimumHeld ? "Left in the schedule" : "Still locked") : "Claimable now"}</div>
        <div className="mt-2 flex items-baseline gap-2" title={shown.text}>
          <strong className="release-amount">{shown.value}</strong>
          <span className="text-[15px] text-ink-2">{s.unit === "lovelace" ? "ADA" : moneyShort(s.unit, s.claimable).unit}</span>
        </div>
      </div>

      <dl className="space-y-2 text-[13.5px]">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <dt className="w-16 shrink-0 text-ink-2">To</dt>
          <dd className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
            <Identicon seed={recipientAddress ?? s.recipient.key} size={16} you={mine} />
            {/* A name links to People; with none, the address alone (never twice). */}
            {(s.recipient.named || !recipientAddress) && (
              <Link href={peopleHref} className="text-blue underline-offset-[3px] hover:underline">
                {s.recipient.label}
              </Link>
            )}
            {recipientAddress && (
              <CopyText text={recipientAddress} label={shortAddress(recipientAddress)} className="font-mono text-[11.5px] text-ink-3" />
            )}
          </dd>
        </div>
        <div className="flex flex-wrap gap-x-3 gap-y-1">
          <dt className="w-16 shrink-0 text-ink-2">Fee</dt>
          <dd className="min-w-0 flex-1 text-pretty text-ink">
            {claimFee ? (
              <>
                About <span className="whitespace-nowrap font-mono">{moneyShort("lovelace", claimFee).text}</span> based on the last claim.{" "}
                <span className="text-ink-2">The exact fee shows before you sign.</span>
              </>
            ) : (
              "You can check the exact network fee before signing."
            )}
          </dd>
        </div>
      </dl>

      {minimumHeld && (
        <p className="text-[13.5px] leading-5 text-ink-2">
          The contract must keep {money(s.unit, remaining - claimable).text} until the final unlock on {moment(s.end)}.
          {claimable > 0n && " You can claim the rest now."}
        </p>
      )}
      {s.waitingForBlock ? (
        <p role="status" className="text-[13.5px] leading-5 text-ink-2">
          Waiting for a Cardano block after the unlock time. This page will update automatically.
        </p>
      ) : mine ? (
        claimable > 0n ? (
          <>
            {claimButton(true)}
            <PinnedAction>
              <BarText
                top={`Claimable ${moneyShort(s.unit, s.claimable).text}`}
                sub={s.recipient.named ? `${possessive(s.recipient.label)} vesting` : "Your vesting"}
              />
              {claimButton(false)}
            </PinnedAction>
          </>
        ) : minimumHeld ? null : (
          <p className="text-[13.5px] leading-5 text-ink-2">
            {s.cliff === s.end ? "Unlocks on " + moment(s.end) + "." : "Nothing is due yet. Check the release dates for this schedule."}
          </p>
        )
      ) : (
        <p className="text-[13.5px] leading-5 text-ink-2">
          {s.recipient.named ? s.recipient.label : "The recipient"} claims it with their own wallet.{" "}
          {!w.connected && (
            <button onClick={() => w.openConnect("Connect the wallet this vests to.")} className="text-blue hover:underline">
              Is it yours? Connect
            </button>
          )}
        </p>
      )}

      {s.stoppable && !mine && claimable > 0n && (
        <>
          <ChainActionButton
            network={network}
            slug={slug}
            variant="quiet"
            action={{ kind: "schedule", id: s.id, action: "push" }}
            what={`Send ${money(s.unit, s.claimable).text} to ${s.recipient.label}`}
            sentLine={`Sent to ${s.recipient.label}.`}
          >
            Send what has vested to {s.recipient.label}
          </ChainActionButton>
          {!signer && (
            <PinnedAction>
              <BarText top={`${moneyShort(s.unit, s.claimable).text} has vested`} sub={`Anyone can send it to ${them}`} />
              <ChainActionButton
                network={network}
                slug={slug}
                variant="quiet"
                action={{ kind: "schedule", id: s.id, action: "push" }}
                what={`Send ${money(s.unit, s.claimable).text} to ${s.recipient.label}`}
                sentLine={`Sent to ${s.recipient.label}.`}
              >
                Push
              </ChainActionButton>
            </PinnedAction>
          )}
        </>
      )}

      {s.state === "recoverable" && !s.stoppable && (
        <div className="border-t border-hairline pt-4 space-y-3">
          <h3>Return unclaimed funds</h3>
          <p className="text-sm">
            Recovery opened {moment(s.recovery!)}. Anyone can send the remaining {money(s.unit, BigInt(s.total) - BigInt(s.claimed)).text}{" "}
            back to {account}. You pay the network fee.
          </p>
          <ChainActionButton
            network={network}
            slug={slug}
            variant="quiet"
            action={{ kind: "schedule", id: s.id, action: "recover" }}
            what="Return unclaimed funds"
            sentLine={"Unclaimed funds returned to " + account + "."}
          >
            Return to account
          </ChainActionButton>
        </div>
      )}
      {s.stoppable && mine && (
        <div className="border-t border-hairline pt-4">
          {moving ? (
            <div className="space-y-3">
              <TextField
                label="Your new wallet's address"
                value={to}
                onChange={setTo}
                mono
                placeholder={network === "mainnet" ? "addr1…" : "addr_test1…"}
                error={
                  to.trim() === s.recipient.address
                    ? "Choose a different wallet."
                    : to.trim()
                      ? addressProblem(to, network, { who: "The new wallet" })
                      : null
                }
              />
              <TextField
                label="Confirm the new address"
                value={checkTo}
                onChange={setCheckTo}
                mono
                error={checkTo.trim() && checkTo.trim() !== to.trim() ? "The addresses don’t match. Check both copies." : null}
              />
              <div className="flex flex-wrap gap-2">
                <ChainActionButton
                  network={network}
                  slug={slug}
                  variant="quiet"
                  disabled={!toOk}
                  action={{
                    kind: "schedule",
                    id: s.id,
                    action: "move",
                    to: to.trim(),
                  }}
                  what="Move this schedule to a new wallet"
                  sentLine="Moved. It vests to the new wallet from now on."
                >
                  {toOk && <Identicon seed={to.trim()} size={18} />} Move it there
                </ChainActionButton>
                <Btn variant="ghost" onClick={() => setMoving(false)}>
                  Keep it here
                </Btn>
              </div>
            </div>
          ) : (
            <Btn variant="quiet" onClick={() => setMoving(true)}>
              Move to a new wallet
            </Btn>
          )}
        </div>
      )}

      {s.stoppable && signer && (
        <div className="border-t border-hairline pt-4">
          {stopping ? (
            <div className="space-y-3">
              {s.stopNow && (
                <p className="text-pretty text-[13.5px] leading-5 text-ink">
                  Estimated payment to {them} is{" "}
                  <span className="whitespace-nowrap font-mono">{moneyShort(s.unit, s.stopNow.toRecipient).text}</span> for earnings through{" "}
                  <span suppressHydrationWarning className="whitespace-nowrap">
                    {exactMoment(s.stopNow.by)}
                  </span>
                  . About <span className="whitespace-nowrap font-mono">{moneyShort(s.unit, s.stopNow.home).text}</span>{" "}
                  comes home to {account}
                  {s.reserve && s.unit === "lovelace" ? ", its stream reserve included" : ""}.{" "}
                  <span className="text-ink-2">
                    The draft updates both amounts for the signing deadline. It needs {threshold} signature{threshold === 1 ? "" : "s"}. Your wallet pays the network fee
                    {stopFee ? (
                      <>
                        , about <span className="whitespace-nowrap font-mono">{moneyShort("lovelace", stopFee).text}</span>
                      </>
                    ) : (
                      ""
                    )}
                    .
                  </span>
                </p>
              )}
              <SignersPick members={members} threshold={threshold} you={you!} value={signers} onChange={setSigners} />
              <div className="flex flex-wrap gap-2">
                <Btn
                  variant="quiet"
                  busy={d.busy}
                  onClick={() =>
                    d.draft("Connect the wallet you signed in with.", (payer) => draftStopAction(network, slug, s.id, signers, payer))
                  }
                >
                  Draft the stop
                </Btn>
                <Btn variant="ghost" onClick={() => setStopping(false)}>
                  Keep it
                </Btn>
              </div>
              <TroubleNote trouble={d.trouble} />
            </div>
          ) : (
            <>
              <Btn variant="quiet" onClick={() => setStopping(true)}>
                Stop this schedule
              </Btn>
              {!mine && (
                <PinnedAction>
                  <BarText top={`${moneyShort(s.unit, s.total).text} to ${s.recipient.label}`} sub={`${account} can stop it`} />
                  <Btn
                    variant="quiet"
                    onClick={() => {
                      setStopping(true);
                      document.querySelector("[aria-label='What you can do here']")?.scrollIntoView({
                        behavior: "smooth",
                        block: "center",
                      });
                    }}
                  >
                    Stop this schedule
                  </Btn>
                </PinnedAction>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function BarText({ top, sub }: { top: string; sub: string }) {
  return (
    <div className="min-w-0 flex-1">
      <div className="truncate font-mono text-[13px] text-ink">{top}</div>
      <div className="truncate text-[12px] text-ink-2">{sub}</div>
    </div>
  );
}
