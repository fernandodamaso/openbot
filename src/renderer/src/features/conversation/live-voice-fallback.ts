import { type AgentProviderId, type AgentProviderStatus, GEMINI_LIVE_PROVIDER_NAME } from "@openbot/contracts/ipc";
import { matchingSourceKeys } from "@openbot/i18n";
import { toast } from "@openbot/ui";
import { currentText } from "@openbot/ui/text";
import { normalizeMessage } from "@openbot/user-errors/reference";

type ProviderDownload = (provider: AgentProviderId) => void | Promise<void>;

const codexMissingStatus = new Map<string, string>();
const openNotices = new Set<string>();

export type GeminiFallback = "serverOutdated" | "threadsUnsupported" | "serverKey" | "localKey" | "unchecked";

const shownGeminiFallbacks = new Map<string, GeminiFallback>();

function noticeId(serverId: string): string {
  return `live-voice-codex-missing-${serverId}`;
}

function codexStatusKey(providers: readonly AgentProviderStatus[] | undefined): string {
  const codex = providers?.find((provider) => provider.id === "codex");
  return `${codex?.state ?? ""}:${codex?.version ?? ""}`;
}

export function isCodexMissing(error: unknown): boolean {
  return matchingSourceKeys(normalizeMessage(error)).includes("error.provider.codexMissing");
}

export function codexKnownMissing(serverId: string, providers: readonly AgentProviderStatus[] | undefined): boolean {
  const missingStatus = codexMissingStatus.get(serverId);
  if (missingStatus === undefined) return false;
  if (missingStatus === codexStatusKey(providers)) return true;
  codexMissingStatus.delete(serverId);
  return false;
}

export function rememberCodexMissing(
  serverId: string,
  providers: readonly AgentProviderStatus[] | undefined,
  download: ProviderDownload | undefined,
): void {
  codexMissingStatus.set(serverId, codexStatusKey(providers));
  const id = noticeId(serverId);
  openNotices.add(id);
  const { t } = currentText();
  toast.warning(t("conversation.voice.liveCodexMissing.title"), {
    id,
    description: t("conversation.voice.liveCodexMissing.description"),
    ...(download
      ? {
          action: {
            label: t("common.download"),
            onClick: () => {
              if (!openNotices.delete(id)) return;
              codexMissingStatus.delete(serverId);
              void Promise.resolve(download("codex")).catch(() => undefined);
            },
          },
        }
      : {}),
  });
}

function geminiFallbackReason(fallback: GeminiFallback): string {
  const { t } = currentText();
  switch (fallback) {
    case "serverOutdated":
      return t("error.team.geminiLiveVoiceUnsupported");
    case "threadsUnsupported":
      return t("conversation.voice.geminiFallback.threads");
    case "serverKey":
      return t("error.voice.geminiLive.serverKeyRequired");
    case "localKey":
      return t("error.voice.cloud.keyRequired", { provider: GEMINI_LIVE_PROVIDER_NAME });
    case "unchecked":
      return t("conversation.voice.geminiFallback.unchecked");
  }
}

export function noticeGeminiFallback(serverId: string, fallback: GeminiFallback): void {
  if (shownGeminiFallbacks.get(serverId) === fallback) return;
  shownGeminiFallbacks.set(serverId, fallback);
  const id = `live-voice-gemini-fallback-${serverId}`;
  openNotices.add(id);
  toast.warning(currentText().t("conversation.voice.geminiFallback.title"), {
    id,
    description: geminiFallbackReason(fallback),
  });
}

export function forgetGeminiFallback(serverId: string): void {
  shownGeminiFallbacks.delete(serverId);
}

export function dismissLiveVoiceNotices(): void {
  for (const id of openNotices) toast.dismiss(id);
  openNotices.clear();
}
