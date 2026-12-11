import type { Metadata } from "next";
import { YakusokuMark } from "@/components/mark";
import { ThemeToggle } from "@/components/theme-toggle";
import { safeNext } from "@/lib/server/gate";

export const metadata: Metadata = { title: "Passphrase" };

export default async function Gate({ searchParams }: PageProps<"/gate">) {
  const q = await searchParams;
  const wrong = q.wrong === "1";
  const next = safeNext(typeof q.next === "string" ? q.next : "/");
  return (
    <main className="grid min-h-dvh place-items-center px-5">
      <div className="fixed right-4 top-2.5">
        <ThemeToggle />
      </div>
      <form method="post" action="/api/gate" className="w-full max-w-sm rounded-xl bg-raised p-6 shadow-[0_1px_0_rgba(17,17,17,0.04),0_12px_32px_-12px_rgba(17,17,17,0.18)] dark:border dark:border-hairline dark:shadow-none">
        <YakusokuMark />
        <h1 className="t-title mt-6 text-balance text-ink">This preview asks for a passphrase</h1>
        <p className="t-ui mt-2 text-ink-2">The team shares it with the people it invites.</p>
        <input type="hidden" name="next" value={next} />
        <label className="t-label mt-6 block text-ink-3" htmlFor="passphrase">
          Passphrase
        </label>
        <input
          id="passphrase"
          name="passphrase"
          type="password"
          autoComplete="current-password"
          required
          autoFocus
          aria-invalid={wrong}
          aria-describedby={wrong ? "wrong" : undefined}
          className="t-body mt-2 h-11 w-full rounded-md border border-hairline bg-sheet px-3 text-ink outline-none transition-colors duration-200 focus-visible:border-blue aria-[invalid=true]:border-refused"
        />
        {/* Always there, so the card doesn't move when the answer comes back wrong. */}
        <p id="wrong" className="t-ui mt-2 min-h-[1lh] text-refused-text" aria-live="polite">
          {wrong ? "That isn't it. Ask whoever sent you the link." : null}
        </p>
        <button type="submit" className="t-ui mt-3 h-11 w-full rounded-md bg-primary font-normal text-on-primary transition-opacity duration-200 hover:opacity-85">
          Continue
        </button>
      </form>
    </main>
  );
}
