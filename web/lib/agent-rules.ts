import { parseAmount } from "./format";
export type AgentBudget = { state: string; until: number | null; spendable: string; payees: { address: string }[] | null };
export function transferCheck(card: AgentBudget | undefined, to: string, amount: string, now = Date.now()) {
  if (!card || !card.until || !card.payees?.length)
    return { code: "card_required", message: "Connect a time-limited card with named recipients." };
  if (card.until <= now || card.state !== "active")
    return { code: "inactive", message: "The card is " + (card.until <= now ? "expired" : card.state) + "." };
  if (!card.payees.some((p) => p.address === to))
    return { code: "recipient", message: "This recipient is outside the card’s approved list." };
  const q = /^\d{1,11}(\.\d{1,6})?$/.test(amount) ? parseAmount(amount, 6) : null;
  if (!q || BigInt(q) < 1000000n) return { code: "amount", message: "Enter at least 1 ADA with up to six decimal places." };
  if (BigInt(q) > BigInt(card.spendable))
    return { code: "allowance", message: "The amount exceeds this period’s available allowance. Fees also count." };
  return { lovelace: String(q) };
}
