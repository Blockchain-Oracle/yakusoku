// The approved preview's Chip (context/design/preview/components/yk/bits.tsx): a sunken well with a mono
// label. The tone colours the small square dot only, never the word, so status reads the same on the grain.

export type Tone = "kept" | "waiting" | "refused" | "none";

const DOT: Record<Tone, string | null> = {
  kept: "bg-kept",
  waiting: "bg-waiting",
  refused: "bg-refused",
  none: "bg-ink-3",
};

export function Chip({ children, tone = "none", className = "" }: { children: React.ReactNode; tone?: Tone; className?: string }) {
  const dot = DOT[tone];
  return (
    <span
      className={`inline-flex h-[22px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-sm bg-sunken px-2 font-mono text-[11px] uppercase leading-none tracking-[0.06em] text-ink-2 ${className}`}
    >
      {dot ? <span className={`size-1.5 rounded-[1px] ${dot}`} aria-hidden /> : null}
      {children}
    </span>
  );
}
