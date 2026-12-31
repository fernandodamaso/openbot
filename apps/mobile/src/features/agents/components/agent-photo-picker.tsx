import type { RemoteFileUpload } from "@openbot/team-client/remote-peer";
import type { Href } from "expo-router";
import { useRef, useState } from "react";
import { pickAvatarPhoto } from "@/shared/lib/pick-avatar-photo";
import type { SaveFailure } from "@/shared/lib/save-failure";
import { useText } from "@/shared/lib/text";

export interface AgentPhotoDraft extends RemoteFileUpload {
  uri: string;
}

export function useAgentPhotoPicker({
  cropRoute,
  disabled,
  onChange,
}: {
  cropRoute: Href;
  disabled: boolean;
  onChange: (photo: AgentPhotoDraft) => void;
}) {
  const { t, errorMessage } = useText();
  const pending = useRef(false);
  const [picking, setPicking] = useState(false);
  const [failure, setFailure] = useState<SaveFailure | null>(null);
  async function choose() {
    if (disabled || pending.current) return;
    pending.current = true;
    setPicking(true);
    setFailure(null);
    try {
      const photo = await pickAvatarPhoto(cropRoute);
      if (photo) onChange({ uri: photo.uri, name: photo.name, mimeType: photo.mimeType, base64: photo.base64 });
    } catch (cause) {
      setFailure({ message: errorMessage(cause, t("mobile.agent.photo.openFailed")), cause });
    } finally {
      pending.current = false;
      setPicking(false);
    }
  }
  return { choose: () => void choose(), picking, failure, clearFailure: () => setFailure(null) };
}
