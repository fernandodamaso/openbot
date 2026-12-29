import { createHash } from "node:crypto";
import type { AgentSummary } from "@openbot/contracts/ipc";

export const DEFAULT_AVATAR_PNG_SIZE = 256;
export const MIN_AVATAR_PNG_SIZE = 32;
export const MAX_AVATAR_PNG_SIZE = 512;
export const DEFAULT_AVATAR_PNG_FRAMES = 1;
export const MAX_AVATAR_PNG_FRAMES = 16;
export const MAX_AVATAR_SPRITE_WIDTH = 4_096;

export type AgentAvatarState = "idle" | "working" | "needs-person";

const AVATAR_PNG_FORMAT_VERSION = "v1";

export const AVATAR_LOOP_SECONDS: Readonly<Record<AgentAvatarState, number>> = {
  idle: 2.4,
  working: 1.5,
  "needs-person": 1.5,
};

export interface AgentAvatarRenderOptions {
  size: number;
  state: AgentAvatarState;
  frames: number;
}

export type AgentAvatarIdentity = Pick<AgentSummary, "id" | "avatarSeed" | "avatarHue" | "avatarColor" | "avatarUrl">;

export function agentAvatarFps(state: AgentAvatarState, frames: number): number {
  if (frames <= 1) return 0;
  return Math.round((frames / AVATAR_LOOP_SECONDS[state]) * 10) / 10;
}

export function normalizeAvatarState(raw: string | null): AgentAvatarState | null {
  if (raw === null || raw === "idle" || raw === "ready" || raw === "queued") return "idle";
  if (raw === "working" || raw === "needs-person") return raw;
  return null;
}

export function agentAvatarVersion(
  agent: Pick<AgentAvatarIdentity, "avatarSeed" | "avatarHue" | "avatarColor" | "avatarUrl">,
): string {
  const source = [
    AVATAR_PNG_FORMAT_VERSION,
    agent.avatarUrl ?? "",
    agent.avatarSeed,
    agent.avatarHue === null ? "" : String(agent.avatarHue),
    agent.avatarColor ?? "",
  ].join("\0");
  return createHash("sha256").update(source).digest("hex").slice(0, 16);
}
