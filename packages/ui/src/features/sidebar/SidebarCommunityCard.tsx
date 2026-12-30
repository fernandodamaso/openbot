import { Button, IconButton } from "@openbot/ui";
import { PlushMascot } from "../../plush-loader";
import { useText } from "../../text";
import { DiscordMark, XMark } from "../settings/brand-marks";
import { SidebarPromoCardFrame } from "./SidebarPromoCardFrame";

export function SidebarCommunityCard(props: {
  onJoinDiscord: () => void;
  onFollowX: () => void;
  onDismiss: () => void;
}) {
  const { t } = useText();
  return (
    <SidebarPromoCardFrame
      class="sidebar-community-card"
      title={t("sidebar.community.title")}
      body={t("sidebar.community.body")}
      dismissLabel={t("sidebar.community.dismiss")}
      actionsLayout="split"
      onDismiss={props.onDismiss}
      stage={() => (
        <div class="sidebar-community-stage" aria-hidden="true">
          <span class="sidebar-community-tile" data-index="0">
            <DiscordMark class="sidebar-community-tile-mark" />
          </span>
          <span class="sidebar-community-tile" data-index="1">
            <XMark class="sidebar-community-tile-mark" />
          </span>
          <span class="sidebar-community-plush">
            <PlushMascot face="happy" />
          </span>
        </div>
      )}
      actions={
        <>
          <Button type="button" size="sm" onClick={() => props.onJoinDiscord()}>
            <DiscordMark class="sidebar-mobile-app-platform-logo" />
            <span class="sidebar-mobile-app-button-label">{t("sidebar.community.joinDiscord")}</span>
          </Button>
          <IconButton
            size="icon-sm"
            class="sidebar-promo-icon-action"
            label={t("sidebar.community.followX")}
            onClick={() => props.onFollowX()}
          >
            <XMark class="sidebar-mobile-app-platform-logo" />
          </IconButton>
        </>
      }
    />
  );
}
