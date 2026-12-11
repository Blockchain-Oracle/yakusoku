import { readTips } from "@/lib/live/tips";

export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json({ tips: await readTips() }, { headers: { "Cache-Control": "no-store" } });
}
