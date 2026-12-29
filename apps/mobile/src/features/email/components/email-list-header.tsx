import { SearchField, Typography } from "heroui-native";
import { useThemeColor } from "heroui-native/hooks";
import { Pressable, View } from "react-native";
import { EMAIL_FILTER_NAMES, type EmailFilter } from "@/features/email/model/email-model";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";
import { typeScale } from "@/shared/lib/type-scale";
import { X } from "@/shared/ui/icons";

function FilterChip({ label, removeLabel, onRemove }: { label: string; removeLabel: string; onRemove: () => void }) {
  const foreground = String(useThemeColor("foreground"));
  return (
    <View className="flex-row items-center rounded-full bg-control">
      <View accessible accessibilityRole="text" className="py-1.5 pl-3">
        <Typography.Paragraph numberOfLines={1} className="font-medium" style={typeScale.caption}>
          {label}
        </Typography.Paragraph>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={removeLabel}
        hitSlop={6}
        className="py-1.5 pr-2.5 pl-1.5"
        onPress={() => {
          void haptics.selection();
          onRemove();
        }}
      >
        <X size={14} color={foreground} />
      </Pressable>
    </View>
  );
}

export function EmailSearchField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { t } = useText();
  return (
    <View className="px-4 pb-2">
      <SearchField value={value} onChange={onChange}>
        <SearchField.Group>
          <SearchField.SearchIcon />
          <SearchField.Input
            accessibilityLabel={t("mobile.email.search.label")}
            placeholder={t("mobile.email.search.label")}
            returnKeyType="search"
            autoCorrect={false}
          />
          <SearchField.ClearButton accessibilityLabel={t("mobile.email.search.clear")} />
        </SearchField.Group>
      </SearchField>
    </View>
  );
}

export function EmailFilterChips({
  filter,
  tagName,
  looseSender,
  senderLabel,
  onClearFilter,
  onClearTag,
  onClearSender,
}: {
  filter: EmailFilter;
  tagName: string | null;
  looseSender: string | null;
  senderLabel: (address: string) => string;
  onClearFilter: () => void;
  onClearTag: () => void;
  onClearSender: () => void;
}) {
  const { t } = useText();
  if (filter === "all" && tagName === null && looseSender === null) return null;
  const filterName = filter === "all" ? null : t(EMAIL_FILTER_NAMES[filter]);
  return (
    <View className="flex-row flex-wrap gap-2 px-4 pb-2">
      {filterName ? (
        <FilterChip
          label={filterName}
          removeLabel={t("mobile.email.filter.remove", { name: filterName })}
          onRemove={onClearFilter}
        />
      ) : null}
      {tagName ? (
        <FilterChip
          label={tagName}
          removeLabel={t("mobile.email.filter.remove", { name: tagName })}
          onRemove={onClearTag}
        />
      ) : null}
      {looseSender ? (
        <FilterChip
          label={t("mobile.email.filter.fromName", { name: senderLabel(looseSender) })}
          removeLabel={t("mobile.email.filter.showAnyone")}
          onRemove={onClearSender}
        />
      ) : null}
    </View>
  );
}
