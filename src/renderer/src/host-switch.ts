import { createEffect, createSignal } from "solid-js";

interface HostSwitchSettings {
  enabled: boolean;
}

interface HostSwitchPort {
  settings(): Promise<HostSwitchSettings>;
  setSettings(input: HostSwitchSettings): Promise<HostSwitchSettings>;
  onChanged(listener: () => void): () => void;
}

export interface HostSwitch {
  enabled: () => boolean | undefined;
  set: (enabled: boolean, port?: HostSwitchPort) => Promise<void>;
}

export function createHostSwitch(host: () => HostSwitchPort | undefined): HostSwitch {
  const [enabled, setEnabled] = createSignal<boolean | undefined>(undefined);
  let latestRead = 0;
  let staleRead = 0;
  let latestSave = 0;
  let shownPort: HostSwitchPort | undefined;
  const dropAnswers = () => {
    staleRead = ++latestRead;
    latestSave += 1;
  };
  createEffect(host, (current) => {
    dropAnswers();
    shownPort = current;
    setEnabled(undefined);
    if (!current) return;
    const read = () => {
      const request = ++latestRead;
      current.settings().then(
        (settings) => {
          if (request <= staleRead) return;
          staleRead = request;
          setEnabled(settings.enabled);
        },
        () => undefined,
      );
    };
    read();
    const stop = current.onChanged(read);
    return () => {
      dropAnswers();
      shownPort = undefined;
      stop();
    };
  });
  return {
    enabled,
    async set(next, port) {
      const target = port ?? host();
      if (!target) return;
      const request = port === undefined || port === shownPort ? ++latestSave : undefined;
      const earlierRead = latestRead;
      const settings = await target.setSettings({ enabled: next });
      if (request !== latestSave) return;
      staleRead = Math.max(staleRead, earlierRead);
      setEnabled(settings.enabled);
    },
  };
}
