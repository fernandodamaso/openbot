export function formatCount(value: number, formatNumber: (n: number) => string): string {
  const bad = value.toLocaleString(); // flag
  const badLocale = value.toLocaleString("en-US"); // flag
  return `${bad}${badLocale}${formatNumber(value)}`;
}
