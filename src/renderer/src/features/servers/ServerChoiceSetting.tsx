import type { AppTextKey } from "@openbot/i18n";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemTitle,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@openbot/ui";
import { useText } from "@openbot/ui/text";
import { Show } from "solid-js";

export function ServerChoiceSetting<Value extends string | number>(props: {
  labelId: string;
  row: AppTextKey;
  description: string;
  setting: { value: Value; choices: Value[] } | null;
  label: (value: Value) => string;
  disabled: boolean;
  menuMount: HTMLElement | undefined;
  onChoose: (value: Value) => void;
}) {
  const { t } = useText();
  function choose(value: Value | null): void {
    const current = props.setting;
    if (value !== null && current && value !== current.value) props.onChoose(value);
  }

  function selectedLabel(value: Value | null | undefined): string {
    return value === null || value === undefined ? "" : props.label(value);
  }

  return (
    <Item data-settings-row={props.row}>
      <ItemContent>
        <ItemTitle id={props.labelId}>{t(props.row)}</ItemTitle>
        <ItemDescription>{props.description}</ItemDescription>
      </ItemContent>
      <Show when={props.setting}>
        {(current) => (
          <ItemActions>
            <Select<Value>
              class="settings-modal-select"
              options={
                current().choices.includes(current().value)
                  ? current().choices
                  : [current().value, ...current().choices]
              }
              value={current().value}
              disabled={props.disabled}
              placement="bottom-end"
              onChange={choose}
              itemComponent={(item) => <SelectItem item={item.item}>{props.label(item.item.rawValue)}</SelectItem>}
            >
              <SelectTrigger size="sm" aria-labelledby={props.labelId}>
                <SelectValue<Value>>{(state) => selectedLabel(state.selectedOption())}</SelectValue>
              </SelectTrigger>
              <SelectContent mount={props.menuMount} />
            </Select>
          </ItemActions>
        )}
      </Show>
    </Item>
  );
}
