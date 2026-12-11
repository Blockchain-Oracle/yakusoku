import { ProjectMark } from "@/components/app/shell";
import { Chip } from "@/components/yk/bits";
import type { ProjectContext } from "@/lib/server/project";

/** The compact head of every tab but Overview: whose account, and this tab's sentence. */
export function TabHead({ ctx, title, line, action }: { ctx: Exclude<ProjectContext, { kind: "missing" }>; title: string; line?: string; action?: React.ReactNode }) {
  return (
    <header className="mx-auto w-full max-w-[1264px] px-4 pt-8 sm:px-8 md:pt-12">
      <div className="flex items-center gap-2.5 text-[13px] text-ink-2">
        <ProjectMark name={ctx.row.name} color={ctx.row.color} size={18} />
        {ctx.row.name}
        {ctx.role && <Chip className="h-[18px] px-1.5 text-[10px]">{ctx.role}</Chip>}
      </div>
      <div className="mt-3 flex flex-wrap items-end justify-between gap-4">
        <h1 className="t-display-sm max-w-[22em] text-balance">
          {title} {line && <span className="text-ink-2">{line}</span>}
        </h1>
        {action}
      </div>
    </header>
  );
}
