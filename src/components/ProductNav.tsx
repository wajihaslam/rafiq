"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

type Product = "collection" | "remittance";

interface Item {
  href: string;
  label: string;
  /** Who may see it. */
  show: "all" | "signed_in" | "admin";
}

/**
 * Each product has its own menu and its own settings. Nothing is shared
 * between them except the API log, which sits beside the account controls.
 */
const MENUS: Record<Product, Item[]> = {
  collection: [
    { href: "/collection", label: "Shop", show: "all" },
    { href: "/collection/plans", label: "Plans", show: "all" },
    { href: "/collection/payments", label: "Payments", show: "signed_in" },
    { href: "/collection/wallets", label: "Wallets", show: "signed_in" },
    { href: "/collection/settings", label: "Settings", show: "admin" },
  ],
  remittance: [
    { href: "/remittance", label: "Overview", show: "admin" },
    { href: "/remittance/fx", label: "FX rate", show: "admin" },
    { href: "/remittance/purposes", label: "Purposes", show: "admin" },
    { href: "/remittance/banks", label: "Banks", show: "admin" },
    { href: "/remittance/initiate", label: "Remit (single)", show: "admin" },
    { href: "/remittance/double", label: "Remit (double)", show: "admin" },
    { href: "/remittance/inquiry", label: "Inquiry", show: "admin" },
    { href: "/remittance/balance", label: "Balance", show: "admin" },
    { href: "/remittance/settings", label: "Settings", show: "admin" },
  ],
};

/** `/pay/jc/return` is the JazzCash return page: a Collection screen. */
function productFor(pathname: string): Product | null {
  if (pathname.startsWith("/remittance")) return "remittance";
  if (pathname.startsWith("/collection") || pathname.startsWith("/pay")) return "collection";
  return null;
}

export interface RemittanceBadge {
  kind: "sandbox" | "production";
  region: string;
  merchant: string | null;
}

export function ProductNav({
  signedIn,
  admin,
  remittance,
}: {
  signedIn: boolean;
  admin: boolean;
  remittance: RemittanceBadge | null;
}) {
  const pathname = usePathname();
  const active = productFor(pathname);

  const visible = (item: Item) =>
    item.show === "all" || (item.show === "signed_in" ? signedIn : admin);

  const tab = (product: Product, label: string) => (
    <Link
      href={`/${product}`}
      className={`border-b-2 px-1 pb-3 text-sm font-medium ${
        active === product
          ? "border-brand-600 text-brand-700 dark:text-brand-100"
          : "border-transparent text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
      }`}
    >
      {label}
    </Link>
  );

  /** Longest matching prefix wins, so "/collection" is not lit on "/collection/plans". */
  const current = active
    ? MENUS[active]
        .filter((i) => pathname === i.href || pathname.startsWith(`${i.href}/`))
        .sort((a, b) => b.href.length - a.href.length)[0]?.href
    : undefined;

  return (
    <div>
      <div className="flex items-end gap-6">
        {tab("collection", "Collection")}
        {tab("remittance", "Remittance")}
        <span
          className="cursor-not-allowed border-b-2 border-transparent px-1 pb-3 text-sm font-medium text-slate-400"
          title="Coming soon"
        >
          Disbursement <span className="text-xs">(soon)</span>
        </span>
      </div>

      {active && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-slate-200 py-3 text-sm dark:border-slate-800">
          {MENUS[active].filter(visible).map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className={
                current === item.href
                  ? "font-medium text-brand-700 dark:text-brand-100"
                  : "text-slate-600 hover:underline dark:text-slate-300"
              }
            >
              {item.label}
            </Link>
          ))}

          {active === "collection" && (
            <span className="ml-auto text-xs text-slate-500">Mock gateway</span>
          )}
          {active === "remittance" && admin && remittance && (
            <span className="ml-auto flex items-center gap-2 text-xs text-slate-500">
              <span
                className={`rounded-full px-2 py-0.5 font-medium ${
                  remittance.kind === "production"
                    ? "bg-rose-600 text-white"
                    : "bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200"
                }`}
              >
                {remittance.kind === "production" ? "Production" : "Sandbox"} · {remittance.region}
              </span>
              {remittance.merchant ?? "no merchant selected"}
            </span>
          )}
          {active === "remittance" && !admin && (
            <span className="text-slate-500">Remittance is limited to administrators.</span>
          )}
        </div>
      )}
    </div>
  );
}
