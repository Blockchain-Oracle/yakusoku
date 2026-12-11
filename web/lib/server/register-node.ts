// The Node half of instrumentation.ts, kept apart so the Edge build never sees Node-only APIs.
import { boot } from "./boot";

export function registerNode(): void {
  void boot();
}
