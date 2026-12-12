"use client";

import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";

/** A visible copy button for a value shown whole beside it. */
export function CopyButton({ text, what, label = "Copy" }: { text: string; what: string; label?: string }) {
  const [done, setDone] = useState(false);
  const [manual, setManual] = useState(false);
  if (manual) return (
    <input
      readOnly
      autoFocus
      className="max-w-full rounded-md border border-hairline bg-raised px-2 py-1 font-mono text-xs text-ink"
      aria-label={`Select and copy ${what}`}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={() => setManual(false)}
      onKeyDown={(e) => { if (e.key === "Escape") setManual(false); }}
      value={text}
    />
  );
  return (
    <button
      type="button"
      aria-label={`Copy ${what}`}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          setTimeout(() => setDone(false), 1400);
        } catch {
          setManual(true);
        }
      }}
      className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-hairline bg-raised px-2.5 text-[12.5px] text-ink transition-colors hover:bg-sheet"
    >
      {done ? <Check className="size-3.5 text-kept-text" /> : <Copy className="size-3.5 text-ink-3" />}
      {done ? "Copied" : label}
    </button>
  );
}

/** Shows a short form; copies the whole thing (an address, a hash). */
export function CopyText({ text, label, className }: { text: string; label: string; className?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      title={text}
      aria-label={`Copy ${label}`}
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setDone(true);
        setTimeout(() => setDone(false), 1400);
      }}
      className={cn("group inline-flex max-w-full items-center gap-1.5 hover:text-ink", className)}
    >
      <span className="truncate">{label}</span>
      {done ? <Check className="size-3 shrink-0 text-kept-text" /> : <Copy className="size-3 shrink-0 opacity-50 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" />}
    </button>
  );
}
