"use client";

import { ArrowUpRight, Download, RotateCw } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { day, quantity } from "@/lib/format";
import { NETWORK, type Network } from "@/lib/networks";
import { canImport, during, proofPath, utcDate, walletCsv, type WalletFormat, type WalletReport } from "@/lib/wallet-report";
import { Art } from "./art";
import { Select } from "./select";

export function WalletDocuments({ network, address, hidden }: { network: Network; address: string; hidden: boolean }) {
  const [refresh, reload] = useState(0);
  const [report, setReport] = useState<WalletReport | null>(null);
  const [error, setError] = useState("");
  const [from, start] = useState("");
  const [through, end] = useState("");
  const [format, choose] = useState<WalletFormat>("detailed");
  useEffect(() => {
    const abort = new AbortController();
    async function load() {
      setError("");
      setReport(null);
      try {
        const res = await fetch("/" + network + "/explore/wallet/documents", { signal: abort.signal, cache: "no-store" });
        if (res.status === 401) {
          setError("Sign in again with the receiving wallet to see these documents.");
          return;
        }
        if (!res.ok) throw new Error();
        const result: WalletReport = await res.json();
        if (result.address !== address) {
          setError("The active wallet changed. Reload My wallet before exporting.");
          return;
        }
        if (!abort.signal.aborted) setReport(result);
      } catch {
        if (!abort.signal.aborted) setError("We couldn’t load your receipts. Check your connection and try again.");
      }
    }
    void load();
    return () => abort.abort();
  }, [network, address, refresh]);

  const invalid = !!(from && through && from > through);
  const visible = during(report?.receipts ?? [], from, through);
  const partial = !!report?.missing.length;
  const unsupported = format === "koinly" && !canImport(visible);
  const disabled = partial || invalid || !visible.length || unsupported;
  const dates = [from || "start", through || utcDate(Date.now())];
  const payslips = visible.filter((r) => r.kind === "Payment" && r.payment);
  function download() {
    if (disabled) return;
    const blob = new Blob([walletCsv(network, visible, format, location.origin)], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = ["yakusoku", network, "receipts", format, ...dates].join("-") + ".csv";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
  }

  return (
    <>
      <section className="ledger-box text-sm">
        <div className="flex items-center justify-between gap-2">
          <div>
            <small className="mb-1">Documents · {NETWORK[network].label}</small>
            <h2>Tax report</h2>
          </div>
          <Art name="proof" className="size-16 object-contain" />
        </div>
        <p>Check payments, campaign rewards, membership redemptions and schedule releases recorded in Yakusoku.</p>
        {!report && !error && <p role="status">Checking each receipt on Cardano…</p>}
        {(error || partial) && (
          <div role="alert">
            <p>{error || "Some receipts couldn’t be verified. Downloads will be available when every transaction checks out."}</p>
            {report?.missing.map((hash) => (
              <Link key={hash} className="block py-1 underline" href={proofPath(network, hash)} prefetch={false}>
                Check {hash.slice(0, 10)}…{hash.slice(-6)}
              </Link>
            ))}
            <button className="quiet-pill mt-3" onClick={() => reload(refresh + 1)}>
              Try again
            </button>
          </div>
        )}
        {report && !report.receipts.length && !partial && (
          <p role="status">No receipts yet. Payments will appear here once confirmed. Locked funds and uncollected rewards stay in Overview.</p>
        )}
        {report && report.receipts.length > 0 && (
          <>
            <div className="campaign-form mt-5">
              <div className="flex flex-wrap gap-3">
                <label className="min-w-0 flex-[1_1_155px]">
                  From (UTC)
                  <input type="date" value={from} onChange={(e) => start(e.target.value)} />
                </label>
                <label className="min-w-0 flex-[1_1_155px]">
                  Through (UTC)
                  <input type="date" value={through} onChange={(e) => end(e.target.value)} />
                </label>
              </div>
              <label>
                CSV format
                <Select
                  variant="field"
                  value={format}
                  onChange={(v) => choose(v as WalletFormat)}
                  options={[
                    { value: "detailed", label: "Detailed receipts" },
                    { value: "koinly", label: "Koinly Universal" },
                  ]}
                />
              </label>
            </div>
            {invalid ? (
              <p role="alert">Choose an end date on or after the start date.</p>
            ) : !visible.length ? (
              <p role="status">No confirmed receipts in these dates.</p>
            ) : unsupported ? (
              <p role="alert">A symbol is ambiguous or its precision is unknown. Use Detailed receipts for the exact asset IDs and base units.</p>
            ) : (
              <p>One row per asset. Gross amounts include any ADA sent with tokens. Your share of the network fee appears once per transaction.</p>
            )}
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <button className="connect-wallet disabled:cursor-not-allowed disabled:opacity-50" disabled={disabled} onClick={download}>
                <Download size={16} />
                Download CSV
              </button>
              {(from || through) && (
                <button
                  className="flex min-h-10 items-center gap-2 underline"
                  onClick={() => {
                    start("");
                    end("");
                  }}
                >
                  <RotateCw size={14} />
                  All dates
                </button>
              )}
            </div>
            <small className="mt-4">
              {NETWORK[network].test
                ? "Test assets have no USD values. Keep this file separate from real tax records."
                : "Historical USD prices are unavailable. Verify token mappings and prices before using this file."}
            </small>
          </>
        )}
      </section>
      {payslips.length > 0 && (
        <details className="ledger-box">
          <summary className="cursor-pointer font-medium">Payslips ({payslips.length})</summary>
          {payslips.map((r) => (
            <a key={r.hash + "#" + r.index} className="money-line" href={"/" + network + "/sign/" + r.payment + "/payslip?output=" + r.index}>
              <span className="min-w-0 flex-1">
                <b>{r.project}</b>
                <small>
                  {day(r.time, { year: true })} · {r.hash.slice(0, 10)}…#{r.index}
                </small>
              </span>
              <span className="flex items-center gap-2 text-sm">
                PDF <Download size={15} aria-hidden />
              </span>
            </a>
          ))}
        </details>
      )}
      {visible.length > 0 && (
        <section className="ledger-box">
          <div className="flex flex-wrap items-baseline justify-between gap-1">
            <h2>Verified receipts</h2>
            <small role="status">
              {visible.length} {visible.length === 1 ? "output" : "outputs"}
            </small>
          </div>
          {visible.map((r) => (
            <Link key={r.hash + "#" + r.index} className="money-line flex-wrap" href={proofPath(network, r.hash, r.index)} prefetch={false}>
              <span className="min-w-0 flex-1 max-[440px]:basis-[85%]">
                <b>{r.project}</b>
                <small>
                  {r.kind} · {day(r.time, { year: true })}
                </small>
                <small className="font-mono">
                  {r.hash.slice(0, 10)}…#{r.index}
                </small>
              </span>
              <span className="ml-auto min-w-0 text-right tabular-nums max-[440px]:order-3 max-[440px]:flex max-[440px]:basis-full max-[440px]:flex-wrap max-[440px]:items-baseline max-[440px]:gap-x-3 max-[440px]:text-left">
                {hidden
                  ? "••••"
                  : r.assets.map((a) => (
                      <strong key={a.unit} className="block">
                        {quantity(a.amount, a.decimals ?? 0)} {a.ticker || "base units"}
                      </strong>
                    ))}
                {!hidden && r.fee && (
                  <small>
                    Fee {quantity(r.fee, 6)} {NETWORK[network].ada}
                  </small>
                )}
              </span>
              <ArrowUpRight aria-hidden size={15} />
            </Link>
          ))}
        </section>
      )}
    </>
  );
}
