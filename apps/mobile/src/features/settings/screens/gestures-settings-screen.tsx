import { useUniwind } from "uniwind";
import { HapticsSection } from "@/features/settings/components/haptics-section";
import { PreferenceSwitchSection } from "@/features/settings/components/preference-switch-section";
import { SettingsContent, SettingsSection } from "@/features/settings/components/settings-content";
import { SettingsPictureChoice } from "@/features/settings/components/settings-picture-choice";
import { SwipePicture } from "@/features/settings/components/settings-pictures";
import {
  type ChatSwipeAction,
  saveChatPullPreference,
  saveChatSwipePreference,
  useChatPullPreference,
  useChatSwipePreference,
} from "@/features/settings/model/chat-swipe";
import { saveDrawerSwipePreference, useDrawerSwipePreference } from "@/features/settings/model/drawer-swipe";
import { useSaveFailure } from "@/shared/lib/save-failure";
import { useText } from "@/shared/lib/text";
import { END_X } from "@/shared/lib/text-direction";

export function GesturesSettingsScreen() {
  const { t } = useText();
  const { theme } = useUniwind();
  const dark = theme === "dark";
  const drawerSwipe = useDrawerSwipePreference();
  const chatSwipe = useChatSwipePreference();
  const chatPull = useChatPullPreference();
  const { failure, fail, clear } = useSaveFailure();
  const chatSwipeLabel =
    END_X === 1 ? t("mobile.settings.conversations.swipeLeft") : t("mobile.settings.conversations.swipeRight");

  return (
    <SettingsContent>
      <SettingsSection title={chatSwipeLabel} failure={failure}>
        <SettingsPictureChoice<ChatSwipeAction>
          label={chatSwipeLabel}
          value={chatSwipe.action}
          disabled={!chatSwipe.ready}
          options={[
            {
              value: "question",
              label: t("mobile.settings.conversations.swipeQuestion"),
              picture: (play) => <SwipePicture target="question" play={play} />,
            },
            {
              value: "threads",
              label: t("mobile.settings.conversations.swipeThreads"),
              picture: (play) => <SwipePicture target="threads" play={play} />,
            },
            {
              value: "browser",
              label: t("mobile.settings.conversations.swipeBrowser"),
              picture: (play) => <SwipePicture target="browser" play={play} />,
            },
            {
              value: "off",
              label: t("mobile.settings.conversations.swipeOff"),
              picture: (play) => <SwipePicture target="off" play={play} />,
            },
          ]}
          onChange={(next) => {
            clear();
            void saveChatSwipePreference(next).catch(fail);
          }}
        />
      </SettingsSection>
      <PreferenceSwitchSection
        switches={[
          {
            label: t("mobile.settings.gestures.drawerSwipe"),
            preference: drawerSwipe,
            save: saveDrawerSwipePreference,
          },
          { label: t("mobile.settings.conversations.pullInfo"), preference: chatPull, save: saveChatPullPreference },
        ]}
        dark={dark}
      />
      <HapticsSection dark={dark} />
    </SettingsContent>
  );
}
