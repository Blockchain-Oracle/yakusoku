import type { TabDef } from "@/components/app/shell";

/**
 * An account's tabs, the same on its own pages and on a signing page. The Pay badge counts what waits
 * on you. Every account has every place; its template puts its own first (Company: Cards; Community:
 * Govern), so the place it was opened for is one click from the overview.
 */
export function accountTabs(base: string, needsMe: number, template?: string): TabDef[] {
  const pay: TabDef = { key: "pay", label: "Pay", href: `${base}/pay`, place: "pay", count: needsMe };
  const vesting: TabDef = { key: "vesting", label: "Vesting", href: `${base}/vesting`, place: "vesting" };
  const cards: TabDef = { key: "cards", label: "Cards", href: `${base}/cards`, place: "cards" };
  const govern: TabDef = { key: "govern", label: "Govern", href: `${base}/govern`, place: "govern" };
  const places = template === "company" ? [cards, pay, vesting, govern] : template === "community" ? [govern, pay, vesting, cards] : [pay, vesting, cards, govern];
  return [
    { key: "overview", label: "Overview", href: base },
    ...places,
    { key: "people", label: "People", href: `${base}/people` },
    { key: "proof", label: "Proof", href: `${base}/proof`, place: "proof" },
    { key: "activity", label: "Activity", href: `${base}/activity` },
  ];
}
