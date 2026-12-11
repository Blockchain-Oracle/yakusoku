"use client";

// The side sheet every "New …" opens in (the same shape as New payment): a button, then a panel from
// the right on a wide screen and from the bottom on a phone, with its title, a scrolling body and a
// footer that stays put.

import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { useState } from "react";
import { Label } from "@/components/yk/bits";
import { Btn } from "./form";

export function SheetButton({
  label,
  kicker,
  title,
  variant,
  className,
  children,
}: {
  label: string;
  kicker: string;
  title: string;
  variant?: "primary" | "quiet";
  className?: string;
  /** The form: a component of its own (it keeps state), laid out with SheetScroll and SheetFooter. */
  children: (close: () => void) => React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Btn variant={variant} onClick={() => setOpen(true)} className={className}>
        {label}
      </Btn>
      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-black/30 backdrop-blur-[2px] data-[state=open]:animate-in data-[state=open]:fade-in-0 dark:bg-black/60" />
          <Dialog.Content
            aria-describedby={undefined}
            className="rise fixed inset-x-0 bottom-0 z-50 flex max-h-[92dvh] flex-col rounded-t-xl bg-sheet shadow-[var(--shadow-float)] focus:outline-none sm:inset-y-3 sm:left-auto sm:right-3 sm:max-h-none sm:w-[520px] sm:rounded-xl"
          >
            {open && <SheetBody kicker={kicker} title={title} make={children} close={() => setOpen(false)} />}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}

function SheetBody({ kicker, title, make, close }: { kicker: string; title: string; make: (close: () => void) => React.ReactNode; close: () => void }) {
  return (
    <>
      <div className="flex items-center justify-between border-b border-hairline px-5 py-4 sm:px-6">
        <div>
          <Label>{kicker}</Label>
          <Dialog.Title className="mt-1 text-[19px] leading-6 tracking-[-0.015em] text-ink">{title}</Dialog.Title>
        </div>
        <Dialog.Close className="grid size-9 place-items-center rounded-md text-ink-2 hover:bg-sunken hover:text-ink" aria-label="Close">
          <X className="size-4" />
        </Dialog.Close>
      </div>
      {make(close)}
    </>
  );
}

export function SheetScroll({ children }: { children: React.ReactNode }) {
  return <div className="flex-1 space-y-6 overflow-y-auto px-5 py-6 sm:px-6">{children}</div>;
}

export function SheetFooter({ children }: { children: React.ReactNode }) {
  return <div className="space-y-3 border-t border-hairline px-5 py-4 sm:px-6">{children}</div>;
}
