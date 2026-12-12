"use client";
import { useEffect, useState, type ChangeEvent } from "react";
import { useRouter } from "next/navigation";
import { QrCode, ScanLine } from "lucide-react";
import { useOrigin } from "@/lib/use-origin";

// A request contains only the invoice locator. The server checks the viewer,
// recipient, amount, revision and payment state again before it builds anything.
export function RequestQR({ path }: { path: string }) {
  const origin = useOrigin();
  const [url, setUrl] = useState("");
  const [error, setError] = useState(false);
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (!show || !origin) return;
    let stopped = false;
    import("qrcode")
      .then(q => q.toDataURL(origin + path, { width: 480, margin: 4 }))
      .then(value => { if (!stopped) setUrl(value) })
      .catch(() => { if (!stopped) setError(true) });
    return () => { stopped = true };
  }, [origin, path, show]);
  return <details className="my-4" onToggle={e => setShow(e.currentTarget.open)}>
    <summary className="inline-flex items-center gap-2 cursor-pointer text-sm font-medium text-blue">
      <QrCode size={16} /> Show request QR
    </summary>
    {show && <div className="mt-2 text-sm text-ink-2">
      {url ? <img src={url} width={240} height={240} className="max-w-full rounded-xl" alt="Scan to review this invoice" /> :
        <p role="status">{error ? "Couldn’t create the QR. Copy the invoice link instead." : "Preparing QR…"}</p>}
      <p>Only this project’s signers, overseers and the recipient can read this invoice.</p>
    </div>}
  </details>
}

export function ScanRequest({ path }: { path: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function read(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || busy) return;
    setBusy(true);
    setMessage("");
    let bitmap: ImageBitmap | undefined;
    try {
      if (!file.type.startsWith("image/") || file.size > 20 * 1024 * 1024) {
        setMessage("Choose a photo under 20 MB.");
        return;
      }
      bitmap = await createImageBitmap(file);
      const scale = Math.min(1, 1800 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(bitmap.width * scale);
      canvas.height = Math.round(bitmap.height * scale);
      const ctx = canvas.getContext("2d");
      if (!ctx) throw Error();
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const { default: decode } = await import("jsqr");
      const code = decode(data, width, height);
      if (!code) throw Error();
      const prefix = location.origin + path + "?id=";
      const id = code.data.slice(prefix.length);
      if (!code.data.startsWith(prefix) || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id)) {
        setMessage("Use an invoice QR from this project and network.");
        return;
      }
      router.push(path + "?id=" + id);
    } catch {
      setMessage("Couldn’t read the QR. Try a closer photo with all four corners visible.");
    } finally {
      bitmap?.close();
      setBusy(false);
    }
  }
  return <details className="text-sm">
    <summary className="pill cursor-pointer"><ScanLine size={16} /> Scan request</summary>
    <div className="mt-2 max-w-xs rounded-2xl border border-hairline p-4">
      <p className="text-ink-2">Open a payment request for review. The photo stays on this device.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {["Take photo", "Choose image"].map((label,i) =>
          <label className="pill cursor-pointer focus-within:ring-2" key={label}>{label}
            <input className="sr-only" disabled={busy} type="file" accept="image/*" capture={i ? undefined : "environment"} onChange={read}/>
          </label>)}
      </div>
      <p role="status" className="mt-2">{busy ? "Reading QR…" : message}</p>
    </div>
  </details>
}
