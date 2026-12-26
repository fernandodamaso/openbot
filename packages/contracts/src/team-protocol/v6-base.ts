import { createProviderAwareCodec } from "./provider-aware-codec";

export type {
  TeamProtocolProviderAwareEventDecodeResult as TeamProtocolV6BaseEventDecodeResult,
  TeamProtocolProviderAwareJsonObject as TeamProtocolV6BaseJsonObject,
  TeamProtocolProviderAwareJsonValue as TeamProtocolV6BaseJsonValue,
} from "./provider-aware-codec";

const codec = createProviderAwareCodec({
  providers: ["codex", "claude", "grok", "opencode", "antigravity", "acp", "cursor", "cline"],
  authKinds: ["chatgpt", "claude", "grok", "opencode", "antigravity", "acp", "cursor", "cline"],
  agentModel: /^[A-Za-z0-9][A-Za-z0-9._:/[\],=-]{0,159}$/u,
});

export const decodeTeamProtocolV6BaseEvent = codec.decodeEvent;
export const encodeTeamProtocolV6BaseEvent = codec.encodeEvent;
export const decodeTeamProtocolV6BaseHttpRequest = codec.decodeHttpRequest;
export const decodeTeamProtocolV6BaseHttpResponse = codec.decodeHttpResponse;
