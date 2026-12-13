"use client";

// The first-visit walkthrough on Try Yakusoku (NEW-05): one place per step, each with one line and a
// "Show me" link, in a modal so the page behind it stays short. It opens by itself once, the first
// time a wallet is ready in this browser; "Take the tour" replays it.
import * as Dialog from "@radix-ui/react-dialog";
import { ArrowLeft, ArrowRight, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Art } from "@/components/app/art";
import { cn } from "@/lib/utils";

export const TOUR_SEEN = "yk-tour-try";

type Step = { art: string; title: string; body: string; href?: string; go?: string };

const PLACES: Step[] = [
  {
    art: "safe",
    title: "A project is a shared treasury",
    body: "Its signers, spending limits and notice periods are written into Cardano, so money leaves only the way the rules allow.",
    href: "/preprod/lumen-works",
    go: "Open Lumen Works",
  },
  {
    art: "proof",
    title: "Every payment carries its proof",
    body: "A public receipt shows who approved it, which rule allowed it, and the transaction on Cardano.",
    href: "/preprod/explore/proof",
    go: "Follow a payment",
  },
  {
    art: "launch",
    title: "Tokens trade on Minswap",
    body: "Lumen Works' SPRK has a real Minswap pool. Buy or sell from its token page; an order fills in about half a minute.",
    href: "/preprod/lumen-works/launch#trade",
    go: "Buy some SPRK",
  },
  {
    art: "vote",
    title: "In a DAO, holders decide",
    body: "Canopy Commons' LEAF holders vote on proposals, and its treasury pays only what passes.",
    href: "/preprod/canopy-commons/govern",
    go: "Read the proposals",
  },
  {
    art: "gift",
    title: "Rewards and AI agents",
    body: "A campaign pays a published list of wallets. An AI agent spends only inside an allowance card the chain checks.",
    href: "/preprod/lumen-works/campaigns",
    go: "Open a rewards list",
  },
];

export function TryTour({
  open,
  onOpenChange,
  wallet,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The first step: the visitor's wallet, or how to get one. */
  wallet: { title: string; node: React.ReactNode };
}) {
  const [at, setAt] = useState(0);
  const steps: (Step & { node?: React.ReactNode })[] = [
    { art: "wallet", title: wallet.title, body: "", node: wallet.node },
    ...PLACES,
    {
      art: "payroll",
      title: "Now start your own",
      body: "Pick a kind, name who signs and set the rules. Opening uses about ₳ 171 of test ada; most of it comes back if you close the project.",
      href: "/preprod/new",
      go: "Start a project",
    },
  ];
  const last = steps.length - 1;
  const step = steps[at]!;

  useEffect(() => {
    if (open) setAt(0);
  }, [open]);

  const close = (next: boolean) => {
    if (!next) localStorage.setItem(TOUR_SEEN, "1");
    onOpenChange(next);
  };

  return (
    <Dialog.Root open={open} onOpenChange={close}>
      <Dialog.Portal>
        <Dialog.Overlay className="focus-shade" />
        <Dialog.Content
          className="focus-box tour-box"
          aria-describedby={undefined}
          onKeyDown={(e) => {
            if (e.key === "ArrowRight" && at < last) setAt(at + 1);
            if (e.key === "ArrowLeft" && at > 0) setAt(at - 1);
          }}
        >
          <div className="tour-art">
            <Art name={step.art} />
            <Dialog.Close className="tour-close" aria-label="Close the tour">
              <X className="size-4" />
            </Dialog.Close>
          </div>
          <div className="tour-body">
            <span className="tour-count">
              {at + 1} of {steps.length}
            </span>
            <Dialog.Title className="tour-title">{step.title}</Dialog.Title>
            {step.node ?? <p>{step.body}</p>}
            {step.href && (
              <Link href={step.href} className={cn("tour-go", at === last && "primary")} onClick={() => close(false)}>
                {step.go} <ArrowRight className="size-3.5" />
              </Link>
            )}
          </div>
          <div className="tour-foot">
            <div className="tour-dots" aria-hidden="true">
              {steps.map((s, i) => (
                <span key={s.title} className={cn(i === at && "on")} />
              ))}
            </div>
            {at > 0 && (
              <button type="button" className="pill" onClick={() => setAt(at - 1)}>
                <ArrowLeft className="size-3.5" /> Back
              </button>
            )}
            {at < last ? (
              <button type="button" className="pill primary" onClick={() => setAt(at + 1)} autoFocus>
                Next <ArrowRight className="size-3.5" />
              </button>
            ) : (
              <button type="button" className="pill" onClick={() => close(false)}>
                Explore first
              </button>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
