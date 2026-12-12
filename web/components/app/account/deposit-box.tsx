"use client";

import { TransactionReview, type Review } from "../transaction-review";
import { Recovered, usePending } from "../pending";

// Adding money (ACC-05, ACC-06, NET-04): anyone with a wallet, no sign-in. The account's deposit
// rule runs in the transaction, so a token the account doesn't take is refused with the reason,
// and the account's script address is never shown as a place to send: the link and its QR open
// this same box on the deposit page.

import { Check, ChevronRight, ExternalLink } from "lucide-react";
import { RetryNote } from "../refusal";
import QRCode from "qrcode";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { buildDepositAction, submitDepositAction, txOnChainAction } from "@/lib/actions";
import { shortAddress } from "@/lib/address";
import { listWords, money, moneyShort, parseAmount, shortHash, tokenOf, usd } from "@/lib/format";
import { explorerTx, FAUCETS, NETWORK, type Network } from "@/lib/networks";
import { cn } from "@/lib/utils";
import { isRefusal } from "@/lib/wallet/cip30";
import { Identicon, Label } from "@/components/yk/bits";
import { CopyButton } from "../copy-text";
import { Btn, Problem, Segmented, TextField } from "../form";
import { useWallet } from "../wallet";

type Sent = {
  txHash: string;
  landed: boolean;
  amount: { unit: string; q: string };
  from: { name: string; address: string };
  at: number;
  before: string | null;
};
type Phase = Review | { p: "idle" } | { p: "building" } | { p: "signing" } | { p: "sending" } | ({ p: "sent" } & Sent);

const clock = (t: number) => new Date(t).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

export function DepositBox({
  network,
  slug,
  name,
  units,
  adaUsd,
  balances,
  heading = true,
  kicker,
  waiting,
  qr = true,
  initialUnit,
  refusedToken = null,
}: {
  network: Network;
  slug: string;
  name: string;
  /** What the account takes: ada first, then its listed tokens. */
  units: string[];
  adaUsd: number | null;
  /** The account's balance by unit, as the page last read it: a landed deposit says the new one. */
  balances?: Record<string, string>;
  /** The whole heading; "label": its label line only, where the page's own heading says the rest. */
  heading?: boolean | "label";
  /** The heading's label, where the page gives the box a purpose ("Step 1 of 2 · Add money"). */
  kicker?: string;
  /** A waiting row under the heading ("Waiting for the first deposit"). */
  waiting?: string;
  /** The deposit link and its QR: in full, or as one row ("row") in a box that does more. */
  qr?: boolean | "row";
  /** The token a deposit link named, when the account takes it. */
  initialUnit?: string;
  /** The token a deposit link named, when the account doesn't take it. */
  refusedToken?: string | null;
}) {
  const w = useWallet();
  const router = useRouter();
  const base = `/${network}/${slug}`;
  const [unit, setUnit] = useState(initialUnit && units.includes(initialUnit) ? initialUnit : (units[0] ?? "lovelace"));
  const tickers = units.map((u) => (u === "lovelace" ? "ada" : tokenOf(u).ticker));
  const takes = { and: listWords(tickers, "and"), or: listWords(tickers, "or") };
  const [amount, setAmount] = useState("");
  const pending = usePending(network, slug, w.connected?.address, "deposit");
  const [phase, setPhase] = useState<Phase>({ p: "idle" });
  const [refusal, setRefusal] = useState<{ title: string; message: string; fix: string | null } | null>(null);
  const [fee, setFee] = useState<{ key: string; fee: string | null } | null>(null);
  const amountBox = useRef<HTMLDivElement>(null);
  const t = tokenOf(unit);
  const q = parseAmount(amount, t.decimals);

  // Follow a sent deposit until the chain has it, then refresh the page so its balance shows it too.
  useEffect(() => {
    if (phase.p !== "sent" || phase.landed) return;
    const id = setInterval(
      async () => {
        const r = await txOnChainAction(network, phase.txHash).catch(() => null);
        if (r?.ok && r.value) {
          pending.forget(phase.txHash);
          setPhase({ ...phase, landed: true });
          router.refresh();
        }
      },
      network === "devnet" ? 1_500 : 5_000,
    );
    return () => clearInterval(id);
  }, [phase, network, router]);

  // The network fee before the button: the deposit is built (not signed) once the amount settles.
  const feeKey = w.connected && q !== null && q > 0n ? `${w.connected.address}|${unit}|${q}` : null;
  useEffect(() => {
    if (!feeKey || phase.p !== "idle") return;
    let live = true;
    const id = setTimeout(async () => {
      try {
        const r = await buildDepositAction(network, slug, [{ unit, amount: q!.toString() }], await w.payer());
        if (live) setFee({ key: feeKey, fee: r.ok ? r.value.fee : null });
      } catch {
        if (live) setFee({ key: feeKey, fee: null });
      }
    }, 700);
    return () => {
      live = false;
      clearTimeout(id);
    };
    // w.payer reads the wallet as it is when the timer fires.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [feeKey, network, slug]);
  const feeNow = fee && fee.key === feeKey ? fee.fee : undefined;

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
      setPhase({
        p: "review",
        built: r.value,
        network,
        slug,
        address: w.connected.address,
        title: "Add money",
        deposit: { account: name, unit, q: q.toString() },
      });
    } catch (e) {
      setPhase({ p: "idle" });
      setRefusal({ title: "Couldn’t prepare the transaction", message: e instanceof Error ? e.message : String(e), fix: null });
    }
  };

  const sign = async () => {
    if (phase.p !== "review" || !w.connected) return;
    const { built } = phase;
    const { unit, q, account: name } = phase.deposit!;
    const from = { name: w.connected.name, address: phase.address };
    try {
      setPhase({ p: "signing" });
      const witnesses = await w.signTx(built.tx, `Add ${money(unit, q).text} to ${name} · fee ${money("lovelace", built.fee).text}`);
      pending.remember(built.txHash);
      setPhase({ p: "sending" });
      const sent = {
        p: "sent" as const,
        txHash: built.txHash,
        landed: false,
        amount: { unit, q: q.toString() },
        from,
        at: Date.now(),
        before: balances?.[unit] ?? null,
      };
      await submitDepositAction(network, slug, built.tx, witnesses).catch(() => null);
      setPhase(sent);
      setAmount("");
    } catch (e) {
      setPhase({ p: "idle" });
      setRefusal(
        isRefusal(e)
          ? { title: "You declined. Nothing was signed.", message: "Nothing was sent. Add it again when you're ready.", fix: null }
          : { title: "Not sent, no money moved", message: e instanceof Error ? e.message : String(e), fix: null },
      );
    }
  };

  if (phase.p === "idle" && pending.hash) {
    const hash = pending.hash;
    return (
      <Recovered
        key={hash}
        network={network}
        hash={hash}
        done={() => {
          pending.forget(hash);
          router.refresh();
        }}
      />
    );
  }

  const presets = unit === "lovelace" ? ["50", "100", "500"] : ["25", "100", "500"];
  const busy = phase.p === "review" || phase.p === "building" || phase.p === "signing" || phase.p === "sending";
  const firstTicker = tickers[0] ?? "ada";

  return (
    <div>
      {heading === "label" ? (
        <Label>{kicker ?? "Add money · from any wallet"}</Label>
      ) : (
        heading && (
          <>
            <Label>{kicker ?? `Add money · ${NETWORK[network].label}`}</Label>
            <h2 className="mt-2 text-[21px] leading-[26px] tracking-[-0.02em] text-balance">Add money to {name}</h2>
            {!waiting && (
              <p className="mt-1.5 text-pretty text-[14px] leading-5 text-ink-2">
                From any wallet. It can only leave under the rules on this page.
              </p>
            )}
          </>
        )
      )}
      {waiting && phase.p !== "sent" && (
        <p className="mt-3 flex items-start gap-2 rounded-[10px] bg-sunken px-3 py-2.5 text-pretty text-[13px] leading-[18px] text-ink-2">
          <span className="mt-[5px] size-2 shrink-0 rounded-[2px] bg-waiting" aria-hidden />
          {waiting}
        </p>
      )}

      {phase.p === "sent" ? (
        <SentNote
          phase={phase}
          network={network}
          base={base}
          name={name}
          balances={balances}
          onMore={() => setPhase({ p: "idle" })}
          spaced={!!heading}
        />
      ) : (
        <div className={cn("space-y-4", heading && "mt-5")}>
          {refusedToken && (
            <Problem
              title={`${name} takes only ${takes.or}, so ${refusedToken} can't land.`}
              fix={
                <span className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px]">
                  <button
                    className="text-blue hover:underline"
                    onClick={() => {
                      setUnit(units[0] ?? "lovelace");
                      amountBox.current?.querySelector("input")?.focus();
                    }}
                  >
                    Add {firstTicker} instead
                  </button>
                  <Link href={`${base}/people#signers`} className="text-blue hover:underline">
                    Ask the signers
                  </Link>
                  <details className="group basis-full text-ink-2">
                    <summary className="inline-flex cursor-pointer list-none items-center gap-0.5 text-blue hover:underline">
                      Why <ChevronRight className="size-3.5 transition-transform group-open:rotate-90" />
                    </summary>
                    <p className="mt-1 leading-[18px]">
                      Its rules refuse any token not on its list. Adding {refusedToken} is a terms change, which applies after the public
                      notice period.
                    </p>
                  </details>
                </span>
              }
            />
          )}
          {units.length > 1 && (
            <Segmented
              label="Asset"
              value={unit}
              options={units.map((u) => ({ value: u, label: tokenOf(u).ticker }))}
              onChange={(u) => setUnit(u)}
            />
          )}
          <div ref={amountBox}>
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
          </div>
          <div className="-mt-1.5 flex gap-1.5">
            {presets.map((p) => {
              const on = amount === p;
              return (
                <button
                  key={p}
                  onClick={() => setAmount(p)}
                  aria-pressed={on}
                  className={cn(
                    "rounded-md border px-2.5 py-1 font-mono text-[12px] transition-colors",
                    on ? "border-ink bg-ink text-on-primary" : "border-hairline text-ink-2 hover:bg-sunken hover:text-ink",
                  )}
                >
                  {t.ticker} {p}
                </button>
              );
            })}
          </div>
          {!refusedToken && (
            <p className="text-pretty text-[12.5px] leading-[18px] text-ink-3">
              {name} takes {takes.and}; its rules refuse any other token.
            </p>
          )}
          {refusal && (
            <Problem
              title={refusal.title}
              fix={
                refusal.fix ? (
                  <span className="text-[13px] text-ink-2">
                    {refusal.fix}{" "}
                    {network === "preprod" && /faucet/i.test(refusal.fix) && (
                      <a
                        href={unit === "lovelace" ? FAUCETS.ada : FAUCETS.tusdm}
                        target="_blank"
                        rel="noreferrer"
                        className="text-blue hover:underline"
                      >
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
          {w.connected && (
            <div className="space-y-0.5 text-[12.5px] leading-[18px] text-ink-2">
              <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                <Identicon seed={w.connected.address} size={13} you /> From {w.connected.name}
                <span className="whitespace-nowrap font-mono text-[11.5px] text-ink-3">{shortAddress(w.connected.address)}</span>
              </p>
              {feeKey && (
                <p className="text-ink-3">
                  {feeNow ? (
                    <>
                      Network fee about <span className="whitespace-nowrap">{moneyShort("lovelace", feeNow).text}</span>, paid from your
                      wallet
                    </>
                  ) : feeNow === null ? (
                    "Your wallet shows the network fee before you sign"
                  ) : (
                    "Working out the network fee…"
                  )}
                </p>
              )}
            </div>
          )}
          {phase.p === "review" && (
            <TransactionReview network={network} slug={slug} review={phase} close={() => setPhase({ p: "idle" })} sign={sign} />
          )}
          <Btn full busy={busy} disabled={!!w.connected && !busy && (q === null || q <= 0n)} onClick={add}>
            {phase.p === "building"
              ? "Building…"
              : phase.p === "signing"
                ? `Confirm in ${w.walletName ?? "your wallet"}`
                : phase.p === "sending"
                  ? "Sending…"
                  : !w.connected
                    ? "Connect a wallet"
                    : q !== null && q > 0n
                      ? `Add ${money(unit, q).text}`
                      : "Enter an amount"}
          </Btn>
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
      {qr && <DepositLink network={network} slug={slug} token={unit === "lovelace" ? null : tokenOf(unit).ticker} row={qr === "row"} />}
    </div>
  );
}

/** A deposit after sending: its progress until the chain has it, then what landed, from whom, and where to see it. */
function SentNote({
  phase,
  network,
  base,
  name,
  balances,
  onMore,
  spaced,
}: {
  phase: Sent;
  network: Network;
  base: string;
  name: string;
  balances?: Record<string, string>;
  onMore: () => void;
  spaced: boolean;
}) {
  const what = money(phase.amount.unit, phase.amount.q).text;
  // The page's balance once it has read the chain again: until then it would still be the old one.
  const nowQ = phase.landed ? balances?.[phase.amount.unit] : undefined;
  const balanceNow = nowQ && nowQ !== phase.before ? moneyShort(phase.amount.unit, nowQ).text : null;
  const tx = explorerTx(network, phase.txHash);
  const steps = ["Built", "Signed", phase.landed ? "Sent" : "Checking", phase.landed ? "On chain" : "Waiting for a block"];
  return (
    <div className={cn("rise rounded-[14px] bg-sunken p-4", spaced && "mt-5")} aria-live="polite">
      <div className="flex items-start gap-2.5">
        {phase.landed ? (
          <Check className="mt-[2px] size-4 shrink-0 text-kept-text" />
        ) : (
          <span className="mt-[6px] size-2 shrink-0 animate-pulse rounded-[2px] bg-waiting" />
        )}
        <div className="min-w-0">
          <div className="text-[15px] leading-[21px] text-ink">
            {phase.landed ? `${what} landed from ${phase.from.name}` : `Checking ${what} from ${phase.from.name}`}{" "}
            <span className="whitespace-nowrap text-ink-2">· {clock(phase.at)}</span>
          </div>
          <p className="mt-0.5 text-pretty text-[13px] leading-[19px] text-ink-2">
            {phase.landed
              ? balanceNow
                ? `It's in ${name}: its balance is ${balanceNow} now.`
                : `It's in ${name}; its balance on this page includes it.`
              : "Checking the original transaction. Wait for confirmation before depositing again."}
          </p>
        </div>
      </div>
      <ol className="mt-3 flex flex-wrap gap-x-3 gap-y-1 font-mono text-[11px] uppercase tracking-[0.06em]">
        {steps.map((s, i) => (
          <li key={s} className={cn("flex items-center gap-1.5", i < 3 || phase.landed ? "text-ink-2" : "text-waiting-text")}>
            <span className={cn("size-1.5 rounded-[1px]", i < 3 || phase.landed ? "bg-kept" : "animate-pulse bg-waiting")} aria-hidden />
            {s}
          </li>
        ))}
      </ol>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-hairline pt-3 text-[13px]">
        <Link href={`${base}/activity`} className="inline-flex items-center gap-1 text-blue hover:underline">
          See it in Activity
        </Link>
        {tx ? (
          <a href={tx} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-blue hover:underline">
            The transaction <ExternalLink className="size-3" />
          </a>
        ) : (
          <span className="font-mono text-[11.5px] text-ink-2" title={phase.txHash}>
            tx {shortHash(phase.txHash)}
          </span>
        )}
        {phase.landed && (
          <Btn variant="quiet" className="ml-auto" onClick={onMore}>
            Add more
          </Btn>
        )}
      </div>
    </div>
  );
}

/** The deposit link and its QR: they open this box, never a bare address. */
export function DepositLink({
  network,
  slug,
  token = null,
  row = false,
  className,
}: {
  network: Network;
  slug: string;
  token?: string | null;
  row?: boolean;
  className?: string;
}) {
  const [url, setUrl] = useState("");
  const [svg, setSvg] = useState("");
  useEffect(() => {
    // A token other than ada goes in the link, so it opens with that token picked.
    const u = `${window.location.origin}/${network}/${slug}/deposit${token ? `?token=${encodeURIComponent(token)}` : ""}`;
    setUrl(u);
    void QRCode.toString(u, { type: "svg", margin: 0, errorCorrectionLevel: "M", color: { dark: "#111111", light: "#ffffff" } }).then(
      setSvg,
    );
  }, [network, slug, token]);
  const shown = url.replace(/^https?:\/\//, "");
  if (row)
    return (
      <div className={cn("mt-5 flex items-center gap-3 border-t border-hairline pt-4", className)}>
        <div
          className="size-[64px] shrink-0 rounded-[8px] border border-hairline bg-white p-1.5"
          aria-label="QR code of the deposit link"
          role="img"
          dangerouslySetInnerHTML={{ __html: svg }}
        />
        <div className="min-w-0 flex-1">
          <div className="text-[13px] text-ink">Deposit link</div>
          <p className="truncate font-mono text-[11.5px] text-ink-2" title={url}>
            {shown}
          </p>
          <p className="text-[12px] leading-[16px] text-ink-3">Share it, or scan it from a phone wallet.</p>
        </div>
        <CopyButton text={url} what="the deposit link" />
      </div>
    );
  return (
    <div className={cn("mt-6 border-t border-hairline pt-5", className)}>
      <div className="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-4">
        <div
          className="size-[88px] rounded-[10px] border border-hairline bg-white p-2"
          aria-label="QR code of the deposit link"
          role="img"
          dangerouslySetInnerHTML={{ __html: svg }}
        />
        <div className="min-w-0">
          <div className="text-[13px] text-ink">Deposit link</div>
          <p className="mt-0.5 text-pretty text-[12.5px] leading-[17px] text-ink-2">
            Share it, or scan it from a phone wallet. It opens this box{token ? ` with ${token} picked` : ""}.
          </p>
          <div className="mt-2 flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-ink-2" title={url}>
              {shown}
            </span>
            <CopyButton text={url} what="the deposit link" />
          </div>
        </div>
      </div>
    </div>
  );
}
