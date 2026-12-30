const shownCharts = new Map<symbol, () => void>();

export function registerChartTooltip(id: symbol, clear: () => void): () => void {
  shownCharts.set(id, clear);
  return () => {
    shownCharts.delete(id);
  };
}

export function clearChartTooltips(except?: symbol): void {
  for (const [id, clear] of shownCharts) if (id !== except) clear();
}
