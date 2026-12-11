"use client";

import { Moon, Sun } from "lucide-react";
import { setTheme, useTuner } from "@/lib/look/theme";

export function ThemeToggle() {
  const t = useTuner();
  return (
    <button
      type="button"
      onClick={() => setTheme(t.mode === "dark" ? "light" : "dark")}
      className="grid size-9 place-items-center rounded-md text-ink-2 transition-colors duration-200 hover:bg-sunken hover:text-ink"
      aria-label={t.mode === "dark" ? "Switch to light" : "Switch to dark"}
    >
      <Sun className="hidden size-[17px] dark:block" strokeWidth={1.6} />
      <Moon className="size-[17px] dark:hidden" strokeWidth={1.6} />
    </button>
  );
}
