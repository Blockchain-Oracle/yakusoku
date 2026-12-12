"use server";
import { requestEdits, invite, accept, decide, pendingInvite, acceptance, makeRun } from "@/lib/server/pay-agreements";
import { viewer } from "@/lib/server/auth";
import { cleanText } from "@/lib/business";
import type { Network } from "@/lib/networks";

async function result<T>(work: () => Promise<T>) {
  try {
    return { ok: true as const, value: await work() };
  } catch (e) {
    const text = e instanceof Error ? e.message : "";
    return {
      ok: false as const,
      error:
        text && text.length < 340 && !/query|statement|constraint|connection string|https?:\/\//i.test(text)
          ? text
          : "Couldn’t complete this step. Refresh to check what was saved.",
    };
  }
}
export async function createPerson(...args: Parameters<typeof invite>) {
  return result(() => invite(...args));
}
export async function askForEdits(...args: Parameters<typeof requestEdits>) {
  return result(() => requestEdits(...args));
}
export async function managePerson(...args: Parameters<typeof decide>) {
  return result(() => decide(...args));
}
export async function payrollRun(...args: Parameters<typeof makeRun>) {
  return result(() => makeRun(...args));
}
export async function signText(n: Network, code: string, name: string) {
  return result(async () => {
    const r = await pendingInvite(n, code),
      v = await viewer();
    if (!r || !v || v.network !== n) throw Error("This invite is unavailable. Check your wallet and link.");
    return acceptance(r, v.address, cleanText(name, "your full name", 80));
  });
}
export async function acceptTerms(...args: Parameters<typeof accept>) {
  return result(() => accept(...args));
}
