"use client";

// An invite to one signer or overseer (PPL-04): a link they open and join by connecting the
// wallet with their key. The email is shown as a preview, marked not sent, until email sending
// is switched on.

import { Check, Copy } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { acceptInviteAction, cancelInviteAction, createInviteAction } from "@/lib/actions";
import { decodeAddress } from "@/lib/address";
import { relative } from "@/lib/format";
import type { Network } from "@/lib/networks";
import { Btn, Problem, TextField } from "../form";
import { useWallet } from "../wallet";
import { useOrigin } from "@/lib/use-origin";

export function InviteControl({
  network,
  slug,
  name,
  person,
  invite,
}: {
  network: Network;
  slug: string;
  name: string;
  person: { key: string; label: string; role: "signer" | "overseer" };
  invite: { id: string; email: string | null; sentAt: number | null } | null;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState(invite?.email ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const origin = useOrigin();
  const link = invite && origin ? `${origin}/${network}/join/${invite.id}` : "";

  const create = async () => {
    setBusy(true);
    setError(null);
    const r = await createInviteAction(network, slug, person.key, email);
    setBusy(false);
    if (!r.ok) return setError(r.error);
    router.refresh();
  };
  const cancel = async () => {
    if (!invite) return;
    setBusy(true);
    const r = await cancelInviteAction(network, invite.id);
    setBusy(false);
    if (!r.ok) return setError(r.error);
    setOpen(false);
    router.refresh();
  };
  const copy = async () => {
    await navigator.clipboard.writeText(link);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  if (!open)
    return (
      <button onClick={() => setOpen(true)} className="text-[13px] text-blue hover:underline">
        {invite ? `Invited ${relative(invite.sentAt ?? Date.now())}` : "Invite"}
      </button>
    );

  return (
    <div className="mt-3 w-full rounded-[14px] bg-sunken p-4">
      {!invite ? (
        <div className="space-y-3">
          <p className="text-[13.5px] leading-5 text-ink-2">
            A link {person.label} opens to join {name} as {person.role === "signer" ? "a signer" : "an overseer"}. They join by connecting the wallet the account already names.
          </p>
          <TextField label="Their email (optional)" value={email} onChange={setEmail} placeholder="name@example.com" type="email" />
          <div className="flex gap-2">
            <Btn busy={busy} onClick={create}>
              Make the invite
            </Btn>
            <Btn variant="ghost" onClick={() => setOpen(false)}>
              Not now
            </Btn>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <button onClick={copy} className="inline-flex max-w-full items-center gap-1.5 text-[12.5px] text-blue hover:underline">
            {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
            <span className="truncate font-mono">{link.replace(/^https?:\/\//, "")}</span>
          </button>
          {invite.email && (
            <div className="rounded-[10px] border border-dashed border-hairline bg-paper p-3 text-[12.5px] leading-[18px]">
              <div className="flex items-center justify-between font-mono text-[10.5px] uppercase tracking-[0.06em] text-ink-3">
                <span>Email preview · to {invite.email}</span>
                <span className="text-waiting-text">not sent</span>
              </div>
              <p className="mt-2 text-ink">You&apos;re {person.role === "signer" ? "a signer" : "an overseer"} on {name}</p>
              <p className="mt-1 text-ink-2">
                {name} named your wallet as one of its {person.role === "signer" ? "signers" : "overseers"}. Open the link and connect that wallet to see what needs you.
              </p>
              <p className="mt-1 break-all font-mono text-[11px] text-blue">{link}</p>
            </div>
          )}
          <p className="text-[12px] text-ink-3">Email sending isn&apos;t switched on yet: send the link yourself, however you talk.</p>
          <div className="flex flex-wrap gap-2">
            <Btn variant="quiet" busy={busy} onClick={create}>
              Resend
            </Btn>
            <Btn variant="ghost" onClick={cancel}>
              Cancel the invite
            </Btn>
            <Btn variant="ghost" onClick={() => setOpen(false)}>
              Close
            </Btn>
          </div>
        </div>
      )}
      {error && (
        <div className="mt-3">
          <Problem title="That didn't work">{error}</Problem>
        </div>
      )}
    </div>
  );
}

export function JoinPanel({ network, id, project, keyHash, label, accepted }: { network: Network; id: string; project: string; keyHash: string; label: string; accepted: boolean }) {
  const w = useWallet();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mine = w.signedIn && w.session?.keyHash === keyHash;
  const other = w.signedIn && w.session?.keyHash !== keyHash;
  const walletKey = w.connected ? decodeAddress(w.connected.address)?.paymentHash : null;

  const join = async () => {
    setBusy(true);
    setError(null);
    const r = await acceptInviteAction(network, id);
    setBusy(false);
    if (!r.ok) return setError(r.error);
    router.push(`/${network}/${project}`);
  };

  if (accepted && mine) {
    return (
      <Btn full onClick={() => router.push(`/${network}/${project}`)}>
        Go to the account
      </Btn>
    );
  }
  return (
    <div className="space-y-3">
      {!w.signedIn ? (
        <Btn full onClick={() => w.openConnect(`Connect ${label}'s wallet: the one the account names.`)}>
          Connect and sign in
        </Btn>
      ) : mine ? (
        <Btn full busy={busy} onClick={join}>
          Join as {label}
        </Btn>
      ) : (
        <Problem title="This wallet isn't the one the invite names" tone="waiting">
          {walletKey ? "Switch to the wallet the account names, then sign in again." : "Sign in with the wallet the account names."}
        </Problem>
      )}
      {other && (
        <Btn full variant="quiet" onClick={() => w.signOut()}>
          Sign out
        </Btn>
      )}
      {error && <Problem title="Couldn't join">{error}</Problem>}
    </div>
  );
}
