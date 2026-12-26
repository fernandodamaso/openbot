import "../extension.css";
import "./stories.css";
import type { RemoteTeamHost } from "@openbot/team-client/remote-directory";
import type { JSX } from "@solidjs/web";
import { createSignal, onSettled, Show } from "solid-js";
import { HomeScreen } from "../HomeScreen";
import type { Workspace } from "../workspace";
import { installStoryChrome, type StoryServerOptions, storyWorkspace } from "./story-server";

installStoryChrome();

export function PanelFrame(props: { children: JSX.Element }) {
  return (
    <div class="ext-story-stage">
      <main class="ext-app ext-story-panel">{props.children}</main>
    </div>
  );
}

export function WithWorkspace(props: {
  options?: StoryServerOptions;
  setup?: (workspace: Workspace) => void;
  children: (workspace: Workspace) => JSX.Element;
}) {
  return (
    <PanelFrame>
      <LoadWorkspace options={props.options} setup={props.setup}>
        {props.children}
      </LoadWorkspace>
    </PanelFrame>
  );
}

export function LoadWorkspace(props: {
  options?: StoryServerOptions;
  setup?: (workspace: Workspace) => void;
  children: (workspace: Workspace) => JSX.Element;
}) {
  const [workspace, setWorkspace] = createSignal<Workspace | null>(null);
  onSettled(() => {
    void storyWorkspace(props.options).then((loaded) => {
      props.setup?.(loaded);
      setWorkspace(() => loaded);
    });
  });
  return <Show when={workspace()}>{(loaded) => props.children(loaded())}</Show>;
}

export function StoryHomeScreen(props: {
  workspace: Workspace;
  host: RemoteTeamHost;
  hosts?: RemoteTeamHost[];
  offline?: boolean;
  sharing?: boolean;
}) {
  return (
    <HomeScreen
      workspace={props.workspace}
      serverName={props.host.name}
      hosts={props.hosts ?? [props.host]}
      hostId={props.host.hostId}
      offline={props.offline ?? false}
      onOpenAgent={() => undefined}
      onOpenChannel={() => undefined}
      onCreate={() => undefined}
      onStartThread={() => undefined}
      onSelectHost={() => undefined}
      onSignOut={() => undefined}
      onOpenSettings={() => undefined}
      sharing={props.sharing ?? false}
      canShare
    />
  );
}
