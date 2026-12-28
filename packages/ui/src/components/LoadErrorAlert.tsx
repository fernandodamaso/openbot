import { Alert, AlertActions, AlertContent, AlertDescription, AlertIcon, Button, TriangleAlert } from "@openbot/ui";
import type { JSX } from "@solidjs/web";
import { useText } from "../text";

export function LoadErrorAlert(props: { message: string; loading?: boolean; onRetry: () => void }): JSX.Element {
  const { t } = useText();
  return (
    <Alert tone="danger" role="alert">
      <AlertIcon>
        <TriangleAlert aria-hidden="true" />
      </AlertIcon>
      <AlertContent>
        <AlertDescription>{props.message}</AlertDescription>
      </AlertContent>
      <AlertActions>
        <Button type="button" variant="outline" size="sm" disabled={props.loading} onClick={() => props.onRetry()}>
          {t("common.retry")}
        </Button>
      </AlertActions>
    </Alert>
  );
}
