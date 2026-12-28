import { decodeIdentifier, decodeRecord, invalid } from "./ipc-decoding";

export type FolderPlacement = Record<string, string>;

export function samePlacement(left: FolderPlacement, right: FolderPlacement): boolean {
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every((key) => left[key] === right[key]);
}

export function decodeFolderPlacement(
  value: unknown,
  maximum: number,
  labels: { placement: string; item: string; folder: string },
): FolderPlacement {
  const entries = Object.entries(decodeRecord(value, labels.placement));
  if (entries.length > maximum) invalid(labels.placement);
  return Object.fromEntries(
    entries.map(([itemId, folderId]) => [
      decodeIdentifier(itemId, labels.item),
      decodeIdentifier(folderId, labels.folder),
    ]),
  );
}
