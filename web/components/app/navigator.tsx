"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { Command } from "cmdk";
import { ArrowUpRight, Search, X, CornerDownLeft } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { sections, placePath } from "@/lib/product-nav";
import { useWallet } from "./wallet";
import type { SwitcherProject } from "./shell";
import { Art } from "./art";
import { areasFor } from "./workspace";
import { isMember, roleLabel } from "@/lib/project-nav";

export function Navigator({ projects, current }: { projects: SwitcherProject[]; current?: string }) {
  const { network } = useWallet(),
    router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  function toggle(value: boolean) {
    setOpen(value);
    setQuery("");
  }
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        toggle(true);
      }
    }
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  }, []);
  const base = "/" + network;
  const destinations = [
    ...sections.map((p) => ({ href: placePath(network, p.key), label: p.name, detail: p.description, art: p.art })),
    { href: base + "/projects", label: "All projects", detail: "Every project on this network, its treasury, token and votes", art: "safe" },
    { href: base + "/new", label: "New project", detail: "Open a treasury and choose who approves payments", art: "safe" },
    { href: base+"/explore/rewards#memberships",label:"Membership seasons",detail:"Refundable deposits, rewards and vouchers",art:"medal" },
    { href: base + "/home#drafts", label: "Project drafts", detail: "Resume a project you started", art: "proof" },
    { href: base + "/map", label: "Product map", detail: "Find project tools, rewards and public records", art: "proof" },
    { href: base + "/settings", label: "Settings", detail: "Profile and preferences", art: "wallet" },
  ];
  const local = projects.find((p) => p.slug === current);
  const actions = projects
    .filter((p) => p.slug === current || (query.trim() && p.role))
    .flatMap((p) =>
      areasFor({ dao: p.dao, member: isMember(p.role) }).map(([key, label, info, art]) => ({
        href: base + "/" + p.slug + "/" + key,
        label,
        detail: p.name + " · " + info,
        art,
      })),
    );
  const entry = (p: SwitcherProject) => ({ href: base + "/" + p.slug, label: p.name, detail: p.role ? roleLabel(p.role) : "Public project", art: "safe" });
  // Before you type, only your own projects (and the one you're in): typing searches every project.
  const shortlist = projects.filter((p) => p.role || p.slug === current);
  function results(entries: typeof destinations) {
    return entries.map((e) => (
      <Command.Item
        key={e.href}
        value={e.label + " " + e.href}
        keywords={[e.detail]}
        onSelect={() => {
          toggle(false);
          router.push(e.href);
        }}
      >
        <Art name={e.art} />
        <span>
          {e.label}
          <small>{e.detail}</small>
        </span>
        <ArrowUpRight size={16} />
      </Command.Item>
    ));
  }
  return (
    <Dialog.Root open={open} onOpenChange={toggle}>
      <Dialog.Trigger className="tool-button" aria-label="Search projects and actions" title="Search (⌘ K)">
        <Search size={18} />
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="focus-shade" />
        <Dialog.Content aria-describedby={undefined} className="focus-box command-box">
          <Dialog.Title className="sr-only">Search projects and actions</Dialog.Title>
          <Command label="Search projects and actions" loop>
            <div className="command-input">
              <Search size={20} />
              <Command.Input autoFocus placeholder="Find a project, payment or tool" value={query} onValueChange={setQuery} />
              <Dialog.Close className="tool-button" aria-label="Close search">
                <X size={17} />
              </Dialog.Close>
            </div>
            <Command.List>
              <Command.Empty>
                No matches on {network}. <button onClick={() => setQuery("")}>Clear search</button>
              </Command.Empty>
              {query.trim().length>=2&&<Command.Group heading="Explorer">
                {results([{label:"Search for "+query.trim(),detail:"Projects, tokens, policies, proposals, addresses and transactions",href:base+"/explore/proof?receipt="+encodeURIComponent(query.trim()),art:"proof"}])}
              </Command.Group>}
              {!!query.trim() && !!projects.length && (
                <Command.Group heading="Projects">{results(projects.map(entry))}</Command.Group>
              )}
              {actions.length > 0 && (
                <Command.Group heading={local && !query ? local.name : "Project actions"}>{results(actions)}</Command.Group>
              )}
              <Command.Group heading="Go to">{results(destinations)}</Command.Group>

              {!query.trim() && !!shortlist.length && (
                <Command.Group heading={shortlist.some((p) => p.role) ? "Your projects" : "Projects"}>{results(shortlist.map(entry))}</Command.Group>
              )}
            </Command.List>
            <div className="command-help">
              ↑ ↓ Move <CornerDownLeft size={13} /> Open <span>Esc to close</span>
            </div>
          </Command>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
