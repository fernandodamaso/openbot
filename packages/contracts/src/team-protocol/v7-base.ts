import { TEAM_PROTOCOL_CAPABILITY_LIMITS } from "./capability-limits";
import { createProviderAwareCodec } from "./provider-aware-codec";

export type {
  TeamProtocolProviderAwareEventDecodeResult as TeamProtocolV7BaseEventDecodeResult,
  TeamProtocolProviderAwareJsonObject as TeamProtocolV7BaseJsonObject,
  TeamProtocolProviderAwareJsonValue as TeamProtocolV7BaseJsonValue,
} from "./provider-aware-codec";
export { TEAM_PROTOCOL_ProviderAware_CAPABILITIES as TEAM_PROTOCOL_V7Base_CAPABILITIES } from "./provider-aware-codec";

const codec = createProviderAwareCodec({
  maximumCapabilities: TEAM_PROTOCOL_CAPABILITY_LIMITS[7],
  providers: ["codex", "claude", "grok", "opencode", "antigravity", "acp", "cursor", "cline", "pi", "muse"],
  authKinds: ["chatgpt", "claude", "grok", "opencode", "antigravity", "acp", "cursor", "cline", "pi", "muse"],
  agentModel: /^[A-Za-z0-9][A-Za-z0-9._:/[\],=-]{0,159}$/u,
});

export const decodeTeamProtocolV7BaseEvent = codec.decodeEvent;
export const encodeTeamProtocolV7BaseEvent = codec.encodeEvent;
export const decodeTeamProtocolV7BaseHttpRequest = codec.decodeHttpRequest;
export const decodeTeamProtocolV7BaseHttpResponse = codec.decodeHttpResponse;
