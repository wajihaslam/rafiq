import { RemittanceCall } from "@/components/remittance/RemittanceCall";
import { RemittanceScreen } from "@/components/remittance/RemittanceScreen";

export const dynamic = "force-dynamic";

/**
 * Pakistan and Bangladesh resolve a beneficiary bank differently
 * (remittance/overview.md): PK lists bank IDs directly; BD lists bank codes,
 * then branches by code and routing number, which give the bank ID.
 */
export default function BanksPage() {
  return (
    <RemittanceScreen
      path="/remittance/banks"
      title="Banks"
      intro="Find the bank ID to use as beneficiaryBankId. Shown for the region of the active environment."
    >
      {({ environment, screenEnvironment }) =>
        environment.region === "BD" ? (
          <div className="space-y-10">
            <RemittanceCall operation="banks_bd" environment={screenEnvironment} />
            <RemittanceCall operation="banks_bd_code" environment={screenEnvironment} />
          </div>
        ) : environment.region === "PK" ? (
          <div className="space-y-10">
            <RemittanceCall operation="banks_pk" environment={screenEnvironment} />
            <RemittanceCall operation="fetch_account" environment={screenEnvironment} />
          </div>
        ) : (
          <p className="text-sm text-slate-500">
            The docs have no bank lookup for {environment.region}. Use the bank IDs your
            Simpaisa contact provides.
          </p>
        )
      }
    </RemittanceScreen>
  );
}
