"use client";

import { Check } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { saveProfileAction } from "@/lib/actions";
import { Btn, Problem, TextField } from "./form";

/** Profile (SHELL-02): the name people see beside your address, and an email for notifications. */
export function ProfileForm({ name, email, placeholder }: { name: string; email: string; placeholder: string }) {
  const router = useRouter();
  const [n, setN] = useState(name);
  const [e, setE] = useState(email);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirty = n !== name || e !== email;
  const save = async () => {
    setBusy(true);
    setError(null);
    const r = await saveProfileAction({ name: n, notifyEmail: e });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    setSaved(true);
    setTimeout(() => setSaved(false), 1800);
    router.refresh();
  };
  return (
    <div className="space-y-4">
      <TextField label="Display name" value={n} onChange={setN} maxLength={40} placeholder={placeholder} hint="Shown beside your address where you sign. Accounts keep the label their signers gave you." />
      <TextField
        label="Email for notifications (optional)"
        value={e}
        onChange={setE}
        type="email"
        placeholder="name@example.com"
        hint="For “needs your signature” and “paid”. Sending switches on in a later release; until then emails show as previews."
      />
      {error && <Problem title="Not saved">{error}</Problem>}
      <Btn busy={busy} disabled={!dirty} onClick={save}>
        {saved ? (
          <span className="flex items-center gap-1.5">
            <Check className="size-4" /> Saved
          </span>
        ) : (
          "Save"
        )}
      </Btn>
    </div>
  );
}
