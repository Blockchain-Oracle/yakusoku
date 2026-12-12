import Link from "next/link";
import type { ProjectRow } from "@/lib/server/accounts";
import { identity } from "@/lib/server/identity";
import { ProjectMark } from "@/components/app/shell";

export async function Identity({ row }: { row: ProjectRow }) {
  const profile = await identity(row);
  const links = Object.entries(profile.links);
  return (
    <header className="mb-6 flex items-start gap-3">
      <ProjectMark name={profile.name} slug={profile.root} logo={profile.logo} color={row.color} size={40} />
      <div className="min-w-0 text-sm [overflow-wrap:anywhere]">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <strong className="text-base font-medium">{profile.name}</strong>
          {row.name !== profile.name && <span>{row.name}</span>}
          {row.accountLabel && <span className="text-ink-2">· {row.accountLabel}</span>}
        </div>
        {profile.description && <p className="mt-1 text-ink-2">{profile.description}</p>}
        {!!links.length && (
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2">
            {links.map(([k, url]) => (
              <a key={k} className="text-blue hover:underline" href={url} rel="noreferrer nofollow ugc" title={url} target="_blank">
                {k} ↗
              </a>
            ))}
          </div>
        )}
        {profile.group.length > 1 && (
          <nav aria-label="Project accounts" className="mt-4 flex flex-wrap gap-3">
            {profile.group.map((a) => (
              <Link
                className={a.slug === row.slug ? "font-medium underline" : "text-blue"}
                key={a.slug}
                href={"/" + row.network + "/" + a.slug + "/proof"}
              >
                {a.label || a.name}
              </Link>
            ))}
          </nav>
        )}
      </div>
    </header>
  );
}
