"use client";

// The schedule's ticket: what each person can do here, said to them by name. Its recipient claims
// (and, on a stoppable one, moves it to a new wallet); anyone sends what has vested of a stoppable
// one to its recipient; the signers stop a stoppable one, seeing first what the stop would do. Each
// says who it is for, so nobody is shown a button the chain would refuse. On phones the one action
// pins to the bottom of the screen while the ticket is out of view.

import Link from "next/link";
import { useState } from "react";
import { draftStopAction } from "@/lib/actions";
import { decodeAddress, shortAddress } from "@/lib/address";
import { money, moneyShort, possessive } from "@/lib/format";
import { NETWORK, type Network } from "@/lib/networks";
import type { ScheduleView } from "@/lib/server/vesting";
import { Identicon, Numerals } from "@/components/yk/bits";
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
}: {
  network: Network;
  slug: string;
  s: ScheduleView;
  account: string;
  you: string | null;
  members: { key: string; label: string }[];
  threshold: number;
  recipientAddress: string | null;
  peopleHref: string;
}) {
  const w = useWallet();
  const mine = you === s.recipient.key || w.connected?.keyHash === s.recipient.key;
  const me = members.find((m) => m.key === you);
  const signer = !!me;
  const claimable = BigInt(s.claimable);
  const [to, setTo] = useState("");
  const [moving, setMoving] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [signers, setSigners] = useState(() => (you ? defaultSigners(members, threshold, you) : []));
  const d = useDraftItem(network);
  const toOk = (() => {
    const a = decodeAddress(to.trim());
    return !!a && a.networkId === NETWORK[network].networkId && a.keyPayment;
  })();
  // If a stop landed now: what has vested and is unclaimed goes to the recipient; the rest, and the reserve, comes home.
  const home = BigInt(s.total) - BigInt(s.claimed) - claimable + (s.reserve ? BigInt(s.reserve) : 0n);
  const who = mine ? `You are ${s.recipient.label}, its recipient` : me ? `${me.label}, a signer of ${account}` : null;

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
        <div className="t-label">Claimable now</div>
        <Numerals className="mt-2 text-[40px] leading-[44px]">
          <span title={money(s.unit, s.claimable).text}>{moneyShort(s.unit, s.claimable).text}</span>
        </Numerals>
      </div>

      <dl className="space-y-2 text-[13.5px]">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <dt className="w-16 shrink-0 text-ink-2">To</dt>
          <dd className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
            <Identicon seed={recipientAddress ?? s.recipient.key} size={16} you={mine} />
            <Link href={peopleHref} className="text-blue underline-offset-[3px] hover:underline">
              {s.recipient.label}
            </Link>
            {recipientAddress && <CopyText text={recipientAddress} label={shortAddress(recipientAddress)} className="font-mono text-[11.5px] text-ink-3" />}
          </dd>
        </div>
        <div className="flex flex-wrap gap-x-3 gap-y-1">
          <dt className="w-16 shrink-0 text-ink-2">You pay</dt>
          <dd className="min-w-0 flex-1 text-pretty text-ink">Only the network fee, from your wallet. It shows the exact fee before you sign.</dd>
        </div>
      </dl>

      {mine ? (
        claimable > 0n ? (
          <>
            {claimButton(true)}
            <PinnedAction>
              <BarText top={`Claimable ${moneyShort(s.unit, s.claimable).text}`} sub={`${possessive(s.recipient.label)} vesting`} />
              {claimButton(false)}
            </PinnedAction>
          </>
        ) : (
          <p className="text-[13.5px] leading-5 text-ink-2">Nothing to claim yet. It unlocks on the dates in the calendar; come back then, or claim it all at the end.</p>
        )
      ) : (
        <p className="text-[13.5px] leading-5 text-ink-2">
          {s.recipient.label} claims it with their own wallet.{" "}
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
              <BarText top={`${moneyShort(s.unit, s.claimable).text} has vested`} sub={`Anyone can send it to ${s.recipient.label}`} />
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
                error={to && !toOk ? "A wallet address on this network." : null}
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
                  Move it there
                </ChainActionButton>
                <Btn variant="ghost" onClick={() => setMoving(false)}>
                  Keep it here
                </Btn>
              </div>
            </div>
          ) : (
            <Btn variant="quiet" onClick={() => setMoving(true)}>
              Lost this wallet? Move it to a new one
            </Btn>
          )}
        </div>
      )}

      {s.stoppable && signer && (
        <div className="border-t border-hairline pt-4">
          {stopping ? (
            <div className="space-y-3">
              <p className="text-pretty text-[13.5px] leading-5 text-ink">
                If it landed now, {s.recipient.label} would get <span className="whitespace-nowrap font-mono">{moneyShort(s.unit, claimable).text}</span> and{" "}
                <span className="whitespace-nowrap font-mono">{moneyShort(s.unit, home).text}</span> would come home to {account}
                {s.reserve ? ", its fee reserve too" : ""}.{" "}
                <span className="text-ink-2">
                  The exact split is fixed when it is drafted. It needs {threshold} signature{threshold === 1 ? "" : "s"}; your wallet pays its network fee.
                </span>
              </p>
              <SignersPick members={members} threshold={threshold} you={you!} value={signers} onChange={setSigners} />
              <div className="flex flex-wrap gap-2">
                <Btn variant="quiet" busy={d.busy} onClick={() => d.draft("Connect the wallet you signed in with.", (payer) => draftStopAction(network, slug, s.id, signers, payer))}>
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
                    Stop it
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
