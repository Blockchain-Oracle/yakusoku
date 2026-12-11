"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";

/* On phones the action box's one line and one button pin above the safe area, but only while the
   box itself is out of view: once enough of it is on screen, its own button is the action and a
   second one would say the same thing twice. Declared inside the box, it watches the element it
   sits in. It renders into <body>: the action box rises in with a transform, and a transformed
   ancestor would pin a fixed child to itself instead of to the screen. */
export function PinnedAction({ children, until = "md" }: { children: React.ReactNode; until?: "md" | "lg" }) {
  const [body, setBody] = useState<HTMLElement | null>(null);
  const [boxShown, setBoxShown] = useState(false);
  const marker = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    setBody(document.body);
    const box = marker.current?.parentElement;
    if (!box) return;
    // "On screen" = at least 160 px of the box, or half of a shorter one, is visible above the bar.
    const io = new IntersectionObserver(
      ([e]) => setBoxShown(!!e && e.intersectionRect.height >= Math.min(160, e.boundingClientRect.height / 2)),
      { threshold: [0, 0.1, 0.25, 0.5, 0.75, 1], rootMargin: "0px 0px -72px 0px" },
    );
    io.observe(box);
    return () => io.disconnect();
  }, []);
  return (
    <>
      <span ref={marker} hidden />
      {body &&
        !boxShown &&
        createPortal(
          <div
            className={cn(
              "fixed inset-x-0 bottom-0 z-40 border-t border-hairline bg-sheet/95 pb-[max(12px,env(safe-area-inset-bottom))] pt-3 backdrop-blur-md",
              until === "lg" ? "lg:hidden" : "md:hidden",
            )}
          >
            {/* The page's own gutters, so the bar's text lines up with the content above it. */}
            <div className="mx-auto flex w-full max-w-[1264px] items-center gap-3 px-4 sm:px-8">{children}</div>
          </div>,
          body,
        )}
    </>
  );
}
