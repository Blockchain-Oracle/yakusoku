"use client";

import { Check, Share2 } from "lucide-react";
import { useState } from "react";

/** Shares this page's link: the system sheet where there is one, the clipboard otherwise. */
export function ShareButton({ title }: { title: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      onClick={async () => {
        const url = window.location.href.split("#")[0]!;
        if (navigator.share) {
          try {
            await navigator.share({ title, url });
            return;
          } catch {}
        }
        await navigator.clipboard.writeText(url);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
      className="inline-flex h-10 items-center gap-2 rounded-[10px] border border-hairline bg-raised px-3.5 text-[14px] text-ink hover:bg-sheet"
    >
      {copied ? <Check className="size-4 text-kept-text" /> : <Share2 className="size-4" strokeWidth={1.7} />} {copied ? "Link copied" : "Share this page"}
    </button>
  );
}
