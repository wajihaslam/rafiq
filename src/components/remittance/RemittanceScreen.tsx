import Link from "next/link";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";

import { NotAdmin } from "@/components/console/NotAdmin";
import { getActiveContextState } from "@/lib/simpaisa/config";
import type { MerchantProfile, SimpaisaEnvironment } from "@/lib/simpaisa/types";
import { getCurrentUser, isAdmin } from "@/lib/supabase/server";
import type { ScreenEnvironment } from "./RemittanceCall";

export interface ScreenContext {
  environment: SimpaisaEnvironment;
  merchant: MerchantProfile;
  /** What the client components need to know about where calls go. */
  screenEnvironment: ScreenEnvironment;
}

/**
 * The frame of every Remittance screen: signed in, admin, and pointed at an
 * environment and merchant. Anything missing is explained here, with a link
 * to fix it, rather than as an error on Send.
 */
export async function RemittanceScreen({
  path,
  title,
  intro,
  children,
}: {
  path: string;
  title: string;
  intro: ReactNode;
  children: (context: ScreenContext) => ReactNode;
}) {
  const user = await getCurrentUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(path)}`);
  if (!(await isAdmin(user.id))) return <NotAdmin title={title} />;

  const { environment, merchant } = await getActiveContextState("remittance");

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        <div className="mt-1 text-sm text-slate-500">{intro}</div>
      </div>
      {environment && merchant ? (
        children({
          environment,
          merchant,
          screenEnvironment: {
            kind: environment.kind,
            baseUrl: environment.base_url,
            label: environment.label,
          },
        })
      ) : (
        <p className="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
          Remittance needs an active {environment ? "merchant" : "environment and merchant"}.{" "}
          <Link href="/remittance/settings" className="underline">
            Set it up in Remittance settings
          </Link>
          .
        </p>
      )}
    </div>
  );
}
