import { translateFor } from "@openbot/i18n";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import "../../styles.css";
import { WithRouter } from "../story-router";
import { MessagingConnectView } from "./MessagingConnectPage";
import { messagingConnectText } from "./page-text";

const SLACK_TEXT = messagingConnectText(translateFor("en"), "slack");
const DISCORD_TEXT = messagingConnectText(translateFor("en"), "discord");

const meta = {
  title: "Site/Messaging connect page",
  component: MessagingConnectView,
  args: { provider: "slack", lang: "en", text: SLACK_TEXT, openUrl: "", failure: null },
  parameters: { layout: "fullscreen", a11y: { test: "error" } },
  render: (args) => <WithRouter>{() => <MessagingConnectView {...args} />}</WithRouter>,
} satisfies Meta<typeof MessagingConnectView>;

export default meta;
type Story = StoryObj<typeof meta>;

export const SlackReturnToOpenBot: Story = {
  args: { openUrl: "openbot://slack-workspace?nonce=example&grant=example" },
};

export const SlackInBrowserClient: Story = {
  args: { webClient: true },
};

export const SlackWorkspaceTaken: Story = {
  args: { failure: "slack_workspace_taken" },
};

export const SlackCancelled: Story = {
  args: { failure: "access_denied" },
};

export const SlackTabClosed: Story = {
  args: { failure: "slack_tab_closed" },
};

export const SlackUnknownError: Story = {
  args: { failure: "slack_something_new" },
};

export const DiscordReturnToOpenBot: Story = {
  args: { provider: "discord", text: DISCORD_TEXT, openUrl: "openbot://discord-guild?nonce=example&grant=example" },
};

export const DiscordGuildTaken: Story = {
  args: { provider: "discord", text: DISCORD_TEXT, failure: "discord_guild_taken" },
};

export const DiscordSignInExpired: Story = {
  args: { provider: "discord", text: DISCORD_TEXT, failure: "discord_state_invalid" },
};
