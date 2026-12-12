import "server-only";
import type { Network } from "../networks";
import { isLoopback, receiptOrigin } from "../receipt-links";
import { getConfig } from "./config";

/**
 * A document persists beyond this request. Only an explicitly configured
 * origin can issue public links. Local previews can use their loopback URL.
 * An empty origin leaves public-network documents with Cexplorer links.
 */
export function documentOrigin(request: Request, network: Network): string {
  const { publicUrl, databaseUrl } = getConfig();
  if (publicUrl) {
    const configured = receiptOrigin(publicUrl, network);
    if (configured || network !== "devnet") return configured;
  }
  if (databaseUrl) return "";
  const url = new URL(request.url);
  if (!isLoopback(url)) return "";
  // Next can normalize 127.0.0.1 to localhost. Preserve the browser's alias
  // only on the same local port. Never promote forwarded headers into links.
  const host = request.headers.get("host");
  if (!host) return receiptOrigin(url.origin, network);
  const origin = receiptOrigin(url.protocol + "//" + host, network);
  if (!origin) return "";
  const local = new URL(origin);
  return isLoopback(local) && local.port === url.port ? origin : "";
}
