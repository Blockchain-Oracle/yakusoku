import type { Metadata } from "next";
import { Doto, Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { Backdrop } from "@/components/backdrop";
import { ThemeSync } from "@/components/theme-sync";
import { PRODUCT_LOOK, tunerCss } from "@/lib/look/palette";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });
const doto = Doto({ variable: "--font-doto", subsets: ["latin"], weight: ["700", "900"] });

export async function generateMetadata(): Promise<Metadata> {
  return {
    title: { default: "Yakusoku", template: "%s · Yakusoku" },
    description: "One shared account for a Cardano team, DAO or token project, where every way money leaves it runs under rules the signers set and cannot break, with public proof for everyone else.",
    robots: process.env.NOINDEX === "1" ? { index: false, follow: false } : undefined,
  };
}

// Before first paint: a stored choice, else the system setting, so a page never flashes the wrong theme.
const themeScript = `(function(){try{var d=document.documentElement;var t=localStorage.getItem('yk-theme')||(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light');if(t==='dark'){d.classList.add('dark')}}catch(e){}})();`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable} ${doto.variable} has-bg h-full antialiased`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
        {/* The approved look's colours (DESIGN.md front matter), from the same source as the preview. */}
        <style id="yk-look" dangerouslySetInnerHTML={{ __html: tunerCss(PRODUCT_LOOK) }} />
      </head>
      <body className="relative min-h-full">
        <ThemeSync />
        <Backdrop />
        <div className="relative z-[1] flex min-h-dvh flex-col">{children}</div>
      </body>
    </html>
  );
}
