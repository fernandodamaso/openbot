import { ChevronRight, Settings } from "@openbot/ui";
import type { JSX } from "@solidjs/web";
import { For, Show } from "solid-js";
import { UiBlockCard } from "./ui-blocks/UiBlockCard";

export interface SettingLinkCardProps {
  title: string;
  path: readonly string[];
  onOpen?: (() => void) | undefined;
  note?: string | undefined;
  icon?: JSX.Element | undefined;
}

function visiblePath(title: string, path: readonly string[]): readonly string[] {
  if (path.length <= 1) return path;
  const last = path[path.length - 1];
  if (last && last.trim().toLocaleLowerCase() === title.trim().toLocaleLowerCase()) {
    return path.slice(0, -1);
  }
  return path;
}

export function SettingLinkCard(props: SettingLinkCardProps) {
  const path = () => visiblePath(props.title, props.path);
  return (
    <UiBlockCard
      class="setting-link-card"
      status="pending"
      report
      icon={props.icon ?? <Settings aria-hidden="true" />}
      title={props.title}
      subtitle={
        <span class="setting-link-path">
          <For each={path()}>
            {(part, index) => (
              <>
                <Show when={index() > 0}>
                  <ChevronRight class="setting-link-path-chevron" aria-hidden="true" />
                </Show>
                <span>{part}</span>
              </>
            )}
          </For>
        </span>
      }
      onOpen={props.onOpen && (() => props.onOpen?.())}
    >
      <Show when={props.note}>{(note) => <p class="setting-link-note">{note()}</p>}</Show>
    </UiBlockCard>
  );
}
