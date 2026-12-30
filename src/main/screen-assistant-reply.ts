import type { ScreenAssistantView, ScreenInkMark, ScreenReplyPosition } from "@openbot/contracts/ipc";
import type { AssistantPlan } from "./screen-assistant-plan";

export interface ReplyLayout {
  replyPosition?: ScreenReplyPosition | undefined;
}

export type PlacedPlan = Omit<AssistantPlan, "replyPosition"> & ReplyLayout;

export interface ReplyStyle {
  size: number;
  color: string | null;
}

export const DEFAULT_REPLY_STYLE: ReplyStyle = { size: 18, color: null };

export function placedReply(
  view: ScreenAssistantView,
  plan: PlacedPlan,
  marks: readonly ScreenInkMark[],
  style: ReplyStyle,
  revision?: number,
): ScreenAssistantView["reply"] {
  const old = plan.clear || plan.actions || plan.reply !== undefined ? null : view.reply;
  const text = plan.reply === undefined ? old?.text : plan.reply;
  if (!text) return null;
  const anchor = plan.reply && plan.marks?.findLast((mark) => marks.some((item) => item.id === mark.id));
  const position =
    plan.replyPosition ?? old?.position ?? (anchor ? { kind: "mark" as const, id: anchor.id } : undefined);
  const replyRevision = plan.reply !== undefined ? revision : old?.revision;
  return {
    text,
    size: plan.size ?? old?.size ?? style.size,
    color: plan.color ?? old?.color ?? style.color,
    ...(replyRevision !== undefined ? { revision: replyRevision } : {}),
    ...(position && (position.kind !== "mark" || marks.some((mark) => mark.id === position.id)) ? { position } : {}),
  };
}

const DIGEST_LENGTH = 160;

function isDigest(reply: string) {
  return reply.length > DIGEST_LENGTH || reply.trim().includes("\n");
}

export function screenReplyLayout({
  reply,
  replyPosition,
  marks,
}: Pick<AssistantPlan, "reply" | "replyPosition" | "marks">): ReplyLayout {
  const besideNothing = !marks?.length && replyPosition?.kind === "near" && !!reply && isDigest(reply);
  return { replyPosition: besideNothing ? undefined : replyPosition };
}
