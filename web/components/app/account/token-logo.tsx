"use client";

import { useEffect, useRef, useState } from "react";
import { tokenOf } from "@/lib/format";

/** A token's real logo from our logo route; its ticker's first letter when it has none. */
export function TokenLogo({ unit, size = 18, network }: { unit: string; size?: number; network?: string }) {
  const [failed, setFailed] = useState(false);
  const img = useRef<HTMLImageElement>(null);
  // An image that failed before the page hydrated never fires onError: check it once mounted.
  useEffect(() => {
    if (img.current?.complete && img.current.naturalWidth === 0) setFailed(true);
  }, []);
  const t = tokenOf(unit);
  if (failed)
    return (
      <span className="grid shrink-0 place-items-center rounded-full bg-sunken font-mono text-ink-2" style={{ width: size, height: size, fontSize: size * 0.5 }} aria-hidden>
        {t.ticker.replace(/^t(?=[A-Z])/, "").slice(0, 1)}
      </span>
    );
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      ref={img}
      src={`/api/logo/${unit}${network ? `?network=${network}` : ""}`}
      alt=""
      width={size}
      height={size}
      onError={() => setFailed(true)}
      className="shrink-0 rounded-full"
      loading="lazy"
    />
  );
}
