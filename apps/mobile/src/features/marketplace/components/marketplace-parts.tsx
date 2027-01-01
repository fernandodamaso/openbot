import { Image } from "expo-image";
import { Typography } from "heroui-native";
import { useThemeColor } from "heroui-native/hooks";
import { type PropsWithChildren, type ReactNode, useState } from "react";
import { Pressable, type PressableProps, View } from "react-native";
import { useCSSVariable } from "uniwind";
import { AvatarThumbnail } from "@/features/agents/components/bloub-avatar";
import { ConnectorLogo, XLogo } from "@/features/servers/components/connector-logo";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";
import { typeScale } from "@/shared/lib/type-scale";
import { CircleCheck } from "@/shared/ui/icons";
import { APP_GROUP_LABELS } from "../model/app-groups";
import { CATEGORY_LABELS, KIND_SINGULAR_LABELS, type MarketplaceListing } from "../model/marketplace-listings";

export function ListingIcon({ listing, size = 44 }: { listing: MarketplaceListing; size?: number }) {
  const [failed, setFailed] = useState(false);
  const [surface, muted] = useThemeColor(["surface-secondary", "muted"]);
  const radius = listing.kind === "agent" ? size / 2 : Math.round(size * 0.23);
  if (listing.kind === "app" && listing.source === "connector")
    return <ConnectorLogo id={listing.connector} size={size} />;
  if (listing.kind === "app" && listing.source === "x") return <XLogo size={size} />;
  if (listing.imageUrl && !failed)
    return (
      <Image
        accessibilityIgnoresInvertColors
        source={{ uri: listing.imageUrl }}
        contentFit="cover"
        recyclingKey={listing.imageUrl}
        style={{ width: size, height: size, borderRadius: radius }}
        onError={() => setFailed(true)}
      />
    );
  if (listing.kind === "agent")
    return <AvatarThumbnail seed={listing.avatarSeed} hue={listing.avatarHue} size={size} />;
  return (
    <View
      className="items-center justify-center"
      style={{
        width: size,
        height: size,
        borderRadius: radius,
        borderCurve: "continuous",
        backgroundColor: String(surface),
      }}
    >
      <Typography.Paragraph
        style={{ ...typeScale.rowTitle, color: String(muted), fontSize: size * 0.4, lineHeight: size * 0.5 }}
      >
        {listing.name.slice(0, 1).toLocaleUpperCase()}
      </Typography.Paragraph>
    </View>
  );
}

export function useListingSubtitle(): (listing: MarketplaceListing) => string {
  const { t } = useText();
  return (listing) => {
    const label =
      listing.kind === "app"
        ? listing.group
          ? t(APP_GROUP_LABELS[listing.group])
          : null
        : listing.category
          ? t(CATEGORY_LABELS[listing.category])
          : null;
    return [t(KIND_SINGULAR_LABELS[listing.kind]), label].filter(Boolean).join(" · ");
  };
}

export function PlainRow({
  icon,
  title,
  detail,
  detailClassName = "text-grouped-secondary",
  trailing,
  ...pressable
}: {
  icon: ReactNode;
  title: string;
  detail: string;
  detailClassName?: string;
  trailing: ReactNode;
} & Omit<PressableProps, "children" | "style" | "className">) {
  return (
    <Pressable
      accessibilityRole="button"
      {...pressable}
      className="flex-row items-center gap-3.5 px-5 py-2"
      style={({ pressed }) => ({ minHeight: 62, opacity: pressed ? 0.6 : 1 })}
    >
      {icon}
      <View className="min-w-0 flex-1">
        <Typography.Paragraph numberOfLines={1} className="font-medium" style={typeScale.rowTitle}>
          {title}
        </Typography.Paragraph>
        {detail ? (
          <Typography.Paragraph numberOfLines={1} className={detailClassName} style={typeScale.preview}>
            {detail}
          </Typography.Paragraph>
        ) : null}
      </View>
      {trailing}
    </Pressable>
  );
}

export function ListingRow({
  listing,
  installed,
  showKind,
  onPress,
}: {
  listing: MarketplaceListing;
  installed: boolean;
  showKind: boolean;
  onPress: () => void;
}) {
  const { t } = useText();
  const success = String(useCSSVariable("--openbot-success-text"));
  return (
    <PlainRow
      icon={<ListingIcon listing={listing} />}
      title={listing.name}
      detail={[showKind ? t(KIND_SINGULAR_LABELS[listing.kind]) : null, listing.description]
        .filter(Boolean)
        .join(" · ")}
      trailing={installed ? <CircleCheck color={success} size={20} /> : null}
      accessibilityLabel={installed ? t("mobile.marketplace.row.installed", { name: listing.name }) : listing.name}
      onPress={() => {
        void haptics.impact("soft");
        onPress();
      }}
    />
  );
}

export function MarketplaceNote({ children }: PropsWithChildren) {
  return (
    <Typography.Paragraph className="px-5 text-grouped-secondary" style={typeScale.preview}>
      {children}
    </Typography.Paragraph>
  );
}

export function MarketplaceHeading({ title }: { title: string }) {
  return (
    <Typography.Heading type="h4" className="px-5 pb-1">
      {title}
    </Typography.Heading>
  );
}
