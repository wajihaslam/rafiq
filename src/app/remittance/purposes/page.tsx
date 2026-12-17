import { RemittanceCall } from "@/components/remittance/RemittanceCall";
import { RemittanceScreen } from "@/components/remittance/RemittanceScreen";

export const dynamic = "force-dynamic";

export default function PurposesPage() {
  return (
    <RemittanceScreen
      path="/remittance/purposes"
      title="Payment purposes"
      intro="The purpose codes your MID accepts. Every remittance needs one."
    >
      {({ screenEnvironment }) => <RemittanceCall operation="purposes" environment={screenEnvironment} />}
    </RemittanceScreen>
  );
}
