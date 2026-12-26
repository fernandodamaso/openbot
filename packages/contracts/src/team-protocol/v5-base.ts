import { createProviderAwareCodec } from "./provider-aware-codec";

export type {
  TeamProtocolProviderAwareEventDecodeResult as TeamProtocolV5BaseEventDecodeResult,
  TeamProtocolProviderAwareJsonObject as TeamProtocolV5BaseJsonObject,
  TeamProtocolProviderAwareJsonValue as TeamProtocolV5BaseJsonValue,
} from "./provider-aware-codec";

const codec = createProviderAwareCodec({
  providers: ["codex", "claude", "grok", "opencode", "antigravity", "acp"],
  authKinds: ["chatgpt", "claude", "grok", "opencode", "antigravity", "acp"],
  agentModel: /^[A-Za-z0-9][A-Za-z0-9._:/[\]-]{0,159}$/u,
});

export const decodeTeamProtocolV5BaseEvent = codec.decodeEvent;
export const encodeTeamProtocolV5BaseEvent = codec.encodeEvent;
export const decodeTeamProtocolV5BaseHttpRequest = codec.decodeHttpRequest;
export const decodeTeamProtocolV5BaseHttpResponse = codec.decodeHttpResponse;
