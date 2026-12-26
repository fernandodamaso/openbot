import { isBrowserDisplayRoute } from "./browser-navigation-v1";
import { isBrowserViewSessionRoute } from "./browser-view-v1";
import { decodeTeamProtocolV4CurrentHttpRequest, encodeTeamProtocolV4CurrentHttpResponse } from "./v4-adapter";
import { decodeTeamProtocolV4BaseCurrentEvent, encodeTeamProtocolV4BaseCurrentEvent } from "./v4-base-adapter";
import {
  isTeamWebRtcBodylessRoute,
  isTeamWebRtcRemoteViewerRoute,
  teamWebRtcBodylessRequest,
  teamWebRtcRemoteViewerResponse,
} from "./webrtc-bodyless-requests";
import { decodeTeamProtocolV2Json, type TeamProtocolV2EventFrame } from "./webrtc-framing";

export function decodeTeamProtocolV4WebRtcHttpRequest(
  method: string,
  path: string,
  value: unknown,
  options: { preserveSemanticTags?: boolean; agentCreateModel?: boolean } = {},
) {
  if (isBrowserDisplayRoute(method, path) || isBrowserViewSessionRoute(method, path)) return {};
  if (isTeamWebRtcBodylessRoute(method, path)) return teamWebRtcBodylessRequest(method, path, value);
  return decodeTeamProtocolV2Json(decodeTeamProtocolV4CurrentHttpRequest(method, path, value ?? {}, options));
}
export function encodeTeamProtocolV4WebRtcHttpResponse(
  method: string,
  path: string,
  status: number,
  value: unknown,
  options: { preserveSemanticTags?: boolean; preserveBrowserSecrets?: boolean } = {},
) {
  if (status === 204) return {};
  if (isTeamWebRtcRemoteViewerRoute(path)) return teamWebRtcRemoteViewerResponse(value);
  return decodeTeamProtocolV2Json(
    JSON.parse(encodeTeamProtocolV4CurrentHttpResponse(method, path, status, value ?? null, options)),
  );
}
export function createTeamProtocolV4Event(
  sequence: number,
  value: unknown,
  options: { preserveSemanticTags?: boolean; preserveBrowserSecrets?: boolean } = {},
): TeamProtocolV2EventFrame {
  const decoded = decodeTeamProtocolV4BaseCurrentEvent(value);
  if (decoded.kind !== "known") throw new Error("Invalid Team protocol v4 event.");
  const encoded = encodeTeamProtocolV4BaseCurrentEvent(decoded.event, options);
  if (!encoded) throw new Error("Invalid Team protocol v4 event.");
  return { version: 2, type: "event", sequence, payload: decodeTeamProtocolV2Json(JSON.parse(encoded)) };
}
