import { fn } from "storybook/test";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { TablesScreen } from "../src/features/tables/TablesScreen";
import { desktopTablesCalls } from "../src/features/tables/tables-port";
import { PlatformProvider } from "../src/platform";
import type { MockOpenBotOptions } from "../src/preview/mock-openbot";
import { STORY_AGENTS } from "./fixtures";
import { useMockOpenBot } from "./use-mock-openbot";

function TablesStory(props: { table?: string; tables?: MockOpenBotOptions["tables"] }) {
  useMockOpenBot(props.tables ? { tables: props.tables } : {});
  return (
    <PlatformProvider>
      <div style={{ height: "100vh" }}>
        <TablesScreen
          calls={desktopTablesCalls("local")}
          agents={STORY_AGENTS}
          initialTable={props.table}
          onOpenUrl={fn()}
        />
      </div>
    </PlatformProvider>
  );
}

const meta = {
  title: "Tables/Tables page",
  parameters: { layout: "fullscreen", a11y: { test: "error" } },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = { render: () => <TablesStory table="project_board" /> };
export const ManyRecords: Story = { render: () => <TablesStory table="leads" /> };
export const EmptyTable: Story = { render: () => <TablesStory table="content_plan" /> };
export const NoTables: Story = { render: () => <TablesStory tables={[]} /> };
