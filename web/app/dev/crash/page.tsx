// A page that breaks on purpose, so the gallery can show the error page as people would meet it.
export const dynamic = "force-dynamic";

export default function Crash(): never {
  throw new Error("A sample failure from the component gallery.");
}
