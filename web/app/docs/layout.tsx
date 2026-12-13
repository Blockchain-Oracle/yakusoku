import type { Root } from "fumadocs-core/page-tree";
import { RootProvider } from "fumadocs-ui/provider/next";
import { DocsLayout } from "fumadocs-ui/layouts/docs";
import { ThemeToggle } from "@/components/theme-toggle";
import { guides, href } from "@/lib/guides";
import "./docs.css";
const tree: Root = { name: "Yakusoku", children: [] };
let last = "";
for (const guide of guides) {
  if (last !== guide.group) {
    last = guide.group;
    tree.children.push({ type: "separator", name: last });
  }
  tree.children.push({ type: "page", name: guide.title, url: href(guide) });
}
export default function GuideLayout({ children }: { children: React.ReactNode }) {
  return (
    <RootProvider theme={{ enabled: false }}>
      <DocsLayout
        tree={tree}
        nav={{
          title: (
            <span className="guide-wordmark">
              <img alt="" width="26" height="26" src="/icon.svg" />
              Yakusoku
            </span>
          ),
          url: "/docs",
        }}
        themeSwitch={{ enabled: false }}
        sidebar={{
          footer: (
            <div className="guide-foot">
              <ThemeToggle />
              <a href="/preprod/home">Open app ↗</a>
              <a href="/demo">Demo</a>
              <a href="/llms.txt">Index</a>
            </div>
          ),
        }}
      >
        {children}
      </DocsLayout>
    </RootProvider>
  );
}
