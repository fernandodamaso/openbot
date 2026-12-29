import { CHAT_BACKDROP_SCENES, type ChatBackdropScene } from "@openbot/brand/chat-backdrop-scenes";
import type { MobileTextKey } from "@openbot/i18n/mobile";
import { File } from "expo-file-system";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { Typography } from "heroui-native";
import type { ReactNode } from "react";
import { View } from "react-native";
import { useCSSVariable } from "uniwind";
import { ChatBackdropSceneView } from "@/features/chat/components/chat-backdrop-scene";
import { HtmlPage } from "@/features/chat/components/html-page";
import { AppearancePreview } from "@/features/settings/components/appearance-preview";
import { PictureTile } from "@/features/settings/components/picture-tile";
import { SettingsRow, SettingsSection } from "@/features/settings/components/settings-content";
import { SettingsSwitch } from "@/features/settings/components/settings-controls";
import {
  backdropPhotoFile,
  CHAT_BACKDROP_STRENGTH,
  type ChatBackdropChoice,
  previewChatBackdropStrength,
  saveBackdropPhoto,
  saveChatBackdrop,
  useChatBackdrop,
} from "@/features/settings/model/chat-backdrop";
import { saveMessageColor, useMessageColor } from "@/features/settings/model/message-color";
import { PauseSlider } from "@/features/voice/components/pause-slider";
import { haptics } from "@/shared/lib/haptics";
import { useSaveFailure } from "@/shared/lib/save-failure";
import { type MobileText, useText } from "@/shared/lib/text";
import { Ban, Image as ImageIcon, type OpenBotIcon, Sparkles } from "@/shared/ui/icons";

const SCENE_LABELS = {
  pond: "mobile.settings.appearance.backdrop.pond",
  jellyfish: "mobile.settings.appearance.backdrop.jellyfish",
  sunset: "mobile.settings.appearance.backdrop.sunset",
  snowfall: "mobile.settings.appearance.backdrop.snowfall",
  fireflies: "mobile.settings.appearance.backdrop.fireflies",
  coast: "mobile.settings.appearance.backdrop.coast",
} as const satisfies Record<ChatBackdropScene, MobileTextKey>;

export function chatBackdropLabel(
  choice: ChatBackdropChoice,
  agentPageName: string | undefined,
  t: MobileText["t"],
): string {
  if (choice === "none") return t("mobile.settings.appearance.backdrop.none");
  if (choice === "photo") return t("mobile.settings.appearance.backdrop.photo");
  if (choice === "agent") return agentPageName || t("mobile.settings.appearance.backdrop.agentPage");
  return t(SCENE_LABELS[choice]);
}

function photoExtension(asset: ImagePicker.ImagePickerAsset): string {
  const fromName = /\.([a-z0-9]{2,5})$/iu.exec(asset.fileName ?? asset.uri)?.[1];
  if (fromName) return fromName.toLowerCase();
  return asset.mimeType?.split("/")[1] ?? "jpg";
}

function TileIcon({ icon: Icon }: { icon: OpenBotIcon }) {
  const muted = String(useCSSVariable("--openbot-text-grouped-secondary"));
  return (
    <View className="flex-1 items-center justify-center">
      <Icon size={22} color={muted} />
    </View>
  );
}

export function ChatBackdropSection({ dark }: { dark: boolean }) {
  const { t } = useText();
  const ready = useChatBackdrop((state) => state.ready);
  const choice = useChatBackdrop((state) => state.choice);
  const strength = useChatBackdrop((state) => state.strength);
  const agentPage = useChatBackdrop((state) => state.agentPage);
  const photo = useChatBackdrop((state) => state.photo);
  const seeThrough = useMessageColor((state) => state.seeThrough);
  const messageColorReady = useMessageColor((state) => state.ready);
  const { failure, fail, clear } = useSaveFailure();

  const choose = (next: ChatBackdropChoice) => {
    if (next === choice) return;
    clear();
    void haptics.selection();
    void saveChatBackdrop({ choice: next }).catch(fail);
  };
  const pickPhoto = async () => {
    clear();
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 1 });
    const asset = result.canceled ? undefined : result.assets[0];
    if (!asset) return;
    void haptics.selection();
    await saveBackdropPhoto(new File(asset.uri), photoExtension(asset));
  };

  const pickOrChoosePhoto = () => {
    if (photo && choice !== "photo") choose("photo");
    else void pickPhoto().catch(fail);
  };
  const tiles: { id: ChatBackdropChoice; picture: ReactNode; onPress: () => void }[] = [
    { id: "none", picture: <TileIcon icon={Ban} />, onPress: () => choose("none") },
    ...CHAT_BACKDROP_SCENES.map((scene) => ({
      id: scene,
      picture: <ChatBackdropSceneView scene={scene} dark={dark} animate={false} />,
      onPress: () => choose(scene),
    })),
    ...(agentPage && HtmlPage
      ? [{ id: "agent" as const, picture: <TileIcon icon={Sparkles} />, onPress: () => choose("agent") }]
      : []),
    {
      id: "photo",
      picture: photo ? (
        <Image source={{ uri: backdropPhotoFile(photo).uri }} contentFit="cover" style={{ flex: 1 }} />
      ) : (
        <TileIcon icon={ImageIcon} />
      ),
      onPress: pickOrChoosePhoto,
    },
  ];
  const footer =
    choice === "photo"
      ? t("mobile.settings.appearance.backdrop.photoChange")
      : choice === "agent"
        ? t("mobile.settings.appearance.backdrop.agentPageNote")
        : undefined;

  return (
    <>
      <SettingsSection failure={failure} footer={footer}>
        <View>
          <AppearancePreview />
          <View
            accessibilityRole="radiogroup"
            accessibilityLabel={t("mobile.settings.appearance.backdrop.title")}
            className="flex-row flex-wrap px-[7px] pb-1"
          >
            {tiles.map((tile) => (
              <PictureTile
                key={tile.id}
                label={chatBackdropLabel(tile.id, agentPage?.name, t)}
                picture={tile.picture}
                checked={choice === tile.id}
                disabled={!ready}
                className="w-1/3 px-[3px] pb-3"
                onPress={tile.onPress}
              />
            ))}
          </View>
        </View>
      </SettingsSection>
      <SettingsSection footer={choice === "none" ? t("mobile.settings.appearance.seeThroughBubblesNote") : undefined}>
        <View className="gap-2 px-4 py-3">
          <Typography.Paragraph>{t("mobile.settings.appearance.backdrop.strength")}</Typography.Paragraph>
          <PauseSlider
            value={strength}
            minimum={CHAT_BACKDROP_STRENGTH.min}
            maximum={CHAT_BACKDROP_STRENGTH.max}
            step={0.05}
            disabled={!ready || choice === "none"}
            label={t("mobile.settings.appearance.backdrop.strength")}
            onChange={previewChatBackdropStrength}
            onChangeEnd={(next) => {
              void saveChatBackdrop({ strength: next }).catch(fail);
            }}
          />
          <View className="flex-row justify-between">
            <Typography type="body-xs" className="text-grouped-secondary">
              {t("mobile.settings.appearance.backdrop.calm")}
            </Typography>
            <Typography type="body-xs" className="text-grouped-secondary">
              {t("mobile.settings.appearance.backdrop.vivid")}
            </Typography>
          </View>
        </View>
        <SettingsRow>
          <SettingsSwitch
            value={seeThrough}
            disabled={!messageColorReady || choice === "none"}
            label={t("mobile.settings.appearance.seeThroughBubbles")}
            dark={dark}
            onValueChange={(next) => {
              clear();
              void saveMessageColor({ seeThrough: next }).catch(fail);
            }}
          />
        </SettingsRow>
      </SettingsSection>
    </>
  );
}
