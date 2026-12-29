import type { AgentSummary } from "@openbot/contracts/ipc";
import { redactPostText, redactText } from "@openbot/logging";

type ProfileText = Pick<AgentSummary, "title" | "description">;

const MASK = "[redacted]";

export function readAgentText(payload: ProfileText & Pick<AgentSummary, "id">): string {
  const { title, description, ...setup } = payload;
  const profile = JSON.stringify({ title: redactPostText(title), description: redactPostText(description) });
  const maskedSetup = redactText(JSON.stringify(setup));
  return maskedSetup.startsWith("{") ? `${profile.slice(0, -1)},${maskedSetup.slice(1)}` : maskedSetup;
}

export function maskSavedOverProfile(
  saved: ProfileText,
  next: { [Field in keyof ProfileText]?: string | undefined },
): keyof ProfileText | null {
  if (savesReadMask(saved.description, next.description)) return "description";
  return savesReadMask(saved.title, next.title) ? "title" : null;
}

function savesReadMask(saved: string, next: string | undefined): boolean {
  if (!next?.includes(MASK)) return false;
  const savedWords = words(saved);
  const shownWords = words(redactPostText(saved));
  const nextWords = words(next);
  return savedWords.some((word) => {
    const count = occurrences(savedWords, word);
    return occurrences(shownWords, word) < count && occurrences(nextWords, word) < count;
  });
}

function words(text: string): string[] {
  return text.split(/\s+/u);
}

function occurrences(list: readonly string[], word: string): number {
  return list.filter((candidate) => candidate === word).length;
}
