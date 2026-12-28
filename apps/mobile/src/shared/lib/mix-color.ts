export function mixColor(base: string, color: string, share: number): string | null {
  const from = /^#([0-9a-f]{6})$/iu.exec(base.trim())?.[1];
  const to = /^#([0-9a-f]{6})$/iu.exec(color.trim())?.[1];
  if (!from || !to) return null;
  const a = Number.parseInt(from, 16);
  const b = Number.parseInt(to, 16);
  const channel = (shift: number) => {
    const start = (a >> shift) & 0xff;
    const end = (b >> shift) & 0xff;
    return Math.round(start + (end - start) * share)
      .toString(16)
      .padStart(2, "0");
  };
  return `#${channel(16)}${channel(8)}${channel(0)}`;
}
