import type { ExpressionId } from "@norbert_bodziony/bloub";
import type { GlowCharacterId } from "@norbert_bodziony/bloub/glow/appearance";
import {
  type AvatarStyle,
  avatarCandidateSeeds,
  avatarSeedForFace,
  bloubAvatarProfile,
  type SupportedAvatarSilhouetteId,
} from "@openbot/brand/bloub-avatar";
import * as Crypto from "expo-crypto";

interface AvatarCandidates {
  namespace: string;
  batch: number;
  seeds: string[];
}

export function createAvatarCandidates(seed: string, previous?: AvatarCandidates): AvatarCandidates {
  const namespace = previous?.namespace ?? seed;
  const batch = previous ? previous.batch + 1 : 0;
  return { namespace, batch, seeds: avatarCandidateSeeds(namespace, seed, batch) };
}

export type AvatarFace = { shape: SupportedAvatarSilhouetteId; expression: ExpressionId };

export function avatarSeedForStyledFace(
  faceKey: string,
  face: AvatarFace,
  style: AvatarStyle,
  currentCharacter: GlowCharacterId | null,
): string {
  if (style === "plush") {
    const own = bloubAvatarProfile(faceKey, null);
    if (own.shape === face.shape && own.expression === face.expression) return faceKey;
  }
  return avatarSeedForFace(faceKey, face, style, currentCharacter);
}

export function newAvatarSeed(): string {
  return `mobile:${Crypto.randomUUID().replaceAll("-", "")}`;
}
