import { cn } from "@/lib/utils";

export function Button({
  children,
  variant = "primary",
  className,
  disabled,
  full,
}: {
  children: React.ReactNode;
  variant?: "primary" | "quiet" | "blue";
  className?: string;
  disabled?: boolean;
  full?: boolean;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      className={cn(
        "inline-flex h-10 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-md px-3.5 text-[14px] transition-[opacity,background-color] duration-200 disabled:cursor-not-allowed",
        variant === "primary" && "bg-ink text-on-primary hover:opacity-85 disabled:bg-dot-empty disabled:text-ink-3",
        variant === "blue" && "bg-blue text-white hover:opacity-90 dark:text-[#0b1020]",
        variant === "quiet" && "border border-hairline bg-raised text-ink hover:bg-sheet",
        full && "w-full",
        className,
      )}
    >
      {children}
    </button>
  );
}

/* The one thing this page is for, for this person. One per page. */
export function ActionBox({ children, className, id }: { children: React.ReactNode; className?: string; id?: string }) {
  return (
    <section
      id={id}
      className={cn("rise rounded-xl bg-sheet p-5 shadow-[var(--shadow-float)] sm:p-6", className)}
      aria-label="What you can do here"
    >
      {children}
    </section>
  );
}

/* On phones the action box's amount and button pin above the safe area. */
export function PinnedAction({ children }: { children: React.ReactNode }) {
  return (
    <div className="fixed inset-x-0 bottom-0 z-40 border-t border-hairline bg-sheet/95 px-4 pb-[max(12px,env(safe-area-inset-bottom))] pt-3 backdrop-blur-md md:hidden">
      <div className="mx-auto flex max-w-[560px] items-center gap-3">{children}</div>
    </div>
  );
}

export function Field({ label, placeholder, value, hint }: { label: string; placeholder?: string; value?: string; hint?: string }) {
  return (
    <label className="block">
      <span className="t-label mb-1.5 block">{label}</span>
      <input
        defaultValue={value}
        placeholder={placeholder}
        className="h-10 w-full rounded-md border border-hairline bg-paper px-3 font-mono text-[13px] text-ink placeholder:text-ink-faint focus:border-blue focus:outline-none"
      />
      {hint && <span className="mt-1.5 block text-[12.5px] text-ink-3">{hint}</span>}
    </label>
  );
}
