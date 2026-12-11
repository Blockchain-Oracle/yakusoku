import { connection } from "next/server";
import { YakusokuMark } from "@/components/mark";
import { ThemeToggle } from "@/components/theme-toggle";
import { LiveTips } from "@/components/live-tips";
import { readTips, type NetworkTip } from "@/lib/live/tips";

// S00's first form (NET-11, SHELL-14): the app is up, following preprod, and live.
// Rendered from the database only; the stream takes over in the browser.
export default async function Home() {
  await connection();
  let tips: NetworkTip[] = [];
  let error: string | null = null;
  try {
    tips = await readTips();
  } catch (e) {
    error = e instanceof Error ? e.message : "The database is not ready yet.";
  }
  return (
    <>
      <header className="sticky top-0 z-10 border-b border-hairline bg-paper/80 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-[1120px] items-center justify-between px-5">
          <YakusokuMark />
          <ThemeToggle />
        </div>
      </header>
      <main className="mx-auto w-full max-w-[1120px] flex-1 px-5 pb-24 pt-16 md:pt-24">
        <p className="t-label text-ink-3">Following the chain</p>
        <h1 className="t-display-sm mt-3 max-w-[18ch] text-ink">Every block, as it lands.</h1>
        <p className="t-body mt-4 max-w-[52ch] text-ink-2">
          Yakusoku reads each new Cardano block once and keeps what it needs, so every screen updates the moment the
          chain does, without asking the provider again.
        </p>
        <LiveTips initial={tips} initialError={error} />
      </main>
      <footer className="border-t border-hairline">
        <div className="t-ui mx-auto flex max-w-[1120px] flex-wrap items-center justify-between gap-2 px-5 py-5 text-ink-3">
          <span>Chain data: Demeter (Blockfrost-compatible API).</span>
          <a className="underline-offset-4 hover:text-ink hover:underline" href="/api/health">
            Health
          </a>
        </div>
      </footer>
    </>
  );
}
