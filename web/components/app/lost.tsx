import Link from "next/link";
import { Numerals } from "@/components/yk/bits";

/** The branded 404 (SHELL-08): what happened, and the ways back. */
export function Lost({ network }: { network?: string }) {
  const home = `/${network ?? "preprod"}/home`;
  return (
    <main className="mx-auto w-full max-w-[720px] flex-1 px-4 pb-24 pt-16 sm:px-8 md:pt-24">
      <Numerals className="text-[72px] leading-none text-ink-3">404</Numerals>
      <h1 className="t-display-sm mt-6 text-balance">
        Nothing here. <span className="text-ink-2">The link may be old, or the account may be on another network.</span>
      </h1>
      <div className="mt-8 flex flex-wrap gap-2">
        <Link href={home} className="inline-flex h-10 items-center rounded-[10px] bg-ink px-4 text-[14px] text-on-primary hover:opacity-85">
          Go home
        </Link>
        {network !== "preprod" && (
          <Link href="/preprod/home" className="inline-flex h-10 items-center rounded-[10px] border border-hairline bg-raised px-4 text-[14px] text-ink hover:bg-sheet">
            Try Preprod
          </Link>
        )}
        <Link href="/status" className="inline-flex h-10 items-center rounded-[10px] border border-hairline bg-raised px-4 text-[14px] text-ink hover:bg-sheet">
          Status
        </Link>
      </div>
    </main>
  );
}
