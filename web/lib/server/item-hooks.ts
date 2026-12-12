// What happens when an item lands, beyond the bell: each kind's own next step.

import "server-only";
import { and, eq } from "drizzle-orm";
import { getDb } from "../db";
import { cards } from "../db/schema";
import type { Network } from "../networks";
import { invalidate } from "./accounts";
import { publishApp } from "./app-events";
import type { PaymentRow } from "./payments";

export async function onItemConfirmed(p: PaymentRow) {
  const network = p.network as Network;
  invalidate(network, p.project);
  const d = (p.detail ?? {}) as Record<string, unknown>;
  if (p.kind === "card-wallet" && typeof d.card === "string") {
    const { db } = await getDb();
    await db.update(cards).set({ state: "issued", updatedAt: new Date() }).where(and(eq(cards.network, network), eq(cards.id, d.card)));
  }
  if(p.kind==="payment" && d.payRun){
    await (await import("./pay-agreements")).payrollLanded(p);
  }
  if (p.kind === "execute") {
    const { onExecuted } = await import("./govern");
    await onExecuted(p);
  }
  await publishApp({ kind: "project", network, project: p.project });
}
