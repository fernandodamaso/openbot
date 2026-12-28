import { Stack } from "expo-router";
import { AndroidHeaderButton } from "@/shared/components/android-header-button";
import { haptics } from "@/shared/lib/haptics";
import { isAndroid } from "@/shared/lib/platform";

export function HeaderTextAction({
  label,
  disabled = false,
  onPress,
}: {
  label: string;
  disabled?: boolean;
  onPress: () => void;
}) {
  const press = () => {
    if (disabled) return;
    void haptics.impact("light");
    onPress();
  };
  if (isAndroid)
    return (
      <AndroidHeaderButton
        placement="right"
        text={label}
        disabled={disabled}
        accessibilityLabel={label}
        onPress={press}
      />
    );
  return (
    <Stack.Toolbar placement="right">
      <Stack.Toolbar.Button disabled={disabled} accessibilityLabel={label} onPress={press}>
        {label}
      </Stack.Toolbar.Button>
    </Stack.Toolbar>
  );
}
