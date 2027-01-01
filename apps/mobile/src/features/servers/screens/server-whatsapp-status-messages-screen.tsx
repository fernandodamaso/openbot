import {
  MESSAGING_STATUS_KEYS,
  MESSAGING_STATUS_LIMIT,
  type MessagingStatusSettings,
  type MessagingStatusTexts,
  messagingStatusChanges,
} from "@openbot/contracts/ipc";
import { MESSAGING_STATUS_LABELS, messagingNoticeDefaults } from "@openbot/i18n/mobile";
import { router } from "expo-router";
import { useRef, useState } from "react";
import { ServerQueryState } from "@/features/servers/components/server-query-state";
import { WhatsAppActionError } from "@/features/servers/components/whatsapp-action-error";
import { type WhatsAppNumber, WhatsAppNumberBoundary } from "@/features/servers/components/whatsapp-number-boundary";
import { useConnectorAction } from "@/features/servers/model/use-server-connectors";
import { useWhatsAppStatusMessages } from "@/features/servers/model/use-whatsapp-status-messages";
import { SettingsContent, SettingsNote } from "@/features/settings/components/settings-content";
import { SheetFormField } from "@/shared/components/sheet-form-field";
import { SheetSaveAction } from "@/shared/components/sheet-save-action";
import { useText } from "@/shared/lib/text";
import { useDiscardGuard } from "@/shared/lib/use-discard-guard";

type Draft = Partial<MessagingStatusTexts>;

interface StatusMessagesDraft {
  draft: Draft;
  action: ReturnType<typeof useConnectorAction>;
  onChange: (draft: Draft) => void;
  onSaved: () => void;
}

export function ServerWhatsAppStatusMessagesScreen() {
  const action = useConnectorAction(() => undefined);
  const [draft, setDraft] = useState<Draft>({});
  const leaving = useRef(false);
  useDiscardGuard(Object.keys(draft).length > 0, { busy: () => action.busy, leaving: () => leaving.current });
  const onSaved = () => {
    leaving.current = true;
    if (router.canGoBack()) router.back();
  };
  return (
    <WhatsAppNumberBoundary>
      {(number) => (
        <StatusMessagesPage {...number} draft={draft} action={action} onChange={setDraft} onSaved={onSaved} />
      )}
    </WhatsAppNumberBoundary>
  );
}

function StatusMessagesPage(props: WhatsAppNumber & StatusMessagesDraft) {
  const { t } = useText();
  const { query, save } = useWhatsAppStatusMessages(props.server.id, props.connection.workspaceId);
  if (query.data) return <StatusMessagesForm {...props} settings={query.data} save={save} />;
  return (
    <SettingsContent>
      {query.data === null ? (
        <SettingsNote>{t("mobile.server.connectors.unsupported")}</SettingsNote>
      ) : (
        <ServerQueryState
          title={t("mobile.server.connectors.readFailed")}
          loading={t("mobile.server.connectors.loading")}
          query={query}
        />
      )}
    </SettingsContent>
  );
}

function StatusMessagesForm({
  overview,
  account,
  draft,
  action,
  onChange,
  onSaved,
  settings,
  save,
}: WhatsAppNumber &
  StatusMessagesDraft & {
    settings: MessagingStatusSettings;
    save: (texts: Draft) => Promise<void>;
  }) {
  const { t } = useText();
  const texts = { ...settings.texts, ...draft };
  const dirty = Object.keys(draft).length > 0;
  const defaults = {
    ...settings.defaults,
    ...messagingNoticeDefaults(account?.failureNotices?.language, overview.noticeLanguageForAll),
  };
  const submit = () => {
    if (!dirty || action.busy) return;
    void action
      .perform(() => save(draft))
      .then((done) => {
        if (done) onSaved();
      });
  };
  return (
    <SettingsContent>
      <SheetSaveAction dirty={dirty} canSave pending={action.busy} onSave={submit} />
      <SettingsNote>
        {[
          t("common.statusMessages.hint"),
          ...(account?.ownNumber === false ? [t("mobile.server.connectors.whatsapp.statusMessagesOther")] : []),
        ].join(" ")}
      </SettingsNote>
      <WhatsAppActionError error={action.error} className="-mt-4 px-4" />
      {MESSAGING_STATUS_KEYS.map((key) => (
        <SheetFormField
          key={key}
          label={t(MESSAGING_STATUS_LABELS[key])}
          placeholder={defaults[key]}
          maxLength={MESSAGING_STATUS_LIMIT}
          editable={!action.busy}
          value={texts[key]}
          onChangeText={(value) => {
            action.reset();
            onChange(messagingStatusChanges(settings.texts, { ...texts, [key]: value }));
          }}
        />
      ))}
    </SettingsContent>
  );
}
