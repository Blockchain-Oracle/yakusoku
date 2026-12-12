import { guides, markdown } from "@/lib/guides";
export async function GET(_: Request, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params;
  const g = guides.find((g) => g.id + ".md" === file);
  return g
    ? new Response(markdown(g), { headers: { "Content-Type": "text/markdown; charset=utf-8" } })
    : new Response(null, { status: 404 });
}
