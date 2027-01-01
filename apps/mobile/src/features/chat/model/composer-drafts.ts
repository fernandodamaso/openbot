import { isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import * as Crypto from "expo-crypto";
import { Directory, File, Paths } from "expo-file-system";
import * as FileSystem from "expo-file-system/legacy";
import { type SetStateAction, useCallback } from "react";
import { AppState } from "react-native";
import { create } from "zustand";
import { supportLog, supportLogValue } from "@/features/support/model/support-log";
import type { ChatAttachment } from "../components/use-chat-attachments";
import {
  deleteDraftFiles,
  deleteUnnamedDraftFiles,
  keepDraftFile,
  keptFileName,
  restoreDraftFile,
} from "./composer-draft-files";
import { decodeFile, type OutboxFile, outboxChatKey } from "./outbox";

export type ChatDraftTarget = Parameters<typeof outboxChatKey>[0];

interface Draft {
  serverId: string;
  text: string;
  files?: readonly OutboxFile[];
}

export type DraftScreen = symbol;

type Drafts = Readonly<Record<string, Draft>>;

interface DraftThread {
  serverId: string;
  channelId: string;
  threadId: string;
}

interface PendingDraftWrite {
  generation: number;
  file: File;
  payload: string | null;
}

interface FilesSave {
  serverId: string;
  cancelled: boolean;
  done: Promise<void>;
}

const SAVE_DELAY_MS = 300;
const DRAFTS_FOLDER = "composer-drafts";

const useComposerDrafts = create<{ drafts: Drafts; threads: readonly DraftThread[] }>(() => ({
  drafts: {},
  threads: [],
}));

let savedDrafts: File | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let saveFailureLogged = false;
let folderReady = false;
let writeGeneration = 0;
let writeQueue: Promise<void> = Promise.resolve();
let pendingWrite: PendingDraftWrite | null = null;
let queuedDrainGeneration: number | null = null;
const filesSaves = new Map<string, FilesSave>();
const fileScreens = new Map<string, DraftScreen>();

function draftsFolder(): Directory {
  return new Directory(Paths.document, DRAFTS_FOLDER);
}

function decodeSavedDraft(draft: unknown): Draft | null {
  if (!isDynamicRecord(draft) || !isString(draft.serverId) || !isString(draft.text)) return null;
  const files = Array.isArray(draft.files) ? draft.files.map(decodeFile).filter((file) => file !== null) : [];
  if (!draft.text && !files.length) return null;
  return { serverId: draft.serverId, text: draft.text, ...(files.length ? { files } : {}) };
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

function decodeSavedThreads(text: string): DraftThread[] {
  const document = JSON.parse(text);
  if (!isDynamicRecord(document) || !Array.isArray(document.threads)) return [];
  return document.threads.flatMap((value: unknown) =>
    isDynamicRecord(value) && isString(value.serverId) && isString(value.channelId) && isString(value.threadId)
      ? [{ serverId: value.serverId, channelId: value.channelId, threadId: value.threadId }]
      : [],
  );
}

function readSavedDrafts(file: File): { drafts: Drafts; threads: readonly DraftThread[] } | null {
  let text: string;
  try {
    if (!file.exists) return { drafts: {}, threads: [] };
    text = file.textSync();
  } catch {
    return null;
  }
  try {
    return { drafts: decodeSavedDrafts(text), threads: decodeSavedThreads(text) };
  } catch {
    return { drafts: {}, threads: [] };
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
  const { drafts, threads } = useComposerDrafts.getState();
  const empty = Object.keys(drafts).length === 0 && threads.length === 0;
  const payload = empty ? null : JSON.stringify({ version: 1, drafts, ...(threads.length ? { threads } : {}) });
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

export function writeComposerDrafts(): Promise<void> {
  if (saveTimer) enqueueDraftsSave();
  return writeQueue;
}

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
  cancelFilesSaves();
  fileScreens.clear();
  if (previous && previous.uri !== file?.uri) {
    const previousUri = previous.uri;
    deleteQuietly(previous);
    writeQueue = writeQueue
      .then(() => FileSystem.deleteAsync(previousUri, { idempotent: true }))
      .catch(() => undefined);
  }
  const saved = file ? readSavedDrafts(file) : { drafts: {}, threads: [] };
  useComposerDrafts.setState(saved ?? { drafts: {}, threads: [] });
  savedDrafts = saved ? file : null;
  if (saved) deleteUnnamedDraftFiles(Object.values(saved.drafts).flatMap(({ files }) => files ?? []));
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
  cancelFilesSaves();
  fileScreens.clear();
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

function withDraft(drafts: Drafts, key: string, draft: Draft): Drafts {
  const { [key]: _previous, ...rest } = drafts;
  return draft.text || draft.files?.length ? { ...rest, [key]: draft } : rest;
}

function writeDraft({ serverId }: ChatDraftTarget, key: string, value: SetStateAction<string>): void {
  useComposerDrafts.setState(({ drafts }) => {
    const current = drafts[key]?.text ?? "";
    const text = typeof value === "function" ? value(current) : value;
    if (text === current) return {};
    return { drafts: withDraft(drafts, key, { ...drafts[key], serverId, text }) };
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

function cancelFilesSaves(serverIds?: ReadonlySet<string>): void {
  for (const [key, save] of filesSaves) {
    if (serverIds && !serverIds.has(save.serverId)) continue;
    save.cancelled = true;
    filesSaves.delete(key);
  }
}

function writeDraftFiles(serverId: string, key: string, files: readonly OutboxFile[]): void {
  useComposerDrafts.setState(({ drafts }) => {
    const current = drafts[key]?.files ?? [];
    if (files.length === current.length && files.every((file, index) => file.fileName === current[index]?.fileName))
      return {};
    return { drafts: withDraft(drafts, key, { serverId, text: drafts[key]?.text ?? "", files }) };
  });
}

export function saveComposerDraftFiles(
  chat: ChatDraftTarget,
  screen: DraftScreen,
  items: readonly ChatAttachment[],
  removed: ReadonlySet<string>,
): void {
  const key = outboxChatKey(chat);
  if (fileScreens.get(key) !== screen) return;
  const without = (names: ReadonlySet<string>) =>
    (useComposerDrafts.getState().drafts[key]?.files ?? []).filter(({ fileName }) => !names.has(fileName));
  writeDraftFiles(chat.serverId, key, without(removed));
  if (!items.length) {
    filesSaves.delete(key);
    return;
  }
  const save: FilesSave = { serverId: chat.serverId, cancelled: false, done: Promise.resolve() };
  save.done = Promise.all(items.map((item) => keepDraftFile(item, logSaveFailure))).then((copies) => {
    const files = copies.filter((file) => file !== null);
    if (save.cancelled) return deleteDraftFiles(files);
    if (filesSaves.get(key) !== save) return;
    filesSaves.delete(key);
    writeDraftFiles(chat.serverId, key, [...without(new Set(files.map(({ fileName }) => fileName))), ...files]);
  });
  filesSaves.set(key, save);
}

export interface OpenedDraftFiles {
  sent: ReadonlySet<ChatAttachment>;
  restored: ChatAttachment[];
  missing: OutboxFile[];
}

export function openComposerDraftFiles(
  chat: ChatDraftTarget,
  screen: DraftScreen,
  items: () => readonly ChatAttachment[],
  editing: boolean,
): Promise<OpenedDraftFiles> | null {
  const key = outboxChatKey(chat);
  fileScreens.set(key, screen);
  const compare = () => {
    const files = useComposerDrafts.getState().drafts[key]?.files ?? [];
    const names = new Set(files.map(({ fileName }) => fileName));
    const held = new Set(items().map(keptFileName));
    return {
      sent: new Set(
        items().filter((item) => {
          const name = keptFileName(item);
          return name !== undefined && !names.has(name);
        }),
      ),
      absent: editing ? [] : files.filter(({ fileName }) => !held.has(fileName)),
    };
  };
  const running = filesSaves.get(key);
  const now = compare();
  if (!running && !now.sent.size && !now.absent.length) return null;
  return (async () => {
    await running?.done;
    const { sent, absent } = compare();
    const restored: ChatAttachment[] = [];
    const missing: OutboxFile[] = [];
    for (const file of absent) {
      const item = await restoreDraftFile(file);
      if (item) restored.push(item);
      else missing.push(file);
    }
    return { sent, restored, missing };
  })();
}

export function deleteServerDrafts(serverIds: ReadonlySet<string>): void {
  cancelFilesSaves(serverIds);
  const removed = Object.values(useComposerDrafts.getState().drafts).filter(({ serverId }) => serverIds.has(serverId));
  deleteDraftFiles(removed.flatMap(({ files }) => files ?? []));
  useComposerDrafts.setState(({ drafts, threads }) => {
    const kept = Object.entries(drafts).filter(([, draft]) => !serverIds.has(draft.serverId));
    const keptThreads = threads.filter((thread) => !serverIds.has(thread.serverId));
    return {
      ...(kept.length === Object.keys(drafts).length ? {} : { drafts: Object.fromEntries(kept) }),
      ...(keptThreads.length === threads.length ? {} : { threads: keptThreads }),
    };
  });
}

export function draftThreadId(serverId: string, channelId: string): string {
  const known = useComposerDrafts
    .getState()
    .threads.find((thread) => thread.serverId === serverId && thread.channelId === channelId);
  if (known) return known.threadId;
  const threadId = Crypto.randomUUID();
  useComposerDrafts.setState(({ threads }) => ({ threads: [...threads, { serverId, channelId, threadId }] }));
  return threadId;
}

export function draftThreadParent(serverId: string, threadId: string): string | null {
  const known = useComposerDrafts
    .getState()
    .threads.find((thread) => thread.serverId === serverId && thread.threadId === threadId);
  return known?.channelId ?? null;
}

export function forgetDraftThread(serverId: string, channelId: string): void {
  useComposerDrafts.setState(({ threads }) => {
    const kept = threads.filter((thread) => thread.serverId !== serverId || thread.channelId !== channelId);
    return kept.length === threads.length ? {} : { threads: kept };
  });
}
