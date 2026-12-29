import type { AgentPictureRequest, OpenBotDesktopApi } from "@openbot/contracts/ipc";

export async function answerAgentPicture(
  { requestId, photo, ...face }: AgentPictureRequest,
  notifications: Pick<OpenBotDesktopApi["notifications"], "answerAgentPicture">,
): Promise<void> {
  const png = await drawnPng(face, photo).catch(() => null);
  await notifications.answerAgentPicture({ requestId, png }).catch(() => undefined);
}

async function drawnPng(
  face: Omit<AgentPictureRequest, "requestId" | "photo">,
  photo: AgentPictureRequest["photo"],
): Promise<Uint8Array | null> {
  const { drawAgentPicture } = await import("./agent-picture");
  const picture = await drawAgentPicture(
    face,
    photo && new Blob([new Uint8Array(photo.bytes)], { type: photo.mimeType }),
  );
  return picture && new Uint8Array(await picture.arrayBuffer());
}
