import { retryOperationIds } from "@openbot/team-client/retry-operation-id";

export const siteSlotPurchase = retryOperationIds(() => crypto.randomUUID());
