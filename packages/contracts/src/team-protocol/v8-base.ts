import { TEAM_PROTOCOL_CAPABILITY_LIMITS } from "./capability-limits";
import { createProviderAwareCodec, decodeTeamProtocolSupportProviderAware } from "./provider-aware-codec";
import { TEAM_REASONING_EFFORTS_V2 } from "./reasoning-efforts-v2";

export type {
  TeamProtocolProviderAwareEventDecodeResult as TeamProtocolV8BaseEventDecodeResult,
  TeamProtocolProviderAwareJsonObject as TeamProtocolV8BaseJsonObject,
  TeamProtocolProviderAwareJsonValue as TeamProtocolV8BaseJsonValue,
} from "./provider-aware-codec";

export const decodeTeamProtocolSupportV8Base = (value: unknown) =>
  decodeTeamProtocolSupportProviderAware(value, TEAM_PROTOCOL_CAPABILITY_LIMITS[8]);

const codec = createProviderAwareCodec({
  maximumCapabilities: TEAM_PROTOCOL_CAPABILITY_LIMITS[8],
  providers: "open",
  authKinds: "open",
  agentModel: /^[A-Za-z0-9][A-Za-z0-9._:/[\],=-]{0,159}$/u,
  reasoningEfforts: TEAM_REASONING_EFFORTS_V2,
});

export const decodeTeamProtocolV8BaseEvent = codec.decodeEvent;
export const encodeTeamProtocolV8BaseEvent = codec.encodeEvent;
export const decodeTeamProtocolV8BaseHttpRequest = codec.decodeHttpRequest;
export const decodeTeamProtocolV8BaseHttpResponse = codec.decodeHttpResponse;
