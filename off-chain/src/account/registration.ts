import { serializeRewardAddress } from "@meshsdk/core";

type Read = { get: (path: string) => Promise<unknown>; devnet: boolean };
// A transfer module is shared across the registry. An issuer's third-party module
// is also reused across seasons. Register only scripts without a live credential.
export async function registeredModules(read: Read, hashes: string[], network: 0 | 1) {
  const active = new Set<string>();
  if (read.devnet) {
    // Yaci returns an empty account even for an unregistered stake address.
    const states = new Map<string, { block: number; active: boolean }>();
    for (const register of [true, false]) {
      for (let page = 0; ; page++) {
        if (page >= 1000) throw Error("Could not verify local stake history.");
        const rows = await read.get("stake/" + (register ? "registrations" : "deregistrations") + "?count=100&page=" + page);
        if (!Array.isArray(rows)) throw Error("Could not read the stake registry.");
        for (const r of rows) {
          if (!hashes.includes(r.credential) || r.credential_type !== "SCRIPTHASH") continue;
          if (!Number.isSafeInteger(r.block_number)) throw Error("Missing stake registration block.");
          const old = states.get(r.credential);
          if (old && r.block_number === old.block && old.active !== register) throw Error("Ambiguous stake registration history.");
          if (!old || r.block_number > old.block) states.set(r.credential, { block: r.block_number, active: register });
        }
        if (rows.length < 100) break;
      }
    }
    for (const [key, v] of states) if (v.active) active.add(key);
  } else {
    for (const hash of hashes) {
      const address = serializeRewardAddress(hash, true, network);
      try {
        const result = await read.get("accounts/" + address);
        if (!result || typeof result !== "object" || !("active" in result) || typeof result.active !== "boolean")
          throw Error("Unknown stake state.");
        if (result.active) active.add(hash);
      } catch (e) {
        let status;
        try {
          status = JSON.parse(String(e)).status;
        } catch {}
        if (status !== 404) throw Error("Could not verify the membership script registration. Try again.");
      }
    }
  }
  return active;
}
