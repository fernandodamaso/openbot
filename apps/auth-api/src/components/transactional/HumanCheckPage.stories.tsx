import { translateFor } from "@openbot/i18n";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import "../../styles.css";
import { WithRouter } from "../story-router";
import { HumanCheckEmbedView, HumanCheckView } from "./HumanCheckPage";
import { humanCheckText } from "./page-text";

const meta = {
  title: "Site/Human check page",
  component: HumanCheckView,
  args: {
    lang: "en",
    text: humanCheckText(translateFor("en")),
    step: "ready",
  },
  parameters: { layout: "fullscreen", a11y: { test: "error" } },
  render: (args) => <WithRouter>{() => <HumanCheckView {...args} />}</WithRouter>,
} satisfies Meta<typeof HumanCheckView>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Challenge: Story = {};

export const Loading: Story = { args: { step: "loading" } };

export const Working: Story = { args: { step: "working" } };

export const Failed: Story = { args: { step: "failed" } };

export const Done: Story = { args: { step: "done" } };

export const Expired: Story = { args: { step: "expired" } };

export const Limit: Story = { args: { step: "limit" } };

export const Unavailable: Story = { args: { step: "unavailable" } };

const embedded: Pick<Story, "render" | "parameters"> = {
  parameters: { layout: "centered" },
  render: (args) => <HumanCheckEmbedView lang={args.lang} text={args.text} step={args.step} />,
};

export const EmbeddedLoading: Story = { ...embedded, args: { step: "loading" } };

export const EmbeddedWorking: Story = { ...embedded, args: { step: "working" } };

export const EmbeddedFailed: Story = { ...embedded, args: { step: "failed" } };

export const EmbeddedLimit: Story = { ...embedded, args: { step: "limit" } };
