import { cn } from "@/lib/utils";
import type { PlaceKey } from "@/lib/places";
import { Chip, Glyph, Identicon } from "./bits";
import { DotMeter } from "./dots";

/*
 * One shape for every decision: signatures (Team), tiers (Company), votes (Community).
 * What it does in words → how close to enough → when → the phases.
 */

export type Phase = { label: string; when?: string; state: "done" | "now" | "next" | "skipped" };

export function Phases({ phases, className }: { phases: Phase[]; className?: string }) {
  return (
    <ol className={cn("relative", className)}>
      {phases.map((p, i) => (
        <li key={p.label} className="relative flex gap-3 pb-5 last:pb-0">
          {i < phases.length - 1 && (
            <span
              className={cn("absolute left-[5px] top-[14px] h-[calc(100%-10px)] w-[2px]", p.state === "done" ? "bg-ink" : "bg-dot-empty")}
              aria-hidden
            />
          )}
          <span
            className={cn(
              "relative z-10 mt-[3px] size-3 shrink-0 rounded-[2.5px]",
              p.state === "done" && "bg-ink",
              p.state === "now" && "bg-blue ring-4 ring-blue-tint",
              p.state === "next" && "border-2 border-dot-empty bg-paper",
              p.state === "skipped" && "border-2 border-dashed border-dot-empty bg-paper",
            )}
            aria-hidden
          />
          <div className="min-w-0">
            <div className={cn("text-[13.5px] leading-[18px]", p.state === "next" ? "text-ink-3" : "text-ink", p.state === "now" && "font-medium")}>
              {p.label}
              {p.state === "now" && <span className="sr-only"> (now)</span>}
            </div>
            {p.when && <div className="mt-0.5 font-mono text-[11px] text-ink-3">{p.when}</div>}
          </div>
        </li>
      ))}
    </ol>
  );
}

export function SignatureDots({
  have,
  need,
  of,
  names,
  words,
}: {
  have: number;
  need: number;
  of: number;
  /** seed: what the person's identicon is drawn from everywhere else (their address), so it matches. */
  names?: { short: string; signed: boolean; you?: boolean; seed?: string }[];
  /** Say it beside the dots: "1 of 2 signed". */
  words?: boolean;
}) {
  return (
    <div className="flex items-center gap-3">
      <span className="flex gap-1" role="img" aria-label={`${have} of ${need} signatures`}>
        {Array.from({ length: of }, (_, i) => (
          <span
            key={i}
            className={cn(
              "block size-[11px] rounded-[2.5px]",
              i < have ? "bg-ink" : i < need ? "border-2 border-ink bg-transparent" : "bg-dot-empty",
            )}
          />
        ))}
      </span>
      {names && (
        <span className="flex -space-x-1">
          {names.map((n) => (
            <span key={n.short} title={`${n.short}${n.you ? " (you)" : ""} · ${n.signed ? "signed" : "not yet"}`} className={cn("rounded-[6px] ring-2 ring-raised", !n.signed && "opacity-45")}>
              <Identicon seed={n.seed ?? n.short} size={10} you={n.you} />
            </span>
          ))}
        </span>
      )}
      {words && (
        <span className="whitespace-nowrap text-[13px] text-ink-2">
          {have} of {need} signed
          {of > need && <span className="text-ink-3"> · any {need} of {of}</span>}
        </span>
      )}
    </div>
  );
}

export function DecisionRow({
  project,
  place,
  what,
  detail,
  meter,
  when,
  action,
  tone,
}: {
  project: string;
  place: PlaceKey;
  what: string;
  detail: string;
  meter: React.ReactNode;
  when?: string;
  action: React.ReactNode;
  tone?: "waiting";
}) {
  return (
    <article className="grid grid-cols-1 gap-4 rounded-lg bg-raised p-5 sm:grid-cols-[1fr_auto] sm:items-center sm:gap-6 sm:p-6">
      <div className="min-w-0">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <span className="flex items-center gap-1.5 text-[12.5px] text-ink-2">
            <Glyph place={place} size={12} />
            {project}
          </span>
          {when && <Chip tone={tone ?? "waiting"}>{when}</Chip>}
        </div>
        <h3 className="text-[17px] leading-[23px] tracking-[-0.01em] text-ink">{what}</h3>
        <p className="mt-1 text-[13.5px] leading-[19px] text-ink-2">{detail}</p>
        <div className="mt-3">{meter}</div>
      </div>
      <div className="flex sm:justify-end">{action}</div>
    </article>
  );
}

export function QuorumMeter({ pct, quorum, yes, no, compact }: { pct: number; quorum: number; yes: string; no: string; compact?: boolean }) {
  return (
    <div>
      <DotMeter value={pct} total={100} mark={quorum} segments={compact ? 40 : 60} label={`${pct}% of a ${quorum}% quorum`} />
      <div className="mt-2 flex flex-wrap justify-between gap-x-4 gap-y-1 font-mono text-[11px] text-ink-3">
        <span>
          <span className="text-ink">{pct}%</span> voted · quorum {quorum}%
        </span>
        <span>
          Yes <span className="text-ink">{yes}</span> · No <span className="text-ink">{no}</span>
        </span>
      </div>
    </div>
  );
}
