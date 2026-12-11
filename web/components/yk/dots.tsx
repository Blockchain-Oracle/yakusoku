import { cn } from "@/lib/utils";

/*
 * DotField: each square is one real thing (a wallet, a vote, a holder, a day).
 * filled = done, empty = not yet, yours = blue, refused = refused colour.
 * Rows fade in one after another (12 ms per dot is too slow for thousands, so rows stagger).
 */
export function DotField({
  total,
  filled,
  cols = 80,
  dot = 5,
  gap = 2,
  yours,
  refused = [],
  order = "fill",
  label,
  className,
  hollowEmpty,
}: {
  total: number;
  filled: number;
  cols?: number;
  dot?: number;
  gap?: number;
  yours?: number;
  refused?: number[];
  order?: "fill" | "scatter";
  label: string;
  className?: string;
  hollowEmpty?: boolean;
}) {
  const rows = Math.ceil(total / cols);
  const step = dot + gap;
  const w = cols * step - gap;
  const h = rows * step - gap;
  // scatter: a stable pseudo-random set of filled dots, so claims look like they arrived over time
  const isFilled = (i: number) => {
    if (order === "fill") return i < filled;
    const x = Math.sin(i * 12.9898) * 43758.5453;
    return x - Math.floor(x) < filled / total;
  };
  const refusedSet = new Set(refused);
  const byRow: React.ReactNode[][] = Array.from({ length: rows }, () => []);
  for (let i = 0; i < total; i++) {
    const r = Math.floor(i / cols);
    const c = i % cols;
    const cls =
      i === yours ? "fill-blue" : refusedSet.has(i) ? "fill-refused" : isFilled(i) ? "fill-dot" : hollowEmpty ? "fill-none stroke-ink-faint" : "fill-dot-empty";
    byRow[r].push(<rect key={i} x={c * step} y={r * step} width={dot} height={dot} className={cls} strokeWidth={hollowEmpty ? 1 : 0} />);
  }
  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      className={cn("block h-auto w-full", className)}
      role="img"
      aria-label={label}
      preserveAspectRatio="xMinYMin meet"
      style={{ maxWidth: w }}
    >
      {byRow.map((row, r) => (
        <g key={r} className="dot-in" style={{ animationDelay: `${r * 24}ms` }}>
          {row}
        </g>
      ))}
    </svg>
  );
}

/* A single line of dots: one per payment, per unlock, per signature. */
export function DotBar({
  total,
  filled,
  yours,
  refused,
  waiting,
  dot = 8,
  gap = 3,
  className,
  label,
}: {
  total: number;
  filled: number;
  yours?: number;
  refused?: number[];
  waiting?: number[];
  dot?: number;
  gap?: number;
  className?: string;
  label: string;
}) {
  return (
    <span className={cn("inline-flex flex-wrap", className)} style={{ gap }} role="img" aria-label={label}>
      {Array.from({ length: total }, (_, i) => {
        const cls =
          i === yours
            ? "bg-blue"
            : refused?.includes(i)
              ? "bg-refused"
              : waiting?.includes(i)
                ? "bg-waiting"
                : i < filled
                  ? "bg-dot"
                  : "bg-dot-empty";
        return <span key={i} className={cn("dot-in block rounded-[1.5px]", cls)} style={{ width: dot, height: dot, animationDelay: `${i * 12}ms` }} />;
      })}
    </span>
  );
}

/* Meter: a dot bar sized to its container, with an optional threshold mark (quorum, cap). */
export function DotMeter({
  value,
  total,
  mark,
  segments = 50,
  tone = "dot",
  label,
  className,
  yours,
}: {
  value: number;
  total: number;
  yours?: number;
  mark?: number;
  segments?: number;
  tone?: "dot" | "kept" | "accent";
  label: string;
  className?: string;
}) {
  // Any spend shows: a small amount still lights one dot, so "used a little" never reads as "unused".
  const on = value > 0 ? Math.max(1, Math.round((value / total) * segments)) : 0;
  const markAt = mark !== undefined ? Math.round((mark / total) * segments) : undefined;
  const fill = tone === "kept" ? "bg-kept" : tone === "accent" ? "bg-blue" : "bg-dot";
  return (
    <div className={cn("relative w-full", className)} role="meter" aria-label={label} aria-valuenow={value} aria-valuemin={0} aria-valuemax={total}>
      {/* Square-ish slots of one size at every width, spread across the row: a wide panel widens the gaps, never the slots. */}
      <div className="grid gap-[2px]" style={{ gridTemplateColumns: `repeat(${segments}, minmax(0, 10px))`, justifyContent: "space-between" }}>
        {Array.from({ length: segments }, (_, i) => (
          <span key={i} className={cn("dot-in block h-[10px] rounded-[1.5px]", i === yours ? "bg-blue" : i < on ? fill : "bg-dot-empty")} style={{ animationDelay: `${i * 12}ms` }} />
        ))}
      </div>
      {markAt !== undefined && (
        <span
          className="absolute -top-[5px] h-[20px] w-[2px] bg-ink"
          style={{ left: `calc(${(markAt / segments) * 100}% - 1px)` }}
          aria-hidden
        />
      )}
    </div>
  );
}
