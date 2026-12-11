"use client";

import { CopyButton } from "@/components/app/copy-text";
import Link from "next/link";
import { useEffect } from "react";

/** The designed error (SHELL-08): what broke, that no money moved because of it, and a way to try again. */
export function ErrorView({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <main className="mx-auto w-full max-w-[720px] flex-1 px-4 pb-24 pt-16 sm:px-8 md:pt-24">
      <h1 className="t-display-sm text-balance">
        This page broke. <span className="text-ink-2">Nothing was signed or sent because of it: money only moves when you confirm in your wallet.</span>
      </h1>
      {error.digest && (
        <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 text-[12.5px] text-ink-3">
          <span>
            Reference <span className="font-mono text-ink-2">{error.digest}</span>: quote it if you report this; the server&apos;s log keeps the details under it.
          </span>
          <CopyButton text={error.digest} what="the reference" />
        </div>
      )}
      <div className="mt-8 flex flex-wrap gap-2">
        <button onClick={reset} className="inline-flex h-10 items-center rounded-[10px] bg-ink px-4 text-[14px] text-on-primary hover:opacity-85">
          Try again
        </button>
        <Link href="/status" className="inline-flex h-10 items-center rounded-[10px] border border-hairline bg-raised px-4 text-[14px] text-ink hover:bg-sheet">
          Check the status
        </Link>
      </div>
    </main>
  );
}
