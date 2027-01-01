import { Typography } from "heroui-native";
import { memo } from "react";
import { Pressable, View } from "react-native";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";
import { typeScale } from "@/shared/lib/type-scale";
import type { MarketplaceListing } from "../model/marketplace-listings";
import { ListingIcon } from "./marketplace-parts";

const PADDING = 12;
const GAP = 9;
const MINI_GAP = 4;
const FULL = 4;
const MINI_ICONS = 4;

export const AppFolder = memo(function AppFolder({
  id,
  title,
  listings,
  size,
  onOpen,
  onOpenAll,
}: {
  id: string;
  title: string;
  listings: readonly MarketplaceListing[];
  size: number;
  onOpen: (listing: MarketplaceListing) => void;
  onOpenAll: (id: string) => void;
}) {
  const { t } = useText();
  const icon = Math.floor((size - 2 * PADDING - GAP) / 2);
  const mini = Math.floor((icon - MINI_GAP) / 2);
  const more = listings.length > FULL;
  const large = listings.slice(0, more ? FULL - 1 : FULL);
  const small = more ? listings.slice(FULL - 1, FULL - 1 + MINI_ICONS) : [];
  const openAll = () => {
    void haptics.impact("soft");
    onOpenAll(id);
  };
  return (
    <View className="gap-1" style={{ width: size }}>
      <View
        className="flex-row flex-wrap bg-grouped"
        style={{ width: size, height: size, padding: PADDING, gap: GAP, borderRadius: 26, borderCurve: "continuous" }}
      >
        {large.map((listing) => (
          <Pressable
            key={listing.id}
            accessibilityRole="button"
            accessibilityLabel={listing.name}
            style={({ pressed }) => ({ width: icon, height: icon, opacity: pressed ? 0.6 : 1 })}
            onPress={() => {
              void haptics.impact("soft");
              onOpen(listing);
            }}
          >
            <ListingIcon listing={listing} size={icon} />
          </Pressable>
        ))}
        {small.length > 0 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("mobile.marketplace.overview.seeAllOf", { name: title })}
            className="flex-row flex-wrap"
            style={({ pressed }) => ({ width: icon, height: icon, gap: MINI_GAP, opacity: pressed ? 0.6 : 1 })}
            onPress={openAll}
          >
            {small.map((listing) => (
              <ListingIcon key={listing.id} listing={listing} size={mini} />
            ))}
          </Pressable>
        ) : null}
      </View>
      <Pressable
        accessibilityRole="button"
        hitSlop={{ bottom: 8 }}
        className="items-center py-1"
        style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
        onPress={openAll}
      >
        <Typography.Paragraph numberOfLines={1} align="center" className="font-medium" style={typeScale.preview}>
          {title}
        </Typography.Paragraph>
      </Pressable>
    </View>
  );
});
