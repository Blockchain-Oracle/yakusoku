"use client";
import { useState } from "react";
import type { AccountView } from "@/lib/server/accounts";
import { controlPayments } from "@/lib/actions";
import { Btn } from "../form";
import { SignersPick, TroubleNote, useDraftItem } from "../chain-action";
import { resumersOf } from "./paused-strip";

export function PaymentControl({ view, you }: { view: AccountView; you: string }) {
  const resume = view.paused;
  const board = view.overseers.length > 0;
  const team = board ? view.overseers : view.members;
  const required = resume ? (board ? view.overseerThreshold : view.threshold) : 1;
  const [selected, select] = useState(required === team.length && resume ? team.map((m) => m.key) : [you]);
  const { draft, busy, trouble } = useDraftItem(view.network);
  if (view.closed || (resume && !team.some((m) => m.key === you))) return null;
  const action = resume ? "resume" : "pause";
  return (
    <details className="mt-4 border-t border-hairline pt-4">
      <summary className="cursor-pointer text-sm font-medium text-blue">{resume ? "Resume payments" : "Pause payments"}</summary>
      <div className="mt-3 grid gap-3 text-sm">
        <p>
          {resume
            ? "The account can pay again once " + resumersOf(view) + " approve and the transaction confirms."
            : "Stop outgoing payments with your signature. Deposits and existing schedules continue. To resume, " +
              resumersOf(view) +
              " must approve."}
        </p>
        <small>Your wallet pays the network fee. Review the transaction before signing.</small>
        {required > 1 && team.length > required && (
          <SignersPick members={team} threshold={required} value={selected} onChange={select} you={you} />
        )}
        <TroubleNote trouble={trouble} />
        <Btn
          disabled={selected.length !== required}
          busy={busy}
          onClick={() =>
            draft("Connect the wallet you use for this project.", (payer) =>
              controlPayments(view.network, view.slug, action, selected, payer),
            )
          }
        >
          {resume ? "Review resuming payments" : "Review pause"}
        </Btn>
      </div>
    </details>
  );
}
