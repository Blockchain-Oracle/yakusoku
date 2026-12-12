"use client";
import Link from "next/link";
import { useState } from "react";
import type { AccountView } from "@/lib/server/accounts";
import { changeMode } from "@/lib/actions";
import { duration } from "@/lib/format";
import { Btn } from "../form";
import { SignersPick, TroubleNote, useDraftItem } from "../chain-action";

export function OperatingMode({ view, you }: { view: AccountView; you: string }) {
  const [signers, pick] = useState(view.threshold === view.members.length ? view.members.map((m) => m.key) : [you]);
  const { draft, busy, trouble } = useDraftItem(view.network);
  if (view.pending.signers || view.pending.terms || view.mode === "community") return null;
  const next = view.mode === "company" ? "Team" : "Company";
  return (
    <details className="mt-4 text-sm">
      <summary className="cursor-pointer font-medium text-blue">Change how this account runs</summary>
      <div className="mt-4 space-y-4">
        <strong>
          Switch from {view.mode === "company" ? "Company" : "Team"} to {next}
        </strong>
        <p>
          Keep the same signers, payees, caps and approval tiers.{" "}
          {next === "Company"
            ? "Company adds controls for team cards."
            : "Team focuses on shared payments. Existing card rules stay in force."}
        </p>
        {view.noticeMs > 0 ? (
          <>
            <p>The switch takes effect after {duration(view.noticeMs)} of notice and approval.</p>
            <SignersPick
              members={view.members}
              threshold={view.threshold}
              you={you}
              value={signers}
              onChange={pick}
              label="Signers"
            />
            <TroubleNote trouble={trouble} />
            <Btn
              disabled={busy || signers.length < view.threshold}
              onClick={() =>
                draft("Connect a signer wallet.", (payer) =>
                  changeMode(view.network, view.slug, next === "Team" ? "team" : "company", signers, payer),
                )
              }
            >
              Review switch to {next}
            </Btn>
          </>
        ) : (
          <p>This account has no notice period. A switch requires notice.</p>
        )}
        <Link className="block text-blue" href={"/" + view.network + "/" + view.slug + "/govern"}>
          Set up Community voting ↗
        </Link>
        <p>Community requires a voting token and a separate change with notice. Once active, holders decide what gets paid.</p>
      </div>
    </details>
  );
}
