import { Directory, Paths } from "expo-file-system";
import * as FileSystem from "expo-file-system/legacy";
import { Image } from "expo-image";
import { isIOS } from "./platform";

const MAX_IMAGE_CACHE_BYTES = 200 * 1024 * 1024;
const PICKED_COPY_FOLDERS = ["ImagePicker", "DocumentPicker", "Camera", "DocumentScanner", "ImageManipulator"];
const OLD_COPIES_FOLDER = "old-picked-copies";

let installed = false;

export function installStorageCleanup(): void {
  if (installed) return;
  installed = true;
  if (isIOS) Image.configureCache({ maxDiskSize: MAX_IMAGE_CACHE_BYTES });
  const oldCopies = new Directory(Paths.cache, OLD_COPIES_FOLDER);
  moveCopiesOfEarlierRuns(new Directory(oldCopies, String(Date.now())));
  const uri = oldCopies.uri;
  const deleteOldCopies = () => void FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => undefined);
  if (typeof requestIdleCallback === "function") requestIdleCallback(deleteOldCopies);
  else setTimeout(deleteOldCopies, 0);
}

function moveCopiesOfEarlierRuns(target: Directory): void {
  for (const name of PICKED_COPY_FOLDERS) {
    try {
      const folder = new Directory(Paths.cache, name);
      if (!folder.exists) continue;
      target.create({ intermediates: true, idempotent: true });
      folder.moveSync(target);
    } catch {}
  }
}
