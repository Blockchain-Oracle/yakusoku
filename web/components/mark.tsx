import Link from "next/link";
export function Mark({ color = 'currentColor' }: { color?: string }) {
  return (
    <svg width="36" height="32" viewBox="0 0 30 26" fill={color} aria-hidden="true">
      <path d="M0 1H9.9L13.6 7.2 8.7 15ZM19.9 1H30L14.4 25H4.3Z" />
    </svg>
  )
}

export function YakusokuMark({ compact, href="/" }: { compact?: boolean; href?: string }) {
  return (
    <Link href={href} className="wordmark" aria-label="Yakusoku home">
      <Mark color="#3668e8" />
      <span className={compact ? "max-sm:hidden" : ""}>Yakusoku</span>
    </Link>
  );
}
