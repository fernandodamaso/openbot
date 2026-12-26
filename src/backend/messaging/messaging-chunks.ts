export const FENCE = "```";

const EMPTY_BLOCK = /(?:^|\n)([^\S\n]*`{3,}[\w+#.-]*)\s*$/u;

export function chunkMarkdown(text: string, limit: number): string[] {
  const reserve = FENCE.length + 1;
  const chunks: string[] = [];
  let current = "";
  let inFence = false;
  const flush = (piece: string) => {
    const empty = inFence ? EMPTY_BLOCK.exec(current) : null;
    const done = empty ? current.slice(0, empty.index) : inFence ? `${current}\n${FENCE}` : current;
    if (done.trim()) chunks.push(done);
    const opener = empty?.[1] ?? FENCE;
    current = inFence ? (opener.length + 1 + piece.length + reserve > limit ? FENCE : opener) : "";
  };
  for (const line of text.split("\n")) {
    const isFence = line.trimStart().startsWith(FENCE);
    const closes = inFence && line.trim() === FENCE;
    const pieces = line.length > limit - reserve * 2 ? hardSplit(line, limit - reserve * 2) : [line];
    for (const piece of closes ? [line] : pieces) {
      const next = current ? `${current}\n${piece}` : piece;
      if (next.length + ((inFence || isFence) && !closes ? reserve : 0) <= limit) current = next;
      else if (closes) current = `${current}\n${FENCE}`;
      else {
        flush(piece);
        current = current ? `${current}\n${piece}` : piece;
      }
    }
    if (isFence) inFence = !inFence;
  }
  if (current.trim() && current !== FENCE) chunks.push(current);
  return chunks.length ? chunks : [""];
}

function hardSplit(line: string, size: number): string[] {
  if (size <= 1) return line.split("");
  const parts: string[] = [];
  let start = 0;
  let used = 0;
  for (const point of line) {
    if (used + point.length > size) {
      parts.push(line.slice(start, start + used));
      start += used;
      used = 0;
    }
    used += point.length;
  }
  if (used) parts.push(line.slice(start));
  return parts;
}
