"use client";

import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";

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
      {done ? <Check className="size-3 shrink-0 text-kept-text" /> : <Copy className="size-3 shrink-0 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" />}
    </button>
  );
}
