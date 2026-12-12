/** The logo from the token's metadata. Never forward a wallet referrer to the host. */
export function tokenImage(raw?: string | null) {
  if (!raw) return null;
  try {
    const url = new URL(raw.startsWith("ipfs://") ? "https://ipfs.io/ipfs/" + raw.slice(7) : raw);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}
