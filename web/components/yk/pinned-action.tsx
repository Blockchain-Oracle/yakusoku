"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";

/* On phones the action box's one line and one button pin above the safe area. It renders into
   <body>: the action box rises in with a transform, and a transformed ancestor would pin a fixed
   child to itself instead of to the screen. */
export function PinnedAction({ children, until = "md" }: { children: React.ReactNode; until?: "md" | "lg" }) {
  const [body, setBody] = useState<HTMLElement | null>(null);
  useEffect(() => setBody(document.body), []);
  if (!body) return null;
  return createPortal(
    <div
      className={cn(
        "fixed inset-x-0 bottom-0 z-40 border-t border-hairline bg-sheet/95 px-4 pb-[max(12px,env(safe-area-inset-bottom))] pt-3 backdrop-blur-md",
        until === "lg" ? "lg:hidden" : "md:hidden",
      )}
    >
      <div className="mx-auto flex max-w-[560px] items-center gap-3">{children}</div>
    </div>,
    body,
  );
}
