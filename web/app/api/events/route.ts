// Live updates over Server-Sent Events. Every connection starts with the full current state
// ("snapshot"), so a reconnect after sleep, a network change or a deploy is never a stale screen.
// Then each change arrives as it is committed. A comment line every 15 s keeps proxies from closing
// an idle stream.

import { subscribe, type LiveEvent } from "@/lib/live/bus";
import { readTips } from "@/lib/live/tips";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const encoder = new TextEncoder();
  let cleanup = () => {};

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let open = true;
      const send = (chunk: string) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          open = false;
        }
      };
      send("retry: 3000\n\n");
      // Subscribe before reading the snapshot, so nothing committed in between is missed.
      const unsubscribe = await subscribe((e: LiveEvent) => send(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`));
      const ping = setInterval(() => send(": ping\n\n"), 15_000);
      cleanup = () => {
        if (!open) return;
        open = false;
        clearInterval(ping);
        unsubscribe();
        try {
          controller.close();
        } catch {}
      };
      request.signal.addEventListener("abort", () => cleanup(), { once: true });
      try {
        send(`event: snapshot\ndata: ${JSON.stringify({ tips: await readTips() })}\n\n`);
      } catch (e) {
        send(`event: error\ndata: ${JSON.stringify({ message: e instanceof Error ? e.message : "unavailable" })}\n\n`);
      }
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
