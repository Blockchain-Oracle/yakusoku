import { createHash, randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { requests } from "@/lib/db/schema";
import { cleanText } from "@/lib/business";
import { actor, records } from "@/lib/server/work-requests";
import type { Network } from "@/lib/networks";

type Card = { job: string; tag: string };
export async function contactLabels(network: Network, project: string) {
  const rows = await records(network, project, "recipient-label");
  return new Map(rows.map((r) => [r.subject, r.payload as Card]));
}

export function ContactLabel({
  network,
  project,
  address,
  name,
  card,
}: {
  network: Network;
  project: string;
  address: string;
  name: string;
  card?: Card;
}) {
  async function update(form: FormData) {
    "use server";
    const { user, role, view } = await actor(network, project);
    const recipient = view.payees.find((x) => x.address === address);
    if (!recipient || role !== "signer" || view.closed) throw Error("Only an active signer can edit recipient labels.");
    const field = (key: string, max: number) => {
      const text = String(form.get(key) || "").trim();
      return text ? cleanText(text, key, max) : "";
    };
    const payload: Card = { job: field("role", 48), tag: field("tag", 24) };
    const values = {
      payload,
      owner: user.keyHash,
      fingerprint: createHash("sha256").update(JSON.stringify(payload)).digest("hex"),
    };
    const { db } = await getDb();
    const kind = "recipient-label";
    const where = and(
      eq(requests.network, network),
      eq(requests.project, project),
      eq(requests.kind, kind),
      eq(requests.subject, address),
    );
    await db.transaction(async (tx) => {
      if (!payload.job && !payload.tag) {
        await tx.delete(requests).where(where);
        return;
      }
      const inserted = await tx
        .insert(requests)
        .values({ id: randomUUID(), network, project, kind, subject: address, ...values })
        .onConflictDoNothing()
        .returning({ id: requests.id });
      if (!inserted.length) await tx.update(requests).set(values).where(where);
    });
    revalidatePath("/" + network + "/" + project + "/people");
  }
  return (
    <details className="mt-1 basis-full pl-[42px]">
      <summary className="cursor-pointer text-sm text-blue" aria-label={"Edit role and tag for " + name}>
        {card ? [card.job, card.tag && "#" + card.tag].filter(Boolean).join(" · ") : "Add role and tag"}
      </summary>
      <form action={update} className="mt-3 flex flex-wrap items-end gap-3 text-sm">
        <div className="basis-full text-ink-2">Only signers see these labels. They grant no permissions.</div>
        {(["role", "tag"] as const).map((k) => (
          <label className="grid min-w-0 flex-1 gap-1" key={k}>
            {k === "role" ? "Role" : "Tag"}
            <input
              className="min-w-0 rounded-xl border border-hairline p-3"
              name={k}
              defaultValue={k === "role" ? card?.job : card?.tag}
              maxLength={k === "role" ? 48 : 24}
              placeholder={k === "role" ? "Illustrator" : "Design team"}
            />
          </label>
        ))}
        <button className="pill">Save labels</button>
      </form>
    </details>
  );
}
