// PAY-08. A single fingerprint belongs to the whole transaction. A link means
// the supplied UTF-8 text, never whatever a remote server might return later.
import { blake2b } from "@noble/hashes/blake2.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { hex } from "@scure/base";
import { Decoder, Encoder } from "cbor-x";

export type PaymentEvidence = { kind: "file" | "link"; sha256: string };
export const evidenceLabel = 0x594b5355; // "YKSU"
const version = "yakusoku-v1";

export function paymentEvidence(value: unknown): PaymentEvidence {
  const e = value as Partial<PaymentEvidence> | null;
  if (
    !e ||
    (e.kind !== "file" && e.kind !== "link") ||
    typeof e.sha256 !== "string" ||
    !/^[a-f0-9]{64}$/.test(e.sha256) ||
    Object.keys(e).some((k) => k !== "kind" && k !== "sha256")
  )
    throw new Error("Choose a file or enter the link again to create a SHA-256 fingerprint.");
  return { kind: e.kind, sha256: e.sha256 };
}

export async function fileEvidence(file: Blob): Promise<PaymentEvidence> {
  const hash = sha256.create();
  const reader = file.stream().getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      hash.update(value);
    }
    return { kind: "file", sha256: hex.encode(hash.digest()) };
  } finally {
    reader.releaseLock();
    hash.destroy();
  }
}

export async function linkEvidence(url: string): Promise<PaymentEvidence> {
  const text = url.trim();
  let link: URL;
  try {
    link = new URL(text);
  } catch {
    throw new Error("Enter a complete link starting with https://.");
  }
  if (!/^https:\/\/[^/@?#]+(?:[/?#]|$)/i.test(text) || /[\s\x00-\x1f\x7f\\]/.test(text) || link.username || link.password)
    throw new Error("Use an HTTPS link without spaces or sign-in credentials.");
  return { kind: "link", sha256: hex.encode(sha256(new TextEncoder().encode(text))) };
}

function readList(value: unknown): PaymentEvidence | null {
  if (!Array.isArray(value) || value.length !== 3 || value[0] !== version) return null;
  try {
    return paymentEvidence({ kind: value[1], sha256: value[2] });
  } catch {
    return null;
  }
}

/** Cardano indexers expose an array of metadata entries by transaction hash. */
export function evidenceOfMetadata(records: unknown): PaymentEvidence | null {
  if (!Array.isArray(records)) return null;
  const items = records.filter((r) => String(r?.label) === String(evidenceLabel));
  return items.length === 1 ? readList(items[0].json_metadata) : null;
}

const decoder = new Decoder({ mapsAsObjects: false, useRecords: false });
const encoder = new Encoder({ mapsAsObjects: false, useRecords: false, variableMapSize: true });

/**
 * Check the actual auxiliary bytes against the BLAKE2b-256 commitment at
 * transaction-body key 7. Only the single-label format emitted by our payment
 * builder is accepted. A database annotation alone can never produce a match.
 */
export function signedMetadata(tx: string, label: number): unknown {
  try {
    const bytes = hex.decode(tx);
    const envelope = decoder.decode(bytes);
    if (!Array.isArray(envelope) || envelope.length !== 4 || envelope[2] !== true) return null;
    const [body, , , auxiliary] = envelope;
    if (!(body instanceof Map) || !(auxiliary instanceof Map) || auxiliary.size !== 1) return null;
    const entry = auxiliary.get(label);
    const commitment = body.get(7);
    if (entry === undefined || !(commitment instanceof Uint8Array)) return null;
    const encoded = encoder.encode(new Map([[label, entry]]));
    const offset = bytes.length - encoded.length;
    if (offset < 0 || !encoded.every((v, i) => bytes[offset + i] === v)) return null;
    return hex.encode(blake2b(bytes.subarray(offset), { dkLen: 32 })) === hex.encode(commitment) ? entry : null;
  } catch {
    return null;
  }
}

export function evidenceOfTx(tx: string): PaymentEvidence | null {
  return readList(signedMetadata(tx, evidenceLabel));
}
