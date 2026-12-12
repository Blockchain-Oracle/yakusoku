// A payment ID is local to one installation. A receipt always identifies the
// ledger transaction and, when supplied, its exact output on one network.
import { devnetExplorer, explorerTx, NETWORK, NETWORKS, type Network } from "./networks";
import { proofPath } from "./wallet-report";

export const receiptInputLimit = 1024;
const hashPattern = /^[0-9a-f]{64}$/i;
const referencePattern = /^([0-9a-f]{64})(?:#(0|[1-9]\d{0,5}))?$/i;

export function devnetTransactionPath(hash: string): string {
  if (!hashPattern.test(hash)) throw new Error("Invalid Devnet transaction ID.");
  return devnetExplorer + hash.toLowerCase();
}

export function isLoopback(url: URL) {
  return ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
}

/** Only configured HTTPS origins and local development hosts may appear in documents. */
export function receiptOrigin(raw: string, network: Network) {
  if (!/^https?:\/\/[^\s/?#@\\]+\/?$/i.test(raw)) return "";
  try {
    const url = new URL(raw);
    if (!isLoopback(url) && (url.protocol !== "https:" || network === "devnet")) return "";
    return url.origin;
  } catch {
    return "";
  }
}

export function receiptLinks(network: Network, hash: string, origin: string, output?: number) {
  if (!hashPattern.test(hash) || (output !== undefined && (!Number.isSafeInteger(output) || output < 0 || output > 999999)))
    throw new Error("Invalid transaction ID or output number.");
  const id = hash.toLowerCase();
  const base = receiptOrigin(origin, network);
  const target = explorerTx(network, id, output);
  if (!target) throw new Error("Transaction explorer unavailable.");
  const external = NETWORK[network].explorer !== null;
  const explorer = external ? target : base + target;
  const proof = base || !external ? base + proofPath(network, id, output) : explorer;
  const reference = output === undefined ? id : id + "#" + output;
  return { proof, explorer, external, reference };
}

type Lookup =
  { ok: true; hash: string; index: number | null } | { ok: false; reason: "format" } | { ok: false; reason: "network"; network: Network };

function readReference(text: string): Lookup {
  const match = referencePattern.exec(text);
  if (!match) return { ok: false, reason: "format" };
  return { ok: true, hash: match[1].toLowerCase(), index: match[2] === undefined ? null : Number(match[2]) };
}

/**
 * Interpret pasted links as text only. Never load the address or use it as a
 * redirect. All transaction reads use the provider for the selected network.
 */
export function parseReceiptReference(network: Network, input: string, appOrigin = ""): Lookup {
  const text = input.trim();
  const invalid = { ok: false, reason: "format" } as const;
  if (text.length > receiptInputLimit || text.endsWith("#") || /[\s\x00-\x1f\x7f\\]/.test(text)) return invalid;
  if (referencePattern.test(text)) return readReference(text);
  const relative = /^\/[^/]/.test(text);
  if (!relative && !/^https?:\/\/[^/?#@]+(?:[/?#]|$)/i.test(text)) return invalid;
  let url: URL;
  try {
    url = new URL(text, "https://relative.invalid");
  } catch {
    return invalid;
  }
  if (url.username || url.password) return invalid;
  if (url.pathname.startsWith(devnetExplorer)) {
    if (!relative && !isLoopback(url)) return invalid;
    const hash = url.pathname.slice(devnetExplorer.length);
    const path = relative ? text : text.replace(/^https?:\/\/[^/?#]+/i, "");
    if (!hashPattern.test(hash) || path !== url.pathname + url.hash) return invalid;
    const result = readReference(hash + url.hash);
    if (!result.ok || network === "devnet") return result;
    return { ok: false, reason: "network", network: "devnet" };
  }
  const explorer = NETWORKS.find((n) => NETWORK[n].explorer === url.origin);
  if (explorer) {
    if (url.search || !url.pathname.startsWith("/tx/")) return invalid;
    const result = readReference(url.pathname.slice(4).replace(/\/$/, "") + url.hash);
    if (!result.ok || explorer === network) return result;
    return { ok: false, reason: "network", network: explorer };
  }
  const target = NETWORKS.find((n) => url.pathname.replace(/\/$/, "") === "/" + n + "/explore/proof");
  if (!target || url.searchParams.size !== 1 || !url.searchParams.has("receipt")) return invalid;
  const parsed = readReference(url.searchParams.get("receipt")! + url.hash);
  if (!parsed.ok) return invalid;
  if (target !== network) return { ok: false, reason: "network", network: target };
  if (!relative && !isLoopback(url) && url.origin !== receiptOrigin(appOrigin, network)) return invalid;
  return parsed;
}
