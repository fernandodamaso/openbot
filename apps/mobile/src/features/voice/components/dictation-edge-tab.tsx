import { useMemo } from "react";
import { useSharedValue } from "react-native-reanimated";
import { useText } from "@/shared/lib/text";
import { ArrowUp, X } from "@/shared/ui/icons";
import { useDictation } from "../model/dictation";
import { dictationStatus } from "../model/dictation-status";
import { useVoiceCall } from "../model/voice-call";
import { openDictationChat } from "../model/voice-call-link";
import { ActionButton, type EdgeTabContent, EdgeTabPresence, MuteButton } from "./voice-call-edge-tab";

export function DictationEdgeTab() {
  const { t } = useText();
  const request = useDictation((state) => state.request);
  const live = useDictation((state) => state.live);
  const display = useDictation((state) => state.display);
  const chatShown = useVoiceCall((state) => request !== null && state.shown.includes(request.key));
  const composerShows = request?.source === "composer" && chatShown && live?.muted !== true;
  const visible = request !== null && display !== null && !composerShows;
  const idleLevel = useSharedValue(0);
  const content = useMemo((): EdgeTabContent | null => {
    if (!request || !display) return null;
    const recording = live?.stage === "recording";
    return {
      display,
      startedAt: request.startedAt,
      phase: dictationStatus(live, t),
      muted: live?.muted ?? false,
      busy: live === null || live.stage === "finishing" || live.stage === "sending" || live.phase === "starting",
      level: live?.level ?? idleLevel,
      openLabel: t("mobile.settings.shortcuts.send.openChat"),
      onOpen: openDictationChat,
      actions: ({ ink, background, accent }) =>
        live && recording ? (
          <>
            <MuteButton muted={live.muted} ink={ink} background={background} onPress={live.toggleMute} />
            <ActionButton label={t("mobile.chat.dictation.cancel")} ink={ink} fill={null} onPress={live.cancel}>
              <X color={ink} size={18} />
            </ActionButton>
            <ActionButton
              label={t("mobile.chat.composer.send")}
              ink={ink}
              fill={accent?.fill ?? null}
              onPress={live.send}
            >
              <ArrowUp color={accent?.glyph ?? ink} size={18} />
            </ActionButton>
          </>
        ) : null,
    };
  }, [request, live, display, idleLevel, t]);
  return <EdgeTabPresence content={content} visible={visible} />;
}
