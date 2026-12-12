import { cn } from "@/lib/utils";
import { decodeAddress } from "@/lib/address";
import type { PlaceKey } from "@/lib/places";

/* Label: Geist Mono 11, +0.06em, uppercase, ink-3 */
export function Label({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn("t-label", className)}>{children}</div>;
}

/* Chip: sunken well, mono label. tone colours the small dot only, never the word. */
export function Chip({
  children,
  tone,
  className,
  pill,
}: {
  children: React.ReactNode;
  tone?: "kept" | "waiting" | "refused" | "accent" | "ink";
  className?: string;
  pill?: boolean;
}) {
  const dot =
    tone === "kept"
      ? "bg-kept"
      : tone === "waiting"
        ? "bg-waiting"
        : tone === "refused"
          ? "bg-refused"
          : tone === "accent"
            ? "bg-blue"
            : tone === "ink"
              ? "bg-ink"
              : null;
  return (
    <span
      className={cn(
        "inline-flex h-[22px] shrink-0 items-center gap-1.5 bg-sunken px-2 font-mono text-[11px] uppercase leading-none tracking-[0.06em] text-ink-2 whitespace-nowrap",
        pill ? "rounded-full" : "rounded-sm",
        className,
      )}
    >
      {dot && <span className={cn("size-1.5 rounded-[1px]", dot)} aria-hidden />}
      {children}
    </span>
  );
}

/* Amount: unit first, tabular mono. usd sits beside it in ink-3, never alone. */
export function Amount({
  unit,
  value,
  usd,
  className,
  size = "md",
}: {
  unit: string;
  value: string;
  usd?: string;
  className?: string;
  size?: "sm" | "md" | "lg";
}) {
  return (
    <span className={cn("inline-flex items-baseline gap-2 whitespace-nowrap", className)}>
      <span
        className={cn(
          "t-amount text-ink",
          size === "sm" && "text-[13px]",
          size === "md" && "text-[15px]",
          size === "lg" && "text-[22px] tracking-[-0.02em]",
        )}
      >
        <span className="text-ink-3">{unit}</span> {value}
      </span>
      {usd && <span className="t-amount text-[12px] text-ink-3">{usd}</span>}
    </span>
  );
}

/* A 5×5 identicon made of square dots, mirrored, from any string. Same language as the dot fields. */
export function Identicon({ seed, size = 20, you }: { seed: string; size?: number; you?: boolean }) {
  // One person, one picture: an address draws from its payment key's hash, so a screen that knows
  // only the key hash (or the base address, or the enterprise one) draws the same face.
  const key = (seed.startsWith("addr") && decodeAddress(seed)?.paymentHash) || seed;
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const cells: boolean[] = [];
  for (let i = 0; i < 15; i++) cells.push(((h >>> i) & 1) === 1);
  const cell = size / 5;
  const rects: React.ReactNode[] = [];
  for (let r = 0; r < 5; r++) {
    for (let c = 0; c < 3; c++) {
      if (!cells[r * 3 + c]) continue;
      const pad = cell * 0.12;
      rects.push(<rect key={`${r}-${c}`} x={c * cell + pad} y={r * cell + pad} width={cell - pad * 2} height={cell - pad * 2} />);
      if (c < 2)
        rects.push(
          <rect key={`${r}-${c}m`} x={(4 - c) * cell + pad} y={r * cell + pad} width={cell - pad * 2} height={cell - pad * 2} />,
        );
    }
  }
  return (
    <span
      className={cn("inline-grid shrink-0 place-items-center rounded-[5px] bg-sunken", you && "bg-blue-tint")}
      style={{ width: size + 8, height: size + 8 }}
      aria-hidden
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className={you ? "fill-blue" : "fill-dot"}>
        {rects}
      </svg>
    </span>
  );
}

/* Address: label first, short form in mono. */
export function Address({ short, name, you, className }: { short: string; name?: string; you?: boolean; className?: string }) {
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-2", className)}>
      <Identicon seed={short} size={14} you={you} />
      <span className="min-w-0">
        {name && <span className="block truncate text-[13.5px] leading-[18px] text-ink">{name}{you && <span className="text-blue"> · you</span>}</span>}
        <span className="block truncate font-mono text-[12px] text-ink-3">{short}</span>
      </span>
    </span>
  );
}

/* Tick: the kept mark. A square, like the dots. */
export function Tick({ tone = "kept", className }: { tone?: "kept" | "waiting" | "refused"; className?: string }) {
  const bg = tone === "kept" ? "bg-kept" : tone === "waiting" ? "bg-waiting" : "bg-refused";
  return (
    <span className={cn("inline-grid size-[18px] shrink-0 place-items-center rounded-[4px]", bg, className)} aria-hidden>
      {tone === "kept" && (
        <svg width="11" height="11" viewBox="0 0 12 12" fill="none">
          <path d="M2.5 6.2 5 8.6l4.6-5.2" stroke="#06261D" strokeWidth="1.8" strokeLinecap="square" />
        </svg>
      )}
      {tone === "waiting" && (
        <svg width="11" height="11" viewBox="0 0 12 12" fill="none">
          <path d="M6 3v3.4l2 1.2" stroke="#3A2600" strokeWidth="1.7" strokeLinecap="square" />
        </svg>
      )}
      {tone === "refused" && (
        <svg width="11" height="11" viewBox="0 0 12 12" fill="none">
          <path d="M3.5 3.5l5 5m0-5-5 5" stroke="#3B0A04" strokeWidth="1.7" strokeLinecap="square" />
        </svg>
      )}
    </span>
  );
}

export function VerifyLink({ className, children = "Verify", href }: { className?: string; children?: React.ReactNode; href: string }) {
  const external = /^https?:/.test(href);
  return (
    <a
      href={href}
      target={external ? "_blank" : undefined}
      rel={external ? "noreferrer" : undefined}
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap font-mono text-[11px] uppercase tracking-[0.06em] text-blue underline-offset-4 hover:underline",
        className,
      )}
    >
      {children}
      <svg width="9" height="9" viewBox="0 0 10 10" fill="none" aria-hidden>
        <path d="M3 1.5h5.5V7M8.5 1.5 1.5 8.5" stroke="currentColor" strokeWidth="1.4" />
      </svg>
    </a>
  );
}

/* Big number in Doto: only for the one number a place is about. */
export function Numerals({ children, className }: { children: React.ReactNode; className?: string }) {
  return <span className={cn("t-numerals block text-ink", className)}>{children}</span>;
}

/* Place glyphs: 5×5 dots, one in accent. '#' on, '@' accent, '.' off. */
const GLYPHS: Record<PlaceKey, string> = {
  overview: "#.#.#" + "....." + "#.@.#" + "....." + "#.#.#",
  pay: "..#.." + "...#." + "####@" + "...#." + "..#..",
  cards: "#####" + "#...#" + "##@##" + "#...#" + "#####",
  token: ".###." + "#...#" + "#.@.#" + "#...#" + ".###.",
  vesting: "....@" + "...##" + "..###" + ".####" + "#####",
  airdrops: "..#.." + "..#.." + "#.#.#" + ".###." + "..@..",
  campaigns: "....@" + "...##" + ".#.##" + ".####" + "#####",
  membership: "..#.." + ".###." + "##@##" + ".###." + "..#..",
  revenue: "#...#" + ".#.#." + "..@.." + "..#.." + "..#..",
  govern: "#####" + "#...#" + "#.#.@" + "#..##" + "#####",
  agents: ".##.." + "#..#." + ".##@." + "...#." + "...##",
  proof: "....." + "....#" + "#..#." + ".#@.." + "..#..",
  wallet: "#####" + "....." + "#####" + "....." + "####@",
};

/* Marks that aren't places: money coming in, the mirror of Pay's arrow. */
const MARKS = { in: "..#.." + "#.#.#" + ".###." + "#.@.#" + "#####" } as const;

export function Glyph({ place, size = 20, className, mono }: { place: PlaceKey | keyof typeof MARKS; size?: number; className?: string; mono?: boolean }) {
  // Whole-pixel grid so the dots stay crisp at small sizes: cell = dot + 1 px gap.
  const g = place in MARKS ? MARKS[place as keyof typeof MARKS] : GLYPHS[place as PlaceKey];
  const cell = Math.max(3, Math.round(size / 5));
  const gap = cell >= 4 ? Math.round(cell * 0.25) : 1;
  const d = cell - gap;
  const box = cell * 5 - gap;
  return (
    <svg width={box} height={box} viewBox={`0 0 ${box} ${box}`} className={cn("shrink-0", className)} shapeRendering="crispEdges" aria-hidden>
      {g.split("").map((ch, i) => {
        if (ch === ".") return null;
        return (
          <rect
            key={i}
            x={(i % 5) * cell}
            y={Math.floor(i / 5) * cell}
            width={d}
            height={d}
            className={ch === "@" && !mono ? "fill-blue" : "fill-ink"}
          />
        );
      })}
    </svg>
  );
}

export function ProjectMark({ size = 28, className }: { size?: number; className?: string }) {
  return (
    <span
      className={cn("inline-grid shrink-0 place-items-center font-medium text-white", className)}
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.24),
        background: "var(--project)",
        fontSize: size * 0.46,
        letterSpacing: "-0.04em",
      }}
      aria-hidden
    >
      <svg width={size * 0.56} height={size * 0.56} viewBox="0 0 20 20" fill="none">
        <path d="M2 16 7.5 6l3.5 6 2.5-4L18 16Z" fill="currentColor" opacity=".92" />
        <path d="M9.2 9 7.5 6 5.8 9.1Z" fill="var(--paper)" opacity=".85" />
      </svg>
    </span>
  );
}

/** The foot of every app page: who keeps it, the way to Status and the component gallery, the network. */
export function Kept({ network }: { network?: string }) {
  return (
    <footer className="mx-auto mt-auto flex w-full max-w-[1264px] flex-wrap items-center justify-between gap-3 px-4 pb-10 pt-16 sm:px-8">
      <div className="flex items-center gap-2 text-[13px] text-ink-3">
        <Glyph place="proof" size={14} mono /> Kept by Yakusoku
      </div>
      <div className="flex items-center gap-4 text-[13px]">
        <a href="/status" className="text-ink-2 underline-offset-4 hover:text-ink hover:underline">
          Status
        </a>
        <a href="/dev" className="text-ink-2 underline-offset-4 hover:text-ink hover:underline">
          Component gallery
        </a>
        {network && <Chip pill>{network}</Chip>}
      </div>
    </footer>
  );
}
