import * as Crypto from "expo-crypto";

export function randomFileName(name: string, fallbackExtension: string): string {
  const extension = name
    .split(".")
    .at(-1)
    ?.replace(/[^a-zA-Z0-9]/gu, "");
  return `${Crypto.randomUUID()}.${extension || fallbackExtension}`;
}
