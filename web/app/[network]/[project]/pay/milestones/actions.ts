"use server";
import { deliver, declineDelivery } from "@/lib/server/milestones";
import type { Network } from "@/lib/networks";
import { revalidatePath } from "next/cache";
export async function evidenceAction(network: Network, project: string, id: string, index: number, form: FormData) {
  try {
    await deliver(network, project, id, index, form);
    revalidatePath("/" + network + "/" + project + "/pay/milestones");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Check the grant and retry." };
  }
}
export async function declineAction(network: Network, project: string, id: string, record: string, rev: number, reason: string) {
  try {
    await declineDelivery(network, project, id, record, rev, reason);
    revalidatePath("/" + network + "/" + project + "/pay/milestones");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Check the grant and retry." };
  }
}
