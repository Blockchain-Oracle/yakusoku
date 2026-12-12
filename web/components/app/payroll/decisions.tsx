"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { SignerSet, CopyLink } from "../business/actions";
import { defaultSigners } from "../chain-action";
import { useWallet } from "../wallet";
import type { AccountView } from "@/lib/server/accounts";
import type { Decision } from "@/lib/server/pay-agreements";
import { managePerson } from "@/app/[network]/[project]/payroll/actions";
import { parseAmount } from "@/lib/format";

export function Decisions({
  draft,
  view,
  you,
  id,
  revision,
  path,
  known,
  already,
  reminder,
}: {
  draft: boolean;
  view: AccountView;
  you: string;
  id: string;
  revision: number;
  path?: string;
  known: boolean;
  already: boolean;
  reminder: boolean;
}) {
  const w = useWallet(),
    router = useRouter();
  const [busy, setBusy] = useState(false),
    [error, report] = useState(""),
    [deny, setDeny] = useState(false),
    [why, setWhy] = useState(""),
    [cap, setCap] = useState(""),
    [confirm, setConfirm] = useState(false);
  const [signers, set] = useState(() => defaultSigners(view.members, view.threshold, you));
  async function submit(action: Decision) {
    if (!w.signedIn || w.session?.keyHash !== you) return w.openConnect("Connect the signer wallet.");
    if (action === "approve" && !known && cap && !parseAmount(cap, 6)) return report("Check the lifetime limit.");
    setBusy(true);
    report("");
    try {
      const result = await managePerson(
        view.network,
        view.slug,
        id,
        action,
        revision,
        action === "deny" ? why : cap,
        signers,
        action === "approve" && !known ? await w.payer() : undefined,
      );
      if (!result.ok) report(result.error);
      else if (result.value) router.push(result.value);
      else router.refresh();
    } catch {
      report("Check the approval queue before trying again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="pay-fields">
      {draft ? (
        <button className="pill" disabled={busy} onClick={() => (confirm ? submit("cancel") : setConfirm(true))}>
          {confirm ? "Confirm cancellation" : "Discard draft"}
        </button>
      ) : path ? (
        <>
          <div className="flex flex-wrap gap-2">
            <CopyLink path={path} label="Copy invite link" />
            <button className="pill" disabled={busy || !reminder} onClick={() => submit("remind")}>
              New link & reminder
            </button>
            <button className="pill" disabled={busy} onClick={() => (confirm ? submit("cancel") : setConfirm(true))}>
              {confirm ? "Confirm cancellation" : "Cancel invite"}
            </button>
          </div>
          <small>{reminder ? "Sending a reminder replaces the earlier link." : "Reminders are available once every 24 hours."}</small>
        </>
      ) : deny ? (
        <>
          <label>
            Reason for returning the terms
            <textarea maxLength={280} value={why} onChange={(e) => setWhy(e.target.value)} />
          </label>
          <div className="flex gap-2">
            <button className="pill" onClick={() => setDeny(false)}>
              Back
            </button>
            <button className="pill primary" disabled={!why.trim() || busy} onClick={() => submit("deny")}>
              Return to payee
            </button>
          </div>
        </>
      ) : already ? (
        <p>You’ve approved these terms. Other signers still need to review.</p>
      ) : (
        <>
          {!known ? (
            <>
              <p>
                Adding this address changes the account’s approved recipients. Signers review the transaction, wait for public notice,
                then apply the rule. Pay dates stay private.
              </p>
              <label>
                Lifetime ADA limit (optional)
                <input
                  inputMode="decimal"
                  placeholder="No additional lifetime limit"
                  value={cap}
                  onChange={(e) => setCap(e.target.value)}
                />
              </label>
              <SignerSet {...{ view, you, signers, set }} />
            </>
          ) : (
            <p>
              This payout address is already approved on chain. Activating the agreement needs {view.threshold} signer approval
              {view.threshold === 1 ? "" : "s"}. No money moves.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button className="pill primary" disabled={busy} onClick={() => submit("approve")}>
              {busy ? "Preparing…" : known ? "Approve payee" : "Review recipient change"}
            </button>
            <button className="pill" disabled={busy} onClick={() => setDeny(true)}>
              Request changes
            </button>
          </div>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
