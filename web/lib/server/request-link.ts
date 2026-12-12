import { and, eq, ne } from "drizzle-orm";
import { requests } from "../db/schema";
import type { Db } from "../db";
export type RequestLink = { id: string; revision: number; override?: boolean; proposal?: boolean };
export async function linkRequest(tx: Pick<Db, "update">, network: string, project: string, request: RequestLink, payment: string) {
  const [linked] = await tx
    .update(requests)
    .set({ payment, phase: "linked", revision: request.revision + 1 })
    .where(
      and(
        eq(requests.id, request.id),
        eq(requests.network, network),
        eq(requests.project, project),
        request.override ? eq(requests.phase, "declined") : ne(requests.phase, "declined"),
        eq(requests.revision, request.revision),
      ),
    )
    .returning({ id: requests.id });
  if (!linked) throw Error("Someone already reviewed this request. Refresh to see the result.");
}
