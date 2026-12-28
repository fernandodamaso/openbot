import {
  decodeDetectedAgents,
  decodeDetectedModelServers,
  decodeDetectionSettings,
  decodeDiscoveredModels,
  PROVIDER_DETECTION_CAPABILITY,
  PROVIDER_DETECTION_ROUTES,
} from "@openbot/contracts/team-protocol/provider-detection-v1";
import { sourceText } from "@openbot/i18n/source";
import { Effect } from "effect";
import { runCauseEffect } from "../../backend/effect-boundary";
import type { ProviderDetection } from "../provider-detection";
import type { ProviderDetectionSettingsStore } from "../provider-detection-settings-store";
import type { RemoteServerManager } from "../remote-server-manager";
import { capabilityPost } from "./capability-post";
import type { IpcGroupHandlers } from "./define-ipc-group";
import { parseDiscoverModels, parseProviderDetectionSettings } from "./provider-detection-inputs";
import { scopedHandler, scopedQueryHandler } from "./scoped-handler";

export interface ProviderDetectionIpcDependencies {
  detection: ProviderDetection;
  settings: Pick<ProviderDetectionSettingsStore, "get" | "set">;
  remoteServers: Pick<RemoteServerManager, "request" | "supportsCapability">;
}

export function providerDetectionIpcHandlers({
  detection,
  settings,
  remoteServers,
}: ProviderDetectionIpcDependencies): Pick<IpcGroupHandlers, "providerDetection"> {
  const remote = capabilityPost(
    remoteServers,
    PROVIDER_DETECTION_CAPABILITY,
    sourceText("error.team.providerDetectionUnsupported"),
  );
  return {
    providerDetection: {
      scanModelServers: scopedQueryHandler({
        local: () => Effect.runPromise(detection.scanModelServers()),
        remote: (serverId) =>
          remote(serverId, PROVIDER_DETECTION_ROUTES.scanModelServers, decodeDetectedModelServers, {}),
      }),
      scanAgents: scopedQueryHandler({
        local: () => Effect.runPromise(detection.scanAgents()),
        remote: (serverId) => remote(serverId, PROVIDER_DETECTION_ROUTES.scanAgents, decodeDetectedAgents, {}),
      }),
      discoverModels: scopedHandler(parseDiscoverModels, {
        local: (input) => Effect.runPromise(detection.discoverModels(input)),
        remote: (input, serverId) =>
          remote(serverId, PROVIDER_DETECTION_ROUTES.discoverModels, decodeDiscoveredModels, input),
      }),
      getSettings: scopedQueryHandler({
        local: () => settings.get(),
        remote: (serverId) => remote(serverId, PROVIDER_DETECTION_ROUTES.settings, decodeDetectionSettings, {}),
      }),
      setSettings: scopedHandler(parseProviderDetectionSettings, {
        local: (next) => runCauseEffect(settings.set(next)),
        remote: (next, serverId) =>
          remote(serverId, PROVIDER_DETECTION_ROUTES.updateSettings, decodeDetectionSettings, next),
      }),
    },
  };
}
