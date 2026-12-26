import { translateFor } from "@openbot/i18n";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import "../../styles.css";
import { WithRouter } from "../story-router";
import { CreditsPage } from "./CreditsPage";
import { creditsPageText } from "./credits-page-text";
import { STORY_CATALOG } from "./credits-story-catalog";

const meta = {
  title: "Site/Credits page",
  component: CreditsPage,
  args: { text: creditsPageText(translateFor("en"), "en"), lang: "en", catalog: STORY_CATALOG },
  parameters: { layout: "fullscreen", a11y: { test: "error" } },
  render: (args) => <WithRouter>{() => <CreditsPage {...args} />}</WithRouter>,
} satisfies Meta<typeof CreditsPage>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const PricesNotLoaded: Story = { args: { catalog: [] } };
