import type { WorkflowSlackAction, WorkflowSlackEmoji } from "@openbot/contracts/ipc";
import type { AppTextKey } from "@openbot/i18n";
import { CirclePlus, Megaphone, MessageSquareReply } from "@openbot/ui";
import type { JSX } from "@solidjs/web";

export const ACTION_ICONS: Record<WorkflowSlackAction, () => JSX.Element> = {
  reply: () => <MessageSquareReply aria-hidden="true" />,
  post: () => <Megaphone aria-hidden="true" />,
  react: () => <CirclePlus aria-hidden="true" />,
};

export const EMOJI_LABEL = {
  "✅": "workflow.discord.emoji.check",
  "👀": "workflow.discord.emoji.eyes",
  "🎉": "workflow.discord.emoji.party",
  "❌": "workflow.discord.emoji.cross",
} as const satisfies Record<WorkflowSlackEmoji, AppTextKey>;
