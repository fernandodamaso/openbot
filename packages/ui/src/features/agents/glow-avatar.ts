import type { GlowTransition } from "@norbert_bodziony/bloub/glow";
import type { PlushTransition } from "@norbert_bodziony/bloub/plush";
import { avatarStyleForSeed } from "../../bloub-avatar";
import type { AgentProfile } from "../../data";

export function showsGlowAvatar(agent: Pick<AgentProfile, "avatarSeed" | "avatarUrl"> | undefined): boolean {
  return agent !== undefined && !agent.avatarUrl && avatarStyleForSeed(agent.avatarSeed) === "glow";
}

export function glowTransition(transition: PlushTransition): GlowTransition {
  return transition === "flip" || transition === "cut" ? transition : "pop";
}
