import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { MerchantProfileForm } from "@/components/console/MerchantProfileForm";
import { KindBadge } from "@/components/console/Notice";
import { NotAdmin } from "@/components/console/NotAdmin";
import { getMerchant, listEnvironments, NotFoundError } from "@/lib/simpaisa/config";
import { getCurrentUser, isAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function MerchantPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getCurrentUser();
  if (!user) redirect(`/login?next=/remittance/settings/merchants/${id}`);
  if (!(await isAdmin(user.id))) return <NotAdmin title="Merchant profile" />;

  const merchant = await getMerchant(id).catch((error) => {
    if (error instanceof NotFoundError) notFound();
    throw error;
  });
  const environments = await listEnvironments("remittance");
  const environment = environments.find((e) => e.id === merchant.environment_id);
  // A merchant on another product's environment does not belong on this page.
  if (!environment) notFound();

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <Link href="/remittance/settings" className="text-sm text-slate-500 hover:underline">
          ← Remittance settings
        </Link>
        <h1 className="mt-1 flex items-center gap-3 text-2xl font-semibold tracking-tight">
          {merchant.name}
          <KindBadge kind={environment.kind} />
        </h1>
        <p className="mt-1 text-sm text-slate-500">
          MID <code>{merchant.merchant_id}</code>
          {" "}
          on <span className="font-mono">{environment.base_url}</span>
        </p>
      </div>

      <section className="card space-y-4">
        <h2 className="font-medium">Profile</h2>
        <MerchantProfileForm environments={environments} merchant={merchant} />
      </section>
    </div>
  );
}
