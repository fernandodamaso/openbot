import { Typography } from "heroui-native";
import { useEffect, useRef, useState } from "react";
import { requestComposerFocus, requestComposerText } from "@/features/chat/model/composer-requests";
import { SettingsRow, SettingsSection } from "@/features/settings/components/settings-content";
import { serverStatusLabel, showsOnline } from "@/features/workspace/model/server-status";
import { SheetCloseAction } from "@/shared/components/sheet-close-action";
import { SheetSaveAction } from "@/shared/components/sheet-save-action";
import { SheetScrollView } from "@/shared/components/sheet-scroll-view";
import { LoadFailedView } from "@/shared/components/states/state-views";
import { backOrConnected } from "@/shared/lib/back-or-connected";
import { useText } from "@/shared/lib/text";
import { ShareChoiceRow, ShareContentSection } from "../components/share-sheet-parts";
import { useShareTargets } from "../components/use-share-targets";
import { discardIncomingShare, type IncomingShare, takeIncomingShare } from "../model/incoming-share";
import type { ShareTarget } from "../model/last-share-target";
import { serverShareChoices } from "../model/share-choice";

export function ShareScreen() {
  const { t } = useText();
  const { agents, servers, channels, members, lastUsed, selected, selectedKey, choose, openTarget } = useShareTargets();
  const [share, setShare] = useState<IncomingShare | null | undefined>(undefined);
  const received = useRef<IncomingShare | null>(null);
  const sentTo = useRef<ShareTarget | null>(null);

  useEffect(() => {
    let mounted = true;
    takeIncomingShare().then(
      (next) => {
        if (!mounted) {
          discardIncomingShare(next);
          return;
        }
        received.current = next;
        setShare(next.text || next.files.length > 0 ? next : null);
      },
      () => {
        if (mounted) setShare(null);
      },
    );
    return () => {
      mounted = false;
      if (sentTo.current) requestComposerFocus(sentTo.current);
      else if (received.current) discardIncomingShare(received.current);
    };
  }, []);

  function send(): void {
    if (!openTarget || !share || !selected || sentTo.current) return;
    const { target } = selected;
    requestComposerText({ ...target, text: share.text, files: share.files });
    sentTo.current = target;
    openTarget(target);
  }

  return (
    <SheetScrollView className="bg-sheet" contentContainerClassName="gap-6 px-4 pb-safe-offset-5 pt-5">
      <SheetCloseAction onPress={backOrConnected} />
      <SheetSaveAction
        dirty={Boolean(share)}
        canSave={selected !== null}
        pending={false}
        label={selected ? t("mobile.share.action", { name: selected.name }) : t("mobile.share.chooseAgent")}
        onSave={send}
      />
      {share === undefined ? (
        <Typography.Paragraph align="center" className="pt-6 text-grouped-secondary">
          {t("mobile.share.reading")}
        </Typography.Paragraph>
      ) : share === null ? (
        <LoadFailedView title={t("mobile.share.readFailedTitle")} message={t("mobile.share.readFailed")} />
      ) : (
        <>
          <ShareContentSection share={share} footer={t("mobile.share.footer")} />
          {lastUsed ? (
            <SettingsSection title={t("mobile.share.lastUsed")}>
              <ShareChoiceRow
                choice={lastUsed}
                members={members.get(lastUsed.target.serverId)}
                selected={selectedKey}
                onSelect={choose}
              />
            </SettingsSection>
          ) : null}
          {servers.map((server) => {
            const choices = serverShareChoices(server.id, agents, channels, lastUsed);
            return (
              <SettingsSection
                key={server.id}
                title={server.name}
                footer={showsOnline(server) ? undefined : serverStatusLabel(server, t)}
              >
                {choices.length > 0 ? (
                  choices.map((choice) => (
                    <ShareChoiceRow
                      key={`${choice.kind}:${choice.kind === "agent" ? choice.agent.id : choice.channel.id}`}
                      choice={choice}
                      members={members.get(server.id)}
                      selected={selectedKey}
                      onSelect={choose}
                    />
                  ))
                ) : (
                  <SettingsRow disclosure={false}>
                    <Typography.Paragraph className="text-grouped-secondary">
                      {server.initialConnectionPending ? serverStatusLabel(server, t) : t("mobile.share.noAgents")}
                    </Typography.Paragraph>
                  </SettingsRow>
                )}
              </SettingsSection>
            );
          })}
        </>
      )}
    </SheetScrollView>
  );
}
