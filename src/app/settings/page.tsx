import { headers } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";

import { ActiveContextForm } from "@/components/console/ActiveContextForm";
import { EnvironmentsCard } from "@/components/console/EnvironmentsCard";
import { KindBadge } from "@/components/console/Notice";
import { GatewaySettingsForm } from "@/components/GatewaySettingsForm";
import { WebhookCatcherCard } from "@/components/WebhookCatcherCard";
import { publicEnv } from "@/lib/env";
import { getGatewayConfigState, readGatewaySettings } from "@/lib/settings";
import {
  getActiveContextState,
  listEnvironments,
  listMerchants,
} from "@/lib/simpaisa/config";
import { getCurrentUser, isAdmin } from "@/lib/supabase/server";

/**
 * The origin this page was actually served from, so the webhook URL is right
 * on localhost, on a tunnel and on a preview deployment alike.
 * `NEXT_PUBLIC_APP_URL` is only the fallback, for the case where the proxy
 * headers are missing.
 */
async function requestOrigin(): Promise<string> {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host");
  if (!host) return publicEnv.appUrl().replace(/\/+$/, "");
  const proto =
    h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

/** The configuration is read per request; never serve it from the route cache. */
export const dynamic = "force-dynamic";

function NotSet() {
  return <span className="text-amber-700 dark:text-amber-400">Not set</span>;
}

export default async function SettingsPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/settings");
  if (!(await isAdmin(user.id))) {
    return (
      <div className="max-w-2xl">
        <h1 className="text-2xl font-semibold tracking-tight">Configuration</h1>
        <p className="mt-2 text-sm text-slate-500">
          This page is limited to administrators. Ask one to set{" "}
          <code>profiles.is_admin</code> for your account.
        </p>
      </div>
    );
  }

  const [effective, row, origin, environments, merchants, remittance] = await Promise.all([
    getGatewayConfigState(),
    readGatewaySettings(),
    requestOrigin(),
    // An install that has not run migration 0011 yet still gets the page,
    // so the Collection settings below stay reachable.
    listEnvironments("remittance").catch(() => null),
    listMerchants().catch(() => []),
    getActiveContextState("remittance"),
  ]);
  const environmentById = new Map((environments ?? []).map((e) => [e.id, e]));

  /**
   * Reported separately because the two halves fail independently: a missing
   * tokenization merchant blocks saved wallets and subscription renewals while
   * ordinary payments keep working, and vice versa. One combined "not
   * configured" banner would misreport both cases.
   */
  const paymentsMissing = (["merchantId", "flow", "baseUrl"] as const).filter(
    (field) => effective[field] === null,
  );
  const walletsMissing = (["tokenizationMerchantId", "baseUrl"] as const).filter(
    (field) => effective[field] === null,
  );

  return (
    <div className="max-w-3xl space-y-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Configuration</h1>
        <p className="mt-1 text-sm text-slate-500">
          How this app talks to Simpaisa and to the mock Collection gateway.
          Changes apply to the next call — no redeploy — so they also change
          where live money goes.
        </p>
      </div>

      <section className="space-y-4">
        <h2 className="text-lg font-semibold tracking-tight">Simpaisa · Remittance</h2>

        {environments === null ? (
          <p className="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
            The Simpaisa tables are missing. Run migration{" "}
            <code>0011_simpaisa_environments_merchants.sql</code>.
          </p>
        ) : (
          <>
            <div className="card space-y-3">
              <h3 className="font-medium">Active environment and merchant</h3>
              <p className="text-sm text-slate-500">
                Every Remittance screen calls this environment as this merchant.
              </p>
              <ActiveContextForm
                product="remittance"
                environments={environments}
                merchants={merchants}
                activeEnvironmentId={remittance.environment?.id ?? null}
                activeMerchantId={remittance.merchant?.id ?? null}
              />
            </div>

            <div className="card space-y-3">
              <h3 className="font-medium">Environments</h3>
              <EnvironmentsCard product="remittance" environments={environments} />
            </div>

            <div className="card space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-medium">Merchant profiles</h3>
                <Link href="/settings/merchants/new" className="btn-ghost">
                  Add merchant
                </Link>
              </div>
              {merchants.length === 0 ? (
                <p className="text-sm text-slate-500">
                  None yet. A profile holds the Merchant ID Simpaisa gave you for one
                  environment, and its signing key and client certificate.
                </p>
              ) : (
                <ul className="divide-y divide-slate-100 text-sm dark:divide-slate-800">
                  {merchants.map((m) => {
                    const env = environmentById.get(m.environment_id);
                    return (
                      <li key={m.id} className="flex items-center gap-3 py-2">
                        {env && <KindBadge kind={env.kind} />}
                        <Link href={`/settings/merchants/${m.id}`} className="font-medium hover:underline">
                          {m.name}
                        </Link>
                        <span className="text-slate-500">
                          MID {m.merchant_id}
                          {env ? ` · ${env.region}` : ""} · {m.remittance_flow} flow
                        </span>
                        {remittance.merchant?.id === m.id && (
                          <span className="ml-auto rounded-full bg-brand-600 px-2 py-0.5 text-xs font-medium text-white">
                            In use
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </>
        )}
      </section>

      <h2 className="text-lg font-semibold tracking-tight">Collection · mock gateway</h2>

      {(paymentsMissing.length > 0 || walletsMissing.length > 0) && (
        <div className="space-y-2">
          {paymentsMissing.length > 0 && (
            <p className="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
              Payments are switched off until this is complete —{" "}
              {paymentsMissing.length === 3
                ? "nothing is configured yet"
                : `${paymentsMissing.length} value${paymentsMissing.length > 1 ? "s" : ""} still missing`}
              . Checkout will refuse rather than send a request that cannot
              succeed.
            </p>
          )}
          {walletsMissing.length > 0 && (
            <p className="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
              Saved wallets are switched off — wallet linking, direct charges
              and subscription renewals need the tokenization merchant.
            </p>
          )}
        </div>
      )}

      <GatewaySettingsForm
        effective={{
          merchantId: effective.merchantId,
          flow: effective.flow,
          tokenizationSequence: effective.tokenizationSequence,
          baseUrl: effective.baseUrl,
          merchants: effective.merchants,
        }}
        stored={{
          merchantIdOtp: row?.merchant_id_otp ?? null,
          merchantIdNonOtp: row?.merchant_id_non_otp ?? null,
          merchantIdTokenization: row?.merchant_id_tokenization ?? null,
          flow: row?.flow ?? null,
          tokenizationSequence: row?.tokenization_sequence ?? null,
          baseUrl: row?.base_url ?? null,
        }}
      />

      <dl className="card grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
        <dt className="text-slate-500">Payments use</dt>
        <dd>
          {effective.merchantId ?? <NotSet />}{" "}
          <span className="text-xs text-slate-500">({effective.source.merchantId})</span>
        </dd>
        <dt className="text-slate-500">Saved wallets use</dt>
        <dd>
          {effective.tokenizationMerchantId ?? <NotSet />}{" "}
          <span className="text-xs text-slate-500">
            ({effective.source.tokenizationMerchantId})
          </span>
        </dd>
        {/* The payment merchant that is not live is still worth showing: its
            absence is what a flow switch would run into. */}
        <dt className="text-slate-500">Standing by</dt>
        <dd>
          {effective.flow === null ? (
            <span className="text-slate-500">— no flow selected</span>
          ) : (
            <>
              {effective.merchants[effective.flow === "otp" ? "non_otp" : "otp"] ?? (
                <NotSet />
              )}{" "}
              <span className="text-xs text-slate-500">
                ({effective.flow === "otp" ? "Non-OTP" : "OTP"})
              </span>
            </>
          )}
        </dd>
        <dt className="text-slate-500">In use — Flow</dt>
        <dd>
          {effective.flow === null ? (
            <NotSet />
          ) : effective.flow === "otp" ? (
            "OTP"
          ) : (
            "Non-OTP"
          )}{" "}
          <span className="text-xs text-slate-500">({effective.source.flow})</span>
        </dd>
        <dt className="text-slate-500">In use — Wallet linking</dt>
        <dd>
          {effective.tokenizationSequence === "verify_only"
            ? "verify only — no initiate"
            : "initiate + verify"}
        </dd>
        <dt className="text-slate-500">In use — Base URL</dt>
        <dd className="break-all">
          {effective.baseUrl ?? <NotSet />}{" "}
          <span className="text-xs text-slate-500">({effective.source.baseUrl})</span>
        </dd>
        {/* A real endpoint, spelled out. The base URL is used verbatim and the
            path is appended, so seeing one worked example is the quickest way
            to catch a doubled or missing gateway prefix. */}
        <dt className="text-slate-500">Example endpoint</dt>
        <dd className="break-all font-mono text-xs">
          {effective.baseUrl ? (
            `${effective.baseUrl}/v2/wallets/transaction/verify`
          ) : (
            <NotSet />
          )}
        </dd>
        {row?.updated_at && (
          <>
            <dt className="text-slate-500">Last changed</dt>
            <dd>{new Date(row.updated_at).toLocaleString()}</dd>
          </>
        )}
      </dl>

      <WebhookCatcherCard url={`${origin}/api/webhooks/catch`} />

      <section className="card">
        <h2 className="font-medium">API call log</h2>
        <p className="mt-1 text-sm text-slate-500">
          Every gateway request and response, and every caught webhook, with
          headers and bodies.{" "}
          <Link href="/logs" className="underline">
            Open the log
          </Link>
          .
        </p>
      </section>
    </div>
  );
}
