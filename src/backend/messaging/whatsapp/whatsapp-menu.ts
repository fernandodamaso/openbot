import type { MessageBody, MessageButton } from "../messaging-types";

export function whatsAppApprovalMenu(body: MessageBody) {
  const actions = new Set(body.buttons?.map((button) => button.action));
  if (!actions.has("decline")) return null;
  return actions.has("accept") ? "status.messaging.whatsappApprovalMenu" : "status.messaging.whatsappDenyMenu";
}

export function whatsAppAnswerButton(
  buttons: readonly MessageButton[] | undefined,
  approve: boolean,
): MessageButton | undefined {
  const decline = buttons?.find((button) => button.action === "decline");
  return approve ? (buttons?.find((button) => button.action === "accept") ?? decline) : decline;
}
