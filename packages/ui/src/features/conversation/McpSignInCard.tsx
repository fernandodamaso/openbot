import { Button } from "@openbot/ui";
import type { JSX } from "@solidjs/web";
import { Match, Switch } from "solid-js";
import { useText } from "../../text";
import { PluginIcon } from "../marketplace/PluginIcon";
import { ResultWave } from "./ResultWave";
import { signInTransition } from "./result-waves";
import { UiBlockCard } from "./ui-blocks/UiBlockCard";

export type McpSignInCardState =
  | "loading"
  | "sign-in"
  | "checking"
  | "signed-in"
  | "not-needed"
  | "sent"
  | "not-needed-sent"
  | "unavailable";

export interface McpSignInCardProps {
  name: string;
  address: string;
  iconUrl?: string | null | undefined;
  state: McpSignInCardState;
  unavailableText?: string;
  notNeededText?: string;
  onSignIn?: (() => void) | undefined;
  onContinue?: (() => void) | undefined;
}

export function McpSignInCard(props: McpSignInCardProps) {
  return (
    <ResultWave
      step={props.state}
      transition={signInTransition}
      render={(state) => <SignInCard {...props} state={state()} />}
    />
  );
}

function SignInCard(props: McpSignInCardProps) {
  const { t } = useText();
  const sent = () => props.state === "sent" || props.state === "not-needed-sent";
  const notNeeded = () => props.state === "not-needed" || props.state === "not-needed-sent";
  const canContinue = () =>
    (props.state === "signed-in" || props.state === "not-needed") && props.onContinue !== undefined;
  const canSignIn = () => props.state !== "unavailable" && !notNeeded() && props.onSignIn !== undefined;
  const busy = () => props.state === "loading" || props.state === "checking";
  const status = () => (sent() ? "answered" : "pending");
  const outcome = () => {
    if (props.state === "not-needed-sent") return t("chat.mcpSignIn.notNeededOutcome");
    return sent() ? t("chat.mcpSignIn.signedIn") : undefined;
  };
  const subtitle = () => {
    if (props.state === "signed-in") return `${t("chat.mcpSignIn.signedIn")} · ${props.address}`;
    if (props.state === "not-needed") return props.notNeededText ?? props.address;
    if (props.state === "unavailable") return props.unavailableText ?? props.address;
    return props.address;
  };

  function actionButtons(): JSX.Element | undefined {
    if (!canContinue() && !canSignIn()) return undefined;
    return (
      <Switch>
        <Match when={canContinue()}>
          <Button
            type="button"
            size="sm"
            aria-label={t("chat.mcpSignIn.continueNamed", { name: props.name })}
            onClick={() => props.onContinue?.()}
          >
            {t("chat.mcpSignIn.continue")}
          </Button>
        </Match>
        <Match when={canSignIn()}>
          <Button
            type="button"
            variant={props.state === "signed-in" ? "outline" : "default"}
            size="sm"
            disabled={busy()}
            aria-busy={busy() ? "true" : undefined}
            aria-label={t("chat.mcpSignIn.signInNamed", { name: props.name })}
            onClick={() => props.onSignIn?.()}
          >
            {t("chat.mcpSignIn.signIn")}
          </Button>
        </Match>
      </Switch>
    );
  }

  return (
    <UiBlockCard
      class="marketplace-suggestion"
      status={status()}
      outcome={outcome()}
      title={
        props.state === "sign-in" || props.state === "loading" || props.state === "checking"
          ? t("chat.mcpSignIn.signInNamed", { name: props.name })
          : props.name
      }
      subtitle={subtitle()}
      logo={<PluginIcon iconUrl={props.iconUrl ?? null} fallback="plugin" class="ui-block-logo" />}
      actions={actionButtons()}
    />
  );
}
