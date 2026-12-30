import type { ScreenInkMark } from "@openbot/contracts/ipc";
import type { ScreenReplyPreview } from "@openbot/contracts/team-protocol/screen-assistant-v1";
import {
  type AssistantImageSize,
  type AssistantPlan,
  assistantPlan,
  type InspectRegion,
} from "./screen-assistant-plan";

function drawingMarks(plan: AssistantPlan | null): ScreenInkMark[] | null {
  if (!plan?.marks?.length || plan.mode !== "done" || plan.actions || plan.edits) return null;
  const ids = new Set<string>();
  for (const mark of plan.marks) {
    if (mark.kind === "pointer" || ids.has(mark.id)) return null;
    ids.add(mark.id);
  }
  return [...plan.marks];
}

function replyPreview(plan: AssistantPlan | null): ScreenReplyPreview | null {
  if (
    plan?.mode !== "done" ||
    !plan.reply?.trim() ||
    plan.marks?.length ||
    plan.actions ||
    plan.edits ||
    plan.clear ||
    plan.remove ||
    plan.check ||
    plan.size ||
    plan.color
  )
    return null;
  return { reply: plan.reply, ...(plan.replyPosition && { replyPosition: plan.replyPosition }) };
}

export function safeReplyPreview(preview: ScreenReplyPreview | null, redact: (text: string) => string) {
  if (!preview || redact(preview.reply) !== preview.reply) return null;
  const position = preview.replyPosition;
  return position?.kind === "mark" && redact(position.id) !== position.id ? null : preview;
}

export interface ScreenInkProgress {
  size: AssistantImageSize;
  display?: AssistantImageSize | undefined;
  region?: InspectRegion | undefined;
  show?: ((marks: ScreenInkMark[]) => void) | undefined;
  reply?: ((preview: ScreenReplyPreview | null) => void) | undefined;
  edits?: ((plan: AssistantPlan | null, text: string) => void) | undefined;
}

export function observeInk({ size, display, region, show, reply, edits }: ScreenInkProgress) {
  let previous = "";
  let previousReply = "";
  let previousEdits = "";
  return (prefix: string, redact: (text: string) => string) => {
    const plan = prefix ? assistantPlan(prefix, size, display, region) : null;
    if (edits) {
      const text = plan?.edits && redact(prefix) === prefix ? prefix : "";
      if (previousEdits !== text) {
        previousEdits = text;
        edits(text ? plan : null, text);
      }
    }
    if (show) {
      const marks = drawingMarks(plan);
      const safe = marks?.every(
        (mark) => redact(mark.id) === mark.id && (!mark.text || redact(mark.text) === mark.text),
      );
      const key = marks && safe ? JSON.stringify(marks) : "";
      if (previous !== key) {
        previous = key;
        show(key && marks ? marks : []);
      }
    }
    if (reply) {
      const preview = safeReplyPreview(replyPreview(plan), redact);
      const key = preview ? JSON.stringify(preview) : "";
      if (previousReply === key) return;
      previousReply = key;
      reply(preview);
    }
  };
}
