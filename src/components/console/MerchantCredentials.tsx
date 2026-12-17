"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { callApi, Notice, type NoticeValue } from "./Notice";

export interface KeyRow {
  id: string;
  label: string;
  fingerprint_sha256: string;
  bits: number;
  source: string;
  is_active: boolean;
  created_at: string;
}

export interface CertRow {
  id: string;
  label: string;
  subject: string | null;
  issuer: string | null;
  not_after: string | null;
  fingerprint_sha256: string;
  is_active: boolean;
}

function readFile(file: File | undefined): Promise<string> {
  return file ? file.text() : Promise.resolve("");
}

function short(fp: string) {
  return `${fp.slice(0, 23)}…`;
}

// ---------------------------------------------------------------------------
// Signing keys
// ---------------------------------------------------------------------------

export function SigningKeysCard({ merchantId, keys }: { merchantId: string; keys: KeyRow[] }) {
  const router = useRouter();
  const [mode, setMode] = useState<"idle" | "import">("idle");
  const [label, setLabel] = useState("");
  const [pem, setPem] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<NoticeValue | null>(null);

  async function create(action: "generate" | "import") {
    setBusy(true);
    setNotice(null);
    const result = await callApi<KeyRow>(`/api/console/merchants/${merchantId}/keys`, {
      method: "POST",
      json: action === "generate" ? { action, label } : { action, label, privateKeyPem: pem },
    });
    setBusy(false);
    if (!result.ok) return setNotice({ tone: "error", text: result.message });
    setPem("");
    setLabel("");
    setMode("idle");
    setNotice({
      tone: "info",
      text: `Key saved${result.data.is_active ? " and active" : ""}. Download its public key and send it to Simpaisa.`,
    });
    router.refresh();
  }

  async function act(id: string, method: "PATCH" | "DELETE") {
    if (method === "DELETE" && !window.confirm("Delete this key? Requests can no longer be signed with it.")) return;
    const result = await callApi(`/api/console/keys/${id}`, {
      method,
      ...(method === "PATCH" ? { json: { active: true } } : {}),
    });
    if (!result.ok) return setNotice({ tone: "error", text: result.message });
    router.refresh();
  }

  return (
    <section className="card space-y-4">
      <div>
        <h2 className="font-medium">Signing keys</h2>
        <p className="mt-1 text-sm text-slate-500">
          Signs every POST (FX, register, remit, verify title). The private key is generated
          on the server and stored encrypted; it never reaches the browser. Send Simpaisa the{" "}
          <strong>public</strong> key, and activate a new key only after they have it.
        </p>
      </div>
      <Notice notice={notice} />

      {keys.length === 0 ? (
        <p className="text-sm text-amber-700 dark:text-amber-400">
          No key yet: signed calls will be refused until you add one.
        </p>
      ) : (
        <ul className="divide-y divide-slate-100 text-sm dark:divide-slate-800">
          {keys.map((k) => (
            <li key={k.id} className="flex flex-wrap items-center gap-3 py-2">
              <span className="font-medium">{k.label}</span>
              <span className="font-mono text-xs text-slate-500" title={k.fingerprint_sha256}>
                {short(k.fingerprint_sha256)}
              </span>
              <span className="text-xs text-slate-500">
                RSA {k.bits} · {k.source} · {new Date(k.created_at).toLocaleDateString()}
              </span>
              <span className="ml-auto flex items-center gap-3">
                {k.is_active ? (
                  <span className="rounded-full bg-brand-600 px-2 py-0.5 text-xs font-medium text-white">
                    Active
                  </span>
                ) : (
                  <button type="button" className="text-xs underline" onClick={() => act(k.id, "PATCH")}>
                    Activate
                  </button>
                )}
                <a className="text-xs underline" href={`/api/console/keys/${k.id}/public`}>
                  Download public key
                </a>
                <button
                  type="button"
                  className="text-xs text-rose-700 underline dark:text-rose-400"
                  onClick={() => act(k.id, "DELETE")}
                >
                  Delete
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-48 flex-1">
          <label className="label" htmlFor="key-label">
            Label
          </label>
          <input
            id="key-label"
            className="input"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Sandbox key, Dec 2026"
          />
        </div>
        <button type="button" className="btn-primary" disabled={busy} onClick={() => create("generate")}>
          {busy && mode === "idle" ? "Generating…" : "Generate RSA-2048 key"}
        </button>
        <button type="button" className="btn-ghost" onClick={() => setMode(mode === "import" ? "idle" : "import")}>
          Import a key
        </button>
      </div>

      {mode === "import" && (
        <div className="space-y-2 rounded-lg border border-slate-200 p-3 dark:border-slate-800">
          <label className="label" htmlFor="key-pem">
            Private key (PEM, PKCS#1 or PKCS#8, unencrypted)
          </label>
          <input
            type="file"
            accept=".pem,.key,.txt"
            className="text-sm"
            onChange={async (e) => setPem(await readFile(e.target.files?.[0]))}
          />
          <textarea
            id="key-pem"
            className="input font-mono text-xs"
            rows={5}
            value={pem}
            onChange={(e) => setPem(e.target.value)}
            placeholder="-----BEGIN PRIVATE KEY-----"
          />
          <button type="button" className="btn-primary" disabled={busy || !pem} onClick={() => create("import")}>
            {busy ? "Importing…" : "Import key"}
          </button>
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Simpaisa's public key
// ---------------------------------------------------------------------------

export function SimpaisaKeyCard({ merchantId, pem }: { merchantId: string; pem: string | null }) {
  const router = useRouter();
  const [value, setValue] = useState(pem ?? "");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<NoticeValue | null>(null);

  async function save(next: string | null) {
    setBusy(true);
    setNotice(null);
    const result = await callApi<{ pem: string | null }>(
      `/api/console/merchants/${merchantId}/simpaisa-key`,
      { method: "PUT", json: { pem: next } },
    );
    setBusy(false);
    if (!result.ok) return setNotice({ tone: "error", text: result.message });
    setValue(result.data.pem ?? "");
    setNotice({ tone: "info", text: result.data.pem ? "Saved." : "Cleared." });
    router.refresh();
  }

  return (
    <section className="card space-y-3">
      <div>
        <h2 className="font-medium">Simpaisa&apos;s public key</h2>
        <p className="mt-1 text-sm text-slate-500">
          Optional. Used to check the signature on Simpaisa&apos;s responses. The result is
          shown on each response and never blocks anything.
        </p>
      </div>
      <Notice notice={notice} />
      <textarea
        className="input font-mono text-xs"
        rows={4}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder="-----BEGIN PUBLIC KEY-----"
      />
      <div className="flex gap-2">
        <button type="button" className="btn-primary" disabled={busy} onClick={() => save(value || null)}>
          Save
        </button>
        {pem && (
          <button type="button" className="btn-ghost" disabled={busy} onClick={() => save(null)}>
            Clear
          </button>
        )}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Client certificates
// ---------------------------------------------------------------------------

export function ClientCertificatesCard({
  merchantId,
  certificates,
  required,
}: {
  merchantId: string;
  certificates: CertRow[];
  required: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState("");
  const [certPem, setCertPem] = useState("");
  const [keyPem, setKeyPem] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<NoticeValue | null>(null);

  async function upload() {
    setBusy(true);
    setNotice(null);
    const result = await callApi<CertRow>(`/api/console/merchants/${merchantId}/certificates`, {
      method: "POST",
      json: { label, certPem, keyPem },
    });
    setBusy(false);
    if (!result.ok) return setNotice({ tone: "error", text: result.message });
    setCertPem("");
    setKeyPem("");
    setLabel("");
    setOpen(false);
    setNotice({ tone: "info", text: "Certificate saved." });
    router.refresh();
  }

  async function act(id: string, method: "PATCH" | "DELETE") {
    if (method === "DELETE" && !window.confirm("Delete this certificate?")) return;
    const result = await callApi(`/api/console/certificates/${id}`, {
      method,
      ...(method === "PATCH" ? { json: { active: true } } : {}),
    });
    if (!result.ok) return setNotice({ tone: "error", text: result.message });
    router.refresh();
  }

  const soon = (iso: string | null) =>
    iso ? new Date(iso).getTime() - Date.now() < 30 * 24 * 3600 * 1000 : false;

  return (
    <section className="card space-y-4">
      <div>
        <h2 className="font-medium">Client certificate (mutual SSL)</h2>
        <p className="mt-1 text-sm text-slate-500">
          Presented on every call to Simpaisa.{" "}
          {required
            ? "This merchant's environment requires it: calls are refused without one."
            : "Optional on this environment (mutual SSL is required for production)."}
        </p>
      </div>
      <Notice notice={notice} />

      {certificates.length > 0 && (
        <ul className="divide-y divide-slate-100 text-sm dark:divide-slate-800">
          {certificates.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-3 py-2">
              <span className="font-medium">{c.label}</span>
              <span className="text-xs text-slate-500">{c.subject}</span>
              {c.not_after && (
                <span className={`text-xs ${soon(c.not_after) ? "text-amber-700 dark:text-amber-400" : "text-slate-500"}`}>
                  expires {new Date(c.not_after).toLocaleDateString()}
                </span>
              )}
              <span className="ml-auto flex items-center gap-3">
                {c.is_active ? (
                  <span className="rounded-full bg-brand-600 px-2 py-0.5 text-xs font-medium text-white">
                    Active
                  </span>
                ) : (
                  <button type="button" className="text-xs underline" onClick={() => act(c.id, "PATCH")}>
                    Activate
                  </button>
                )}
                <button
                  type="button"
                  className="text-xs text-rose-700 underline dark:text-rose-400"
                  onClick={() => act(c.id, "DELETE")}
                >
                  Delete
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {certificates.length === 0 && required && (
        <p className="text-sm text-amber-700 dark:text-amber-400">No certificate yet.</p>
      )}

      {open ? (
        <div className="space-y-3 rounded-lg border border-slate-200 p-3 dark:border-slate-800">
          <div>
            <label className="label" htmlFor="cert-label">
              Label
            </label>
            <input id="cert-label" className="input" value={label} onChange={(e) => setLabel(e.target.value)} />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label">Certificate (PEM)</label>
              <input type="file" accept=".pem,.crt,.cer" className="text-sm" onChange={async (e) => setCertPem(await readFile(e.target.files?.[0]))} />
              <textarea className="input mt-2 font-mono text-xs" rows={4} value={certPem} onChange={(e) => setCertPem(e.target.value)} placeholder="-----BEGIN CERTIFICATE-----" />
            </div>
            <div>
              <label className="label">Private key (PEM, unencrypted)</label>
              <input type="file" accept=".pem,.key" className="text-sm" onChange={async (e) => setKeyPem(await readFile(e.target.files?.[0]))} />
              <textarea className="input mt-2 font-mono text-xs" rows={4} value={keyPem} onChange={(e) => setKeyPem(e.target.value)} placeholder="-----BEGIN PRIVATE KEY-----" />
            </div>
          </div>
          <p className="text-xs text-slate-500">
            Have a .p12 / .pfx? Split it first:{" "}
            <code>openssl pkcs12 -in bundle.p12 -clcerts -nokeys -out cert.pem</code> and{" "}
            <code>openssl pkcs12 -in bundle.p12 -nocerts -nodes -out key.pem</code>.
          </p>
          <div className="flex gap-2">
            <button type="button" className="btn-primary" disabled={busy || !certPem || !keyPem} onClick={upload}>
              {busy ? "Checking…" : "Upload certificate"}
            </button>
            <button type="button" className="btn-ghost" onClick={() => setOpen(false)}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className="btn-ghost" onClick={() => setOpen(true)}>
          Upload a certificate
        </button>
      )}
    </section>
  );
}
