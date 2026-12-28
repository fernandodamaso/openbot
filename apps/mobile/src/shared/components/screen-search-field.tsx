import { Stack } from "expo-router";
import { SheetFormField } from "@/shared/components/sheet-form-field";
import { isIOS } from "@/shared/lib/platform";

export function ScreenSearchField({
  placeholder,
  value,
  onChange,
  returnKeyType,
  obscureBackground,
}: {
  placeholder: string;
  value: string;
  onChange: (text: string) => void;
  returnKeyType?: "search";
  obscureBackground?: boolean;
}) {
  return isIOS ? (
    <Stack.SearchBar
      placeholder={placeholder}
      autoCapitalize="none"
      hideWhenScrolling={false}
      hideNavigationBar={false}
      obscureBackground={obscureBackground}
      onChangeText={(event) => onChange(event.nativeEvent.text)}
      onCancelButtonPress={() => onChange("")}
    />
  ) : (
    <SheetFormField
      label={placeholder}
      hideLabel
      appearance="soft"
      placeholder={placeholder}
      autoCapitalize="none"
      autoCorrect={false}
      returnKeyType={returnKeyType}
      value={value}
      onChangeText={onChange}
    />
  );
}
