import { PlatformLogo } from "@openbot/brand";
import { createSignal, createUniqueId, For, onSettled, Show } from "solid-js";
import { landingAnalytics } from "../../lib/analytics";
import { AUDIENCE_TEXT } from "../../lib/audience-pages";
import { type DownloadPlatform, detectDownloadPlatform } from "../../lib/download-platforms";
import { OPENBOT_ALTERNATE_DOWNLOAD_LINKS, OPENBOT_DOWNLOAD_LINKS } from "../../lib/landing-links";
import { isMobileDevice } from "../../lib/mobile-apps";
import { createDownloadMenu } from "../landing/createDownloadMenu";
import { LandingIcon } from "../landing/LandingIcon";
import "./AudienceDownload.css";

type ComputerId = keyof typeof AUDIENCE_TEXT.download.options;

export interface AudienceDownload {
  id: ComputerId;
  platform: DownloadPlatform;
  href: string;
}

const COMPUTERS: Record<ComputerId, AudienceDownload> = {
  macos: { id: "macos", platform: "macos", href: OPENBOT_DOWNLOAD_LINKS.macos },
  "macos-intel": { id: "macos-intel", platform: "macos", href: OPENBOT_ALTERNATE_DOWNLOAD_LINKS.macos },
  windows: { id: "windows", platform: "windows", href: OPENBOT_DOWNLOAD_LINKS.windows },
  linux: { id: "linux", platform: "linux", href: OPENBOT_DOWNLOAD_LINKS.linux },
  "linux-arm": { id: "linux-arm", platform: "linux", href: OPENBOT_ALTERNATE_DOWNLOAD_LINKS.linux },
};

const COMPUTER_ORDER = [
  "macos",
  "macos-intel",
  "windows",
  "linux",
  "linux-arm",
] as const satisfies readonly ComputerId[];

let detectionTracked = false;

function detectComputer(): DownloadPlatform | undefined {
  const detected = detectDownloadPlatform(globalThis.navigator);
  if (detected && !detectionTracked && !isMobileDevice(globalThis.navigator)) {
    detectionTracked = true;
    landingAnalytics.trackDownloadSelected(detected, true);
  }
  return detected;
}

function startsDownload(event: MouseEvent): boolean {
  return event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey;
}

export function AudienceDownloadButton(props: {
  label?: string;
  last: AudienceDownload | undefined;
  onDownload: (download: AudienceDownload) => void;
}) {
  const menuId = createUniqueId();
  const menu = createDownloadMenu();
  const [computer, setComputer] = createSignal<ComputerId>("macos");
  const current = () => COMPUTERS[computer()];
  const label = () => props.label ?? AUDIENCE_TEXT.download[current().platform];

  onSettled(() => {
    const selected = props.last?.id ?? detectComputer();
    if (selected) setComputer(selected);
  });

  function download(event: MouseEvent, selected: AudienceDownload): void {
    if (startsDownload(event)) setTimeout(() => props.onDownload(selected));
  }

  function downloadFromMenu(event: MouseEvent, id: ComputerId): void {
    if (!startsDownload(event)) return;
    landingAnalytics.trackDownloadSelected(COMPUTERS[id].platform, false);
    setTimeout(() => {
      setComputer(id);
      menu.closeMenu(true);
      props.onDownload(COMPUTERS[id]);
    });
  }

  function handleMenuKeyDown(event: KeyboardEvent): void {
    if (event.key === "Tab") {
      menu.closeMenu();
      return;
    }
    if (event.key === " " && event.target instanceof HTMLAnchorElement) {
      event.preventDefault();
      event.target.click();
      return;
    }
    menu.handleKeyDown(event);
  }

  return (
    <div
      ref={menu.setRoot}
      class="landing-download-selector audience-download"
      data-detected-platform={current().platform}
      data-open={menu.open() ? "true" : "false"}
    >
      <div class="landing-download-split audience-download-split">
        <a
          class="landing-download-primary"
          href={current().href}
          data-state="available"
          onClick={(event) => download(event, current())}
        >
          <PlatformLogo platform={current().platform} solid />
          {label()}
        </a>
        <button
          ref={menu.setTrigger}
          class="landing-download-trigger"
          type="button"
          aria-label={AUDIENCE_TEXT.download.choose}
          aria-haspopup="menu"
          aria-expanded={menu.open() ? "true" : "false"}
          aria-controls={menu.open() ? menuId : undefined}
          onClick={() => (menu.open() ? menu.closeMenu() : menu.openMenu())}
          onKeyDown={menu.handleKeyDown}
        >
          <LandingIcon name="chevron-down" />
        </button>
      </div>

      <Show when={menu.open()}>
        <div
          id={menuId}
          class="landing-download-menu audience-download-menu"
          role="menu"
          aria-label={AUDIENCE_TEXT.download.platforms}
          onKeyDown={handleMenuKeyDown}
        >
          <For each={COMPUTER_ORDER}>
            {(id) => (
              <a
                class="landing-download-menu-item"
                href={COMPUTERS[id].href}
                role="menuitem"
                data-state="available"
                data-selected={computer() === id ? "true" : undefined}
                onClick={(event) => downloadFromMenu(event, id)}
              >
                <PlatformLogo platform={COMPUTERS[id].platform} />
                <span>{AUDIENCE_TEXT.download.options[id]}</span>
              </a>
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}
