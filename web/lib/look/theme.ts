"use client";

// The approved look (DESIGN.md, 11 Dec): Paper and Ink, Cardano blue, Glacier teal, grain at the top.
// Light or dark follows the system setting unless the person picks one (stored as "yk-theme").

import { useSyncExternalStore } from "react";
import { DEFAULT_TUNER, type Mode, type Tuner } from "./palette";

export type LookState = Tuner & { mode: Mode };

const listeners = new Set<() => void>();
let observer: MutationObserver | null = null;

function mode(): Mode {
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

let snapshot: LookState | null = null;
function get(): LookState {
  const m = mode();
  if (!snapshot || snapshot.mode !== m) snapshot = { ...DEFAULT_TUNER, mode: m };
  return snapshot;
}
const SERVER: LookState = { ...DEFAULT_TUNER, mode: "light" };

function subscribe(l: () => void) {
  listeners.add(l);
  if (!observer) {
    observer = new MutationObserver(() => listeners.forEach((f) => f()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  }
  return () => {
    listeners.delete(l);
  };
}

/** Same name and shape as the preview's hook, so components move over unchanged. */
export function useTuner(): LookState {
  return useSyncExternalStore(subscribe, get, () => SERVER);
}

export function setTheme(m: Mode) {
  document.documentElement.classList.toggle("dark", m === "dark");
  try {
    localStorage.setItem("yk-theme", m);
  } catch {}
}
