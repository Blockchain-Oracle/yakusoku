// The optional passphrase gate for hosted previews (ACCESS_PASSPHRASE). The cookie holds an HMAC of
// the passphrase, so it proves the passphrase was typed without carrying it. Web Crypto only: this
// module is imported by proxy.ts.

export const GATE_COOKIE = "yk_gate";

export async function gateToken(passphrase: string): Promise<string> {
  const keyBytes = new TextEncoder().encode(process.env.SESSION_SECRET || "yakusoku-gate");
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`gate:${passphrase}`));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Equal-time comparison of two strings. */
export function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Only same-site paths, never "//host" or a full URL. */
export function safeNext(next: string | null | undefined): string {
  return next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\") ? next : "/";
}
