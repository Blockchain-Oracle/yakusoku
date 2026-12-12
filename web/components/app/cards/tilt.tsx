"use client";

// The card leans toward the pointer and catches the light, then settles back: it reads as an object
// you hold, not a panel. Idea taken from Framer's "3D Hover Credit Card" (Quzmo Studios), rebuilt
// here (its licence is limited). Fine pointers only; still under reduced motion.

import { useRef } from "react";
import { cn } from "@/lib/utils";

export function Tilt({ children, className, off = false }: { children: React.ReactNode; className?: string; off?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const move = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = ref.current;
    if (!el || off || e.pointerType !== "mouse") return;
    const r = el.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    const y = (e.clientY - r.top) / r.height;
    el.style.setProperty("--rx", `${((0.5 - y) * 9).toFixed(2)}deg`);
    el.style.setProperty("--ry", `${((x - 0.5) * 12).toFixed(2)}deg`);
    el.style.setProperty("--gx", `${(x * 100).toFixed(1)}%`);
    el.style.setProperty("--gy", `${(y * 100).toFixed(1)}%`);
    el.dataset.on = "1";
  };
  const leave = () => {
    const el = ref.current;
    if (!el) return;
    el.style.setProperty("--rx", "0deg");
    el.style.setProperty("--ry", "0deg");
    delete el.dataset.on;
  };
  return (
    <div className={cn("[perspective:900px]", className)}>
      <div
        ref={ref}
        onPointerMove={move}
        onPointerLeave={leave}
        className="group/tilt relative transition-transform duration-500 ease-[cubic-bezier(.2,.9,.25,1.15)] [transform:rotateX(var(--rx,0deg))_rotateY(var(--ry,0deg))] data-[on]:duration-150 data-[on]:ease-out motion-reduce:![transform:none]"
      >
        {children}
        {!off && (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 rounded-[14px] opacity-0 transition-opacity duration-300 group-data-[on]/tilt:opacity-100 motion-reduce:hidden"
            style={{ background: "radial-gradient(circle at var(--gx,50%) var(--gy,50%), rgba(255,255,255,.22), transparent 55%)", mixBlendMode: "soft-light" }}
          />
        )}
      </div>
    </div>
  );
}
