import type { OpenBotDesktopApi } from "@openbot/contracts/ipc";
import { vi } from "vitest";

type BridgeListener = (event: null, payload: unknown) => void;

vi.stubGlobal("window", { addEventListener: () => {}, location: { search: "" } });

const api: { current: OpenBotDesktopApi | null } = { current: null };

export const bridge = {
  api,
  invoke: vi.fn<(channel: string, ...args: unknown[]) => Promise<unknown>>(),
  listeners: new Map<string, Set<BridgeListener>>(),
};

export const electronMock = {
  contextBridge: {
    exposeInMainWorld: (_name: string, exposed: OpenBotDesktopApi) => {
      api.current = exposed;
    },
  },
  webUtils: {},
  ipcRenderer: {
    invoke: bridge.invoke,
    on: (channel: string, callback: BridgeListener) => {
      const listeners = bridge.listeners.get(channel) ?? new Set();
      listeners.add(callback);
      bridge.listeners.set(channel, listeners);
    },
    removeListener: (channel: string, callback: BridgeListener) => bridge.listeners.get(channel)?.delete(callback),
  },
};
