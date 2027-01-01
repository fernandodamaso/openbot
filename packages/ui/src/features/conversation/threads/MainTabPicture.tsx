import type { SidebarWaitReason } from "@openbot/ui/features/sidebar/sidebar-types";
import type { TextValue } from "@openbot/ui/text";
import type { JSX } from "@solidjs/web";
import { Show } from "solid-js";
import { ThreadStatusBadge, threadStatusLabel } from "./ThreadStatusMark";

export function mainTabWaitLabel(waitsFor: SidebarWaitReason | undefined, t: TextValue["t"]): string | undefined {
  return waitsFor ? threadStatusLabel({ kind: "waiting", reason: waitsFor }, t) : undefined;
}

export function MainTabPicture(props: { waitsFor: SidebarWaitReason | undefined; children: JSX.Element }) {
  const waiting = () => (props.waitsFor ? "" : undefined);
  return (
    <span class="conversation-title-picture" data-waiting={waiting()}>
      {props.children}
      <Show when={props.waitsFor}>
        {(reason) => (
          <span class="conversation-title-wait" aria-hidden="true">
            <ThreadStatusBadge status={{ kind: "waiting", reason: reason() }} />
          </span>
        )}
      </Show>
    </span>
  );
}
