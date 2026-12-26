import type { CentralAuthUser } from "@openbot/contracts/ipc";
import type { RemoteTeamHost } from "@openbot/team-client/remote-directory";
import { currentText } from "@openbot/ui/text";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { ConnectingScreen } from "../ConnectingScreen";
import { NoServersScreen } from "../NoServersScreen";
import { PanelFrame } from "./story-frame";
import { storyHost } from "./story-server";

const meta = {
  title: "Extension/Connecting",
  parameters: { layout: "fullscreen" },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const USER: CentralAuthUser = { id: "user-story", email: "ola.nowak@example.com", name: "Ola Nowak", avatarUrl: null };

const CURRENT = storyHost("host-openbot", "OpenBot");

const HOSTS: RemoteTeamHost[] = [
  CURRENT,
  storyHost("host-studio", "Studio VPS"),
  storyHost("host-kasia", "Kasia's MacBook Pro"),
];

function Connecting(props: { hosts: RemoteTeamHost[]; failure?: string }) {
  return (
    <PanelFrame>
      <ConnectingScreen
        hosts={props.hosts}
        host={CURRENT}
        user={USER}
        failure={props.failure ?? null}
        onSelectHost={() => undefined}
        onRetry={() => undefined}
        onSignOut={() => undefined}
      />
    </PanelFrame>
  );
}

export const ConnectingToServer: Story = { render: () => <Connecting hosts={HOSTS} /> };

export const OneServer: Story = { render: () => <Connecting hosts={[CURRENT]} /> };

export const ServerOffline: Story = {
  render: () => (
    <Connecting hosts={HOSTS} failure={currentText().t("server.connection.computerOffline", { name: CURRENT.name })} />
  ),
};

export const UpdateRequired: Story = {
  render: () => <Connecting hosts={HOSTS} failure="OpenBot needs an update to work with this extension." />,
};

export const NoServers: Story = {
  render: () => (
    <PanelFrame>
      <NoServersScreen
        user={USER}
        onRetry={() => new Promise((done) => setTimeout(done, 800))}
        onSignOut={() => undefined}
      />
    </PanelFrame>
  ),
};
