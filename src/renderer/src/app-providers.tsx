import {
  type ChatWindowTarget,
  type DashboardWindowTarget,
  type EmailWindowTarget,
  LOCAL_SERVER_ID,
} from "@openbot/contracts/ipc";
import { UnsavedEditsReport } from "@openbot/ui/unsaved-edits";
import type { JSX } from "@solidjs/web";
import { createEffect, createMemo, type ParentProps, Show, untrack } from "solid-js";
import { AnsweredPromptsProvider } from "./answered-prompts";
import { AppBootstrap } from "./app-bootstrap";
import { appPort } from "./app-port";
import { AddAccountScreen } from "./features/account/AddAccountScreen";
import { AuthProvider } from "./features/account/account-context";
import { AgentTasksProvider } from "./features/agent-tasks/agent-tasks-context";
import { AgentThreadsProvider } from "./features/agent-threads/agent-threads-context";
import { AgentActionsProvider } from "./features/agents/agent-actions";
import { AgentEventBridge } from "./features/agents/agent-event-bridge";
import { AgentReadTrackingProvider } from "./features/agents/agent-read-tracking";
import { AgentsProvider } from "./features/agents/agents-context";
import { PaymentDueProvider } from "./features/billing/payment-due-context";
import { BrowserTabsProvider } from "./features/browser/browser-context";
import { ServerBrowserWindowBridge } from "./features/browser/ServerBrowserWindowBridge";
import { ChannelsProvider } from "./features/channels/channels-context";
import { ChatChartProvider } from "./features/conversation/chat-chart";
import { readStoredComposerDrafts } from "./features/conversation/composer-draft-storage";
import { ConversationProvider } from "./features/conversation/conversation-context";
import {
  closeBrowserWindowWithServerScope,
  createServerConversationState,
  createStableConversationState,
  followBrowserWindowEvents,
} from "./features/conversation/conversation-controller";
import { ConversationControllerProvider } from "./features/conversation/conversation-controller-context";
import { DirectMessagesProvider } from "./features/conversation/direct-messages-context";
import { createRemovedServerForgetting, PendingSendBridge } from "./features/conversation/PendingSendBridge";
import { CreditModelsProvider, createCreditModels } from "./features/credits/credits-context";
import { CustomAgentsProvider } from "./features/custom-agents/custom-agents-context";
import { CustomProvidersProvider } from "./features/custom-providers/custom-providers-context";
import { ProviderDetectionProvider } from "./features/custom-providers/provider-detection-context";
import { DynamicIslandBridge } from "./features/dynamic-island/dynamic-island-bridge";
import { DynamicIslandProvider } from "./features/dynamic-island/dynamic-island-context";
import { SetupProvider } from "./features/onboarding/onboarding-context";
import { RemoteDesktopProvider } from "./features/remote-desktop/remote-desktop-context";
import { RestartServer } from "./features/servers/RestartServer";
import { ServerScopeProvider } from "./features/servers/server-scope";
import { ServerSelectionProvider } from "./features/servers/server-selection";
import { ServerSettingsProvider } from "./features/servers/server-settings";
import { ServerSwitchProvider } from "./features/servers/server-switch";
import { ServersProvider, useServers } from "./features/servers/servers-context";
import { SettingsProvider } from "./features/settings/settings-context";
import { SidebarProvider } from "./features/sidebar/sidebar-context";
import { PresenceProvider } from "./features/team/team-context";
import { notifyTeamTyping } from "./features/team/team-typing";
import { reportUnsavedEdits, trackUnsavedEdits } from "./features/updates/unsaved-work";
import { UpdatesProvider } from "./features/updates/updates-context";
import { WhatsNewProvider } from "./features/updates/whats-new-context";
import { UsageProvider } from "./features/usage/usage-context";
import { WindowPageProvider } from "./features/window/window-page-context";
import { WrappedProvider } from "./features/wrapped/wrapped-context";
import { I18nProvider } from "./i18n-context";
import { LayoutProvider } from "./layout";
import { NavigationProvider } from "./navigation";
import { PlatformProvider, usePlatform } from "./platform";
import { ProvidersProvider } from "./providers";
import { TurnsProvider } from "./turns";
import { UiErrorsProvider } from "./ui-errors";

export interface AppProps {
  landingPreview?: boolean | undefined;
  peopleEnabled?: boolean | undefined;
  chatWindow?: ChatWindowTarget | null | undefined;
  emailWindow?: EmailWindowTarget | null | undefined;
  dashboardWindow?: DashboardWindowTarget | null | undefined;
}

export function AppProviders(props: ParentProps<AppProps>): JSX.Element {
  const secondaryWindow = Boolean(props.chatWindow || props.emailWindow || props.dashboardWindow);
  const stableConversation = createStableConversationState(
    { onTypingChange: secondaryWindow ? () => undefined : notifyTeamTyping },
    !secondaryWindow,
    readStoredComposerDrafts(!secondaryWindow),
  );
  if (!secondaryWindow) followBrowserWindowEvents(stableConversation);
  if (props.landingPreview !== true) trackUnsavedEdits();
  const creditModels = createCreditModels(() => appPort().credits.getCatalog());
  return (
    <PlatformProvider
      landingPreview={props.landingPreview}
      peopleEnabled={props.peopleEnabled}
      chatWindow={props.chatWindow}
      emailWindow={props.emailWindow}
      dashboardWindow={props.dashboardWindow}
    >
      <I18nProvider>
        <AuthProvider>
          <SetupProvider>
            <WhatsNewProvider>
              <SettingsProvider>
                <LayoutProvider>
                  <UpdatesProvider>
                    <CustomProvidersProvider>
                      <ServersProvider>
                        <CustomAgentsProvider>
                          <ProviderDetectionProvider>
                            <DynamicIslandProvider>
                              <ServerSettingsProvider>
                                <RemoteDesktopProvider>
                                  <ServerSwitchProvider>
                                    <AnsweredPromptsProvider>
                                      <UiErrorsProvider>
                                        <UsageProvider>
                                          <CreditModelsProvider models={creditModels}>
                                            <PaymentDueProvider>
                                              <WindowPageProvider>
                                                <AgentReadTrackingProvider>
                                                  <Show when={!secondaryWindow}>
                                                    <AppBootstrap />
                                                    <AddAccountScreen />
                                                  </Show>
                                                  <RestartServer />
                                                  <ChatChartProvider>
                                                    <ServerScopeBoundary stableConversation={stableConversation}>
                                                      <UnsavedEditsReport value={reportUnsavedEdits}>
                                                        {props.children}
                                                      </UnsavedEditsReport>
                                                    </ServerScopeBoundary>
                                                  </ChatChartProvider>
                                                </AgentReadTrackingProvider>
                                              </WindowPageProvider>
                                            </PaymentDueProvider>
                                          </CreditModelsProvider>
                                        </UsageProvider>
                                      </UiErrorsProvider>
                                    </AnsweredPromptsProvider>
                                  </ServerSwitchProvider>
                                </RemoteDesktopProvider>
                              </ServerSettingsProvider>
                            </DynamicIslandProvider>
                          </ProviderDetectionProvider>
                        </CustomAgentsProvider>
                      </ServersProvider>
                    </CustomProvidersProvider>
                  </UpdatesProvider>
                </LayoutProvider>
              </SettingsProvider>
            </WhatsNewProvider>
          </SetupProvider>
        </AuthProvider>
      </I18nProvider>
    </PlatformProvider>
  );
}

function ServerScopeBoundary(props: ParentProps<ScopedConversationProps>): JSX.Element {
  const { activeServerId, accountChanges, workspaceAccountId } = useServers();
  const scope = createMemo(() => `${accountChanges()}\0${activeServerId()}`);
  createEffect(workspaceAccountId, (accountId) => {
    if (accountId) untrack(() => props.stableConversation.openAccountDrafts(accountId));
  });
  createRemovedServerForgetting(untrack(() => props.stableConversation));
  return (
    <Show keyed when={scope()}>
      <ScopedProviders stableConversation={props.stableConversation}>{props.children}</ScopedProviders>
    </Show>
  );
}

interface ScopedConversationProps {
  stableConversation: ReturnType<typeof createStableConversationState>;
}

function ScopedProviders(props: ParentProps<ScopedConversationProps>): JSX.Element {
  const platform = usePlatform();
  const { activeServerId, activeServer } = useServers();
  const serverId = untrack(activeServerId);
  const keepSidePanelFiles = !platform.secondaryWindow && serverId === LOCAL_SERVER_ID;
  if (!platform.secondaryWindow) closeBrowserWindowWithServerScope(props.stableConversation);
  const conversationController = {
    ...props.stableConversation,
    ...createServerConversationState(keepSidePanelFiles, serverId),
  };
  return (
    <ConversationControllerProvider controller={conversationController}>
      <PresenceProvider>
        <DirectMessagesProvider>
          <AgentsProvider>
            <ChannelsProvider>
              <ProvidersProvider>
                <TurnsProvider>
                  <AgentTasksProvider>
                    <AgentThreadsProvider>
                      <ConversationProvider>
                        <BrowserTabsProvider>
                          <SidebarProvider>
                            <NavigationProvider>
                              <ServerSelectionProvider>
                                <AgentActionsProvider>
                                  <ServerScopeProvider>
                                    <PendingSendBridge />
                                    <Show when={activeServer()}>
                                      <AgentEventBridge />
                                    </Show>
                                    <Show when={!platform.secondaryWindow}>
                                      <DynamicIslandBridge />
                                      <ServerBrowserWindowBridge />
                                    </Show>
                                    <WrappedProvider>{props.children}</WrappedProvider>
                                  </ServerScopeProvider>
                                </AgentActionsProvider>
                              </ServerSelectionProvider>
                            </NavigationProvider>
                          </SidebarProvider>
                        </BrowserTabsProvider>
                      </ConversationProvider>
                    </AgentThreadsProvider>
                  </AgentTasksProvider>
                </TurnsProvider>
              </ProvidersProvider>
            </ChannelsProvider>
          </AgentsProvider>
        </DirectMessagesProvider>
      </PresenceProvider>
    </ConversationControllerProvider>
  );
}
