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
      ) : fix.kind === "place" ? (
        <Link href={fix.target} className="text-[13px] text-blue hover:underline">
          {fix.copy}
        </Link>
      ) : null
    ) : null;
  return (
    <Problem title={refusalTitle(r.label)} className={className} fix={button ?? (r.fix ? <span className="text-[13px] text-ink-2">{r.fix}</span> : null)}>
      {r.condition ? `${r.condition.copy}.` : r.message}
    </Problem>
  );
}
