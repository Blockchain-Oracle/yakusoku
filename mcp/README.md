# Yakusoku local MCP launcher

Requires Node 22 or later and a desktop browser. Use an MCP client that runs a local command over standard input and output. Start the Yakusoku app first. Keep the launcher and browser on the same machine. The hosted passphrase gate covers the HTTP endpoints, so use a local instance for development. The launcher never asks for the site passphrase or wallet recovery words.

1. On a test network, open a team or company account as a signer. In Agents create a separate identity and copy its agent ID.
2. For a payment grant, choose a hosted test wallet. Issue a card with specific project payees, a spending period and an end date. Finish the public notice and account funding steps. Set aside a separate ADA-only collateral output in the agent wallet for signing. Use only test funds.
3. Configure the client to run `node`. Give it the absolute path to `mcp/launch.mjs`, your app origin such as `http://127.0.0.1:4632`, the agent ID and one permission level as four separate arguments.
4. The launcher opens a browser to the app. Review the account, agent and permission level. If signing is needed, connect the signer wallet and refresh the request. Approval lasts one hour. A new process asks for fresh consent. Disconnect under Agents to stop a connection sooner.

| Permission | Calls |
| --- | --- |
| `read` | Read the project’s named payees and the agent’s card rules. Check a prior request with `status`. |
| `propose` | Also put a proposed payment in the signers’ review queue. |
| `pay` | Also pay a named recipient from one approved, funded card. Fees count toward the period limit. |

Use decimal ADA strings and the full address from `read` for `recipient`. Supply a unique `request_id` of 8 to 80 letters, digits, hyphens, dots or underscores. Proposals require a reason. Reuse the same ID for every retry of one intent. If a call times out, check its status and the transaction hash before acting. A submitted transaction still needs confirmation.

The registered local launcher uses an authorization code with PKCE, a loopback callback, and an in-memory grant for the app’s MCP resource. The application stores grant hashes. A hosted wallet is encrypted separately using the app's persisted encryption material. A self-managed address supports reads and proposals. This build does not sign payments with a self-managed wallet or enable mainnet agents. Revoking a client does not revoke the on-chain card. A project signer can revoke that from Cards.
