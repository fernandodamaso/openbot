import { fn } from "storybook/test";

export const whatsAppHandlers = () => ({
  onStartLink: fn(),
  onEndLink: fn(),
  onDisconnectNumber: fn(),
  onDisconnectAll: fn(),
  onReconnect: fn(),
  onSetEnabled: fn(),
  onSetOwnNumber: fn(),
  onSetWorkingMessage: fn(),
  onSetStatusReactions: fn(),
  onSetFailureNotices: fn(),
  onAddOrchestrator: fn(),
  loadGroups: fn(async () => []),
  onAddSender: fn(),
  onRemoveSender: fn(),
  onSetSenderReadOnly: fn(),
  onSetGroupEveryMessage: fn(),
  onAnswerRequest: fn(),
});
