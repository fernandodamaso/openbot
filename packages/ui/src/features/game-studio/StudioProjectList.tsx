import {
  Button,
  buttonVariants,
  ContextMenu,
  DropdownMenu,
  Ellipsis,
  Globe2,
  LabelTooltip,
  LabelTooltipTrigger,
  Pencil,
  Plus,
  Trash2,
} from "@openbot/ui";
import { createMemo, createSignal, createUniqueId, For, Show } from "solid-js";
import { TypingDots } from "../../components/TypingDots";
import { useText } from "../../text";
import { SidebarWaitIcon } from "../sidebar/SidebarAgentIndicator";
import { SIDEBAR_WAIT_TITLE } from "../sidebar/sidebar-filtering";
import type { SidebarAgentState } from "../sidebar/sidebar-types";
import { isLimitReached, type SiteState } from "./SiteModal";
import { StudioAppIcon } from "./StudioAppIcon";

export interface StudioListProject {
  id: string;
  name: string;
}

export interface StudioSharedProjectState {
  current: boolean;
  public: boolean;
  live: boolean;
  liveCreditCap: number;
  liveCreditsUsed: number;
}

export function sharedSiteState(shared: StudioSharedProjectState): Exclude<SiteState, "blocked"> {
  if (shared.live && isLimitReached(shared.liveCreditCap, shared.liveCreditsUsed)) return "paused";
  return shared.current ? "live" : "edits";
}

const SITE_HINTS = {
  live: "app.gameStudio.shareLiveHint",
  edits: "app.gameStudio.shareLiveOutdatedHint",
  paused: "app.gameStudio.shareStatusPaused",
} as const;

const SITE_STATUS = {
  live: "app.gameStudio.shareLive",
  edits: "app.gameStudio.shareStatusEdits",
  paused: "app.gameStudio.shareStatusPaused",
} as const;

export const sharedSiteHint = (shared: StudioSharedProjectState) => SITE_HINTS[sharedSiteState(shared)];

export interface StudioListProps {
  projects: readonly StudioListProject[];
  selected: string | null;
  states?: Readonly<Record<string, SidebarAgentState>> | undefined;
  sharedStates?: Readonly<Record<string, StudioSharedProjectState>> | undefined;
  exploreOpen?: boolean | undefined;
  onSelect: (id: string | null) => void;
}

export const STUDIO_LIST_ID = "studio-projects";

function StudioProjectMark(props: { state: SidebarAgentState | undefined }) {
  const { t } = useText();
  const label = () => {
    const state = props.state;
    if (state?.kind === "working") return t("app.gameStudio.working");
    if (state?.kind === "waiting") return t(SIDEBAR_WAIT_TITLE[state.reason]);
    if (state?.kind === "unread") return t("sidebar.state.unread", { count: state.count });
    return undefined;
  };
  const reason = () => (props.state?.kind === "waiting" ? props.state.reason : undefined);
  return (
    <Show when={label()}>
      {(text) => (
        <span class="studio-row-mark" data-kind={props.state?.kind}>
          <span class="sr-only">{text()}</span>
          <Show when={props.state?.kind === "working"}>
            <TypingDots class="studio-working-dots" />
          </Show>
          <Show when={reason()} keyed>
            {(waiting) => <SidebarWaitIcon reason={waiting} />}
          </Show>
        </span>
      )}
    </Show>
  );
}

function StudioProjectRow(props: {
  project: StudioListProject;
  selected: boolean;
  state: SidebarAgentState | undefined;
  shared: StudioSharedProjectState | undefined;
  onSelect: () => void;
  onRename?: (() => void) | undefined;
  onDelete?: (() => void) | undefined;
}) {
  const { t } = useText();
  const [menuOpen, setMenuOpen] = createSignal(false);
  const current = () => (props.selected ? "page" : undefined);
  const state = () => (props.selected && props.state?.kind === "unread" ? undefined : props.state);
  const hasActions = () => !!props.onRename || !!props.onDelete;
  const menuLabel = () => t("files.action.moreActions", { name: props.project.name });
  const sharedLabel = () => {
    const shared = props.shared;
    if (!shared) return undefined;
    const published = shared.public && sharedSiteState(shared) === "live";
    return t(published ? "app.gameStudio.sharePublished" : SITE_STATUS[sharedSiteState(shared)]);
  };
  return (
    <ContextMenu.Root modal={false}>
      <ContextMenu.Trigger as="li" class="studio-row" disabled={!hasActions()}>
        <Button
          type="button"
          variant="ghost"
          class="studio-row-open"
          title={props.project.name}
          aria-current={current()}
          onClick={() => props.onSelect()}
        >
          <StudioAppIcon id={props.project.id} name={props.project.name} />
          <span class="studio-row-name" dir="auto">
            {props.project.name}
          </span>
          <Show when={props.shared}>
            {(shared) => (
              <span class="studio-row-site" data-state={sharedSiteState(shared())} title={sharedLabel()}>
                <Show when={sharedSiteState(shared()) === "paused"}>
                  <span aria-hidden="true">{t("settings.hostedSites.paused")}</span>
                </Show>
                <span class="sr-only">{sharedLabel()}</span>
              </span>
            )}
          </Show>
          <StudioProjectMark state={state()} />
        </Button>
        <Show when={hasActions()}>
          <DropdownMenu.Root placement="bottom-end" gutter={4} modal={false} onOpenChange={setMenuOpen}>
            <LabelTooltip content={t("chat.actions.more")} disabled={menuOpen()}>
              <DropdownMenu.Trigger
                as={LabelTooltipTrigger}
                class={buttonVariants({
                  variant: "ghost",
                  size: "icon-sm",
                  class: "ui-icon-button studio-row-action",
                })}
                aria-label={menuLabel()}
              >
                <Ellipsis aria-hidden="true" />
              </DropdownMenu.Trigger>
            </LabelTooltip>
            <DropdownMenu.Portal>
              <DropdownMenu.Content class="studio-game-menu" aria-label={menuLabel()}>
                <Show when={props.onRename}>
                  <DropdownMenu.Item onSelectAfterClose={() => props.onRename?.()}>
                    <Pencil aria-hidden="true" />
                    <span>{t("common.rename")}</span>
                  </DropdownMenu.Item>
                </Show>
                <Show when={props.onDelete}>
                  <DropdownMenu.Item class="ui-action-menu-danger" onSelectAfterClose={() => props.onDelete?.()}>
                    <Trash2 aria-hidden="true" />
                    <span>{t("common.delete")}</span>
                  </DropdownMenu.Item>
                </Show>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </Show>
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content class="ui-action-menu studio-game-menu" aria-label={props.project.name}>
          <Show when={props.onRename}>
            <ContextMenu.Item onSelectAfterClose={() => props.onRename?.()}>
              <Pencil class="agent-context-icon size-4" aria-hidden="true" />
              <span>{t("common.rename")}</span>
            </ContextMenu.Item>
          </Show>
          <Show when={props.onDelete}>
            <ContextMenu.Item class="ui-action-menu-danger" onSelectAfterClose={() => props.onDelete?.()}>
              <Trash2 class="agent-context-icon size-4" aria-hidden="true" />
              <span>{t("common.delete")}</span>
            </ContextMenu.Item>
          </Show>
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}

export function StudioProjectList(
  props: StudioListProps & {
    onNew: () => void;
    onExplore?: (() => void) | undefined;
    onRename?: ((id: string) => void) | undefined;
    onDelete?: ((id: string) => void) | undefined;
  },
) {
  const { t } = useText();
  const newCurrent = () => (!props.exploreOpen && props.selected === null ? "page" : undefined);
  const exploreCurrent = () => (props.exploreOpen ? "page" : undefined);
  const liveTitle = createUniqueId();
  const othersTitle = createUniqueId();
  const live = createMemo(() => props.projects.filter((project) => props.sharedStates?.[project.id]));
  const others = createMemo(() => props.projects.filter((project) => !props.sharedStates?.[project.id]));
  const rows = (projects: () => readonly StudioListProject[], title: string) => (
    <ul aria-labelledby={live().length ? title : undefined}>
      <For each={projects()} keyed={(project) => project.id}>
        {(project) => (
          <StudioProjectRow
            project={project()}
            selected={!props.exploreOpen && props.selected === project().id}
            state={props.states?.[project().id]}
            shared={props.sharedStates?.[project().id]}
            onSelect={() => props.onSelect(project().id)}
            onRename={props.onRename && (() => props.onRename?.(project().id))}
            onDelete={props.onDelete && (() => props.onDelete?.(project().id))}
          />
        )}
      </For>
    </ul>
  );
  return (
    <nav id={STUDIO_LIST_ID} class="studio-side" aria-label={t("app.gameStudio.projects")}>
      <div class="studio-side-links">
        <div class="studio-row">
          <Button
            type="button"
            variant="ghost"
            class="studio-row-open"
            aria-current={newCurrent()}
            onClick={() => props.onNew()}
          >
            <Plus aria-hidden="true" />
            <span class="studio-row-name">{t("app.gameStudio.newProject")}</span>
          </Button>
        </div>
        <Show when={props.onExplore}>
          <div class="studio-row">
            <Button
              type="button"
              variant="ghost"
              class="studio-row-open"
              aria-current={exploreCurrent()}
              onClick={() => props.onExplore?.()}
            >
              <Globe2 aria-hidden="true" />
              <span class="studio-row-name">{t("app.gameStudio.explore")}</span>
            </Button>
          </div>
        </Show>
      </div>
      <div class="studio-rows" data-settling={props.sharedStates ? undefined : ""}>
        <Show when={live().length}>
          <h2 id={liveTitle} class="studio-rows-title" data-live="">
            {t("app.gameStudio.shareLive")}
          </h2>
          {rows(live, liveTitle)}
        </Show>
        <Show when={others().length}>
          <Show when={live().length}>
            <h2 id={othersTitle} class="studio-rows-title">
              {t("app.gameStudio.projects")}
            </h2>
          </Show>
          {rows(others, othersTitle)}
        </Show>
      </div>
    </nav>
  );
}
