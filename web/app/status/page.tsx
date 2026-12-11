import { connection } from "next/server";
import { YakusokuMark } from "@/components/mark";
import { ThemeToggle } from "@/components/theme-toggle";
import { LiveTips } from "@/components/live-tips";
import { readTips, type NetworkTip } from "@/lib/live/tips";
import { log } from "@/lib/server/log";

// Status (NET-11, SHELL-14): the app is up, following each network, and live. Rendered from the
// database only; the stream takes over in the browser.
export const metadata = { title: "Status" };

export default async function Status() {
  await connection();
  let tips: NetworkTip[] = [];
  let error: string | null = null;
  try {
    tips = await readTips();
  } catch (e) {
    // The page says the database isn't ready; the cause goes to the log and /api/health, not the page.
    log.warn(`[home] reading tips failed: ${e instanceof Error ? e.message : String(e)}`);
    error = "database";
  }
  const renderedAt = Date.now();
  return (
    <>
      <header className="sticky top-0 z-10 border-b border-hairline bg-paper/80 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-[1120px] items-center justify-between px-4 sm:px-5">
          <a href="/preprod/home" aria-label="Yakusoku home">
            <YakusokuMark />
          </a>
          <ThemeToggle />
        </div>
      </header>
      <main className="mx-auto w-full max-w-[1120px] flex-1 px-4 pb-24 pt-14 sm:px-5 md:pt-20">
        <LiveTips initial={tips} initialError={error} renderedAt={renderedAt} />
      </main>
      <footer className="border-t border-hairline">
        <div className="t-ui mx-auto flex max-w-[1120px] flex-wrap items-center justify-between gap-2 px-4 py-5 text-ink-3 sm:px-5">
          <span>
            Chain data:{" "}
            <a className="underline-offset-4 hover:text-ink hover:underline" href="https://demeter.run" target="_blank" rel="noreferrer">
              Demeter
            </a>{" "}
            (Blockfrost-compatible API).
          </span>
          <a className="underline-offset-4 hover:text-ink hover:underline" href="/api/health">
            Health
          </a>
        </div>
      </footer>
    </>
  );
}
