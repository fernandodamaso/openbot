import { SaveError } from "@/shared/components/save-error";
import { useText } from "@/shared/lib/text";

export function WhatsAppActionError({ error, className }: { error: unknown; className: string }) {
  const { t, errorMessage } = useText();
  return (
    <SaveError
      error={
        error
          ? errorMessage(
              error,
              t("mobile.server.connectors.actionFailed", { name: t("mobile.server.connectors.whatsapp.title") }),
            )
          : null
      }
      cause={error ?? undefined}
      className={className}
    />
  );
}
