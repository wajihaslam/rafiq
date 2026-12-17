import { RemittanceCall } from "@/components/remittance/RemittanceCall";
import { RemittanceScreen } from "@/components/remittance/RemittanceScreen";

export const dynamic = "force-dynamic";

export default function FxPage() {
  return (
    <RemittanceScreen
      path="/remittance/fx"
      title="FX rate"
      intro="The rate, fees and final amount for a quantity. Ask your Simpaisa contact whether FX is enabled for your MID."
    >
      {({ screenEnvironment }) => (
        <RemittanceCall
          operation="fx"
          environment={screenEnvironment}
          initialValues={{ fromCurrency: "USD", toCurrency: "PKR", quantity: "100.0" }}
        />
      )}
    </RemittanceScreen>
  );
}
