import { Platform } from "react-native";

const HIDES_FILE_TYPE_ON_ANDROID = /[!"#$&'*+,:;<=>?@[\\\]^`{|}~]/g;

export function photoLibraryUri(fileUri: string): string {
  if (Platform.OS !== "android") return fileUri;
  const nameStart = fileUri.lastIndexOf("/") + 1;
  const name = fileUri
    .slice(nameStart)
    .replace(HIDES_FILE_TYPE_ON_ANDROID, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
  return fileUri.slice(0, nameStart) + name;
}
