import {
  RUNNER_ICONS,
  RUNNER_NAME_CHARACTERS,
  type RunnerLook,
  type SaveRunnerLookInput,
} from "@openbot/contracts/ipc";
import { Button, buttonVariants, Input, Plus, Popover, toast } from "@openbot/ui";
import { createSignal, For, Show } from "solid-js";
import { runnerPicture } from "../../avatar-image";
import { RunnerIcon, shownRunnerIcon } from "../../components/RunnerIcon";
import { useText } from "../../text";

export interface RunnerLookEditorProps {
  look: RunnerLook;
  onSave: (look: SaveRunnerLookInput) => Promise<unknown>;
}

export function RunnerLookEditor(props: RunnerLookEditorProps) {
  const { t, errorMessage } = useText();
  const [open, setOpen] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  const [name, setName] = createSignal("");
  let fileInput: HTMLInputElement | undefined;
  const shownName = () => props.look.name ?? props.look.originalName;
  const icon = () => shownRunnerIcon(props.look.id, props.look.icon);
  const picture = () => {
    const chosen = props.look.icon;
    return chosen?.startsWith("data:") ? chosen : null;
  };

  async function save(change: Partial<SaveRunnerLookInput>): Promise<void> {
    const { id, name, icon } = props.look;
    setBusy(true);
    try {
      await props.onSave({ id, name, icon, ...change });
    } catch (error) {
      toast.error(errorMessage(error, t("server.settings.sharingLookFailed")));
    } finally {
      setBusy(false);
    }
  }

  function givenName(): string | null {
    const given = name().trim();
    return given === "" || given === props.look.originalName ? null : given;
  }

  function changeOpen(next: boolean): void {
    if (next) setName(props.look.name ?? "");
    else if (givenName() !== props.look.name) void save({ name: givenName() });
    setOpen(next);
  }

  async function upload(input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0];
    if (!file) return;
    try {
      const icon = await runnerPicture(file);
      await save({ name: givenName(), icon });
    } catch (error) {
      toast.error(errorMessage(error, t("server.settings.sharingLookFailed")));
    } finally {
      input.value = "";
    }
  }

  return (
    <Popover.Root open={open()} placement="bottom-end" gutter={8} onOpenChange={changeOpen}>
      <Popover.Trigger
        class={buttonVariants({ variant: "secondary", size: "sm" })}
        aria-label={t("server.settings.sharingEditComputer", { name: shownName() })}
      >
        {t("common.edit")}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content class="avatar-editor runner-look-editor">
          <Popover.Title class="sr-only">
            {t("server.settings.sharingEditComputer", { name: shownName() })}
          </Popover.Title>
          <div class="avatar-editor-heading">
            <span>{t("agentSettings.name")}</span>
          </div>
          <form
            class="runner-look-name"
            onSubmit={(event: SubmitEvent) => {
              event.preventDefault();
              changeOpen(false);
            }}
          >
            <Input
              aria-label={t("agentSettings.name")}
              placeholder={props.look.originalName}
              maxlength={RUNNER_NAME_CHARACTERS}
              autocomplete="off"
              value={name()}
              onValueChange={setName}
            />
          </form>
          <div class="avatar-editor-divider" />
          <div class="avatar-editor-heading">
            <span>{t("channel.picture.icon")}</span>
          </div>
          <fieldset class="avatar-face-grid runner-icon-grid" aria-label={t("channel.picture.icons")}>
            <For each={RUNNER_ICONS}>
              {(option, index) => (
                <Button
                  variant="ghost"
                  type="button"
                  class={["avatar-face-choice", { "avatar-choice-selected": icon() === option }]}
                  aria-label={t("server.settings.sharingIconOption", { number: index() + 1 })}
                  aria-pressed={icon() === option ? "true" : "false"}
                  disabled={busy()}
                  data-cuelume-tap="select"
                  onClick={() => void save({ name: givenName(), icon: option })}
                >
                  <RunnerIcon icon={option} />
                </Button>
              )}
            </For>
          </fieldset>
          <Input
            ref={(element: HTMLInputElement) => {
              fileInput = element;
            }}
            class="sr-only"
            type="file"
            tabindex={-1}
            aria-label={t("agentSettings.avatar.uploadImage")}
            accept="image/png,image/jpeg,image/gif,image/webp"
            onChange={(event: Event & { currentTarget: HTMLInputElement }) => void upload(event.currentTarget)}
          />
          <Button
            variant="ghost"
            type="button"
            class={["avatar-image-upload", { "avatar-image-upload-active": picture() !== null }]}
            disabled={busy()}
            onClick={() => fileInput?.click()}
          >
            <span class="avatar-image-upload-preview">
              <Show when={picture()} fallback={<Plus aria-hidden="true" />}>
                {(chosen) => <RunnerIcon icon={chosen()} />}
              </Show>
            </span>
            <span>
              <strong>
                {picture() === null ? t("agentSettings.avatar.uploadImage") : t("agentSettings.avatar.replaceImage")}
              </strong>
              <small>{t("agentSettings.avatar.imageHint")}</small>
            </span>
          </Button>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
