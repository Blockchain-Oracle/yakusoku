"use client";

import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

/**
 * The page's origin, for links people copy. Empty on the server and during hydration, then the
 * real origin, so the server's HTML and the first client render match.
 */
export const useOrigin = () => useSyncExternalStore(subscribe, () => window.location.origin, () => "");
