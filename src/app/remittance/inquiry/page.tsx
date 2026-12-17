import Link from "next/link";

import { FinalStateBadge, RemittanceCall } from "@/components/remittance/RemittanceCall";
import { RemittanceScreen } from "@/components/remittance/RemittanceScreen";
import { listRecentRemittances } from "@/lib/simpaisa/remittance/service";

export const dynamic = "force-dynamic";

export default async function InquiryPage({
  searchParams,
}: {
  searchParams: Promise<{ reference?: string }>;
}) {
  const { reference } = await searchParams;
  return (
    <RemittanceScreen
      path="/remittance/inquiry"
      title="Inquiry"
      intro="The status of a remittance by reference. Only remitted and rejected are final; anything else is pending."
    >
      {async ({ merchant, screenEnvironment }) => {
        const recent = await listRecentRemittances(merchant.id);
        return (
          <div className="space-y-8">
            <RemittanceCall
              key={reference ?? "blank"}
              operation="inquiry"
              environment={screenEnvironment}
              initialValues={reference ? { reference } : undefined}
            />

            <section className="card space-y-3">
              <h2 className="font-medium">Sent from this console · {merchant.name}</h2>
              {recent.length === 0 ? (
                <p className="text-sm text-slate-500">
                  Nothing yet. Remittances sent from the Remit screens appear here.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="text-xs text-slate-500">
                      <tr>
                        <th className="py-2 pr-3 font-medium">Reference</th>
                        <th className="py-2 pr-3 font-medium">State</th>
                        <th className="py-2 pr-3 font-medium">Amount</th>
                        <th className="py-2 pr-3 font-medium">Beneficiary</th>
                        <th className="py-2 pr-3 font-medium">Flow</th>
                        <th className="py-2 pr-3 font-medium">Sent</th>
                        <th className="py-2 font-medium" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {recent.map((r) => (
                        <tr key={r.id}>
                          <td className="py-2 pr-3 font-mono text-xs">{r.reference}</td>
                          <td className="py-2 pr-3">
                            <FinalStateBadge state={r.final_state} />
                            {r.raw_state && (
                              <span className="ml-2 text-xs text-slate-500">{r.raw_state}</span>
                            )}
                          </td>
                          <td className="py-2 pr-3">
                            {r.amount ?? "—"} {r.currency ?? ""}
                          </td>
                          <td className="py-2 pr-3">
                            {r.beneficiary_name ?? "—"}{" "}
                            <span className="text-xs text-slate-500">{r.beneficiary_account_masked}</span>
                          </td>
                          <td className="py-2 pr-3 text-xs">
                            {r.flow}
                            {r.stage === "registered" ? " · registered only" : ""}
                          </td>
                          <td className="py-2 pr-3 text-xs text-slate-500">
                            {new Date(r.created_at).toLocaleString()}
                          </td>
                          <td className="py-2 text-right">
                            <Link
                              href={`/remittance/inquiry?reference=${encodeURIComponent(r.reference)}`}
                              className="text-xs underline"
                            >
                              Inquire
                            </Link>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        );
      }}
    </RemittanceScreen>
  );
}
