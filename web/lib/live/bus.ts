// Live events. Writers NOTIFY on the database inside the transaction that made the change, so an
// event is never sent for a write that rolled back. Each process listens once and fans out to every
// open stream, so a hundred browser tabs cost one database subscription.

import { getDb } from "../db";

export const CHANNEL = "yk_events";

export type LiveEvent =
  | { type: "tip"; network: string; height: number; hash: string; time: number; status: string; behind: number | null }
  | { type: "rollback"; network: string; toHeight: number }
  | { type: "status"; network: string; status: string; error: string | null };

type Listener = (e: LiveEvent) => void;

const g = globalThis as unknown as { __ykBus?: { listeners: Set<Listener>; ready: Promise<void> } };

function bus() {
  if (!g.__ykBus) {
    const listeners = new Set<Listener>();
    const ready = getDb()
      .then((h) =>
        h.listen(CHANNEL, (payload) => {
          let e: LiveEvent;
          try {
            e = JSON.parse(payload) as LiveEvent;
          } catch {
            return;
          }
          for (const l of listeners) l(e);
        }),
      )
      .then(() => undefined);
    g.__ykBus = { listeners, ready };
  }
  return g.__ykBus;
}

export async function subscribe(listener: Listener): Promise<() => void> {
  const b = bus();
  await b.ready;
  b.listeners.add(listener);
  return () => {
    b.listeners.delete(listener);
  };
}
