"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowUpRight, Check, Link2, Printer } from "lucide-react";

export function ProofActions({ path }: { path: string }) {
  const [status, setStatus] = useState<"copied" | "manual" | null>(null);
  const [url, setUrl] = useState("");
  async function share() {
    const link = new URL(path, window.location.origin).href;
    try {
      await navigator.clipboard.writeText(link);
      setStatus("copied");
      window.setTimeout(() => setStatus(null), 2200);
    } catch {
      setUrl(link);
      setStatus("manual");
    }
  }
  return (
    <>
      <div className="payment-tools">
        <Link href={path} className="pill primary" prefetch={false}>
          Verify payment <ArrowUpRight size={16} />
        </Link>
        <button type="button" className="pill" onClick={share} aria-live="polite">
          {status === "copied" ? (
            <>
              <Check size={16} />
              Copied
            </>
          ) : (
            <>
              <Link2 size={16} />
              Copy public link
            </>
          )}
        </button>
        <button type="button" className="pill" onClick={() => window.print()} aria-label="Print receipt" title="Print receipt">
          <Printer size={16} />
        </button>
      </div>
      {status === "manual" && (
        <label className="block text-sm mt-3">
          Copy this public proof link
          <input className="block w-full rounded-xl border p-3 mt-1" readOnly value={url} onFocus={(e) => e.currentTarget.select()} />
        </label>
      )}
    </>
  );
}
