export function rememberNewest(values: Set<string>, value: string, limit: number): void {
  values.delete(value);
  values.add(value);
  for (const oldest of values) {
    if (values.size <= limit) return;
    values.delete(oldest);
  }
}

export function rememberNewestEntry<V>(entries: Map<string, V>, key: string, value: V, limit: number): void {
  entries.delete(key);
  entries.set(key, value);
  for (const oldest of entries.keys()) {
    if (entries.size <= limit) return;
    entries.delete(oldest);
  }
}
