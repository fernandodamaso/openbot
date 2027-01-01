import { glowAvatarInk, glowAvatarLook } from "@openbot/brand/glow-picture";
import type { AgentPictureFace } from "@openbot/contracts/ipc";
import type { BloubAvatarProfile } from "@openbot/ui/bloub-avatar";
import { loadGlowLayers } from "../agents/glow-layers";
import { type CardArt, cardShadowColor } from "./card-art";
import { loadFeltCardWorld } from "./felt-card-art";

const GLOW_BODY_SIZE = 1_020;
const GLOW_PLACEMENT = { bodyX: 45, shadowY: 514 };

export async function loadGlowCardArt(profile: BloubAvatarProfile, face: AgentPictureFace): Promise<CardArt> {
  const [{ world, mark }, layers] = await Promise.all([
    loadFeltCardWorld(profile.shape),
    loadGlowLayers(face, GLOW_BODY_SIZE),
  ]);
  const look = glowAvatarLook(face.avatarSeed, face.avatarHue, face.avatarColor);
  return { world, layers, mark, placement: GLOW_PLACEMENT, shadowColor: cardShadowColor(glowAvatarInk(look)) };
}
