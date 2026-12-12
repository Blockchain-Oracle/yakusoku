"use server";
import { and, eq, inArray, or } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/db";
import { projects } from "@/lib/db/schema";
import { invalidate, loadProject, projectRow, roleOf } from "@/lib/server/accounts";
import { viewer } from "@/lib/server/auth";
import { isNetwork } from "@/lib/networks";

const socials: Record<string, string[]> = {
  Website: [],
  X: ["x.com", "twitter.com"],
  Discord: ["discord.gg", "discord.com"],
  Telegram: ["t.me", "telegram.me"],
  GitHub: ["github.com"],
};

export async function updateProfile(network: string, slug: string, _previous: string, form: FormData) {
  const v = await viewer();
  if (!isNetwork(network) || v?.network !== network || typeof slug !== "string") return "Sign in on this network.";
  const read = (key: string) => String(form.get(key) ?? "").trim();
  const name = read("name"),
    accountLabel = read("label"),
    root = read("root") || slug;
  const isRoot = root === slug,
    archived = read("archive") === "on";
  const valid = (s: string, len: number) => s.length <= len && !/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/u.test(s);
  if (!name || !valid(name, 60) || !valid(accountLabel, 40) || !valid(root, 100))
    return "Use an account name of up to 60 characters and a label of up to 40.";
  const brand = { name: read("project") || name, description: read("description"), links: {} as Record<string, string> };
  if (isRoot) {
    if (!valid(brand.name, 60) || !valid(brand.description, 320))
      return "Use up to 60 characters for the project and 320 for its description.";
    for (const [key, domains] of Object.entries(socials)) {
      const value = read(key);
      if (!value) continue;
      try {
        const url = new URL(value);
        if (
          !valid(value, 350) ||
          url.protocol !== "https:" ||
          url.username ||
          url.password ||
          url.port ||
          (domains.length && !domains.includes(url.hostname.replace(/^www\./, "")))
        )
          throw Error();
        brand.links[key] = url.href;
      } catch {
        return "Check the HTTPS link for " + key + ".";
      }
    }
  }
  const row = await projectRow(network, slug);
  if (!row || row.state !== "open") return "Couldn’t find this account.";
  const { view } = await loadProject(row, { fresh: true });
  if (roleOf(view, v.keyHash) !== "signer") return "Connect a current account signer.";
  if (archived && !view.closed) return "Only closed accounts can be archived.";
  if (!isRoot && root !== row.brandOf) {
    const parent = await projectRow(network, root);
    if (
      !parent ||
      parent.brandOf ||
      parent.archived ||
      parent.state !== "open" ||
      roleOf((await loadProject(parent, { fresh: true })).view, v.keyHash) !== "signer"
    )
      return "Connect a current signer for both accounts.";
  }
  const { db } = await getDb();
  const result = await db.transaction(async (tx) => {
    // Lock the two ends in the same order so concurrent edits cannot create cycles.
    const rows = await tx
      .select()
      .from(projects)
      .where(and(eq(projects.network, network), or(inArray(projects.slug, [root, slug]), eq(projects.brandOf, slug))))
      .orderBy(projects.slug)
      .for("update");
    const current = rows.find((x) => x.slug === slug),
      parent = rows.find((x) => x.slug === root);
    if (!current || current.brandOf !== row.brandOf || (!isRoot && (!parent || parent.brandOf)))
      return "The project changed. Reload your settings.";
    if (!isRoot && rows.some((r) => r.brandOf === slug)) return "Detach the other accounts in this project first.";
    await tx
      .update(projects)
      .set({ name, accountLabel: accountLabel || null, brandOf: isRoot ? null : root, ...(isRoot ? { brand } : {}), archived })
      .where(and(eq(projects.network, network), eq(projects.slug, slug)));
    return "";
  });
  if (result) return result;
  invalidate(network, slug);
  revalidatePath("/" + network, "layout");
  return "Saved";
}
