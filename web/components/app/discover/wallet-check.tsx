"use client";
import Link from "next/link";
import { useRef, useState, useTransition } from "react";
import { checkWallets } from "@/lib/server/check-wallets";
import { shortAddress } from "@/lib/address";
import type { Network } from "@/lib/networks";

export function WalletCheck({ network }: { network: Network }) {
  const [result, set] = useState<Awaited<ReturnType<typeof checkWallets>>>();
  const input = useRef<HTMLTextAreaElement>(null);
  const [busy, start] = useTransition();
  return (
    <details className="mt-5 text-sm">
      <summary className="cursor-pointer font-medium text-ink underline underline-offset-4">Check up to 10 wallets</summary>
      <p className="mt-2">
        See public releases and rewards across projects. Each payment key counts once. Private pay agreements stay in My pay.
      </p>
      <label className="block mt-3">
        Wallet addresses, one per line
        <textarea
          className="mt-2 block w-full rounded-md border border-hairline bg-paper p-3 font-mono text-xs break-all"
          ref={input}
          rows={4}
          disabled={busy}
          maxLength={1800}
          spellCheck={false}
          autoCapitalize="none"
          onChange={() => set(undefined)}
        />
      </label>
      <button
        className="connect-wallet mt-3"
        disabled={busy}
        onClick={() => {
          const raw = input.current?.value ?? "";
          start(async () => {
            try {
              set(await checkWallets(network, raw));
            } catch {
              set({ error: "Couldn’t check these wallets. Try again." });
            }
          });
        }}
      >
        {busy ? "Checking projects…" : "Check wallets"}
      </button>
      <div aria-live="polite" className="wallet-check-results">
        {result &&
          ("error" in result ? (
            <p className="mt-3">{result.error}</p>
          ) : (
            <>
              {result.duplicates > 0 && <p className="mt-2">Repeated payment keys skipped · {result.duplicates}</p>}
              {result.rows.map(({ address, items, incomplete }) => (
                <article key={address} className="mt-4 border-t border-hairline pt-3">
                  <Link
                    href={"/" + network + "/explore/wallet?address=" + encodeURIComponent(address)}
                    className="font-mono underline"
                  >
                    {shortAddress(address)} ↗
                  </Link>
                  {incomplete ? (
                    <p>Some records couldn’t be verified. Check again shortly.</p>
                  ) : (
                    !items.length && <p>No public releases or rewards found.</p>
                  )}
                  {items.map((item, i) => (
                    <p key={i} className="mt-2">
                      <strong>
                        {item.when} · {item.value}
                      </strong>
                      <br />
                      {item.project}
                    </p>
                  ))}
                </article>
              ))}
            </>
          ))}
      </div>
    </details>
  );
}
