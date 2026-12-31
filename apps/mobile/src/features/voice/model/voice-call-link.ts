import { router } from "expo-router";
import { whenUnlocked } from "@/features/app-lock/model/app-lock";
import { useDictation } from "./dictation";
import { useVoiceCall, type VoiceCallTarget } from "./voice-call";

export const VOICE_CALL_LINK = "openbot://voice-call";

export const DICTATION_LINK = "openbot://dictation";

function isLinkTo(path: string, host: string): boolean {
  try {
    const url = new URL(path);
    return url.protocol === "openbot:" && url.host === host;
  } catch {
    return false;
  }
}

export const isVoiceCallLink = (path: string): boolean => isLinkTo(path, "voice-call");
export const isDictationLink = (path: string): boolean => isLinkTo(path, "dictation");

export function voiceCallRoute(initial: boolean): "/" | null {
  if (initial) return "/";
  setTimeout(openVoiceCallChat, 0);
  return null;
}

export function dictationRoute(initial: boolean): "/" | null {
  if (initial) return "/";
  setTimeout(openDictationChat, 0);
  return null;
}

function pushChat({ kind, id, serverId }: VoiceCallTarget): void {
  if (kind === "agent") router.push({ pathname: "/chat/[agentId]", params: { agentId: id, serverId } });
  else router.push({ pathname: "/channel/[channelId]", params: { channelId: id, serverId } });
}

export function openVoiceCallChat(): void {
  const { request, shown } = useVoiceCall.getState();
  if (!request || shown.includes(request.key)) return;
  whenUnlocked(() => {
    if (useVoiceCall.getState().request?.id === request.id) pushChat(request.target);
  });
}

export function openDictationChat(): void {
  const { request } = useDictation.getState();
  if (!request || useVoiceCall.getState().shown.includes(request.key)) return;
  whenUnlocked(() => {
    if (useDictation.getState().request?.id === request.id) pushChat(request.target);
  });
}
