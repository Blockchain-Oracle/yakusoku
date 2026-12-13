import type { Metadata } from "next";

import "./globals.css";
import "./front.css";
import "./product.css";
import "./workspace.css";
import "./rewards.css";
import "./discovery.css";
import "./project.css";
import "./payroll.css";
import "./w-trade.css";
import "./w-rewards.css";
import "./w-try.css";
import "./w-controls.css";
import "./w-nav.css";
import "./w-create.css";
import "./w-agents.css";
import { ThemeSync } from "@/components/theme-sync";
export async function generateMetadata(): Promise<Metadata> {
  return {
    title: { default: "Yakusoku", template: "%s · Yakusoku" },
    description: "One shared account for a Cardano team, DAO or token project, where every way money leaves it runs under rules the signers set and cannot break, with public proof for everyone else.",
    robots: process.env.NOINDEX === "1" ? { index: false, follow: false } : undefined,
  };
}

// Before first paint: a stored choice, else light, so a page never flashes the wrong theme.
const themeScript = `(function(){try{var d=document.documentElement;var t=localStorage.getItem('yk-theme');if(t==='dark'){d.classList.add('dark')}}catch(e){}})();`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className="h-full antialiased"
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="relative min-h-full">
        <ThemeSync />
        <div className="relative z-[1] flex min-h-dvh flex-col">{children}</div>
      </body>
    </html>
  );
}
