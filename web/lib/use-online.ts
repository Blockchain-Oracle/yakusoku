"use client";

import { useSyncExternalStore } from "react";

const subscribe = (on: () => void) => {
  window.addEventListener("online", on);
  window.addEventListener("offline", on);
  return () => {
    window.removeEventListener("online", on);
    window.removeEventListener("offline", on);
  };
};

/** Whether the browser has a connection. True on the server and during hydration. */
export const useOnline = () => useSyncExternalStore(subscribe, () => navigator.onLine, () => true);
