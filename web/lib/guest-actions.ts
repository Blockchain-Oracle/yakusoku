"use server";

// The browser side of a guest wallet (lib/server/guest-wallets.ts): Preprod only, held by an
// httpOnly cookie, never handed to script.
import { cookies, headers } from "next/headers";
import { availability } from "./server/chain";

type Result<T> = { ok: true; value: T } | { ok: false; error: string };
const fail = (e: unknown): { ok: false; error: string } => ({ ok: false, error: e instanceof Error ? e.message : String(e) });

function preprodOpen() {
  if (!availability("preprod").open) throw new Error("Guest wallets need Preprod, which isn't open on this server.");
}

/** The visitor's guest wallet, made (and funded) on the first call. */
export async function guestOpenAction(): Promise<Result<{ addressHex: string; address: string; created: boolean }>> {
  try {
    preprodOpen();
    const g = await import("./server/guest-wallets");
    const jar = await cookies();
    const id = jar.get(g.GUEST_COOKIE)?.value;
    const row = await g.guestRow(id);
    if (row && id) {
      const w = await g.guestWallet(id);
      return { ok: true, value: { addressHex: await w.getChangeAddressHex(), address: row.address, created: false } };
    }
    const h = await headers();
    const ip = (h.get("x-forwarded-for") ?? "").split(",")[0]?.trim() || h.get("x-real-ip") || "local";
    const made = await g.createGuest(ip);
    jar.set(g.GUEST_COOKIE, made.id, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 60 * 60 * 24 * 60 });
    const w = await g.guestWallet(made.id);
    return { ok: true, value: { addressHex: await w.getChangeAddressHex(), address: made.address, created: true } };
  } catch (e) {
    return fail(e);
  }
}

/** Whether this browser already holds a guest wallet. */
export async function guestHeldAction(): Promise<boolean> {
  try {
    const g = await import("./server/guest-wallets");
    return !!(await g.guestRow((await cookies()).get(g.GUEST_COOKIE)?.value));
  } catch {
    return false;
  }
}

const METHODS = new Set(["getUtxos", "getCollateral", "getBalance", "getChangeAddress", "getUsedAddresses", "getRewardAddresses", "signTx", "signData", "submitTx"]);

/** One CIP-30 call, answered by the visitor's own guest wallet. */
export async function guestCallAction(method: string, args: unknown[]): Promise<Result<unknown>> {
  try {
    preprodOpen();
    if (!METHODS.has(method)) throw new Error("Unknown wallet call.");
    const g = await import("./server/guest-wallets");
    const id = (await cookies()).get(g.GUEST_COOKIE)?.value;
    if (!(await g.guestRow(id)) || !id) throw new Error("This browser has no guest wallet. Connect again to make one.");
    return { ok: true, value: await g.guestCall(id, method, Array.isArray(args) ? args.slice(0, 3) : []) };
  } catch (e) {
    return fail(e);
  }
}

/** The guest wallet's address and its funding transaction, once the drip has sent it. */
export async function guestFundingAction(): Promise<{ address: string; tx: string | null; failed: string | null } | null> {
  try {
    const g = await import("./server/guest-wallets");
    const row = await g.guestRow((await cookies()).get(g.GUEST_COOKIE)?.value);
    return row ? { address: row.address, tx: row.fundedTx ?? null, failed: row.fundedTx ? null : g.fundingFailure(row.id) } : null;
  } catch {
    return null;
  }
}
