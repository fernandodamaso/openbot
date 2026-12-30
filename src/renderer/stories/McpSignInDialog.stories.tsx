import type { McpServerConfig, McpTestResult } from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";
import { McpSignInDialog, type McpSignInLinkStage } from "@openbot/ui/features/settings/McpSignInDialog";
import { McpSignInPageDialog } from "@openbot/ui/features/settings/McpSignInPage";
import { Show } from "solid-js";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import {
  CONNECT_GLOBALS,
  CONNECT_OUTCOMES,
  CONNECT_PARAMETERS,
  type ConnectOutcome,
  ConnectStage,
  connectAs,
  createConnectStage,
  LINEAR,
  subjectFor,
} from "./mcp-connect-stage";
import { createSignInHost } from "./mcp-sign-in-host";

interface SignInPlaygroundProps {
  outcome: ConnectOutcome;
  hostName?: string;
  linkStage?: McpSignInLinkStage;
}

function SignInPlayground(props: SignInPlaygroundProps) {
  const stage = createConnectStage();
  const subject = subjectFor(LINEAR);
  const host = createSignInHost();
  let waiting: ((result: McpTestResult) => void) | null = null;
  const finish = (result: McpTestResult) => {
    host.close(subject.config.url);
    waiting?.(result);
    waiting = null;
  };
  const test = (config: McpServerConfig): Promise<McpTestResult> => {
    if (!props.hostName) return connectAs(props.outcome, subject.name)(config);
    return new Promise((resolve) => {
      waiting = resolve;
      host.open(config.url, subject.name, () => finish({ toolCount: 14, error: null }));
    });
  };
  const link = () => (props.linkStage ? { stage: props.linkStage, copy: async () => undefined } : undefined);
  const cancelSignIn = () => finish({ toolCount: 0, error: sourceText("error.backend.mcpSignInCancelled") });
  const page = () => {
    const tabId = host.pages[subject.config.url];
    return tabId ? { runtime: host.runtime, tabId, clipboard: true } : undefined;
  };
  return (
    <ConnectStage connected={stage.connected()} openLabel="Connect Linear" onOpen={stage.reopen}>
      <McpSignInDialog
        open={stage.open()}
        subject={subject}
        hostName={props.hostName}
        link={link()}
        onCancelSignIn={cancelSignIn}
        onTest={test}
        onConnected={stage.onConnected}
        onCancel={stage.close}
      />
      <Show when={page()}>
        {(source) => (
          <McpSignInPageDialog
            name={subject.name}
            hostName={props.hostName ?? ""}
            page={source()}
            onCancel={cancelSignIn}
          />
        )}
      </Show>
    </ConnectStage>
  );
}

const meta = {
  title: "Settings/McpSignInDialog",
  component: SignInPlayground,
  args: { outcome: "connects" },
  argTypes: {
    outcome: { control: "select", options: CONNECT_OUTCOMES },
    linkStage: { control: "select", options: ["preparing", "ready", "finishing"] },
  },
  parameters: CONNECT_PARAMETERS,
  globals: CONNECT_GLOBALS,
} satisfies Meta<typeof SignInPlayground>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Playground: Story = {};

export const LinkInPreparation: Story = {
  args: { outcome: "never answers", linkStage: "preparing" },
};

export const RemoteHost: Story = {
  args: { hostName: "OpenBot team" },
};
