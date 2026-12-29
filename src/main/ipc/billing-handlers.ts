import {
  parseBillingPlanChangeRequest,
  parseBillingPlanMoveRequest,
  parseBillingPortalRequest,
  parseBillingStorageRequest,
} from "@openbot/contracts/billing";
import { parseBillingDetailsRequest } from "@openbot/contracts/billing-details";
import { runCauseEffect } from "../../backend/effect-boundary";
import { decodeWith } from "../account-service-platform";
import type { BillingDesktopService } from "../billing-service";
import { handler, type IpcGroupHandlers, payloadHandler } from "./define-ipc-group";

export function billingIpcHandlers({ billing }: { billing: BillingDesktopService }): Pick<IpcGroupHandlers, "billing"> {
  return {
    billing: {
      getState: handler(() => runCauseEffect(billing.getState())),
      getPaymentDue: handler(() => runCauseEffect(billing.getPaymentDue())),
      openPortal: payloadHandler(decodeWith(parseBillingPortalRequest, "error.billing.invalidRequest"), (request) =>
        runCauseEffect(billing.openPortal(request)),
      ),
      buyStorage: payloadHandler(decodeWith(parseBillingStorageRequest, "error.billing.invalidRequest"), (request) =>
        runCauseEffect(billing.buyStorage(request)),
      ),
      previewPlanChange: payloadHandler(
        decodeWith(parseBillingPlanChangeRequest, "error.billing.invalidRequest"),
        (request) => runCauseEffect(billing.previewPlanChange(request)),
      ),
      changePlan: payloadHandler(decodeWith(parseBillingPlanChangeRequest, "error.billing.invalidRequest"), (request) =>
        runCauseEffect(billing.changePlan(request)),
      ),
      requestPlanMove: payloadHandler(
        decodeWith(parseBillingPlanMoveRequest, "error.billing.invalidRequest"),
        (request) => runCauseEffect(billing.requestPlanMove(request)),
      ),
      getDetails: handler(() => runCauseEffect(billing.getDetails())),
      setDetails: payloadHandler(decodeWith(parseBillingDetailsRequest, "error.billing.detailsInvalid"), (request) =>
        runCauseEffect(billing.setDetails(request)),
      ),
    },
  };
}
