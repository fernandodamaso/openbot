import { type AgentProviderId, agentProviderDescriptor } from "@openbot/contracts/ipc";
import { toast } from "@openbot/ui";
import type { ProviderCodeLoginState } from "@openbot/ui/components/ProviderCodeLoginDialog";
import { createSignal } from "solid-js";
import type { ProviderConnectionApi } from "../src/components/provider-connection-api";

export interface FakeConnectionOptions {
  finishAfterMs?: number;
  connect?: readonly AgentProviderId[];
  alternative?: readonly AgentProviderId[];
  browser?: (provider: AgentProviderId) => void | Promise<void>;
}

export function createFakeConnection(options: FakeConnectionOptions = {}): ProviderConnectionApi {
  const finishAfterMs = options.finishAfterMs ?? 6_000;
  const [provider, setProvider] = createSignal<AgentProviderId | null>(null);
  const [state, setState] = createSignal<ProviderCodeLoginState>({ phase: "starting" });
  const timers: number[] = [];

  function clear(): void {
    while (timers.length > 0) window.clearTimeout(timers.pop());
  }

  function start(next: AgentProviderId): void {
    clear();
    setProvider(next);
    setState({ phase: "starting" });
    timers.push(
      window.setTimeout(() => {
        if (next === "claude") {
          setState({
            phase: "paste",
            verificationUrl: "https://claude.com/cai/oauth/authorize?code=true",
            expiresAt: Date.now() + 10 * 60_000,
          });
          return;
        }
        setState({
          phase: "waiting",
          userCode: "KTQ4-B62MX",
          verificationUrl: "https://auth.openai.com/codex/device",
          expiresAt: Date.now() + 5 * 60_000,
        });
        if (finishAfterMs <= 0) return;
        timers.push(
          window.setTimeout(() => {
            setState({ phase: "verifying" });
            timers.push(
              window.setTimeout(() => {
                close();
                toast.success(`${agentProviderDescriptor(next).displayName} connected`, {
                  description: "Signed in as person@example.com.",
                });
              }, 1_200),
            );
          }, finishAfterMs),
        );
      }, 700),
    );
  }

  function close(): void {
    clear();
    setProvider(null);
  }

  const dialogProviders = options.connect ?? [];
  return {
    connectKind: (id) => (dialogProviders.includes(id) ? "dialog" : options.browser ? "browser" : null),
    alternativeKind: (id) => ((options.alternative ?? ["codex"]).includes(id) ? "code" : null),
    provider,
    state,
    connect: async (id) => {
      if (dialogProviders.includes(id)) start(id);
      else await options.browser?.(id);
    },
    alternative: start,
    useApp: () => null,
    closeUseApp: () => undefined,
    regionChoice: () => null,
    chooseRegion: () => undefined,
    submit: () => {
      const current = provider();
      setState({ phase: "verifying" });
      if (!current) return;
      timers.push(
        window.setTimeout(() => {
          close();
          toast.success(`${agentProviderDescriptor(current).displayName} connected`, {
            description: "Signed in as person@example.com.",
          });
        }, 1_200),
      );
    },
    signInWithCodeInstead: () => undefined,
    cancel: close,
    openVerificationUrl: () => undefined,
    openRelayPage: async () => undefined,
    pasteRelayAddress: async () => undefined,
    opener: () => null,
  };
}
