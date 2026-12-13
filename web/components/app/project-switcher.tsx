"use client";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { Check, ChevronDown, LayoutGrid, Layers3, Plus, Rocket } from "lucide-react";
import Link from "next/link";
import { ProjectMark, type SwitcherProject } from "./shell";
import { available, roleLabel, sectionFor } from "@/lib/project-nav";
import { usePathname } from "next/navigation";

/** The menu never lists every project (W01): yours, a few others, then the directory. */
const YOURS = 8;
const OTHERS = 5;
const KIND: Record<string, string> = { team: "Team", company: "Company", community: "Community", blank: "Custom" };

/** "Community · Token": what a project is, for a row that has no role to show. */
export function projectKind(p: Pick<SwitcherProject, "template" | "dao" | "token">) {
  const kind = p.template === "community" && p.dao ? "DAO" : (KIND[p.template ?? ""] ?? "Project");
  return p.token ? kind + " · Token" : kind;
}

export function ProjectSwitcher({ projects, current, root }: { projects: SwitcherProject[]; current?: SwitcherProject; root: string }) {
  const path = usePathname();
  const section = current && sectionFor(path, current);
  const mine = projects.filter((p) => p.role);
  // The project you're looking at comes first among the others, so the menu always shows where you are.
  const others = projects.filter((p) => !p.role).sort((a, b) => Number(b.slug === current?.slug) - Number(a.slug === current?.slug));
  const row = (p: SwitcherProject) => {
    // Switching keeps you on the same place when the other project has it for you.
    const suffix = section && section.path && available(p, p.role).some((s) => s.key === section.key) ? "/" + section.path : "";
    return (
      <Menu.Item asChild key={p.slug}>
        <Link className="switch-row" href={root + "/" + p.slug + suffix} aria-current={p.slug === current?.slug ? "page" : undefined}>
          <ProjectMark {...p} size={32} />
          <span>
            {p.name}
            <small>{p.role ? roleLabel(p.role) : projectKind(p)}</small>
          </span>
          {p.slug === current?.slug && <Check size={16} />}
        </Link>
      </Menu.Item>
    );
  };
  return (
    <Menu.Root>
      <Menu.Trigger className="project-switch" aria-label={"Switch project · " + (current?.name ?? "Projects")}>
        {current ? <ProjectMark {...current} /> : <Layers3 size={18} />}
        <b>{current?.name ?? "Projects"}</b>
        <ChevronDown size={15} />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content className="float-menu switch-list" align="start" sideOffset={12} collisionPadding={10}>
          {mine.length > 0 && <Menu.Label className="switch-label">Your projects</Menu.Label>}
          {mine.slice(0, YOURS).map(row)}
          {mine.length > YOURS && (
            <Menu.Item asChild>
              <Link className="switch-more" href={root + "/home"}>
                All {mine.length} of your projects
              </Link>
            </Menu.Item>
          )}
          {others.length > 0 && <Menu.Label className="switch-label">Explore</Menu.Label>}
          {others.slice(0, OTHERS).map(row)}
          <Menu.Separator />
          <Menu.Item asChild>
            <Link href={root + "/projects"}>
              <LayoutGrid size={16} />
              <span>
                Browse all projects
                <small>{projects.length === 1 ? "1 project" : projects.length + " projects"} on this network</small>
              </span>
            </Link>
          </Menu.Item>
          <Menu.Item asChild>
            <Link href={root + "/new"}>
              <Plus size={16} /> Start a project
            </Link>
          </Menu.Item>
          <Menu.Item asChild>
            <Link href={root + "/explore/launch"}>
              <Rocket size={16} /> Launch a token
            </Link>
          </Menu.Item>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}
