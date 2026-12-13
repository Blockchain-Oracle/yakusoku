"use client";
import { startTransition, useActionState, useState } from "react";
import Link from "next/link";
import { updateProfile } from "./update";
import { Logo } from "../../settings/logo";
import { Select } from "@/components/app/select";

type Brand = { name: string; description: string; links: Record<string, string> };
type Props = {
  network: string;
  slug: string;
  name: string;
  label: string;
  brand: Brand | null;
  hasLogo: boolean;
  closed: boolean;
  archived: boolean;
  source: string;
  choices: { slug: string; name: string }[];
};

export function AccountForm({ network, slug, name, label, brand, hasLogo, closed, archived, source, choices }: Props) {
  const [root, setRoot] = useState(source);
  const [result, save, pending] = useActionState(updateProfile.bind(null, network, slug), "");
  const [edited, setEdited] = useState(false);
  const field =
    "block mt-2 w-full min-w-0 rounded-xl border border-hairline bg-transparent px-3 py-2.5 text-base text-ink focus:border-blue";
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        setEdited(false);
        startTransition(() => save(data));
      }}
      onChange={() => setEdited(true)}
      className="stack"
    >
      <section className="panel grid gap-5">
        <h2>This account</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <label>
            Account name
            <input name="name" className={field} maxLength={60} required defaultValue={name} />
          </label>
          <label>
            Label
            <input name="label" className={field} maxLength={40} defaultValue={label} placeholder="e.g. Operations" />
          </label>
        </div>
        {choices.length > 0 && (
          <label>
            Project profile
            <Select
              className="mt-2"
              variant="field"
              name="root"
              value={root}
              onChange={(v) => {
                setRoot(v);
                setEdited(true);
              }}
              options={[
                { value: slug, label: "Use this account’s profile" },
                ...choices.map((c) => ({ value: c.slug, label: c.name + " · /" + c.slug })),
              ]}
            />
          </label>
        )}
        <p className="text-sm text-ink-2">Your address, rules, history and links stay the same.</p>
        {closed && (
          <label>
            <input type="checkbox" name="archive" defaultChecked={archived} /> Archive this closed account. Its proof stays public.
            Restore it in Settings.
          </label>
        )}
      </section>
      {root === slug ? (
        <section className="panel grid gap-5">
          <div>
            <h2>Public project profile</h2>
            <p className="text-sm text-ink-2">Shared on the proof pages for all accounts in this project.</p>
          </div>
          {source === slug && <Logo network={network} slug={slug} name={name} exists={hasLogo} />}
          <label>
            Project name
            <input name="project" className={field} maxLength={60} defaultValue={brand?.name ?? name} />
          </label>
          <label>
            Description
            <textarea className={field} name="description" rows={3} maxLength={320} defaultValue={brand?.description} />
          </label>
          <div className="grid gap-4 sm:grid-cols-2">
            {["Website", "X", "Discord", "Telegram", "GitHub"].map((k) => (
              <label key={k}>
                {k}
                <input
                  name={k}
                  type="url"
                  maxLength={350}
                  placeholder="https://"
                  className={field}
                  defaultValue={brand?.links[k] ?? ""}
                />
              </label>
            ))}
          </div>
        </section>
      ) : (
        <section className="panel">
          This account will share the name, logo, description and links of{" "}
          <Link className="text-blue" href={"/" + network + "/" + root + "/proof"}>
            {choices.find((c) => c.slug === root)?.name}
          </Link>
          . Both accounts will appear together on Home and Proof.
        </section>
      )}
      <div className="flex flex-wrap items-center gap-4">
        <button className="pill primary" disabled={pending}>
          {pending ? "Saving…" : "Save changes"}
        </button>
        {!edited && result && (
          <span role="status" className={result === "Saved" ? "text-kept-text" : "text-refused-text"}>
            {result}
          </span>
        )}
        <Link className="back-link" href={"/" + network + "/" + slug + "/proof"}>
          View public proof ↗
        </Link>
      </div>
    </form>
  );
}
