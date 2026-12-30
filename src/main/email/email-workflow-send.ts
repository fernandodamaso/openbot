import type { EmailErrorCode } from "@openbot/contracts/ipc";
import { Effect } from "effect";
import type { MessagingPostFailure } from "../../backend/messaging/messaging-threads";
import type { WorkflowEmailSend } from "../../backend/workflows/email-matching";
import type { WorkflowEmailResult } from "../../backend/workflows/workflows";
import type { EmailError, EmailService, EmailWorkflowSendResult } from "./email-operations";

export function sendWorkflowEmail(
  email: Pick<EmailService, "settings" | "sendFromWorkflow">,
  accountId: string,
  send: WorkflowEmailSend,
): Effect.Effect<WorkflowEmailResult> {
  return email.settings().pipe(
    Effect.flatMap(
      ({ enabled }): Effect.Effect<WorkflowEmailResult, EmailError> =>
        enabled
          ? email.sendFromWorkflow({ accountId, ...send }).pipe(Effect.map(workflowEmailResult))
          : Effect.succeed({ failure: "email-off" }),
    ),
    Effect.catch((failure) => Effect.succeed<WorkflowEmailResult>({ failure: emailPostFailure(failure.code) })),
  );
}

function workflowEmailResult(result: EmailWorkflowSendResult): WorkflowEmailResult {
  if (result.ok) return { posted: true };
  if ("heldForSecret" in result)
    return { failure: result.heldForSecret === "draft-saved" ? "secret-in-drafts" : "secret-no-draft" };
  return { failure: emailPostFailure(result.error) };
}

function emailPostFailure(code: EmailErrorCode): MessagingPostFailure {
  switch (code) {
    case "missing":
      return "gone";
    case "auth":
    case "app-password":
    case "oauth-only":
    case "network":
    case "tls":
      return "not-running";
    case "timeout":
    case "maybe-sent":
      return "unknown";
    default:
      return "refused";
  }
}
