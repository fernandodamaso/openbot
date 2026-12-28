import { Check, Copy } from "@openbot/ui";

export function CopyStateIcons(props: { copied: boolean }) {
  return (
    <span class="message-code-copy-icons" aria-hidden="true">
      <span data-visible={props.copied ? undefined : "true"}>
        <Copy />
      </span>
      <span data-visible={props.copied ? "true" : undefined}>
        <Check />
      </span>
    </span>
  );
}
