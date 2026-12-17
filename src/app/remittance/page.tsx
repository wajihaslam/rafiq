import Link from "next/link";
import { redirect } from "next/navigation";

import { NotAdmin } from "@/components/console/NotAdmin";
import { KindBadge } from "@/components/console/Notice";
import { getActiveContextState } from "@/lib/simpaisa/config";
import { getCurrentUser, isAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const SCREENS = [
  { href: "/remittance/fx", title: "FX rate", text: "Rate, fees and final amount for a quantity (signed POST)." },
  { href: "/remittance/purposes", title: "Payment purposes", text: "The purpose codes your MID accepts." },
  { href: "/remittance/banks", title: "Banks", text: "PK bank and wallet IDs, BD bank codes and branches, PK account title check." },
  { href: "/remittance/initiate", title: "Remit (single)", text: "Sender, beneficiary and amount in one signed call." },
  { href: "/remittance/double", title: "Remit (double)", text: "Register the remitter and beneficiary, then remit against the reference." },
  { href: "/remittance/inquiry", title: "Inquiry", text: "Status of a remittance by reference: remitted, rejected or pending." },
  { href: "/remittance/balance", title: "Balance", text: "Total, available and on-hold balance." },
];

export default async function RemittanceOverviewPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/remittance");
  if (!(await isAdmin(user.id))) return <NotAdmin title="Remittance" />;

  const { environment, merchant } = await getActiveContextState("remittance");

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Remittance</h1>
        <p className="mt-1 text-sm text-slate-500">
          Call the Simpaisa Remittance APIs. Every screen shows the exact request
          (headers and signed body) before you send it, and the response after.
        </p>
      </div>

      <section className="card flex flex-wrap items-center gap-3 text-sm">
        {environment ? (
          <>
            <KindBadge kind={environment.kind} />
            <span className="font-mono">{environment.base_url}</span>
            <span className="text-slate-500">·</span>
            {merchant ? (
              <span>
                {merchant.name} · MID <code>{merchant.merchant_id}</code> · {merchant.remittance_flow} flow
              </span>
            ) : (
              <span className="text-amber-700 dark:text-amber-400">No merchant selected</span>
            )}
          </>
        ) : (
          <span className="text-amber-700 dark:text-amber-400">No environment selected</span>
        )}
        <Link href="/remittance/settings" className="ml-auto underline">
          Change in Settings
        </Link>
      </section>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {SCREENS.map((s) => (
          <Link key={s.href} href={s.href} className="card block hover:border-brand-500">
            <h2 className="font-medium">{s.title}</h2>
            <p className="mt-1 text-sm text-slate-500">{s.text}</p>
          </Link>
        ))}
      </div>
    </div>
  );
}
