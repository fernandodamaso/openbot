import { isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import { Directory, File, Paths } from "expo-file-system";
import * as FileSystem from "expo-file-system/legacy";
import { type SetStateAction, useCallback } from "react";
import { AppState } from "react-native";
import { create } from "zustand";
import { supportLog, supportLogValue } from "@/features/support/model/support-log";
import { outboxChatKey } from "./outbox";

export type ChatDraftTarget = Parameters<typeof outboxChatKey>[0];

interface Draft {
  serverId: string;
  text: string;
}

type Drafts = Readonly<Record<string, Draft>>;

interface PendingDraftWrite {
  generation: number;
  file: File;
  payload: string | null;
}

const SAVE_DELAY_MS = 300;
const DRAFTS_FOLDER = "composer-drafts";

const useComposerDrafts = create<{ drafts: Drafts }>(() => ({ drafts: {} }));

let savedDrafts: File | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let saveFailureLogged = false;
let folderReady = false;
let writeGeneration = 0;
let writeQueue: Promise<void> = Promise.resolve();
let pendingWrite: PendingDraftWrite | null = null;
let queuedDrainGeneration: number | null = null;

function draftsFolder(): Directory {
  return new Directory(Paths.document, DRAFTS_FOLDER);
}

function decodeSavedDraft(draft: unknown): Draft | null {
  if (!isDynamicRecord(draft) || !isString(draft.serverId) || !isString(draft.text) || !draft.text) return null;
  return { serverId: draft.serverId, text: draft.text };
}

function decodeSavedDrafts(text: string): Drafts {
  const document = JSON.parse(text);
  if (!isDynamicRecord(document) || !isDynamicRecord(document.drafts)) return {};
  return Object.fromEntries(
    Object.entries(document.drafts).flatMap(([key, value]) => {
      const draft = decodeSavedDraft(value);
      return draft ? [[key, draft]] : [];
    }),
  );
}

function readSavedDrafts(file: File): Drafts | null {
  let text: string;
  try {
    if (!file.exists) return {};
    text = file.textSync();
  } catch {
    return null;
  }
  try {
    return decodeSavedDrafts(text);
  } catch {
    return {};
  }
}

async function ensureDraftsFolder(generation: number): Promise<void> {
  if (folderReady) return;
  await FileSystem.makeDirectoryAsync(draftsFolder().uri, { intermediates: true });
  if (generation === writeGeneration) folderReady = true;
}

function logSaveFailure(error: unknown): void {
  if (saveFailureLogged) return;
  saveFailureLogged = true;
  supportLog.add("warn", "app", `Message drafts not saved: ${supportLogValue(error)}`);
}

async function persistDraftWrite(next: PendingDraftWrite): Promise<void> {
  if (next.generation !== writeGeneration) return;
  try {
    if (next.payload === null) {
      await FileSystem.deleteAsync(next.file.uri, { idempotent: true });
      return;
    }
    await ensureDraftsFolder(next.generation);
    if (next.generation !== writeGeneration) return;
    await next.file.write(next.payload);
  } catch (error) {
    folderReady = false;
    logSaveFailure(error);
  }
}

function scheduleDrain(drainGeneration: number): void {
  if (queuedDrainGeneration === drainGeneration) return;
  queuedDrainGeneration = drainGeneration;
  writeQueue = writeQueue
    .then(async () => {
      try {
        while (pendingWrite && pendingWrite.generation === drainGeneration) {
          const next = pendingWrite;
          pendingWrite = null;
          await persistDraftWrite(next);
        }
      } finally {
        if (queuedDrainGeneration === drainGeneration) queuedDrainGeneration = null;
        if (pendingWrite && pendingWrite.generation === drainGeneration) scheduleDrain(drainGeneration);
      }
    })
    .catch(() => undefined);
}

function enqueueDraftsSave(): void {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  const file = savedDrafts;
  if (!file) return;
  const { drafts } = useComposerDrafts.getState();
  const payload = Object.keys(drafts).length === 0 ? null : JSON.stringify({ version: 1, drafts });
  const generation = writeGeneration;
  pendingWrite = { generation, file, payload };
  scheduleDrain(generation);
}

useComposerDrafts.subscribe(() => {
  if (!savedDrafts) return;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(enqueueDraftsSave, SAVE_DELAY_MS);
});

AppState.addEventListener("change", (state) => {
  if (state !== "active" && saveTimer) enqueueDraftsSave();
});

export function openAccountComposerDrafts(account: string | null): void {
  const file = account ? new File(draftsFolder(), `${encodeURIComponent(account)}.json`) : null;
  const previous = savedDrafts;
  if (previous && file && previous.uri === file.uri) {
    if (saveTimer) enqueueDraftsSave();
    return;
  }
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  writeGeneration += 1;
  pendingWrite = null;
  queuedDrainGeneration = null;
  savedDrafts = null;
  if (previous && previous.uri !== file?.uri) {
    const previousUri = previous.uri;
    deleteQuietly(previous);
    writeQueue = writeQueue
      .then(() => FileSystem.deleteAsync(previousUri, { idempotent: true }))
      .catch(() => undefined);
  }
  const saved = file ? readSavedDrafts(file) : {};
  useComposerDrafts.setState({ drafts: saved ?? {} });
  savedDrafts = saved ? file : null;
}

function deleteQuietly(entry: File | Directory): void {
  try {
    if (entry.exists) entry.delete();
  } catch {}
}

export function deleteSavedComposerDrafts(): void {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  writeGeneration += 1;
  pendingWrite = null;
  queuedDrainGeneration = null;
  folderReady = false;
  const folder = draftsFolder();
  const folderUri = folder.uri;
  deleteQuietly(folder);
  writeQueue = writeQueue
    .then(async () => {
      await FileSystem.deleteAsync(folderUri, { idempotent: true });
      folderReady = false;
    })
    .catch(() => undefined);
}

function writeDraft({ serverId }: ChatDraftTarget, key: string, value: SetStateAction<string>): void {
  useComposerDrafts.setState(({ drafts }) => {
    const current = drafts[key]?.text ?? "";
    const text = typeof value === "function" ? value(current) : value;
    if (text === current) return {};
    const { [key]: _previous, ...rest } = drafts;
    return { drafts: text ? { ...rest, [key]: { serverId, text } } : rest };
  });
}

export function useComposerDraftSetter(chat: ChatDraftTarget): (value: SetStateAction<string>) => void {
  const key = outboxChatKey(chat);
  const { kind, serverId, id } = chat;
  return useCallback(
    (value: SetStateAction<string>) => writeDraft({ kind, serverId, id }, key, value),
    [key, kind, serverId, id],
  );
}

export function useComposerDraftText(chat: ChatDraftTarget): string {
  const key = outboxChatKey(chat);
  return useComposerDrafts((state) => state.drafts[key]?.text ?? "");
}

export function appendComposerDraft(chat: ChatDraftTarget, text: string): void {
  writeDraft(chat, outboxChatKey(chat), (current) => (current.trim() ? `${current.trimEnd()}\n${text}` : text));
}

export function setComposerDraft(chat: ChatDraftTarget, text: string): void {
  writeDraft(chat, outboxChatKey(chat), text);
}

export function getComposerDraft(chat: ChatDraftTarget): string {
  return useComposerDrafts.getState().drafts[outboxChatKey(chat)]?.text ?? "";
}

export function deleteServerDrafts(serverIds: ReadonlySet<string>): void {
  useComposerDrafts.setState(({ drafts }) => {
    const kept = Object.entries(drafts).filter(([, draft]) => !serverIds.has(draft.serverId));
    return kept.length === Object.keys(drafts).length ? {} : { drafts: Object.fromEntries(kept) };
  });
}
