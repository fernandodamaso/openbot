import { appPort } from "../../app-port";
import { createSimpleContext } from "../../simple-context";
import { createPaymentDue } from "./payment-due";

export const { provider: PaymentDueProvider, use: usePaymentDue } = createSimpleContext({
  name: "PaymentDue",
  init: () => createPaymentDue(() => appPort().billing),
});
