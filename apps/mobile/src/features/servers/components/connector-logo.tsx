import {
  DISCORD_MARK_PATH,
  GITHUB_MARK_PATH,
  ONEPASSWORD_MARK_PATH,
  PROTON_MARK_PATH,
  SLACK_MARK_PATH,
  TELEGRAM_MARK_PATH,
  WHATSAPP_MARK_PATH,
  X_MARK_PATH,
} from "@openbot/brand/connector-mark-shape";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import type { MobileConnectorId } from "@/features/servers/model/connectors";
import { Lock } from "@/shared/ui/icons";

const MARK_PATHS: Record<Exclude<MobileConnectorId, "bitwarden">, string> = {
  slack: SLACK_MARK_PATH,
  discord: DISCORD_MARK_PATH,
  telegram: TELEGRAM_MARK_PATH,
  whatsapp: WHATSAPP_MARK_PATH,
  github: GITHUB_MARK_PATH,
  onepassword: ONEPASSWORD_MARK_PATH,
  protonpass: PROTON_MARK_PATH,
};

const BRAND_COLORS: Record<MobileConnectorId, { tile: string; mark: string }> = {
  slack: { tile: "#4a154b", mark: "#ffffff" },
  discord: { tile: "#5865f2", mark: "#ffffff" },
  telegram: { tile: "#26a5e4", mark: "#ffffff" },
  whatsapp: { tile: "#25d366", mark: "#ffffff" },
  github: { tile: "#ffffff", mark: "#1b1f23" },
  onepassword: { tile: "#0a6cff", mark: "#ffffff" },
  bitwarden: { tile: "#175ddc", mark: "#ffffff" },
  protonpass: { tile: "#6d4aff", mark: "#ffffff" },
};

function BrandTile({ size, color, children }: { size: number; color: string; children: ReactNode }) {
  return (
    <View
      className="items-center justify-center border-grouped-border"
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.23),
        borderCurve: "continuous",
        borderWidth: StyleSheet.hairlineWidth,
        backgroundColor: color,
      }}
    >
      {children}
    </View>
  );
}

function BrandMark({ path, size, color }: { path: string; size: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d={path} fill={color} />
    </Svg>
  );
}

const markSize = (size: number) => Math.round(size * 0.58);

export function ConnectorLogo({ id, size = 32 }: { id: MobileConnectorId; size?: number }) {
  const { tile, mark } = BRAND_COLORS[id];
  return (
    <BrandTile size={size} color={tile}>
      {id === "bitwarden" ? (
        <Lock size={markSize(size)} color={mark} />
      ) : (
        <BrandMark path={MARK_PATHS[id]} size={markSize(size)} color={mark} />
      )}
    </BrandTile>
  );
}

export function XLogo({ size }: { size: number }) {
  return (
    <BrandTile size={size} color="#000000">
      <BrandMark path={X_MARK_PATH} size={markSize(size)} color="#ffffff" />
    </BrandTile>
  );
}
