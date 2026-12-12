"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { Art } from "../art";
import { Check, Copy, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { acceptInviteAction, cancelInviteAction, createInviteAction } from "@/lib/actions";
import { decodeAddress, shortAddress } from "@/lib/address";
import { relative, possessive } from "@/lib/format";
import type { Network } from "@/lib/networks";
import { useOrigin } from "@/lib/use-origin";
import { cn } from "@/lib/utils";
import { Identicon } from "@/components/yk/bits";
import { CopyText } from "../copy-text";
import { PinnedAction } from "@/components/yk/pinned-action";
import { Btn, Problem, TextField } from "../form";
import { useWallet } from "../wallet";

type Invite = { id: string; email: string | null; sentAt: number | null; emailedAt: number | null; emailError: string | null };

export function InviteControl({
  network,
  slug,
  name,
  person,
  invite,
  emailFrom,
  endClassName,
}: {
  network: Network;
  slug: string;
  name: string;
  person: { key: string; label: string; role: "signer" | "overseer" };
  invite: Invite | null;
  /** Who invite emails come from when email is on (D-MAIL); null when it's off on this server. */
  emailFrom: string | null;
  /** The row's end slot, so the control lines up with the rows that have none. */
  endClassName?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState(invite?.email ?? "");
  const [busy, setBusy] = useState<null | "make" | "new" | "cancel">(null);
  // Cancelling and making a new link both kill the link already sent: each asks first.
  const [confirm, setConfirm] = useState<null | "cancel" | "new">(null);
  const [made, setMade] = useState<null | "made" | "new" | "cancelled">(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const origin = useOrigin();
  const link = invite && origin ? `${origin}/${network}/join/${invite.id}` : "";
  const anchor = `invite-${person.key}`;
  const role = person.role === "signer" ? "a signer" : "an overseer";
  useEffect(() => {
    const go = () => {
      if (window.location.hash !== `#${anchor}`) return;
      setOpen(true);
    };
    go();
    window.addEventListener("hashchange", go);
    return () => window.removeEventListener("hashchange", go);
  }, [anchor]);

  const make = async (why: "make" | "new") => {
    setBusy(why);
    setError(null);
    // A new link: the old one stops working first, so only the newest ever opens.
    if (why === "new" && invite) {
      const c = await cancelInviteAction(network, invite.id);
      if (!c.ok) {
        setBusy(null);
        return setError(c.error);
      }
    }
    const r = await createInviteAction(network, slug, person.key, email);
    setBusy(null);
    setConfirm(null);
    if (!r.ok) return setError(r.error);
    setMade(why === "new" ? "new" : "made");
    router.refresh();
  };
  const cancel = async () => {
    if (!invite) return;
    setBusy("cancel");
    const r = await cancelInviteAction(network, invite.id);
    setBusy(null);
    setConfirm(null);
    if (!r.ok) return setError(r.error);
    // The panel stays open to say so, with the form to invite again under it.
    setMade("cancelled");
    router.refresh();
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
    } catch {
      return setError("Copy the invite address shown above.");
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  const close = () => {
    setOpen(false);
    setError(null);
    setConfirm(null);
    if (window.location.hash === `#${anchor}`) history.replaceState(null, "", window.location.pathname);
  };

  return (
    <Dialog.Root open={open} onOpenChange={(next) => (next ? setOpen(true) : close())}>
      <div className={endClassName} id={anchor}>
        <Dialog.Trigger type="button" className="pill invite-trigger">
          {invite ? (
            <span suppressHydrationWarning>
              Invited {relative(invite.sentAt ?? Date.now()).replace(/ \(.*\)$/, "")} <span className="text-ink-3">· Manage</span>
            </span>
          ) : (
            "Invite"
          )}
        </Dialog.Trigger>
      </div>
      <Dialog.Portal>
        <Dialog.Overlay className="focus-shade" />
        <Dialog.Content className="focus-box action-box" aria-describedby={undefined}>
          <div className="focus-head">
            <div>
              <small>{name}</small>
              <Dialog.Title>{invite ? "Manage invite" : "Invite " + person.label}</Dialog.Title>
            </div>
            <Art name="wallet" />
            <Dialog.Close className="tool-button" aria-label="Close invitation">
              <X size={18} />
            </Dialog.Close>
          </div>
          <div className="invite-body">
            {!invite ? (
              <div className="space-y-3">
                {made === "cancelled" && (
                  <p className="flex items-start gap-2 border-b border-hairline pb-3 text-[14px] leading-5 text-kept-text">
                    <Check className="mt-0.5 size-4 shrink-0" /> Invite cancelled. Its link no longer opens anything.
                  </p>
                )}
                <p className="text-[14px] leading-5 text-ink">
                  {person.label} will join as {role}.
                </p>
                <p className="text-[13px] leading-[19px] text-ink-2">
                  They open a link and connect the wallet {name} names. No money moves.
                </p>
                <TextField
                  hint={
                    emailFrom
                      ? `We email them the link from ${emailFrom}. You can share it yourself too.`
                      : "You share the link yourself. No email is sent."
                  }
                  label={emailFrom ? "Their email (optional)" : "Email for the invite preview (optional)"}
                  value={email}
                  onChange={setEmail}
                  placeholder="name@example.com"
                  type="email"
                />
                <div className="flex flex-wrap gap-2">
                  <Btn busy={busy === "make"} onClick={() => make("make")}>
                    Create invite link
                  </Btn>
                  <Btn variant="ghost" onClick={close}>
                    Close
                  </Btn>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="flex items-start gap-2 text-[14px] leading-5 text-kept-text">
                  <Check className="mt-0.5 size-4 shrink-0" />
                  {made === "new"
                    ? `New link made for ${person.label}. The old one no longer opens anything.`
                    : `Invite made for ${person.label}. Send them this link.`}
                </p>
                <p className="break-all rounded-[10px] border border-hairline bg-paper px-3 py-2 font-mono text-[12px] leading-[18px] text-ink">
                  {link}
                </p>
                <p className="text-[12.5px] leading-[18px] text-ink-2">
                  It works until {person.label} joins, the invite is cancelled or a new link is made.
                </p>
                {invite.email ? (
                  <div className="rounded-[10px] border border-dashed border-hairline bg-paper p-3 text-[12.5px] leading-[18px]">
                    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 font-mono text-[10.5px] uppercase tracking-[0.06em] text-ink-3">
                      <span className="min-w-0 break-all">To {invite.email}</span>
                      {invite.emailedAt ? (
                        <span className="whitespace-nowrap rounded-[3px] border border-kept-text/50 px-1.5 py-px text-kept-text" suppressHydrationWarning>
                          Emailed {relative(invite.emailedAt).replace(/ \(.*\)$/, "")}
                        </span>
                      ) : (
                        <span
                          className="whitespace-nowrap rounded-[3px] border border-ink-3/60 px-1.5 py-px text-ink-2"
                          title={invite.emailError ?? "Email sending isn't switched on on this server"}
                        >
                          {invite.emailError ? "Not sent" : "Not sent · email off"}
                        </span>
                      )}
                    </div>
                    <p className="mt-2 text-ink">
                      You&apos;re {role} on {name}
                    </p>
                    <p className="mt-1 text-ink-2">
                      {name} named your wallet as one of its {person.role === "signer" ? "signers" : "overseers"}. Open the link and connect
                      that wallet to see what needs you.
                    </p>
                    <p className="mt-1 break-all font-mono text-[11px] text-blue">{link}</p>
                    {invite.emailError && (
                      <p className="mt-2 text-ink-2">
                        The email didn&apos;t go out: {invite.emailError} Copy the link and send it yourself, or make a new link to try again.
                      </p>
                    )}
                  </div>
                ) : (
                  <p className="text-[12.5px] leading-[18px] text-ink-2">
                    {emailFrom
                      ? "No email given: send the link yourself, however you talk."
                      : "Email isn't switched on yet: send the link yourself, however you talk."}
                  </p>
                )}
                {confirm ? (
                  <div className="rounded-[10px] bg-raised p-3">
                    <p className="text-[13.5px] leading-5 text-ink">
                      {confirm === "cancel"
                        ? `Cancel ${possessive(person.label)} invite? The link stops working.`
                        : `Make a new link for ${person.label}? The one you sent stops working.`}
                    </p>
                    <div className="mt-2.5 flex flex-wrap gap-2">
                      <Btn busy={busy !== null} onClick={confirm === "cancel" ? cancel : () => make("new")}>
                        {confirm === "cancel" ? "Cancel the invite" : "Make a new link"}
                      </Btn>
                      <Btn variant="ghost" onClick={() => setConfirm(null)}>
                        {confirm === "cancel" ? "Keep it" : "Keep this one"}
                      </Btn>
                    </div>
                  </div>
                ) : (
                  // Phones: the two buttons full width, then the two quiet ones side by side.
                  <div className="grid gap-2 min-[400px]:flex min-[400px]:flex-wrap">
                    <Btn onClick={copy}>
                      {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
                      {copied ? "Copied" : "Copy link"}
                    </Btn>
                    <Btn variant="quiet" onClick={() => setConfirm("new")}>
                      Make a new link
                    </Btn>
                    <div className="flex gap-2 max-[399px]:*:flex-1">
                      <Btn variant="ghost" onClick={() => setConfirm("cancel")}>
                        Cancel the invite
                      </Btn>
                      <Btn variant="ghost" onClick={close}>
                        Close
                      </Btn>
                    </div>
                  </div>
                )}
              </div>
            )}
            {error && (
              <div className="mt-3">
                <Problem title="That didn't work">{error}</Problem>
              </div>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function JoinPanel({
  network,
  id,
  project,
  name,
  keyHash,
  label,
  role,
  address,
  accepted,
  viewer,
}: {
  network: Network;
  id: string;
  project: string;
  name: string;
  keyHash: string;
  label: string;
  role: "signer" | "overseer";
  /** The wallet the invite names, as the account holds it. */
  address: string | null;
  accepted: boolean;
  /** Who is signed in now, when it isn't the invited wallet, and whether they hold a role on this account. */
  viewer: { label: string | null; address: string | null; onAccount: boolean } | null;
}) {
  const w = useWallet();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mine = w.signedIn && w.session?.keyHash === keyHash;
  const other = w.signedIn && w.session?.keyHash !== keyHash;
  const walletKey = w.connected ? decodeAddress(w.connected.address)?.paymentHash : null;
  const accountHref = `/${network}/${project}`;
  const as = role === "signer" ? "a signer" : "an overseer";

  const join = async () => {
    setBusy(true);
    setError(null);
    const r = await acceptInviteAction(network, id);
    setBusy(false);
    if (!r.ok) return setError(r.error);
    router.push(accountHref);
  };
  const connect = () => w.openConnect(`Connect ${possessive(label)} wallet: the one ${name} names.`);

  const wallet = (who: string, a: string | null, tone?: "you") => (
    <div className="flex min-w-0 items-center gap-2">
      <Identicon seed={a ?? who} size={16} you={tone === "you"} />
      <span className="shrink-0 text-[13px] text-ink">{who}</span>
      {a && <CopyText text={a} label={shortAddress(a)} className="min-w-0 font-mono text-[11.5px] text-ink-3" />}
    </div>
  );

  if (accepted && mine)
    return (
      <div className="space-y-3">
        <p className="flex items-center gap-2 text-[14px] text-kept-text">
          <Check className="size-4" /> You joined {name} as {as}.
        </p>
        <Btn full onClick={() => router.push(accountHref)}>
          Go to the account
        </Btn>
        <PinnedAction until="lg">
          <div className="min-w-0 flex-1 truncate text-[13px] text-kept-text">You joined as {as}</div>
          <Btn onClick={() => router.push(accountHref)}>Go to the account</Btn>
        </PinnedAction>
      </div>
    );

  const action = !w.signedIn ? (
    <Btn full onClick={connect}>
      Connect and sign in
    </Btn>
  ) : mine ? (
    <Btn full busy={busy} onClick={join}>
      Join as {label}
    </Btn>
  ) : (
    <Btn full onClick={connect}>
      Switch wallet
    </Btn>
  );

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <div className="t-label">The wallet {name} names</div>
        {wallet(label, address)}
      </div>
      {other && viewer && (
        <div className="space-y-2 rounded-[12px] bg-sunken p-3">
          <p className="text-[13.5px] leading-5 text-ink">You&apos;re signed in with another wallet:</p>
          {wallet(viewer.label ?? "This wallet", viewer.address, "you")}
          <p className="text-[12.5px] leading-[18px] text-ink-2">
            {walletKey && walletKey !== w.session?.keyHash ? "Your wallet has switched since you signed in. " : ""}Switch to the wallet{" "}
            {name} names, then sign in again.
          </p>
        </div>
      )}
      {!w.signedIn && (
        <p className="text-[13px] leading-[19px] text-ink-2">
          Connect it and sign a short message to show it&apos;s yours. That costs nothing and moves no money.
        </p>
      )}
      {action}
      {other && viewer?.onAccount && (
        <Link
          href={accountHref}
          className="flex h-10 items-center justify-center rounded-[10px] border border-hairline bg-raised text-[14px] text-ink hover:bg-sheet"
        >
          Open {name}
        </Link>
      )}
      {error && <Problem title="Couldn't join">{error}</Problem>}
      <PinnedAction until="lg">
        <div className="min-w-0 flex-1">
          <div className="truncate text-[14px] leading-5 text-ink">Join as {as}</div>
          <div className={cn("truncate text-[12px] leading-4", other ? "text-ink-2" : "text-ink-3")}>
            {other ? "Signed in with another wallet" : `${possessive(label)} wallet`}
          </div>
        </div>
        {!w.signedIn ? (
          <Btn onClick={connect}>Connect and sign in</Btn>
        ) : mine ? (
          <Btn busy={busy} onClick={join}>
            Join as {label}
          </Btn>
        ) : (
          <Btn onClick={connect}>Switch wallet</Btn>
        )}
      </PinnedAction>
    </div>
  );
}
