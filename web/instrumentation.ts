// Runs once when `next start` (or `next dev`) starts, before it serves. Never rejects: a rejected
// register() makes Next answer 500 to every request without exiting (next.js#102549). A start-up
// failure is handled in boot(), which logs one line and exits so the reason is plain.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  // `next build` loads this file in its workers too: never open the database or follow the chain there.
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  try {
    const { registerNode } = await import("./lib/server/register-node");
    registerNode();
  } catch (e) {
    console.error("[yakusoku] could not load the server:", e instanceof Error ? e.message : e);
  }
}
