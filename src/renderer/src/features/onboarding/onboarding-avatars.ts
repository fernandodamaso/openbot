import { AVATAR_HUES, type AvatarHue } from "@openbot/contracts/ipc";

export type OnboardingAvatarVariant = {
  seed: string;
  hue: AvatarHue;
  animationOffset: number;
};

export function onboardingSessionSeed(): string {
  return `onboarding-${Math.random().toString(36)}-${Date.now().toString(36)}`;
}

export function createOnboardingTeam(sessionSeed: string, count: number): OnboardingAvatarVariant[] {
  const hues: AvatarHue[] = [...AVATAR_HUES];
  for (let index = hues.length - 1; index > 0; index -= 1) {
    const other = Math.floor(Math.random() * (index + 1));
    [hues[index], hues[other]] = [hues[other] ?? 0, hues[index] ?? 0];
  }
  return Array.from({ length: count }, (_, index) => ({
    seed: `${sessionSeed}:team-${index}:${Math.random().toString(36)}`,
    hue: hues[index % hues.length] ?? 0,
    animationOffset: Math.random() * 2.4,
  }));
}
