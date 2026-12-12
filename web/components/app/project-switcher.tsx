"use client";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { Check, ChevronDown, Layers3, Plus } from "lucide-react";
import Link from "next/link";
import { ProjectMark, type SwitcherProject } from "./shell";
import { available, sectionFor } from "@/lib/project-nav";
import { usePathname } from "next/navigation";

export function ProjectSwitcher({ projects, current, root }: { projects: SwitcherProject[]; current?: SwitcherProject; root: string }) {
  const path = usePathname();
  const section = current && sectionFor(path, current);
  const mine = projects.filter((p) => p.role);
  const others = projects.filter((p) => !p.role);
  return (
    <Menu.Root>
      <Menu.Trigger className="project-switch" aria-label={"Switch project · " + (current?.name ?? "All projects")}>
        {current ? <ProjectMark {...current} /> : <Layers3 size={18} />}
        <b>{current?.name ?? "Projects"}</b>
        <ChevronDown size={15} />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content className="float-menu switch-list" align="start" sideOffset={12} collisionPadding={10}>
          {[
            [mine, "Your projects"],
            [others, "Public projects"],
          ].map(([group, heading]) => {
            const rows = group as SwitcherProject[];
            return rows.length ? (
              <Menu.Group key={String(heading)}>
                <Menu.Label>{String(heading)}</Menu.Label>
                {rows.map((p) => {
                  const suffix = section && section.path && available(p).includes(section) ? "/" + section.path : "";
                  return (
                    <Menu.Item asChild key={p.slug}>
                      <Link href={root + "/" + p.slug + suffix}>
                        <ProjectMark {...p} size={32} />
                        <span>
                          {p.name}
                          <small>{p.role ?? "Public view"}</small>
                        </span>
                        {p.slug === current?.slug && <Check size={16} />}
                      </Link>
                    </Menu.Item>
                  );
                })}
              </Menu.Group>
            ) : null;
          })}
          <Menu.Separator />
          <Menu.Item asChild>
            <Link href={root + "/home"}>
              <Layers3 size={16} /> All accounts
            </Link>
          </Menu.Item>
          <Menu.Item asChild>
            <Link href={root + "/new"}>
              <Plus size={16} /> New account
            </Link>
          </Menu.Item>
          <Menu.Item asChild>
            <Link href={root + "/explore/launch"}>Launch a token</Link>
          </Menu.Item>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}
