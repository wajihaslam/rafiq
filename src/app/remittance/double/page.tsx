import { DoubleFlow } from "@/components/remittance/DoubleFlow";
import { RemittanceScreen } from "@/components/remittance/RemittanceScreen";

export const dynamic = "force-dynamic";

export default function DoubleFlowPage() {
  return (
    <RemittanceScreen
      path="/remittance/double"
      title="Remit (double API)"
      intro="Register the remitter and beneficiary against a reference, then remit the amount against it."
    >
      {({ merchant, screenEnvironment }) => (
        <>
          {merchant.remittance_flow === "single" && (
            <p className="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
              {merchant.name} is set to the single API flow. Use Remit (single), unless
              Simpaisa says otherwise.
            </p>
          )}
          <DoubleFlow environment={screenEnvironment} />
        </>
      )}
    </RemittanceScreen>
  );
}
