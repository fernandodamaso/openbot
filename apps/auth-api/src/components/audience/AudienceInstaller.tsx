import { AppLogo, PlatformLogo } from "@openbot/brand";
import { Match, Switch } from "solid-js";
import { AUDIENCE_TEXT } from "../../lib/audience-pages";
import type { DownloadPlatform } from "../../lib/download-platforms";
import "./AudienceInstaller.css";

export function AudienceInstaller(props: { platform: DownloadPlatform }) {
  const text = AUDIENCE_TEXT.next.picture;
  return (
    <Switch>
      <Match when={props.platform === "macos"}>
        <div class="audience-installer-window">
          <span class="audience-installer-lights">
            <i />
            <i />
            <i />
          </span>
          <div class="audience-installer-drag">
            <span class="audience-installer-app">
              <AppLogo variant="production" />
              <AppLogo variant="production" class="audience-installer-dragged" />
              {text.app}
            </span>
            <svg class="audience-installer-arrow" viewBox="0 0 64 20" fill="none" aria-hidden="true">
              <path d="M3 15C18 3 40 3 56 12" />
              <path d="M49 13.5 57.5 12.8 54 5" />
            </svg>
            <span class="audience-installer-app">
              <svg class="audience-installer-folder" viewBox="0 0 56 56" fill="none" aria-hidden="true">
                <path
                  class="audience-installer-folder-back"
                  d="M4 15a6 6 0 0 1 6-6h11.5a6 6 0 0 1 4.6 2.1l2.4 2.9H46a6 6 0 0 1 6 6v20H4Z"
                />
                <rect class="audience-installer-folder-front" x="4" y="18" width="48" height="30" rx="6" />
                <path class="audience-installer-folder-mark" d="M28 25.5 20.8 40M28 25.5 35.2 40M19 36h18" />
              </svg>
              {text.applications}
            </span>
          </div>
        </div>
      </Match>
      <Match when={props.platform === "windows"}>
        <div class="audience-installer-window">
          <div class="audience-installer-titlebar">
            <PlatformLogo platform="windows" />
            {text.setup}
            <svg viewBox="0 0 10 10" fill="none" aria-hidden="true">
              <path d="m1 1 8 8M9 1 1 9" />
            </svg>
          </div>
          <div class="audience-installer-setup">
            <AppLogo variant="production" />
            <div>
              <span>{text.installing}</span>
              <span class="audience-installer-progress" />
            </div>
          </div>
        </div>
      </Match>
      <Match when={props.platform === "linux"}>
        <div class="audience-installer-window">
          <div class="audience-installer-file">
            <AppLogo variant="production" />
            {text.file}
          </div>
          <div class="audience-installer-permission">
            {text.permission}
            <span class="audience-installer-switch" />
          </div>
        </div>
      </Match>
    </Switch>
  );
}
