import { AudioLines, Brain, Mic, Monitor, SlidersHorizontal, Volume2 } from "@openbot/ui";
import { SettingLinkCard } from "@openbot/ui/features/conversation/SettingLinkCard";
import { fn } from "storybook/test";
import type { Meta, StoryObj } from "storybook-solidjs-vite";

const meta = {
  title: "Conversation/Setting link card",
  render: () => (
    <main
      style={{
        display: "flex",
        "flex-direction": "column",
        "align-items": "flex-start",
        gap: "var(--openbot-space-2)",
        width: "min(620px, 100vw)",
        padding: "var(--openbot-space-4)",
      }}
    >
      <SettingLinkCard
        title="Glide"
        path={["Settings", "Glide"]}
        icon={<AudioLines aria-hidden="true" />}
        onOpen={fn()}
      />
      <SettingLinkCard
        title="Enable Wisper"
        path={["Settings", "Wisper"]}
        icon={<Mic aria-hidden="true" />}
        onOpen={fn()}
      />
      <SettingLinkCard title="Memory" path={["Chief", "Settings"]} icon={<Brain aria-hidden="true" />} onOpen={fn()} />
      <SettingLinkCard
        title="Continue automatically after a short pause"
        path={["Chief", "Settings", "Advanced"]}
        icon={<SlidersHorizontal aria-hidden="true" />}
        onOpen={fn()}
      />
      <SettingLinkCard
        title="Browse through my computer"
        path={["Chief", "Settings"]}
        icon={<Monitor aria-hidden="true" />}
        onOpen={fn()}
      />
      <SettingLinkCard
        title="Read selected text aloud"
        path={["Settings", "Read aloud"]}
        icon={<Volume2 aria-hidden="true" />}
        note="Open it in the OpenBot app on your computer."
      />
    </main>
  ),
  parameters: { layout: "centered", a11y: { test: "error" } },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Gallery: Story = {};
