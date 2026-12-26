import { useText } from "@openbot/ui/text";
import { Match, Show, Switch } from "solid-js";
import { LatePage } from "../../LateScreen";
import {
  AgentUsagePanel,
  CrmPage,
  DashboardPage,
  EmailPage,
  GameStudioPage,
  LibraryPanel,
  TablesPage,
  WorkflowsPage,
} from "../../lazy-views";
import { SkillsMarketplace } from "../../WorkspaceOverlays";
import type { FollowUpSearch } from "../follow-ups/FollowUps";
import { SchedulePanel } from "../schedule/SchedulePanel";
import { useServers } from "../servers/servers-context";
import { UsageMachine } from "../usage/UsageMachine";
import { useUsage } from "../usage/usage-context";
import { CreditsPage } from "./CreditsPage";
import { SettingsPage } from "./SettingsPage";
import { type SettingsKind, useWindowPage } from "./window-page-context";

export function WindowPageView(props: { followUps: FollowUpSearch | undefined }) {
  const { t } = useText();
  const windowPage = useWindowPage();
  const usage = useUsage();
  const { servers } = useServers();
  const settingsKind = (): SettingsKind | null => {
    const page = windowPage.page();
    if (page === "settings") return "personal";
    return page === "server-settings" ? "server" : null;
  };
  const hostName = (serverId: string) =>
    servers().find((server) => server.id === serverId)?.name ?? t("app.page.serverFallback");
  return (
    <Show
      when={windowPage.page() !== "pricing"}
      fallback={<div class="window-page-portal" ref={windowPage.setPricingMount} />}
    >
      <Show when={windowPage.page() !== "credits"} fallback={<CreditsPage />}>
        <Show
          when={settingsKind() ? null : usage.state.serverId}
          fallback={
            <Show when={settingsKind()} keyed fallback={<SkillsMarketplace />}>
              {(kind) => <SettingsPage kind={kind} followUps={props.followUps} />}
            </Show>
          }
        >
          {(serverId) => (
            <Switch
              fallback={
                <LatePage onClose={usage.closeUsage}>
                  <AgentUsagePanel
                    serverId={serverId()}
                    hostName={hostName(serverId())}
                    agentId={usage.state.agentId}
                    onBack={usage.closeUsage}
                    machine={<UsageMachine serverId={serverId()} />}
                  />
                </LatePage>
              }
            >
              <Match when={usage.state.view === "schedule"}>
                <SchedulePanel serverId={serverId()} hostName={hostName(serverId())} onBack={usage.closeUsage} />
              </Match>
              <Match when={usage.state.view === "workflows"}>
                <LatePage onClose={usage.closeUsage}>
                  <WorkflowsPage serverId={serverId()} />
                </LatePage>
              </Match>
              <Match when={usage.state.view === "library"}>
                <LatePage onClose={usage.closeUsage}>
                  <LibraryPanel serverId={serverId()} />
                </LatePage>
              </Match>
              <Match when={usage.state.view === "game-studio"}>
                <Show when={serverId()} keyed>
                  {(id) => (
                    <LatePage onClose={usage.closeUsage}>
                      <GameStudioPage serverId={id} />
                    </LatePage>
                  )}
                </Show>
              </Match>
              <Match when={usage.state.view === "crm"}>
                <LatePage onClose={usage.closeUsage}>
                  <CrmPage serverId={serverId()} />
                </LatePage>
              </Match>
              <Match when={usage.state.view === "tables"}>
                <LatePage onClose={usage.closeUsage}>
                  <TablesPage serverId={serverId()} />
                </LatePage>
              </Match>
              <Match when={usage.state.view === "dashboard"}>
                <LatePage onClose={usage.closeUsage}>
                  <DashboardPage serverId={serverId()} />
                </LatePage>
              </Match>
              <Match when={usage.state.view === "email"}>
                <LatePage onClose={usage.closeUsage}>
                  <EmailPage serverId={serverId()} />
                </LatePage>
              </Match>
            </Switch>
          )}
        </Show>
      </Show>
    </Show>
  );
}
