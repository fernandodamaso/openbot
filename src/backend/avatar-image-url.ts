import { type AvatarMimeType, isAvatarMimeType } from "@openbot/contracts/avatar-images";
import { isUuidV4 } from "@openbot/contracts/validation";

type AvatarImageOwner = "agent" | "channel";

export function avatarImageUrl(
  owner: AvatarImageOwner,
  ownerId: string,
  version: string,
  mimeType: AvatarMimeType,
): string {
  const url = new URL(`openbot-avatar://${owner}/${encodeURIComponent(ownerId)}`);
  url.searchParams.set("v", version);
  url.searchParams.set("type", mimeType);
  return url.toString();
}

export function parseAvatarImageUrl(
  value: string,
  owner: AvatarImageOwner,
  expectedOwnerId: string,
): { version: string; mimeType: AvatarMimeType } | null {
  try {
    const url = new URL(value);
    const ownerId = decodeURIComponent(url.pathname.split("/").filter(Boolean)[0] ?? "");
    const version = url.searchParams.get("v") ?? "";
    const mimeType = url.searchParams.get("type") ?? "";
    if (
      url.protocol !== "openbot-avatar:" ||
      url.hostname !== owner ||
      ownerId !== expectedOwnerId ||
      !isUuidV4(version) ||
      !isAvatarMimeType(mimeType)
    )
      return null;
    return { version, mimeType };
  } catch {
    return null;
  }
}
