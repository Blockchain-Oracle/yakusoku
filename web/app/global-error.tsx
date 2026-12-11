"use client";

// The root layout itself broke: this page replaces it, so it brings its own document and theme.
import "./globals.css";
import { ErrorView } from "@/components/error-view";

const themeScript = `(function(){try{var t=localStorage.getItem('yk-theme')||(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light');if(t==='dark'){document.documentElement.classList.add('dark')}}catch(e){}})();`;

export default function GlobalError(props: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en" suppressHydrationWarning className="h-full antialiased">
      <head>
        <title>Yakusoku</title>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="flex min-h-full flex-col bg-paper text-ink">
        <ErrorView {...props} />
      </body>
    </html>
  );
}
