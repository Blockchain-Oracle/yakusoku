"use client";

import { ExternalLink } from "lucide-react";
import { useEffect, useState } from "react";
import { Btn } from "@/components/app/form";
import { dripAction, dripStateAction, txOnChainAction } from "@/lib/actions";
import { duration, money } from "@/lib/format";
import { explorerTx, FAUCETS, NETWORK, type Network } from "@/lib/networks";
import type { DripState } from "@/lib/server/drip";
import { cn } from "@/lib/utils";

/*
 * Preprod's test money (NET-04): our drip sends enough to open an account, once a wallet a day; the
 * public faucets are always offered beside it. Never shown off Preprod.
 */
type Phase = { p: "idle" } | { p: "sending" } | { p: "sent"; txHash: string } | { p: "landed"; txHash: string } | { p: "error"; message: string };

export function TestFunds({
  network,
  initial,
  initialPhase,
  stakeHref,
  className,
  compact,
  lead,
}: {
  network: Network;
  /** One line under "Test money" saying what this wallet can get; the ready line then shows only the amounts. */
  lead?: string;
  initial?: DripState;
  stakeHref?: string;
  /** For the component gallery: start in a result state. */
  initialPhase?: Phase;
  className?: string;
  compact?: boolean;
}) {
  const [state, setState] = useState<DripState | null>(initial ?? null);
  const [phase, setPhase] = useState<Phase>(initialPhase ?? { p: "idle" });
  // Once sent, it watches the chain (one request every 6 s, for up to 3 minutes) and says when it's in.
  const sentHash = phase.p === "sent" ? phase.txHash : null;
  useEffect(() => {
    if (!sentHash || initialPhase) return;
    let tries = 0;
    const t = setInterval(async () => {
      tries++;
      const r = await txOnChainAction(network, sentHash);
      if (r.ok && r.value) {
        clearInterval(t);
        setPhase({ p: "landed", txHash: sentHash });
      } else if (tries >= 30) clearInterval(t);
    }, 6_000);
    return () => clearInterval(t);
  }, [sentHash, network, initialPhase]);

  useEffect(() => {
    if (initial || network !== "preprod") return;
    let live = true;
    void dripStateAction(network).then((r) => live && setState(r.ok ? r.value : { kind: "off" }));
    return () => {
      live = false;
    };
  }, [initial, network]);

  if (network !== "preprod") return null;
  const stable = NETWORK.preprod.stable!;
  const what = state?.kind === "ready" ? [money("lovelace", state.ada).text, state.stable ? money(stable.unit, state.stable).text : null, state.leaf ? state.leaf + " LEAF" : null].filter(Boolean).join(" · ") : null;

  const send = async () => {
    setPhase({ p: "sending" });
    const r = await dripAction(network);
    if (r.ok) setPhase({ p: "sent", txHash: r.value.txHash });
    else setPhase({ p: "error", message: r.error });
  };

  const faucets = (
    <span className="text-[12.5px] text-ink-3">
      {compact ? "Or the public faucets: " : "Public faucets: "}
      <a href={FAUCETS.ada} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-blue hover:underline">
        tADA <ExternalLink className="size-3" />
      </a>
      {" · "}
      <a href={FAUCETS.tusdm} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-blue hover:underline">
        tUSDM <ExternalLink className="size-3" />
      </a>
    </span>
  );

  let line: React.ReactNode;
  let action: React.ReactNode = null;
  if (phase.p === "landed") {
    const url = explorerTx(network, phase.txHash);
    line = (
      <>
        <span className="text-kept-text">In your wallet.</span> {state?.kind === "ready" && state.leaf ? <a href={stakeHref ?? "/preprod/canopy-commons/govern#positions"} className="text-blue underline">Stake LEAF to vote</a> : "You can now open an account or make a payment."}{" "}
        {url && (
          <a href={url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-blue hover:underline">
            See it <ExternalLink className="size-3" />
          </a>
        )}
      </>
    );
    action = compact ? null : (
      <a href={`/${network}/new`} className="inline-flex h-9 items-center rounded-md border border-hairline bg-raised px-3.5 text-[13.5px] text-ink hover:bg-sheet">
        Open an account
      </a>
    );
  } else if (phase.p === "sent") {
    const url = explorerTx(network, phase.txHash);
    line = (
      <>
        Sent to your wallet. It lands within a minute or two, and your wallet shows it then.{" "}
        {url && (
          <a href={url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-blue hover:underline">
            See it <ExternalLink className="size-3" />
          </a>
        )}
      </>
    );
  } else if (!state) line = <span className="text-ink-3">Checking the test-funds wallet…</span>;
  else if (state.kind === "ready") {
    line = <><strong className="block">{what}</strong>
      {lead ? null : state.leaf ? "Use LEAF to vote in Canopy Commons. One request per wallet per day." : "Get test funds for a new account and its payments once a day."}</>;
    action = (
      <Btn busy={phase.p === "sending"} onClick={send} variant="quiet">
        {phase.p === "sending" ? "Sending…" : phase.p === "error" ? "Try again" : "Get test funds"}
      </Btn>
    );
  } else if (state.kind === "used") {
    const next = new Date(state.next);
    line = (
      <>
        This wallet had its test funds today. More in {duration(Math.max(0, next.getTime() - Date.now()))}, at{" "}
        {next.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}
        {next.getDate() !== new Date().getDate() ? " tomorrow" : ""}.
      </>
    );
  } else if (state.kind === "empty") line = <>Our test funds are unavailable right now. Try the public faucets below.</>;
  else line = <>The public faucets give you free Preprod test funds.</>;

  return (
    <div className={cn(compact ? "" : "rounded-lg bg-raised p-5 sm:p-6", className)}>
      {!compact && <div className="font-mono text-[11px] uppercase tracking-[0.06em] text-ink-3">Test money</div>}
      {!compact && lead && <p className="mt-1.5 text-[14px] leading-[20px] text-ink">{lead}</p>}
      <div className={cn("flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between", !compact && "mt-2")}>
        <div className="min-w-0">
          <p className="text-[14px] leading-[21px] text-ink-2">{line}</p>
          {phase.p === "error" && (
            <p className="mt-1 text-[12.5px] leading-[18px] text-refused-text">Not sent: {lowerFirst(phase.message.replace(/\.$/, ""))}. Nothing left our wallet.</p>
          )}
          <div className="mt-1.5">{faucets}</div>
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </div>
    </div>
  );
}

/** "Our wallet…" → "our wallet…" after a colon; an acronym ("UTxO…") stays as it is. */
function lowerFirst(t: string) {
  return /^[A-Z][a-z]/.test(t) ? t[0]!.toLowerCase() + t.slice(1) : t;
}
