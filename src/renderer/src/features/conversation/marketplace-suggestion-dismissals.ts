import { createDismissalStore } from "./dismissal-store";

const { dismissals, save } = createDismissalStore("openbot:marketplace-suggestion-dismissals:v1", 200);

export function marketplaceSuggestionDismissed(messageId: string): boolean {
  return dismissals().includes(messageId);
}

export function dismissMarketplaceSuggestion(messageId: string, dismissed: boolean): void {
  const rest = dismissals().filter((id) => id !== messageId);
  save(dismissed ? [...rest, messageId] : rest);
}
