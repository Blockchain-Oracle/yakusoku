"use client";

// The MCP config a signer pastes into their assistant (walk W12). The values are the
// launcher's real arguments: mcp/launch.mjs <app origin> <agent ID> <read|propose|pay>.
import { useState } from "react";
import { CopyButton } from "@/components/app/copy-text";

type Level = "read" | "propose" | "pay";
const levels: { key: Level; label: string; line: string }[] = [
  { key: "read", label: "Read", line: "Reads who the project pays and its allowance. Moves nothing." },
  { key: "propose", label: "Propose", line: "Also proposes payments. Each one waits for your signers." },
  { key: "pay", label: "Pay", line: "Also pays named recipients from its allowance card, with no other signature." },
];
const shell = (s: string) => (/^[\w@%+=:,./-]+$/.test(s) ? s : "'" + s.replace(/'/g, "'\\''") + "'");

export function ConnectConfig({
  launcher,
  origin,
  agent,
  payNote,
}: {
  launcher: string;
  origin: string;
  /** The agent's ID; null before one exists (the setup's empty state). */
  agent: string | null;
  /** Why Pay isn't available yet; null when the agent can pay. */
  payNote: string | null;
}) {
  const [level, setLevel] = useState<Level>("propose");
  const args = [launcher, origin, agent ?? "AGENT_ID", level];
  const json = JSON.stringify({ mcpServers: { yakusoku: { command: "node", args } } }, null, 2);
  const cli = "claude mcp add yakusoku -- node " + args.map(shell).join(" ");
  const chosen = levels.find((l) => l.key === level)!;
  return (
    <div className="agent-config">
      <div className="agent-levels" role="group" aria-label="What the assistant may do">
        {levels.map((l) => (
          <button
            key={l.key}
            type="button"
            aria-pressed={l.key === level}
            disabled={l.key === "pay" && !!payNote}
            title={l.key === "pay" && payNote ? payNote : undefined}
            onClick={() => setLevel(l.key)}
          >
            {l.label}
          </button>
        ))}
      </div>
      <small className="agent-level-line">
        {chosen.line}
        {payNote && level !== "pay" ? " " + payNote : ""}
      </small>
      <div className="agent-code">
        <pre aria-label="MCP config">{json}</pre>
        <CopyButton text={json} what="MCP config" />
      </div>
      <small className="agent-level-line">Or, in Claude Code:</small>
      <div className="agent-code agent-cli">
        <pre aria-label="Claude Code command">{cli}</pre>
        <CopyButton text={cli} what="Claude Code command" />
      </div>
    </div>
  );
}
