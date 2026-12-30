import { isAndroid } from "@/shared/lib/platform";

const openers: (() => void)[] = [];
let pending = false;
let requested = false;
let held = false;
let takeInOpenSheet: (() => void) | null = null;

function flush(): void {
  const open = openers.at(-1);
  if (!pending || !open || held) return;
  pending = false;
  open();
}

export function openShareSheet(): void {
  if (isAndroid) {
    if (requested) return;
    requested = true;
    if (takeInOpenSheet) {
      takeInOpenSheet();
      return;
    }
  }
  pending = true;
  flush();
}

export function endShareSheetRequest(): void {
  requested = false;
}

export function holdShareSheet(): void {
  if (isAndroid) held = true;
}

export function releaseShareSheet(): void {
  held = false;
  flush();
}

export function setOpenShareSheet(take: () => void): () => void {
  takeInOpenSheet = take;
  return () => {
    if (takeInOpenSheet === take) takeInOpenSheet = null;
  };
}

export function setShareSheetOpener(next: () => void): () => void {
  openers.push(next);
  flush();
  return () => {
    const index = openers.lastIndexOf(next);
    if (index >= 0) openers.splice(index, 1);
  };
}
