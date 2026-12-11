"use client";

// Adding money (ACC-05, ACC-06, NET-04): anyone with a wallet, no sign-in. The account's deposit
// rule runs in the transaction, so a token the account doesn't take is refused with the reason,
// and the account's script address is never shown as a place to send: the link and its QR open
// this same box on the deposit page.

import { Check, Copy, ExternalLink } from "lucide-react";
import { RetryNote } from "../refusal";
import QRCode from "qrcode";
import { useEffect, useState } from "react";
import { buildDepositAction, submitDepositAction, txOnChainAction } from "@/lib/actions";
import { shortAddress } from "@/lib/address";
import { money, parseAmount, tokenOf, usd } from "@/lib/format";
import { explorerTx, FAUCETS, NETWORK, type Network } from "@/lib/networks";
import { cn } from "@/lib/utils";
import { isRefusal } from "@/lib/wallet/cip30";
import { Identicon, Label } from "@/components/yk/bits";
import { Btn, Problem, Segmented, TextField } from "../form";
import { useWallet } from "../wallet";

type Phase = { p: "idle" } | { p: "building" } | { p: "signing" } | { p: "sending" } | { p: "sent"; txHash: string; landed: boolean };

export function DepositBox({
  network,
  slug,
  name,
  units,
  adaUsd,
  heading = true,
  qr = true,
}: {
  network: Network;
  slug: string;
  name: string;
  /** What the account takes: ada first, then its listed tokens. */
  units: string[];
  adaUsd: number | null;
  heading?: boolean;
  qr?: boolean;
}) {
  const w = useWallet();
  const [unit, setUnit] = useState(units[0] ?? "lovelace");
  const [amount, setAmount] = useState("");
  const [phase, setPhase] = useState<Phase>({ p: "idle" });
  const [refusal, setRefusal] = useState<{ title: string; message: string; fix: string | null } | null>(null);
  const t = tokenOf(unit);
  const q = parseAmount(amount, t.decimals);

  // Follow a sent deposit until the chain has it.
  useEffect(() => {
    if (phase.p !== "sent" || phase.landed) return;
    const id = setInterval(async () => {
      const r = await txOnChainAction(network, phase.txHash);
      if (r.ok && r.value) setPhase({ ...phase, landed: true });
    }, network === "devnet" ? 1_500 : 5_000);
    return () => clearInterval(id);
  }, [phase, network]);

  const add = async () => {
    setRefusal(null);
    if (!w.connected) return w.openConnect(`Connect the wallet you're adding money from. ${name} takes it under its own rules.`);
    if (q === null || q <= 0n) return setRefusal({ title: "Enter an amount", message: `How much ${t.ticker} to add.`, fix: null });
    setPhase({ p: "building" });
    try {
      const r = await buildDepositAction(network, slug, [{ unit, amount: q.toString() }], await w.payer());
      if (!r.ok) {
        setPhase({ p: "idle" });
        return setRefusal({ title: r.refusal ? "Refused" : "Couldn't build the deposit", message: r.error, fix: r.refusal?.fix ?? null });
      }
      setPhase({ p: "signing" });
      const witnesses = await w.signTx(r.value.tx);
      setPhase({ p: "sending" });
      const s = await submitDepositAction(network, slug, r.value.tx, witnesses);
      if (!s.ok) {
        setPhase({ p: "idle" });
        return setRefusal({ title: "Not sent, no money moved", message: s.error, fix: null });
      }
      setPhase({ p: "sent", txHash: r.value.txHash, landed: false });
      setAmount("");
    } catch (e) {
      setPhase({ p: "idle" });
      setRefusal(
        isRefusal(e)
          ? { title: `${w.connected?.name ?? "Your wallet"} didn't sign`, message: "Nothing was sent. Try again when you're ready.", fix: null }
          : { title: "Not sent, no money moved", message: e instanceof Error ? e.message : String(e), fix: null },
      );
    }
  };

  const presets = unit === "lovelace" ? ["50", "100", "500"] : ["25", "100", "500"];
  const busy = phase.p === "building" || phase.p === "signing" || phase.p === "sending";

  return (
    <div>
      {heading && (
        <>
          <Label>Add money · {NETWORK[network].label}</Label>
          <h2 className="mt-2 text-[21px] leading-[26px] tracking-[-0.02em]">Add money to {name}</h2>
          <p className="mt-1.5 text-[14px] leading-5 text-ink-2">From any wallet. It can only leave under the rules on this page.</p>
        </>
      )}

      {phase.p === "sent" ? (
        <div className="rise mt-5 rounded-[14px] bg-sunken p-4">
          <div className="flex items-center gap-2 text-[14px] text-ink">
            {phase.landed ? <Check className="size-4 text-kept-text" /> : <span className="size-2 animate-pulse rounded-[2px] bg-waiting" />}
            {phase.landed ? "Landed. It's in the account." : "Sent. Waiting for the network…"}
          </div>
          <div className="mt-2 flex flex-wrap gap-3 text-[13px]">
            {explorerTx(network, phase.txHash) && (
              <a href={explorerTx(network, phase.txHash)!} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-blue hover:underline">
                View the transaction <ExternalLink className="size-3" />
              </a>
            )}
            <button className="text-ink-2 hover:text-ink" onClick={() => setPhase({ p: "idle" })}>
              Add more
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-5 space-y-4">
          {units.length > 1 && (
            <Segmented label="Asset" value={unit} options={units.map((u) => ({ value: u, label: tokenOf(u).ticker }))} onChange={(u) => setUnit(u)} />
          )}
          <TextField
            label="Amount"
            value={amount}
            onChange={setAmount}
            mono
            prefix={t.ticker}
            inputMode="decimal"
            placeholder="0"
            hint={q !== null && q > 0n ? (usd(unit, q, adaUsd) ?? undefined) : undefined}
          />
          <div className="flex gap-1.5">
            {presets.map((p) => (
              <button key={p} onClick={() => setAmount(p)} className="rounded-md border border-hairline px-2.5 py-1 font-mono text-[12px] text-ink-2 hover:bg-sunken hover:text-ink">
                {t.ticker === "₳" ? "₳" : t.ticker} {p}
              </button>
            ))}
          </div>
          {refusal && (
            <Problem
              title={refusal.title}
              fix={
                refusal.fix ? (
                  <span className="text-[13px] text-ink-2">
                    {refusal.fix}{" "}
                    {network === "preprod" && /faucet/i.test(refusal.fix) && (
                      <a href={unit === "lovelace" ? FAUCETS.ada : FAUCETS.tusdm} target="_blank" rel="noreferrer" className="text-blue hover:underline">
                        Open the faucet
                      </a>
                    )}
                  </span>
                ) : refusal.title.startsWith("Couldn't") ? (
                  <RetryNote />
                ) : null
              }
            >
              {refusal.message}
            </Problem>
          )}
          <Btn full busy={busy} onClick={add}>
            {phase.p === "building"
              ? "Building…"
              : phase.p === "signing"
                ? `Confirm in ${w.connected?.name ?? "your wallet"}`
                : phase.p === "sending"
                  ? "Sending…"
                  : !w.connected
                    ? "Connect a wallet"
                    : q !== null && q > 0n
                      ? `Add ${money(unit, q).text}`
                      : "Add money"}
          </Btn>
          {w.connected && (
            <p className="flex items-center justify-center gap-1.5 text-[12px] text-ink-3">
              <Identicon seed={w.connected.address} size={12} you /> from {w.connected.name} · {shortAddress(w.connected.address)}
            </p>
          )}
          {network === "preprod" && (
            <p className="text-center text-[12px] text-ink-3">
              Test money:{" "}
              <a href={FAUCETS.ada} target="_blank" rel="noreferrer" className="text-blue hover:underline">
                tADA faucet
              </a>
              {units.includes(NETWORK.preprod.stable!.unit) && (
                <>
                  {" · "}
                  <a href={FAUCETS.tusdm} target="_blank" rel="noreferrer" className="text-blue hover:underline">
                    tUSDM faucet
                  </a>
                </>
              )}
            </p>
          )}
        </div>
      )}
      {qr && <DepositLink network={network} slug={slug} />}
    </div>
  );
}

/** The deposit link and its QR: they open this box, never a bare address. */
export function DepositLink({ network, slug, className }: { network: Network; slug: string; className?: string }) {
  const [url, setUrl] = useState("");
  const [svg, setSvg] = useState("");
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    const u = `${window.location.origin}/${network}/${slug}/deposit`;
    setUrl(u);
    void QRCode.toString(u, { type: "svg", margin: 0, errorCorrectionLevel: "M", color: { dark: "#111111", light: "#ffffff" } }).then(setSvg);
  }, [network, slug]);
  return (
    <div className={cn("mt-6 border-t border-hairline pt-5", className)}>
      <div className="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-4">
        <div className="size-[88px] rounded-[10px] border border-hairline bg-white p-2" aria-label="QR code of the deposit link" role="img" dangerouslySetInnerHTML={{ __html: svg }} />
        <div className="min-w-0">
          <div className="text-[13px] text-ink">Deposit link</div>
          <p className="mt-0.5 text-[12.5px] leading-[17px] text-ink-2">Share it, or scan it from a phone wallet. It opens this box.</p>
          <button
            onClick={async () => {
              await navigator.clipboard.writeText(url);
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
            className="mt-1.5 inline-flex max-w-full items-center gap-1.5 text-[12.5px] text-blue hover:underline"
          >
            {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
            <span className="truncate font-mono">{url.replace(/^https?:\/\//, "")}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
