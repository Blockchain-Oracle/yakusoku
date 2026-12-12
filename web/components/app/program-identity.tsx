// Who runs a program page (a schedule, a card, a proposal): the project's mark, its name and one line.
// DESIGN Layout: beside the page from 1024 px, the left column's first card; below it, a compact
// header above the title, so a phone reads whose page it is before anything else.

import { cn } from "@/lib/utils";
import { ProjectMark } from "./shell";

export function ProgramIdentity({ name, color, sub, compact, className }: { name: string; color?: string | null; sub: React.ReactNode; compact?: boolean; className?: string }) {
  if (compact)
    return (
      <div className={cn("flex min-w-0 items-center gap-2.5", className)}>
        <ProjectMark name={name} color={color} size={24} />
        {/* The name keeps its width (up to 60% of the row); the descriptor beside it gives way first. */}
        <span className="max-w-[60%] shrink-0 truncate text-[14px] text-ink">{name}</span>
        <span className="min-w-0 flex-1 truncate text-[13px] text-ink-2">{sub}</span>
      </div>
    );
  return (
    <div className={cn("flex items-center gap-3 rounded-[14px] bg-raised p-4", className)}>
      <ProjectMark name={name} color={color} size={40} />
      <div className="min-w-0">
        <div className="truncate text-[16px] text-ink">{name}</div>
        <div className="text-[13px] text-ink-2">{sub}</div>
      </div>
    </div>
  );
}
