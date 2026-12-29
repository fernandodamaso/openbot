import { useCallback, useEffect, useRef, useState } from "react";
import { showFailureAlert } from "@/features/analytics/failure-reports";
import type { ChatListRow } from "@/features/chat/model/chat-list-view";
import { type ChatBubbleMessage, chatRowIndex } from "@/features/chat/model/chat-messages";
import type { AroundLoad } from "@/features/workspace/model/workspace-types";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";

const MAX_OLDER_PAGES = 20;
const NO_IDS: ReadonlySet<string> = new Set();

export type ReplyJumpState = "loading" | "unavailable";

interface Seek {
  key: string;
  replyId: string;
  targetId: string;
  pagesRead: number;
  loaded: boolean;
}

interface ReplyJumpInput {
  conversationKey: string;
  rows: readonly ChatListRow[];
  rowIdOf: (messageId: string) => string;
  online: boolean;
  loadMessage: ((messageId: string, stillWanted: () => boolean) => Promise<AroundLoad>) | undefined;
  onLoadedHidden: (() => void) | undefined;
  hasOlder: boolean;
  expectsOlder: boolean;
  olderLoading: boolean;
  olderError: boolean;
  loadOlder: () => void;
  jumpToRow: (rowId: string, after: "tap" | "load") => Promise<boolean>;
  onLanded: (rowId: string) => void;
  onJumpEnd: () => void;
}

export function useReplyJump(input: ReplyJumpInput) {
  const { conversationKey, rows, rowIdOf, online, loadMessage, jumpToRow, onLanded, onJumpEnd, loadOlder } = input;
  const { hasOlder, expectsOlder, olderLoading, olderError, onLoadedHidden } = input;
  const { t, errorMessage } = useText();
  const [stored, setSeek] = useState<Seek | null>(null);
  const [unavailableIds, setUnavailableIds] = useState(NO_IDS);
  const seek = stored?.key === conversationKey ? stored : null;
  const run = useRef(0);
  useEffect(
    () => () => {
      run.current += 1;
    },
    [],
  );

  const rowFor = (messageId: string) => rows[chatRowIndex(rows, rowIdOf(messageId))]?.id ?? null;
  const foundRowId = seek ? rowFor(seek.targetId) : null;

  const endSeek = useCallback(() => {
    run.current += 1;
    setSeek(null);
  }, []);
  const markUnavailable = useCallback(
    (replyId: string) => {
      endSeek();
      void haptics.notification("warning");
      setUnavailableIds((ids) => new Set(ids).add(replyId));
    },
    [endSeek],
  );
  const failSeek = useCallback(
    (error: unknown, message: string) => {
      endSeek();
      showFailureAlert(error, "other", t("mobile.chat.history.olderLoadFailed"), message);
    },
    [endSeek, t],
  );

  const glideTo = useCallback(
    async (rowId: string, after: "tap" | "load") => {
      if (await jumpToRow(rowId, after)) onLanded(rowId);
      onJumpEnd();
    },
    [jumpToRow, onLanded, onJumpEnd],
  );

  const open = (reply: ChatBubbleMessage) => {
    const targetId = reply.replyToMessageId;
    if (!targetId || seek?.replyId === reply.id) return;
    void haptics.selection();
    endSeek();
    const rowId = rowFor(targetId);
    if (rowId) {
      void glideTo(rowId, "tap");
      return;
    }
    setSeek({ key: conversationKey, replyId: reply.id, targetId, pagesRead: 0, loaded: false });
    if (!loadMessage) return;
    const current = run.current;
    const stillWanted = () => run.current === current;
    loadMessage(targetId, stillWanted).then(
      (load) => {
        if (!stillWanted()) return;
        if (load === "loaded") setSeek((held) => held && { ...held, loaded: true });
        else if (load === "missing") markUnavailable(reply.id);
        else endSeek();
      },
      (error: unknown) => {
        if (stillWanted()) failSeek(error, errorMessage(error, t("mobile.chat.tryAgain")));
      },
    );
  };

  const hiddenReplyId = seek?.loaded && foundRowId === null ? seek.replyId : null;
  useEffect(() => {
    if (!hiddenReplyId) return;
    markUnavailable(hiddenReplyId);
    onLoadedHidden?.();
  }, [hiddenReplyId, markUnavailable, onLoadedHidden]);

  const readsPages = seek !== null && !loadMessage && foundRowId === null && !olderLoading;
  useEffect(() => {
    if (!readsPages || !seek) return;
    if (!online || (olderError && seek.pagesRead > 0)) {
      failSeek(new Error("The older messages did not load."), t("mobile.chat.tryAgain"));
      return;
    }
    if (expectsOlder && !hasOlder) return;
    if (!hasOlder) {
      markUnavailable(seek.replyId);
      return;
    }
    if (seek.pagesRead >= MAX_OLDER_PAGES) {
      endSeek();
      return;
    }
    setSeek({ ...seek, pagesRead: seek.pagesRead + 1 });
    loadOlder();
  }, [readsPages, seek, online, olderError, expectsOlder, hasOlder, loadOlder, endSeek, failSeek, markUnavailable, t]);

  const loadingId = seek?.replyId ?? null;
  const stateOf = useCallback(
    (replyId: string): ReplyJumpState | undefined => {
      if (loadingId === replyId) return "loading";
      return unavailableIds.has(replyId) ? "unavailable" : undefined;
    },
    [loadingId, unavailableIds],
  );

  return { open, foundRowId, endSeek, glideTo, stateOf };
}
