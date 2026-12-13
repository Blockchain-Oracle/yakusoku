"use client";

// Step 1 of the agents setup (walk W12): name the agent and give it a wallet of its own.
import { useState } from "react";
import { Select } from "@/components/app/select";

export function NewAgentForm({ action }: { action: (form: FormData) => void | Promise<void> }) {
  const [mode, setMode] = useState("hosted");
  return (
    <form action={action} className="campaign-form agent-form">
      <label>
        Name
        <input required maxLength={45} name="name" placeholder="Operations assistant" />
      </label>
      <label>
        Wallet
        <Select
          name="mode"
          variant="field"
          label="Wallet"
          value={mode}
          onChange={setMode}
          options={[
            { value: "hosted", label: "New test wallet, kept by Yakusoku", hint: "Can read, propose and pay from an allowance card" },
            { value: "own", label: "A wallet you already have", hint: "Can read and propose only" },
          ]}
        />
      </label>
      {mode === "own" && (
        <label>
          Its address
          <input required name="address" placeholder="addr_test…" />
        </label>
      )}
      <div>
        <button className="pill primary" name="action" value="create">
          Create agent
        </button>
      </div>
    </form>
  );
}
