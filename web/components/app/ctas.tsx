"use client";

import { useOnline } from "@/lib/use-online";
import { ArrowRight, Loader2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { useWallet } from "./wallet";

/** Connect, then sign in: the one button for a visitor on a page that needs a session. */
export function SignInButton({ className, label = "Connect and sign in" }: { className?: string; label?: string }) {
  const w = useWallet();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const online = useOnline();
  // Signed in, or blocked on the wrong network (the banner above carries that fix): nothing to offer here.
  if (w.signedIn || w.status.s === "wrong-network") return null;
  return (
    <div className={className}>
      <button
        onClick={async () => {
          if (!w.connected) return w.openConnect("Connect the wallet you sign for this account with. Then sign once to show it's yours.");
          setBusy(true);
          const r = await w.signIn();
          setBusy(false);
          if (!r.ok) setError(r.error ?? "Sign-in failed.");
        }}
        disabled={busy || !online}
        title={online ? undefined : "You're offline. Sign in when you're back."}
        className="inline-flex h-11 items-center gap-2 rounded-full bg-ink px-4 text-[14px] text-on-primary transition-opacity hover:opacity-85 disabled:opacity-60"
      >
        {busy && <Loader2 className="size-4 animate-spin" />}
        {w.connected ? (busy ? `Confirm in ${w.walletName}` : "Sign in") : label}
      </button>
      {error && <p className="mt-2 text-[13px] text-refused-text">{error}</p>}
    </div>
  );
}

export function LinkButton({ href, children, variant = "primary", className }: { href: string; children: React.ReactNode; variant?: "primary" | "quiet"; className?: string }) {
  return (
    <Link
      href={href}
      className={cn(
        "inline-flex h-11 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-full px-4 text-[14px] transition-[opacity,background-color] duration-200",
        variant === "primary" ? "bg-ink text-on-primary hover:opacity-85" : "border border-hairline bg-raised text-ink hover:bg-sheet",
        className,
      )}
    >
      {children}
      {variant === "primary" && <ArrowRight className="size-3.5" />}
    </Link>
  );
}
