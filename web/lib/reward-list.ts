import { addressProblem } from "./address";
import { parseAmount } from "./format";
import type { Network } from "./networks";

// The preview and the funding action must agree on every unit. Reject ambiguous
// pasted numbers rather than silently converting separators into larger amounts.
export function rewardList(text: string, network: Network, decimals: number) {
  const seen = new Set<string>();
  const lines = text.split(/\r?\n/).filter((line) => line.trim());
  if (/^\s*(?:wallet )?address\s*[,;\t]\s*amount\s*$/i.test(lines[0] ?? "")) lines.shift();
  return lines.map((line, index) => {
    const [raw = "", value = "", extra] = line.split(/[,;\t]/).map((s) => s.trim());
    const address = raw.toLowerCase();
    const amount = /^\d+(?:\.\d+)?$/.test(value) && value.length <= 128 ? parseAmount(value, decimals) : null;
    const problem =
      addressProblem(raw, network, { key: true }) ??
      (seen.has(address)
        ? "This address already has a reward. Combine the amounts into one row."
        : extra !== undefined
          ? "Use only the address and amount columns."
          : !amount || amount >= 2n ** 128n
            ? "Enter a positive amount with " + (decimals ? "at most " + decimals + " decimal places." : "no decimals.")
            : null);
    seen.add(address);
    return { address, amount: amount ?? 0n, problem, index };
  });
}
