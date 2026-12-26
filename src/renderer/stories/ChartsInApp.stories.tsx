import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { App } from "../src/App";
import { LEFT_PANEL_COLLAPSED_STORAGE_KEY } from "../src/layout-constants";
import { OpenBotPlayground } from "../src/preview/OpenBotPlayground";
import { forecastSnapshots, usageSnapshots } from "./chart-fixtures";
import { useStoredLayoutValue } from "./stored-layout-value";

function ChartsInAppPlayground(props: { snapshots: ReturnType<typeof usageSnapshots> }) {
  useStoredLayoutValue(LEFT_PANEL_COLLAPSED_STORAGE_KEY, "false");
  return <OpenBotPlayground options={{ snapshots: props.snapshots }} />;
}

const meta = {
  title: "Charts/In the app",
  component: App,
  parameters: {
    layout: "fullscreen",
  },
} satisfies Meta<typeof App>;

export default meta;
type Story = StoryObj<typeof meta>;

export const AgentReply: Story = {
  render: () => <ChartsInAppPlayground snapshots={usageSnapshots()} />,
};

export const ChangesAndEstimates: Story = {
  render: () => <ChartsInAppPlayground snapshots={forecastSnapshots()} />,
};
