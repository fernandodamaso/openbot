const ENTRY_LIMIT = 20;

export function createEntryStore<T>() {
  const entries = new Map<string, T>();
  let entryCount = 0;
  return {
    store(entry: T): string {
      entryCount += 1;
      const id = String(entryCount);
      if (entries.size >= ENTRY_LIMIT) {
        const oldest = entries.keys().next();
        if (!oldest.done) entries.delete(oldest.value);
      }
      entries.set(id, entry);
      return id;
    },
    entry: (id: string | undefined): T | undefined => (id === undefined ? undefined : entries.get(id)),
  };
}
