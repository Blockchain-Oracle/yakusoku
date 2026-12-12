import { guides, markdown } from "@/lib/guides";
export function GET() {
  return new Response(guides.map(markdown).join("\n\n"), { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
