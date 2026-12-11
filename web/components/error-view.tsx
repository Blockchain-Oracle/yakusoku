"use client";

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
      {error.digest && <p className="mt-4 font-mono text-[12px] text-ink-3">Reference {error.digest}</p>}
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
