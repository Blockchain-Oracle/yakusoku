"use client";

import { Check } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { saveProfileAction } from "@/lib/actions";
import { EMAIL, EMAIL_HINT } from "@/lib/profile";
import { Btn, Problem, TextField } from "./form";

/** Profile (SHELL-02): the name people see beside your address, and an email for notifications. */
export function ProfileForm({ name, email, placeholder }: { name: string; email: string; placeholder: string }) {
  const router = useRouter();
  const [n, setN] = useState(name);
  const [e, setE] = useState(email);
  const [busy, setBusy] = useState(false);
  // What was last saved: "Saved" stays until either field changes again.
  const [saved, setSaved] = useState<{ n: string; e: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [emailTouched, setEmailTouched] = useState(false);
  const emailBad = e.trim() !== "" && !EMAIL.test(e.trim());
  const dirty = n !== name || e !== email;
  const showSaved = saved !== null && saved.n === n && saved.e === e;
  const save = async () => {
    setEmailTouched(true);
    if (emailBad) return;
    setBusy(true);
    setError(null);
    const r = await saveProfileAction({ name: n, notifyEmail: e });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    setSaved({ n, e });
    router.refresh();
  };
  return (
    <div className="space-y-4">
      <TextField label="Display name" value={n} onChange={setN} maxLength={40} placeholder={placeholder} hint="Shown beside your address where you sign; clear it to show your short address again. Accounts keep the label their signers gave you." />
      <TextField
        label="Email for notifications (optional)"
        value={e}
        onChange={setE}
        type="email"
        placeholder="name@example.com"
        onBlur={() => setEmailTouched(true)}
        error={emailTouched && emailBad ? EMAIL_HINT : null}
        hint="For “needs your signature” and “paid”. Sending switches on in a later release; until then emails show as previews."
      />
      {error && <Problem title="Not saved">{error}</Problem>}
      <div className="flex items-center gap-3">
        <Btn busy={busy} disabled={!dirty && !busy} onClick={save}>
          {busy ? "Saving…" : "Save"}
        </Btn>
        {showSaved && !busy && (
          <span role="status" className="flex items-center gap-1.5 text-[13.5px] text-kept-text">
            <Check className="size-4" /> Saved
          </span>
        )}
      </div>
    </div>
  );
}
