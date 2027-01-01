import { INPUT_LIMITS } from "../input-limits";
import { isDynamicRecord, isString } from "../runtime-values";
import { CHANNEL_ROUTES } from "./channels-v1";
import { teamRoutePathname } from "./route-pathname";
import type { TeamProtocolV2Json } from "./webrtc-framing";

export function withChannelVoiceRecording(
  path: string,
  projected: TeamProtocolV2Json,
  source: unknown,
): TeamProtocolV2Json {
  if (teamRoutePathname(path) !== CHANNEL_ROUTES.command || !isDynamicRecord(projected) || projected.type !== "send")
    return projected;
  if (!isDynamicRecord(source) || source.voiceRecordingDraftId === undefined) return projected;
  const id = source.voiceRecordingDraftId;
  if (!isString(id) || id.length === 0 || id.length > INPUT_LIMITS.identifier)
    throw new Error("Invalid channel voice recording.");
  return { ...projected, voiceRecordingDraftId: id };
}
