declare const vi: {
  waitFor: (fn: () => void, options?: number | { timeout?: number; interval?: number }) => Promise<void>;
};

export async function testWaiting(): Promise<void> {
  await vi.waitFor(() => undefined);
  await vi.waitFor(() => undefined, { interval: 10 });
  await vi.waitFor(() => undefined, { timeout: 5000 }); // flag
  await vi.waitFor(() => undefined, 5000); // flag
}
