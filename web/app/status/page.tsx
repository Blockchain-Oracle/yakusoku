import { connection } from "next/server";
import { PlainBar, PlainFooter } from "@/components/plain-bar";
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
      <PlainBar />
      <main className="product-page">
        <LiveTips initial={tips} initialError={error} renderedAt={renderedAt} />
      </main>
      <PlainFooter status />
    </>
  );
}
