"use client";

import { useLayoutEffect } from "react";

/**
 * The head script sets the theme before first paint, but it runs once. When React renders the root in
 * the browser instead of hydrating it (a 404 streamed late, a page that recovered from a hydration
 * error), the <html> class comes back from props and the theme is lost. This puts it back before
 * paint, and follows the system setting while the person hasn't picked one.
 */
export function ThemeSync() {
  useLayoutEffect(() => {
    const root = document.documentElement;
    const m = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      let stored: string | null = null;
      try {
        stored = localStorage.getItem("yk-theme");
      } catch {}
      root.classList.toggle("dark", (stored ?? (m.matches ? "dark" : "light")) === "dark");
    };
    apply();
    m.addEventListener("change", apply);
    return () => m.removeEventListener("change", apply);
  }, []);
  return null;
}
