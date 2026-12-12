"use client";
import { useState } from "react";
import type { AccountView } from "@/lib/server/accounts";
import { changeSpendingCap } from "@/lib/actions";
import { duration, quantity, parseAmount } from "@/lib/format";
import { Btn, TextField } from "../form";
import { SignersPick, TroubleNote, useDraftItem } from "../chain-action";
import Link from "next/link";

export function SpendingCap({ view, you }: { view: AccountView; you: string }) {
  const current = view.limits.find((l) => l.unit === "lovelace");
  const initial = current?.cap ? quantity(current.cap, 6).replaceAll(",", "") : "";
  const [amount, enter] = useState(initial);
  const [signers, pick] = useState(view.threshold === view.members.length ? view.members.map((m) => m.key) : [you]);
  const { draft, busy, trouble } = useDraftItem(view.network);
  if (!current) return null;
  if (view.pending.signers || view.pending.terms)
    return (
      <Link className="back-link mt-3" href={"/" + view.network + "/" + view.slug + "/people"}>
        Review pending change
      </Link>
    );
  const cap = parseAmount(amount, 6);
  const unchanged = String(cap) === current.cap;
  return (
    <details className="mt-4 text-sm">
      <summary className="cursor-pointer font-medium text-blue">Change ADA limit</summary>
      <div className="space-y-4 mt-3">
        <TextField
          label={"New limit every " + duration(current.interval)}
          prefix="₳"
          inputMode="decimal"
          mono
          value={amount}
          onChange={enter}
          placeholder="0.00"
        />
        {cap !== null && cap > 0n && (
          <p>
            {quantity(cap, 6)} ADA per period, including fees. The limit takes effect after approval and {duration(view.noticeMs)} of
            public notice.
          </p>
        )}
        <SignersPick
          members={view.members}
          threshold={view.threshold}
          you={you}
          value={signers}
          onChange={pick}
          label="Who approves this change"
        />
        <TroubleNote trouble={trouble} />
        <Btn
          disabled={busy || unchanged || !cap || cap < 0n || signers.length < view.threshold}
          onClick={() =>
            draft("Connect your signer wallet.", (payer) =>
              changeSpendingCap(view.network, view.slug, current.cap, amount, signers, payer),
            )
          }
        >
          Review spending limit
        </Btn>
      </div>
    </details>
  );
}
