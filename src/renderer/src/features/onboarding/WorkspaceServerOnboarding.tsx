import { Show } from "solid-js";
import { useAgents } from "../agents/agents-context";
import { agentsPort } from "../agents/agents-port";
import { useServerActions } from "../servers/server-actions";
import { useServerSwitch } from "../servers/server-switch";
import { useServers } from "../servers/servers-context";
import type { HostProviderSettings } from "../settings/ProviderSettingsSection";
import { useWindowPage } from "../window/window-page-context";
import { hostSetupProviderProps } from "./host-setup-provider-props";
import { useSetup } from "./onboarding-context";
import { ServerOnboarding } from "./ServerOnboarding";
import { chosenServerDefault, type ServerProviderChoice, saveServerDefault } from "./save-server-default";
import { useHostProviderSettings } from "./setup-provider-props";

export function WorkspaceServerOnboarding() {
  const { creationPreference, setServerSetupChoice } = useAgents();
  const { setupState } = useSetup();
  const { activeServer, servers } = useServers();
  const { previousServerId } = useServerSwitch();
  const { select } = useServerActions();
  const settings = useHostProviderSettings();
  const windowPage = useWindowPage();
  function continueWith(host: HostProviderSettings, choice: ServerProviderChoice) {
    const server = activeServer();
    if (server) void saveServerDefault(agentsPort().providerAdmin, server, host, choice);
    setServerSetupChoice(chosenServerDefault(creationPreference(), choice, host.customProviders));
  }
  function close() {
    const previous = previousServerId();
    const active = activeServer()?.id;
    const others = servers().filter((server) => server.id !== active);
    const target =
      others.find((server) => server.id === previous) ??
      others.find((server) => server.kind === "local") ??
      others.find((server) => !server.hidden);
    if (target) select(target.id);
    else setServerSetupChoice(setupState());
  }
  return (
    <Show when={settings()}>
      {(host) => (
        <ServerOnboarding
          serverName={activeServer()?.name ?? ""}
          setup={hostSetupProviderProps(host())}
          saved={creationPreference()}
          onContinue={(choice) => continueWith(host(), choice)}
          onClose={windowPage.conversationCovered() ? undefined : close}
        />
      )}
    </Show>
  );
}
