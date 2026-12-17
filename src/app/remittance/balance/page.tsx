import { RemittanceCall } from "@/components/remittance/RemittanceCall";
import { RemittanceScreen } from "@/components/remittance/RemittanceScreen";

export const dynamic = "force-dynamic";

export default function BalancePage() {
  return (
    <RemittanceScreen
      path="/remittance/balance"
      title="Balance"
      intro="Total, available and on-hold balance, and the per-remittance limit if one is set."
    >
      {({ screenEnvironment }) => <RemittanceCall operation="balance" environment={screenEnvironment} />}
    </RemittanceScreen>
  );
}
