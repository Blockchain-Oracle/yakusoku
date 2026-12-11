"use client";

// What each person can do on a schedule's page: its recipient claims (and, on a stoppable one, moves
// it to a new wallet); anyone sends what has vested of a stoppable one to its recipient; the signers
// stop a stoppable one. Each says who it is for, so nobody is shown a button the chain would refuse.

import { useState } from "react";
import { draftStopAction } from "@/lib/actions";
import { decodeAddress } from "@/lib/address";
import { money } from "@/lib/format";
import { NETWORK, type Network } from "@/lib/networks";
import type { ScheduleView } from "@/lib/server/vesting";
import { ChainActionButton, defaultSigners, SignersPick, TroubleNote, useDraftItem } from "../chain-action";
import { Btn, TextField } from "../form";
import { useWallet } from "../wallet";

export function ScheduleActions({
  network,
  slug,
  s,
  you,
  members,
  threshold,
}: {
  network: Network;
  slug: string;
  s: ScheduleView;
  you: string | null;
  members: { key: string; label: string }[];
  threshold: number;
}) {
  const w = useWallet();
  const mine = you === s.recipient.key || w.connected?.keyHash === s.recipient.key;
  const signer = !!you && members.some((m) => m.key === you);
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

  return (
    <div className="space-y-5">
      <div>
        <div className="t-label">Claimable now</div>
        <div className="mt-1 font-mono text-[28px] leading-9 tracking-[-0.02em] text-ink">{money(s.unit, s.claimable).text}</div>
      </div>

      {mine ? (
        claimable > 0n ? (
          <ChainActionButton
            network={network}
            slug={slug}
            full
            action={{ kind: "schedule", id: s.id, action: "claim" }}
            what={`Claim ${money(s.unit, s.claimable).text}`}
            connect="Connect the wallet this vests to. It claims alone."
            sentLine="Claimed. It is in your wallet."
          >
            Claim {money(s.unit, s.claimable).text}
          </ChainActionButton>
        ) : (
          <p className="text-[13.5px] leading-5 text-ink-2">Nothing to claim yet. It unlocks on the dates above; come back then, or claim it all at the end.</p>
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
      )}

      {s.stoppable && mine && (
        <div className="border-t border-hairline pt-4">
          {moving ? (
            <div className="space-y-3">
              <TextField label="Your new wallet's address" value={to} onChange={setTo} mono placeholder={network === "mainnet" ? "addr1…" : "addr_test1…"} error={to && !toOk ? "A wallet address on this network." : null} />
              <ChainActionButton
                network={network}
                slug={slug}
                variant="quiet"
                disabled={!toOk}
                action={{ kind: "schedule", id: s.id, action: "move", to: to.trim() }}
                what="Move this schedule to a new wallet"
                sentLine="Moved. It vests to the new wallet from now on."
              >
                Move it there
              </ChainActionButton>
            </div>
          ) : (
            <Btn variant="ghost" onClick={() => setMoving(true)}>
              Lost this wallet? Move it to a new one
            </Btn>
          )}
        </div>
      )}

      {s.stoppable && signer && (
        <div className="border-t border-hairline pt-4">
          {stopping ? (
            <div className="space-y-3">
              <p className="text-pretty text-[13.5px] leading-5 text-ink-2">
                Stopping sends {s.recipient.label} what has vested by the time it lands; the rest comes home to the account. It needs {threshold} signature{threshold === 1 ? "" : "s"}.
              </p>
              <SignersPick members={members} threshold={threshold} you={you!} value={signers} onChange={setSigners} />
              <Btn variant="quiet" busy={d.busy} onClick={() => d.draft("Connect the wallet you signed in with.", (payer) => draftStopAction(network, slug, s.id, signers, payer))}>
                Draft the stop
              </Btn>
              <TroubleNote trouble={d.trouble} />
            </div>
          ) : (
            <Btn variant="ghost" onClick={() => setStopping(true)}>
              Stop this schedule
            </Btn>
          )}
        </div>
      )}
    </div>
  );
}
