import { isNetwork } from "@/lib/networks";
import { scheduleCsv } from "@/lib/schedule-list";
import { projectContext } from "@/lib/server/project";
import { exportScheduleLines } from "@/lib/server/schedule-list";
import { documentOrigin } from "@/lib/server/document-origin";

export async function GET(request: Request, { params }: { params: Promise<{ network: string; project: string }> }) {
  const { network, project } = await params;
  if (!isNetwork(network)) return new Response("Not found", { status: 404 });
  const ctx = await projectContext(network, project);
  if (ctx.kind === "missing" || ctx.kind === "opening") return new Response("Not found", { status: 404 });
  try {
    if (ctx.kind !== "open") throw new Error("Project unavailable");
    const { asOf, lines } = await exportScheduleLines(ctx.row);
    const date = new Date(asOf).toISOString().slice(0, 10);
    const slug = project.replace(/[^a-z0-9-]/gi, "_");
    return new Response(scheduleCsv(network, project, asOf, lines, documentOrigin(request, network)), {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="${slug}-${network}-schedules-${date}.csv"`,
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
      },
    });
  } catch {
    return new Response("We couldn’t verify the schedule list. Nothing was exported. Please try again.", {
      status: 503,
      headers: { "cache-control": "no-store" },
    });
  }
}
