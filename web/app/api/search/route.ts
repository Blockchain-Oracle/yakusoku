import { createSearchAPI } from "fumadocs-core/search/server";
import { guides, href, markdown } from "@/lib/guides";
export const { GET } = createSearchAPI("simple", {
  indexes: guides.map((g) => ({ title: g.title, description: g.description, url: href(g), content: markdown(g) })),
});
