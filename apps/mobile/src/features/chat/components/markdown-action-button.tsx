import { Button } from "heroui-native";
import type { MarkdownActions } from "./chat-dashboard-links";

export function MarkdownActionButton({
  label,
  state,
  isDisabled = false,
  onPress,
}: {
  label: string;
  state: ReturnType<MarkdownActions["state"]>;
  isDisabled?: boolean;
  onPress: () => void;
}) {
  const chosen = state === "chosen";
  return (
    <Button
      size="sm"
      variant={chosen ? "primary" : "secondary"}
      className="h-auto min-h-10 max-w-full py-2"
      accessibilityState={{ selected: chosen }}
      isDisabled={isDisabled}
      style={state === "other" ? { opacity: 0.5 } : undefined}
      onPress={onPress}
    >
      <Button.Label className="shrink text-center">{label}</Button.Label>
    </Button>
  );
}
