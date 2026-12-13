import { notFound } from "next/navigation";
import { DocsPage, DocsTitle, DocsDescription, DocsBody, MarkdownCopyButton } from "fumadocs-ui/layouts/docs/page";
import Markdown from "react-markdown";
import { ArrowUpRight, Play } from "lucide-react";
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
        {g.id === "start" && (
          <a className="guide-demo" href="/demo"><Play size={14} />Watch demo</a>
        )}
        <MarkdownCopyButton markdownUrl={articleUrl(g)} />
        <a href={articleUrl(g)}>Markdown</a>
      </div>
      {g.id === "start" && (
        <nav className="guide-roles" aria-label="Choose a task">
          <a href="#run-a-project"><img src="/art/safe.webp" alt="" />Run a project<ArrowUpRight size={17} /></a>
          <a href="#take-part"><img src="/art/wallet.webp" alt="" />Take part<ArrowUpRight size={17} /></a>
        </nav>
      )}
      <DocsBody>
        {parts.map((part) => (
          <section key={part.id}>
            <h2 id={part.id}>{part.heading}</h2>
            <Markdown components={{
              img: ({ src, alt }) => src === "/guides/system-light.png" ? (
                <span>
                  <img className="guide-light" src={src} alt={alt ?? ""} loading="lazy" />
                  <img className="guide-dark" src="/guides/system-dark.png" alt={alt ?? ""} loading="lazy" />
                </span>
              ) : <img src={src} alt={alt ?? ""} loading="lazy" />,
            }}>{part.body}</Markdown>
          </section>
        ))}
      </DocsBody>
    </DocsPage>
  );
}
