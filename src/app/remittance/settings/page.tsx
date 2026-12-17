import Link from "next/link";
import { redirect } from "next/navigation";

import { ActiveContextForm } from "@/components/console/ActiveContextForm";
import { EnvironmentsCard } from "@/components/console/EnvironmentsCard";
import { NotAdmin } from "@/components/console/NotAdmin";
import { KindBadge } from "@/components/console/Notice";
import {
  getActiveContextState,
  listEnvironments,
  listMerchants,
} from "@/lib/simpaisa/config";
import { getCurrentUser, isAdmin } from "@/lib/supabase/server";

/** Read per request; switching environment must show up on the next load. */
export const dynamic = "force-dynamic";

/**
 * Remittance settings: Simpaisa environments, merchant profiles and which of
 * them the Remittance screens use. Collection has its own page at
 * /collection/settings; the two products share no configuration.
 */
export default async function RemittanceSettingsPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/remittance/settings");
  if (!(await isAdmin(user.id))) return <NotAdmin title="Remittance settings" />;

  const [environments, allMerchants, active] = await Promise.all([
    listEnvironments("remittance").catch(() => null),
    listMerchants().catch(() => []),
    getActiveContextState("remittance"),
  ]);

  if (environments === null) {
    return (
      <div className="max-w-3xl space-y-4">
        <h1 className="text-2xl font-semibold tracking-tight">Remittance settings</h1>
        <p className="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
          The Simpaisa tables are missing. Run migration{" "}
          <code>0011_simpaisa_environments_merchants.sql</code>.
        </p>
      </div>
    );
  }

  // Only merchants provisioned on a Remittance environment belong here.
  const environmentById = new Map(environments.map((e) => [e.id, e]));
  const merchants = allMerchants.filter((m) => environmentById.has(m.environment_id));

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Remittance settings</h1>
        <p className="mt-1 text-sm text-slate-500">
          Which Simpaisa environment the Remittance screens call, and as which
          merchant. Changes apply to the next call, with no redeploy.
        </p>
      </div>

      <section className="card space-y-3">
        <h2 className="font-medium">Active environment and merchant</h2>
        <p className="text-sm text-slate-500">
          Every Remittance screen calls this environment as this merchant.
        </p>
        <ActiveContextForm
          product="remittance"
          environments={environments}
          merchants={merchants}
          activeEnvironmentId={active.environment?.id ?? null}
          activeMerchantId={active.merchant?.id ?? null}
        />
      </section>

      <section className="card space-y-3">
        <h2 className="font-medium">Environments</h2>
        <EnvironmentsCard product="remittance" environments={environments} />
      </section>

      <section className="card space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-medium">Merchant profiles</h2>
          <Link href="/remittance/settings/merchants/new" className="btn-ghost">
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
                  <Link
                    href={`/remittance/settings/merchants/${m.id}`}
                    className="font-medium hover:underline"
                  >
                    {m.name}
                  </Link>
                  <span className="text-slate-500">
                    MID {m.merchant_id}
                    {env ? ` · ${env.region}` : ""} · {m.remittance_flow} flow
                  </span>
                  {active.merchant?.id === m.id && (
                    <span className="ml-auto rounded-full bg-brand-600 px-2 py-0.5 text-xs font-medium text-white">
                      In use
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
