import Link from "next/link";
import { redirect } from "next/navigation";

import { MerchantProfileForm } from "@/components/console/MerchantProfileForm";
import { NotAdmin } from "@/components/console/NotAdmin";
import { listEnvironments } from "@/lib/simpaisa/config";
import { getCurrentUser, isAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function NewMerchantPage({
  searchParams,
}: {
  searchParams: Promise<{ environment?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/remittance/settings/merchants/new");
  if (!(await isAdmin(user.id))) return <NotAdmin title="New merchant" />;

  const [{ environment }, all] = await Promise.all([
    searchParams,
    listEnvironments("remittance"),
  ]);
  // Put the requested environment first, so the form opens on it.
  const environments = environment
    ? [...all.filter((e) => e.id === environment), ...all.filter((e) => e.id !== environment)]
    : all;

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <Link href="/remittance/settings" className="text-sm text-slate-500 hover:underline">
          ← Remittance settings
        </Link>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">New merchant profile</h1>
        <p className="mt-1 text-sm text-slate-500">
          One Merchant ID on one environment. Sandbox and production MIDs are different, so
          each gets its own profile. Signing keys and client certificates are added on the
          next page.
        </p>
      </div>
      <section className="card">
        <MerchantProfileForm environments={environments} />
      </section>
    </div>
  );
}
