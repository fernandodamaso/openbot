import { router, Stack } from "expo-router";
import { Typography } from "heroui-native";
import { useEffect, useRef, useState } from "react";
import { SaveError } from "@/shared/components/save-error";
import { SheetCloseAction } from "@/shared/components/sheet-close-action";
import { SheetFormField } from "@/shared/components/sheet-form-field";
import { SheetSaveAction } from "@/shared/components/sheet-save-action";
import { SheetScrollView } from "@/shared/components/sheet-scroll-view";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";
import { useDiscardGuard } from "@/shared/lib/use-discard-guard";

export function ThreadRenameForm({
  loadedTitle,
  limit,
  available,
  loading,
  rename,
}: {
  loadedTitle: string | undefined;
  limit: number;
  available: boolean;
  loading: boolean;
  rename: (title: string) => Promise<void>;
}) {
  const { t, errorMessage } = useText();
  const [initialTitle, setInitialTitle] = useState(loadedTitle ?? "");
  const [title, setTitle] = useState(initialTitle);
  const touched = useRef(false);
  useEffect(() => {
    if (loadedTitle === undefined || touched.current) return;
    setInitialTitle(loadedTitle);
    setTitle(loadedTitle);
  }, [loadedTitle]);
  const [saving, setSaving] = useState(false);
  const [finished, setFinished] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorCause, setErrorCause] = useState<unknown>();
  const pending = useRef(false);
  const trimmed = title.trim();
  const dirty = trimmed !== initialTitle.trim();
  const valid = trimmed.length > 0 && trimmed.length <= limit;
  useDiscardGuard(!finished && (dirty || saving), { busy: () => pending.current });
  useEffect(() => {
    if (finished) router.back();
  }, [finished]);

  async function save() {
    if (!available || !valid || !dirty || pending.current || finished) return;
    pending.current = true;
    setSaving(true);
    setError(null);
    try {
      await rename(trimmed);
      void haptics.notification("success");
      setFinished(true);
    } catch (cause) {
      void haptics.notification("error");
      setError(errorMessage(cause, t("mobile.chat.threads.error.rename")));
      setErrorCause(cause);
      pending.current = false;
      setSaving(false);
    }
  }

  const close = () => {
    void haptics.impact("soft");
    router.back();
  };

  return (
    <SheetScrollView
      className="bg-sheet"
      contentContainerClassName="gap-5 px-5 pb-safe-offset-5 pt-5"
      keyboardDismissMode="interactive"
      keyboardShouldPersistTaps="handled"
    >
      <Stack.Screen options={{ title: t("mobile.chat.threads.renameTitle") }} />
      <SheetCloseAction disabled={saving} onPress={close} />
      <SheetSaveAction
        dirty={dirty}
        canSave={available && valid && !finished}
        pending={saving}
        label={t("mobile.chat.threads.renameSave")}
        onSave={() => void save()}
      />
      <SheetFormField
        label={t("mobile.chat.threads.name")}
        value={title}
        onChangeText={(value) => {
          touched.current = true;
          setTitle(value);
          if (error) setError(null);
        }}
        editable={!saving}
        maxLength={limit}
        autoFocus
        returnKeyType="done"
        onSubmitEditing={() => void save()}
      />
      {!available && !loading ? (
        <Typography.Paragraph className="text-muted">{t("mobile.chat.threads.renameUnavailable")}</Typography.Paragraph>
      ) : null}
      <SaveError error={error} cause={errorCause} />
    </SheetScrollView>
  );
}
