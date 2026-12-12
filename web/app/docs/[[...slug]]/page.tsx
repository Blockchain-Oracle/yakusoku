import { notFound } from "next/navigation";
import { DocsPage, DocsTitle, DocsDescription, DocsBody, MarkdownCopyButton } from "fumadocs-ui/layouts/docs/page";
import Markdown from "react-markdown";
import { guides, articleUrl, sections } from "@/lib/guides";
type Params = { params: Promise<{ slug?: string[] }> };
async function lookup({ params }: Params) {
  const key = (await params).slug?.join("/") ?? "start";
  return guides.find((g) => g.id === key) ?? notFound();
}
export async function generateMetadata(props: Params) {
  const g = await lookup(props);
  return { title: g.title, description: g.description };
}
export default async function Guide(props: Params) {
  const g = await lookup(props),
    parts = sections(g),
    toc = parts.map((p) => ({ title: p.heading, url: "#" + p.id, depth: 2 }));
  return (
    <DocsPage toc={toc} className="guide-article">
      <DocsTitle>{g.title}</DocsTitle>
      <DocsDescription>{g.description}</DocsDescription>
      <div className="guide-actions">
        <MarkdownCopyButton markdownUrl={articleUrl(g)} />
        <a href={articleUrl(g)}>Markdown</a>
      </div>
      <DocsBody>
        {parts.map((part) => (
          <section key={part.id}>
            <h2 id={part.id}>{part.heading}</h2>
            <Markdown>{part.body}</Markdown>
          </section>
        ))}
      </DocsBody>
    </DocsPage>
  );
}
