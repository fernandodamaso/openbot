import type { BillingPaymentDueProduct } from "@openbot/contracts/billing";
import type { AppTextKey } from "@openbot/i18n";
import { For } from "solid-js";
import { Alert, AlertActions, AlertContent, AlertDescription, AlertIcon } from "../../alert";
import { Button } from "../../button";
import { TriangleAlert } from "../../icons";
import { useText } from "../../text";

const PRODUCT_TEXT = {
  server: "billing.paymentFailed",
  license: "billing.license.paymentFailed",
} as const satisfies Record<BillingPaymentDueProduct, AppTextKey>;

export interface PaymentDueNoticeProps {
  products: readonly BillingPaymentDueProduct[];
  busy: boolean;
  onUpdatePayment: () => void;
}

export function PaymentDueNotice(props: PaymentDueNoticeProps) {
  const { t } = useText();
  return (
    <Alert tone="warning" report={false} class="payment-due-notice" role="status">
      <AlertIcon>
        <TriangleAlert aria-hidden="true" />
      </AlertIcon>
      <AlertContent>
        <For each={props.products}>{(product) => <AlertDescription>{t(PRODUCT_TEXT[product])}</AlertDescription>}</For>
      </AlertContent>
      <AlertActions>
        <Button type="button" size="sm" disabled={props.busy} onClick={() => props.onUpdatePayment()}>
          {t("billing.action.updatePayment")}
        </Button>
      </AlertActions>
    </Alert>
  );
}
