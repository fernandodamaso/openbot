import type { AppTextKey } from "@openbot/i18n";
import { SlidingTabs } from "@openbot/ui";
import { For } from "solid-js";
import { AVATAR_STYLES, type AvatarStyle } from "../../bloub-avatar";
import { useText } from "../../text";

export const AVATAR_STYLE_LABELS: Readonly<Record<AvatarStyle, AppTextKey>> = {
  plush: "agentSettings.avatar.stylePlush",
  flat: "agentSettings.avatar.styleFlat",
  glow: "agentSettings.avatar.styleGlow",
};

export function AvatarStyleTabs(props: {
  value: AvatarStyle;
  onChange: (style: AvatarStyle) => void;
  disabled?: boolean | undefined;
}) {
  const { t } = useText();
  return (
    <SlidingTabs.Root
      value={props.value}
      disabled={props.disabled ?? false}
      onChange={(value) => {
        const style = AVATAR_STYLES.find((option) => option === value);
        if (style && style !== props.value) props.onChange(style);
      }}
    >
      <SlidingTabs.List class="avatar-style-tabs" aria-label={t("agentSettings.avatar.style")}>
        <For each={AVATAR_STYLES}>
          {(style) => <SlidingTabs.Trigger value={style}>{t(AVATAR_STYLE_LABELS[style])}</SlidingTabs.Trigger>}
        </For>
      </SlidingTabs.List>
    </SlidingTabs.Root>
  );
}
