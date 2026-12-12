import type { TabDef } from "@/components/app/shell";

/**
 * An account's tabs, the same on its own pages and on a signing page. The Pay badge counts what waits
 * on you. Every account has every place; its template puts its own first (Company: Cards; Community:
 * Govern), so the place it was opened for is one click from the overview.
 */
/** Which place an item belongs to: where its tab is lit and its count shows. */
export function placeOfKind(kind: string, detail?: unknown): "pay" | "vesting" | "cards" | "govern" | "campaigns" {
  if (kind === "campaign" || kind==="membership") return "campaigns";
  // A change lives where it started: a card's payee change on Cards, the vote's setup on Govern.
  const d = detail as { purpose?: { kind?: string }; govern?: string } | null | undefined;
  const purpose = d?.purpose?.kind;
  if (d?.govern) return "govern";
  if (purpose === "membership") return "campaigns";
  if (kind === "change" && purpose === "card") return "cards";
  if (kind === "change" && (purpose === "govern-token" || purpose === "govern-switch")) return "govern";
  return kind === "vesting" || kind === "stop" ? "vesting" : kind.startsWith("card") ? "cards" : kind === "launch" || kind === "execute" ? "govern" : "pay";
}

export function accountTabs(base: string, needsMe: number, template?: string, byPlace: Partial<Record<string, number>> = {}): TabDef[] {
  // Each place badges its own waiting steps: a card's steps count on Cards, not Pay.
  const pay: TabDef = { key: "pay", label: "Payments", href: `${base}/pay`, place: "pay", count: Object.keys(byPlace).length ? byPlace.pay || undefined : needsMe };
  const vesting: TabDef = { key: "vesting", label: "Vesting", href: `${base}/vesting`, place: "vesting", count: byPlace.vesting || undefined };
  const cards: TabDef = { key: "cards", label: "Cards", href: `${base}/cards`, place: "cards", count: byPlace.cards || undefined };
  const govern: TabDef = { key: "govern", label: "Govern", href: `${base}/govern`, place: "govern", count: byPlace.govern || undefined };
  const places = template === "company" ? [cards, pay, vesting, govern] : template === "community" ? [govern, pay, vesting, cards] : [pay, vesting, cards, govern];
  return [
    { key: "overview", label: "Overview", href: base },
    ...places,
    { key: "campaigns", place: "campaigns", label: "Rewards", href: `${base}/campaigns`, count: byPlace.campaigns || undefined },
    { key: "people", label: "People", href: `${base}/people` },
    { key: "proof", label: "Proof", href: `${base}/proof`, place: "proof" },
    { key: "activity", label: "Activity", href: `${base}/activity` },
  ];
}
