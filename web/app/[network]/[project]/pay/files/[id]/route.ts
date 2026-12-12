import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { workFiles } from "@/lib/db/schema";
import { isNetwork } from "@/lib/networks";
import { actor, canRead, findWork, hashFile, reveal } from "@/lib/server/work-requests";

export const dynamic = "force-dynamic";
export async function GET(_request: Request, { params }: RouteContext<"/[network]/[project]/pay/files/[id]">) {
  const { network, project, id } = await params;
  const headers = {
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "sandbox; default-src 'none'",
  };
  const missing = () => new Response(null, { status: 404, headers });
  if (!isNetwork(network)) return missing();
  try {
    const { user, view } = await actor(network, project);
    const row = await findWork(network, project, id);
    if (!canRead(row, view, user.keyHash)) return missing();
    const { db } = await getDb();
    const [file] = await db.select().from(workFiles).where(eq(workFiles.id, id));
    const bytes = reveal(id, file.encrypted);
    if (hashFile(bytes) !== row.fingerprint) return missing();
    const pdf = bytes.subarray(0, 5).toString() === "%PDF-";
    return new Response(new Uint8Array(bytes), {
      headers: {
        ...headers,
        "Content-Type": pdf ? "application/pdf" : "application/octet-stream",
        "Content-Disposition": 'attachment; filename="' + row.kind + "-" + id.slice(0, 8) + (pdf ? ".pdf" : ".bin") + '"',
      },
    });
  } catch {
    return missing();
  }
}
