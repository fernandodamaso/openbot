import type { AgentSpeed } from "@openbot/contracts/ipc";
import type { AppTextKey, AppTranslate } from "@openbot/i18n";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Text } from "@openbot/ui";
import { cx } from "@openbot/ui/utils";
import type { JSX } from "@solidjs/web";
import { useText } from "../text";

interface SpeedOption {
  id: AgentSpeed;
}

const SPEED_OPTIONS: Record<AgentSpeed, SpeedOption> = {
  standard: { id: "standard" },
  fast: { id: "fast" },
  ultrafast: { id: "ultrafast" },
};
const FAST_SPEEDS: SpeedOption[] = [SPEED_OPTIONS.standard, SPEED_OPTIONS.fast];
const ALL_SPEEDS: SpeedOption[] = [...FAST_SPEEDS, SPEED_OPTIONS.ultrafast];

const SPEED_NAME: Record<AgentSpeed, AppTextKey> = {
  standard: "provider.picker.standard",
  fast: "provider.picker.fast",
  ultrafast: "provider.picker.ultrafast",
};
const SPEED_TEXT: Record<AgentSpeed, AppTextKey> = {
  standard: "provider.picker.standardText",
  fast: "provider.picker.fastText",
  ultrafast: "provider.picker.ultrafastText",
};

export function speedName(speed: AgentSpeed, t: AppTranslate): string {
  return t(SPEED_NAME[speed]);
}

export function SpeedSelect(props: {
  speed: AgentSpeed;
  savedSpeed: AgentSpeed;
  ultrafast: boolean;
  class: string;
  contentClass?: string | undefined;
  mount?: HTMLElement | undefined;
  disabled?: boolean | undefined;
  onChange: (speed: AgentSpeed) => void;
}): JSX.Element {
  const { t } = useText();
  let open = false;
  return (
    <Select<SpeedOption>
      class={props.class}
      options={props.ultrafast ? ALL_SPEEDS : FAST_SPEEDS}
      optionValue="id"
      optionTextValue={(option) => speedName(option.id, t)}
      value={SPEED_OPTIONS[props.speed]}
      sameWidth={false}
      placement="bottom-end"
      disabled={props.disabled === true}
      disallowEmptySelection
      onOpenChange={(next) => {
        open = next;
      }}
      onChange={(option) => {
        if (!open || !option || option.id === props.savedSpeed || props.disabled) return;
        props.onChange(option.id);
      }}
      itemComponent={(item) => (
        <SelectItem item={item.item} class="provider-model-speed-item">
          <span class="provider-model-speed-name">{speedName(item.item.rawValue.id, t)}</span>
          <Text variant="caption" tone="muted">
            {t(SPEED_TEXT[item.item.rawValue.id])}
          </Text>
        </SelectItem>
      )}
    >
      <SelectTrigger size="sm" aria-label={t("provider.picker.speed")}>
        <SelectValue<SpeedOption>>
          {(state) => {
            const option = state.selectedOption();
            return option ? speedName(option.id, t) : null;
          }}
        </SelectValue>
      </SelectTrigger>
      <SelectContent mount={props.mount} class={cx(props.contentClass, "provider-model-speed-content")} />
    </Select>
  );
}
