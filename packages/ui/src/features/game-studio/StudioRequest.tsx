import type { AppTranslate } from "@openbot/i18n";
import { MousePointerClick } from "@openbot/ui";
import type { JSX } from "@solidjs/web";
import { children, createMemo, Show } from "solid-js";
import { useText } from "../../text";
import { parsePointedRequest } from "./pointed-request";

const POINTED_NAME = /"(.+)" \(/u;

export function readableRequest(t: AppTranslate, body: string): { text: string; place?: string | undefined } {
  const request = body.trim();
  if (
    request === t("app.gameStudio.issuePrompt") ||
    request === t("app.gameStudio.changeBrokenPrompt") ||
    request.startsWith(t("app.gameStudio.playBrokenPrompt", { error: "" }))
  )
    return { text: t("app.gameStudio.issue") };
  return parsePointedRequest(request) ?? { text: body };
}

export function StudioPointed(props: { place: string; children?: JSX.Element }) {
  const { t } = useText();
  const action = children(() => props.children);
  return (
    <div class="studio-pointed" data-fixed={action() ? undefined : ""}>
      <MousePointerClick aria-hidden="true" />
      <span dir="auto">{POINTED_NAME.exec(props.place)?.[1] ?? t("app.gameStudio.pointed")}</span>
      {action()}
    </div>
  );
}

export function StudioRequest(props: { body: string }) {
  const { t } = useText();
  const request = createMemo(() => readableRequest(t, props.body));
  return (
    <>
      <span>{request().text}</span>
      <Show when={request().place}>{(place) => <StudioPointed place={place()} />}</Show>
    </>
  );
}
