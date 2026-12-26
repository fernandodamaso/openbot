import { translateFor } from "@openbot/i18n";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import "../../styles.css";
import { LIST_PRICE_PLANS } from "../../lib/pricing-page";
import { WithRouter } from "../story-router";
import { PricingPage } from "./PricingPage";
import { pricingPageText } from "./pricing-page-text";

const meta = {
  title: "Site/Pricing page",
  component: PricingPage,
  args: {
    text: pricingPageText(translateFor("en")),
    offer: { plans: LIST_PRICE_PLANS, inEu: false },
    lang: "en",
    locale: "en",
  },
  parameters: { layout: "fullscreen", a11y: { test: "error" } },
  render: (args) => <WithRouter>{() => <PricingPage {...args} />}</WithRouter>,
} satisfies Meta<typeof PricingPage>;

export default meta;
type Story = StoryObj<typeof meta>;

export const OutsideEu: Story = {};

export const InEu: Story = {
  args: { offer: { plans: LIST_PRICE_PLANS, inEu: true } },
};
