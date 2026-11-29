export interface AvatarHoverInput {
  hovered: boolean;
  reducedMotion: boolean;
  hasStatusSlot: boolean;
}

export function showAvatarHover(input: AvatarHoverInput): boolean {
  return input.hovered && !input.reducedMotion && !input.hasStatusSlot;
}
