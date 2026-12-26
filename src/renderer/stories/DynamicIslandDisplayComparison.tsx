import type { DynamicIslandStateChangeReason, DynamicIslandViewState } from "@openbot/ui";
import { Bot } from "@openbot/ui/icons";
import type { JSX } from "@solidjs/web";
import { type Accessor, createSignal, untrack } from "solid-js";

interface DynamicIslandStoryPreviewContext {
  displayMode: "notch" | "island";
  state: Accessor<DynamicIslandViewState>;
  onStateChange: (state: DynamicIslandViewState, reason: DynamicIslandStateChangeReason) => void;
}

interface DynamicIslandDisplayComparisonProps {
  defaultState?: DynamicIslandViewState | undefined;
  renderIsland: (context: DynamicIslandStoryPreviewContext) => JSX.Element;
}

export function DynamicIslandDisplayComparison(props: DynamicIslandDisplayComparisonProps): JSX.Element {
  const initialState = untrack(() => props.defaultState ?? "compact");
  const [notchState, setNotchState] = createSignal<DynamicIslandViewState>(initialState);
  const [islandState, setIslandState] = createSignal<DynamicIslandViewState>(initialState);

  return (
    <main class="dynamic-island-story-stage dynamic-island-story-stage-comparison">
      <div class="dynamic-island-story-display-grid">
        <DisplayPreview title="Built-in display" detail="Physical MacBook notch" label="Built-in display preview">
          {props.renderIsland({
            displayMode: "notch",
            state: notchState,
            onStateChange: setNotchState,
          })}
        </DisplayPreview>
        <DisplayPreview title="External display" detail="Floating island" label="External display preview" external>
          {props.renderIsland({
            displayMode: "island",
            state: islandState,
            onStateChange: setIslandState,
          })}
        </DisplayPreview>
      </div>
    </main>
  );
}

function DisplayPreview(props: {
  children: JSX.Element;
  title: string;
  detail: string;
  label: string;
  external?: boolean;
}): JSX.Element {
  return (
    <section
      class={[
        "dynamic-island-story-screen",
        "dynamic-island-story-comparison-screen",
        props.external ? "dynamic-island-story-external-screen" : undefined,
      ]
        .filter(Boolean)
        .join(" ")}
      aria-label={props.label}
    >
      <StoryMenuBar />
      <div class="dynamic-island-story-anchor">{props.children}</div>
      <DisplayLabel title={props.title} detail={props.detail} />
    </section>
  );
}

function DisplayLabel(props: { title: string; detail: string }): JSX.Element {
  return (
    <div class="dynamic-island-story-display-label">
      <strong>{props.title}</strong>
      <span>{props.detail}</span>
    </div>
  );
}

function StoryMenuBar(): JSX.Element {
  return (
    <div class="dynamic-island-story-menubar" aria-hidden="true">
      <span class="dynamic-island-story-menu-left">
        <Bot />
        <strong>OpenBot</strong>
        <span>File</span>
        <span>Edit</span>
        <span>View</span>
      </span>
      <span class="dynamic-island-story-menu-right">
        <svg
          class="openbot-icon"
          width={24}
          height={24}
          viewBox="0 0 20 20"
          fill="none"
          stroke="currentColor"
          stroke-width={1.65}
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M7.25 13.25a4.25 4.25 0 0 1 5.5 0" />
          <path d="M4.5 10.25a8.5 8.5 0 0 1 11 0" />
          <path d="M1.5 7a13 13 0 0 1 17 0" />
          <path d="M10 16.25h.01" stroke-width="2.5" />
        </svg>
        <svg
          class="openbot-icon"
          width={24}
          height={24}
          viewBox="0 0 20 20"
          fill="none"
          stroke="currentColor"
          stroke-width={1.65}
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M5 8v4" />
          <path d="M8.75 8v4" />
          <path d="M12.5 8v4" />
          <rect x="1.5" y="5" width="14.5" height="10" rx="2.5" />
          <path d="M18.5 9v2" />
        </svg>
        <span>Fri 10:42</span>
      </span>
    </div>
  );
}
