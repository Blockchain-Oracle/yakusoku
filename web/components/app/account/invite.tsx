"use client";

// An invite to one signer or overseer (PPL-04): a link they open and join by connecting the
// wallet with their key. The email is shown as a preview, stamped not sent, until email sending
// is switched on. The control sits at the end of the person's row; its panel opens on a line of
// its own under the row, at the list's width, whether it asks or shows the invite made.

import { Check, Copy, Link2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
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

type Invite = { id: string; email: string | null; sentAt: number | null };

// Which person's invite panel is open, so the page's action box can say so instead of offering
// the same button again.
let openKey: string | null = null;
const openListeners = new Set<() => void>();
const setOpenKey = (k: string | null) => {
  openKey = k;
  openListeners.forEach((f) => f());
};
const useOpenKey = () =>
  useSyncExternalStore(
    (f) => {
      openListeners.add(f);
      return () => openListeners.delete(f);
    },
    () => openKey,
    () => null,
  );

export function InviteControl({
  network,
  slug,
  name,
  person,
  invite,
  endClassName,
}: {
  network: Network;
  slug: string;
  name: string;
  person: { key: string; label: string; role: "signer" | "overseer" };
  invite: Invite | null;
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
    if (open) setOpenKey(person.key);
    else if (openKey === person.key) setOpenKey(null);
  }, [open, person.key]);

  // The page's action box links here (#invite-{key}): open the panel and bring it into view.
  useEffect(() => {
    const go = () => {
      if (window.location.hash !== `#${anchor}`) return;
      setOpen(true);
      requestAnimationFrame(() => document.getElementById(anchor)?.scrollIntoView({ block: "center", behavior: "smooth" }));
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
    await navigator.clipboard.writeText(link);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  const close = () => {
    setOpen(false);
    setConfirm(null);
    if (window.location.hash === `#${anchor}`) history.replaceState(null, "", window.location.pathname);
  };

  return (
    <>
      <div className={endClassName}>
        <button
          type="button"
          onClick={() => (open ? close() : setOpen(true))}
          aria-expanded={open}
          aria-controls={anchor}
          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-hairline bg-raised px-2.5 text-[12.5px] text-ink hover:bg-sheet aria-expanded:border-ink-3/50 aria-expanded:bg-sunken"
        >
          {invite ? (
            <span suppressHydrationWarning>
              Invited {relative(invite.sentAt ?? Date.now()).replace(/ \(.*\)$/, "")} <span className="text-ink-3">· Manage</span>
            </span>
          ) : (
            "Invite"
          )}
        </button>
      </div>
      {open && (
        <div id={anchor} className="basis-full pt-2">
          <div className="rounded-[14px] bg-sunken p-4 text-left">
            {!invite ? (
              <div className="space-y-3">
                {made === "cancelled" && (
                  <p className="flex items-start gap-2 border-b border-hairline pb-3 text-[14px] leading-5 text-kept-text">
                    <Check className="mt-0.5 size-4 shrink-0" /> Invite cancelled. Its link no longer opens anything.
                  </p>
                )}
                <p className="text-[14px] leading-5 text-ink">{made === "cancelled" ? `Invite ${person.label} again` : `Invite ${person.label}`} to join as {role}.</p>
                <p className="text-[13px] leading-[19px] text-ink-2">They open a link and connect the wallet {name} names. No money moves.</p>
                <TextField label="Their email (optional)" value={email} onChange={setEmail} placeholder="name@example.com" type="email" />
                <div className="flex flex-wrap gap-2">
                  <Btn busy={busy === "make"} onClick={() => make("make")}>
                    Make the invite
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
                  {made === "new" ? `New link made for ${person.label}. The old one no longer opens anything.` : `Invite made for ${person.label}. Send them this link.`}
                </p>
                <p className="break-all rounded-[10px] border border-hairline bg-paper px-3 py-2 font-mono text-[12px] leading-[18px] text-ink">{link.replace(/^https?:\/\//, "")}</p>
                <p className="text-[12.5px] leading-[18px] text-ink-2">It works until {person.label} joins, the invite is cancelled or a new link is made.</p>
                {invite.email ? (
                  <div className="rounded-[10px] border border-dashed border-hairline bg-paper p-3 text-[12.5px] leading-[18px]">
                    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 font-mono text-[10.5px] uppercase tracking-[0.06em] text-ink-3">
                      <span className="min-w-0 break-all">To {invite.email}</span>
                      <span className="whitespace-nowrap rounded-[3px] border border-ink-3/60 px-1.5 py-px text-ink-2" title="Email sending isn't switched on yet">
                        Not sent · email off
                      </span>
                    </div>
                    <p className="mt-2 text-ink">You&apos;re {role} on {name}</p>
                    <p className="mt-1 text-ink-2">
                      {name} named your wallet as one of its {person.role === "signer" ? "signers" : "overseers"}. Open the link and connect that wallet to see what needs you.
                    </p>
                    <p className="mt-1 break-all font-mono text-[11px] text-blue">{link}</p>
                  </div>
                ) : (
                  <p className="text-[12.5px] leading-[18px] text-ink-2">Email isn&apos;t switched on yet: send the link yourself, however you talk.</p>
                )}
                {confirm ? (
                  <div className="rounded-[10px] bg-raised p-3">
                    <p className="text-[13.5px] leading-5 text-ink">
                      {confirm === "cancel" ? `Cancel ${possessive(person.label)} invite? The link stops working.` : `Make a new link for ${person.label}? The one you sent stops working.`}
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
        </div>
      )}
    </>
  );
}

/**
 * The People page's action box line for someone who hasn't joined: copy their link, or invite
 * them. The box's one button stays primary; while that person's invite panel is open below, it
 * points there instead of offering the same thing twice.
 */
export function JoinNudge({ network, person, invite }: { network: Network; person: { key: string; label: string; address: string | null }; invite: Invite | null }) {
  const [done, setDone] = useState(false);
  const open = useOpenKey() === person.key;
  const primary = "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md bg-ink px-3 text-[12.5px] text-on-primary hover:opacity-85";
  return (
    // Below 360 px the button takes a line of its own, so the status is never cut.
    <li className="flex flex-wrap items-center gap-x-2.5 gap-y-2 py-2.5">
      <Identicon seed={person.address ?? person.key} size={18} />
      <div className="min-w-0 flex-1 basis-[140px]">
        <div className="truncate text-[14px] text-ink">{person.label}</div>
        <div suppressHydrationWarning className="text-[12px] leading-4 text-ink-3">
          {invite ? `Invited ${relative(invite.sentAt ?? Date.now()).replace(/ \(.*\)$/, "")}` : "Not invited yet"}
        </div>
      </div>
      {open ? (
        <a href={`#invite-${person.key}`} className="inline-flex h-8 shrink-0 items-center rounded-md border border-hairline bg-sunken px-2.5 text-[12.5px] text-ink-2 max-[359px]:ml-7">
          Open below ↓
        </a>
      ) : invite ? (
        <button
          type="button"
          onClick={async () => {
            await navigator.clipboard.writeText(`${window.location.origin}/${network}/join/${invite.id}`);
            setDone(true);
            setTimeout(() => setDone(false), 1400);
          }}
          className={cn(primary, "max-[359px]:ml-7")}
        >
          {done ? <Check className="size-3.5" /> : <Link2 className="size-3.5" />}
          {done ? "Copied" : "Copy link"}
        </button>
      ) : (
        <a href={`#invite-${person.key}`} className={cn(primary, "max-[359px]:ml-7")}>
          Invite
        </a>
      )}
    </li>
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
            {walletKey && walletKey !== w.session?.keyHash ? "Your wallet has switched since you signed in. " : ""}Switch to the wallet {name} names, then sign in again.
          </p>
        </div>
      )}
      {!w.signedIn && <p className="text-[13px] leading-[19px] text-ink-2">Connect it and sign a short message to show it&apos;s yours. That costs nothing and moves no money.</p>}
      {action}
      {other && viewer?.onAccount && (
        <Link href={accountHref} className="flex h-10 items-center justify-center rounded-[10px] border border-hairline bg-raised text-[14px] text-ink hover:bg-sheet">
          Open {name}
        </Link>
      )}
      {error && <Problem title="Couldn't join">{error}</Problem>}
      <PinnedAction until="lg">
        <div className="min-w-0 flex-1">
          <div className="truncate text-[14px] leading-5 text-ink">Join as {as}</div>
          <div className={cn("truncate text-[12px] leading-4", other ? "text-ink-2" : "text-ink-3")}>{other ? "Signed in with another wallet" : `${possessive(label)} wallet`}</div>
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
