import type { McpLocalFlow } from "@openbot/contracts/mcp-connect-flows";
import { Alert, AlertContent, AlertDescription, AlertIcon, Button, Info, Text } from "@openbot/ui";
import { For, onSettled, Show } from "solid-js";
import { useText } from "../../text";
import { createConnectRun, type McpConnectBaseProps, McpConnectDocs, McpConnectShell } from "./McpConnectShell";

export interface McpLocalDialogProps extends McpConnectBaseProps {
  flow: McpLocalFlow;
  onOpenUrl?: ((url: string) => void) | undefined;
}

export function McpLocalDialog(props: McpLocalDialogProps) {
  const { t } = useText();
  const { state, busy, attempt } = createConnectRun(props);
  const connect = () => void attempt(async () => props.subject.config);
  onSettled(() => {
    connect();
  });
  return (
    <McpConnectShell
      {...props}
      state={state}
      busy={busy}
      description={t("mcp.local.description", { name: props.subject.name })}
      onSubmit={connect}
      action={
        <Button type="submit" size="sm" loading={busy()} loadingLabel={t("common.connecting")}>
          {state.phase === "failed" ? t("common.tryAgain") : t("mcp.connect.connect")}
        </Button>
      }
    >
      <div class="mcp-connect-card">
        <div class="mcp-connect-row">
          <h3 class="mcp-local-heading">{t("mcp.local.stepsTitle", { name: props.subject.name })}</h3>
          <McpConnectDocs
            url={props.flow.docsUrl}
            label={props.flow.docsLabel ?? t("mcp.local.docs")}
            onOpenUrl={props.onOpenUrl}
          />
          <ol class="mcp-local-steps">
            <For each={props.flow.steps}>{(step) => <li>{step}</li>}</For>
          </ol>
        </div>
        <p class="mcp-connect-row mcp-local-address">
          <Text as="span" tone="muted">
            {t("mcp.local.address")}
          </Text>
          <code>{props.subject.config.url}</code>
        </p>
      </div>

      <Show when={props.flow.note}>
        {(note) => (
          <Alert tone="neutral">
            <AlertIcon>
              <Info />
            </AlertIcon>
            <AlertContent>
              <AlertDescription>{note()}</AlertDescription>
            </AlertContent>
          </Alert>
        )}
      </Show>
    </McpConnectShell>
  );
}
