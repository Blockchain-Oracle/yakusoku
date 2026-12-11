import Link from "next/link";

/** Three kept dots and one blue: the promise and you. */
/** The logo and name; `compact` drops the name on phones, where an account's name needs the room. */
export function YakusokuMark({ compact }: { compact?: boolean }) {
  return (
    <Link href="/" className="flex shrink-0 items-center gap-2.5 rounded-md pr-1" aria-label="Yakusoku home">
      <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden>
        <rect x="0" y="0" width="8" height="8" rx="1.5" className="fill-ink" />
        <rect x="10" y="0" width="8" height="8" rx="1.5" className="fill-ink" />
        <rect x="0" y="10" width="8" height="8" rx="1.5" className="fill-ink" />
        <rect x="10" y="10" width="8" height="8" rx="1.5" className="fill-blue" />
      </svg>
      <span className={compact ? "hidden text-[15px] font-normal tracking-[-0.02em] text-ink sm:inline" : "text-[15px] font-normal tracking-[-0.02em] text-ink max-[379px]:hidden"}>Yakusoku</span>
    </Link>
  );
}
