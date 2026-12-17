"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import {
  REGION_LABELS,
  REGIONS,
  type EnvironmentKind,
  type SimpaisaEnvironment,
  type SimpaisaProduct,
  type SimpaisaRegion,
} from "@/lib/simpaisa/types";
import { callApi, KindBadge, Notice, type NoticeValue } from "./Notice";

interface Draft {
  id: string | null;
  region: SimpaisaRegion;
  kind: EnvironmentKind;
  label: string;
  baseUrl: string;
  requiresMtls: boolean;
}

const EMPTY: Draft = {
  id: null,
  region: "PK",
  kind: "sandbox",
  label: "",
  baseUrl: "",
  requiresMtls: false,
};

/**
 * Presets are listed read-only: their URLs are the documented ones. A custom
 * environment covers anything else, such as a mock, a tunnel or a new host
 * Simpaisa hands out before the docs catch up.
 */
export function EnvironmentsCard({
  product,
  environments,
}: {
  product: SimpaisaProduct;
  environments: SimpaisaEnvironment[];
}) {
  const router = useRouter();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<NoticeValue | null>(null);

  async function save() {
    if (!draft) return;
    setBusy(true);
    setNotice(null);
    const body = {
      product,
      region: draft.region,
      kind: draft.kind,
      label: draft.label,
      baseUrl: draft.baseUrl,
      requiresMtls: draft.requiresMtls,
    };
    const result = draft.id
      ? await callApi(`/api/console/environments/${draft.id}`, { method: "PATCH", json: body })
      : await callApi("/api/console/environments", { method: "POST", json: body });
    setBusy(false);
    if (!result.ok) {
      setNotice({ tone: "error", text: result.message });
      return;
    }
    setDraft(null);
    setNotice({ tone: "info", text: "Environment saved." });
    router.refresh();
  }

  async function remove(env: SimpaisaEnvironment) {
    if (!window.confirm(`Delete the environment "${env.label}"?`)) return;
    const result = await callApi(`/api/console/environments/${env.id}`, { method: "DELETE" });
    setNotice(
      result.ok
        ? { tone: "info", text: "Environment deleted." }
        : { tone: "error", text: result.message },
    );
    if (result.ok) router.refresh();
  }

  return (
    <div className="space-y-4">
      <Notice notice={notice} />
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="text-xs text-slate-500">
            <tr>
              <th className="py-2 pr-3 font-medium">Environment</th>
              <th className="py-2 pr-3 font-medium">Base URL</th>
              <th className="py-2 pr-3 font-medium">Mutual SSL</th>
              <th className="py-2 font-medium" />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {environments.map((env) => (
              <tr key={env.id}>
                <td className="py-2 pr-3">
                  <div className="flex items-center gap-2">
                    <KindBadge kind={env.kind} />
                    <span>
                      {REGION_LABELS[env.region]}
                      {env.is_preset ? "" : ` · ${env.label}`}
                    </span>
                  </div>
                </td>
                <td className="break-all py-2 pr-3 font-mono text-xs">{env.base_url}</td>
                <td className="py-2 pr-3">{env.requires_mtls ? "Required" : "Optional"}</td>
                <td className="py-2 text-right whitespace-nowrap">
                  {env.is_preset ? (
                    <span className="text-xs text-slate-500">From the docs</span>
                  ) : (
                    <span className="flex justify-end gap-2">
                      <button
                        type="button"
                        className="text-xs underline"
                        onClick={() =>
                          setDraft({
                            id: env.id,
                            region: env.region,
                            kind: env.kind,
                            label: env.label,
                            baseUrl: env.base_url,
                            requiresMtls: env.requires_mtls,
                          })
                        }
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="text-xs text-rose-700 underline dark:text-rose-400"
                        onClick={() => remove(env)}
                      >
                        Delete
                      </button>
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {draft ? (
        <div className="space-y-3 rounded-lg border border-slate-200 p-4 dark:border-slate-800">
          <h3 className="text-sm font-medium">
            {draft.id ? "Edit custom environment" : "Add a custom environment"}
          </h3>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="label" htmlFor="env-region">
                Region
              </label>
              <select
                id="env-region"
                className="input"
                value={draft.region}
                onChange={(e) => setDraft({ ...draft, region: e.target.value as SimpaisaRegion })}
              >
                {REGIONS.map((r) => (
                  <option key={r} value={r}>
                    {REGION_LABELS[r]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="env-kind">
                Kind
              </label>
              <select
                id="env-kind"
                className="input"
                value={draft.kind}
                onChange={(e) => {
                  const kind = e.target.value as EnvironmentKind;
                  setDraft({ ...draft, kind, requiresMtls: kind === "production" || draft.requiresMtls });
                }}
              >
                <option value="sandbox">Sandbox</option>
                <option value="production">Production</option>
              </select>
            </div>
            <div>
              <label className="label" htmlFor="env-label">
                Label
              </label>
              <input
                id="env-label"
                className="input"
                value={draft.label}
                onChange={(e) => setDraft({ ...draft, label: e.target.value })}
                placeholder="Staging via tunnel"
              />
            </div>
          </div>
          <div>
            <label className="label" htmlFor="env-url">
              Base URL
            </label>
            <input
              id="env-url"
              className="input"
              inputMode="url"
              value={draft.baseUrl}
              onChange={(e) => setDraft({ ...draft, baseUrl: e.target.value })}
              placeholder="https://sandbox.simpaisa.com"
            />
            <p className="mt-1 text-xs text-slate-500">
              Host only. Paths such as <code>/remittance/&#123;merchantId&#125;/getFxRate</code>{" "}
              are appended to it. Production must be https.
            </p>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={draft.requiresMtls}
              onChange={(e) => setDraft({ ...draft, requiresMtls: e.target.checked })}
            />
            Require a client certificate (mutual SSL) for every call
          </label>
          <div className="flex gap-2">
            <button type="button" className="btn-primary" disabled={busy} onClick={save}>
              {busy ? "Saving…" : "Save environment"}
            </button>
            <button type="button" className="btn-ghost" onClick={() => setDraft(null)}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className="btn-ghost" onClick={() => setDraft(EMPTY)}>
          Add a custom environment
        </button>
      )}
    </div>
  );
}
