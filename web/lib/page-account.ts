import { useSyncExternalStore } from "react";

// The account a page belongs to when its route doesn't name it (a payment's signing page lives at
// /{network}/sign/{id}): the page sets it, and the top bar shows that account's switcher.

type PageAccount = { slug: string; product?: "rewards" | "governance" | "launch" };
let page: PageAccount | null = null;
const listeners = new Set<() => void>();

export function setPageAccount(s: string | null, product?: PageAccount["product"]) {
  if (page?.slug === s && page.product === product) return;
  page = s ? { slug: s, product } : null;
  listeners.forEach((f) => f());
}

export function usePageAccount(): PageAccount | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => page,
    () => null,
  );
}
