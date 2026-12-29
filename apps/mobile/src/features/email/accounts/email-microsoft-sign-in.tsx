import { useQueryClient } from "@tanstack/react-query";
import { Button, Spinner } from "heroui-native";
import { useState } from "react";
import { View } from "react-native";
import { useCSSVariable } from "uniwind";
import { useQueryScope } from "@/features/auth/context/mobile-session-context";
import { FormHint } from "@/features/email/accounts/email-accounts-parts";
import { useEmailToast } from "@/features/email/accounts/email-library";
import { refreshEmailOverview } from "@/features/email/hooks/use-email-overview";
import { RELAY_PASTE_PLACEHOLDER, useMcpSignInRelay } from "@/features/servers/model/use-mcp-sign-in-relay";
import { SheetFormField } from "@/shared/components/sheet-form-field";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";

export function useEmailMicrosoftSignIn(serverId: string, onDone?: () => void) {
  const { t, errorMessage } = useText();
  const relay = useMcpSignInRelay(serverId);
  const queryClient = useQueryClient();
  const queryScope = useQueryScope();
  const toast = useEmailToast();
  const [active, setActive] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  async function start(address: string) {
    if (active) return;
    setActive(true);
    setFailure(null);
    try {
      await relay.signIn({ email: address });
    } catch (cause) {
      if (!relay.mounted.current) return;
      void haptics.notification("error");
      setFailure(errorMessage(cause, t("mobile.emailAccounts.signIn.failed")));
      setActive(false);
      return;
    }
    if (!relay.mounted.current) return;
    void haptics.notification("success");
    toast(t("mobile.emailAccounts.connect.connected", { address }));
    await refreshEmailOverview(queryClient, queryScope, serverId);
    onDone?.();
    setActive(false);
  }

  function clearError() {
    setFailure(null);
    relay.setError(null);
  }

  return { relay, active, error: failure ?? relay.error, start, clearError };
}

type EmailMicrosoftSignInState = ReturnType<typeof useEmailMicrosoftSignIn>;

export function EmailMicrosoftFields({ signIn }: { signIn: EmailMicrosoftSignInState }) {
  const { t } = useText();
  const actionForeground = String(useCSSVariable("--openbot-action-foreground"));
  const [callback, setCallback] = useState("");
  const { relay } = signIn;
  const page = relay.state.phase === "signIn" ? relay.state : null;
  return (
    <View className="gap-3">
      <SheetFormField
        label={t("mobile.emailAccounts.connect.password")}
        placeholder={t(signIn.active ? "mobile.emailAccounts.signIn.waiting" : "mobile.emailAccounts.signIn.onPage")}
        value=""
        editable={false}
        onChangeText={() => undefined}
      />
      {page?.paste && !page.returnsToApp ? (
        <>
          <FormHint text={t("mobile.emailAccounts.signIn.pasteRequired")} />
          <SheetFormField
            label={t("mobile.marketplace.app.pasteLabel")}
            placeholder={RELAY_PASTE_PLACEHOLDER}
            value={callback}
            autoCapitalize="none"
            autoCorrect={false}
            inputMode="url"
            onChangeText={setCallback}
          />
          <Button
            className="bg-action"
            feedbackVariant="scale"
            isDisabled={!callback.trim() || relay.pasting}
            onPress={() => void relay.paste(callback)}
          >
            {relay.pasting ? <Spinner size="sm" color={actionForeground} /> : null}
            <Button.Label className="text-action-foreground">{t("mobile.marketplace.app.finishSignIn")}</Button.Label>
          </Button>
        </>
      ) : null}
      {page ? (
        <Button variant="secondary" feedbackVariant="scale" onPress={relay.reopen}>
          <Button.Label>{t("mobile.marketplace.app.openAgain")}</Button.Label>
        </Button>
      ) : null}
    </View>
  );
}
