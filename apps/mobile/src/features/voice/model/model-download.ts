import type { SpeechModelFile } from "@openbot/contracts/speech-models";
import { Directory, type DownloadProgress, File } from "expo-file-system";
import { Platform } from "react-native";
import { create } from "zustand";
import { speechNative } from "./speech-native";

async function transferFile(
  url: string,
  destination: File,
  signal: AbortSignal,
  onBytesWritten: (bytesWritten: number) => void,
): Promise<void> {
  const onProgress = ({ bytesWritten }: DownloadProgress) => onBytesWritten(Number(bytesWritten));
  if (Platform.OS === "ios")
    await File.createDownloadTask(url, destination, { sessionType: "background", signal, onProgress }).downloadAsync();
  else await File.downloadFileAsync(url, destination, { idempotent: true, signal, onProgress });
}

type ModelPhase = "unknown" | "missing" | "downloading" | "ready" | "error";

export interface ModelState {
  phase: ModelPhase;
  progress: number;
  failure: "download" | "verify" | null;
  usable: boolean;
}

interface ModelFile extends SpeechModelFile {
  unpackedName?: string;
}

export function createModelDownload(options: {
  directory: string;
  files: readonly ModelFile[] | (() => readonly ModelFile[]);
  unload: () => Promise<void>;
  isUsable?: (isStored: (name: string) => boolean) => boolean;
}) {
  const currentFiles = () => (typeof options.files === "function" ? options.files() : options.files);
  const bytesOf = (files: readonly ModelFile[]) => files.reduce((total, file) => total + file.bytes, 0);
  const useModel = create<ModelState>(() => ({ phase: "unknown", progress: 0, failure: null, usable: false }));
  let download: AbortController | null = null;

  function modelDirectory(): Directory | null {
    return speechNative ? new Directory(speechNative.modelRoot(), options.directory) : null;
  }

  const markerOf = (directory: Directory) => new File(directory, ".verified");

  const unpackedMarkerOf = (directory: Directory, name: string) => new File(directory, `${name}.sha256`);

  function isStored(directory: Directory, item: ModelFile): boolean {
    if (!item.unpackedName) return markerOf(directory).exists && new File(directory, item.name).exists;
    const marker = unpackedMarkerOf(directory, item.unpackedName);
    return new File(directory, item.unpackedName).exists && marker.exists && marker.textSync() === item.sha256;
  }

  const isReady = (directory: Directory) => currentFiles().every((item) => isStored(directory, item));

  function storedNames(): string[] {
    const directory = modelDirectory();
    if (!directory?.exists) return [];
    return currentFiles()
      .filter((item) => isStored(directory, item))
      .map((item) => item.unpackedName ?? item.name);
  }

  function isUsable(directory: Directory): boolean {
    if (!options.isUsable) return isReady(directory);
    const names = storedNames();
    return options.isUsable((name) => names.includes(name));
  }

  function deleteOldFiles(directory: Directory): void {
    const files = currentFiles();
    if (!files.some((item) => item.unpackedName)) return;
    const kept = new Set([
      ".verified",
      ...files.flatMap(({ unpackedName }) => [`${unpackedName}`, `${unpackedName}.sha256`]),
    ]);
    for (const entry of directory.list()) if (!kept.has(entry.name)) entry.delete();
  }

  async function isVerified(directory: Directory, item: ModelFile): Promise<boolean> {
    if (item.unpackedName) return isStored(directory, item);
    const file = new File(directory, item.name);
    return file.exists && file.size === item.bytes && (await file.digest("SHA-256")) === item.sha256;
  }

  async function store(directory: Directory, item: ModelFile, partial: File): Promise<void> {
    const file = new File(directory, item.unpackedName ?? item.name);
    if (!item.unpackedName) {
      if (file.exists) file.delete();
      await partial.move(file);
      return;
    }
    if (!speechNative?.unpackGzip) throw new Error("This version of the app cannot unpack the model.");
    const unpacked = new File(directory, `${item.unpackedName}.part`);
    if (unpacked.exists) unpacked.delete();
    await speechNative.unpackGzip(partial.uri, unpacked.uri);
    partial.delete();
    if (file.exists) file.delete();
    await unpacked.move(file);
    await unpackedMarkerOf(directory, item.unpackedName).write(item.sha256);
  }

  async function fetchFiles(directory: Directory, files: readonly ModelFile[], signal: AbortSignal): Promise<boolean> {
    const bytes = bytesOf(files);
    const written = files.map(() => 0);
    const showProgress = () => useModel.setState({ progress: written.reduce((sum, value) => sum + value, 0) / bytes });
    const missing: { item: ModelFile; index: number }[] = [];
    for (const [index, item] of files.entries()) {
      if (await isVerified(directory, item)) written[index] = item.bytes;
      else missing.push({ item, index });
    }
    showProgress();
    const transfers = missing.map(({ item, index }) => {
      const partial = new File(directory, `${item.name}.download`);
      if (partial.exists) partial.delete();
      const done = transferFile(item.url, partial, signal, (bytesWritten) => {
        written[index] = bytesWritten;
        showProgress();
      });
      done.catch(() => {});
      return { item, index, partial, done };
    });
    for (const { item, index, partial, done } of transfers) {
      await done;
      if ((await partial.digest("SHA-256")) !== item.sha256) {
        partial.delete();
        return false;
      }
      await store(directory, item, partial);
      if (options.isUsable) useModel.setState({ usable: isUsable(directory) });
      written[index] = item.bytes;
      showProgress();
    }
    return true;
  }

  function cancel(): void {
    download?.abort();
  }

  return {
    get bytes(): number {
      return bytesOf(currentFiles());
    },
    useModel,

    uri(): string | null {
      return useModel.getState().usable ? (modelDirectory()?.uri ?? null) : null;
    },

    storedNames,

    check(): void {
      const directory = modelDirectory();
      const ready = directory !== null && isReady(directory);
      useModel.setState({ usable: directory !== null && isUsable(directory) });
      if (useModel.getState().phase !== "downloading")
        useModel.setState({ phase: ready ? "ready" : "missing", progress: ready ? 1 : 0 });
    },

    async download(): Promise<void> {
      const directory = modelDirectory();
      if (download || !directory) return;
      const controller = new AbortController();
      download = controller;
      useModel.setState({ phase: "downloading", progress: 0, failure: null });
      try {
        directory.create({ intermediates: true, idempotent: true });
        do {
          if (markerOf(directory).exists) markerOf(directory).delete();
          if (!(await fetchFiles(directory, currentFiles(), controller.signal))) {
            useModel.setState({ phase: "error", failure: "verify" });
            return;
          }
          markerOf(directory).create();
        } while (!isReady(directory));
        deleteOldFiles(directory);
        useModel.setState({ phase: "ready", progress: 1, usable: true });
      } catch {
        useModel.setState(
          controller.signal.aborted ? { phase: "missing", progress: 0 } : { phase: "error", failure: "download" },
        );
      } finally {
        controller.abort();
        download = null;
      }
    },

    cancel,

    async remove(): Promise<void> {
      cancel();
      await options.unload();
      const directory = modelDirectory();
      if (directory?.exists) directory.delete();
      useModel.setState({ phase: "missing", progress: 0, failure: null, usable: false });
    },
  };
}

export type ModelDownload = ReturnType<typeof createModelDownload>;
