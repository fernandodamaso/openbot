import type { AppLogoColor } from "@openbot/contracts/app-logo-color";
import { Image } from "expo-image";
import { router } from "expo-router";
import { Typography } from "heroui-native";
import { View } from "react-native";
import eyesAsset from "@/assets/icons/app-icon.icon/Assets/eyes.png";
import { SettingsRow } from "@/features/settings/components/settings-content";
import { APP_ICON_LABELS, appIconLook } from "@/features/settings/model/app-icon";
import { useText } from "@/shared/lib/text";

export function AppIconRow({ value }: { value: AppLogoColor }) {
  const { t } = useText();
  const look = appIconLook(value);
  return (
    <SettingsRow
      value={t(APP_ICON_LABELS[value])}
      onPress={() => router.push("/settings/app-icon")}
      leading={
        <View
          className="size-5 items-center justify-center overflow-hidden rounded-[5px]"
          style={{ backgroundColor: look.body }}
        >
          <Image
            source={eyesAsset}
            style={{ width: 14, height: 7 }}
            tintColor={look.eyes}
            contentFit="contain"
            accessible={false}
          />
        </View>
      }
    >
      <Typography.Paragraph>{t("mobile.settings.appearance.appIcon")}</Typography.Paragraph>
    </SettingsRow>
  );
}
