import { sharedAppLink } from "@openbot/contracts/game-studio";
import type { StudioExploreApp } from "@openbot/contracts/studio-explore";
import {
  Button,
  ExternalLink,
  Heading,
  IconButton,
  LabelTooltip,
  LabelTooltipTrigger,
  RotateCcw,
  Split,
  Text,
  X,
} from "@openbot/ui";
import { createMemo, createSignal, onSettled, Show } from "solid-js";
import { useText } from "../../text";

export interface StudioExploreDrawerProps {
  app: StudioExploreApp;
  remixing?: boolean | undefined;
  canRemix?: boolean | undefined;
  allowLocalSites?: boolean | undefined;
  onClose: (ownedFocus: boolean) => void;
  onRemix: (app: StudioExploreApp) => void;
  onOpenExternal?: ((url: string) => void) | undefined;
}

export function StudioExploreDrawer(props: StudioExploreDrawerProps) {
  const { t } = useText();
  const [reloadCount, setReloadCount] = createSignal(0);

  let drawer: HTMLElement | undefined;

  function close() {
    const focused = document.activeElement;
    props.onClose(!focused || focused === document.body || drawer?.contains(focused) === true);
  }

  onSettled(() => {
    drawer?.focus({ preventScroll: true });
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || drawer?.closest("[hidden]")) return;
      event.preventDefault();
      close();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  });

  const validatedUrl = createMemo(() => sharedAppLink(props.app.url, Boolean(props.allowLocalSites)));
  const stageKey = () => `${props.app.id}:${reloadCount()}`;
  const canRemix = () => props.canRemix !== false;
  const remixLoading = () => Boolean(props.remixing);
  const remixDisabled = () => !props.app.allowsRemix || !canRemix() || remixLoading();
  const remixTooltipDisabled = () => canRemix() || !props.app.allowsRemix;
  const remixLabel = () => {
    if (remixLoading()) return t("app.gameStudio.exploreRemixing");
    if (!props.app.allowsRemix) return t("app.gameStudio.exploreRemixOff");
    return t("app.gameStudio.exploreRemix");
  };
  const showExternal = () => Boolean(validatedUrl() && props.onOpenExternal);

  return (
    <aside
      ref={drawer}
      class="studio-explore-drawer"
      tabindex={-1}
      aria-label={t("app.gameStudio.explorePlayApp", { name: props.app.title })}
    >
      <header class="studio-explore-drawer-head">
        <Heading as="h2" size="sm" dir="auto" class="studio-explore-drawer-title">
          {props.app.title}
        </Heading>
        <div class="studio-explore-drawer-head-actions">
          <LabelTooltip content={t("app.gameStudio.exploreRemixUnavailable")} disabled={remixTooltipDisabled()}>
            <LabelTooltipTrigger as="span">
              <Button
                type="button"
                size="sm"
                class="studio-explore-drawer-remix"
                loading={remixLoading()}
                loadingLabel={t("app.gameStudio.exploreRemixing")}
                disabled={remixDisabled()}
                onClick={() => props.onRemix(props.app)}
              >
                <Split aria-hidden="true" />
                {remixLabel()}
              </Button>
            </LabelTooltipTrigger>
          </LabelTooltip>
          <IconButton
            type="button"
            variant="ghost"
            size="icon-sm"
            label={t("app.gameStudio.restart")}
            onClick={() => setReloadCount((count) => count + 1)}
          >
            <RotateCcw aria-hidden="true" />
          </IconButton>
          <Show when={showExternal()}>
            <IconButton
              type="button"
              variant="ghost"
              size="icon-sm"
              label={t("app.gameStudio.exploreOpenExternal")}
              onClick={() => {
                const url = validatedUrl();
                if (url) props.onOpenExternal?.(url);
              }}
            >
              <ExternalLink aria-hidden="true" />
            </IconButton>
          </Show>
          <IconButton type="button" variant="ghost" size="icon-sm" label={t("common.close")} onClick={close}>
            <X aria-hidden="true" />
          </IconButton>
        </div>
      </header>

      <div class="studio-explore-drawer-stage">
        <Show
          when={validatedUrl()}
          fallback={
            <div class="studio-explore-drawer-unavailable">
              <Text as="p" variant="body-sm" tone="muted">
                {t("app.gameStudio.explorePreviewUnavailable")}
              </Text>
            </div>
          }
        >
          {(url) => (
            <Show when={stageKey()} keyed>
              {(_key) => (
                <iframe
                  title={props.app.title}
                  sandbox="allow-scripts allow-forms allow-same-origin"
                  referrerpolicy="no-referrer"
                  src={url()}
                />
              )}
            </Show>
          )}
        </Show>
      </div>
    </aside>
  );
}
