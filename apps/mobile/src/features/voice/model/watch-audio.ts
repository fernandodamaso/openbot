import { create } from "zustand";
import { setHapticsQuiet } from "@/shared/lib/haptics";
import { speechNative } from "./speech-native";

const useWatchAudioState = create<{ active: boolean; notice: string | null }>(() => ({ active: false, notice: null }));

export function setWatchAudio(active: boolean): void {
  if (useWatchAudioState.getState().active === active) return;
  useWatchAudioState.setState(active ? { active, notice: null } : { active });
  setHapticsQuiet(active);
  speechNative?.setRemoteAudio?.(active);
}

export const watchAudioActive = (): boolean => useWatchAudioState.getState().active;

export const useWatchAudio = (): boolean => useWatchAudioState((state) => state.active);

export const useWatchVoiceNotice = (): string | null => useWatchAudioState((state) => state.notice);

export function showWatchVoiceNotice(notice: string | null): void {
  if (useWatchAudioState.getState().notice !== notice) useWatchAudioState.setState({ notice });
}
