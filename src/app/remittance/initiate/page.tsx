import { RemittanceCall } from "@/components/remittance/RemittanceCall";
import { RemittanceScreen } from "@/components/remittance/RemittanceScreen";

export const dynamic = "force-dynamic";

export default function InitiateSinglePage() {
  return (
    <RemittanceScreen
      path="/remittance/initiate"
      title="Remit (single API)"
      intro={
        <>
          Sender, beneficiary and amount in one signed call. A success answer means{" "}
          <strong>accepted</strong>, not paid: the outcome comes from Inquiry or the postback.
        </>
      }
    >
      {({ merchant, screenEnvironment }) => (
        <>
          {merchant.remittance_flow === "double" && (
            <p className="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
              {merchant.name} is set to the double API flow. Use Remit (double), unless
              Simpaisa says otherwise.
            </p>
          )}
          <RemittanceCall operation="initiate_single" environment={screenEnvironment} />
        </>
      )}
    </RemittanceScreen>
  );
}
