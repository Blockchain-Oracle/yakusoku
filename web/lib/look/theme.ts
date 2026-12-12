"use client";

// Light by default. The wallet owner can explicitly choose dark in the footer.

import { useSyncExternalStore } from "react";
import { PRODUCT_LOOK, type Mode, type Tuner } from "./palette";

export type LookState = Tuner & { mode: Mode };

const listeners = new Set<() => void>();
let observer: MutationObserver | null = null;

function mode(): Mode {
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

let snapshot: LookState | null = null;
/** The colour of the account whose page is open (a palette id or #hex), for the grain. */
let pageProject: string | null = null;
function get(): LookState {
  const m = mode();
  const project = pageProject ?? PRODUCT_LOOK.project;
  if (!snapshot || snapshot.mode !== m || snapshot.project !== project) snapshot = { ...PRODUCT_LOOK, project, mode: m };
  return snapshot;
}
const SERVER: LookState = { ...PRODUCT_LOOK, mode: "light" };

/** An account's page sets its colour while it is open; null puts the default back. */
export function setPageProject(color: string | null) {
  if (pageProject === color) return;
  pageProject = color;
  listeners.forEach((f) => f());
}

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
