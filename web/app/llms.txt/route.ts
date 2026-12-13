import { headline, summary } from "@/lib/intro";
import { guides, articleUrl } from "@/lib/guides";
export function GET(req: Request) {
  const root = process.env.ROOT_DOMAIN?.trim();
  const origin = root ? `https://docs.${root}` : req.url;
  return new Response(
    [
      "# Yakusoku",
      "> " + headline.join(" ") + ". " + summary,
      "",
      ...guides.map((g) => "- [" + g.title + "](" + new URL(articleUrl(g), origin) + ") — " + g.description),
    ].join("\n"),
    { headers: { "Content-Type": "text/plain; charset=utf-8" } },
  );
}
