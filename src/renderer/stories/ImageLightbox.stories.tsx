import type { AttachmentSummary } from "@openbot/contracts/ipc";
import { Bubble, BubbleContent } from "@openbot/ui";
import type { AgentMessage } from "@openbot/ui/data";
import { ImageLightbox } from "@openbot/ui/features/conversation/ImageLightbox";
import { MessageBody } from "@openbot/ui/features/conversation/MessageRendering";
import { fn } from "storybook/test";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { STORY_AGENTS } from "./fixtures";
import { sampleImage } from "./sample-image";

const IMAGES = [
  sampleImage("dashboard", 1600, 1000, 210),
  sampleImage("mobile-home", 780, 1688, 280),
  sampleImage("settings", 1280, 800, 20),
  sampleImage("chart", 1200, 1200, 140),
  sampleImage("panorama", 2400, 900, 330),
];

function GallerySurface(props: { images: AttachmentSummary[]; body?: string }) {
  const message = (): AgentMessage => ({
    id: `gallery-${props.images.length}`,
    author: "agent",
    body: props.body ?? "",
    time: "10:00",
    attachments: props.images,
  });
  return (
    <div class="message-entry message-entry-agent" style={{ width: "min(640px, 92vw)" }}>
      <Bubble align="start" variant={props.body ? "muted" : "ghost"} data-author="assistant">
        <BubbleContent>
          <MessageBody
            message={message()}
            agents={STORY_AGENTS}
            onSelectAgent={fn()}
            onOpenLink={fn()}
            onPreview={fn()}
            onAttachmentAction={fn()}
            onDownload={fn()}
          />
        </BubbleContent>
      </Bubble>
    </div>
  );
}

const meta = {
  title: "Conversation/ImageLightbox",
  component: GallerySurface,
  args: { images: IMAGES },
  parameters: { layout: "centered" },
} satisfies Meta<typeof GallerySurface>;

export default meta;
type Story = StoryObj<typeof meta>;

export const FiveImages: Story = {};

export const TwoImages: Story = { args: { images: IMAGES.slice(0, 2) } };

export const WithText: Story = {
  args: { images: IMAGES.slice(0, 4), body: "Here are the four screens after the change." },
};

export const Viewer: Story = {
  render: (storyArgs) => (
    <ImageLightbox opening={{ images: storyArgs.images, index: 1 }} onDownload={fn()} onClose={fn()} />
  ),
};
