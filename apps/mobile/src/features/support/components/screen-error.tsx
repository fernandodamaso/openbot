import type { ErrorBoundaryProps } from "expo-router";
import { useEffect } from "react";
import { View } from "react-native";
import { logScreenError } from "@/features/support/model/screen-error-log";
import { LoadFailedView } from "@/shared/components/states/state-views";
import { useText } from "@/shared/lib/text";

export function ScreenError({ error, retry }: ErrorBoundaryProps) {
  const { t } = useText();
  useEffect(() => logScreenError(error), [error]);
  return (
    <View className="flex-1 justify-center bg-canvas">
      <LoadFailedView title={t("mobile.app.screenError.title")} error={error} onRetry={() => void retry()} />
    </View>
  );
}
