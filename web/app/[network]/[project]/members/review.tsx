"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useWallet } from "@/components/app/wallet";
import { SignerSet } from "@/components/app/business/actions";
import { defaultSigners } from "@/components/app/chain-action";
import type { AccountView } from "@/lib/server/accounts";
import { decideProposal } from "./actions";

export function Decide({ view, you, id }: { view: AccountView; you: string; id: string }) {
  const w = useWallet(),
    router = useRouter();
  const [signers, set] = useState(() => defaultSigners(view.members, view.threshold, you));
  const [busy, working] = useState(false),
    [error, report] = useState(""),
    [reason, edit] = useState("");
  async function review(pay: boolean) {
    if (!w.signedIn || w.session?.keyHash !== you) return w.openConnect();
    working(true);
    try {
      const r = await decideProposal(view.network, view.slug, id, signers, reason, pay ? await w.payer() : undefined);
      if (r.href) {
        router.push(r.href);
        router.refresh();
      } else report(r.error ?? "Check your request.");
    } catch {
      report("Check the proposal before trying again.");
    } finally {
      working(false);
    }
  }
  return (
    <div className="pay-fields">
      <SignerSet {...{ view, you, signers, set }} />
      <button className="pill primary" disabled={busy} onClick={() => review(true)}>
        Review transaction
      </button>
      <details>
        <summary>Decline proposal</summary>
        <label>
          Reason
          <input maxLength={140} value={reason} onChange={(e) => edit(e.target.value)} />
        </label>
        <button className="pill" disabled={busy || !reason.trim()} onClick={() => review(false)}>
          Send decision
        </button>
      </details>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
