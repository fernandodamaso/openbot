import {
  LOCAL_SERVER_ID,
  type ServerSummary,
  type SidebarLayoutAction,
  type SidebarLayoutSnapshot,
  type SidebarPinsSnapshot,
} from "@openbot/contracts/ipc";
import {
  SIDEBAR_FOLDER_PINS_CAPABILITY,
  SIDEBAR_PINS_CAPABILITY,
} from "@openbot/contracts/team-protocol/sidebar-pins-v1";
import { currentText } from "@openbot/ui/text";
import { createEffect, createMemo, createSignal } from "solid-js";
import { createSimpleContext } from "../../simple-context";
import { serverSupportsCapability } from "../servers/server-capabilities";
import { useServers } from "../servers/servers-context";
import {
  normalizeSidebarPeopleOrder,
  readSidebarPeopleOrder,
  type SidebarPeopleOrderByServer,
  writeSidebarPeopleOrder,
} from "./sidebar-people-order";
import { sidebarPort } from "./sidebar-port";
import { createSidebarPreferences } from "./sidebar-preferences";
import { defaultSidebarLayout } from "./sidebar-sections";

const Sidebar = createSimpleContext({
  name: "Sidebar",
  init: () => {
    const { servers, activeServerId, activeServerSupportsCapability, workspaceAccountId } = useServers();
    const accountPrefix = () => {
      const accountId = workspaceAccountId();
      return accountId ? `${accountId}:` : "";
    };
    const preferenceScope = (serverId: string) =>
      !serverId || serverId === LOCAL_SERVER_ID ? serverId : `${accountPrefix()}${serverId}`;
    const scopeServerId = (scope: string) =>
      scope.startsWith(accountPrefix()) ? scope.slice(accountPrefix().length) : scope;
    const scopeServer = (scope: string) =>
      preferenceScope(scopeServerId(scope)) === scope
        ? servers().find((server) => server.id === scopeServerId(scope))
        : undefined;

    const [sidebarLayout, setSidebarLayout] = createSignal<SidebarLayoutSnapshot>(defaultSidebarLayout());
    const [sidebarPeopleOrderByServer, setSidebarPeopleOrderByServer] = createSignal<SidebarPeopleOrderByServer>(
      readSidebarPeopleOrder(),
    );
    const preferences = createSidebarPreferences({
      scope: () => preferenceScope(activeServerId()),
      folderPinsSupported: () =>
        serverSupportsCapability(
          servers().find((server) => server.id === activeServerId()),
          SIDEBAR_FOLDER_PINS_CAPABILITY,
        ),
      sync: {
        supports: (scope) => serverSupportsCapability(scopeServer(scope), SIDEBAR_PINS_CAPABILITY),
        supportsFolderPins: (scope) => serverSupportsCapability(scopeServer(scope), SIDEBAR_FOLDER_PINS_CAPABILITY),
        read: (scope) => sidebarPort().agent.getSidebarPins(scopeServerId(scope)),
        set: (scope, pins) => sidebarPort().agent.setSidebarPins(pins, scopeServerId(scope)),
        seed: (scope, pins) => sidebarPort().agent.seedSidebarPins(pins, scopeServerId(scope)),
      },
    });

    const activeServerPreferences = () => ({ serverId: activeServerId(), scope: preferenceScope(activeServerId()) });
    function adoptServerPreferences({ serverId, scope }: { serverId: string; scope: string }): void {
      if (scope !== serverId) preferences.adoptScope(serverId, scope);
    }
    createEffect(activeServerPreferences, adoptServerPreferences);

    function syncActiveServerPins(): Promise<void> {
      adoptServerPreferences(activeServerPreferences());
      return preferences.syncActiveServerPins();
    }

    function receiveServerPins(serverId: string, snapshot: SidebarPinsSnapshot): void {
      preferences.receiveServerPins(preferenceScope(serverId), snapshot);
    }

    const sidebarPeopleOrder = createMemo(() => sidebarPeopleOrderByServer()[activeServerId()] ?? []);

    function loadLayout(server: ServerSummary | undefined): Promise<SidebarLayoutSnapshot | null> {
      if (server?.kind === "remote" && server.compatibility?.hostAppVersion === null) return Promise.resolve(null);
      return serverSupportsCapability(server, "sidebar-layout")
        ? sidebarPort().agent.getSidebarLayout()
        : Promise.resolve(defaultSidebarLayout());
    }

    async function applySidebarLayoutAction(action: SidebarLayoutAction): Promise<SidebarLayoutSnapshot> {
      if (!activeServerSupportsCapability("sidebar-layout")) {
        throw new Error(currentText().t("sidebar.section.layoutUnsupported"));
      }
      const layout = await sidebarPort().agent.mutateSidebarLayout(action);
      setSidebarLayout(layout);
      return layout;
    }

    async function mutateSidebarLayout(action: SidebarLayoutAction): Promise<void> {
      await applySidebarLayoutAction(action);
    }

    function reorderSidebarPeople(memberIds: string[]): void {
      const serverId = activeServerId();
      setSidebarPeopleOrderByServer((current) => {
        const order = normalizeSidebarPeopleOrder(memberIds);
        const next = { ...current };
        if (order.length > 0) next[serverId] = order;
        else delete next[serverId];
        writeSidebarPeopleOrder(next);
        return next;
      });
    }

    return {
      sidebarLayout,
      setSidebarLayout,
      loadLayout,
      mutateSidebarLayout,
      applySidebarLayoutAction,
      ...preferences,
      syncActiveServerPins,
      receiveServerPins,
      sidebarPeopleOrder,
      reorderSidebarPeople,
    };
  },
});

export const SidebarProvider = Sidebar.provider;
export const useSidebar = Sidebar.use;
