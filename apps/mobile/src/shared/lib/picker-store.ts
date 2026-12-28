import { create } from "zustand";

export function createPickerStore<Request>() {
  return create<{ request: Request | null; open: (request: Request) => void }>((set) => ({
    request: null,
    open: (request) => set({ request }),
  }));
}
