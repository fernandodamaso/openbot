declare module "@openbot/renderer-preview" {
  import type { AudienceSlug } from "@openbot/contracts/landing-preview-messages";
  import type { JSX } from "@solidjs/web";

  export interface OpenBotPlaygroundProps {
    variant?: "default" | "landing";
    scene?: AudienceSlug | undefined;
  }

  export function OpenBotPlayground(props: OpenBotPlaygroundProps): JSX.Element;
}
