"use client";

// What a chain step did, kept on screen after the page moves on. A step's button says "Sent…" and
// then its landed line, but landing refreshes the page and the box usually turns into the next step,
// taking the line with it. The button also posts the line here, so it stays for a while, bottom left,
// with its transaction: what happened and where, as every result should say.

import { Check, ExternalLink, X } from "lucide-react";
import { useEffect, useState } from "react";
import { shortHash } from "@/lib/format";
import { explorerTx, type Network } from "@/lib/networks";

type Note = { id: number; line: string; txHash: string; network: Network };
const EVENT = "yk:landed";

/** Posts a landed line to the note (from any chain button). */
export function postLanded(line: string, txHash: string, network: Network) {
  window.dispatchEvent(new CustomEvent<Omit<Note, "id">>(EVENT, { detail: { line, txHash, network } }));
}

export function LandedNote() {
  const [notes, setNotes] = useState<Note[]>([]);
  useEffect(() => {
    let n = 0;
    const on = (e: Event) => {
      const d = (e as CustomEvent<Omit<Note, "id">>).detail;
      const id = ++n;
      setNotes((xs) => [...xs.slice(-2), { ...d, id }]);
      window.setTimeout(() => setNotes((xs) => xs.filter((x) => x.id !== id)), 12_000);
    };
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
  if (!notes.length) return null;
  return (
    <div className="pointer-events-none fixed bottom-4 left-4 z-50 flex max-w-[calc(100vw-32px)] flex-col gap-2 max-lg:bottom-[88px] sm:max-w-[380px]" aria-live="polite">
      {notes.map((x) => {
        const href = explorerTx(x.network, x.txHash);
        return (
          <div key={x.id} className="rise pointer-events-auto flex items-start gap-2.5 rounded-[12px] border border-hairline bg-sheet p-3.5 shadow-[var(--shadow-float)]">
            <span className="mt-[3px] grid size-4 shrink-0 place-items-center rounded-full bg-kept text-white">
              <Check className="size-3" />
            </span>
            <div className="min-w-0 flex-1 text-[13.5px] leading-5">
              <div className="text-ink">{x.line}</div>
              {href ? (
                <a href={href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-mono text-[12px] text-ink-3 hover:text-blue">
                  {shortHash(x.txHash)} <ExternalLink className="size-3" />
                </a>
              ) : (
                <span className="font-mono text-[12px] text-ink-3">{shortHash(x.txHash)}</span>
              )}
            </div>
            <button type="button" aria-label="Dismiss" onClick={() => setNotes((xs) => xs.filter((y) => y.id !== x.id))} className="text-ink-3 hover:text-ink">
              <X className="size-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
