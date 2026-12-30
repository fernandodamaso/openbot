import type { StudioStarterApp } from "@openbot/contracts/game-studio";
import type { CreateAgentInput } from "@openbot/contracts/ipc";
import type { CreationModelChoice } from "@openbot/ui/features/agents/agent-creation-model";
import type { StudioSharedProjectState } from "@openbot/ui/features/game-studio/GameStudio";
import type { StudioChatSize } from "@openbot/ui/features/game-studio/StudioProjectView";
import { createEffect, createMemo, createRoot, createStore, getOwner, runWithOwner, untrack } from "solid-js";
import { createStudioFiles } from "./studio-files";
import {
  readStudioSelection,
  readStudioTabs,
  studioSelectionKey,
  studioTabsKey,
  writeStudioSelection,
  writeStudioTabs,
} from "./studio-projects-storage";

export interface StudioModelChoice extends CreationModelChoice {
  fastMode?: boolean | undefined;
  ultrafast?: boolean | undefined;
}

type StudioCreateOrigin = "idea" | "copy";

export function sameFiles(first: readonly string[] = [], second: readonly string[] = []) {
  return first.length === second.length && first.every((id, index) => id === second[index]);
}

function createGameStudioDraft(serverId: string | undefined, accountId: string | undefined) {
  const key = studioSelectionKey(serverId, accountId);
  const tabsKey = studioTabsKey(serverId, accountId);
  const savedProject = readStudioSelection(key);
  const files = createStudioFiles(serverId);
  const [state, setState] = createStore<{
    tabs: (string | null)[];
    projectId: string | null;
    exploreOpen: boolean;
    drafts: Record<string, string>;
    chatSizes: Record<string, StudioChatSize>;
    pointed: Record<string, string>;
    typed: string;
    starters: Record<string, StudioStarterApp>;
    play: string | null;
    hide: string | null;
    model: StudioModelChoice | undefined;
    sending: boolean;
    sharedStates: Record<string, StudioSharedProjectState> | undefined;
  }>({
    tabs: readStudioTabs(tabsKey, savedProject),
    projectId: savedProject,
    exploreOpen: false,
    drafts: {},
    chatSizes: {},
    pointed: {},
    typed: "",
    starters: {},
    play: null,
    hide: null,
    model: undefined,
    sending: false,
    sharedStates: undefined,
  });
  if (key) {
    createEffect(
      () => state.projectId,
      (projectId) => {
        writeStudioSelection(key, projectId);
      },
      { defer: true },
    );
  }
  if (tabsKey) {
    createEffect(
      () => [...state.tabs],
      (tabs) => {
        writeStudioTabs(tabsKey, tabs);
      },
      { defer: true },
    );
  }
  const hasIdea = () => !!state.typed || state.sending || files.held(null);
  function selectProject(id: string | null) {
    const keepsIdea = hasIdea();
    setState((draft) => {
      if (!draft.tabs.length && id && keepsIdea) draft.tabs.push(null);
      if (!draft.tabs.includes(id)) draft.tabs.push(id);
      draft.projectId = id;
      draft.exploreOpen = false;
      draft.play = null;
    });
  }
  function setExploreOpen(open: boolean) {
    setState((draft) => {
      draft.exploreOpen = open;
    });
  }
  function openProject(id: string) {
    selectProject(id);
    if (!hasIdea()) closeTabs([null]);
  }
  function closeTabs(ids: readonly (string | null)[]) {
    setState((draft) => {
      const closing = new Set(ids);
      const active = draft.tabs.indexOf(draft.projectId);
      const remaining = draft.tabs.filter((id) => !closing.has(id));
      if (closing.has(draft.projectId)) {
        const before = draft.tabs.slice(0, active).filter((id) => !closing.has(id)).length;
        draft.projectId = remaining[Math.min(before, remaining.length - 1)] ?? null;
        draft.play = null;
      }
      draft.tabs = remaining;
    });
  }
  function moveTab(id: string | null, target: string | null) {
    setState((draft) => {
      const from = draft.tabs.indexOf(id);
      const to = draft.tabs.indexOf(target);
      if (from < 0 || to < 0 || from === to) return;
      draft.tabs.splice(from, 1);
      draft.tabs.splice(to, 0, id);
    });
  }
  function playProject(id: string) {
    openProject(id);
    setState((draft) => {
      draft.play = id;
    });
  }
  function finishPlayRequest() {
    setState((draft) => {
      draft.play = null;
    });
  }
  function hideProject(id: string) {
    setState((draft) => {
      draft.hide = id;
    });
  }
  function finishHideRequest() {
    setState((draft) => {
      draft.hide = null;
    });
  }
  function forgetProject(id: string) {
    closeTabs([id]);
    setState((draft) => {
      delete draft.drafts[id];
      delete draft.chatSizes[id];
      delete draft.starters[id];
      delete draft.pointed[id];
    });
  }
  function resizeChat(id: string, dimension: keyof StudioChatSize, pixels: number | undefined) {
    setState((draft) => {
      if (draft.chatSizes[id]?.[dimension] === pixels) return;
      const next = { ...draft.chatSizes[id] };
      if (pixels === undefined) delete next[dimension];
      else next[dimension] = pixels;
      draft.chatSizes[id] = next;
    });
  }
  function setSharedStates(states: Record<string, StudioSharedProjectState>) {
    setState((draft) => {
      draft.sharedStates = states;
    });
  }
  function changeProjectDraft(id: string, value: string) {
    setState((draft) => {
      if (value) draft.drafts[id] = value;
      else delete draft.drafts[id];
    });
  }
  function changePointed(id: string, place: string | undefined) {
    setState((draft) => {
      if (place) draft.pointed[id] = place;
      else delete draft.pointed[id];
    });
  }
  let request: CreateAgentInput | undefined;
  let fromIdea = true;
  function selectModel(model: StudioModelChoice) {
    setState((draft) => {
      draft.model = model;
    });
  }
  function change(text: string) {
    setState((draft) => {
      draft.typed = text;
    });
  }
  function begin(input: CreateAgentInput, origin: StudioCreateOrigin) {
    fromIdea = origin === "idea";
    setState((draft) => {
      draft.sending = true;
    });
    if (
      request?.initialMessage === input.initialMessage &&
      request.provider === input.provider &&
      request.model === input.model &&
      request.reasoningEffort === input.reasoningEffort &&
      request.fastMode === input.fastMode &&
      request.ultrafast === input.ultrafast &&
      request.quietStart === input.quietStart &&
      request.starter?.app === input.starter?.app &&
      request.starter?.language === input.starter?.language &&
      sameFiles(request.attachmentDraftIds, input.attachmentDraftIds)
    )
      return request;
    request = input;
    return request;
  }
  function finish(createdId: string | undefined) {
    const starter = request?.starter?.app;
    const opensApp = !!starter || request?.quietStart === true;
    if (createdId) {
      files.clear(null, request?.attachmentDraftIds ?? []);
      request = undefined;
    }
    setState((draft) => {
      if (createdId) {
        const index = fromIdea ? draft.tabs.indexOf(null) : -1;
        if (index >= 0) draft.tabs.splice(index, 1);
        if (!draft.tabs.includes(createdId)) draft.tabs.splice(index < 0 ? draft.tabs.length : index, 0, createdId);
        if (draft.projectId === null || draft.exploreOpen) draft.projectId = createdId;
        draft.exploreOpen = false;
        if (starter) draft.starters[createdId] = starter;
        else if (fromIdea) draft.typed = "";
        if (opensApp && draft.projectId === createdId) draft.play = createdId;
      }
      draft.sending = false;
    });
  }
  function discard() {
    request = undefined;
    finish(undefined);
  }
  return {
    serverId,
    state,
    files,
    change,
    selectModel,
    begin,
    finish,
    discard,
    selectProject,
    openProject,
    closeTabs,
    moveTab,
    setExploreOpen,
    playProject,
    finishPlayRequest,
    hideProject,
    finishHideRequest,
    forgetProject,
    resizeChat,
    setSharedStates,
    changeProjectDraft,
    changePointed,
  };
}

export type GameStudioDraft = ReturnType<typeof createGameStudioDraft>;

export function createGameStudioDrafts(
  serverId: () => string | undefined,
  accountId: () => string | undefined,
): () => GameStudioDraft {
  const owner = getOwner();
  const kept = new Map<string, { draft: GameStudioDraft; dispose: () => void }>();
  let keptAccount: string | undefined;
  return createMemo(() => {
    const server = serverId();
    const account = accountId();
    if (account !== keptAccount) {
      for (const { dispose } of kept.values()) dispose();
      kept.clear();
      keptAccount = account;
    }
    const key = server ?? "";
    const current = kept.get(key);
    if (current) return current.draft;
    const entry = runWithOwner(owner, () =>
      createRoot((dispose) => ({ draft: untrack(() => createGameStudioDraft(server, account)), dispose })),
    );
    kept.set(key, entry);
    return entry.draft;
  });
}
