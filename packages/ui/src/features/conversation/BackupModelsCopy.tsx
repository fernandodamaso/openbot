import type { AgentBackupModels, AgentModelChoice } from "@openbot/contracts/ipc";
import {
  type BackupModelCalls,
  type BackupModelCopy,
  readBackupModelCopies,
  writeBackupModelCopies,
} from "@openbot/team-client/backup-model-copies";
import { ConfirmDialog, CopyPlus, ErrorReference, Text } from "@openbot/ui";
import { SettingsLinkGroup, SettingsLinkRow } from "@openbot/ui/components/SettingsPanel";
import { errorReference } from "@openbot/user-errors";
import { createStore, For, Show } from "solid-js";
import type { AgentProfile } from "../../data";
import { useText } from "../../text";
import { AgentFace } from "../agents/AgentFace";

type BackupModelsCopyAgent = Pick<
  AgentProfile,
  | "id"
  | "name"
  | "avatarSeed"
  | "avatarHue"
  | "avatarUrl"
  | "provider"
  | "model"
  | "providerAccountId"
  | "pendingRuntime"
>;

export interface BackupModelsCopyProps {
  agentId: string;
  agentName: string;
  own: AgentModelChoice;
  ownModel: string;
  value: AgentBackupModels;
  agents: readonly BackupModelsCopyAgent[];
  calls: BackupModelCalls;
}

const SHOWN_NAMES = 5;

interface CopyDialog {
  open: boolean;
  reading: boolean;
  copies: BackupModelCopy<BackupModelsCopyAgent>[];
  problem: { message: string; reference: string | null } | null;
}

export function BackupModelsCopy(props: BackupModelsCopyProps) {
  const { t, format, errorMessage } = useText();
  const [dialog, setDialog] = createStore<CopyDialog>({ open: false, reading: false, copies: [], problem: null });
  let calls: BackupModelCalls | undefined;
  let request = 0;

  const names = (agents: readonly { name: string }[]) => {
    const all = agents.map((agent) => agent.name);
    if (all.length <= SHOWN_NAMES + 1) return format.list(all);
    return t("server.mcp.agentsMore", {
      names: format.list(all.slice(0, SHOWN_NAMES)),
      count: all.length - SHOWN_NAMES,
    });
  };
  const nothingToCopy = () => !dialog.reading && dialog.copies.length === 0;
  const title = () =>
    dialog.copies.length > 0
      ? t("agentSettings.backupModels.copyTitle", { count: dialog.copies.length })
      : t("agentSettings.backupModels.copy", { model: props.ownModel });
  const description = () => {
    if (dialog.reading) return t("agentSettings.backupModels.copyReading");
    if (nothingToCopy() && dialog.problem) return undefined;
    return nothingToCopy()
      ? t("agentSettings.backupModels.copyNone", { model: props.ownModel })
      : t("agentSettings.backupModels.copyDescription", { name: props.agentName });
  };
  const close = () => {
    request += 1;
    setDialog((state) => {
      state.open = false;
    });
  };

  async function open(): Promise<void> {
    const current = ++request;
    calls = props.calls;
    const source = { agentId: props.agentId, own: { ...props.own }, backupModels: props.value };
    setDialog((state) => {
      state.open = true;
      state.reading = true;
      state.copies = [];
      state.problem = null;
    });
    const result = await readBackupModelCopies(source, props.agents, calls).catch((error: unknown) => {
      if (current !== request) return null;
      setDialog((state) => {
        state.reading = false;
        state.problem = {
          message: errorMessage(error, t("settings.agentDefaults.loadFailed")),
          reference: errorReference(error),
        };
      });
      return null;
    });
    if (!result || current !== request) return;
    const { copies, unread } = result;
    setDialog((state) => {
      state.reading = false;
      state.copies = copies;
      state.problem =
        unread.length > 0
          ? { message: t("agentSettings.backupModels.copyUnread", { names: names(unread) }), reference: null }
          : null;
    });
  }

  async function confirm(): Promise<void> {
    if (!calls || nothingToCopy()) return close();
    const current = request;
    const failures = await writeBackupModelCopies([...dialog.copies], calls.write);
    if (current !== request) return;
    const [first] = failures;
    if (!first) return close();
    setDialog((state) => {
      state.copies = failures.map((failure) => failure.copy);
      state.problem = {
        message: t("agentSettings.backupModels.copyFailed", {
          names: names(failures.map((failure) => failure.copy.agent)),
          reason: errorMessage(first.error, t("agentSettings.saveFailed")),
        }),
        reference: errorReference(first.error),
      };
    });
  }

  return (
    <>
      <SettingsLinkGroup inset>
        <SettingsLinkRow
          icon={<CopyPlus aria-hidden="true" />}
          label={t("agentSettings.backupModels.copy", { model: props.ownModel })}
          onClick={() => void open()}
        />
      </SettingsLinkGroup>
      <ConfirmDialog
        open={dialog.open}
        tone="default"
        icon={<CopyPlus />}
        title={title()}
        description={description()}
        hideCancel={nothingToCopy()}
        confirmLabel={nothingToCopy() ? t("common.close") : t("agentSettings.backupModels.copyConfirm")}
        confirmDisabled={dialog.reading}
        error={
          dialog.problem ? (
            <>
              {dialog.problem.message}
              <ErrorReference reference={dialog.problem.reference} />
            </>
          ) : undefined
        }
        onCancel={close}
        onConfirm={confirm}
      >
        <Show when={dialog.copies.length > 0}>
          <ul class="backup-models-copy-agents" aria-label={t("settings.agentDefaults.agents")}>
            <For each={dialog.copies} keyed={(copy) => copy.agent.id}>
              {(copy) => (
                <li class="backup-models-copy-agent">
                  <AgentFace agent={copy().agent} size="sm" />
                  <Text as="span" variant="body-sm" class="ui-text-truncate">
                    {copy().agent.name}
                  </Text>
                </li>
              )}
            </For>
          </ul>
        </Show>
      </ConfirmDialog>
    </>
  );
}
