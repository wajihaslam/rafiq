import Link from "next/link";
import { redirect } from "next/navigation";

import { NotAdmin } from "@/components/console/NotAdmin";
import { KindBadge } from "@/components/console/Notice";
import { serverEnv } from "@/lib/env";
import { listClientCertificates } from "@/lib/simpaisa/certs";
import { getActiveContextState } from "@/lib/simpaisa/config";
import { listSigningKeys } from "@/lib/simpaisa/keys";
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

  // What a Send needs. Shown up front so a missing piece is not discovered on Send.
  const [keys, certs] = merchant
    ? await Promise.all([
        listSigningKeys(merchant.id).catch(() => null),
        listClientCertificates(merchant.id).catch(() => null),
      ])
    : [null, null];
  const settings = merchant ? `/remittance/settings/merchants/${merchant.id}` : "/remittance/settings";
  const checks: { ok: boolean; label: string; fix?: string; optional?: boolean }[] = [
    { ok: Boolean(environment), label: "Active environment", fix: "/remittance/settings" },
    { ok: Boolean(merchant), label: "Active merchant", fix: "/remittance/settings" },
    {
      ok: Boolean(serverEnv.simpaisaKek()),
      label: "SIMPAISA_KEK set on the server (encrypts private keys)",
    },
    {
      ok: keys === null ? false : keys.some((k) => k.is_active),
      label: keys === null ? "Signing keys (run migration 0012 first)" : "Active signing key (needed for FX, register, remit, verify title)",
      fix: settings,
    },
    {
      ok: certs === null ? false : certs.some((c) => c.is_active),
      label: environment?.requires_mtls ? "Client certificate (required on this environment)" : "Client certificate (only needed for production)",
      fix: settings,
      optional: !environment?.requires_mtls,
    },
  ];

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

      <section className="card space-y-2">
        <h2 className="font-medium">Ready to send?</h2>
        <ul className="space-y-1 text-sm">
          {checks.map((c) => (
            <li key={c.label} className="flex items-center gap-2">
              <span
                className={
                  c.ok
                    ? "text-emerald-600"
                    : c.optional
                      ? "text-slate-400"
                      : "text-rose-600"
                }
              >
                {c.ok ? "✓" : c.optional ? "–" : "✗"}
              </span>
              <span>{c.label}</span>
              {!c.ok && c.fix && (
                <Link href={c.fix} className="text-xs underline">
                  Fix
                </Link>
              )}
            </li>
          ))}
        </ul>
        <p className="text-xs text-slate-500">
          GET calls (purposes, banks, inquiry, balance) need only an environment and a merchant.
        </p>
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
