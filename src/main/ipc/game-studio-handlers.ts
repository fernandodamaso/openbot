import {
  type GameEngineStatus,
  isStudioProject,
  isStudioShareResult,
  parseGameAppInput,
  parseStudioCaptureArea,
  parseStudioHistoryInput,
  parseStudioRemoteExportInput,
  parseStudioShareInput,
  type SaveGameAppResult,
  type StudioHistoryResult,
  type StudioRemoteExportInput,
  type StudioShareResult,
} from "@openbot/contracts/game-studio";
import type { ChatWindowTarget } from "@openbot/contracts/ipc";
import { isStudioAppResult, parseStudioAppInput, type StudioAppResult } from "@openbot/contracts/studio-apps";
import {
  isStudioExploreHostResult,
  isStudioExploreRecordRemixResult,
  parseStudioExploreHostInput,
  parseStudioExploreListInput,
  parseStudioExploreRecordRemixInput,
  readStudioExploreList,
  type StudioExploreHostResult,
  type StudioExploreListResult,
  type StudioExploreRecordRemixResult,
  studioExploreListPath,
  studioExploreRemixPath,
} from "@openbot/contracts/studio-explore";
import { STUDIO_APPS_CAPABILITY, STUDIO_APPS_ROUTE } from "@openbot/contracts/team-protocol/studio-apps-v1";
import { STUDIO_EXPLORE_CAPABILITY, STUDIO_EXPLORE_ROUTE } from "@openbot/contracts/team-protocol/studio-explore-v1";
import { STUDIO_HISTORY_CAPABILITY } from "@openbot/contracts/team-protocol/studio-history-v1";
import { STUDIO_SHARE_CAPABILITY, STUDIO_SHARE_ROUTE } from "@openbot/contracts/team-protocol/studio-share-v1";
import { sourceText } from "@openbot/i18n/source";
import { Effect } from "effect";
import type { IpcMainInvokeEvent, WebContents } from "electron";
import { type GameProject, gameProject } from "../../backend/agent/game-build";
import type { AgentService } from "../../backend/agent-service";
import { runCauseEffect } from "../../backend/effect-boundary";
import type { CentralAuthManager } from "../central-auth-manager";
import type { RemoteServerManager } from "../remote-server-manager";
import { agentRequest } from "./agent-inputs";
import { parseChatWindowTarget } from "./app-inputs";
import { authorizedHandler, eventHandler, type IpcGroupHandlers } from "./define-ipc-group";
import { routeToServer } from "./route-to-server";

const SHARE_TIMEOUT_MS = 180_000;
const EXPLORE_LIST_TIMEOUT_MS = 15_000;

function decodeExploreList(value: unknown): StudioExploreListResult {
  const list = readStudioExploreList(value);
  if (!list) throw new Error(sourceText("error.team.requestFailed"));
  return list;
}

function decodeExploreRemix(value: unknown): StudioExploreRecordRemixResult {
  if (isStudioExploreRecordRemixResult(value)) return value;
  throw new Error(sourceText("error.team.requestFailed"));
}

async function fetchPublicExploreList(url: string): Promise<StudioExploreListResult> {
  const response = await fetch(url, { method: "GET", signal: AbortSignal.timeout(EXPLORE_LIST_TIMEOUT_MS) });
  if (!response.ok) throw new Error(sourceText("error.team.requestFailed"));
  return decodeExploreList(await response.json());
}

interface GameStudioIpcDependencies {
  service: Pick<
    AgentService,
    | "copiedStudioApp"
    | "studioApp"
    | "studioExplore"
    | "studioHistory"
    | "studioShare"
    | "finishStudioGame"
    | "listAgents"
  >;
  centralAuth: Pick<CentralAuthManager, "hasSession" | "requestAuthorized" | "resolveApiUrl">;
  engineStatus: () => GameEngineStatus;
  saveApp: (project: GameProject, title: string, copied: boolean) => Promise<SaveGameAppResult>;
  exportWeb: (project: GameProject, title: string) => Promise<SaveGameAppResult>;
  exportRemoteWeb: (agentId: string, title: string, html: string) => Promise<SaveGameAppResult>;
  openExport: (agentId: string) => Promise<void>;
  remoteServers: Pick<RemoteServerManager, "knowsCapabilities" | "supportsCapability" | "request" | "studioHistory">;
  isGameWindow: (contents: WebContents) => boolean;
  windows: {
    targets: () => ChatWindowTarget[];
    open: (target: ChatWindowTarget) => void;
    close: (target: ChatWindowTarget) => Promise<void>;
    toggleFullScreen: (contents: WebContents) => void;
  };
}

export function gameStudioIpcHandlers({
  service,
  centralAuth,
  engineStatus,
  saveApp,
  exportWeb,
  exportRemoteWeb,
  openExport,
  remoteServers,
  isGameWindow,
  windows,
}: GameStudioIpcDependencies): Pick<IpcGroupHandlers, "gameStudio"> {
  const authorize = (event: IpcMainInvokeEvent) => {
    if (!isGameWindow(event.sender)) throw new Error(sourceText("error.backend.windowUnavailable"));
  };
  const resolveMediaUrl = (url: string | null): string | null =>
    url?.startsWith("/v1/") ? centralAuth.resolveApiUrl(url) : url;
  return {
    gameStudio: {
      engine: eventHandler((event) => {
        authorize(event);
        return engineStatus();
      }),
      capture: authorizedHandler(authorize, parseStudioCaptureArea, async (event, area) => {
        const zoom = event.sender.getZoomFactor();
        const picture = await event.sender.capturePage({
          x: Math.round(area.x * zoom),
          y: Math.round(area.y * zoom),
          width: Math.round(area.width * zoom),
          height: Math.round(area.height * zoom),
        });
        return new Uint8Array(picture.toPNG());
      }),
      openWindow: authorizedHandler(authorize, parseChatWindowTarget, (_event, target) => windows.open(target)),
      closeWindow: authorizedHandler(authorize, parseChatWindowTarget, (_event, target) => windows.close(target)),
      listWindows: eventHandler((event) => {
        authorize(event);
        return windows.targets();
      }),
      toggleFullScreen: eventHandler((event) => {
        authorize(event);
        windows.toggleFullScreen(event.sender);
      }),
      build: authorizedHandler(authorize, parseGameAppInput, (_event, { agentId }) =>
        Effect.runPromise(service.finishStudioGame(agentId)),
      ),
      saveApp: authorizedHandler(authorize, parseGameAppInput, (_event, { agentId }) => {
        const agent = service.listAgents().find((item) => item.id === agentId);
        return agent && isStudioProject(agent)
          ? saveApp(gameProject(agent), agent.name, service.copiedStudioApp(agentId))
          : { kind: "empty" };
      }),
      exportWeb: authorizedHandler(authorize, parseGameAppInput, (_event, { agentId }) => {
        const agent = service.listAgents().find((item) => item.id === agentId);
        return agent && isStudioProject(agent) ? exportWeb(gameProject(agent), agent.name) : { kind: "empty" };
      }),
      exportRemoteWeb: authorizedHandler(
        authorize,
        parseStudioRemoteExportInput,
        (_event, { agentId, title, html }: StudioRemoteExportInput) => exportRemoteWeb(agentId, title, html),
      ),
      openExport: authorizedHandler(authorize, parseGameAppInput, (_event, { agentId }) => openExport(agentId)),
      share: authorizedHandler(authorize, agentRequest(parseStudioShareInput), (_event, { payload, serverId }) =>
        routeToServer<StudioShareResult>(serverId, {
          local: () => runCauseEffect(service.studioShare(payload)),
          remote: (id) => {
            if (!remoteServers.supportsCapability(id, STUDIO_SHARE_CAPABILITY)) return { kind: "unavailable" };
            return runCauseEffect(
              remoteServers.request(
                id,
                STUDIO_SHARE_ROUTE,
                (value) => {
                  if (!isStudioShareResult(value)) throw new Error(sourceText("error.team.requestFailed"));
                  return value;
                },
                { method: "POST", body: payload, timeoutMs: SHARE_TIMEOUT_MS },
              ),
            );
          },
        }),
      ),
      app: authorizedHandler(authorize, agentRequest(parseStudioAppInput), (_event, { payload, serverId }) =>
        routeToServer<StudioAppResult>(serverId, {
          local: () => runCauseEffect(service.studioApp(payload)),
          remote: (id) => {
            if (!remoteServers.knowsCapabilities(id)) throw new Error(sourceText("error.team.requestFailed"));
            if (!remoteServers.supportsCapability(id, STUDIO_APPS_CAPABILITY)) return { kind: "unavailable" };
            return runCauseEffect(
              remoteServers.request(
                id,
                STUDIO_APPS_ROUTE,
                (value) => {
                  if (!isStudioAppResult(value)) throw new Error(sourceText("error.team.requestFailed"));
                  return value;
                },
                {
                  method: "POST",
                  body: payload,
                  ...(payload.kind === "copy" ? { timeoutMs: SHARE_TIMEOUT_MS } : {}),
                },
              ),
            );
          },
        }),
      ),
      exploreList: authorizedHandler(authorize, parseStudioExploreListInput, async (_event, query) => {
        const path = studioExploreListPath(query);
        const raw = centralAuth.hasSession()
          ? await runCauseEffect(centralAuth.requestAuthorized(path, { method: "GET" }, decodeExploreList))
          : await fetchPublicExploreList(centralAuth.resolveApiUrl(path));
        return {
          ...raw,
          items: raw.items.map((item) => ({
            ...item,
            coverUrl: resolveMediaUrl(item.coverUrl),
          })),
        };
      }),
      exploreRecordRemix: authorizedHandler(
        authorize,
        parseStudioExploreRecordRemixInput,
        async (_event, { appId, receiptId }) => {
          if (!centralAuth.hasSession()) return { ok: false };
          try {
            return await runCauseEffect(
              centralAuth.requestAuthorized(
                studioExploreRemixPath(appId),
                {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ receiptId }),
                },
                decodeExploreRemix,
              ),
            );
          } catch {
            return { ok: false };
          }
        },
      ),
      exploreHost: authorizedHandler(
        authorize,
        agentRequest(parseStudioExploreHostInput),
        async (_event, { payload, serverId }) => {
          const result = await routeToServer<StudioExploreHostResult>(serverId, {
            local: () => runCauseEffect(service.studioExplore(payload)),
            remote: (id) => {
              if (!remoteServers.supportsCapability(id, STUDIO_EXPLORE_CAPABILITY)) return { kind: "unavailable" };
              return runCauseEffect(
                remoteServers.request(
                  id,
                  STUDIO_EXPLORE_ROUTE,
                  (value) => {
                    if (!isStudioExploreHostResult(value)) throw new Error(sourceText("error.team.requestFailed"));
                    return value;
                  },
                  { method: "POST", body: payload, timeoutMs: SHARE_TIMEOUT_MS },
                ),
              );
            },
          });
          return result.kind === "published" ? { ...result, coverUrl: resolveMediaUrl(result.coverUrl) } : result;
        },
      ),
      history: authorizedHandler(authorize, agentRequest(parseStudioHistoryInput), (_event, { payload, serverId }) =>
        routeToServer<StudioHistoryResult>(serverId, {
          local: () => runCauseEffect(service.studioHistory(payload)),
          remote: (id) => {
            if (!remoteServers.supportsCapability(id, STUDIO_HISTORY_CAPABILITY)) return { kind: "unavailable" };
            return runCauseEffect(remoteServers.studioHistory(payload, id));
          },
        }),
      ),
    },
  };
}
