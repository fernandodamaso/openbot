import {
  ROUTINE_LIMIT_POLICIES,
  ROUTINE_MISSED_POLICIES,
  type RoutineLimitPolicy,
  type RoutineMissedPolicy,
} from "@openbot/contracts/ipc";
import type { AppTextKey } from "@openbot/i18n";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@openbot/ui";
import { createUniqueId } from "solid-js";
import { useText } from "../../text";

const LIMIT_LABELS = {
  wait: "routine.settings.limitPolicy.wait",
  skip: "routine.settings.limitPolicy.skip",
} as const satisfies Record<RoutineLimitPolicy, AppTextKey>;

const MISSED_LABELS = {
  skip: "routine.settings.missedPolicy.skip",
  "run-once": "routine.settings.missedPolicy.runOnce",
} as const satisfies Record<RoutineMissedPolicy, AppTextKey>;

interface PolicyFieldProps<P extends string> {
  value: P;
  onChange: (policy: P) => void;
}

function PolicyField<P extends string>(
  props: PolicyFieldProps<P> & { label: string; policies: readonly P[]; policyLabel: (policy: P) => string },
) {
  const labelId = createUniqueId();
  return (
    <div class="settings-field">
      <span id={labelId}>{props.label}</span>
      <Select<P>
        options={[...props.policies]}
        value={props.value}
        onChange={(policy) => {
          if (policy) props.onChange(policy);
        }}
        itemComponent={(item) => <SelectItem item={item.item}>{props.policyLabel(item.item.rawValue)}</SelectItem>}
      >
        <SelectTrigger aria-labelledby={labelId}>
          <SelectValue<P>>{(state) => props.policyLabel(state.selectedOption())}</SelectValue>
        </SelectTrigger>
        <SelectContent />
      </Select>
    </div>
  );
}

export function RoutineLimitPolicyField(props: PolicyFieldProps<RoutineLimitPolicy>) {
  const { t } = useText();
  return (
    <PolicyField
      label={t("routine.settings.limitPolicy")}
      policies={ROUTINE_LIMIT_POLICIES}
      policyLabel={(policy) => t(LIMIT_LABELS[policy])}
      value={props.value}
      onChange={props.onChange}
    />
  );
}

export function RoutineMissedPolicyField(props: PolicyFieldProps<RoutineMissedPolicy> & { skipsLateRuns: boolean }) {
  const { t } = useText();
  return (
    <PolicyField
      label={t(props.skipsLateRuns ? "routine.settings.missedPolicyBusy" : "routine.settings.missedPolicy")}
      policies={ROUTINE_MISSED_POLICIES}
      policyLabel={(policy) => t(MISSED_LABELS[policy])}
      value={props.value}
      onChange={props.onChange}
    />
  );
}
