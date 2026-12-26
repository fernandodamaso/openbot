import { Stack } from "expo-router";
import { AndroidHeaderButton } from "@/shared/components/android-header-button";
import { haptics } from "@/shared/lib/haptics";
import { isAndroid } from "@/shared/lib/platform";
import { Plus } from "@/shared/ui/icons";

export function HeaderAddAction({ label, onPress }: { label: string; onPress: () => void }) {
  const press = () => {
    void haptics.impact("light");
    onPress();
  };
  if (isAndroid)
    return <AndroidHeaderButton placement="right" icon={Plus} accessibilityLabel={label} onPress={press} />;
  return (
    <Stack.Toolbar placement="right">
      <Stack.Toolbar.Button icon="plus" accessibilityLabel={label} onPress={press} />
    </Stack.Toolbar>
  );
}
