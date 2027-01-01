import { HOME_COMPUTER, RUNNER_ICONS } from "@openbot/contracts/ipc";
import { RunnerMap, type RunnerMapComputer } from "@openbot/ui/features/servers/RunnerMap";
import type { Meta, StoryObj } from "storybook-solidjs-vite";

const NAMES = [
  "Build box",
  "Office PC",
  "Home server",
  "Studio Mac mini",
  "Lab GPU",
  "Hetzner VPS",
  "Old laptop",
  "NAS",
];
const CONNECTIONS = ["ssh", "direct", "relay", null] as const;

function computers(count: number): RunnerMapComputer[] {
  return NAMES.slice(0, count).map((name, index) => ({
    id: `server-${index}`,
    name,
    icon: RUNNER_ICONS[(index * 3 + 2) % RUNNER_ICONS.length] ?? "server",
    connection: CONNECTIONS[index % CONNECTIONS.length] ?? null,
  }));
}

function StoryMap(props: { count: number }) {
  return (
    <div style={{ width: "640px" }}>
      <RunnerMap
        home={{ id: HOME_COMPUTER, name: "MacBook Pro", icon: "laptop" }}
        computers={computers(props.count)}
        hovered={null}
      />
    </div>
  );
}

const meta = { title: "Settings/RunnerMap", component: StoryMap } satisfies Meta<typeof StoryMap>;
export default meta;
type Story = StoryObj<typeof meta>;

export const One: Story = { args: { count: 1 } };
export const Two: Story = { args: { count: 2 } };
export const Four: Story = { args: { count: 4 } };
export const Three: Story = { args: { count: 3 } };
export const Six: Story = { args: { count: 6 } };
export const Eight: Story = { args: { count: 8 } };
