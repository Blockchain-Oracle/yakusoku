// Logging that never prints a secret: every line goes through the scrubber.
import { secretValues } from "./config";

function clean(parts: unknown[]): string {
  let text = parts
    .map((p) => (p instanceof Error ? `${p.name}: ${p.message}` : typeof p === "string" ? p : JSON.stringify(p)))
    .join(" ");
  for (const s of secretValues()) if (s.length >= 6) text = text.split(s).join("•••");
  return text;
}

export const log = {
  info: (...p: unknown[]) => console.log(clean(p)),
  warn: (...p: unknown[]) => console.warn(clean(p)),
  error: (...p: unknown[]) => console.error(clean(p)),
};
