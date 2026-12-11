import { useSyncExternalStore } from "react";

// The account a page belongs to when its route doesn't name it (a payment's signing page lives at
// /{network}/sign/{id}): the page sets it, and the top bar shows that account's switcher.

let slug: string | null = null;
const listeners = new Set<() => void>();

export function setPageAccount(s: string | null) {
  if (slug === s) return;
  slug = s;
  listeners.forEach((f) => f());
}

export function usePageAccount(): string | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => slug,
    () => null,
  );
}
