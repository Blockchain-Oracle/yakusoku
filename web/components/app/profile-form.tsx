"use client";

import { Check } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { saveProfileAction } from "@/lib/actions";
import { EMAIL, EMAIL_HINT } from "@/lib/profile";
import { Btn, Problem, TextField } from "./form";

/** Profile (SHELL-02): the name people see beside your address, and an email for notifications. */
export function ProfileForm({ name, email, placeholder, emailFrom }: { name: string; email: string; placeholder: string; emailFrom: string | null }) {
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
    const r = await saveProfileAction({ name: n, notifyEmail: e }).catch(() => ({
      ok: false as const,
      error: "Connection interrupted. Check your profile before retrying.",
    }));
    setBusy(false);
    if (!r.ok) return setError(r.error);
    setSaved({ n, e });
    router.refresh();
  };
  return (
    <div className="space-y-4">
      <TextField
        label="Display name"
        value={n}
        onChange={setN}
        maxLength={40}
        placeholder={placeholder}
        hint="This appears beside your address when you sign. Leave it blank to use your short address. Existing account labels stay the same."
      />
      <TextField
        label="Email for notifications (optional)"
        value={e}
        onChange={setE}
        type="email"
        placeholder="name@example.com"
        onBlur={() => setEmailTouched(true)}
        error={emailTouched && emailBad ? EMAIL_HINT : null}
        hint={
          emailFrom
            ? `Everything in your bell also arrives here, from ${emailFrom}. Clear it to stop.`
            : "You can save an email address now. Payment and approval alerts are currently available in the app only."
        }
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
