"use client";

// Form pieces for every sheet and wizard: a label above, the problem below in the refused colour,
// a hint in ink-3, mono for addresses and amounts. Radius 10 (DESIGN.md Shapes), focus in accent.

import { ChevronRight, Loader2 } from "lucide-react";
import { useId, useState } from "react";
import { cn } from "@/lib/utils";

export function TextField({
  label,
  value,
  onChange,
  placeholder,
  hint,
  error,
  mono,
  prefix,
  suffix,
  inputMode,
  type = "text",
  className,
  autoFocus,
  maxLength,
  onBlur,
  disabled,
  invalid = false,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  hint?: React.ReactNode;
  error?: string | null;
  /** Marked as the cause of a refusal said elsewhere (the live check), without a message of its own. */
  invalid?: boolean;
  mono?: boolean;
  prefix?: React.ReactNode;
  suffix?: React.ReactNode;
  inputMode?: React.HTMLAttributes<HTMLInputElement>["inputMode"];
  type?: string;
  className?: string;
  autoFocus?: boolean;
  maxLength?: number;
  onBlur?: () => void;
  disabled?: boolean;
}) {
  const id = useId();
  // Keep the input value stable across focus changes. Replacing grouped text on focus
  // can collapse Select All, causing a pasted amount to be appended to the old one.
  const [focused, setFocused] = useState(false);
  const display = inputMode === "decimal" && !focused ? grouped(value) : value;
  const inset = cn("px-3", mono ? "text-ellipsis font-mono text-[13px]" : "text-[14px]", prefix && "pl-2");
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1.5 block text-[13px] text-ink-2">
        {label}
      </label>
      <div
        className={cn(
          "flex h-11 items-center rounded-[13px] border bg-sheet transition-colors duration-200",
          disabled && "bg-sunken text-ink-3",
          error || invalid ? "border-refused focus-within:border-refused" : "border-hairline focus-within:border-blue",
        )}
      >
        {prefix && <span className="pl-3 font-mono text-[13px] text-ink-3">{prefix}</span>}
        <div className="relative flex min-w-0 flex-1">
        {display !== value && <span aria-hidden className={cn("pointer-events-none absolute inset-0 flex items-center overflow-hidden whitespace-nowrap text-ink", inset)}>{display}</span>}
        <input
          id={id}
          type={type}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            onBlur?.();
          }}
          placeholder={placeholder}
          inputMode={inputMode}
          autoFocus={autoFocus}
          maxLength={maxLength}
          disabled={disabled}
          spellCheck={false}
          autoComplete="off"
          aria-invalid={!!error || invalid}
          aria-describedby={error ? `${id}-e` : hint ? `${id}-h` : undefined}
          className={cn(
            "h-10 min-w-0 flex-1 bg-transparent outline-none placeholder:text-ink-faint",
            inset, display !== value ? "text-transparent" : "text-ink",
          )}
        />
        </div>
        {suffix && <span className="pr-3 text-[13px] text-ink-3">{suffix}</span>}
      </div>
      {error ? (
        <p id={`${id}-e`} className="mt-1.5 text-[12.5px] leading-[18px] text-refused-text">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-h`} className="mt-1.5 text-[12.5px] leading-[18px] text-ink-3">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export function TextArea({ label, value, onChange, placeholder, hint, error, rows = 3, mono }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string; hint?: React.ReactNode; error?: string | null; rows?: number; mono?: boolean }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-[13px] text-ink-2">
        {label}
      </label>
      <textarea
        id={id}
        rows={rows}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        spellCheck={!mono}
        className={cn(
          "w-full resize-y rounded-[13px] border bg-sheet px-3 py-2.5 text-ink outline-none transition-colors duration-200 placeholder:text-ink-faint focus:border-blue",
          error ? "border-refused" : "border-hairline",
          mono ? "font-mono text-[12.5px] leading-5" : "text-[14px] leading-[21px]",
        )}
      />
      {error ? <p className="mt-1.5 text-[12.5px] text-refused-text">{error}</p> : hint ? <p className="mt-1.5 text-[12.5px] leading-[18px] text-ink-3">{hint}</p> : null}
    </div>
  );
}

/** A row of choices where one is picked: periods, thresholds, notice presets. */
export function Segmented<T extends string | number>({ value, options, onChange, label }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex flex-wrap gap-1 rounded-full bg-sunken p-1">
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          onClick={() => onChange(o.value)}
          className={cn(
            "h-8 whitespace-nowrap rounded-full px-3 text-[13px] transition-colors duration-200",
            o.value === value ? "bg-sheet text-ink shadow-[0_1px_2px_rgba(17,17,17,0.08)] ring-1 ring-inset ring-hairline dark:ring-ink-faint/45" : "text-ink-2 hover:text-ink",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Btn({
  children,
  onClick,
  variant = "primary",
  disabled,
  busy,
  className,
  type = "button",
  full,
  "aria-label": ariaLabel,
}: {
  children: React.ReactNode;
  onClick?: () => void;
  variant?: "primary" | "quiet" | "ghost";
  disabled?: boolean;
  busy?: boolean;
  className?: string;
  type?: "button" | "submit";
  full?: boolean;
  "aria-label"?: string;
}) {
  return (
    <button
      type={type}
      aria-label={ariaLabel}
      onClick={onClick}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      className={cn(
        // Busy keeps its fill (it's working, with the spinner); only disabled fades.
        // A long label wraps inside the screen instead of running off it (a phone at 320 has 288 px for it).
        "inline-flex min-h-11 max-w-full shrink-0 items-center justify-center gap-2 text-balance rounded-full px-5 py-2 text-center text-[14px] leading-5 transition-[opacity,background-color] duration-200 disabled:cursor-not-allowed sm:whitespace-nowrap",
        variant === "primary" && "bg-ink text-on-primary hover:opacity-85",
        variant === "quiet" && "border border-hairline bg-raised text-ink hover:bg-sheet",
        variant === "ghost" && "text-ink-2 hover:bg-sunken hover:text-ink",
        disabled && !busy && "opacity-50",
        busy && "cursor-progress",
        full && "w-full",
        className,
      )}
    >
      {busy && <Loader2 className="size-4 animate-spin" />}
      {children}
    </button>
  );
}

/** A problem said where it happened: which rule or step, why, and the fix when there is one. */
export function Problem({
  title,
  children,
  fix,
  tone = "refused",
  className,
}: {
  title: string;
  children?: React.ReactNode;
  fix?: React.ReactNode;
  tone?: "refused" | "waiting";
  className?: string;
}) {
  return (
    <div role="alert" className={cn("rise rounded-[12px] bg-sunken p-4", className)}>
      <div className="flex items-start gap-2.5">
        <span className={cn("mt-[6px] size-2 shrink-0 rounded-[2px]", tone === "refused" ? "bg-refused" : "bg-waiting")} />
        <div className="min-w-0 flex-1">
          {/* A title may say how long ago something closed: the browser's minute can differ from the server's. */}
          <div suppressHydrationWarning className={cn("text-pretty text-[14px] leading-5", tone === "refused" ? "text-refused-text" : "text-waiting-text")}>
            {title}
          </div>
          {children && <div className="mt-1 text-[13.5px] leading-5 text-ink-2">{children}</div>}
          {fix && <div className="mt-3">{fix}</div>}
        </div>
      </div>
    </div>
  );
}

/** "6000" → "6,000" and "12500.5" → "12,500.5"; anything else as typed. */
function grouped(v: string) {
  const m = /^(\d+)(\.\d*)?$/.exec(v.trim());
  return m ? m[1]!.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (m[2] ?? "") : v;
}

/** The long reason behind a one-line message, folded until asked for. */
export function Why({ children, label = "Why" }: { children: React.ReactNode; label?: string }) {
  return (
    <details className="group mt-1.5">
      <summary className="inline-flex cursor-pointer list-none items-center gap-1 text-[12.5px] text-ink-3 hover:text-ink [&::-webkit-details-marker]:hidden">
        <ChevronRight className="size-3 transition-transform duration-200 group-open:rotate-90" aria-hidden /> {label}
      </summary>
      <div className="mt-1 text-[12.5px] leading-[18px] text-ink-2">{children}</div>
    </details>
  );
}
