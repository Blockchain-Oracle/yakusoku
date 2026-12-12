"use server";
import type { Network } from "@/lib/networks";
import { submitInvoice, decline, reviewInvoice } from "@/lib/server/work-requests";
import { revalidatePath } from "next/cache";

export async function invoiceForm(network: Network, project: string, form: FormData) {
  try {
    const id = await submitInvoice(network, project, form);
    revalidatePath("/" + network + "/" + project + "/pay/invoices");
    return { id };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Check the invoice and try again." };
  }
}
export async function declineInvoice(network: Network, project: string, id: string, rev: number, reason: string) {
  try {
    const { row, user } = await reviewInvoice(network, project, id, rev);
    await decline(row, user.keyHash, reason);
    revalidatePath("/" + network + "/" + project + "/pay/invoices");
    return { id };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Check this invoice again." };
  }
}
