"use server";
import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/db";
import { projects } from "@/lib/db/schema";
import { projectContext } from "@/lib/server/project";

export async function saveLogo(network: string, slug: string, data: string | null) {
  const ctx = await projectContext(network, slug);
  if (ctx.kind !== "open" || ctx.role !== "signer") return "Connect a current signer to change this logo.";
  if (
    data !== null &&
    (typeof data !== "string" || data.length > 50000 || !/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/=]+$/.test(data))
  )
    return "Choose a smaller PNG image.";
  const { db } = await getDb();
  await db
    .update(projects)
    .set({ logo: data })
    .where(and(eq(projects.network, network), eq(projects.slug, slug)));
  revalidatePath("/" + network, "layout");
  return null;
}
