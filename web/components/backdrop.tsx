"use client";

import { useEffect, useRef, useState } from "react";
import { Dithering, DotGrid, GodRays, GrainGradient, MeshGradient } from "@paper-design/shaders-react";
import { shaderColours } from "@/lib/look/palette";
import { useTuner } from "@/lib/look/theme";

/*
 * DESIGN: the grain sits behind the top bar and the cover only, never behind panels or body copy. The
 * canvas keeps its recorded 760 px so the shape keeps its proportions; the mask ends at the band's edge:
 * `--backdrop-band` (globals.css: 170 px, 104 px on phones) on a page without a cover, else the cover's
 * bottom edge (`--backdrop-end`, set by BackdropCover).
 */
const END = "var(--backdrop-end, var(--backdrop-band, 170px))";
const MASK = `linear-gradient(to bottom, black 0px, black calc(${END} * 0.33), transparent ${END})`;

/**
 * Wraps a page's cover: the grain reaches down to the cover's bottom edge and no further, following it
 * as it grows or wraps. Only one cover per page.
 */
export function BackdropCover({ children, className }: { children: React.ReactNode; className?: string }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const root = document.documentElement;
    const set = () => root.style.setProperty("--backdrop-end", `${Math.round(el.getBoundingClientRect().bottom + window.scrollY)}px`);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => {
      ro.disconnect();
      root.style.removeProperty("--backdrop-end");
    };
  }, []);
  return (
    <section ref={ref} className={className}>
      {children}
    </section>
  );
}

/*
 * Background behind the page, from Paper's shader library (the shaders behind many Framer backgrounds).
 * "top": fills the top of the page and fades out under the content. "page": fixed behind everything.
 * Strength is the layer's opacity over the plain surface. Reduced motion holds a still frame.
 */
export function Backdrop() {
  const t = useTuner();
  const [reduced, setReduced] = useState(false);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    setReady(true);
    const m = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(m.matches);
    const on = () => setReduced(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  if (!ready || t.bg === "none") return null;

  const c = shaderColours(t, t.mode);
  const speed = t.motion && !reduced ? 1 : 0;
  const fill = { width: "100%", height: "100%" };
  const top = t.place === "top";

  let shader: React.ReactNode = null;
  switch (t.bg) {
    case "dither":
      shader = (
        <Dithering
          style={fill}
          colorBack={c.paper}
          colorFront={c.accent}
          shape="warp"
          type="4x4"
          size={2}
          scale={0.9}
          speed={0.25 * speed}
        />
      );
      break;
    case "mesh":
      shader = (
        <MeshGradient
          style={fill}
          colors={[c.paper, c.accent, c.project, c.accentSoft]}
          distortion={0.8}
          swirl={0.25}
          grainMixer={0.15}
          grainOverlay={0.08}
          speed={0.3 * speed}
        />
      );
      break;
    case "grain":
      shader = (
        <GrainGradient
          style={fill}
          colorBack={c.paper}
          colors={[c.accent, c.project, c.accentSoft]}
          softness={0.7}
          intensity={0.35}
          noise={0.35}
          shape="corners"
          speed={0.4 * speed}
        />
      );
      break;
    case "dots":
      shader = (
        <DotGrid
          style={fill}
          colorBack={c.paper}
          colorFill={c.dot}
          colorStroke={c.accent}
          shape="square"
          size={2}
          gapX={14}
          gapY={14}
          strokeWidth={0}
          sizeRange={0.4}
          opacityRange={0.7}
        />
      );
      break;
    case "rays":
      shader = (
        <GodRays
          style={fill}
          colorBack={c.paper}
          colorBloom={c.accent}
          colors={[c.accentSoft, c.accent, c.project, c.ink]}
          offsetY={-0.6}
          density={0.3}
          spotty={0.3}
          midIntensity={0.4}
          midSize={0.2}
          intensity={0.7}
          bloom={0.4}
          speed={0.4 * speed}
        />
      );
      break;
  }

  return (
    <div
      aria-hidden
      data-backdrop
      className="pointer-events-none left-0 right-0 top-0 z-0"
      style={{
        position: top ? "absolute" : "fixed",
        height: top ? "max(760px, var(--backdrop-end, 0px))" : "100vh",
        opacity: t.strength / 100,
        maskImage: top ? MASK : undefined,
        WebkitMaskImage: top ? MASK : undefined,
      }}
    >
      {shader}
    </div>
  );
}
