import type { ProjectContext } from "@/lib/server/project";

export function TabHead({
  title,
  line,
  action,
  shellTitled = false,
}: {
  ctx: Exclude<ProjectContext, { kind: "missing" }>;
  title: string;
  line?: string;
  action?: React.ReactNode;
  /** The project shell above already shows this area's title (Governance, Activity): don't print it twice. */
  shellTitled?: boolean;
}) {
  return (
    <header className={"desk desk-row tool-heading" + (shellTitled ? " tool-heading-bare" : "")} aria-label={shellTitled ? title.replace(/\.$/, "") : undefined}>
      <div>
        {!shellTitled && <h1>{title.replace(/\.$/, "")}</h1>}
        {line && <p>{line}</p>}
      </div>
      {action}
    </header>
  );
}
