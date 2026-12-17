"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import type {
  MerchantProfile,
  RemittanceFlow,
  SignatureVariant,
  SimpaisaEnvironment,
} from "@/lib/simpaisa/types";
import { callApi, Notice, type NoticeValue } from "./Notice";

/**
 * Creates a merchant profile, or edits one when `merchant` is given. After a
 * create it goes to the merchant's page, where keys and certificates are
 * attached.
 */
export function MerchantProfileForm({
  environments,
  merchant,
}: {
  environments: SimpaisaEnvironment[];
  merchant?: MerchantProfile;
}) {
  const router = useRouter();
  const [form, setForm] = useState({
    name: merchant?.name ?? "",
    environmentId: merchant?.environment_id ?? environments[0]?.id ?? "",
    merchantId: merchant?.merchant_id ?? "",
    operatorId: merchant?.operator_id ?? "",
    headerMode: merchant?.header_mode ?? "remittance",
    headerVersion: merchant?.header_version ?? "3.0",
    signatureVariant: (merchant?.signature_variant ?? "java") as SignatureVariant,
    remittanceFlow: (merchant?.remittance_flow ?? "single") as RemittanceFlow,
    notes: merchant?.notes ?? "",
  });
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<NoticeValue | null>(null);
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) =>
    setForm((current) => ({ ...current, [key]: value }));

  const environment = environments.find((e) => e.id === form.environmentId);

  async function save() {
    setBusy(true);
    setNotice(null);
    const result = merchant
      ? await callApi<MerchantProfile>(`/api/console/merchants/${merchant.id}`, {
          method: "PUT",
          json: form,
        })
      : await callApi<MerchantProfile>("/api/console/merchants", { method: "POST", json: form });
    setBusy(false);
    if (!result.ok) {
      setNotice({ tone: "error", text: result.message });
      return;
    }
    if (merchant) {
      setNotice({ tone: "info", text: "Merchant saved." });
      router.refresh();
    } else {
      router.push(`/remittance/settings/merchants/${result.data.id}`);
    }
  }

  async function remove() {
    if (!merchant) return;
    if (!window.confirm(`Delete the merchant profile "${merchant.name}"?`)) return;
    const result = await callApi(`/api/console/merchants/${merchant.id}`, { method: "DELETE" });
    if (!result.ok) {
      setNotice({ tone: "error", text: result.message });
      return;
    }
    router.push("/remittance/settings");
    router.refresh();
  }

  return (
    <div className="space-y-4">
      <Notice notice={notice} />
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="m-name">
            Name
          </label>
          <input
            id="m-name"
            className="input"
            value={form.name}
            onChange={(e) => set("name", e.target.value)}
            placeholder="Rafiq PK remittance (sandbox)"
          />
        </div>
        <div>
          <label className="label" htmlFor="m-env">
            Environment
          </label>
          <select
            id="m-env"
            className="input"
            value={form.environmentId}
            onChange={(e) => set("environmentId", e.target.value)}
          >
            {environments.map((env) => (
              <option key={env.id} value={env.id}>
                {env.label}
                {env.is_preset ? "" : " (custom)"}
              </option>
            ))}
          </select>
          {environment && (
            <p className="mt-1 text-xs text-slate-500">
              Region header: <code>{environment.region}</code>, taken from the environment.
            </p>
          )}
        </div>
        <div>
          <label className="label" htmlFor="m-mid">
            Merchant ID
          </label>
          <input
            id="m-mid"
            className="input"
            inputMode="numeric"
            value={form.merchantId}
            onChange={(e) => set("merchantId", e.target.value.replace(/\D/g, "").slice(0, 10))}
            placeholder="Up to 10 digits"
          />
        </div>
        <div>
          <label className="label" htmlFor="m-op">
            Operator ID <span className="font-normal text-slate-500">(optional)</span>
          </label>
          <input
            id="m-op"
            className="input"
            inputMode="numeric"
            value={form.operatorId}
            onChange={(e) => set("operatorId", e.target.value.replace(/\D/g, "").slice(0, 10))}
            placeholder="Not used by Remittance"
          />
        </div>
        <div>
          <label className="label" htmlFor="m-mode">
            <code>mode</code> header
          </label>
          <input
            id="m-mode"
            className="input"
            value={form.headerMode}
            onChange={(e) => set("headerMode", e.target.value)}
          />
        </div>
        <div>
          <label className="label" htmlFor="m-version">
            <code>version</code> header
          </label>
          <input
            id="m-version"
            className="input"
            value={form.headerVersion}
            onChange={(e) => set("headerVersion", e.target.value)}
          />
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <fieldset>
          <legend className="label">Remittance flow</legend>
          <div className="flex gap-2">
            {(["single", "double"] as const).map((flow) => (
              <button
                key={flow}
                type="button"
                className={form.remittanceFlow === flow ? "btn-primary" : "btn-ghost"}
                onClick={() => set("remittanceFlow", flow)}
              >
                {flow === "single" ? "Single API" : "Double API"}
              </button>
            ))}
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Ask your Simpaisa integration contact which one your MID is on.
          </p>
        </fieldset>
        <fieldset>
          <legend className="label">Signature hashing</legend>
          <div className="flex gap-2">
            {(["java", "prehashed"] as const).map((variant) => (
              <button
                key={variant}
                type="button"
                className={form.signatureVariant === variant ? "btn-primary" : "btn-ghost"}
                onClick={() => set("signatureVariant", variant)}
              >
                {variant === "java" ? "Java / C# (default)" : "Pre-hashed"}
              </button>
            ))}
          </div>
          <p className="mt-1 text-xs text-slate-500">
            The docs&apos; samples disagree. Switch to pre-hashed only if Simpaisa rejects
            the Java-style signature.
          </p>
        </fieldset>
      </div>

      <div>
        <label className="label" htmlFor="m-notes">
          Notes
        </label>
        <textarea
          id="m-notes"
          className="input"
          rows={2}
          value={form.notes}
          onChange={(e) => set("notes", e.target.value)}
        />
      </div>

      <div className="flex gap-2">
        <button type="button" className="btn-primary" disabled={busy} onClick={save}>
          {busy ? "Saving…" : merchant ? "Save merchant" : "Create merchant"}
        </button>
        {merchant && (
          <button type="button" className="btn-ghost" onClick={remove}>
            Delete
          </button>
        )}
      </div>
    </div>
  );
}
