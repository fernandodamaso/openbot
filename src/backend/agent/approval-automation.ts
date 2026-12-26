import type { ApprovalAutomationPreference } from "@openbot/contracts/ipc";
import { Effect } from "effect";

export interface ApprovalAutomationPolicy {
  autoApproves(agentId: string): boolean;
  set(input: {
    agentId: string;
    autoApprove: false;
  }): Effect.Effect<ApprovalAutomationPreference, { readonly cause: unknown }>;
}

export const NO_APPROVAL_AUTOMATION: ApprovalAutomationPolicy = {
  autoApproves: () => false,
  set: () => Effect.succeed({ defaultAutoApprove: false, autoApproveOverrides: {} }),
};
