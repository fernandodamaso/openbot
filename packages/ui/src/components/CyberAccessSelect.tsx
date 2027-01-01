import type { CyberAccessProgram } from "@openbot/contracts/ipc";
import type { AppTextKey, AppTranslate } from "@openbot/i18n";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Text } from "@openbot/ui";
import { cx } from "@openbot/ui/utils";
import type { JSX } from "@solidjs/web";
import { useText } from "../text";

interface CyberAccessOption {
  id: CyberAccessProgram;
}

const CYBER_ACCESS_OPTIONS: Record<CyberAccessProgram, CyberAccessOption> = {
  standard: { id: "standard" },
  daybreakBlue: { id: "daybreakBlue" },
  daybreakRed: { id: "daybreakRed" },
};
const BLUE_OPTIONS: CyberAccessOption[] = [CYBER_ACCESS_OPTIONS.standard, CYBER_ACCESS_OPTIONS.daybreakBlue];
const RED_OPTIONS: CyberAccessOption[] = [CYBER_ACCESS_OPTIONS.standard, CYBER_ACCESS_OPTIONS.daybreakRed];
const ALL_OPTIONS: CyberAccessOption[] = [
  CYBER_ACCESS_OPTIONS.standard,
  CYBER_ACCESS_OPTIONS.daybreakBlue,
  CYBER_ACCESS_OPTIONS.daybreakRed,
];

const CYBER_ACCESS_NAME: Record<CyberAccessProgram, AppTextKey> = {
  standard: "provider.picker.daybreakStandard",
  daybreakBlue: "provider.picker.daybreakBlue",
  daybreakRed: "provider.picker.daybreakRed",
};
const CYBER_ACCESS_SHORT_NAME: Record<CyberAccessProgram, AppTextKey> = {
  standard: "provider.picker.daybreakStandard",
  daybreakBlue: "provider.picker.daybreakBlueShort",
  daybreakRed: "provider.picker.daybreakRedShort",
};
const CYBER_ACCESS_TEXT: Record<CyberAccessProgram, AppTextKey> = {
  standard: "provider.picker.daybreakStandardText",
  daybreakBlue: "provider.picker.daybreakBlueText",
  daybreakRed: "provider.picker.daybreakRedText",
};

export function cyberAccessName(program: CyberAccessProgram, t: AppTranslate): string {
  return t(CYBER_ACCESS_NAME[program]);
}

function cyberAccessOptionList(programs: readonly CyberAccessProgram[]): CyberAccessOption[] {
  const blue = programs.includes("daybreakBlue");
  const red = programs.includes("daybreakRed");
  if (blue && red) return ALL_OPTIONS;
  return red ? RED_OPTIONS : BLUE_OPTIONS;
}

export function CyberAccessSelect(props: {
  program: CyberAccessProgram;
  savedProgram: CyberAccessProgram;
  programs: readonly CyberAccessProgram[];
  class: string;
  contentClass?: string | undefined;
  mount?: HTMLElement | undefined;
  disabled?: boolean | undefined;
  onChange: (program: CyberAccessProgram) => void;
}): JSX.Element {
  const { t } = useText();
  let open = false;
  return (
    <Select<CyberAccessOption>
      class={props.class}
      options={cyberAccessOptionList(props.programs)}
      optionValue="id"
      optionTextValue={(option) => cyberAccessName(option.id, t)}
      value={CYBER_ACCESS_OPTIONS[props.program]}
      sameWidth={false}
      placement="bottom-end"
      disabled={props.disabled === true}
      disallowEmptySelection
      onOpenChange={(next) => {
        open = next;
      }}
      onChange={(option) => {
        if (!open || !option || option.id === props.savedProgram || props.disabled) return;
        props.onChange(option.id);
      }}
      itemComponent={(item) => (
        <SelectItem item={item.item} class="provider-model-speed-item">
          <span class="provider-model-speed-name">{cyberAccessName(item.item.rawValue.id, t)}</span>
          <Text variant="caption" tone="muted">
            {t(CYBER_ACCESS_TEXT[item.item.rawValue.id])}
          </Text>
        </SelectItem>
      )}
    >
      <SelectTrigger size="sm" aria-label={t("provider.picker.daybreak")}>
        <SelectValue<CyberAccessOption>>
          {(state) => {
            const option = state.selectedOption();
            return option ? t(CYBER_ACCESS_SHORT_NAME[option.id]) : null;
          }}
        </SelectValue>
      </SelectTrigger>
      <SelectContent mount={props.mount} class={cx(props.contentClass, "provider-model-speed-content")} />
    </Select>
  );
}
