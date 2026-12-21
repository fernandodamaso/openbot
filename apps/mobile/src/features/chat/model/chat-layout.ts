export function chatContentIsVisible(
  contentHeight: number,
  viewportHeight: number,
  offset: number,
  obscuredHeight: number,
  tolerance = 2,
): boolean {
  "worklet";
  const bottomEdge = offset + viewportHeight - obscuredHeight;
  return bottomEdge + tolerance >= contentHeight;
}
