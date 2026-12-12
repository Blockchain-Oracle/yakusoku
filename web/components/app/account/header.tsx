import type { ProjectContext } from "@/lib/server/project";

export function TabHead({
  title,
  line,
  action,
}: {
  ctx: Exclude<ProjectContext, { kind: "missing" }>;
  title: string;
  line?: string;
  action?: React.ReactNode;
}) {
  return (
    <header className="desk desk-row tool-heading">
      <div>
        <h1>{title.replace(/\.$/, "")}</h1>
        {line && <p>{line}</p>}
      </div>
      {action}
    </header>
  );
}
