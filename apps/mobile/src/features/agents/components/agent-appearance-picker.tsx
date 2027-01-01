import type { ExpressionId } from "@norbert_bodziony/bloub";
import type { GlowCharacterId } from "@norbert_bodziony/bloub/glow/appearance";
import {
  AVATAR_COLOR_CHOICES,
  AVATAR_EXPRESSIONS,
  type AvatarColorChoice,
  type AvatarColorPresetId,
  type AvatarStyle,
  avatarDefaultSeed,
  avatarHeadColor,
  avatarHueForColor,
  avatarStyleForSeed,
  bloubAvatarProfile,
  glowCharacterForSeed,
  isAvatarColorChoice,
  randomAvatarFace,
  SUPPORTED_AVATAR_SILHOUETTES,
  type SupportedAvatarSilhouetteId,
} from "@openbot/brand/bloub-avatar";
import type { AvatarColor, AvatarHue } from "@openbot/contracts/ipc";
import type { MobileTextKey } from "@openbot/i18n/mobile";
import { Button, Typography } from "heroui-native";
import { useThemeColor } from "heroui-native/hooks";
import { memo, type ReactNode, useCallback, useMemo, useState } from "react";
import { Pressable, View } from "react-native";
import { AgentColorGlow } from "@/features/agents/components/agent-color-glow";
import { AvatarThumbnail, BloubAvatarPreview, usePreparedThumbnails } from "@/features/agents/components/bloub-avatar";
import { type AvatarFace, avatarSeedForStyledFace } from "@/features/agents/model/avatar-candidates";
import { SettingsRow, SettingsSection } from "@/features/settings/components/settings-content";
import { Disclosure } from "@/shared/components/disclosure";
import { DisclosureChevron } from "@/shared/components/disclosure-icon";
import { haptics } from "@/shared/lib/haptics";
import { isAndroid } from "@/shared/lib/platform";
import type { SaveFailure } from "@/shared/lib/save-failure";
import { useText } from "@/shared/lib/text";
import { ImagePlus, RotateCcw, Shuffle } from "@/shared/ui/icons";
import { AgentPhoto, type AgentPhotoProps } from "./agent-photo";

const PREVIEW_SIZE = 124;
const GLOW_HEIGHT = 340;

export const HUE_LABELS = {
  0: "mobile.agent.appearance.hue.red",
  30: "mobile.agent.appearance.hue.orange",
  55: "mobile.agent.appearance.hue.yellow",
  100: "mobile.agent.appearance.hue.lime",
  150: "mobile.agent.appearance.hue.green",
  185: "mobile.agent.appearance.hue.cyan",
  215: "mobile.agent.appearance.hue.blue",
  245: "mobile.agent.appearance.hue.indigo",
  280: "mobile.agent.appearance.hue.violet",
  320: "mobile.agent.appearance.hue.magenta",
} as const satisfies Record<AvatarHue, MobileTextKey>;

const PRESET_LABELS = {
  pink: "mobile.agent.appearance.hue.pink",
  sky: "mobile.agent.appearance.hue.sky",
  navy: "mobile.agent.appearance.hue.navy",
  wine: "mobile.agent.appearance.hue.wine",
  brown: "mobile.agent.appearance.hue.brown",
  sand: "mobile.agent.appearance.hue.sand",
  grey: "mobile.agent.appearance.hue.grey",
} as const satisfies Record<AvatarColorPresetId, MobileTextKey>;

export function avatarColorChoiceLabel(choice: AvatarColorChoice): MobileTextKey {
  return choice.kind === "hue" ? HUE_LABELS[choice.hue] : PRESET_LABELS[choice.preset];
}

export interface AgentColorValue {
  hue: AvatarHue | null;
  color: AvatarColor | null;
}

interface AppearancePhoto {
  selected: boolean;
  available: boolean;
  draftUri: string | undefined;
  failure: SaveFailure | null;
  onSelect: () => void;
  onChoose: () => void;
  onRemove: () => void;
}

interface AgentAppearancePickerProps extends AgentPhotoProps {
  seed: string;
  hue: AvatarHue | null;
  color: AvatarColor | null;
  name: string;
  nameField: ReactNode;
  photo?: AppearancePhoto;
  colorGlow?: boolean;
  disabled: boolean;
  onSeedChange: (seed: string) => void;
  onColorChange: (value: AgentColorValue) => void;
}

const VALUE_SIZE = 28;
const STYLE_SIZE = 40;
const SHAPE_SIZE = 36;
const EYES_SIZE = 30;
const STYLE_COLUMNS = 4;
const SHAPE_COLUMNS = 7;
const EYES_COLUMNS = 8;
const COLOR_COLUMNS = 9;

export function AgentAppearancePicker({
  agentId,
  serverId,
  imageUrl,
  seed,
  hue,
  color,
  name,
  nameField,
  photo,
  colorGlow = false,
  disabled,
  onSeedChange,
  onColorChange,
}: AgentAppearancePickerProps) {
  const { t } = useText();
  const [firstSeed] = useState(seed);
  const faceKey = agentId ?? firstSeed;
  const targetColor = avatarHeadColor(seed, hue, color);
  const style = avatarStyleForSeed(seed);
  const character = style === "glow" ? glowCharacterForSeed(seed) : null;
  const { shape, expression } = bloubAvatarProfile(seed, null);
  const resetSeed = useMemo(() => avatarDefaultSeed(faceKey, style), [faceKey, style]);

  const removePhoto = photo?.selected ? photo.onRemove : undefined;
  const selectSeed = useCallback(
    (next: string) => {
      removePhoto?.();
      if (next === seed) return;
      const nextColor = avatarHeadColor(next, null);
      if (color === null && hue === null && nextColor !== targetColor) {
        onColorChange({ hue: avatarHueForColor(targetColor), color: null });
      } else if (color === null && next === faceKey && hue === avatarHueForColor(nextColor)) {
        onColorChange({ hue: null, color: null });
      }
      onSeedChange(next);
    },
    [color, faceKey, hue, onColorChange, onSeedChange, removePhoto, seed, targetColor],
  );
  const selectFace = useCallback(
    (change: Partial<AvatarFace> & { style?: AvatarStyle }) => {
      const face = { shape: change.shape ?? shape, expression: change.expression ?? expression };
      selectSeed(avatarSeedForStyledFace(faceKey, face, change.style ?? style, character));
    },
    [character, expression, faceKey, selectSeed, shape, style],
  );
  const selectStyle = useCallback((next: AvatarStyle) => selectFace({ style: next }), [selectFace]);
  const resetFace = useCallback(() => selectSeed(resetSeed), [resetSeed, selectSeed]);
  const shuffleFace = useCallback(
    () => selectFace(randomAvatarFace({ shape, expression })),
    [expression, selectFace, shape],
  );

  const [openPart, setOpenPart] = useState<LookPart | null>(null);
  const togglePart = (part: LookPart) => setOpenPart((current) => (current === part ? null : part));
  const valueHue = choiceHue(hue, color, targetColor);
  const colorChoice = AVATAR_COLOR_CHOICES.find((choice) => isAvatarColorChoice(choice, hue, color));
  const colorLabel =
    hue === null && color === null
      ? "mobile.agent.appearance.automatic"
      : colorChoice && avatarColorChoiceLabel(colorChoice);
  const phoneStyleLabel = style === "glow" ? undefined : STYLE_LABELS[style];
  const styleLabel = photo?.selected ? "mobile.agent.appearance.photo" : phoneStyleLabel;
  const optionPictures = useCallback(() => {
    const picture = (face: AvatarFace, faceStyle: AvatarStyle, size: number) => ({
      seed: avatarSeedForStyledFace(faceKey, face, faceStyle, character),
      size,
    });
    return [
      ...PHONE_STYLES.map((option) => picture({ shape, expression }, option, STYLE_SIZE)),
      ...SUPPORTED_AVATAR_SILHOUETTES.map((option) => picture({ shape: option, expression }, style, SHAPE_SIZE)),
      ...AVATAR_EXPRESSIONS.map((option) => picture({ shape, expression: option }, style, EYES_SIZE)),
    ];
  }, [character, expression, faceKey, shape, style]);
  usePreparedThumbnails(optionPictures, valueHue, color);
  const faceOptions = {
    faceKey,
    style,
    character,
    shape,
    expression,
    hue,
    color,
    shownColor: targetColor,
    disabled,
    onSelect: selectFace,
  };

  return (
    <View className="gap-5">
      <View
        className="items-center gap-2"
        accessible
        accessibilityLabel={t("mobile.agent.appearance.preview", {
          name: name.trim() || t("mobile.agent.appearance.newAgent"),
        })}
      >
        {colorGlow ? <AgentColorGlow color={targetColor} centerY={PREVIEW_SIZE / 2} height={GLOW_HEIGHT} /> : null}
        <BloubAvatarPreview
          agentId={agentId}
          serverId={serverId}
          imageUrl={imageUrl}
          seed={seed}
          hue={hue}
          color={color}
          size={PREVIEW_SIZE}
          transition="pop"
        />
      </View>
      {nameField}
      <SettingsSection
        title={t("mobile.agent.appearance.look")}
        failure={photo?.failure}
        titleAction={
          <>
            {photo?.selected ? (
              <HeadingAction
                label={t("mobile.agent.photo.change")}
                disabled={disabled}
                icon="photo"
                onPress={photo.onChoose}
              />
            ) : null}
            {seed !== resetSeed ? (
              <HeadingAction
                label={t("mobile.agent.appearance.resetFace")}
                disabled={disabled}
                icon="reset"
                onPress={resetFace}
              />
            ) : null}
            <HeadingAction
              label={t("mobile.agent.appearance.randomFace")}
              disabled={disabled}
              icon="shuffle"
              onPress={shuffleFace}
            />
          </>
        }
      >
        <LookRow
          title={t("mobile.agent.appearance.styleHeading")}
          valueLabel={styleLabel ? t(styleLabel) : undefined}
          value={
            <AgentPhoto
              agentId={agentId}
              serverId={serverId}
              imageUrl={photo?.selected ? photo.draftUri : null}
              size={VALUE_SIZE}
            >
              <AvatarThumbnail seed={seed} hue={valueHue} color={color} size={VALUE_SIZE} keepsLast />
            </AgentPhoto>
          }
          open={openPart === "style"}
          onToggle={() => togglePart("style")}
        >
          <AvatarStyleOptions
            {...faceOptions}
            agentId={agentId}
            serverId={serverId}
            photo={photo}
            onStyleChange={selectStyle}
          />
        </LookRow>
        <LookRow
          title={t("mobile.agent.appearance.shape")}
          valueLabel={t("mobile.agent.appearance.shapeOption", {
            number: SUPPORTED_AVATAR_SILHOUETTES.indexOf(shape) + 1,
          })}
          value={<AvatarThumbnail seed={seed} hue={valueHue} color={color} size={VALUE_SIZE} keepsLast part="body" />}
          open={openPart === "shape"}
          onToggle={() => togglePart("shape")}
        >
          <AvatarShapeOptions {...faceOptions} />
        </LookRow>
        <LookRow
          title={t("mobile.agent.appearance.eyes")}
          valueLabel={t("mobile.agent.appearance.eyesOption", { number: AVATAR_EXPRESSIONS.indexOf(expression) + 1 })}
          value={<AvatarThumbnail seed={seed} hue={valueHue} color={color} size={VALUE_SIZE} keepsLast part="eyes" />}
          open={openPart === "eyes"}
          onToggle={() => togglePart("eyes")}
        >
          <AvatarEyesOptions {...faceOptions} />
        </LookRow>
        <LookRow
          title={t("mobile.agent.appearance.colorHeading")}
          valueLabel={colorLabel ? t(colorLabel) : undefined}
          value={
            <View style={{ width: VALUE_SIZE }} className="items-center">
              {hue === null && color === null ? (
                <AutomaticColorMark />
              ) : (
                <View className="size-6 rounded-full" style={{ backgroundColor: targetColor }} />
              )}
            </View>
          }
          open={openPart === "color"}
          onToggle={() => togglePart("color")}
        >
          <AvatarColorOptions hue={hue} color={color} disabled={disabled} onColorChange={onColorChange} />
        </LookRow>
      </SettingsSection>
    </View>
  );
}

type LookPart = "style" | "shape" | "eyes" | "color";

const PHONE_STYLES = ["plush", "flat"] as const satisfies readonly AvatarStyle[];

const STYLE_LABELS = {
  plush: "mobile.agent.appearance.stylePlush",
  flat: "mobile.agent.appearance.styleFlat",
} as const satisfies Record<(typeof PHONE_STYLES)[number], MobileTextKey>;

function AutomaticColorMark() {
  const { t } = useText();
  const muted = useThemeColor("muted");
  return (
    <View
      className="size-6 items-center justify-center rounded-full border"
      style={{ borderColor: muted, borderStyle: "dashed" }}
    >
      <Typography type="body-xs" className="font-semibold text-foreground">
        {t("mobile.agent.appearance.automaticShort")}
      </Typography>
    </View>
  );
}

function LookRow({
  title,
  valueLabel,
  value,
  open,
  onToggle,
  children,
}: {
  title: string;
  valueLabel?: string;
  value: ReactNode;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const muted = useThemeColor("muted");
  return (
    <View>
      <SettingsRow
        accessibilityLabel={valueLabel ? `${title}, ${valueLabel}` : title}
        expanded={open}
        onPress={onToggle}
        trailing={
          <View className="flex-row items-center gap-2">
            {value}
            <DisclosureChevron open={open} size={18} color={muted} closed="down" />
          </View>
        }
      >
        <Typography.Paragraph>{title}</Typography.Paragraph>
      </SettingsRow>
      <Disclosure open={open} className="px-2 pb-2">
        {children}
      </Disclosure>
    </View>
  );
}

export function AppearanceSection({
  title,
  actions,
  plain = false,
  children,
}: {
  title: string;
  actions?: ReactNode;
  plain?: boolean;
  children: ReactNode;
}) {
  return (
    <View className="gap-2">
      <View className="min-h-8 flex-row items-center justify-between gap-2 px-4">
        <Typography type="body-xs" className="text-grouped-secondary">
          {title}
        </Typography>
        {actions ? <View className="flex-row items-center">{actions}</View> : null}
      </View>
      {plain ? children : <View className="overflow-hidden rounded-grouped bg-grouped p-2">{children}</View>}
    </View>
  );
}

const HEADING_ICONS = { photo: ImagePlus, reset: RotateCcw, shuffle: Shuffle } as const;

export function HeadingAction({
  label,
  icon,
  disabled,
  onPress,
}: {
  label: string;
  icon: "photo" | "reset" | "shuffle";
  disabled: boolean;
  onPress: () => void;
}) {
  const muted = useThemeColor("muted");
  const Icon = HEADING_ICONS[icon];
  return (
    <Button
      isIconOnly
      size="sm"
      variant="ghost"
      accessibilityLabel={label}
      isDisabled={disabled}
      onPress={() => {
        void haptics.selection();
        onPress();
      }}
    >
      <Icon color={muted} size={18} />
    </Button>
  );
}

export function ChoiceCell({
  columns,
  label,
  checked,
  disabled,
  onPress,
  children,
}: {
  columns: number;
  label: string;
  checked: boolean;
  disabled: boolean;
  onPress: () => void;
  children: ReactNode;
}) {
  return (
    <Pressable
      style={{ width: `${100 / columns}%` as const }}
      className="aspect-square p-0.5"
      accessibilityRole="radio"
      accessibilityLabel={label}
      accessibilityState={{ checked, disabled }}
      disabled={disabled}
      onPress={() => {
        if (checked) return;
        void haptics.selection();
        onPress();
      }}
    >
      {({ pressed }) => (
        <View
          className={`flex-1 items-center justify-center rounded-xl ${checked ? "bg-foreground/10" : ""}`}
          style={{ opacity: pressed && !checked ? 0.6 : disabled ? 0.5 : 1 }}
        >
          {children}
        </View>
      )}
    </Pressable>
  );
}

interface FaceOptionsProps {
  faceKey: string;
  style: AvatarStyle;
  character: GlowCharacterId | null;
  shape: SupportedAvatarSilhouetteId;
  expression: ExpressionId;
  hue: AvatarHue | null;
  color: AvatarColor | null;
  shownColor: string;
  disabled: boolean;
  onSelect: (face: Partial<AvatarFace>) => void;
}

function choiceHue(hue: AvatarHue | null, color: AvatarColor | null, shownColor: string): AvatarHue | null {
  return color === null && hue === null ? avatarHueForColor(shownColor) : hue;
}

const AvatarStyleOptions = memo(function AvatarStyleOptions({
  faceKey,
  style,
  shape,
  expression,
  hue,
  color,
  shownColor,
  disabled,
  agentId,
  serverId,
  photo,
  onStyleChange,
}: Omit<FaceOptionsProps, "character" | "onSelect"> &
  Pick<AgentPhotoProps, "agentId" | "serverId"> & {
    photo: AppearancePhoto | undefined;
    onStyleChange: (style: AvatarStyle) => void;
  }) {
  const { t } = useText();
  const foreground = useThemeColor("foreground");
  const thumbnailHue = choiceHue(hue, color, shownColor);
  return (
    <View
      className="flex-row flex-wrap"
      accessibilityRole="radiogroup"
      accessibilityLabel={t("mobile.agent.appearance.style")}
    >
      {PHONE_STYLES.map((option) => (
        <ChoiceCell
          key={option}
          columns={STYLE_COLUMNS}
          label={t(STYLE_LABELS[option])}
          checked={option === style && !photo?.selected}
          disabled={disabled}
          onPress={() => onStyleChange(option)}
        >
          <View className="items-center gap-1">
            <AvatarThumbnail
              seed={avatarSeedForStyledFace(faceKey, { shape, expression }, option, null)}
              hue={thumbnailHue}
              color={color}
              size={STYLE_SIZE}
              keepsLast
              animateColor={!isAndroid}
            />
            <Typography type="body-xs" numberOfLines={1} className="text-foreground">
              {t(STYLE_LABELS[option])}
            </Typography>
          </View>
        </ChoiceCell>
      ))}
      {photo ? (
        <ChoiceCell
          columns={STYLE_COLUMNS}
          label={t(photo.available ? "mobile.agent.appearance.photo" : "mobile.agent.photo.add")}
          checked={photo.selected}
          disabled={disabled}
          onPress={photo.available ? photo.onSelect : photo.onChoose}
        >
          <View className="items-center gap-1">
            <AgentPhoto agentId={agentId} serverId={serverId} imageUrl={photo.draftUri} size={STYLE_SIZE}>
              <View style={{ width: STYLE_SIZE, height: STYLE_SIZE }} className="items-center justify-center">
                <ImagePlus color={foreground} size={24} />
              </View>
            </AgentPhoto>
            <Typography type="body-xs" numberOfLines={1} className="text-foreground">
              {t("mobile.agent.appearance.photo")}
            </Typography>
          </View>
        </ChoiceCell>
      ) : null}
    </View>
  );
});

const AvatarShapeOptions = memo(function AvatarShapeOptions({
  faceKey,
  style,
  character,
  shape,
  expression,
  hue,
  color,
  shownColor,
  disabled,
  onSelect,
}: FaceOptionsProps) {
  const { t } = useText();
  const seeds = useMemo(
    () =>
      SUPPORTED_AVATAR_SILHOUETTES.map((option) =>
        avatarSeedForStyledFace(faceKey, { shape: option, expression }, style, character),
      ),
    [character, expression, faceKey, style],
  );
  const thumbnailHue = choiceHue(hue, color, shownColor);
  return (
    <View
      className="flex-row flex-wrap"
      accessibilityRole="radiogroup"
      accessibilityLabel={t("mobile.agent.appearance.shape")}
    >
      {SUPPORTED_AVATAR_SILHOUETTES.map((option, index) => (
        <ChoiceCell
          key={option}
          columns={SHAPE_COLUMNS}
          label={t("mobile.agent.appearance.shapeOption", { number: index + 1 })}
          checked={option === shape}
          disabled={disabled}
          onPress={() => onSelect({ shape: option })}
        >
          <AvatarThumbnail
            seed={seeds[index] ?? faceKey}
            hue={thumbnailHue}
            color={color}
            size={SHAPE_SIZE}
            keepsLast
            animateColor={!isAndroid}
          />
        </ChoiceCell>
      ))}
    </View>
  );
});

const AvatarEyesOptions = memo(function AvatarEyesOptions({
  faceKey,
  style,
  character,
  shape,
  expression,
  hue,
  color,
  shownColor,
  disabled,
  onSelect,
}: FaceOptionsProps) {
  const { t } = useText();
  const seeds = useMemo(
    () =>
      AVATAR_EXPRESSIONS.map((option) =>
        avatarSeedForStyledFace(faceKey, { shape, expression: option }, style, character),
      ),
    [character, faceKey, shape, style],
  );
  const thumbnailHue = choiceHue(hue, color, shownColor);
  return (
    <View
      className="flex-row flex-wrap"
      accessibilityRole="radiogroup"
      accessibilityLabel={t("mobile.agent.appearance.eyes")}
    >
      {AVATAR_EXPRESSIONS.map((option, index) => (
        <ChoiceCell
          key={option}
          columns={EYES_COLUMNS}
          label={t("mobile.agent.appearance.eyesOption", { number: index + 1 })}
          checked={option === expression}
          disabled={disabled}
          onPress={() => onSelect({ expression: option })}
        >
          <AvatarThumbnail
            seed={seeds[index] ?? faceKey}
            hue={thumbnailHue}
            color={color}
            size={EYES_SIZE}
            keepsLast
            animateColor={!isAndroid}
          />
        </ChoiceCell>
      ))}
    </View>
  );
});

const AvatarColorOptions = memo(function AvatarColorOptions({
  hue,
  color,
  disabled,
  onColorChange,
}: {
  hue: AvatarHue | null;
  color: AvatarColor | null;
  disabled: boolean;
  onColorChange: (value: AgentColorValue) => void;
}) {
  const automatic = hue === null && color === null;
  const { t } = useText();
  return (
    <View
      className="flex-row flex-wrap"
      accessibilityRole="radiogroup"
      accessibilityLabel={t("mobile.agent.appearance.color")}
    >
      {AVATAR_COLOR_CHOICES.map((choice) => {
        const checked = isAvatarColorChoice(choice, hue, color);
        return (
          <ChoiceCell
            key={choice.swatch}
            columns={COLOR_COLUMNS}
            label={t(avatarColorChoiceLabel(choice))}
            checked={checked}
            disabled={disabled}
            onPress={() => onColorChange({ hue: choice.hue, color: choice.color })}
          >
            <View className="size-6 rounded-full" style={{ backgroundColor: choice.swatch }} />
          </ChoiceCell>
        );
      })}
      <ChoiceCell
        columns={COLOR_COLUMNS}
        label={t("mobile.agent.appearance.automatic")}
        checked={automatic}
        disabled={disabled}
        onPress={() => onColorChange({ hue: null, color: null })}
      >
        <AutomaticColorMark />
      </ChoiceCell>
    </View>
  );
});
