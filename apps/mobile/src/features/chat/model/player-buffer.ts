import type { VideoPlayer } from "expo-video";
import { isAndroid } from "@/shared/lib/platform";

const MEGABYTE = 1024 * 1024;

const PLAYER_BUFFER_BYTES = {
  video: 32 * MEGABYTE,
  audio: 4 * MEGABYTE,
  poster: 16 * MEGABYTE,
} as const;

export function limitPlayerBuffer(player: VideoPlayer, use: keyof typeof PLAYER_BUFFER_BYTES): void {
  if (isAndroid) player.bufferOptions = { maxBufferBytes: PLAYER_BUFFER_BYTES[use] };
}
