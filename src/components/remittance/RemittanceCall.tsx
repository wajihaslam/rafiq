"use client";

import { useEffect, useMemo, useState } from "react";

import {
  OPERATIONS,
  PURPOSE_REFERENCE,
  SAMPLE_INPUT,
  type FieldDef,
  type FieldGroup,
  type OperationId,
} from "@/lib/simpaisa/remittance/operations";
import type { RunResult } from "@/lib/simpaisa/remittance/service";
import { callApi } from "@/components/console/Notice";

const GROUP_ORDER: FieldGroup[] = ["Request", "Remitter", "Beneficiary", "Transfer"];

export function newReference(): string {
  const stamp = Date.now().toString(36).toUpperCase();
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `RFQ-${stamp}-${rand}`;
}

/**
 * One Remittance API call: the form built from the documented fields, a
 * Preview that builds and signs without sending, and a Send that calls
 * Simpaisa. Both show the exact request; Send also shows the answer.
 */
export interface ScreenEnvironment {
  kind: "sandbox" | "production";
  baseUrl: string;
  label: string;
}

export function RemittanceCall({
  operation,
  environment,
  initialValues,
  onResult,
}: {
  operation: OperationId;
  environment: ScreenEnvironment;
  initialValues?: Record<string, string>;
  onResult?: (result: RunResult) => void;
}) {
  const op = OPERATIONS[operation];
  const sample = SAMPLE_INPUT[operation];
  // Opens on the sample values, with anything the page passed in on top.
  const [values, setValues] = useState<Record<string, string>>({
    ...(sample ?? {}),
    ...(initialValues ?? {}),
  });
  const [busy, setBusy] = useState<"preview" | "send" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<RunResult | null>(null);

  const movesMoney = op.kind === "remit" || op.kind === "register";
  const hasReference = op.fields.some((f) => f.name === "reference");

  // Generated after mount, so server and client render the same HTML.
  useEffect(() => {
    if (movesMoney && hasReference && !initialValues?.reference) {
      setValues((v) => (v.reference ? v : { ...v, reference: newReference() }));
    }
  }, [movesMoney, hasReference, initialValues?.reference]);

  const groups = useMemo(() => {
    const byGroup = new Map<FieldGroup, FieldDef[]>();
    for (const f of op.fields) byGroup.set(f.group, [...(byGroup.get(f.group) ?? []), f]);
    return GROUP_ORDER.filter((g) => byGroup.has(g)).map((g) => [g, byGroup.get(g)!] as const);
  }, [op.fields]);

  async function run(dryRun: boolean) {
    const production = environment.kind === "production";
    if (!dryRun && (movesMoney || production)) {
      const sure = window.confirm(
        production
          ? `PRODUCTION: send "${op.title}" to ${environment.baseUrl}?${movesMoney ? " This moves real money." : ""}`
          : `Send "${op.title}" to ${environment.label}?`,
      );
      if (!sure) return;
    }
    setBusy(dryRun ? "preview" : "send");
    setError(null);
    const res = await callApi<RunResult>(`/api/remittance/${operation}`, {
      method: "POST",
      json: { input: values, dryRun },
    });
    setBusy(null);
    if (!res.ok) {
      setError(res.message);
      return;
    }
    setResult(res.data);
    onResult?.(res.data);
  }

  return (
    <div className="space-y-5">
      <section className="card space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-medium">{op.title}</h2>
          <span className="font-mono text-xs text-slate-500">
            {op.method} · {op.signed ? "signed" : "unsigned"} · docs/simpaisa/{op.doc}
          </span>
        </div>

        {groups.map(([group, fields]) => (
          <fieldset key={group} className="space-y-2">
            {groups.length > 1 && (
              <legend className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                {group}
              </legend>
            )}
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {fields.map((field) => (
                <Field
                  key={field.name}
                  field={field}
                  value={values[field.name] ?? ""}
                  onChange={(v) => setValues((cur) => ({ ...cur, [field.name]: v }))}
                  onRegenerate={
                    field.name === "reference" && movesMoney
                      ? () => setValues((cur) => ({ ...cur, reference: newReference() }))
                      : undefined
                  }
                />
              ))}
            </div>
          </fieldset>
        ))}
        {op.fields.length === 0 && (
          <p className="text-sm text-slate-500">No input: the merchant ID goes in the URL.</p>
        )}

        {error && (
          <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800 dark:bg-rose-500/10 dark:text-rose-300">
            {error}
          </p>
        )}

        <div className="flex flex-wrap gap-2">
          {sample && (
            <span className="mr-auto flex gap-3 self-center text-xs">
              <button
                type="button"
                className="underline"
                onClick={() =>
                  setValues({
                    ...sample,
                    ...(initialValues ?? {}),
                    ...(movesMoney && hasReference && !initialValues?.reference
                      ? { reference: newReference() }
                      : {}),
                  })
                }
              >
                Fill sample data
              </button>
              <button type="button" className="underline" onClick={() => setValues({})}>
                Clear
              </button>
            </span>
          )}
          <button type="button" className="btn-ghost" disabled={busy !== null} onClick={() => run(true)}>
            {busy === "preview" ? "Building…" : "Preview request"}
          </button>
          <button type="button" className="btn-primary" disabled={busy !== null} onClick={() => run(false)}>
            {busy === "send" ? "Waiting for Simpaisa…" : "Send to Simpaisa"}
          </button>
        </div>
      </section>

      {result && <ResultView result={result} />}

      {/* Shared datalist for every purpose field on the page. */}
      <datalist id="purpose-codes">
        {PURPOSE_REFERENCE.map((p) => (
          <option key={p.code} value={p.code}>
            {p.category}
          </option>
        ))}
      </datalist>
    </div>
  );
}

function Field({
  field,
  value,
  onChange,
  onRegenerate,
}: {
  field: FieldDef;
  value: string;
  onChange: (value: string) => void;
  onRegenerate?: () => void;
}) {
  const id = `f-${field.name}`;
  return (
    <div>
      <label className="label flex items-center justify-between" htmlFor={id}>
        <span>
          {field.label}
          {!field.required && <span className="font-normal text-slate-500"> (optional)</span>}
        </span>
        {onRegenerate && (
          <button type="button" className="text-xs font-normal underline" onClick={onRegenerate}>
            New
          </button>
        )}
      </label>
      {field.options ? (
        <select id={id} className="input" value={value} onChange={(e) => onChange(e.target.value)}>
          {field.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      ) : (
        <input
          id={id}
          className="input"
          value={value}
          maxLength={field.max}
          inputMode={field.numeric ? "decimal" : undefined}
          placeholder={field.placeholder}
          list={field.name === "purpose" ? "purpose-codes" : undefined}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
      {field.hint && <p className="mt-1 text-xs text-slate-500">{field.hint}</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Result
// ---------------------------------------------------------------------------

export function FinalStateBadge({ state }: { state: "pending" | "remitted" | "rejected" }) {
  const styles = {
    remitted: "bg-emerald-600 text-white",
    rejected: "bg-rose-600 text-white",
    pending: "bg-amber-400 text-amber-950",
  } as const;
  return (
    <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold uppercase ${styles[state]}`}>
      {state}
    </span>
  );
}

function curlFor(r: RunResult): string {
  const lines = [`curl -X ${r.preview.method} '${r.preview.url}'`];
  for (const [k, v] of Object.entries(r.preview.headers)) lines.push(`  -H '${k}: ${v}'`);
  if (r.preview.clientCertificate) lines.push("  --cert client-cert.pem --key client-key.pem");
  if (r.preview.body) lines.push(`  --data '${JSON.stringify(r.preview.body).replace(/'/g, "'\\''")}'`);
  return lines.join(" \\\n");
}

function Pre({ value }: { value: unknown }) {
  return (
    <pre className="max-h-96 overflow-auto rounded-lg bg-slate-50 p-3 text-xs leading-relaxed dark:bg-slate-950">
      {typeof value === "string" ? value : JSON.stringify(value, null, 2)}
    </pre>
  );
}

/** First array of objects in a body, e.g. `reasonList` or `bankList`. */
function findRows(value: unknown, depth = 0): Record<string, unknown>[] | null {
  if (depth > 4 || !value || typeof value !== "object") return null;
  if (Array.isArray(value)) {
    return value.length && value.every((v) => v && typeof v === "object" && !Array.isArray(v))
      ? (value as Record<string, unknown>[])
      : null;
  }
  for (const inner of Object.values(value)) {
    const rows = findRows(inner, depth + 1);
    if (rows) return rows;
  }
  return null;
}

function RowsTable({ rows }: { rows: Record<string, unknown>[] }) {
  const columns = [...new Set(rows.flatMap((r) => Object.keys(r)))].filter(
    (c) => !/logo/i.test(c),
  );
  return (
    <div className="max-h-96 overflow-auto rounded-lg border border-slate-200 dark:border-slate-800">
      <table className="w-full text-left text-xs">
        <thead className="sticky top-0 bg-slate-50 dark:bg-slate-900">
          <tr>
            {columns.map((c) => (
              <th key={c} className="px-3 py-2 font-medium">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
          {rows.map((row, i) => (
            <tr key={i}>
              {columns.map((c) => (
                <td key={c} className="px-3 py-1.5 font-mono">
                  {row[c] === undefined || row[c] === null ? "" : String(row[c])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const SIGNATURE_CHECK: Record<string, string> = {
  verified: "Response signature verified with Simpaisa's public key.",
  mismatch: "Response signature did NOT verify. The docs don't say which bytes it covers, so this is informational only.",
  absent: "No signature on the response.",
  "no-key": "Response is signed, but no Simpaisa public key is configured to check it.",
};

function ResultView({ result }: { result: RunResult }) {
  const [copied, setCopied] = useState(false);
  const rows = result.response ? findRows(result.response.body) : null;
  const o = result.outcome;

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <section className="card min-w-0 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-medium">Request {result.sent ? "sent" : "preview (not sent)"}</h3>
          <button
            type="button"
            className="text-xs underline"
            onClick={async () => {
              await navigator.clipboard.writeText(curlFor(result));
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
          >
            {copied ? "Copied" : "Copy as curl"}
          </button>
        </div>
        <p className="break-all font-mono text-xs">
          <span className="font-semibold">{result.preview.method}</span> {result.preview.url}
        </p>
        <Pre value={result.preview.headers} />
        {result.preview.body !== null && <Pre value={result.preview.body} />}
        <ul className="space-y-1 text-xs text-slate-500">
          <li>
            {result.environment.label} · {result.merchant.name} (MID {result.merchant.merchantId})
          </li>
          {result.preview.signature ? (
            <li>
              Signed with “{result.preview.signature.keyLabel}”, {result.preview.signature.variant} hashing,
              key <span className="font-mono">{result.preview.signature.keyFingerprint.slice(0, 23)}…</span>
            </li>
          ) : (
            <li>GET: no body, no signature.</li>
          )}
          <li>
            Client certificate:{" "}
            {result.preview.clientCertificate ? (
              <span className="font-mono">{result.preview.clientCertificate.slice(0, 23)}…</span>
            ) : (
              "none (plain TLS)"
            )}
          </li>
        </ul>
      </section>

      <section className="card min-w-0 space-y-3">
        <h3 className="font-medium">Response</h3>
        {!result.sent && (
          <p className="text-sm text-slate-500">Nothing sent yet. Use “Send to Simpaisa” to call it.</p>
        )}
        {o && (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              {o.state ? (
                <FinalStateBadge state={o.state} />
              ) : (
                <span
                  className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                    o.ok ? "bg-emerald-600 text-white" : "bg-rose-600 text-white"
                  }`}
                >
                  {o.ok ? "OK" : "FAILED"}
                </span>
              )}
              {result.response && (
                <span className="text-xs text-slate-500">
                  HTTP {result.response.status} · {result.response.durationMs} ms
                </span>
              )}
              {o.code && (
                <span className="font-mono text-xs">
                  {o.code}
                  {o.codeMessage ? ` ${o.codeMessage}` : ""}
                </span>
              )}
            </div>
            <p className="text-sm">{o.note}</p>
          </div>
        )}
        {result.error && (
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
            {result.error}
          </p>
        )}
        {result.response && (
          <>
            {rows && <RowsTable rows={rows} />}
            <Pre value={result.response.body ?? result.response.rawText} />
            <p className="text-xs text-slate-500">{SIGNATURE_CHECK[result.response.signatureCheck]}</p>
          </>
        )}
      </section>
    </div>
  );
}
