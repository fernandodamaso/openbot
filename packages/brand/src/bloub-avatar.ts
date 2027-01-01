import {
  COLOR_BY_ID,
  type ColorId,
  EXPRESSIONS,
  type ExpressionId,
  SHAPES,
  type ShapeId,
} from "@norbert_bodziony/bloub";
import type { GlowCharacterId } from "@norbert_bodziony/bloub/glow/appearance";
import {
  type AvatarColor,
  type AvatarHue,
  isAvatarColor,
  nearestAvatarHue,
} from "@openbot/contracts/ipc-agent-identity";

export type SupportedAvatarSilhouetteId = Exclude<ShapeId, "goutte">;

export interface BloubAvatarProfile {
  shape: SupportedAvatarSilhouetteId;
  color: string;
  expression: ExpressionId;
}

const AUTOMATIC_COLORS = ["rouge", "orange", "ambre", "vert", "turquoise", "bleu", "violet", "rose"] as const;
const UNSUPPORTED_AVATAR_SILHOUETTE = "goutte" as const satisfies ShapeId;
function isSupportedSilhouette<Silhouette extends ShapeId>(
  silhouette: Silhouette,
): silhouette is Exclude<Silhouette, typeof UNSUPPORTED_AVATAR_SILHOUETTE> {
  return silhouette !== UNSUPPORTED_AVATAR_SILHOUETTE;
}
export const SUPPORTED_AVATAR_SILHOUETTES = SHAPES.map((option) => option.id).filter(isSupportedSilhouette);
export const RANDOM_AVATAR_SILHOUETTES = SUPPORTED_AVATAR_SILHOUETTES.filter(
  (shape) => shape !== "capsule" && shape !== "galet",
);
const SEEDED_AVATAR_SILHOUETTES = [
  "cercle",
  "galet",
  "squircle",
  "capsule",
  "triangle",
  "hexagone",
  "nuage",
  "goutte",
  "carre",
  "losange",
  "pentagone",
] as const satisfies readonly ShapeId[];
type SeededSilhouette = (typeof SEEDED_AVATAR_SILHOUETTES)[number];
type SeededSupportedSilhouette = Exclude<SeededSilhouette, typeof UNSUPPORTED_AVATAR_SILHOUETTE>;
type NamedSilhouette = Exclude<ShapeId, SeededSilhouette>;
const SEEDED_SUPPORTED_SILHOUETTES = SEEDED_AVATAR_SILHOUETTES.filter(isSupportedSilhouette);
const NAMED_SILHOUETTE_LOOKALIKES: Readonly<Record<NamedSilhouette, SeededSupportedSilhouette>> = {
  fantome: "squircle",
  meduse: "galet",
  poulpe: "nuage",
};
const NAMED_SILHOUETTE_SEED_PATTERN = /:([a-z]+):(?:face|flat):\d+$/;

function isNamedSilhouette(silhouette: string): silhouette is NamedSilhouette {
  return Object.hasOwn(NAMED_SILHOUETTE_LOOKALIKES, silhouette);
}

function namedSilhouette(seed: string): NamedSilhouette | null {
  const silhouette = NAMED_SILHOUETTE_SEED_PATTERN.exec(seed)?.[1];
  return silhouette !== undefined && isNamedSilhouette(silhouette) ? silhouette : null;
}

const GLOW_CHARACTER_SHAPES = {
  openbot: "squircle",
  star: "pentagone",
  king: "galet",
  cloud: "nuage",
  flame: "triangle",
  drop: "losange",
  ghost: "fantome",
  cat: "squircle",
  bunny: "capsule",
  frog: "galet",
  dino: "capsule",
  octopus: "poulpe",
  mushroom: "meduse",
  moon: "cercle",
  planet: "cercle",
  sprout: "triangle",
  heart: "losange",
  crystal: "hexagone",
  flower: "nuage",
  bolt: "carre",
  wizard: "triangle",
  cactus: "capsule",
  cowboy: "carre",
  pumpkin: "cercle",
} as const satisfies Record<GlowCharacterId, SupportedAvatarSilhouetteId>;
const GLOW_CHARACTER_COLORS = {
  openbot: "#a935f8",
  star: "#fe990a",
  king: "#b233bb",
  cloud: "#0ca3fd",
  flame: "#fd5e1c",
  drop: "#0f7dfd",
  ghost: "#11be9d",
  cat: "#6744e7",
  bunny: "#fc5a8f",
  frog: "#08b93f",
  dino: "#10b63f",
  octopus: "#03ab99",
  mushroom: "#fd9f72",
  moon: "#eb5507",
  planet: "#ca30be",
  sprout: "#e23b07",
  heart: "#fd2e6d",
  crystal: "#3889ff",
  flower: "#f4264b",
  bolt: "#4b43ff",
  wizard: "#0abb9f",
  cactus: "#19c54d",
  cowboy: "#dc310f",
  pumpkin: "#fe9509",
} as const satisfies Record<GlowCharacterId, string>;

export const GLOW_AVATAR_CHARACTERS = Object.keys(GLOW_CHARACTER_SHAPES).filter(isGlowCharacter);
const GLOW_SEED_PATTERN = /:([a-z]+):glow:\d+$/;

function isGlowCharacter(character: string): character is GlowCharacterId {
  return Object.hasOwn(GLOW_CHARACTER_SHAPES, character);
}

function namedGlowCharacter(seed: string): GlowCharacterId | null {
  const character = GLOW_SEED_PATTERN.exec(seed)?.[1];
  return character !== undefined && isGlowCharacter(character) ? character : null;
}

export function glowCharacterForSeed(seed: string): GlowCharacterId {
  return namedGlowCharacter(seed) ?? glowCharacterForShape(seed, bloubAvatarProfile(seed, null).shape);
}

function glowCharacterForShape(seed: string, shape: SupportedAvatarSilhouetteId): GlowCharacterId {
  const characters = GLOW_AVATAR_CHARACTERS.filter((character) => GLOW_CHARACTER_SHAPES[character] === shape);
  return requiredItem(characters, stableIndex(`${avatarBaseSeed(seed)}:glow`, characters.length));
}

function seededSilhouette(seed: string): SeededSupportedSilhouette {
  const silhouette = requiredItem(
    SEEDED_AVATAR_SILHOUETTES,
    stableIndex(`${seed}:shape`, SEEDED_AVATAR_SILHOUETTES.length),
  );
  return silhouette === UNSUPPORTED_AVATAR_SILHOUETTE
    ? requiredItem(
        SEEDED_SUPPORTED_SILHOUETTES,
        stableIndex(`${seed}:shape:replacement`, SEEDED_SUPPORTED_SILHOUETTES.length),
      )
    : silhouette;
}

function seededLookalike(silhouette: SupportedAvatarSilhouetteId): SeededSupportedSilhouette {
  return isNamedSilhouette(silhouette) ? NAMED_SILHOUETTE_LOOKALIKES[silhouette] : silhouette;
}

function seededExpression(seed: string): ExpressionId {
  return requiredItem(EXPRESSIONS, stableIndex(`${seed}:expression`, EXPRESSIONS.length)).id;
}

const HUE_COLORS: Readonly<Record<AvatarHue, string>> = {
  0: colorHex("rouge"),
  30: colorHex("orange"),
  55: colorHex("ambre"),
  100: "#8ece34",
  150: colorHex("vert"),
  185: colorHex("turquoise"),
  215: colorHex("bleu"),
  245: "#5d67ee",
  280: colorHex("violet"),
  320: colorHex("rose"),
};

export const AVATAR_EXPRESSIONS: readonly ExpressionId[] = EXPRESSIONS.map((option) => option.id);

export { plushExpression as plushAvatarExpression } from "@norbert_bodziony/bloub/plush/appearance";

export const AVATAR_HUE_CHOICES: ReadonlyArray<{ hue: AvatarHue }> = [
  { hue: 0 },
  { hue: 30 },
  { hue: 55 },
  { hue: 100 },
  { hue: 150 },
  { hue: 185 },
  { hue: 215 },
  { hue: 245 },
  { hue: 280 },
  { hue: 320 },
];

export const AVATAR_COLOR_PRESETS = {
  pink: "#f27ba5",
  sky: "#38bdf8",
  navy: "#34479c",
  wine: "#a8324e",
  brown: "#8b5e3c",
  sand: "#d6b98c",
  grey: "#a3a3a3",
} as const satisfies Record<string, AvatarColor>;
export type AvatarColorPresetId = keyof typeof AVATAR_COLOR_PRESETS;

export type AvatarColorChoice =
  | { kind: "hue"; hue: AvatarHue; color: null; swatch: string }
  | { kind: "preset"; preset: AvatarColorPresetId; hue: AvatarHue | null; color: AvatarColor; swatch: string };

function hueChoice(hue: AvatarHue): AvatarColorChoice {
  return { kind: "hue", hue, color: null, swatch: HUE_COLORS[hue] };
}

function presetChoice(preset: AvatarColorPresetId): AvatarColorChoice {
  const color = AVATAR_COLOR_PRESETS[preset];
  return { kind: "preset", preset, hue: nearestAvatarHue(color), color, swatch: color };
}

export const AVATAR_COLOR_CHOICES: readonly AvatarColorChoice[] = [
  hueChoice(0),
  hueChoice(30),
  hueChoice(55),
  hueChoice(100),
  hueChoice(150),
  hueChoice(185),
  presetChoice("sky"),
  hueChoice(215),
  presetChoice("navy"),
  hueChoice(245),
  hueChoice(280),
  hueChoice(320),
  presetChoice("pink"),
  presetChoice("wine"),
  presetChoice("brown"),
  presetChoice("sand"),
  presetChoice("grey"),
];

export function isAvatarColorChoice(
  choice: AvatarColorChoice,
  hue: AvatarHue | null,
  color: AvatarColor | null | undefined,
): boolean {
  return choice.color === null ? (color ?? null) === null && hue === choice.hue : color === choice.color;
}

export function bloubAvatarProfile(
  seed: string,
  hue: AvatarHue | null,
  color: AvatarColor | null = null,
): BloubAvatarProfile {
  const character = namedGlowCharacter(seed);
  const silhouette = character ? GLOW_CHARACTER_SHAPES[character] : (namedSilhouette(seed) ?? seededSilhouette(seed));
  const expression = seededExpression(seed);

  return {
    shape: silhouette,
    expression,
    color: avatarHeadColor(seed, hue, color),
  };
}

export function avatarHueSwatch(hue: AvatarHue): string {
  return HUE_COLORS[hue];
}

export function avatarHeadColor(seed: string, hue: AvatarHue | null, color: AvatarColor | null = null): string {
  if (color !== null) return color;
  if (hue !== null) return HUE_COLORS[hue];
  const character = namedGlowCharacter(seed);
  return character ? GLOW_CHARACTER_COLORS[character] : colorHex(automaticColor(seed));
}

export type ServerPlushColor = (typeof AUTOMATIC_COLORS)[number];

export function serverPlushHex(serverId: string, color: string | null | undefined): string {
  return (color ?? colorHex(automaticColor(serverId))).toLowerCase();
}

export function automaticColor(seed: string): ServerPlushColor {
  return requiredItem(AUTOMATIC_COLORS, stableIndex(`${seed}:color`, AUTOMATIC_COLORS.length));
}

export function avatarCandidateSeeds(agentId: string, currentSeed: string, batch: number): string[] {
  const candidates = [currentSeed];
  const firstProfile = bloubAvatarProfile(currentSeed, null);
  const unseenSilhouetteIds = new Set<SupportedAvatarSilhouetteId>(SEEDED_SUPPORTED_SILHOUETTES);
  const usedExpressions = new Set<ExpressionId>([firstProfile.expression]);
  unseenSilhouetteIds.delete(firstProfile.shape);
  let index = 1;

  while (unseenSilhouetteIds.size > 0) {
    const candidate = `${agentId}:avatar:${batch}:${index}`;
    index += 1;
    if (candidates.includes(candidate)) continue;
    const profile = bloubAvatarProfile(candidate, null);
    if (!unseenSilhouetteIds.delete(profile.shape)) continue;
    candidates.push(candidate);
    usedExpressions.add(profile.expression);
  }

  while (candidates.length < 12) {
    const candidate = `${agentId}:avatar:${batch}:${index}`;
    index += 1;
    if (candidates.includes(candidate)) continue;
    const profile = bloubAvatarProfile(candidate, null);
    if (usedExpressions.has(profile.expression)) continue;
    candidates.push(candidate);
    usedExpressions.add(profile.expression);
  }

  return candidates;
}

const FACE_SEED_TRIES = 10_000;

export type AvatarStyle = "plush" | "flat" | "glow";

export const AVATAR_STYLES: readonly AvatarStyle[] = ["plush", "glow", "flat"];

const STYLE_SEED_SEGMENT: Readonly<Record<AvatarStyle, string>> = { plush: "face", flat: "flat", glow: "glow" };

const STYLED_SEED_PATTERN = /:(flat|glow):\d+$/;
const FACE_SEED_SUFFIX = /(?::[a-z]+)?:(?:face|flat|glow):\d+$/;

export function avatarStyleForSeed(seed: string): AvatarStyle {
  const style = STYLED_SEED_PATTERN.exec(seed)?.[1];
  return style === "flat" || style === "glow" ? style : "plush";
}

function avatarBaseSeed(seed: string): string {
  return seed.replace(FACE_SEED_SUFFIX, "");
}

export function avatarDefaultSeed(agentId: string, style: AvatarStyle): string {
  if (style === "plush") return agentId;
  const face = bloubAvatarProfile(agentId, null);
  return avatarSeedForFace(agentId, { shape: face.shape, expression: face.expression }, style);
}

export function randomAvatarFace(current: { shape: SupportedAvatarSilhouetteId; expression: ExpressionId }): {
  shape: SupportedAvatarSilhouetteId;
  expression: ExpressionId;
} {
  return {
    shape: randomOther(RANDOM_AVATAR_SILHOUETTES, current.shape),
    expression: randomOther(AVATAR_EXPRESSIONS, current.expression),
  };
}

export function randomGlowAvatarFace(current: { character: GlowCharacterId; expression: ExpressionId }): {
  character: GlowCharacterId;
  expression: ExpressionId;
} {
  return {
    character: randomOther(GLOW_AVATAR_CHARACTERS, current.character),
    expression: randomOther(AVATAR_EXPRESSIONS, current.expression),
  };
}

function randomOther<T>(items: readonly T[], current: T): T {
  const others = items.filter((item) => item !== current);
  return others[Math.floor(Math.random() * others.length)] ?? current;
}

export function avatarSeedForFace(
  agentId: string,
  face: { shape: SupportedAvatarSilhouetteId; expression: ExpressionId },
  style: AvatarStyle = "plush",
  currentCharacter: GlowCharacterId | null = null,
): string {
  if (style === "glow") {
    const keepsCharacter = currentCharacter !== null && GLOW_CHARACTER_SHAPES[currentCharacter] === face.shape;
    const character = keepsCharacter ? currentCharacter : glowCharacterForShape(agentId, face.shape);
    return glowAvatarSeed(agentId, character, face.expression);
  }
  const named = isNamedSilhouette(face.shape) ? face.shape : null;
  const prefix = named ? `${agentId}:${named}` : agentId;
  return seedForFace(`${prefix}:${STYLE_SEED_SEGMENT[style]}`, face);
}

export function glowAvatarSeed(agentId: string, character: GlowCharacterId, expression: ExpressionId): string {
  const shape = GLOW_CHARACTER_SHAPES[character];
  return seedForFace(`${agentId}:${character}:${STYLE_SEED_SEGMENT.glow}`, { shape, expression });
}

function seedForFace(prefix: string, face: { shape: SupportedAvatarSilhouetteId; expression: ExpressionId }): string {
  const seededShape = seededLookalike(face.shape);
  for (let index = 0; index < FACE_SEED_TRIES; index += 1) {
    const candidate = `${prefix}:${index}`;
    if (
      bloubAvatarProfile(candidate, null).shape === face.shape &&
      seededSilhouette(candidate) === seededShape &&
      seededExpression(candidate) === face.expression
    ) {
      return candidate;
    }
  }
  throw new Error("No avatar seed draws this face.");
}

export interface AvatarStyleAgent {
  id: string;
  avatarSeed: string;
  avatarHue: AvatarHue | null;
  avatarColor?: AvatarColor | null | undefined;
  avatarUrl: string | null;
  hasOwnPicture?: boolean | undefined;
}

export interface AvatarStyleChange {
  agentId: string;
  avatarSeed: string;
  avatarHue?: AvatarHue | null;
}

export function agentsWithDrawnAvatar<Agent extends AvatarStyleAgent>(agents: readonly Agent[]): Agent[] {
  return agents.filter((agent) => !agent.avatarUrl && !agent.hasOwnPicture);
}

export function sharedAvatarStyle(agents: readonly AvatarStyleAgent[]): AvatarStyle | null {
  const [first, ...others] = new Set(
    agentsWithDrawnAvatar(agents).map((agent) => avatarStyleForSeed(agent.avatarSeed)),
  );
  return first !== undefined && others.length === 0 ? first : null;
}

export function avatarStyleChanges(agents: readonly AvatarStyleAgent[], style: AvatarStyle): AvatarStyleChange[] {
  const drawn = agentsWithDrawnAvatar(agents);
  const changing = drawn.filter((agent) => avatarStyleForSeed(agent.avatarSeed) !== style);
  const characters = style === "glow" ? spreadGlowCharacters(drawn) : null;
  return changing.map((agent) => {
    const face = bloubAvatarProfile(agent.avatarSeed, null);
    const character = characters?.get(agent.id);
    const avatarSeed = character
      ? glowAvatarSeed(agent.id, character, face.expression)
      : seedInStyle(agent.id, face, style);
    const color = avatarHeadColor(agent.avatarSeed, null);
    const automatic = agent.avatarHue === null && !agent.avatarColor;
    if (!automatic || avatarHeadColor(avatarSeed, null) === color) return { agentId: agent.id, avatarSeed };
    const avatarHue = avatarHueForColor(color) ?? (isAvatarColor(color) ? nearestAvatarHue(color) : null);
    return { agentId: agent.id, avatarSeed, avatarHue };
  });
}

function seedInStyle(agentId: string, face: BloubAvatarProfile, style: AvatarStyle): string {
  const own = avatarDefaultSeed(agentId, style);
  const { shape, expression } = bloubAvatarProfile(own, null);
  return shape === face.shape && expression === face.expression ? own : avatarSeedForFace(agentId, face, style);
}

function spreadGlowCharacters(agents: readonly AvatarStyleAgent[]): Map<string, GlowCharacterId> {
  const uses = new Map<GlowCharacterId, number>();
  const chosen = new Map<string, GlowCharacterId>();
  const usesOf = (character: GlowCharacterId) => uses.get(character) ?? 0;
  const choose = (agentId: string, character: GlowCharacterId) => {
    chosen.set(agentId, character);
    uses.set(character, usesOf(character) + 1);
  };
  const leastUsed = (characters: readonly GlowCharacterId[]) =>
    characters.reduce((best, character) => (usesOf(character) < usesOf(best) ? character : best));
  const sameShape = ({ id, avatarSeed }: AvatarStyleAgent) => {
    const { shape } = bloubAvatarProfile(avatarSeed, null);
    return [
      glowCharacterForShape(id, shape),
      ...GLOW_AVATAR_CHARACTERS.filter((character) => GLOW_CHARACTER_SHAPES[character] === shape),
    ];
  };
  for (const { id, avatarSeed } of agents) {
    if (avatarStyleForSeed(avatarSeed) === "glow") choose(id, glowCharacterForSeed(avatarSeed));
  }
  for (const agent of agents) {
    const character = leastUsed(sameShape(agent));
    if (!chosen.has(agent.id) && usesOf(character) === 0) choose(agent.id, character);
  }
  for (const agent of agents) {
    if (!chosen.has(agent.id)) choose(agent.id, leastUsed([...sameShape(agent), ...GLOW_AVATAR_CHARACTERS]));
  }
  return chosen;
}

export function avatarHueForColor(color: string): AvatarHue | null {
  return AVATAR_HUE_CHOICES.find((option) => HUE_COLORS[option.hue] === color)?.hue ?? null;
}

export function mixedStableIndex(value: string, length: number): number {
  let hash = stableHash(value);
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x85ebca6b);
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 0xc2b2ae35);
  hash ^= hash >>> 16;
  return (hash >>> 0) % length;
}

function stableIndex(value: string, length: number): number {
  return stableHash(value) % length;
}

function stableHash(value: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function colorHex(color: ColorId): string {
  const value = COLOR_BY_ID.get(color)?.hex;
  if (!value) throw new Error(`Bloub did not return a color for ${color}.`);
  return value;
}

function requiredItem<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) throw new Error("Bloub avatar options are empty.");
  return item;
}
