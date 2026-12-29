import { PaymentDueNotice } from "@openbot/ui/features/billing/PaymentDueNotice";
import { createEffect, Show } from "solid-js";
import type { PaymentDue } from "./payment-due";

export function PaymentDueBanner(props: { accountId: string; paymentDue: PaymentDue }) {
  createEffect(
    () => ({ accountId: props.accountId, paymentDue: props.paymentDue }),
    ({ accountId, paymentDue }) => paymentDue.follow(accountId),
  );

  return (
    <Show when={props.paymentDue.products().length > 0}>
      <PaymentDueNotice
        products={props.paymentDue.products()}
        busy={props.paymentDue.opening()}
        onUpdatePayment={() => void props.paymentDue.updatePayment()}
      />
    </Show>
  );
}
