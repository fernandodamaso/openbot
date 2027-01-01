import type { ExpressionId } from "@norbert_bodziony/bloub";
import type { GlowCharacterId } from "@norbert_bodziony/bloub/glow/appearance";
import type { AvatarColor, AvatarHue } from "@openbot/contracts/ipc";
import {
  AVATAR_COLOR_CHOICES,
  type AvatarStyle,
  type AvatarStyleAgent,
  agentsWithDrawnAvatar,
  avatarSeedForFace,
  avatarStyleForSeed,
  bloubAvatarProfile,
  GLOW_AVATAR_CHARACTERS,
  glowAvatarSeed,
  glowCharacterForSeed,
  mixedStableIndex,
  RANDOM_AVATAR_SILHOUETTES,
  type SupportedAvatarSilhouetteId,
} from "../../bloub-avatar";

export interface AgentLook {
  avatarSeed: string;
  avatarHue: AvatarHue | null;
  avatarColor?: AvatarColor | null | undefined;
}

export interface NamedAgentLook extends AgentLook {
  name: string;
  facePicked?: boolean | undefined;
  faceKey?: string | undefined;
}

export type AgentWithLook = AvatarStyleAgent;

const FIRST_AGENT_FACES: ReadonlyArray<{
  shape: SupportedAvatarSilhouetteId;
  expression: ExpressionId;
  hue: AvatarHue;
}> = [
  { shape: "fantome", expression: "curieux", hue: 215 },
  { shape: "cercle", expression: "attentif", hue: 30 },
  { shape: "poulpe", expression: "neutre", hue: 280 },
  { shape: "nuage", expression: "curieux", hue: 185 },
  { shape: "triangle", expression: "surpris", hue: 245 },
  { shape: "meduse", expression: "surpris", hue: 320 },
  { shape: "squircle", expression: "neutre", hue: 100 },
  { shape: "losange", expression: "surpris", hue: 0 },
  { shape: "poulpe", expression: "surpris", hue: 55 },
  { shape: "nuage", expression: "attentif", hue: 320 },
  { shape: "fantome", expression: "attentif", hue: 0 },
  { shape: "carre", expression: "curieux", hue: 55 },
  { shape: "cercle", expression: "curieux", hue: 280 },
  { shape: "nuage", expression: "surpris", hue: 245 },
  { shape: "meduse", expression: "neutre", hue: 185 },
  { shape: "triangle", expression: "neutre", hue: 100 },
  { shape: "meduse", expression: "curieux", hue: 30 },
  { shape: "hexagone", expression: "attentif", hue: 215 },
  { shape: "squircle", expression: "curieux", hue: 320 },
  { shape: "poulpe", expression: "curieux", hue: 185 },
  { shape: "fantome", expression: "surpris", hue: 55 },
  { shape: "pentagone", expression: "attentif", hue: 100 },
  { shape: "losange", expression: "neutre", hue: 280 },
  { shape: "carre", expression: "attentif", hue: 215 },
];

const FIRST_AGENT_GLOW_EXPRESSIONS = {
  openbot: "curieux",
  star: "neutre",
  king: "curieux",
  cloud: "surpris",
  flame: "neutre",
  drop: "curieux",
  ghost: "surpris",
  cat: "neutre",
  bunny: "attentif",
  frog: "curieux",
  dino: "attentif",
  octopus: "curieux",
  mushroom: "neutre",
  moon: "attentif",
  planet: "curieux",
  sprout: "neutre",
  heart: "curieux",
  crystal: "surpris",
  flower: "surpris",
  bolt: "attentif",
  wizard: "neutre",
  cactus: "attentif",
  cowboy: "attentif",
  pumpkin: "attentif",
} as const satisfies Record<GlowCharacterId, ExpressionId>;

const FRIENDLY_EXPRESSIONS = [
  "neutre",
  "attentif",
  "surpris",
  "excite",
  "curieux",
  "timide",
] as const satisfies readonly ExpressionId[];

const FIRST_AGENT_ID = "first-bot";
const GENERATED_FACE_TRIES = 256;
export const FIRST_AGENT_STYLE_SEEDS: Readonly<Record<AvatarStyle, readonly string[]>> = {
  plush: FIRST_AGENT_FACES.map((face) => avatarSeedForFace(FIRST_AGENT_ID, face)),
  flat: FIRST_AGENT_FACES.map((face) => avatarSeedForFace(FIRST_AGENT_ID, face, "flat")),
  glow: GLOW_AVATAR_CHARACTERS.map((character) =>
    glowAvatarSeed(FIRST_AGENT_ID, character, FIRST_AGENT_GLOW_EXPRESSIONS[character]),
  ),
};

export function lookForSeed(avatarSeed: string): AgentLook {
  const style = avatarStyleForSeed(avatarSeed);
  const face = FIRST_AGENT_FACES[FIRST_AGENT_STYLE_SEEDS[style].indexOf(avatarSeed)];
  return { avatarSeed, avatarHue: style === "glow" ? null : (face?.hue ?? null), avatarColor: null };
}

export function firstAgentFaceIndex(look: AgentLook): number {
  const { avatarHue, avatarColor } = lookForSeed(look.avatarSeed);
  if (look.avatarHue !== avatarHue || (look.avatarColor ?? null) !== avatarColor) return -1;
  return FIRST_AGENT_STYLE_SEEDS[avatarStyleForSeed(look.avatarSeed)].indexOf(look.avatarSeed);
}

export function seedInStyle(seed: string, style: AvatarStyle): string {
  const index = FIRST_AGENT_STYLE_SEEDS[avatarStyleForSeed(seed)].indexOf(seed);
  return FIRST_AGENT_STYLE_SEEDS[style][index] ?? FIRST_AGENT_ID;
}

function nameKey(name: string): string {
  return name.normalize("NFC").trim().toLowerCase().replace(/\s+/g, " ");
}

interface GeneratedFace {
  key: string;
  visible: string;
  look: () => AgentLook;
}

function visibleLook(look: AgentLook): string {
  if (avatarStyleForSeed(look.avatarSeed) === "glow") return glowCharacterForSeed(look.avatarSeed);
  const profile = bloubAvatarProfile(look.avatarSeed, look.avatarHue, look.avatarColor ?? null);
  return `${profile.shape}:${profile.color}`;
}

function takenLooks(style: AvatarStyle, agents: readonly AgentWithLook[]): ReadonlySet<string> {
  const drawn = agentsWithDrawnAvatar(agents).filter((agent) => avatarStyleForSeed(agent.avatarSeed) === style);
  return new Set(drawn.map(visibleLook));
}

function pickFrom<Item>(items: readonly Item[], key: string): Item {
  const item = items[mixedStableIndex(key, items.length)];
  if (item === undefined) throw new Error("Agent face options are empty.");
  return item;
}

function faceForKey(key: string, style: AvatarStyle): GeneratedFace {
  if (style === "glow") {
    const character = pickFrom(GLOW_AVATAR_CHARACTERS, `${key}|body`);
    const expression = FIRST_AGENT_GLOW_EXPRESSIONS[character];
    return { key, visible: character, look: () => lookForSeed(glowAvatarSeed(FIRST_AGENT_ID, character, expression)) };
  }
  const shape = pickFrom(RANDOM_AVATAR_SILHOUETTES, `${key}|body`);
  const expression = pickFrom(FRIENDLY_EXPRESSIONS, `${key}|expression`);
  const { hue, color, swatch } = pickFrom(AVATAR_COLOR_CHOICES, `${key}|color`);
  return {
    key,
    visible: `${shape}:${swatch}`,
    look: () => ({
      avatarSeed: avatarSeedForFace(FIRST_AGENT_ID, { shape, expression }, style),
      avatarHue: hue,
      avatarColor: color,
    }),
  };
}

function generatedFace(key: string, style: AvatarStyle, taken: ReadonlySet<string>, shown?: string): GeneratedFace {
  let fallback: GeneratedFace | undefined;
  for (let attempt = 0; attempt < GENERATED_FACE_TRIES; attempt += 1) {
    const next = faceForKey(attempt === 0 ? key : `${key}|${attempt}`, style);
    if (next.visible === shown) continue;
    if (!taken.has(next.visible)) return next;
    fallback ??= next;
  }
  return fallback ?? faceForKey(key, style);
}

export function lookForName(name: string, style: AvatarStyle, agents: readonly AgentWithLook[] = []): AgentLook {
  const taken = takenLooks(style, agents);
  let face = generatedFace("", style, taken);
  let typed = "";
  for (const letter of nameKey(name)) {
    typed += letter;
    if (letter !== " ") face = generatedFace(typed, style, taken, face.visible);
  }
  return face.look();
}

export function lookForKey(key: string, style: AvatarStyle, agents: readonly AgentWithLook[] = []): AgentLook {
  return generatedFace(key, style, takenLooks(style, agents)).look();
}

export function randomAgentLook(
  style: AvatarStyle = "plush",
  agents: readonly AgentWithLook[] = [],
  shown?: AgentLook,
): AgentLook & { faceKey: string } {
  const face = generatedFace(`random:${Math.random()}`, style, takenLooks(style, agents), shown && visibleLook(shown));
  return { ...face.look(), faceKey: face.key };
}
