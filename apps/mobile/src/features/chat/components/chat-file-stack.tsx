import type { AttachmentSummary } from "@openbot/contracts/ipc";
import { router } from "expo-router";
import { Button } from "heroui-native";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { useAnimatedReaction, useSharedValue } from "react-native-reanimated";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";
import { FRAME_RADIUS } from "../model/attachment-frame";
import { storeImageGallery } from "../model/image-gallery-store";
import { type CardPoint, ChatCardStack, STACK_CARD_HEIGHT, STACK_SPREAD } from "./chat-card-stack";
import { FileCover, type PlayedVideo, touchesFileControl, useFileCover } from "./chat-file-cover";
import { chatVideo } from "./optional-chat-video";
import { type FileTransferState, fileTransferLabel, isStackVideo, isUnsent } from "./use-file-transfer";
import { useListSettled } from "./use-list-settled";

const PAGE_HEIGHT = 116;

type TapCard = (point: CardPoint | null) => void;

export function useVideoPlayback(originRadius: number) {
  const [played, setPlayed] = useState<PlayedVideo | null>(null);
  const hiddenSource = useSharedValue(false);
  const viewer =
    chatVideo && played ? (
      <chatVideo.VideoFileViewer
        {...played}
        originRadius={originRadius}
        hiddenSource={hiddenSource}
        onDismissed={() => setPlayed(null)}
      />
    ) : null;
  return { played, play: setPlayed, hiddenSource, viewer };
}

export function ChatFileStack({
  attachments,
  uploads,
  serverId,
  alignment,
}: {
  attachments: readonly AttachmentSummary[];
  uploads?: readonly (number | undefined)[];
  serverId: string;
  alignment: "left" | "right";
}) {
  const text = useText();
  const { t, format } = text;
  const [states, setStates] = useState<Readonly<Record<string, FileTransferState>>>({});
  const settled = useListSettled();
  const { played, play, hiddenSource, viewer } = useVideoPlayback(FRAME_RADIUS);
  const hiddenCard = useSharedValue<string | null>(null);
  const playedId = played?.attachment.id ?? null;
  const taps = useRef(new Map<number, TapCard>());
  useAnimatedReaction(
    () => hiddenSource.get(),
    (hidden) => hiddenCard.set(hidden ? playedId : null),
    [playedId],
  );
  const total = attachments.reduce((bytes, attachment) => bytes + attachment.size, 0);

  return (
    <View className={`gap-1 ${alignment === "right" ? "items-end" : "items-start"}`}>
      <ChatCardStack
        keys={attachments.map((attachment) => attachment.id)}
        alignment={alignment}
        busy={uploads !== undefined}
        showsPosition
        label={(slot) => {
          const attachment = attachments[slot];
          if (!attachment) return "";
          const state = states[attachment.id] ?? "ready";
          return fileTransferLabel(attachment, { state, video: isStackVideo(attachment) }, text);
        }}
        hiddenSource={hiddenCard}
        onTap={(slot, point) => taps.current.get(slot)?.(point)}
      >
        {(slot, held) => {
          const attachment = attachments[slot];
          return attachment ? (
            <FileCard
              attachment={attachment}
              serverId={serverId}
              slot={slot}
              held={held}
              settled={settled}
              upload={uploads?.[slot]}
              taps={taps.current}
              onPlay={play}
              onState={(state) => setStates((current) => ({ ...current, [attachment.id]: state }))}
            />
          ) : null;
        }}
      </ChatCardStack>
      <Button
        variant="secondary"
        size="sm"
        className="h-auto min-h-10 py-2"
        style={{ marginHorizontal: STACK_SPREAD }}
        isDisabled={attachments.some(isUnsent)}
        onPress={() => {
          void haptics.selection();
          const galleryId = storeImageGallery({ serverId, kind: "files", images: attachments });
          router.push({ pathname: "/image-gallery/[galleryId]", params: { galleryId } });
        }}
      >
        <Button.Label className="text-center font-sans font-semibold">
          {`${t("mobile.chat.fileGallery.seeAll", { count: attachments.length })} · ${format.fileSize(total)}`}
        </Button.Label>
      </Button>
      {viewer}
    </View>
  );
}

function FileCard({
  attachment,
  serverId,
  slot,
  held,
  settled,
  upload,
  taps,
  onPlay,
  onState,
}: {
  attachment: AttachmentSummary;
  serverId: string;
  slot: number;
  held: boolean;
  settled: boolean;
  upload?: number;
  taps: Map<number, TapCard>;
  onPlay: (video: PlayedVideo) => void;
  onState: (state: FileTransferState) => void;
}) {
  const cover = useFileCover(serverId, attachment, { automatic: held && settled, upload, onPlay });
  const { state } = cover.transfer;
  const latestOnState = useRef(onState);
  latestOnState.current = onState;
  useEffect(() => latestOnState.current(state), [state]);
  useEffect(() => {
    taps.set(slot, (point) => {
      if (cover.transfer.state !== "loading") cover.open();
      else if (!point || touchesFileControl(attachment, point, STACK_CARD_HEIGHT)) cover.transfer.cancel();
    });
    return () => {
      taps.delete(slot);
    };
  });
  return held ? (
    <FileCover
      serverId={serverId}
      attachment={attachment}
      cover={cover}
      radius={FRAME_RADIUS}
      pageHeight={PAGE_HEIGHT}
    />
  ) : null;
}
