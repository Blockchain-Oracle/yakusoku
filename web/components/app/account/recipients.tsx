"use client";

import { useState } from "react";
import { Plus, Trash2, ArrowRight } from "lucide-react";
import { blankDraft, type DraftPerson, type DraftPayee } from "@/lib/draft";
import { decodeAddress } from "@/lib/address";
import { addressCode, compareAddressCode } from "@/lib/address-check";
import { recipientIssues } from "@/lib/recipients";
import { duration } from "@/lib/format";
import type { AccountView } from "@/lib/server/accounts";
import { proposeRecipientsAction } from "@/lib/actions";
import { PeopleImport } from "../create/people-import";
import { AddressCheck } from "../address-check";
import { Btn, TextField, TextArea } from "../form";
import { SignersPick, TroubleNote, useDraftItem } from "../chain-action";

export function Recipients({ view, contacts, you }: { view: AccountView; contacts: DraftPerson[]; you: string }) {
  const network = view.network;
  const keys = view.payees.map((p) => p.key);
  const [data, update] = useState(() => blankDraft(network, null));
  // Never include comparison text in a draft or approval request.
  const [checks, compare] = useState<string[]>([]);
  const [importing, setImporting] = useState(false);
  const [signers, pick] = useState(() => (view.threshold === view.members.length ? view.members.map((m) => m.key) : [you]));
  const { draft, busy, trouble, setTrouble } = useDraftItem(network);
  const rows = data.payees;
  const issues = recipientIssues(
    rows,
    keys,
    network,
    view.overseers.map((o) => o.key),
  );
  const conflict = rows.findIndex((r, i) =>
    checks[i]?.trim() && !issues[i].address && compareAddressCode(addressCode(network, r.address), checks[i]) !== "match"
  );
  const ready = conflict === -1 && !importing && !!rows.length && !issues.some((e) => Object.values(e).some(Boolean)) && signers.length === view.threshold;
  function replace(payees: DraftPayee[]) {
    setTrouble(null);
    // Imports remove blank rows. Keep codes with the surviving people.
    compare(payees.map((row) => checks[rows.indexOf(row)] ?? ""));
    update({ ...data, payees });
  }
  function patch(i: number, change: Partial<DraftPayee>) {
    setTrouble(null);
    // Keep the supplied code while correcting the address, and recheck it.
    update({ ...data, payees: rows.map((r, j) => (i === j ? { ...r, ...change } : r)) });
  }
  return (
    <div className="transfer-grid recipient-compose">
      <fieldset disabled={busy} className="transfer-inputs">
        <section className="ledger-box">
          <h2>Who can this account pay?</h2>
          <p>Choose people from your accounts or paste a spreadsheet. You can also enter one wallet at a time.</p>
          <PeopleImport
            kind="payees"
            network={network}
            draft={data}
            approved={keys}
            update={(fn) => replace(fn(data).payees)}
            onOpenChange={setImporting}
            contacts={contacts.filter(
              (c) => ![...keys, ...view.overseers.map((o) => o.key)].includes(decodeAddress(c.address)?.paymentHash ?? ""),
            )}
          />
          {!importing && (
            <button className="pill mt-4" onClick={() => replace([...rows, { label: "", address: "", total: "" }])}>
              <Plus size={16} /> Enter a wallet
            </button>
          )}
        </section>
        {rows.map((r, i) => (
          <section key={i} className="ledger-box transfer-note">
            <div className="browse-line">
              <h2>Recipient {i + 1}</h2>
              <button className="pill" aria-label={"Remove recipient " + (i + 1)} onClick={() => replace(rows.filter((_, j) => j !== i))}>
                <Trash2 size={15} />
              </button>
            </div>
            <TextField
              label="Name"
              value={r.label}
              maxLength={40}
              onChange={(label) => patch(i, { label })}
              error={r.label ? issues[i].label : null}
            />
            <TextArea
              label="Wallet address"
              rows={5}
              mono
              value={r.address}
              onChange={(address) => patch(i, { address })}
              error={r.address ? issues[i].address : null}
            />
            {!issues[i].address && (
              <AddressCheck
                network={network}
                address={r.address}
                comparison={{
                  value: checks[i] ?? "",
                  onChange: (value) => compare(rows.map((_, j) => j === i ? value : checks[j] ?? "")),
                }}
              />
            )}
            <TextField
              label="Lifetime limit in ADA (optional)"
              inputMode="decimal"
              placeholder="No individual limit"
              value={r.total}
              onChange={(total) => patch(i, { total })}
              error={issues[i].total}
              hint="This cap covers ADA paid to this wallet. Other assets follow the account rules."
            />
          </section>
        ))}
        {rows.length > 0 && !importing && (
          <button className="back-link" onClick={() => replace([...rows, { label: "", address: "", total: "" }])}>
            <Plus size={16} /> Add another
          </button>
        )}
      </fieldset>
      <div className="transfer-review">
        <section className="ledger-box">
          <h2>Approval process</h2>
          <p>This changes who can receive payments. The account keeps its current recipients and spending rules.</p>
          <ol>
            <li>
              <b>
                {view.threshold} of {view.members.length} sign
              </b>
              <small>
                {view.threshold === 1 ? "You can approve the proposal with your wallet." : "Review the new addresses and limits together."}
              </small>
            </li>
            <li>
              <b>{view.noticeMs ? duration(view.noticeMs) + " of public notice" : "No public notice period"}</b>
              <small>The notice starts when the signing window ends.</small>
            </li>
            <li>
              <b>Apply and update rules</b>
              <small>
                {view.overseers.length ? view.overseerThreshold + " of " + view.overseers.length + " overseers must approve. " : ""}Return
                to People to finish. Payments require a separate transaction.
              </small>
            </li>
          </ol>
          {view.threshold > 1 && view.threshold < view.members.length && (
            <SignersPick members={view.members} threshold={view.threshold} you={you} value={signers} onChange={pick} />
          )}
          <TroubleNote trouble={trouble} />
          {conflict !== -1 && (
            <p role="status" className="text-refused-text">Check or clear the optional code for recipient {conflict + 1} before review.</p>
          )}
          <Btn
            full
            disabled={!ready}
            busy={busy}
            onClick={() =>
              draft("Connect a signer’s wallet to continue.", (payer) => proposeRecipientsAction(network, view.slug, rows, signers, payer))
            }
          >
            Review {rows.length || ""} {rows.length === 1 ? "recipient" : "recipients"} <ArrowRight size={16} />
          </Btn>
          <small className="mt-3">Review saves a draft. No funds go to recipients during approval.</small>
        </section>
      </div>
    </div>
  );
}
