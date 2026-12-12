"use client";

// Shared, focused action dialog. The form body scrolls independently of its controls.
import { Art } from "@/components/app/art";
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
          <Dialog.Overlay className="focus-shade" />
          <Dialog.Content aria-describedby={undefined} className="focus-box action-box">
            {open && <SheetBody kicker={kicker} title={title} make={children} close={() => setOpen(false)} />}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}

function SheetBody({
  kicker,
  title,
  make,
  close,
}: {
  kicker: string;
  title: string;
  make: (close: () => void) => React.ReactNode;
  close: () => void;
}) {
  return (
    <>
      <div className="focus-head">
        <div>
          <Label>{kicker}</Label>
          <Dialog.Title className="mt-1 text-[19px] leading-6 tracking-[-0.015em] text-ink">{title}</Dialog.Title>
        </div>
        <Art
          name={
            /card|spend/i.test(title)
              ? "wallet"
              : /vest|lock/i.test(title)
                ? "coin1"
                : /token/i.test(title)
                  ? "launch"
                  : /vot|propos/i.test(title)
                    ? "vote"
                    : "safe"
          }
        />
        <Dialog.Close className="grid size-9 place-items-center rounded-md text-ink-2 hover:bg-sunken hover:text-ink" aria-label="Close">
          <X className="size-4" />
        </Dialog.Close>
      </div>
      {make(close)}
    </>
  );
}

export function SheetScroll({ children }: { children: React.ReactNode }) {
  return <div className="min-h-0 flex-auto space-y-6 overflow-y-auto px-5 py-6 sm:px-6">{children}</div>;
}

export function SheetFooter({ children }: { children: React.ReactNode }) {
  return <div className="space-y-3 border-t border-hairline px-5 py-4 sm:px-6">{children}</div>;
}
