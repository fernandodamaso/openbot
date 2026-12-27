import { editMentionDraft, mentionDraft } from "./chat-mentions";

export interface InlinePrediction {
  start: number;
  text: string;
}

export function withoutInlinePrediction(draft: string, prediction: InlinePrediction | null): string {
  if (!prediction) return draft;
  const { text } = mentionDraft(draft);
  const end = prediction.start + prediction.text.length;
  if (text.slice(prediction.start, end) !== prediction.text) return draft;
  return editMentionDraft(draft, text.slice(0, prediction.start) + text.slice(end));
}
