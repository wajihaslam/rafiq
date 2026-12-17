"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";

import type {
  MerchantProfile,
  SimpaisaEnvironment,
  SimpaisaProduct,
} from "@/lib/simpaisa/types";
import { callApi, KindBadge, Notice, type NoticeValue } from "./Notice";

/**
 * Chooses the environment, and then a merchant on that environment. The list
 * of merchants follows the environment, because a sandbox MID is meaningless
 * on the production host and the other way round.
 */
export function ActiveContextForm({
  product,
  environments,
  merchants,
  activeEnvironmentId,
  activeMerchantId,
}: {
  product: SimpaisaProduct;
  environments: SimpaisaEnvironment[];
  merchants: MerchantProfile[];
  activeEnvironmentId: string | null;
  activeMerchantId: string | null;
}) {
  const router = useRouter();
  const [environmentId, setEnvironmentId] = useState(activeEnvironmentId ?? "");
  const [merchantId, setMerchantId] = useState(activeMerchantId ?? "");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<NoticeValue | null>(null);

  const environment = environments.find((e) => e.id === environmentId) ?? null;
  const candidates = useMemo(
    () => merchants.filter((m) => m.environment_id === environmentId),
    [merchants, environmentId],
  );
  const dirty =
    environmentId !== (activeEnvironmentId ?? "") || merchantId !== (activeMerchantId ?? "");

  async function save() {
    if (environment?.kind === "production") {
      const sure = window.confirm(
        `Switch ${product} to PRODUCTION (${environment.base_url})? Calls from the console will then move real money.`,
      );
      if (!sure) return;
    }
    setBusy(true);
    setNotice(null);
    const result = await callApi<{ merchant: MerchantProfile | null }>("/api/console/active", {
      method: "PUT",
      json: {
        product,
        environmentId: environmentId || null,
        merchantProfileId: merchantId || null,
      },
    });
    setBusy(false);
    if (!result.ok) {
      setNotice({ tone: "error", text: result.message });
      return;
    }
    setNotice({
      tone: result.data.merchant ? "info" : "warn",
      text: result.data.merchant
        ? `Saved. ${product} now runs as ${result.data.merchant.name} (${result.data.merchant.merchant_id}).`
        : "Saved, but no merchant is selected, so calls stay blocked until you pick one.",
    });
    router.refresh();
  }

  return (
    <div className="space-y-4">
      <Notice notice={notice} />
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor={`active-env-${product}`}>
            Environment
          </label>
          <select
            id={`active-env-${product}`}
            className="input"
            value={environmentId}
            onChange={(e) => {
              setEnvironmentId(e.target.value);
              // A merchant on the old environment can't be used on the new one.
              const stillValid = merchants.some(
                (m) => m.id === merchantId && m.environment_id === e.target.value,
              );
              if (!stillValid) setMerchantId("");
            }}
          >
            <option value="">— none —</option>
            {environments.map((env) => (
              <option key={env.id} value={env.id}>
                {env.label}
                {env.is_preset ? "" : " (custom)"}
              </option>
            ))}
          </select>
          {environment && (
            <p className="mt-1.5 flex items-center gap-2 text-xs text-slate-500">
              <KindBadge kind={environment.kind} />
              <span className="break-all font-mono">{environment.base_url}</span>
            </p>
          )}
        </div>
        <div>
          <label className="label" htmlFor={`active-merchant-${product}`}>
            Merchant
          </label>
          <select
            id={`active-merchant-${product}`}
            className="input"
            value={merchantId}
            disabled={!environmentId}
            onChange={(e) => setMerchantId(e.target.value)}
          >
            <option value="">— none —</option>
            {candidates.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name} · {m.merchant_id}
              </option>
            ))}
          </select>
          {environmentId && candidates.length === 0 && (
            <p className="mt-1.5 text-xs text-amber-700 dark:text-amber-400">
              No merchant is set up on this environment yet. Add one below.
            </p>
          )}
        </div>
      </div>
      <button type="button" className="btn-primary" disabled={busy || !dirty} onClick={save}>
        {busy ? "Saving…" : "Use this environment"}
      </button>
    </div>
  );
}
