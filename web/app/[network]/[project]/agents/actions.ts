"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { byAgent, createAgent, disconnect } from "@/lib/server/agents";
import { projectContext } from "@/lib/server/project";
import { isNetwork } from "@/lib/networks";
export async function editAgent(n: string, slug: string, form: FormData) {
  const ctx = await projectContext(n, slug);
  if (!isNetwork(n) || ctx.kind !== "open" || ctx.role !== "signer" || !ctx.viewer || n === "mainnet")
    throw Error("Only project signers manage test agents.");
  const value = (k: string) => String(form.get(k) ?? "").trim();
  const path = "/" + n + "/" + slug + "/agents";
  let query = "";
  try {
    const action = value("action");
    if (action === "create") {
      if (value("mode") === "own" && !value("address")) throw Error("Add a separate wallet address.");
      const id = await createAgent(n, slug, ctx.viewer.keyHash, value("name"), value("mode") === "own" ? value("address") : undefined);
      query = "#" + id;
    } else {
      const a = await byAgent(value("id"));
      if (!a || a.network !== n || a.project !== slug) throw Error("Select an active agent on this project.");
      if (action === "remove") await disconnect(a);
      else if (action === "revoke" && value("client")) await disconnect(a, value("client"));
      else throw Error("Select a connection.");
    }
  } catch (e) {
    query =
      "?error=" +
      encodeURIComponent(
        e instanceof Error && /^(Use |Only |A signer |Enter |Add |That wallet|Select )/.test(e.message)
          ? e.message
          : "Couldn’t update the agent. Check the project and try again.",
      );
  }
  revalidatePath(path);
  redirect(path + query);
}
