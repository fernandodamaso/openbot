import { useEffect } from "react";
import { WatchVoiceSync } from "@/features/watch/watch-voice-sync";
import { closeDictation, useDictation } from "../model/dictation";
import { closeVoiceCall, useVoiceCall } from "../model/voice-call";
import { DictationActivitySync } from "./dictation-activity-sync";
import { DictationEdgeTab } from "./dictation-edge-tab";
import { DictationSession } from "./dictation-session";
import { VoiceCallActivitySync } from "./voice-call-activity-sync";
import { VoiceCallEdgeTab } from "./voice-call-edge-tab";
import { VoiceCallSession } from "./voice-call-session";

export function VoiceCallHost() {
  const request = useVoiceCall((state) => state.request);
  const dictation = useDictation((state) => state.request);
  useEffect(
    () => () => {
      closeVoiceCall();
      closeDictation();
    },
    [],
  );
  return (
    <>
      {dictation ? <DictationSession key={dictation.id} request={dictation} /> : null}
      <DictationActivitySync />
      <DictationEdgeTab />
      {request && !dictation ? <VoiceCallSession key={request.id} request={request} /> : null}
      <WatchVoiceSync />
      <VoiceCallActivitySync />
      <VoiceCallEdgeTab />
    </>
  );
}
