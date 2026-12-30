import { LICENSE_SEAT_MONTHLY_CREDITS } from "@openbot/contracts/license";
import { Image } from "expo-image";
import { Pressable } from "react-native";
import star from "@/assets/licensed-star.webp";
import { showConfirmSheet } from "@/shared/lib/state-feedback";
import { useText } from "@/shared/lib/text";

const STAR_SIZE = 20;

export function LicensedStar() {
  const { t, format } = useText();
  function explain(): void {
    showConfirmSheet(
      t("mobile.server.members.licensed"),
      t("mobile.server.members.licensedCredits", {
        count: LICENSE_SEAT_MONTHLY_CREDITS,
        amount: format.number(LICENSE_SEAT_MONTHLY_CREDITS),
      }),
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("mobile.server.members.licensed")}
      hitSlop={12}
      onPress={explain}
      style={({ pressed }) => ({ transform: [{ scale: pressed ? 0.9 : 1 }] })}
    >
      <Image accessible={false} contentFit="contain" source={star} style={{ width: STAR_SIZE, height: STAR_SIZE }} />
    </Pressable>
  );
}
