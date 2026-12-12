import { money } from "../format";

// What the network said when it refused a transaction, in words a person can act on. A refused
// transaction moves nothing, so every sentence says so. The ledger's own name for the broken rule
// stays in brackets for whoever reads the logs or reports it; the raw message goes to the server log.

const REASONS: [RegExp, string][] = [
  [/BadInputsUTxO|UtxoNotFound|unknown (tx )?input|inputs? (are|were|is) (already )?spent/i, "something it spends was spent first, most likely by another transaction"],
  [/OutsideValidityInterval|expired/i, "it reached the chain outside its signing window"],
  [/MissingVKeyWitnesses|MissingRequiredSigners/i, "a signature it needs is missing"],
  [/ValueNotConserved/i, "what it spends and what it pays don't add up, usually because something it spends changed"],
  [/FeeTooSmall/i, "its fee was too small for its size"],
  [/MaxTxSizeUTxO|ExUnitsTooBig/i, "it is too big for one transaction"],
  [/OutputTooSmallUTxO/i, "one of its outputs carries less ada than the chain's minimum"],
  [/ScriptFailure|PlutusFailure|ValidationTagMismatch|CollectErrors/i, "one of the contracts' rules said no"],
];

const CODE =
  /\b(BadInputsUTxO|OutsideValidityIntervalUTxO|MissingVKeyWitnessesUTXOW|MissingRequiredSigners|ValueNotConservedUTxO|FeeTooSmallUTxO|MaxTxSizeUTxO|ExUnitsTooBigUTxO|BabbageOutputTooSmallUTxO|OutputTooSmallUTxO|ValidationTagMismatch|ScriptFailure|PlutusFailure)\b/;

const UNREACHABLE = /fetch failed|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|socket hang up|\b50[234]\b/i;

/** One sentence for a refused or failed submit: why, and that no money moved. */
export function refusalWords(message: string): string {
  if (UNREACHABLE.test(message) && !CODE.test(message)) return "The network didn't answer, so it wasn't sent. No money moved; try again in a moment.";
  const hit = REASONS.find(([re]) => re.test(message));
  const code = message.match(CODE)?.[1];
  if (hit) return `The network refused it: ${hit[1]}. No money moved.${code ? ` (${code})` : ""}`;
  return `The network refused it (${message.replace(/\s+/g, " ").slice(0, 160)}). No money moved.`;
}

/**
 * The builder's "not enough" (Mesh's INSUFFICIENT_FUNDS, its figures in `details`) as one sentence: how much the
 * paying wallet is short, with the fee counted, and what to do. Null for any other error.
 */
export function shortfallWords(e: unknown): string | null {
  if (!e || typeof e !== "object" || (e as { code?: unknown }).code !== "INSUFFICIENT_FUNDS") return null;
  const f = ((e as { details?: unknown }).details ?? {}) as { unit?: unknown; missing?: unknown };
  if (typeof f.unit !== "string" || typeof f.missing !== "bigint" || f.missing <= 0n) return null;
  const short = money(f.unit, f.missing).text;
  return f.unit === "lovelace"
    ? `The paying wallet is ${short} short: what this takes, with its network fee and the change it must keep, is more than the ada it can spend. Add ada to it, or use a smaller amount. Nothing was sent.`
    : `The paying wallet is ${short} short of what this takes. Add it to the wallet, or use a smaller amount. Nothing was sent.`;
}
