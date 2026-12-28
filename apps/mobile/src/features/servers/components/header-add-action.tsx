import { Stack } from "expo-router";
import { AndroidHeaderButton } from "@/shared/components/android-header-button";
import { haptics } from "@/shared/lib/haptics";
import { isAndroid } from "@/shared/lib/platform";
import { Plus } from "@/shared/ui/icons";

export function HeaderAddAction({
  label,
  hidden = false,
  disabled = false,
  onPress,
}: {
  label: string;
  hidden?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const press = () => {
    if (hidden || disabled) return;
    void haptics.impact("light");
    onPress();
  };
  if (isAndroid)
    return (
      <AndroidHeaderButton
        placement="right"
        icon={Plus}
        accessibilityLabel={label}
        hidden={hidden}
        disabled={disabled}
        onPress={press}
      />
    );
  return (
    <Stack.Toolbar placement="right">
      <Stack.Toolbar.Button
        icon="plus"
        accessibilityLabel={label}
        hidden={hidden}
        disabled={disabled}
        onPress={press}
      />
    </Stack.Toolbar>
  );
}
