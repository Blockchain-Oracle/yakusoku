"use client";

import { TransactionReview, type Review } from "./transaction-review";
import { Recovered, usePending } from "./pending";

// One button for everything a wallet signs and pays for alone (a claim, a card payment, a revoke,
// applying a change, staking, voting, counting): built on the server, read in the wallet, sent,
// then followed until the chain has it. A refusal keeps its rule's words; a failure says whether
// money moved. And one helper for items the signers approve together: drafted on the server, then
// opened on their signing page, where the drafter signs first.

import { Check, ExternalLink } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { buildActionAction, submitActionAction, txOnChainAction } from "@/lib/actions";
import { money, shortHash } from "@/lib/format";
import { explorerTx, type Network } from "@/lib/networks";
import type { ChainAction } from "@/lib/server/chain-actions";
import type { PaymentView } from "@/lib/server/payments";
import { isRefusal } from "@/lib/wallet/cip30";
import { cn } from "@/lib/utils";
import { Btn, Problem } from "./form";
import { postLanded } from "./landed-note";
import { useWallet, type PayerInput } from "./wallet";
import { TestFunds } from "./test-funds";
import { Identicon } from "@/components/yk/bits";

type Phase =
  Review | { p: "idle" } | { p: "building" } | { p: "signing" } | { p: "sending" } | { p: "sent"; txHash: string; landed: boolean };
export type Trouble = {
  title: string;
  message: string;
  fix: string | null;
  /** The wallet holds no coins on this network: show where to get some (W10). */
  empty?: Network;
};

const CONNECT = "Connect your wallet to continue.";

/** The wallet holds no coins to pay the fee or the deposit with. */
function emptyWallet(network: Network): Trouble {
  return network === "preprod"
    ? { title: "Your wallet has no test ada on Preprod yet.", message: "Get free test ada below, then try again.", fix: null, empty: network }
    : { title: "Your wallet has no ada to pay with.", message: "Add ada to this wallet, then try again.", fix: null, empty: network };
}

/**
 * Before the server builds anything (W10): a wallet whose API answers, holding coins to pay with.
 * No wallet, or one that no longer answers, opens the connect dialog (null); an empty wallet is a
 * trouble that names where to get test ada.
 */
async function walletCoins(
  w: ReturnType<typeof useWallet>,
  network: Network,
  connect: string,
): Promise<{ payer: PayerInput } | { trouble: Trouble } | null> {
  if (!w.connected) {
    w.openConnect(connect);
    return null;
  }
  let payer: PayerInput;
  try {
    payer = await w.payer();
  } catch {
    // The wallet stopped answering even after a silent retry: connect it again.
    w.disconnect();
    w.openConnect(CONNECT);
    return null;
  }
  if (payer.kind === "browser" && !payer.utxos.length) return { trouble: emptyWallet(network) };
  return { payer };
}

export function ChainActionButton({
  network,
  slug,
  action,
  children,
  what,
  connect,
  variant = "primary",
  full,
  disabled,
  className,
  sentLine,
  onSent,
}: {
  network: Network;
  slug: string;
  action: ChainAction | (() => ChainAction | string);
  children: React.ReactNode;
  /** What the wallet is asked to sign, in its own window. */
  what: string;
  /** Why to connect, when no wallet is connected. */
  connect?: string;
  variant?: "primary" | "quiet" | "ghost";
  full?: boolean;
  disabled?: boolean;
  className?: string;
  /** What to say once it is on chain. */
  sentLine?: string;
  onSent?: (txHash: string) => void;
}) {
  const w = useWallet();
  const router = useRouter();
  // Live amounts change every second. Follow the agreement across a reload,
  // even when another agreement had the exact same amount and recipient.
  // A sent transaction is remembered under the thing it acts on, not only its words: two cards for the same
  // person both "Send the card's record", and the second must not show the first one's record as its own.
  const pendingKey =
    typeof action === "function"
      ? what
      : action.kind === "schedule"
        ? "schedule/" + action.id
        : [what, "card" in action ? action.card : "", "id" in action ? action.id : ""].filter(Boolean).join("/");
  const pending = usePending(network, slug, w.connected?.address, pendingKey);
  const [phase, setPhase] = useState<Phase>({ p: "idle" });
  const [trouble, setTrouble] = useState<Trouble | null>(null);
  // A step that lands can hand this same button its next step (a card's seeds, then its record; a vote's
  // parts 1, 2, 3): once the landed transaction is behind it, show the new step's button, not "Sent.".
  const [shownFor, setShownFor] = useState(pendingKey);
  if (shownFor !== pendingKey) {
    setShownFor(pendingKey);
    if (phase.p === "sent" && phase.landed) {
      setPhase({ p: "idle" });
      setTrouble(null);
    }
  }
  // One confirmation, where the person is looking: the line in place while this stays on the page;
  // the corner note only when the refresh that follows the landing replaces it (a step that moves on).
  const justLanded = useRef<{ line: string; txHash: string } | null>(null);
  useEffect(
    () => () => {
      if (justLanded.current) postLanded(justLanded.current.line, justLanded.current.txHash, network);
    },
    [network],
  );

  useEffect(() => {
    if (phase.p !== "sent" || phase.landed) return;
    const id = setInterval(
      async () => {
        const r = await txOnChainAction(network, phase.txHash).catch(() => null);
        if (r?.ok && r.value) {
          pending.forget(phase.txHash);
          setPhase({ ...phase, landed: true });
          justLanded.current = { line: sentLine ?? "On chain.", txHash: phase.txHash };
          window.setTimeout(() => (justLanded.current = null), 5_000);
          router.refresh();
        }
      },
      network === "devnet" ? 1_500 : 5_000,
    );
    return () => clearInterval(id);
  }, [phase, network, router, sentLine]);

  const go = async () => {
    setTrouble(null);
    if (!w.connected) return w.openConnect(connect ?? CONNECT);
    const a = typeof action === "function" ? action() : action;
    if (typeof a === "string") return setTrouble({ title: "Not ready", message: a, fix: null });
    setPhase({ p: "building" });
    try {
      const ready = await walletCoins(w, network, connect ?? CONNECT);
      if (!ready || "trouble" in ready) {
        setPhase({ p: "idle" });
        return ready && setTrouble(ready.trouble);
      }
      const r = await buildActionAction(network, slug, a, ready.payer);
      if (!r.ok) {
        setPhase({ p: "idle" });
        return setTrouble({ title: r.refusal ? "Refused" : "Couldn't build it", message: r.error, fix: r.refusal?.fix ?? null });
      }
      setPhase({ p: "review", built: r.value, network, slug, address: w.connected.address, title: what });
    } catch (e) {
      setPhase({ p: "idle" });
      setTrouble({ title: "Couldn’t prepare the transaction", message: e instanceof Error ? e.message : String(e), fix: null });
    }
  };

  const sign = async () => {
    if (phase.p !== "review" || !w.connected) return;
    const { built } = phase;
    try {
      setPhase({ p: "signing" });
      const witnesses = await w.signTx(built.tx, `${phase.title} · fee ${money("lovelace", built.fee).text}`);
      pending.remember(built.txHash);
      setPhase({ p: "sending" });
      const result = await submitActionAction(network, slug, built.tx, witnesses).catch(() => null);
      // A clear refusal from the node means it never entered the mempool: say so instead of waiting forever.
      // No reply at all (null) stays ambiguous, so that case still waits for the chain.
      if (result && !result.ok && !/already|BadInputs|ValueNotConserved.*spent/i.test(result.error)) {
        pending.forget(built.txHash);
        setPhase({ p: "idle" });
        return setTrouble({ title: "Not sent, no money moved", message: result.error, fix: null });
      }
      setPhase({ p: "sent", txHash: built.txHash, landed: false });
      if (result?.ok && onSent) queueMicrotask(() => onSent(built.txHash));
    } catch (e) {
      setPhase({ p: "idle" });
      setTrouble(
        isRefusal(e)
          ? { title: "You declined. Nothing was signed.", message: "Nothing was sent.", fix: null }
          : { title: "Not sent, no money moved", message: e instanceof Error ? e.message : String(e), fix: null },
      );
    }
  };

  if (phase.p === "idle" && pending.hash) {
    const hash = pending.hash;
    return (
      <Recovered
        key={hash}
        autoDone={typeof action !== "function" && (action.kind === "campaign-claim" || action.kind === "schedule")}
        network={network}
        hash={hash}
        done={() => {
          pending.forget(hash);
          router.refresh();
        }}
      />
    );
  }

  if (phase.p === "sent")
    return (
      <div className={cn("rise flex items-start gap-2.5 rounded-[12px] bg-sunken p-3.5", className)} aria-live="polite">
        <span className={cn("mt-[3px] grid size-4 place-items-center rounded-full", phase.landed ? "bg-kept text-white" : "bg-waiting/30")}>
          {phase.landed ? <Check className="size-3" /> : <span className="size-1.5 animate-pulse rounded-full bg-waiting" />}
        </span>
        <div className="min-w-0 text-[13.5px] leading-5">
          <div className="text-ink">
            {phase.landed ? (sentLine ?? "On chain.") : "Checking the original transaction. Wait for confirmation before trying again."}
          </div>
          {explorerTx(network, phase.txHash) ? (
            <a
              href={explorerTx(network, phase.txHash)!}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-mono text-[12px] text-blue hover:underline"
            >
              {shortHash(phase.txHash)}
              <ExternalLink className="size-3" />
            </a>
          ) : (
            <span className="font-mono text-[12px] text-ink-3">{shortHash(phase.txHash)}</span>
          )}
        </div>
      </div>
    );

  const reconnecting = !w.connected && w.status.s === "enabling";
  const busy = phase.p !== "idle" || reconnecting;
  return (
    <div className={cn("space-y-3", full && "w-full", className)}>
      {phase.p === "review" && (
        <TransactionReview network={network} slug={slug} review={phase} close={() => setPhase({ p: "idle" })} sign={sign} />
      )}
      <Btn variant={variant} full={full} busy={busy} disabled={disabled} onClick={go}>
        {reconnecting ? "Connecting wallet…" : phase.p === "building"
          ? "Building…"
          : phase.p === "signing"
            ? "Confirm in your wallet…"
            : phase.p === "sending"
              ? "Sending…"
              : children}
      </Btn>
      <TroubleNote trouble={trouble} />
    </div>
  );
}

type ItemDraft =
  { ok: true; value: PaymentView } | { ok: false; error: string; refusal?: { label: string; message: string; fix: string | null } };

/** Drafts an item, then opens its signing page, where the drafter signs first. */
export function useDraftItem(network: Network) {
  const w = useWallet();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [trouble, setTrouble] = useState<Trouble | null>(null);
  const draft = async (connect: string, run: (payer: Awaited<ReturnType<typeof w.payer>>) => Promise<ItemDraft>) => {
    setTrouble(null);
    if (!w.connected) return w.openConnect(connect);
    if (!w.signedIn)
      return setTrouble({
        title: "Sign in first",
        message: "Drafting names you as its first signer: sign in with the wallet you're connected with.",
        fix: null,
      });
    setBusy(true);
    try {
      const ready = await walletCoins(w, network, connect);
      if (!ready) return;
      if ("trouble" in ready) return setTrouble(ready.trouble);
      const r = await run(ready.payer);
      if (!r.ok) return setTrouble({ title: r.refusal ? "Refused" : "Couldn't draft it", message: r.error, fix: r.refusal?.fix ?? null });
      router.push(`/${network}/sign/${r.value.id}`);
    } catch (e) {
      setTrouble({ title: "Couldn't draft it", message: e instanceof Error ? e.message : String(e), fix: null });
    } finally {
      setBusy(false);
    }
  };
  return { draft, busy, trouble, setTrouble };
}

export function TroubleNote({ trouble }: { trouble: Trouble | null }) {
  if (!trouble) return null;
  return (
    <Problem
      title={trouble.title}
      tone={trouble.empty ? "waiting" : "refused"}
      fix={
        trouble.empty === "preprod" ? (
          <TestFunds network="preprod" compact />
        ) : trouble.fix ? (
          <span className="text-[13px] text-ink-2">{trouble.fix}</span>
        ) : undefined
      }
    >
      {trouble.message}
    </Problem>
  );
}

/** The signers who sign an item: you, and enough others to reach the threshold. */
export function SignersPick({
  members,
  threshold,
  you,
  value,
  onChange,
  label = "Who signs",
}: {
  members: { key: string; label: string; address?: string | null }[];
  threshold: number;
  you: string;
  value: string[];
  onChange: (v: string[]) => void;
  label?: string;
}) {
  if (threshold <= 1) return null;
  return (
    <fieldset>
      <legend className="t-label mb-1">{label}</legend>
      <p className="mb-2 text-[12.5px] leading-[18px] text-ink-3">
        {threshold} of {members.length} sign, including you. {value.length >= threshold && threshold<members.length && "Uncheck someone to choose a different signer."}
      </p>
      <ul className="space-y-1">
        {members.map((m) => {
          const on = value.includes(m.key) || m.key === you;
          return (
            <li key={m.key}>
              <label
                className={cn(
                  "flex items-center gap-3 rounded-[10px] px-2.5 py-1.5 text-[14px]",
                  m.key === you ? "cursor-default text-blue" : "cursor-pointer text-ink hover:bg-sunken",
                )}
              >
                <input
                  type="checkbox"
                  aria-label={`${m.label} signs`}
                  checked={on}
                  disabled={m.key === you || (!on && value.length >= threshold)}
                  onChange={(e) => {
                    const rest = value.filter((k) => k !== m.key && k !== you);
                    const next = e.target.checked ? [...rest, m.key] : rest;
                    onChange([you, ...next]);
                  }}
                  className="size-4 accent-[var(--color-blue)]"
                />
                <Identicon seed={m.address ?? m.key} size={16} you={m.key === you} />
                {m.label}
                {m.key === you && " (you)"}
              </label>
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}

/** The default pick: you, then the first others up to the threshold. */
export function defaultSigners(members: { key: string }[], threshold: number, you: string) {
  return [
    you,
    ...members
      .map((m) => m.key)
      .filter((k) => k !== you)
      .slice(0, Math.max(0, threshold - 1)),
  ];
}
