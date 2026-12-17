import type { Metadata } from "next";
import Link from "next/link";

import "./globals.css";
import { ProductNav, type RemittanceBadge } from "@/components/ProductNav";
import { SignOutButton } from "@/components/SignOutButton";
import { getActiveContextState } from "@/lib/simpaisa/config";
import { getCurrentUser, isAdmin } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Rafiq",
  description: "Rafiq — merchant console for Collection and Remittance.",
};

/**
 * Which environment Remittance is pointed at, for the badge on its menu.
 * Admins only, and never fatal: the header must render even before the
 * Simpaisa migrations have been run.
 */
async function remittanceBadge(): Promise<RemittanceBadge | null> {
  try {
    const { environment, merchant } = await getActiveContextState("remittance");
    if (!environment) return null;
    return {
      kind: environment.kind,
      region: environment.region,
      merchant: merchant ? `${merchant.name} · ${merchant.merchant_id}` : null,
    };
  } catch {
    return null;
  }
}

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await getCurrentUser();
  const admin = user ? await isAdmin(user.id) : false;
  const badge = admin ? await remittanceBadge() : null;

  return (
    <html lang="en">
      <body>
        <header className="border-b border-slate-200 dark:border-slate-800">
          <div className="mx-auto max-w-6xl px-4 pt-4">
            <div className="flex items-center gap-6 pb-3">
              <Link href="/collection" className="text-lg font-semibold tracking-tight">
                Rafiq
              </Link>
              <div className="ml-auto flex items-center gap-4 text-sm">
                {admin && (
                  <Link href="/logs" className="hover:underline">
                    API Logs
                  </Link>
                )}
                {user ? (
                  <SignOutButton />
                ) : (
                  <Link href="/login" className="btn-primary">
                    Sign in
                  </Link>
                )}
              </div>
            </div>
            <ProductNav signedIn={Boolean(user)} admin={admin} remittance={badge} />
          </div>
        </header>

        <main className="mx-auto max-w-6xl px-4 py-8">{children}</main>

        <footer className="mx-auto max-w-6xl px-4 py-10 text-xs text-slate-500">
          Collection runs over the mock Collection gateway (Easypaisa · JazzCash).
          Remittance calls Simpaisa directly.
        </footer>
      </body>
    </html>
  );
}
