import { guides, articleUrl } from "@/lib/guides";
export function GET(req: Request) {
  return new Response(
    [
      "# Yakusoku",
      "> Shared accounts and payment rules on Cardano.",
      "",
      ...guides.map((g) => "- [" + g.title + "](" + new URL(articleUrl(g), req.url) + ") — " + g.description),
    ].join("\n"),
    { headers: { "Content-Type": "text/plain; charset=utf-8" } },
  );
}
