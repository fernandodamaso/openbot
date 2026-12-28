import { Heading, IconButton, Text, X } from "@openbot/ui";
import type { JSX } from "@solidjs/web";
import { useText } from "../../text";

interface CustomProviderHeaderProps {
  icon: JSX.Element;
  title: string;
  subtitle: string;
  busy?: boolean;
  onClose: () => void;
}

export function CustomProviderHeader(props: CustomProviderHeaderProps) {
  const { t } = useText();
  return (
    <header class="custom-provider-header">
      <span class="custom-provider-mark" aria-hidden="true">
        {props.icon}
      </span>
      <div class="custom-provider-title">
        <Heading as="h2" size="md">
          {props.title}
        </Heading>
        <Text tone="muted" variant="caption">
          {props.subtitle}
        </Text>
      </div>
      <IconButton
        class="custom-provider-close"
        label={t("common.close")}
        variant="ghost"
        disabled={props.busy}
        onClick={props.onClose}
      >
        <X />
      </IconButton>
    </header>
  );
}
