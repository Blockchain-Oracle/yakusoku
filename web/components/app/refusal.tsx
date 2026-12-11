"use client";

// A refusal, designed (PAY-04): the rule's name, the condition in words with its numbers, and the
// fix: a button when the page can act on it (fill the amount, open the deposit), a sentence when
// the fix is a change the signers make.

import Link from "next/link";
import { actionable, type Fix } from "@/lib/graph/conditions";
import { refusalTitle } from "@/lib/rules";
import type { Refusal } from "@/lib/server/payments";
import { Problem } from "./form";

export function RefusalBox({ r, onFix, depositHref, className }: { r: Refusal; onFix?: (fix: Fix, r: Refusal) => void; depositHref?: string; className?: string }) {
  const fix = r.condition?.fix ?? null;
  const button =
    fix && actionable(fix) ? (
      fix.kind === "modal" && fix.target === "deposit" && depositHref ? (
        <Link href={depositHref} className="inline-flex h-9 items-center rounded-[10px] bg-ink px-3 text-[13.5px] text-on-primary hover:opacity-85">
          {fix.copy}
        </Link>
      ) : fix.kind === "field" && onFix && (fix.target !== "amount=max" || r.setAmount) ? (
        <button onClick={() => onFix(fix, r)} className="inline-flex h-9 items-center rounded-[10px] bg-ink px-3 text-[13.5px] text-on-primary hover:opacity-85">
          {fix.copy}
        </button>
      ) : fix.kind === "action" && onFix ? (
        <button onClick={() => onFix(fix, r)} className="inline-flex h-9 items-center rounded-[10px] bg-ink px-3 text-[13.5px] text-on-primary hover:opacity-85">
          {fix.copy}
        </button>
      ) : fix.kind === "place" ? (
        <Link href={fix.target} className="text-[13px] text-blue hover:underline">
          {fix.copy}
        </Link>
      ) : null
    ) : null;
  // A fix the signers make through a terms change (its flow comes later) is said, not offered as a button.
  const said = r.fix ?? (fix && fix.kind === "modal" && fix.target.startsWith("change") ? `${fix.copy}: a terms change, which applies after the public notice period.` : null);
  return (
    <Problem title={refusalTitle(r.label)} className={className} fix={button ?? (said ? <span className="text-[13px] text-ink-2">{said}</span> : null)}>
      {r.condition ? `${r.condition.copy}.` : r.message}
    </Problem>
  );
}

/** Under a build that failed for no rule (the network didn't answer, a wallet hiccup): what to do next. */
export function RetryNote() {
  return (
    <span className="text-[13px] leading-[18px] text-ink-2">
      Nothing was sent. Try again; if it keeps failing,{" "}
      <Link href="/status" className="text-blue hover:underline">
        Status
      </Link>{" "}
      shows whether the network is answering.
    </span>
  );
}
