import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import type { CreateAgentInput } from "@openbot/contracts/ipc";
import { router } from "expo-router";
import { Typography } from "heroui-native";
import { useEffect, useRef, useState } from "react";
import {
  AgentAppearancePicker,
  type AgentColorValue,
  HeadingAction,
} from "@/features/agents/components/agent-appearance-picker";
import { AgentRuntimeFields } from "@/features/agents/components/agent-runtime-fields";
import { InstructionsLimit, instructionsTooLong } from "@/features/agents/components/instructions-limit";
import { NewAgentNotice } from "@/features/agents/components/new-agent-notice";
import { showNoProviderReady, showProviderSetupFailure } from "@/features/agents/components/provider-setup-failure";
import { newAvatarSeed } from "@/features/agents/model/avatar-candidates";
import type { NewAgentModelChoice, NewAgentReadiness } from "@/features/agents/model/new-agent-readiness";
import { useNewAgentReadiness } from "@/features/agents/model/use-new-agent-readiness";
import { useMobileWorkspace, useMobileWorkspaceReader } from "@/features/workspace/context/mobile-workspace-context";
import { showsOnline } from "@/features/workspace/model/server-status";
import { SaveError } from "@/shared/components/save-error";
import { SheetCloseAction } from "@/shared/components/sheet-close-action";
import { SheetFormField } from "@/shared/components/sheet-form-field";
import { SheetSaveAction } from "@/shared/components/sheet-save-action";
import { SheetScrollView } from "@/shared/components/sheet-scroll-view";
import { haptics } from "@/shared/lib/haptics";
import { useSaveFailure } from "@/shared/lib/save-failure";
import { useText } from "@/shared/lib/text";
import { useDiscardGuard } from "@/shared/lib/use-discard-guard";

type AgentRuntimeChoice = Pick<CreateAgentInput, "provider" | "model" | "reasoningEffort">;

const HOST_CHOOSES: NewAgentReadiness = { state: "ready", other: null };

export function AddAgentScreen() {
  const { t, errorMessage } = useText();
  const workspace = useMobileWorkspaceReader();
  const [serverId] = useState(() => workspace().activeServer.id);
  const starting = useNewAgentReadiness(serverId);
  const { readiness, check: checkReadiness } = starting;
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [runtime, setRuntime] = useState<AgentRuntimeChoice>({});
  const [avatarSeed, setAvatarSeed] = useState(newAvatarSeed);
  const [avatarColor, setAvatarColor] = useState<AgentColorValue>({ hue: null, color: null });
  const [initialAvatarSeed] = useState(avatarSeed);
  const pending = useRef(false);
  const [finished, setFinished] = useState(false);
  const [saving, setSaving] = useState(false);
  const { failure, fail, clear } = useSaveFailure();
  const [triedCreate, setTriedCreate] = useState(false);
  const nameMissing = name.trim().length === 0;
  const valid = !nameMissing && !instructionsTooLong(description);

  const dirty = Boolean(
    name.trim() ||
      description.trim() ||
      avatarSeed !== initialAvatarSeed ||
      avatarColor.hue !== null ||
      avatarColor.color !== null ||
      runtime.provider !== undefined,
  );
  useDiscardGuard(!finished && (dirty || saving), { busy: () => pending.current });
  useEffect(() => {
    if (finished) router.back();
  }, [finished]);

  async function submit(chosen?: NewAgentModelChoice): Promise<void> {
    if (nameMissing) {
      setTriedCreate(true);
      void haptics.notification("error");
      return;
    }
    if (!valid || pending.current || finished) return;
    pending.current = true;
    setSaving(true);
    clear();
    const hostChooses = !chosen && runtime.provider === undefined;
    let other: NewAgentModelChoice | null = null;
    try {
      const checked = hostChooses ? await checkReadiness() : HOST_CHOOSES;
      if (checked.state === "blocked") {
        showNoProviderReady(serverId, workspace().canManageProviders(serverId), checked.freeModels);
        pending.current = false;
        setSaving(false);
        return;
      }
      if (checked.state === "ready") other = checked.other;
      await workspace().createAgent({
        name: name.trim(),
        description: description.trim(),
        avatarSeed,
        avatarHue: avatarColor.hue,
        avatarColor: avatarColor.color,
        serverId,
        automaticRuntime: !chosen && checked.state === "other",
        ...(chosen ?? (checked.state === "other" ? checked.other : runtime)),
      });
      void haptics.notification("success");
      setFinished(true);
    } catch (cause) {
      pending.current = false;
      setSaving(false);
      const retry = other;
      if (
        !showProviderSetupFailure(
          cause,
          serverId,
          workspace().canManageProviders(serverId),
          retry ? { provider: retry.provider, create: () => void submit(retry) } : null,
        )
      )
        fail(cause, errorMessage(cause, t("mobile.agent.add.failed")));
    }
  }

  return (
    <SheetScrollView
      className="bg-sheet"
      contentContainerClassName="gap-5 px-5 pb-safe-offset-5 pt-5"
      keyboardDismissMode="interactive"
      keyboardShouldPersistTaps="handled"
    >
      <SheetCloseAction
        disabled={saving}
        onPress={() => {
          void haptics.impact("soft");
          router.back();
        }}
      />
      <SheetSaveAction
        dirty={dirty}
        canSave={!instructionsTooLong(description) && !finished}
        pending={saving}
        label={t("mobile.agent.add.create")}
        pendingLabel={t("mobile.agent.add.creating")}
        onSave={() => void submit()}
      />
      <NewAgentNotice serverId={serverId} readiness={runtime.provider === undefined ? readiness : HOST_CHOOSES} />
      <AgentAppearancePicker
        seed={avatarSeed}
        hue={avatarColor.hue}
        color={avatarColor.color}
        name={name}
        colorGlow
        nameField={
          <SheetFormField
            editable={!saving}
            autoCapitalize="words"
            label={t("mobile.agent.form.name")}
            appearance="soft"
            maxLength={INPUT_LIMITS.agentName}
            placeholder={t("mobile.agent.add.namePlaceholder")}
            value={name}
            error={triedCreate && nameMissing ? t("mobile.agent.add.nameRequired") : undefined}
            onChangeText={setName}
          />
        }
        disabled={saving}
        onSeedChange={setAvatarSeed}
        onColorChange={setAvatarColor}
      />

      <SheetFormField
        editable={!saving}
        label={t("mobile.agent.add.descriptionLabel")}
        appearance="soft"
        multiline
        placeholder={t("mobile.agent.add.descriptionPlaceholder")}
        value={description}
        onChangeText={setDescription}
      />
      <InstructionsLimit text={description} />

      <NewAgentRuntimeFields
        serverId={serverId}
        saving={saving}
        starting={starting}
        value={runtime}
        onChange={(value) => setRuntime((current) => ({ ...current, ...value }))}
      />

      <SaveError failure={failure} align="center" />
    </SheetScrollView>
  );
}

function NewAgentRuntimeFields({
  serverId,
  saving,
  starting,
  value,
  onChange,
}: {
  serverId: string;
  saving: boolean;
  starting: ReturnType<typeof useNewAgentReadiness>;
  value: AgentRuntimeChoice;
  onChange: (value: AgentRuntimeChoice) => void;
}) {
  const { t } = useText();
  const { servers, canChooseNewAgentModel } = useMobileWorkspace();
  const server = servers.find((candidate) => candidate.id === serverId);
  if (!canChooseNewAgentModel(serverId)) return null;
  const online = showsOnline(server);
  const { automatic, automaticPending, defaultReadable, readiness } = starting;
  const changed = value.provider !== undefined;
  const shown = changed ? value : (automatic ?? value);
  const emptyLabel = automatic
    ? null
    : automaticPending
      ? t("common.loading")
      : readiness.state === "blocked"
        ? t("mobile.agent.runtime.unavailable")
        : t("mobile.agent.runtime.hostDefault");
  const action =
    automatic && changed ? (
      <HeadingAction
        label={t(
          readiness.state === "ready" ? "mobile.agent.runtime.useHostDefault" : "mobile.agent.appearance.automatic",
        )}
        icon="reset"
        disabled={saving}
        onPress={() => onChange({ provider: undefined, model: undefined, reasoningEffort: undefined })}
      />
    ) : automatic && readiness.state === "ready" ? (
      <Typography type="body-xs" className="text-grouped-secondary">
        {t("mobile.agent.runtime.hostDefault")}
      </Typography>
    ) : null;
  return (
    <AgentRuntimeFields
      serverId={serverId}
      modelPickerRoute="/add-agent/model-picker"
      available={online}
      saving={saving}
      hostDefault={{
        emptyLabel,
        action,
        footer: online && !defaultReadable && !changed ? t("mobile.agent.runtime.hostDefaultUnknown") : undefined,
      }}
      title={t("mobile.agent.groups.brain")}
      provider={shown.provider}
      model={shown.model}
      reasoningEffort={shown.reasoningEffort}
      onChange={(next) => onChange(changed || !automatic ? next : { ...automatic, ...next })}
    />
  );
}
