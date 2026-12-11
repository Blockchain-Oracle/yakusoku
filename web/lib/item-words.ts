// What an item is called, by kind: the Pay queue, the sign route, the bell and Needs you all say it
// the same way. A payment stays "Payment 4"; the others name what they do.

export type ItemKind = "payment" | "vesting" | "stop" | "change" | "apply" | "card-wallet" | "card-fund" | "launch" | "execute";

const NOUN: Record<ItemKind, string> = {
  payment: "Payment",
  vesting: "Vesting",
  stop: "Stop",
  change: "Change",
  apply: "Apply",
  "card-wallet": "Card",
  "card-fund": "Card funding",
  launch: "Mint",
  execute: "Voted payment",
};

/** "Payment 4", "Change 5", "Card 6". */
export function itemTitle(kind: string, number: number) {
  return `${NOUN[kind as ItemKind] ?? "Item"} ${number}`;
}

/** Whether an item moves money out of the account (its read-back leads with who gets what). */
export function movesMoney(kind: string) {
  return kind === "payment" || kind === "vesting" || kind === "card-fund" || kind === "execute" || kind === "stop";
}

/** The one line above the read-back: what signing this does, in words. */
export function itemLine(kind: string, reason: string, detail: Record<string, unknown>) {
  switch (kind) {
    case "change":
      return `A change to the account's terms: ${reason}. Once sent, it waits the account's notice before anyone can apply it.`;
    case "apply":
      return `Puts a change in force now that its notice has passed: ${String(detail.what ?? reason)}.`;
    case "card-wallet":
      return `${reason}. The card is its own small wallet; its holder spends alone, within its limit, and any one signer can revoke it.`;
    case "card-fund":
      return `${reason}: ada moves from the account into the card's wallet, where its limit applies.`;
    case "launch":
      return `${reason}. The policy allows one mint, into the account; no one can mint more.`;
    case "vesting":
      return `${reason}. Once sent, the schedule is on chain and its recipient claims as it unlocks.`;
    case "stop":
      return `${reason}. The recipient gets what has vested by the time it lands; the rest comes home.`;
    case "execute":
      return `${reason}. The holders voted for exactly this; the chain refuses anything else.`;
    default:
      return reason;
  }
}
