import { createProviderAwareCodec } from "./provider-aware-codec";

export type {
  TeamProtocolProviderAwareEventDecodeResult as TeamProtocolV4BaseEventDecodeResult,
  TeamProtocolProviderAwareJsonObject as TeamProtocolV4BaseJsonObject,
  TeamProtocolProviderAwareJsonValue as TeamProtocolV4BaseJsonValue,
} from "./provider-aware-codec";

const codec = createProviderAwareCodec({
  providers: ["codex", "claude", "grok", "opencode"],
  authKinds: ["chatgpt", "claude", "grok", "opencode"],
  agentModel: /^[A-Za-z0-9][A-Za-z0-9._:/[\]-]{0,159}$/u,
});

export const decodeTeamProtocolV4BaseEvent = codec.decodeEvent;
export const encodeTeamProtocolV4BaseEvent = codec.encodeEvent;
export const decodeTeamProtocolV4BaseHttpRequest = codec.decodeHttpRequest;
export const decodeTeamProtocolV4BaseHttpResponse = codec.decodeHttpResponse;
